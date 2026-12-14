'use strict';

/*
 * QA pass 9 devices-p9-3: Android players came back 40-45 s after a 30 s server outage (their
 * reconnect backoff reaches 60 s). By then the maintenance sweep (expireStrandedPlays) had closed
 * the clip that was on screen at its ceiling, clip length + 60 s: a 12 s clip stood as 72 s,
 * completed 0, overlapping the plays the backfill then wrote. closeStrandedPlays only looks at open
 * rows, so nothing shortened it.
 *
 * Now the backfill path also runs correctSweptPlays: a row with the sweep's signature is shortened
 * to the next play's start on the same zone, never longer than the sweep's end, never at or before
 * its start, and only once.
 */

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa9-swept-' + crypto.randomBytes(4).toString('hex'));
process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const setupDeviceSocket = require('../ws/deviceSocket');
const { expireStrandedPlays, correctSweptPlays, INFER_GRACE_SEC } = require('../lib/play-backfill');

const uid = (p) => p + '-' + crypto.randomBytes(4).toString('hex');
const now = () => Math.floor(Date.now() / 1000);

function mkWorkspace() {
  const u = uid('u');
  db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run(u, u + '@t.local', 'T');
  const org = uid('org');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, 'Org', u);
  const w = uid('ws');
  db.prepare('INSERT INTO workspaces (id, organization_id, name, created_by) VALUES (?, ?, ?, ?)').run(w, org, 'W', u);
  return { w, u };
}
function mkDevice(ws) {
  const id = uid('d');
  db.prepare('INSERT INTO devices (id, name, workspace_id, pairing_code) VALUES (?, ?, ?, ?)').run(id, 'a7 ' + id, ws.w, crypto.randomUUID().slice(0, 6));
  return id;
}
function mkContent(ws, seconds) {
  const id = uid('c');
  db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, mime_type, filepath, duration_sec) VALUES (?, ?, ?, ?, 'video/mp4', ?, ?)")
    .run(id, ws.u, ws.w, id + '.mp4', id + '.mp4', seconds);
  return id;
}
// A play_start recorded live, its play_end lost with the link.
const openRow = (dev, contentId, startedAt, zone = null) => db.prepare(
  'INSERT INTO play_logs (device_id, content_id, zone_id, content_name, started_at) VALUES (?, ?, ?, ?, ?)',
).run(dev, contentId, zone, 'qa.mp4', startedAt).lastInsertRowid;
const row = (id) => db.prepare('SELECT * FROM play_logs WHERE id = ?').get(id);
function backfill(dev, plays) {
  const replies = [];
  const ctx = { reply: (ev, p) => replies.push([ev, p]), session: {} };
  setupDeviceSocket.applyPlayerEvent('play-event', dev, { device_id: dev, event: 'play_offline', plays: plays.map((p) => ({ client_event_id: uid('e'), completed: true, ...p })) }, ctx);
  return replies;
}

test('THE BUG: a clip the sweep closed at its ceiling is shortened by the late backfill', () => {
  const ws = mkWorkspace();
  const dev = mkDevice(ws);
  const clip = mkContent(ws, 12);
  const imgB = mkContent(ws, 0);
  const t0 = now() - 300;
  const id = openRow(dev, clip, t0);

  // The player is still away: the sweep closes the clip at 12 + 60 s.
  assert.ok(expireStrandedPlays(db, { now: t0 + 12 + INFER_GRACE_SEC + 5 }) >= 1);
  assert.equal(row(id).ended_at, t0 + 72);
  assert.equal(row(id).duration_sec, 72);

  // It reconnects and flushes: imgB started 12 s into the clip, then imgA.
  const replies = backfill(dev, [
    { content_id: imgB, content_name: 'imgB', started_at: t0 + 12, ended_at: t0 + 22 },
    { content_name: 'imgA', started_at: t0 + 22, ended_at: t0 + 32 },
  ]);
  assert.equal(replies[0][1].written, 2);
  const r = row(id);
  assert.equal(r.ended_at, t0 + 12, 'ends where the next play started');
  assert.equal(r.duration_sec, 12, 'the outage is no longer credited as playback');
  assert.equal(r.completed, 0, 'still not claimed as completed');
});

test('only once: a later flush with an even earlier start does not move it again', () => {
  const ws = mkWorkspace();
  const dev = mkDevice(ws);
  const clip = mkContent(ws, 12);
  const t0 = now() - 300;
  const id = openRow(dev, clip, t0);
  expireStrandedPlays(db, { now: t0 + 100 });
  backfill(dev, [{ content_name: 'imgB', started_at: t0 + 10, ended_at: t0 + 20 }]);
  assert.equal(row(id).duration_sec, 10);
  backfill(dev, [{ content_name: 'late', started_at: t0 + 4, ended_at: t0 + 9 }]);
  assert.equal(row(id).duration_sec, 10, 'the corrected row no longer has the sweep\'s signature');
  assert.equal(correctSweptPlays(db, dev, t0), 0);
});

test('bounded: nothing at or before the start, nothing after the sweep\'s end, other zones ignored', () => {
  const ws = mkWorkspace();
  const dev = mkDevice(ws);
  const clip = mkContent(ws, 12);
  const t0 = now() - 300;
  const a = openRow(dev, clip, t0, 'zone-a');
  expireStrandedPlays(db, { now: t0 + 100 });
  // Another zone's play inside the clip, a same-start play and one after the ceiling: none is evidence.
  backfill(dev, [
    { content_name: 'other zone', zone_id: 'zone-b', started_at: t0 + 5, ended_at: t0 + 15 },
    { content_name: 'same start', zone_id: 'zone-a', started_at: t0, ended_at: t0 + 3 },
    { content_name: 'after', zone_id: 'zone-a', started_at: t0 + 72, ended_at: t0 + 80 },
  ]);
  assert.equal(row(a).ended_at, t0 + 72, 'left at the sweep\'s end');
  assert.equal(row(a).duration_sec, 72);
});

test('a row the player closed itself, or one never swept, is not touched', () => {
  const ws = mkWorkspace();
  const dev = mkDevice(ws);
  const clip = mkContent(ws, 12);
  const t0 = now() - 300;
  // Closed by a play_end at 72 s but completed: not the sweep's signature.
  const done = db.prepare('INSERT INTO play_logs (device_id, content_id, content_name, started_at, ended_at, duration_sec, completed) VALUES (?, ?, ?, ?, ?, ?, 1)')
    .run(dev, clip, 'qa.mp4', t0, t0 + 72, 72).lastInsertRowid;
  // Closed at 40 s with completed 0: not at the ceiling either.
  const short = db.prepare('INSERT INTO play_logs (device_id, content_id, content_name, started_at, ended_at, duration_sec, completed) VALUES (?, ?, ?, ?, ?, ?, 0)')
    .run(dev, clip, 'qa.mp4', t0 + 100, t0 + 140, 40).lastInsertRowid;
  backfill(dev, [
    { content_name: 'x', started_at: t0 + 30, ended_at: t0 + 35 },
    { content_name: 'y', started_at: t0 + 120, ended_at: t0 + 125 },
  ]);
  assert.equal(row(done).duration_sec, 72);
  assert.equal(row(short).duration_sec, 40);
});

test('a flush far later than the swept row leaves it alone (the lookup is a bounded range)', () => {
  const ws = mkWorkspace();
  const dev = mkDevice(ws);
  const clip = mkContent(ws, 12);
  const t0 = now() - 20000;
  const id = openRow(dev, clip, t0);
  expireStrandedPlays(db, { now: t0 + 100 });
  // Evidence from hours later cannot have ended a clip that stopped long before.
  assert.equal(correctSweptPlays(db, dev, t0 + 10000), 0);
  assert.equal(row(id).duration_sec, 72);
  assert.equal(correctSweptPlays(db, dev, null), 0, 'no flush start, nothing to do');
});
