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
 * Normalizes in place: a string attract_playlist_id is stored TRIMMED (the routes store this same
 * object), so the json_extract lookups below match what the players resolve.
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
  if (typeof config.attract_playlist_id === 'string') config.attract_playlist_id = config.attract_playlist_id.trim();
  const pid = config.attract_playlist_id;
  if (!blank(pid)) {
    if (typeof pid !== 'string' || pid.length > 100) return PLAYLIST_NOT_HERE;
    const ok = workspaceId && db.prepare('SELECT 1 FROM playlists WHERE id = ? AND workspace_id = ?').get(pid, workspaceId);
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
function resolve(db, assignments, deviceId, helpers = {}, workspacesOut = null) {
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
    const q = db.prepare(`SELECT p.published_snapshot, p.workspace_id FROM playlists p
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
      if (items.length) {
        out[pid] = items;
        // The playlist's own workspace: assemblePayload normalizes its items against it.
        if (workspacesOut) workspacesOut[pid] = row.workspace_id;
      }
    }
  } catch (e) {
    console.warn(`[attract] could not resolve attract playlists for ${deviceId}: ${e && e.message}`);
    return {};
  }
  return out;
}

/*
 * Lookups by the widget config's own JSON fields (json_valid first: a corrupt config is skipped, not
 * a thrown query). One indexed-by-nothing scan each, run at most once per call, never per playlist.
 */
// trim(): rows saved before validate() stored the trimmed id still match (players trim it too).
const NAMED_PLAYLIST = "CASE WHEN json_valid(w.config) THEN trim(json_extract(w.config, '$.attract_playlist_id'), ' ' || char(9) || char(10) || char(13)) END";
const IDLE_ON = "CASE WHEN json_valid(w.config) THEN CAST(json_extract(w.config, '$.attract_idle_min') AS INTEGER) > 0 ELSE 0 END";

/** Is the attract loop switched on in any widget at all? The cheap short-circuit for fan-outs. */
function anyAttractOn(db) {
  try {
    return !!db.prepare(`SELECT 1 FROM widgets w WHERE w.widget_type = 'webpage' AND ${IDLE_ON} LIMIT 1`).get();
  } catch (e) { return false; }
}

/**
 * The webpage widgets of the playlist's own workspace whose config names it as the attract
 * playlist, on or off ({ id, name }). Deleting such a playlist is refused (routes/playlists.js):
 * the screens would keep looping it from cache, and the widget's next save would fail validation.
 */
function widgetsNamingAttractPlaylist(db, playlistId) {
  if (!playlistId) return [];
  try {
    return db.prepare(`SELECT w.id, w.name FROM widgets w
        JOIN playlists p ON p.id = ? AND p.workspace_id = w.workspace_id
       WHERE w.widget_type = 'webpage' AND ${NAMED_PLAYLIST} = ? ORDER BY w.name`).all(playlistId, playlistId);
  } catch (e) { return []; }
}

/**
 * The screens that hold `playlistId` as an attract playlist: every screen playing a webpage widget
 * of the SAME workspace whose attract loop is on and names it. Used by the publish fan-out, so
 * editing the attract playlist reaches those screens now rather than on their next unrelated
 * refresh. `devicesForWidget(widgetId)` is injected so the caller decides how far the lookup goes.
 */
function devicesForAttractPlaylist(db, playlistId, devicesForWidget) {
  const ids = new Set();
  if (!playlistId || !anyAttractOn(db)) return [];
  const rows = db.prepare(`SELECT w.id, w.widget_type, w.config FROM widgets w
      JOIN playlists p ON p.id = ? AND p.workspace_id = w.workspace_id
     WHERE w.widget_type = 'webpage' AND ${IDLE_ON} AND ${NAMED_PLAYLIST} = ?`).all(playlistId, playlistId);
  for (const w of rows) {
    const cfg = kioskLogic.parseAttract(w.widget_type, w.config);
    if (!cfg || cfg.playlistId !== playlistId) continue;
    for (const d of devicesForWidget(w.id)) ids.add(d);
  }
  return [...ids];
}

/*
 * The kiosk widgets whose attract playlist HOLDS an item (a widget or a file), in one joined query.
 * devices-playing runs this on every widget save and data-source refresh, so it returns at once
 * when no widget anywhere has the loop on. Two fixed statements, not a column spliced into SQL.
 */
const HOLDING_SQL = {
  content_id: `SELECT DISTINCT w.id, w.widget_type, w.config, p.id AS playlist_id FROM playlist_items pi
      JOIN playlists p ON p.id = pi.playlist_id
      JOIN widgets w ON w.workspace_id = p.workspace_id AND w.widget_type = 'webpage'
     WHERE pi.content_id = ? AND ${IDLE_ON} AND ${NAMED_PLAYLIST} = p.id`,
  widget_id: `SELECT DISTINCT w.id, w.widget_type, w.config, p.id AS playlist_id FROM playlist_items pi
      JOIN playlists p ON p.id = pi.playlist_id
      JOIN widgets w ON w.workspace_id = p.workspace_id AND w.widget_type = 'webpage'
     WHERE pi.widget_id = ? AND ${IDLE_ON} AND ${NAMED_PLAYLIST} = p.id`,
};
function kioskWidgetsLoopingItem(db, column, value) {
  if (!anyAttractOn(db)) return [];
  // security-ok(sql-dynamic): one of two fixed statements built only from this module's constants; the value is a ? placeholder
  return db.prepare(column === 'content_id' ? HOLDING_SQL.content_id : HOLDING_SQL.widget_id).all(value).filter((w) => {
    const cfg = kioskLogic.parseAttract(w.widget_type, w.config);
    return cfg && cfg.playlistId === w.playlist_id;
  }).map((w) => w.id);
}

module.exports = {
  validate, resolve, anyAttractOn, widgetsNamingAttractPlaylist, devicesForAttractPlaylist, kioskWidgetsLoopingItem,
  PLAYLIST_NOT_HERE,
};
