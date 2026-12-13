'use strict';

/*
 * QA regression-p3-4: a synced group across time zones, with a group schedule on each screen's own
 * clock (no pinned zone). The London members switch at London time while the New York members are
 * still on the group playlist. One sync key per group gave the New York pair group_sync: null (or
 * a stale is_leader from before the split), so two screens on the same playlist in the same synced
 * group drifted apart. Now each playlist the group's members are on is its own cohort, synced and
 * led on its own, and the members that did not switch are pushed their new block too.
 */
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-gcohort-'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const { evaluateSchedules } = require('../services/scheduler');
const setupDeviceSocket = require('../ws/deviceSocket');
const { __test } = setupDeviceSocket;
const corp = require('../lib/corporate/resolve');
const http = require('node:http');
const { Server } = require('socket.io');
const realIo = new Server(http.createServer());
setupDeviceSocket(realIo);
after(() => realIo.close());

const U = 'u-gc', WS = 'ws-gc', O = 'o-gc', BASE = 'pl-gc-base', SCHED = 'pl-gc-sched', G = 'g-gc';
// London ids sort first, so before the split the whole group's leader is a London screen.
const LON1 = 'd-gc-a-lon1', LON2 = 'd-gc-b-lon2', NY1 = 'd-gc-c-ny1', NY2 = 'd-gc-d-ny2';
db.prepare("INSERT INTO users (id,email,password_hash,role) VALUES (?,?, 'x','user')").run(U, 'gc@t.local');
db.prepare('INSERT INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', U);
db.prepare('INSERT INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'WS');
for (const p of [BASE, SCHED]) db.prepare('INSERT INTO playlists (id,user_id,name,workspace_id) VALUES (?,?,?,?)').run(p, U, p, WS);
db.prepare(`INSERT INTO device_groups (id,name,user_id,workspace_id,playlist_id,sync_enabled)
            VALUES (?,?,?,?,?,1)`).run(G, 'Synced', U, WS, BASE);
for (const [d, tz] of [[LON1, 'Europe/London'], [LON2, 'Europe/London'], [NY1, 'America/New_York'], [NY2, 'America/New_York']]) {
  db.prepare(`INSERT INTO devices (id,name,user_id,workspace_id,status,reported_timezone,created_at,updated_at)
              VALUES (?,?,?,?,'online',?,strftime('%s','now'),strftime('%s','now'))`).run(d, d, U, WS, tz);
  db.prepare('INSERT INTO device_group_members (group_id,device_id) VALUES (?,?)').run(G, d);
}

function recordingIo() {
  const sent = new Map();
  const ns = {
    adapter: { rooms: { get: () => ({ size: 1 }) } },
    to: (room) => ({ emit: (event, payload) => { if (event === 'device:playlist-update') sent.set(room, payload); } }),
    emit() {},
  };
  return { io: { of: () => ns }, sent };
}
const resolved = (d) => db.prepare('SELECT playlist_id FROM device_resolved_playlist WHERE device_id = ?').get(d).playlist_id;
const groupSync = (d) => __test.resolveGroupSync({ playlist_id: resolved(d) }, d);
const londonStamp = (ms) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(Date.now() + ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

test('before the schedule: one cohort of four, one leader (a London screen)', () => {
  evaluateSchedules(recordingIo().io, undefined, { skipReboots: true });
  const blocks = [LON1, LON2, NY1, NY2].map(groupSync);
  assert.ok(blocks.every((b) => b && b.group_id === G));
  assert.deepEqual(blocks.map((b) => b.is_leader), [true, false, false, false]);
});

test('a London-local group schedule splits the group into two synced cohorts, each with a live leader', () => {
  // No timezone: each screen's own clock, so London is inside the window and New York is not.
  db.prepare(`INSERT INTO schedules (id,user_id,workspace_id,group_id,playlist_id,title,start_time,end_time,timezone,timezone_explicit,priority,enabled)
              VALUES ('s-gc',?,?,?,?,?,?,?,'UTC',0,0,1)`).run(U, WS, G, SCHED, 'london morning', londonStamp(-600000), londonStamp(1800000));
  const { io, sent } = recordingIo();
  evaluateSchedules(io, undefined, { skipReboots: true });

  assert.equal(resolved(LON1), SCHED); assert.equal(resolved(LON2), SCHED);
  assert.equal(resolved(NY1), BASE); assert.equal(resolved(NY2), BASE);

  const lon = [LON1, LON2].map(groupSync), ny = [NY1, NY2].map(groupSync);
  assert.ok(lon.every((b) => b && b.group_id === G), 'London pair synced on the schedule');
  assert.ok(ny.every((b) => b && b.group_id === G), 'New York pair still synced on the group playlist: ' + JSON.stringify(ny));
  assert.deepEqual(lon.map((b) => b.is_leader), [true, false]);
  assert.deepEqual(ny.map((b) => b.is_leader), [true, false], 'the New York cohort elects its own leader');

  assert.deepEqual(corp.syncMembers(db, { id: G, playlist_id: BASE }, 'd.id', BASE).map((r) => r.id), [NY1, NY2]);
  assert.deepEqual(corp.syncMembers(db, { id: G, playlist_id: BASE }, 'd.id', SCHED).map((r) => r.id), [LON1, LON2]);
  for (const d of [LON1, LON2, NY1, NY2]) assert.equal(corp.isSyncMember(db, { id: G, sync_enabled: 1, playlist_id: BASE }, d), true, d);

  // The New York screens did not switch, but their leader changed: they are pushed too, and every
  // pushed payload agrees (one leader per cohort, none stale).
  for (const d of [LON1, LON2, NY1, NY2]) assert.ok(sent.has(d), `${d} pushed`);
  const leaders = [...sent.entries()].filter(([, p]) => p.group_sync && p.group_sync.is_leader).map(([d]) => d).sort();
  assert.deepEqual(leaders, [LON1, NY1]);
});

test('when the schedule ends the group is one cohort again', () => {
  db.prepare('DELETE FROM schedules').run();
  evaluateSchedules(recordingIo().io, undefined, { skipReboots: true });
  assert.deepEqual([LON1, LON2, NY1, NY2].map((d) => groupSync(d).is_leader), [true, false, false, false]);
});
