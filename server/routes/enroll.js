'use strict';

/*
 * #1194: POST /api/enroll, the player's side of zero-touch enrollment (docs/zero-touch-enrollment.md).
 *
 * A player that boots with an enrollment key and no identity of its own sends the key here ONCE and
 * gets back what pairing would have given it: a device id and a device token for a new screen in
 * the key's workspace. From then on it registers on the device socket with that pair like any paired
 * player (ws/deviceSocket.js reconnect path), and it must forget the key.
 *
 * Unauthenticated by design (the key IS the credential), so everything here is about bounding what a
 * leaked or guessed key can do. lib/enrollment-keys.js has the full list; in this file:
 *  - per client network: a request limit in front (server.js) and a pause after too many wrong keys;
 *  - per key: a request limit, so one leaked key cannot add screens faster than ENROLL_PER_KEY_PER_MIN;
 *  - one generic 403 for wrong, expired, revoked and used-up keys, and for a key whose creator no
 *    longer administers the workspace;
 *  - the plan's device limit, as pairing checks it (a refusal does not spend a use);
 *  - the use is counted and the screen created in ONE transaction;
 *  - the key is never logged: lines and activity rows carry its display prefix only.
 *
 * NOT behind resolveTenancy (there is no session to resolve). Listed in test/scale-out-guards.test.js
 * NOT_WORKSPACE_SCOPED with the reason: enrollment keys are node-local and never replicated, and a key
 * whose workspace is a copy from another node is refused here, so a replica never writes a copied
 * workspace through this door.
 */

const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const crypto = require('crypto');
const { db } = require('../db/database');
const keys = require('../lib/enrollment-keys');
const { netKey } = require('../lib/pair-lockout');
const { isCopiedWorkspace } = require('../lib/replica-proxy');
const { logActivity, getClientIp } = require('../services/activity');
const { sixDigitCode } = require('../lib/numeric-code');
const logCoalescer = require('../lib/log-coalescer');

const ENROLL_PER_KEY_PER_MIN = 60;
const perKeyHits = new Map();   // key row id -> [timestamps]

function perKeyAllowed(id, now = Date.now()) {
  const hits = (perKeyHits.get(id) || []).filter((t) => t > now - 60000);
  if (hits.length >= ENROLL_PER_KEY_PER_MIN) { perKeyHits.set(id, hits); return Math.max(1, Math.ceil((hits[0] + 60000 - now) / 1000)); }
  hits.push(now);
  perKeyHits.set(id, hits);
  if (perKeyHits.size > 5000) for (const [k, v] of perKeyHits) if (!v.some((t) => t > now - 60000)) perKeyHits.delete(k);
  return 0;
}

function refuse(res) {
  return res.status(keys.REFUSED.status).json(keys.REFUSED.body);
}

function tooMany(res, retryAfter, code) {
  res.set('Retry-After', String(retryAfter));
  return res.status(429).json({ error: `Too many enrollment attempts. Wait ${retryAfter} seconds, then try again.`, code, retry_after: retryAfter });
}

// A refused attempt with a key the server knows goes to that workspace's activity log: a revoked
// key still being tried is the thing an admin needs to see. Never the key, only its prefix.
function auditRefused(row, reason, ip) {
  try {
    logActivity(row.created_by || null, 'enrollment_refused',
      JSON.stringify({ key_name: row.name, key_prefix: row.prefix, reason }), null, ip, row.workspace_id);
  } catch (e) { console.warn(`[enroll] audit refused failed: ${e && e.message}`); }
}

/*
 * The plan's device limit, decided by the same middleware pairing runs (middleware/subscription.js
 * checkDeviceLimit), for the key's creator in the key's workspace. Returns null when there is room.
 */
function deviceLimitRefusal(row) {
  const { checkDeviceLimit } = require('../middleware/subscription');
  let refusal = null;
  const fakeReq = { user: { id: row.created_by }, workspaceId: row.workspace_id, body: {}, headers: {} };
  const fakeRes = {
    status(code) { refusal = { status: code }; return this; },
    json(body) { refusal = { ...(refusal || { status: 403 }), body }; return this; },
    set() { return this; },
  };
  try {
    checkDeviceLimit(fakeReq, fakeRes, () => {});
  } catch (e) {
    console.warn(`[enroll] device limit check failed for key ${row.prefix}: ${e && e.message}`);
    return { status: 503, body: { error: 'The server could not check the plan. Try again later.' } };
  }
  return refusal;
}

router.post('/', (req, res) => {
  const ip = getClientIp(req);
  const net = netKey(ip) || 'net:unknown';
  const locked = keys.lockedForSec(net);
  if (locked) return tooMany(res, locked, 'ENROLL_RATE_LIMITED');

  const body = req.body || {};
  const row = keys.findByKey(db, body.enrollment_key);
  if (!row) {
    keys.noteFailure(net);
    // Coalesced (a stranded player retries) and without the presented value.
    logCoalescer.record(`enroll-unknown:${net}`, `[enroll] unknown enrollment key from ${ip}`);
    return refuse(res);
  }

  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(row.workspace_id);
  let reason = keys.keyState(row);
  if (reason === 'active') {
    if (!ws || isCopiedWorkspace(ws)) reason = 'workspace_unavailable';
    else if (!keys.creatorMayEnroll(db, row, ws)) reason = 'creator_lost_access';
  }
  if (reason !== 'active') {
    keys.noteFailure(net);
    auditRefused(row, reason, ip);
    console.warn(`[enroll] refused key ${row.prefix} for workspace ${row.workspace_id}: ${reason}`);
    return refuse(res);
  }

  const wait = perKeyAllowed(row.id);
  if (wait) return tooMany(res, wait, 'ENROLL_KEY_RATE_LIMITED');

  const limit = deviceLimitRefusal(row);
  if (limit) {
    // Said plainly to the key holder (a legitimate installer needs to know), without the plan detail.
    auditRefused(row, 'device_limit', ip);
    const b = limit.body || {};
    return res.status(limit.status || 403).json({ error: b.error || 'Device limit reached.', code: b.code || 'DEVICE_LIMIT' });
  }

  const suggested = keys.cleanSuggestedName(body.name);
  const id = crypto.randomUUID();
  const deviceToken = crypto.randomBytes(32).toString('hex');
  const settingsPin = sixDigitCode();
  let deviceName = null;
  let joinedGroup = null;
  let setPlaylist = null;
  try {
    db.transaction(() => {
      // The guard repeats every condition, so a key revoked, expired or used up between the read
      // above and this write is still refused, and max_uses cannot be overrun.
      const upd = db.prepare(`UPDATE enrollment_keys SET use_count = use_count + 1, last_used_at = strftime('%s','now')
                              WHERE id = ? AND revoked_at IS NULL
                                AND (max_uses IS NULL OR use_count < max_uses)
                                AND (expires_at IS NULL OR expires_at > CAST(strftime('%s','now') AS INTEGER))`).run(row.id);
      if (upd.changes !== 1) throw Object.assign(new Error('key no longer usable'), { enrollRefused: true });
      const n = db.prepare('SELECT use_count FROM enrollment_keys WHERE id = ?').get(row.id).use_count;
      deviceName = suggested
        || (row.name_prefix ? `${row.name_prefix} ${n}` : 'Display ' + (db.prepare('SELECT COUNT(*) AS count FROM devices WHERE user_id = ?').get(row.created_by).count + 1));
      // `offline`, not `provisioning`, for the reason POST /api/devices/web-player gives: a
      // provisioning row is an unclaimed screen and is swept after 24h; this one is claimed now and
      // simply has not connected yet.
      db.prepare(`INSERT INTO devices (id, name, user_id, workspace_id, status, device_token, settings_pin, created_at, updated_at)
                  VALUES (?, ?, ?, ?, 'offline', ?, ?, strftime('%s','now'), strftime('%s','now'))`)
        .run(id, deviceName, row.created_by, row.workspace_id, deviceToken, settingsPin);
      // Defaults are re-checked against the workspace now: a group or playlist moved or deleted since
      // the key was made is skipped, never followed into another workspace.
      if (row.default_group_id) {
        const g = db.prepare('SELECT id, workspace_id, rules FROM device_groups WHERE id = ?').get(row.default_group_id);
        if (g && g.workspace_id === row.workspace_id && !g.rules) {
          db.prepare('INSERT OR IGNORE INTO device_group_members (device_id, group_id) VALUES (?, ?)').run(id, g.id);
          joinedGroup = g.id;
        }
      }
      if (row.default_playlist_id) {
        const p = db.prepare('SELECT id, workspace_id FROM playlists WHERE id = ?').get(row.default_playlist_id);
        if (p && p.workspace_id === row.workspace_id) {
          // An explicit per-screen choice (the same stamp POST /api/playlists/:id/assign writes), so the
          // resolver honours it above the group's playlist.
          db.prepare("UPDATE devices SET playlist_id = ?, playlist_source = 'device' WHERE id = ?").run(p.id, id);
          setPlaylist = p.id;
        }
      }
    })();
  } catch (e) {
    if (e && e.enrollRefused) {
      keys.noteFailure(net);
      auditRefused(row, 'no_longer_usable', ip);
      return refuse(res);
    }
    throw e;
  }

  // Join any dynamic group whose rules this screen matches, before it asks for its first playlist.
  try { require('../lib/device-group-rules').reconcileDeviceAsSystem(db, null, id); } catch (e) { console.warn(`[enroll] group rules for ${id}: ${e && e.message}`); }

  try {
    logActivity(row.created_by, 'device_enrolled', JSON.stringify({
      name: deviceName, key_name: row.name, key_prefix: row.prefix,
      ...(joinedGroup ? { group_id: joinedGroup } : {}), ...(setPlaylist ? { playlist_id: setPlaylist } : {}),
    }), id, ip, row.workspace_id);
  } catch (e) { console.warn(`[enroll] audit for ${id} failed: ${e && e.message}`); }
  console.log(`[enroll] ${id} enrolled into workspace ${row.workspace_id} with key ${row.prefix}…`);

  try {
    const io = req.app.get('io');
    if (io) {
      const created = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
      // The LIST sanitiser: this goes to every member's dashboard, whatever their role.
      const forBroadcast = require('../lib/device-sanitize').stripDeviceSecretsForList({ ...created });
      const { workspaceRoom, emitToWorkspace } = require('../lib/socket-rooms');
      emitToWorkspace(io.of('/dashboard'), workspaceRoom(row.workspace_id), 'dashboard:device-added', forBroadcast);
    }
  } catch (e) { /* the dashboard refreshes anyway; never fail an enrollment over a notification */ }
  try {
    require('../lib/conversion-events').record(db, { userId: row.created_by, workspaceId: row.workspace_id, event: 'first_pair', meta: { via: 'enrollment_key' } });
  } catch (_) { /* instrumentation never blocks */ }

  res.set('Cache-Control', 'no-store');
  res.status(201).json({ device_id: id, device_token: deviceToken, name: deviceName, settings_pin: settingsPin });
});

// Tests only.
router._resetForTests = () => { perKeyHits.clear(); keys.resetFailures(); };

module.exports = router;
