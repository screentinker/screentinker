'use strict';

/*
 * A layout on a playlist (docs/layouts-and-campaigns.md).
 *
 * A layout used to be a property of a SCREEN only, so a group of screens playing a zoned playlist
 * needed every screen's layout set by hand, and a new screen joining the group played the zoned
 * items squashed into whatever layout it happened to have. A playlist may now carry its own layout.
 * Which one a screen draws is decided in ONE place, the resolver view (lib/playlist-resolver-sql.js):
 *
 *   head office mandate  >  active schedule's layout  >  the playlist's layout  >  the device's layout
 *
 * This module holds the small rules around it that more than one writer needs:
 *   - which zone is the MAIN zone (where items without a zone play);
 *   - filling that zone into a snapshot's zone-less items, so every way of adding an item (the
 *     editor, the Simple view, Make a sign, content requests, experiments, the API) lands in the
 *     same place without each of them learning about layouts;
 *   - the playlist's DEFAULT zone, given to new items added without one (zoneForNewItem);
 *   - suggesting how items move when a playlist changes layout.
 *
 * ⚠️ NULL LAYOUT = NOTHING HAPPENS HERE. Every function returns its input untouched when the
 * playlist has no layout, which is what keeps every existing snapshot byte-identical
 * (test/playlist-layout.test.js proves it against the pre-feature code).
 */

/** The layout with its zones (sort_order), or null. */
function loadLayout(db, layoutId) {
  if (!layoutId) return null;
  const layout = db.prepare('SELECT * FROM layouts WHERE id = ?').get(layoutId);
  if (!layout) return null;
  layout.zones = db.prepare('SELECT * FROM layout_zones WHERE layout_id = ? ORDER BY sort_order').all(layoutId);
  return layout;
}

const area = (z) => (Number(z && z.width_percent) || 0) * (Number(z && z.height_percent) || 0);

/**
 * The zone items without a zone play in: the one marked main, else the largest (the first of equal
 * ones). "Largest" is deliberately the SAME rule every player already applies to an orphaned item
 * (player/index.html renderZones, the Android ZoneManager), so a screen that has not been updated
 * and one that has put a stray item in the same place.
 */
function mainZone(zones) {
  if (!Array.isArray(zones) || !zones.length) return null;
  const marked = zones.find((z) => Number(z.is_main) === 1);
  if (marked) return marked;
  return zones.reduce((a, b) => (area(b) > area(a) ? b : a), zones[0]);
}

/**
 * Give every zone-less item the layout's main zone. Only for a layout that really has zones (two or
 * more): below that the payload strips zone ids anyway (ws/deviceSocket.js assemblePayload), and
 * leaving the items alone keeps the snapshot what it was.
 */
function fillMainZone(items, layout) {
  if (!Array.isArray(items) || !layout || !Array.isArray(layout.zones) || layout.zones.length < 2) return items;
  const main = mainZone(layout.zones);
  if (!main) return items;
  for (const it of items) {
    if (it && typeof it === 'object' && !it.zone_id && !it.__slot) it.zone_id = main.id;
  }
  return items;
}

/**
 * The zone a NEW item gets when whoever adds it gave none: the playlist's default zone
 * (playlists.default_zone_id) while that zone is still in the playlist's layout, else the MAIN zone of
 * the layout the playlist plays in (mainZoneIdForNewItem), else null. Stored on the item when it is
 * added, never applied at publish: items already in the playlist keep playing where they do, and
 * changing the default later moves nothing that was added before. Only the writers that add NEW
 * content call this; copying, duplicating, restoring and importing keep each item's own zone.
 *
 * A zone-less item already plays in the main zone (fillMainZone), so naming it changes nothing on
 * screen. It changes what the editor shows: "Main" rather than "Main zone (Main)", which read as a
 * different, unplaced item. Until 3.1.1 only the Manager app got this fallback (#767).
 *
 * `screenLayoutId`: the layout the screen draws, when the caller knows it (adding from a screen's
 * page). Otherwise a playlist without a layout of its own takes the one layout its screens draw.
 */
function zoneForNewItem(db, playlistId, zoneId = null, screenLayoutId = null) {
  if (zoneId) return zoneId;
  try {
    const row = db.prepare(`SELECT p.default_zone_id AS zone_id FROM playlists p
                              JOIN layout_zones lz ON lz.id = p.default_zone_id AND lz.layout_id = p.layout_id
                             WHERE p.id = ?`).get(playlistId);
    if (row && row.zone_id) return row.zone_id;
  } catch (_) {
    // a schema from before the column (a hand-built test database): fall through to the main zone
  }
  return mainZoneIdForNewItem(db, playlistId, screenLayoutId || screenLayoutForPlaylist(db, playlistId));
}

/**
 * The one layout the screens playing `playlistId` draw, for a playlist without a layout of its own
 * (a screen's own playlist: its layout is set on the screen). Null when no screen plays it, or when
 * screens with DIFFERENT layouts share it: no single main zone is right then, so the item stays
 * zone-less and plays in each screen's main zone. Video walls are left out: a wall places items by the
 * wall's layout (lib/wall-layout.js), not a member's.
 */
function screenLayoutForPlaylist(db, playlistId) {
  try {
    const rows = db.prepare(`SELECT DISTINCT COALESCE(r.layout_id, d.layout_id) AS layout_id
                               FROM device_resolved_playlist r JOIN devices d ON d.id = r.device_id
                              WHERE r.playlist_id = ? AND d.wall_id IS NULL
                                AND COALESCE(r.layout_id, d.layout_id) IS NOT NULL`).all(playlistId);
    return rows.length === 1 ? rows[0].layout_id : null;
  } catch (_) {
    return null;   // a test database without the resolver table
  }
}

/**
 * The main zone of the layout a new item will play in: the playlist's own layout, else `screenLayoutId`
 * (a device playlist often has none of its own; the layout is on the device). Null for no layout or a
 * single zone, where the payload strips zone ids anyway (fillMainZone). zoneForNewItem's last resort:
 * naming the main zone makes the editor show "Main" rather than "Main zone (Main)". The item plays in
 * the same place either way.
 */
function mainZoneIdForNewItem(db, playlistId, screenLayoutId = null) {
  try {
    const pl = db.prepare('SELECT layout_id FROM playlists WHERE id = ?').get(playlistId);
    const layoutId = (pl && pl.layout_id) || screenLayoutId;
    const layout = layoutId ? loadLayout(db, layoutId) : null;
    if (!layout || !Array.isArray(layout.zones) || layout.zones.length < 2) return null;
    const main = mainZone(layout.zones);
    return main ? main.id : null;
  } catch (_) {
    return null;
  }
}

/**
 * Is `layoutId` one this workspace may put on a playlist? A template (shared by every tenant), or a
 * layout of the same workspace. Anything else would render another tenant's zones and dimensions.
 * A layout of a workspace the caller (`req`) cannot reach is "Layout not found", the same answer as
 * an unknown id, so the refusal does not say the id exists in another tenant.
 * @returns {string|null} an error message, or null when allowed
 */
function layoutRefusal(db, layoutId, workspaceId, req) {
  const l = db.prepare('SELECT is_template, workspace_id FROM layouts WHERE id = ?').get(layoutId);
  if (!l) return 'Layout not found';
  if (!l.is_template && l.workspace_id !== workspaceId && !require('./tenancy').foreignWorkspaceReachable(req, l.workspace_id)) {
    return 'Layout not found';
  }
  if (!l.is_template && l.workspace_id !== workspaceId) return 'Layout is not in this playlist\'s workspace';
  return null;
}

/* ─── zone remapping when a playlist changes layout ─────────────────────────────────────────── */

const norm = (s) => String(s || '').trim().toLowerCase();

function overlap(a, b) {
  const ax2 = (Number(a.x_percent) || 0) + (Number(a.width_percent) || 0);
  const ay2 = (Number(a.y_percent) || 0) + (Number(a.height_percent) || 0);
  const bx2 = (Number(b.x_percent) || 0) + (Number(b.width_percent) || 0);
  const by2 = (Number(b.y_percent) || 0) + (Number(b.height_percent) || 0);
  const w = Math.max(0, Math.min(ax2, bx2) - Math.max(Number(a.x_percent) || 0, Number(b.x_percent) || 0));
  const h = Math.max(0, Math.min(ay2, by2) - Math.max(Number(a.y_percent) || 0, Number(b.y_percent) || 0));
  const inter = w * h;
  const union = area(a) + area(b) - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * A SUGGESTION for where each old zone's items go in the new layout — the person confirms or changes
 * it before anything moves. Same name first (case-insensitive), then the new zone covering the same
 * part of the screen best (intersection over union), then the main zone. Each new zone is offered
 * to at most one old zone by name or position, so two old zones do not silently pile into one when
 * a better home exists; whatever is left goes to the main zone.
 *
 * @returns {Object<string,string>} old zone id -> new zone id
 */
function suggestZoneMap(fromZones, toZones) {
  const out = {};
  const from = Array.isArray(fromZones) ? fromZones : [];
  const to = Array.isArray(toZones) ? toZones : [];
  if (!to.length) return out;
  const main = mainZone(to);
  const taken = new Set();
  for (const z of from) {
    const hit = to.find((n) => !taken.has(n.id) && norm(n.name) && norm(n.name) === norm(z.name));
    if (hit) { out[z.id] = hit.id; taken.add(hit.id); }
  }
  // Best remaining position matches, strongest first.
  const pairs = [];
  for (const z of from) {
    if (out[z.id]) continue;
    for (const n of to) if (!taken.has(n.id)) pairs.push({ from: z.id, to: n.id, score: overlap(z, n) });
  }
  pairs.sort((a, b) => b.score - a.score);
  for (const p of pairs) {
    if (p.score <= 0.05 || out[p.from] || taken.has(p.to)) continue;
    out[p.from] = p.to;
    taken.add(p.to);
  }
  for (const z of from) if (!out[z.id] && main) out[z.id] = main.id;
  return out;
}

/*
 * A layout as a SCREEN receives it: the row and its zones exactly as before (SELECT *), minus the
 * 3.0 bookkeeping column is_main (players have no use for it, and leaving it in would add a field to
 * every zoned screen's payload), with the screen's orientation version applied when the layout has
 * one (lib/layout-variants.js). No version, or variant null: byte-identical to the old load.
 */
function layoutForPayload(db, layoutId, variant = null) {
  const layout = loadLayout(db, layoutId);
  if (!layout) return null;
  for (const z of layout.zones) delete z.is_main;
  if (variant) require('./layout-variants').applyVariant(db, layout, variant);
  return layout;
}

module.exports = { loadLayout, layoutForPayload, mainZone, fillMainZone, zoneForNewItem, mainZoneIdForNewItem, screenLayoutForPlaylist, layoutRefusal, suggestZoneMap, overlap };
