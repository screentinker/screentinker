'use strict';

/*
 * Deleting an account, a workspace or an organization takes its screens' rows with it
 * (lib/user-deletion.js). A connected screen must be told at once, the way DELETE /api/devices/:id
 * tells it: device:unpaired { reason: 'deleted' }, which is what lets a player clear its content.
 * Before, it got nothing and played on; only a reconnect said not_found, which players must not
 * wipe on.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const ioClient = require('../node_modules/socket.io-client');
const { freePort } = require('./helpers/free-port');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(os.tmpdir(), 'st-tdus-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const LOG = DATA_DIR + '.log';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PW = 'UnpairScreensPassw0rd!';

let proc, BASE, db, admin;
const sockets = [];

const api = (method, url, body, token) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

async function register(name, ip) {
  const email = `${name}-${crypto.randomBytes(3).toString('hex')}@test.local`;
  const r = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email, password: PW, name }),
  }).then((x) => x.json());
  assert.ok(r.token, JSON.stringify(r));
  return { jwt: r.token, id: r.user.id, ws: r.current_workspace_id, email };
}

/** A screen row in `ws`, and a player connected as it. Resolves once the server has registered it. */
async function connectedScreen(ws, userId) {
  const id = crypto.randomUUID();
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, platform, created_at)
              VALUES (?, 'Lobby', 'offline', ?, ?, ?, 'web', 'web', strftime('%s','now'))`).run(id, ws, userId, token);
  const sock = ioClient(BASE + '/device', { transports: ['websocket'], reconnection: false, forceNew: true });
  sockets.push(sock);
  const events = [];
  sock.onAny((ev, d) => events.push({ ev, d }));
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('register timed out: ' + JSON.stringify(events))), 8000);
    sock.on('device:registered', () => { clearTimeout(t); resolve(); });
    sock.on('connect', () => sock.emit('device:register', {
      device_id: id, device_token: token, client_type: 'web', client_version: '3.3.2', platform: 'web',
      device_info: { screen_width: 1920, screen_height: 1080 },
    }));
  });
  return { id, events };
}
async function unpairedWith(screen) {
  for (let i = 0; i < 40; i++) {
    const e = screen.events.find((x) => x.ev === 'device:unpaired');
    if (e) return e.d;
    await sleep(100);
  }
  return null;
}

before(async () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', logFd, logFd],
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', GO2RTC_URL: '', JWT_SECRET: 'e2e-tenant-delete-unpair' },
  });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await sleep(200);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  admin = await register('tdus-admin', '203.0.113.71');
  db = new Database(DBPATH);
  db.prepare("UPDATE users SET role = 'platform_admin' WHERE id = ?").run(admin.id);
});

after(async () => {
  for (const s of sockets) { try { s.close(); } catch { /* closed */ } }
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

test('deleting your account tells the screens of the organization that goes with it', async () => {
  const u = await register('tdus-solo', '203.0.113.72');
  const screen = await connectedScreen(u.ws, u.id);
  const del = await api('DELETE', '/api/auth/me', { confirm: u.email, password: PW }, u.jwt);
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(db.prepare('SELECT 1 FROM devices WHERE id = ?').get(screen.id), undefined, 'the row went');
  assert.deepEqual(await unpairedWith(screen), { reason: 'deleted' });
});

test('a platform admin deleting a workspace tells its screens, and only its screens', async () => {
  const ws = await api('POST', '/api/workspaces', { name: 'Doomed' }, admin.jwt);
  assert.equal(ws.status, 201, JSON.stringify(ws.body));
  const doomed = await connectedScreen(ws.body.id, admin.id);
  const kept = await connectedScreen(admin.ws, admin.id);
  const del = await api('DELETE', `/api/admin/workspaces/${ws.body.id}`, undefined, admin.jwt);
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.deepEqual(await unpairedWith(doomed), { reason: 'deleted' });
  assert.equal(kept.events.some((e) => e.ev === 'device:unpaired'), false, 'a screen in another workspace hears nothing');
});

test('a platform admin deleting an organization tells the screens of every workspace in it', async () => {
  const owner = await register('tdus-org', '203.0.113.73');
  const org = db.prepare('SELECT organization_id FROM workspaces WHERE id = ?').get(owner.ws).organization_id;
  const screen = await connectedScreen(owner.ws, owner.id);
  const del = await api('DELETE', `/api/admin/orgs/${org}`, undefined, admin.jwt);
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.deepEqual(await unpairedWith(screen), { reason: 'deleted' });
});
