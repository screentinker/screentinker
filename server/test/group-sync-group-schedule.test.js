'use strict';

/*
 * QA time-1: a synced group must stay synced while one of its OWN schedules runs.
 *
 * A group schedule outranks the group playlist in the resolver, so every member's resolved playlist
 * becomes the scheduled one. The sync key used to be group.playlist_id alone, so no member matched
 * and every screen got group_sync: null and played the scheduled playlist on its own clock.
 * Members on the same scheduled playlist through the same group schedule are still one group.
 */
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-gsched-'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const { evaluateSchedules } = require('../services/scheduler');
const setupDeviceSocket = require('../ws/deviceSocket');
const { __test } = setupDeviceSocket;
const http = require('node:http');
const { Server } = require('socket.io');
// buildPlaylistPayload (what the scheduler pushes) is exported once the socket module is set up.
const realIo = new Server(http.createServer());
setupDeviceSocket(realIo);
after(() => realIo.close());

const U = 'u-gs', WS = 'ws-gs', O = 'o-gs', BASE = 'pl-gs-base', SCHED = 'pl-gs-sched', G = 'g-gs';
const D1 = 'd-gs-1', D2 = 'd-gs-2';
db.prepare("INSERT INTO users (id,email,password_hash,role) VALUES (?,?, 'x','user')").run(U, 'gs@t.local');
db.prepare('INSERT INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', U);
db.prepare('INSERT INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'WS');
for (const p of [BASE, SCHED]) db.prepare('INSERT INTO playlists (id,user_id,name,workspace_id) VALUES (?,?,?,?)').run(p, U, p, WS);
db.prepare(`INSERT INTO device_groups (id,name,user_id,workspace_id,playlist_id,sync_enabled)
            VALUES (?,?,?,?,?,1)`).run(G, 'Synced', U, WS, BASE);
// D2 is inserted (and so evaluated) first, D1 (lowest id, the elected leader) second: pushing D2
// before D1's column changed told D2 it was alone, and so the leader.
for (const [d, tz] of [[D2, 'Europe/London'], [D1, 'America/New_York']]) {
  db.prepare(`INSERT INTO devices (id,name,user_id,workspace_id,status,reported_timezone,created_at,updated_at)
              VALUES (?,?,?,?,'online',?,strftime('%s','now'),strftime('%s','now'))`).run(d, d, U, WS, tz);
  db.prepare('INSERT INTO device_group_members (group_id,device_id) VALUES (?,?)').run(G, d);
}

// A /device namespace whose rooms all have a socket, recording what each screen is sent.
function recordingIo() {
  const sent = new Map();
  const ns = {
    adapter: { rooms: { get: () => ({ size: 1 }) } },
    to: (room) => ({ emit: (event, payload) => { if (event === 'device:playlist-update') sent.set(room, payload); } }),
    emit() {},
  };
  return { io: { of: () => ns }, sent };
}

const payloadGroupSync = (d) => __test.resolveGroupSync(
  { playlist_id: db.prepare('SELECT playlist_id FROM device_resolved_playlist WHERE device_id = ?').get(d).playlist_id }, d);

test('base playlist: one leader, one follower', () => {
  const a = payloadGroupSync(D1), b = payloadGroupSync(D2);
  assert.equal(a.group_id, G); assert.equal(b.group_id, G);
  assert.equal(a.is_leader, true); assert.equal(b.is_leader, false);
});

test('a running group schedule keeps the group synced, and every pushed payload agrees on the leader', () => {
  const iso = (ms) => new Date(Date.now() + ms).toISOString();
  // Etc/UTC pinned: both members switch on the same minute whatever zone they report.
  const utcStamp = (ms) => iso(ms).slice(0, 16);
  db.prepare(`INSERT INTO schedules (id,user_id,group_id,playlist_id,title,start_time,end_time,timezone,timezone_explicit,priority,enabled)
              VALUES ('s-gs',?,?,?,?,?,?,'Etc/UTC',1,0,1)`).run(U, G, SCHED, 'window', utcStamp(-600000), utcStamp(3600000));
  const { io, sent } = recordingIo();
  evaluateSchedules(io, undefined, { skipReboots: true });

  for (const d of [D1, D2]) {
    assert.equal(db.prepare('SELECT playlist_id FROM device_resolved_playlist WHERE device_id = ?').get(d).playlist_id, SCHED);
  }
  const a = payloadGroupSync(D1), b = payloadGroupSync(D2);
  assert.ok(a && b, 'a group schedule dropped the members out of sync (group_sync null)');
  assert.equal(a.group_id, G); assert.equal(b.group_id, G);
  assert.equal(a.is_leader, true); assert.equal(b.is_leader, false);

  // The pushes happen after BOTH columns are written, so neither is told a stale membership.
  assert.equal(sent.size, 2);
  const leaders = [...sent.values()].filter((p) => p.group_sync && p.group_sync.is_leader);
  assert.equal(leaders.length, 1, 'exactly one pushed payload names itself leader');
  for (const p of sent.values()) assert.equal(p.group_sync && p.group_sync.group_id, G);
});

test('a member on a playlist of its own (device schedule) is still out of the sync group', () => {
  const OTHER = 'pl-gs-other';
  db.prepare('INSERT INTO playlists (id,user_id,name,workspace_id) VALUES (?,?,?,?)').run(OTHER, U, OTHER, WS);
  const s = new Date(Date.now() - 600000).toISOString().slice(0, 16), e = new Date(Date.now() + 3600000).toISOString().slice(0, 16);
  db.prepare(`INSERT INTO schedules (id,user_id,device_id,playlist_id,title,start_time,end_time,timezone,timezone_explicit,priority,enabled)
              VALUES ('s-gs-dev',?,?,?,?,?,?,'Etc/UTC',1,0,1)`).run(U, D2, OTHER, 'own', s, e);
  evaluateSchedules(recordingIo().io, undefined, { skipReboots: true });
  assert.equal(payloadGroupSync(D2), null);
  const a = payloadGroupSync(D1);
  assert.equal(a.group_id, G);
  db.prepare("DELETE FROM schedules WHERE id = 's-gs-dev'").run();
});

test('when the schedule ends the group syncs on its own playlist again', () => {
  db.prepare('DELETE FROM schedules').run();
  evaluateSchedules(recordingIo().io, undefined, { skipReboots: true });
  const a = payloadGroupSync(D1), b = payloadGroupSync(D2);
  assert.equal(a.is_leader, true); assert.equal(b.is_leader, false);
  assert.equal(db.prepare('SELECT playlist_id FROM device_resolved_playlist WHERE device_id = ?').get(D1).playlist_id, BASE);
});
