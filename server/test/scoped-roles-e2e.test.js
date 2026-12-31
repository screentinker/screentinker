'use strict';

/*
 * #1192 scoped roles end to end (docs/scoped-roles.md, lib/resource-scope.js): the real server.js, real
 * sessions, real API tokens and the MCP endpoint.
 *
 * Workspace A has folders Lobby (with Lobby/Sub inside) and Cafe, content in each plus one item at the
 * root, and playlists Lobby and Cafe. The group "Info desk" limits its members to the Lobby folder and
 * the Lobby playlist. Its members: a scoped editor, a scoped viewer and a workspace admin (whom the
 * scope never limits). An unscoped editor and the owner see everything, exactly as before.
 *
 * Every out-of-scope id must answer exactly like an id that does not exist, through every path: list,
 * search, paging, by id, batches, folders, playlists and their items, the public file routes, an API
 * token, MCP, and the X-Workspace-Id header of another workspace the person is not limited in.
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
const DATA_DIR = path.join(os.tmpdir(), 'st-scoped-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const LOG = DATA_DIR + '.log';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PW = 'ScopedRolesPassw0rd!';

let proc, BASE, db;
const U = {};
const F = {};   // folders
const C = {};   // content
const P = {};   // playlists
let groupId;

const api = (method, url, body, token, ws) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(ws ? { 'X-Workspace-Id': ws } : {}) },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

let rpcId = 0;
const mcpTool = (token, name, args) => fetch(BASE + '/mcp', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args || {} } }),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const mcpText = (r) => r.body && r.body.result && r.body.result.content && r.body.result.content[0] && r.body.result.content[0].text;

let ipN = 10;
async function register(name) {
  const r = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${ipN++}` },
    body: JSON.stringify({ email: `${name}-${crypto.randomBytes(3).toString('hex')}@test.local`, password: PW, name }),
  }).then((x) => x.json());
  assert.ok(r.token, JSON.stringify(r));
  return { jwt: r.token, id: r.user.id, ws: r.current_workspace_id };
}

function addContent(name, folderId, extra = {}) {
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, remote_url, folder_id, tags)
              VALUES (?, ?, ?, ?, '', 'image/png', 'https://example.com/x.png', ?, ?)`)
    .run(id, U.owner.id, U.owner.ws, name, folderId, JSON.stringify(extra.tags || []));
  return id;
}

const NOT_FOUND = { error: 'Content not found' };

before(async () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', logFd, logFd],
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', GO2RTC_URL: '', JWT_SECRET: 'e2e-scoped-roles', ST_SKIP_DEP_PREFLIGHT: '1' },
  });
  let up = false;
  for (let i = 0; i < 150 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await sleep(200);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-3000));
  U.owner = await register('owner');
  U.editor = await register('scoped-editor');
  U.viewer = await register('scoped-viewer');
  U.admin = await register('ws-admin');
  U.free = await register('free-editor');
  U.empty = await register('empty-editor');
  db = new Database(DBPATH);
  const A = U.owner.ws;
  const join = db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)');
  join.run(A, U.editor.id, 'workspace_editor');
  join.run(A, U.viewer.id, 'workspace_viewer');
  join.run(A, U.admin.id, 'workspace_admin');
  join.run(A, U.free.id, 'workspace_editor');
  join.run(A, U.empty.id, 'workspace_editor');

  const folder = async (name, parent_id) => {
    const r = await api('POST', '/api/folders', { name, parent_id }, U.owner.jwt, A);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id;
  };
  F.lobby = await folder('Lobby');
  F.sub = await folder('Sub', F.lobby);
  F.cafe = await folder('Cafe');
  F.gone = await folder('Gone soon');
  C.lobby = addContent('shared lobby.png', F.lobby, { tags: ['lobbytag'] });
  C.sub = addContent('shared sub.png', F.sub);
  C.cafe = addContent('shared cafe.png', F.cafe, { tags: ['cafetag'] });
  C.root = addContent('shared root.png', null);
  C.gone = addContent('in gone.png', F.gone);

  const playlist = async (name) => {
    const r = await api('POST', '/api/playlists', { name }, U.owner.jwt, A);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id;
  };
  P.lobby = await playlist('Lobby loop');
  P.cafe = await playlist('Cafe loop');
  assert.equal((await api('POST', `/api/playlists/${P.lobby}/items`, { content_id: C.lobby }, U.owner.jwt, A)).status, 201);
  assert.equal((await api('POST', `/api/playlists/${P.cafe}/items`, { content_id: C.cafe }, U.owner.jwt, A)).status, 201);

  // A screen in A, for the refused routers and the header trick.
  U.device = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, platform, created_at)
              VALUES (?, 'Lobby screen', 'offline', ?, ?, ?, 'pi', 'Linux/Debian 12', strftime('%s','now'))`)
    .run(U.device, A, U.owner.id, crypto.randomBytes(32).toString('hex'));

  // Tokens minted BEFORE the scope exists: the scope must still apply to them, at request time.
  const tok = await api('POST', '/api/tokens', { name: 'editor-tok', scope: 'write' }, U.editor.jwt, A);
  assert.equal(tok.status, 201, JSON.stringify(tok.body));
  U.editor.token = tok.body.token;

  const g = await api('POST', '/api/member-groups', {
    name: 'Info desk', member_ids: [U.editor.id, U.viewer.id, U.admin.id],
    scope: { mode: 'limited', content_folders: [F.lobby], playlists: [P.lobby] },
  }, U.owner.jwt, A);
  assert.equal(g.status, 201, JSON.stringify(g.body));
  groupId = g.body.id;
  const e = await api('POST', '/api/member-groups', {
    name: 'Nothing yet', member_ids: [U.empty.id], scope: { mode: 'limited', content_folders: [F.gone], playlists: [] },
  }, U.owner.jwt, A);
  assert.equal(e.status, 201, JSON.stringify(e.body));
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

const A = () => U.owner.ws;
const ids = (list) => (Array.isArray(list) ? list : list.items).map((c) => c.id).sort();

/* -------------------------------------------------------------------------------- the group API */

test('the group API stores the scope, names it, and says who it does not limit', async () => {
  const r = await api('GET', '/api/member-groups', undefined, U.owner.jwt, A());
  assert.equal(r.status, 200);
  const g = r.body.groups.find((x) => x.id === groupId);
  assert.equal(g.scope.mode, 'limited');
  assert.deepEqual(g.scope.content_folders.map((f) => f.name), ['Lobby']);
  assert.deepEqual(g.scope.playlists.map((p) => p.name), ['Lobby loop']);
  assert.deepEqual(g.scope.not_limited, [U.admin.id], 'the workspace admin in the group is not limited');
  assert.ok(r.body.scope_options.content_folders.some((f) => f.id === F.cafe));
  // A folder of another workspace is refused like an unknown one.
  const other = db.prepare('INSERT INTO content_folders (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)');
  const foreign = crypto.randomUUID();
  other.run(foreign, U.editor.id, U.editor.ws, 'Elsewhere');
  const bad = await api('PUT', `/api/member-groups/${groupId}`, { scope: { mode: 'limited', content_folders: [foreign] } }, U.owner.jwt, A());
  assert.equal(bad.status, 400);
  const bad2 = await api('PUT', `/api/member-groups/${groupId}`, { scope: { mode: 'sometimes' } }, U.owner.jwt, A());
  assert.equal(bad2.status, 400);
  // An editor cannot change groups at all.
  assert.equal((await api('PUT', `/api/member-groups/${groupId}`, { scope: { mode: 'all' } }, U.free.jwt, A())).status, 403);
  // The change is in the activity log.
  const logged = db.prepare("SELECT details FROM activity_log WHERE action = 'member_group_scope_changed' AND workspace_id = ?").all(A());
  assert.ok(logged.some((l) => /Info desk: limited to folders Lobby; playlists Lobby loop/.test(l.details)), JSON.stringify(logged));
});

test('/me carries the scope and hides every page but Content, Playlists and Reviews', async () => {
  const me = await api('GET', '/api/auth/me', undefined, U.editor.jwt, A());
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.scope.content_folders.map((f) => f.id), [F.lobby]);
  assert.deepEqual(me.body.scope.playlists.map((p) => p.id), [P.lobby]);
  assert.ok(me.body.hidden_pages.includes('dashboard') && !me.body.hidden_pages.includes('reviews'));
  assert.ok(!me.body.hidden_pages.includes('content') && !me.body.hidden_pages.includes('playlists'));
  const free = await api('GET', '/api/auth/me', undefined, U.free.jwt, A());
  assert.equal(free.body.scope, null);
  assert.ok(!free.body.hidden_pages.includes('dashboard'));
  const admin = await api('GET', '/api/auth/me', undefined, U.admin.jwt, A());
  assert.equal(admin.body.scope, null, 'a workspace admin in a limited group is not limited');
});

/* -------------------------------------------------------------------------------- content */

test('list, search, tag search, paging and counts cover the scope only (subfolders included, root never)', async () => {
  const all = await api('GET', '/api/content', undefined, U.editor.jwt, A());
  assert.equal(all.status, 200);
  assert.deepEqual(ids(all.body), [C.lobby, C.sub].sort());
  const env = await api('GET', '/api/content?envelope=1&q=shared', undefined, U.editor.jwt, A());
  assert.deepEqual(ids(env.body), [C.lobby, C.sub].sort());
  assert.equal(env.body.total, 2);
  assert.deepEqual(ids((await api('GET', '/api/content?q=%23cafetag', undefined, U.editor.jwt, A())).body), []);
  assert.deepEqual(ids((await api('GET', `/api/content?folder_id=${F.cafe}`, undefined, U.editor.jwt, A())).body), []);
  assert.deepEqual(ids((await api('GET', '/api/content?folder_id=root', undefined, U.editor.jwt, A())).body), []);
  const focus = await api('GET', `/api/content?envelope=1&limit=1&focus_id=${C.cafe}`, undefined, U.editor.jwt, A());
  assert.equal(focus.body.offset, 0);
  assert.ok(!ids(focus.body).includes(C.cafe));
  const sum = await api('GET', '/api/content/library-summary', undefined, U.editor.jwt, A());
  assert.equal(sum.body.all, 2);
  const legacy = await api('GET', '/api/content/folders', undefined, U.editor.jwt, A());
  assert.equal(legacy.status, 200);
  // The viewer in the same group: the same view.
  assert.deepEqual(ids((await api('GET', '/api/content', undefined, U.viewer.jwt, A())).body), [C.lobby, C.sub].sort());
});

test('unscoped members and admins are unchanged', async () => {
  for (const who of [U.free, U.admin, U.owner]) {
    const r = await api('GET', '/api/content', undefined, who.jwt, A());
    assert.deepEqual(ids(r.body), [C.lobby, C.sub, C.cafe, C.root, C.gone].sort());
    assert.equal((await api('GET', `/api/content/${C.cafe}`, undefined, who.jwt, A())).status, 200);
    assert.equal((await api('GET', '/api/devices', undefined, who.jwt, A())).status, 200);
    const pls = await api('GET', '/api/playlists', undefined, who.jwt, A());
    assert.deepEqual(pls.body.map((p) => p.id).sort(), [P.lobby, P.cafe].sort());
  }
});

test('every by-id content route answers an out-of-scope id exactly like an unknown one', async () => {
  const unknown = crypto.randomUUID();
  const routes = [
    ['GET', (id) => `/api/content/${id}`],
    ['GET', (id) => `/api/content/${id}/usage`],
    ['GET', (id) => `/api/content/${id}/tv-copies`],
    ['GET', (id) => `/api/content/${id}/image-as-video-status`],
    ['GET', (id) => `/api/content/${id}/audio-tracks`],
    ['GET', (id) => `/api/content/${id}/locations`],
    ['POST', (id) => `/api/content/${id}/tv-copies/retry`],
    ['POST', (id) => `/api/content/${id}/image-as-video/retry`],
    ['POST', (id) => `/api/content/${id}/bundle-preview`],
    ['PUT', (id) => `/api/content/${id}`, { filename: 'HIJACKED.png' }],
    ['DELETE', (id) => `/api/content/${id}`],
  ];
  for (const [method, url, body] of routes) {
    const ref = await api(method, url(unknown), body, U.editor.jwt, A());
    for (const id of [C.cafe, C.root]) {
      const r = await api(method, url(id), body, U.editor.jwt, A());
      assert.equal(r.status, 404, `${method} ${url(id)} ${JSON.stringify(r.body)}`);
      assert.deepEqual(r.body, ref.body, `${method} ${url('<id>')} answers like an unknown id`);
    }
  }
  assert.equal(db.prepare('SELECT filename FROM content WHERE id = ?').get(C.cafe).filename, 'shared cafe.png');
  assert.ok(db.prepare('SELECT 1 FROM content WHERE id = ?').get(C.root));
  // In scope (a subfolder too): fine.
  assert.equal((await api('GET', `/api/content/${C.sub}`, undefined, U.editor.jwt, A())).status, 200);
  const usage = await api('GET', `/api/content/${C.lobby}/usage`, undefined, U.editor.jwt, A());
  assert.deepEqual(usage.body.playlists.map((p) => p.id), [P.lobby]);
  // The viewer reads but cannot write.
  assert.equal((await api('GET', `/api/content/${C.lobby}`, undefined, U.viewer.jwt, A())).status, 200);
  assert.equal((await api('PUT', `/api/content/${C.lobby}`, { filename: 'x.png' }, U.viewer.jwt, A())).status, 403);
  assert.equal((await api('GET', `/api/content/${C.cafe}`, undefined, U.viewer.jwt, A())).status, 404);
});

test('batch delete, move and tag refuse the whole batch when one id is out of scope', async () => {
  const del = await api('POST', '/api/content/batch/delete', { ids: [C.sub, C.cafe] }, U.editor.jwt, A());
  assert.equal(del.status, 404);
  assert.ok(db.prepare('SELECT 1 FROM content WHERE id = ?').get(C.sub), 'nothing was deleted');
  const tag = await api('POST', '/api/content/batch/tags', { ids: [C.lobby, C.root], add: ['x'] }, U.editor.jwt, A());
  assert.equal(tag.status, 404);
  assert.equal(db.prepare('SELECT tags FROM content WHERE id = ?').get(C.lobby).tags, '["lobbytag"]');
  const intoCafe = await api('POST', '/api/content/batch/move', { ids: [C.lobby], folder_id: F.cafe }, U.editor.jwt, A());
  assert.equal(intoCafe.status, 403);
  const toRoot = await api('POST', '/api/content/batch/move', { ids: [C.lobby], folder_id: null }, U.editor.jwt, A());
  assert.equal(toRoot.status, 403);
  assert.equal(toRoot.body.code, 'scope_folder_required');
  assert.equal(db.prepare('SELECT folder_id FROM content WHERE id = ?').get(C.lobby).folder_id, F.lobby);
  const ok = await api('POST', '/api/content/batch/move', { ids: [C.sub], folder_id: F.lobby }, U.editor.jwt, A());
  assert.equal(ok.status, 200);
  assert.equal((await api('POST', '/api/content/batch/move', { ids: [C.sub], folder_id: F.sub }, U.editor.jwt, A())).status, 200);
  const tagOk = await api('POST', '/api/content/batch/tags', { ids: [C.lobby], add: ['fresh'] }, U.editor.jwt, A());
  assert.equal(tagOk.status, 200);
  // A tag rename rewrites the whole workspace: refused.
  const rename = await api('POST', '/api/content/tags/rename', { from: 'lobbytag', to: 'other' }, U.editor.jwt, A());
  assert.equal(rename.status, 403);
  assert.equal(rename.body.code, 'scope_restricted');
  // Moving through PUT /:id: only inside the scope.
  assert.equal((await api('PUT', `/api/content/${C.sub}`, { folder_id: F.cafe }, U.editor.jwt, A())).status, 403);
  assert.equal((await api('PUT', `/api/content/${C.sub}`, { folder_id: null }, U.editor.jwt, A())).status, 403);
});

test('new content goes into an in-scope folder only', async () => {
  const root = await api('POST', '/api/content/hold', { name: 'Hold', mode: 'blank' }, U.editor.jwt, A());
  assert.equal(root.status, 403);
  assert.equal(root.body.code, 'scope_folder_required');
  const cafe = await api('POST', '/api/content/hold', { name: 'Hold', mode: 'blank', folder_id: F.cafe }, U.editor.jwt, A());
  assert.equal(cafe.status, 403);
  const ok = await api('POST', '/api/content/hold', { name: 'Hold', mode: 'blank', folder_id: F.sub }, U.editor.jwt, A());
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  db.prepare('DELETE FROM content WHERE id = ?').run(ok.body.id);
  const session = await api('POST', '/api/content/uploads', { filename: 'a.png', size: 10 }, U.editor.jwt, A());
  assert.equal(session.status, 403);
  assert.equal(session.body.code, 'scope_folder_required');
  // The unscoped editor still adds at the root.
  const free = await api('POST', '/api/content/hold', { name: 'Hold', mode: 'blank' }, U.free.jwt, A());
  assert.equal(free.status, 201);
  db.prepare('DELETE FROM content WHERE id = ?').run(free.body.id);
});

/* -------------------------------------------------------------------------------- folders */

test('the folder tree shows the granted folders as roots; anchors and the root are not theirs to change', async () => {
  const tree = await api('GET', '/api/folders', undefined, U.editor.jwt, A());
  assert.deepEqual(tree.body.map((f) => f.id).sort(), [F.lobby, F.sub].sort());
  const lobby = tree.body.find((f) => f.id === F.lobby);
  assert.equal(lobby.parent_id, null);
  assert.equal(lobby.scope_root, true);
  assert.equal((await api('POST', '/api/folders', { name: 'At root' }, U.editor.jwt, A())).status, 403);
  assert.equal((await api('POST', '/api/folders', { name: 'In cafe', parent_id: F.cafe }, U.editor.jwt, A())).status, 400);
  const made = await api('POST', '/api/folders', { name: 'Mine', parent_id: F.lobby }, U.editor.jwt, A());
  assert.equal(made.status, 201);
  assert.equal((await api('PUT', `/api/folders/${F.lobby}`, { name: 'Renamed' }, U.editor.jwt, A())).status, 403);
  assert.equal((await api('DELETE', `/api/folders/${F.lobby}`, undefined, U.editor.jwt, A())).status, 403);
  assert.equal((await api('PUT', `/api/folders/${made.body.id}`, { parent_id: null }, U.editor.jwt, A())).status, 403);
  assert.equal((await api('PUT', `/api/folders/${made.body.id}`, { parent_id: F.cafe }, U.editor.jwt, A())).status, 400);
  assert.equal((await api('PUT', `/api/folders/${F.cafe}`, { name: 'x' }, U.editor.jwt, A())).status, 404);
  assert.equal((await api('DELETE', `/api/folders/${F.cafe}`, undefined, U.editor.jwt, A())).status, 404);
  assert.equal((await api('PUT', `/api/folders/${made.body.id}`, { name: 'Mine 2', parent_id: F.sub }, U.editor.jwt, A())).status, 200);
  assert.equal((await api('DELETE', `/api/folders/${made.body.id}`, undefined, U.editor.jwt, A())).status, 200);
  assert.ok(db.prepare('SELECT 1 FROM content_folders WHERE id = ?').get(F.cafe));
});

/* -------------------------------------------------------------------------------- playlists */

test('playlists: only the granted one, and its writes cannot reach outside the scope', async () => {
  const list = await api('GET', '/api/playlists', undefined, U.editor.jwt, A());
  assert.deepEqual(list.body.map((p) => p.id), [P.lobby]);
  const unknown = crypto.randomUUID();
  const byId = [
    ['GET', (id) => `/api/playlists/${id}`],
    ['GET', (id) => `/api/playlists/${id}/items`],
    ['GET', (id) => `/api/playlists/${id}/preview-payload`],
    ['GET', (id) => `/api/playlists/${id}/layout-zone-map`],
    ['PUT', (id) => `/api/playlists/${id}`, { name: 'HIJACKED' }],
    ['POST', (id) => `/api/playlists/${id}/items`, { content_id: C.lobby }],
    ['POST', (id) => `/api/playlists/${id}/items/bulk`, { content_ids: [C.lobby] }],
    ['POST', (id) => `/api/playlists/${id}/publish`],
    ['POST', (id) => `/api/playlists/${id}/discard`],
    ['DELETE', (id) => `/api/playlists/${id}`],
  ];
  for (const [method, url, body] of byId) {
    const ref = await api(method, url(unknown), body, U.editor.jwt, A());
    const r = await api(method, url(P.cafe), body, U.editor.jwt, A());
    assert.equal(r.status, 404, `${method} ${url(P.cafe)} ${JSON.stringify(r.body)}`);
    assert.deepEqual(r.body, ref.body);
  }
  assert.equal(db.prepare('SELECT name FROM playlists WHERE id = ?').get(P.cafe).name, 'Cafe loop');

  assert.equal((await api('GET', `/api/playlists/${P.lobby}`, undefined, U.editor.jwt, A())).status, 200);
  assert.equal((await api('PUT', `/api/playlists/${P.lobby}`, { name: 'Lobby loop 2' }, U.editor.jwt, A())).status, 200);
  const add = await api('POST', `/api/playlists/${P.lobby}/items`, { content_id: C.sub }, U.editor.jwt, A());
  assert.equal(add.status, 201, JSON.stringify(add.body));
  const outside = await api('POST', `/api/playlists/${P.lobby}/items`, { content_id: C.cafe }, U.editor.jwt, A());
  assert.equal(outside.status, 404);
  assert.deepEqual(outside.body, NOT_FOUND);
  const bulk = await api('POST', `/api/playlists/${P.lobby}/items/bulk`, { content_ids: [C.lobby, C.root] }, U.editor.jwt, A());
  assert.equal(bulk.status, 404);
  const paste = await api('POST', `/api/playlists/${P.lobby}/items/selection`, { action: 'paste', items: [{ content_id: C.cafe, duration_sec: 5 }] }, U.editor.jwt, A());
  assert.equal(paste.status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM playlist_items WHERE playlist_id = ? AND content_id IN (?, ?)').get(P.lobby, C.cafe, C.root).n, 0);
  for (const body of [{ widget_id: crypto.randomUUID() }, { child_playlist_id: P.cafe }, { layout_ref_id: crypto.randomUUID() }]) {
    const r = await api('POST', `/api/playlists/${P.lobby}/items`, body, U.editor.jwt, A());
    assert.equal(r.status, 403, JSON.stringify(body));
    assert.equal(r.body.code, 'scope_restricted');
  }
  for (const body of [{ smart_rules: null }, { layout_id: null }]) {
    assert.equal((await api('PUT', `/api/playlists/${P.lobby}`, body, U.editor.jwt, A())).status, 403, JSON.stringify(body));
  }
  assert.equal((await api('POST', '/api/playlists/smart-preview', { smart_rules: { match: 'all', rules: [{ field: 'tag', op: 'has', value: 'cafetag' }] } }, U.editor.jwt, A())).status, 403);
  assert.equal((await api('POST', '/api/playlists', { name: 'New' }, U.editor.jwt, A())).status, 403);
  assert.equal((await api('DELETE', `/api/playlists/${P.lobby}`, undefined, U.editor.jwt, A())).status, 403);
  assert.equal((await api('POST', `/api/playlists/${P.lobby}/assign`, { device_id: U.device }, U.editor.jwt, A())).status, 403);
  const items = await api('GET', `/api/playlists/${P.lobby}/items`, undefined, U.editor.jwt, A());
  assert.equal(items.status, 200);
  const pub = await api('POST', `/api/playlists/${P.lobby}/publish`, undefined, U.editor.jwt, A());
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  // The viewer: reads only.
  assert.equal((await api('GET', `/api/playlists/${P.lobby}`, undefined, U.viewer.jwt, A())).status, 200);
  assert.equal((await api('PUT', `/api/playlists/${P.lobby}`, { name: 'v' }, U.viewer.jwt, A())).status, 403);
});

test('reviews: a scoped editor submits, follows, withdraws and publishes their own items, and sees no others', async () => {
  db.prepare('UPDATE workspaces SET require_approval = 1 WHERE id = ?').run(A());
  db.prepare('INSERT OR IGNORE INTO workspace_reviewers (workspace_id, user_id, added_by, created_at) VALUES (?, ?, ?, 1)').run(A(), U.owner.id, U.owner.id);
  const as = (who) => (method, url, body) => api(method, url, body, U[who].jwt, A());
  const ed = as('editor'), owner = as('owner'), free = as('free');
  try {
    // Somebody else's submission, on an item outside the scope.
    const other = await free('POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: P.cafe });
    assert.equal(other.status, 201, JSON.stringify(other.body));

    assert.equal((await ed('POST', `/api/playlists/${P.lobby}/publish`)).body.code, 'approval_required');
    const sub = await ed('POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: P.lobby, note: 'ready' });
    assert.equal(sub.status, 201, JSON.stringify(sub.body));
    for (const [type, id] of [['playlist', P.cafe], ['content', C.cafe], ['content', C.root], ['widget', 'x'], ['slide_deck', 'x']]) {
      const r = await ed('POST', '/api/approvals/submit', { resource_type: type, resource_id: id });
      assert.equal(r.status, 404, `${type} ${JSON.stringify(r.body)}`);
    }

    for (const url of ['/api/approvals/queue', '/api/approvals/queue?status=all', '/api/approvals/mine?status=all']) {
      const q = await ed('GET', url);
      assert.deepEqual(q.body.map((x) => x.id), [sub.body.id], url);
      assert.deepEqual(q.body[0].affected_device_ids, []);
    }
    assert.ok((await owner('GET', '/api/approvals/queue')).body.length >= 2, 'the reviewer still sees everything');
    const set = (await ed('GET', '/api/approvals/settings')).body;
    assert.deepEqual([set.require_approval, set.reviewers, set.eligible, set.pending_submissions, set.is_reviewer, set.can_admin], [true, [], [], 1, false, false]);

    const one = await ed('GET', `/api/approvals/${sub.body.id}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.names.content[C.lobby], 'shared lobby.png');
    for (const [m, tail] of [['GET', ''], ['POST', '/withdraw'], ['POST', '/approve'], ['POST', '/request-changes'], ['POST', '/publish']]) {
      const hidden = await ed(m, `/api/approvals/${other.body.id}${tail}`, m === 'POST' ? { comment: 'x' } : undefined);
      const unknown = await ed(m, `/api/approvals/${crypto.randomUUID()}${tail}`, m === 'POST' ? { comment: 'x' } : undefined);
      assert.deepEqual([hidden.status, hidden.body], [404, unknown.body], tail);
    }

    // Never a reviewer, even when ticked as one.
    db.prepare('INSERT OR IGNORE INTO workspace_reviewers (workspace_id, user_id, added_by, created_at) VALUES (?, ?, ?, 1)').run(A(), U.editor.id, U.owner.id);
    const mine = await owner('POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: P.lobby });
    assert.equal((await ed('POST', `/api/approvals/${mine.body.id}/approve`, {})).body.code, 'not_reviewer');

    const again = await ed('POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: P.lobby });
    assert.equal((await ed('POST', `/api/approvals/${again.body.id}/withdraw`)).body.status, 'withdrawn');
    const last = await ed('POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: P.lobby });
    assert.equal((await ed('POST', `/api/approvals/${last.body.id}/publish`)).body.code, 'not_approved');
    // The owner made this playlist, so somebody who did not has to approve it.
    db.prepare('INSERT OR IGNORE INTO workspace_reviewers (workspace_id, user_id, added_by, created_at) VALUES (?, ?, ?, 1)').run(A(), U.admin.id, U.owner.id);
    const ap = await as('admin')('POST', `/api/approvals/${last.body.id}/approve`, {});
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
    const out = await ed('POST', `/api/approvals/${last.body.id}/publish`);
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.submission.status, 'published');

    // A viewer in the group reads the same reviews and changes nothing.
    assert.deepEqual((await as('viewer')('GET', '/api/approvals/queue?status=published')).body.map((x) => x.id), [last.body.id]);
    assert.equal((await as('viewer')('POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: P.lobby })).status, 403);
    // A request from outside is not theirs to see, even about their playlist.
    db.pragma('foreign_keys = OFF');
    db.prepare("UPDATE submissions SET request_id = 'req-1' WHERE id = ?").run(last.body.id);
    assert.equal((await ed('GET', `/api/approvals/${last.body.id}`)).status, 404);
    assert.deepEqual((await ed('GET', '/api/approvals/queue?status=published')).body, []);
    db.prepare('UPDATE submissions SET request_id = NULL WHERE id = ?').run(last.body.id);
  } finally {
    db.pragma('foreign_keys = ON');
    db.prepare('UPDATE workspaces SET require_approval = 0 WHERE id = ?').run(A());
    db.prepare('DELETE FROM workspace_reviewers WHERE workspace_id = ?').run(A());
  }
});

test('version history: their own items only, and no restoring', async () => {
  const ed = (method, url, body) => api(method, url, body, U.editor.jwt, A());
  const h = await ed('GET', `/api/revisions/playlist/${P.lobby}`);
  assert.equal(h.status, 200);
  assert.ok(h.body.revisions.length);
  const rev = h.body.revisions[0].id;
  assert.equal((await ed('GET', `/api/revisions/playlist/${P.lobby}/${rev}`)).status, 200);
  assert.equal((await ed('GET', `/api/revisions/playlist/${P.lobby}/${rev}/diff`)).status, 200);
  const r = await ed('POST', `/api/revisions/playlist/${P.lobby}/${rev}/restore`);
  assert.deepEqual([r.status, r.body.code], [403, 'scope_restricted']);
  assert.equal((await ed('GET', `/api/revisions/content/${C.lobby}`)).status, 200);
  for (const u of [`playlist/${P.cafe}`, `content/${C.cafe}`, `content/${C.root}`, `content/${C.cafe}/x`, `content/${C.cafe}/x/file`, 'widget/x', 'widget/x/y/render']) {
    assert.deepEqual([u, (await ed('GET', `/api/revisions/${u}`)).status], [u, 404]);
  }
  for (const a of ['publish-draft', 'discard-draft']) assert.equal((await ed('POST', `/api/revisions/content/${C.cafe}/${a}`)).status, 404);
  // Their own workspace is not limited, but the row's workspace counts.
  assert.equal((await api('GET', `/api/revisions/playlist/${P.lobby}`, undefined, U.editor.jwt, U.editor.ws)).status, 404);
});

test('an admin\'s draft that would change a smart playlist outside the scope is not theirs to publish or discard', async () => {
  const ed = (url) => api('POST', url, undefined, U.editor.jwt, A());
  const id = addContent('drafted.png', F.lobby, { tags: ['plain'] });
  const smart = await api('POST', '/api/playlists', { name: 'All cafe tags' }, U.owner.jwt, A());
  const set = await api('PUT', `/api/playlists/${smart.body.id}`, { smart_rules: { match: 'all', rules: [{ field: 'type', op: 'is', value: 'video' }] } }, U.owner.jwt, A());
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const draft = (d) => db.prepare('UPDATE content SET draft_json = ? WHERE id = ?').run(JSON.stringify(d), id);
  try {
    draft({ mime_type: 'video/mp4' });
    for (const a of ['publish-draft', 'discard-draft']) assert.equal((await ed(`/api/revisions/content/${id}/${a}`)).body.code, 'scope_smart_playlist', a);
    draft({ captions_enabled: 1 });
    assert.equal((await ed(`/api/revisions/content/${id}/publish-draft`)).status, 200);
    draft({ captions_enabled: 0 });
    assert.equal((await ed(`/api/revisions/content/${id}/discard-draft`)).status, 200);
  } finally {
    await api('DELETE', `/api/playlists/${smart.body.id}`, undefined, U.owner.jwt, A());
    db.prepare('DELETE FROM content WHERE id = ?').run(id);
  }
});

/* -------------------------------------------------------------------------------- refused routers */

test('slide decks: the granted one only, and nothing outside the scope gets in through it', async () => {
  const owner = (m, u, b) => api(m, u, b, U.owner.jwt, A());
  const mine = (m, u, b) => api(m, u, b, U.editor.jwt, A());
  const text = (s) => ({ kind: 'text', slot: 'title', x: 10, y: 10, w: 50, h: 20, text: s });
  const slide = (name, extra = {}) => ({ name, dwell_sec: 10, template: { elements: [text(name)], ...extra }, fields: { title: name } });
  const make = async (name, slides) => { const r = await owner('POST', '/api/slide-decks', { name, doc: { slides } }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.id; };
  const mineId = await make('Lobby deck', [slide('one', { background_content_id: C.cafe }), slide('two')]);
  const otherId = await make('Cafe deck', [slide('cafe')]);
  const missing = crypto.randomUUID();

  // Not granted yet: no deck, and no Slides page.
  assert.deepEqual((await mine('GET', '/api/slide-decks')).body, []);
  assert.ok((await mine('GET', '/api/auth/me')).body.hidden_pages.includes('slides'));
  const scope = { mode: 'limited', content_folders: [F.lobby], playlists: [P.lobby], slide_decks: [mineId] };
  const g = await owner('PUT', `/api/member-groups/${groupId}`, { scope });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  assert.deepEqual(g.body.scope.slide_decks, [{ id: mineId, name: 'Lobby deck' }]);
  assert.equal((await owner('PUT', `/api/member-groups/${groupId}`, { scope: { ...scope, slide_decks: [missing] } })).status, 400);

  assert.deepEqual((await mine('GET', '/api/slide-decks')).body.map((d) => d.id), [mineId]);
  const me = (await mine('GET', '/api/auth/me')).body;
  assert.deepEqual(me.scope.slide_decks, [{ id: mineId, name: 'Lobby deck' }]);
  assert.ok(!me.hidden_pages.includes('slides') && me.hidden_pages.includes('widgets'));

  const fonts = await mine('GET', '/api/slide-decks/fonts');
  assert.ok(fonts.status === 200 && fonts.body.fonts.length > 0 && Array.isArray(fonts.body.custom), 'the editor has its typefaces');

  // Any other deck answers exactly like an unknown one, on every route.
  for (const [m, tail, body] of [['GET', ''], ['PUT', '', { name: 'x' }], ['POST', '/publish', {}], ['POST', '/duplicate', {}], ['DELETE', '']]) {
    const real = await mine(m, `/api/slide-decks/${otherId}${tail}`, body);
    const fake = await mine(m, `/api/slide-decks/${missing}${tail}`, body);
    assert.equal(real.status, 404, m + tail);
    assert.deepEqual(real, fake, m + tail);
  }
  assert.equal((await mine('GET', `/api/revisions/slide_deck/${otherId}`)).status, 404);
  assert.equal((await mine('GET', `/api/revisions/slide_deck/${mineId}`)).status, 200);
  // No new, copied or deleted decks.
  for (const [m, u, b] of [['POST', '/api/slide-decks', { name: 'n' }], ['POST', `/api/slide-decks/${mineId}/duplicate`, {}], ['DELETE', `/api/slide-decks/${mineId}?with_published=1`]]) {
    const r = await mine(m, u, b);
    assert.equal(r.status, 403, `${m} ${u}`); assert.equal(r.body.code, 'scope_restricted');
  }
  assert.equal((await api('PUT', `/api/slide-decks/${mineId}`, { name: 'v' }, U.viewer.jwt, A())).status, 403, 'a viewer stays read only');

  const doc = async () => (await mine('GET', `/api/slide-decks/${mineId}`)).body.doc;
  const save = (d) => mine('PUT', `/api/slide-decks/${mineId}`, { doc: d });
  // The whole document goes back, the admin's picture from another folder included.
  let d = await doc();
  d.slides[1].fields.title = 'edited';
  const saved = await save(d);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((await doc()).slides[0].template.background_content_id, C.cafe);
  // Their own picture goes; anybody else's answers like an unknown id, wherever it is put.
  d = await doc(); d.slides[1].template.background_content_id = C.sub;
  assert.equal((await save(d)).status, 200);
  for (const put of [
    (x) => { x.slides[1].template.background_content_id = C.root; },
    (x) => { x.music = C.root; },
    (x) => { x.slides[1].template.audio = { vo: C.root }; },
    (x) => { x.slides[1].template.elements.push({ kind: 'image', slot: 'p', x: 0, y: 0, w: 10, h: 10, content_id: ` ${C.root}` }); x.slides[1].template.elements.push({ kind: 'image', slot: 'q', x: 0, y: 0, w: 10, h: 10, content_id: C.root }); },
  ]) {
    const x = await doc(); put(x);
    const r = await save(x);
    assert.equal(r.status, 404, String(put)); assert.deepEqual(r.body, NOT_FOUND);
    // Nor can the unsaved deck be previewed with it.
    const shown = await mine('POST', `/api/slide-decks/${mineId}/preview-session`, { doc: x });
    assert.equal(shown.status, 404, String(put)); assert.deepEqual(shown.body, NOT_FOUND);
  }
  assert.equal((await mine('POST', `/api/slide-decks/${mineId}/preview-session`, { doc: await doc() })).status, 201, 'their own deck can');
  assert.equal((await mine('POST', `/api/slide-decks/${otherId}/preview-session`, {})).status, 404);
  // A data source shows workspace data they cannot open.
  d = await doc(); d.slides[1].fields.title = 'Sales {{ds:revenue.total}}';
  assert.equal((await save(d)).status, 403);
  assert.equal((await mine('POST', `/api/slide-decks/${mineId}/preview-session`, { doc: d })).status, 403);

  // Publish works, and makes the deck's own playlist, which stays outside their reach.
  const pub = await mine('POST', `/api/slide-decks/${mineId}/publish`, {});
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  const deckPl = pub.body.published.playlist_id;
  assert.equal((await mine('GET', `/api/playlists/${deckPl}`)).status, 404);

  // THE ATTACK: naming another deck's slide would make publish write over it, on its screens.
  const cafePub = await owner('POST', `/api/slide-decks/${otherId}/publish`, {});
  const victim = cafePub.body.doc.slides[0].widget_id;
  const before = db.prepare('SELECT config FROM widgets WHERE id = ?').get(victim).config;
  d = await doc(); d.slides[1].widget_id = victim;
  assert.equal((await save(d)).status, 403);
  assert.equal((await mine('POST', `/api/slide-decks/${mineId}/publish`, {})).status, 200);
  assert.equal(db.prepare('SELECT config FROM widgets WHERE id = ?').get(victim).config, before);

  // Undo: a slide taken out and saved can come back with its own widget.
  const full = await doc();
  assert.equal((await save({ ...full, slides: full.slides.slice(0, 1) })).status, 200);
  assert.equal((await save({ ...full, slides: full.slides.map((x) => ({ ...x, template: { ...x.template, background_content_id: null } })) })).status, 200);

  // An admin's unfinished change to the deck's playlist is not theirs to put on the screens.
  assert.equal((await owner('POST', `/api/playlists/${deckPl}/items`, { content_id: C.cafe })).status, 201);
  const held = await mine('POST', `/api/slide-decks/${mineId}/publish`, {});
  assert.equal(held.status, 403); assert.equal(held.body.code, 'scope_deck_playlist');
  assert.equal((await owner('POST', `/api/playlists/${deckPl}/publish`, {})).status, 200);
  assert.equal((await mine('POST', `/api/slide-decks/${mineId}/publish`, {})).status, 200);

  // Taking the grant back closes it at once; deleting the deck leaves the limit in place.
  assert.equal((await owner('PUT', `/api/member-groups/${groupId}`, { scope: { ...scope, slide_decks: [] } })).status, 200);
  assert.equal((await mine('GET', `/api/slide-decks/${mineId}`)).status, 404);
  assert.deepEqual((await mine('GET', '/api/slide-decks')).body, []);
});

test('screens: a granted screen plays a granted playlist, and that is all', async () => {
  const mine = (m, u, b, who = U.editor) => api(m, u, b, who.jwt, A());
  const missing = crypto.randomUUID();
  const other = crypto.randomUUID();
  const add = db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, platform, ip_address, created_at)
                          VALUES (?, ?, 'online', ?, ?, ?, 'pi', 'Linux', '10.9.8.7', strftime('%s','now'))`);
  add.run(other, 'Cafe screen', A(), U.owner.id, crypto.randomBytes(32).toString('hex'));
  assert.equal((await api('POST', `/api/playlists/${P.cafe}/assign`, { device_id: U.device }, U.owner.jwt, A())).status, 200);
  const scope = { mode: 'limited', content_folders: [F.lobby], playlists: [P.lobby] };
  const set = (extra) => api('PUT', `/api/member-groups/${groupId}`, { scope: { ...scope, ...extra } }, U.owner.jwt, A());

  // Nothing granted: an empty list, the Screens page hidden, and no screen to change.
  assert.deepEqual((await mine('GET', '/api/my-screens')).body, []);
  assert.ok((await mine('GET', '/api/auth/me')).body.hidden_pages.includes('dashboard'));
  assert.equal((await mine('PUT', `/api/my-screens/${U.device}/playlist`, { playlist_id: P.lobby })).status, 404);
  assert.equal((await set({ screens: [missing] })).status, 400);
  const g = await set({ screens: [U.device] });
  assert.deepEqual(g.body.scope.screens, [{ id: U.device, name: 'Lobby screen' }]);

  const me = (await mine('GET', '/api/auth/me')).body;
  assert.ok(!me.hidden_pages.includes('dashboard') && me.hidden_pages.includes('schedule'));
  // Exactly these facts, and not the name of a playlist that is not theirs.
  assert.deepEqual((await mine('GET', '/api/my-screens')).body,
    [{ id: U.device, name: 'Lobby screen', online: false, playlist: null, plays_other: true, locked: null, scheduled: false }]);

  // Any other screen, and any other playlist, answers like an unknown one.
  for (const id of [other, missing]) assert.deepEqual(await mine('PUT', `/api/my-screens/${id}/playlist`, { playlist_id: P.lobby }), { status: 404, body: { error: 'Screen not found' } });
  for (const id of [P.cafe, missing]) assert.deepEqual(await mine('PUT', `/api/my-screens/${U.device}/playlist`, { playlist_id: id }), { status: 404, body: { error: 'Playlist not found' } });
  for (const bad of [undefined, null, 7, '', [P.lobby], { a: 1 }]) assert.equal((await mine('PUT', `/api/my-screens/${U.device}/playlist`, { playlist_id: bad })).status, 400);
  const playing = (id) => db.prepare('SELECT playlist_id FROM devices WHERE id = ?').get(id).playlist_id;
  assert.equal(playing(U.device), P.cafe, 'nothing was changed by the refused ones');
  assert.equal((await mine('PUT', `/api/my-screens/${U.device}/playlist`, { playlist_id: P.lobby }, U.viewer)).status, 403, 'a viewer looks only');
  assert.equal((await mine('GET', '/api/my-screens', undefined, U.viewer)).body.length, 1);

  const ok = await mine('PUT', `/api/my-screens/${U.device}/playlist`, { playlist_id: P.lobby });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.playlist.id, P.lobby);
  assert.equal(playing(U.device), P.lobby);
  assert.equal(playing(other), null);

  // The rest of the screen stays shut: details, commands, moves, schedules, pictures.
  for (const [m, u, b] of [['GET', `/api/devices/${U.device}`], ['GET', '/api/devices'], ['POST', `/api/devices/${U.device}/command`, { type: 'reboot' }],
    ['PUT', `/api/devices/${U.device}`, { name: 'x' }], ['DELETE', `/api/devices/${U.device}`], ['GET', `/api/devices/${U.device}/screenshot`],
    ['POST', `/api/playlists/${P.lobby}/assign`, { device_id: U.device }]]) {
    const r = await mine(m, u, b);
    assert.equal(r.status, 403, `${m} ${u}`); assert.equal(r.body.code, 'scope_restricted');
  }
  // A video wall panel plays the wall's playlist, and head office's screen plays head office's.
  db.pragma('foreign_keys = OFF');
  db.prepare("UPDATE devices SET wall_id = 'w1' WHERE id = ?").run(U.device);
  const wall = await mine('PUT', `/api/my-screens/${U.device}/playlist`, { playlist_id: P.lobby });
  assert.equal(wall.status, 409); assert.equal(wall.body.code, 'scope_screen_wall');
  db.prepare('UPDATE devices SET wall_id = NULL WHERE id = ?').run(U.device);
  db.pragma('foreign_keys = ON');

  // View only for the Screens area applies here too, and people who are not limited use /api/devices.
  const ro = await api('POST', '/api/member-groups', { name: 'Look only', member_ids: [U.editor.id], readonly_pages: ['dashboard'] }, U.owner.jwt, A());
  assert.equal(ro.status, 201, JSON.stringify(ro.body));
  const held = await mine('PUT', `/api/my-screens/${U.device}/playlist`, { playlist_id: P.lobby });
  assert.equal(held.status, 403); assert.equal(held.body.code, 'area_read_only');
  assert.equal((await api('DELETE', `/api/member-groups/${ro.body.id}`, undefined, U.owner.jwt, A())).status, 200);
  for (const who of [U.free, U.owner, U.admin]) assert.equal((await mine('GET', '/api/my-screens', undefined, who)).status, 404);
  // An API token never reaches it: signed-in people only.
  assert.equal((await api('GET', '/api/my-screens', undefined, U.editor.token)).status, 401);

  assert.equal((await set({ screens: [] })).status, 200);
  assert.deepEqual((await mine('GET', '/api/my-screens')).body, []);
});

test('every other router answers 403 scope_restricted, reads included', async () => {
  const urls = ['/api/devices', '/api/schedules', '/api/reports/plays', '/api/activity', '/api/widgets',
    '/api/library-folders/playlist', '/api/tokens', '/api/groups',
    '/api/layouts', '/api/content-requests/forms', '/api/plugin-pages', `/api/devices/${U.device}/screenshot`];
  for (const url of urls) {
    const r = await api('GET', url, undefined, U.editor.jwt, A());
    assert.equal(r.status, 403, `${url} ${JSON.stringify(r.body)}`);
    assert.equal(r.body.code, 'scope_restricted', url);
  }
  const exp = await api('GET', '/api/status/export', undefined, U.editor.jwt);
  assert.equal(exp.status, 403);
  assert.equal(exp.body.code, 'scope_restricted');
  // Not for the unscoped editor.
  assert.equal((await api('GET', '/api/schedules', undefined, U.free.jwt, A())).status, 200);
});

test('another workspace in the header does not open the scoped workspace\'s rows', async () => {
  const E = U.editor.ws;   // the editor's own workspace: not limited there
  assert.equal((await api('GET', '/api/devices', undefined, U.editor.jwt, E)).status, 200);
  assert.equal((await api('GET', `/api/devices/${U.device}`, undefined, U.editor.jwt, E)).status, 404);
  assert.equal((await api('PUT', `/api/devices/${U.device}`, { name: 'x' }, U.editor.jwt, E)).status, 404);
  assert.equal((await api('GET', `/api/content/${C.cafe}`, undefined, U.editor.jwt, E)).status, 404);
  assert.equal((await api('GET', `/api/playlists/${P.cafe}`, undefined, U.editor.jwt, E)).status, 404);
  assert.equal((await api('GET', `/api/content/${C.lobby}`, undefined, U.editor.jwt, E)).status, 200, 'in scope stays reachable by id');
  const mv = await api('POST', '/api/content/batch/delete', { ids: [C.cafe] }, U.editor.jwt, E);
  assert.equal(mv.status, 404);
  assert.equal(db.prepare('SELECT name FROM devices WHERE id = ?').get(U.device).name, 'Lobby screen');
});

test('the public file routes follow the scope for a signed-in person and a token', async () => {
  // C.root is in no playlist, so only a reader of its workspace may fetch it; C.sub is in scope.
  const file = (id, tok) => fetch(`${BASE}/api/content/${id}/file`, { headers: { Authorization: 'Bearer ' + tok } }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  assert.deepEqual((await file(C.root, U.editor.jwt)).body, NOT_FOUND);
  assert.deepEqual((await file(C.root, U.editor.token)).body, NOT_FOUND);
  assert.deepEqual((await file(C.root, U.free.jwt)).body, { error: 'No file (remote URL content)' });
  assert.deepEqual((await file(C.gone, U.editor.jwt)).body, NOT_FOUND);
  assert.deepEqual((await file(C.gone, U.owner.jwt)).body, { error: 'No file (remote URL content)' });
});

/* -------------------------------------------------------------------------------- tokens and MCP */

test('an API token minted before the scope follows it, and a scope change applies at once', async () => {
  const tok = U.editor.token;
  assert.deepEqual(ids((await api('GET', '/api/content', undefined, tok)).body), [C.lobby, C.sub].sort());
  assert.equal((await api('GET', `/api/content/${C.cafe}`, undefined, tok)).status, 404);
  assert.equal((await api('GET', '/api/devices', undefined, tok)).status, 403);
  assert.deepEqual((await api('GET', '/api/playlists', undefined, tok)).body.map((p) => p.id), [P.lobby]);
  assert.equal((await api('PUT', `/api/content/${C.cafe}`, { filename: 'tok.png' }, tok)).status, 404);
  // The admin widens the scope: the same token sees Cafe at once; narrowing again takes it away.
  assert.equal((await api('PUT', `/api/member-groups/${groupId}`, { scope: { mode: 'limited', content_folders: [F.lobby, F.cafe], playlists: [P.lobby] } }, U.owner.jwt, A())).status, 200);
  assert.equal((await api('GET', `/api/content/${C.cafe}`, undefined, tok)).status, 200);
  assert.equal((await api('PUT', `/api/member-groups/${groupId}`, { scope: { mode: 'limited', content_folders: [F.lobby], playlists: [P.lobby] } }, U.owner.jwt, A())).status, 200);
  assert.equal((await api('GET', `/api/content/${C.cafe}`, undefined, tok)).status, 404);
});

test('MCP tools through a scoped person\'s token see and change only the scope', async () => {
  const tok = U.editor.token;
  const content = await mcpTool(tok, 'list_content', {});
  assert.equal(content.body.result.isError, false, mcpText(content));
  const listed = JSON.parse(mcpText(content));
  const listedIds = (Array.isArray(listed) ? listed : listed.items || listed.content || []).map((c) => c.id).sort();
  assert.deepEqual(listedIds, [C.lobby, C.sub].sort());
  const pls = JSON.parse(mcpText(await mcpTool(tok, 'list_playlists', {})));
  assert.deepEqual((Array.isArray(pls) ? pls : pls.items || pls.playlists).map((p) => p.id), [P.lobby]);
  const cafe = await mcpTool(tok, 'get_playlist', { playlist_id: P.cafe });
  assert.equal(cafe.body.result.isError, true);
  assert.match(mcpText(cafe), /404/);
  const addOut = await mcpTool(tok, 'add_to_playlist', { playlist_id: P.lobby, content_id: C.cafe });
  assert.equal(addOut.body.result.isError, true);
  assert.match(mcpText(addOut), /404/);
  const screens = await mcpTool(tok, 'list_displays', {});
  assert.equal(screens.body.result.isError, true);
  assert.match(mcpText(screens), /403/);
  const create = await mcpTool(tok, 'create_playlist', { name: 'via mcp' });
  assert.equal(create.body.result.isError, true);
});

/* -------------------------------------------------------------------------------- fail closed */

test('losing every grant reaches nothing, and the limit stays', async () => {
  // "Nothing yet" grants only the folder "Gone soon"; the owner deletes it.
  assert.deepEqual(ids((await api('GET', '/api/content', undefined, U.empty.jwt, A())).body), [C.gone]);
  assert.equal((await api('DELETE', `/api/folders/${F.gone}`, undefined, U.owner.jwt, A())).status, 200);
  assert.deepEqual(ids((await api('GET', '/api/content', undefined, U.empty.jwt, A())).body), []);
  assert.deepEqual((await api('GET', '/api/folders', undefined, U.empty.jwt, A())).body, []);
  assert.deepEqual((await api('GET', '/api/playlists', undefined, U.empty.jwt, A())).body, []);
  assert.equal((await api('GET', `/api/content/${C.gone}`, undefined, U.empty.jwt, A())).status, 404);
  assert.equal((await api('GET', '/api/devices', undefined, U.empty.jwt, A())).status, 403, 'still limited, not unlimited');
  // The group's own scope lists nothing now, and is still limited.
  const g = (await api('GET', '/api/member-groups', undefined, U.owner.jwt, A())).body.groups.find((x) => x.name === 'Nothing yet');
  assert.equal(g.scope.mode, 'limited');
  assert.deepEqual(g.scope.content_folders, []);
});

test('setting the group back to the whole workspace lifts the limit', async () => {
  const g = (await api('GET', '/api/member-groups', undefined, U.owner.jwt, A())).body.groups.find((x) => x.name === 'Nothing yet');
  assert.equal((await api('PUT', `/api/member-groups/${g.id}`, { scope: { mode: 'all' } }, U.owner.jwt, A())).status, 200);
  assert.equal((await api('GET', '/api/devices', undefined, U.empty.jwt, A())).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM member_group_scopes WHERE group_id = ?').get(g.id).n, 0);
});
