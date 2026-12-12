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
 * Zoned items use the zone's own shape, and video-wall members are skipped (they play the wall
 * canvas). The main shape is the one last published (slide_decks.published_aspect).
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
 * `device` is the devices row (screen_width, screen_height, orientation, workspace_id, wall_id).
 *
 * The shape is worked out PER ITEM: an item with no zone fills the screen and uses the screen's
 * ratio; an item in a layout zone uses that zone's own shape (screen ratio times the zone's width
 * over height percent), so a landscape banner zone on a portrait screen keeps the landscape layout.
 * A zone that cannot be found, or has no size, leaves its item as published.
 *
 * Video-wall members are skipped entirely: they play the wall canvas, not their own panel, and
 * every member must stay on the same widget.
 *
 * The main shape is the one the deck was PUBLISHED with (slide_decks.published_aspect), never the
 * saved document, so an unpublished edit (or one waiting for approval) cannot change what plays.
 */
function applyScreenShape(db, device, items) {
  try {
    if (!Array.isArray(items) || !items.length || !device || !device.workspace_id) return items;
    if (device.wall_id) return items;
    const r = screenRatio(device);
    let rows;
    try {
      rows = db.prepare("SELECT published_aspect, published_variants FROM slide_decks WHERE workspace_id = ? AND published_variants IS NOT NULL AND published_variants != '{}'")
        .all(device.workspace_id);
    } catch (_) { return items; }   // pre-migration schema
    if (!rows.length) return items;

    // base widget id -> { main, rec } of the deck that published it.
    const deckOf = new Map();
    const { parseVariants } = require('./slide-deck');
    for (const row of rows) {
      const rec = parseVariants(row.published_variants);
      if (!Object.keys(rec).length) continue;
      const d = { main: row.published_aspect || '16:9', rec, picks: new Map() };
      for (const a of Object.keys(rec)) for (const base of Object.keys(rec[a])) deckOf.set(base, d);
    }
    if (!deckOf.size) return items;

    // A zone's ratio, looked up once per zone id. null: leave the item alone.
    let zoneStmt = null;
    const zoneRatio = new Map();
    const ratioFor = (zoneId) => {
      if (zoneId === undefined || zoneId === null || zoneId === '') return r;
      if (zoneRatio.has(zoneId)) return zoneRatio.get(zoneId);
      let q = null;
      try {
        if (!zoneStmt) zoneStmt = db.prepare('SELECT width_percent, height_percent FROM layout_zones WHERE id = ?');
        const z = zoneStmt.get(zoneId);
        const zw = z && Number(z.width_percent); const zh = z && Number(z.height_percent);
        if (zw > 0 && zh > 0 && r > 0) q = r * (zw / zh);
      } catch (_) { q = null; }
      zoneRatio.set(zoneId, q);
      return q;
    };

    const widgetRow = db.prepare("SELECT id, name, config, updated_at FROM widgets WHERE id = ? AND workspace_id = ? AND widget_type = 'slide'");
    return items.map((it) => {
      const d = it && it.widget_id ? deckOf.get(it.widget_id) : null;
      if (!d) return it;
      const q = ratioFor(it.zone_id);
      if (!(q > 0)) return it;
      let pick = d.picks.get(q);
      if (pick === undefined) { pick = pickShape(q, d.main, Object.keys(d.rec)); d.picks.set(q, pick); }
      const v = pick && d.rec[pick] ? d.rec[pick][it.widget_id] : null;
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
