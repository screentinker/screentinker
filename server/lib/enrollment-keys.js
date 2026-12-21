'use strict';

/*
 * #1194: ZERO-TOUCH ENROLLMENT KEYS. A player that boots with one adds itself to a workspace, with
 * no pairing code on screen and nobody reading one off it (docs/zero-touch-enrollment.md).
 *
 * ⚠️ NOT THE SAME THING AS devices.enrol_key (#313, lib/enrol-key.js). That one names ONE display
 * that already exists and lets a player with no storage BE it. This one names a WORKSPACE and lets
 * any player holding it CREATE a new screen there, up to the key's limit. The blast radius of a
 * leaked enrollment key is "screens appear in the workspace until it expires, runs out or is
 * revoked", so every guard below is about bounding that:
 *
 *  - Only the SHA-256 is stored; the key is shown once, at creation (like an API token). Nothing
 *    logs it: lines and activity rows carry the display prefix only.
 *  - A key is scoped to one workspace, chosen at creation from the creator's active workspace.
 *    Nothing the enrolling player sends can name another one.
 *  - Optional expiry and max uses. use_count is bumped by a guarded UPDATE in the same transaction
 *    that creates the screen, so concurrent enrollments cannot overrun max_uses.
 *  - Revocable; a revoked key is refused on the next request.
 *  - The key works only while its CREATOR still administers the workspace (the rule API tokens
 *    follow, lib/tenancy tokenCreatorReaches, made stricter: admin, not just any role). Removing or
 *    demoting the person stops every key they made.
 *  - Every refusal of a key the server knows is written to the activity log (a leaked key being
 *    tried after revocation is exactly what an admin wants to see), and every enrollment is.
 *  - A wrong, expired, revoked or used-up key gets ONE generic answer, so the endpoint is not an
 *    oracle for which keys exist or what state they are in. Too many wrong keys from one client
 *    network pause that network (bounded memory, below); a key is 256 bits, so this bounds load,
 *    not guessing. It deliberately does NOT feed lib/pair-lockout: a stranded player with a dead
 *    key must never lock the building out of ordinary pairing (#313 learned this).
 */

const crypto = require('crypto');

const KEY_PREFIX = 'ste_';
// 32 random bytes, base64url: 43 characters after the prefix.
const KEY_RE = /^ste_[A-Za-z0-9_-]{43}$/;
const DISPLAY_PREFIX_LEN = KEY_PREFIX.length + 8;

const MAX_NAME_LEN = 100;
const MAX_NAME_PREFIX_LEN = 60;
const MAX_USES_CAP = 100000;
const MAX_EXPIRY_DAYS = 730;
const MAX_KEYS_PER_WORKSPACE = 200;

// The one answer for every key problem. Tests pin that wrong, expired, revoked and used-up all say this.
const REFUSED = Object.freeze({ status: 403, body: { error: 'This enrollment key is not valid.', code: 'ENROLL_REFUSED' } });

function generateKey() {
  return KEY_PREFIX + crypto.randomBytes(32).toString('base64url');
}

function hashKey(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

function displayPrefix(key) {
  return String(key).slice(0, DISPLAY_PREFIX_LEN);
}

/** Cheap shape check before any lookup, so junk costs nothing. */
function looksLikeKey(key) {
  return typeof key === 'string' && KEY_RE.test(key);
}

const nowSec = () => Math.floor(Date.now() / 1000);

/** 'active' | 'revoked' | 'expired' | 'used_up' for a row, at `now` (unix seconds). */
function keyState(row, now = nowSec()) {
  if (row.revoked_at) return 'revoked';
  if (row.expires_at && row.expires_at <= now) return 'expired';
  if (row.max_uses !== null && row.max_uses !== undefined && row.use_count >= row.max_uses) return 'used_up';
  return 'active';
}

/** The row for a presented key, or null. Never throws (a missing table reads as "no such key"). */
function findByKey(db, key) {
  if (!looksLikeKey(key)) return null;
  try {
    return db.prepare('SELECT * FROM enrollment_keys WHERE key_hash = ?').get(hashKey(key)) || null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Wrong-key pause, per client network. In memory, bounded, per node (like lib/pair-lockout).   */

const FAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 20;
const failures = new Map();   // netKey -> { count, firstAt, lockedUntil }

function lockedForSec(net, now = Date.now()) {
  const r = failures.get(net);
  return r && r.lockedUntil > now ? Math.ceil((r.lockedUntil - now) / 1000) : 0;
}

function noteFailure(net, now = Date.now()) {
  let r = failures.get(net);
  if (!r || now - r.firstAt > FAIL_WINDOW_MS) r = { count: 0, firstAt: now, lockedUntil: 0 };
  r.count += 1;
  if (r.count >= MAX_FAILS) { r.lockedUntil = now + FAIL_WINDOW_MS; r.count = 0; r.firstAt = now; }
  failures.set(net, r);
  if (failures.size > 10000) {
    for (const [k, v] of failures) if (v.lockedUntil < now && now - v.firstAt > FAIL_WINDOW_MS) failures.delete(k);
  }
}

function resetFailures() { failures.clear(); }

/* ------------------------------------------------------------------------------------------ */
/* Creation input.                                                                              */

/**
 * Validate a create request against the workspace. Returns { value } or { error, status }.
 * Group and playlist must be in THIS workspace; an id from anywhere else answers like an unknown id.
 */
function validateCreate(db, workspaceId, body) {
  const b = body || {};
  if (b.name != null && typeof b.name !== 'string') return { status: 400, error: 'name must be text' };
  const name = (b.name || '').trim();
  if (!name) return { status: 400, error: 'name is required' };
  if (name.length > MAX_NAME_LEN) return { status: 400, error: `name is longer than ${MAX_NAME_LEN} characters` };

  let namePrefix = null;
  if (b.name_prefix != null && b.name_prefix !== '') {
    if (typeof b.name_prefix !== 'string') return { status: 400, error: 'name_prefix must be text' };
    namePrefix = b.name_prefix.trim() || null;
    if (namePrefix && namePrefix.length > MAX_NAME_PREFIX_LEN) return { status: 400, error: `name_prefix is longer than ${MAX_NAME_PREFIX_LEN} characters` };
  }

  let maxUses = null;
  if (b.max_uses != null && b.max_uses !== '') {
    if (!Number.isInteger(b.max_uses) || b.max_uses < 1 || b.max_uses > MAX_USES_CAP) {
      return { status: 400, error: `max_uses must be a whole number from 1 to ${MAX_USES_CAP}, or null for no limit` };
    }
    maxUses = b.max_uses;
  }

  let expiresAt = null;
  if (b.expires_in_days != null && b.expires_in_days !== '') {
    if (!Number.isInteger(b.expires_in_days) || b.expires_in_days < 1 || b.expires_in_days > MAX_EXPIRY_DAYS) {
      return { status: 400, error: `expires_in_days must be a whole number from 1 to ${MAX_EXPIRY_DAYS}, or null for no expiry` };
    }
    expiresAt = nowSec() + b.expires_in_days * 86400;
  }

  let groupId = null;
  if (b.default_group_id != null && b.default_group_id !== '') {
    if (typeof b.default_group_id !== 'string') return { status: 400, error: 'default_group_id must be a group id' };
    const g = db.prepare('SELECT id, workspace_id, rules FROM device_groups WHERE id = ?').get(b.default_group_id);
    if (!g || g.workspace_id !== workspaceId) return { status: 404, error: 'Group not found' };
    // A dynamic group fills itself from its rules (lib/device-group-rules); a manual join is refused there too.
    if (g.rules) return { status: 409, error: 'That group fills itself from its rules, so screens cannot be added to it directly.', code: 'DYNAMIC_GROUP' };
    groupId = g.id;
  }

  let playlistId = null;
  if (b.default_playlist_id != null && b.default_playlist_id !== '') {
    if (typeof b.default_playlist_id !== 'string') return { status: 400, error: 'default_playlist_id must be a playlist id' };
    const p = db.prepare('SELECT id, workspace_id FROM playlists WHERE id = ?').get(b.default_playlist_id);
    if (!p || p.workspace_id !== workspaceId) return { status: 404, error: 'Playlist not found' };
    playlistId = p.id;
  }

  return { value: { name, namePrefix, maxUses, expiresAt, groupId, playlistId } };
}

/** The API shape of a row. Never the hash. */
function publicRow(db, row, now = nowSec()) {
  const g = row.default_group_id ? db.prepare('SELECT name FROM device_groups WHERE id = ?').get(row.default_group_id) : null;
  const p = row.default_playlist_id ? db.prepare('SELECT name FROM playlists WHERE id = ?').get(row.default_playlist_id) : null;
  return {
    id: row.id,
    prefix: row.prefix,
    name: row.name,
    workspace_id: row.workspace_id,
    created_by: row.created_by || null,
    default_group_id: row.default_group_id || null,
    default_group_name: g ? g.name : null,
    default_playlist_id: row.default_playlist_id || null,
    default_playlist_name: p ? p.name : null,
    name_prefix: row.name_prefix || null,
    max_uses: row.max_uses === undefined ? null : row.max_uses,
    use_count: row.use_count,
    expires_at: row.expires_at || null,
    revoked_at: row.revoked_at || null,
    last_used_at: row.last_used_at || null,
    created_at: row.created_at,
    state: keyState(row, now),
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Enrollment.                                                                                  */

/**
 * May this key's creator still let screens into its workspace? The creator must exist, not be
 * disabled, and administer the workspace (workspace admin, or org owner/admin acting in it), judged
 * with platform powers stripped exactly as an API token is.
 */
function creatorMayEnroll(db, row, workspace) {
  if (!row.created_by || !workspace) return false;
  try {
    const u = db.prepare('SELECT id FROM users WHERE id = ?').get(row.created_by);
    if (!u) return false;
    try {
      const d = db.prepare('SELECT disabled_at FROM users WHERE id = ?').get(row.created_by);
      if (d && d.disabled_at) return false;
    } catch { /* a database without the 3.0 column: nobody is disabled */ }
    const ctx = require('./tenancy').accessContext(row.created_by, 'user', workspace);
    return !!(ctx && (ctx.actingAs || ctx.workspaceRole === 'workspace_admin'));
  } catch {
    return false;
  }
}

/** A name a player suggested, made safe to store: one line, no control characters, bounded. */
function cleanSuggestedName(v) {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, MAX_NAME_LEN) : null;
}

module.exports = {
  KEY_PREFIX, KEY_RE, MAX_NAME_LEN, MAX_USES_CAP, MAX_EXPIRY_DAYS, MAX_KEYS_PER_WORKSPACE, MAX_FAILS, FAIL_WINDOW_MS,
  REFUSED,
  generateKey, hashKey, displayPrefix, looksLikeKey, keyState, findByKey,
  lockedForSec, noteFailure, resetFailures,
  validateCreate, publicRow, creatorMayEnroll, cleanSuggestedName, nowSec,
};
