'use strict';

/*
 * Per-display preview mode (lib/device-preview.js) and the Remote / Terminal switches
 * (lib/device-remote-access.js).
 *
 * End-to-end on a real server, because what matters is the wiring: a real dashboard socket asks,
 * and the assertion is on what the DEVICE received and what the server stored and serves. Hiding
 * the dashboard's polling is not enforcement; the server must refuse a client that keeps asking.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { io } = require('socket.io-client');
const { freePort } = require('./helpers/free-port');
const preview = require('../lib/device-preview');

const DATA_DIR = path.join(os.tmpdir(), 'st-preview-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A tiny but real JPEG is not needed: the server stores and relays the base64 as it is.
const FRAME = Buffer.alloc(300, 7).toString('base64');

let proc, BASE, jwt, workspaceId, otherJwt, db;

const MODES = { 'd-auto': 'auto', 'd-manual': 'manual', 'd-off': 'off', 'd-switch': 'auto' };

before(async () => {
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', LIVE_VIDEO_ENABLED: 'true', GO2RTC_URL: '' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) break; } catch { /* booting */ }
    await sleep(150);
  }
  const register = (email, ip) => fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email, password: 'PreviewPassw0rd!', name: 'Preview' }),
  }).then((r) => r.json());
  const reg = await register('preview@test.local', '203.0.113.11');
  jwt = reg.token;
  workspaceId = reg.current_workspace_id;
  otherJwt = (await register('other-preview@test.local', '203.0.113.12')).token;

  db = new Database(DBPATH);
  const ins = db.prepare(`INSERT INTO devices
    (id, user_id, workspace_id, name, pairing_code, status, client_type, android_version, device_token, preview_mode)
    VALUES (?, ?, ?, ?, ?, 'online', 'apk', '14', ?, ?)`);
  let n = 0;
  for (const [id, mode] of Object.entries(MODES)) ins.run(id, reg.user.id, workspaceId, id, String(910001 + n++), 'tok-' + id, mode);
  // Two panels that declare the whole remote and terminal surface: one with both switches off, one
  // left at the default, so a difference in outcome can only come from the switches.
  const caps = JSON.stringify(['remote.stream', 'remote.input', 'remote.screenshot', 'system.shell', 'system.pty']);
  const insCaps = db.prepare(`INSERT INTO devices
    (id, user_id, workspace_id, name, pairing_code, status, client_type, android_version, device_token, capabilities, remote_enabled, terminal_enabled)
    VALUES (?, ?, ?, ?, ?, 'online', 'apk', '14', ?, ?, ?, ?)`);
  insCaps.run('d-locked', reg.user.id, workspaceId, 'd-locked', '910101', 'tok-d-locked', caps, 0, 0);
  insCaps.run('d-open', reg.user.id, workspaceId, 'd-open', '910102', 'tok-d-open', caps, 1, 1);
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
});

const api = (method, url, body, token = jwt) => fetch(BASE + url, {
  method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  ...(body ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

function dashboard() {
  return new Promise((resolve, reject) => {
    const s = io(`${BASE}/dashboard`, { transports: ['websocket'], auth: { token: jwt }, reconnection: false });
    const frames = [];
    s.on('dashboard:screenshot-ready', (d) => frames.push(d.device_id));
    s.on('connect', () => resolve({ sock: s, frames }));
    s.on('connect_error', reject);
  });
}

function device(deviceId) {
  return new Promise((resolve, reject) => {
    const s = io(`${BASE}/device`, { transports: ['websocket'], reconnection: false });
    const got = [];
    for (const ev of ['screenshot-request', 'remote-start', 'remote-stop', 'remote-touch', 'remote-key', 'pty-open', 'command']) {
      s.on('device:' + ev, () => got.push(ev));
    }
    s.on('connect', () => s.emit('device:register', { device_id: deviceId, device_token: 'tok-' + deviceId }));
    s.on('device:registered', () => resolve({ sock: s, got }));
    s.on('connect_error', reject);
    setTimeout(() => reject(new Error('register timed out for ' + deviceId)), 10000);
  });
}

const askEvent = (dash, event, data) => new Promise((res) => {
  let done = false;
  dash.sock.emit(event, data, (a) => { done = true; res(a); });
  setTimeout(() => { if (!done) res(null); }, 1500);
});
const ask = (dash, deviceId, extra = {}) => askEvent(dash, 'dashboard:request-screenshot', { device_id: deviceId, ...extra });

test('the library reads unknown values as auto and parses only the three modes', () => {
  assert.equal(preview.modeOf({}), 'auto');
  assert.equal(preview.modeOf({ preview_mode: 'nonsense' }), 'auto');
  assert.equal(preview.modeOf({ preview_mode: 'off' }), 'off');
  assert.equal(preview.parseMode('manual'), 'manual');
  assert.equal(preview.parseMode('OFF'), null);
  assert.equal(preview.parseMode(1), null);
  assert.equal(preview.allowsAutomatic({ preview_mode: 'manual' }), false);
  assert.equal(preview.allowsManual({ preview_mode: 'manual' }), true);
  assert.equal(preview.allowsManual({ preview_mode: 'off' }), false);
});

test('PUT stores a valid mode, refuses anything else, and answers 404 across tenants', async () => {
  let r = await api('PUT', '/api/devices/d-switch', { preview_mode: 'sometimes' });
  assert.equal(r.status, 400);
  r = await api('PUT', '/api/devices/d-switch', { preview_mode: 'manual' });
  assert.equal(r.status, 200);
  assert.equal(r.body.preview_mode, 'manual');
  r = await api('PUT', '/api/devices/d-switch', { preview_mode: 'off' }, otherJwt);
  assert.equal(r.status, 404, 'another workspace sees an unknown id');
  assert.equal(db.prepare('SELECT preview_mode FROM devices WHERE id = ?').get('d-switch').preview_mode, 'manual');
  r = await api('PUT', '/api/devices/d-switch', { preview_mode: 'auto' });
  assert.equal(r.body.preview_mode, 'auto');
});

test('auto: an automatic request reaches the screen, as before', async () => {
  const dash = await dashboard();
  const dev = await device('d-auto');
  await sleep(250);
  dev.got.length = 0;
  const a = await ask(dash, 'd-auto');
  assert.equal(a.delivered, true);
  await sleep(300);
  assert.deepEqual(dev.got, ['screenshot-request']);
  dev.sock.disconnect(); dash.sock.disconnect();
});

test('manual: automatic requests are refused, a person pressing the button is not', async () => {
  const dash = await dashboard();
  const dev = await device('d-manual');
  await sleep(250);
  dev.got.length = 0;
  assert.deepEqual(await ask(dash, 'd-manual'), { delivered: false, reason: 'preview_manual' });
  await sleep(300);
  assert.deepEqual(dev.got, [], 'polling never reaches a manual screen');
  const a = await ask(dash, 'd-manual', { manual: true });
  assert.equal(a.delivered, true);
  await sleep(300);
  assert.deepEqual(dev.got, ['screenshot-request']);
  dev.sock.disconnect(); dash.sock.disconnect();
});

test('off: every request is refused, and a frame sent anyway is neither relayed nor served', async () => {
  const dash = await dashboard();
  const dev = await device('d-off');
  await sleep(250);
  dev.got.length = 0;
  assert.deepEqual(await ask(dash, 'd-off'), { delivered: false, reason: 'preview_off' });
  assert.deepEqual(await ask(dash, 'd-off', { manual: true }), { delivered: false, reason: 'preview_off' });
  dev.sock.emit('device:screenshot', { device_id: 'd-off', image_b64: FRAME });
  await sleep(500);
  assert.deepEqual(dev.got, []);
  assert.deepEqual(dash.frames, [], 'nothing relayed to the dashboard');
  const shot = await fetch(`${BASE}/api/devices/d-off/screenshot`, { headers: { Authorization: 'Bearer ' + jwt } });
  assert.equal(shot.status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM screenshots WHERE device_id = ?').get('d-off').n, 0, 'nothing stored');
  dev.sock.disconnect(); dash.sock.disconnect();
});

test('switching to off deletes the stored picture and stops serving the one in memory', async () => {
  const dash = await dashboard();
  const dev = await device('d-switch');
  await sleep(250);
  dev.sock.emit('device:screenshot', { device_id: 'd-switch', image_b64: FRAME });
  await sleep(500);
  assert.ok(dash.frames.includes('d-switch'), 'auto relays the frame');
  const row = db.prepare('SELECT filepath FROM screenshots WHERE device_id = ?').get('d-switch');
  assert.ok(row, 'auto stores the first frame');
  const file = path.join(DATA_DIR, 'screenshots', path.basename(row.filepath));
  let shot = await fetch(`${BASE}/api/devices/d-switch/screenshot`, { headers: { Authorization: 'Bearer ' + jwt } });
  assert.equal(shot.status, 200);

  const r = await api('PUT', '/api/devices/d-switch', { preview_mode: 'off' });
  assert.equal(r.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM screenshots WHERE device_id = ?').get('d-switch').n, 0);
  assert.equal(fs.existsSync(file), false, 'the file is gone too');
  shot = await fetch(`${BASE}/api/devices/d-switch/screenshot`, { headers: { Authorization: 'Bearer ' + jwt } });
  assert.equal(shot.status, 404);
  const detail = await api('GET', '/api/devices/d-switch');
  assert.equal(detail.body.screenshot, null);
  const list = await api('GET', '/api/devices');
  const entry = (Array.isArray(list.body) ? list.body : list.body.devices || []).find((d) => d.id === 'd-switch');
  assert.ok(entry);
  assert.equal(entry.screenshot_path, null);
  dev.sock.disconnect(); dash.sock.disconnect();
});

test('live video only for auto, even with every live gate on', async () => {
  db.prepare('UPDATE workspaces SET live_video_enabled = 1 WHERE id = ?').run(workspaceId);
  db.prepare("UPDATE devices SET live_video_enabled = 1 WHERE id IN ('d-auto', 'd-manual')").run();
  const auto = await api('GET', '/api/devices/d-auto/live');
  assert.equal(auto.body.reason, 'no_sidecar', 'auto gets as far as the missing sidecar');
  const manual = await api('GET', '/api/devices/d-manual/live');
  assert.equal(manual.body.mode, 'snapshot');
  assert.equal(manual.body.reason, 'preview_mode');
});

test('remote off: start, touch and key are refused; stop still goes through', async () => {
  const dash = await dashboard();
  const dev = await device('d-locked');
  await sleep(250);
  dev.got.length = 0;
  assert.deepEqual(await askEvent(dash, 'dashboard:remote-start', { device_id: 'd-locked' }), { delivered: false, reason: 'remote_disabled' });
  assert.deepEqual(await askEvent(dash, 'dashboard:remote-touch', { device_id: 'd-locked', x: 1, y: 1 }), { delivered: false, reason: 'remote_disabled' });
  assert.deepEqual(await askEvent(dash, 'dashboard:remote-key', { device_id: 'd-locked', keycode: 4 }), { delivered: false, reason: 'remote_disabled' });
  dash.sock.emit('dashboard:remote-stop', { device_id: 'd-locked' });
  await sleep(400);
  assert.deepEqual(dev.got, ['remote-stop'], 'only the way out reaches the screen');
  dev.sock.disconnect(); dash.sock.disconnect();
});

test('remote and terminal on (the default): everything reaches the screen as before', async () => {
  const dash = await dashboard();
  const dev = await device('d-open');
  await sleep(250);
  dev.got.length = 0;
  assert.equal((await askEvent(dash, 'dashboard:remote-start', { device_id: 'd-open' })).delivered, true);
  assert.equal((await askEvent(dash, 'dashboard:remote-key', { device_id: 'd-open', keycode: 4 })).delivered, true);
  const pty = await askEvent(dash, 'dashboard:pty-open', { device_id: 'd-open' });
  assert.notEqual(pty && pty.error, 'terminal_disabled');
  await sleep(300);
  assert.ok(dev.got.includes('remote-start') && dev.got.includes('remote-key'));
  dev.sock.disconnect(); dash.sock.disconnect();
});

test('terminal off: the interactive terminal and the shell command are refused on every door', async () => {
  const dash = await dashboard();
  const dev = await device('d-locked');
  await sleep(250);
  dev.got.length = 0;
  const pty = await askEvent(dash, 'dashboard:pty-open', { device_id: 'd-locked' });
  assert.equal(pty.ok, false);
  assert.equal(pty.error, 'terminal_disabled');
  const rest = await api('POST', '/api/devices/d-locked/command', { type: 'shell', payload: { cmd: 'id' } });
  assert.equal(rest.status, 403);
  assert.equal(rest.body.code, 'TERMINAL_DISABLED');
  await sleep(300);
  assert.deepEqual(dev.got, [], 'nothing reached the screen');
  dev.sock.disconnect(); dash.sock.disconnect();
});

test('PUT switches remote and terminal, and a switched-off remote stops a running session', async () => {
  const dev = await device('d-open');
  await sleep(250);
  dev.got.length = 0;
  let r = await api('PUT', '/api/devices/d-open', { remote_enabled: 0, terminal_enabled: 0 });
  assert.equal(r.status, 200);
  assert.equal(r.body.remote_enabled, 0);
  assert.equal(r.body.terminal_enabled, 0);
  await sleep(300);
  assert.ok(dev.got.includes('remote-stop'), 'the screen is told to stop streaming');
  r = await api('PUT', '/api/devices/d-open', { remote_enabled: 1, terminal_enabled: 1 });
  assert.equal(r.body.remote_enabled, 1);
  assert.equal(r.body.terminal_enabled, 1);
  dev.sock.disconnect();
});

test('a new display starts with remote and terminal on and the preview on auto', () => {
  db.prepare("INSERT INTO devices (id, workspace_id, name) VALUES ('d-fresh', ?, 'fresh')").run(workspaceId);
  const row = db.prepare('SELECT preview_mode, remote_enabled, terminal_enabled FROM devices WHERE id = ?').get('d-fresh');
  assert.deepEqual({ ...row }, { preview_mode: 'auto', remote_enabled: 1, terminal_enabled: 1 });
});

test('a mirror of an off display is off too: no request, no picture, and the list says so', async () => {
  // A display-link mirror shows its original's content, so it must not be a way round 'off'.
  db.prepare(`INSERT INTO devices (id, workspace_id, name, status, client_type, android_version, device_token, mirror_of)
    VALUES ('d-mirror', ?, 'mirror of off', 'online', 'apk', '14', 'tok-d-mirror', 'd-off')`).run(workspaceId);
  const dash = await dashboard();
  const dev = await device('d-mirror');
  await sleep(250);
  dev.got.length = 0;
  assert.deepEqual(await ask(dash, 'd-mirror', { manual: true }), { delivered: false, reason: 'preview_off' });
  dev.sock.emit('device:screenshot', { device_id: 'd-mirror', image_b64: FRAME });
  await sleep(500);
  assert.deepEqual(dev.got, []);
  assert.deepEqual(dash.frames, [], 'the frame of the mirror is dropped like that of the original');
  const shot = await fetch(`${BASE}/api/devices/d-mirror/screenshot`, { headers: { Authorization: 'Bearer ' + jwt } });
  assert.equal(shot.status, 404);
  const detail = await api('GET', '/api/devices/d-mirror');
  assert.equal(detail.body.preview_mode, 'auto', 'its own setting is untouched');
  assert.equal(detail.body.preview_mode_effective, 'off', 'but it acts as its original does');
  const list = await api('GET', '/api/devices');
  const entry = (Array.isArray(list.body) ? list.body : list.body.devices || []).find((d) => d.id === 'd-mirror');
  assert.equal(entry.preview_mode_effective, 'off');
  dev.sock.disconnect(); dash.sock.disconnect();
});

test('the live video proxy refuses a display that is not on auto, even when called directly', async () => {
  // live_video_enabled is on for d-manual (set above); skipping GET /live must not reach the stream.
  const r = await fetch(`${BASE}/api/devices/d-manual/live/webrtc`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/sdp' }, body: 'v=0\r\n',
  });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).reason, 'preview_mode');
});

test('"Check now" on an off display says why instead of "not connected"', async () => {
  const on = await api('PUT', '/api/screen-verification/settings', { enabled: true });
  assert.equal(on.status, 200);
  const dev = await device('d-off');
  await sleep(250);
  const r = await api('POST', '/api/screen-verification/devices/d-off/check');
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'VERIFY_PREVIEW_OFF');
  dev.sock.disconnect();
});

/*
 * Remote on an 'off' display (maintainer review, point 2). A Remote session streams the screen,
 * and with 'off' the server drops every frame, so the player would upload for nothing on exactly
 * the metered links this setting is for. The stream is refused; the keys do not need it and stay.
 */
test('off refuses the Remote stream but keeps the Remote keys, and switching to off ends a session', async () => {
  const caps = JSON.stringify(['remote.stream', 'remote.input', 'remote.screenshot']);
  db.prepare(`INSERT INTO devices (id, workspace_id, name, status, client_type, android_version, device_token, capabilities, preview_mode)
    VALUES ('d-blind', ?, 'blind', 'online', 'apk', '14', 'tok-d-blind', ?, 'auto')`).run(workspaceId, caps);
  const dash = await dashboard();
  const dev = await device('d-blind');
  await sleep(250);
  assert.equal((await askEvent(dash, 'dashboard:remote-start', { device_id: 'd-blind' })).delivered, true, 'auto: as before');
  dev.got.length = 0;
  const r = await api('PUT', '/api/devices/d-blind', { preview_mode: 'off' });
  assert.equal(r.status, 200);
  await sleep(300);
  assert.deepEqual(dev.got, ['remote-stop'], 'the running session ends with the switch');
  dev.got.length = 0;
  assert.deepEqual(await askEvent(dash, 'dashboard:remote-start', { device_id: 'd-blind' }), { delivered: false, reason: 'preview_off' });
  assert.equal((await askEvent(dash, 'dashboard:remote-key', { device_id: 'd-blind', keycode: 4 })).delivered, true);
  await sleep(300);
  assert.deepEqual(dev.got, ['remote-key'], 'no remote-start reached the screen, the key did');
  await api('PUT', '/api/devices/d-blind', { preview_mode: 'off' });
  await sleep(300);
  assert.deepEqual(dev.got, ['remote-key'], 'saving the stored off again stops nothing');
  dev.sock.disconnect(); dash.sock.disconnect();
});

/*
 * Copy settings (maintainer review, point 1): a copied 'off' and a copied Remote 'off' act like
 * saved ones. Before, the copy wrote the columns but left the target's picture on disk and its
 * Remote session running.
 */
test('Copy settings runs the same side effects as saving: picture deleted, Remote session stopped', async () => {
  db.prepare(`INSERT INTO devices (id, workspace_id, name, status, client_type, android_version, device_token, preview_mode, remote_enabled)
    VALUES ('d-copy-src', ?, 'copy source', 'offline', 'apk', '14', 'tok-d-copy-src', 'off', 0)`).run(workspaceId);
  db.prepare(`INSERT INTO devices (id, workspace_id, name, status, client_type, android_version, device_token)
    VALUES ('d-copy-dst', ?, 'copy target', 'online', 'apk', '14', 'tok-d-copy-dst')`).run(workspaceId);
  const dash = await dashboard();
  const dev = await device('d-copy-dst');
  await sleep(250);
  dev.sock.emit('device:screenshot', { device_id: 'd-copy-dst', image_b64: FRAME });
  await sleep(500);
  const row = db.prepare('SELECT filepath FROM screenshots WHERE device_id = ?').get('d-copy-dst');
  assert.ok(row, 'auto stores the frame');
  const file = path.join(DATA_DIR, 'screenshots', path.basename(row.filepath));
  dev.got.length = 0;
  const r = await api('POST', '/api/devices/config-copy', { from_device_id: 'd-copy-src', to_device_id: 'd-copy-dst', mode: 'copy', classes: ['behaviour'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const after = db.prepare('SELECT preview_mode, remote_enabled FROM devices WHERE id = ?').get('d-copy-dst');
  assert.deepEqual({ ...after }, { preview_mode: 'off', remote_enabled: 0 });
  await sleep(300);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM screenshots WHERE device_id = ?').get('d-copy-dst').n, 0);
  assert.equal(fs.existsSync(file), false, 'the file is gone too');
  const shot = await fetch(`${BASE}/api/devices/d-copy-dst/screenshot`, { headers: { Authorization: 'Bearer ' + jwt } });
  assert.equal(shot.status, 404);
  assert.ok(dev.got.includes('remote-stop'), 'the target is told to stop streaming');
  dev.sock.disconnect(); dash.sock.disconnect();
});
