'use strict';

/*
 * #1009 "Kitchen wall" template pack (catalog/templates/kitchen-*): four slide templates for a family
 * dashboard. What is pinned here is what a reviewer cannot see in a screenshot:
 *
 *   - each folder packs with the real packer (the same validation `template-catalog.js build` and
 *     every server run), and every {{param:x}} it uses is declared, and every param is used;
 *   - every live value is a well-formed `{{ds:{{param:weather}}.<key>}}` whose key the Weather data
 *     source really produces, so no raw token or blank card reaches a wall;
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

test('kitchen wall: live values are {{ds:{{param:weather}}.key}} with keys the Weather source produces', () => {
  const weatherKeys = new Set(Object.keys(gallery.demoData(gallery.DEMO_WEATHER_SLUG)));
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

test('kitchen wall: renders through the real slide renderer, and sample text is marked and generic', () => {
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
  // The events list and countdowns are typed-in samples until a calendar source exists: say so on screen.
  const today = slideFor(load('kitchen-today'));
  assert.match(today.fields.sample_note, /^Sample/);
});
