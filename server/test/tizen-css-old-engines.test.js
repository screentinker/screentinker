'use strict';

/*
 * qa-tv-4: on Tizen 4.0 the pairing card ran from the top edge to the bottom edge of a 1080p screen
 * (title clipped, page scrolled) while Tizen 7.0 showed it with margins.
 *
 * The root size was `font-size: clamp(7px, 0.926vmin, 56px)`. Tizen 4.0 is Chromium 56; clamp()
 * arrived in Chrome 79, so the declaration was dropped and 1rem became the default 16px instead of
 * 10px. Everything on the card is rem, so it all came out 1.6x too big.
 *
 * This resolves the root font size the way a Chromium 56 engine would: declarations that use a CSS
 * function it does not have are dropped, media queries are evaluated for the viewport.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'css', 'style.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

const CHROME56_UNSUPPORTED = /\b(clamp|min|max)\(/;   // CSS math functions: Chrome 79

function mediaMatches(q, w, h) {
  return q.split(/\band\b/).every((part) => {
    const m = /\(\s*(min|max)-(width|height)\s*:\s*(\d+)px\s*\)/.exec(part);
    if (!m) return /^\s*$/.test(part);
    const v = m[2] === 'width' ? w : h;
    return m[1] === 'min' ? v >= Number(m[3]) : v <= Number(m[3]);
  });
}

// The `html { font-size }` that wins at w x h on an engine without CSS math functions, in px.
function rootFontPx(w, h) {
  let px = 16;   // the engine default when no rule applies
  const apply = (body) => {
    const m = /font-size\s*:\s*([^;}]+)/.exec(body);
    if (!m || CHROME56_UNSUPPORTED.test(m[1])) return;   // dropped as invalid
    const v = m[1].trim();
    let r = /^([\d.]+)px$/.exec(v);
    if (r) { px = Number(r[1]); return; }
    r = /^([\d.]+)vmin$/.exec(v);
    if (r) { px = Number(r[1]) * Math.min(w, h) / 100; return; }
    throw new Error('unhandled root font-size: ' + v);
  };
  // Top level and @media blocks, in source order (later wins, as in the cascade).
  const re = /@media([^{]+)\{((?:[^{}]*\{[^}]*\})*)\s*\}|(^|})\s*html\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(CSS))) {
    if (m[1] !== undefined) {
      if (!mediaMatches(m[1], w, h)) continue;
      const inner = /(?:^|})\s*html\s*\{([^}]*)\}/.exec(m[2]);
      if (inner) apply(inner[1]);
    } else {
      apply(m[4]);
    }
  }
  return px;
}

test('THE BUG: on Chromium 56 the root is 10px at 1080p, not the 16px default', () => {
  assert.equal(Math.round(rootFontPx(1920, 1080)), 10, 'a dropped root rule makes every rem 1.6x too big');
});

test('720p gets the 7px floor, 4K and 8K scale up, portrait follows the short side', () => {
  assert.equal(rootFontPx(1280, 720), 7);
  assert.equal(Math.round(rootFontPx(3840, 2160)), 20);
  assert.equal(Math.round(rootFontPx(7680, 4320)), 40);
  assert.equal(Math.round(rootFontPx(1080, 1920)), 10);
});

test('nothing in the Tizen stylesheet needs an engine newer than Tizen 4.0 (Chromium 56)', () => {
  // Each of these is silently dropped there, which is how this bug hid: it looked fine on 7.0.
  const decls = CSS.split(/[;{}]/).map((d) => d.trim()).filter(Boolean);
  const bad = decls.filter((d) => CHROME56_UNSUPPORTED.test(d) || /^(row-|column-)?gap\s*:/.test(d) || /^inset\s*:/.test(d));
  assert.deepEqual(bad, [], 'clamp()/min()/max() (Chrome 79), flex gap (84) and inset (87) are not on Tizen 4.0');
});

test('the pairing card fits a 1080p and a 720p screen with room to spare', () => {
  // The card's height in rem, from the rules that size it (padding, h1, sub, code, hints, QR, status,
  // button). An estimate, but one that tracks the stylesheet: change a size and this follows it.
  const rem = (sel, prop) => {
    const m = new RegExp(sel.replace(/[.#]/g, '\\$&') + '\\s*\\{[^}]*\\b' + prop + '\\s*:\\s*([^;}]+)').exec(CSS);
    assert.ok(m, `${sel} { ${prop} } found`);
    return m[1].trim().split(/\s+/).map((v) => Number(v.replace('rem', '')));
  };
  const lh = 1.2;
  const [padV] = rem('.card', 'padding');
  const code = rem('.code', 'font-size')[0] * lh + 2 * rem('.code', 'margin')[0];
  const h1 = rem('.card h1', 'font-size')[0] * lh + rem('.card h1', 'margin-bottom')[0];
  const sub = rem('.sub', 'font-size')[0] * lh + rem('.sub', 'margin-bottom')[0];
  const hint = rem('.hint', 'font-size')[0] * rem('.hint', 'line-height')[0];
  const qr = rem('.pair-qr', 'margin-top')[0] + 26 /* ~260px canvas at 1080p */ + 1 + hint;
  const status = rem('.status', 'margin-top')[0] + rem('.status', 'min-height')[0];
  const btn = rem('button.ghost', 'margin-top')[0] + rem('button.ghost', 'font-size')[0] * lh + 2 * rem('button.ghost', 'padding')[0];
  const cardRem = 2 * padV + h1 + sub + code + 2 * hint + qr + status + btn;
  for (const [w, h] of [[1920, 1080], [1280, 720]]) {
    const px = cardRem * rootFontPx(w, h);
    assert.ok(px < h * 0.92, `card ~${Math.round(px)}px on a ${h}px-tall screen`);
  }
});

/*
 * QA tv2-5: a Tizen 4.0 wall panel showed horizontal and vertical scrollbars over the content: the
 * wall-mode #stage is 200vw wide and Chromium 56 painted viewport scrollbars for it although html and
 * body had overflow:hidden. The fixed body clips the stage, and scrollbars are hidden as well.
 */
test('qa tv2-5: a wall-sized stage does not overflow the viewport (fixed body, no scrollbars)', () => {
  const body = /(^|})\s*body\s*\{([^}]*)\}/.exec(CSS);
  assert.ok(body && /position\s*:\s*fixed/.test(body[2]), 'body is position: fixed');
  for (const side of ['top', 'right', 'bottom', 'left']) assert.match(body[2], new RegExp(side + '\\s*:\\s*0'));
  assert.match(CSS, /::-webkit-scrollbar\s*\{[^}]*display\s*:\s*none/);
});

const { SKIP, launch } = require('./helpers/web-player-e2e');
test('qa tv2-5 browser: the wall stage at 200vw leaves no scroll range and no scrollbar gutter', { skip: SKIP, timeout: 60000 }, async () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'css', 'style.css'), 'utf8');
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body>
      <div id="stage" class="screen stage wall-mode" style="position:absolute;left:-100vw;top:0;width:200vw;height:100vh"><img class="cover" style="background:red"></div>
      <div id="pip" style="position:fixed;left:0;top:0;width:10px;height:10px"></div></body></html>`);
    const r = await page.evaluate(() => ({
      cw: document.documentElement.clientWidth, ch: document.documentElement.clientHeight,
      sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight,
      iw: innerWidth, ih: innerHeight,
      stageLeft: document.getElementById('stage').getBoundingClientRect().left,
      pip: document.getElementById('pip').getBoundingClientRect().left,
    }));
    assert.equal(r.cw, r.iw, 'no vertical scrollbar gutter');
    assert.equal(r.ch, r.ih, 'no horizontal scrollbar gutter');
    assert.ok(r.sw <= r.cw && r.sh <= r.ch, `no scroll range: ${JSON.stringify(r)}`);
    assert.equal(r.stageLeft, -1280, 'the stage keeps its wall offset');
    assert.equal(r.pip, 0, 'fixed layers stay on the viewport');
  } finally {
    await browser.close();
  }
});
