'use strict';

/*
 * Changing the email address an account signs in with (#965).
 *
 * The address is what the whole account model keys on: sign-in, password reset, invites, the
 * notices this server sends. So a change is never written on someone's say-so alone.
 *
 * SELF-SERVICE (routes/auth.js POST /me/email). Only a password-or-passkey account ('local') can
 * do it: a single sign-on account's address is whatever its identity provider asserts, and sign-in
 * resolves the account by that address, so a different one here would lock the person out. The
 * person proves they are at the keyboard (the same rule as deleting the account), then:
 *   1. the new address is held as PENDING, with a single-use token stored only as a SHA-256 hash
 *      (lib/emailVerify.js discipline), valid TTL_SEC;
 *   2. the link goes to the NEW address, and a notice goes to the OLD one, so a change the owner
 *      did not ask for is seen in the mailbox they still have;
 *   3. the address changes only when the link is confirmed. The GET shows a button and the POST acts
 *      (#876: corporate mail filters open links before people do).
 * The pending address is checked for clashes again at confirm time: it may have been registered in
 * the meantime.
 *
 * BY AN ORGANIZATION ADMIN (routes/org-member-email.js). ⚠️ Only for an account the organization
 * OWNS: it signs in through that organization's own identity provider, and the new address is on
 * one of its verified domains. Anything wider is an account takeover: an admin who may set a
 * password account's address to one they read can then reset its password. For an owned account the
 * admin already controls the identity provider that vouches for it, so this grants nothing new; it
 * fixes the row when the provider's address changed (the same rule SCIM provisioning applies,
 * lib/scim/provision.js).
 */

const crypto = require('crypto');
const { db } = require('../db/database');
const { hashToken } = require('../middleware/apiToken');

const TTL_SEC = 24 * 3600;
const nowSec = () => Math.floor(Date.now() / 1000);

// The same shape registration and identity providers are held to (routes/auth.js ASSERTED_EMAIL_RE),
// plus no markup characters: an address is displayed on operator screens and put into emails.
const EMAIL_RE = /^[^\s@\x00-\x1f]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Lower-cased and trimmed, or null when it is not an address this server will key an account on. */
function normalise(raw) {
  if (typeof raw !== 'string') return null;
  const e = raw.trim().toLowerCase();
  if (!e || e.length > 254 || !EMAIL_RE.test(e) || /[<>"'`\\]/.test(e)) return null;
  return e;
}

/** Another account already has this address. */
function taken(email, exceptUserId) {
  return !!db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(email, exceptUserId);
}

/**
 * Why this account cannot change its own address, or null when it can.
 * 'sso': its identity provider owns the address. 'disabled': deactivated by its organization.
 */
function selfServiceBlock(user) {
  if (!user) return 'not_found';
  if (user.disabled_at) return 'disabled';
  if (user.auth_provider !== 'local') return 'sso';
  return null;
}

/**
 * Checks on the address asked for, shared by both paths. Returns null or { status, code, error }.
 * `ssoOnlyForEmail` is lib/oidc-providers' function (passed in so this module stays loadable alone).
 */
function checkNewAddress(user, email, { ssoOnlyForEmail } = {}) {
  if (!email) return { status: 400, code: 'invalid_email', error: 'Enter a valid email address.' };
  if (email === String(user.email).toLowerCase()) return { status: 400, code: 'same_email', error: 'That is already your email address.' };
  if (taken(email, user.id)) return { status: 409, code: 'email_taken', error: 'Another account already uses that email address.' };
  if (ssoOnlyForEmail) {
    let org = null;
    try { org = ssoOnlyForEmail(email); } catch (_) { org = { unavailable: true }; }
    // The same refusal as registration: a password account at an SSO-only domain is a way around it.
    if (org) return { status: 403, code: 'sso_required', error: 'That domain uses single sign-on through its organization, so a password account cannot use it.' };
  }
  return null;
}

/** Hold `email` as pending for this account; returns the PLAINTEXT token (emailed once). */
function request(userId, email) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare(`UPDATE users SET pending_email = ?, email_change_hash = ?, email_change_expires = ?,
      updated_at = strftime('%s','now') WHERE id = ?`)
    .run(email, hashToken(token), nowSec() + TTL_SEC, userId);
  return token;
}

/** Drop a pending change (the person changed their mind, or confirmed it). */
function cancel(userId) {
  const r = db.prepare(`UPDATE users SET pending_email = NULL, email_change_hash = NULL, email_change_expires = NULL
    WHERE id = ? AND pending_email IS NOT NULL`).run(userId);
  return r.changes > 0;
}

/** The pending change on this account, or null (an expired one counts as none). */
function pending(user) {
  if (!user || !user.pending_email || !user.email_change_expires) return null;
  if (user.email_change_expires < nowSec()) return null;
  return { email: user.pending_email, expires_at: user.email_change_expires };
}

/** What a token is, WITHOUT changing anything (safe on GET). { state: 'valid'|'invalid', userId, email } */
function peek(token) {
  if (!token || typeof token !== 'string' || token.length > 200) return { state: 'invalid' };
  const row = db.prepare('SELECT id, pending_email, email_change_expires FROM users WHERE email_change_hash = ?')
    .get(hashToken(token));
  if (!row || !row.pending_email || !row.email_change_expires || row.email_change_expires < nowSec()) return { state: 'invalid' };
  return { state: 'valid', userId: row.id, email: row.pending_email };
}

/**
 * Redeem a token (POST only). Returns { ok: true, userId, oldEmail, newEmail } or
 * { ok: false, code } where code is 'invalid' or 'email_taken'.
 *
 * The address is proven by this very click, so the account is marked verified and proven. A
 * verification or password-reset link still out for the OLD address is cleared: it was mailed to
 * a mailbox that no longer belongs to this account.
 */
function confirm(token) {
  const p = peek(token);
  if (p.state !== 'valid') return { ok: false, code: 'invalid' };
  const user = db.prepare('SELECT id, email, auth_provider, disabled_at FROM users WHERE id = ?').get(p.userId);
  if (!user || selfServiceBlock(user)) return { ok: false, code: 'invalid' };
  const hash = hashToken(token);
  try {
    return db.transaction(() => {
      if (taken(p.email, user.id)) {
        cancel(user.id);
        return { ok: false, code: 'email_taken' };
      }
      const r = db.prepare(`UPDATE users SET email = ?, email_verified = 1, email_proven = 1,
          pending_email = NULL, email_change_hash = NULL, email_change_expires = NULL,
          email_verify_hash = NULL, email_verify_expires = NULL,
          password_reset_hash = NULL, password_reset_expires = NULL,
          updated_at = strftime('%s','now')
        WHERE id = ? AND email_change_hash = ? AND pending_email = ?`).run(p.email, user.id, hash, p.email);
      if (!r.changes) return { ok: false, code: 'invalid' };
      return { ok: true, userId: user.id, oldEmail: user.email, newEmail: p.email };
    })();
  } catch (e) {
    // The UNIQUE index on users.email: someone took the address between the check and the write.
    if (/UNIQUE/i.test(e && e.message)) { cancel(user.id); return { ok: false, code: 'email_taken' }; }
    throw e;
  }
}

/**
 * May an admin of `orgId` change `target`'s address to `email`? null when yes, else
 * { status, code, error }. `ownsIdentity` and `providerForEmail` are lib/scim/provision.js's.
 */
function adminCheck({ orgId, admin, target, email }, { ownsIdentity, providerForEmail }) {
  if (!target) return { status: 404, code: 'not_found', error: 'Member not found.' };
  if (admin && target.id === admin.id) return { status: 400, code: 'use_settings', error: 'Change your own address in Settings, Account.' };
  if (!ownsIdentity(orgId, target)) {
    return { status: 409, code: 'not_org_identity',
      error: 'This person does not sign in through your organization\'s single sign-on, so only they can change their address (Settings, Account).' };
  }
  if (!email) return { status: 400, code: 'invalid_email', error: 'Enter a valid email address.' };
  if (email === String(target.email).toLowerCase()) return { status: 400, code: 'same_email', error: 'That is already their email address.' };
  if (!providerForEmail(orgId, email)) {
    return { status: 400, code: 'domain_not_verified', error: `${email.slice(email.lastIndexOf('@') + 1)} is not a verified sign-in domain of this organization.` };
  }
  if (taken(email, target.id)) return { status: 409, code: 'email_taken', error: 'Another account already uses that email address.' };
  return null;
}

/** Write an admin's change. Same clean-up as a confirmed self-service change. */
function applyAdminChange(userId, email) {
  db.prepare(`UPDATE users SET email = ?, email_verified = 1, email_proven = 1,
      pending_email = NULL, email_change_hash = NULL, email_change_expires = NULL,
      email_verify_hash = NULL, email_verify_expires = NULL,
      password_reset_hash = NULL, password_reset_expires = NULL,
      updated_at = strftime('%s','now')
    WHERE id = ?`).run(email, userId);
}

/** Best effort: the account's Stripe customer receipts follow the address. */
function syncStripeEmail(userId, email) {
  setImmediate(async () => {
    try {
      const row = db.prepare('SELECT stripe_customer_id FROM users WHERE id = ?').get(userId);
      if (!row || !row.stripe_customer_id) return;
      const stripe = require('./stripe-client').get();
      if (stripe) await stripe.customers.update(row.stripe_customer_id, { email });
    } catch (e) { console.warn(`[email-change] could not update the Stripe contact for ${userId}: ${e && e.message}`); }
  });
}

module.exports = {
  TTL_SEC, normalise, taken, selfServiceBlock, checkNewAddress, request, cancel, pending, peek, confirm,
  adminCheck, applyAdminChange, syncStripeEmail,
};
