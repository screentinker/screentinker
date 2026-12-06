'use strict';
/*
 * #1106: the dashboard answers only the document it loaded into a preview frame, not a page that
 * frame navigated to. #1107: a slide media ask that finds every slot busy waits for one instead of
 * being dropped. frame-bridge.test.js has the rest of the bridge.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const dashboard = () => import(pathToFileURL(path.join(ROOT, '..', 'frontend', 'js', 'components', 'frame-asset-bridge.js')).href);

function withDocument(frames, fn) {
  const saved = globalThis.document;
  globalThis.document = { querySelectorAll: () => frames };
  return Promise.resolve().then(fn).finally(() => { if (saved === undefined) delete globalThis.document; else globalThis.document = saved; });
}

test('#1106 a frame that navigated away (same element, same window, no key) gets nothing', async () => {
  const mod = await dashboard();
  const replies = [];
  const win = { postMessage: (m) => replies.push(m) };
  const frame = { contentWindow: win };
  await withDocument([frame], async () => {
    mod.setPreviewSrc(frame, '/api/widgets/preview-session/abc');
    const key = /#st-bridge=([0-9a-f]{32})$/.exec(frame.src)[1];
    const fetchFn = async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    const ask = (data) => mod.answerFrameAssetRequest({ source: win, data }, { fetchFn, isOurFrame: mod.isPreviewFrame });
    await ask({ type: 'st-frame-bridge', op: 'hello', key });
    assert.equal(replies.length, 1, 'our document, with its key, is answered');
    // The outside page posts the same messages, without the key or with a guess.
    await ask({ type: 'st-frame-bridge', op: 'hello' });
    await ask({ type: 'st-frame-bridge', op: 'get', id: 1, path: '/api/widgets/w1/data.json' });
    await ask({ type: 'st-frame-bridge', op: 'get', id: 2, path: '/api/widgets/w1/data.json', key: 'f'.repeat(32) });
    await ask({ type: 'st-slide-media', ids: ['a'], urls: { a: '/uploads/content/a.png' } });
    await ask({ type: 'st-slide-fonts', need: ['/fonts/a.woff2'] });
    assert.equal(replies.length, 1, 'nothing for a document without the key');
    // A new load gets a new key; the old one stops working.
    mod.setPreviewSrc(frame, '/api/widgets/preview-session/def');
    await ask({ type: 'st-frame-bridge', op: 'hello', key });
    assert.equal(replies.length, 1, 'the previous load\'s key is no longer the frame\'s');
  });
});

test('#1106 the key goes in the fragment of a src frame and in a meta of a srcdoc frame', async () => {
  const mod = await dashboard();
  const a = {}, b = {};
  mod.setPreviewSrc(a, '/api/kiosk/k/render?t=1');
  mod.setPreviewSrc(b, '/x#st-end=1700000000000');
  assert.match(a.src, /^\/api\/kiosk\/k\/render\?t=1#st-bridge=[0-9a-f]{32}$/);
  assert.match(b.src, /^\/x#st-end=1700000000000&st-bridge=[0-9a-f]{32}$/, 'joins a fragment the page already reads');
  assert.notEqual(a.src.slice(-32), b.src.slice(-32), 'a fresh key per load');
  const doc = {};
  mod.setPreviewSrcdoc(doc, '<!DOCTYPE html><html><body>x</body></html>');
  assert.match(doc.srcdoc, /^<!DOCTYPE html><meta name="st-bridge" content="[0-9a-f]{32}"><html>/, 'after the doctype, so no quirks mode');
  assert.match(mod.withBridgeKey('<div>x</div>', 'k'), /^<meta name="st-bridge" content="k"><div>/);
});

// Runs a frame script's stBridgeKey() as the frame would, with only what it reads.
function keyFrom(script, { hash = '', meta = null } = {}) {
  const fn = /function stBridgeKey\(\) \{[\s\S]*?\n {2}\}/.exec(script);
  assert.ok(fn, 'the script has stBridgeKey');
  const ctx = {
    location: { hash },
    document: { querySelector: (sel) => (sel === 'meta[name="st-bridge"]' && meta ? { getAttribute: () => meta } : null) },
  };
  return vm.runInNewContext(fn[0] + '; stBridgeKey()', ctx);
}

test('#1106 the frame scripts read the key and send it with every ask', () => {
  const K = '0123456789abcdef0123456789abcdef';
  const bridge = require('../lib/frame-bridge').inject('<html><head></head><body></body></html>');
  const slide = read('lib/slide-render.js');
  for (const [name, src] of [['frame-bridge', bridge], ['slide-render', slide]]) {
    assert.equal(keyFrom(src, { hash: '#st-bridge=' + K }), K, name);
    assert.equal(keyFrom(src, { hash: '#st-end=1700000000000&st-bridge=' + K }), K, name + ' beside st-end');
    assert.equal(keyFrom(src, { meta: K }), K, name + ' srcdoc meta');
    assert.equal(keyFrom(src, {}), '', name + ' none');
    assert.equal(keyFrom(src, { hash: '#st-bridge=nothex' }), '', name + ' malformed');
  }
  assert.match(bridge, /op: 'hello', key: KEY \}/);
  assert.match(bridge, /op: 'get', id: id, path: path, key: KEY \}/);
  // Only when there is a key: a paired screen's messages keep exactly their old shape.
  assert.match(slide, /var key = stBridgeKey\(\); if \(key\) msg\.key = key;/);
  assert.match(slide, /fkey = stBridgeKey\(\); if \(fkey\) fmsg\.key = fkey;/);
});

test('#1107 a slide media ask waits for a free slot instead of being dropped', async () => {
  const { answerFrameAssetRequest, MAX_IN_FLIGHT, MAX_WAITING, forgetKept } = await dashboard();
  forgetKept();
  const replies = [];
  const win = { postMessage: (m) => replies.push(m) };
  const isOurFrame = () => true;
  const gates = [];
  const slowFetch = () => new Promise((resolve) => gates.push(() => resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }))));
  // Every slot busy with a bridge GET.
  const busy = [];
  for (let i = 0; i < MAX_IN_FLIGHT; i++) {
    busy.push(answerFrameAssetRequest({ source: win, data: { type: 'st-frame-bridge', op: 'get', id: i, path: '/api/widgets/w1/data.json' } }, { fetchFn: slowFetch, isOurFrame }));
  }
  const png = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'image/png' } });
  const asks = [];
  for (let i = 0; i < MAX_WAITING + 2; i++) {
    asks.push(answerFrameAssetRequest({ source: win, data: { type: 'st-slide-media', ids: ['m' + i], urls: { ['m' + i]: `/uploads/content/wait-${i}.png` } } }, { fetchFn: async () => png(), isOurFrame }));
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(replies.filter((m) => m.type === 'st-slide-media-reply').length, 0, 'still waiting while the slots are busy');
  // A bridge GET past the cap is still answered "no" at once.
  await answerFrameAssetRequest({ source: win, data: { type: 'st-frame-bridge', op: 'get', id: 99, path: '/api/widgets/w1/data.json' } }, { fetchFn: slowFetch, isOurFrame });
  assert.equal(replies.find((m) => m.id === 99).ok, false);
  for (const open of gates) open();
  await Promise.all(busy);
  await Promise.all(asks);
  const media = replies.filter((m) => m.type === 'st-slide-media-reply');
  assert.equal(media.length, MAX_WAITING, 'every waiting ask was answered once a slot freed; the ones past the cap were dropped');
  // Every slot was given back: a fresh ask is answered at once.
  const before = replies.length;
  await answerFrameAssetRequest({ source: win, data: { type: 'st-slide-media', ids: ['z'], urls: { z: '/uploads/content/after.png' } } }, { fetchFn: async () => png(), isOurFrame });
  assert.equal(replies.length, before + 1);
  forgetKept();
});

test('#1107 the player waits for a slot too, and every slot is given back through one place', () => {
  const p = read('player/index.html');
  const a = p.slice(p.indexOf('async function answerSlideMediaFromNetwork('), p.indexOf('async function answerSlideMediaFromNetwork(') + 1800);
  assert.match(a, /if \(!\(await frameBridgeWaitSlot\(win\)\)\) return;/);
  assert.match(a, /finally \{\s*frameBridgeFreeSlot\(win\);/);
  assert.match(p, /var FRAME_BRIDGE_MAX_WAITING = 8;/);
  const b = p.slice(p.indexOf('async function answerFrameBridge('), p.indexOf('async function answerFrameBridge(') + 1600);
  assert.match(b, /finally \{\s*frameBridgeFreeSlot\(win\);/, 'a bridge GET hands its slot to a waiting slide ask');
  assert.equal((p.match(/frameBridgeInFlight\.set\(win, \(frameBridgeInFlight\.get\(win\) \|\| 1\) - 1\)/g) || []).length, 1, 'only frameBridgeFreeSlot decrements');
});
