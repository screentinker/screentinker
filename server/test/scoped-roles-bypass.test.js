'use strict';
/*
 * #1192 scoped roles: regressions for the bypasses an independent review found (docs/scoped-roles.md,
 * "Audited paths"). Each test was first written to show the bypass working; here it must be refused,
 * or must not leak.
 *
 * Setup: organization O. Workspace A (the owner's) is the head office (HQ) workspace. Workspace B is a
 * second workspace of O where the scoped editor is a plain, unscoped editor. In A the editor is in the
 * group "Info desk", limited to the folder Lobby and the playlist Lobby loop.
 *
 * The last two tests read the source: every raw membership check of the server is one somebody looked
 * at for scoped people, and every writer of a role or membership re-applies the scope to live sockets.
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
const DATA_DIR = path.join(os.tmpdir(), 'st-scope-bypass-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const LOG = DATA_DIR + '.log';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PW = 'ScopedRolesPassw0rd!';

let proc, BASE, db;
const U = {}; const F = {}; const C = {}; const P = {};
let groupId, B, orgId, agencyTokenId, layoutId, zoneId;

const api = (method, url, body, token, ws) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(ws ? { 'X-Workspace-Id': ws } : {}) },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

let ipN = 10;
async function register(name) {
  const r = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${ipN++}` },
    body: JSON.stringify({ email: `${name}-${crypto.randomBytes(3).toString('hex')}@test.local`, password: PW, name }),
  }).then((x) => x.json());
  assert.ok(r.token, JSON.stringify(r));
  return { jwt: r.token, id: r.user.id, ws: r.current_workspace_id };
}
function addContent(name, folderId) {
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, remote_url, folder_id, tags)
              VALUES (?, ?, ?, ?, '', 'image/png', 'https://example.com/x.png', ?, '[]')`)
    .run(id, U.owner.id, U.owner.ws, name, folderId);
  return id;
}

before(async () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', logFd, logFd],
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', GO2RTC_URL: '', JWT_SECRET: 'scope-bypass', ST_SKIP_DEP_PREFLIGHT: '1',
      // Many content writes from one address in a minute: the per-IP content limiter is not what is tested.
      RATE_LIMIT_CONTENT: '0' },
  });
  let up = false;
  for (let i = 0; i < 150 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await sleep(200);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-3000));
  U.owner = await register('owner');
  U.editor = await register('scoped-editor');
  U.mixed = await register('mixed-editor');
  U.hq = await register('hq-editor');
  db = new Database(DBPATH);
  const A = U.owner.ws;
  orgId = db.prepare('SELECT organization_id FROM workspaces WHERE id = ?').get(A).organization_id;
  const join = db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)');
  join.run(A, U.editor.id, 'workspace_editor');
  join.run(A, U.mixed.id, 'workspace_editor');
  join.run(A, U.hq.id, 'workspace_editor');   // an HQ editor nobody limits: the control

  // Workspace B: same organization; the editor is an ordinary (unscoped) editor there.
  B = crypto.randomUUID();
  db.prepare('INSERT INTO workspaces (id, organization_id, name, created_by) VALUES (?, ?, ?, ?)').run(B, orgId, 'Store B', U.owner.id);
  join.run(B, U.owner.id, 'workspace_admin');
  join.run(B, U.editor.id, 'workspace_editor');

  const folder = async (name, parent_id) => {
    const r = await api('POST', '/api/folders', { name, parent_id }, U.owner.jwt, A);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id;
  };
  F.lobby = await folder('Lobby');
  F.cafe = await folder('Cafe');
  C.lobby = addContent('lobby.png', F.lobby);
  C.cafe = addContent('SECRET cafe.png', F.cafe);
  C.inner = addContent('SECRET inner.png', F.cafe);
  const playlist = async (name) => {
    const r = await api('POST', '/api/playlists', { name }, U.owner.jwt, A);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id;
  };
  P.lobby = await playlist('Lobby loop');
  P.cafe = await playlist('SECRET Cafe loop');
  P.inner = await playlist('SECRET nested');
  assert.equal((await api('POST', `/api/playlists/${P.lobby}/items`, { content_id: C.lobby }, U.owner.jwt, A)).status, 201);
  assert.equal((await api('POST', `/api/playlists/${P.cafe}/items`, { content_id: C.cafe }, U.owner.jwt, A)).status, 201);
  assert.equal((await api('POST', `/api/playlists/${P.inner}/items`, { content_id: C.inner }, U.owner.jwt, A)).status, 201);
  // The admin nests a non-granted playlist inside the granted one.
  const nest = await api('POST', `/api/playlists/${P.lobby}/items`, { child_playlist_id: P.inner }, U.owner.jwt, A);
  assert.equal(nest.status, 201, JSON.stringify(nest.body));

  // A screen in A.
  U.device = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, platform, created_at)
              VALUES (?, 'SECRET Lobby screen', 'offline', ?, ?, ?, 'pi', 'Linux/Debian 12', strftime('%s','now'))`)
    .run(U.device, A, U.owner.id, crypto.randomBytes(32).toString('hex'));

  // A layout of A with one zone, used by no granted playlist.
  layoutId = crypto.randomUUID();
  zoneId = crypto.randomUUID();
  db.prepare("INSERT INTO layouts (id, user_id, workspace_id, name) VALUES (?, ?, ?, 'SECRET layout')").run(layoutId, U.owner.id, A);
  db.prepare("INSERT INTO layout_zones (id, layout_id, name) VALUES (?, ?, 'SECRET zone')").run(zoneId, layoutId);

  // An agency token the editor minted before being scoped (targets the Lobby playlist only).
  const tok = await api('POST', '/api/tokens', { name: 'agency-tok', scope: 'agency', target_playlist_ids: [P.lobby] }, U.editor.jwt, A);
  assert.equal(tok.status, 201, JSON.stringify(tok.body));
  agencyTokenId = tok.body.id;

  // Head office: A is the HQ workspace; HQ editors may author corporate playlists.
  db.prepare("UPDATE organizations SET hq_workspace_id = ?, corporate_authors = 'org_admins_and_hq_editors' WHERE id = ?").run(A, orgId);

  const g = await api('POST', '/api/member-groups', {
    name: 'Info desk', member_ids: [U.editor.id, U.mixed.id],
    scope: { mode: 'limited', content_folders: [F.lobby], playlists: [P.lobby] },
  }, U.owner.jwt, A);
  assert.equal(g.status, 201, JSON.stringify(g.body));
  groupId = g.body.id;
  // A second group, left on "all", that also holds the mixed editor.
  const g2 = await api('POST', '/api/member-groups', { name: 'Everyone pages', member_ids: [U.mixed.id] }, U.owner.jwt, A);
  assert.equal(g2.status, 201, JSON.stringify(g2.body));
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

test('sanity: the editor IS scoped in A (devices refused, Cafe playlist 404)', async () => {
  const A = U.owner.ws;
  assert.equal((await api('GET', '/api/devices', undefined, U.editor.jwt, A)).status, 403);
  assert.equal((await api('GET', `/api/playlists/${P.cafe}`, undefined, U.editor.jwt, A)).status, 404);
  assert.equal((await api('GET', '/api/corporate/playlists', undefined, U.editor.jwt, A)).status, 403);
  // limited + "all" group = limited
  assert.equal((await api('GET', `/api/playlists/${P.cafe}`, undefined, U.mixed.jwt, A)).status, 404);
  assert.equal((await api('GET', '/api/devices', undefined, U.mixed.jwt, A)).status, 403);
});

test('HIGH 1: the corporate router refuses a person scoped in HQ, whatever X-Workspace-Id says', async () => {
  // Control: an HQ editor nobody limits still reads head office's playlists.
  assert.equal((await api('GET', '/api/corporate/playlists', undefined, U.hq.jwt, U.owner.ws)).status, 200);

  const promote = await api('POST', `/api/corporate/playlists/${P.cafe}/promote`, {}, U.editor.jwt, B);
  assert.equal(promote.status, 403, JSON.stringify(promote.body));
  assert.equal(db.prepare('SELECT corporate FROM playlists WHERE id = ?').get(P.cafe).corporate, 0, 'a non-granted playlist of A was not changed');
  const list = await api('GET', '/api/corporate/playlists', undefined, U.editor.jwt, B);
  assert.equal(list.status, 403);
  assert.ok(!JSON.stringify(list.body).includes('SECRET'));
  // Promoted by the owner, it still does not open for them.
  assert.equal((await api('POST', `/api/corporate/playlists/${P.cafe}/promote`, {}, U.owner.jwt, U.owner.ws)).status, 200);
  const one = await api('GET', `/api/corporate/playlists/${P.cafe}`, undefined, U.editor.jwt, B);
  assert.equal(one.status, 403);
  assert.ok(!JSON.stringify(one.body).includes('SECRET'));
  const before = db.prepare('SELECT COUNT(*) AS n FROM playlists WHERE workspace_id = ?').get(U.owner.ws).n;
  const created = await api('POST', '/api/corporate/playlists', { name: 'made by scoped editor' }, U.editor.jwt, B);
  assert.equal(created.status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM playlists WHERE workspace_id = ?').get(U.owner.ws).n, before);
  assert.equal((await api('POST', `/api/corporate/playlists/${P.cafe}/demote`, {}, U.editor.jwt, B)).status, 403);
  assert.equal(db.prepare('SELECT corporate FROM playlists WHERE id = ?').get(P.cafe).corporate, 1);
  // The shared helpers: mandates, reports, preview of a mandate.
  assert.equal((await api('GET', '/api/corporate/mandates', undefined, U.editor.jwt, B)).status, 403);
  assert.equal((await api('GET', '/api/corporate/reports/slots', undefined, U.editor.jwt, B)).status, 403);
  assert.equal((await api('GET', '/api/corporate/reports/plays', undefined, U.editor.jwt, B)).status, 403);
  const settings = await api('GET', '/api/corporate/settings', undefined, U.editor.jwt, B);
  assert.equal(settings.status, 200);
  assert.equal(settings.body.can_author, false);
  assert.equal((await api('POST', `/api/corporate/playlists/${P.cafe}/demote`, {}, U.owner.jwt, U.owner.ws)).status, 200);
});

test('MEDIUM 3: the organization overview leaves out the workspace the person is scoped in', async () => {
  const r = await api('GET', '/api/organizations/overview', undefined, U.editor.jwt, U.owner.ws);
  assert.equal(r.status, 200);
  const text = JSON.stringify(r.body);
  assert.ok(!text.includes('SECRET Lobby screen'), text.slice(0, 400));
  assert.ok(!text.includes(U.owner.ws), 'workspace A is not listed');
  assert.ok(text.includes(B), 'workspace B (unscoped) still is');
  const more = await api('GET', `/api/organizations/overview/workspaces/${U.owner.ws}/screens`, undefined, U.editor.jwt);
  assert.equal(more.status, 404);
  const unknown = await api('GET', `/api/organizations/overview/workspaces/${crypto.randomUUID()}/screens`, undefined, U.editor.jwt);
  assert.deepEqual(more.body, unknown.body, 'scoped answers exactly like unknown');
  // Control: the owner sees the screen.
  const own = await api('GET', '/api/organizations/overview', undefined, U.owner.jwt, U.owner.ws);
  assert.ok(JSON.stringify(own.body).includes('SECRET Lobby screen'));
});

test('MEDIUM 4: a granted playlist does not expand a NON-granted nested playlist', async () => {
  const A = U.owner.ws;
  assert.equal((await api('GET', `/api/playlists/${P.inner}`, undefined, U.editor.jwt, A)).status, 404, 'nested playlist itself is 404');
  const pv = await api('GET', `/api/playlists/${P.lobby}/preview-payload`, undefined, U.editor.jwt, A);
  assert.equal(pv.status, 403);
  assert.equal(pv.body.code, 'scope_restricted');
  const t = JSON.stringify(pv.body);
  assert.ok(!t.includes(C.inner) && !t.includes('SECRET inner.png'));
  const items = await api('GET', `/api/playlists/${P.lobby}/items`, undefined, U.editor.jwt, A);
  assert.equal(items.status, 200);
  assert.ok(!JSON.stringify(items.body).includes(C.inner));
  const one = await api('GET', `/api/playlists/${P.lobby}`, undefined, U.editor.jwt, A);
  assert.equal(one.status, 200);
  assert.ok(!JSON.stringify(one.body).includes(C.inner));
  // Control: the owner's preview plays the nested content.
  const own = await api('GET', `/api/playlists/${P.lobby}/preview-payload`, undefined, U.owner.jwt, A);
  assert.equal(own.status, 200);
  assert.ok(JSON.stringify(own.body).includes(C.inner));
});

test('LOW 6: the agency token bound to A is not re-pointed through header B, and no id oracle', async () => {
  const t = await api('PUT', `/api/tokens/${agencyTokenId}/targets`, { target_playlist_ids: [P.cafe] }, U.editor.jwt, B);
  assert.equal(t.status, 403);
  assert.equal(t.body.code, 'scope_restricted');
  assert.deepEqual(db.prepare('SELECT playlist_id FROM api_token_targets WHERE token_id = ?').all(agencyTokenId).map((r) => r.playlist_id), [P.lobby]);
  const f = await api('PUT', `/api/tokens/${agencyTokenId}/upload-folder`, { upload_folder_id: F.cafe }, U.editor.jwt, B);
  assert.equal(f.status, 403);
  assert.notEqual(db.prepare('SELECT upload_folder_id FROM api_tokens WHERE id = ?').get(agencyTokenId).upload_folder_id, F.cafe);
  const bogus = await api('PUT', `/api/tokens/${agencyTokenId}/targets`, { target_playlist_ids: [crypto.randomUUID()] }, U.editor.jwt, B);
  assert.equal(bogus.status, t.status);
  assert.deepEqual(bogus.body, t.body, 'a real and an unknown playlist id answer the same');
});

test('MEDIUM 5: a scoped person cannot steer content into (or out of) a NON-granted smart playlist', async () => {
  const A = U.owner.ws;
  const r = await api('POST', '/api/playlists', { name: 'SECRET smart cafe' }, U.owner.jwt, A);
  const smart = r.body.id;
  const put = await api('PUT', `/api/playlists/${smart}`, { smart_rules: { match: 'all', rules: [{ field: 'tag', op: 'has', value: 'cafetag' }] } }, U.owner.jwt, A);
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal((await api('POST', '/api/content/batch/tags', { ids: [C.cafe], add: ['cafetag'] }, U.owner.jwt, A)).status, 200);
  const pub = await api('POST', `/api/playlists/${smart}/publish`, {}, U.owner.jwt, A);
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  const snap = () => db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(smart).published_snapshot || '';
  const tags = () => db.prepare('SELECT tags FROM content WHERE id = ?').get(C.lobby).tags;
  assert.ok(!snap().includes(C.lobby));

  const batch = await api('POST', '/api/content/batch/tags', { ids: [C.lobby], add: ['cafetag'] }, U.editor.jwt, A);
  assert.equal(batch.status, 403, JSON.stringify(batch.body));
  assert.equal(batch.body.code, 'scope_smart_playlist');
  assert.ok(!JSON.stringify(batch.body).includes('SECRET'), 'the refusal does not name the playlist');
  const one = await api('PUT', `/api/content/${C.lobby}`, { tags: ['cafetag'] }, U.editor.jwt, A);
  assert.equal(one.status, 403);
  assert.equal(tags(), '[]');
  // A tag no ungranted smart playlist reads is fine.
  const ok = await api('POST', '/api/content/batch/tags', { ids: [C.lobby], add: ['lobbytag'] }, U.editor.jwt, A);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  await sleep(1500);
  assert.ok(!snap().includes(C.lobby), 'the smart playlist was not republished with their content');
});

test('LOW 7: an out-of-scope content id answers exactly like an unknown one, through a playlist of B', async () => {
  const r = await api('POST', '/api/playlists', { name: 'B loop' }, U.editor.jwt, B);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const real = await api('POST', `/api/playlists/${r.body.id}/items`, { content_id: C.cafe }, U.editor.jwt, B);
  const fake = await api('POST', `/api/playlists/${r.body.id}/items`, { content_id: crypto.randomUUID() }, U.editor.jwt, B);
  assert.equal(real.status, 404);
  assert.equal(real.status, fake.status);
  assert.deepEqual(real.body, fake.body);
});

test('LOW 8: deleting a folder never drops content to the root or removes another group\'s folder', async () => {
  const A = U.owner.ws;
  const sub = await api('POST', '/api/folders', { name: 'tmp', parent_id: F.lobby }, U.editor.jwt, A);
  assert.equal(sub.status, 201, JSON.stringify(sub.body));
  const id = addContent('to-root.png', sub.body.id);
  assert.equal((await api('PUT', `/api/content/${id}`, { folder_id: null }, U.editor.jwt, A)).status, 403, 'a direct move to the root is refused');
  const del = await api('DELETE', `/api/folders/${sub.body.id}`, undefined, U.editor.jwt, A);
  assert.equal(del.status, 409, JSON.stringify(del.body));
  assert.equal(del.body.code, 'scope_folder_not_empty');
  assert.equal(db.prepare('SELECT folder_id FROM content WHERE id = ?').get(id).folder_id, sub.body.id);
  // Another team's anchor below one of theirs.
  const team = await api('POST', '/api/folders', { name: 'Team corner', parent_id: F.lobby }, U.owner.jwt, A);
  assert.equal(team.status, 201);
  const g = await api('POST', '/api/member-groups', { name: 'Corner team', member_ids: [], scope: { mode: 'limited', content_folders: [team.body.id], playlists: [] } }, U.owner.jwt, A);
  assert.equal(g.status, 201, JSON.stringify(g.body));
  assert.equal((await api('DELETE', `/api/folders/${team.body.id}`, undefined, U.editor.jwt, A)).status, 403);
  assert.ok(db.prepare('SELECT 1 FROM content_folders WHERE id = ?').get(team.body.id));
  // An empty folder of their own still goes.
  const empty = await api('POST', '/api/folders', { name: 'empty', parent_id: F.lobby }, U.editor.jwt, A);
  assert.equal((await api('DELETE', `/api/folders/${empty.body.id}`, undefined, U.editor.jwt, A)).status, 200);
});

test('suspected: zones, layouts, duplicates, talk and members are refused to a scoped person', async () => {
  const A = U.owner.ws;
  const zm = await api('GET', `/api/playlists/${P.lobby}/layout-zone-map?layout_id=${layoutId}`, undefined, U.editor.jwt, A);
  assert.equal(zm.status, 403);
  assert.ok(!JSON.stringify(zm.body).includes('SECRET'));
  assert.equal((await api('GET', `/api/playlists/${P.lobby}/layout-zone-map`, undefined, U.editor.jwt, A)).status, 200);
  // A zone of a layout no granted playlist uses: refused, the same as an unknown zone.
  const z1 = await api('POST', `/api/playlists/${P.lobby}/items`, { content_id: C.lobby, zone_id: zoneId }, U.editor.jwt, A);
  const z2 = await api('POST', `/api/playlists/${P.lobby}/items`, { content_id: C.lobby, zone_id: crypto.randomUUID() }, U.editor.jwt, A);
  assert.equal(z1.status, 403);
  assert.deepEqual(z1.body, z2.body);
  const zp = await api('POST', `/api/playlists/${P.lobby}/items/selection`, { action: 'paste', items: [{ content_id: C.lobby, zone_id: zoneId }] }, U.editor.jwt, A);
  assert.equal(zp.status, 403);
  // Duplicating the nested item (or an item of content outside their folders) is an add they could not make.
  const nested = db.prepare('SELECT id FROM playlist_items WHERE playlist_id = ? AND child_playlist_id = ?').get(P.lobby, P.inner);
  const n0 = db.prepare('SELECT COUNT(*) AS n FROM playlist_items WHERE playlist_id = ?').get(P.lobby).n;
  assert.equal((await api('POST', `/api/playlists/${P.lobby}/items/${nested.id}/duplicate`, {}, U.editor.jwt, A)).status, 403);
  assert.equal((await api('POST', `/api/playlists/${P.lobby}/items/selection`, { action: 'duplicate', ids: [nested.id] }, U.editor.jwt, A)).status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM playlist_items WHERE playlist_id = ?').get(P.lobby).n, n0);
  const own = db.prepare('SELECT id FROM playlist_items WHERE playlist_id = ? AND content_id = ?').get(P.lobby, C.lobby);
  assert.equal((await api('POST', `/api/playlists/${P.lobby}/items/${own.id}/duplicate`, {}, U.editor.jwt, A)).status, 201);
  // Workspace talk and the member list.
  const talk = await api('GET', `/api/workspaces/${A}/talk`, undefined, U.editor.jwt, A);
  assert.equal(talk.status, 403);
  assert.equal(talk.body.code, 'scope_restricted');
  assert.equal((await api('GET', `/api/workspaces/${A}/members`, undefined, U.editor.jwt, A)).status, 403);
  assert.equal((await api('GET', `/api/workspaces/${B}/members`, undefined, U.editor.jwt, B)).status, 200, 'unscoped in B');
});

const smartSnap = (id) => db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(id).published_snapshot || '';
async function waitSnap(id, pred, tries = 100) {
  for (let i = 0; i < tries; i++) { if (pred(smartSnap(id))) return true; await sleep(250); }
  return false;
}
async function smartPlaylist(name, rules, extra = {}) {
  const A = U.owner.ws;
  const r = await api('POST', '/api/playlists', { name }, U.owner.jwt, A);
  const put = await api('PUT', `/api/playlists/${r.body.id}`, { smart_rules: { match: 'all', rules, ...extra } }, U.owner.jwt, A);
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const pub = await api('POST', `/api/playlists/${r.body.id}/publish`, {}, U.owner.jwt, A);
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  return r.body.id;
}
async function uploadFile(jwt, ws, file, type, name, folderId) {
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(path.join(__dirname, file))], { type }), name);
  if (folderId) fd.append('folder_id', folderId);
  const r = await fetch(BASE + '/api/content', { method: 'POST', headers: { Authorization: 'Bearer ' + jwt, 'X-Workspace-Id': ws }, body: fd });
  return { status: r.status, body: await r.json().catch(() => null) };
}

test('SMART-B: moving a FOLDER into or out of a folder-rule subtree of a NON-granted smart playlist is refused', async () => {
  const A = U.owner.ws;
  const promo = await api('POST', '/api/folders', { name: 'Promo', parent_id: F.lobby }, U.owner.jwt, A);
  const staging = await api('POST', '/api/folders', { name: 'Staging', parent_id: F.lobby }, U.owner.jwt, A);
  const inside = await api('POST', '/api/folders', { name: 'Inside', parent_id: promo.body.id }, U.owner.jwt, A);
  const staged = addContent('staged.png', staging.body.id);
  const promoted = addContent('promoted.png', inside.body.id);
  const sp = await smartPlaylist('SECRET smart folder', [{ field: 'folder', op: 'in', value: promo.body.id }]);
  assert.ok(!smartSnap(sp).includes(staged) && smartSnap(sp).includes(promoted));
  // Into the subtree.
  const into = await api('PUT', `/api/folders/${staging.body.id}`, { parent_id: promo.body.id }, U.editor.jwt, A);
  assert.equal(into.status, 403, JSON.stringify(into.body));
  assert.equal(into.body.code, 'scope_smart_playlist');
  assert.equal(db.prepare('SELECT parent_id FROM content_folders WHERE id = ?').get(staging.body.id).parent_id, F.lobby);
  // Out of it.
  const out = await api('PUT', `/api/folders/${inside.body.id}`, { parent_id: F.lobby }, U.editor.jwt, A);
  assert.equal(out.status, 403);
  assert.equal(db.prepare('SELECT parent_id FROM content_folders WHERE id = ?').get(inside.body.id).parent_id, promo.body.id);
  // A move that changes no ungranted playlist, and a rename, still work.
  const empty = await api('POST', '/api/folders', { name: 'Empty', parent_id: F.lobby }, U.editor.jwt, A);
  assert.equal((await api('PUT', `/api/folders/${empty.body.id}`, { parent_id: promo.body.id }, U.editor.jwt, A)).status, 200);
  assert.equal((await api('PUT', `/api/folders/${staging.body.id}`, { name: 'Staging 2' }, U.editor.jwt, A)).status, 200);
  await sleep(1500);
  assert.ok(!smartSnap(sp).includes(staged) && smartSnap(sp).includes(promoted));
  // Control: the owner may move it.
  assert.equal((await api('PUT', `/api/folders/${staging.body.id}`, { parent_id: promo.body.id }, U.owner.jwt, A)).status, 200);  assert.equal((await api('DELETE', `/api/playlists/${sp}`, undefined, U.owner.jwt, A)).status, 200);
});

test('SMART-C: replacing the file of an item cannot take it out of (or put it into) a NON-granted "type is image" playlist', async () => {
  const A = U.owner.ws;
  const up = await uploadFile(U.owner.jwt, A, 'fixtures/screen-verify/sale.jpg', 'image/jpeg', 'sale.jpg', F.lobby);
  assert.equal(up.status, 201, JSON.stringify(up.body));
  const id = (Array.isArray(up.body) ? up.body[0] : (up.body.content ? up.body.content[0] || up.body.content : up.body)).id || up.body.id;
  const sp = await smartPlaylist('SECRET smart images', [{ field: 'type', op: 'is', value: 'image' }]);
  assert.ok(smartSnap(sp).includes(id));
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(path.join(__dirname, 'fixtures/media/clip-3s.webm'))], { type: 'video/webm' }), 'clip.webm');
  const rep = await fetch(`${BASE}/api/content/${id}/replace`, { method: 'PUT', headers: { Authorization: 'Bearer ' + U.editor.jwt, 'X-Workspace-Id': A }, body: fd });
  const rb = await rep.json().catch(() => null);
  assert.equal(rep.status, 403, JSON.stringify(rb));
  assert.equal(rb.code, 'scope_smart_playlist');
  assert.equal(db.prepare('SELECT mime_type FROM content WHERE id = ?').get(id).mime_type, 'image/jpeg');
  await sleep(1500);
  assert.ok(smartSnap(sp).includes(id));
  // An image for an image still replaces.
  const fd2 = new FormData();
  fd2.append('file', new Blob([fs.readFileSync(path.join(__dirname, 'fixtures/screen-verify/sale.jpg'))], { type: 'image/jpeg' }), 'sale2.jpg');
  const ok = await fetch(`${BASE}/api/content/${id}/replace`, { method: 'PUT', headers: { Authorization: 'Bearer ' + U.editor.jwt, 'X-Workspace-Id': A }, body: fd2 });
  assert.equal(ok.status, 200);  assert.equal((await api('DELETE', `/api/playlists/${sp}`, undefined, U.owner.jwt, A)).status, 200);
});

test('SMART-A: NEW content a NON-granted smart playlist would pick up is refused; other uploads go', async () => {
  const A = U.owner.ws;
  const sp = await smartPlaylist('SECRET smart name', [{ field: 'name', op: 'contains', value: 'special' }]);
  const cafeOnly = await smartPlaylist('SECRET smart cafe folder', [{ field: 'folder', op: 'in', value: F.cafe }]);
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM content WHERE workspace_id = ?').get(A).n;
  const n0 = count();
  // Renaming existing content into it is refused, and so is every way of adding new content.
  assert.equal((await api('PUT', `/api/content/${C.lobby}`, { filename: 'special lobby.png' }, U.editor.jwt, A)).status, 403);
  const tries = [
    await api('POST', '/api/content/remote', { url: 'https://example.com/special.png', name: 'special offer.png', folder_id: F.lobby }, U.editor.jwt, A),
    await api('POST', '/api/content/youtube', { url: 'https://youtu.be/dQw4w9WgXcQ', name: 'special clip', folder_id: F.lobby }, U.editor.jwt, A),
    await api('POST', '/api/content/hls', { url: 'https://example.com/live/special.m3u8', name: 'special stream', folder_id: F.lobby }, U.editor.jwt, A),
    await api('POST', '/api/content/hold', { mode: 'blank', name: 'special hold', folder_id: F.lobby }, U.editor.jwt, A),
    await uploadFile(U.editor.jwt, A, 'fixtures/screen-verify/sale.jpg', 'image/jpeg', 'special sale.jpg', F.lobby),
  ];
  for (const t of tries) {
    assert.equal(t.status, 403, JSON.stringify(t.body));
    assert.equal(t.body.code, 'scope_smart_playlist');
    assert.ok(!JSON.stringify(t.body).includes('SECRET'), 'the refusal names no playlist');
  }
  // Resumable: refused at finalize, and the session is gone.
  const bytes = fs.readFileSync(path.join(__dirname, 'fixtures/screen-verify/sale.jpg'));
  const sess = await api('POST', '/api/content/uploads', { filename: 'special big.jpg', size: bytes.length, folder_id: F.lobby }, U.editor.jwt, A);
  assert.ok(sess.status === 201 || sess.status === 200, JSON.stringify(sess.body));
  const sid = sess.body.id || sess.body.upload_id;
  const patch = await fetch(`${BASE}/api/content/uploads/${sid}`, { method: 'PATCH', headers: { Authorization: 'Bearer ' + U.editor.jwt, 'X-Workspace-Id': A, 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': '0' }, body: bytes });
  assert.ok(patch.status < 300, String(patch.status));
  const fin = await api('POST', `/api/content/uploads/${sid}/finalize`, {}, U.editor.jwt, A);
  assert.equal(fin.status, 403, JSON.stringify(fin.body));
  assert.equal(fin.body.code, 'scope_smart_playlist');
  assert.equal(count(), n0, 'nothing was added');
  // An unscoped editor is not affected.
  const free = await api('POST', '/api/content/remote', { url: 'https://example.com/special2.png', name: 'special too.png', folder_id: F.lobby }, U.hq.jwt, A);
  assert.equal(free.status, 201, JSON.stringify(free.body));
  assert.ok(await waitSnap(sp, (x) => x.includes(free.body.id)));
  // With the name rule gone, a smart playlist ruled to another folder leaves their uploads alone.
  assert.equal((await api('DELETE', `/api/playlists/${sp}`, undefined, U.owner.jwt, A)).status, 200);
  const ok = await api('POST', '/api/content/remote', { url: 'https://example.com/special.png', name: 'special offer.png', folder_id: F.lobby }, U.editor.jwt, A);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const up = await uploadFile(U.editor.jwt, A, 'fixtures/screen-verify/sale.jpg', 'image/jpeg', 'lobby sale.jpg', F.lobby);
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal((await api('DELETE', `/api/playlists/${cafeOnly}`, undefined, U.owner.jwt, A)).status, 200);
});

test('SMART-D: deleting content another playlist uses is refused; content only granted playlists use goes', async () => {
  const A = U.owner.ws;
  // Used by a NON-granted static playlist.
  const shared = addContent('shared.png', F.lobby);
  assert.equal((await api('POST', `/api/playlists/${P.cafe}/items`, { content_id: shared }, U.owner.jwt, A)).status, 201);
  const d1 = await api('DELETE', `/api/content/${shared}`, undefined, U.editor.jwt, A);
  assert.equal(d1.status, 409, JSON.stringify(d1.body));
  assert.equal(d1.body.code, 'scope_content_in_use');
  assert.ok(!JSON.stringify(d1.body).includes('SECRET'));
  // A batch holding it is refused as a whole.
  const mine = addContent('mine.png', F.lobby);
  assert.equal((await api('POST', `/api/playlists/${P.lobby}/items`, { content_id: mine }, U.owner.jwt, A)).status, 201);
  const d2 = await api('POST', '/api/content/batch/delete', { ids: [mine, shared] }, U.editor.jwt, A);
  assert.equal(d2.status, 409);
  assert.ok(db.prepare('SELECT 1 FROM content WHERE id = ?').get(mine), 'nothing was deleted');
  // Used only by a granted playlist: it goes.
  assert.equal((await api('DELETE', `/api/content/${mine}`, undefined, U.editor.jwt, A)).status, 200);
  // An unscoped editor is not affected.
  assert.equal((await api('DELETE', `/api/content/${shared}`, undefined, U.hq.jwt, A)).status, 200);
});

test('SMART-D: expiry, activation and deletion cannot drop content from a NON-granted smart playlist', async () => {
  const A = U.owner.ws;
  const item = addContent('expiring.png', F.lobby);
  const sp = await smartPlaylist('SECRET smart all lobby', [{ field: 'folder', op: 'in', value: F.lobby }]);
  assert.ok(smartSnap(sp).includes(item));
  const ex = await api('PUT', `/api/content/${item}`, { expires_at: Math.floor(Date.now() / 1000) + 2 }, U.editor.jwt, A);
  assert.equal(ex.status, 403, JSON.stringify(ex.body));
  assert.equal(ex.body.code, 'scope_smart_playlist');
  assert.equal(db.prepare('SELECT expires_at FROM content WHERE id = ?').get(item).expires_at, null);
  const del = await api('DELETE', `/api/content/${item}`, undefined, U.editor.jwt, A);
  assert.equal(del.status, 409, JSON.stringify(del.body));
  // "Show expired" restore: an item an admin expired is not brought back by a scoped person either.
  db.prepare('UPDATE content SET expires_at = 1, is_active = 0 WHERE id = ?').run(item);
  assert.equal((await api('PUT', `/api/content/${item}`, { expires_at: null }, U.editor.jwt, A)).status, 403);
  // Details that no smart rule reads still save.
  assert.equal((await api('PUT', `/api/content/${C.lobby}`, { captions_enabled: false }, U.editor.jwt, A)).status, 200);
  // An unscoped editor is not affected.
  assert.equal((await api('PUT', `/api/content/${item}`, { expires_at: null }, U.hq.jwt, A)).status, 200);
  assert.equal((await api('DELETE', `/api/playlists/${sp}`, undefined, U.owner.jwt, A)).status, 200);
});

test('SORT/LIMIT: renaming an item a NON-granted smart playlist sorts by name is refused (it reorders, and its limit evicts)', async () => {
  const A = U.owner.ws;
  const b = addContent('b-cafe.png', F.cafe);
  const c = addContent('c-cafe.png', F.cafe);
  const z = addContent('z-lobby.png', F.lobby);
  const parked = db.prepare("SELECT id FROM content WHERE workspace_id = ? AND mime_type = 'image/png' AND id NOT IN (?, ?, ?)").all(A, b, c, z).map((r) => r.id);
  const park = db.prepare("UPDATE content SET mime_type = ? WHERE id = ?");
  for (const id of parked) park.run('text/plain', id);
  try {
    const sp = await smartPlaylist('SECRET top images', [{ field: 'type', op: 'is', value: 'image' }], { sort: 'name', limit: 2 });
    assert.ok(smartSnap(sp).includes(b) && smartSnap(sp).includes(c) && !smartSnap(sp).includes(z));
    const r = await api('PUT', `/api/content/${z}`, { filename: 'a-lobby.png' }, U.editor.jwt, A);
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.code, 'scope_smart_playlist');
    assert.equal(db.prepare('SELECT filename FROM content WHERE id = ?').get(z).filename, 'z-lobby.png');
    // Without a limit a name-sorted playlist is reordered by a rename: refused the same.
    const all = await smartPlaylist('SECRET all images', [{ field: 'type', op: 'is', value: 'image' }], { sort: 'name' });
    assert.equal(db.prepare("UPDATE playlists SET smart_rules = NULL WHERE id = ?").run(sp).changes, 1);
    db.prepare('UPDATE playlists SET published_smart_rules = NULL WHERE id = ?').run(sp);
    assert.equal((await api('PUT', `/api/content/${z}`, { filename: 'y-lobby.png' }, U.editor.jwt, A)).status, 403);
    // Sorted by upload time, a rename moves nothing: allowed.
    assert.equal((await api('PUT', `/api/playlists/${all}`, { smart_rules: { match: 'all', rules: [{ field: 'type', op: 'is', value: 'image' }], sort: 'newest' } }, U.owner.jwt, A)).status, 200);
    db.prepare('UPDATE playlists SET published_smart_rules = smart_rules WHERE id = ?').run(all);
    assert.equal((await api('PUT', `/api/content/${z}`, { filename: 'y-lobby.png' }, U.editor.jwt, A)).status, 200);
    // An unscoped editor is not affected.
    assert.equal((await api('PUT', `/api/content/${z}`, { filename: 'a-lobby.png' }, U.hq.jwt, A)).status, 200);
    assert.equal((await api('DELETE', `/api/playlists/${sp}`, undefined, U.owner.jwt, A)).status, 200);
    assert.equal((await api('DELETE', `/api/playlists/${all}`, undefined, U.owner.jwt, A)).status, 200);
  } finally {
    for (const id of parked) park.run('image/png', id);
  }
});

function insertRow(table, values) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  const row = {};
  for (const c of cols) {
    if (values[c.name] !== undefined) row[c.name] = values[c.name];
    else if (c.notnull && c.dflt_value == null && !c.pk) row[c.name] = /INT|REAL/i.test(c.type) ? 0 : 'x';
    else if (c.pk && /TEXT/i.test(c.type)) row[c.name] = crypto.randomUUID();
  }
  const keys = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
}

test('DELETE-CASCADE: content a schedule, assignment, standby, wall or widget uses is not deleted by a scoped person', async () => {
  const A = U.owner.ws;
  const dev = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, platform, created_at)
              VALUES (?, 'SECRET screen', 'offline', ?, ?, ?, 'pi', 'Linux/Debian 12', strftime('%s','now'))`).run(dev, A, U.owner.id, crypto.randomBytes(32).toString('hex'));
  const schedCols = db.prepare('PRAGMA table_info(schedules)').all().map((c) => c.name);
  const uses = {
    schedule: (id) => insertRow('schedules', { device_id: dev, content_id: id, user_id: U.owner.id, ...(schedCols.includes('workspace_id') ? { workspace_id: A } : {}), start_time: '00:00', end_time: '23:59' }),
    assignment: (id) => insertRow('assignments', { device_id: dev, content_id: id }),
    standby: (id) => db.prepare('UPDATE devices SET default_content_id = ? WHERE id = ?').run(id, dev),
    wall: (id) => insertRow('video_walls', { id: crypto.randomUUID(), user_id: U.owner.id, workspace_id: A, name: 'SECRET wall', content_id: id }),
    widget: (id) => insertRow('widgets', { id: crypto.randomUUID(), user_id: U.owner.id, workspace_id: A, widget_type: 'slide', name: 'SECRET slide', config: JSON.stringify({ background_content_id: id }) }),
  };
  const kept = [];
  for (const [kind, use] of Object.entries(uses)) {
    const item = addContent(`${kind}.txt`, F.lobby);
    db.prepare("UPDATE content SET mime_type = 'application/pdf' WHERE id = ?").run(item);   // no smart rule reads it
    use(item);
    const del = await api('DELETE', `/api/content/${item}`, undefined, U.editor.jwt, A);
    assert.equal(del.status, 409, `${kind}: ${JSON.stringify(del.body)}`);
    assert.equal(del.body.code, 'scope_content_in_use');
    assert.ok(!JSON.stringify(del.body).includes('SECRET'));
    assert.ok(db.prepare('SELECT 1 FROM content WHERE id = ?').get(item), `${kind}: the item stays`);
    kept.push(item);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM schedules WHERE content_id = ?').get(kept[0]).n, 1, 'the schedule stays');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM assignments WHERE content_id = ?').get(kept[1]).n, 1, 'the assignment stays');
  assert.equal(db.prepare('SELECT default_content_id FROM devices WHERE id = ?').get(dev).default_content_id, kept[2]);
  // A batch holding one of them is refused as a whole.
  const free = addContent('free.txt', F.lobby);
  db.prepare("UPDATE content SET mime_type = 'application/pdf' WHERE id = ?").run(free);
  assert.equal((await api('POST', '/api/content/batch/delete', { ids: [free, kept[0]] }, U.editor.jwt, A)).status, 409);
  assert.ok(db.prepare('SELECT 1 FROM content WHERE id = ?').get(free));
  // Control: in-scope content nothing else uses still deletes.
  assert.equal((await api('DELETE', `/api/content/${free}`, undefined, U.editor.jwt, A)).status, 200);
  // An unscoped editor is not affected.
  assert.equal((await api('DELETE', `/api/content/${kept[0]}`, undefined, U.hq.jwt, A)).status, 200);
});

test('DRAFT: in a review workspace a scoped person\'s draft cannot carry a change an ungranted smart playlist would see', async () => {
  const A = U.owner.ws;
  const item = addContent('draft-me.png', F.lobby);
  const sp = await smartPlaylist('SECRET smart video', [{ field: 'type', op: 'is', value: 'video' }]);
  db.prepare('UPDATE workspaces SET require_approval = 1 WHERE id = ?').run(A);
  try {
    const r = await api('PUT', `/api/content/${item}`, { mime_type: 'video/mp4' }, U.editor.jwt, A);
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.code, 'scope_smart_playlist');
    assert.equal(db.prepare('SELECT draft_json FROM content WHERE id = ?').get(item).draft_json, null, 'no draft was written');
    // A playback change no smart rule reads still lands in the draft.
    const ok = await api('PUT', `/api/content/${item}`, { captions_enabled: true }, U.editor.jwt, A);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  } finally {
    db.prepare('UPDATE workspaces SET require_approval = 0 WHERE id = ?').run(A);
  }
  assert.equal((await api('DELETE', `/api/playlists/${sp}`, undefined, U.owner.jwt, A)).status, 200);
});

test('DRAFT-MASK: a pending review draft neither hides a live change nor is hidden by one', async () => {
  const A = U.owner.ws;
  const item = addContent('mask.png', F.lobby);
  const item2 = addContent('batchmask.png', F.lobby);
  const sp = await smartPlaylist('SECRET race images', [{ field: 'tag', op: 'has', value: 'race' }, { field: 'type', op: 'is', value: 'image' }]);
  const sp2 = await smartPlaylist('SECRET race videos', [{ field: 'tag', op: 'has', value: 'race2' }, { field: 'type', op: 'is', value: 'video' }]);
  db.prepare('UPDATE workspaces SET require_approval = 1 WHERE id = ?').run(A);
  try {
    // A type draft (video) is pending on both items: no ungranted playlist sees that alone.
    for (const id of [item, item2]) {
      const d = await api('PUT', `/api/content/${id}`, { mime_type: 'video/mp4' }, U.editor.jwt, A);
      assert.equal(d.status, 200, JSON.stringify(d.body));
      assert.ok(d.body.draft);
    }
    // The live row is still an image: tagging it "race" puts it in the image playlist now.
    const t = await api('PUT', `/api/content/${item}`, { tags: ['race'] }, U.editor.jwt, A);
    assert.equal(t.status, 403, JSON.stringify(t.body));
    assert.equal(t.body.code, 'scope_smart_playlist');
    // The draft is a video: tagging "race2" puts it in the video playlist once an admin publishes.
    const p = await api('PUT', `/api/content/${item2}`, { tags: ['race2'] }, U.editor.jwt, A);
    assert.equal(p.status, 403);
    const b = await api('POST', '/api/content/batch/tags', { ids: [item2], add: ['race2'] }, U.editor.jwt, A);
    assert.equal(b.status, 403, JSON.stringify(b.body));
    const m = await api('POST', '/api/content/batch/tags', { ids: [item], add: ['race'] }, U.editor.jwt, A);
    assert.equal(m.status, 403);
    for (const id of [item, item2]) assert.equal(db.prepare('SELECT tags FROM content WHERE id = ?').get(id).tags, '[]');
    // Control: a field no rule reads still saves while the draft is pending.
    assert.equal((await api('PUT', `/api/content/${item}`, { filename: 'mask renamed.png', captions_lang: 'en' }, U.editor.jwt, A)).status, 200);
    // An unscoped editor is not affected.
    assert.equal((await api('PUT', `/api/content/${item}`, { tags: ['race'] }, U.hq.jwt, A)).status, 200);
  } finally {
    db.prepare('UPDATE workspaces SET require_approval = 0 WHERE id = ?').run(A);
  }
  for (const id of [sp, sp2]) assert.equal((await api('DELETE', `/api/playlists/${id}`, undefined, U.owner.jwt, A)).status, 200);
});

test('audit: only lib/smart-playlist.js judges a single view; every other module goes through ungrantedContentChange', () => {
  const offenders = serverFiles().filter((f) => f !== 'lib/smart-playlist.js' && codeLines(f).some((l) => /\bungrantedSmartChange\(/.test(l)));
  assert.deepEqual(offenders, []);
  assert.equal(require('../lib/smart-playlist').ungrantedSmartChange, undefined, 'not exported');
});

async function dashboardSocket(jwt) {
  const io = require('socket.io-client');
  const sw = await api('POST', '/api/auth/switch-workspace', { workspace_id: U.owner.ws }, jwt);
  assert.equal(sw.status, 200, JSON.stringify(sw.body));
  const sock = io(BASE + '/dashboard', { auth: { token: sw.body.token }, transports: ['websocket'], forceNew: true });
  await new Promise((res, rej) => { sock.on('connect', res); sock.on('connect_error', rej); });
  const got = [];
  sock.onAny((ev, payload) => got.push([ev, payload]));
  return { sock, got };
}
function addDevice(name) {
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, platform, created_at)
              VALUES (?, ?, 'offline', ?, ?, ?, 'pi', 'Linux/Debian 12', strftime('%s','now'))`).run(id, name, U.owner.ws, U.owner.id, crypto.randomBytes(32).toString('hex'));
  return id;
}

test('HIGH 2: a workspace admin demoted to editor inside a limited group leaves the live socket room of A', async () => {
  const A = U.owner.ws;
  db.prepare("UPDATE workspace_members SET role = 'workspace_admin' WHERE workspace_id = ? AND user_id = ?").run(A, U.mixed.id);
  assert.equal((await api('GET', '/api/devices', undefined, U.mixed.jwt, A)).status, 200, 'an admin is not scoped');
  const { sock, got } = await dashboardSocket(U.mixed.jwt);
  const dem = await api('PUT', `/api/workspaces/${A}/members/${U.mixed.id}`, { role: 'workspace_editor' }, U.owner.jwt, A);
  assert.equal(dem.status, 200, JSON.stringify(dem.body));
  assert.equal((await api('GET', '/api/devices', undefined, U.mixed.jwt, A)).status, 403, 'now scoped over HTTP');
  const dev = addDevice('S1');
  assert.equal((await api('DELETE', `/api/devices/${dev}`, undefined, U.owner.jwt, A)).status, 200);
  await sleep(500);
  sock.close();
  assert.ok(!got.some(([ev]) => ev === 'dashboard:device-removed'), JSON.stringify(got));
  assert.ok(got.some(([ev]) => ev === 'dashboard:access-changed'), 'the dashboard is told to re-read /me');
});

test('HIGH 2: an organization admin demoted to member inside a limited group leaves the room too', async () => {
  const A = U.owner.ws;
  db.prepare("INSERT OR REPLACE INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_admin')").run(orgId, U.mixed.id);
  assert.equal((await api('GET', '/api/devices', undefined, U.mixed.jwt, A)).status, 200, 'an org admin is not scoped');
  const { sock, got } = await dashboardSocket(U.mixed.jwt);
  const dem = await api('PUT', `/api/organizations/${orgId}/members/${U.mixed.id}/role`, { role: 'org_member' }, U.owner.jwt);
  assert.equal(dem.status, 200, JSON.stringify(dem.body));
  assert.equal((await api('GET', '/api/devices', undefined, U.mixed.jwt, A)).status, 403);
  const dev = addDevice('S2');
  assert.equal((await api('DELETE', `/api/devices/${dev}`, undefined, U.owner.jwt, A)).status, 200);
  await sleep(500);
  sock.close();
  assert.ok(!got.some(([ev]) => ev === 'dashboard:device-removed'), JSON.stringify(got));
});

test('control: a scope change through the group API drops the room', async () => {
  const A = U.owner.ws;
  db.prepare("UPDATE workspace_members SET role = 'workspace_admin' WHERE workspace_id = ? AND user_id = ?").run(A, U.mixed.id);
  db.prepare('DELETE FROM organization_members WHERE organization_id = ? AND user_id = ?').run(orgId, U.mixed.id);
  const dev = addDevice('S3');
  const { sock, got } = await dashboardSocket(U.mixed.jwt);
  db.prepare("UPDATE workspace_members SET role = 'workspace_editor' WHERE workspace_id = ? AND user_id = ?").run(A, U.mixed.id);
  // Touching the group re-applies the scopes (applyScopes).
  assert.equal((await api('PUT', `/api/member-groups/${groupId}`, { scope: { mode: 'limited', content_folders: [F.lobby], playlists: [P.lobby] } }, U.owner.jwt, A)).status, 200);
  await sleep(200);
  assert.equal((await api('DELETE', `/api/devices/${dev}`, undefined, U.owner.jwt, A)).status, 200);
  await sleep(500);
  sock.close();
  assert.ok(!got.some(([ev]) => ev === 'dashboard:device-removed'));
});

/* ------------------------------------------------------------------------------------------------
 * Source audits. A new raw membership check, or a new writer of roles, fails here until someone has
 * decided what it means for a person limited to some folders and playlists.
 * ---------------------------------------------------------------------------------------------- */

const SRC_DIRS = ['routes', 'lib', 'ws', 'services', 'middleware'];
function serverFiles() {
  const out = ['server.js'];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.js')) out.push(p.split(path.sep).join('/'));
    }
  };
  SRC_DIRS.forEach(walk);
  return out;
}
const codeLines = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n')
  .filter((l) => { const t = l.trim(); return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')); });

/*
 * Every place that asks "is this person a member of that workspace" without lib/tenancy.js
 * reachableContext (which refuses a scoped person on any router that is not scope aware), with the
 * number of such calls in the file and why a scoped person gets nothing from it. docs/scoped-roles.md
 * "Audited paths" says the same in prose. A new call, or a new file, fails until it is added here.
 */
const RAW_MEMBERSHIP = /\baccessContext\(|\bcanAccessWorkspace\(|\baccessibleWorkspaceIds\(|\bmembershipOf\(|\borgMembershipOf\(|\bfirstAccessibleWorkspace\(|\b(?:FROM|JOIN)\s+workspace_members\b/g;
const AUDITED = Object.freeze({
  'server.js': [1, 'requesterCanAccessContent: applies the holder\'s scope (contentInScope) right after'],
  'routes/admin.js': [10, 'platform admin only'],
  'routes/auth.js': [9, 'the account itself: sign-up, /me (which carries the scope), switch-workspace (lands on a workspace, every router then gates), SSO join'],
  'routes/corporate.js': [1, 'canReadHq: refuses a person scoped in HQ first (scopedInHq)'],
  'routes/member-groups.js': [2, 'workspace admins only; admins are never scoped'],
  'routes/mesh-enroll.js': [5, 'mesh sharing: workspace owner and admin roles only'],
  'routes/org-member-email.js': [1, 'org admins only'],
  'routes/org-overview.js': [2, 'visibility() and the screens route leave out every workspace where the caller is scoped'],
  'routes/org-ownership.js': [8, 'org owners and admins; leaving is the person\'s own'],
  'routes/org-sso.js': [1, 'org admins only'],
  'routes/status.js': [5, 'export and import resolve their own session (sessionWorkspaceId, firstAccessibleWorkspace, orgMembershipOf) and refuse a scoped person (scopedAnywhere, scopeForUser)'],
  'routes/tokens.js': [2, 'mint is behind the scope gate; denyReadOnlyTokenOwner refuses a person scoped in the token\'s bound workspace'],
  'routes/unsubscribe.js': [1, 'the person\'s own mail preferences'],
  'routes/workspaces.js': [11, 'admin routes (admins are never scoped); members list and talk refuse a scoped person; leaving is their own'],
  'lib/account-cleanup.js': [3, 'account housekeeping, no data shown'],
  'lib/account-deletion.js': [2, 'counts for the person deleting their own account'],
  'lib/approvals.js': [2, 'reviewers() and isReviewer() leave out a scoped person'],
  'lib/billing-token.js': [1, 'billing'],
  'lib/canva.js': [1, 'ownerRefusal: a scoped owner syncs only content in their folders'],
  'lib/checkout-eligibility.js': [2, 'billing'],
  'lib/cloud-folders.js': [1, 'cannotSync: a scoped owner\'s sync is paused'],
  'lib/content-requests.js': [1, 'notifyReviewers leaves out a scoped person'],
  'lib/content-signing.js': [2, 'browser check: orgsOf only names the customers for the signer; editor() applies role and scope to every row before anything is shown or vouched for'],
  'lib/corporate/actor.js': [1, 'SETS_SQL: an HQ editor scoped in HQ is not an author'],
  'lib/enrollment-keys.js': [1, 'creatorMayEnroll: the key\'s creator must be a workspace admin or act as one (org owner or admin), never scoped'],
  'lib/freshness.js': [1, 'darkness(): a timestamp, nothing sent'],
  'lib/mesh/local-apply.js': [1, 'mesh replica membership bootstrap'],
  'lib/mesh/replication.js': [2, 'routing a row to its workspace'],
  'lib/oidc-providers.js': [1, 'sign-in provider choice'],
  'lib/org-billing-report.js': [1, 'billing'],
  'lib/permissions.js': [3, 'canAdminWorkspace (admins are never scoped) and canAccessWorkspace (every caller is audited here)'],
  'lib/replica-proxy.js': [1, 'scale-out routing'],
  'lib/resource-scope.js': [3, 'the scope itself (scopeForUser, scopedAnywhere, scopedWorkspaceIds)'],
  'lib/scim/provision.js': [6, 'SCIM provisioning by an organization token; reconcileUser ends in membershipChanged'],
  'lib/screen-share.js': [1, 'userCanEdit refuses a scoped person'],
  'lib/tenancy.js': [16, 'the helpers themselves (membershipOf, orgMembershipOf, firstAccessibleWorkspace, accessContext), reachableContext and resolveTenancy (the scope gate runs after it)'],
  'lib/trial-screens.js': [1, 'billing'],
  'lib/trust/export.js': [2, 'trust export: the router is refused, and Export my data is refused to a scoped person'],
  'lib/trust/import-restore.js': [1, 'a platform restore'],
  'lib/trust/report.js': [1, 'trust report: refused router'],
  'lib/user-deletion.js': [1, 'account deletion counts'],
  'ws/dashboardSocket.js': [7, 'rooms at connect filter scopedIn; every device action checks scopedIn; applyScopes and applyUserScopes'],
  'services/activationNudge.js': [1, 'a nudge mail about the person\'s own account'],
  'services/activity.js': [1, 'activity names in the log: the activity router is refused'],
  'services/freshness-digest.js': [2, 'the digest leaves out every workspace where the person is scoped'],
  'middleware/apiToken.js': [1, 'token liveness; the scope follows the minter in lib/tenancy'],
});

test('audit: every raw membership check of the server is one somebody judged for scoped people', () => {
  const found = {};
  for (const f of serverFiles()) {
    let n = 0;
    for (const l of codeLines(f)) { const m = l.match(RAW_MEMBERSHIP); if (m) n += m.length; }
    if (n) found[f] = n;
  }
  const problems = [];
  for (const [f, n] of Object.entries(found)) {
    if (!AUDITED[f]) problems.push(`${f}: ${n} raw membership check(s), not audited`);
    else if (AUDITED[f][0] !== n) problems.push(`${f}: ${n} raw membership check(s), ${AUDITED[f][0]} audited`);
  }
  for (const f of Object.keys(AUDITED)) if (!found[f]) problems.push(`${f}: audited but has none now (remove it)`);
  assert.deepEqual(problems, [], 'Decide what each new check means for a person limited to some folders and playlists '
    + '(lib/resource-scope.js), prefer lib/tenancy.js resourceAccess/workspaceReachable, then update AUDITED and docs/scoped-roles.md.');
});

/*
 * Every route handler or function that writes a workspace or organization membership (INSERT, UPDATE
 * of the role, DELETE) re-applies the scope to the person's live sockets: it calls
 * lib/resource-scope.js membershipChanged(), or a function of the same file that does, or it is listed
 * here with the reason it need not. Judged per handler, not per file, so one call in a file never
 * covers a second writer next to it.
 */
const ROLE_WRITE = /UPDATE\s+(?:workspace_members|organization_members)\s+SET\s+role|(?:DELETE\s+FROM|INSERT\s+(?:OR\s+\w+\s+)?INTO)\s+(?:workspace_members|organization_members)\b/g;
const BLOCK_START = /^(?:router\.(get|post|put|patch|delete|use)\(\s*'([^']*)'|(?:async\s+)?function\s+(\w+)|app\.(get|post|put|patch|delete|use)\(\s*'([^']*)'|module\.exports\.(\w+)\s*=|const\s+(\w+)\s*=\s*(?:async\s*)?(?:\(|function))/;
function blocksOf(src) {
  const out = [];
  let cur = null;
  src.split('\n').forEach((l, i) => {
    const m = l.match(BLOCK_START);
    if (m) {
      if (cur) out.push(cur);
      const name = m[1] ? `${m[1].toUpperCase()} ${m[2]}` : m[3] ? m[3] : m[4] ? `${m[4].toUpperCase()} ${m[5]}` : (m[6] || m[7]);
      cur = { name, line: i + 1, lines: [] };
    }
    if (cur) cur.lines.push(l);
  });
  if (cur) out.push(cur);
  return out.map((b) => ({ ...b, text: b.lines.join('\n') }));
}
const ROLE_WRITERS_EXEMPT = Object.freeze({
  'routes/admin.js#POST /users': 'a new account: no dashboard is open yet',
  'routes/admin.js#POST /orgs': 'a new organization and its owner: owners are never scoped',
  'routes/auth.js#ensureDefaultOrgForUser': 'the person\'s own new organization, as its owner and workspace admin',
  'routes/workspaces.js#POST /': 'the creator becomes the new workspace\'s admin: admins are never scoped',
  'lib/mesh/local-apply.js#createLocalApply': 'replica bootstrap of the workspace admin',
  'lib/trust/import-restore.js#loadMaps': 'a platform restore; every socket reconnects after it',
  'lib/trust/import.js#startRestore': 'an organization import makes its importer the owner',
});
test('audit: every writer of workspace or organization memberships re-applies the scope to live sockets', () => {
  const problems = [];
  const seen = new Set();
  for (const f of serverFiles()) {
    if (f === 'lib/resource-scope.js') continue;
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (!src.match(ROLE_WRITE)) continue;
    const blocks = blocksOf(src);
    // Functions of this file that call it: a writer that calls one of them is covered.
    const callers = blocks.filter((b) => /membershipChanged\(/.test(b.text) && /^\w+$/.test(b.name)).map((b) => b.name);
    for (const b of blocks) {
      if (!b.text.match(ROLE_WRITE)) continue;
      const key = `${f}#${b.name}`;
      seen.add(key);
      if (ROLE_WRITERS_EXEMPT[key]) continue;
      const ok = /membershipChanged\(/.test(b.text) || callers.some((c) => new RegExp(`\\b${c}\\(`).test(b.text));
      if (!ok) problems.push(`${key} (line ${b.line})`);
    }
  }
  for (const k of Object.keys(ROLE_WRITERS_EXEMPT)) if (!seen.has(k)) problems.push(`${k}: exempt but writes no membership now (remove it)`);
  assert.deepEqual(problems, [], 'Call require(\'../lib/resource-scope\').membershipChanged(userId) after the write (or exempt the handler with a reason).');
});

/*
 * Every column of the schema that holds a content id is classified in lib/resource-scope.js
 * CONTENT_REFERENCES: something a scoped person's delete must not take away ('use', 'scan',
 * 'playlists'), or the item's own records ('own'). A new table referencing content fails here until
 * someone has decided which.
 */
test('audit: every column that references content is classified for a scoped person\'s delete', () => {
  const rscope = require('../lib/resource-scope');
  const found = [];
  for (const { name: t } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'mesh_cl_%'").all()) {
    const cols = new Set(db.prepare(`PRAGMA foreign_key_list("${t}")`).all().filter((f) => f.table === 'content').map((f) => f.from));
    for (const c of db.prepare(`PRAGMA table_info("${t}")`).all()) if (/content_id$|_content$/.test(c.name)) cols.add(c.name);
    for (const c of cols) found.push(`${t}.${c}`);
  }
  const missing = found.filter((k) => !rscope.CONTENT_REFERENCES[k]);
  assert.deepEqual(missing, [], 'Classify each in CONTENT_REFERENCES (lib/resource-scope.js) and docs/scoped-roles.md');
  const gone = Object.keys(rscope.CONTENT_REFERENCES).filter((k) => !found.includes(k));
  assert.deepEqual(gone, [], 'CONTENT_REFERENCES names a column the schema no longer has');
});
