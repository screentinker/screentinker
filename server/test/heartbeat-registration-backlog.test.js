'use strict';

/*
 * A mass reconnect queues thousands of device:register messages. A screen whose new socket is
 * connected but whose register is still in that queue has no registered socket yet, and the offline
 * sweep used to judge it by its pre-outage heartbeat: on alpha a 6,000-screen storm marked 1,224
 * screens offline ("Stopped sending heartbeats", one incident each) seconds before they registered.
 * While sockets are waiting to register, the sweep pauses, for at most a few minutes.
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
let quiet;
beforeEach(() => { heartbeat._resetBacklogForTests(); });
// The backlog log lines are expected here; keep the test output readable.
const mute = () => { quiet = console.log; console.log = () => {}; };
const unmute = () => { console.log = quiet; };

test('while sockets are waiting to register, a silent screen is NOT marked offline', () => {
  onlineDevice('bl-waiting');
  const ns = nsWith(40);                        // 40 connected sockets, none registered yet
  mute(); try { heartbeat._heartbeatTickForTests({ of: () => ns }, ns); } finally { unmute(); }
  assert.equal(status('bl-waiting'), 'online');
  assert.equal(incidents('bl-waiting'), 0, 'no "Stopped sending heartbeats" incident');
});

test('a few stray unregistered sockets do not pause anything', () => {
  onlineDevice('bl-dead');
  const ns = nsWith(3);
  mute(); try { heartbeat._heartbeatTickForTests({ of: () => ns }, ns); } finally { unmute(); }
  assert.equal(status('bl-dead'), 'offline');
  assert.equal(incidents('bl-dead'), 1);
});

test('registered sockets are not counted as a backlog', () => {
  const ids = [];
  for (let i = 0; i < 40; i++) { heartbeat.registerConnection(`bl-reg-${i}`, `sock-reg-${i}`); ids.push(`sock-reg-${i}`); }
  const r = heartbeat.registrationBacklog(nsWith(0, ids));
  assert.equal(r.pending, 0);
  assert.equal(r.deferring, false);
  for (let i = 0; i < 40; i++) heartbeat.removeConnection(`bl-reg-${i}`);
});

test('a small share of a big fleet is not a backlog either', () => {
  const ids = [];
  for (let i = 0; i < 3000; i++) { heartbeat.registerConnection(`bl-big-${i}`, `sock-big-${i}`); ids.push(`sock-big-${i}`); }
  const r = heartbeat.registrationBacklog(nsWith(30, ids));   // 30 of 3,030 = 1% (< 2%)
  assert.equal(r.pending, 30);
  assert.equal(r.deferring, false);
  for (let i = 0; i < 3000; i++) heartbeat.removeConnection(`bl-big-${i}`);
});

test('the pause is capped: a backlog that never drains stops hiding outages after 3 minutes', () => {
  const ns = nsWith(40);
  const t0 = Date.now();
  mute();
  try {
    assert.equal(heartbeat.registrationBacklog(ns, t0).deferring, true);
    assert.equal(heartbeat.registrationBacklog(ns, t0 + 2 * 60 * 1000).deferring, true);
    assert.equal(heartbeat.registrationBacklog(ns, t0 + 3 * 60 * 1000 + 1).deferring, false);
    // Once it drains, the next backlog gets a fresh pause.
    assert.equal(heartbeat.registrationBacklog(nsWith(0), t0 + 4 * 60 * 1000).deferring, false);
    assert.equal(heartbeat.registrationBacklog(ns, t0 + 5 * 60 * 1000).deferring, true);
  } finally { unmute(); }
});

test('after the queue drains, a screen that never came back is marked offline', () => {
  onlineDevice('bl-gone');
  const busy = nsWith(40);
  mute(); try { heartbeat._heartbeatTickForTests({ of: () => busy }, busy); } finally { unmute(); }
  assert.equal(status('bl-gone'), 'online', 'paused while the backlog lasted');
  const drained = nsWith(0);
  mute(); try { heartbeat._heartbeatTickForTests({ of: () => drained }, drained); } finally { unmute(); }
  assert.equal(status('bl-gone'), 'offline');
  assert.equal(incidents('bl-gone'), 1);
});
