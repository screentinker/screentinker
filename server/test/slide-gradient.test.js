'use strict';
/*
 * Gradient fills on slide panels: what is stored, what is rendered, that the editor draws the same
 * thing the screens do, and that the accessibility check reads the colour actually under the text.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const R = require('../lib/slide-render');
const { normalizeDeck } = require('../lib/slide-deck');
const { checkSlide } = require('../lib/a11y/slides');
const L = require('../lib/a11y/legibility');

const loadEditor = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'frontend', 'js', 'components', 'slide-gradient.js')).href);

const panel = (style, kind = 'box') => ({ slot: 'p', kind, box: { x: 0, y: 0, w: 100, h: 100 }, style });
const slide = (elements, fields = {}, extra = {}) => ({ template: { background: '#FFFFFF', aspect: '16:9', elements, ...extra }, fields });
const styleAttr = (html) => {
  const m = /<div class="e" style="([^"]*)"><\/div>/.exec(html);
  assert.ok(m, 'panel div rendered');
  return m[1];
};

/* ---------------------------------------------------------------- normalize */

test('a gradient is kept on a panel, bounded, and dropped everywhere else', () => {
  const g = { type: 'linear', color: '#00ff00', angle: 90, start_opacity: 0.8, end_opacity: 0 };
  assert.deepEqual(R.normalizeSlide(slide([panel({ color: '#FF0000', gradient: g })])).elements[0].style.gradient,
    { type: 'linear', color: '#00ff00', angle: 90, from: 0.8, to: 0 });
  // A rule is a hairline; text kinds colour their glyphs. Neither takes a fill.
  assert.equal(R.normalizeSlide(slide([panel({ color: '#FF0000', gradient: g }, 'rule')])).elements[0].style.gradient, null);
  assert.equal(R.normalizeSlide(slide([panel({ color: '#FF0000', gradient: g }, 'head')])).elements[0].style.gradient, null);
  // No gradient, an unknown type, or junk: a solid panel, exactly as before.
  for (const bad of [undefined, null, 'linear', {}, { type: 'conic' }, { type: 'LINEAR' }]) {
    assert.equal(R.normalizeSlide(slide([panel({ color: '#FF0000', gradient: bad })])).elements[0].style.gradient, null, String(bad));
  }
  const wild = R.normalizeSlide(slide([panel({ color: '#FF0000', gradient: {
    type: 'radial', color: 'red;background:url(x)', angle: 7000, start_opacity: -3, end_opacity: '9' } })])).elements[0].style.gradient;
  assert.deepEqual(wild, { type: 'radial', color: '#000000', angle: 359, from: 0, to: 1 });
});

/* ---------------------------------------------------------------- render */

test('a solid panel renders exactly as it did before', () => {
  assert.match(R.renderSlideHtml(slide([panel({ color: '#123456' })])), /<div class="e" style="[^"]*background:#123456"><\/div>/);
});

test('a gradient renders a solid fallback first, then CSS the oldest player engines understand', () => {
  const css = styleAttr(R.renderSlideHtml(slide([panel({ color: '#FF0000',
    gradient: { type: 'linear', color: '#0000FF', angle: 90, start_opacity: 1, end_opacity: 0 } })])));
  const decls = css.split(';').filter((d) => d.startsWith('background'));
  assert.deepEqual(decls, [
    // The midpoint of red at 1 fading to blue at 0, premultiplied: still red, half as strong.
    'background:rgba(255,0,0,0.5)',
    'background:linear-gradient(90deg,rgba(255,0,0,1),rgba(0,0,255,0))',
  ]);
  const radial = styleAttr(R.renderSlideHtml(slide([panel({ color: '#fff',
    gradient: { type: 'radial', color: '#000', start_opacity: 0, end_opacity: 0.75 } })])));
  assert.match(radial, /background:radial-gradient\(rgba\(255,255,255,0\),rgba\(0,0,0,0\.75\)\)/);
  // Nothing an old WebView / Tizen 4 / webOS engine would drop: no 8-digit hex, no `transparent`,
  // no conic gradients, no interpolation spaces, no colour-stop positions.
  for (const s of [css, radial]) {
    assert.doesNotMatch(s, /#[0-9a-f]{8}\b|transparent|conic|\bin (?:oklab|oklch|srgb)|%\s*[,)]/i);
  }
});

test('the editor draws the same fill the renderer does', async () => {
  const ed = await loadEditor();
  const cases = [
    { color: '#336699' },
    { color: '#FF0000', gradient: { type: 'linear', color: '#0000FF', angle: 90, start_opacity: 1, end_opacity: 0 } },
    { color: '#abc', gradient: { type: 'linear', color: '#000', angle: 0, start_opacity: 0.3, end_opacity: 0.9 } },
    { color: '#101318', gradient: { type: 'radial', color: '#F8FAFC', start_opacity: 0, end_opacity: 1 } },
    { color: '#000000', gradient: { type: 'linear', color: 'not a colour', angle: -40, start_opacity: 2, end_opacity: 'x' } },
    { color: '#000000', gradient: { type: 'conic', color: '#fff' } },
  ];
  for (const style of cases) {
    const css = styleAttr(R.renderSlideHtml(slide([panel(style)])));
    const fromServer = css.split(';').filter((d) => d.startsWith('background'));
    assert.deepEqual(ed.fillCss(style), fromServer, JSON.stringify(style));
  }
});

/* ---------------------------------------------------------------- geometry */

test('gradientPaint follows the CSS gradient line and the default radial ellipse', () => {
  const g = { type: 'linear', color: '#FFFFFF', angle: 90, from: 1, to: 1 };
  const at = (gr, w, h, dx, dy) => R.gradientPaint('#000000', gr, w, h, dx, dy).rgb[0];
  // 90deg runs left to right: black at the left edge, white at the right, grey in the middle.
  assert.equal(at(g, 200, 100, -100, 0), 0);
  assert.equal(at(g, 200, 100, 100, 0), 255);
  assert.equal(at(g, 200, 100, 0, 0), 128);
  // 180deg (the CSS default) runs top to bottom; 0deg bottom to top.
  assert.equal(at({ ...g, angle: 180 }, 200, 100, 0, -50), 0);
  assert.equal(at({ ...g, angle: 0 }, 200, 100, 0, -50), 255);
  // 45deg on a non-square box: the line is long enough that its ends meet the corners exactly.
  assert.equal(at({ ...g, angle: 45 }, 200, 100, -100, 50), 0);
  assert.equal(at({ ...g, angle: 45 }, 200, 100, 100, -50), 255);
  // Radial: start in the centre, end at the corners.
  const r = { ...g, type: 'radial' };
  assert.equal(at(r, 200, 100, 0, 0), 0);
  assert.equal(at(r, 200, 100, 100, 50), 255);
  // Alpha is interpolated too.
  assert.equal(R.gradientPaint('#000000', { ...g, from: 1, to: 0 }, 200, 100, 0, 0).a, 0.5);
});

/* ---------------------------------------------------------------- save */

test('a saved deck keeps the gradient, and a solid panel stores no gradient key at all', () => {
  const save = (style) => normalizeDeck({ slides: [{ name: 'S', dwell_sec: 10, template: { elements: [panel(style)] }, fields: {} }] })
    .slides[0].template.elements[0].style;
  const g = { type: 'linear', color: '#00ff00', angle: 135, start_opacity: 0.6, end_opacity: 0 };
  assert.deepEqual(save({ color: '#FF0000', gradient: g }).gradient, g);
  assert.equal('gradient' in save({ color: '#FF0000' }), false);
  // Round trip: what was stored is accepted unchanged on the next save.
  const once = save({ color: '#FF0000', gradient: { ...g, angle: 999 } });
  assert.deepEqual(save(once), once);
});

/* ---------------------------------------------------------------- accessibility */

test('contrast is measured against the gradient under the text, not its start colour', () => {
  const VIEW = (() => { const s = L.screenSize(55, 1920, 1080); return { distanceM: 3, widthMm: s.widthMm, heightMm: s.heightMm, pxW: 1920, pxH: 1080 }; })();
  // Black at the top fading to nothing at the bottom, on a white slide.
  const fade = panel({ color: '#000000', gradient: { type: 'linear', color: '#000000', angle: 180, start_opacity: 1, end_opacity: 0 } });
  const white = (y) => ({ kind: 'body', slot: 't', box: { x: 10, y, w: 80 }, style: { color: '#FFFFFF', size_cqw: 4, weight: 400 } });
  const contrast = (y) => checkSlide(slide([fade, white(y)], { t: 'Hello' }), VIEW).some((i) => i.code === 'contrast');
  assert.equal(contrast(4), false, 'white on the dark end reads fine');
  assert.equal(contrast(86), true, 'white where the panel has faded out sits on white');
  // A solid black panel is still black everywhere.
  const solid = panel({ color: '#000000' });
  assert.equal(checkSlide(slide([solid, white(86)], { t: 'Hello' }), VIEW).some((i) => i.code === 'contrast'), false);
});
