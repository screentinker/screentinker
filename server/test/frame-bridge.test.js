'use strict';

/*
 * The frame bridge (lib/frame-bridge.js): a widget frame's reads of public paths, filled in by the
 * page around it in a preview behind a login proxy. Here: the frame's script against simulated
 * fetch / XMLHttpRequest / parents, the page halves (player, dashboard) and where it is injected.
 * The real thing in Chrome behind a proxy: test/preview-login-proxy-e2e.test.js.
 *
 * The rule these tests keep above all: a paired screen is not changed. A request that succeeds is
 * never touched, and with a parent that does not help, a failure reaches the widget exactly as it
 * happened.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const FB = require('../lib/frame-bridge');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const BODY = FB.SCRIPT.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
const BASE = 'https://sig.example/api/widgets/w1/render';

/* ------------------------------------------------------------------ a simulated frame ---------- */

/* An XMLHttpRequest with browser event semantics: on* handlers are listeners registered when first set. */
function makeXhr(network) {
  return class FakeXHR extends EventTarget {
    constructor() { super(); this.readyState = 0; this.status = 0; this.responseText = ''; this.responseType = ''; this._h = {}; }
    open(m, u) { this.method = m; this.url = u; this.readyState = 1; }
    send() {
      const r = network(this.method, this.url);
      setTimeout(() => {
        this.readyState = 4; this.status = r.status; this.responseText = r.body || '';
        this.dispatchEvent(new Event('readystatechange'));
        for (const t of r.status === 0 ? ['error', 'loadend'] : ['load', 'loadend']) this.dispatchEvent(new Event(t));
      }, 1);
    }
    abort() {}
  };
}
function withHandlers(Cls) {
  for (const t of ['readystatechange', 'load', 'error', 'timeout', 'abort', 'loadend']) {
    Object.defineProperty(Cls.prototype, 'on' + t, {
      get() { return this._h[t] ? this._h[t].fn : null; },
      set(fn) {
        if (!this._h[t]) { const slot = { fn }; this._h[t] = slot; this.addEventListener(t, (e) => slot.fn && slot.fn.call(this, e)); }
        else this._h[t].fn = fn;
      },
    });
  }
  return Cls;
}

/*
 * Run the bridge in a fake frame. `parent`: 'none' (top-level), 'silent' (never answers), 'no', 'yes'.
 * `network(method, url)` answers the frame's own requests: { status, body } (status 0 = refused).
 * `page(path)` is what a helping parent fetches: { status, body, ctype } or null.
 */
function frame({ parent = 'yes', network, page = () => null, children = [] }) {
  const listeners = { message: [] };
  const posted = [];
  const timers = [];
  const win = {};
  const docListeners = [];
  const realFetch = async (url, init) => {
    const r = network((init && init.method) || 'GET', String(url));
    if (r.status === 0) throw new TypeError('Failed to fetch');
    return new Response(r.body || '', { status: r.status, headers: { 'Content-Type': r.ctype || 'application/json' } });
  };
  const XHR = withHandlers(makeXhr(network));
  Object.assign(win, {
    postMessage() {},
    addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
    fetch: realFetch, Promise, Response, XMLHttpRequest: XHR, URL,
  });
  const deliver = (data) => setTimeout(() => listeners.message.forEach((fn) => fn({ data, source: win.parent })), 0);
  if (parent === 'none') win.parent = win;
  else {
    win.parent = {
      postMessage: (m) => {
        posted.push(m);
        if (parent === 'silent') return;
        if (m.op === 'hello') deliver({ type: 'st-frame-bridge', op: 'ready', ok: parent === 'yes' });
        if (m.op === 'get' && parent === 'yes') {
          const r = page(m.path);
          deliver(r ? { type: 'st-frame-bridge', op: 'reply', id: m.id, ok: true, status: r.status || 200, ctype: r.ctype || 'application/json', body: new Blob([r.body || '']) }
            : { type: 'st-frame-bridge', op: 'reply', id: m.id, ok: false });
        }
      },
    };
  }
  const anchor = { _h: '', set href(v) { this._h = new URL(v, BASE).href; }, get href() { return this._h; },
    get protocol() { return new URL(this._h).protocol; }, get host() { return new URL(this._h).host; } };
  // The page's own iframes: { win, marked } (marked = the data-st-bridge attribute the page sets).
  const iframes = children.map((c) => ({ contentWindow: c.win, hasAttribute: (n) => !!c.marked && n === 'data-st-bridge' }));
  const document = {
    getElementsByTagName: (t) => (t === 'iframe' ? iframes : []),
    createElement: () => Object.create(anchor),
    addEventListener: (t, fn, cap) => docListeners.push({ t, fn, cap }),
    createEvent: () => new Event('x'),
  };
  class FR { addEventListener() {} readAsText(b) { b.text().then((t) => { this.result = t; this.onload(); }); } readAsArrayBuffer(b) { b.arrayBuffer().then((t) => { this.result = t; this.onload(); }); } readAsDataURL(b) { b.arrayBuffer().then((t) => { this.result = 'data:;base64,' + Buffer.from(t).toString('base64'); this.onload(); }); } }
  const ctx = { window: win, document, setTimeout: (f, ms) => { timers.push(ms); return setTimeout(f, Math.min(ms, 30)); }, Event, FileReader: FR, URL, Object, JSON, String, RegExp, Blob };
  vm.runInNewContext(BODY, ctx);
  const fromChild = (child, data) => listeners.message.forEach((fn) => fn({ data, source: child }));
  return { win, posted, docListeners, realFetch, XHR, timers, fromChild };
}
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const DATA = '/api/widgets/b1/data.json';

/* ------------------------------------------------------------------ the frame's script ---------- */

test('the frame script parses and is ES5 (old Tizen and webOS render these pages)', () => {
  assert.doesNotThrow(() => new vm.Script(BODY));
  assert.ok(!/=>|\blet\b|\bconst\b|`|\bclass\b/.test(BODY), 'no arrows, let/const, template literals or classes');
  assert.ok(!FB.SCRIPT.slice(1).includes('<script'), 'one script element');
});

test('top-level (Android, the native player): nothing is replaced, nothing is asked', () => {
  const f = frame({ parent: 'none', network: () => ({ status: 200, body: '{}' }) });
  assert.equal(f.win.fetch, f.realFetch);
  assert.equal(f.win.XMLHttpRequest, f.XHR);
  assert.equal(f.docListeners.length, 0);
});

test('a paired screen (the parent says no): a failed fetch rejects with its own error, a good one is untouched', async () => {
  let n = 0;
  const f = frame({ parent: 'no', network: (m, u) => { n++; return u.includes('fail') ? { status: 0 } : { status: 200, body: '{"ok":1}' }; } });
  await tick();
  const ok = await f.win.fetch('data.json');
  assert.equal(await ok.text(), '{"ok":1}');
  await assert.rejects(f.win.fetch('/api/widgets/fail1/data.json'), /Failed to fetch/);
  assert.equal(f.posted.filter((m) => m.op === 'get').length, 0, 'never asks the page');
  assert.equal(n, 2);
});

test('a parent that never answers (an old player, a panel app page): stands down after HELLO_MS', async () => {
  const f = frame({ parent: 'silent', network: () => ({ status: 0 }) });
  assert.ok(f.timers.includes(FB.HELLO_MS));
  await assert.rejects(f.win.fetch(DATA), /Failed to fetch/);
  assert.deepEqual(f.posted.map((m) => m.op), ['hello'], 'asked once, then nothing');
});

test('XHR with a parent that does not help: the failure replays exactly (readyState 4, status 0, then onerror, once)', async () => {
  const f = frame({ parent: 'no', network: () => ({ status: 0 }) });
  const seen = [];
  const x = new f.win.XMLHttpRequest();
  x.open('GET', DATA, true);
  x.onreadystatechange = () => { if (x.readyState === 4) seen.push('rs4:' + x.status); };
  x.onload = () => seen.push('load');
  x.onerror = () => seen.push('error');
  x.send();
  await tick(120);
  assert.deepEqual(seen, ['rs4:0', 'error']);
});

test('in a preview (the parent helps): a refused fetch gets the page\'s answer, a good one is untouched', async () => {
  const asked = [];
  const f = frame({ parent: 'yes', network: (m, u) => (u.includes('/news-feeds/') ? { status: 200, body: '{"own":1}' } : { status: 0 }),
    page: (p) => { asked.push(p); return { body: '{"categories":[1,2]}' }; } });
  await tick();
  const r = await f.win.fetch('data.json');
  assert.deepEqual(await r.json(), { categories: [1, 2] });
  assert.deepEqual(asked, ['/api/widgets/w1/data.json'], 'resolved against the frame\'s own URL, sent as a path');
  const own = await f.win.fetch('/api/news-feeds/items?m=feed&u=x&s=y');
  assert.deepEqual(await own.json(), { own: 1 }, 'a request that worked is never sent to the page');
  assert.equal(asked.length, 1);
});

test('in a preview, the proxy\'s 401/403 counts as turned away too', async () => {
  const f = frame({ parent: 'yes', network: () => ({ status: 401, body: 'login' }), page: () => ({ body: '{"x":1}' }) });
  await tick();
  assert.deepEqual(await (await f.win.fetch(DATA)).json(), { x: 1 });
});

test('in a preview, XHR delivers the page\'s answer through the widget\'s own handlers', async () => {
  const f = frame({ parent: 'yes', network: () => ({ status: 0 }), page: () => ({ body: '{"items":[{"title":"A"}]}' }) });
  await tick();
  const seen = [];
  const x = new f.win.XMLHttpRequest();
  x.open('GET', '/api/news-feeds/items?m=feed&u=https%3A%2F%2Ffeed&s=abc', true);
  x.onreadystatechange = () => { if (x.readyState === 4) seen.push('rs4:' + x.status); };
  x.onload = () => seen.push('load:' + JSON.parse(x.responseText).items[0].title);
  x.onerror = () => seen.push('error');
  x.send();
  await tick(150);
  assert.deepEqual(seen, ['rs4:200', 'load:A'], 'the widget never saw the failure');
});

test('in a preview, a page that cannot help either: the XHR failure is replayed unchanged', async () => {
  const f = frame({ parent: 'yes', network: () => ({ status: 0 }), page: () => null });
  await tick();
  const seen = [];
  const x = new f.win.XMLHttpRequest();
  x.open('GET', DATA, true);
  x.onreadystatechange = () => { if (x.readyState === 4) seen.push('rs4:' + x.status); };
  x.onerror = () => seen.push('error');
  x.onloadend = () => seen.push('loadend');
  x.send();
  await tick(150);
  assert.deepEqual(seen, ['rs4:0', 'error', 'loadend']);
});

test('never a POST, never a path off the list, never another host', async () => {
  const f = frame({ parent: 'yes', network: () => ({ status: 0 }), page: () => ({ body: 'x' }) });
  await tick();
  await assert.rejects(f.win.fetch(DATA, { method: 'POST' }));
  await assert.rejects(f.win.fetch('/api/widgets/w1/telemetry'));
  await assert.rejects(f.win.fetch('/api/me'));
  await assert.rejects(f.win.fetch('https://evil.example/api/widgets/w1/data.json'));
  await assert.rejects(f.win.fetch('/uploads/content/../../api/me'));
  assert.equal(f.posted.filter((m) => m.op === 'get').length, 0);
});

/* ------------------------------------------------------------------ the rules and placement ---- */

test('the path rules: what a screen reads anonymously, nothing else', () => {
  const ok = ['/uploads/content/a.png', '/uploads/content/a.mp4?rev=12', '/fonts/inter.woff2',
    '/api/news-feeds/items?m=feed&u=https%3A%2F%2Fx&s=abc_-', '/api/news-feeds/image?u=https%3A%2F%2Fx%2Fa.jpg&s=z',
    '/api/widgets/b1/data.json', '/api/widgets/b1/queue.json?since=3', '/api/widgets/b1/curbside.json', '/api/widgets/b1/social.json',
    '/api/widgets/b1/bi-image.png?t=1', '/api/templates/asset/' + 'a'.repeat(64) + '/models/x.glb'];
  for (const p of ok) assert.ok(FB.isBridgePath(p), p);
  const bad = ['/api/me', '/api/widgets/b1/render', '/api/widgets/b1/telemetry', '/api/widgets/b1/bi-token',
    '/api/widgets', '/api/content/x/bundle', '/uploads/content/a.png?x=1', '/uploads/content/../x', '/fonts/a?b',
    '/api/templates/asset/abc/x', '//evil/uploads/content/a', 'https://evil/uploads/content/a', '/api/news-feeds/items?u=<x>', ''];
  for (const p of bad) assert.ok(!FB.isBridgePath(p), p);
});

test('the player and the dashboard check the same list as the server', async () => {
  const p = read('player/index.html');
  const src = p.slice(p.indexOf('var FRAME_BRIDGE_RULES = [') + 'var FRAME_BRIDGE_RULES = '.length, p.indexOf('];', p.indexOf('var FRAME_BRIDGE_RULES')) + 1);
  const player = vm.runInNewContext(src);
  const dash = (await import(pathToFileURL(path.join(ROOT, '..', 'frontend', 'js', 'components', 'frame-asset-bridge.js')).href)).FRAME_BRIDGE_RULES;
  const want = FB.RULES.map((r) => r.source);
  assert.deepEqual(Array.from(player, (r) => r.source), want, 'player/index.html');
  assert.deepEqual(dash.map((r) => r.source), want, 'frontend frame-asset-bridge.js');
});

test('inject: after the charset declaration, once, and never into a page that runs no script', () => {
  const page = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>x</title></head><body></body></html>';
  const out = FB.inject(page);
  assert.ok(out.indexOf('<meta charset="utf-8">') < out.indexOf('data-st-frame-bridge'), 'the charset stays in the first 1024 bytes');
  assert.equal(FB.inject(out), out, 'idempotent');
  assert.ok(FB.inject('<html><body>x</body></html>').indexOf('data-st-frame-bridge') > 0);
  // A text widget's page: the markup's own frame already has it (escaped, in srcdoc); the page still gets one.
  const text = '<!DOCTYPE html><html><head></head><body><iframe srcdoc="&lt;script data-st-frame-bridge&gt;"></iframe></body></html>';
  assert.ok(FB.inject(text).indexOf('<script data-st-frame-bridge>') > 0);
  assert.ok(FB.allowsInlineScript('sandbox allow-scripts'));
  assert.ok(FB.allowsInlineScript("default-src 'none'; script-src 'unsafe-inline'"));
  assert.ok(!FB.allowsInlineScript("default-src 'none'; style-src 'unsafe-inline'"), 'no script-src: default-src none rules');
  assert.ok(!FB.allowsInlineScript("script-src 'none'"));
  assert.ok(FB.allowsInlineScript(undefined));
});

test('inject: where it lands on odd pages, and linear time on hostile ones (no regex over author HTML)', () => {
  const where = (page) => { const out = FB.inject(page); const i = out.indexOf(FB.SCRIPT); return out.slice(0, i) + '|' + out.slice(i + FB.SCRIPT.length); };
  assert.equal(where('<HTML lang=de><HEAD><META CharSet="utf-8"></HEAD>'), '<HTML lang=de><HEAD><META CharSet="utf-8">|</HEAD>');
  assert.equal(where('<html><header>x</header><head>y'), '<html><header>x</header><head>|y', '<header> is not <head>');
  assert.equal(where('<metadata charset><html>x'), '<metadata charset><html>|x', '<metadata> is not <meta>');
  assert.equal(where('<meta name=a><meta\ncharset=utf-8><p>'), '<meta name=a><meta\ncharset=utf-8>|<p>');
  assert.equal(where('x'.repeat(1100) + '<meta charset=utf-8><head>z'), 'x'.repeat(1100) + '<meta charset=utf-8><head>|z', 'a charset past 1024 bytes: after <head>');
  assert.equal(where('  <!doctype html>\n<p>'), '  <!doctype html>|\n<p>');
  assert.equal(where('<p>plain'), '|<p>plain');
  for (const hostile of ['<meta '.repeat(200000), '<meta charset'.repeat(100000), '<head '.repeat(200000), '<html '.repeat(200000)]) {
    const t = process.hrtime.bigint();
    FB.inject(hostile);
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    assert.ok(ms < 1000, `${hostile.slice(0, 12)}... x${hostile.length} took ${ms} ms`);
  }
});

test('⚠️ a code template keeps its st-values marker in the first 8 KB (Android, native find held pages by it)', () => {
  const r = read('lib/templates/render.js');
  const prelude = r.slice(r.indexOf('const prelude ='), r.indexOf('const doc = prelude + html;'));
  assert.ok(prelude.indexOf('st-values') < prelude.indexOf("require('../frame-bridge').SCRIPT"), 'the bridge comes after the marker');
  assert.ok(FB.SCRIPT.length > 4096, 'and it would matter: the script is several KB');
});

test('the render route injects it for widgets, not for slides, cloud documents or the SSSP compat page', () => {
  const w = read('routes/widgets.js');
  const hook = w.slice(w.indexOf("if (widget.widget_type !== 'slide' && req.query.compat !== 'sssp1228')"));
  assert.ok(hook.length > 0);
  assert.match(hook.slice(0, 900), /allowsInlineScript\(res\.getHeader\('Content-Security-Policy'\)\)/);
  assert.match(hook.slice(0, 900), /!\/data-st-cid=\/\.test\(body\)/, 'a slide-kind template has its own media channel');
  assert.match(read('routes/kiosk.js'), /res\.send\(require\('\.\.\/lib\/frame-bridge'\)\.inject\(html\)\)/);
});

/* ------------------------------------------------------------------ the page halves ---------- */

test('player: says yes only in a dashboard preview (never a paired screen, never a /view link), and checks its list', () => {
  const p = read('player/index.html');
  assert.match(p, /function previewSession\(\) \{ return PREVIEW_MODE && !VIEWER_MODE; \}/);
  const h = p.slice(p.indexOf("if (!d || d.type !== 'st-frame-bridge' || !ev.source) return;"), p.indexOf('async function answerFrameBridge('));
  assert.match(h, /f\.contentWindow === ev\.source/, 'only a frame this page mounted');
  assert.match(h, /op: 'ready', ok: previewSession\(\)/, 'a paired screen answers no at once');
  assert.match(h, /d\.op === 'get' && previewSession\(\)/);
  const a = p.slice(p.indexOf('async function answerFrameBridge('), p.indexOf('async function answerFrameBridge(') + 1400);
  assert.match(a, /frameBridgePath\(d\.path\)/);
  assert.match(a, /credentials: 'same-origin', redirect: 'error'/);
  assert.ok(!/Authorization|getItem\('token'\)/.test(a), 'never the dashboard token');
});

test('dashboard: answers its own frames, from the list only, without the token', async () => {
  const { answerFrameAssetRequest } = await import(pathToFileURL(path.join(ROOT, '..', 'frontend', 'js', 'components', 'frame-asset-bridge.js')).href);
  const calls = [];
  const fetchFn = async (url, opts) => { calls.push({ url, opts }); return new Response('{"categories":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } }); };
  const replies = [];
  const frameWin = { postMessage: (m) => replies.push(m) };
  const isOurFrame = (w) => w === frameWin;
  await answerFrameAssetRequest({ source: frameWin, data: { type: 'st-frame-bridge', op: 'hello' } }, { fetchFn, isOurFrame });
  assert.deepEqual(replies[0], { type: 'st-frame-bridge', op: 'ready', ok: true });
  await answerFrameAssetRequest({ source: frameWin, data: { type: 'st-frame-bridge', op: 'get', id: 1, path: DATA } }, { fetchFn, isOurFrame });
  assert.equal(replies[1].ok, true);
  assert.equal(replies[1].id, 1);
  assert.equal(await replies[1].body.text(), '{"categories":[]}');
  assert.deepEqual(calls[0].opts, { credentials: 'same-origin', redirect: 'error' }, 'no Authorization header, ever');
  await answerFrameAssetRequest({ source: frameWin, data: { type: 'st-frame-bridge', op: 'get', id: 2, path: '/api/me' } }, { fetchFn, isOurFrame });
  assert.equal(replies[2].ok, false);
  assert.equal(calls.length, 1, 'an off-list path is never fetched');
  await answerFrameAssetRequest({ source: { postMessage: () => replies.push('stranger') }, data: { type: 'st-frame-bridge', op: 'hello' } }, { fetchFn, isOurFrame });
  assert.equal(replies.length, 3, 'a window it did not mount gets nothing');
});

/* ------------------------------------------------------------------ review of #1067 ------------ */

// Encoded dot segments: the URL parser turns %2e%2e into .. when the request is built.
const HASH = 'a'.repeat(64);
const TRAVERSAL = [
  '/uploads/content/%2e%2e/%2e%2e/api/auth/me',
  '/uploads/content/%2E%2e/%2e%2E/api/auth/me?rev=1',
  '/uploads/content/.%2e/.%2E/api/auth/me',
  '/uploads/content/%2e./%2e./api/auth/me',
  '/uploads/content/%2e%2e%2f%2e%2e%2fapi/auth/me',
  '/uploads/content/a%5c..%5capi',
  '/uploads/content/..%2fapi',
  '/fonts/%2E%2e/api/auth/me',
  '/fonts/%2e%2e/%2e%2e/api/auth/me',
  `/api/templates/asset/${HASH}/%2e%2e/%2e%2e/%2e%2e/%2e%2e/api/auth/me`,
  '/uploads/content/../../api/auth/me',
];
// Still fine: a name the parser percent-encodes, and an encoded space.
const STILL_OK_MEDIA = ['/uploads/content/caf%C3%A9.png', '/uploads/content/a%20b.png', '/uploads/content/café.png', '/uploads/content/a.png?rev=3'];
const STILL_OK_FONTS = ['/fonts/inter.woff2', '/fonts/caf%C3%A9.woff2'];

/* The player's own copies, run as they are written in player/index.html. */
function playerPathFns() {
  const p = read('player/index.html');
  const cut = (from, to) => { const i = p.indexOf(from); const j = p.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return p.slice(i, j); };
  const src = [
    cut('function bridgeSamePath(p) {', 'var slideMediaFetched'),
    cut('var FRAME_BRIDGE_RULES = [', '/*\n     * Only a frame this page mounted'),
    cut('function slideFontPath(p) {', 'window.addEventListener'),
  ].join('\n').replace(/\r\n/g, '\n');
  const ctx = { location: { origin: 'https://sig.example', href: 'https://sig.example/player?preview=1' }, URL, decodeURI };
  vm.runInNewContext(src + '\nthis.fns = { bridgeSamePath, slideMediaPath, frameBridgePath, slideFontPath };', ctx);
  return ctx.fns;
}

test('encoded dot segments never pass: the server, the player and the dashboard copies', async () => {
  const dash = await import(pathToFileURL(path.join(ROOT, '..', 'frontend', 'js', 'components', 'frame-asset-bridge.js')).href);
  const pl = playerPathFns();
  for (const p of TRAVERSAL) {
    assert.equal(FB.isBridgePath(p), false, 'server ' + p);
    assert.equal(dash.frameBridgePath(p), null, 'dashboard bridge ' + p);
    assert.equal(dash.mediaPath(p), null, 'dashboard media ' + p);
    assert.equal(dash.fontPath(p), null, 'dashboard font ' + p);
    assert.equal(pl.frameBridgePath(p), null, 'player bridge ' + p);
    assert.equal(pl.slideMediaPath(p), null, 'player media ' + p);
    assert.equal(pl.slideFontPath(p), null, 'player font ' + p);
  }
  for (const p of STILL_OK_MEDIA) {
    assert.ok(FB.isBridgePath(p), 'server ' + p);
    assert.equal(dash.frameBridgePath(p), p, 'dashboard bridge ' + p);
    assert.equal(dash.mediaPath(p), p, 'dashboard media ' + p);
    assert.equal(pl.frameBridgePath(p), p, 'player bridge ' + p);
    assert.equal(pl.slideMediaPath(p), p, 'player media ' + p);
  }
  for (const p of STILL_OK_FONTS) {
    assert.equal(dash.fontPath(p), p, 'dashboard font ' + p);
    assert.equal(pl.slideFontPath(p), p, 'player font ' + p);
  }
  // The news and board polls keep their encoded query strings.
  for (const p of ['/api/news-feeds/items?m=feed&u=https%3A%2F%2Fx&s=abc_-', '/api/widgets/b1/queue.json?since=3']) {
    assert.ok(FB.isBridgePath(p), p);
    assert.equal(dash.frameBridgePath(p), p, p);
    assert.equal(pl.frameBridgePath(p), p, p);
  }
});

test('the frame script refuses encoded traversal, and relays only for a frame the page marked', async () => {
  const marked = { postMessage: (m) => got.marked.push(m) };
  const stranger = { postMessage: (m) => got.stranger.push(m) };
  const got = { marked: [], stranger: [] };
  const f = frame({ parent: 'yes', network: () => ({ status: 0 }), page: () => ({ body: 'x' }),
    children: [{ win: marked, marked: true }, { win: stranger, marked: false }] });
  await tick();
  // A site the page embeds (no data-st-bridge) is not answered at all.
  f.fromChild(stranger, { type: 'st-frame-bridge', op: 'hello' });
  f.fromChild(stranger, { type: 'st-frame-bridge', op: 'get', id: 1, path: DATA });
  await tick();
  assert.deepEqual(got.stranger, []);
  // The marked frame is relayed, but never with an encoded dot segment.
  f.fromChild(marked, { type: 'st-frame-bridge', op: 'hello' });
  for (let i = 0; i < TRAVERSAL.length; i++) f.fromChild(marked, { type: 'st-frame-bridge', op: 'get', id: 10 + i, path: TRAVERSAL[i] });
  await tick();
  assert.equal(f.posted.filter((m) => m.op === 'get').length, 0, 'nothing encoded reaches the page');
  assert.deepEqual(JSON.parse(JSON.stringify(got.marked[0])), { type: 'st-frame-bridge', op: 'ready', ok: true });
  assert.equal(got.marked.filter((m) => m.op === 'reply' && m.ok === false).length, TRAVERSAL.length);
  f.fromChild(marked, { type: 'st-frame-bridge', op: 'get', id: 99, path: DATA });
  await tick();
  assert.equal(f.posted.filter((m) => m.op === 'get').length, 1, 'a listed path is still relayed');
  // The text widget marks its markup frame, so its relay keeps working.
  assert.match(read('routes/widgets.js'), /<iframe sandbox="allow-scripts" srcdoc="\$\{escapeHtml\(innerBridged\)\}" data-st-bridge><\/iframe>/);
});

test('dashboard: only frames it marked as previews, whatever any other frame asks', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, '..', 'frontend', 'js', 'components', 'frame-asset-bridge.js')).href);
  const preview = { contentWindow: { id: 'preview' } };
  const designerUrl = { contentWindow: { id: 'external' } };
  const saved = globalThis.document;
  globalThis.document = { querySelectorAll: () => [preview, designerUrl] };
  try {
    assert.equal(mod.setPreviewSrc(preview, '/api/kiosk/k1/render'), preview);
    const key = /#st-bridge=([0-9a-f]{32})$/.exec(preview.src)[1];
    assert.equal(mod.isPreviewFrame(preview.contentWindow, key), true);
    assert.equal(mod.isPreviewFrame(designerUrl.contentWindow, key), false, 'a frame of another site');
    assert.equal(mod.isPreviewFrame({ id: 'gone' }, key), false);
    assert.equal(mod.markPreviewFrame(designerUrl), designerUrl);
    assert.equal(mod.isPreviewFrame(designerUrl.contentWindow, undefined), false, 'marked but never loaded with a key');
  } finally { if (saved === undefined) delete globalThis.document; else globalThis.document = saved; }
  const src = read('../frontend/js/components/frame-asset-bridge.js');
  assert.match(src, /answerFrameAssetRequest\(ev, \{ isOurFrame: isPreviewFrame \}\)/);
  assert.match(src, /if \(!isOurFrame\(ev\.source, d\.key\)\) return;/);
  assert.ok(!/ok: true[^\n]*\n[^\n]*isOurFrame = \(src\) => Array/.test(src));
  // Every preview the dashboard mounts is loaded with a key where it is made.
  for (const f of ['components/history-modal.js', 'views/reviews.js']) {
    assert.match(read('../frontend/js/' + f), /setPreviewSrcdoc\(f, html\)/, f);
    assert.ok(!/\.srcdoc = /.test(read('../frontend/js/' + f)), f + ' sets srcdoc only through setPreviewSrcdoc');
  }
  for (const f of ['views/kiosk.js', 'views/templates.js', 'views/widgets.js']) {
    assert.match(read('../frontend/js/' + f), /setPreviewSrc\(/, f);
  }
  assert.ok(!/id="kioskPreview" src=/.test(read('../frontend/js/views/kiosk.js')), 'the kiosk preview is not loaded before it has a key');
});

test('dashboard: at most MAX_IN_FLIGHT fetches at once for one frame', async () => {
  const { answerFrameAssetRequest, MAX_IN_FLIGHT } = await import(pathToFileURL(path.join(ROOT, '..', 'frontend', 'js', 'components', 'frame-asset-bridge.js')).href);
  assert.ok(MAX_IN_FLIGHT >= 2 && MAX_IN_FLIGHT <= 8);
  const release = [];
  let calls = 0;
  let held = true;
  const fetchFn = () => { calls++; if (!held) return Promise.resolve(new Response('{}', { status: 200 })); return new Promise((res) => release.push(() => res(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })))); };
  const replies = [];
  const win = { postMessage: (m) => replies.push(m) };
  const other = { postMessage: (m) => replies.push({ other: true, ...m }) };
  const isOurFrame = () => true;
  const ask = (src, id) => answerFrameAssetRequest({ source: src, data: { type: 'st-frame-bridge', op: 'get', id, path: DATA } }, { fetchFn, isOurFrame });
  const running = [];
  for (let i = 1; i <= MAX_IN_FLIGHT + 2; i++) running.push(ask(win, i));
  await tick(10);
  assert.equal(calls, MAX_IN_FLIGHT, 'the ones over the cap are not fetched');
  assert.deepEqual(replies.map((r) => [r.id, r.ok]), [[MAX_IN_FLIGHT + 1, false], [MAX_IN_FLIGHT + 2, false]]);
  running.push(ask(other, 50));
  await tick(10);
  assert.equal(calls, MAX_IN_FLIGHT + 1, 'the cap is per frame');
  held = false;
  release.splice(0).forEach((r) => r());
  await Promise.all(running);
  assert.equal(replies.filter((r) => r.ok).length, MAX_IN_FLIGHT + 1);
  await ask(win, 60).then(() => {});
  assert.equal(calls, MAX_IN_FLIGHT + 2, 'a finished fetch frees its slot');
});

test('player: answers only frames of its own pages, with the same per-frame cap', () => {
  const p = read('player/index.html');
  const h = p.slice(p.indexOf('function frameBridgeFrame(f) {'), p.indexOf('async function answerFrameBridge('));
  assert.match(h, /f\.contentWindow === ev\.source && frameBridgeFrame\(f\)/);
  // The slide media and slide font handlers use the same check (a webpage item must not get them).
  for (const type of ['st-slide-media', 'st-slide-fonts']) {
    const at = p.indexOf(`d.type !== '${type}'`);
    assert.ok(at > 0, type);
    assert.match(p.slice(at, at + 400), /f\.contentWindow === ev\.source && frameBridgeFrame\(f\)/, type);
  }
  // Run it: srcdoc and this server's frames yes (the configured server's too), another site no.
  const fn = p.slice(p.indexOf('function frameBridgeFrame(f) {'), p.indexOf('// At most this many fetches in flight'));
  const run = (src, serverUrl) => {
    const ctx = { URL, location: { origin: 'http://10.0.0.5:3001', href: 'http://10.0.0.5:3001/player' }, config: { serverUrl } };
    vm.runInNewContext(fn + '\nthis.ok = frameBridgeFrame({ getAttribute: () => ' + JSON.stringify(src) + ' });', ctx);
    return ctx.ok;
  };
  assert.equal(run(null, ''), true, 'a srcdoc frame is the player\'s own');
  assert.equal(run('/api/widgets/w/render', ''), true);
  assert.equal(run('http://10.0.0.5:3001/api/widgets/w/render', ''), true);
  assert.equal(run('https://sig.example/api/widgets/w/render', 'https://sig.example'), true, 'frames built from config.serverUrl');
  assert.equal(run('https://evil.example/', 'https://sig.example'), false, 'a webpage item framing another site');
  assert.equal(run('https://evil.example/', ''), false);
  assert.equal(run('javascript:alert(1)', ''), false);
  const a = p.slice(p.indexOf('async function answerFrameBridge('), p.indexOf('async function answerFrameBridge(') + 1600);
  assert.match(a, /running < FRAME_BRIDGE_MAX_IN_FLIGHT/);
  assert.match(a, /finally \{\s*frameBridgeFreeSlot\(win\);/);
});

/* ------------------------------------------------------------------ review of a09a2f5a ---------- */

const loadDashboard = () => import(pathToFileURL(path.join(ROOT, '..', 'frontend', 'js', 'components', 'frame-asset-bridge.js')).href);
const okMedia = (size = 10) => ({ ok: true, headers: { get: () => null }, blob: async () => new Blob([new Uint8Array(size)], { type: 'image/png' }) });

test('dashboard: slide media answers count against the same per-frame cap', async () => {
  const { answerFrameAssetRequest, MAX_IN_FLIGHT, forgetKept } = await loadDashboard();
  forgetKept();
  const release = [];
  let calls = 0;
  const fetchFn = () => { calls++; return new Promise((res) => release.push(() => res(okMedia()))); };
  const replies = [];
  const win = { postMessage: (m) => replies.push(m) };
  const running = [];
  for (let i = 0; i < MAX_IN_FLIGHT + 3; i++) {
    running.push(answerFrameAssetRequest({ source: win, data: { type: 'st-slide-media', urls: { a: `/uploads/content/cap-${i}.png` } } },
      { fetchFn, isOurFrame: () => true }));
  }
  await tick(10);
  assert.equal(calls, MAX_IN_FLIGHT, 'a frame posting the same ask over and over gets no more than its slots');
  // A bridge get from that frame is over the cap too while they run.
  await answerFrameAssetRequest({ source: win, data: { type: 'st-frame-bridge', op: 'get', id: 1, path: DATA } }, { fetchFn, isOurFrame: () => true });
  assert.equal(calls, MAX_IN_FLIGHT);
  // The asks past the cap wait for a slot (#1107) and run as the first ones finish.
  release.splice(0).forEach((r) => r());
  await tick(10);
  assert.equal(calls, MAX_IN_FLIGHT + 3, 'the waiting asks took the freed slots');
  release.splice(0).forEach((r) => r());
  await Promise.all(running);
  assert.equal(replies.filter((r) => r.type === 'st-slide-media-reply').length, MAX_IN_FLIGHT + 3);
  await answerFrameAssetRequest({ source: win, data: { type: 'st-slide-media', urls: { a: '/uploads/content/cap-after.png' } } },
    { fetchFn: async () => { calls++; return okMedia(); }, isOurFrame: () => true });
  assert.equal(calls, MAX_IN_FLIGHT + 4, 'finished answers free their slots');
});

test('dashboard: ?rev does not make one file a new download, and what is kept is bounded', async () => {
  const { answerFrameAssetRequest, forgetKept, keptFiles, KEEP_ENTRIES, KEEP_TOTAL, fileKey } = await loadDashboard();
  assert.equal(fileKey('/uploads/content/big.jpg?rev=7'), '/uploads/content/big.jpg');
  forgetKept();
  let calls = 0;
  const fetchFn = async () => { calls++; return okMedia(); };
  const win = { postMessage() {} };
  const ask = (urls) => answerFrameAssetRequest({ source: win, data: { type: 'st-slide-media', urls } }, { fetchFn, isOurFrame: () => true });
  const urls = {};
  for (let i = 1; i <= 40; i++) urls['r' + i] = `/uploads/content/big.jpg?rev=${i}`;
  await ask(urls);
  await ask({ again: '/uploads/content/big.jpg?rev=999' });
  assert.equal(calls, 1, 'the static route ignores ?rev: one file, one fetch');
  assert.deepEqual(keptFiles(), ['/uploads/content/big.jpg']);

  // Many small files: the oldest go once there are more than KEEP_ENTRIES.
  forgetKept();
  for (let i = 0; i < KEEP_ENTRIES + 40; i += 40) {
    const batch = {};
    for (let k = i; k < i + 40; k++) batch['f' + k] = `/uploads/content/many-${k}.png`;
    await ask(batch);
  }
  await tick(5);
  assert.ok(keptFiles().length <= KEEP_ENTRIES, 'entries are capped');
  assert.ok(!keptFiles().includes('/uploads/content/many-0.png'), 'the oldest went first');
  assert.ok(keptFiles().includes(`/uploads/content/many-${KEEP_ENTRIES + 39}.png`));

  // Bytes: files just under the per-file cap, until the total is reached.
  forgetKept();
  const big = 7 * 1024 * 1024;
  const n = Math.ceil(KEEP_TOTAL / big) + 3;
  const bigFetch = async () => okMedia(big);
  for (let i = 0; i < n; i++) {
    await answerFrameAssetRequest({ source: win, data: { type: 'st-slide-media', urls: { a: `/uploads/content/big-${i}.png` } } }, { fetchFn: bigFetch, isOurFrame: () => true });
  }
  await tick(5);
  assert.ok(keptFiles().length * big <= KEEP_TOTAL, `kept ${keptFiles().length} files of 7 MB, under the total`);
  assert.ok(keptFiles().includes(`/uploads/content/big-${n - 1}.png`), 'the newest is kept');
  forgetKept();
});

test('player: the preview media answer keys files without the query and holds a bridge slot', () => {
  const p = read('player/index.html');
  const fn = p.slice(p.indexOf('async function answerSlideMediaFromNetwork('), p.indexOf('* THE FRAME BRIDGE, this page\'s half'));
  assert.match(fn, /if \(!\(await frameBridgeWaitSlot\(win\)\)\) return;/);
  assert.match(fn, /slideMediaFetched\[key\]/);
  assert.match(fn, /p\.slice\(0, p\.indexOf\('\?'\)\)/);
  assert.match(fn, /finally \{\s*frameBridgeFreeSlot\(win\);/);
});

test('XHR used again after a bridged answer: the next request is native, not the old answer', async () => {
  let refuse = true;
  const f = frame({ parent: 'yes', network: () => (refuse ? { status: 0 } : { status: 200, body: '{"n":2}' }), page: () => ({ body: '{"n":1}' }) });
  await tick();
  const seen = [];
  const x = new f.win.XMLHttpRequest();
  x.onload = () => seen.push(x.status + ':' + JSON.parse(x.responseText).n);
  x.open('GET', DATA, true);
  x.send();
  await tick(150);
  refuse = false;
  x.open('GET', DATA, true);
  assert.equal(x.readyState, 1, 'open() shows the request\'s own state again');
  x.send();
  await tick(150);
  assert.deepEqual(seen, ['200:1', '200:2']);
});

test('media: asked again for a new address on the same element, and the old blob: URL is revoked', async () => {
  const asks = [];
  const f = frame({ parent: 'yes', network: () => ({ status: 0 }), page: (p) => { asks.push(p); return { body: 'bytes', ctype: 'video/mp4' }; } });
  await tick();
  const onError = f.docListeners.find((l) => l.t === 'error').fn;
  const revoked = [];
  const realRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (u) => { revoked.push(u); };
  try {
    const video = { tagName: 'VIDEO', src: '/uploads/content/a.mp4', getAttribute() { return this.src; } };
    onError({ target: video });
    onError({ target: video });   // the same failure twice: asked once
    await tick(100);
    const first = video.src;
    assert.match(first, /^blob:/);
    video.src = '/uploads/content/b.mp4';
    onError({ target: video });
    await tick(100);
    assert.deepEqual(asks, ['/uploads/content/a.mp4', '/uploads/content/b.mp4']);
    assert.match(video.src, /^blob:/);
    assert.notEqual(video.src, first);
    assert.deepEqual(revoked, [first], 'the clip no longer shown lets its bytes go');
    onError({ target: video });   // its own blob: URL failing is never asked for
    await tick(50);
    assert.equal(asks.length, 2);
  } finally {
    URL.revokeObjectURL = realRevoke;
  }
});
