'use strict';

/*
 * #1006 idle attract loop for interactive kiosks: the server side.
 *
 * The settings are four keys in an interactive webpage widget's config (the player rules are
 * KioskLogic.parseAttract in lib/kiosk-logic.js, held to shared/kiosk-attract-vectors.json):
 *   attract_idle_min, attract_playlist_id, attract_quiet_start, attract_quiet_end
 *
 * validate()  the save-time gate for POST/PUT /api/widgets. The playlist must be in the widget's
 *             own workspace; another workspace's id is refused with the same words as an unknown
 *             one, so the answer never says which ids exist elsewhere.
 * resolve()   the payload side: the published items of every attract playlist the payload's
 *             interactive items name, keyed by playlist id. Sent top-level as `attract_playlists`
 *             so the player holds them (and their media) with the rest of the cached payload and
 *             can start the loop with the network down. Tenant-checked again here: a playlist
 *             counts only when it is in the same workspace as the WIDGET that names it, so a
 *             config written by another path (an import, mesh replication, a hand edit) can never
 *             put another tenant's content on a screen.
 */

const kioskLogic = require('./kiosk-logic');

const HM_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const PLAYLIST_NOT_HERE = 'Attract loop: that playlist is not in this workspace.';

function blank(v) { return v === undefined || v === null || v === ''; }

/**
 * Returns an error string, or null when the attract settings are fine (or absent, or the widget is
 * not a webpage). `workspaceId` is the widget's workspace; a platform template (null) cannot name a
 * workspace playlist, so any playlist id there is refused.
 */
function validate(db, type, config, workspaceId) {
  if (type !== 'webpage' || !config || typeof config !== 'object') return null;
  const min = config.attract_idle_min;
  let on = false;
  if (!blank(min)) {
    const n = typeof min === 'number' ? min : (typeof min === 'string' && min.trim() !== '' ? Number(min) : NaN);
    if (!Number.isInteger(n) || n < 0 || n > kioskLogic.ATTRACT_MAX_MIN) {
      return `Attract loop: the idle time must be a whole number of minutes from 1 to ${kioskLogic.ATTRACT_MAX_MIN} (0 turns it off).`;
    }
    on = n > 0;
  }
  const pid = config.attract_playlist_id;
  if (!blank(pid)) {
    if (typeof pid !== 'string' || pid.length > 100) return PLAYLIST_NOT_HERE;
    const ok = workspaceId && db.prepare('SELECT 1 FROM playlists WHERE id = ? AND workspace_id = ?').get(pid.trim(), workspaceId);
    if (!ok) return PLAYLIST_NOT_HERE;
  } else if (on) {
    return 'Attract loop: choose the playlist to play when nobody is using the screen.';
  }
  const qs = config.attract_quiet_start, qe = config.attract_quiet_end;
  for (const v of [qs, qe]) {
    if (!blank(v) && (typeof v !== 'string' || !HM_RE.test(v.trim()))) {
      return 'Attract loop: quiet hours are times like 22:00.';
    }
  }
  if (blank(qs) !== blank(qe)) return 'Attract loop: give quiet hours both a start and an end, or neither.';
  return null;
}

/**
 * { [playlistId]: items } for the interactive items in `assignments` that name an attract playlist.
 * `helpers` is the payload builder's item refreshers ({ refreshWidgetRevs, refreshContentRevs,
 * dropLiveIfUnsupported, stampFileUrls }), applied as for trigger playlists so the loop never plays
 * stale revisions. Never throws: a fault means "no attract loop", not a broken payload.
 */
function resolve(db, assignments, deviceId, helpers = {}) {
  const out = {};
  try {
    const wanted = new Map();   // playlist id -> widget id that named it (first wins)
    for (const a of Array.isArray(assignments) ? assignments : []) {
      if (!a || !a.widget_id || a.widget_type !== 'webpage') continue;
      const cfg = kioskLogic.parseAttract(a.widget_type, a.widget_config);
      if (!cfg || wanted.has(cfg.playlistId)) continue;
      wanted.set(cfg.playlistId, a.widget_id);
    }
    if (!wanted.size) return out;
    const q = db.prepare(`SELECT p.published_snapshot FROM playlists p
      JOIN widgets w ON w.id = ? AND w.workspace_id IS NOT NULL AND w.workspace_id = p.workspace_id
     WHERE p.id = ?`);
    for (const [pid, widgetId] of wanted) {
      const row = q.get(widgetId, pid);
      if (!row || !row.published_snapshot) continue;
      let items;
      try { items = JSON.parse(row.published_snapshot); } catch (e) { continue; }
      if (!Array.isArray(items)) continue;
      // An attract loop is media to look at: never another interactive page (a loop that holds
      // itself), never a live input. Zone placement means nothing in a full-screen overlay.
      items = items.filter((i) => i && typeof i === 'object' && !kioskLogic.parse(i.widget_type, i.widget_config))
        .map((i) => ({ ...i, zone_id: null }));
      if (helpers.refreshWidgetRevs) helpers.refreshWidgetRevs(items, deviceId);
      if (helpers.refreshContentRevs) helpers.refreshContentRevs(items);
      if (helpers.dropLiveIfUnsupported) items = helpers.dropLiveIfUnsupported(items);
      if (helpers.stampFileUrls) helpers.stampFileUrls(items, deviceId);
      if (items.length) out[pid] = items;
    }
  } catch (e) {
    console.warn(`[attract] could not resolve attract playlists for ${deviceId}: ${e && e.message}`);
    return {};
  }
  return out;
}

/**
 * The screens that hold `playlistId` as an attract playlist: every screen playing a webpage widget
 * of the SAME workspace whose attract settings name it. Used by the publish fan-out and by
 * devices-playing, so editing the attract playlist (or something in it) reaches those screens now
 * rather than on their next unrelated refresh. `devicesForWidget(widgetId)` is injected so the
 * caller decides how far the lookup may go (devices-playing passes its non-recursive base case).
 */
function devicesForAttractPlaylist(db, playlistId, devicesForWidget) {
  const ids = new Set();
  if (!playlistId) return [];
  const like = `%${String(playlistId).replace(/[\\%_]/g, '\\$&')}%`;
  const rows = db.prepare(`SELECT w.id, w.widget_type, w.config FROM widgets w
      JOIN playlists p ON p.id = ? AND p.workspace_id = w.workspace_id
     WHERE w.widget_type = 'webpage' AND w.config LIKE ? ESCAPE '\\'`).all(playlistId, like);
  for (const w of rows) {
    const cfg = kioskLogic.parseAttract(w.widget_type, w.config);
    if (!cfg || cfg.playlistId !== playlistId) continue;
    for (const d of devicesForWidget(w.id)) ids.add(d);
  }
  return [...ids];
}

module.exports = { validate, resolve, devicesForAttractPlaylist, PLAYLIST_NOT_HERE };
