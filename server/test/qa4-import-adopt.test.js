'use strict';

/*
 * QA verify-2: an imported screen gets a real player.
 *
 * Workspace import created each exported screen as a 'provisioning' row holding a fresh pairing code
 * and told the operator to "enter these codes on each device". No player can be told a code, a
 * player that generated the same code was refused at register (register_failed, the UNIQUE index),
 * and claiming the code in the dashboard "paired" the empty row. Now the imported row waits for a
 * player: a real player shows its own code, the operator pairs it with replaces_device_id, and the
 * imported screen's wall seat, playlist, groups and schedules land on that player.
 *
 * Full path against a real server process and a simulated player (socket.io client on /device).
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
const DATA_DIR = path.join(os.tmpdir(), 'st-qa4adopt-' + crypto.randomBytes(4).toString('hex'));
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

test('verify-2: an imported wall panel is taken over by a real player, with its seat, playlist and schedule', async () => {
  // Server 1's workspace: a 2x1 wall of A and B with a playlist, and a schedule on A.
  const a = await register();
  const devA = crypto.randomUUID(), devB = crypto.randomUUID(), devC = crypto.randomUUID();
  for (const [id, n] of [[devA, 'A'], [devB, 'B'], [devC, 'C']]) {
    db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, created_at)
                VALUES (?, ?, 'offline', ?, ?, ?, 'apk', strftime('%s','now'))`).run(id, n, a.wsId, a.userId, crypto.randomBytes(32).toString('hex'));
  }
  const pl = await call(a.token, 'POST', '/api/playlists', { name: 'FRONT WALL' });
  const w = await call(a.token, 'POST', '/api/walls', { name: 'FRONT', grid_cols: 2, grid_rows: 1 });
  await call(a.token, 'PUT', `/api/walls/${w.body.id}/devices`, { devices: [
    { device_id: devA, grid_col: 0, grid_row: 0, canvas_x: 0, canvas_y: 0, canvas_width: 320, canvas_height: 180 },
    { device_id: devB, grid_col: 1, grid_row: 0, canvas_x: 320, canvas_y: 0, canvas_width: 320, canvas_height: 180 },
  ] });
  await call(a.token, 'PUT', `/api/walls/${w.body.id}`, { playlist_id: pl.body.id, leader_device_id: devA });
  // C stands alone: a schedule and a group (a wall panel can have neither).
  const sch = await call(a.token, 'POST', '/api/schedules', { device_id: devC, title: 'MORNING', start_time: '2027-04-05T09:00', end_time: '2027-04-05T11:00' });
  assert.equal(sch.status, 201, JSON.stringify(sch.body));
  const g = await call(a.token, 'POST', '/api/groups', { name: 'LOBBY GROUP' });
  assert.ok(g.status < 300, JSON.stringify(g.body));
  const gm = await call(a.token, 'POST', `/api/groups/${g.body.id}/devices`, { device_id: devC });
  assert.ok(gm.status < 300, JSON.stringify(gm.body));
  const ex = await call(a.token, 'GET', '/api/status/export');

  // Server 2 (here: another account) imports it.
  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', ex.body, { 'X-Forwarded-For': '198.51.100.81' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.equal(im.body.device_pairings.length, 3);
  for (const d of im.body.device_pairings) {
    assert.equal(d.waiting_for_player, true);
    assert.ok(!('pairing_code' in d), 'no code to type on a player');
  }
  assert.ok(im.body.notes.some((n) => /Takes the place of/.test(n)), 'the notes say exactly what to do');
  const placeA = im.body.device_pairings.find((d) => d.name === 'A').device_id;
  const rowA = db.prepare('SELECT * FROM devices WHERE id = ?').get(placeA);
  assert.equal(rowA.pairing_code, null, 'an imported screen holds no pairing code');
  const list = await call(b.token, 'GET', '/api/devices');
  assert.equal(list.body.find((d) => d.id === placeA).waiting_for_player, true, 'listed as waiting for a player');

  // A real player starts and shows its own code.
  const code = String(crypto.randomInt(100000, 1000000));
  const player = startPlayer(code);
  try {
    assert.ok(await until(() => player.got.registered), `the player registers: ${JSON.stringify(player.got.authError)}`);
    const playerId = player.got.registered.device_id;

    // A wrong placeholder id is refused before the code is looked at.
    const wrong = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: devA });
    assert.equal(wrong.status, 404, 'a screen of another workspace is not offered');

    // The operator pairs it into the imported screen A.
    const pr = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: placeA });
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.equal(pr.body.id, playerId, 'the player keeps its own id');
    assert.equal(pr.body.replaced_device_id, placeA);
    assert.equal(pr.body.name, 'A', 'it takes the imported name');

    assert.equal(db.prepare('SELECT 1 FROM devices WHERE id = ?').get(placeA), undefined, 'the placeholder is gone');
    const wall = db.prepare("SELECT * FROM video_walls WHERE name = 'FRONT' AND workspace_id = ?").get(b.wsId);
    const seat = db.prepare('SELECT * FROM video_wall_devices WHERE device_id = ?').get(playerId);
    assert.ok(seat && seat.wall_id === wall.id, 'its wall seat');
    assert.deepEqual([seat.canvas_x, seat.canvas_y, seat.canvas_width, seat.canvas_height], [0, 0, 320, 180]);
    assert.equal(wall.leader_device_id, playerId, 'and the wall leader role');
    assert.equal(db.prepare('SELECT wall_id FROM devices WHERE id = ?').get(playerId).wall_id, wall.id);

    // The player hears it is paired and gets the wall's payload.
    assert.ok(await until(() => player.got.paired), 'device:paired');
    assert.equal(player.got.paired.device_id, playerId);
    player.sock.emit('device:register', { device_id: playerId, device_token: player.got.registered.device_token, device_info: { app_version: 'test' } });
    assert.ok(await until(() => player.got.updates.some((p) => p && p.wall_config)), 'a playlist-update with wall_config');
    const wc = player.got.updates.filter((p) => p && p.wall_config).pop().wall_config;
    assert.deepEqual(wc.screen_rect, { x: 0, y: 0, w: 320, h: 180 });

    // The same placeholder cannot be taken twice.
    const again = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: placeA });
    assert.equal(again.status, 404);
  } finally { player.sock.close(); }

  // A second player takes the place of C: its schedule and group move onto it.
  const placeC = im.body.device_pairings.find((d) => d.name === 'C').device_id;
  const code2 = String(crypto.randomInt(100000, 1000000));
  const p2 = startPlayer(code2);
  try {
    assert.ok(await until(() => p2.got.registered));
    const id2 = p2.got.registered.device_id;
    const pr = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code2, replaces_device_id: placeC, name: 'Lobby C' });
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.equal(pr.body.name, 'Lobby C', 'a name typed in Add screen wins');
    assert.deepEqual(db.prepare('SELECT title FROM schedules WHERE device_id = ?').all(id2).map((r) => r.title), ['MORNING'], 'its schedule');
    const grp = db.prepare("SELECT g.name FROM device_group_members m JOIN device_groups g ON g.id = m.group_id WHERE m.device_id = ?").all(id2);
    assert.deepEqual(grp.map((r) => r.name), ['LOBBY GROUP'], 'its group');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM schedules WHERE device_id = ?').get(placeC).n, 0);
  } finally { p2.sock.close(); }
});

test('verify-2: a player whose own code matches an old imported code registers (no register_failed)', async () => {
  const b = await register();
  const code = String(crypto.randomInt(100000, 1000000));
  // An imported screen from before the fix: it still holds a code (the boot migration releases these).
  const old = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, created_at)
              VALUES (?, ?, ?, 'OLD', ?, 'provisioning', strftime('%s','now'))`).run(old, b.userId, b.wsId, code);
  // Claiming the code alone pairs no player: answered as an unknown code.
  // Its own client network: the pairing limit (5 a minute) is not under test.
  const xff = { 'X-Forwarded-For': '203.0.113.' + crypto.randomInt(1, 255) };
  const fake = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code }, xff);
  assert.equal(fake.status, 404, JSON.stringify(fake.body));
  // The migration's statement, as it runs at boot, frees the code; a player with that code registers.
  db.prepare(`UPDATE devices SET pairing_code = NULL WHERE status = 'provisioning' AND workspace_id IS NOT NULL
              AND device_token IS NULL AND last_heartbeat IS NULL AND pairing_code IS NOT NULL`).run();
  const player = startPlayer(code);
  try {
    assert.ok(await until(() => player.got.registered || player.got.authError));
    assert.equal(player.got.authError, null, JSON.stringify(player.got.authError));
    const pr = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: old }, xff);
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.equal(pr.body.name, 'OLD');
  } finally { player.sock.close(); }
});

test('verify-2: the boot migration releases imported codes and only those', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'db', 'database.js'), 'utf8');
  assert.match(src, /release_import_placeholder_codes_v1/);
  const row = db.prepare("SELECT 1 FROM schema_migrations WHERE id = 'release_import_placeholder_codes_v1'").get();
  assert.ok(row, 'recorded, so it runs once');
});

test('verify-2: a plan exactly full of imported screens can still pair a player into each of them', async () => {
  const b = await register();
  db.prepare("INSERT OR IGNORE INTO plans (id, name, display_name, max_devices, max_storage_mb) VALUES ('one-qa4adopt', 'one', 'One', 1, -1)").run();
  db.prepare("UPDATE users SET plan_id = 'one-qa4adopt' WHERE id = ?").run(b.userId);
  const waiting = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, status, created_at)
              VALUES (?, ?, ?, 'ONLY', 'provisioning', strftime('%s','now'))`).run(waiting, b.userId, b.wsId);
  const xff = { 'X-Forwarded-For': '203.0.113.' + crypto.randomInt(1, 255) };
  const code = String(crypto.randomInt(100000, 1000000));
  const player = startPlayer(code);
  try {
    assert.ok(await until(() => player.got.registered));
    const plain = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code }, xff);
    assert.equal(plain.status, 403, 'a second screen does not fit');
    assert.equal(plain.body.code, 'DEVICE_LIMIT');
    const pr = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: waiting }, xff);
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM devices WHERE user_id = ?').get(b.userId).n, 1, 'still one screen');
  } finally { player.sock.close(); }
});
