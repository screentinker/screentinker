'use strict';

/*
 * View-only areas (#1153) follow the ITEM's workspace, not the X-Workspace-Id header.
 *
 * The page-access writeGate checks the workspace named in the header, while the by-id routes act on
 * the item's own workspace (lib/tenancy resourceAccess). A view-only editor of workspace A who is a
 * member of another workspace (everyone has a personal one) must not be able to write A's items by
 * sending the other workspace's id in X-Workspace-Id. An area that is NOT view only keeps working
 * with either header, and the item's own workspace header still answers 403 area_read_only.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(os.tmpdir(), 'st-mgxws-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const LOG = DATA_DIR + '.log';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PW = 'XwsReadonlyPassw0rd!';

let proc, BASE, db;
const U = {};
const items = {};

const api = (method, url, body, token, ws) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(ws ? { 'X-Workspace-Id': ws } : {}) },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

async function register(name, ip) {
  const r = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email: `${name}-${crypto.randomBytes(3).toString('hex')}@test.local`, password: PW, name }),
  }).then((x) => x.json());
  assert.ok(r.token, JSON.stringify(r));
  return { jwt: r.token, id: r.user.id, ws: r.current_workspace_id };
}

before(async () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', logFd, logFd],
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', GO2RTC_URL: '', JWT_SECRET: 'e2e-member-groups-xws' },
  });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await sleep(200);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  U.owner = await register('xws-owner', '203.0.113.91');
  U.editor = await register('xws-editor', '203.0.113.92');
  assert.ok(U.editor.ws && U.editor.ws !== U.owner.ws, 'the editor has a personal workspace of their own');
  db = new Database(DBPATH);
  db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(U.owner.ws, U.editor.id, 'workspace_editor');

  const wsA = U.owner.ws;
  const mk = async (url, body) => {
    const r = await api('POST', url, body, U.owner.jwt, wsA);
    assert.ok(r.status === 200 || r.status === 201, url + ' ' + JSON.stringify(r));
    return r.body.id;
  };
  items.playlist = await mk('/api/playlists', { name: 'P' });
  items.layout = await mk('/api/layouts', { name: 'L', width: 1920, height: 1080 });
  items.deck = await mk('/api/slide-decks', { name: 'D' });
  items.group = await mk('/api/groups', { name: 'G' });
  items.wall = await mk('/api/walls', { name: 'W' });
  items.device = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, platform, created_at)
              VALUES (?, 'Lobby', 'offline', ?, ?, ?, 'pi', 'Linux/Debian 12', strftime('%s','now'))`)
    .run(items.device, wsA, U.owner.id, crypto.randomBytes(32).toString('hex'));
  items.device2 = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, platform, created_at)
              VALUES (?, 'Hall', 'offline', ?, ?, ?, 'pi', 'Linux/Debian 12', strftime('%s','now'))`)
    .run(items.device2, wsA, U.owner.id, crypto.randomBytes(32).toString('hex'));
  items.content = crypto.randomUUID();
  db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, remote_url)
              VALUES (?, ?, ?, 'pic.png', '', 'image/png', 'https://example.com/pic.png')`).run(items.content, U.owner.id, wsA);

  // Everyone in A: these areas are view only. Walls stays editable.
  const g = await api('POST', '/api/member-groups', { name: 'View only', everyone: true,
    readonly_pages: ['playlists', 'layouts', 'slides', 'dashboard', 'content'] }, U.owner.jwt, wsA);
  assert.equal(g.status, 201, JSON.stringify(g.body));
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

const name = (table, id) => (db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id) || {}).name;

test('a view-only write by id is refused whichever workspace the header names', async () => {
  const cases = [
    { what: 'playlist', method: 'PUT', url: () => `/api/playlists/${items.playlist}`, body: { name: 'BYPASSED' }, check: () => name('playlists', items.playlist) !== 'BYPASSED' },
    { what: 'layout', method: 'PUT', url: () => `/api/layouts/${items.layout}`, body: { name: 'BYPASSED' }, check: () => name('layouts', items.layout) !== 'BYPASSED' },
    { what: 'slide deck', method: 'PUT', url: () => `/api/slide-decks/${items.deck}`, body: { name: 'BYPASSED' }, check: () => name('slide_decks', items.deck) !== 'BYPASSED' },
    { what: 'device', method: 'PUT', url: () => `/api/devices/${items.device}`, body: { name: 'BYPASSED' }, check: () => name('devices', items.device) !== 'BYPASSED' },
    { what: 'device group', method: 'PUT', url: () => `/api/groups/${items.group}`, body: { name: 'BYPASSED' }, check: () => name('device_groups', items.group) !== 'BYPASSED' },
    { what: 'content', method: 'PUT', url: () => `/api/content/${items.content}`, body: { filename: 'BYPASSED.png' },
      check: () => db.prepare('SELECT filename FROM content WHERE id = ?').get(items.content).filename !== 'BYPASSED.png' },
    { what: 'device delete', method: 'DELETE', url: () => `/api/devices/${items.device2}`, check: () => !!db.prepare('SELECT 1 FROM devices WHERE id = ?').get(items.device2) },
  ];
  for (const c of cases) {
    const own = await api(c.method, c.url(), c.body, U.editor.jwt, U.owner.ws);
    assert.equal(own.status, 403, `${c.what} with the item's workspace header: ${JSON.stringify(own)}`);
    assert.equal(own.body && own.body.code, 'area_read_only', c.what);
    const other = await api(c.method, c.url(), c.body, U.editor.jwt, U.editor.ws);
    assert.ok(other.status >= 400, `${c.what} with another workspace in the header must be refused: ${JSON.stringify(other)}`);
    assert.ok(c.check(), `${c.what}: the item is unchanged`);
  }
});

test('an area that is not view only still works with another workspace in the header; reads too', async () => {
  const r = await api('PUT', `/api/walls/${items.wall}`, { name: 'Renamed' }, U.editor.jwt, U.editor.ws);
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal(name('video_walls', items.wall), 'Renamed');
  const g = await api('GET', `/api/playlists/${items.playlist}`, undefined, U.editor.jwt, U.editor.ws);
  assert.equal(g.status, 200, JSON.stringify(g));
  // The owner is in no restricting group of their own and keeps full access.
  const o = await api('PUT', `/api/playlists/${items.playlist}`, { name: 'Owner' }, U.owner.jwt, U.owner.ws);
  assert.equal(o.status, 200, JSON.stringify(o));
});
