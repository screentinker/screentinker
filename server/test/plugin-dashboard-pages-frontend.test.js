'use strict';

/*
 * #945 plugin dashboard pages, dashboard side. The handshake helpers (frontend/js/lib/plugin-frame.js)
 * are imported as they ship; the page helper (/plugins/_sdk.js) is run in a vm with a fake window;
 * the wiring (route, sidebar group, frame) is checked from source, as the other frontend tests do.
 *
 * MUTATION CHECKS (each verified once by reverting the line and watching the named test go red):
 *   - plugin-frame.js isFrameHello: drop the `event.source !== frameWindow` line -> "the shell answers only ..."
 *   - page-sdk.js isTrusted: drop the origin check                            -> "the page helper accepts ..."
 *   - app.js: drop `&& pluginPagesEnabled(getCurrentUser())` from the route   -> "the route is registered only ..."
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const FE = path.join(__dirname, '..', '..', 'frontend');
const read = (p) => fs.readFileSync(path.join(FE, p), 'utf8');
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const loadFrame = () => import(pathToFileURL(path.join(FE, 'js', 'lib', 'plugin-frame.js')).href);

const ORIGIN = 'https://signs.example';

test('the shell answers only a hello from its own frame, on its own origin', async () => {
  const { isFrameHello, MSG_HELLO } = await loadFrame();
  const frame = { name: 'the plugin frame' };
  const other = { name: 'another frame' };
  const hello = { type: MSG_HELLO, v: 1 };
  assert.equal(isFrameHello({ origin: ORIGIN, source: frame, data: hello }, frame, ORIGIN), true);
  assert.equal(isFrameHello({ origin: 'https://evil.example', source: frame, data: hello }, frame, ORIGIN), false, 'wrong origin');
  assert.equal(isFrameHello({ origin: 'null', source: frame, data: hello }, frame, ORIGIN), false, 'opaque origin');
  assert.equal(isFrameHello({ origin: ORIGIN, source: other, data: hello }, frame, ORIGIN), false, 'wrong source');
  assert.equal(isFrameHello({ origin: ORIGIN, source: null, data: hello }, frame, ORIGIN), false, 'no source');
  assert.equal(isFrameHello({ origin: ORIGIN, source: frame, data: 'st-plugin:hello' }, frame, ORIGIN), false, 'not an object');
  assert.equal(isFrameHello({ origin: ORIGIN, source: frame, data: { type: 'other' } }, frame, ORIGIN), false, 'wrong type');
  assert.equal(isFrameHello({ origin: ORIGIN, source: frame, data: hello }, null, ORIGIN), false, 'no frame yet');
});

test('the context is exactly four fields and never a token', async () => {
  const { buildContext, contextMessage, MSG_CONTEXT } = await loadFrame();
  const ctx = buildContext({ workspaceId: 'ws-1', role: 'editor', theme: 'light', locale: 'de', token: 'SECRET', user: { email: 'a@b' } });
  assert.deepEqual(ctx, { workspace_id: 'ws-1', role: 'editor', theme: 'light', locale: 'de' });
  assert.deepEqual(buildContext({ role: 'platform_admin' }), { workspace_id: null, role: null, theme: 'graphite', locale: 'en' });
  const msg = contextMessage(ctx);
  assert.deepEqual(msg, { type: MSG_CONTEXT, v: 1, context: ctx });
  assert.doesNotMatch(JSON.stringify(msg), /token|SECRET|email|Bearer/i);
  // And the view builds it from these four values only.
  const view = strip(read('js/views/plugin-page.js'));
  assert.match(view, /buildContext\(\{ workspaceId: u && u\.current_workspace_id, role, theme: themeId\(\), locale: getLanguage\(\) \}\)/);
  assert.doesNotMatch(view, /localStorage\.getItem\('token'\)|getAuthHeaders/, 'the view never reads the token');
  assert.match(view, /w\.postMessage\(contextMessage\(context\), origin\)/, 'posted to our own origin only');
});

test('the frame address is re-checked on the dashboard side', async () => {
  const { framePath, parsePluginRoute } = await loadFrame();
  assert.equal(framePath('/plugins/tools/tools.html', 'tools'), 'tools.html');
  assert.equal(framePath('/plugins/tools/sub/a.html', 'tools'), 'sub/a.html');
  assert.equal(framePath('/plugins/tools/a.htm', 'tools'), null, '.html only, as the server validates');
  for (const bad of ['/plugins/other/tools.html', '/plugins/tools/../x.html', '/plugins/tools/./x.html', 'https://evil.example/plugins/tools/x.html',
    '//evil.example/plugins/tools/x.html', 'javascript:alert(1)', '/plugins/tools/x.js', '/plugins/tools/x.html?y', '/plugins/tools/', '/api/plugins/tools/x.html', 5]) {
    assert.equal(framePath(bad, 'tools'), null, String(bad));
  }
  assert.equal(framePath('/plugins/tools/tools.html', '../x'), null);
  assert.deepEqual(parsePluginRoute('#/plugins/tools/main'), { pluginId: 'tools', pageId: 'main' });
  assert.deepEqual(parsePluginRoute('#/plugins/tools/main/'), { pluginId: 'tools', pageId: 'main' });
  for (const bad of ['#/plugins/tools', '#/plugins/Tools/main', '#/plugins/tools/main/x', '#/plugins/../main', '#/plugins/tools/<img>', '#/settings']) {
    assert.equal(parsePluginRoute(bad), null, bad);
  }
});

/* --- the page helper served at /plugins/_sdk.js, run in a vm ------------------------------------ */

function runSdk({ framed = true } = {}) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'plugins', 'browser', 'page-sdk.js'), 'utf8');
  const posted = [];
  const listeners = {};
  const attrs = {};
  const appended = [];
  const parent = { postMessage: (msg, target) => posted.push({ msg, target }) };
  const documentElement = {
    setAttribute: (k, v) => { attrs[k] = v; },
    removeAttribute: (k) => { delete attrs[k]; },
  };
  const document = {
    documentElement,
    head: { appendChild: (el) => appended.push(el) },
    querySelector: () => (appended.length ? appended[0] : null),
    createElement: () => ({ setAttribute(k, v) { this[k] = v; } }),
  };
  const win = {
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    localStorage: { getItem: (k) => (k === 'token' ? 'jwt-abc' : null) },
    fetch: (...a) => Promise.resolve(a),
    console,
  };
  win.parent = framed ? parent : win;
  win.window = win;
  const ctx = vm.createContext({ window: win, document, Headers: globalThis.Headers, URL: globalThis.URL, Promise, Object, console });
  vm.runInContext(src, ctx);
  return { win, posted, attrs, appended, parent, fire: (event) => listeners.message(event) };
}

test('the page helper says hello to its parent on its own origin, with no token', () => {
  const { posted } = runSdk();
  assert.equal(posted.length, 1);
  // The message object was made in the vm's realm: compare it through JSON.
  assert.deepEqual(JSON.parse(JSON.stringify(posted[0])), { msg: { type: 'st-plugin:hello', v: 1 }, target: ORIGIN });
  const unframed = runSdk({ framed: false });
  assert.equal(unframed.posted.length, 0, 'not framed: nobody to greet');
});

test('the page helper accepts context only from window.parent on its own origin', () => {
  const s = runSdk();
  const seen = [];
  s.win.ScreenTinker.onContext((c) => seen.push(c));
  const good = { type: 'st-plugin:context', v: 1, context: { workspace_id: 'ws-1', role: 'editor', theme: 'light', locale: 'fr', token: 'x' } };
  s.fire({ origin: 'https://evil.example', source: s.parent, data: good });
  s.fire({ origin: ORIGIN, source: { postMessage() {} }, data: good });
  s.fire({ origin: ORIGIN, source: s.parent, data: { type: 'other', context: {} } });
  assert.equal(seen.length, 0, 'wrong origin, wrong source and wrong type are all ignored');
  s.fire({ origin: ORIGIN, source: s.parent, data: good });
  assert.equal(seen.length, 1);
  assert.deepEqual({ ...seen[0] }, { workspace_id: 'ws-1', role: 'editor', theme: 'light', locale: 'fr' }, 'unknown fields dropped');
  assert.equal(s.attrs['data-theme'], 'light');
  assert.equal(s.attrs.lang, 'fr');
  assert.equal(s.appended[0].href, '/css/variables.css', 'the dashboard theme tokens, not a copy');
  // Values outside the documented set are not passed on.
  s.fire({ origin: ORIGIN, source: s.parent, data: { type: 'st-plugin:context', context: { role: 'platform_admin', theme: '"><script>', locale: '<x>' } } });
  assert.deepEqual({ ...seen[1] }, { workspace_id: null, role: null, theme: 'graphite', locale: 'en' });
  assert.equal(s.attrs['data-theme'], undefined, 'graphite is the default: no attribute');
});

test('ScreenTinker.api reaches only /api/plugins/ and carries the session itself', async () => {
  const s = runSdk();
  await assert.rejects(() => s.win.ScreenTinker.api('/api/admin/users'), /only reaches/);
  await assert.rejects(() => s.win.ScreenTinker.api('/api/plugins/x/../../admin'), /only reaches/);
  await assert.rejects(() => s.win.ScreenTinker.api('https://evil.example/api/plugins/x'), /only reaches/);
  // Encoded dot-segments resolve OUT of /api/plugins/ (new URL('/api/plugins/%2e%2e/auth/me') is
  // /api/auth/me), so they must never get the session; nor encoded slashes or backslashes.
  for (const bad of ['/api/plugins/%2e%2e/auth/me', '/api/plugins/x/%2e%2e/%2e%2e/admin/users', '/api/plugins/x/%2E%2E/%2E%2E/admin',
    '/api/plugins/.%2e/auth/me', '/api/plugins/x%2f..%2f..%2fadmin', '/api/plugins/x%5c..%5cadmin', '/api/plugins/x\\..\\..\\admin',
    '/api/plugins/x/../../admin', 5, null]) {
    await assert.rejects(() => s.win.ScreenTinker.api(bad), /only reaches/, String(bad));
  }
  const [q] = await s.win.ScreenTinker.api('/api/plugins/tools/items?x=1');
  assert.equal(q, '/api/plugins/tools/items?x=1');
  const [url, opts] = await s.win.ScreenTinker.api('/api/plugins/tools/items');
  assert.equal(url, '/api/plugins/tools/items');
  assert.equal(opts.headers.get('Authorization'), 'Bearer jwt-abc');
});

/* --- wiring, from source ------------------------------------------------------------------------ */

test('the route is registered only when /me says plugins are on, and renders the plugin page view', () => {
  const app = read('js/app.js');
  assert.match(app, /import \* as pluginPage from '\.\/views\/plugin-page\.js';/);
  assert.match(app, /\} else if \(hash\.startsWith\('#\/plugins\/'\) && pluginPagesEnabled\(getCurrentUser\(\)\) && !selectedRemoteOrg\(\)\) \{[\s\S]{0,300}?currentView = pluginPage;\s*pluginPage\.render\(app, hash\);/);
  assert.match(app, /syncPluginNav\(user\);/, 'the sidebar group is synced with the user');
  assert.match(app, /link\.dataset\.view === 'plugin:' \+ hash\.slice\(10\)/, 'the active link');
  const nav = read('js/components/plugin-nav.js');
  assert.match(nav, /export function pluginPagesEnabled\(user\) \{\s*return !!user && user\.plugin_pages === true;/);
});

test('the view renders the page in a same-origin frame with no sandbox, listening before it loads', () => {
  const view = strip(read('js/views/plugin-page.js'));
  assert.match(view, /document\.createElement\('iframe'\)/);
  assert.match(view, /const rel = page \? framePath\(page\.url, target\.pluginId\) : null;/);
  assert.match(view, /frame\.src = `\/plugins\/\$\{target\.pluginId\}\/\$\{rel\}`;/, 'rebuilt from a fixed prefix');
  assert.doesNotMatch(view, /sandbox/, 'no sandbox attribute: docs/plugins.md explains why');
  assert.ok(view.indexOf("window.addEventListener('message', onMessage)") < view.indexOf('frame.src = `/plugins/'), 'listen first');
  assert.match(view, /isFrameHello\(event, frame\.contentWindow, origin\)/);
  assert.match(view, /window\.removeEventListener\('message', onMessage\)/, 'cleanup removes the listener');
  assert.doesNotMatch(view, /innerHTML/, 'plugin text is never markup');
  assert.match(view, /h1\.textContent = page\.title;/);
  // A stale render (A -> home -> A before the first list arrived) bails after its await.
  assert.match(view, /const gen = \+\+generation;[\s\S]{0,200}await getPluginPages\(\);\s*if \(gen !== generation \|\| window\.location\.hash !== hash\) return;/);
  assert.match(view, /export function cleanup\(\) \{\s*generation\+\+;/, 'leaving the view makes an in-flight render stale');
  // A /me refresh asks the server again, so a role change reaches the frame without a reload.
  assert.match(view, /window\.addEventListener\('user-refreshed', onUserRefreshed\)/);
  assert.match(view, /getPluginPages\(true\)\.then\(\(fresh\) => \{[\s\S]{0,400}role = fresh\.role;\s*send\(\);/);
  assert.match(view, /window\.removeEventListener\('user-refreshed', onUserRefreshed\)/);
  assert.match(view, /frame\.title = page\.title;/);
});

test('the sidebar group is absent from the page until plugins are on, and plugin text is text', async () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /data-group="plugins"/, 'no Plugins group in the static page (P1)');
  assert.doesNotMatch(html, /#\/plugins\//);
  const nav = strip(read('js/components/plugin-nav.js'));
  assert.doesNotMatch(nav, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(nav, /span\.textContent = p\.title;/);
  assert.match(nav, /if \(!pluginPagesEnabled\(user\) \|\| selectedRemoteOrg\(\)\) \{ if \(existing\) existing\.remove\(\); return; \}/,
    'with plugins off: the group is removed and the list is never asked');
  assert.ok(nav.indexOf('pluginPagesEnabled(user)') < nav.indexOf('await getPluginPages()'));
  // The icon set matches the server's validated names exactly, so every name the server accepts draws.
  const { PAGE_ICONS } = require('../lib/plugins/dashboard-pages');
  const block = read('js/components/plugin-nav.js').match(/export const PLUGIN_ICONS = \{([\s\S]*?)\n\};/)[1];
  const names = [...block.matchAll(/^\s{2}([a-z]+):/gm)].map((m) => m[1]);
  assert.deepEqual(names.sort(), [...PAGE_ICONS].sort());
  // Nav groups pick up a group added after boot.
  const groups = read('js/components/nav-groups.js');
  assert.match(groups, /groups = \[\.\.\.root\.querySelectorAll\('\.nav-links \.nav-group'\)\];\s*groups\.forEach\(bindToggle\);/);
});

test('English strings exist for every key the feature uses', () => {
  const EN = read('js/i18n/en.js');
  for (const k of ['nav.group.plugins', 'plugins.page.from', 'plugins.page.unavailable', 'plugins.page.unavailable_hint']) {
    assert.match(EN, new RegExp(`'${k.replace(/\./g, '\\.')}':`), k);
  }
});
