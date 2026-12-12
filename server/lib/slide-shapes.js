'use strict';

/*
 * #1093: one slide deck, a layout per screen shape, chosen by the SCREEN at payload time.
 *
 * Publishing a deck with extra shapes makes one variant widget per slide per shape and records
 * { aspect: { base widget id: variant widget id } } on the deck (slide_decks.published_variants,
 * lib/slide-deck.js publishVariants). This swaps a slide item for its variant when the screen's
 * shape is closest to that extra shape, the same server-side swap lib/sign-translate.js does for a
 * screen's language, so players (old ones included) need nothing new: they receive a different
 * widget in the same item.
 *
 * The screen's shape follows lib/layout-variants.js canvasVariant: the reported resolution, turned
 * when the dashboard says portrait and the panel reports a landscape size (the player rotates its
 * output); no reported size means 16:9 and the orientation setting alone decides.
 *
 * ⚠️ TOTAL. Any error returns the items unchanged: the deck as published (its main layout) is
 * always a correct thing to play, so this can only ever make a screen look better.
 */

/*
 * How far a screen may be from a shape and still get it, as a ratio of aspect ratios (log scale,
 * so 16:9 vs 16:10 and 9:16 vs 10:16 are the same distance). 1.2 covers 16:9 and 16:10 panels, 4:3
 * and 5:4, and the odd overscan resolution, without handing a 21:9 layout to a 16:9 screen (1.31).
 */
const TOLERANCE = 1.2;

/** The screen's aspect ratio (w / h), rotation taken into account. */
function screenRatio(device) {
  if (!device) return null;
  let w = Number(device.screen_width);
  let h = Number(device.screen_height);
  if (!(w > 0 && h > 0)) { w = 16; h = 9; }
  let r = w / h;
  if (/^portrait/.test(String(device.orientation || '')) && r > 1) r = 1 / r;
  return r;
}

function ratioOf(aspect) {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(String(aspect || ''));
  if (!m) return null;
  const w = Number(m[1]); const h = Number(m[2]);
  return w > 0 && h > 0 ? w / h : null;
}

/**
 * Which of a deck's shapes a screen of ratio `r` should play: the closest one, the main shape
 * included, and only within TOLERANCE. Returns the extra aspect to swap to, or null for the main
 * layout. Exported for tests.
 */
function pickShape(r, mainAspect, extraAspects) {
  if (!(r > 0)) return null;
  const dist = (a) => { const q = ratioOf(a); return q ? Math.abs(Math.log(r / q)) : Infinity; };
  let best = null; let bestD = dist(mainAspect || '16:9');
  for (const a of extraAspects || []) {
    const d = dist(a);
    if (d < bestD) { best = a; bestD = d; }
  }
  return best && bestD <= Math.log(TOLERANCE) ? best : null;
}

/**
 * Swap each slide item whose deck has a better-fitting shape for that shape's variant widget.
 * `device` is the devices row (screen_width, screen_height, orientation, workspace_id).
 */
function applyScreenShape(db, device, items) {
  try {
    if (!Array.isArray(items) || !items.length || !device || !device.workspace_id) return items;
    const r = screenRatio(device);
    let rows;
    try {
      rows = db.prepare("SELECT doc, published_variants FROM slide_decks WHERE workspace_id = ? AND published_variants IS NOT NULL AND published_variants != '{}'")
        .all(device.workspace_id);
    } catch (_) { return items; }   // pre-migration schema
    if (!rows.length) return items;

    // base widget id -> variant widget id, for the shape this screen should play.
    const swapTo = new Map();
    const { parseVariants } = require('./slide-deck');
    for (const row of rows) {
      const rec = parseVariants(row.published_variants);
      const extras = Object.keys(rec);
      if (!extras.length) continue;
      let main = '16:9';
      try { main = (JSON.parse(row.doc || '{}') || {}).aspect || '16:9'; } catch (_) { /* default */ }
      const pick = pickShape(r, main, extras);
      if (!pick) continue;
      for (const [base, v] of Object.entries(rec[pick])) swapTo.set(base, v);
    }
    if (!swapTo.size) return items;

    const widgetRow = db.prepare("SELECT id, name, config, updated_at FROM widgets WHERE id = ? AND workspace_id = ? AND widget_type = 'slide'");
    return items.map((it) => {
      const v = it && it.widget_id ? swapTo.get(it.widget_id) : null;
      if (!v) return it;
      const w = widgetRow.get(v, device.workspace_id);
      if (!w) return it;
      return { ...it, widget_id: w.id, widget_name: w.name, filename: w.name, widget_config: w.config, widget_rev: w.updated_at };
    });
  } catch (_) {
    return items;
  }
}

module.exports = { TOLERANCE, screenRatio, pickShape, applyScreenShape };
