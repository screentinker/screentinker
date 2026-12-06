'use strict';

/*
 * The dashboard preview behind a login proxy (forward auth in front of the whole host).
 *
 * A proxy that guards the whole host lets through only requests that carry its session cookie. The
 * preview page has that cookie; a slide's sandboxed frame (an opaque origin) does not send it, and
 * several of the player's own fetches said credentials: 'omit'. The preview showed text and fonts
 * but no photos, clips or HTML bundles. These tests pin the fix and that a paired player is
 * untouched by it.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const R = require('../lib/slide-render');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const PLAYER = read('player/index.html');

/* Cut one top-level function (sync or async) out of the player, brace-matched. */
function extract(src, header) {
  const start = src.indexOf(header);
  assert.ok(start >= 0, 'found ' + header);
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error('unbalanced ' + header);
}

/* ------------------------------------------------------------------ the slide frame ---------- */

const el = (kind, id) => ({ kind, slot: kind + id, content_id: id, box: {} });
const render = (template) => R.renderSlideHtml({ template, fields: {} }, { resolveImage: (id) => `/uploads/content/${id}.bin` });
const mediaScript = (html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('st-slide-media'));

function runFrame(els, { location } = {}) {
  const s = mediaScript(render({ elements: [el('image', 'a')] }));
  const posted = [];
  const timers = [];
  const ctx = {
    window: { parent: { postMessage: (m) => posted.push(JSON.parse(JSON.stringify(m))) }, postMessage() {}, addEventListener() {} },
    document: { querySelectorAll: () => els }, URL: { createObjectURL: () => 'blob:x' },
    Image: function () { return { complete: false, naturalWidth: 0 }; },
    setTimeout: (f) => timers.push(f),
  };
  if (location) ctx.location = location;
  vm.runInNewContext(s, ctx);
  return { posted, next: () => timers.shift()() };
}
const mk = (tag, cid, state) => ({ tagName: tag, style: {}, getAttribute: () => cid, ...state });

test('the frame names the path of a photo that FAILED, and not one still loading', () => {
  const { posted } = runFrame([
    mk('IMG', 'broken', { src: 'https://sig.example/uploads/content/b.png?rev=3', complete: true, naturalWidth: 0 }),
    mk('IMG', 'loading', { src: 'https://sig.example/uploads/content/l.png', complete: false, naturalWidth: 0 }),
  ], { location: { protocol: 'https:', host: 'sig.example' } });
  assert.deepEqual(posted[0], { type: 'st-slide-media', ids: ['broken', 'loading'], urls: { broken: '/uploads/content/b.png?rev=3' } },
    'the origin is stripped: the player fetches a same-origin path, never a URL the frame chose');
});

test('a failed clip is named; a clip without an error is not', () => {
  const { posted } = runFrame([
    mk('VIDEO', 'err', { src: '/uploads/content/e.mp4', readyState: 0, error: { code: 4 } }),
    mk('VIDEO', 'nosrc', { src: '/uploads/content/n.mp4', readyState: 0, networkState: 3 }),
    mk('VIDEO', 'buffering', { src: '/uploads/content/w.mp4', readyState: 1, networkState: 2 }),
  ]);
  assert.deepEqual(posted[0].urls, { err: '/uploads/content/e.mp4', nosrc: '/uploads/content/n.mp4' });
});

test('each failed path is reported once; a background counts as failed from the second look', () => {
  const bg = mk('DIV', 'bg', { style: { backgroundImage: 'url("/uploads/content/bg.jpg")' } });
  const { posted, next } = runFrame([mk('IMG', 'p', { src: '/uploads/content/p.png', complete: true, naturalWidth: 0 }), bg]);
  assert.deepEqual(posted[0].urls, { p: '/uploads/content/p.png' });
  next();
  assert.deepEqual(posted[1].urls, { bg: '/uploads/content/bg.jpg' }, 'the photo is not asked for twice');
  next();
  assert.equal(posted[2].urls, undefined, 'nothing new to report: the message keeps its old shape');
  assert.deepEqual(posted[2].ids, ['p', 'bg'], 'the offline-cache ask still repeats');
});

test('a path outside /uploads/content is never reported', () => {
  const { posted } = runFrame([mk('IMG', 'x', { src: 'https://cdn.example/x.png', complete: true, naturalWidth: 0 })]);
  assert.equal(posted[0].urls, undefined);
});

test('the frame script still parses and is ES5', () => {
  const s = mediaScript(render({ elements: [el('image', 'a')] }));
  assert.doesNotThrow(() => new vm.Script(s));
  assert.ok(!/=>|\blet\b|\bconst\b|`/.test(s));
});

test('the render epoch moved, so screens and previews fetch the new slide page', () => {
  assert.ok(require('../lib/widget-render-epoch') >= 7);
});

/* ------------------------------------------------------------------ the player page ---------- */

function loadNetworkAnswer(responses) {
  const code = 'var BLOB_VIDEO_MAX_BYTES = 1000;\n'
    + extract(PLAYER, 'function bridgeSamePath(') + '\n'
    + extract(PLAYER, 'function slideMediaPath(') + '\n'
    + 'var slideMediaFetched = {};\nvar FRAME_BRIDGE_MAX_IN_FLIGHT = 4;\nvar frameBridgeInFlight = new WeakMap();\n'
    + 'var FRAME_BRIDGE_MAX_WAITING = 8;\nvar frameBridgeWaiting = new WeakMap();\n'
    + extract(PLAYER, 'function frameBridgeWaitSlot(') + '\n'
    + extract(PLAYER, 'function frameBridgeFreeSlot(') + '\n'
    + extract(PLAYER, 'async function answerSlideMediaFromNetwork(') + '\n'
    + 'this.slideMediaPath = slideMediaPath; this.answer = answerSlideMediaFromNetwork;';
  const calls = [];
  const ctx = {
    location: { origin: 'https://sig.example', href: 'https://sig.example/player?preview=1' }, URL, decodeURI,
    fetch: async (url, opts) => {
      calls.push({ url, opts });
      const r = responses[url] || { status: 404 };
      return {
        ok: r.status === 200, headers: { get: (h) => (h === 'content-length' && r.length != null ? String(r.length) : null) },
        body: { cancel() { r.cancelled = true; } },
        blob: async () => ({ size: r.size || 10, type: r.type || 'image/png', name: url }),
      };
    },
  };
  vm.runInNewContext(code, ctx);
  return { ctx, calls };
}

test('slideMediaPath accepts only same-origin /uploads/content paths', () => {
  const { ctx } = loadNetworkAnswer({});
  const ok = ['/uploads/content/a.png', '/uploads/content/ws/a b.png'.replace(' ', '_'), '/uploads/content/a.mp4?rev=17'];
  for (const p of ok) assert.equal(ctx.slideMediaPath(p), p, p);
  const bad = ['https://evil.example/uploads/content/a.png', '//evil.example/uploads/content/a.png', '/api/users',
    '/uploads/content/../../etc/passwd', '/uploads/content/a.png?x=1', '/uploads/content/a.png#f', '/uploads/content/a\\b',
    '/uploads/content/a b.png', '/uploads/content/' + 'x'.repeat(600), 42, null, undefined];
  for (const p of bad) assert.equal(ctx.slideMediaPath(p), null, String(p));
});

test('in preview the page fetches failed media WITH its session and hands back the bytes', async () => {
  const { ctx, calls } = loadNetworkAnswer({
    '/uploads/content/p.png': { status: 200 },
    '/uploads/content/login.png': { status: 200, type: 'text/html' },
    '/uploads/content/huge.mp4': { status: 200, length: 5000 },
    '/uploads/content/gone.png': { status: 404 },
  });
  const replies = [];
  const win = { postMessage: (m) => replies.push(m) };
  await ctx.answer(win, { p: '/uploads/content/p.png', l: '/uploads/content/login.png', h: '/uploads/content/huge.mp4',
    g: '/uploads/content/gone.png', evil: 'https://evil.example/x.png' });
  assert.deepEqual(calls.map((c) => c.url), ['/uploads/content/p.png', '/uploads/content/login.png', '/uploads/content/huge.mp4', '/uploads/content/gone.png'],
    'never a foreign URL');
  assert.ok(calls.every((c) => c.opts.credentials === 'same-origin'), 'the proxy cookie goes along');
  assert.equal(replies.length, 1);
  assert.equal(replies[0].type, 'st-slide-media-reply');
  assert.deepEqual(Object.keys(replies[0].files), ['p'], 'not a login page, not an oversize clip, not a 404');

  await ctx.answer(win, { p: '/uploads/content/p.png' });
  assert.equal(calls.length, 4, 'a path is fetched once per page load');
  assert.equal(replies.length, 1, 'and nothing to send means no reply');
});

test('the network fallback runs ONLY in preview; a paired player keeps cache-only answers', () => {
  const h = PLAYER.slice(PLAYER.indexOf("if (!d || d.type !== 'st-slide-media'"), PLAYER.indexOf('function slideMediaPath('));
  assert.match(h, /f\.contentWindow === ev\.source/, 'only a frame this page mounted');
  const gate = h.indexOf('if (previewSession() && d.urls');
  assert.ok(gate > h.indexOf('if (!ours) return;'), 'after the frame check');
  assert.ok(gate < h.indexOf('if (!navigator.serviceWorker) return;'), 'and before the worker check: a first preview load has no worker yet');
  assert.match(h, /answerSlideMedia\(ev\.source, d\.ids\.slice\(0, 48\)\)/, 'the offline-cache path is unchanged');
});

test('bundles, slide fonts and the widget warm-up send cookies in preview only; nothing else changed', () => {
  // previewSession(): a dashboard preview, never a paired screen and never a /view link (no session there).
  const CR = "credentials: ((typeof previewSession === 'function' && previewSession()) ? 'same-origin' : 'omit')";
  assert.equal(PLAYER.split(CR).length - 1, 5);
  assert.ok(extract(PLAYER, 'async function answerSlideFonts(').includes(CR), 'slide fonts');
  // The cache-only reads stay cookie-less: the worker answers them without the network.
  const omit = [...PLAYER.matchAll(/fetch\([^\n]*credentials: 'omit'/g)].map((m) => m[0]);
  assert.equal(omit.length, 2);
  assert.ok(omit.every((f) => f.includes("'X-ST-Cache-Only': '1'")), omit.join('\n'));
});

test('legacy.html was rebuilt from index.html with the same fix', () => {
  const legacy = read('player/legacy.html');
  assert.ok(legacy.includes('answerSlideMediaFromNetwork'));
  assert.ok(legacy.includes('slideMediaFetched'));
});

/* ------------------------------------------------------------------ the dashboard -------------- */

const { pathToFileURL } = require('node:url');
const loadBridge = () => import(pathToFileURL(path.join(ROOT, '..', 'frontend', 'js', 'components', 'frame-asset-bridge.js')).href);

function fakeFetch(responses, calls) {
  return async (url, opts) => {
    calls.push({ url, opts });
    const r = responses[url] || { status: 404 };
    return {
      ok: r.status === 200, headers: { get: (h) => (h === 'content-length' && r.length != null ? String(r.length) : null) },
      body: { cancel() {} }, blob: async () => ({ size: r.size || 10, type: r.type || 'image/png', name: url }),
    };
  };
}

test('dashboard: answers a slide frame it mounted with the failed media and fonts', async () => {
  const { answerFrameAssetRequest: answer } = await loadBridge();
  const calls = [];
  const fetchFn = fakeFetch({ '/uploads/content/d1.png': { status: 200 }, '/fonts/inter.woff2': { status: 200, type: 'font/woff2' },
    '/uploads/content/login.png': { status: 200, type: 'text/html' } }, calls);
  const replies = [];
  const frame = { postMessage: (m) => replies.push(m) };
  const isOurFrame = (w) => w === frame;

  await answer({ source: frame, data: { type: 'st-slide-media', ids: ['a'], urls: { a: '/uploads/content/d1.png', b: '/uploads/content/login.png', c: '/api/me' } } }, { fetchFn, isOurFrame });
  assert.equal(replies.length, 1);
  assert.equal(replies[0].type, 'st-slide-media-reply');
  assert.deepEqual(Object.keys(replies[0].files), ['a'], 'not a login page, never an API path');
  assert.ok(calls.every((c) => c.opts.credentials === 'same-origin'));
  assert.ok(!calls.some((c) => c.url === '/api/me'));

  await answer({ source: frame, data: { type: 'st-slide-fonts', paths: ['/fonts/inter.woff2'], need: ['/fonts/inter.woff2', '/fonts/../x', 'https://evil/x'] } }, { fetchFn, isOurFrame });
  assert.equal(replies[1].type, 'st-slide-fonts-reply');
  assert.deepEqual(Object.keys(replies[1].files), ['/fonts/inter.woff2']);

  // A preview opened again gets the same bytes without a second download.
  const before = calls.length;
  await answer({ source: frame, data: { type: 'st-slide-media', ids: ['a'], urls: { a: '/uploads/content/d1.png' } } }, { fetchFn, isOurFrame });
  assert.equal(calls.length, before);
  assert.deepEqual(Object.keys(replies[2].files), ['a']);
});

test('dashboard: a window it did not mount, or a message without failures, gets nothing', async () => {
  const { answerFrameAssetRequest: answer } = await loadBridge();
  const calls = [];
  const fetchFn = fakeFetch({ '/uploads/content/d2.png': { status: 200 } }, calls);
  const replies = [];
  const stranger = { postMessage: (m) => replies.push(m) };
  await answer({ source: stranger, data: { type: 'st-slide-media', ids: ['a'], urls: { a: '/uploads/content/d2.png' } } }, { fetchFn, isOurFrame: () => false });
  await answer({ source: stranger, data: { type: 'st-slide-media', ids: ['a'] } }, { fetchFn, isOurFrame: () => true });
  await answer({ source: stranger, data: { type: 'other', urls: { a: '/uploads/content/d2.png' } } }, { fetchFn, isOurFrame: () => true });
  assert.equal(calls.length, 0);
  assert.equal(replies.length, 0);
});

test('dashboard: the path rules match the player\'s', async () => {
  const { mediaPath, fontPath } = await loadBridge();
  for (const p of ['/uploads/content/a.png', '/uploads/content/a.mp4?rev=3']) assert.equal(mediaPath(p), p);
  for (const p of ['//evil/uploads/content/a', '/uploads/content/../x', '/uploads/content/a?x=1', '/api/x', null]) assert.equal(mediaPath(p), null, String(p));
  assert.equal(fontPath('/fonts/inter.woff2'), '/fonts/inter.woff2');
  for (const p of ['/fonts/../x', '/fonts/a?b', 'https://x/fonts/a', '/uploads/content/a']) assert.equal(fontPath(p), null, p);
  // The dashboard installs it at startup.
  const app = read('../frontend/js/app.js');
  assert.match(app, /import \{ installFrameAssetBridge \} from '\.\/components\/frame-asset-bridge\.js';/);
  assert.match(app, /\ninstallFrameAssetBridge\(\);\r?\n/);
});
