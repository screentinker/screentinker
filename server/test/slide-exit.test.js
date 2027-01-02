'use strict';

/*
 * Slide EXITS — an element leaving before its slide is replaced.
 *
 * ⚠️ THE PROPERTY THE FEATURE RESTS ON: an exit is timed from the END, and the end is the player's.
 * A playlist item can override the deck's dwell, and one slide widget can sit in two playlists at
 * two lengths, so nothing on the server can know when the cut is. The player appends
 * `st-end=<epoch ms>` to the render URL's FRAGMENT and EXIT_SCRIPT arms each exit from it.
 *
 * ⚠️ AND THE ONE THAT KEEPS EVERY OTHER SLIDE SAFE: a slide without exits renders exactly as it
 * did — no script, no keyframes, no attribute, no new stored field. An exit that cannot work (no
 * end given, not enough time) is skipped, which is the old behaviour, never a blank element.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const S = require('../lib/slide-render');
const deckLib = require('../lib/slide-deck');

const slide = (exit, motion = { animation: 'slideU', delay: 0.25, duration: 0.6, easing: 'soft' }) => ({
  template: {
    background: '#101820',
    elements: [
      { slot: 'headline', kind: 'head', box: { x: 8, y: 30, w: 60 }, style: { size_cqw: 7 }, motion, exit },
      { slot: 'sub', kind: 'body', box: { x: 8, y: 60, w: 50 }, style: { size_cqw: 3 } },
    ],
  },
  fields: { headline: 'Hello', sub: 'World' },
});

// ===== normalize =====

test('an exit is normalized and bounded; an unknown effect is no exit', () => {
  const n = S.normalizeSlide(slide({ animation: 'fade', duration: 99, lead: -4, easing: 'nope' }));
  assert.deepEqual(n.elements[0].exit, { animation: 'fade', duration: 10, lead: 0, easing: 'ease-in' });
  assert.equal(S.normalizeSlide(slide({ animation: 'explode' })).elements[0].exit, null);
  assert.equal(S.normalizeSlide(slide(undefined)).elements[0].exit, null);
  assert.equal(S.normalizeSlide(slide('fade')).elements[0].exit, null);
});

test('bad input never reaches the page: junk types, empty fields, injected names and easings', () => {
  const ex = (x) => S.normalizeSlide(slide(x)).elements[0].exit;
  for (const junk of [42, [], [{ animation: 'fade' }], true, { animation: 'fade"><script>' }, { animation: '__proto__' }, { animation: 'constructor' }]) {
    assert.equal(ex(junk), null, JSON.stringify(junk));
  }
  // An empty field is "not set" (the default), not 0 (a 0.05s exit would look like a cut).
  assert.deepEqual(ex({ animation: 'fade', duration: null, lead: '' }), { animation: 'fade', duration: 0.5, lead: 0, easing: 'ease-in' });
  assert.deepEqual(ex({ animation: 'zoom', duration: 'abc', lead: 'NaN' }), { animation: 'zoom', duration: 0.5, lead: 0, easing: 'ease-in' });
  assert.deepEqual(ex({ animation: 'wipe', duration: '1.5', lead: '2', easing: 'soft' }), { animation: 'wipe', duration: 1.5, lead: 2, easing: 'soft' });
  assert.deepEqual(ex({ animation: 'fade', duration: Infinity, lead: 1e12 }), { animation: 'fade', duration: 0.5, lead: 30, easing: 'ease-in' });
  // Nothing typed into the exit fields comes out in the markup.
  const html = S.renderSlideHtml(slide({ animation: 'fade', easing: '"><script>alert(1)</script>', duration: '"><b>' }));
  assert.doesNotMatch(html, /alert\(1\)|<b>/);
  assert.match(html, /data-st-x="st-fade-out" data-st-xd="0.5" data-st-xl="0"/);
});

test('exitFitTime: entrance landed, then the exit, then the lead before the end', () => {
  const n = S.normalizeSlide(slide({ animation: 'fade', duration: 0.5, lead: 0.3 }));
  assert.equal(Number(S.exitFitTime(n).toFixed(2)), 1.65);          // 0.25 + 0.6 + 0.5 + 0.3
  assert.equal(S.exitFitTime(S.normalizeSlide(slide(null))), 0);
  const noEntrance = S.normalizeSlide(slide({ animation: 'wipe', duration: 1, lead: 0 }, null));
  assert.equal(S.exitFitTime(noEntrance), 1);
});

// ===== render =====

test('a slide without exits carries no exit machinery at all', () => {
  const html = S.renderSlideHtml(slide(null));
  assert.ok(!html.includes('data-st-x'));
  assert.ok(!html.includes('st-fade-out'));
  assert.ok(!html.includes('st-end'));
});

test('an exit renders as data on its element, its keyframes, and the script', () => {
  const html = S.renderSlideHtml(slide({ animation: 'slideL', duration: 0.4, lead: 0.2, easing: 'soft' }));
  assert.match(html, /<div data-st-x="st-slide-l-out" data-st-xd="0.4" data-st-xl="0.2" data-st-xe="cubic-bezier\(.2,.8,.2,1\)" data-st-xi="0.85" class="e t"/);
  assert.match(html, /@keyframes st-slide-l-out/);
  assert.ok(html.includes(S.EXIT_SCRIPT));
  // Only the element with an exit is marked.
  assert.equal(html.split('data-st-x=').length - 1, 1);
  // The entrance is untouched: still in the element's own style.
  assert.match(html, /animation-name:st-slide-u;animation-duration:0.6s;animation-delay:0.25s/);
});

test('every exit has its keyframes', () => {
  for (const k of Object.keys(S.EXIT_ANIMATIONS)) {
    const html = S.renderSlideHtml(slide({ animation: k }));
    assert.match(html, new RegExp(`@keyframes ${S.EXIT_ANIMATIONS[k]} `), k);
  }
});

// ===== EXIT_SCRIPT, run =====

function runExitScript({ hash, now, elements }) {
  const src = S.EXIT_SCRIPT.replace(/^<script>/, '').replace(/<\/script>$/, '');
  const listeners = {};
  let reloads = 0;
  const els = elements.map((attrs) => ({
    style: { ...(attrs.style || {}) },
    getAttribute: (n) => (Object.prototype.hasOwnProperty.call(attrs, n) ? String(attrs[n]) : null),
  }));
  const location = { hash, reload: () => { reloads += 1; } };
  const ctx = {
    location,
    Date: { now: () => now },
    Number,
    window: { addEventListener: (n, fn) => { listeners[n] = fn; } },
    document: { querySelectorAll: () => els },
  };
  vm.runInNewContext(src, ctx);
  return { els, fire: (n) => listeners[n] && listeners[n](), location, reloads: () => reloads };
}

const exitEl = (over = {}) => ({
  'data-st-x': 'st-fade-out', 'data-st-xd': 0.5, 'data-st-xl': 0.2, 'data-st-xe': 'ease-in', 'data-st-xi': 0.85,
  style: { animationName: 'st-slide-u', animationDuration: '0.6s', animationDelay: '0.25s',
    animationTimingFunction: 'ease-out', animationFillMode: 'both' },
  ...over,
});

test('the exit is appended to the entrance, timed to end `lead` before the end', () => {
  const now = 1764600000000;
  const r = runExitScript({ hash: `#st-end=${now + 10000}`, now, elements: [exitEl()] });
  const s = r.els[0].style;
  assert.equal(s.animationName, 'st-slide-u, st-fade-out');
  assert.equal(s.animationDuration, '0.6s, 0.5s');
  assert.equal(s.animationDelay, '0.25s, 9.300s');              // 10 - 0.2 - 0.5
  assert.equal(s.animationTimingFunction, 'ease-out, ease-in');
  assert.equal(s.animationFillMode, 'both, forwards');
});

test('the end may follow the panel capability in the fragment', () => {
  const now = 1764600000000;
  const r = runExitScript({ hash: `#panel=abc&st-end=${now + 4000}`, now, elements: [exitEl()] });
  assert.equal(r.els[0].style.animationDelay, '0.25s, 3.300s');
});

test('an element with no entrance gets the exit alone', () => {
  const now = 1764600000000;
  const r = runExitScript({ hash: `#st-end=${now + 5000}`, now,
    elements: [exitEl({ 'data-st-xi': 0, style: {} })] });
  assert.equal(r.els[0].style.animationName, 'st-fade-out');
  assert.equal(r.els[0].style.animationDelay, '4.300s');
  assert.equal(r.els[0].style.animationFillMode, 'forwards');
});

test('a short stay: the exit runs only if entrance + exit + lead all fit, else it is skipped', () => {
  const now = 1764600000000;
  // 1.6s left: 0.85 + 0.5 + 0.2 = 1.55 fits -> starts at 0.9.
  let r = runExitScript({ hash: `#st-end=${now + 1600}`, now, elements: [exitEl()] });
  assert.equal(r.els[0].style.animationDelay, '0.25s, 0.900s');
  // 1.2s left: does not fit -> no exit, the element stays until the cut.
  r = runExitScript({ hash: `#st-end=${now + 1200}`, now, elements: [exitEl()] });
  assert.equal(r.els[0].style.animationName, 'st-slide-u');
});

test('THE BUG: no entrance and a lead longer than the stay never takes the element away at 0s', () => {
  // A 2s item, exit 1s, gone 2s before the end: starting it "as early as possible" would fade the
  // element out the moment it appears, so nobody ever sees it. Skipped instead.
  const now = 1764600000000;
  const r = runExitScript({ hash: `#st-end=${now + 2000}`, now,
    elements: [exitEl({ 'data-st-xi': 0, 'data-st-xd': 1, 'data-st-xl': 2, style: {} })] });
  assert.equal(r.els[0].style.animationName, undefined);
});

test('no end, an end already past, or a nonsense end: no exit', () => {
  const now = 1764600000000;
  for (const hash of ['', '#panel=x', `#st-end=${now - 5}`, '#st-end=12', `#st-end=${now + 10 * 86400000}`]) {
    const r = runExitScript({ hash, now, elements: [exitEl()] });
    assert.equal(r.els[0].style.animationName, 'st-slide-u', hash);
  }
});

test('the same page shown again with a new end reloads; an unchanged hash does not', () => {
  const now = 1764600000000;
  const r = runExitScript({ hash: `#st-end=${now + 5000}`, now, elements: [] });
  r.fire('hashchange');
  assert.equal(r.reloads(), 0);
  r.location.hash = `#st-end=${now + 15000}`;
  r.fire('hashchange');
  assert.equal(r.reloads(), 1);
});

test('the script is ES5 (old WebViews: Android 7, Tizen, BrightSign)', () => {
  const src = S.EXIT_SCRIPT;
  assert.ok(!/\b(let|const)\s/.test(src), 'no let/const');
  assert.ok(!/=>/.test(src), 'no arrows');
  assert.ok(!/`/.test(src), 'no template literals');
});

// ===== the deck =====

const deckDoc = (exit, dwell = 8) => ({
  slides: [{ id: 's1', name: 'One', dwell_sec: dwell, ...slide(exit) }],
});

test('the deck keeps an exit, and stores nothing new for an element without one', () => {
  const withExit = deckLib.normalizeDeck(deckDoc({ animation: 'zoom', duration: 0.7, lead: 0.1, easing: 'linear' }));
  assert.deepEqual(withExit.slides[0].template.elements[0].exit,
    { animation: 'zoom', duration: 0.7, lead: 0.1, easing: 'linear' });
  assert.ok(!('exit' in withExit.slides[0].template.elements[1]));
  const without = deckLib.normalizeDeck(deckDoc(null));
  assert.ok(!('exit' in without.slides[0].template.elements[0]));
});

test('a deck warns when its own dwell cannot fit an exit', () => {
  const short = deckLib.normalizeDeck(deckDoc({ animation: 'fade', duration: 2, lead: 1 }, 3));
  const w = deckLib.deckWarnings(short);
  assert.ok(w.some((x) => x.kind === 'exit-outlives-dwell' && x.exit_fit_sec === 3.85), JSON.stringify(w));
  const fine = deckLib.normalizeDeck(deckDoc({ animation: 'fade', duration: 0.5, lead: 0.2 }, 8));
  assert.ok(!deckLib.deckWarnings(fine).some((x) => x.kind === 'exit-outlives-dwell'));
});

// ===== the players hand over the end =====

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', '..', ...p), 'utf8');

test('web player: a rotating fullscreen widget and a rotating zone pass st-end in the fragment', () => {
  for (const f of ['index.html', 'legacy.html']) {
    const html = read('server', 'player', f);
    assert.match(html, /function renderWidgetBuffered\(item, endAt\)/, f);
    assert.match(html, /['"]st-end=['"] \+ endAt/, f);   // legacy.html is re-quoted by its build
    assert.match(html, /const endAt = multi \? Date\.now\(\) \+ dur : 0|var endAt = multi \? Date\.now\(\) \+ dur : 0/, f);
    // Never in a synced group, never for a held solo widget.
    assert.match(html, /!groupSync && peekNextIndex\(currentIndex\) !== currentIndex/, f);
  }
});

test('Tizen: fullscreen and zone widgets pass st-end (to the server URL and to a held page, #939)', () => {
  const js = read('tizen', 'js', 'player.js');
  assert.match(js, /endMs = Date\.now\(\) \+ this\.durationMs\(item\);\s*src \+= '#st-end=' \+ endMs;/);
  assert.match(js, /stHeldWidget\(item, this\.getBase\(\), endMs\)/);
  assert.match(js, /var wEnd = multi \? Date\.now\(\) \+ dur : null;/);
  assert.match(js, /\(wEnd \? '#st-end=' \+ wEnd : ''\)/);
  assert.match(js, /stHeldWidget\(a, this\.getBase\(\), wEnd\)/);
});

test('Android and the native player build the same fragment', () => {
  assert.match(read('android', 'app', 'src', 'main', 'java', 'com', 'remotedisplay', 'player', 'util', 'WidgetUrls.kt'),
    /"st-end=" \+ endAt/);
  assert.match(read('native', 'screentinker_native', 'player', 'engine.py'), /"st-end=%d" % ends_at/);
});
