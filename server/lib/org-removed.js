'use strict';

/*
 * #970 removal tombstones, and why there are two tables.
 *
 * When an organization admin removes someone (routes/org-ownership.js DELETE /:orgId/members/:userId),
 * signing in through single sign-on must not put them back until an admin invites them again. Both
 * SSO join paths ask isRemovedFromOrg (routes/auth.js): the organization's own provider, and an
 * instance provider joining the organization that owns the verified domain (#998).
 *
 *  - org_removed_members (organization_id, user_id): the original record. Its user_id cascades with
 *    the account, so on its own it was undone by the removed person deleting their account and
 *    signing up again with the same address.
 *  - org_removed_emails (organization_id, email_hash): the same removal keyed on the ADDRESS, with no
 *    reference to the account, so it outlives an account deletion.
 *
 * ⚠️ The address is stored only as a keyed hash, never in plain text. Deleting an account erases the
 * person's data (lib/user-deletion.js); a table that still spelled out their address afterwards would
 * be personal data kept past erasure. HMAC-SHA256 under the server's JWT secret (the same key and
 * shape lib/content-requests.js ipHash uses for requester IPs) answers "is this the address that was
 * removed?" without being readable, and without being reversible by hashing a list of known addresses
 * the way a bare SHA-256 would be, for anyone holding a copy of the database but not the secret.
 * The cost: changing JWT_SECRET (which already signs everyone out and makes saved secrets unreadable,
 * config.js) also makes the stored hashes stop matching. refreshEmailKeys re-derives them at startup
 * for every removed person who still has an account; only those who deleted theirs are lost then.
 *
 * SCIM provisioning does not consult either table (lib/scim/provision.js): an organization that
 * provisions decides membership in its identity provider, and that stays so after an account
 * deletion. Accepting an invitation clears both (clearRemoval).
 */

const crypto = require('crypto');
const config = require('../config');

/** The form an address is compared in: trimmed, lowercased. */
function normalizeEmail(email) {
  return String(email == null ? '' : email).trim().toLowerCase();
}

/**
 * The mailbox an address names, for matching a removal: normalized, and with a sub-address tag
 * (`+anything` in the local part) dropped, so pam+x@acme.test is the same person as pam@acme.test.
 * Without it, a removed pam@ could come back as pam+x@ through a provider that verifies such
 * addresses (#1039 review). Dots are NOT removed: only some providers ignore them, and stripping them
 * would merge distinct people elsewhere. A local part that is only a tag is left as it is.
 */
function canonicalEmail(email) {
  const e = normalizeEmail(email);
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  const plus = e.indexOf('+');
  return plus > 0 && plus < at ? e.slice(0, plus) + e.slice(at) : e;
}

/**
 * Keyed hash of an address's mailbox (canonicalEmail), or null for an empty one. Every write and
 * every lookup goes through this one function, so a removal recorded under any form of an address
 * matches every other form of it.
 */
function emailKey(email) {
  const e = canonicalEmail(email);
  if (!e) return null;
  return crypto.createHmac('sha256', String(config.jwtSecret || 'st')).update('org-removed-email:' + e).digest('hex');
}

/**
 * An address as the activity log may name it: the first character, then ***, then @domain
 * ("a***@acme.test"). The log outlives the account it names (lib/user-deletion.js only unlinks the
 * person's own rows), so an entry about removing someone must not spell out their address.
 */
function maskEmail(email) {
  const e = normalizeEmail(email);
  const at = e.lastIndexOf('@');
  if (at < 1) return '***';
  return `${e[0]}***${e.slice(at)}`;
}

const missingTable = (e) => /no such table/i.test(e && e.message);

/** Record (or refresh) a removal: by account and by address, together. */
function recordRemoval(db, { orgId, userId, email, removedBy = null }) {
  db.transaction(() => {
    db.prepare(`INSERT INTO org_removed_members (organization_id, user_id, removed_by) VALUES (?, ?, ?)
                ON CONFLICT(organization_id, user_id) DO UPDATE SET removed_by = excluded.removed_by, removed_at = strftime('%s','now')`)
      .run(orgId, userId, removedBy);
    const key = emailKey(email);
    if (key) {
      db.prepare(`INSERT INTO org_removed_emails (organization_id, email_hash, user_id, removed_by) VALUES (?, ?, ?, ?)
                  ON CONFLICT(organization_id, email_hash) DO UPDATE SET user_id = excluded.user_id, removed_by = excluded.removed_by,
                    removed_at = strftime('%s','now')`)
        .run(orgId, key, userId, removedBy);
    }
  })();
}

/** Has an admin removed this account, or this address, from the organization (and not invited it back)? */
function isRemovedFromOrg(db, orgId, { userId = null, email = null } = {}) {
  try {
    if (userId && db.prepare('SELECT 1 FROM org_removed_members WHERE organization_id = ? AND user_id = ?').get(orgId, userId)) return true;
    const key = emailKey(email);
    return !!(key && db.prepare('SELECT 1 FROM org_removed_emails WHERE organization_id = ? AND email_hash = ?').get(orgId, key));
  } catch (e) {
    if (missingTable(e)) return false;
    throw e;
  }
}

/**
 * An admin invited them back: clear the removal by account and by every address given, and every
 * other address the same removal was held under (an address changed between the removal and the
 * account's deletion leaves two; user_id is the removed account, which may since have been deleted).
 */
function clearRemoval(db, orgId, { userId = null, emails = [] } = {}) {
  try {
    const keys = [...new Set(emails.map(emailKey).filter(Boolean))];
    const ids = new Set(userId ? [userId] : []);
    const byKey = db.prepare('SELECT user_id FROM org_removed_emails WHERE organization_id = ? AND email_hash = ?');
    for (const key of keys) for (const r of byKey.all(orgId, key)) if (r.user_id) ids.add(r.user_id);
    db.transaction(() => {
      const delKey = db.prepare('DELETE FROM org_removed_emails WHERE organization_id = ? AND email_hash = ?');
      for (const key of keys) delKey.run(orgId, key);
      for (const id of ids) {
        db.prepare('DELETE FROM org_removed_members WHERE organization_id = ? AND user_id = ?').run(orgId, id);
        db.prepare('DELETE FROM org_removed_emails WHERE organization_id = ? AND user_id = ?').run(orgId, id);
      }
    })();
  } catch (e) {
    if (!missingTable(e)) throw e;
  }
}

/**
 * Make sure every removal of this account is also held by its CURRENT address, before the account
 * goes (lib/user-deletion.js). Covers an address changed since the removal, and a removal recorded
 * before the address was.
 */
function keepByEmail(db, userId) {
  try {
    const u = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
    const key = u && emailKey(u.email);
    if (!key) return 0;
    return db.prepare(`INSERT OR IGNORE INTO org_removed_emails (organization_id, email_hash, user_id, removed_by, removed_at)
                       SELECT organization_id, ?, user_id, removed_by, removed_at FROM org_removed_members WHERE user_id = ?`)
      .run(key, userId).changes;
  } catch (e) {
    if (missingTable(e)) return 0;
    throw e;
  }
}

/**
 * Startup (db/database.js): give every removal whose account still exists a row by address. Fills the
 * table on an upgrade from a version that had only org_removed_members, and re-derives the keys after
 * a JWT_SECRET change. Idempotent; the number of rows added.
 */
function refreshEmailKeys(db) {
  const rows = db.prepare(`SELECT r.organization_id, r.user_id, r.removed_by, r.removed_at, u.email
                           FROM org_removed_members r JOIN users u ON u.id = r.user_id`).all();
  const ins = db.prepare(`INSERT OR IGNORE INTO org_removed_emails (organization_id, email_hash, user_id, removed_by, removed_at)
                          VALUES (?, ?, ?, ?, ?)`);
  let n = 0;
  db.transaction(() => {
    for (const r of rows) {
      const key = emailKey(r.email);
      if (key) n += Number(ins.run(r.organization_id, key, r.user_id, r.removed_by, r.removed_at).changes);
    }
  })();
  return n;
}

module.exports = { normalizeEmail, canonicalEmail, emailKey, maskEmail, recordRemoval, isRemovedFromOrg, clearRemoval, keepByEmail, refreshEmailKeys };
