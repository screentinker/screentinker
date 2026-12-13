'use strict';

/*
 * View-only areas (#1153 step 3) end to end, on a real server:
 *   - the group API takes readonly_pages (core ids only, deduped; plugin ids refused) and returns it
 *   - /api/auth/me carries readonly_pages: the union, minus hidden pages, minus Members/Settings
 *     for a workspace admin
 *   - a write is 403 area_read_only on each kind of mount: a token-door (PUBLIC) mount, a JWT-only
 *     mount, a mount split by path segment; GET still works; other areas are untouched
 *   - an API token follows the person who minted it (view only and hidden), at request time;
 *     platform staff are not affected; an admin keeps Settings
 *   - the dashboard socket refuses device commands and remote control with 'area_read_only', and
 *     a stop is still allowed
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
const DATA_DIR = path.join(os.tmpdir(), 'st-mgro-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const LOG = DATA_DIR + '.log';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PW = 'ReadonlyPassw0rd!';

let proc, BASE, db, wsA;
const U = {};

const api = (method, url, body, token) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(wsA ? { 'X-Workspace-Id': wsA } : {}) },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const me = async (tok) => (await api('GET', '/api/auth/me', undefined, tok)).body;
const isReadOnly = (r) => r.status === 403 && r.body && r.body.code === 'area_read_only';

async function register(name, ip) {
  const r = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email: `${name}-${crypto.randomBytes(3).toString('hex')}@test.local`, password: PW, name }),
  }).then((x) => x.json());
  assert.ok(r.token, JSON.stringify(r));
  return { jwt: r.token, id: r.user.id, ws: r.current_workspace_id };
}
async function joinA(u, role) {
  db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(wsA, u.id, role);
  const sw = await api('POST', '/api/auth/switch-workspace', { workspace_id: wsA }, u.jwt);
  assert.equal(sw.status, 200, JSON.stringify(sw.body));
  u.jwt = sw.body.token || u.jwt;
}
function device() {
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, platform, capabilities, created_at)
              VALUES (?, 'Lobby', 'offline', ?, ?, ?, 'pi', 'Linux/Debian 12', ?, strftime('%s','now'))`)
    .run(id, wsA, U.owner.id, crypto.randomBytes(32).toString('hex'),
      JSON.stringify(['system.reboot', 'remote.input', 'remote.stream', 'remote.screenshot', 'audio.volume']));
  return id;
}
function dashboard(jwt) {
  return new Promise((resolve, reject) => {
    const s = ioClient(BASE + '/dashboard', { transports: ['websocket'], reconnection: false, auth: { token: jwt } });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
}
const ask = (s, event, data) => new Promise((resolve) => {
  s.timeout(4000).emit(event, data, (err, ack) => resolve(err ? { timedOut: true } : ack));
});

before(async () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', logFd, logFd],
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', GO2RTC_URL: '', JWT_SECRET: 'e2e-member-groups-ro' },
  });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await sleep(200);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  U.owner = await register('ro-owner', '203.0.113.81');
  wsA = U.owner.ws;
  db = new Database(DBPATH);
  U.editor = await register('ro-editor', '203.0.113.82');
  U.wsAdmin = await register('ro-wsadmin', '203.0.113.83');
  U.staff = await register('ro-staff', '203.0.113.84');
  U.viewer = await register('ro-viewer', '203.0.113.85');
  await joinA(U.editor, 'workspace_editor');
  await joinA(U.wsAdmin, 'workspace_admin');
  await joinA(U.staff, 'workspace_editor');
  await joinA(U.viewer, 'workspace_viewer');
  db.prepare("UPDATE users SET role = 'platform_admin' WHERE id = ?").run(U.staff.id);
  // The editor's API token, minted before any group exists (Settings will be view only later).
  const t = await api('POST', '/api/tokens', { name: 'ro-full', scope: 'full' }, U.editor.jwt);
  assert.equal(t.status, 201, JSON.stringify(t.body));
  U.editorToken = t.body.token;
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

test('the group API takes readonly_pages: core ids only, deduped, returned in the view', async () => {
  const post = (b) => api('POST', '/api/member-groups', b, U.owner.jwt);
  const plugin = await post({ name: 'x', readonly_pages: ['plugin:hello-page/hello'] });
  assert.equal(plugin.status, 400);
  assert.match(plugin.body.error, /dashboard page ids only/);
  assert.match((await post({ name: 'x', readonly_pages: ['contnet'] })).body.error, /unknown page id/);
  assert.equal((await post({ name: 'x', readonly_pages: 'content' })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM member_groups').get().n, 0);

  const g = await post({ name: 'Content editors', member_ids: [U.editor.id, U.staff.id, U.viewer.id],
    readonly_pages: ['dashboard', 'content', 'content', 'settings', 'layouts'], hidden_pages: ['layouts'] });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  assert.deepEqual(g.body.readonly_pages, ['dashboard', 'content', 'settings', 'layouts']);
  const list = await api('GET', '/api/member-groups', undefined, U.owner.jwt);
  assert.deepEqual(list.body.groups[0].readonly_pages, ['dashboard', 'content', 'settings', 'layouts']);
  assert.ok(list.body.core_pages.some((p) => p.id === 'content' && p.write_gated));
  assert.ok(db.prepare("SELECT 1 FROM activity_log WHERE action = 'member_group_created' AND details LIKE '%view only: dashboard, content, settings%'").get());
  U.group = g.body.id;
});

test('/me: readonly_pages is the union minus hidden pages; empty for people outside the group and for staff', async () => {
  const m = await me(U.editor.jwt);
  assert.deepEqual(m.readonly_pages.slice().sort(), ['content', 'dashboard', 'settings'], 'layouts is hidden, and hidden wins');
  assert.deepEqual(m.hidden_pages, ['layouts']);
  assert.deepEqual((await me(U.owner.jwt)).readonly_pages, []);
  assert.deepEqual((await me(U.staff.jwt)).readonly_pages, [], 'platform staff are never limited');
});

test('a write is 403 area_read_only on each kind of mount; GET still works; other areas are untouched', async () => {
  // Token-door mount (PUBLIC_ROUTERS): /api/folders belongs to Content.
  const f = await api('POST', '/api/folders', { name: 'Blocked' }, U.editor.jwt);
  assert.ok(isReadOnly(f), JSON.stringify(f));
  assert.deepEqual(f.body, { error: 'This area is view-only for you.', code: 'area_read_only', area: 'content' });
  assert.equal((await api('GET', '/api/folders', undefined, U.editor.jwt)).status, 200, 'reading is still allowed');
  assert.equal((await api('GET', '/api/content', undefined, U.editor.jwt)).status, 200);
  // Screens: a device command over REST.
  const dev = device();
  const cmd = await api('POST', `/api/devices/${dev}/command`, { type: 'reboot' }, U.editor.jwt);
  assert.ok(isReadOnly(cmd), JSON.stringify(cmd));
  assert.equal(cmd.body.area, 'dashboard');
  assert.equal((await api('GET', `/api/devices/${dev}`, undefined, U.editor.jwt)).status, 200);
  // JWT-only mount: /api/white-label belongs to Settings.
  const wl = await api('POST', '/api/white-label', { brand_name: 'x' }, U.editor.jwt);
  assert.ok(isReadOnly(wl), JSON.stringify(wl));
  // A mount split by path segment: library folders of playlists are not Content.
  const pl = await api('POST', '/api/library-folders/playlist/folders', { name: 'Allowed' }, U.editor.jwt);
  assert.equal(pl.status, 201, JSON.stringify(pl.body));
  const rev = await api('POST', '/api/revisions/content/nope/1/restore', {}, U.editor.jwt);
  assert.ok(isReadOnly(rev), JSON.stringify(rev));
  const revPl = await api('POST', '/api/revisions/playlist/nope/1/restore', {}, U.editor.jwt);
  assert.ok(!isReadOnly(revPl) && revPl.status >= 400, 'playlists are not view only for them (the route answers): ' + JSON.stringify(revPl));
  // Another area keeps working, and so does the owner outside the group.
  assert.equal((await api('POST', '/api/playlists', { name: 'Mine' }, U.editor.jwt)).status, 201);
  assert.equal((await api('POST', '/api/folders', { name: 'Owner' }, U.owner.jwt)).status, 201);
});

test('an API token follows the person who minted it, at request time', async () => {
  // Minted before the group existed: the group applies to it now.
  const viaToken = await api('POST', '/api/folders', { name: 'By token' }, U.editorToken);
  assert.ok(isReadOnly(viaToken), 'the minter has Content view only: ' + JSON.stringify(viaToken));
  assert.equal(viaToken.body.area, 'content');
  assert.equal((await api('GET', '/api/folders', undefined, U.editorToken)).status, 200, 'reading is still allowed');
  assert.equal((await api('POST', '/api/playlists', { name: 'Token playlist' }, U.editorToken)).status, 201, 'another area keeps working');
  // A token of someone no group restricts is not affected.
  const ot = await api('POST', '/api/tokens', { name: 'owner-full', scope: 'full' }, U.owner.jwt);
  assert.equal(ot.status, 201, JSON.stringify(ot.body));
  assert.equal((await api('POST', '/api/folders', { name: 'Owner token' }, ot.body.token)).status, 201);
  // Hiding a page with an API of its own answers 404 to the minter's token, and lifting it applies at once.
  assert.equal((await api('GET', '/api/cap-feeds', undefined, U.editorToken)).status, 200);
  const h = await api('POST', '/api/member-groups', { name: 'No feeds', member_ids: [U.editor.id], hidden_pages: ['emergency-feeds'] }, U.owner.jwt);
  assert.equal(h.status, 201, JSON.stringify(h.body));
  assert.equal((await api('GET', '/api/cap-feeds', undefined, U.editorToken)).status, 404, 'hidden for the minter');
  assert.equal((await api('GET', '/api/cap-feeds', undefined, ot.body.token)).status, 200, 'not for anyone else');
  assert.equal((await api('DELETE', '/api/member-groups/' + h.body.id, undefined, U.owner.jwt)).status, 200);
  assert.equal((await api('GET', '/api/cap-feeds', undefined, U.editorToken)).status, 200, 'the change applies to the token at once');
});

test('not affected: platform staff, viewers (their own refusal), and an admin keeps Settings', async () => {
  const staff = await api('POST', '/api/folders', { name: 'By staff' }, U.staff.jwt);
  assert.equal(staff.status, 201, JSON.stringify(staff.body));
  const viewer = await api('POST', '/api/folders', { name: 'By viewer' }, U.viewer.jwt);
  assert.equal(viewer.status, 403);
  assert.notEqual(viewer.body && viewer.body.code, 'area_read_only', 'a viewer gets the same refusal as before');

  const all = await api('POST', '/api/member-groups', { name: 'Everyone', everyone: true, readonly_pages: ['settings', 'members', 'schedule'] }, U.owner.jwt);
  assert.equal(all.status, 201);
  const adm = await me(U.wsAdmin.jwt);
  assert.deepEqual(adm.readonly_pages, ['schedule'], 'Members and Settings stay editable for an admin');
  const wl = await api('POST', '/api/white-label', { brand_name: 'Admin brand' }, U.wsAdmin.jwt);
  assert.ok(!isReadOnly(wl), JSON.stringify(wl));
  const sch = await api('POST', '/api/schedules', { name: 'x' }, U.wsAdmin.jwt);
  assert.ok(isReadOnly(sch), 'other areas are view only for an admin too: ' + JSON.stringify(sch));
  assert.equal((await api('DELETE', '/api/member-groups/' + all.body.id, undefined, U.wsAdmin.jwt)).status, 200,
    'the groups themselves are never view only for an admin');
});

test('the dashboard socket: commands and remote control are refused with area_read_only; stops still pass', async () => {
  const dev = device();
  const ed = await dashboard(U.editor.jwt);
  const own = await dashboard(U.owner.jwt);
  const staff = await dashboard(U.staff.jwt);
  try {
    const r = await ask(ed, 'dashboard:device-command', { device_id: dev, type: 'reboot' });
    assert.equal(r.reason, 'area_read_only', JSON.stringify(r));
    assert.equal(r.area, 'dashboard');
    assert.equal((await ask(ed, 'dashboard:remote-start', { device_id: dev })).reason, 'area_read_only');
    assert.equal((await ask(ed, 'dashboard:remote-key', { device_id: dev, keycode: 4 })).reason, 'area_read_only');
    assert.equal((await ask(ed, 'dashboard:remote-touch', { device_id: dev, x: 1, y: 1 })).reason, 'area_read_only');
    assert.equal((await ask(ed, 'dashboard:watch-device', { device_id: dev })).ok, true, 'watching is a read');
    // The owner (outside the group) and platform staff (in it) are not affected.
    const o = await ask(own, 'dashboard:device-command', { device_id: dev, type: 'reboot' });
    assert.ok(!o.timedOut && o.queued === true, 'queued for the offline screen: ' + JSON.stringify(o));
    const s = await ask(staff, 'dashboard:device-command', { device_id: dev, type: 'reboot' });
    assert.ok(!s.timedOut && s.queued === true, JSON.stringify(s));
    // A stop is always allowed: the device gets it (we listen as the device would not; check the log line).
    ed.emit('dashboard:remote-stop', { device_id: dev });
    await sleep(300);
    assert.match(fs.readFileSync(LOG, 'utf8'), new RegExp(`Remote session stopped for device ${dev}`));
    // Back to "Can edit": the same socket may command again (checked per event, no reconnect).
    const g = await api('PUT', '/api/member-groups/' + U.group, { readonly_pages: [] }, U.owner.jwt);
    assert.deepEqual(g.body.readonly_pages, []);
    const again = await ask(ed, 'dashboard:device-command', { device_id: dev, type: 'reboot' });
    assert.ok(!again.timedOut && again.queued === true, JSON.stringify(again));
    assert.equal((await api('POST', '/api/folders', { name: 'Now allowed' }, U.editor.jwt)).status, 201);
  } finally {
    ed.close(); own.close(); staff.close();
  }
});

test('the workspace import (app-level, outside writeGate) is refused when an area it writes is view only', async () => {
  const importAs = async (jwt, ip) => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('not a zip')]), 'export.zip');
    const r = await fetch(BASE + '/api/status/import', { method: 'POST', headers: { Authorization: 'Bearer ' + jwt, 'X-Forwarded-For': ip }, body: form });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const g = await api('PUT', '/api/member-groups/' + U.group, { readonly_pages: ['playlists'], hidden_pages: [] }, U.owner.jwt);
  assert.equal(g.status, 200, JSON.stringify(g.body));
  const blocked = await importAs(U.editor.jwt, '198.51.100.71');
  assert.deepEqual(blocked, { status: 403, body: { error: 'This area is view-only for you.', code: 'area_read_only', area: 'playlists' } });
  // An editor in no group gets past the auth step (the garbage archive is then refused on its own).
  const free = await register('ro-free', '203.0.113.86');
  await joinA(free, 'workspace_editor');
  const passed = await importAs(free.jwt, '198.51.100.72');
  assert.ok(passed.status !== 401 && passed.status !== 403, JSON.stringify(passed));
  // Platform staff in the group are not affected either.
  const staff = await importAs(U.staff.jwt, '198.51.100.73');
  assert.ok(!(staff.body && staff.body.code === 'area_read_only'), JSON.stringify(staff));
});
