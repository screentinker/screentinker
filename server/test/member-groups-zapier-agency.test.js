'use strict';

/*
 * QA sweep (accounts) on a real server:
 *   - member groups apply to the Zapier actions the way they apply to each area's own mount: the
 *     data action is Data sources, the emergency and playlist actions are Screens, the trigger action
 *     is Triggers, subscribing is Automation (403 area_read_only), for a session and for a token
 *     (/api/zapier is in WRITE_UNGATED, so the gate is in routes/zapier.js);
 *   - an agency token follows its minter's groups: an upload is Content, an item is Playlists;
 *   - workspace member changes name the person and the roles in the activity log, and the row's
 *     device_id is a screen, never the workspace id;
 *   - GET /api/groups/:id/devices gives tags as a list and the resolved capabilities (Device schema).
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
const DATA_DIR = path.join(os.tmpdir(), 'st-mgza-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const LOG = DATA_DIR + '.log';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PW = 'ZapierAgencyPassw0rd!';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let proc, BASE, db, wsA;
const U = {};

const api = (method, url, body, token) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(wsA && !String(token).startsWith('st_') ? { 'X-Workspace-Id': wsA } : {}) },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const isReadOnly = (r, area) => r.status === 403 && r.body && r.body.code === 'area_read_only' && (!area || r.body.area === area);

async function register(name, ip) {
  const r = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email: `${name}-${crypto.randomBytes(3).toString('hex')}@test.local`, password: PW, name }),
  }).then((x) => x.json());
  assert.ok(r.token, JSON.stringify(r));
  return { jwt: r.token, id: r.user.id, ws: r.current_workspace_id, email: r.user.email };
}
async function joinA(u, role) {
  db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(wsA, u.id, role);
  const sw = await api('POST', '/api/auth/switch-workspace', { workspace_id: wsA }, u.jwt);
  assert.equal(sw.status, 200, JSON.stringify(sw.body));
  u.jwt = sw.body.token || u.jwt;
}
async function group(body) {
  const g = await api('POST', '/api/member-groups', body, U.owner.jwt);
  assert.equal(g.status, 201, JSON.stringify(g.body));
  return g.body.id;
}
const dropGroup = (id) => api('DELETE', `/api/member-groups/${id}`, undefined, U.owner.jwt);
const rowsOf = (dsId) => JSON.parse(db.prepare('SELECT config FROM data_sources WHERE id = ?').get(dsId).config).rows;

before(async () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', logFd, logFd],
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', GO2RTC_URL: '', JWT_SECRET: 'e2e-mg-zapier-agency' },
  });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await sleep(200);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  U.owner = await register('za-owner', '203.0.113.91');
  wsA = U.owner.ws;
  db = new Database(DBPATH);
  U.editor = await register('za-editor', '203.0.113.92');
  U.wsAdmin = await register('za-wsadmin', '203.0.113.93');
  U.other = await register('za-other', '203.0.113.94');
  await joinA(U.editor, 'workspace_editor');
  await joinA(U.wsAdmin, 'workspace_admin');
  const mint = async (u, body) => {
    const t = await api('POST', '/api/tokens', body, u.jwt);
    assert.equal(t.status, 201, JSON.stringify(t.body));
    return t.body.token;
  };
  U.editorWrite = await mint(U.editor, { name: 'za-write', scope: 'write' });
  U.adminFull = await mint(U.wsAdmin, { name: 'za-full', scope: 'full' });
  const pl = await api('POST', '/api/playlists', { name: 'Agency target' }, U.owner.jwt);
  assert.equal(pl.status, 201, JSON.stringify(pl.body));
  U.playlist = pl.body.id;
  U.agency = await mint(U.editor, { name: 'za-agency', scope: 'agency', target_playlist_ids: [U.playlist] });
  const ds = await api('POST', '/api/data-sources', { name: 'Prices', type: 'table', config: { columns: ['item', 'price'], rows: [['tea', '2']] } }, U.owner.jwt);
  assert.equal(ds.status, 201, JSON.stringify(ds.body));
  U.ds = ds.body.id;
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

test('Zapier data action: refused when Data sources is view only or hidden, for the session and the token', async () => {
  const data = (tok, rows) => api('POST', '/api/zapier/actions/data', { data_source_id: U.ds, mode: 'replace', rows }, tok);
  const g = await group({ name: 'RO data', member_ids: [U.editor.id], readonly_pages: ['data-sources'] });
  // The area's own mount refuses (unchanged), and the Zapier door refuses the same way now.
  assert.ok(isReadOnly(await api('PUT', `/api/data-sources/${U.ds}`, { name: 'x' }, U.editor.jwt), 'data-sources'));
  assert.ok(isReadOnly(await data(U.editor.jwt, [{ item: 'tea', price: '0' }]), 'data-sources'));
  assert.ok(isReadOnly(await data(U.editorWrite, [{ item: 'tea', price: '0' }]), 'data-sources'), 'the token follows its minter');
  assert.deepEqual(rowsOf(U.ds), [['tea', '2']], 'nothing was written');
  // Hidden counts too.
  await api('PUT', `/api/member-groups/${g}`, { readonly_pages: [], hidden_pages: ['data-sources'] }, U.owner.jwt);
  assert.ok(isReadOnly(await api('POST', '/api/zapier/actions/data', { data_source_id: U.ds, mode: 'append', rows: [{ item: 'x', price: '1' }] }, U.editorWrite), 'data-sources'));
  // Another area being view only does not touch it, and with the group gone it writes again.
  await api('PUT', `/api/member-groups/${g}`, { hidden_pages: [], readonly_pages: ['content'] }, U.owner.jwt);
  const ok = await data(U.editorWrite, [{ item: 'tea', price: '3' }]);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  await dropGroup(g);
  // Reads stay open.
  assert.equal((await api('GET', '/api/zapier/me', undefined, U.editorWrite)).status, 200);
});

test('Zapier admin actions: emergency and playlist are Screens, trigger is Triggers, subscribing is Automation', async () => {
  const g = await group({ name: 'RO screens', member_ids: [U.wsAdmin.id], readonly_pages: ['dashboard', 'triggers', 'automation'] });
  for (const tok of [U.wsAdmin.jwt, U.adminFull]) {
    assert.ok(isReadOnly(await api('POST', '/api/zapier/actions/emergency', { op: 'raise', headline: 'Drill', message: 'Test' }, tok), 'dashboard'));
    assert.ok(isReadOnly(await api('POST', '/api/zapier/actions/playlist', { op: 'start', playlist_id: U.playlist, minutes: 5 }, tok), 'dashboard'));
    assert.ok(isReadOnly(await api('POST', '/api/zapier/actions/trigger', { trigger_id: 'nope', op: 'fire' }, tok), 'triggers'));
    assert.ok(isReadOnly(await api('POST', '/api/zapier/subscriptions', { event: 'device.offline', target_url: 'https://hooks.example.com/x' }, tok), 'automation'));
  }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM automation_subscriptions WHERE workspace_id = ?").get(wsA).n, 0);
  // Only the areas named: with Screens editable again, the playlist action reaches its own checks.
  await api('PUT', `/api/member-groups/${g}`, { readonly_pages: ['triggers'] }, U.owner.jwt);
  const pl = await api('POST', '/api/zapier/actions/playlist', { op: 'stop' }, U.adminFull);
  assert.notEqual(pl.body && pl.body.code, 'area_read_only', JSON.stringify(pl.body));
  await dropGroup(g);
});

test('an agency token follows its minter: no uploads when Content is view only, no items when Playlists is', async () => {
  const upload = () => {
    const fd = new FormData();
    fd.append('file', new Blob([PNG], { type: 'image/png' }), 'a.png');
    return fetch(BASE + '/api/agency/content', { method: 'POST', headers: { Authorization: 'Bearer ' + U.agency }, body: fd })
      .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  };
  const addItem = (contentId) => api('POST', `/api/agency/playlists/${U.playlist}/items`, { content_id: contentId }, U.agency);
  const items = () => db.prepare('SELECT COUNT(*) n FROM playlist_items WHERE playlist_id = ?').get(U.playlist).n;

  // Before any group: it works.
  const first = await upload();
  assert.equal(first.status, 201, JSON.stringify(first.body));

  const g = await group({ name: 'RO content', member_ids: [U.editor.id], readonly_pages: ['content'] });
  const before = db.prepare('SELECT COUNT(*) n FROM content WHERE workspace_id = ?').get(wsA).n;
  assert.ok(isReadOnly(await upload(), 'content'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM content WHERE workspace_id = ?').get(wsA).n, before, 'nothing was stored');
  // Playlists is still editable: the item goes in.
  const ok = await addItem(first.body.id);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const n = items();

  await api('PUT', `/api/member-groups/${g}`, { readonly_pages: [], hidden_pages: ['playlists'] }, U.owner.jwt);
  assert.ok(isReadOnly(await addItem(first.body.id), 'playlists'), 'hidden counts too');
  await api('PUT', `/api/member-groups/${g}`, { hidden_pages: [], readonly_pages: ['playlists'] }, U.owner.jwt);
  assert.ok(isReadOnly(await addItem(first.body.id), 'playlists'));
  assert.equal(items(), n, 'no item was added');
  // Reads stay open for it.
  assert.equal((await api('GET', '/api/agency/playlists', undefined, U.agency)).status, 200);
  await dropGroup(g);
  assert.equal((await upload()).status, 201, 'with the group gone it uploads again');
});

test('workspace member changes are logged with the person and the roles, and no workspace id as device_id', async () => {
  const before = db.prepare('SELECT MAX(id) m FROM activity_log').get().m || 0;
  const inv = await api('POST', `/api/workspaces/${wsA}/invites`, { email: 'Invitee.Person@example.org', role: 'workspace_viewer' }, U.owner.jwt);
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  assert.equal((await api('DELETE', `/api/workspaces/${wsA}/invites/${inv.body.id}`, undefined, U.owner.jwt)).status, 200);
  await joinA(U.other, 'workspace_editor');
  assert.equal((await api('PUT', `/api/workspaces/${wsA}/members/${U.other.id}`, { role: 'workspace_viewer' }, U.owner.jwt)).status, 200);
  assert.equal((await api('DELETE', `/api/workspaces/${wsA}/members/${U.other.id}`, undefined, U.owner.jwt)).status, 200);
  await sleep(100);
  const rows = db.prepare('SELECT action, details, device_id, workspace_id FROM activity_log WHERE id > ? ORDER BY id').all(before);
  const one = (action) => rows.find((r) => r.action === action);
  assert.match(one('workspace:invite_created').details, /: i\*\*\*@example\.org as workspace_viewer/);
  assert.match(one('workspace:invite_cancelled').details, /: i\*\*\*@example\.org as workspace_viewer/);
  assert.ok(!rows.some((r) => /invitee\.person/i.test(r.details || '')), 'the invited address is masked');
  const ref = `user ${U.other.id} (`;
  assert.ok(one('workspace:member_role_changed').details.includes(ref), one('workspace:member_role_changed').details);
  assert.match(one('workspace:member_role_changed').details, /from workspace_editor to workspace_viewer$/);
  assert.match(one('workspace:member_removed').details, /\(was workspace_viewer\)$/);
  assert.ok(one('workspace:member_removed').details.includes(ref));
  for (const a of ['workspace:invite_created', 'workspace:member_role_changed', 'workspace:member_removed']) assert.equal(one(a).workspace_id, wsA, a);
  assert.ok(!rows.some((r) => r.device_id === wsA), 'the workspace id is never put in device_id: ' + JSON.stringify(rows.filter((r) => r.device_id)));
});

test('GET /api/groups/:id/devices, PUT /api/devices/:id: tags as a list and the resolved capabilities', async () => {
  const dev = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, platform, created_at)
              VALUES (?, 'Lobby', 'offline', ?, ?, ?, 'pi', 'Linux/Debian 12', strftime('%s','now'))`)
    .run(dev, wsA, U.owner.id, crypto.randomBytes(32).toString('hex'));
  const put = await api('PUT', `/api/devices/${dev}`, { tags: ['t1'] }, U.owner.jwt);
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.deepEqual(put.body.tags, ['t1']);
  assert.ok(Array.isArray(put.body.capabilities) && put.body.capabilities.length > 0, JSON.stringify(put.body.capabilities));
  const g = await api('POST', '/api/groups', { name: 'Floor 1' }, U.owner.jwt);
  assert.ok(g.status === 200 || g.status === 201, JSON.stringify(g.body));
  assert.ok([200, 201].includes((await api('POST', `/api/groups/${g.body.id}/devices`, { device_id: dev }, U.owner.jwt)).status));
  const list = await api('GET', `/api/groups/${g.body.id}/devices`, undefined, U.owner.jwt);
  assert.equal(list.status, 200);
  const row = list.body.find((d) => d.id === dev);
  assert.deepEqual(row.tags, ['t1']);
  const one = await api('GET', `/api/devices/${dev}`, undefined, U.owner.jwt);
  assert.deepEqual(row.capabilities, one.body.capabilities, 'the same set GET /api/devices/:id gives');
  assert.equal(row.device_token, undefined, 'still sanitised');
});
