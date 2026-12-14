'use strict';

/*
 * QA pass 7: a new player takes the place of
 *   - fresh7-2: a screen a whole-server restore brought back. The restore leaves them 'offline'
 *     (lib/trust/import-restore.js), and only 'provisioning' screens counted as waiting for a
 *     player, so the restored owner had no "Pair a player" and no "Takes the place of". Keyed on
 *     "never had a player" now (no token, never seen), whatever the status, and a real offline
 *     screen is never taken for one.
 *   - friction: a dead screen or wall panel. An OFFLINE screen that had a player is offered in Add
 *     screen too; replacing it (confirmed: confirm_replace) moves its wall seat, playlist and the
 *     rest onto the new player with the same swap, and removes the old row. An online screen is not.
 *
 * Full path against a real server process and simulated players (socket.io client on /device).
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const ioClient = require('socket.io-client');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DATA_DIR = path.join(os.tmpdir(), 'st-qa7repl-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';
let proc, BASE, db;

const call = async (token, method, p, body, extra = {}) => {
  const res = await fetch(BASE + p, { method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, body: json };
};
async function register() {
  const xff = `198.18.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}`;
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
    body: JSON.stringify({ email: 'x' + crypto.randomBytes(4).toString('hex') + '@example.com', password: 'Passw0rd123', name: 'X' }) })).json();
  return { token: reg.token, userId: reg.user.id, wsId: reg.current_workspace_id };
}

/** A player that makes its own code, as every player does, and records what the server sends it. */
function startPlayer(code) {
  const sock = ioClient(`${BASE}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
  const got = { registered: null, authError: null, paired: null, updates: [] };
  sock.on('connect', () => sock.emit('device:register', { pairing_code: code, device_info: { app_version: 'test', screen_width: 1920, screen_height: 1080 } }));
  sock.on('device:registered', (d) => { got.registered = d; });
  sock.on('device:auth-error', (d) => { got.authError = d; });
  sock.on('device:paired', (d) => { got.paired = d; });
  sock.on('device:playlist-update', (p) => { got.updates.push(p); });
  return { sock, got };
}
async function until(fn, ms = 5000) {
  for (let t = 0; t < ms; t += 50) { if (fn()) return true; await sleep(50); }
  return false;
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
});

after(() => { try { db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } });

const xffFor = () => ({ 'X-Forwarded-For': '203.0.113.' + crypto.randomInt(1, 255) });
function screenRow(a, name, fields) {
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, last_heartbeat, client_type, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, 'apk', strftime('%s','now'))`)
    .run(id, name, fields.status, a.wsId, a.userId, fields.token || null, fields.seen || null);
  return id;
}

test('fresh7-2: a restored screen (offline, never had a player) waits for a player; a real offline screen does not', async () => {
  const a = await register();
  const restored = screenRow(a, 'Restored', { status: 'offline' });
  const dead = screenRow(a, 'Dead', { status: 'offline', token: crypto.randomBytes(32).toString('hex'), seen: 1700000000 });
  const live = screenRow(a, 'Live', { status: 'online', token: crypto.randomBytes(32).toString('hex'), seen: Math.floor(Date.now() / 1000) });
  const list = (await call(a.token, 'GET', '/api/devices')).body;
  const by = Object.fromEntries(list.map((d) => [d.id, d]));
  assert.equal(by[restored].waiting_for_player, true, 'the restored screen waits for a player');
  assert.equal(by[restored].replaceable_offline, false);
  assert.equal(by[dead].waiting_for_player, false, 'a real offline screen is not waiting');
  assert.equal(by[dead].replaceable_offline, true, 'but it can be replaced');
  assert.equal(by[live].waiting_for_player, false);
  assert.equal(by[live].replaceable_offline, false);

  const code = String(crypto.randomInt(100000, 1000000));
  const p = startPlayer(code);
  try {
    assert.ok(await until(() => p.got.registered), JSON.stringify(p.got.authError));
    const pr = await call(a.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: restored }, xffFor());
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.equal(pr.body.name, 'Restored');
    assert.equal(db.prepare('SELECT 1 FROM devices WHERE id = ?').get(restored), undefined, 'the placeholder is gone');
  } finally { p.sock.close(); }
});

test('friction: a new player replaces a dead wall panel (confirmed); an online screen cannot be replaced', async () => {
  const a = await register();
  const tok = () => crypto.randomBytes(32).toString('hex');
  const left = screenRow(a, 'Wall left', { status: 'online', token: tok(), seen: Math.floor(Date.now() / 1000) });
  const right = screenRow(a, 'Wall right', { status: 'offline', token: tok(), seen: 1700000000 });
  const pl = await call(a.token, 'POST', '/api/playlists', { name: 'WALL LOOP' });
  const w = await call(a.token, 'POST', '/api/walls', { name: 'BACK WALL', grid_cols: 2, grid_rows: 1 });
  await call(a.token, 'PUT', `/api/walls/${w.body.id}/devices`, { devices: [
    { device_id: left, grid_col: 0, grid_row: 0, canvas_x: 0, canvas_y: 0, canvas_width: 640, canvas_height: 360 },
    { device_id: right, grid_col: 1, grid_row: 0, canvas_x: 640, canvas_y: 0, canvas_width: 640, canvas_height: 360 },
  ] });
  await call(a.token, 'PUT', `/api/walls/${w.body.id}`, { playlist_id: pl.body.id, leader_device_id: right });
  // A wall panel is scheduled through its wall; its screen-level override is what moves with it.
  db.prepare("UPDATE devices SET orientation = 'landscape-flipped', notes = 'NIGHT SHIFT PANEL' WHERE id = ?").run(right);

  const code = String(crypto.randomInt(100000, 1000000));
  const p = startPlayer(code);
  try {
    assert.ok(await until(() => p.got.registered), JSON.stringify(p.got.authError));
    const playerId = p.got.registered.device_id;
    const xff = xffFor();

    const online = await call(a.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: left, confirm_replace: true }, xff);
    assert.equal(online.status, 409, 'an online screen is not replaced');
    assert.equal(online.body.code, 'NOT_WAITING');

    const unconfirmed = await call(a.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: right }, xff);
    assert.equal(unconfirmed.status, 409, JSON.stringify(unconfirmed.body));
    assert.equal(unconfirmed.body.code, 'CONFIRM_REPLACE');
    assert.equal(db.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(playerId).workspace_id, null, 'nothing was claimed');
    assert.ok(db.prepare('SELECT 1 FROM devices WHERE id = ?').get(right), 'and the old screen is still there');

    const pr = await call(a.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: right, confirm_replace: true }, xff);
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.equal(pr.body.id, playerId, 'the player keeps its own id');
    assert.equal(pr.body.replaced_device_id, right);
    assert.equal(pr.body.replaced_had_player, true);
    assert.equal(pr.body.name, 'Wall right', 'it takes the old screen\'s name');
    assert.equal(db.prepare('SELECT 1 FROM devices WHERE id = ?').get(right), undefined, 'the dead screen is removed');
    const seat = db.prepare('SELECT * FROM video_wall_devices WHERE device_id = ?').get(playerId);
    assert.ok(seat && seat.wall_id === w.body.id, 'its wall seat');
    assert.deepEqual([seat.grid_col, seat.canvas_x, seat.canvas_width], [1, 640, 640]);
    assert.equal(db.prepare('SELECT leader_device_id FROM video_walls WHERE id = ?').get(w.body.id).leader_device_id, playerId, 'and the leader role');
    assert.equal(db.prepare('SELECT notes FROM devices WHERE id = ?').get(playerId).notes, 'NIGHT SHIFT PANEL', 'its notes and settings');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM video_wall_devices WHERE wall_id = ?').get(w.body.id).n, 2, 'the wall keeps two panels');
  } finally { p.sock.close(); }
});
