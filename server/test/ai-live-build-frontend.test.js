'use strict';

/*
 * The live build of a background AI generation (frontend/js/components/ai-live-build.js), run in
 * Node with a tiny fake DOM: the poll loop (since, stop on the end, stop when the dialog closes,
 * retry a blip, give up on a 404), the region grid, text entering one by one (and all at once with
 * reduced motion), pictures landing in their boxes from references only, and model text that stays
 * text. Plus the views: Designer, slide editor and layered all ask for a background job.
 */

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FE = path.join(__dirname, '..', '..', 'frontend', 'js');
const MOD = pathToFileURL(path.join(FE, 'components', 'ai-live-build.js')).href;

function fakeDocument() {
  const byId = new Map();
  const node = (tag) => {
    const n = {
      tagName: String(tag).toUpperCase(), children: [], attrs: {}, dataset: {}, parentNode: null, _text: '', _cls: new Set(),
      style: { cssText: '' },
      get className() { return [...this._cls].join(' '); },
      set className(v) { this._cls = new Set(String(v).split(/\s+/).filter(Boolean)); },
      classList: null,
      setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') { this.id = String(v); byId.set(this.id, this); } },
      getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; },
      appendChild(c) { if (c.parentNode) c.remove(); this.children.push(c); c.parentNode = this; if (c.id) byId.set(c.id, c); return c; },
      replaceChildren(...cs) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = ''; for (const c of cs) this.appendChild(c); },
      remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; } },
      get isConnected() { let p = this; while (p.parentNode) p = p.parentNode; return p === doc.body || p === doc.head; },
      get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); },
      set textContent(v) { this.children = []; this._text = String(v); },
      set innerHTML(v) { throw new Error('innerHTML used: ' + v); },
    };
    n.classList = { add: (c) => n._cls.add(c), remove: (c) => n._cls.delete(c), contains: (c) => n._cls.has(c) };
    Object.defineProperty(n, 'id', { get() { return this.attrs.id; }, set(v) { this.attrs.id = v; byId.set(v, this); }, configurable: true });
    return n;
  };
  const doc = { createElement: node, getElementById: (id) => byId.get(id) || null };
  doc.head = node('head');
  doc.body = node('body');
  return doc;
}
const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };
const tick = () => new Promise((r) => setImmediate(r));

let L;
before(async () => {
  globalThis.URL.revokeObjectURL = globalThis.URL.revokeObjectURL || (() => {});
  L = await import(MOD);
});

/* ------------------------------------------------------------------ polling */

test('pollJob: asks only for parts after the last one, and stops when the job ends', async () => {
  const asked = [];
  const answers = [
    { status: 'running', parts: [{ seq: 1, type: 'grid' }], progress: { stage: 'filling' } },
    { status: 'running', parts: [] },
    { status: 'running', parts: [{ seq: 2, type: 'elements' }, { seq: 3, type: 'image' }] },
    { status: 'done', parts: [], result: { ok: 1 } },
  ];
  const seen = [];
  const out = await L.pollJob({
    getJob: async (id, since) => { asked.push([id, since]); return answers.shift(); },
    jobId: 'j1', onUpdate: (j) => seen.push(j.parts.map((p) => p.seq)), wait: async () => {},
  });
  assert.deepEqual(asked, [['j1', 0], ['j1', 1], ['j1', 1], ['j1', 3]]);
  assert.deepEqual(seen, [[1], [], [2, 3], []]);
  assert.deepEqual(out.result, { ok: 1 });
});

test('pollJob: stops as soon as the dialog is closed, retries a blip, gives up on a 404', async () => {
  let alive = true;
  let n = 0;
  const out = await L.pollJob({ getJob: async () => { n++; alive = false; return { status: 'running', parts: [] }; }, jobId: 'x', isAlive: () => alive, wait: async () => {} });
  assert.equal(out.status, 'detached');
  assert.equal(n, 1);

  let calls = 0;
  const ok = await L.pollJob({ getJob: async () => { if (++calls < 3) throw new Error('offline'); return { status: 'failed', error: 'no', parts: [] }; }, jobId: 'x', wait: async () => {} });
  assert.equal(ok.status, 'failed');
  assert.equal(calls, 3);

  const gone = Object.assign(new Error('Job not found'), { status: 404 });
  await assert.rejects(L.pollJob({ getJob: async () => { throw gone; }, jobId: 'x', wait: async () => {} }), /Job not found/);
});

test('progressText: every stage has words, images say how many', () => {
  const t = (k, v) => (v ? `${k}:${v.done}/${v.total}` : k);
  assert.equal(L.progressText({ stage: 'planning' }, t), 'ai.job.planning');
  assert.equal(L.progressText({ stage: 'images', done: 1, total: 3 }, t), 'ai.job.images:1/3');
  assert.equal(L.progressText({ stage: '<script>' }, t), 'ai.job.working');
  assert.equal(L.progressText(null, t), 'ai.job.working');
  const EN = fs.readFileSync(path.join(FE, 'i18n', 'en.js'), 'utf8');
  for (const k of ['queued', 'working', 'planning', 'filling', 'reviewing', 'fallback', 'images', 'done', 'cancel', 'cancelled']) assert.match(EN, new RegExp(`'ai\\.job\\.${k}':`), k);
});

/* ------------------------------------------------------------------ the live build */

test('design: the grid as outlines, text entering one by one, pictures landing from references only', async () => {
  const doc = fakeDocument();
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const fetched = [];
  const live = L.createLiveStage({ host, kind: 'design', doc, reducedMotion: false, assetUrl: async (a) => { fetched.push(a); return `blob:${a}`; } });
  assert.ok(doc.getElementById('aiLiveCss'), 'the styles are added once');
  live.apply([{ seq: 1, type: 'grid', regions: [{ id: 'a', x: 5, y: 5, w: 40, h: 20 }, { id: 'b', x: 50, y: 5, w: 40, h: 20 }] }]);
  const grid = walk(live.root).filter((n) => n._cls.has('ai-live-grid'));
  assert.equal(grid.length, 2);
  assert.equal(grid[1].style.left, '50%');

  const evil = '<img src=x onerror=alert(1)>';
  live.apply([{ seq: 2, type: 'elements', target: 'design', background: '#112233', background_image: true, elements: [
    { type: 'shape', x: 0, y: 0, width: 100, height: 20, color: '#334455', opacity: 0.5 },
    { type: 'text', x: 10, y: 10, text: evil, fontSize: 80, color: 'red;background:url(javascript:x)', bold: true },
    { type: 'text', x: 10, y: 40, text: 'Second', fontSize: 40, color: '#FFFFFF' },
    { type: 'image', key: 'img_0', x: 60, y: 30, width: 30, height: 30 },
  ] }]);
  assert.equal(live.root.style.background, '#112233');
  const texts = walk(live.root).filter((n) => n.style.whiteSpace === 'nowrap');
  assert.equal(texts[0].textContent, evil, 'model text is text');
  assert.equal(texts[0].children.length, 0);
  assert.equal(texts[0].style.color, undefined, 'a colour that is not a colour is dropped');
  assert.equal(texts[0].style.fontSize, '8cqw');
  const entering = walk(live.root).filter((n) => n._cls.has('ai-live-in'));
  assert.deepEqual(entering.map((n) => n.style.animationDelay), ['0ms', '100ms', '200ms'], 'staggered, 100 ms apart');
  const shimmers = walk(live.root).filter((n) => n._cls.has('ai-live-shimmer'));
  assert.equal(shimmers.length, 2, 'a shimmer for the background and for the picture box');

  live.apply([{ seq: 3, type: 'image', key: 'img_0', asset: 'a'.repeat(32) }, { seq: 4, type: 'image', key: 'background', url: 'https://evil.example/x.png' }]);
  await tick(); await tick();
  assert.deepEqual(fetched, ['a'.repeat(32)]);
  const imgs = walk(live.root).filter((n) => n.tagName === 'IMG');
  assert.equal(imgs.length, 1, 'a picture from anywhere but the library or an asset is ignored');
  assert.equal(imgs[0].getAttribute('src'), `blob:${'a'.repeat(32)}`);
  assert.ok(imgs[0]._cls.has('ai-live-img'), 'it fades in');

  live.apply([{ seq: 5, type: 'image', key: 'background', url: '/uploads/content/bg.png' }]);
  await tick();
  assert.equal(walk(live.root).filter((n) => n.tagName === 'IMG').length, 2);

  live.destroy();
  assert.equal(live.root.parentNode, null, 'the preview is gone');
  assert.equal(host.children.length, 0);
});

test('slide: elements use the editor\'s own style, a failed picture clears its box, reduced motion just appears', async () => {
  const doc = fakeDocument();
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const live = L.createLiveStage({ host, kind: 'slide', doc, reducedMotion: true, styleFor: (e) => `left:${e.box.x}%;top:${e.box.y}%` });
  live.apply([{ seq: 1, type: 'elements', target: 'slide', background_image: true, template: { background: '#101318', background_dim: 0.28, elements: [
    { slot: 'obj_0', key: 'obj_0', kind: 'image', box: { x: 70, y: 40, w: 20, h: 30 } },
    { slot: 'headline', key: 'headline', kind: 'head', box: { x: 5, y: 24, w: 60 } },
    { slot: 'subhead', kind: 'body', box: { x: 5, y: 58, w: 56 } },
  ] }, fields: { headline: 'SALE', subhead: '<b>this week</b>' } }]);
  const els = live.root.children[2].children;
  assert.equal(els.length, 3);
  assert.equal(els[0].style.cssText, 'position:absolute;left:70%;top:40%');
  assert.equal(els[2].textContent, '<b>this week</b>');
  assert.equal(walk(live.root).filter((n) => n._cls.has('ai-live-in')).length, 0, 'no entrance animation with reduced motion');

  live.apply([{ seq: 2, type: 'image', key: 'obj_0', failed: true }, { seq: 3, type: 'image', key: 'headline', url: '/uploads/content/l.png' }]);
  await tick();
  assert.equal(live.root.children[2].children.length, 2, 'the failed object\'s box is gone');
  const head = live.root.children[2].children[0];
  assert.equal(head.children[0].tagName, 'IMG', 'the lettering replaced the typed headline in place');
  assert.equal(head.children[0]._cls.has('ai-live-img'), false);

  // The stage repainted under the preview: the next poll puts it back.
  live.root.remove();
  live.apply([]);
  assert.equal(live.root.parentNode, host);
  live.destroy();
});

/* ------------------------------------------------------------------ the views */

test('the Designer, the slide editor and layered slides ask for a background job, with Cancel', () => {
  const src = fs.readFileSync(path.join(FE, 'components', 'ai-live-build.js'), 'utf8');
  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML/, 'nothing here is markup');
  assert.doesNotMatch(src, /^import /m, 'no imports: runs under the fake DOM');
  const designer = fs.readFileSync(path.join(FE, 'views', 'designer.js'), 'utf8');
  assert.match(designer, /aiGenerateDesign\(prompt, \{ async: true \}\)/);
  assert.match(designer, /api\.aiCancelJob\(run\.jobId\)/);
  assert.match(designer, /id="aiCancelBtn"/);
  const slides = fs.readFileSync(path.join(FE, 'views', 'slides.js'), 'utf8');
  assert.match(slides, /aiGenerateSlide\(prompt, canvasPixels\(\), \{ async: true \}\),\s*cancelOnLeave: true/);
  assert.match(slides, /aiGenerateLayered\(prompt, aspectPixels\(\), OBJECTS, \{ async: true \}\),\s*cancelOnLeave: false/);
  assert.match(slides, /id="aiCancelBtn"/);
  const api = fs.readFileSync(path.join(FE, 'api.js'), 'utf8');
  assert.match(api, /aiJob: \(id, since\) =>/);
  assert.match(api, /aiCancelJob: \(id\) =>/);
  assert.match(api, /export async function fetchAiJobAssetUrl/);
});
