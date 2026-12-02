'use strict';

/*
 * #945 plugin dashboard pages, server side: manifest validation (lib/plugins/dashboard-pages.js via
 * validate-manifest.js), the loader keeping a plugin whose page is bad (P3), nothing read or mounted
 * with plugins off (P1), and GET /api/plugin-pages role-filtering on the SERVER against a real
 * database, mounted as server.js mounts it (requireAuth + resolveTenancy).
 *
 * node:sqlite (ST_SQLITE_DRIVER=node) returns null-prototype rows: nothing here deepEquals a raw row;
 * the HTTP payloads come back through JSON.
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-plugin-pages-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-plugin-pages';
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
process.env.PLUGINS_ENABLED = 'true';
const PLUGROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'st-plugin-pages-roots-'));
process.env.BUNDLED_PLUGINS_DIR = path.join(PLUGROOT, 'bundled');
process.env.PLUGINS_DIR = path.join(PLUGROOT, 'data');
fs.mkdirSync(process.env.BUNDLED_PLUGINS_DIR, { recursive: true });
fs.mkdirSync(process.env.PLUGINS_DIR, { recursive: true });

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { validateManifest } = require('../lib/plugins/validate-manifest');
const { validateDashboard, visiblePages, effectiveRole, PAGE_ICONS } = require('../lib/plugins/dashboard-pages');
const registry = require('../lib/plugins/registry');
const { loadPlugins, boot } = require('../lib/plugins/load');

const base = (dashboard) => ({ id: 'tools-plugin', name: 'Tools plugin', main: 'index.js', capabilities: [], dashboard });
const good = { id: 'tools', title: 'Tools', icon: 'wrench', entry: 'public/tools.html', minRole: 'editor', platformAdminOnly: false };
const pagesOf = (dashboard) => validateManifest(base(dashboard), 'tools-plugin');

/* --- manifest validation ---------------------------------------------------------------------- */

test('a good page validates with every field carried and the frame path derived', () => {
  const { manifest, error, warnings } = pagesOf({ pages: [good] });
  assert.equal(error, undefined);
  assert.deepEqual(warnings, []);
  assert.deepEqual(manifest.dashboard.pages, [{
    id: 'tools', title: 'Tools', icon: 'wrench', entry: 'public/tools.html', path: 'tools.html',
    minRole: 'editor', platformAdminOnly: false,
  }]);
  // Defaults: no icon, no role, no platformAdminOnly; nested entry is fine.
  const { manifest: m2 } = pagesOf({ pages: [{ id: 'a', title: 'A', entry: 'public/sub/dir/a.html' }] });
  assert.deepEqual(m2.dashboard.pages[0], { id: 'a', title: 'A', icon: 'puzzle', entry: 'public/sub/dir/a.html', path: 'sub/dir/a.html', minRole: 'viewer', platformAdminOnly: false });
  // No dashboard block at all: no pages, no warnings.
  const { manifest: m3, warnings: w3 } = validateManifest({ id: 'plain-plugin', capabilities: [] }, 'plain-plugin');
  assert.deepEqual(m3.dashboard.pages, []);
  assert.deepEqual(w3, []);
});

test('traversal in entry drops the page, not the plugin', () => {
  for (const entry of ['public/../index.js', 'public/../../etc/passwd.html', 'public/a/../../x.html', '../public/x.html',
    'public/./x.html', 'public\\..\\x.html', 'public/%2e%2e/x.html', 'public/.hidden.html']) {
    const { manifest, error, warnings } = pagesOf({ pages: [{ ...good, entry }] });
    assert.equal(error, undefined, `${entry}: the plugin itself is not an error`);
    assert.deepEqual(manifest.dashboard.pages, [], `${entry} must be dropped`);
    assert.equal(warnings.length, 1, entry);
    assert.match(warnings[0], /dashboard page "tools" dropped: entry/, entry);
  }
});

test('an absolute path or a URL as entry drops the page', () => {
  const cases = {
    '/etc/passwd': /absolute/,
    '/public/tools.html': /absolute/,
    'C:\\public\\tools.html': /URL|absolute/,
    '\\\\server\\share\\x.html': /absolute/,
    'https://evil.example/x.html': /URL/,
    'http:public/x.html': /URL/,
    '//evil.example/x.html': /URL/,
    'javascript:alert(1)': /URL/,
    'data:text/html,<script>alert(1)</script>': /URL/,
    'public/tools.html?x=1': /\.html file/,
    'public/tools.html#frag': /\.html file/,
    'public/tools.js': /\.html file/,
    'public/tools.htm': /\.html file/,
    'tools.html': /under public/,
    'public/': /\.html file/,
    '': /required/,
  };
  for (const [entry, why] of Object.entries(cases)) {
    const { manifest, error, warnings } = pagesOf({ pages: [{ ...good, entry }] });
    assert.equal(error, undefined, entry);
    assert.deepEqual(manifest.dashboard.pages, [], `${entry} must be dropped`);
    assert.match(warnings[0] || '', why, `${entry}: ${warnings[0]}`);
  }
  assert.deepEqual(pagesOf({ pages: [{ ...good, entry: undefined }] }).manifest.dashboard.pages, []);
  assert.deepEqual(pagesOf({ pages: [{ ...good, entry: ['public/tools.html'] }] }).manifest.dashboard.pages, []);
});

test('minRole must be a known role', () => {
  for (const minRole of ['owner', 'workspace_admin', 'platform_admin', 'Editor', '', 5, null, true]) {
    const { manifest, error, warnings } = pagesOf({ pages: [{ ...good, minRole }] });
    assert.equal(error, undefined);
    assert.deepEqual(manifest.dashboard.pages, [], `minRole ${JSON.stringify(minRole)} must be dropped`);
    assert.match(warnings[0], /minRole must be one of viewer, editor, admin/);
  }
  for (const minRole of ['viewer', 'editor', 'admin']) {
    assert.equal(pagesOf({ pages: [{ ...good, minRole }] }).manifest.dashboard.pages[0].minRole, minRole);
  }
});

test('ids are slugs, titles are required text, platformAdminOnly is a boolean', () => {
  const dropped = (p, re) => {
    const { manifest, warnings } = pagesOf({ pages: [{ ...good, ...p }] });
    assert.deepEqual(manifest.dashboard.pages, [], JSON.stringify(p));
    assert.match(warnings[0], re, JSON.stringify(p));
  };
  for (const id of ['Tools', '1tools', 'tools/x', '../x', 'tools x', '', 'a'.repeat(65), 7]) dropped({ id }, /id must match/);
  for (const title of ['', '   ', undefined, 42, ['x']]) dropped({ title }, /title is required/);
  for (const platformAdminOnly of ['true', 1, null]) dropped({ platformAdminOnly }, /platformAdminOnly must be true or false/);
  // Control characters are flattened and long titles trimmed, but a title is kept as text.
  const { manifest } = pagesOf({ pages: [{ ...good, title: 'A\u0000B\n<img src=x onerror=alert(1)>' + 'x'.repeat(100) }] });
  assert.equal(manifest.dashboard.pages[0].title.length, 64);
  assert.match(manifest.dashboard.pages[0].title, /^A B <img src=x onerror=alert\(1\)>/, 'kept verbatim as TEXT; the dashboard sets it with textContent');
  // Bidi overrides and isolates cannot reorder how a title reads.
  const { manifest: bidi } = pagesOf({ pages: [{ ...good, title: 'Tools\u202Eexe.lmth\u202C \u2066x\u2069' }] });
  assert.doesNotMatch(bidi.dashboard.pages[0].title, /[\u202a-\u202e\u2066-\u2069]/);
  assert.equal(bidi.dashboard.pages[0].title, 'Tools exe.lmth x');
});

test('the icon is a name from the fixed set; anything else falls back to the default', () => {
  for (const icon of ['<svg onload="alert(1)"></svg>', 'https://evil.example/i.svg', 'WRENCH', 'unknown', 3]) {
    const { manifest, warnings } = pagesOf({ pages: [{ ...good, icon }] });
    assert.equal(manifest.dashboard.pages.length, 1, 'a bad icon does not drop the page');
    assert.equal(manifest.dashboard.pages[0].icon, 'puzzle');
    assert.match(warnings[0], /unknown icon, using "puzzle"/);
  }
  for (const icon of PAGE_ICONS) assert.equal(pagesOf({ pages: [{ ...good, icon }] }).manifest.dashboard.pages[0].icon, icon);
});

test('unknown keys are ignored, on the page and on the dashboard block', () => {
  const { manifest, warnings } = pagesOf({ extra: 1, pages: [{ ...good, onclick: 'alert(1)', html: '<b>x</b>', route: '#/settings' }] });
  assert.deepEqual(warnings, []);
  assert.deepEqual(Object.keys(manifest.dashboard.pages[0]).sort(), ['entry', 'icon', 'id', 'minRole', 'path', 'platformAdminOnly', 'title']);
});

test('one bad page does not drop the plugin or its other pages; duplicates and a bad block are warnings', () => {
  const { manifest, error, warnings } = pagesOf({ pages: [
    good,
    { ...good, id: 'evil', entry: 'public/../index.js' },
    { ...good, title: 'Second tools' },          // duplicate id
    'not-an-object',
    { id: 'reports', title: 'Reports', entry: 'public/reports.html' },
  ] });
  assert.equal(error, undefined);
  assert.deepEqual(manifest.dashboard.pages.map((p) => p.id), ['tools', 'reports']);
  assert.equal(warnings.length, 3);
  assert.match(warnings.join('\n'), /"evil" dropped/);
  assert.match(warnings.join('\n'), /duplicate id/);
  assert.match(warnings.join('\n'), /must be an object/);
  for (const bad of ['x', [], 5]) {
    const r = validateManifest(base(bad), 'tools-plugin');
    assert.equal(r.error, undefined);
    assert.deepEqual(r.manifest.dashboard.pages, []);
    assert.match(r.warnings[0], /dashboard must be an object/);
  }
  const r2 = validateManifest(base({ pages: 'tools' }), 'tools-plugin');
  assert.equal(r2.error, undefined);
  assert.match(r2.warnings[0], /dashboard\.pages must be an array/);
  const many = validateDashboard({ pages: Array.from({ length: 25 }, (_, i) => ({ id: `p${i}`, title: `P${i}`, entry: `public/p${i}.html` })) });
  assert.equal(many.pages.length, 20);
  assert.equal(many.warnings.length, 5);
});

/* --- the loader (P3) and P1 -------------------------------------------------------------------- */

function writePlugin(root, id, manifest, files = {}) {
  const dir = path.join(root, id);
  fs.mkdirSync(path.join(dir, 'public'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, main: 'index.js', capabilities: [], ...manifest }));
  fs.writeFileSync(path.join(dir, 'index.js'), 'module.exports = { activate() {} };\n');
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}
const stubDb = () => ({ prepare: () => ({ all: () => [], get: () => null, run: () => ({ changes: 0 }) }) });
const enabled = (...ids) => new Map(ids.map((id) => [id, { id, enabled: 1, error: null }]));

const LOADROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'st-plugin-pages-load-'));
writePlugin(LOADROOT, 'mixed-pages', {
  dashboard: { pages: [
    { id: 'ok', title: 'OK', entry: 'public/ok.html' },
    { id: 'traversal', title: 'Bad', entry: 'public/../index.js' },
    { id: 'missing', title: 'Missing', entry: 'public/missing.html' },
    { id: 'dir', title: 'Dir', entry: 'public/folder.html' },
  ] },
}, { 'public/ok.html': '<p>ok</p>', 'public/folder.html/x.txt': 'x' });
// A symlink inside public/ that points outside it: the realpath check drops the page.
writePlugin(LOADROOT, 'escape-page', { dashboard: { pages: [{ id: 'esc', title: 'Esc', entry: 'public/esc.html' }] } });
fs.writeFileSync(path.join(LOADROOT, 'escape-page', 'outside.html'), 'secret');
try { fs.symlinkSync(path.join(LOADROOT, 'escape-page', 'outside.html'), path.join(LOADROOT, 'escape-page', 'public', 'esc.html')); } catch { /* no symlinks here: the page is simply missing */ }

beforeEach(() => registry.reset());

test('the loader keeps a plugin with a bad page, drops only that page, and says so in the log (P3)', (t) => {
  const warned = [];
  t.mock.method(console, 'warn', (...a) => warned.push(a.join(' ')));
  loadPlugins({ config: { pluginsEnabled: true, bundledPluginsDir: LOADROOT, dataPluginsDir: path.join(LOADROOT, 'none') }, db: stubDb(), stateMap: enabled('mixed-pages', 'escape-page') });
  const p = registry.getPlugin('mixed-pages');
  assert.equal(p.loaded, true, 'the plugin itself loaded');
  assert.equal(p.error, null);
  assert.deepEqual(p.dashboardPages.map((x) => x.id), ['ok']);
  const log = warned.join('\n');
  assert.match(log, /\[plugins\] mixed-pages: dashboard page "traversal" dropped: entry must not contain/);
  assert.match(log, /\[plugins\] mixed-pages: dashboard page "missing" dropped: public\/missing\.html is not a file inside public\//);
  assert.match(log, /\[plugins\] mixed-pages: dashboard page "dir" dropped/);
  const esc = registry.getPlugin('escape-page');
  assert.equal(esc.loaded, true);
  assert.deepEqual(esc.dashboardPages, [], 'a symlink out of public/ is not a page');
});

test('a disabled plugin contributes no pages, and its warnings are not logged', (t) => {
  const warned = [];
  t.mock.method(console, 'warn', (...a) => warned.push(a.join(' ')));
  loadPlugins({ config: { pluginsEnabled: true, bundledPluginsDir: LOADROOT, dataPluginsDir: path.join(LOADROOT, 'none') }, db: stubDb(), stateMap: new Map() });
  assert.equal(registry.getPlugin('mixed-pages').loaded, false);
  assert.deepEqual(visiblePages(registry.listPlugins(), { canRead: true, canWrite: true, canAdmin: true, isPlatformAdmin: true }), []);
  assert.doesNotMatch(warned.join('\n'), /dashboard page/);
});

test('P1: with plugins off no manifest is read and nothing is mounted (no _sdk.js, no static, no routers)', (t) => {
  const reads = [];
  const realRead = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', function (p, ...rest) { reads.push(String(p)); return realRead.call(fs, p, ...rest); });
  const mounted = [];
  const app = { use: (p) => mounted.push(['use', p]), get: (p) => mounted.push(['get', p]) };
  const off = { pluginsEnabled: false, bundledPluginsDir: LOADROOT, dataPluginsDir: LOADROOT };
  const r1 = loadPlugins({ config: off, db: stubDb(), stateMap: enabled('mixed-pages') });
  const r2 = boot(app, { requireAuth() {}, resolveTenancy() {} }, { config: off, db: stubDb(), stateMap: enabled('mixed-pages') });
  assert.equal(r1.enabled, false);
  assert.equal(r2.enabled, false);
  assert.deepEqual(reads.filter((p) => p.endsWith('plugin.json')), [], 'no plugin.json read');
  assert.deepEqual(mounted, [], 'nothing mounted');
  assert.deepEqual(registry.listPlugins(), []);
});

test('with plugins on, boot mounts /plugins/_sdk.js BEFORE the per-plugin static mount', () => {
  const mounted = [];
  const app = { use: (p) => mounted.push(['use', p]), get: (p) => mounted.push(['get', p]) };
  boot(app, {}, { config: { pluginsEnabled: true, bundledPluginsDir: LOADROOT, dataPluginsDir: path.join(LOADROOT, 'none') }, db: stubDb(), stateMap: new Map() });
  const sdk = mounted.findIndex(([m, p]) => m === 'get' && p === '/plugins/_sdk.js');
  const stat = mounted.findIndex(([m, p]) => m === 'use' && p === '/plugins/:id');
  assert.ok(sdk >= 0 && stat > sdk, JSON.stringify(mounted));
});

/* --- role filtering (pure) --------------------------------------------------------------------- */

test('visiblePages filters by minRole and platformAdminOnly; effectiveRole names the band', () => {
  const plugins = [
    { id: 'p', name: 'P', enabled: true, loaded: true, error: null, dashboardPages: [
      { id: 'v', title: 'V', icon: 'list', path: 'v.html', minRole: 'viewer', platformAdminOnly: false },
      { id: 'e', title: 'E', icon: 'list', path: 'e.html', minRole: 'editor', platformAdminOnly: false },
      { id: 'a', title: 'A', icon: 'list', path: 'a.html', minRole: 'admin', platformAdminOnly: false },
      { id: 'pa', title: 'PA', icon: 'list', path: 'pa.html', minRole: 'viewer', platformAdminOnly: true },
    ] },
    { id: 'off', enabled: false, loaded: false, dashboardPages: [{ id: 'x', title: 'X', path: 'x.html', minRole: 'viewer' }] },
    { id: 'err', enabled: true, loaded: true, error: 'boom', dashboardPages: [{ id: 'x', title: 'X', path: 'x.html', minRole: 'viewer' }] },
  ];
  const ids = (access) => visiblePages(plugins, access).map((p) => p.id);
  const A = (r, w, a, pa = false) => ({ canRead: r, canWrite: w, canAdmin: a, isPlatformAdmin: pa });
  assert.deepEqual(ids(A(false, false, false)), []);
  assert.deepEqual(ids(A(true, false, false)), ['v']);
  assert.deepEqual(ids(A(true, true, false)), ['v', 'e']);
  assert.deepEqual(ids(A(true, true, true)), ['v', 'e', 'a']);
  assert.deepEqual(ids(A(true, true, true, true)), ['v', 'e', 'a', 'pa']);
  assert.equal(effectiveRole(A(true, false, false)), 'viewer');
  assert.equal(effectiveRole(A(true, true, false)), 'editor');
  assert.equal(effectiveRole(A(true, true, true)), 'admin');
  assert.equal(effectiveRole(A(false, false, false)), null);
  const [v] = visiblePages(plugins, A(true, false, false));
  assert.deepEqual(v, { plugin_id: 'p', plugin_name: 'P', id: 'v', title: 'V', icon: 'list', url: '/plugins/p/v.html', route: '#/plugins/p/v' });
});

/* --- GET /api/plugin-pages over HTTP, real auth + tenancy + database ---------------------------- */

const { db } = require('../db/database');
const express = require('express');
const { generateToken, requireAuth } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const config = require('../config');

const U = { plat: 'platform_admin', wsadmin: 'user', editor: 'user', viewer: 'user', outsider: 'user', orgowner: 'user' };
for (const [k, role] of Object.entries(U)) {
  db.prepare("INSERT INTO users (id, email, password_hash, role, name) VALUES (?, ?, 'x', ?, ?)").run('u-pp-' + k, `${k}@pp.test`, role, k);
}
db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('org-pp', 'Org PP', 'u-pp-orgowner')").run();
db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES ('org-pp', 'u-pp-orgowner', 'org_owner')").run();
db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES ('ws-pp', 'org-pp', 'WS PP')").run();
for (const [u, r] of [['wsadmin', 'workspace_admin'], ['editor', 'workspace_editor'], ['viewer', 'workspace_viewer']]) {
  db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run('ws-pp', 'u-pp-' + u, r);
}
db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('org-pp-other', 'Other', 'u-pp-outsider')").run();
db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES ('ws-pp-other', 'org-pp-other', 'Other WS')").run();

const ROUTEROOT = process.env.BUNDLED_PLUGINS_DIR;
writePlugin(ROUTEROOT, 'role-pages', {
  dashboard: { pages: [
    { id: 'everyone', title: 'Everyone', icon: 'list', entry: 'public/everyone.html' },
    { id: 'editors', title: 'Editors', icon: 'wrench', entry: 'public/editors.html', minRole: 'editor' },
    { id: 'admins', title: 'Admins', icon: 'settings', entry: 'public/admins.html', minRole: 'admin' },
    { id: 'platform', title: 'Platform', icon: 'terminal', entry: 'public/platform.html', platformAdminOnly: true },
  ] },
}, { 'public/everyone.html': 'e', 'public/editors.html': 'e', 'public/admins.html': 'a', 'public/platform.html': 'p' });

const app = express();
app.use('/api/plugin-pages', requireAuth, resolveTenancy, require('../routes/plugin-pages'));
const server = app.listen(0);
after(() => {
  server.close();
  for (const d of [process.env.DATA_DIR, PLUGROOT, LOADROOT]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
});

function loadRolePages() {
  loadPlugins({ db, stateMap: enabled('role-pages') });
  assert.equal(registry.getPlugin('role-pages').loaded, true);
}
async function pagesAs(who, workspaceId = 'ws-pp') {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const row = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get('u-pp-' + who);
  const tok = generateToken({ id: row.id, email: row.email, role: row.role }, workspaceId);
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/plugin-pages`, { headers: { Authorization: `Bearer ${tok}` } });
  return { status: res.status, body: await res.json().catch(() => null), cache: res.headers.get('cache-control') };
}

test('GET /api/plugin-pages filters by role on the server', async () => {
  loadRolePages();
  const ids = async (who, ws) => { const r = await pagesAs(who, ws); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const viewer = await ids('viewer');
  assert.deepEqual(viewer.pages.map((p) => p.id), ['everyone']);
  assert.equal(viewer.role, 'viewer');
  const editor = await ids('editor');
  assert.deepEqual(editor.pages.map((p) => p.id), ['everyone', 'editors']);
  assert.equal(editor.role, 'editor');
  const wsadmin = await ids('wsadmin');
  assert.deepEqual(wsadmin.pages.map((p) => p.id), ['everyone', 'editors', 'admins']);
  assert.equal(wsadmin.role, 'admin');
  const orgowner = await ids('orgowner');
  assert.deepEqual(orgowner.pages.map((p) => p.id), ['everyone', 'editors', 'admins'], 'org owner counts as admin, not platform admin');
  const plat = await ids('plat');
  assert.deepEqual(plat.pages.map((p) => p.id), ['everyone', 'editors', 'admins', 'platform']);
  // Someone with no role in the active workspace sees nothing of it.
  const outsider = await ids('outsider', 'ws-pp');
  assert.deepEqual(outsider.pages, []);
  // Shape: the server builds the frame address and the route; no manifest internals leak.
  const p = editor.pages[1];
  assert.deepEqual(Object.keys(p).sort(), ['icon', 'id', 'plugin_id', 'plugin_name', 'route', 'title', 'url']);
  assert.equal(p.url, '/plugins/role-pages/editors.html');
  assert.equal(p.route, '#/plugins/role-pages/editors');
});

test('GET /api/plugin-pages needs a session and is not cached', async () => {
  loadRolePages();
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const anon = await fetch(`http://127.0.0.1:${server.address().port}/api/plugin-pages`);
  assert.equal(anon.status, 401);
  const r = await pagesAs('viewer');
  assert.equal(r.cache, 'no-store');
});

test('GET /api/plugin-pages 404s with plugins off (P1)', async (t) => {
  loadRolePages();
  t.after(() => { config.pluginsEnabled = true; });
  config.pluginsEnabled = false;
  const r = await pagesAs('plat');
  assert.equal(r.status, 404);
  assert.equal(r.body.pages, undefined);
});

test('the router is JWT-only with tenancy, rate-limited, read-only, and /me flags it only when on', () => {
  const surface = require('../config/api-surface');
  const entry = surface.JWT_ONLY_ROUTERS.find((r) => r.path === '/api/plugin-pages');
  assert.ok(entry && entry.tenancy, 'JWT_ONLY_ROUTERS with tenancy');
  assert.ok(!surface.PUBLIC_ROUTERS.some((r) => r.path === '/api/plugin-pages'), 'not on the token door');
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'plugin-pages.js'), 'utf8');
  assert.doesNotMatch(src, /router\.(post|put|patch|delete)\(/, 'no mutating handler, so no scale-out guard is needed');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /app\.use\('\/api\/plugin-pages', rateLimit\(60000, 120\)\)/);
  const auth = fs.readFileSync(path.join(__dirname, '..', 'routes', 'auth.js'), 'utf8');
  assert.match(auth, /\.\.\.\(config\.pluginsEnabled \? \{ plugin_pages: true \} : \{\}\)/, '/me says nothing at all when plugins are off');
});
