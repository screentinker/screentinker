'use strict';

/*
 * #1009 "Kitchen wall" template pack (catalog/templates/kitchen-*): four slide templates for a family
 * dashboard. What is pinned here is what a reviewer cannot see in a screenshot:
 *
 *   - each folder packs with the real packer (the same validation `template-catalog.js build` and
 *     every server run), and every {{param:x}} it uses is declared, and every param is used;
 *   - every live value is a well-formed `{{ds:{{param:weather}}.<key>}}` whose key the real Weather
 *     resolver (lib/data-sources/weather-resolver.js) emits, so no raw token or blank card reaches a wall;
 *   - every param at its longest allowed length still fits: an estimate of each text element's height
 *     (slide text has no height and no clipping, so wrapped text grows down) keeps it above whatever
 *     sits below it and inside its card;
 *   - ⚠️ the real accessibility checker (lib/a11y/slides) finds NOTHING above a note, for the default
 *     colours AND the alternate light/dark palette each manifest documents, on a 55" TV across a
 *     kitchen (3 m) and on a 10" tablet at arm's length (0.6 m). A failure prints the slot and text.
 */

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'st-kitchen-'));

const { test } = require('node:test');
const assert = require('node:assert/strict');

const pkg = require('../lib/templates/package');
const render = require('../lib/templates/render');
const gallery = require('../lib/templates/gallery');
const slideRender = require('../lib/slide-render');
const L = require('../lib/a11y/legibility');
const { resolveWeatherData, WEATHER_TEXT } = require('../lib/data-sources/weather-resolver');
const { checkSlide } = require('../lib/a11y/slides');

const ROOT = path.join(__dirname, '..', '..', 'catalog', 'templates');
const IDS = ['kitchen-today', 'kitchen-photo-frame', 'kitchen-dinner-board', 'kitchen-night'];

/*
 * The other half of "light/dark": the palette each manifest's background help text recommends. Kept
 * here AND checked against the help text below, so the advice an operator reads is the advice tested.
 */
const ALT = {
  'kitchen-today': { background: '#111820', card_color: '#1D2833', text_color: '#F4EEE3', accent: '#F2B36B' },
  'kitchen-photo-frame': { background: '#EFE8DC', frame_color: '#FFFFFF', text_color: '#1E2A32', accent: '#9A3F18' },
  'kitchen-dinner-board': { background: '#111820', card_color: '#1D2833', rule_color: '#3A4754', text_color: '#F4EEE3', accent: '#F2B36B' },
  'kitchen-night': { background: '#1A140F', text_color: '#F0C79B', accent: '#C2A487' },
};

const VIEWS = (() => {
  const tv = L.screenSize(55, 1920, 1080);
  // A 16:10 tablet shows a 16:9 slide letterboxed at its full width.
  const tab = L.screenSize(10.1, 1920, 1200);
  return [
    { name: '55in TV at 3 m', distanceM: 3, widthMm: tv.widthMm },
    { name: '10in tablet at 0.6 m', distanceM: 0.6, widthMm: tab.widthMm },
  ];
})();

function readDir(dir) {
  const files = {};
  (function walk(d, rel) {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(path.join(d, ent.name), r);
      else if (!(rel === '' && ent.name === 'manifest.json')) files[r] = fs.readFileSync(path.join(d, ent.name));
    }
  })(dir, '');
  return files;
}

function load(id) {
  const dir = path.join(ROOT, id);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const bytes = pkg.buildPackageBytes(manifest, readDir(dir));
  const parsed = pkg.parsePackageBytes(bytes);
  return { dir, manifest: parsed.manifest, files: parsed.files, raw: fs.readFileSync(path.join(dir, 'template.json'), 'utf8') };
}

/** The slide a screen would get: defaults (plus overrides), the demo weather source bound and resolved. */
function slideFor(t, overrides = {}) {
  const values = render.lenientValues(t.manifest, { ...gallery.demoValues(t.manifest), ...overrides }, { files: t.files });
  const s = render.buildSlideConfig({ manifest: t.manifest, files: t.files }, values);
  const weather = gallery.demoData(gallery.DEMO_WEATHER_SLUG);
  const resolve = (slug, key) => (slug === gallery.DEMO_WEATHER_SLUG ? weather[key] : undefined);
  for (const [k, v] of Object.entries(s.fields)) s.fields[k] = slideRender.interpolateDataSources(v, resolve);
  return s;
}

test('kitchen wall: every template packs with the real packer, landscape slide, tagged for the Home filter', () => {
  for (const id of IDS) {
    const t = load(id);
    assert.equal(t.manifest.id, id);
    assert.equal(t.manifest.kind, 'slide');
    assert.equal(t.manifest.license, 'MIT');
    assert.ok(pkg.SPDX_ALLOWED.has(t.manifest.license));
    assert.deepEqual(t.manifest.orientation, ['landscape']);
    assert.ok(t.manifest.tags.includes('home') && t.manifest.tags.includes('family'), id);
    for (const f of ['LICENSE', 'README.md', 'thumbnail.png', 'template.json']) assert.ok(t.files.has(f), `${id} has ${f}`);
    const thumb = t.files.get('thumbnail.png');
    assert.ok(thumb.length <= 200 * 1024, `${id} thumbnail is ${thumb.length} bytes (catalog limit 200 KB)`);
    assert.equal(thumb.subarray(1, 4).toString(), 'PNG', `${id} thumbnail is a PNG`);
    assert.deepEqual(gallery.categoriesFor(t.manifest), ['home'], `${id} lands in the Home & Family filter`);
  }
});

test('kitchen wall: every {{param:x}} is declared and every param is used', () => {
  for (const id of IDS) {
    const t = load(id);
    const declared = new Set(t.manifest.params.map((p) => p.name));
    const used = new Set([...t.raw.matchAll(/\{\{param:([a-z0-9_]+)\}\}/g)].map((m) => m[1]));
    for (const u of used) assert.ok(declared.has(u), `${id}: {{param:${u}}} is not declared`);
    for (const d of declared) assert.ok(used.has(d), `${id}: param "${d}" is declared but never used`);
  }
});

/** The keys the real Weather resolver emits, from a canned Open-Meteo answer (nothing is fetched). */
async function realWeatherKeys() {
  const forecast = {
    current: { time: '2026-09-29T14:15', temperature_2m: 17.6, apparent_temperature: 16.2, relative_humidity_2m: 71, wind_speed_10m: 12.4, weather_code: 3 },
    daily: {
      time: ['2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'],
      weather_code: [3, 61, 0, 95, 71, 45],
      temperature_2m_max: [18, 15, 20, 17, 2, 11],
      temperature_2m_min: [10, 8, 7, 10, -4, 4],
      precipitation_probability_max: [10, 80, 0, 95, 60, 5],
    },
  };
  const fetch = async (url) => {
    if (new URL(url).hostname !== 'api.open-meteo.com') throw new Error(`unexpected fetch ${url}`);
    return { text: JSON.stringify(forecast) };
  };
  const data = await resolveWeatherData({ latitude: 52.52, longitude: 13.41, location: 'Berlin' }, { fetch, now: new Date('2026-09-29T12:00:00Z') });
  return new Set(Object.keys(data));
}

test('kitchen wall: live values are {{ds:{{param:weather}}.key}} with keys the Weather source produces', async () => {
  const weatherKeys = await realWeatherKeys();
  assert.ok(weatherKeys.has('temperature') && weatherKeys.has('day0_high'), 'the canned resolver run produced weather');
  for (const id of IDS) {
    const t = load(id);
    const refs = t.raw.split('{{ds:').length - 1;
    const strict = [...t.raw.matchAll(/\{\{ds:\{\{param:([a-z0-9_]+)\}\}\.([a-zA-Z0-9_]+)\}\}/g)];
    assert.equal(strict.length, refs, `${id}: every {{ds: must be exactly {{ds:{{param:<source>}}.<key>}}`);
    for (const [, param, key] of strict) {
      const p = t.manifest.params.find((x) => x.name === param);
      assert.equal(p && p.type, 'data_source', `${id}: {{ds:}} must go through a data_source param`);
      assert.equal(p.required, true, `${id}: a data_source param a slide reads must be required`);
      assert.ok(weatherKeys.has(key), `${id}: the Weather source has no key "${key}"`);
    }
    // Bound and resolved, nothing is left as a token and no weather slot is blank.
    const s = slideFor(t);
    for (const [k, v] of Object.entries(s.fields)) {
      assert.ok(!String(v).includes('{{'), `${id}.${k} still has a token: ${v}`);
      if (k.startsWith('weather_')) assert.ok(String(v).trim(), `${id}.${k} is blank with demo weather`);
    }
  }
  assert.equal(load('kitchen-today').raw.includes('{{ds:'), true, 'Today reads the weather');
  assert.ok(load('kitchen-today').manifest.tags.includes('data-source'), 'Today is tagged data-source, for the gallery\'s Live data chip');
});

test('⚠️ kitchen wall: the accessibility checker passes, default and alternate palettes, TV and tablet', () => {
  const failures = [];
  for (const id of IDS) {
    const t = load(id);
    // The alternate palette is the one the manifest tells the operator to use.
    const help = t.manifest.params.find((p) => p.name === 'background').help || '';
    for (const [k, c] of Object.entries(ALT[id])) assert.ok(help.includes(c), `${id}: background help should recommend ${k} ${c}`);
    for (const [palette, overrides] of [['default', {}], ['alternate', ALT[id]]]) {
      const s = slideFor(t, overrides);
      for (const view of VIEWS) {
        for (const i of checkSlide(s, view)) {
          if (i.severity !== 'note') failures.push(`${id} ${palette} ${view.name}: ${i.code} ${i.where && i.where.slot} ${JSON.stringify(i.values)} "${i.text}"`);
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('kitchen wall: no text sits over the photo, so the photo frame is fully checkable', () => {
  const s = slideRender.normalizeSlide(slideFor(load('kitchen-photo-frame')));
  const photo = s.elements.find((e) => e.kind === 'image');
  assert.ok(photo);
  for (const e of s.elements) {
    if (!['head', 'body', 'stat', 'clock', 'date', 'countdown'].includes(e.kind)) continue;
    assert.ok(e.x >= photo.x + photo.w, `${e.slot} starts at x=${e.x}, inside the photo`);
  }
});

test('kitchen wall: renders through the real slide renderer, and no em dashes in the pack', () => {
  for (const id of IDS) {
    const t = load(id);
    const html = slideRender.renderSlideHtml(slideFor(t), { resolveImage: render.slideImageResolver({ manifest: t.manifest, files: t.files }) });
    assert.match(html, /<html/i);
    if (id === 'kitchen-photo-frame') assert.match(html, /data:image\/svg\+xml/, 'the bundled sample photo is inlined');
    // House style: no em dashes anywhere in the pack.
    for (const [p, b] of [...t.files.entries(), ['manifest.json', fs.readFileSync(path.join(t.dir, 'manifest.json'))]]) {
      if (/\.(json|md|svg|txt)$|^(LICENSE|NOTICE)$/.test(p)) assert.ok(!b.toString('utf8').includes('—'), `${id}/${p} has an em dash`);
    }
  }
});

/*
 * ⚠️ FIT AT EVERY ALLOWED LENGTH. Slide text (.t) has no height and no clipping and wraps with
 * pre-wrap/break-word at line-height 1.08, so a long value grows DOWN into whatever is below it. This
 * fills every text param to its manifest max with ordinary words and estimates each text element's
 * height from a per-font average advance, then checks the element ends above the next element below
 * it in the same column and inside its card (or the stage).
 *
 * The advance widths (em per character) were measured from the bundled fonts (server/fonts/*.woff2,
 * fontTools, at the weights used here) over mixed English text: Inter 0.475-0.484, Archivo
 * 0.467-0.489, Oswald 0.386-0.399. The estimate rounds them UP, so it errs towards "does not fit".
 * It is an estimate, not a layout engine: a line of capitals or very wide words can still run longer.
 */
const EM_PER_CHAR = { inter: 0.5, archivo: 0.5, oswald: 0.41 };
const LINE_HEIGHT = 1.08;
const STAGE_H_CQW = 100 * 9 / 16; // a 16:9 stage is 56.25cqw tall; y and h are % of it
const FILLER = 'Soccer practice after school then pizza with grandma and the kids at the lake ';
const filler = (n) => FILLER.repeat(Math.ceil(n / FILLER.length)).slice(0, n).trimEnd();
// The longest thing a live element shows: a German countdown is the widest of the translated units.
const LIVE_TEXT = {
  clock: '12:59 AM',
  date: 'Wednesday, September 30, 2027',
  countdown: '365\u00a0Tg. 23\u00a0Std. 59\u00a0Min.',
};

/** Lines a greedy word wrap gives at `perLine` characters, with a too-long word broken (break-word). */
function wrappedLines(text, perLine) {
  let lines = 0;
  for (const para of String(text).split('\n')) {
    let cur = 0;
    lines += 1;
    for (const word of para.split(' ')) {
      let len = word.length;
      const need = cur ? cur + 1 + len : len;
      if (need <= perLine) { cur = need; continue; }
      if (cur) lines += 1;
      while (len > perLine) { len -= perLine; lines += 1; }
      cur = len;
    }
  }
  return lines;
}

/** Every text element of the slide with its estimated bottom (% of stage height). */
function estimate(slide) {
  const n = slideRender.normalizeSlide(slide);
  const out = [];
  for (const e of n.elements) {
    if (!['head', 'body', 'stat', 'clock', 'date', 'countdown'].includes(e.kind)) continue;
    const em = EM_PER_CHAR[e.style.font];
    assert.ok(em, `${e.slot}: no advance width for font ${e.style.font}`);
    const texts = [String(n.fields[e.slot] || '')];
    if (LIVE_TEXT[e.kind]) texts.push(LIVE_TEXT[e.kind]);
    const perLine = Math.max(1, Math.floor(e.w / (e.style.size * em)));
    const lines = Math.max(...texts.map((t) => (t ? wrappedLines(t, perLine) : 0)));
    out.push({ e, lines, bottom: e.y + (lines * e.style.size * LINE_HEIGHT / STAGE_H_CQW) * 100 });
  }
  return { all: n.elements, text: out };
}

test('⚠️ kitchen wall: every text element fits at the longest value each param allows', () => {
  const longestCondition = Object.values(WEATHER_TEXT)
    .flatMap((t) => Object.values(t.conditions || {}))
    .filter((c) => /^[\x20-\u024f]+$/.test(c)) // Latin scripts: CJK/Devanagari lines are shorter
    .sort((a, b) => b.length - a.length)[0];
  const weather = { icon: '\u2601\ufe0f', temperature: -12, condition: longestCondition, day0_high: 104, day0_low: -12 };
  const failures = [];
  for (const id of IDS) {
    const t = load(id);
    const longest = {};
    for (const p of t.manifest.params) {
      if ((p.type === 'text' || p.type === 'textarea') && p.max) longest[p.name] = filler(p.max);
    }
    if ('units_label' in longest) longest.units_label = '\u00b0F';
    const values = render.lenientValues(t.manifest, { ...gallery.demoValues(t.manifest), ...longest }, { files: t.files });
    for (const [k, v] of Object.entries(longest)) assert.equal(values[k], v, `${id}.${k} is used at its full length`);
    const s = render.buildSlideConfig({ manifest: t.manifest, files: t.files }, values);
    for (const [k, v] of Object.entries(s.fields)) s.fields[k] = slideRender.interpolateDataSources(v, (_, key) => weather[key]);
    const { all, text } = estimate(s);
    const overlaps = (a, b) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01;
    for (const { e, lines, bottom } of text) {
      const card = all.find((b) => b.kind === 'box' && b.h != null && b !== e
        && e.x >= b.x && e.x < b.x + b.w && e.y >= b.y && e.y < b.y + b.h);
      const limit = card ? card.y + card.h : 100;
      if (bottom > limit + 0.01) failures.push(`${id}.${e.slot}: ${lines} line(s) end at ${bottom.toFixed(1)}%, past ${card ? card.slot : 'the stage'} (${limit}%)`);
      for (const b of all) {
        if (b === e || b === card || b.y <= e.y || !overlaps(e, b)) continue;
        if (bottom > b.y + 0.01) failures.push(`${id}.${e.slot}: ${lines} line(s) end at ${bottom.toFixed(1)}%, into ${b.slot} at ${b.y}%`);
      }
    }
  }
  assert.deepEqual(failures, []);
});
