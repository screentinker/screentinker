'use strict';

/*
 * Arabic, the first right-to-left dashboard language:
 *   - the page's dir follows the language, both ways;
 *   - tn() uses Arabic's own plural forms, and still falls back where one is missing;
 *   - placeholders survive in every translated string;
 *   - a slide marks right-to-left text with dir="auto", and every other slide renders as before.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FE = path.join(__dirname, '..', '..', 'frontend', 'js');
const load = (f) => import(pathToFileURL(path.join(FE, f)).href);

const attrs = {};
globalThis.localStorage = {
  m: new Map([['rd_lang', 'en']]),
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; },
  setItem(k, v) { this.m.set(k, String(v)); },
  removeItem(k) { this.m.delete(k); },
};
globalThis.document = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } };
globalThis.window = { dispatchEvent() {}, addEventListener() {} };
globalThis.HashChangeEvent = globalThis.HashChangeEvent || class extends Event {};

test('<html dir> follows the language, and goes back to ltr', async () => {
  const i18n = await load('i18n.js');
  assert.deepEqual(attrs, { lang: 'en', dir: 'ltr' });
  i18n.setLanguage('ar');
  assert.deepEqual(attrs, { lang: 'ar', dir: 'rtl' });
  assert.equal(i18n.isRtl(), true);
  i18n.setLanguage('de');
  assert.deepEqual(attrs, { lang: 'de', dir: 'ltr' });
});

test('Arabic counts use their own plural forms', async () => {
  const i18n = await load('i18n.js');
  i18n.setLanguage('ar');
  const n = (c) => i18n.tn('dashboard.devices_count', c);
  assert.equal(n(1), 'جهاز واحد');
  assert.equal(n(2), 'جهازان');
  assert.equal(n(3), '3 أجهزة');
  assert.equal(n(11), '11 جهازًا');
  assert.equal(n(100), '100 جهاز');
  // No _many for this one: X_other answers.
  assert.equal(i18n.tn('dashboard.wall.tiles', 11), '11 شاشة');
  i18n.setLanguage('en');
  assert.equal(i18n.tn('dashboard.devices_count', 2), '2 devices');
});

test('every Arabic string keeps the English placeholders', async () => {
  const en = (await load('i18n/en.js')).default;
  const ar = (await load('i18n/ar.js')).default;
  const ph = (s) => [...new Set(s.match(/\{\w+\}/g) || [])].sort();
  for (const [k, v] of Object.entries(ar)) {
    const base = en[k] ?? en[k.replace(/_(two|few|many)$/, '_other')];
    assert.equal(typeof base, 'string', `${k} exists in English`);
    // "One device" and "two devices" are words in Arabic, so the number itself may go.
    const want = /_(one|two)$/.test(k) ? ph(base).filter((p) => !['{n}', '{count}'].includes(p)) : ph(base);
    const got = /_(one|two)$/.test(k) ? ph(v).filter((p) => !['{n}', '{count}'].includes(p)) : ph(v);
    assert.deepEqual(got, want, k);
  }
});

test('a slide marks right-to-left text only', () => {
  const { renderSlideHtml } = require('../lib/slide-render');
  const html = (text) => renderSlideHtml({
    template: { background: '#101820', elements: [{ slot: 'a', kind: 'head', box: { x: 5, y: 5, w: 50 } }] },
    fields: { a: text },
  });
  assert.match(html('مرحبا بكم!'), /<div class="e t" dir="auto" style=/);
  assert.doesNotMatch(html('Welcome!'), /dir="auto"/);
});

test('Arabic covers every English dashboard key', async () => {
  const en = (await load('i18n/en.js')).default;
  const ar = (await load('i18n/ar.js')).default;
  assert.deepEqual(Object.keys(en).filter((k) => !(k in ar)), []);
});

test('the room display is laid out right to left in Arabic only', () => {
  const vm = require('node:vm');
  const { renderRoomDisplay } = require('../lib/rooms/render');
  const run = (config, languages) => {
    const html = renderRoomDisplay({ widgetId: 'w1', origin: 'http://server', config });
    const root = {};
    const el = () => ({ style: {}, appendChild() {}, addEventListener() {} });
    vm.runInNewContext(/<script>([\s\S]*)<\/script>/.exec(html)[1], {
      document: { documentElement: root, getElementById: el, createElement: el },
      navigator: { languages }, location: { hash: '', search: '' },
      fetch: () => new Promise(() => {}), setInterval() {}, setTimeout() {}, clearTimeout() {},
    });
    return root;
  };
  assert.deepEqual(run({ language: 'ar' }, ['en']), { lang: 'ar' });
  assert.deepEqual(run({}, ['ar-EG', 'en']), { lang: 'ar' });
  assert.deepEqual(run({ language: 'de' }, ['ar']), { lang: 'de' });
  // Direction hangs on that lang in CSS: the script itself is on the offline-signed list.
  assert.match(renderRoomDisplay({ widgetId: 'w1', origin: 'http://server' }), /html:lang\(ar\) \{ direction:rtl; \}/);
});

test('a calendar data source speaks Arabic', async () => {
  const { resolveIcalData } = require('../lib/data-sources/ical-resolver');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//t//t//EN', 'BEGIN:VEVENT', 'UID:1',
    'DTSTART:20260601T080000Z', 'DTEND:20260601T090000Z', 'SUMMARY:x', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const out = await resolveIcalData({ ics_data: ics, locale: 'ar-SA', timezone: 'UTC' }, new Date('2026-06-01T08:30:00Z'));
  const text = JSON.stringify(out);
  assert.match(text, /مشغولة حتى 0?9:00/);
  assert.match(text, /اليوم/);
});

test('the web player has every string in Arabic', () => {
  const src = require('node:fs').readFileSync(path.join(__dirname, '../player/index.html'), 'utf8');
  const start = src.indexOf('const PLAYER_I18N = {');
  const table = new Function(`${src.slice(start, src.indexOf('const PLAYER_LANG', start))} return PLAYER_I18N;`)();
  const ph = (s) => (s.match(/\{\w+\}/g) || []).sort();
  assert.deepEqual(Object.keys(table.ar).sort(), Object.keys(table.en).sort());
  for (const k of Object.keys(table.en)) assert.deepEqual(ph(table.ar[k]), ph(table.en[k]), k);
});
