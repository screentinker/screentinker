'use strict';

/*
 * QA tv2-2: the emergency alert card came out as a small box in the top-left corner on LG webOS 4-6
 * and Tizen 4 (Chrome 53-79), with words run together ("EXTREMEEmergency", "7:52Zapier") and the
 * expiry in Korean on an en-US webOS 4 TV, and a wall panel showing the right half of the frame
 * stayed black.
 *
 *   - `inset` is Chrome 87 and flex `gap` is Chrome 84: the card's CSS must use neither.
 *   - The expiry follows navigator.language (then languages[0]) when the engine can format it, else
 *     English; never toLocaleString([]), the engine's ICU default.
 *   - Browser (skips without Chrome): the slide covers the whole frame, a wall-sized one included,
 *     with the badge, event and footer spans separated.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { renderCard } = require('../lib/cap/card');
const { SKIP, launch } = require('./helpers/web-player-e2e');

const ALERT = {
  severity: 'Extreme', event: 'Emergency', headline: 'QA TV FIRE DRILL', instruction: 'Leave by the nearest exit.',
  description: 'This is a drill.', areaDesc: 'Building A', senderName: 'Zapier: emergency alerts',
  expires: '2026-12-13T13:52:00Z',
};
const html = renderCard([ALERT]);
const css = /<style>([\s\S]*?)<\/style>/.exec(html)[1].replace(/\/\*[\s\S]*?\*\//g, '');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];

test('no CSS an old TV engine drops: inset (Chrome 87) or flex gap (Chrome 84)', () => {
  assert.doesNotMatch(css, /(^|[;{\s])inset\s*:/, 'inset');
  assert.doesNotMatch(css, /(^|[;{\s])(row-|column-)?gap\s*:/, 'gap');
  const s = /\.s\{([^}]*)\}/.exec(css)[1];
  for (const side of ['top:0', 'right:0', 'bottom:0', 'left:0']) assert.ok(s.includes(side), side);
  assert.match(css, /\.ev\{[^}]*margin-left:/, 'event name is spaced from the badge');
  assert.match(css, /\.foot span\+span\{[^}]*margin-left:/, 'footer spans are spaced');
});

function runScript(nav, toLocaleSeen) {
  const time = { textContent: 'x', getAttribute: () => ALERT.expires };
  const RealDate = Date;
  class FakeDate extends RealDate {
    toLocaleString(loc, opts) { toLocaleSeen.push(loc); return super.toLocaleString('en-US', opts); }
  }
  vm.runInNewContext(script, {
    navigator: nav, Intl, Date: FakeDate, setInterval() {},
    document: { querySelectorAll: (q) => (q.startsWith('time') ? [time] : []) },
  });
  return time.textContent;
}

test('the expiry is formatted in the screen language, not the engine default', () => {
  const seen = [];
  runScript({ language: 'en-US', languages: ['en-US'] }, seen);
  assert.equal(seen[seen.length - 1], 'en-US');
  assert.ok(!seen.some((l) => Array.isArray(l)), 'never toLocaleString([])');
  const de = [];
  runScript({ language: 'de-DE' }, de);
  assert.equal(de[de.length - 1], 'de-DE');
});

test('no usable navigator language falls back to English', () => {
  const seen = [];
  runScript({ language: '' }, seen);
  assert.equal(seen[seen.length - 1], 'en');
  const bad = [];
  runScript({ language: 'not a tag!!' }, bad);
  assert.equal(bad[bad.length - 1], 'en');
});

test('browser: the card covers the frame, also a wall-sized one, with the words separated', { skip: SKIP, timeout: 60000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    for (const [w, h] of [[1920, 1080], [3840, 1080], [720, 1280]]) {
      await page.setViewport({ width: w, height: h });
      await page.setContent(html);
      const r = await page.evaluate(() => {
        const b = document.querySelector('section.s').getBoundingClientRect();
        const box = (sel) => document.querySelector(sel).getBoundingClientRect();
        return { x: b.left, y: b.top, w: b.width, h: b.height, sevRight: box('.sev').right, evLeft: box('.ev').left,
          foot: [...document.querySelectorAll('.foot span')].map((e) => { const q = e.getBoundingClientRect(); return { left: q.left, right: q.right }; }) };
      });
      assert.deepEqual([r.x, r.y, r.w, r.h], [0, 0, w, h], `slide fills ${w}x${h}`);
      assert.ok(r.evLeft - r.sevRight > 10, 'badge and event are apart');
      assert.ok(r.foot.length === 2 && r.foot[1].left - r.foot[0].right > 10, 'footer spans are apart: ' + JSON.stringify(r.foot));
    }
  } finally {
    await browser.close();
  }
});
