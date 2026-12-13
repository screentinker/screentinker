'use strict';

/*
 * Member groups that hide pages (routes/member-groups.js, lib/page-access.js) end to end, on a real
 * server with plugins on and the bundled hello-page sample enabled:
 *   - only workspace admins manage groups; validation; another workspace's group is a 404
 *   - /me carries the hidden core pages; an admin keeps Members and Settings
 *   - the API of a page that owns it answers 404 to a member who has it hidden, and only to them
 *   - plugin pages: hidden by name, by wildcard, by the group default (exceptions win only in their
 *     own group), and a rule for a plugin that is not installed is accepted
 *   - removing someone from the workspace takes them out of its groups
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
const DATA_DIR = path.join(os.tmpdir(), 'st-mgroups-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ENV = { PLUGINS_ENABLED: 'true', BUNDLED_PLUGINS_DIR: path.join(ROOT, '..', 'plugins'), PLUGINS_DIR: path.join(DATA_DIR, 'plugins') };

let proc, BASE, db;
let ownerJwt, editorJwt, wsAdminJwt, otherJwt, wsA, wsB, editorId, wsAdminId;

async function boot() {
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', GO2RTC_URL: '', JWT_SECRET: 'e2e-member-groups', ...ENV },
  });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(BASE + '/api/status')).ok) return; } catch { /* booting */ }
    await sleep(200);
  }
  throw new Error('server did not boot');
}
async function stopServer() {
  await new Promise((r) => { proc.once('exit', r); proc.kill('SIGTERM'); setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* */ } }, 5000); });
}

before(async () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  await boot();          // creates the schema
  await stopServer();
  const pre = new Database(DBPATH);
  pre.prepare("INSERT INTO plugin_state (id, enabled, updated_at) VALUES ('hello-page', 1, strftime('%s','now')) ON CONFLICT(id) DO UPDATE SET enabled = 1").run();
  pre.close();
  await boot();
  const register = (email, ip) => fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email, password: 'GroupsPassw0rd!', name: email.split('@')[0] }),
  }).then((r) => r.json());
  const owner = await register('mg-owner@test.local', '203.0.113.71');
  ownerJwt = owner.token; wsA = owner.current_workspace_id;
  const editor = await register('mg-editor@test.local', '203.0.113.72');
  editorJwt = editor.token; editorId = editor.user.id;
  const wsAdmin = await register('mg-wsadmin@test.local', '203.0.113.73');
  wsAdminJwt = wsAdmin.token; wsAdminId = wsAdmin.user.id;
  const other = await register('mg-other@test.local', '203.0.113.74');
  otherJwt = other.token; wsB = other.current_workspace_id;
  db = new Database(DBPATH);
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(wsA, editorId);
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(wsA, wsAdminId);
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

const api = (method, url, body, token, ws) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(ws ? { 'X-Workspace-Id': ws } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const me = async (tok) => (await api('GET', '/api/auth/me', null, tok, wsA)).body;
const pluginPages = async (tok) => ((await api('GET', '/api/plugin-pages', null, tok, wsA)).body.pages || []).map((p) => `${p.plugin_id}/${p.id}`);

test('only workspace admins manage groups, and the list carries members, core pages and plugin pages', async () => {
  assert.equal((await api('GET', '/api/member-groups', null, editorJwt, wsA)).status, 403);
  assert.equal((await api('POST', '/api/member-groups', { name: 'x' }, editorJwt, wsA)).status, 403);
  const r = await api('GET', '/api/member-groups', null, wsAdminJwt, wsA);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.groups, []);
  assert.ok(r.body.members.some((m) => m.id === editorId));
  assert.ok(r.body.core_pages.some((p) => p.id === 'os-updates' && p.api_gated));
  assert.ok(r.body.core_pages.some((p) => p.id === 'content' && !p.api_gated));
  assert.deepEqual(r.body.locked_for_admins, ['members', 'settings']);
  assert.ok(r.body.plugin_pages.some((p) => p.id === 'plugin:hello-page/hello' && p.active));
});

test('validation: typos, malformed plugin ids and outsiders are refused', async () => {
  const post = (b) => api('POST', '/api/member-groups', b, ownerJwt, wsA);
  assert.equal((await post({})).status, 400, 'a name is required');
  assert.match((await post({ name: 'x', hidden_pages: ['wall'] })).body.error, /unknown page id/);
  assert.equal((await post({ name: 'x', hidden_pages: ['plugin:Bad/x'] })).status, 400);
  assert.equal((await post({ name: 'x', plugin_pages_shown: ['walls'] })).status, 400);
  assert.equal((await post({ name: 'x', everyone: 'yes' })).status, 400);
  const outsider = db.prepare("SELECT id FROM users WHERE email = 'mg-other@test.local'").get().id;
  assert.match((await post({ name: 'x', member_ids: [outsider] })).body.error, /members of this workspace/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM member_groups').get().n, 0);
});

test('verify7-5: a name that is not text is refused as such, with field, on create and update', async () => {
  const post = (b) => api('POST', '/api/member-groups', b, ownerJwt, wsA);
  for (const name of [{ a: 1 }, ['x', 'y'], true]) {
    const r = await post({ name });
    assert.equal(r.status, 400, JSON.stringify(name));
    assert.deepEqual(r.body, { error: 'name must be text', field: 'name' });
  }
  const missing = await post({ name: '   ' });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.field, 'name');
  assert.match(missing.body.error, /^name is required/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM member_groups').get().n, 0, 'nothing is stored');
  const g = await post({ name: 'Front desk' });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  const id = g.body.id || (g.body.group && g.body.group.id);
  const put = await api('PUT', `/api/member-groups/${id}`, { name: { a: 1 } }, ownerJwt, wsA);
  assert.equal(put.status, 400);
  assert.deepEqual(put.body, { error: 'name must be text', field: 'name' });
  assert.equal(db.prepare('SELECT name FROM member_groups WHERE id = ?').get(id).name, 'Front desk');
  assert.equal((await api('DELETE', `/api/member-groups/${id}`, null, ownerJwt, wsA)).status < 300, true);
});

test('a group hides pages: /me lists them, the page API answers 404, and only for its members', async () => {
  const made = await api('POST', '/api/member-groups', {
    name: 'Info desk', description: 'content only', member_ids: [editorId],
    hidden_pages: ['dashboard', 'layouts', 'os-updates', 'plugin:not-installed-yet/*'],
  }, ownerJwt, wsA);
  assert.equal(made.status, 201);
  assert.equal(made.body.name, 'Info desk');
  assert.deepEqual(made.body.members, [editorId]);
  assert.ok(made.body.hidden_pages.includes('plugin:not-installed-yet/*'), 'a rule for a plugin that is not installed is kept');
  assert.ok(db.prepare("SELECT 1 FROM activity_log WHERE action = 'member_group_created' AND workspace_id = ?").get(wsA));

  const m = await me(editorJwt);
  assert.deepEqual(m.hidden_pages.slice().sort(), ['dashboard', 'layouts', 'os-updates']);
  assert.equal((await api('GET', '/api/os-updates', null, editorJwt, wsA)).status, 404, 'the page API is gone for the member');
  assert.equal((await api('GET', '/api/os-updates', null, ownerJwt, wsA)).status, 200, 'and still there for everyone else');
  assert.deepEqual((await me(ownerJwt)).hidden_pages, []);
  assert.equal((await api('GET', '/api/content', null, editorJwt, wsA)).status, 200, 'a shared API is never gated');
  assert.equal((await api('GET', '/api/devices', null, editorJwt, wsA)).status, 200);
});

test('an everyone-group reaches admins too, but an admin keeps Members and Settings', async () => {
  const g = await api('POST', '/api/member-groups', { name: 'Declutter', everyone: true, hidden_pages: ['curbside', 'members', 'settings'] }, ownerJwt, wsA);
  assert.equal(g.status, 201);
  assert.deepEqual((await me(wsAdminJwt)).hidden_pages, ['curbside']);
  assert.deepEqual((await me(editorJwt)).hidden_pages.slice().sort(), ['curbside', 'dashboard', 'layouts', 'members', 'os-updates', 'settings']);
  assert.equal((await api('GET', '/api/curbside', null, wsAdminJwt, wsA)).status, 404);
  // The other workspace is untouched, and cannot reach this group.
  assert.deepEqual((await api('GET', '/api/auth/me', null, otherJwt, wsB)).body.hidden_pages, []);
  assert.equal((await api('PUT', '/api/member-groups/' + g.body.id, { name: 'mine' }, otherJwt, wsB)).status, 404);
  assert.equal((await api('DELETE', '/api/member-groups/' + g.body.id, null, otherJwt, wsB)).status, 404);
  const del = await api('DELETE', '/api/member-groups/' + g.body.id, null, wsAdminJwt, wsA);
  assert.equal(del.status, 200);
  assert.deepEqual((await me(wsAdminJwt)).hidden_pages, []);
  assert.equal((await api('GET', '/api/curbside', null, wsAdminJwt, wsA)).status, 200, 'the 404 above was the group, not a missing path');
});

test('plugin pages: wildcard, default hide with an exception, and the sidebar list follows', async () => {
  assert.deepEqual(await pluginPages(editorJwt), ['hello-page/hello']);
  const g = await api('POST', '/api/member-groups', { name: 'No plugins', member_ids: [editorId], plugin_pages_default: 'hide' }, ownerJwt, wsA);
  assert.equal(g.status, 201);
  assert.deepEqual(await pluginPages(editorJwt), [], 'default hide covers every plugin page it does not list');
  assert.deepEqual(await pluginPages(ownerJwt), ['hello-page/hello'], 'not for people outside the group');
  const ex = await api('PUT', '/api/member-groups/' + g.body.id, { plugin_pages_shown: ['plugin:hello-page/hello'] }, ownerJwt, wsA);
  assert.equal(ex.status, 200);
  assert.deepEqual(await pluginPages(editorJwt), ['hello-page/hello'], 'an exception shows it again');
  const wild = await api('POST', '/api/member-groups', { name: 'No hello', member_ids: [editorId], hidden_pages: ['plugin:hello-page/*'] }, ownerJwt, wsA);
  assert.equal(wild.status, 201);
  assert.deepEqual(await pluginPages(editorJwt), [], "another group's wildcard still hides it: groups add up");
});

test('leaving the workspace takes a person out of its groups', async () => {
  assert.ok(db.prepare('SELECT COUNT(*) n FROM member_group_members WHERE user_id = ?').get(editorId).n > 0);
  const r = await api('DELETE', `/api/workspaces/${wsA}/members/${editorId}`, null, ownerJwt, wsA);
  assert.ok(r.status === 200 || r.status === 204, String(r.status) + JSON.stringify(r.body));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM member_group_members WHERE user_id = ?').get(editorId).n, 0);
});
