'use strict';
/*
 * A pairing code is exactly six digits, everywhere. The player supplies its code at registration,
 * and the dashboard shows it on the provisioning card, so a code the server accepted as-is could
 * carry markup into an operator's session (stored XSS from an unauthenticated device). Same for the
 * number telemetry the card prints: SQLite keeps a string in a number column as text.
 *
 * These run the real server and a real device socket, as an attacker would.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const ioClient = require('socket.io-client');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');
const { isPairingCode, sixDigitCode } = require('../lib/numeric-code');

const MARKUP = '<img src=x onerror=alert(document.domain)>';
let PORT, base, proc, db;
const DATA_DIR = path.join(os.tmpdir(), 'st-paircode-' + crypto.randomBytes(4).toString('hex'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  PORT = await freePort();
  base = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(DATA_DIR + '.log', 'w');
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) { try { const r = await fetch(base + '/api/status'); if (r.ok) { up = true; break; } } catch { /* not yet */ } await sleep(250); }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(DATA_DIR + '.log', 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
});
after(() => { try { db && db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } });

/** Register over the device socket; resolves with what the server answered. */
function register(payload) {
  return new Promise((resolve) => {
    const s = ioClient(`${base}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
    const done = (r) => { resolve({ ...r, sock: s }); };
    s.on('connect', () => s.emit('device:register', payload));
    s.on('device:registered', (d) => done({ ok: true, id: d.device_id, token: d.device_token }));
    s.on('device:auth-error', (e) => done({ ok: false, error: e }));
    setTimeout(() => done({ ok: false, timeout: true }), 4000);
  });
}

test('the format: exactly six ASCII digits', () => {
  for (const ok of ['100000', '999999', '012345', sixDigitCode()]) assert.ok(isPairingCode(ok), ok);
  for (const bad of [MARKUP, '12345', '1234567', ' 123456', '123456 ', '１２３４５６', '12345a', '', null, undefined, 123456, ['123456']]) {
    assert.equal(isPairingCode(bad), false, JSON.stringify(bad));
  }
});

test('a device registering with markup as its code is refused, and nothing is stored', async () => {
  const before = db.prepare('SELECT COUNT(*) n FROM devices').get().n;
  const r = await register({ pairing_code: MARKUP, device_info: { app_version: '1.0.0' } });
  r.sock.close();
  assert.equal(r.ok, false);
  assert.equal(r.error && r.error.reason, 'invalid_pairing_code');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM devices').get().n, before, 'no row');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM devices WHERE pairing_code LIKE ?').get('%<%').n, 0);
  assert.doesNotMatch(fs.readFileSync(DATA_DIR + '.log', 'utf8'), /onerror/, 'the code is not written to the log either');
});

test('a real six-digit code still registers, and a number is taken as its digits', async () => {
  const a = await register({ pairing_code: sixDigitCode(), device_info: {} });
  a.sock.close();
  assert.equal(a.ok, true, JSON.stringify(a.error));
  const n = Number(sixDigitCode());
  const b = await register({ pairing_code: n, device_info: {} });
  b.sock.close();
  assert.equal(b.ok, true, JSON.stringify(b.error));
  assert.equal(db.prepare('SELECT pairing_code FROM devices WHERE id = ?').get(b.id).pairing_code, String(n));
});

test('telemetry numbers are stored only as numbers', async () => {
  const r = await register({ pairing_code: sixDigitCode(), device_info: {} });
  assert.equal(r.ok, true);
  r.sock.emit('device:heartbeat', { device_id: r.id, telemetry: {
    wifi_rssi: MARKUP, battery_level: MARKUP, uptime_seconds: '1<b>', storage_free_mb: MARKUP, ram_free_mb: 512, cpu_usage: 12.34,
  } });
  let row;
  for (let i = 0; i < 20 && !row; i++) { await sleep(150); row = db.prepare('SELECT * FROM device_telemetry WHERE device_id = ?').get(r.id); }
  r.sock.close();
  assert.ok(row, 'a telemetry row was written');
  assert.equal(row.wifi_rssi, null);
  assert.equal(row.battery_level, null);
  assert.equal(row.uptime_seconds, null);
  assert.equal(row.storage_free_mb, null);
  assert.equal(row.ram_free_mb, 512, 'a real number is kept');
});

test('the database itself refuses a code that could carry markup (trigger), insert and update', () => {
  assert.throws(() => db.prepare("INSERT INTO devices (id, pairing_code, status) VALUES (?, ?, 'provisioning')").run(crypto.randomUUID(), MARKUP), /INVALID_PAIRING_CODE/);
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO devices (id, pairing_code, status) VALUES (?, ?, 'provisioning')").run(id, sixDigitCode());
  assert.throws(() => db.prepare('UPDATE devices SET pairing_code = ? WHERE id = ?').run('<b>1</b>', id), /INVALID_PAIRING_CODE/);
  assert.throws(() => db.prepare('UPDATE devices SET pairing_code = ? WHERE id = ?').run('12 34"', id), /INVALID_PAIRING_CODE/);
  db.prepare('UPDATE devices SET pairing_code = NULL WHERE id = ?').run(id);   // clearing is fine
});

test('the pair route refuses a malformed code with 400 before any lookup', async () => {
  const reg = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'pc' + crypto.randomBytes(3).toString('hex') + '@x.local', password: 'Passw0rd123' }) });
  const { token } = await reg.json();
  const r = await fetch(base + '/api/provision/pair', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ pairing_code: MARKUP, name: 'x' }) });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /six digits/);
});

test('the pair route takes a JSON-number code as its digits, and a miss is not burnt as a guess', async () => {
  const reg = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'pn' + crypto.randomBytes(3).toString('hex') + '@x.local', password: 'Passw0rd123' }) });
  const { token } = await reg.json();
  const code = String(100000 + Math.floor(Math.random() * 899999));
  const d = await register({ pairing_code: code, device_info: {} });
  assert.equal(d.ok, true, JSON.stringify(d.error));
  const pair = (body) => fetch(base + '/api/provision/pair', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  const r = await pair({ pairing_code: Number(code), name: 'numeric' });
  d.sock.close();
  assert.equal(r.status, 200, await r.clone().text());
  const row = db.prepare('SELECT user_id, pairing_code, name FROM devices WHERE id = ?').get(d.id);
  assert.ok(row.user_id, 'the screen was claimed');
  assert.equal(row.pairing_code, null);
  // A fractional number can never be a code: 400, not a lookup.
  const frac = await pair({ pairing_code: 123456.5, name: 'x' });
  assert.equal(frac.status, 400);
});

test('the dashboard escapes the code and the telemetry it prints', () => {
  const dash = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'dashboard.js'), 'utf8');
  assert.match(dash, /\$\{esc\(device\.pairing_code\)\}/);
  assert.doesNotMatch(dash, /\$\{device\.(pairing_code|wifi_rssi|battery_level|temperature_c|humidity)\}/);
  const settings = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'settings.js'), 'utf8');
  assert.doesNotMatch(settings, /\$\{d\.pairing_code\}/);
});
