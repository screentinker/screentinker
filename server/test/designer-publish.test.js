'use strict';
// What the Designer publishes: the page is taken from the source of frontend/js/views/designer.js and run here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../../frontend/js/views/designer.js'), 'utf8');
const cut = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

function published(elements, { fail = false } = {}) {
  const asked = [];
  const ctx = vm.createContext({
    elements, bgImageDataUrl: null, bgValue: '#000', URLSearchParams, Map, Promise, Date, String, Number, encodeURIComponent, btoa,
    esc: (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
    api: { get: async (u) => { asked.push(u); if (fail) throw new Error('422'); return { svg: '<svg/>' }; } },
  });
  vm.runInContext(cut('const qrImages', 'function addElement(') + cut('function generateInnerHTML()', 'function generateHTML()'), ctx);
  return { asked, load: () => vm.runInContext('loadQrCodes()', ctx), html: () => vm.runInContext('generateInnerHTML()', ctx) };
}

test('a QR code is part of the published page', async () => {
  const d = published([{ type: 'qr', x: 80, y: 70, size: 15, data: 'https://example.com/?a=1&b=2', fgColor: '#123456', bgColor: '#FFFFFF' }]);
  assert.equal(await d.load(), true);
  assert.match(d.html(), /<img src="data:image\/svg\+xml;base64,PHN2Zy8\+"[^>]*left:80%;top:70%;width:15%/);
  const q = new URL('http://x' + d.asked[0]).searchParams;
  assert.equal(q.get('text'), 'https://example.com/?a=1&b=2'); assert.equal(q.get('fg'), '#123456');
});

test('an old white-on-black code is drawn dark on light', async () => {
  const d = published([{ type: 'qr', x: 1, y: 1, size: 15, data: 'x', fgColor: '#FFFFFF', bgColor: '#000000' }]);
  await d.load();
  const q = new URL('http://x' + d.asked[0]).searchParams;
  assert.deepEqual([q.get('fg'), q.get('bg')], ['#000000', '#FFFFFF']);
});

test('a code that cannot be drawn stops the publishing', async () => {
  assert.equal(await published([{ type: 'qr', data: 'x'.repeat(9000) }], { fail: true }).load(), false);
  assert.match(src, /if \(!\(await loadQrCodes\(\)\)\) \{[^}]*return; \}/);
});

test('clock and countdown are filled in at once, and a countdown ends at midnight where the screen is', () => {
  const html = published([{ type: 'countdown', x: 0, y: 0, fontSize: 48, color: '#fff', targetDate: '2999-01-02', label: 'L' },
    { type: 'clock', x: 0, y: 0, fontSize: 48, color: '#fff', format: '24h' }]).html();
  const text = {}, asked = [];
  class Clock extends Date { constructor(...a) { super(...a); if (a.length) asked.push(a[0]); } }
  const ctx = vm.createContext({ setTimeout: () => 0, Date: Clock, Math, document: { getElementById: (id) => (text[id] ||= { textContent: '' }) } });
  for (const [, js] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(js, ctx);
  assert.match(text.cd0.textContent, /^\d+d \d+h \d+m$/); assert.match(text.c1.textContent, /^\d\d:\d\d$/);
  assert.deepEqual(asked, ['2999-01-02T00:00']);
  // reconstructDesign() reads the date back into a date field.
  assert.match(src, /targetDate: \(\(sc\.match\([^\n]+replace\('T00:00', ''\)/);
});

test('changing a value does not build the panel again under the cursor', () => {
  assert.match(cut('fields.querySelectorAll(\'[data-prop]\')', 'function updateLayers()'), /redrawKeepingPanel\(\)/);
});
