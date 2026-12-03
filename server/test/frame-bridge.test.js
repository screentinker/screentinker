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
function frame({ parent = 'yes', network, page = () => null }) {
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
  const document = {
    createElement: () => Object.create(anchor),
    addEventListener: (t, fn, cap) => docListeners.push({ t, fn, cap }),
    createEvent: () => new Event('x'),
  };
  class FR { addEventListener() {} readAsText(b) { b.text().then((t) => { this.result = t; this.onload(); }); } readAsArrayBuffer(b) { b.arrayBuffer().then((t) => { this.result = t; this.onload(); }); } readAsDataURL(b) { b.arrayBuffer().then((t) => { this.result = 'data:;base64,' + Buffer.from(t).toString('base64'); this.onload(); }); } }
  const ctx = { window: win, document, setTimeout: (f, ms) => { timers.push(ms); return setTimeout(f, Math.min(ms, 30)); }, Event, FileReader: FR, URL, Object, JSON, String, RegExp, Blob };
  vm.runInNewContext(BODY, ctx);
  return { win, posted, docListeners, realFetch, XHR, timers };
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
