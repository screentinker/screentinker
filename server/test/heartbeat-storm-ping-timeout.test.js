'use strict';

/*
 * In a 6,000-screen storm on alpha, about 4,000 clients gave up with a client-side "ping timeout"
 * and reconnected again: through the proxy, pings to screens still queued behind thousands of
 * registrations arrived after the 45 s the handshake allows. While the heartbeat sweep is paused for
 * a mass reconnect, new handshakes now get config.stormPingTimeout (120 s), restored afterwards.
 * Checked against a real Socket.IO server and client: the value is what the client is TOLD.
 */
const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-hb-ping-'));
process.env.DATA_DIR = tmp;

const config = require('../config');
const heartbeat = require('../services/heartbeat');
const { Server } = require('socket.io');
const { io: connect } = require('socket.io-client');

let httpServer, io, url;
before(async () => {
  httpServer = http.createServer();
  io = new Server(httpServer, { pingInterval: config.pingInterval, pingTimeout: config.pingTimeout });
  io.of('/device');
  await new Promise((r) => httpServer.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${httpServer.address().port}/device`;
  heartbeat._setIoForTests(io);
});
after(async () => {
  heartbeat._resetBacklogForTests();
  heartbeat._setIoForTests(null);
  io.close();
  await new Promise((r) => httpServer.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

// The pingTimeout a freshly connected client was told in its handshake.
async function handshakeTimeout() {
  const s = connect(url, { transports: ['websocket'], reconnection: false });
  await new Promise((resolve, reject) => { s.on('connect', resolve); s.on('connect_error', reject); });
  const told = s.io.engine._pingTimeout;
  s.close();
  return told;
}
const quiet = (fn) => { const l = console.log; console.log = () => {}; try { return fn(); } finally { console.log = l; } };
function fleet(n) {
  const ids = [];
  for (let i = 0; i < n; i++) { heartbeat.registerConnection(`sp-${i}`, `sock-sp-${i}`); ids.push(`sock-sp-${i}`); }
  const ns = (k) => ({ sockets: new Map(ids.slice(k).map((id) => [id, {}])) });
  return { ns, drop: (k) => { for (let i = 0; i < k; i++) heartbeat.removeConnection(`sp-${i}`); },
    rejoin: (k) => { for (let i = 0; i < k; i++) heartbeat.registerConnection(`sp-${i}`, `sock-sp-${i}`); },
    clear: () => { for (let i = 0; i < n; i++) heartbeat.removeConnection(`sp-${i}`); } };
}

test('outside a storm, a client is told the normal ping timeout', async () => {
  heartbeat._resetBacklogForTests();
  assert.equal(await handshakeTimeout(), config.pingTimeout);
});

test('during a mass-reconnect pause, a new client is told the storm timeout, and the normal one comes back after', async () => {
  heartbeat._resetBacklogForTests();
  assert.ok(config.stormPingTimeout > config.pingTimeout);
  const f = fleet(200);
  const t0 = Date.now();
  quiet(() => heartbeat.registrationBacklog(f.ns(0), t0));            // calm: 200 screens
  for (let i = 0; i < 80; i++) heartbeat.noteDeviceDisconnect(t0);
  f.drop(80);
  assert.equal(quiet(() => heartbeat.registrationBacklog(f.ns(80), t0 + 1000)).deferring, true);
  assert.equal(io.engine.opts.pingTimeout, config.stormPingTimeout, 'the server waits longer for pongs too');
  assert.equal(await handshakeTimeout(), config.stormPingTimeout, 'a screen reconnecting now is told the long timeout');

  f.rejoin(80);
  assert.equal(quiet(() => heartbeat.registrationBacklog(f.ns(0), t0 + 40000)).deferring, false, 'fleet back');
  assert.equal(io.engine.opts.pingTimeout, config.pingTimeout);
  assert.equal(await handshakeTimeout(), config.pingTimeout, 'and normal detection is back for the next one');
  f.clear();
});

test('the time limit also restores it', () => {
  heartbeat._resetBacklogForTests();
  const f = fleet(200);
  const t0 = Date.now();
  quiet(() => heartbeat.registrationBacklog(f.ns(0), t0));
  for (let i = 0; i < 80; i++) heartbeat.noteDeviceDisconnect(t0);
  f.drop(80);
  quiet(() => heartbeat.registrationBacklog(f.ns(80), t0 + 1000));
  assert.equal(io.engine.opts.pingTimeout, config.stormPingTimeout);
  quiet(() => heartbeat.registrationBacklog(f.ns(80), t0 + heartbeat._BACKLOG.BACKLOG_MAX_MS + 2000));
  assert.equal(io.engine.opts.pingTimeout, config.pingTimeout);
  f.clear();
});

test('STORM_PING_TIMEOUT=0 turns it off', () => {
  heartbeat._resetBacklogForTests();
  const saved = config.stormPingTimeout;
  config.stormPingTimeout = 0;
  try {
    const f = fleet(200);
    const t0 = Date.now();
    quiet(() => heartbeat.registrationBacklog(f.ns(0), t0));
    for (let i = 0; i < 80; i++) heartbeat.noteDeviceDisconnect(t0);
    f.drop(80);
    assert.equal(quiet(() => heartbeat.registrationBacklog(f.ns(80), t0 + 1000)).deferring, true, 'the sweep still pauses');
    assert.equal(io.engine.opts.pingTimeout, config.pingTimeout, 'but the ping timeout is left alone');
    f.clear();
  } finally { config.stormPingTimeout = saved; heartbeat._resetBacklogForTests(); }
});
