'use strict';

/*
 * View-only areas (#1153 step 3, lib/page-access.js) on an in-memory database:
 *   - readonly_pages validation (core ids only, deduped, plugin ids refused with a clear error)
 *   - how groups combine: union, hidden wins, an admin keeps LOCKED_FOR_ADMINS, staff are exempt
 *   - EVERY tenant API mount is classified: owned by exactly one area, split by path segment, or
 *     listed in WRITE_UNGATED with a reason (a new mount without a decision fails here)
 *   - the write gate as middleware: GET passes, writes are 403 area_read_only (an API token's too,
 *     judged for the person who minted it), staff and
 *     people who cannot write are not affected
 *   - the socket helper (areaReadOnlyFor) follows the same rules
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const pa = require('../lib/page-access');
const { PUBLIC_ROUTERS, JWT_ONLY_ROUTERS } = require('../config/api-surface');

function fixture() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE member_groups (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT,
      everyone INTEGER NOT NULL DEFAULT 0, hidden_pages TEXT NOT NULL DEFAULT '[]', plugin_pages_default TEXT NOT NULL DEFAULT 'show',
      plugin_pages_shown TEXT NOT NULL DEFAULT '[]', readonly_pages TEXT NOT NULL DEFAULT '[]', created_by TEXT,
      created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE member_group_members (group_id TEXT NOT NULL, user_id TEXT NOT NULL, added_by TEXT, added_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (group_id, user_id));
  `);
  return db;
}
function group(db, id, ws, o = {}) {
  db.prepare('INSERT INTO member_groups (id, workspace_id, name, everyone, hidden_pages, readonly_pages) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, ws, id, o.everyone ? 1 : 0, JSON.stringify(o.hidden || []), JSON.stringify(o.readonly || []));
  for (const u of o.members || []) db.prepare('INSERT INTO member_group_members (group_id, user_id) VALUES (?, ?)').run(id, u);
}

test('readonly_pages: core ids only, deduped; a plugin page or a typo is a clear error', () => {
  assert.deepEqual(pa.cleanPages({ readonly_pages: ['content', 'content', 'dashboard'] }).value, { readonly_pages: ['content', 'dashboard'] });
  assert.match(pa.cleanPages({ readonly_pages: ['plugin:hello-page/hello'] }).error, /dashboard page ids only/);
  assert.match(pa.cleanPages({ readonly_pages: ['plugin:hello-page/*'] }).error, /plugin page can be shown or hidden/);
  assert.match(pa.cleanPages({ readonly_pages: ['contnet'] }).error, /unknown page id/);
  assert.match(pa.cleanPages({ readonly_pages: 'content' }).error, /list/);
  assert.deepEqual(pa.cleanPages({}).value, {}, 'absent means unchanged');
});

test('view only combines as a union, hidden wins, admins keep Members and Settings, staff are exempt', () => {
  const db = fixture();
  group(db, 'desk', 'w1', { members: ['ann'], readonly: ['dashboard', 'content', 'members'] });
  group(db, 'all', 'w1', { everyone: true, readonly: ['playlists', 'settings'], hidden: ['content'] });
  group(db, 'other', 'w2', { everyone: true, readonly: ['slides'] });
  const ann = pa.accessFor(db, { workspaceId: 'w1', userId: 'ann' });
  assert.deepEqual([...ann.readonly].sort(), ['dashboard', 'members', 'playlists', 'settings'], 'content is hidden by another group: hidden wins');
  assert.deepEqual([...ann.core], ['content']);
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w1', userId: 'bob' }).readonly].sort(), ['playlists', 'settings']);
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w1', userId: 'ann', isAdmin: true }).readonly].sort(), ['dashboard', 'playlists'],
    'an admin keeps full access to LOCKED_FOR_ADMINS');
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w1', userId: 'ann', exempt: true }).readonly], [], 'platform staff');
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w2', userId: 'ann' }).readonly], ['slides'], 'only its own workspace');
  // A stored plugin id (never accepted by the API, but a hand-edited row) is ignored, not applied.
  db.prepare("UPDATE member_groups SET readonly_pages = '[\"plugin:x1/*\",\"walls\"]' WHERE id = 'other'").run();
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w2', userId: 'ann' }).readonly], ['walls']);
  assert.deepEqual(pa.groupView(db.prepare("SELECT * FROM member_groups WHERE id = 'other'").get()).readonly_pages, ['walls']);
});

test('every tenant API mount is classified exactly once: an area, a path-segment split, or WRITE_UNGATED', () => {
  const mounts = [...PUBLIC_ROUTERS, ...JWT_ONLY_ROUTERS.filter((r) => r.tenancy)].map((r) => r.path);
  const problems = [];
  for (const m of mounts) {
    const owners = Object.entries(pa.CORE_PAGES).filter(([, d]) => d.write.includes(m)).map(([id]) => id);
    if (pa.WRITE_BY_SEGMENT[m]) owners.push('WRITE_BY_SEGMENT');
    if (pa.WRITE_UNGATED[m]) owners.push('WRITE_UNGATED');
    if (owners.length !== 1) problems.push(`${m}: ${owners.length ? owners.join(' + ') : 'unclassified'}`);
  }
  assert.deepEqual(problems, [], 'classify each new mount in lib/page-access.js (CORE_PAGES[id].write, WRITE_BY_SEGMENT or WRITE_UNGATED)');
  // Nothing names a mount that does not exist (a renamed router would silently drop its gate).
  const all = new Set(mounts);
  for (const [id, d] of Object.entries(pa.CORE_PAGES)) for (const w of d.write) assert.ok(all.has(w), `${id}: ${w} is not a tenant mount`);
  for (const m of [...Object.keys(pa.WRITE_BY_SEGMENT), ...Object.keys(pa.WRITE_UNGATED)]) assert.ok(all.has(m), `${m} is not a tenant mount`);
  for (const [m, why] of Object.entries(pa.WRITE_UNGATED)) assert.ok(typeof why === 'string' && why.length > 10, `${m} needs a reason`);
  for (const map of Object.values(pa.WRITE_BY_SEGMENT)) for (const id of Object.values(map)) assert.ok(pa.isCorePage(id), id);
  // Every page's own API is also its write mount: what hiding owns, view only owns too.
  for (const [id, d] of Object.entries(pa.CORE_PAGES)) for (const p of d.api) assert.ok(d.write.includes(p), `${id}: ${p}`);
});

test('writeAreaFor: whole mounts, and mounts split by their first path segment', () => {
  assert.equal(pa.writeAreaFor('/api/devices', '/abc/command'), 'dashboard');
  assert.equal(pa.writeAreaFor('/api/content', '/'), 'content');
  assert.equal(pa.writeAreaFor('/api/revisions', '/playlist/p1/3/restore'), 'playlists');
  assert.equal(pa.writeAreaFor('/api/revisions', '/slide_deck/d1/publish-draft'), 'slides');
  assert.equal(pa.writeAreaFor('/api/library-folders', '/schedule/folders'), 'schedule');
  assert.equal(pa.writeAreaFor('/api/library-folders', '/nope/folders'), null, 'an unknown segment is left to the route');
  assert.equal(pa.writeAreaFor('/api/revisions', '/__proto__/x'), null);
  assert.equal(pa.writeAreaFor('/api/member-groups', '/'), null, 'ungated');
  assert.equal(pa.writeGate('/api/member-groups'), null);
  assert.equal(pa.writeGate('/api/zapier'), null);
  assert.equal(typeof pa.writeGate('/api/revisions'), 'function');
});

function run(gate, req) {
  return new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); } };
    gate(req, res, () => resolve({ next: true }));
  });
}
const editor = (o = {}) => ({ method: 'POST', path: '/', user: { id: 'ann' }, workspaceId: 'w1', workspaceRole: 'workspace_editor', ...o });

test('the write gate: GET passes, a write is 403 area_read_only (tokens too, for their minter); staff and non-writers pass', async () => {
  const db = fixture();
  group(db, 'desk', 'w1', { members: ['ann', 'vic', 'adm'], readonly: ['content', 'playlists', 'settings'] });
  const content = pa.writeGate('/api/content', { db });
  assert.deepEqual(await run(content, editor({ method: 'GET' })), { next: true });
  assert.deepEqual(await run(content, editor({ method: 'HEAD' })), { next: true });
  assert.deepEqual(await run(content, editor({ method: 'OPTIONS' })), { next: true });
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.deepEqual(await run(content, editor({ method })), { status: 403, body: { error: 'This area is view-only for you.', code: 'area_read_only', area: 'content' } }, method);
  }
  assert.equal((await run(content, editor({ viaToken: true }))).status, 403, 'an API token follows the person who minted it');
  assert.deepEqual(await run(content, editor({ viaToken: true, user: { id: 'bob' } })), { next: true }, 'a token of someone no group restricts');
  assert.deepEqual(await run(content, editor({ isPlatformStaff: true })), { next: true }, 'platform staff');
  assert.deepEqual(await run(content, editor({ user: { id: 'vic' }, workspaceRole: 'workspace_viewer' })), { next: true },
    'a viewer gets the route\'s own refusal, unchanged');
  assert.deepEqual(await run(content, editor({ user: { id: 'bob' } })), { next: true }, 'not in the group');
  assert.deepEqual(await run(pa.writeGate('/api/layouts', { db }), editor()), { next: true }, 'another area');
  // Split mounts follow the segment.
  const rev = pa.writeGate('/api/revisions', { db });
  assert.equal((await run(rev, editor({ path: '/playlist/p1/2/restore' }))).body.area, 'playlists');
  assert.deepEqual(await run(rev, editor({ path: '/layout/l1/2/restore' })), { next: true });
  // An admin keeps Settings even in the group; Content stays view only for them.
  const settings = pa.writeGate('/api/white-label', { db });
  assert.deepEqual(await run(settings, editor({ user: { id: 'adm' }, workspaceRole: 'workspace_admin' })), { next: true });
  assert.equal((await run(settings, editor())).status, 403);
  assert.equal((await run(content, editor({ user: { id: 'adm' }, workspaceRole: 'workspace_admin' }))).status, 403);
});

test('areaReadOnlyFor (the dashboard socket): same rules from an accessContext answer', () => {
  const db = fixture();
  group(db, 'desk', 'w1', { members: ['ann'], readonly: ['dashboard'] });
  const q = (o) => pa.areaReadOnlyFor(db, { userId: 'ann', role: 'user', workspaceId: 'w1', area: 'dashboard', ...o });
  assert.equal(q({ ctx: { workspaceRole: 'workspace_editor', actingAs: false } }), true);
  assert.equal(q({ ctx: { workspaceRole: 'workspace_admin', actingAs: false } }), true, 'dashboard is not locked for admins');
  assert.equal(q({ ctx: { workspaceRole: null, actingAs: true } }), true, 'an org admin acting as is a person in a group too');
  assert.equal(q({ ctx: { workspaceRole: 'workspace_viewer', actingAs: false } }), false, 'a viewer is refused by the write tier anyway');
  assert.equal(q({ role: 'platform_admin', ctx: { workspaceRole: null, actingAs: true } }), false, 'platform staff');
  assert.equal(q({ ctx: null }), false);
  assert.equal(q({ area: 'content', ctx: { workspaceRole: 'workspace_editor', actingAs: false } }), false);
});

test('a hidden core page refuses writes too (hidden implies blocked), and admins keep LOCKED_FOR_ADMINS', async () => {
  const db = fixture();
  group(db, 'sched', 'w1', { members: ['ann'], hidden: ['schedule'] });
  group(db, 'viewish', 'w1', { members: ['bob'], readonly: Object.keys(pa.CORE_PAGES), hidden: ['layouts'] });
  group(db, 'nosettings', 'w1', { members: ['adm'], hidden: ['settings'] });
  assert.deepEqual(await run(pa.writeGate('/api/schedules', { db }), editor({ path: '/s1' })),
    { status: 403, body: { error: 'This area is view-only for you.', code: 'area_read_only', area: 'schedule' } });
  assert.deepEqual((await run(pa.writeGate('/api/layouts', { db }), editor({ user: { id: 'bob' } }))).body,
    { error: 'This area is view-only for you.', code: 'area_read_only', area: 'layouts' }, 'view only everywhere plus one page hidden');
  assert.deepEqual(await run(pa.writeGate('/api/white-label', { db }), editor({ user: { id: 'adm' }, workspaceRole: 'workspace_admin' })),
    { next: true }, 'an admin keeps Settings even when a group hides it');
  assert.equal((await run(pa.writeGate('/api/white-label', { db }), editor({ user: { id: 'adm' } }))).status, 403, 'a non-admin does not');
  // The UI view keeps hidden and view only apart.
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w1', userId: 'bob' }).readonly].includes('layouts'), false);
  // The socket path follows the same rule.
  group(db, 'nodash', 'w1', { members: ['cat'], hidden: ['dashboard'] });
  assert.equal(pa.areaReadOnlyFor(db, { userId: 'cat', role: 'user', workspaceId: 'w1', area: 'dashboard',
    ctx: { workspaceRole: 'workspace_editor', actingAs: false } }), true);
  assert.equal(pa.writeBlocked({ readonly: new Set(), core: new Set() }, 'content'), false);
});

test('split mounts decode the segment: encoded or upper-case segments are gated, undecodable ones fail closed', async () => {
  const db = fixture();
  group(db, 'desk', 'w1', { members: ['ann'], readonly: ['content', 'widgets'] });
  const rev = pa.writeGate('/api/revisions', { db });
  const lib = pa.writeGate('/api/library-folders', { db });
  assert.equal((await run(rev, editor({ path: '/%63ontent/x/y/restore' }))).body.area, 'content');
  assert.equal((await run(lib, editor({ path: '/%77idget/folders' }))).body.area, 'widgets');
  assert.equal((await run(rev, editor({ path: '/Content/x/y/restore' }))).body.area, 'content');
  assert.equal(pa.writeAreaFor('/api/revisions', '/%E0%A4%A/x'), '*');
  assert.equal((await run(rev, editor({ path: '/%E0%A4%A/x' }))).status, 403, 'undecodable: blocked when any area of the mount is');
  assert.deepEqual(await run(rev, editor({ user: { id: 'bob' }, path: '/%E0%A4%A/x' })), { next: true }, 'nothing blocked for bob');
});

test('/api/ai/private: translations belong to Slides, a screen language to the Screens home, the rest is open', async () => {
  const db = fixture();
  group(db, 'desk', 'w1', { members: ['ann'], readonly: ['slides', 'dashboard'] });
  assert.equal(pa.WRITE_UNGATED['/api/ai/private'], undefined);
  const ai = pa.writeGate('/api/ai/private', { db });
  assert.equal((await run(ai, editor({ path: '/translations/x/approve' }))).body.area, 'slides');
  assert.equal((await run(ai, editor({ method: 'DELETE', path: '/translations/x' }))).body.area, 'slides');
  assert.equal((await run(ai, editor({ path: '/translate' }))).body.area, 'slides');
  assert.equal((await run(ai, editor({ method: 'PUT', path: '/screens/d1' }))).body.area, 'dashboard');
  assert.deepEqual(await run(ai, editor({ path: '/starter' })), { next: true });
  assert.deepEqual(await run(ai, editor({ method: 'PUT', path: '/settings' })), { next: true });
});

test('read-only POSTs (live view, previews, checks) pass the gate; real writes nearby do not', async () => {
  const db = fixture();
  group(db, 'desk', 'w1', { members: ['ann'], readonly: ['dashboard', 'content', 'widgets', 'playlists', 'accessibility'] });
  const cases = [
    ['/api/devices', '/d1/live/webrtc', '/d1/reboot'],
    ['/api/content', '/c1/bundle-preview', '/c1/rename'],
    ['/api/widgets', '/preview', '/'],
    ['/api/widgets', '/preview-session/', '/w1'],
    ['/api/widgets', '/cloud-doc/check', '/cloud-doc'],
    ['/api/playlists', '/smart-preview', '/p1/items'],
    ['/api/accessibility', '/check/sign', '/check'],
  ];
  for (const [mount, read, write] of cases) {
    const gate = pa.writeGate(mount, { db });
    assert.deepEqual(await run(gate, editor({ path: read })), { next: true }, `${mount}${read}`);
    assert.equal((await run(gate, editor({ path: write }))).status, 403, `${mount}${write}`);
    assert.equal((await run(gate, editor({ method: 'PUT', path: read }))).status, 403, `PUT ${mount}${read} is a write`);
  }
  // Anchored: nothing before or after the read path matches.
  for (const p of ['/preview/../x', '/foo/preview', '/preview/x', '/xpreview']) {
    assert.equal(pa.isReadPost('/api/widgets', 'POST', p), false, p);
  }
  assert.equal(pa.isReadPost('/api/devices', 'POST', '/a/b/live/webrtc'), false);
  assert.equal(pa.isReadPost('/api/playlists', 'POST', '/smart-preview/x'), false);
});
