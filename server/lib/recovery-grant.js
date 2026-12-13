'use strict';

// Break-glass recovery, made revocable / single-use / auditable.
//
// scripts/reset-admin.js mints a JWT carrying `recovery: true`. middleware/auth.js accepted
// that claim on its own, with no database involvement at all, which meant:
//   - it could not be REVOKED except by rotating JWT_SECRET, which logs out every user;
//   - it could not be ENUMERATED — nobody could answer "is a recovery token outstanding?";
//   - it left NO AUDIT TRAIL, because the synthetic id is not a users row, so every
//     activity_log insert for it failed the user_id foreign key and was swallowed.
//
// A grant row per minted token fixes all three: DELETE revokes, SELECT enumerates, and
// used_at makes it single-use.
//
// ⚠️ SINGLE-USE, FOR REAL. The token reset-admin.js writes to disk is consumed by its FIRST
// request (redeemOnce: one atomic UPDATE, so two requests racing with it cannot both pass). It
// used to stay good for its whole hour despite the banner saying "single-use", so a copy of the
// file read later (a backup of certs/, a shell history) still opened an admin session.
// A recovery admin still needs many requests (load the dashboard, list users, reset a
// password), so that first request may be POST /api/auth/recovery/session, which trades the
// spent token for a SESSION grant: a second row (minted_by "session of <jti>") with the same
// expiry, carried by a JWT with `session_of`. Only that session token is reusable until
// expires_at, and it is just as revocable (--revoke-all) and listed.
//
// On the obvious objection — "break-glass should not depend on the database": minting
// already requires a working DB (reset-admin.js runs on the server and writes this row),
// and the application cannot serve anything without its DB anyway, so a token that could
// only be redeemed against a broken database would have nothing to act on. The dependency
// is not a new failure mode.

const crypto = require('crypto');
const { db } = require('../db/database');

const DEFAULT_TTL_SEC = 60 * 60; // 1 hour, matching the token's own expiry

function newJti() {
  return crypto.randomBytes(16).toString('hex');
}

// Record a grant. Returns { jti, expiresAt }.
function mint({ ttlSec = DEFAULT_TTL_SEC, mintedBy = null, note = null, expiresAt: until = null } = {}) {
  const jti = newJti();
  const expiresAt = until || Math.floor(Date.now() / 1000) + ttlSec;
  db.prepare('INSERT INTO recovery_grants (jti, expires_at, minted_by, note) VALUES (?, ?, ?, ?)')
    .run(jti, expiresAt, mintedBy, note);
  return { jti, expiresAt };
}

// Redeem the single-use token from reset-admin.js: true for exactly one request. The row is
// kept (used_at + source_ip), so --list still shows it, as used.
function redeemOnce(jti, { sourceIp = null, now = Math.floor(Date.now() / 1000) } = {}) {
  if (!jti || typeof jti !== 'string') return false;
  return db.prepare('UPDATE recovery_grants SET used_at = ?, source_ip = ? WHERE jti = ? AND used_at IS NULL AND expires_at > ?')
    .run(now, sourceIp, jti, now).changes === 1;
}

// Redeem a SESSION grant (see the header): valid while the row EXISTS and has not expired;
// the first redemption stamps used_at + source_ip for the audit trail, and later ones do not
// clear it. REVOCABLE (delete the row and the very next request fails), BOUNDED (expires_at),
// and ATTRIBUTABLE (used_at + source_ip).
function redeem(jti, { sourceIp = null, now = Math.floor(Date.now() / 1000) } = {}) {
  if (!jti || typeof jti !== 'string') return false;
  const row = db.prepare('SELECT jti, expires_at, used_at FROM recovery_grants WHERE jti = ?').get(jti);
  if (!row) return false;                 // never minted, or revoked
  if (row.expires_at <= now) return false; // past its window
  if (!row.used_at) {
    db.prepare('UPDATE recovery_grants SET used_at = ?, source_ip = ? WHERE jti = ? AND used_at IS NULL')
      .run(now, sourceIp, jti);
  }
  return true;
}

// True when the jti has already been redeemed and is being presented again — used only to
// distinguish "replayed" from "unknown" in the operator-facing listing and logs.
function isSpent(jti) {
  const row = db.prepare('SELECT used_at FROM recovery_grants WHERE jti = ?').get(jti);
  return !!(row && row.used_at);
}

// The session grant for a just-spent single-use token: same expiry as its parent, never longer.
// Returns { jti, expiresAt }, or null when the parent is gone (revoked) or expired.
function startSession(parentJti, { now = Math.floor(Date.now() / 1000) } = {}) {
  const parent = db.prepare('SELECT expires_at FROM recovery_grants WHERE jti = ?').get(parentJti);
  if (!parent || parent.expires_at <= now) return null;
  return mint({ expiresAt: parent.expires_at, mintedBy: `session of ${parentJti}`, note: 'recovery session' });
}

// Operator visibility: every grant that has not expired, used or not (used_at and source_ip
// say when and from where it was first used), so a spent token is still shown, as used.
function listOutstanding(now = Math.floor(Date.now() / 1000)) {
  return db.prepare(
    'SELECT jti, created_at, expires_at, minted_by, note, used_at, source_ip FROM recovery_grants WHERE expires_at > ? ORDER BY created_at DESC'
  ).all(now);
}

// Revocation. revokeAll() is the "someone may have a token I did not mint" button, and
// unlike rotating JWT_SECRET it does not disturb a single logged-in user.
function revoke(jti) { return db.prepare('DELETE FROM recovery_grants WHERE jti = ?').run(jti).changes; }
function revokeAll() { return db.prepare('DELETE FROM recovery_grants').run().changes; }

// Housekeeping: drop rows that can never be redeemed again. Not security-critical (redeem()
// already refuses them) — it just stops the table growing without bound.
function pruneExpired(now = Math.floor(Date.now() / 1000), graceSec = 7 * 86400) {
  return db.prepare('DELETE FROM recovery_grants WHERE expires_at < ? OR used_at < ?')
    .run(now - graceSec, now - graceSec).changes;
}

module.exports = { mint, redeem, redeemOnce, startSession, isSpent, listOutstanding, revoke, revokeAll, pruneExpired, newJti, DEFAULT_TTL_SEC };
