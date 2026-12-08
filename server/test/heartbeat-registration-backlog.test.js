'use strict';

/*
 * A mass reconnect (a network drop, a server restart) used to make the offline sweep report screens
 * that were on their way back: "Stopped sending heartbeats" for 1,224 to 1,433 screens in a
 * 6,000-screen storm on alpha, 2,854 of 3,000 in a throttled local one. The sweep now pauses while
 * the fleet is reconnecting: after a mass disconnect, after a server start, or while sockets are
 * connected but not yet registered. It resumes when the fleet is back or after 3 minutes.
 */
const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-hb-backlog-'));
process.env.DATA_DIR = tmp;
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { db } = require('../db/database');
const heartbeat = require('../services/heartbeat');
const { MASS_WINDOW_MS, BACKLOG_MAX_MS } = heartbeat._BACKLOG;

const stale = () => Math.floor(Date.now() / 1000) - 3600;   // last heard from an hour ago
function nsWith(pendingCount, extra = []) {
  const sockets = new Map();
  for (let i = 0; i < pendingCount; i++) sockets.set(`pending-${i}`, {});
  for (const id of extra) sockets.set(id, {});
  return { sockets, to: () => ({ emit() {} }), adapter: { rooms: new Map() } };
}
const status = (id) => db.prepare('SELECT status FROM devices WHERE id = ?').get(id).status;
const incidents = (id) => db.prepare("SELECT COUNT(*) AS n FROM device_events WHERE device_id = ? AND reason = 'heartbeat_timeout'").get(id).n;
function onlineDevice(id) {
  db.prepare("INSERT OR REPLACE INTO devices (id, name, status, last_heartbeat) VALUES (?, ?, 'online', ?)").run(id, id, stale());
}
// A fleet of n registered screens, each on its own live socket.
function fleet(prefix, n) {
  const ids = [];
  for (let i = 0; i < n; i++) { heartbeat.registerConnection(`${prefix}-${i}`, `sock-${prefix}-${i}`); ids.push(`sock-${prefix}-${i}`); }
  return { sockets: ids, drop: (k) => { for (let i = 0; i < k; i++) heartbeat.removeConnection(`${prefix}-${i}`); },
    rejoin: (k) => { for (let i = 0; i < k; i++) heartbeat.registerConnection(`${prefix}-${i}`, `sock-${prefix}-${i}`); },
    clear: () => { for (let i = 0; i < n; i++) heartbeat.removeConnection(`${prefix}-${i}`); } };
}
let saved;
const quiet = (fn) => { saved = console.log; console.log = () => {}; try { return fn(); } finally { console.log = saved; } };
const tick = (ns) => quiet(() => heartbeat._heartbeatTickForTests({ of: () => ns }, ns));
const check = (ns, now, online) => quiet(() => heartbeat.registrationBacklog(ns, now, online));

beforeEach(() => { heartbeat._resetBacklogForTests(); });

test('a mass disconnect pauses the sweep: a silent screen is NOT reported while the fleet reconnects', () => {
  const f = fleet('md', 200);
  const t0 = Date.now();
  assert.equal(check(nsWith(0, f.sockets), t0).deferring, false, 'a calm fleet does not pause');
  for (let i = 0; i < 60; i++) heartbeat.noteDeviceDisconnect(t0 + 1000);   // 60 of 200 drop
  f.drop(60);
  onlineDevice('md-waiting');
  tick(nsWith(0, f.sockets.slice(60)));
  assert.equal(status('md-waiting'), 'online');
  assert.equal(incidents('md-waiting'), 0, 'no "Stopped sending heartbeats" incident');
  f.clear();
});

test('the pause ends as soon as the fleet is back, and then a screen that never came back is reported', () => {
  const f = fleet('rb', 200);
  const t0 = Date.now();
  check(nsWith(0, f.sockets), t0);                       // calm: remembers 200 screens
  for (let i = 0; i < 60; i++) heartbeat.noteDeviceDisconnect(t0);
  f.drop(60);
  assert.equal(check(nsWith(0, f.sockets.slice(60)), t0 + 1000).deferring, true);
  f.rejoin(55);                                          // 195 of 200 = 97.5% back
  assert.equal(check(nsWith(0, f.sockets), t0 + MASS_WINDOW_MS + 5000).deferring, false, 'fleet back: resumed');
  onlineDevice('rb-gone');
  tick(nsWith(0, f.sockets));
  assert.equal(status('rb-gone'), 'offline');
  assert.equal(incidents('rb-gone'), 1);
  f.clear();
});

test('ordinary churn does not pause anything', () => {
  const f = fleet('ch', 1000);
  const t0 = Date.now();
  check(nsWith(0, f.sockets), t0);
  for (let i = 0; i < 30; i++) heartbeat.noteDeviceDisconnect(t0);   // 30 of 1,000 = 3% < 10%
  assert.equal(check(nsWith(0, f.sockets), t0 + 1000).deferring, false);
  heartbeat._resetBacklogForTests();
  for (let i = 0; i < 10; i++) heartbeat.noteDeviceDisconnect(t0);   // 10 of a tiny fleet: under the minimum
  assert.equal(check(nsWith(0, f.sockets.slice(0, 20)), t0 + 1000).deferring, false);
  onlineDevice('ch-dead');
  tick(nsWith(3));
  assert.equal(status('ch-dead'), 'offline', 'a dead screen is still reported in normal times');
  f.clear();
});

test('a server start pauses until the screens that were online are back', () => {
  heartbeat._resetBacklogForTests({ boot: true });
  const { bootAt } = heartbeat._BACKLOG;
  const now = Math.max(Date.now(), bootAt + 1000);
  if (now - bootAt >= BACKLOG_MAX_MS) return;   // this process is older than the window; covered by the time-limit test
  assert.equal(check(nsWith(0), now, 100).deferring, true, '100 were online before the start, none back yet');
  const f = fleet('boot', 96);
  assert.equal(check(nsWith(0, f.sockets), now + 1000, 100).deferring, false, '96 of 100 back: resumed');
  f.clear();
});

test('a start with nobody online before it does not pause', () => {
  heartbeat._resetBacklogForTests({ boot: true });
  assert.equal(check(nsWith(0), Date.now(), 0).deferring, false);
});

test('the pause is capped at 3 minutes, and a fleet that keeps flapping cannot start another until it calms down', () => {
  const f = fleet('cap', 200);
  const t0 = Date.now();
  check(nsWith(0, f.sockets), t0);
  f.drop(100);
  const storm = (at) => { for (let i = 0; i < 100; i++) heartbeat.noteDeviceDisconnect(at); };
  storm(t0);
  assert.equal(check(nsWith(0, f.sockets.slice(100)), t0 + 1000).deferring, true);
  storm(t0 + 2 * 60 * 1000);
  assert.equal(check(nsWith(0, f.sockets.slice(100)), t0 + 2 * 60 * 1000).deferring, true, 'still inside the 3 minutes');
  storm(t0 + BACKLOG_MAX_MS + 2000);
  assert.equal(check(nsWith(0, f.sockets.slice(100)), t0 + BACKLOG_MAX_MS + 2000).deferring, false, 'time limit reached');
  storm(t0 + BACKLOG_MAX_MS + 12000);
  assert.equal(check(nsWith(0, f.sockets.slice(100)), t0 + BACKLOG_MAX_MS + 12000).deferring, false, 'still flapping: no new pause');
  const calm = t0 + BACKLOG_MAX_MS + 60000;              // no drops in the last 30 s
  assert.equal(check(nsWith(0, f.sockets.slice(100)), calm).deferring, false);
  storm(calm + 1000);
  assert.equal(check(nsWith(0, f.sockets.slice(100)), calm + 1000).deferring, true, 'calmed down: the next storm pauses again');
  f.clear();
});

test('sockets connected but not yet registered also pause the sweep; a few strays do not', () => {
  onlineDevice('pend-waiting');
  tick(nsWith(40));
  assert.equal(status('pend-waiting'), 'online');
  heartbeat._resetBacklogForTests();
  onlineDevice('pend-dead');
  tick(nsWith(3));
  assert.equal(status('pend-dead'), 'offline');
});

test('the /device disconnect handler feeds the mass-disconnect signal', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'ws', 'deviceSocket.js'), 'utf8');
  const i = src.indexOf('offline transition deferred');
  assert.ok(i > 0);
  assert.match(src.slice(i, i + 400), /heartbeat\.noteDeviceDisconnect\(\)/);
});
