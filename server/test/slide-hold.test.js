'use strict';

/*
 * HOLD_SCRIPT (lib/slide-render.js): a slide built ahead, out of sight, by a player that preloads
 * the next item (docs/player-preload.md). Loaded with `st-hold` in the fragment, the page holds its
 * entrances, exits and clips until the player calls window.__stGo(end).
 *
 * The scripts run here against a small fake DOM in a vm, the way slide-exit.test.js runs
 * EXIT_SCRIPT. The rule that keeps every other player safe is checked too: without `st-hold` the
 * script does nothing, and a slide with nothing to hold does not even carry it.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const S = require('../lib/slide-render');

const body = (script) => script.replace(/^<script>/, '').replace(/<\/script>[\s\S]*$/, '');

function fakeVideo({ src = '/uploads/content/a.mp4', autoplay = true, hiddenParent = false } = {}) {
  const attrs = src === null ? {} : { src };
  const v = {
    nodeType: 1, tagName: 'VIDEO', className: '', autoplay, plays: 0, pauses: 0, loads: 0,
    parentNode: hiddenParent ? { nodeType: 1, className: 'e vh', parentNode: null } : null,
    getAttribute: (n) => (Object.prototype.hasOwnProperty.call(attrs, n) ? attrs[n] : null),
    setAttribute: (n, val) => { attrs[n] = String(val); },
    removeAttribute: (n) => { delete attrs[n]; },
    play: () => { v.plays++; return { catch() {} }; },
    pause: () => { v.pauses++; },
    load: () => { v.loads++; },
    attrs,
  };
  return v;
}

function page(hash) {
  const docListeners = {};
  let observer = null;
  const videos = [];
  const root = { className: '' };
  const win = { addEventListener() {} };
  const ctx = {
    location: { hash, reload() {} },
    Date: { now: () => 1764600000000 },
    Number, Math, String,
    window: win,
    document: {
      documentElement: root,
      addEventListener: (n, fn, cap) => { docListeners[n] = { fn, cap }; },
      removeEventListener: (n, fn) => { if (docListeners[n] && docListeners[n].fn === fn) delete docListeners[n]; },
      getElementsByTagName: (t) => (t === 'video' ? videos : []),
      querySelectorAll: () => [],
    },
    MutationObserver: class { constructor(cb) { this.cb = cb; observer = this; } observe() {} disconnect() { observer = null; } },
  };
  ctx.window = Object.assign(win, ctx);   // the page's globals are window properties
  vm.createContext(ctx);
  vm.runInContext(body(S.HOLD_SCRIPT), ctx);
  return {
    ctx, root, videos, docListeners,
    // The parser inserting a clip: the observer sees it, as a MutationObserver would.
    add(v) { videos.push(v); if (observer) observer.cb([{ addedNodes: [v] }]); return v; },
    // The engine starting a clip on its own (autoplay, a condition showing it).
    autoplay(v) { const l = docListeners.play; if (l) l.fn({ target: v }); },
    run(script) { vm.runInContext(body(script), ctx); },
  };
}

test('without st-hold the script does nothing: no class, no hooks, clips untouched', () => {
  for (const hash of ['', '#st-end=1764600010000', '#panel=x', '#st-holdx']) {
    const p = page(hash);
    assert.equal(p.root.className, '', hash);
    assert.equal(p.ctx.window.__stGo, undefined, hash);
    assert.equal(p.docListeners.play, undefined, hash);
    const v = p.add(fakeVideo());
    assert.equal(v.attrs.src, '/uploads/content/a.mp4');
  }
});

test('st-hold ("images only"): entrances pause, clips do not load, and __stGo starts it all', () => {
  const p = page('#st-hold');
  assert.match(p.root.className, /\bst-hold\b/, 'the class that pauses every animation');
  const shown = p.add(fakeVideo());
  const hidden = p.add(fakeVideo({ hiddenParent: true }));
  assert.equal(shown.attrs.src, undefined, 'the src is taken away until shown');
  assert.equal(shown.attrs.preload, 'none');
  assert.equal(shown.autoplay, false);
  p.autoplay(shown);
  assert.equal(shown.pauses, 1, 'anything that starts it meanwhile is paused again');

  p.ctx.window.__stGo(1764600010000);
  assert.doesNotMatch(p.root.className, /st-hold/);
  assert.equal(shown.attrs.src, '/uploads/content/a.mp4', 'the src comes back');
  assert.equal(shown.attrs.preload, 'auto');
  assert.equal(shown.autoplay, true);
  assert.equal(shown.loads, 1);
  assert.equal(shown.plays, 1);
  assert.equal(hidden.attrs.src, '/uploads/content/a.mp4');
  assert.equal(hidden.plays, 0, 'a clip an element condition hides stays paused');
  assert.equal(hidden.autoplay, false, 'and does not autoplay on its load either: the condition script starts it once shown');
  p.autoplay(shown);
  assert.equal(shown.pauses, 1, 'after go nothing is held any more');
  p.ctx.window.__stGo(1764600010000);
  assert.equal(shown.plays, 1, 'a second go is a no-op');
});

test('st-hold=media ("images and videos"): clips load but do not play until go', () => {
  const p = page('#panel=abc&st-hold=media');
  const v = p.add(fakeVideo());
  assert.equal(v.attrs.src, '/uploads/content/a.mp4', 'loading is the point of this stage');
  assert.equal(v.autoplay, true);
  p.autoplay(v);
  assert.equal(v.pauses, 1);
  p.ctx.window.__stGo(0);
  assert.equal(v.loads, 0, 'not reloaded');
  assert.equal(v.plays, 1);
});

test('exits under hold are armed by go, timed from the moment the slide is shown', () => {
  const p = page('#st-hold');
  const el = {
    style: { animationName: 'st-fade', animationDuration: '0.5s', animationDelay: '0s', animationTimingFunction: 'ease', animationFillMode: 'both' },
    getAttribute: (n) => ({ 'data-st-x': 'st-fade-out', 'data-st-xd': '0.5', 'data-st-xl': '0', 'data-st-xe': 'ease-in', 'data-st-xi': '0.5' })[n] ?? null,
  };
  p.ctx.document.querySelectorAll = () => [el];
  p.run(S.EXIT_SCRIPT);
  assert.equal(el.style.animationName, 'st-fade', 'nothing armed while held: no end is known yet');
  p.ctx.Date.now = () => 1764600005000;               // shown five seconds later
  p.ctx.window.__stGo(1764600015000);                 // replaced ten seconds after that
  assert.equal(el.style.animationName, 'st-fade, st-fade-out');
  assert.equal(el.style.animationDelay, '0s, 9.500s', 'counted from go, not from the load');
});

test('go without an end arms no exit (a held one-item playlist, a wall)', () => {
  const p = page('#st-hold');
  const el = { style: { animationName: '' }, getAttribute: (n) => ({ 'data-st-x': 'st-fade-out', 'data-st-xd': '0.5', 'data-st-xl': '0' })[n] ?? null };
  p.ctx.document.querySelectorAll = () => [el];
  p.run(S.EXIT_SCRIPT);
  p.ctx.window.__stGo(0);
  assert.equal(el.style.animationName, '');
});

const slideWith = (elements, template = {}) => ({ template: { background: '#000000', elements, ...template }, fields: {} });

test('only a slide with something to hold carries the script, in the head, before any element', () => {
  const plain = S.renderSlideHtml(slideWith([{ kind: 'head', slot: 'h', box: { x: 0, y: 0, w: 50 } }]));
  assert.ok(!plain.includes('__stGo'), 'a still slide renders exactly as before');
  const cases = [
    slideWith([{ kind: 'head', slot: 'h', box: { x: 0, y: 0, w: 50 }, motion: { animation: 'fade', delay: 0, duration: 0.5 } }]),
    slideWith([{ kind: 'video', slot: 'v', content_id: 'c1', box: { x: 0, y: 0, w: 50, h: 50 } }]),
    slideWith([{ kind: 'head', slot: 'h', box: { x: 0, y: 0, w: 50 }, exit: { animation: 'fade' } }]),
  ];
  for (const s of cases) {
    const html = S.renderSlideHtml(s, { resolveImage: (id) => `/uploads/content/${id}.mp4` });
    const at = html.indexOf('window.__stGo');
    assert.ok(at > 0, 'carried');
    assert.ok(at < html.indexOf('</head>'), 'in the head, so it sees every clip the parser adds');
  }
});

test('the script is ES5 (old WebViews and TV engines render slides too)', () => {
  const src = body(S.HOLD_SCRIPT).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');   // comments may say anything
  assert.doesNotMatch(src, /\b(const|let|class)\s|=>|`/);
  assert.ok(src.includes(".replace(/^\\s+|\\s+$/g, '')"), 'the trim survived the template literal');
});

test('⚠️ the render epoch moved, so screens holding the old slide page fetch the one with HOLD_SCRIPT', () => {
  assert.ok(require('../lib/widget-render-epoch') >= 9, 'a rev-pinned slide page is cached immutable for a year');
});
