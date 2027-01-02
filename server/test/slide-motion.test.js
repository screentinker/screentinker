'use strict';
/*
 * The bigger slide moves (lib/slide-motion.js): what is stored, what is emitted, and that a slide
 * which uses none of them is untouched. The last test runs the page in a real browser, because the
 * splitting and counting only exist there.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const S = require('../lib/slide-render');
const M = require('../lib/slide-motion');
const { normalizeDeck } = require('../lib/slide-deck');

const el = (over = {}) => ({ slot: 'a', kind: 'head', box: { x: 5, y: 5, w: 90 }, style: { size_cqw: 5 },
  motion: { animation: 'flyL', delay: 0.5, duration: 0.5, easing: 'swoosh' }, ...over });
const slide = (elements, text = 'Hello big world', tpl = {}) => ({ template: { background: '#000000', elements, ...tpl }, fields: { a: text } });

test('a slide without the new moves carries none of their output', () => {
  const html = S.renderSlideHtml(slide([el({ motion: { animation: 'slideU', delay: 0, duration: 0.5 }, exit: { animation: 'fade' } })]));
  assert.ok(!/st-(?:fly|spin|flip|pop|iris|sweep|drift)/.test(html));
  assert.ok(!html.includes('data-st-fx'));
});

test('each move emits its own keyframes, in and out, and no others', () => {
  for (const k of Object.keys(M.ENTRANCES)) {
    const html = S.renderSlideHtml(slide([el({ motion: { animation: k }, exit: { animation: k } })]));
    const found = [...html.matchAll(/@keyframes (st-(?:fly|spin|flip|pop|iris|sweep|cross)[a-z-]*)/g)].map((m) => m[1]);
    assert.deepEqual(found.sort(), [M.ENTRANCES[k], M.EXITS[k]].filter(Boolean).sort(), k);
  }
});

test('text_fx and drift are allowlisted, clamped, and kept through a save', () => {
  const n = (e) => S.normalizeSlide(slide([e])).elements[0];
  assert.deepEqual(n(el({ text_fx: { type: 'letters', spread: 99 } })).textFx, { type: 'letters', spread: 10 });
  assert.deepEqual(n(el({ text_fx: { type: 'count' } })).textFx, { type: 'count', spread: 1.2 });
  assert.equal(n(el({ text_fx: { type: '"><script>' } })).textFx, undefined);
  assert.equal(n(el({ kind: 'clock', text_fx: { type: 'letters' } })).textFx, undefined);
  assert.equal(n(el({ drift: 'in' })).drift, undefined, 'drift is for pictures');
  assert.equal(n(el({ kind: 'image', drift: 'constructor' })).drift, undefined);
  const save = (doc) => normalizeDeck(JSON.parse(JSON.stringify(doc)));
  const first = slide([el({ text_fx: { type: 'words', spread: 0.4 } }), el({ slot: 'b', kind: 'image', drift: 'left' })], 'x', { background_drift: 'in' });
  const twice = save(save({ slides: [{ id: 's1', name: 'One', dwell_sec: 5, ...first }] })).slides[0];
  assert.deepEqual(twice.template.elements[0].text_fx, { type: 'words', spread: 0.4 });
  assert.equal(twice.template.elements[1].drift, 'left');
  assert.equal(twice.template.background_drift, 'in');
});

test('the text spread counts toward when a slide has settled and when an exit may start', () => {
  const s = S.normalizeSlide(slide([el({ text_fx: { type: 'letters', spread: 2 }, exit: { animation: 'flyL', duration: 0.5, lead: 1 } })]));
  assert.equal(S.settleTime(s), 3);
  assert.equal(S.exitFitTime(s), 4.5);
  assert.equal(M.entranceEnd({ motion: null, textFx: { type: 'letters', spread: 2 } }), 0);
  assert.equal(M.entranceEnd({ motion: null, textFx: { type: 'count', spread: 2 } }), 2);
  assert.equal(M.entranceEnd({ motion: { delay: 1, duration: 0.5 }, textFx: { type: 'wheel', spread: 5 } }), 6);
});

test('the editor previews the same moves, easings and timing as the screen', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../../frontend/js/slide-motion.js'), 'utf8');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'st-motion-')), 'm.mjs');
  fs.writeFileSync(file, src);
  const E = await import(pathToFileURL(file).href);
  for (const [k, v] of Object.entries(S.EASINGS)) assert.equal(E.EASING_CSS[k], v, k);
  const kf = (css) => Object.fromEntries([...css.replace(/cqw/g, 'vw').replace(/cqh/g, 'vh').replace(/var\(--st-o,1\)/g, '1')
    .matchAll(/@keyframes ([\w-]+) (\{ from \{ .*? \} to \{ .*? \} \})/g)].map((m) => [m[1], m[2]]));
  const every = { elements: Object.keys(M.ENTRANCES).map((k) => ({ motion: { animation: k }, exit: { animation: k } }))
    .concat(Object.keys(M.DRIFTS).map((d) => ({ drift: d }))) };
  assert.deepEqual(kf(E.motionCss()), kf(M.keyframesCss(every)));
  for (const type of M.TEXT_FX) for (const motion of [null, { animation: 'pop', delay: 1, duration: 0.5 }]) {
    assert.equal(E.entranceEnd({ motion, text_fx: { type, spread: 0.7 } }), M.entranceEnd({ motion, textFx: { type, spread: 0.7 } }));
  }
});

test('a trend line draws its numbers, stays inside its box, and matches the editor', async () => {
  const T = require('../lib/slide-trend');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'st-trend-')), 'm.mjs');
  fs.writeFileSync(file, fs.readFileSync(path.join(__dirname, '../../frontend/js/slide-motion.js'), 'utf8'));
  const E = await import(pathToFileURL(file).href);
  for (const [text, wave] of [['1, 9, 2, 8', true], ['-3.5 4', false], ['5, 5, 5', true]]) {
    const d = T.trendPath(text, 30, 6, wave);
    assert.equal(E.trendPath(text, 30, 6, wave), d);
    const ys = [...d.matchAll(/ (-?[\d.]+)/g)].map((m) => Number(m[1]));
    assert.ok(Math.min(...ys) >= 0 && Math.max(...ys) <= 6, text);
  }
  const html = (text, over = {}) => S.renderSlideHtml(slide([el({ kind: 'trend', box: { x: 5, y: 5, w: 30, h: 10 }, style: { color: '#38BDF8' }, ...over })], text));
  assert.match(html('1, 2, 3'), /<path d="M[^"]+" fill="none" stroke="#38BDF8"/);
  assert.ok(!html('1, 2, 3').includes('data-st-wave'));
  assert.ok(html('1, 2, 3', { wave: true }).includes(T.WAVE_SCRIPT));
  assert.ok(html('"><script>alert(1)</script>').includes('class="ph"'), 'not enough numbers: the quiet placeholder');
  assert.ok(!html('1 2 "><script>alert(9)</script>').includes('alert('), 'the text itself is never written out');
  const saved = normalizeDeck({ slides: [{ id: 's', name: 'S', dwell_sec: 5, ...slide([el({ kind: 'trend', wave: true })], '1,2') }] }).slides[0];
  assert.equal(saved.template.elements[0].wave, true);
});

const CHROME = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p));
let pp = null;
try { pp = require('puppeteer-core'); } catch { /* not installed: skipped below */ }

test('in a browser: pieces move in turn, joined scripts stay whole, numbers land exactly', { skip: !CHROME || !pp }, async () => {
  const b = await pp.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  try {
    const run = async (elements, text, fn) => {
      const p = await b.newPage();
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.setContent(S.renderSlideHtml(slide(elements, text)));
      const r = await p.evaluate(fn);
      assert.deepEqual(errors, []);
      await p.close();
      return r;
    };
    const pieces = () => { const e = document.querySelector('[data-st-fx]');
      return { text: e.textContent, own: e.style.animationName, delays: [...e.querySelectorAll('span')].filter((x) => x.style.animationName).map((x) => parseFloat(x.style.animationDelay)) }; };
    const fx = (type, spread) => [el({ text_fx: { type, spread } })];
    assert.deepEqual(await run(fx('words', 1), 'One  two\nthree', pieces), { text: 'One  two\nthree', own: 'none', delays: [0.5, 1, 1.5] });
    const letters = await run(fx('letters', 1), 'Hi 👋!', pieces);
    assert.equal(letters.text, 'Hi 👋!');
    assert.equal(letters.delays.length, 4);
    assert.equal((await run(fx('letters', 1), 'مرحبا بكم', pieces)).delays.length, 2);
    const count = (text) => run([el({ motion: { animation: 'fade', delay: 1.5, duration: 0.2 }, text_fx: { type: 'count', spread: 0.3 } })], text, () => new Promise((done) => {
      const e = document.querySelector('[data-st-fx]'), first = e.textContent;
      setTimeout(() => done([first, e.textContent]), 2400);
    }));
    assert.deepEqual(await count('$12,480.50 and 98.6% of 1.284'), ['$0.00 and 0.0% of 0', '$12,480.50 and 98.6% of 1.284']);
    const wheel = await run(fx('wheel', 4), 'One\nTwo\nThree\nFour', () => {
      const all = document.getAnimations().filter((a) => /^st-wheel/.test(a.animationName));
      const lines = [...document.querySelector('[data-st-fx]').children].slice(1);
      return [0.4, 2.2, 4.4].map((t) => { all.forEach((a) => { a.pause(); a.currentTime = t * 1000; });
        return lines.filter((l) => getComputedStyle(l).opacity === '1').map((l) => l.textContent).join(); });
    });
    assert.deepEqual(wheel, ['One', 'Two', 'Four']);
    const wave = await run([el({ kind: 'trend', wave: true, motion: null, box: { x: 5, y: 5, w: 30, h: 10 } })], '1, 5, 2', () => new Promise((done) => {
      const p = document.querySelector('[data-st-wave]'), a = p.getAttribute('d');
      setTimeout(() => done([a !== p.getAttribute('d'), /NaN/.test(p.getAttribute('d'))]), 600);
    }));
    assert.deepEqual(wave, [true, false]);
    assert.deepEqual(await count('Room 007'), ['Room 007', 'Room 007']);
  } finally { await b.close(); }
});
