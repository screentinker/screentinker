'use strict';

/*
 * lib/ai-layout.js: the planned layout engine behind AI sign generation.
 *
 * Pure functions, no model and no database: a plan and a fill go in, boxes come out. The model is
 * an untrusted input, so the junk tests matter as much as the geometry ones.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const L = require('../lib/ai-layout');
const slideRender = require('../lib/slide-render');
const C = require('../lib/a11y/contrast');

const EPS = 0.05;
const slideCtx = (o = {}) => L.layoutContext({ width: 1920, height: 1080, target: 'slide', ...o });
const designCtx = (o = {}) => L.layoutContext({ width: 1920, height: 1080, target: 'design', ...o });

function scoreboardFill() {
  return {
    background: '#0B1220',
    regions: {
      home_name: { elements: [{ role: 'label', text: 'HOME', size: 'lg', color: '#FFFFFF' }] },
      away_name: { elements: [{ role: 'label', text: 'AWAY', size: 'lg', color: '#FFFFFF' }] },
      period: { elements: [{ role: 'label', text: 'PERIOD', size: 'sm' }, { role: 'value', text: '1', field: 'period', size: 'lg' }] },
      home_score: { fill: '#1E293B', elements: [{ role: 'value', text: '00', field: 'home_score', size: 'xl', color: '#FACC15' }] },
      away_score: { fill: '#1E293B', elements: [{ role: 'value', text: '00', field: 'away_score', size: 'xl', color: '#FACC15' }] },
      game_clock: { elements: [{ role: 'value', text: '10:00', field: 'game_clock', size: 'xl', color: '#EF4444' }] },
      home_fouls: { elements: [{ role: 'label', text: 'FOULS' }, { role: 'value', text: '0', field: 'home_fouls', size: 'md' }] },
      home_timeouts: { elements: [{ role: 'label', text: 'TIMEOUTS' }, { role: 'value', text: '3', field: 'home_timeouts', size: 'md' }] },
      away_timeouts: { elements: [{ role: 'label', text: 'TIMEOUTS' }, { role: 'value', text: '3', field: 'away_timeouts', size: 'md' }] },
      away_fouls: { elements: [{ role: 'label', text: 'FOULS' }, { role: 'value', text: '0', field: 'away_fouls', size: 'md' }] },
    },
  };
}

function build(ctx, fillRaw, grid) {
  const plan = L.normalizePlan(grid || L.detectArchetype('basketball scoreboard').grid);
  const fill = L.normalizeFill(fillRaw, plan, ctx);
  const layout = L.computeLayout(plan, fill, ctx);
  const lint = L.lintLayout(layout, ctx);
  return { plan, fill, layout, lint };
}

const inside = (inner, outer) => inner.x >= outer.x - EPS && inner.y >= outer.y - EPS
  && inner.x + inner.w <= outer.x + outer.w + EPS && inner.y + inner.h <= outer.y + outer.h + EPS;
const overlap = (a, b) => a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;

/* ------------------------------------------------------------------ archetypes */

test('archetype detection: common sign types are recognised, deterministically', () => {
  const cases = [
    ['Basketball scoreboard for the school gym', 'scoreboard'],
    ['hockey game: home vs away score', 'scoreboard'],
    ['Coffee shop menu board with prices', 'menu'],
    ['café drinks', 'menu'],
    ['Conference agenda for Tuesday', 'schedule'],
    ['train departures', 'schedule'],
    ['Sales KPI dashboard for the floor', 'kpi'],
    ['Welcome to our lobby, reception is on floor 2', 'welcome'],
    ['Black Friday sale 30% off everything', 'promo'],
    ['Countdown to our grand opening', 'countdown'],
  ];
  for (const [p, want] of cases) {
    const a = L.detectArchetype(p);
    assert.ok(a, `no archetype for "${p}"`);
    assert.equal(a.id, want, `"${p}"`);
    assert.deepEqual(L.detectArchetype(p), a, 'same prompt, same answer');
  }
});

test('archetype detection: an unknown prompt gets no hint, and weak words alone are not enough', () => {
  for (const p of ['', 'A calm photo of a lake', 'happy birthday Sam', 'the game', 'prices']) {
    assert.equal(L.detectArchetype(p), null, `"${p}" should get no hint`);
  }
  assert.equal(L.detectArchetype(null), null);
  assert.equal(L.detectArchetype({ toString: () => 'x' }), null);
});

test('every archetype grid is itself a valid plan', () => {
  for (const a of L.ARCHETYPES) {
    const plan = L.normalizePlan(a.grid);
    assert.ok(plan, a.id);
    const n = plan.rows.reduce((s, r) => s + r.regions.length, 0);
    assert.ok(n >= 2 && n <= L.MAX_REGIONS, a.id);
  }
});

test('the plan prompt carries the canvas, the viewing distance and the archetype hint', () => {
  const ctx = slideCtx({ width: 1080, height: 1920, viewingDistanceM: 8 });
  const p = L.planPrompt(ctx, L.detectArchetype('basketball scoreboard'));
  assert.match(p, /1080x1920/);
  assert.match(p, /portrait/);
  assert.match(p, /8 m away/);
  assert.match(p, /home_score/);
  assert.doesNotMatch(L.planPrompt(ctx, null), /starting grid/);
  const f = L.fillPrompt(ctx, L.normalizePlan(L.ARCHETYPES[0].grid));
  assert.match(f, /home_score/);
  assert.match(f, /Never give coordinates/);
  assert.match(f, /"field"/, 'slides ask for live-data fields');
  assert.doesNotMatch(L.fillPrompt(designCtx(), L.normalizePlan(L.ARCHETYPES[0].grid)), /"field"/, 'the Designer has no fields');
});

/* ------------------------------------------------------------------ grid -> boxes */

test('grid -> region boxes: in the safe area, disjoint, weights respected', () => {
  const ctx = slideCtx();
  const plan = L.normalizePlan({ rows: [
    { height: 1, regions: [{ id: 'a', width: 1 }, { id: 'b', width: 3 }] },
    { height: 3, regions: [{ id: 'c', width: 1 }] },
  ] });
  const rects = L.regionRects(plan, ctx);
  assert.equal(rects.length, 3);
  for (const r of rects) assert.ok(inside(r, { x: 0, y: 0, w: 100, h: 100 }) && r.x >= 2.9 && r.x + r.w <= 97.1);
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) assert.ok(!overlap(rects[i], rects[j]));
  const [a, b, c] = rects;
  assert.ok(Math.abs(b.w / a.w - 3) < 0.01, 'width weights');
  assert.ok(Math.abs(c.h / a.h - 3) < 0.01, 'height weights');
});

test('SCOREBOARD: separate centred score elements, each in its own region, no overlaps', () => {
  for (const ctx of [slideCtx(), designCtx()]) {
    const { layout, lint } = build(ctx, scoreboardFill());
    const byRegion = (id) => layout.texts.filter((t) => t.regionId === id);
    const home = byRegion('home_score');
    const away = byRegion('away_score');
    assert.equal(home.length, 1);
    assert.equal(away.length, 1);
    assert.equal(home[0].text, '00');
    assert.equal(away[0].text, '00');
    for (const [t, id] of [[home[0], 'home_score'], [away[0], 'away_score']]) {
      const region = layout.regions.find((r) => r.id === id);
      const tr = L.textRect(t, ctx);
      // Centred by construction: the glyphs' centre is the region's centre, both ways.
      assert.ok(Math.abs((tr.x + tr.w / 2) - (region.x + region.w / 2)) < 0.5, `${ctx.target} ${id} not centred horizontally`);
      assert.ok(Math.abs((tr.y + tr.h / 2) - (region.y + region.h / 2)) < 0.5, `${ctx.target} ${id} not centred vertically`);
      assert.ok(inside(tr, region), `${id} spills out of its region`);
    }
    assert.equal(home[0].em, away[0].em, 'home and away get the same size');
    const clock = byRegion('game_clock')[0];
    assert.ok(home[0].em > clock.em, 'the scores are the biggest thing on the sign');
    // Nothing overlaps anything.
    const rects = layout.texts.map((t) => L.textRect(t, ctx));
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      assert.ok(!overlap(rects[i], rects[j]), `${layout.texts[i].text} overlaps ${layout.texts[j].text}`);
    }
    assert.equal(lint.issues.filter((i) => i.code === 'overlap').length, 0);
    assert.equal(layout.texts.length, 15, 'one element per data value');
  }
});

test('SCOREBOARD as a slide: value fields are named, renderer accepts every element', () => {
  const { layout } = build(slideCtx(), scoreboardFill());
  const spec = L.toSlide(layout);
  for (const f of ['home_score', 'away_score', 'game_clock', 'period', 'home_fouls', 'away_fouls', 'home_timeouts', 'away_timeouts']) {
    assert.ok(Object.prototype.hasOwnProperty.call(spec.fields, f), `missing field ${f}`);
    const el = spec.template.elements.find((e) => e.slot === f);
    assert.equal(el.kind, 'stat');
    assert.equal(el.style.align, 'center');
  }
  assert.equal(spec.fields.home_score, '00');
  const settled = slideRender.normalizeSlide(spec);
  assert.equal(settled.elements.length, spec.template.elements.length);
  for (const e of settled.elements) assert.equal(e.slot, spec.template.elements[settled.elements.indexOf(e)].slot, 'every slot survives the renderer');
  // The renderer actually draws it, each value in its own element.
  const html = String(slideRender.renderSlideHtml(spec));
  assert.match(html, />00</);
  assert.match(html, />10:00</);
});

test('SCOREBOARD as a Designer design: every text is in bounds and the shape stays the Designer schema', () => {
  const ctx = designCtx();
  const { layout } = build(ctx, scoreboardFill());
  const d = L.toDesign(layout, ctx);
  assert.equal(d.background, '#0B1220');
  for (const e of d.elements) {
    assert.ok(['text', 'shape', 'image'].includes(e.type));
    assert.ok(e.x >= 0 && e.y >= 0 && e.x <= 95 && e.y <= 95);
    if (e.type === 'text') {
      assert.ok(e.fontSize >= 12 && e.fontSize <= 200, `fontSize ${e.fontSize}`);
      assert.ok(e.x + L.textWidthEm(e.text, e.bold) * e.fontSize / 10 <= 97.5, `${e.text} runs off the right edge`);
    }
  }
  const scores = d.elements.filter((e) => e.type === 'text' && e.text === '00');
  assert.equal(scores.length, 2, 'two separate score elements');
  assert.ok(scores[0].x < 50 && scores[1].x > 50, 'one per side');
});

test('font fit: long text gets smaller or wraps, never wider than its box', () => {
  const ctx = slideCtx();
  const short = L.fitText('SALE', true, 40, 20, ctx, 2);
  const long = L.fitText('Everything in the store is reduced this weekend only', true, 40, 20, ctx, 3);
  assert.ok(long.em < short.em);
  assert.ok(long.lines.length > 1, 'long body text wraps');
  for (const f of [short, long]) {
    const widest = Math.max(...f.lines.map((l) => L.textWidthEm(l, true)));
    assert.ok(widest * f.em * ctx.safety <= 40 + EPS);
    assert.ok(f.lines.length * f.em * ctx.lineHeight * ctx.aspect <= 20 + EPS);
  }
  assert.ok(L.fitText('X', true, 90, 90, ctx, 1).em <= ctx.maxEm, 'capped at the target maximum');
});

test('portrait canvases lay out too, inside the safe area', () => {
  const ctx = slideCtx({ width: 1080, height: 1920 });
  const { layout } = build(ctx, scoreboardFill());
  for (const t of layout.texts) {
    const r = L.textRect(t, ctx);
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 100 + EPS && r.y + r.h <= 100 + EPS);
  }
});

test('menu items lay out as name left, price right, on the same line', () => {
  const ctx = slideCtx();
  const grid = L.detectArchetype('coffee menu').grid;
  const { layout } = build(ctx, {
    background: '#FFFBEB',
    regions: {
      title: { elements: [{ role: 'headline', text: 'Coffee', color: '#1C1917' }] },
      items_left: { elements: [
        { role: 'item', text: 'Espresso', value: '$3.00', field: 'espresso_price' },
        { role: 'item', text: 'Flat white', value: '$4.20', field: 'flat_white_price' },
      ] },
      items_right: { elements: [{ role: 'item', text: 'Croissant', value: '$3.50' }] },
    },
  }, grid);
  const names = layout.texts.filter((t) => t.part === 'name');
  const prices = layout.texts.filter((t) => t.part === 'value');
  assert.equal(names.length, 3);
  assert.equal(prices.length, 3);
  for (const n of names) {
    const p = prices.find((x) => x.id === n.id);
    assert.equal(p.y, n.y, 'same line');
    assert.equal(n.align, 'left');
    assert.equal(p.align, 'right');
    assert.ok(n.x < p.x);
  }
  assert.equal(prices[0].field, 'espresso_price');
  const spec = L.toSlide(layout);
  assert.equal(spec.fields.espresso_price, '$3.00');
});

/* ------------------------------------------------------------------ lint */

test('lint: low contrast text is recoloured to pass', () => {
  const ctx = slideCtx();
  const { layout, lint } = build(ctx, {
    background: '#FFFFFF',
    regions: { home_score: { elements: [{ role: 'value', text: '12', color: '#EEEEEE' }] }, away_score: { fill: '#000000', elements: [{ role: 'value', text: '7', color: '#111111' }] } },
  });
  assert.ok(lint.fixed >= 2);
  for (const t of layout.texts) assert.ok(C.contrast(t.color, t.bg) >= 3, `${t.text}: ${t.color} on ${t.bg}`);
});

test('lint: text that no longer fits after an edit is shrunk back into its box', () => {
  const ctx = slideCtx();
  const { layout } = build(ctx, scoreboardFill());
  const t = layout.texts.find((x) => x.regionId === 'home_fouls' && x.role === 'label');
  t.text = 'PERSONAL FOULS THIS HALF';
  t.lines = [t.text];
  const lint = L.lintLayout(layout, ctx);
  assert.ok(lint.fixed >= 1);
  const r = L.textRect(t, ctx);
  assert.ok(r.w <= t.w + EPS, 'fits its box again');
});

test('lint: overlapping text is pulled apart', () => {
  const ctx = slideCtx();
  const { layout } = build(ctx, scoreboardFill());
  const [a, b] = layout.texts.filter((x) => x.regionId === 'home_score' || x.regionId === 'game_clock');
  b.x = a.x; b.y = a.y; b.w = a.w; // force a collision
  const lint = L.lintLayout(layout, ctx);
  assert.ok(lint.fixed >= 1);
  assert.ok(!overlap(L.textRect(a, ctx), L.textRect(b, ctx)) || lint.issues.some((i) => i.code === 'overlap'));
});

test('lint: text below the readable size for the distance is reported', () => {
  const ctx = slideCtx({ viewingDistanceM: 60, screenDiagonalIn: 32 });
  const { lint } = build(ctx, scoreboardFill());
  assert.ok(lint.issues.some((i) => i.code === 'too_small'));
});

test('lint: the Designer\'s minimum font is enforced by cutting words, not by overflowing', () => {
  const ctx = designCtx();
  const longText = 'word '.repeat(24).trim();
  const { layout } = build(ctx, { regions: { home_fouls: { elements: [{ role: 'body', text: longText }] } } });
  const t = layout.texts[0];
  assert.ok(t.em >= ctx.hardMinEm);
  assert.ok(L.textRect(t, ctx).w <= t.w + EPS);
});

/* ------------------------------------------------------------------ junk and hostile input */

test('junk plans are refused (the route falls back to the one-shot path)', () => {
  for (const raw of [null, undefined, 'x', 42, [], {}, { rows: 'no' }, { rows: [] }, { rows: [{}, null, { regions: [] }] }, { rows: [{ regions: [null, 'x'] }] }]) {
    assert.equal(L.normalizePlan(raw), null, JSON.stringify(raw));
  }
  // A plan nested under "plan" or "grid" is accepted.
  assert.ok(L.normalizePlan({ plan: { rows: [{ regions: [{ id: 'a' }] }] } }));
});

test('hostile plans are bounded and their ids rebuilt', () => {
  const rows = Array.from({ length: 30 }, () => ({ height: 1e9, regions: Array.from({ length: 30 }, () => ({ id: '../<script>', width: -5, purpose: '<img src=x onerror=1>' + 'p'.repeat(500) })) }));
  const plan = L.normalizePlan({ rows });
  assert.ok(plan.rows.length <= L.MAX_ROWS);
  const regions = plan.rows.flatMap((r) => r.regions);
  assert.ok(regions.length <= L.MAX_REGIONS);
  const ids = regions.map((g) => g.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  for (const g of regions) {
    assert.match(g.id, /^[a-z][a-z0-9_]*$/);
    assert.ok(!/[<>]/.test(g.purpose) && g.purpose.length <= 120);
    assert.ok(g.weight >= 0.2 && g.weight <= 20);
  }
  for (const r of plan.rows) assert.ok(r.weight <= 20);
  const proto = L.normalizePlan({ rows: [{ regions: [{ id: 'constructor' }, { id: '__proto__' }, { id: 'toString' }] }] });
  for (const g of proto.rows[0].regions) assert.ok(!(g.id in Object.prototype), g.id);
});

test('junk fills are refused, hostile fills are cleaned and capped', () => {
  const ctx = slideCtx();
  const plan = L.normalizePlan(L.ARCHETYPES[0].grid);
  for (const raw of [null, 'x', {}, { regions: 'x' }, { regions: {} }, { regions: { home_score: { elements: [{ role: 'value', text: '' }] } } }]) {
    assert.equal(L.normalizeFill(raw, plan, ctx), null, JSON.stringify(raw));
  }
  const many = Array.from({ length: 50 }, (_, i) => ({ role: 'value', text: `<b>${i}</b>`, field: 'constructor', color: 'red;background:url(x)', size: 'huge', align: 'diagonal' }));
  const regions = {};
  for (const row of plan.rows) for (const g of row.regions) regions[g.id] = { fill: '#12345678', elements: many };
  const fill = L.normalizeFill({ background: 'javascript:alert(1)', regions }, plan, ctx);
  const els = Object.values(fill.regions).flatMap((r) => r.elements);
  assert.ok(els.length <= L.MAX_CONTENT);
  assert.equal(fill.background, '#111827');
  const fields = els.map((e) => e.field).filter(Boolean);
  assert.equal(new Set(fields).size, fields.length, 'field names are unique');
  for (const e of els) {
    assert.ok(!/[<>]/.test(e.text));
    assert.equal(e.color, null, 'an unsafe colour becomes "choose for me"');
    assert.equal(e.size, 'xl');
    assert.equal(e.align, 'center');
    if (e.field) assert.ok(!(e.field in Object.prototype), e.field);
  }
  for (const r of Object.values(fill.regions)) assert.equal(r.fill, null, '8-digit hex is refused (renders black on a wall)');
  // Images are only accepted when the target can generate them.
  const img = L.normalizeFill({ regions: { home_score: { elements: [{ role: 'image', image_prompt: 'a ball' }, { role: 'value', text: '1' }] } } }, plan, ctx);
  assert.ok(Object.values(img.regions).flatMap((r) => r.elements).every((e) => e.role !== 'image'));
});

test('a one-shot answer is recognised only with coordinates in the route\'s own schema', () => {
  assert.equal(L.looksOneShot({ elements: [{ type: 'text', x: 1, y: 1, text: 'hi' }] }, 'design'), true);
  assert.equal(L.looksOneShot({ elements: [{ slot: 't', kind: 'head', box: { x: 1, y: 2, w: 50 } }] }, 'slide'), true);
  // A flat fill answer (roles, no coordinates) is NOT a finished design for either route.
  const flat = { background: '#000000', elements: [{ role: 'value', text: '42' }, { role: 'label', text: 'Score' }] };
  assert.equal(L.looksOneShot(flat, 'design'), false);
  assert.equal(L.looksOneShot(flat, 'slide'), false);
  // Each route's schema, not the other's.
  assert.equal(L.looksOneShot({ elements: [{ type: 'text', x: 1, y: 1, text: 'hi' }] }, 'slide'), false);
  assert.equal(L.looksOneShot({ elements: [{ kind: 'head', box: { x: 1, y: 1 } }] }, 'design'), false);
  assert.equal(L.looksOneShot({ elements: [{ type: 'text', x: 'a', y: null }] }, 'design'), false);
  assert.equal(L.looksOneShot({ rows: [], elements: [{ type: 'text', x: 1, y: 1 }] }, 'design'), false);
  assert.equal(L.looksOneShot({ regions: {}, elements: [{ type: 'text', x: 1, y: 1 }] }, 'design'), false);
  assert.equal(L.looksOneShot(null, 'design'), false);
});

/* ------------------------------------------------------------------ critique */

test('critique: edits words, sizes and colours by id, never coordinates; junk is ignored', () => {
  const ctx = slideCtx();
  const plan = L.normalizePlan(L.ARCHETYPES[0].grid);
  const fill = L.normalizeFill(scoreboardFill(), plan, ctx);
  const layout = L.computeLayout(plan, fill, ctx);
  const view = L.critiqueView(layout, L.lintLayout(layout, ctx), ctx);
  assert.ok(view.elements.length && view.elements.every((e) => Number.isInteger(e.id) && e.box));
  const labelId = layout.texts.find((t) => t.text === 'TIMEOUTS').id;
  const clockId = layout.texts.find((t) => t.regionId === 'game_clock').id;
  const r = L.applyCritique(fill, { fixes: [
    { id: labelId, text: '<i>T.O.</i>', x: 0, y: 0 },
    { id: clockId, color: '#00FF00', size: 'lg' },
    { id: 9999, remove: true },
    { id: 'x', remove: true },
    null,
  ] });
  assert.equal(r.applied, 3);
  const els = Object.values(r.fill.regions).flatMap((x) => x.elements);
  assert.equal(els.find((e) => e.id === labelId).text, 'T.O.');
  assert.equal(els.find((e) => e.id === clockId).color, '#00FF00');
  assert.ok(!('x' in els.find((e) => e.id === labelId)), 'no coordinates leak into the fill');
  assert.notEqual(fill.regions.game_clock.elements[0].color, '#00FF00', 'the original fill is untouched');
  // Removing everything is not accepted.
  const all = els.map((e) => ({ id: e.id, remove: true }));
  assert.equal(L.applyCritique(fill, { fixes: all }).applied, 0);
  assert.equal(L.applyCritique(fill, 'junk').applied, 0);
});

test('context: canvas, orientation and viewing distance are clamped and derived', () => {
  const c = L.layoutContext({ width: 99999, height: -4, viewingDistanceM: 'far', target: 'slide' });
  assert.equal(c.width, 8192);
  assert.equal(c.height, 256);
  assert.equal(c.viewingDistanceM, 3);
  assert.equal(c.orientation, 'landscape');
  assert.equal(L.layoutContext({ width: 1080, height: 1920 }).orientation, 'portrait');
  const near = L.layoutContext({ viewingDistanceM: 1 });
  const far = L.layoutContext({ viewingDistanceM: 10 });
  assert.ok(far.minEm > near.minEm, 'further away needs bigger text');
});

/* ------------------------------------------------------------------ settle: nothing lost, nothing crowded */

/* Headline + 6 panelled regions, each with an accent, a label and a body that wraps to 3 lines. */
function busyDesign() {
  const grid = { rows: [
    { height: 1, regions: [{ id: 'title' }] },
    { height: 3, regions: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
    { height: 3, regions: [{ id: 'd' }, { id: 'e' }, { id: 'f' }] },
  ] };
  const body = 'Fresh pastries baked every single morning with local butter and seasonal fruit from nearby farms';
  const regions = { title: { elements: [{ role: 'headline', text: 'Our bakery' }] } };
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
    regions[id] = { fill: '#22303C', elements: [{ role: 'accent' }, { role: 'label', text: `Section ${id.toUpperCase()}` }, { role: 'body', text: body }] };
  }
  return { grid, fill: { background: '#101820', regions } };
}

test('IMPORTANT: the Designer never loses words to its element cap (headline + 6 busy regions)', () => {
  const ctx = designCtx();
  const { grid, fill: raw } = busyDesign();
  const plan = L.normalizePlan(grid);
  const fill = L.normalizeFill(raw, plan, ctx);
  // The repro: laid out naively it is more Designer elements than the cap.
  const naive = L.computeLayout(plan, fill, ctx);
  L.lintLayout(naive, ctx);
  assert.ok(L.designElementCount(naive) > L.MAX_DESIGN_ELEMENTS, `repro needs > ${L.MAX_DESIGN_ELEMENTS}, got ${L.designElementCount(naive)}`);

  const out = L.settle(plan, fill, ctx);
  const d = L.toDesign(out.layout, ctx);
  assert.ok(d.elements.length <= L.MAX_DESIGN_ELEMENTS, `${d.elements.length} elements`);
  assert.ok(out.dropped.length > 0, 'something had to give');
  // Whole elements only, least important first: the headline and every label survive.
  assert.ok(out.dropped.every((x) => ['accent', 'body', 'caption'].includes(x.role)), JSON.stringify(out.dropped.map((x) => x.role)));
  const texts = d.elements.filter((e) => e.type === 'text').map((e) => e.text);
  assert.ok(texts.includes('Our bakery'));
  for (const id of ['A', 'B', 'C', 'D', 'E', 'F']) assert.ok(texts.includes(`Section ${id}`), `label ${id} lost`);
  // Every text that is kept is kept whole: all of its lines are Designer elements.
  for (const t of out.layout.texts) {
    for (const line of t.lines) assert.ok(texts.includes(line), `a line of "${t.text}" is missing`);
  }
});

test('MODERATE: a crowded region drops its least important elements instead of overlapping', () => {
  for (const ctx of [designCtx(), slideCtx()]) {
    const plan = L.normalizePlan({ rows: [{ height: 6, regions: [{ id: 'main' }] }, { height: 1, regions: [{ id: 'bottom' }] }] });
    const els = Array.from({ length: 8 }, (_, i) => ({ role: 'body', text: `Line number ${i + 1} of the footer` }));
    const fill = L.normalizeFill({ regions: { main: { elements: [{ role: 'headline', text: 'Hello' }] }, bottom: { elements: els } } }, plan, ctx);
    const out = L.settle(plan, fill, ctx);
    const region = out.layout.regions.find((r) => r.id === 'bottom');
    const rects = out.layout.texts.filter((t) => t.regionId === 'bottom').map((t) => L.textRect(t, ctx));
    assert.ok(rects.length >= 1 && rects.length < 8, `${ctx.target}: ${rects.length} lines kept`);
    for (let i = 0; i < rects.length; i++) {
      assert.ok(rects[i].y + rects[i].h <= region.y + region.h + 0.06, `${ctx.target}: line ${i} runs out of its region`);
      for (let j = i + 1; j < rects.length; j++) assert.ok(!overlap(rects[i], rects[j]), `${ctx.target}: lines ${i} and ${j} overlap`);
    }
    assert.equal(out.dropped.length, 8 - rects.length);
    assert.ok(out.dropped.every((x) => x.why === 'crowded'));
  }
});

test('text_cut is reported only when words were actually cut', () => {
  const ctx = designCtx();
  const plan = L.normalizePlan(L.ARCHETYPES[0].grid);
  const out = L.settle(plan, L.normalizeFill(scoreboardFill(), plan, ctx), ctx);
  assert.equal(out.lint.issues.filter((i) => i.code === 'text_cut').length, 0);
  for (const t of out.layout.texts) assert.ok(!/…$/.test(t.text));
});

test('no planned image is smaller than the Designer keeps (5%): it is dropped instead', () => {
  const ctx = designCtx({ imagesAvailable: true });
  const plan = L.normalizePlan({ rows: [{ height: 12, regions: [{ id: 'main' }] }, { height: 1, regions: [{ id: 'strip' }] }] });
  const fill = L.normalizeFill({ regions: {
    main: { elements: [{ role: 'headline', text: 'Hello' }, { role: 'image', image_prompt: 'a cup of coffee' }] },
    strip: { elements: [{ role: 'image', image_prompt: 'a tiny croissant' }, { role: 'label', text: 'Open daily' }] },
  } }, plan, ctx);
  const out = L.settle(plan, fill, ctx);
  for (const im of out.layout.images) assert.ok(im.w >= L.MIN_IMAGE_PCT && im.h >= L.MIN_IMAGE_PCT, JSON.stringify(im));
  assert.ok(out.dropped.some((x) => x.role === 'image' && x.why === 'image_too_small'));
  assert.ok(out.layout.images.some((im) => im.regionId === 'main'), 'a big enough image stays');
});

test('a panel goes with the last element of its region when that is dropped for the budget', () => {
  const ctx = designCtx();
  const ids = Array.from({ length: 18 }, (_, i) => `r${i + 1}`);
  const plan = L.normalizePlan({ rows: Array.from({ length: 6 }, (_, ri) => ({ regions: ids.slice(ri * 3, ri * 3 + 3).map((id) => ({ id })) })) });
  const regions = {};
  ids.forEach((id, i) => {
    regions[id] = i < 3
      ? { fill: '#334455', elements: [{ role: 'caption', text: `Note ${i + 1}` }] }
      : { elements: [{ role: 'body', text: `Freshly roasted single origin coffee from small farms, batch ${i + 1}` }] };
  });
  const fill = L.normalizeFill({ background: '#000000', regions }, plan, ctx);
  const out = L.settle(plan, fill, ctx);
  assert.ok(L.designElementCount(out.layout) <= L.MAX_DESIGN_ELEMENTS);
  assert.ok(out.dropped.length >= 1 && out.dropped.every((x) => x.role === 'caption'), JSON.stringify(out.dropped));
  for (const p of out.layout.panels) {
    assert.ok(out.layout.texts.some((t) => t.regionId === p.regionId), `an empty panel was left in ${p.regionId}`);
  }
  assert.equal(out.layout.panels.length, 3 - out.dropped.length, 'each emptied region lost its panel');
});

test('a row is made symmetric: a bare region takes its mirror\'s panel; the centre and own colours stay', () => {
  const L = require('../lib/ai-layout');
  const plan = { rows: [
    { regions: [{ id: 'hf' }, { id: 'ht' }, { id: 'at' }, { id: 'af' }] },
    { regions: [{ id: 'home' }, { id: 'clock' }, { id: 'away' }] },
    { regions: [{ id: 'hn' }, { id: 'q' }, { id: 'an' }] },
  ] };
  const el = [{ role: 'value', text: '1' }];
  const f = { regions: {
    // The real run: home fouls and timeouts on panels, away ones bare.
    hf: { fill: '#112233', elements: el }, ht: { fill: '#112233', elements: el }, at: { fill: null, elements: el }, af: { fill: null, elements: el },
    // A clock left bare between two score panels, on purpose.
    home: { fill: '#1E293B', elements: el }, clock: { fill: null, elements: el }, away: { fill: '#1E293B', elements: el },
    // An orange centre between two navy panels.
    hn: { fill: '#112233', elements: el }, q: { fill: '#CC5500', elements: el }, an: { fill: null, elements: el },
  } };
  L.evenRowFills(plan, f);
  assert.deepEqual(['hf', 'ht', 'at', 'af'].map((k) => f.regions[k].fill), ['#112233', '#112233', '#112233', '#112233'], 'the away side matches the home side');
  assert.equal(f.regions.clock.fill, null, 'the centre has no mirror and stays bare');
  assert.equal(f.regions.q.fill, '#CC5500', 'a region with its own colour keeps it');
  assert.equal(f.regions.an.fill, '#112233', 'away name matches home name');
});

test('real run: a background-coloured panel is no panel, and a 10-panel scoreboard keeps every panel', () => {
  const L = require('../lib/ai-layout');
  const f = { background: '#081524', regions: { clock: { fill: '#081524', elements: [{ role: 'value', text: '10:00' }] } } };
  L.evenRowFills({ rows: [{ regions: [{ id: 'clock' }] }] }, f);
  assert.equal(f.regions.clock.fill, null);
  assert.ok(L.MAX_PANELS >= 10, 'names x2, quarter, scores x2 and four stat boxes all fit');
});

test('digits are estimated at least as wide as Inter bold draws them (a score never wraps)', () => {
  const L = require('../lib/ai-layout');
  // Measured in the renderer: Inter 800 "0" = 0.692 em. The bold estimate must cover it.
  assert.ok(L.textWidthEm('00', true) >= 2 * 0.692, `estimated ${L.textWidthEm('00', true)} em for "00"`);
});

test('a portrait canvas gets the stacked grid: the scoreboard puts home above away', () => {
  const L = require('../lib/ai-layout');
  const tall = L.detectArchetype('basketball scoreboard', { orientation: 'portrait' });
  const wide = L.detectArchetype('basketball scoreboard', { orientation: 'landscape' });
  assert.equal(Math.max(...wide.grid.rows.map((r) => r.regions.length)), 4);
  assert.ok(tall.grid.rows.length >= 6, 'stacked');
  assert.ok(tall.grid.rows.every((r) => r.regions.length <= 2), 'never three columns on a tall screen');
  const ids = tall.grid.rows.flatMap((r) => r.regions.map((g) => g.id));
  assert.ok(ids.indexOf('home_score') < ids.indexOf('away_score'));
  assert.deepEqual([...ids].sort(), wide.grid.rows.flatMap((r) => r.regions.map((g) => g.id)).sort(), 'the same values, rearranged');
  // Every portrait grid is a valid plan, within the limits.
  for (const p of ['menu board for a cafe', 'sales kpi dashboard', 'countdown to launch', '50% off sale', 'basketball scoreboard']) {
    const a = L.detectArchetype(p, { orientation: 'portrait' });
    assert.ok(L.normalizePlan(a.grid), p);
  }
  assert.equal(L.detectArchetype('basketball scoreboard').grid, wide.grid, 'no canvas given: the landscape grid, as before');
});


test('a slide made by the planner comes back grouped by region (panel, label and value move as one)', () => {
  const { layout } = build(slideCtx(), scoreboardFill());
  const spec = L.toSlide(layout);
  const els = spec.template.elements;
  const groupOf = (slot) => (els.find((e) => e.slot === slot) || {}).group;
  // A region with more than one piece is a group; its pieces share the id.
  const byGroup = new Map();
  for (const e of els) if (e.group) byGroup.set(e.group, (byGroup.get(e.group) || 0) + 1);
  assert.ok(byGroup.size >= 1, 'some regions are grouped');
  for (const [g, n] of byGroup) assert.ok(n >= 2, `${g} has ${n} member`);
  for (const e of els) if (e.group) assert.match(e.group, /^[A-Za-z0-9_-]{1,40}$/);
  // The two scores are in different groups (never one group across regions).
  assert.ok(!groupOf('home_score') || groupOf('home_score') !== groupOf('away_score'));
});
