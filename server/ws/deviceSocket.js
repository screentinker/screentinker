const { v4: uuidv4 } = require('uuid');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { resolveWithin } = require('../lib/safe-path');
const { normaliseIp } = require('../lib/normalise-ip');
const { isRtspsUrl } = require('../lib/remote-url');
const { db, pruneTelemetry, pruneScreenshots } = require('../db/database');
const { effectiveDeviceTz, reportedZone } = require('../lib/device-timezone');
const { makeClock } = require('../lib/local-clock');
const config = require('../config');
const heartbeat = require('../services/heartbeat');
const bootDefer = require('../lib/boot-defer');   // 2.0.1 first-boot player defer
const enrolKey = require('../lib/enrol-key');     // #313 URL-carried display identity
const mirrors = require('../lib/mirrors');         // 3.0 display-link mirrors
// A display whose socket has sent nothing for this long is treated as going away (players beat every
// 15s): a new opening replaces it rather than becoming its mirror.
const MIRROR_LIVE_MS = 40 * 1000;
const liveness = require('../lib/liveness'); // v4 core pass: pure ack/liveness/identity helpers
const commandQueue = require('../lib/command-queue');
const nowPlaying = require('../lib/now-playing');
// 3.0 screen verification: judges the screenshots that pass through ingestScreenshot below.
const screenVerify = require('../lib/screen-verify');
// 3.0.1: one fresh screenshot after pairing / new content, so the screen cards stop showing the old picture.
const previewRefresh = require('../lib/preview-refresh');
const devicePreview = require('../lib/device-preview');
const reconnectThrottle = require('../lib/reconnect-throttle');
const contentAckLimiter = require('../lib/content-ack-limiter');
const heartbeatFloor = require('../lib/heartbeat-floor');   // #777: per-device floor on heartbeat side effects
const statusLogWriter = require('../lib/status-log-writer');
const { normalizeTransitions } = require('../lib/transition-config');
const { normalizeWallRotation } = require('../lib/wall-geometry'); // #236 per-panel mounting rotation
const { protectSocket } = require('../lib/safe-socket');
const flapLimiter = require('../lib/flap-limiter');
const sessionSettle = require('../lib/session-settle');   // #148 patch2: eviction-storm debounce
const { resolveIdentity } = require('../lib/device-identity');
const { resolveSyncBackend } = require('../lib/sync-backend');
// Corporate (head office): the group-sync key and its one definition of sync membership.
const corpResolve = require('../lib/corporate/resolve');
const capsLib = require('../lib/player-capabilities');
const logCoalescer = require('../lib/log-coalescer');
const loopLag = require('../services/loop-lag');
const incidentClassify = require('../lib/incident-classify'); // offline-cause log: disconnect-reason + connectivity classification
// Which reconnects are incidents and which are a screen's socket coming back (lib/reconnect-incidents.js).
const reconnectIncidents = require('../lib/reconnect-incidents');
const reconnectBursts = reconnectIncidents.createBurstTracker();
const pluginHooks = require('../lib/plugins/hooks');
const { playerBrandForDevice } = require('../lib/branding'); // #674: device:paired carries the workspace brand
const pairLink = require('../lib/pair-link');   // #962: QR deep link beside the pairing code
const playerTermination = require('../lib/mesh/player-termination'); // scale-out C2: players on a replica

// Debounce window for marking a device offline on socket disconnect. Brief
// flap (Wi-Fi blip, Engine.IO ping miss, server-side eviction-then-reconnect)
// shouldn't toggle the dashboard. If a fresh register lands within this
// window, the pending offline transition is cancelled. Per-device timer is
// stored here; cleared by the register handlers and by stale-disconnect
// guards. In-memory only - the heartbeat checker is the safety net for
// server-restart-during-grace-window edge cases (any 'online' rows whose
// last_heartbeat is older than heartbeatTimeout get marked offline by the
// next checker sweep within heartbeatInterval).
const pendingOfflines = new Map();
// Nested offline states are deterministic for resolver inputs plus a schedule
// revision. Keep a bounded per-device cache so reconnect bursts do not rebuild
// every future playlist/layout payload. Content revisions live in resolverInputs
// and therefore naturally invalidate this key.
const offlineNestedStateCache = new Map();
const OFFLINE_NESTED_STATE_CACHE_LIMIT = 1024;
const OFFLINE_NESTED_STATE_CACHE_BYTES = 8 * 1024 * 1024;
let offlineNestedStateCacheBytes = 0;
function offlineStatePayload(payload) {
  const allowed = ['assignments', 'layout', 'orientation', 'background_color', 'playback_order', 'default_content'];
  const out = {};
  for (const key of allowed) if (Object.prototype.hasOwnProperty.call(payload, key)) out[key] = payload[key];
  return out;
}
function cachedOfflineState(key, build) {
  if (offlineNestedStateCache.has(key)) {
    const hit = offlineNestedStateCache.get(key);
    offlineNestedStateCache.delete(key);
    offlineNestedStateCache.set(key, hit);
    return hit.value;
  }
  const value = build();
  const bytes = Buffer.byteLength(JSON.stringify(value));
  if (bytes > OFFLINE_NESTED_STATE_CACHE_BYTES) return value;
  while (offlineNestedStateCache.size >= OFFLINE_NESTED_STATE_CACHE_LIMIT || offlineNestedStateCacheBytes + bytes > OFFLINE_NESTED_STATE_CACHE_BYTES) {
    const oldest = offlineNestedStateCache.keys().next().value;
    if (oldest === undefined) break;
    offlineNestedStateCacheBytes -= offlineNestedStateCache.get(oldest).bytes;
    offlineNestedStateCache.delete(oldest);
  }
  offlineNestedStateCache.set(key, { value, bytes });
  offlineNestedStateCacheBytes += bytes;
  return value;
}
function offlineStateRevision(workspaceId) {
  /* Published playlist snapshots are the authoritative item order/configuration;
   * content/widget/layout rows cover media replacement and linked resources.
   * Hashing this compact metadata invalidates future-state cache entries before
   * they can serve an old payload after a same-ID publish. */
  const parts = [];
  const rows = (sql) => { try { return db.prepare(sql).all(workspaceId); } catch (_) { return []; } };
  parts.push(rows('SELECT id,updated_at,published_snapshot,published_playback_order FROM playlists WHERE workspace_id = ? ORDER BY id'));
  parts.push(rows('SELECT id,updated_at,filepath,mime_type FROM content WHERE workspace_id = ? ORDER BY id'));
  parts.push(rows('SELECT id,updated_at,widget_type,config FROM widgets WHERE workspace_id = ? ORDER BY id'));
  parts.push(rows('SELECT l.id,l.updated_at,z.id AS zone_id,z.x_percent,z.y_percent,z.width_percent,z.height_percent,z.z_index,z.fit_mode FROM layouts l LEFT JOIN layout_zones z ON z.layout_id = l.id WHERE l.workspace_id = ? ORDER BY l.id,z.id'));
  // #1094: a zone override changes what a future state plays without touching any of the above.
  parts.push(rows('SELECT target_type,target_id,zone_id,playlist_id,updated_at FROM zone_overrides WHERE workspace_id = ? ORDER BY target_type,target_id,zone_id'));
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
const OFFLINE_DEBOUNCE_MS = 5000;

// #146: socket ids we force-disconnected via evictPriorSocket because a NEWER socket
// took over the device. evictPriorSocket runs at register time BEFORE the new socket
// is put in the connection map (registerConnection is later in the same handler), so
// the evicted socket's disconnect handler would see the still-old map entry, pass the
// stale-disconnect guard, and ARM a fresh offline timer — re-marking the device that
// just reconnected offline (the self-reset race). Tagging the id here lets that
// disconnect handler bail out instead of arming a timer. Drained on consumption.
const evictedSockets = new Set();

// Proof-of-play write throttle: per item and zone, with a burst cap per zone (lib/play-throttle.js
// says why). The live dashboard progress event is still forwarded every time. In-memory only.
const { createPlayThrottle, MIN_GAP_MS: PLAY_LOG_MIN_GAP_MS } = require('../lib/play-throttle');
const playThrottle = createPlayThrottle();
// Rows for what covers the screen (lib/play-overlay): their own throttle, their own remembered row.
const playOverlay = require('../lib/play-overlay');
const overlayThrottle = playOverlay.createOverlayThrottle();
const openOverlayRow = new Map();   // deviceId -> { rowid, type }; one per device, deleted on close and disconnect

/*
 * Close the device's most recent OPEN play. Hoisted out of the message handler (#307): it was
 * `db.prepare(...)` inline, recompiled on every advance.
 *
 * ⚠️ The comment that used to sit inside this template literal became SQL. Keep prose out of it.
 */
/*
 * The row this process most recently opened per device, so closing it is a primary-key update.
 *
 * ⚠️ BOUNDED BY DESIGN: one entry per device, replaced on each play_start, deleted on close and on
 * disconnect. It is a cache of something the database already knows — losing it costs a fallback
 * query, never correctness.
 */
const openPlayRow = new Map();
// The zone is part of the key: two zones of one screen can show the same item at once.
const playKey = (contentId, widgetId, zoneId) => `${contentId || ''}|${widgetId || ''}|${zoneId || ''}`;

function rememberOpenPlay(deviceId, contentId, widgetId, rowid, zoneId) {
  openPlayRow.set(deviceId, { rowid, key: playKey(contentId, widgetId, zoneId) });
}

/*
 * The remembered rowid for this device IF it describes the play being closed, and forget it either
 * way. The key check matters: a player can report the end of something this process never saw it
 * start, and closing our remembered row for it would end the WRONG play — silently, with a
 * plausible duration. When the keys disagree we fall back to the search, which is what the
 * database can still answer correctly.
 */
function takeOpenPlay(deviceId, contentId, widgetId, zoneId) {
  const e = openPlayRow.get(deviceId);
  if (!e) return null;
  openPlayRow.delete(deviceId);
  return e.key === playKey(contentId, widgetId, zoneId) ? e.rowid : null;
}

/*
 * #649: a bundle asked to be skipped, so the play it opened was not a play. The row is DELETED, not
 * closed with completed=0: Reports count rows, so an "incomplete" row would still be a play.
 *
 * ⚠️ ONLY THE ROW THAT ITEM OPENED. The remembered rowid when it describes this item; otherwise the
 * newest open row for this device and item (and zone) that started no earlier than the item did —
 * the player says how long the item was on screen, so the window needs no clock agreement between
 * the two. Nothing older can match: an earlier, real play of the same bundle (a campaign zone never
 * sends play_end, so those stay open) must survive its later skip. When nothing matches, the start
 * was throttled and never written, and there is nothing to retract.
 *
 * playLogAtBeforeOpen is the throttle's undo token for the remembered row, so a retraction can wind
 * the throttle back (see the play_end branch). Same bound as openPlayRow: one
 * entry per device, replaced on each logged start, deleted on disconnect.
 */
const playLogAtBeforeOpen = new Map();
const _deleteOpenPlayById = db.prepare(`DELETE FROM play_logs WHERE rowid = ? AND ended_at IS NULL
  AND (content_id = ? OR widget_id = ?)`);
const _deleteRecentOpenPlay = db.prepare(`
  DELETE FROM play_logs WHERE id = (
    SELECT id FROM play_logs
    WHERE device_id = ? AND ended_at IS NULL
      AND (content_id = ? OR widget_id = ?)
      AND COALESCE(zone_id, '') = COALESCE(?, '')
      AND started_at >= ?
    ORDER BY started_at DESC, id DESC LIMIT 1
  )
`);
const SKIP_WINDOW_SLACK_SEC = 2;

function retractSkippedPlay(deviceId, data, endSec) {
  const contentId = data.content_id || null;
  const widgetId = data.widget_id || data.content_id || null;
  /*
   * The remembered row, if it is this item's. Matched against the ROW rather than playKey: a player
   * may name a widget in content_id (Android does), and the row's columns are what the start resolved.
   */
  const e = openPlayRow.get(deviceId);
  const before = playLogAtBeforeOpen.get(deviceId);
  let removed = e ? _deleteOpenPlayById.run(e.rowid, contentId, widgetId).changes : 0;
  const known = removed ? e.rowid : null;
  if (known != null) { openPlayRow.delete(deviceId); playLogAtBeforeOpen.delete(deviceId); }
  if (!removed) {
    const ranSec = Math.ceil(Math.max(0, Math.min(Number(data.elapsed_ms) || 0, 86400000)) / 1000);
    removed = _deleteRecentOpenPlay.run(deviceId, contentId, widgetId, data.zone_id || null,
      endSec - ranSec - SKIP_WINDOW_SLACK_SEC).changes;
  }
  /*
   * Wind the throttle back to before the retracted play. The next item starts within the same second
   * or two, and a throttle still counting the retracted play would drop THAT one: a real play lost
   * to make room for one that never happened.
   */
  if (removed && known != null) playThrottle.undo(before);
  return removed;
}

/*
 * #299 offline backfill insert. Hoisted for the same reason as the others (#307) and with more
 * cause: this one runs in a LOOP over a replayed batch, so an inline prepare recompiled the
 * statement once per replayed play.
 */
const _insertBackfillPlay = db.prepare(`
  INSERT OR IGNORE INTO play_logs
    (device_id, content_id, widget_id, zone_id, content_name, started_at, ended_at,
     duration_sec, completed, trigger_type, client_event_id, workspace_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'playlist', ?,
          (SELECT workspace_id FROM devices WHERE id = ?))
`);
// The same for a backfilled overlay play (lib/play-overlay), prepared on first use (see _insertOverlayPlay).
let _insertBackfillOverlayStmt = null;
const _insertBackfillOverlayPlay = { run: (...a) => (_insertBackfillOverlayStmt || (_insertBackfillOverlayStmt = db.prepare(`
  INSERT OR IGNORE INTO play_logs
    (device_id, content_id, widget_id, zone_id, content_name, started_at, ended_at,
     duration_sec, completed, trigger_type, overlay_id, overlay_name, client_event_id, workspace_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          (SELECT workspace_id FROM devices WHERE id = ?))
`))).run(...a) };

/*
 * Scale-out C2: the timestamps are PARAMETERS, not strftime('now'). A play forwarded by a replica
 * carries the moment the replica received it (`ts`), and a play that waited in the replica's outbox
 * through an outage must be recorded at the time it happened, not the time the queue drained —
 * otherwise a day of proof-of-play collapses onto one second. A local socket passes Date.now().
 */
/*
 * ⚠️ workspace_id IS SNAPSHOTTED HERE, IN THE SAME STATEMENT, and must never be resolved later by
 * joining devices. Where a play happened is a fact about the past. A reseller moving a display
 * from one client's workspace to another's would otherwise rewrite history — the old plays start
 * appearing in the new tenant's reports and disappear from the previous one's — and once
 * services/play-rollup has aggregated and the raw rows are pruned, that is unrecoverable.
 *
 * A correlated subquery rather than a second round trip: this is the hot path (107k inserts/day
 * measured on production) and the lookup is a covering hit on the devices primary key.
 */
const _insertPlay = db.prepare(`
  INSERT INTO play_logs (device_id, content_id, widget_id, zone_id, content_name, started_at, trigger_type, workspace_id)
  VALUES (?, ?, ?, ?, ?, ?, 'playlist', (SELECT workspace_id FROM devices WHERE id = ?))
`);

/*
 * 3.0 campaigns (lib/campaign.js): a layout step's own proof-of-play row, and the layout a zone
 * item played in. The layout must be one this device's workspace may show (its own, or a template):
 * a player cannot attribute plays to another tenant's layout by naming its id.
 */
// Prepared on first use, not at load: a hand-built test schema without play_logs.layout_id must
// still be able to load this module.
const _layoutForPlay = { get: (...a) => db.prepare(`SELECT l.id, l.name FROM layouts l WHERE l.id = ?
  AND (l.is_template = 1 OR l.workspace_id = (SELECT workspace_id FROM devices WHERE id = ?))`).get(...a) };
const _insertLayoutPlay = { run: (...a) => db.prepare(`
  INSERT INTO play_logs (device_id, content_id, widget_id, zone_id, content_name, started_at, trigger_type, workspace_id, layout_id)
  VALUES (?, NULL, NULL, NULL, ?, ?, 'layout', (SELECT workspace_id FROM devices WHERE id = ?), ?)
`).run(...a) };
const lastLayoutLogAt = new Map();
// QA pass 6 fresh6-3: layout_end closes the device's open row for that layout step.
const _closeLayoutPlay = { run: (...a) => db.prepare(`
  UPDATE play_logs SET ended_at = ?, duration_sec = ? - started_at, completed = 1
  WHERE id = (SELECT id FROM play_logs WHERE device_id = ? AND trigger_type = 'layout' AND ended_at IS NULL AND layout_id = ?
              ORDER BY started_at DESC, id DESC LIMIT 1)
`).run(...a) };

/*
 * An overlay's row (lib/play-overlay): its type and the trigger or cover that made it. Prepared on
 * first use, like the layout statements: a hand-built test schema without the overlay columns must
 * still load this module.
 */
const lazyStatement = (sql) => {
  let st = null;
  // security-ok(sql-dynamic): `sql` is only ever one of the constant template literals right below, with ? placeholders
  return { run: (...a) => (st || (st = db.prepare(sql))).run(...a) };
};
const _insertOverlayPlay = lazyStatement(`
  INSERT INTO play_logs (device_id, content_id, widget_id, zone_id, content_name, started_at, trigger_type,
                         overlay_id, overlay_name, workspace_id)
  VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, (SELECT workspace_id FROM devices WHERE id = ?))
`);
const _closeOverlayPlay = lazyStatement(`
  UPDATE play_logs SET ended_at = MAX(started_at, ?), duration_sec = MAX(0, ? - started_at), completed = ?
  WHERE id = (SELECT id FROM play_logs WHERE device_id = ? AND trigger_type = ? AND ended_at IS NULL
              ORDER BY started_at DESC, id DESC LIMIT 1)
`);
const _closeOverlayPlayById = lazyStatement(`
  UPDATE play_logs SET ended_at = MAX(started_at, ?), duration_sec = MAX(0, ? - started_at), completed = ?
  WHERE rowid = ? AND ended_at IS NULL AND trigger_type = ?
`);
/*
 * A player shows one overlay of a type at a time, so a new start proves any earlier open row of that
 * type on the device ended by then: its play_end was lost (a dropped link, a crash, another node).
 * Closed there as cut short rather than left for the stranded-play sweep, which would credit a cover
 * (no stored length) with up to an hour. Other overlay types are left alone: a trigger can fire while
 * a cover is up. Rows of this type that started later are not touched.
 */
const _closeEarlierOverlayPlays = lazyStatement(`
  UPDATE play_logs SET ended_at = ?, duration_sec = MAX(0, ? - started_at), completed = 0
  WHERE device_id = ? AND trigger_type = ? AND ended_at IS NULL AND started_at <= ?
`);

/*
 * Close by rowid — the whole point of remembering it.
 *
 * The end is clamped to the start: an end moment comes from the player (ago_ms, up to 120 s back),
 * and a cover that went up before the item started (the loop advanced while the command was in
 * flight) would otherwise write an end before the start and a negative duration_sec, which reports
 * and the export then sum. Same clamp in every close below.
 */
const _closePlayById = db.prepare(`
  UPDATE play_logs SET ended_at = MAX(started_at, ?),
    duration_sec = MAX(0, ? - started_at),
    completed = ?
  WHERE rowid = ? AND ended_at IS NULL
`);

const _closePlay = db.prepare(`
  UPDATE play_logs SET ended_at = MAX(started_at, ?),
    duration_sec = MAX(0, ? - started_at),
    completed = ?
  WHERE id = (
    SELECT id FROM play_logs
    WHERE device_id = ? AND ended_at IS NULL
      AND (content_id = ? OR widget_id = ?)
      AND (? IS NULL OR zone_id = ?)
      AND COALESCE(trigger_type, '') NOT IN ('trigger', 'cover')
    ORDER BY started_at DESC, id DESC LIMIT 1
  )
`);
/*
 * #299 offline backfill. The rules live in lib/play-backfill so they can be tested without a
 * socket; the batch cap is what replaces the throttle above for replayed plays, since a flush
 * must not be decimated by a limiter meant to bound a runaway LIVE player.
 */
const { normalizeBackfillPlay, boundBatch, closeStrandedPlays, correctSweptPlays } = require('../lib/play-backfill');
// Existence probes for the proof-of-play insert (see the play_start handler): the id a
// player reports comes from its CACHED playlist and can outlive the row it names.
const contentExists = db.prepare('SELECT 1 FROM content WHERE id = ?').pluck();
const widgetExists = db.prepare('SELECT 1 FROM widgets WHERE id = ?').pluck();
// #473 v2 interactive-page sessions ('kiosk-sessions' applier).
const KIOSK_END_REASONS = new Set(['idle', 'error', 'interrupted']);
const _deviceWorkspace = db.prepare('SELECT workspace_id FROM devices WHERE id = ?');
const _widgetWorkspace = db.prepare('SELECT workspace_id FROM widgets WHERE id = ?');
const _insertKioskSession = db.prepare(`INSERT OR IGNORE INTO kiosk_sessions
  (device_id, workspace_id, widget_id, client_id, started_at, duration_sec, end_reason, pages) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);

// #142 dedup + #143 per-device rate budget + global loop-lag valve for content-acks
// all live in one control: lib/content-ack-limiter.js (required above as
// contentAckLimiter). Kept out of this file so there is a single limiter on the path.

// #143 fingerprint-reclaim deferral log throttle: deviceId -> last-logged ms, so a
// device retrying reclaim every ~2s logs at most once per reclaimRejectLogWindowMs.
const lastReclaimRejectLogAt = new Map();
const { getUserPlan } = require('../middleware/subscription');
// Phase 2.3: deviceRoom() resolves a device_id to its workspace room so
// dashboardNs.emit can be scoped instead of broadcast platform-wide.
const { deviceRoom, emitToWorkspace } = require('../lib/socket-rooms');

/*
 * #1167: store an APK update failure (or its clearing) and tell the screen's workspace, so the
 * device page can say so right after Force Update instead of only in the screen log.
 */
function noteOtaFailure(deviceId, failure) {
  try {
    const lib = require('../lib/apk-ota-failure');
    if (!lib.record(db, deviceId, failure)) return;
    emitToDeviceWorkspace(_dashboardNsRef, deviceId, 'dashboard:device-ota', {
      device_id: deviceId, ota_failure: failure ? failure.code : null, ota_failure_version: failure ? failure.version : null,
    });
  } catch (e) { console.warn(`[ota] failure report from ${deviceId}: ${e.message}`); }
}

function emitToDeviceWorkspace(dashboardNs, deviceId, event, payload) {
  if (!dashboardNs) return;   // an applier called before the namespaces exist (a unit test, a mesh write at boot)
  emitToWorkspace(dashboardNs, deviceRoom(deviceId), event, payload);
}

/*
 * ⚠️ dashboard:shell-result and dashboard:device-log are NOT workspace broadcasts: they go only to
 * the sockets that could have run the shell themselves (ws/dashboardSocket.js emitToShellUsers —
 * see there for why). Required lazily: dashboardSocket requires this module.
 */
function emitToShellUsers(dashboardNs, deviceId, event, payload) {
  if (!dashboardNs) return;
  require('./dashboardSocket').emitToShellUsers(dashboardNs, deviceId, event, payload);
}

// In-memory store for latest screenshot per device (avoids disk writes during streaming)
let lastScreenshots = {};

// Generate a random device token
// Persist the panel-reported device_info onto the devices row. Shared by device:register and the
// lightweight #160 device:info event (which re-reports after a volume/brightness change so the
// dashboard reflects it without a full re-register / playlist push). Older APKs omit newer fields.
/* #1311: only the known keys, in range; anything else is "no sensor". */
const PRESENCE_STATES = ['off', 'ok', 'busy', 'no_access', 'error'];
function cleanPresence(p) {
  if (!p || typeof p !== 'object' || !Number.isInteger(p.pin) || !Number.isInteger(p.minutes) || p.pin < 2 || p.pin > 27 || p.minutes < 1 || p.minutes > 240) return null;
  return JSON.stringify({ pin: p.pin, minutes: p.minutes, active_low: p.active_low === true, state: PRESENCE_STATES.includes(p.state) ? p.state : 'error' });
}

function applyDeviceInfo(deviceId, di) {
  const num = (v) => (typeof v === 'number' ? v : null);
  // Pixel sizes are a player's own report and reach the dashboard's HTML: whole, plausible numbers
  // or nothing. SQLite would otherwise keep a string in an INTEGER column as TEXT, markup and all.
  const px = (v) => (Number.isInteger(v) && v > 0 && v <= 100000 ? v : null);
  // Upgrade incident: if the reported app_version differs from what we had stored, log it
  // (old → new) in the incident feed. Server-side, so it covers every client (Android/Tizen/web)
  // with no client change. Only when we HAD a prior version (a fresh pair isn't an "upgrade").
  try {
    if (di.app_version) {
      const prev = db.prepare('SELECT app_version FROM devices WHERE id = ?').get(deviceId);
      if (prev && prev.app_version && prev.app_version !== di.app_version) {
        db.prepare("INSERT INTO device_events (device_id, type, reason, detail) VALUES (?, 'upgrade', 'upgrade', ?)")
          .run(deviceId, `${prev.app_version} → ${di.app_version}`);
      }
    }
  } catch (_) { /* incident feed is best-effort */ }
  db.prepare(`UPDATE devices SET android_version = ?, app_version = ?, screen_width = ?, screen_height = ?, render_width = ?, render_height = ?,
    ota_status = ?, ota_target_version = ?, ota_attempts = ?, tier = ?, foreign_device_owner = ?,
    can_write_settings = ?, accessibility_enabled = ?, overlay_granted = ?, capture_mode = ?, wifi_mode = ?, preload_effective = ?,
    media_volume = ?, system_brightness = ?, window_brightness = ?, screen_off_timeout_ms = ?, presence_sensor = ?, ota_updated_at = strftime('%s','now') WHERE id = ?`)
    .run(di.android_version, di.app_version, px(di.screen_width), px(di.screen_height), px(di.render_width), px(di.render_height),
      di.ota_status ?? 'none', di.ota_target_version ?? null, di.ota_attempts ?? 0,
      Number.isInteger(di.tier) ? di.tier : 0, di.foreign_device_owner ? 1 : 0,
      di.can_write_settings ? 1 : 0, di.accessibility_enabled ? 1 : 0, di.overlay_granted ? 1 : 0,
      // Absent (older build, non-Android player) must stay NULL rather than become a bogus tier.
      ['projection', 'accessibility', 'view', 'none'].includes(di.capture_mode) ? di.capture_mode : null,
      // #720: same rule — an older player has no wifi_mode and must stay NULL (lib/device-wifi.js).
      require('../lib/device-wifi').cleanMode(di.wifi_mode),
      // Preload the next item: what the player does, not what was chosen. Absent stays NULL.
      require('../lib/preload-mode').parsePreloadMode(di.preload_effective) || null,
      num(di.media_volume), num(di.system_brightness), num(di.window_brightness), num(di.screen_off_timeout_ms),
      cleanPresence(di.presence_sensor),
      deviceId);
}

/*
 * Persist panel-reported hardware identity (model / OS build / serial / which output).
 *
 * Deliberately NOT folded into applyDeviceInfo. That function is a blind full-row overwrite, and
 * an empty device_info once nulled seventeen columns every five minutes because `{}` is truthy —
 * the exact failure that degraded the browser player family. These fields arrive only on a full
 * register, so the same shape here would wipe them on every lightweight refresh.
 *
 * COALESCE is the guard: a report that omits a field leaves the stored value alone. Hardware
 * identity does not change under a device that is still the same device, so "no news" must mean
 * "unchanged", never "gone".
 *
 * Accepts the fields from device_info OR the top level. The player sends them at the top level
 * today; device_info is where every other panel-reported fact lives, so reading both means the
 * client can move without a flag day in either direction.
 */
function applyHardwareIdentity(deviceId, data) {
  const di = (data && data.device_info) || {};
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 64) : null);
  const model = str(di.hardware_model ?? data.bs_model);
  const serial = str(di.hardware_serial ?? data.bs_serial);
  const osVersion = str(di.hardware_os_version ?? data.bs_os_version);
  const rawOutput = di.output_index ?? data.bs_screen;
  const output = Number.isInteger(rawOutput) && rawOutput > 0 ? rawOutput : null;
  // Base64 of a 128 or 256 byte block, so ~172/344 chars. Capped generously to allow for a panel
  // with several extension blocks while refusing anything that is clearly not an EDID — this is
  // device-supplied and lands in a column the dashboard renders.
  const edidRaw = typeof (di.hardware_edid ?? data.bs_edid) === 'string'
    ? (di.hardware_edid ?? data.bs_edid).trim().slice(0, 4096) || null
    : null;

  if (model == null && serial == null && osVersion == null && output == null && edidRaw == null) return;

  db.prepare(`UPDATE devices SET
      hardware_model      = COALESCE(?, hardware_model),
      hardware_serial     = COALESCE(?, hardware_serial),
      hardware_os_version = COALESCE(?, hardware_os_version),
      output_index        = COALESCE(?, output_index),
      hardware_edid       = COALESCE(?, hardware_edid)
    WHERE id = ?`)
    .run(model, serial, osVersion, output, edidRaw, deviceId);
}

/*
 * Persist what the player says it can do.
 *
 * Written on every register rather than change-detected like persistIdentity, because the set is
 * RUNTIME state, not identity: an Android panel gains remote.screenshot the moment accessibility
 * is switched on and loses the device-owner commands if it is demoted, with no reconnect and no
 * version change to notice. A stale set here means the dashboard hides a control the panel now
 * has, or offers one it just lost — the exact failure this whole mechanism exists to prevent.
 *
 * ⚠️ An absent declaration must leave the column ALONE. A player that does not declare (every
 * device in the field today, and any older build after an upgrade) has to keep falling back to its
 * platform baseline. Writing NULL would give the same outcome, but writing '[]' would strip its
 * entire UI — and those two are one typo apart, which is why parseDeclared's null return is
 * checked explicitly rather than folded into a COALESCE.
 *
 * An EMPTY declaration is the opposite case and is a real statement — a BrightSign widget with no
 * host bridge, say — so it is stored as '[]' and honoured rather than silently upgraded.
 */
function applyCapabilities(deviceId, data, socket) {
  require('../lib/content-signing').heardFrom(deviceId, data, socket);
  // Top level is where all four players put it; device_info is accepted too so a client that
  // nests it inside its identity block is not silently ignored.
  const raw = data && (data.capabilities ?? (data.device_info && data.device_info.capabilities));

  // parseDeclared drops names this server does not understand, so a newer player cannot grow the
  // column unboundedly, and returns null for both "absent" and "malformed" — neither of which is
  // a statement about the device, so both leave the baseline in charge.
  // #1174: which video codecs the player's decoder lacks, reported beside the capabilities (same two
  // places). Same rule: absent or malformed leaves the column alone; a list (even []) is a statement.
  try {
    const rawCodecs = data && (data.missing_video_codecs ?? (data.device_info && data.device_info.missing_video_codecs));
    const codecs = require('../lib/video-variants').parseMissingCodecs(rawCodecs);
    if (codecs !== null) db.prepare('UPDATE devices SET missing_video_codecs = ? WHERE id = ?').run(JSON.stringify(codecs), deviceId);
  } catch (_) { /* a codec report must never cost the player its registration */ }

  const declared = capsLib.parseDeclared(raw);
  if (declared === null) {
    // One name must not outlive the build that sent it. A screen put back on an old build that declares
    // nothing would be sent signed messages it cannot read.
    const had = capsLib.parseDeclared((db.prepare('SELECT capabilities FROM devices WHERE id = ?').get(deviceId) || {}).capabilities);
    if (had && had.includes('playlist.verify')) db.prepare('UPDATE devices SET capabilities = ? WHERE id = ?').run(JSON.stringify(had.filter((c) => c !== 'playlist.verify')), deviceId);
    return;
  }

  const before = capsLib.supports(db.prepare('SELECT capabilities, platform FROM devices WHERE id = ?').get(deviceId), 'playback.wall_slides');
  db.prepare('UPDATE devices SET capabilities = ? WHERE id = ?').run(JSON.stringify(declared), deviceId);
  // A wall is one TV only while every member can do it: when this screen gains or loses that, the others change with it.
  if (before !== declared.includes('playback.wall_slides')) setImmediate(() => refreshSyncedWall(deviceId));
}

function generateDeviceToken() {
  return crypto.randomBytes(32).toString('hex');
}

// Validate device_id + device_token pair. Returns true if valid.
function validateDeviceToken(deviceId, token) {
  if (!deviceId || !token) return false;
  const row = db.prepare('SELECT device_token FROM devices WHERE id = ?').get(deviceId);
  if (!row || !row.device_token) return false;
  // Constant-time comparison to prevent timing attacks
  try {
    return crypto.timingSafeEqual(Buffer.from(row.device_token), Buffer.from(token));
  } catch {
    return false;
  }
}

/*
 * 3.0: the device's address, resolved with the SAME trust list Express uses for req.ip
 * (config/cloudflareIps trustedProxies). This used to take the first X-Forwarded-For entry from
 * anyone, so a device could claim 127.0.0.1 — and devices.ip_address being loopback is what tells
 * a server-on-a-player that this is its own screen and lets the dashboard capture the host's
 * framebuffer for it (dashboardSocket bsCapture.isLoopback). Now a forwarded address counts only
 * when it arrived through a proxy we trust; a direct connection is its peer address.
 */
let _trustProxy = null;
function getClientIp(socket) {
  const peer = normaliseIp(socket.handshake.address);
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (!forwarded) return peer;
  try {
    if (!_trustProxy) {
      const proxyaddr = require('proxy-addr');
      _trustProxy = proxyaddr.compile(require('../config/cloudflareIps').trustedProxies);
    }
    return normaliseIp(require('proxy-addr')({ connection: { remoteAddress: peer }, headers: { 'x-forwarded-for': forwarded } }, _trustProxy));
  } catch {
    return peer;
  }
}

// #146: route status transitions through the batched, coalescing writer instead of
// an immediate INSERT-per-transition. A flapping device no longer writes a row per
// flap (the table-bloat feedback loop); the per-device age prune now lives in the
// writer and uses config.statusLogRetentionDays (was a hardcoded 7 days here — one
// source of truth). devices.status is still updated immediately by callers; only
// this audit log is deferred to the next flush.
function logDeviceStatus(deviceId, status, reason, detail) {
  statusLogWriter.record(deviceId, status, reason, detail);
  if (status === 'online' || status === 'offline') {
    pluginHooks.emit('device.' + status, { device_id: deviceId, reason: reason || null });
  }
}


// Build playlist payload with layout and zones
// Reads from published_snapshot (Phase 3) so draft edits don't affect live devices
// #group-sync: membership is the device_group_members m2m table (a device can be in several
// groups). Sync-eligible members = the group's members whose playlist MATCHES the group's shared
// playlist. A member on a different playlist is ignored (never synced) — index sync would be
// meaningless. Ordered by id for a stable auto-election.
// platform + ip_address are selected for the sync-backend resolver, not for election: it decides
// native-vs-ours from what the members ARE (BrightSign?) and where they are (one L2 network?).
function groupSyncMembers(group, cohort) {
  /*
   * ⚠️ Membership is decided on the RESOLVED playlist. This used to read d.playlist_id, i.e. the
   * copy the old fan-out left on each device — so once group and wall playlists stopped being
   * copied down, every member would have failed this match and no group would ever have synced.
   * Five readers of that column lived here, none of them listed in the inheritance design doc;
   * they were found by grepping before the writers were changed, not after.
   *
   * ⚠️ And on the SYNC KEY, not the group's raw playlist id: when a head office mandate covers the
   * group its members play the corporate playlist, which is what they must share. With no mandate
   * the key IS group.playlist_id and the query is the one that was here. ONE helper serves all four
   * readers (this, deviceSyncGroup, syncDecisionFor, groupSenderEligible) — see
   * lib/corporate/resolve.js.
   */
  // `cohort`: the members on that playlist (regression-p3-4: a group split across zones by a
  // local-time schedule is two cohorts, each synced and led on its own). Omitted: the main key.
  return corpResolve.syncMembers(db, group, 'd.id, d.status, d.platform, d.ip_address', cohort);
}

// Elect the group's sync leader: the pinned leader if it's an online, playlist-matching member;
// else the first online matching member; else the first matching member (stable id while all
// offline). null if the group has no eligible members.
function resolveGroupLeader(group, cohort) {
  const members = groupSyncMembers(group, cohort);
  if (!members.length) return null;
  const online = members.filter(m => m.status === 'online');
  if (group.leader_device_id && online.some(m => m.id === group.leader_device_id)) return group.leader_device_id;
  if (online.length) return online[0].id;
  return members[0].id;
}

// The device's sync group: a sync-enabled group it belongs to (m2m) whose shared playlist THIS
// device is on. Deterministic pick if it's somehow in several. Returns the group row or null.
function deviceSyncGroup(deviceId, devicePlaylistId) {
  // Same sync key as groupSyncMembers; identical to the old query when no mandate exists.
  return corpResolve.deviceSyncGroup(db, deviceId, devicePlaylistId);
}

// Build the group_sync block for a device, or null (the playlist-match guard lives in deviceSyncGroup).
function resolveGroupSync(device, deviceId) {
  // device.playlist_id is already the resolved id (buildPlaylistPayload selects it from the view).
  const group = deviceSyncGroup(deviceId, device?.playlist_id);
  if (!group) return null;
  // The device's own cohort: the members on the same playlist, with a leader among them.
  const members = groupSyncMembers(group, device.playlist_id);
  const leaderId = resolveGroupLeader(group, device.playlist_id);
  if (!leaderId) return null;

  // Which protocol this group actually runs. The decision lives in one pure function so the
  // dashboard, the tests and this payload can never disagree about it — an operator being told
  // "native sync" while the players ran ours would be undebuggable.
  const decision = resolveSyncBackend(group.sync_backend, members);

  // Native sync is leader/follower and the leader broadcasts; ours is leaderless. A group whose
  // elected leader is OFFLINE would therefore sit unsynchronised on the native protocol — nobody
  // is announcing — where our own clock-derived sync carries on regardless. So fall back rather
  // than leave a wall frozen on whatever it happened to be showing.
  const leaderOnline = members.some(m => m.id === leaderId && m.status === 'online');
  let backend = decision.backend;
  let reason = decision.reason;
  let downgraded = decision.downgraded;
  if (backend === 'brightsign' && !leaderOnline) {
    backend = 'screentinker';
    reason = 'the group leader is offline — native sync has nobody to broadcast';
    downgraded = true;
  }

  return {
    group_id: group.id,
    is_leader: leaderId === deviceId,
    backend,
    // Carried to the player for logging, and to the dashboard so an operator can see WHY a
    // requested backend was refused instead of guessing.
    sync_reason: reason,
    sync_downgraded: downgraded,
  };
}

// A widget's CONTENT is always live — /api/widgets/:id/render reads the current config — but the
// playlist payload is a snapshot taken at publish time, so a widget edited afterwards still carried
// its published revision. The player keeps a widget's WebView while its URL is unchanged (re-
// navigating a widget every duration is a visible flash and destroys widget state), so an unchanged
// URL meant an edit only reached the screen after an app restart.
//
// Refreshing the rev here, at send time, makes the URL differ exactly when the content differs —
// and only then, so the anti-flash reuse still holds for widgets nobody has touched.
const widgetFactsOf = db.prepare(`
  SELECT w.updated_at AS rev,
         w.widget_type AS type,
         w.config,
         w.widget_type,
         w.workspace_id,
         COALESCE(o.widget_sandbox_isolation_disabled, 0) AS same_origin
  FROM widgets w
  LEFT JOIN workspaces ws ON ws.id = w.workspace_id
  LEFT JOIN organizations o ON o.id = ws.organization_id
  WHERE w.id = ?
`);

// Data-source changes reach here through widgets.updated_at: a sync that changed data bumps the
// widgets bound to that slug (lib/data-sources/service.js bumpDependentWidgets). An earlier cut
// also max'd every '{{ds:' widget against the workspace-wide MAX(data_sources.updated_at), which
// re-revved twenty unrelated room signs, and reloaded their WebViews, whenever one source was
// renamed. The targeted bump is the whole mechanism now.
/*
 * A meeting-room display's PANEL capability (lib/rooms/service.js panelToken), for this device only.
 * It lets the page book and end meetings; the player puts it in the widget URL's fragment. Derived
 * from the device's own token, so it is only ever sent here, over the device's authenticated socket.
 */
const panelDeviceOf = db.prepare('SELECT id, device_token FROM devices WHERE id = ?');
function refreshWidgetRevs(assignments, deviceId = null) {
  if (!Array.isArray(assignments)) return;
  let panelDevice;
  /*
   * A widget's config, parsed once per call: the follow-the-screen check, the slide's transparent
   * flag, its offline media and the BI frame rule all read it, and the same slide can be several
   * items (a deck in a loop, zones, a campaign). Keyed by id + rev, so an edit mid-call is a miss.
   * { ok, value } keeps each reader's own parse-failure fallback exactly as it was.
   */
  const parsedConfigs = new Map();
  const configOf = (id, facts) => {
    const key = `${id}|${facts.rev}`;
    let c = parsedConfigs.get(key);
    if (!c) {
      try { c = { ok: true, value: JSON.parse(facts.config || '{}') }; } catch (_) { c = { ok: false, value: null }; }
      parsedConfigs.set(key, c);
    }
    return c;
  };
  for (const a of assignments) {
    if (!a || !a.widget_id) continue;
    try {
      const facts = widgetFactsOf.get(a.widget_id);
      if (!facts) continue;
      if (facts.type === 'room-display' && deviceId) {
        if (panelDevice === undefined) panelDevice = panelDeviceOf.get(deviceId) || null;
        const tok = require('../lib/rooms/service').panelToken(a.widget_id, panelDevice);
        if (tok) a.widget_panel = tok;
      }
      // + the render epoch (lib/widget-render-epoch.js): a fix to a widget's page reaches screens that cached it.
      let rev = Number(facts.rev ?? a.widget_rev ?? 0) + require('../lib/widget-render-epoch');
      // A widget following its screen renders differently per place, and its page is cached by URL:
      // the place goes into the rev, so moving the screen reloads it and nothing else does.
      if (deviceId) {
        const wl = require('../lib/widget-location');
        const pc = configOf(a.widget_id, facts);
        const cfg = pc.ok ? pc.value : {};
        if (wl.followsScreen(facts.widget_type, cfg)) rev = Number(rev) + wl.revSalt(facts.widget_type, cfg, wl.screenPlace(db, deviceId, facts.workspace_id));
      }
      a.widget_rev = rev;
      // A slide set to "Transparent background" in the slide editor is see-through on every
      // player, as if its item were ticked (lib/backgrounds.js). Live, like the rev: toggling it
      // reaches screens with the slide's next rev bump, without republishing any playlist.
      if (facts.widget_type === 'slide') require('../lib/backgrounds').applySlideTransparent(a, facts.widget_type, configOf(a.widget_id, facts).value);
      /*
       * The photos and clips a slide shows (lib/slide-media.js), so a player can hold them offline
       * the way it holds playlist media. Live, like the rev: an edit that swaps a photo changes what
       * must be cached without a re-publish. Slides and slide-kind templates (the same renderer);
       * anything else carries none.
       *
       * widget_offline (lib/widget-offline.js): the render page needs nothing but itself, its fonts
       * and widget_media, so a player may hold it and play it with the server gone. Without it a
       * player skips the widget offline, as it always did.
       */
      // A slide's media list is read from the config parsed above (slideMediaFor takes the object);
      // an unparseable one keeps its text, so it fails to [] exactly as before.
      const slidePc = facts.widget_type === 'slide' ? configOf(a.widget_id, facts) : null;
      const off = require('../lib/widget-offline').offlineOf(db, slidePc && slidePc.ok ? { ...facts, config: slidePc.value } : facts);
      if (off.media) {
        const sm = require('../lib/slide-media');
        a.widget_media = off.media;
        // A slide video without its first-frame still yet gets one queued (lib/video-poster.js): content
        // that arrived by a door other than an upload (mesh, import, a restored backup). Cheap when present.
        try { require('../lib/video-poster').ensureForMedia(off.media); } catch (_) { /* the backfill gets it */ }
        // A replaced photo or clip gets a new filepath, but the slide's page is cached by URL
        // (immutable, keyed by widget_rev): without this a screen kept the old page, asked for the
        // deleted file and showed a broken video until the slide itself was edited (#948).
        a.widget_rev = Number(a.widget_rev) + sm.mediaRevSalt(a.widget_media);
      } else if (a.widget_media) delete a.widget_media;
      if (off.offline) a.widget_offline = true;
      else if (a.widget_offline) delete a.widget_offline;
      // A cloud document is framed same-origin too: Google's embed breaks in an opaque origin, and its
      // render document runs no script at all (lib/cloud-docs.js, enforced by its CSP).
      // A Power BI dashboard too (#931): the sandbox is inherited by Microsoft's frame inside it, which
      // then calls its own API with Origin: null and is refused. Its page loads only our vendored client.
      let biCfg = null;
      if (facts.widget_type === 'bi-dashboard') { const pc = configOf(a.widget_id, facts); if (pc.ok) biCfg = pc.value; }
      a.widget_allow_same_origin = (config.selfHosted && Number(facts.same_origin || 0) === 1) || facts.widget_type === 'cloud-doc'
        || require('../lib/bi/widget').framedSameOrigin(facts.widget_type, biCfg);
      // #473: an interactive webpage is configured by its widget_config ON THE PLAYER (start URL,
      // idle timeout, allowed domains), so the config must be as fresh as the rev that tells the
      // player to remount — otherwise an edit reloads the page with the settings from the last
      // publish. Webpage widgets only: other widgets render from the server and ignore it here.
      if (a.widget_type === 'webpage' && typeof facts.config === 'string') a.widget_config = facts.config;
      // A TRANSITION widget is the same case: its settings (effects, duration, scope) are resolved
      // from widget_config by assemblePayload -> normalizeTransitions, which runs AFTER this. The
      // published snapshot froze the config at publish time, so without this an edited transition
      // never reached a screen at all: the edit moved updated_at, the save pushed a payload, and the
      // payload carried the old settings. Live, like every other widget's content, so an edit needs
      // no re-publish. An edit saved as a draft (approval on) is in draft_config, not here.
      else if (a.widget_type === 'transition' && facts.widget_type === 'transition' && typeof facts.config === 'string') a.widget_config = facts.config;
      // A "Now serving" widget on a Roku: the Roku shows a still of it, so it cannot run the page's
      // chime and plays the chime itself, reading `chime` / `chime_volume` from widget_config
      // (roku/source/lib/queuechime.brs). Live for the same reason: switching the chime on after
      // publishing must reach the screen.
      else if (facts.widget_type === 'queue' && typeof facts.config === 'string') a.widget_config = facts.config;
    } catch (_) { /* keep published */ }
  }
  // Christmas runs (HolidayTinker / TimeTinker) share one music bed on app and native players.
  try { require('../lib/festive-audio').attachFestiveAudio(assignments, deviceId); } catch (e) { /* never block a payload */ }
}

/*
 * The same problem for uploaded media, with a worse failure mode.
 *
 * PUT /api/content/:id/replace swaps the BYTES behind a stable content id, and every player caches
 * media by that id. The URL does not change, so a cached copy is not merely stale until the next
 * refresh — it is stale forever, on every panel that already holds it, with no way for the player
 * to find out. That is the price of caching for offline: an asset that can never be updated.
 *
 * Stamping the revision at send time gives the players a value that changes exactly when the bytes
 * change. They put it in the request URL, so a replaced asset is a cache MISS everywhere at once,
 * and an asset nobody touched is not.
 *
 * COALESCE because a database migrated from before the column existed backfills it once, but rows
 * inserted between the ALTER and that backfill carry 0 — resolving those to created_at keeps the
 * revision stable and truthful rather than collapsing every new upload onto the same "0".
 */
const contentFactsOf = db.prepare(`
  SELECT COALESCE(NULLIF(updated_at, 0), created_at) AS rev, filepath, mime_type, file_size, bundle_entry,
         width, height, video_prerotated, fisheye, audio_guide_enabled
    FROM content WHERE id = ?
`);
function refreshContentRevs(assignments) {
  if (!Array.isArray(assignments)) return;
  for (const a of assignments) {
    if (!a || !a.content_id) continue;
    try {
      const row = contentFactsOf.get(a.content_id);
      if (!row) continue;                       // deleted mid-flight; the purge sweeps the snapshot
      a.content_rev = row.rev ?? a.content_rev ?? 0;
      // A replace writes a NEW randomly-named file and unlinks the old one, so the filepath in a
      // published snapshot points at a file that no longer exists. The web player builds its media
      // URL from exactly that field: replacing an asset 404'd every web and BrightSign panel until
      // somebody thought to republish the playlist. Refreshing it here is the same fix as the
      // widget rev above — the snapshot is a snapshot of the ARRANGEMENT, not of the bytes.
      if (row.filepath) a.filepath = row.filepath;
      if (row.mime_type) a.mime_type = row.mime_type;
      if (row.file_size != null) a.file_size = row.file_size;
      /* An HTML bundle's entry point travels with the item for the same reason filepath does: a
       * published snapshot is a snapshot of the ARRANGEMENT, and a replaced bundle can name a
       * different start file. A player holding the old one would load a page that is no longer
       * there. */
      if (row.bundle_entry != null) a.bundle_entry = row.bundle_entry;
      /* 3.0 TV-safe video (lib/video-variants.js): the asset's display size, so a player can tell a
       * tall video from a wide one before it opens it, and the operator's "already rotated for
       * portrait screens" flag, which tells a portrait screen to play the file as-is. Read here,
       * at send time, so neither needs a republish. */
      if (row.width > 0 && row.height > 0) { a.width = row.width; a.height = row.height; }
      if (Number(row.video_prerotated) === 1) a.video_prerotated = 1; else delete a.video_prerotated;
      /* A fisheye camera's view settings (lib/fisheye.js), read at send time like the flag above, so
       * "Save" in the camera's Edit dialog moves every screen showing it without a republish. The row
       * is the approved state: an approval workspace keeps the edit as a draft until it is released. */
      const fisheye = row.fisheye && require('../lib/remote-url').LIVE_MIMES.includes(a.mime_type)
        ? require('../lib/fisheye').normalize(row.fisheye) : null;
      if (fisheye) a.fisheye = fisheye; else delete a.fisheye;
      /* Visitor audio sync: the player overlays a "Scan for audio guide" QR while a guide-enabled
       * video plays. Read at send time (no republish), and a TOP-LEVEL per-item field, so it is NOT
       * in the player's change-fingerprint — toggling it adopts in place and never restarts a screen. */
      if (Number(row.audio_guide_enabled) === 1) a.audio_guide_enabled = 1; else delete a.audio_guide_enabled;
    } catch (_) { /* keep published */ }
  }
}

/*
 * Storage backends (lib/storage, docs/storage.md): `file_url` — an ABSOLUTE url for an item whose
 * bytes are in a bucket: a presigned GET when this screen may fetch the bucket directly, else this
 * server's /api/content/:id/file when APP_URL says what this server is called.
 *
 * ⚠️ ADDITIVE ONLY. `filepath` is untouched, so every player shipped before this keeps building
 * /uploads/content/<filepath> — which the server answers from the bucket through its own proxy. A
 * player that understands file_url may prefer it; none is required to. Plain local rows (no
 * content_locations at all — every row on an install that never configured storage) get nothing,
 * so their payloads are byte-identical to before. Never fatal: a payload without file_url plays.
 */
const hasStoredCopies = db.prepare('SELECT 1 FROM content_locations WHERE content_id = ? LIMIT 1');
const contentRowForUrl = db.prepare('SELECT * FROM content WHERE id = ?');
// Read only when an item actually has stored copies — not added to the payload's device SELECT,
// which stays exactly the column list #336 pins.
const deviceFetchFlags = db.prepare('SELECT workspace_id, storage_direct_fetch FROM devices WHERE id = ?');
/* The address this screen reaches the server on, from its live connection, or null. */
function deviceOrigin(deviceId) {
  try {
    const conn = heartbeat.getConnection(deviceId);
    const sock = conn && _deviceNsRef && _deviceNsRef.sockets.get(conn.socketId);
    if (!sock) return null;
    const o = require('../lib/identify').originFromHandshake(sock.handshake);
    return /^https?:\/\/[^/]+$/.test(o || '') ? o : null;
  } catch (_) { return null; }
}

/*
 * Interactive slides as interactive webpages (see the call site). Each full-screen slide item whose
 * CURRENT widget config says interactive becomes widget_type 'webpage' with the interactive config
 * KioskLogic.parse reads on every player: the slide's render address, its idle time, and the hosts
 * its taps open. The page itself is unchanged: it is the same slide, run by the same TAP_SCRIPT.
 */
function asInteractiveSlides(items, deviceId, layout, originFor = deviceOrigin) {
  if (!Array.isArray(items) || !items.length) return;
  if (layout && Array.isArray(layout.zones) && layout.zones.length > 1) return;   // zones: never interactive
  const tap = require('../lib/slide-tap');
  let origin;
  const cfgOf = db.prepare("SELECT config, updated_at FROM widgets WHERE id = ? AND widget_type = 'slide'");
  for (const it of items) {
    if (!it || it.widget_type !== 'slide' || !it.widget_id || it.zone_id) continue;
    const row = cfgOf.get(it.widget_id);
    if (!row) continue;
    let cfg = null;
    try { cfg = JSON.parse(row.config || '{}'); } catch (_) { cfg = null; }
    const tpl = cfg && cfg.template;
    const inter = tpl && tap.normalizeInteractive(tpl.interactive);
    if (!inter) continue;
    if (origin === undefined) origin = originFor(deviceId);
    if (!origin) return;   // no reliable address: every slide plays as before
    const elements = Array.isArray(tpl.elements) ? tpl.elements.map((e) => ({ tap: tap.normalizeTap(e && e.tap) })) : [];
    const rev = it.widget_rev != null ? it.widget_rev : row.updated_at;
    it.widget_type = 'webpage';
    it.widget_config = JSON.stringify({
      interactive: true,
      url: `${origin}/api/widgets/${encodeURIComponent(it.widget_id)}/render?device=${encodeURIComponent(deviceId)}&rev=${encodeURIComponent(String(rev || 0))}`,
      idle_timeout_sec: inter.idle_sec,
      allowed_domains: tap.tapHosts(elements),
      // ⚠️ Never wipe: the address is this server's own, which the player's other pages share.
      wipe_site_data: false,
    });
    it.interactive_slide = true;
  }
}

function stampFileUrls(items, deviceId) {
  if (!Array.isArray(items) || !items.length) return;
  let device;
  for (const a of items) {
    if (!a || !a.content_id || !a.filepath) continue;
    try {
      if (!hasStoredCopies.get(a.content_id)) continue;
      if (device === undefined) device = deviceFetchFlags.get(deviceId) || null;
      const pick = require('../lib/storage/locations').pickForPlayer(contentRowForUrl.get(a.content_id), 'asset', { device });
      if (pick && pick.url) a.file_url = pick.url;
      else delete a.file_url;
    } catch (_) { /* keep the payload playable */ }
  }
}

const { triggersForDevice, projectTrigger } = require('../lib/device-triggers');

/*
 * `opts` is for the "what will this screen show at…" preview (lib/device-simulate.js) ONLY. Every
 * delivery path calls this with no options and gets exactly what it always got:
 *   - resolved: { playlist_id, source, layout_id, scheduled_layout_id } — what the resolver view
 *     WOULD say at the simulated instant, in place of what it says now (the scheduler writes the
 *     schedule columns on its tick; a forecast cannot wait for a tick that has not happened);
 *   - forecast: true — leave out the LIVE-ONLY overrides (an emergency alert, a CAP feed, an
 *     automation override). They are states of the present, not rules about the future, and the
 *     preview reports them separately rather than projecting them forward;
 *   - weather: a reading that replaces the cached one for weather conditions ("and if it rains?");
 *   - trace: an object the builder fills with what it left out (items this player cannot play, and
 *     the items before the weather/area filter), so the preview can say WHY rather than guess.
 */
/*
 * 3.0 display-link mirrors (lib/mirrors.js): a mirror follows its original — playlist, layout,
 * schedules, power schedule, background, orientation, overrides, everything about CONTENT is the
 * original's, resolved at payload time like a group member inherits its group's. What stays the
 * mirror's own is what belongs to a physical screen in one place:
 *   - wall_config: the mirror is not a tile of the original's wall and never gets its wall:sync
 *     (a wall played as one TV is shown whole, see below);
 *   - trigger_config / local_api: LAN listener secrets for the original's network, not this one;
 *   - site_cache: a token minted for the original's LAN box;
 *   - audience: counted per screen.
 * Capability filtering is the original's (the mirror is nearly always a browser showing a browser's
 * link). `mirror_of` is additive; players ignore it.
 */
function asMirrorPayload(p, mirrorId, sourceId) {
  if (!p || typeof p !== 'object' || p.suspended) return p;
  const wc = p.wall_config;
  p.wall_config = null;
  /*
   * The one exception: a wall played as one TV (lib/slide-wall.js) is one picture, so its mirror shows
   * the whole of it, on the wall's clock. `mirror` tells the player to fit the canvas to its window.
   * A mirror whose player cannot do that gets the plain list, as from any other wall.
   */
  if (wc && wc.slide_sync) {
    let can = false;
    try { can = capsLib.supports(db.prepare('SELECT * FROM devices WHERE id = ?').get(mirrorId), 'playback.wall_slides'); } catch (_) { /* then it cannot */ }
    if (can) {
      p.wall_config = { wall_id: wc.wall_id, slide_sync: 1, mirror: 1, canvas_layout: true, screen_rect: wc.player_rect, player_rect: wc.player_rect,
        is_leader: false, leader_device_id: wc.leader_device_id, rotation: 0, audio_zones: ((p.layout && p.layout.zones) || []).map((z) => z.id) };
    } else if (p.layout && p.layout.id === 'wall-canvas') p.layout = null;
  }
  p.trigger_config = null;
  p.local_api = null;
  delete p.site_cache;
  try { p.audience = require('../lib/audience').payloadConfig(mirrorId); } catch (e) { p.audience = null; }
  /* Content resolution comes from the source, but optional protocol fields
   * describe the receiving player. A browser mirror must not receive an Orsay
   * offline-plan contract merely because its source supports it. */
  try {
    const receiver = db.prepare('SELECT capabilities FROM devices WHERE id = ?').get(mirrorId);
    if (!capsLib.supports(receiver, 'offline.schedule_plan')) delete p.offline_plan;
  } catch (_) { delete p.offline_plan; }
  p.mirror_of = sourceId;
  return p;
}

function buildPlaylistPayloadUnchecked(deviceId, opts = {}) {
  if (!opts._mirrorHop) {
    const mirrorSource = require('../lib/mirrors').sourceOf(deviceId);
    if (mirrorSource) {
      // A forecast's `resolved` describes the MIRROR's own (empty) resolution, which a mirror never
      // plays; the original's is resolved afresh.
      const { resolved, ...rest } = opts;
      return asMirrorPayload(buildPlaylistPayloadUnchecked(mirrorSource, { ...rest, _mirrorHop: true }), deviceId, mirrorSource);
    }
  }
  /*
   * ⚠️ playlist_id comes from the RESOLVER, not from the devices row.
   *
   * The column is now only half the answer: it is meaningful when playlist_source = 'device' and
   * stale otherwise, because group and wall playlists are no longer copied down. Reading it
   * directly here would show a screen whatever the last writer happened to leave behind — which is
   * the bug this replaced. See lib/resolve-device-playlist.js.
   */
  /*
   * ⚠️ #336: EVERY COLUMN assemblePayload READS OFF `device` MUST BE SELECTED HERE. This is an
   * explicit column list, not `d.*`, and background_color (#325) was never added to it — so
   * `device?.background_color` below was undefined on every payload, the player took its
   * "absent value leaves the stylesheet's black" branch, and a screen whose dashboard showed a
   * red swatch stayed black through two reboots. The test that "proved" the field travelled
   * matched the JavaScript text, not the SQL; device-background-colour.test.js now runs this
   * query.
   */
  const device = db.prepare(`SELECT r.playlist_id AS playlist_id, r.source AS playlist_source,
      r.layout_id AS layout_id, d.orientation, d.background_color, d.native_video, d.preload_mode, d.webview2, d.wall_id, d.timezone, d.reported_timezone,
      d.triggers_accept_http, d.triggers_accept_udp, d.trigger_secret, d.trigger_http_port,
      d.trigger_udp_port, d.trigger_multicast_group, d.trigger_clear_all_token,
      d.local_api_enabled, d.local_api_secret,
      d.default_content_id, d.workspace_id, d.latitude, d.longitude,
      d.capabilities, d.platform, d.android_version, d.client_type,
      d.h264_copies, d.missing_video_codecs, -- #1174: an H.264 copy for a screen without AV1/VP9/HEVC
      d.screen_width, d.screen_height, -- 3.0: which orientation version of a layout this screen gets
      d.render_width, d.render_height, -- image-as-video: no copy when the UI already renders the image's size (#904)
      d.id -- an experiment's per-screen variant condition (lib/local-conditions 'screens') needs it
      FROM devices d JOIN device_resolved_playlist r ON r.device_id = d.id
      WHERE d.id = ?`).get(deviceId);
  if (device && opts.resolved) {
    device.playlist_id = opts.resolved.playlist_id ?? null;
    device.playlist_source = opts.resolved.source ?? null;
    device.layout_id = opts.resolved.layout_id ?? null;
  }
  const trace = opts.trace && typeof opts.trace === 'object' ? opts.trace : null;
  if (trace) trace.unsupported = [];

  /*
   * P2 (additive): a live item must never reach a device that cannot decode it. HLS (video/hls) is
   * gated on playback.hls (a v1.9.28 player would hang on a black <video src=…m3u8>, e-ink cannot
   * render a stream); RTSP (video/rtsp) is gated on playback.rtsp, which ONLY the native Android
   * player declares (browsers/BrightSign/Tizen/e-ink cannot open rtsp://). Both are in no baseline,
   * so supports() is false for a legacy/undeclared device and true only for a player that declared
   * it. Drop unsupported live assignments BEFORE they are sent. (The device-free dashboard preview
   * keeps them — assemblePayload is unchanged.)
   */
  const deviceSupportsHls = capsLib.supports(device, 'playback.hls');
  const deviceSupportsRtsp = capsLib.supports(device, 'playback.rtsp');
  // rtsps:// (RTSP over TLS) is still video/rtsp, but a player that only declares playback.rtsp
  // (3.0.1 and earlier) would open it as plain RTSP and fail, so it needs playback.rtsps too.
  const deviceSupportsRtsps = deviceSupportsRtsp && capsLib.supports(device, 'playback.rtsps');
  // HDMI IN (video/hdmi-in): only a player that found an input on THIS device declares it.
  const deviceSupportsHdmiIn = capsLib.supports(device, 'playback.hdmi_in');
  // A hold (lib/hold-item.js) is not live, but it rides the same strip for the same reason: a player
  // that does not know it would skip it, and skipping a hold silently shortens a timeline.
  const deviceSupportsHold = capsLib.supports(device, 'playback.hold');
  // `sink` (preview trace only) collects what was left out; the base playlist passes it, triggers don't.
  const dropLiveIfUnsupported = (items, sink = null) => {
    if (!Array.isArray(items) || (deviceSupportsHls && deviceSupportsRtsps && deviceSupportsHdmiIn && deviceSupportsHold)) return items;
    return items.filter((a) => {
      if (!a) return true;
      let keep = true;
      if (a.mime_type === 'video/hls') keep = deviceSupportsHls;
      else if (a.mime_type === 'video/rtsp') keep = isRtspsUrl(a.remote_url) ? deviceSupportsRtsps : deviceSupportsRtsp;
      else if (a.mime_type === 'video/hdmi-in') keep = deviceSupportsHdmiIn;
      else if (a.mime_type === 'application/x-st-hold') keep = deviceSupportsHold;
      if (!keep && sink) sink.push(a);
      return keep;
    });
  };
  const baseSink = trace ? trace.unsupported : null;

  let assignments = [];
  let playback_order = 'sequential';
  // #660: the playlist whose own background colour (if any) this screen paints, in place of its own.
  let bgPlaylistId = null;
  let campaignRaw = null;
  /*
   * ⚠️ CORPORATE: a head office mandate drives this screen (source 'corporate', with or without a
   * playlist — a DARK mandate has none). Three things differ from an ordinary payload:
   *   - every item is tagged with the workspace it came from (__origin_ws = head office), so
   *     assemblePayload resolves play_when data sources and custom shaders in HEAD OFFICE's
   *     workspace: a store data source with the same slug must never gate a corporate item
   *     (critique H1). The tag is deleted before the payload leaves the server;
   *   - default_content is null: a dark mandate, or an empty corporate loop, shows the player's own
   *     idle screen — never store-chosen content (D6);
   *   - the layout is already the mandate's (or none) — the view decides it;
   *   - the items are this screen's COMPOSITION — head office's published playlist with the store's
   *     slot content spliced in (lib/corporate/composition.js), cached per fill signature and
   *     self-healing on every read. Each item already carries its own __origin_ws (head office's
   *     items and fallbacks: HQ; slot items: the store's workspace).
   */
  const corporateSource = device?.playlist_source === 'corporate';
  /*
   * ⚠️ EMERGENCY "ACTIVATE NOW" (spec §5.6): while head office has an alert live and this screen is
   * covered (in scope, org switch on, triggers enabled here), the BASE is the alert's playlist — no
   * layout, no default content, no group sync, and no store trigger can overlay it (normal triggers
   * are left out below). The wall canvas is kept so a wall shows the alert across all its screens.
   * One Map.size test when nothing is live (lib/corporate/emergency-live.js).
   */
  let emergencyNow = null;
  if (!opts.forecast) try { emergencyNow = require('../lib/corporate/emergency-live').activationFor(db, deviceId); } catch (e) {
    console.warn(`[emergency] activation check failed for ${deviceId}: ${e && e.message}`);
    emergencyNow = null;
  }
  /*
   * CAP EMERGENCY FEEDS (lib/cap/feeds.js): a live public alert matching one of the workspace's
   * feeds takes the screen the same way — the feed's playlist, or its generated alert card. Head
   * office's own alert outranks it. One Map.size test when nothing is live anywhere.
   */
  let capNow = null;
  if (!emergencyNow && !opts.forecast) {
    try { capNow = require('../lib/cap/feeds').overrideFor(db, deviceId); } catch (e) {
      console.warn(`[cap] override check failed for ${deviceId}: ${e && e.message}`);
      capNow = null;
    }
  }
  const overrideNow = emergencyNow || capNow;
  /*
   * AUTOMATION PLAYLIST OVERRIDE (lib/automation/overrides.js): "switch these screens to that
   * playlist for N minutes", from an inbound hook or Zapier. Below both emergency paths, and never on
   * a head office (corporate) playlist — automation is not a way round a locked playlist.
   */
  let hookNow = null;
  if (!overrideNow && !corporateSource && !opts.forecast) {
    try { hookNow = require('../lib/automation/overrides').overrideFor(db, deviceId); } catch (e) {
      console.warn(`[automation] override check failed for ${deviceId}: ${e && e.message}`);
      hookNow = null;
    }
  }
  if (emergencyNow) {
    const t = emergencyNow.trigger;
    const pl = db.prepare('SELECT published_snapshot, published_playback_order FROM playlists WHERE id = ? AND workspace_id = ?')
      .get(t.target_ref, t.workspace_id);
    try { assignments = pl && pl.published_snapshot ? JSON.parse(pl.published_snapshot) : []; } catch (_) { assignments = []; }
    if (!Array.isArray(assignments)) assignments = [];
    // Head office's content: its data sources and shaders, never the store's (per-origin, §3.2).
    for (const a of assignments) if (a && typeof a === 'object') a.__origin_ws = t.workspace_id;
    // An emergency: activating or ending it cuts in on every player at once (see the strip below).
    for (const a of assignments) if (a && typeof a === 'object') a.interrupt = true;
    refreshWidgetRevs(assignments, deviceId);
    refreshContentRevs(assignments);
    assignments = dropLiveIfUnsupported(assignments);
    playback_order = (pl && pl.published_playback_order) || 'sequential';
    bgPlaylistId = t.target_ref;
  } else if (capNow) {
    const feed = capNow.feed;
    const pl = feed.playlist_id
      ? db.prepare('SELECT published_snapshot, published_playback_order FROM playlists WHERE id = ? AND workspace_id = ?').get(feed.playlist_id, feed.workspace_id)
      : null;
    let items = [];
    if (pl && pl.published_snapshot) { try { items = JSON.parse(pl.published_snapshot); } catch (_) { items = []; } }
    // No playlist, or an empty/unpublished one: the card. An alert must never show nothing.
    if (!Array.isArray(items) || !items.length) {
      require('../lib/cap/feeds').ensureWidget(db, feed);
      items = [require('../lib/cap/feeds').cardItem(feed, capNow.alerts)];
      playback_order = 'sequential';
    } else {
      playback_order = (pl && pl.published_playback_order) || 'sequential';
      bgPlaylistId = feed.playlist_id;
    }
    for (const a of items) if (a && typeof a === 'object') a.__origin_ws = feed.workspace_id;
    assignments = items;
    refreshWidgetRevs(assignments, deviceId);
    refreshContentRevs(assignments);
    assignments = dropLiveIfUnsupported(assignments);
  } else if (hookNow) {
    assignments = hookNow.items;
    for (const a of assignments) if (a && typeof a === 'object') a.__origin_ws = hookNow.override.workspace_id;
    playback_order = hookNow.playback_order;
    bgPlaylistId = hookNow.override.playlist_id;
    refreshWidgetRevs(assignments, deviceId);
    refreshContentRevs(assignments);
    assignments = dropLiveIfUnsupported(assignments);
  } else if (corporateSource && device?.playlist_id) {
    bgPlaylistId = device.playlist_id;
    try {
      const c = require('../lib/corporate/composition').compositionFor(db, deviceId, device.playlist_id);
      assignments = c.items;
      playback_order = c.playback_order || 'sequential';
    } catch (e) {
      // A composition fault must never cost a screen its playlist: head office's own snapshot (the
      // fallback-only loop) is what it played before slots existed.
      console.warn(`[corporate] composition failed for ${deviceId}: ${e && e.message}`);
      const pl = db.prepare('SELECT published_snapshot, published_playback_order, workspace_id FROM playlists WHERE id = ?').get(device.playlist_id);
      try { assignments = pl && pl.published_snapshot ? JSON.parse(pl.published_snapshot) : []; } catch (_) { assignments = []; }
      for (const a of assignments) if (a && typeof a === 'object') a.__origin_ws = (pl && pl.workspace_id) || null;
      if (pl && pl.published_playback_order) playback_order = pl.published_playback_order;
    }
    refreshWidgetRevs(assignments, deviceId);
    refreshContentRevs(assignments);   // re-stamps a.mime_type, so strip live AFTER it
    assignments = dropLiveIfUnsupported(assignments, baseSink);
  } else if (device?.playlist_id) {
    bgPlaylistId = device.playlist_id;
    const playlist = db.prepare('SELECT published_snapshot, published_playback_order, workspace_id FROM playlists WHERE id = ?').get(device.playlist_id);
    // 3.0 campaigns (lib/campaign.js): the stored structure, read only for a player that can use it.
    if (playlist && capsLib.supports(device, 'layout.campaign')) {
      try { campaignRaw = (db.prepare('SELECT published_campaign FROM playlists WHERE id = ?').get(device.playlist_id) || {}).published_campaign || null; }
      catch (_) { campaignRaw = null; }   // pre-migration schema
    }
    if (playlist?.published_snapshot) {
      try { assignments = JSON.parse(playlist.published_snapshot); } catch (e) { assignments = []; }
      /*
       * 3.0 auto-translate (lib/sign-translate.js): a screen set to a language plays the approved
       * translation of a slide in place of the original, or after it when rotating. Ordinary
       * playlists only — head office, emergency and automation playlists play as published — and
       * never fatal: the loop as published is always the fallback.
       */
      if (device.workspace_id) {
        // #1093: a deck's layout for this screen's shape (lib/slide-shapes.js). Total: as published on any error.
        // ⚠️ SHAPE FIRST, THEN LANGUAGE. The shape swap looks a slide up by its base widget, so after a
        // language swap it found nothing and a translated screen lost its shape; the language swap
        // knows the translation of each shape variant (lib/sign-translate.js approve).
        assignments = require('../lib/slide-shapes').applyScreenShape(db, device, assignments);
        try { assignments = require('../lib/sign-translate').applyScreenLanguage(db, deviceId, device.workspace_id, assignments); }
        catch (e) { console.warn(`[translate] screen language skipped for ${deviceId}: ${e && e.message}`); }
      }
      refreshWidgetRevs(assignments, deviceId);
      refreshContentRevs(assignments);   // re-stamps a.mime_type, so strip live AFTER it
      assignments = dropLiveIfUnsupported(assignments, baseSink);
    }
    if (playlist && playlist.published_playback_order) playback_order = playlist.published_playback_order;
  }

  /*
   * Triggers assigned to this device, with their target playlists RESOLVED INLINE.
   *
   * ⚠️ Same published_snapshot path as the base playlist, and the same rev refresh — a trigger
   * playing stale widget or content revisions would be a second, subtler staleness bug in a feature
   * whose entire promise is that it works when nothing else can be reached.
   */
  let triggers = [];
  try {
    // During an Activate-now alert only head office's emergency alerts stay armed (§5.6).
    const rows = overrideNow ? triggersForDevice(db, deviceId, { emergencyOnly: true })
      : triggersForDevice(db, deviceId, { mandated: corporateSource });
    for (const t of rows) {
      let items = [];
      if (t.target_kind === 'playlist' && t.target_ref) {
        // ⚠️ Scoped to the tenant. triggersForDevice already constrains the TRIGGER row to the
        // device's workspace, but this lookup trusted target_ref absolutely, relying entirely on
        // validate() having checked it at save time. Any row written by another path — a
        // migration, mesh replication, a bulk import, a manual fix-up — would render another
        // tenant's content on the panel. One clause, and the invariant stops being conditional.
        const pl = db.prepare(
          'SELECT published_snapshot FROM playlists WHERE id = ? AND workspace_id = ?'
        ).get(t.target_ref, t.workspace_id);
        if (pl?.published_snapshot) {
          try { items = JSON.parse(pl.published_snapshot); } catch (e) { items = []; }
          refreshWidgetRevs(items, deviceId);
          refreshContentRevs(items);
          items = dropLiveIfUnsupported(items);   // a trigger playlist can carry a live item too
          // A slide's clips as WebM for a slide engine without H.264, like the playlist's below.
          try { require('../lib/video-variants').stampSlideMedia(items, device, { lazy: !opts.forecast }); } catch (_) { /* keep the originals */ }
          // #1174: the H.264 copy for a screen that lacks the codec, as in the playlist below.
          try { require('../lib/video-variants').stampH264(items, device, { lazy: !opts.forecast }); } catch (_) { /* keep the originals */ }
        }
      }
      triggers.push(projectTrigger(t, items));
    }
  } catch (e) {
    // A trigger resolution fault must never cost a device its playlist. Empty means "no triggers",
    // which is the pre-feature behaviour, not a broken payload.
    console.warn(`[trigger] could not resolve triggers for ${deviceId}: ${e && e.message}`);
    triggers = [];
  }

  /*
   * ⚠️ THE LISTENER SETTINGS ARE SEPARATE FROM THE TRIGGER DEFINITIONS, and travel beside them.
   * Assigning a trigger is a content decision; opening a port on the LAN that changes what a screen
   * shows is a security one. Sending them together but keeping them distinct is what lets the UI
   * warn "this screen will not receive triggers" instead of silently doing nothing.
   */
  const trigger_config = {
    accept_http: !!device?.triggers_accept_http,
    accept_udp: !!device?.triggers_accept_udp,
    secret: device?.trigger_secret || null,
    http_port: device?.trigger_http_port || null,
    udp_port: device?.trigger_udp_port || null,
    multicast_group: device?.trigger_multicast_group || null,
    clear_all_token: device?.trigger_clear_all_token || null,
  };
  /*
   * Belt for the emergency token namespace (§5.2): the clear-all token is checked BEFORE every
   * trigger on the player, so one equal to an emergency alert's code would make the alert unfirable
   * (or clear it) on this screen. The routes refuse that in both directions; a collision that
   * predates the alert (or arrived by moving the screen into scope) is reported by coverage
   * (`clear_all_collision`) — and the store's clear-all simply isn't sent while it lasts.
   */
  if (trigger_config.clear_all_token && triggers.some((t) => t && t.kind === 'emergency'
      // security-ok(timing-compare): collision check between two stored tokens before sync, no attacker-timed input
      && (t.match_token === trigger_config.clear_all_token || t.clear_token === trigger_config.clear_all_token))) {
    trigger_config.clear_all_token = null;
  }

  /*
   * The inbound control door. ⚠️ A SIBLING OF trigger_config, NOT A FIELD IN IT, even though they
   * share a socket and a port on the panel. A trigger listener flag says a LAN host may put an
   * overlay on this screen; this says a LAN host may change what this screen is doing. Nesting it
   * would invite exactly the code that treats one as implying the other.
   *
   * ⚠️ The secret is PLAINTEXT here for the same reason the trigger secret is: the panel has to
   * compare it against what a caller presents, and it cannot do that with a hash it was never given
   * the input to. It travels the device socket, which is authenticated and TLS in any real
   * deployment.
   */
  const local_api = {
    enabled: !!device?.local_api_enabled,
    secret: device?.local_api_secret || null,
  };

  let layout = null;
  if (device?.layout_id && !overrideNow && !hookNow) {
    /*
     * The layout the resolver chose (the device's, a schedule's, its playlist's, or head office's),
     * in the version for THIS screen's shape: a portrait screen gets the portrait version when the
     * layout has one, else the default geometry exactly as before (lib/layout-variants.js).
     */
    layout = require('../lib/playlist-layout').layoutForPayload(db, device.layout_id,
      require('../lib/layout-variants').canvasVariant(device));
  }

  // Wall membership flips the player into wall mode. The renderer needs two
  // rectangles in canvas-space: this device's screen rect, and the wall's
  // player rect. The intersection is what this screen displays. The leader
  // drives playback; followers track via wall:sync.
  let wall_config = null;
  if (device?.wall_id) {
    const wall = db.prepare('SELECT * FROM video_walls WHERE id = ?').get(device.wall_id);
    const pos = db.prepare('SELECT * FROM video_wall_devices WHERE wall_id = ? AND device_id = ?').get(device.wall_id, deviceId);
    if (wall && pos) {
      const baseW = 320, baseH = 180;
      const bezelH = wall.bezel_h_mm || 0;
      const bezelV = wall.bezel_v_mm || 0;

      // Backfill canvas rect from grid math when canvas_* is unset (legacy
      // walls that haven't been touched by the new editor yet). Coords are
      // rounded to integers so sub-pixel drift can't cause two visually
      // identical rects to compute different stage offsets.
      const screenRect = {
        x: Math.round(pos.canvas_x ?? (pos.grid_col * (baseW + bezelH))),
        y: Math.round(pos.canvas_y ?? (pos.grid_row * (baseH + bezelV))),
        w: Math.round(pos.canvas_width ?? baseW),
        h: Math.round(pos.canvas_height ?? baseH),
      };

      // Player rect defaults to the bounding box of all screens on the wall.
      let playerRect;
      if (wall.player_x !== null && wall.player_x !== undefined) {
        playerRect = { x: wall.player_x, y: wall.player_y, w: wall.player_width, h: wall.player_height };
      } else {
        const all = db.prepare('SELECT * FROM video_wall_devices WHERE wall_id = ?').all(wall.id);
        let x = Infinity, y = Infinity, x2 = -Infinity, y2 = -Infinity;
        for (const p of all) {
          const px = p.canvas_x ?? (p.grid_col * (baseW + bezelH));
          const py = p.canvas_y ?? (p.grid_row * (baseH + bezelV));
          const pw = p.canvas_width ?? baseW;
          const ph = p.canvas_height ?? baseH;
          if (px < x) x = px;
          if (py < y) y = py;
          if (px + pw > x2) x2 = px + pw;
          if (py + ph > y2) y2 = py + ph;
        }
        playerRect = isFinite(x)
          ? { x, y, w: x2 - x, h: y2 - y }
          : { x: 0, y: 0, w: baseW, h: baseH };
      }
      // Round the player rect too — same rationale.
      playerRect = {
        x: Math.round(playerRect.x), y: Math.round(playerRect.y),
        w: Math.round(playerRect.w), h: Math.round(playerRect.h),
      };

      wall_config = {
        wall_id: wall.id,
        screen_rect: screenRect,
        player_rect: playerRect,
        is_leader: wall.leader_device_id === deviceId,
        // The leader's id, so a follower can check the server-stamped sender of a wall:sync against
        // it (the server already refuses a sync from anyone else). Additive: is_leader stays.
        leader_device_id: wall.leader_device_id || null,
        // #236: how far this panel's own image has to be turned to come out upright on the wall.
        // Normalised here so a junk column value can never reach a player and stand one panel of a
        // live wall on its side — a bad rotation degrades to "as drawn", not to "sideways".
        rotation: normalizeWallRotation(pos.rotation),
      };
      /*
       * Wall layout (lib/wall-layout.js): zones in percent of the PLAYER RECT, paced by the shared
       * clock. It replaces the member's own layout, which was never drawn on a wall anyway (every
       * player skips zones in wall mode) — `canvas_layout` is what tells a player the zones are on
       * the wall and not on its own screen. An emergency keeps the plain canvas (no layout), and a
       * head office mandate keeps the layout the mandate resolved, as on any other screen.
       */
      // A wall schedule's layout (devices.scheduled_layout_id — only wall schedules set it on a
      // panel, see services/scheduler.js) is the wall's layout while it runs.
      const scheduledWallLayout = opts.resolved
        ? (opts.resolved.scheduled_layout_id || null)
        : (db.prepare('SELECT scheduled_layout_id FROM devices WHERE id = ?').get(deviceId)?.scheduled_layout_id || null);
      // One TV (lib/slide-wall.js): every member can do it, so the wall runs on the shared clock with or without zones.
      const slideWall = require('../lib/slide-wall');
      const oneCanvas = !overrideNow && !hookNow && !corporateSource && slideWall.isSynced(db, wall);
      if (oneCanvas) {
        wall_config.slide_sync = 1;
        if (pos.sync_trim_ms) wall_config.sync_trim_ms = pos.sync_trim_ms;
        const lan = slideWall.lanClock(db, wall);
        if (lan) wall_config.lan_clock = lan;
      }
      const wallLayoutId = scheduledWallLayout || wall.layout_id;
      if (wallLayoutId && !overrideNow && !hookNow && !corporateSource) {
        // A wall's own geometry: never an orientation version (the wall is the canvas, not a panel).
        const wl = require('../lib/playlist-layout').layoutForPayload(db, wallLayoutId, null);
        if (wl) {
          const wallLayout = require('../lib/wall-layout');
          if (wallLayout.isZonedLayout(wl)) {
            layout = wl;
            wall_config.canvas_layout = true;
            // ONE panel plays each zone's sound — the one under the zone's centre — or a zone that
            // spans three panels plays it three times, a few ms apart. Decided here because only the
            // server knows every panel's rect; the player just obeys its list.
            const screens = db.prepare('SELECT * FROM video_wall_devices WHERE wall_id = ?').all(wall.id).map((p) => ({
              id: p.device_id,
              rect: {
                x: p.canvas_x ?? (p.grid_col * (baseW + bezelH)), y: p.canvas_y ?? (p.grid_row * (baseH + bezelV)),
                w: p.canvas_width ?? baseW, h: p.canvas_height ?? baseH,
              },
            }));
            wall_config.audio_zones = wl.zones
              .filter((z) => wallLayout.zonePanels(z, playerRect, screens).audio === deviceId)
              .map((z) => z.id);
          }
        }
      }
      if (oneCanvas && !wall_config.canvas_layout) {
        layout = { id: 'wall-canvas', name: 'Wall', zones: [{ ...slideWall.CANVAS_ZONE }] };
        wall_config.canvas_layout = true;
        // The leader is the screen that has always been heard on a wall without zones.
        wall_config.audio_zones = wall_config.is_leader ? [slideWall.CANVAS_ZONE.id] : [];
      }
    }
  }

  // #74/#75: the effective IANA timezone the player evaluates schedule blocks in.
  // An explicit (non-default) devices.timezone override wins; otherwise the player's
  // last OS-reported zone; otherwise null = the player trusts its own OS clock.
  // Shared with routes/schedules.js via lib/device-timezone — creation and evaluation
  // MUST resolve the same zone, or a schedule runs in a different one than it was written in.
  const timezone = effectiveDeviceTz(device);
  // #group-sync: synchronized group playback (wall takes precedence — a wall member is never
  // also group-synced). Null unless the device is on a sync-enabled group's matching playlist.
  const group_sync = wall_config || overrideNow || hookNow ? null : resolveGroupSync(device, deviceId);

  /*
   * PLAYLIST PER ZONE ON AN OLDER PLAYER (lib/campaign.js singleLayoutStep). A player that does not
   * declare layout.campaign gets THE FALLBACK in `assignments`: each layout's main zone, full screen.
   * When the campaign is just one layout whose zones each play their own items, that is exactly a
   * plain layout playlist, which every player with zones has played for years: so it gets the layout
   * and every zone's items, tagged with their zone, instead. Nothing new on the player. Not when the
   * screen already has a layout of its own, on a wall or in a synced group (one shared item clock),
   * or under head office, an emergency or an automation hook. The zone overrides below apply to it.
   */
  if (!layout && !wall_config && !group_sync && !overrideNow && !hookNow && !corporateSource
      && device?.playlist_id && !capsLib.supports(device, 'layout.campaign') && capsLib.supports(device, 'playback.zones')) {
    try {
      const raw = (db.prepare('SELECT published_campaign FROM playlists WHERE id = ?').get(device.playlist_id) || {}).published_campaign;
      const one = raw ? require('../lib/campaign').singleLayoutStep(JSON.parse(raw)) : null;
      const l = one ? require('../lib/playlist-layout').layoutForPayload(db, one.layout_id, require('../lib/layout-variants').canvasVariant(device)) : null;
      if (l && l.zones.length) {
        let items = [];
        for (const z of l.zones) {
          const list = Array.isArray(one.zones[z.id]) ? one.zones[z.id] : [];
          for (const it of list) if (it && typeof it === 'object') items.push({ ...it, zone_id: z.id });
        }
        if (device.workspace_id) {
          items = require('../lib/slide-shapes').applyScreenShape(db, device, items);   // #1093; shape first, then language (above)
          try { items = require('../lib/sign-translate').applyScreenLanguage(db, deviceId, device.workspace_id, items); } catch (_) { /* as published */ }
        }
        refreshWidgetRevs(items, deviceId);
        refreshContentRevs(items);   // re-stamps a.mime_type, so strip live AFTER it
        items = dropLiveIfUnsupported(items, baseSink);
        if (items.length) {
          items.forEach((x, i) => { x.sort_order = i; });
          layout = l;
          assignments = items;
        }
      }
    } catch (e) {
      console.warn(`[campaign] zone list for an older player skipped for ${deviceId}: ${e && e.message}`);
    }
  }

  /*
   * #1094 ZONE OVERRIDES (lib/zone-overrides.js): this screen's or its groups' own playlist in one
   * zone of the layout. Never under head office, an emergency, a CAP alert, an automation hook or a
   * wall, which decide the whole screen. In a synced group only group rows apply, so every member
   * plays the same. The items get the passes the base playlist got above; stamping and the
   * weather/area filter below run on them like on every other item. Never fatal.
   */
  let zoneOverrideItems = null;
  if (!overrideNow && !hookNow && !corporateSource && !wall_config && device) {
    try {
      const zo = require('../lib/zone-overrides');
      zoneOverrideItems = zo.itemsForDevice(db, device, {
        groupsOnly: !!group_sync,
        prepare: (l) => { refreshWidgetRevs(l, deviceId); refreshContentRevs(l); return dropLiveIfUnsupported(l, baseSink); },
      });
      if (layout && layout.zones) {
        // Copies, so the campaign pass below starts from the playlist's own items, not these.
        const copied = new Map([...zoneOverrideItems].map(([z, l]) => [z, l.map((x) => ({ ...x }))]));
        assignments = zo.applyToAssignments(assignments, layout.zones, copied);
      }
    } catch (e) {
      console.warn(`[zone-overrides] skipped for ${deviceId}: ${e && e.message}`);
      zoneOverrideItems = null;
    }
  }

  // Device default / standby content: what a screen shows when it would otherwise be IDLE — no
  // playlist assigned, or a playlist whose every item is filtered out by its schedule (LED-wall
  // "off times"). Resolved PER-DEVICE from the live devices row (not baked into a playlist
  // snapshot, so it survives playlist changes), and sent top-level (not in the item list) so a
  // default-content change never restarts live playback. rev is read inline (same COALESCE the
  // send-time content refresh uses) so filepath/rev are fresh without a snapshot round-trip; a
  // since-deleted target resolves to null and every player falls back to its own idle text.
  let default_content = null;
  if (device?.default_content_id) {
    const c = db.prepare(`SELECT id AS content_id, filename, mime_type, filepath, file_size, remote_url,
      COALESCE(NULLIF(updated_at, 0), created_at) AS content_rev
      FROM content WHERE id = ?`).get(device.default_content_id);
    if (c) default_content = c;
  }
  // ⚠️ CORPORATE (D6): a screen head office's playlist drives never shows store-chosen content — a
  // dark mandate, or an empty corporate loop, falls to the player's own idle screen.
  if (corporateSource || overrideNow) default_content = null;

  // #104: shared shape + zone-reset tail so the device payload and the dashboard
  // preview payload (GET /api/playlists/:id/preview-payload) can never drift.
  // The weekly backlight schedule this screen obeys, resolved by the one rule that decides it
  // (device beats group). Never fatal: a screen that cannot be told its power schedule should keep
  // playing, and a missing schedule means "stay lit" everywhere in this feature.
  let power_schedule = null;
  try {
    // An emergency alert that is live here must not sit behind a dark backlight window: no schedule
    // means "stay lit" on every player.
    if (!overrideNow) power_schedule = require('../lib/device-power-schedule').powerScheduleForDevice(db, deviceId);
  } catch (e) {
    console.warn(`[power-schedule] resolve failed for ${deviceId}: ${e.message}`);
  }

  // Saved endpoints: the group's plus this device's own, resolved by the one rule that decides it.
  let deviceEndpoints = [];
  try {
    deviceEndpoints = require('../lib/device-endpoints').endpointsForDevice(deviceId);
  } catch (e) {
    console.warn(`[endpoints] resolve failed for ${deviceId}: ${e.message}`);
  }

  /*
   * `interrupt` (an alert raised or cleared cuts in mid-item on every player) belongs to emergencies
   * alone: the CAP alert card (lib/cap/feeds.js cardItem) and every item of a head office
   * "activate now" alert (set above). Anything else carrying it, a stray field in a stored snapshot
   * or an import, would let an ordinary playlist yank the screen, so it is stripped here, on the one
   * path every device payload (solo, wall, group, corporate) leaves by.
   */
  for (const a of assignments) {
    if (!a || typeof a !== 'object' || a.interrupt === undefined) continue;
    const emergencyItem = a.interrupt === true && (emergencyNow || (capNow && a.widget_type === 'cap_alert'));
    if (!emergencyItem) delete a.interrupt;
  }
  stampFileUrls(assignments, deviceId);
  if (default_content) stampFileUrls([default_content], deviceId);
  // 3.0 TV-safe video: ready copies of tall videos, and for a screen that plays them, queue a missing
  // one now. Never from the forecast preview, which must not spend CPU on a "what if".
  try { require('../lib/video-variants').stampItems(assignments, device, { lazy: !opts.forecast }); } catch (_) { /* keep the payload playable */ }
  // A slide's clips as WebM copies for a screen whose slide engine cannot play H.264 (the native
  // Windows player): same queue, same lazy-vs-forecast rule; every other screen is untouched.
  try { require('../lib/video-variants').stampSlideMedia(assignments, device, { lazy: !opts.forecast }); } catch (_) { /* keep the originals */ }
  // #1174: an AV1/VP9/HEVC video as its H.264 copy for a screen that cannot decode the original (its
  // setting, or what its player reported). Same lazy-vs-forecast rule; every other screen untouched.
  try { require('../lib/video-variants').stampH264(assignments, device, { lazy: !opts.forecast }); } catch (_) { /* keep the originals */ }
  if (default_content) {
    try { require('../lib/video-variants').stampH264([default_content], device, { lazy: !opts.forecast }); } catch (_) { /* keep idle content playable */ }
  }
  // Large stills use the same lazy-vs-forecast rule; without a ready variant, Android keeps the original.
  try { require('../lib/image-as-video-variants').stampItems(assignments, device, { lazy: !opts.forecast }); } catch (_) { /* keep the original image playable */ }
  try { require('../lib/sssp3-fit-rendition').stampItems(assignments, layout, device, { lazy: !opts.forecast }); } catch (_) { /* keep the payload playable */ }
  if (default_content) {
    try { require('../lib/sssp3-fit-rendition').stampItems([default_content], null, device, { lazy: !opts.forecast }); } catch (_) { /* keep idle content playable */ }
  }

  // Weather and area conditions are decided here, for this screen (lib/local-conditions.js).
  if (trace) trace.before_local = assignments;
  assignments = require('../lib/local-conditions').filterItems(assignments, device, opts.weather || undefined);
  /*
   * INTERACTIVE SLIDES (lib/slide-tap.js, docs/interactive-slides.md). A slide set to "wait while
   * someone is using it" goes to a player that has the interactive webpage mode (#473) AS an
   * interactive webpage at the slide's own address: the player then holds it while it is touched
   * and comes back after the idle time, with no new player code. Full screen only (the mode is), not
   * on a wall or in a synced group, and only when this screen's own connection says what address it
   * reaches the server on. Anything else plays the slide as before: its taps still work in the page.
   */
  if (!wall_config && !group_sync && device
      && (capsLib.supports(device, 'playback.web_interactive') || capsLib.supports(device, 'playback.web_interactive_framed'))) {
    try { asInteractiveSlides(assignments, deviceId, layout); } catch (e) { console.warn(`[slides] interactive slides skipped for ${deviceId}: ${e && e.message}`); }
  }
  // #660: a playlist's published colour wins over the device's while that playlist plays.
  let playlistBg = null;
  if (bgPlaylistId && require('../lib/corporate/schema-probe').hasColumn(db, 'playlists', 'published_background_color')) {
    playlistBg = (db.prepare('SELECT published_background_color FROM playlists WHERE id = ?').get(bgPlaylistId) || {}).published_background_color || null;
  }
  // #1006: the attract playlists this payload's interactive kiosk items name (lib/kiosk-attract.js).
  const attract_workspaces = {};
  const attract_playlists = require('../lib/kiosk-attract').resolve(db, assignments, deviceId,
    { refreshWidgetRevs, refreshContentRevs, dropLiveIfUnsupported, stampFileUrls }, attract_workspaces);
  try {
    const vv = require('../lib/video-variants');
    for (const list of Object.values(attract_playlists || {})) {
      vv.stampSlideMedia(list, device, { lazy: !opts.forecast });
      vv.stampH264(list, device, { lazy: !opts.forecast });
    }
  } catch (_) { /* keep the originals */ }
  const assembled = assemblePayload({ assignments, layout, orientation: device?.orientation || 'landscape', background_color: playlistBg || device?.background_color || null, workspace_id: device?.workspace_id || null, wall_config, group_sync, timezone, triggers, trigger_config, local_api, playback_order, default_content, power_schedule, endpoints: deviceEndpoints, native_video: !!(device && device.native_video), preload_mode: require('../lib/preload-mode').parsePreloadMode(device && device.preload_mode) || null, web_engine: device && Number(device.webview2) === 1 ? 'webview2' : null, attract_playlists, attract_workspaces });
  /*
   * A last-playlist cache is not offline scheduling: it cannot select a
   * playlist that has not become active yet, and it inevitably resurrects
   * expired content after a cold boot. Players that explicitly implement the
   * schedule-plan contract receive a bounded, server-resolved UTC timeline and
   * a payload for every distinct scheduled state in that timeline. The player
   * downloads all supported dependencies before committing the plan.
   *
   * `offlinePlan: false` is essential for the nested state payloads. Without
   * it this builder would recursively attach a plan to every future state.
   */
  if (!opts.forecast && opts.offlinePlan !== false && capsLib.supports(device, 'offline.schedule_plan')) {
    // An override (emergency, automation or manual preview) is authoritative
    // now. Explicitly clear an older persisted plan instead of leaving an
    // offline client free to resurrect it after this payload is received.
    if (overrideNow || hookNow) {
      assembled.offline_plan = null;
    } else try {
      const scheduler = require('../services/scheduler');
      const planBuilder = require('../lib/offline-schedule-plan');
      const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId);
      const zone = scheduler.scheduleClockTz(row) || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const schedules = scheduler.schedulesForDevice(row);
      if (schedules.length) {
        // The preview simulator mirrors the resolver view for hypothetical
        // schedule columns. Reuse it here so layout-only schedules, inherited
        // playlists, and wall members follow the live resolver exactly.
        const simulator = require('../lib/device-simulate');
        const inputs = simulator.resolverInputs(db, deviceId);
        const normal = simulator.resolveFromInputs(inputs, { playlist_id: null, layout_id: null });
        // A corporate mandate outranks schedules in the live resolver. Do not
        // leave a previously cached schedule plan able to supersede it offline.
        if (normal.source === 'corporate') {
          assembled.offline_plan = null;
        } else {
          const planKey = JSON.stringify({
            device: deviceId, zone,
            normal: { playlist_id: normal.playlist_id, source: normal.source, layout_id: normal.layout_id },
            schedules: schedules.map((s) => [s.id, s.playlist_id, s.layout_id, s.start_time, s.end_time, s.recurrence, s.recurrence_end, s.priority, s.enabled, s.timezone_explicit ? s.timezone : null]),
          });
          const plan = planBuilder.buildCached({
            key: planKey,
            schedules,
            timezone: zone,
          // This is the live scheduler verdict used by evaluateSchedules and
          // device-simulate, including its inclusive end-minute and malformed
          // recurrence compatibility behavior.
          pickAt: (rows, local, _tz, ms) => rows.find((schedule) => scheduler.isScheduleActiveAt(schedule, local, ms)) || null,
          clock: makeClock(zone),
          });
          const requestedStates = new Map();
          for (const interval of plan.intervals) {
            const schedule = interval.schedule_id ? schedules.find((s) => s.id === interval.schedule_id) : null;
            const stateKey = schedule ? `schedule:${schedule.id}` : 'default';
            if (!requestedStates.has(stateKey)) requestedStates.set(stateKey, schedule);
          }
          // A plan is an offline recovery mechanism, never permission to turn
          // one payload push into an unbounded socket/database response.
          if (requestedStates.size > 128) {
            console.warn(`[scheduler] offline plan for ${deviceId} exceeds bounded state/size limits`);
            assembled.offline_plan = null;
          } else {
            const inputRevision = crypto.createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
            const publicationRevision = offlineStateRevision(row.workspace_id);
            /*
             * ⚠️ The payloads carry stamped file_urls, and on object storage those are presigned
             * (lib/storage/locations.js presignStable: stable for a window of TTL/3, valid ~1h at
             * most). With no time in the key a hit could hand out URLs signed hours ago, so a plan's
             * future states pointed at dead links. Bucket on the SAME window presignStable signs on:
             * a hit is then byte-identical to a fresh build, and a new window rebuilds.
             */
            const presignWindowSec = Math.max(60, Math.floor(require('../lib/storage').presignTtl() / 3));
            const presignBucket = Math.floor(Date.now() / 1000 / presignWindowSec);
            const stateRows = [];
            for (const [stateKey, schedule] of requestedStates) {
              const cacheKey = `${planKey}|${inputRevision}|${publicationRevision}|${presignBucket}|${stateKey}`;
              stateRows.push(cachedOfflineState(cacheKey, () => {
                const resolved = simulator.resolveFromInputs(inputs, schedule
                  ? { playlist_id: schedule.playlist_id || null, layout_id: schedule.layout_id || null }
                  : { playlist_id: null, layout_id: null });
                return {
                  schedule_id: schedule ? schedule.id : null,
                  playlist_id: resolved.playlist_id || null,
                  layout_id: resolved.layout_id || null,
                  payload: offlineStatePayload(buildPlaylistPayloadUnchecked(deviceId, {
                    resolved: { ...resolved, scheduled_layout_id: schedule ? schedule.layout_id || null : null },
                    offlinePlan: false,
                  })),
                };
              }));
            }
            if (Buffer.byteLength(JSON.stringify({ ...plan, states: stateRows })) > 2 * 1024 * 1024) {
              console.warn(`[scheduler] offline plan for ${deviceId} exceeds bounded size limit`);
              assembled.offline_plan = null;
            } else assembled.offline_plan = { ...plan, states: stateRows };
          }
        }
      } else {
        // This is the only successful path that explicitly removes a saved
        // plan.  Do not clear the panel's last verified plan merely because a
        // transient server-side resolution error occurred.
        assembled.offline_plan = null;
      }
    } catch (e) { console.warn(`[scheduler] offline plan for ${deviceId} unavailable: ${e.message}`); }
  }
  /*
   * Audience counting (lib/audience.js). Top-level and outside the item list, so switching it on or
   * off never restarts playback (#234). Rides EVERY payload, and null means OFF — so a screen that
   * missed the change still stops counting on its next payload.
   */
  assembled.audience = require('../lib/audience').payloadConfig(deviceId);
  /*
   * 3.0 CAMPAIGNS (lib/campaign.js, docs/layouts-and-campaigns.md): a player that declares
   * layout.campaign also gets the structure — whole layouts switching with full-screen items — while
   * `assignments` above stays the documented fallback. Every zone item goes through the same
   * per-item pipeline as a playlist item (revisions, unsupported-media strip, weather/area, file URLs,
   * data-source bag). Not on a wall or in a synced group (both run one shared item clock) and never
   * under an emergency or automation override: those play the fallback. Never fatal.
   */
  if (campaignRaw && !wall_config && !group_sync && !overrideNow && !hookNow) {
    try {
      const processList = (list) => {
        let l = Array.isArray(list) ? list : [];
        refreshWidgetRevs(l, deviceId);
        refreshContentRevs(l);
        l = dropLiveIfUnsupported(l);
        stampFileUrls(l, deviceId);
        l = require('../lib/local-conditions').filterItems(l, device, opts.weather || undefined);
        attachDataSourceBag(l, device.workspace_id || null);
        return l;
      };
      // #977: a layout step's own play_when gets what a zone item's gets: a server-side condition
      // resolved (left out when it fails, stripped when it passes) and the data-source bag attached.
      const gateStep = (step) => {
        const l = require('../lib/local-conditions').filterItems([step], device, opts.weather || undefined);
        if (!l.length) return null;
        attachDataSourceBag(l, device.workspace_id || null);
        return l[0];
      };
      const c = require('../lib/campaign').payloadCampaign(db, JSON.parse(campaignRaw), device, processList, gateStep, zoneOverrideItems);
      if (c) assembled.campaign = c;
    } catch (e) {
      console.warn(`[campaign] structure for ${deviceId} skipped: ${e && e.message}`);
    }
  }
  /*
   * The zone's UTC-offset table (lib/tz-table.js), for a player with no time-zone database of its
   * own (the Roku) — so it evaluates schedules and power windows in the zone `timezone` names, not
   * in whatever the box is set to.
   *
   * ⚠️ ONLY for a player that declares clock.tz_table (or whose baseline has it): every other
   * player's payload stays byte-for-byte what it was. And ONLY when there IS an effective zone: a
   * null `timezone` means "trust your own clock" on every player, and a UTC table would silently
   * override that with the wrong answer for a screen that simply never reported a zone.
   */
  if (timezone && capsLib.supports(device, 'clock.tz_table')) {
    assembled.tz_table = require('../lib/tz-table').tzTable(timezone);
  }
  /*
   * Tables for the OTHER zones a clock widget on this screen names ("New York" on a Chicago lobby
   * screen), so a player without a zone database can still tick that clock itself rather than show
   * a frame whose seconds stand still. Keyed by zone; only zones that are real and differ from the
   * screen's own; absent when there are none.
   */
  /*
   * 3.0 site cache (lib/site-cache/origin.js): where this screen's LAN cache is, a token for it, and
   * the sha256 of each asset it may fetch from there. ONLY for a player that declares net.site_cache
   * and only when one is assigned, so every other payload stays byte-for-byte what it was. Never in a
   * forecast (the preview has no screen to hand a token to). Never fatal: a payload without it plays
   * from this server exactly as before.
   */
  if (!opts.forecast && device && capsLib.supports(device, 'net.site_cache')) {
    try {
      const sc = require('../lib/site-cache/origin').payloadFor(db, deviceId, device, assembled);
      if (sc) assembled.site_cache = sc;
    } catch (e) {
      console.warn(`[site-cache] payload for ${deviceId} failed: ${e && e.message}`);
    }
  }
  if (capsLib.supports(device, 'clock.tz_table')) {
    const zones = new Set();
    for (const it of Array.isArray(assembled.assignments) ? assembled.assignments : []) {
      if (!it || it.widget_type !== 'clock') continue;
      let cfg = it.widget_config;
      if (typeof cfg === 'string') { try { cfg = JSON.parse(cfg); } catch { cfg = null; } }
      const z = cfg && typeof cfg.timezone === 'string' ? cfg.timezone : '';
      if (z && z !== timezone) zones.add(z);
    }
    if (zones.size) {
      const tz = require('../lib/tz-table');
      const tables = {};
      for (const z of [...zones].slice(0, 16)) {
        const t = tz.tzTable(z);
        if (t && t.zone === z) tables[z] = t;   // an unknown zone comes back as UTC: leave it out
      }
      if (Object.keys(tables).length) assembled.tz_tables = tables;
    }
  }
  return assembled;
}

// #104: the canonical player payload shape, shared by the device path
// (buildPlaylistPayload) and the device-free dashboard preview.
// Zone reset: if this isn't a real multi-zone layout (single zone or no layout),
// strip any leftover zone_id so content falls back to the fullscreen renderer
// instead of binding to a now-gone left/right zone and never playing.

/*
 * #320: the workspace's uploaded shaders, as the resolver and the players each need them.
 *
 * registry -> id to a manifest-shaped entry, so resolveTransitionConfig can validate and clamp an
 * uploaded shader's params exactly as it does a shipped one.
 * sources  -> id to GLSL, but ONLY for shaders this playlist actually references. A workspace with
 * fifty uploads sends nothing extra to a screen playing none of them.
 */
function customShaderRegistry(workspaceId) {
  if (!workspaceId) return null;
  try {
    const rows = db.prepare('SELECT shader_id, params FROM custom_shaders WHERE workspace_id = ?').all(workspaceId);
    if (!rows.length) return null;
    return new Map(rows.map((r) => [r.shader_id, { id: r.shader_id, params: JSON.parse(r.params || '[]') }]));
  } catch (e) { return null; }   // table absent on an old db -> shipped shaders only
}

function customShaderSources(workspaceId, items) {
  if (!workspaceId || !Array.isArray(items)) return null;
  const wanted = new Set();
  for (const it of items) {
    for (const e of (it && it.transition && it.transition.effects) || []) {
      if (e && typeof e.shader === 'string' && e.shader.startsWith('custom-')) wanted.add(e.shader);
    }
  }
  if (!wanted.size) return null;
  try {
    const out = {};
    const stmt = db.prepare('SELECT source FROM custom_shaders WHERE workspace_id = ? AND shader_id = ?');
    for (const id of wanted) {
      const row = stmt.get(workspaceId, id);
      if (row) out[id] = row.source;
    }
    return Object.keys(out).length ? out : null;
  } catch (e) { return null; }
}

// Attach the cached data-source blob an item's play_when named, so the player can skip without
// a second round trip. Fail-open on the player if this is missing.
function attachDataSourceBag(items, workspaceId) {
  if (!workspaceId || !Array.isArray(items)) return;
  const slugs = new Set();
  for (const it of items) {
    const slug = it && it.play_when && it.play_when.slug;
    if (slug) slugs.add(slug);
  }
  if (!slugs.size) return;
  const bag = {};
  try {
    const stmt = db.prepare('SELECT cached_data FROM data_sources WHERE workspace_id = ? AND slug = ?');
    for (const slug of slugs) {
      const row = stmt.get(workspaceId, slug);
      try { bag[slug] = JSON.parse(row?.cached_data || 'null'); } catch { bag[slug] = null; }
    }
  } catch (e) { return; }
  for (const it of items) {
    const slug = it && it.play_when && it.play_when.slug;
    if (slug) it._ds = bag[slug];
  }
}

/*
 * Corporate per-origin helpers. A store screen playing head office's items must run head office's
 * uploaded shaders (they live in the HQ workspace), and a store shader must never be swapped in for
 * one of the same id. Origins come first, the device's workspace last, first match wins.
 */
function mergedShaderRegistry(origins, deviceWs) {
  const merged = new Map();
  for (const ws of [...origins, deviceWs]) {
    const reg = customShaderRegistry(ws);
    if (!reg) continue;
    for (const [k, v] of reg) if (!merged.has(k)) merged.set(k, v);
  }
  return merged.size ? merged : null;
}

function perOriginShaderSources(items, deviceWs) {
  const out = {};
  const byWs = new Map();
  for (const it of items) {
    const ws = (it && it.__origin_ws) || deviceWs;
    if (!byWs.has(ws)) byWs.set(ws, []);
    byWs.get(ws).push(it);
  }
  for (const [ws, group] of byWs) {
    const src = customShaderSources(ws, group);
    if (src) for (const [k, v] of Object.entries(src)) if (!(k in out)) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

function assemblePayload({ assignments, layout, orientation, background_color, workspace_id, wall_config, group_sync, timezone, triggers, trigger_config, local_api, playback_order, default_content, power_schedule, endpoints, native_video, preload_mode, web_engine, attract_playlists, attract_workspaces }) {
  let a = Array.isArray(assignments) ? assignments : [];
  /*
   * ⚠️ PER-ORIGIN, for corporate payloads. An item tagged __origin_ws (head office's content on a
   * store screen) resolves its data source and custom shaders in the workspace it CAME FROM; an
   * untagged item — every non-corporate payload — uses the device's workspace exactly as before.
   * With no tags this whole block reduces to the single-workspace calls it replaced.
   */
  const origins = [...new Set(a.map((x) => (x && x.__origin_ws) || null).filter(Boolean))];
  // Transition widgets are normalized OUT here (the single device+preview chokepoint): each is dropped
  // from the visible list and its config attached as an opaque `transition` on the item it plays into.
  // Old players simply see no transition widget and ignore the field (hard cut) — no regression.
  // #320: the workspace's own uploaded shaders, consulted after the shipped manifest. Built here
  // rather than inside the resolver so the lookup stays a pure function of what it is given.
  a = normalizeTransitions(a, origins.length ? mergedShaderRegistry(origins, workspace_id) : customShaderRegistry(workspace_id));
  if (!origins.length) {
    attachDataSourceBag(a, workspace_id);
  } else {
    // Each origin's items against that origin's data sources; untagged items against the device's.
    for (const ws of [...origins, null]) {
      const group = a.filter((x) => ((x && x.__origin_ws) || null) === ws);
      if (group.length) attachDataSourceBag(group, ws || workspace_id);
    }
  }
  let customShaders = origins.length ? perOriginShaderSources(a, workspace_id) : customShaderSources(workspace_id, a);
  /*
   * #1006: the attract playlists get the SAME normalization as the item list, each against the
   * workspace the playlist belongs to: transition widgets folded into `transition`, the
   * data-source bag for play_when, and the source of any uploaded shader they use. Nothing runs
   * (and nothing changes) when there is no attract playlist.
   */
  if (attract_playlists && Object.keys(attract_playlists).length) {
    const normalized = {};
    for (const [pid, list] of Object.entries(attract_playlists)) {
      const ws = (attract_workspaces && attract_workspaces[pid]) || workspace_id;
      const items = normalizeTransitions(list, customShaderRegistry(ws));
      attachDataSourceBag(items, ws);
      const src = customShaderSources(ws, items);
      if (src) for (const [k, v] of Object.entries(src)) if (!customShaders || !(k in customShaders)) customShaders = { ...(customShaders || {}), [k]: v };
      if (items.length) normalized[pid] = items;
    }
    attract_playlists = normalized;
  }
  if (origins.length) a = a.map((x) => { if (x && x.__origin_ws !== undefined) { const { __origin_ws, ...rest } = x; return rest; } return x; });
  const zoneCount = layout?.zones?.length || 0;
  if (zoneCount < 2) a = a.map(x => (x && x.zone_id != null ? { ...x, zone_id: null } : x));
  return {
    assignments: a,
    layout: layout || null,
    orientation: orientation || 'landscape',
    // Android: full-screen video on the hardware plane (NativeVideoPlane.kt). Top-level like
    // orientation so toggling it never restarts playback; other players ignore it. Sent ONLY when
    // on: a screen that never opted in gets a byte-identical payload to the previous release
    // (playlist-layout / device-simulate-equivalence pin that), and the player reads absent as off.
    ...(native_video ? { native_video: true } : {}),
    // Preload the next item (lib/preload-mode.js). Sent ONLY when an operator chose a stage: a
    // screen left on "Standard" gets the previous release's exact payload, and every player reads
    // absent as "keep doing what you did before".
    ...(preload_mode ? { preload_mode } : {}),
    // #1281: the native Windows player shows full-screen web items in WebView2 (native
    // logic/web_engine.py). Sent ONLY when switched on; every other screen's payload is unchanged.
    ...(web_engine === 'webview2' ? { web_engine } : {}),
    /*
     * #1006: { [playlistId]: items } for the idle attract loop of an interactive kiosk item.
     * Top-level like triggers, so editing the attract playlist never restarts playback (#234), and
     * sent ONLY when there is one: every other screen gets a byte-identical payload, and players
     * read absent as "no attract playlists" (clearing what they held).
     */
    ...(attract_playlists && Object.keys(attract_playlists).length ? { attract_playlists } : {}),
    // #325: null means "the player's own default", so a screen that has never been given one keeps
    // the black it has always had. Sent top-level like orientation, not per item.
    background_color: background_color || null,
    // Device default/standby content, shown when the screen would otherwise be idle. Top-level like
    // background_color (never in the item list), so a change to it does not restart playback. null =
    // none set (or the target was deleted) -> players keep their existing idle text.
    default_content: default_content || null,
    wall_config: wall_config || null,
    group_sync: group_sync || null,
    timezone: timezone || null,
    // ⚠️ Top-level and NOT part of the item list, so it never enters the player's structural
    // fingerprint. A trigger edit must not restart playback (#234); the player compares its own
    // signature, exactly as it does for `layout`.
    triggers: Array.isArray(triggers) ? triggers : [],
    trigger_config: trigger_config || null,
    /*
     * The inbound local REST door. Top-level and outside the item list, like everything else here,
     * so switching it on never restarts playback (#234).
     *
     * ⚠️ Rides EVERY payload, not just the moment it is toggled. That is what makes a panel correct
     * after a reboot or a week offline — and it is also what lets DISABLING it take effect: a panel
     * that only ever learned "on" would keep the door open for the rest of its life. null and an
     * absent field both mean off, which is the pre-feature behaviour.
     */
    local_api: local_api || null,
    // Which overlay play rows this server stores (lib/play-overlay). A player sends a trigger's
    // or a cover's rows only when its type is listed; absent (an older server) means none.
    play_log_overlays: playOverlay.payloadFlag(),
    /*
     * The weekly backlight schedule, for the panel to evaluate itself. Top-level and outside the
     * item list for the SAME reason as triggers: it must never enter the player's structural
     * fingerprint, or editing "off at 22:00" would restart playback (#234).
     *
     * ⚠️ Sent on every payload, not only on the set_power_schedule command. The command is the
     * prompt edit; this is what makes a panel correct after a reboot, a re-pair, or a week offline
     * — it arrives with the playlist and needs no command to have survived. null = no schedule,
     * which the player must treat as "clear any schedule I am holding", not as "no news".
     */
    power_schedule: power_schedule || null,
    /*
     * Saved REST endpoints this panel runs on its own clock. Top-level and outside the item list,
     * like triggers and the power schedule, so editing one never restarts playback (#234).
     *
     * ⚠️ Header values are PLAINTEXT here. The panel cannot make an authenticated call without
     * them, and the socket is TLS to a device this server has already authenticated. They are
     * encrypted at rest and never returned by the REST read surface — this is the one place they
     * legitimately travel.
     */
    endpoints: Array.isArray(endpoints) ? endpoints : [],
    // #320: the GLSL for any uploaded shader this playlist actually references, sent with the
    // playlist rather than fetched separately. Every player already resolves a shader as an id
    // to a source string, so merging these into that lookup is all any of them needs — no new
    // endpoint, no second round trip, and nothing sent for a workspace that uploaded nothing.
    custom_shaders: customShaders,
    playback_order: playback_order || 'sequential',
  };
}

// Check if a device should show trial expired screen
function checkDeviceAccess(deviceId) {
  /*
   * ⚠️ SELF-HOSTED NEVER SUSPENDS A SCREEN. Plan limits are a hosted-service matter. A self-hosted
   * box can still carry plan rows that would trip the checks below: a database that ran in hosted
   * mode before SELF_HOSTED was set (trials expired to Free), an account an admin moved to Free, or
   * SELF_HOSTED_SIGNUP_PLAN=trial accounts past their 14 days. None of those may black out a screen
   * the operator owns. Pairing limits (checkDeviceLimit) are unaffected; this only stops already
   * paired screens being sent the suspended card. Pinned by test/self-hosted-never-suspends.test.js.
   */
  if (require('../config').selfHosted) return { allowed: true };
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId);
  if (!device) return { allowed: true };

  // Whose limits this screen is held to: the person who paired it, or (app_settings.limits_scope =
  // 'org') the organization its workspace belongs to. See limitSubject in middleware/subscription.js;
  // with the setting absent this is exactly the per-person rule it has always been.
  const limits = require('../middleware/subscription');
  const subject = limits.limitSubject(device.user_id, device.workspace_id);
  if (!subject.userId) return { allowed: true };

  const plan = limits.subjectPlan(subject);
  if (!plan) return { allowed: true };

  // A lapsed trial that landed on Free: the extra screens are told WHY (their trial ended), not
  // just that a limit was hit — different message, different action for the owner.
  //
  // Keyed on trial_expired_at, which expireTrial() stamps at downgrade. The previous guard was
  // `plan.trial_started && !plan.trial_active`, but the downgrade NULLs trial_started first, so
  // this branch could never fire and every expired-trial screen fell through to the generic
  // "Device Limit Reached" card below.
  if (plan.trial_expired_at && plan.plan_name === 'free' && plan.max_devices > 0) {
    // Get this device's position (ordered by created_at)
    const deviceIndex = limits.subjectDeviceIds(subject).indexOf(deviceId);

    // Only the first device (within free limit) is allowed
    if (deviceIndex >= plan.max_devices) {
      const t = require('../lib/paused-card').REASONS.trial_expired;
      return { allowed: false, reason: 'trial_expired', message: t.message, detail: t.detail };
    }
  }

  // Check if over plan device limit — for everyone EXCEPT a trial that is genuinely still running.
  //
  // ⚠️ Keyed on "the trial is running", NOT on `!plan.trial_started`. trial_started is stamped at
  // signup and only expireTrial() ever cleared it, and expireTrial only fires for an account still
  // on its trial plan with no subscription — so a trial that CONVERTED (paid, then downgraded or
  // cancelled to Free) kept trial_started for ever and this branch never ran: 20 screens playing on
  // a 2-screen Free plan. "Running" = inside the 14 days, still on the plan the trial granted, and
  // nothing paid for; anything else is held to its plan like any other account.
  const trialRunning = plan.trial_active && plan.plan_id === plan.trial_plan && !plan.stripe_subscription_id;
  if (!trialRunning && plan.max_devices > 0) {
    const deviceIndex = limits.subjectDeviceIds(subject).indexOf(deviceId);
    if (deviceIndex >= plan.max_devices) {
      const t = require('../lib/paused-card').REASONS.device_limit;
      return { allowed: false, reason: 'device_limit', message: t.message, detail: t.detail };
    }
  }

  return { allowed: true };
}

/** The connect-time playlist, signed for a player that checks (experiment, off by default): lib/content-signing.js. */
function sendPlaylist(socket, deviceId, payload) {
  require('../lib/content-signing').sendPlaylist(deviceId, previewRefresh.seen(deviceId, payload), (p) => socket.emit('device:playlist-update', p));
}

// The payload a device is ALLOWED to receive. This is the only builder exported for delivery:
// every push path — register/reconnect here, the offline flush in lib/command-queue, and the ~20
// dashboard-side queueOrEmitPlaylistUpdate callers (playlist/content/layout/widget/group edits,
// the scheduler, mute-sync, data-source refresh, video walls, releases) — goes through it. Before,
// only the three register paths consulted checkDeviceAccess, so assigning content from the
// dashboard sent a blocked screen its real playlist and quietly re-enabled it until its next
// reconnect. A paywall with a side door is not a paywall.
//
// The suspended shape is the one the players already understand (web handlePlaylistUpdate,
// Android MainActivity, Tizen app.js): no items, a card with message/detail.
//
// ⚠️ TWO SHAPES, split on the player.suspend_hold capability (lib/paused-card.js has the why):
//   - a player that declares it: `{ suspended: true, reason, message, detail, assignments: [paused] }`.
//     It holds the suspension itself and ignores the assignments while suspended.
//   - any other player: `{ assignments: [paused] }` and NO suspended flag. Android up to 3.2.6 never
//     reads assignments when `suspended` is set and kept cycling its cached playlist behind the
//     card; a one-item playlist of the server-rendered paused page is what replaces it there.
// Either way the only item is the reserved paused page: nothing a customer made is ever in it.
// Self-hosted never gets here (checkDeviceAccess always allows).
function suspendedPayload(deviceId, access) {
  const paused = require('../lib/paused-card').item(access.reason);
  let holds = false;
  try { holds = capsLib.supports(db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId), 'player.suspend_hold'); }
  catch (_) { holds = false; }
  if (!holds) return { assignments: [paused] };
  return { assignments: [paused], suspended: true, reason: access.reason, message: access.message, detail: access.detail };
}

function buildPlaylistPayload(deviceId) {
  const access = checkDeviceAccess(deviceId);
  if (!access.allowed) return suspendedPayload(deviceId, access);
  // A mirror is held to its own place in the plan (above) AND goes dark with its original.
  const mirrorSource = require('../lib/mirrors').sourceOf(deviceId);
  if (mirrorSource) {
    const src = checkDeviceAccess(mirrorSource);
    if (!src.allowed) return suspendedPayload(deviceId, src);
  }
  return buildPlaylistPayloadUnchecked(deviceId);
}

/**
 * The one INSERT that creates a screen. Called by the local pairing path and — scale-out C2 — by
 * the `player-provision` mesh op, when a screen pairs THROUGH a replica and this node is the only
 * place a token may be minted (docs/scale-out-design.md §6).
 */
/** A finite number, or null: for device-reported numbers stored in columns the dashboard prints. */
function finiteOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
/** A size in MB as a whole, non-negative number below a petabyte, or null. */
function mbOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e9 ? Math.round(v) : null;
}
// Where a player keeps its media (android MediaStorage.kt): internal storage or a USB drive / SD card.
const MEDIA_PLACES = new Set(['internal', 'external']);

function insertProvisioningRow({ id, pairing_code, token, ip, device_info, attachedNodeId = null }) {
  if (!require('../lib/numeric-code').isPairingCode(pairing_code)) throw new Error('INVALID_PAIRING_CODE');
  db.prepare(`
    INSERT INTO devices (id, pairing_code, device_token, status, ip_address, android_version, app_version, screen_width, screen_height, render_width, render_height, last_heartbeat, attached_node_id)
    VALUES (?, ?, ?, 'provisioning', ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'), ?)
  `).run(
    id, pairing_code, token, ip || null,
    device_info?.android_version || null,
    device_info?.app_version || null,
    device_info?.screen_width || null,
    device_info?.screen_height || null,
    device_info?.render_width || null,
    device_info?.render_height || null,
    attachedNodeId
  );
}

/**
 * Scale-out C2, PRIMARY side: provision a screen that paired through a replica. Same row, same
 * token minting, same fingerprint bookkeeping as the local path; the pairing code is what the
 * operator will claim in a dashboard. Returns what the replica hands the screen ONCE.
 */
function provisionViaReplica({ pairing_code, device_info, fingerprint, hw_fingerprint, ip, nodeId, capabilities }) {
  const id = uuidv4();
  const token = generateDeviceToken();
  insertProvisioningRow({ id, pairing_code, token, ip, device_info, attachedNodeId: nodeId });
  // As on the direct path: what the screen declares, before anyone pairs it. parseDeclared drops
  // anything this server doesn't know; an older replica sends none, and the baseline stays.
  applyCapabilities(id, { capabilities });
  if (fingerprint) {
    try {
      db.prepare("INSERT INTO device_fingerprints (fingerprint, device_id, last_seen, hw_fingerprint) VALUES (?, ?, strftime('%s','now'), ?) ON CONFLICT(fingerprint) DO UPDATE SET device_id = excluded.device_id, last_seen = excluded.last_seen, hw_fingerprint = COALESCE(excluded.hw_fingerprint, device_fingerprints.hw_fingerprint)")
        .run(fingerprint, id, hw_fingerprint || null);
      // ⚠️ AUDIT F07: NO settings restore here — this row has no workspace yet, so the #150
      // workspace guard cannot work. The claim (/api/provision/pair) restores instead.
    } catch (e) { /* fingerprint bookkeeping is best effort */ }
  }
  emitToDeviceWorkspace(_dashboardNsRef, id, 'dashboard:device-added',
    require('../lib/device-sanitize').stripDeviceSecretsForList(db.prepare('SELECT * FROM devices WHERE id = ?').get(id)));
  console.log(`New device registered via replica ${nodeId}: ${id}`);
  return { device_id: id, device_token: token };
}

// v4 core-pass helpers (module scope; db is a ready singleton at require time).
const _deviceExistsStmt = db.prepare('SELECT 1 FROM devices WHERE id = ?');
function deviceExists(id) { return !!(id && _deviceExistsStmt.get(id)); }
const _identityReadStmt = db.prepare('SELECT client_type, client_version, platform, contract_version FROM devices WHERE id = ?');
const _persistIdentityStmt = db.prepare('UPDATE devices SET client_type = ?, client_version = ?, platform = ?, contract_version = ? WHERE id = ?');
function persistIdentity(deviceId, data) {
  if (!deviceId) return;
  // FIX 3: capture-don't-act; degrades to legacy/unknown for old clients; NEVER breaks register.
  // A1 change-detection: only WRITE when the identity actually changed vs stored. A genuine
  // reconnect with unchanged identity (the common case, incl. flapping / re-pair churn) does a cheap
  // read and NO write — no UPDATE, no WAL churn. First provision (stored NULLs) and a real change
  // (e.g. new client_version after an OTA) still write.
  try {
    const stored = _identityReadStmt.get(deviceId);
    // ⚠️ A register that does not mention `platform` must not ERASE the one we have — see
    // liveness.preserveKnownIdentity for why that column is load-bearing.
    const i = liveness.preserveKnownIdentity(stored, liveness.captureIdentity(data));
    if (!liveness.identityChanged(stored, i)) return; // unchanged — skip the write
    _persistIdentityStmt.run(i.client_type, i.client_version, i.platform, i.contract_version, deviceId);
  } catch (e) { /* identity capture must never break registration */ }
}

/*
 * One ingest for a screenshot, whatever carried it.
 *
 * The socket path is how every self-capturing player delivers. BrightSign cannot self-capture (the
 * video plane is invisible to the DOM) so its HOST posts the frame over HTTP instead — and it must
 * land in exactly the same place, or a BrightSign screenshot would be a second, subtly different
 * feature. Returns false only when the sockets are not up yet.
 */
let _dashboardNsRef = null;
let _deviceNsRef = null;   // same idea, for the offline applier's wall re-push

/* A member of a wall played as one TV gained or lost the support for it: every other member changes with it. */
function refreshSyncedWall(deviceId) {
  try {
    if (!_deviceNsRef) return;
    const wall = db.prepare(`SELECT w.id FROM video_walls w JOIN video_wall_devices v ON v.wall_id = w.id WHERE v.device_id = ? AND w.slide_sync = 1`).get(deviceId);
    if (!wall) return;
    for (const m of db.prepare('SELECT device_id FROM video_wall_devices WHERE wall_id = ?').all(wall.id)) {
      if (m.device_id !== deviceId) commandQueue.queueOrEmitPlaylistUpdate(_deviceNsRef, m.device_id, buildPlaylistPayload);
    }
  } catch (e) { console.error('Synced wall refresh failed:', e.message); }
}

// The one row per screen in `screenshots`, and its file. Never throws.
const SCREENSHOT_PERSIST_MS = 5 * 60 * 1000;
const screenshotPersistedAt = new Map();   // deviceId -> ms of the last disk write (bounded: deleted on offline)
function persistScreenshot(deviceId, imageB64) {
  try {
    const filename = `${deviceId}_latest.jpg`;
    // deviceId is an authenticated screen's own id; contained to the folder all the same.
    const file = resolveWithin(config.screenshotsDir, filename);
    if (!file || path.dirname(file) !== path.resolve(config.screenshotsDir)) return;
    fs.writeFileSync(file, Buffer.from(imageB64, 'base64'));
    const existing = db.prepare('SELECT id FROM screenshots WHERE device_id = ?').get(deviceId);
    if (existing) {
      db.prepare('UPDATE screenshots SET filepath = ?, captured_at = strftime(\'%s\',\'now\') WHERE device_id = ?').run(filename, deviceId);
    } else {
      db.prepare('INSERT INTO screenshots (device_id, filepath) VALUES (?, ?)').run(deviceId, filename);
    }
  } catch (e) {
    console.error('Failed to save screenshot:', e.message);
  }
}

/*
 * A display's preview mode changed away from 'auto' (PUT /api/devices/:id). Any live stream ends
 * now; 'off' also forgets the picture held in memory and deletes the stored one, so nothing of the
 * screen is left to show.
 */
function applyPreviewMode(io, deviceId, mode) {
  if (mode === 'auto') return;
  try { if (io) io.of('/device').to(deviceId).emit('device:live-publish', { action: 'stop' }); } catch (_) { /* best effort */ }
  if (mode !== 'off') return;
  if (lastScreenshots) delete lastScreenshots[deviceId];
  screenshotPersistedAt.delete(deviceId);
  try {
    const rows = db.prepare('SELECT filepath FROM screenshots WHERE device_id = ?').all(deviceId);
    for (const r of rows) {
      const file = r.filepath && resolveWithin(config.screenshotsDir, path.basename(r.filepath));
      if (file && path.dirname(file) === path.resolve(config.screenshotsDir)) {
        try { fs.unlinkSync(file); } catch (_) { /* already gone */ }
      }
    }
    db.prepare('DELETE FROM screenshots WHERE device_id = ?').run(deviceId);
  } catch (e) {
    console.error('Failed to delete screenshots:', e.message);
  }
}

function ingestScreenshot(deviceId, imageB64) {
  if (!deviceId || typeof imageB64 !== 'string' || !imageB64) return false;
  // Same cap as the socket path enforced: max 2MB base64 (~1.5MB image).
  if (imageB64.length > 2 * 1024 * 1024) return false;
  // Base64 and nothing else: this text goes to every dashboard of the workspace as an image address.
  if (/[^A-Za-z0-9+/=\s]/.test(imageB64)) return false;
  if (!_dashboardNsRef) return false;
  // A display whose preview is 'off' (lib/device-preview.js) is never pictured: a frame it sends
  // anyway (an old player, a Remote session left open) is dropped, not stored, relayed or analysed.
  // Accepted, so the sender does not retry.
  if (devicePreview.modeForId(db, deviceId) === 'off') return true;

  if (!lastScreenshots) lastScreenshots = {};
  lastScreenshots[deviceId] = imageB64;
  /*
   * 3.0: also keep it on disk now and then while the screen is ONLINE. It used to be written only
   * when the screen went offline, so a screen that had never disconnected — a new display-link
   * mirror above all, which runs for days — had no `screenshots` row: the card said "No preview
   * available" and the list carried no screenshot_at until it next dropped off. The first frame is
   * kept at once, then at most one write per SCREENSHOT_PERSIST_MS (the 1 fps live view must not
   * become a disk write a second).
   */
  const last = screenshotPersistedAt.get(deviceId) || 0;
  if (Date.now() - last >= SCREENSHOT_PERSIST_MS) {
    screenshotPersistedAt.set(deviceId, Date.now());
    persistScreenshot(deviceId, imageB64);
  }

  try {
    emitToDeviceWorkspace(_dashboardNsRef, deviceId, 'dashboard:screenshot-ready', {
      device_id: deviceId,
      image_data: `data:image/jpeg;base64,${imageB64}`,
      timestamp: Date.now(),
    });
  } catch (err) {
    console.error('Screenshot relay error:', err);
  }
  // Screen verification looks at the same frame. Throttled and off-thread inside; never throws.
  try { screenVerify.noteFrame(deviceId, imageB64); } catch (_) { /* verification is best-effort */ }
  previewRefresh.noteFrame(deviceId);
  return true;
}


/*
 * ============================================================================================
 * EVENT APPLIERS — what a player event DOES, callable as (deviceId, data, ctx).
 *
 * Scale-out C2 (docs/scale-out-design.md §6): these used to be the bodies of the socket handlers
 * below, closing over `socket`. A player connected to a REPLICA sends the same events to that
 * replica, which forwards each one as a `player-event` write to this node; the write is applied by
 * calling the very same function the local socket handler calls. One definition per event, and
 * the socket handler is now a guard (authenticated? this device?) plus a call. `ctx` carries what a
 * socket used to: `reply(event, payload)` answers the player (locally: socket.emit; over the mesh:
 * collected and relayed back), `session` holds per-connection state (the once-per-session stranded
 * sweep), `ip` is the client address the player presented, `source` says which door it came in.
 * ============================================================================================
 */
/** When a forwarded event happened (the replica stamps `ts` on receipt); now, for a local socket. */
function eventTimeMs(data, ctx) {
  const ts = data && data.ts;
  if (ctx && ctx.source === 'replica' && typeof ts === 'number' && Number.isFinite(ts) && ts > 0 && ts <= Date.now() + 60_000) return ts;
  return Date.now();
}

/*
 * device:playback-state as relayed to the dashboard, stamped with the authenticated id. content_name
 * (QA hands4-1: the native player names what it shows, and the Screens card reads it) is the one
 * text field a dashboard renders from it, so it is bounded to a short string here; any other type
 * is dropped. The card writes it with textContent.
 */
function playbackStateFor(deviceId, data) {
  const out = { ...(data && typeof data === 'object' ? data : {}), device_id: deviceId };
  if ('content_name' in out) {
    if (typeof out.content_name === 'string' && out.content_name.trim()) out.content_name = out.content_name.trim().slice(0, 200);
    else delete out.content_name;
  }
  return out;
}

const EVENT_APPLIERS = Object.freeze({
  'info'(deviceId, data, ctx) {
    const di = data && data.device_info;
    if (di) { try { applyDeviceInfo(deviceId, di); } catch (e) { /* never crash the socket on a bad info blob */ } }
    // Optional panel state (power / input), for a player that can ask its panel. See lib/screen-verify.
    if (di && di.panel) { try { screenVerify.notePanelReport(deviceId, di.panel); } catch (_) { /* best effort */ } }
  },

  'trigger-status'(deviceId, data, ctx) {
    const { device_id, status } = data || {};
    if (!device_id || !status || device_id !== deviceId) return;
    if (!deviceExists(device_id)) return;
    try {
      db.prepare('UPDATE devices SET trigger_status = ?, trigger_status_at = ? WHERE id = ?')
        .run(JSON.stringify(status).slice(0, 8000), Math.floor(Date.now() / 1000), device_id);
    } catch (e) {
      // A diagnostic that can break a device socket is worse than no diagnostic.
      console.warn(`[trigger] could not store status for ${device_id}: ${e && e.message}`);
    }
  },

  /*
   * The web player's offline-cache report (player index.html reportOfflineCache): how many of its
   * media files would play with the network gone, the bytes, its storage quota and the last error
   * that stopped the cache filling. Numbers and one short error name only, nothing free-form.
   */
  'cache-status'(deviceId, data, ctx) {
    if (!data || (data.device_id && data.device_id !== deviceId)) return;
    if (!deviceExists(deviceId)) return;
    const n = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 && v !== null && v !== '' ? Math.floor(Number(v)) : null);
    const report = {
      wanted: n(data.wanted), ready: n(data.ready), ready_bytes: n(data.ready_bytes),
      partial: n(data.partial), partial_bytes: n(data.partial_bytes), usage: n(data.usage), quota: n(data.quota),
      persisted: typeof data.persisted === 'boolean' ? data.persisted : null,
      error: typeof data.error === 'string' && /^[A-Za-z]{1,40}$/.test(data.error) ? data.error : null,
    };
    try {
      db.prepare('UPDATE devices SET offline_cache = ?, offline_cache_at = ? WHERE id = ?')
        .run(JSON.stringify(report), Math.floor(Date.now() / 1000), deviceId);
    } catch (e) { console.warn(`[cache] could not store the offline-cache report for ${deviceId}: ${e && e.message}`); }
  },

  'heartbeat'(deviceId, data, ctx) {
    const { device_id, telemetry } = data || {};
    // The heartbeat ACK is sent by the socket handler, before authentication (see below).
    if (!device_id || device_id !== deviceId) return;

    heartbeat.updateHeartbeat(device_id);

    // #777: liveness above is recorded on EVERY beat; the DB writes, telemetry row and dashboard push
    // below run at most once per floor per device (lib/heartbeat-floor.js). A 1.9.0 screen beating
    // ~20/s otherwise drove 100+ statements a second and 20 dashboard re-renders a second.
    const floor = heartbeatFloor.admit(device_id);
    if (!floor.pass) {
      if (floor.logStart) {
        const secs = Math.max(1, Math.round(floor.windowMs / 1000));
        console.warn(`[heartbeat] ${device_id} is over the heartbeat floor: ${floor.beats} beats in ${secs}s (~${(floor.beats / secs).toFixed(1)}/s); `
          + `writing at most one per ${floor.floorMs / 1000}s. A player this chatty is usually an old build (update it from /download).`);
      }
      return;
    }

    // A heartbeat is the device asserting it is alive. Online is normally broadcast to the panel
    // only at device:register time (one shot); heartbeats just write the DB. So if the panel
    // missed that single register-time broadcast (its own socket was mid-reconnect, or the emit
    // raced the device's reconnect), the row reads 'online' while the card still shows OFFLINE,
    // until the device's next periodic re-register (up to 5 min on the web/BrightSign player).
    // Re-assert online to the panel on the offline->online transition so a rebooted device flips
    // its card back within one heartbeat instead of waiting for the fallback re-register.
    const prevStatus = db.prepare('SELECT status FROM devices WHERE id = ?').get(device_id);
    db.prepare("UPDATE devices SET status = 'online', last_heartbeat = strftime('%s','now'), updated_at = strftime('%s','now') WHERE id = ?")
      .run(device_id);
    if (prevStatus && prevStatus.status !== 'online') {
      emitToDeviceWorkspace(_dashboardNsRef, device_id, 'dashboard:device-status', { device_id, status: 'online' });
    }

    // A device row can vanish mid-session — deleted by an operator, or replaced by a re-pair —
    // while its socket is still heartbeating. The telemetry insert then fails the foreign key,
    // the safe-socket wrapper reads that throw as a broken handler and disconnects the socket
    // SERVER-side, and socket.io deliberately does not retry that kind of disconnect. The panel
    // goes dark until a human reloads it; that happened to a live screen. A heartbeat for a
    // device that no longer exists is not worth killing a connection over — skip the write and
    // let the register path answer with unpaired, which is what actually helps it recover.
    // Optional panel state (power / input) for screen verification; no column of its own here.
    if (telemetry && telemetry.panel) { try { screenVerify.notePanelReport(device_id, telemetry.panel); } catch (_) { /* best effort */ } }
    if (telemetry && deviceExists(device_id)) {
      // #724: the per-device "mains powered, ignore battery" override forces battery readings to
      // blank for boards that report a fake battery as present. The player's EXTRA_PRESENT check
      // handles honest mains boards; this covers the ones that lie about presence, and does it
      // server-side so it holds for every player version. The "no battery" signal the dashboard and
      // alerts key on is battery_level being null; battery_charging stays 0 in that case because the
      // device_telemetry.battery_charging column is NOT NULL (it has always stored 0 for a
      // batteryless/mains device — every web player sends battery_charging:null and relied on this).
      // Writing null here instead threw a NOT NULL constraint, which the safe-socket wrapper above
      // reads as a broken handler and disconnects the panel over — so keep it 0.
      const battRow = db.prepare('SELECT ignore_battery FROM devices WHERE id = ?').get(device_id);
      const ignoreBatt = !!(battRow && battRow.ignore_battery);
      const battLevel = ignoreBatt ? null : finiteOrNull(telemetry.battery_level);
      const battCharging = (ignoreBatt || telemetry.battery_charging == null)
        ? 0
        : (telemetry.battery_charging ? 1 : 0);
      db.prepare(`
        INSERT INTO device_telemetry (device_id, battery_level, battery_charging, storage_free_mb, storage_total_mb,
          ram_free_mb, ram_total_mb, cpu_usage, wifi_rssi, uptime_seconds, local_ip, local_ip6, temperature_c,
          attached_display, video_mode,
          cache_mb, content_mb, media_storage, media_setting, media_external, media_free_mb, media_total_mb)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        device_id,
        battLevel,
        battCharging,
        // Device-supplied, headed for number columns the dashboard prints. SQLite keeps a string in
        // a number column as text, so only a finite number is stored; anything else is "no reading".
        finiteOrNull(telemetry.storage_free_mb),
        finiteOrNull(telemetry.storage_total_mb),
        finiteOrNull(telemetry.ram_free_mb),
        finiteOrNull(telemetry.ram_total_mb),
        // Rounded to one decimal at the source (Phase −1). It was stored at full float
        // precision — 34.700234234333, 87,297 distinct values across 248k rows — and no
        // surface has ever shown more than a whole percent. Free bandwidth on every mesh
        // hop, and a smaller index, for a digit nobody can read.
        typeof telemetry.cpu_usage === 'number' && Number.isFinite(telemetry.cpu_usage)
          ? Math.round(telemetry.cpu_usage * 10) / 10 : null,
        finiteOrNull(telemetry.wifi_rssi),
        finiteOrNull(telemetry.uptime_seconds),
        // Device-supplied text headed for a column the dashboard renders: trim and cap it.
        // 45 chars is the longest legitimate value (a full IPv6 address).
        typeof telemetry.local_ip === 'string' ? telemetry.local_ip.trim().slice(0, 45) || null : null,
        // Same treatment for the v6 address. 45 is still the cap: it is the longest legitimate
        // IPv6 text form (an IPv4-mapped one, `::ffff:255.255.255.255`).
        typeof telemetry.local_ip6 === 'string' ? telemetry.local_ip6.trim().slice(0, 45) || null : null,
        // ⚠️ BRIGHTSIGN-ONLY, which is exactly why it LOOKS unused. The Phase −1 audit
        // measured this at 0 of 248,314 rows and nearly concluded it was dead — but
        // production has no BrightSign players at all, so the zero measured the FLEET,
        // not the field. It comes from deviceInfo.getTemperature() in st-bridge.js.
        typeof telemetry.temperature_c === 'number' && Number.isFinite(telemetry.temperature_c)
          ? telemetry.temperature_c : null,
        // Only a finite number is a reading. A panel with no sensor sends nothing, and NaN or
        // Infinity from a flaky one must land as "no reading" rather than poisoning the column.
        // Free text from the panel's EDID and the mode the output is driving. Trimmed and
        // bounded like the address fields above: this is a string the DISPLAY chose, not one
        // we control, and a monitor with a silly name must not be able to grow the row.
        typeof telemetry.attached_display === 'string' ? telemetry.attached_display.trim().slice(0, 64) || null : null,
        typeof telemetry.video_mode === 'string' ? telemetry.video_mode.trim().slice(0, 32) || null : null,
        // Media storage (android MediaStorage.kt). Sizes: a finite, non-negative number or nothing.
        // The two words are an enum, so anything else the device sends is "not reported".
        mbOrNull(telemetry.cache_mb),
        mbOrNull(telemetry.content_mb),
        MEDIA_PLACES.has(telemetry.media_storage) ? telemetry.media_storage : null,
        MEDIA_PLACES.has(telemetry.media_storage_setting) ? telemetry.media_storage_setting : null,
        typeof telemetry.media_external_available === 'boolean' ? (telemetry.media_external_available ? 1 : 0) : null,
        mbOrNull(telemetry.media_free_mb),
        mbOrNull(telemetry.media_total_mb)
      );
      pruneTelemetry(device_id);

      // #74/#75: capture the player's reported clock (OS IANA zone + its UTC time)
      // for effective-timezone resolution and the dashboard clock-skew indicator.
      if (telemetry.timezone || telemetry.device_utc != null) {
        db.prepare("UPDATE devices SET reported_timezone = COALESCE(?, reported_timezone), reported_utc = ?, reported_at = strftime('%s','now') WHERE id = ?")
          .run(reportedZone(telemetry.timezone), telemetry.device_utc ?? null, device_id);
      }

      emitToDeviceWorkspace(_dashboardNsRef, device_id, 'dashboard:device-status', {
        device_id,
        status: 'online',
        liveness: heartbeat.livenessFor(device_id), // FIX 2: server-derived 3-state (healthy/degraded/offline)
        telemetry
      });
    }
  },

  'screenshot'(deviceId, data, ctx) {
    const { device_id, image_b64 } = data;
    if (!device_id || device_id !== deviceId || !image_b64) return;
    ingestScreenshot(device_id, image_b64);
  },

  /*
   * The answer to an http_request. Relayed to the dashboards of THIS device's workspace and
   * nowhere else — the snippet is a response body from inside the customer's private network, and
   * it is not ours to broadcast more widely than the screen that fetched it.
   *
   * ⚠️ Re-truncated here rather than trusting the panel's cap. The player limits its read to
   * 64 KiB, but that is the player being well-behaved; this server must not relay whatever arrives
   * on the strength of it, because the device socket is reachable by anything holding a device
   * token. Two caps, and the one that matters is the one on the receiving side.
   */
  'http-result'(deviceId, data, ctx) {
    const { device_id, id, ok, status, snippet, truncated, duration_ms, error } = data || {};
    data = data || {};
    if (!device_id || device_id !== deviceId) return;
    // Only to the people who could have sent the request (http_request is admin-only, as shell is):
    // the body comes from inside the customer's network, and a viewer of the workspace is not them.
    emitToShellUsers(_dashboardNsRef, device_id, 'dashboard:http-result', {
      device_id,
      id: String(id || '').slice(0, 64),
      ok: !!ok,
      status: Number.isFinite(Number(status)) ? Number(status) : 0,
      snippet: String(snippet == null ? '' : snippet).slice(0, 64 * 1024),
      truncated: !!truncated,
      duration_ms: Number.isFinite(Number(duration_ms)) ? Number(duration_ms) : null,
      error: error == null ? null : String(error).slice(0, 500),
      /*
       * Present when the result came from a SAVED endpoint rather than a one-off request, so the
       * dashboard can show "PLC state — last read 30s ago" against the right row. Bounded like
       * everything else here: the device socket is reachable by anything holding a device token.
       */
      endpoint_id: data.endpoint_id ? String(data.endpoint_id).slice(0, 64) : null,
      endpoint_name: data.endpoint_name ? String(data.endpoint_name).slice(0, 80) : null,
      reason: data.reason ? String(data.reason).slice(0, 32) : null,
    });
  },

  'shell-result'(deviceId, data, ctx) {
    const { device_id, cmd, output, exit } = data || {};
    if (!device_id || device_id !== deviceId) return;
    emitToShellUsers(_dashboardNsRef, device_id, 'dashboard:shell-result', {
      device_id, cmd: String(cmd || '').slice(0, 500), output: String(output || '').slice(0, 8000), exit,
    });
  },

  'content-ack'(deviceId, data, ctx) {
    const { device_id, content_id, status } = data;
    if (device_id !== deviceId) return;
    // #142 dedup + #143 per-device rate budget + global critical-lag valve, in one
    // control. Anything but 'pass' is dropped BEFORE the log+emit (that per-ack work
    // is the cost we shed). Drops are SILENT except a single line per device per
    // window when rate-shedding STARTS (re-logging per drop would recreate the
    // flood). The valve's open/close is logged once at the band edge in loop-lag.
    const verdict = contentAckLimiter.check(device_id, content_id, status, loopLag.getBand());
    if (verdict.action !== 'pass') {
      if (verdict.action === 'shed-rate' && verdict.logStart) {
        console.warn(`[content-ack] shedding device ${device_id}: ${verdict.observed}/${verdict.budget} per ${config.contentAckRateWindowMs}ms — flood control engaged`);
      }
      return;
    }
    console.log(`Device ${device_id} content ${content_id}: ${status}`);
    emitToDeviceWorkspace(_dashboardNsRef, device_id, 'dashboard:content-ack', { device_id, content_id, status });
  },

  'playback-state'(deviceId, data, ctx) {
    // deviceId is the authenticated device for this socket; use it for the workspace
    // lookup since data may not carry device_id consistently — and STAMP it over whatever the
    // payload claims before relaying. This was the only relay forwarding the client's object
    // verbatim, so a device could report progress attributed to a different screen in the same
    // workspace and the dashboard would believe it. Every other relay here stamps the
    // authenticated id; this one now matches.
    emitToDeviceWorkspace(_dashboardNsRef, deviceId, 'dashboard:playback-state', playbackStateFor(deviceId, data));
  },

  'log'(deviceId, data, ctx) {
    const message = typeof data?.message === 'string' ? data.message.slice(0, 2000) : '';
    if (!message) return;
    // #1167: "Force update: X not installed ... signed by a different key" from any 3.x player.
    const tag = typeof data?.tag === 'string' ? data.tag.slice(0, 64) : '';
    const failure = require('../lib/apk-ota-failure').failureFromLog(tag, message);
    if (failure) noteOtaFailure(deviceId, failure);
    emitToShellUsers(_dashboardNsRef, deviceId, 'dashboard:device-log', {
      device_id: deviceId,
      tag: typeof data?.tag === 'string' ? data.tag.slice(0, 64) : '',
      level: typeof data?.level === 'string' ? data.level.slice(0, 8) : 'd',
      message,
      ts: Date.now(),
    });
  },

  /*
   * Device health (lib/device-health.js): pending OS updates, reboot needed, power flags and the
   * last OS upgrade, from a player that manages its OS (system.os_update). Sanitised to a fixed,
   * bounded shape before it is stored: nothing from the device socket reaches the row unchecked.
   */
  'os-health'(deviceId, data, ctx) {
    const { device_id, health } = data || {};
    if (!device_id || device_id !== deviceId || !deviceExists(deviceId)) return;
    const clean = require('../lib/device-health').sanitizeHealth(health);
    if (!clean) return;
    db.prepare("UPDATE devices SET os_health = ?, os_health_at = strftime('%s','now') WHERE id = ?")
      .run(JSON.stringify(clean), deviceId);
    emitToDeviceWorkspace(_dashboardNsRef, deviceId, 'dashboard:device-health', { device_id: deviceId, os_health: clean });
  },

  'ota-status'(deviceId, data, ctx) {
    const { device_id, ota_status, ota_target_version, ota_attempts } = data || {};
    // Unknown / forged / mismatched id -> no-op. WHERE id = ? also makes an unregistered id a
    // 0-row update (never throws), so a stray event can't error the socket.
    if (!device_id || device_id !== deviceId) return;
    db.prepare("UPDATE devices SET ota_status = ?, ota_target_version = ?, ota_attempts = ?, ota_updated_at = strftime('%s','now') WHERE id = ?")
      .run(ota_status ?? 'none', ota_target_version ?? null, ota_attempts ?? 0, device_id);
    // #1167: a player that reports install failures says so here (absent = an older player: keep).
    const failure = require('../lib/apk-ota-failure').failureFromStatus(data);
    if (failure !== undefined) noteOtaFailure(deviceId, failure);
  },

  /*
   * #720: what the player did with each network of its managed Wi-Fi list (applied / suggested /
   * deferred / failed / unsupported, plus a short reason code). A report like any other, so a
   * replica may relay it; lib/device-wifi.js applyResult() only touches rows of THIS device and
   * keeps nothing outside its vocabulary. There is never a password in it.
   */
  'wifi-result'(deviceId, data, ctx) {
    if (data && data.device_id && data.device_id !== deviceId) return;
    try { require('../lib/device-wifi').applyResult(deviceId, data); } catch (e) { console.warn(`[wifi] result from ${deviceId}: ${e.message}`); }
    emitToDeviceWorkspace(_dashboardNsRef, deviceId, 'dashboard:wifi-result', { device_id: deviceId });
  },
  /*
   * The screen unpaired ITSELF — an operator pressed Esc at the panel and entered the settings PIN.
   *
   * ⚠️ The PIN is checked ON THE PLAYER, not here, and that is a deliberate limit rather than an
   * oversight: the player has to work with the WAN down, which is when someone is most likely to be
   * standing in front of a broken screen. So this event is authenticated by the DEVICE TOKEN (it
   * arrives through dispatch(), which requires it and refuses a mismatched device_id) and nothing
   * more. What that buys an attacker who already holds a device token is the ability to unpair the
   * screen they already control — not another one, and not anything they could not do by simply
   * refusing to play. It is not a privilege escalation; it is the screen resigning.
   *
   * ⚠️ THE ROW SURVIVES. Assignments, play history and telemetry hang off it, and a screen that
   * vanished because somebody pressed a key would be a far worse outcome than one left needing
   * attention. It goes back to unpaired and keeps its workspace, so it stays visible on the fleet
   * page for the operator to re-pair or delete instead of disappearing from it.
   */
  'self-unpair'(deviceId, data, ctx) {
    const { device_id } = data || {};
    if (device_id && device_id !== deviceId) return;                 // forged/mismatched -> no-op
    if (!deviceExists(deviceId)) return;
    try {
      /*
       * ⚠️ device_token is CLEARED, not kept. The only holder just threw its copy away on purpose,
       * so anything still presenting it is a stale copy — a backup, a cloned profile, a browser
       * history entry. validateDeviceToken() already returns false for a NULL stored token, so such
       * a caller falls through and is provisioned a new display, which is the right answer.
       *
       * workspace_id is deliberately NOT cleared: see the header. user_id is what "paired" means.
       */
      db.prepare(`UPDATE devices
                     SET user_id = NULL, device_token = NULL, pairing_code = NULL,
                         status = 'offline', last_heartbeat = NULL,
                         offline_reason = 'unpaired', offline_reason_at = strftime('%s','now'),
                         offline_detail = 'unpaired at the screen',
                         updated_at = strftime('%s','now')
                   WHERE id = ?`).run(deviceId);
      /*
       * ⚠️ AND THE FINGERPRINT ROWS GO. Without this the mapping still points here, so #150's
       * settings restore would hand this row's configuration to whatever registers next from the
       * same browser — a screen the operator believes is new, silently wearing the old one's
       * settings. (The per-install fingerprint itself changes anyway, because the player deletes
       * st_install_id; this closes the hardware-hint half and the stale mapping.)
       */
      db.prepare('DELETE FROM device_fingerprints WHERE device_id = ?').run(deviceId);
      console.warn(`[unpair] ${deviceId} unpaired itself at the screen (PIN entered on the player)`);
      emitToDeviceWorkspace(_dashboardNsRef, deviceId, 'dashboard:device-status', {
        device_id: deviceId, status: 'offline', offline_reason: 'unpaired',
      });
    } catch (e) {
      console.warn(`[unpair] ${deviceId}: ${e && e.message}`);
      return;                                                        // no ack: the player says so on screen
    }
    // ⚠️ Acked so the player can tell an operator what actually happened. It wipes either way — the
    // local wipe is what they asked for — but "unpaired" and "unpaired locally, the server never
    // heard" are different situations and only one of them needs a visit to the dashboard.
    try { ctx.reply('device:self-unpair-ok', { device_id: deviceId }); } catch (e) { /* best effort */ }
  },

  'exit'(deviceId, data, ctx) {
    const { device_id, reason, detail } = data || {};
    if (device_id && device_id !== deviceId) return;                 // forged/mismatched -> no-op
    const e = liveness.sanitizeExitReason(reason, detail);                  // unknown -> null -> falls to 'silent'
    if (!e) return;
    db.prepare("UPDATE devices SET offline_reason = ?, offline_reason_at = strftime('%s','now'), offline_detail = ? WHERE id = ?")
      .run(e.reason, e.detail, deviceId);
  },

  'event'(deviceId, data, ctx) {
    const { device_id, type, reason, detail } = data || {};
    if (device_id && device_id !== deviceId) return;          // forged/mismatched -> no-op
    if (!incidentClassify.isAllowedEventType(type)) return;          // unknown type -> ignore
    try {
      db.prepare("INSERT INTO device_events (device_id, type, reason, detail) VALUES (?, ?, ?, ?)")
        .run(deviceId, type, reason ? String(reason).slice(0, 64) : null, detail ? String(detail).slice(0, 500) : null);
    } catch (_) { /* incident feed is best-effort; never crash the socket */ }
    // display_on / display_off is the panel power signal screen verification uses where nothing better is reported.
    try { screenVerify.noteDisplayEvent(deviceId, type, reason ? String(reason).slice(0, 64) : null); } catch (_) { /* best effort */ }
  },

  /*
   * #473 v2: visitor sessions on interactive web pages, batched and queued on the player (it keeps
   * a record until this ack names it, so sessions while offline still arrive). Every well-formed id
   * in the batch is acked — stored, already stored, or refused as malformed — because a record the
   * server will never accept must not sit at the head of the player's queue for ever.
   *
   * ⚠️ widget_id is kept only when that widget belongs to the device's workspace (or is a shared
   * template). Otherwise a player could attribute its sessions to another tenant's widget id.
   */
  'kiosk-sessions'(deviceId, data, ctx) {
    const list = Array.isArray(data && data.sessions) ? data.sessions.slice(0, 100) : [];
    if (!list.length) return;
    const ws = (_deviceWorkspace.get(deviceId) || {}).workspace_id || null;
    const nowS = Math.floor(Date.now() / 1000);
    const ids = [];
    let written = 0;
    for (const r of list) {
      const id = r && typeof r.id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(r.id) ? r.id : null;
      if (!id) continue;
      ids.push(id);
      const started = Number(r.started_at);
      if (!Number.isFinite(started) || started < nowS - 400 * 86400 || started > nowS + 86400) continue;
      const dur = Math.min(86400, Math.max(1, Math.floor(Number(r.duration_sec) || 1)));
      const reason = KIOSK_END_REASONS.has(r.end_reason) ? r.end_reason : 'interrupted';
      const pages = Math.min(10000, Math.max(1, Math.floor(Number(r.pages) || 1)));
      let wid = typeof r.widget_id === 'string' ? r.widget_id.slice(0, 64) : null;
      if (wid) {
        const w = _widgetWorkspace.get(wid);
        if (!w || (w.workspace_id && w.workspace_id !== ws)) wid = null;
      }
      try { written += _insertKioskSession.run(deviceId, ws, wid, id, Math.floor(started), dur, reason, pages).changes; } catch (_) { /* best effort */ }
    }
    try { ctx.reply('device:kiosk-sessions-ack', { ids, written }); } catch (_) { /* best effort */ }
  },

  /*
   * Audience counts (lib/audience.js): per-minute INTEGERS from the player's on-device detector,
   * queued on the player until this ack names them. Validated strictly and kept only while the org
   * has counting on for this screen — the device cannot turn it on by sending.
   */
  'audience'(deviceId, data, ctx) {
    let out = { ids: [], written: 0 };
    try { const r = require('../lib/audience').ingest(deviceId, data); out = { ids: r.ids, written: r.written }; }
    catch (e) { console.warn(`[audience] ingest from ${deviceId} failed: ${e.message}`); }
    try { ctx.reply('device:audience-ack', out); } catch (_) { /* best effort */ }
  },

  'connectivity-report'(deviceId, data, ctx) {
    const { device_id } = data || {};
    if (device_id && device_id !== deviceId) return;          // forged/mismatched -> no-op
    // (deviceId is the authenticated device)
    try {
      // lib/reconnect-incidents.js: a brief gap, or one caused by OUR restart/maintenance, is kept
      // quietly as a 'reconnect' row, not reported as the site's "network problem".
      const nowMs = eventTimeMs(data, ctx);
      const d = reconnectIncidents.decide(data, { nowMs, bootMs: heartbeat._BACKLOG.bootAt, burst: reconnectBursts });
      // Ensure any buffered offline transition for this device is on disk before we
      // reach back to annotate it (the writer coalesces on a ~1s interval otherwise).
      statusLogWriter.flushNow();
      // Upgrade the most-recent offline row (server guess) to the device's ground truth.
      db.prepare(`UPDATE device_status_log SET reason = ?, detail = ?
        WHERE id = (
          SELECT id FROM device_status_log
          WHERE device_id = ? AND status IN ('offline','offline_timeout')
            AND timestamp > strftime('%s','now') - 900
          ORDER BY timestamp DESC, id DESC LIMIT 1)`).run(d.reason, d.detail, deviceId);
      db.prepare("INSERT INTO device_events (device_id, type, reason, detail) VALUES (?, ?, ?, ?)")
        .run(deviceId, d.type, d.reason, d.detail);
      // Short drops that keep coming back raise ONE "unstable connection" incident per window.
      if (d.quiet && d.reason === 'brief_reconnect') {
        const since = Math.floor(nowMs / 1000) - reconnectIncidents.UNSTABLE_WINDOW_S;
        const briefs = db.prepare("SELECT timestamp, detail FROM device_events WHERE device_id = ? AND type = 'reconnect' AND reason = 'brief_reconnect' AND timestamp >= ?").all(deviceId, since);
        const flagged = !!db.prepare("SELECT 1 FROM device_events WHERE device_id = ? AND type = 'network' AND reason = 'unstable' AND timestamp >= ? LIMIT 1").get(deviceId, since);
        const u = reconnectIncidents.unstable(briefs.map((b) => b.timestamp), briefs.map((b) => reconnectIncidents.gapFromDetail(b.detail)), flagged);
        if (u) db.prepare("INSERT INTO device_events (device_id, type, reason, detail) VALUES (?, ?, ?, ?)").run(deviceId, u.type, u.reason, u.detail);
      }
    } catch (_) { /* offline-cause annotation is best-effort; never crash the socket */ }
  },

  'play-event'(deviceId, data, ctx) {
    const { device_id, event, content_id, widget_id, content_name, zone_id, completed, duration_sec } = data;
    if (device_id !== deviceId) return;
    /*
     * The reserved paused page a suspended screen plays (lib/paused-card.js) is not a play: no row,
     * so it never reaches reports, billing, audience or analytics. Older players name a widget in
     * content_id, so both are checked. Its play_end then finds no open row and closes nothing.
     */
    const pausedCard = require('../lib/paused-card');
    if (pausedCard.isPausedCardId(widget_id) || pausedCard.isPausedCardId(content_id)) return;
    /*
     * What covers the screen (lib/play-overlay): a trigger overlay's item. Its own rows, its own
     * throttle, its own remembered row; never the playlist's now-playing or progress bar.
     */
    const overlay = (event === 'play_start' || event === 'play_end') ? playOverlay.overlayType(data) : null;
    try {
      if (overlay && event === 'play_start') {
        const atMs = eventTimeMs(data, ctx) - playOverlay.agoMs(data);
        if (!overlayThrottle.take(device_id, overlay, data, atMs)) return;
        const cid = content_id && contentExists.get(content_id) ? content_id : null;
        const f = playOverlay.overlayFields(data);
        const name = playOverlay.cleanText(content_name) || (overlay === 'trigger' ? 'Trigger' : 'Cover');
        const startSec = Math.floor(atMs / 1000);
        _closeEarlierOverlayPlays.run(startSec, startSec, device_id, overlay, startSec);
        const info = _insertOverlayPlay.run(device_id, cid, name, startSec, overlay,
          f.overlay_id, f.overlay_name, device_id);
        openOverlayRow.set(device_id, { rowid: info.lastInsertRowid, type: overlay });
      } else if (overlay && event === 'play_end') {
        const endSec = Math.floor((eventTimeMs(data, ctx) - playOverlay.agoMs(data)) / 1000);
        const e = openOverlayRow.get(device_id);
        openOverlayRow.delete(device_id);
        const done = completed ? 1 : 0;
        const n = e && e.type === overlay ? _closeOverlayPlayById.run(endSec, endSec, done, e.rowid, overlay).changes : 0;
        if (!n) _closeOverlayPlay.run(endSec, endSec, done, device_id, overlay);
      } else if (event === 'play_start') {
        // View-only viewers join the screen where it is (lib/now-playing.js). Before the throttle:
        // a viewer needs every start, proof-of-play does not.
        nowPlaying.noteStart(device_id, { content_id, widget_id, zone_id }, eventTimeMs(data, ctx));
        try { screenVerify.notePlayStart(device_id, { content_id, widget_id, zone_id }, eventTimeMs(data, ctx)); } catch (_) { /* best effort */ }
        // Throttle proof-of-play inserts per item and zone so a runaway player
        // (0-second items) can't flood play_logs. Skipped cycles simply
        // don't create a row; the dashboard progress event below still fires.
        // When the event happened: the replica's receipt time for a forwarded play (it may have
        // waited in an outbox), this node's clock for a local socket. The throttle compares
        // event times, so a drained backlog is a sequence of real plays, not one runaway second.
        const nowMs = eventTimeMs(data, ctx);
        const throttleToken = playThrottle.take(device_id, zone_id || null, data, nowMs);
        if (throttleToken) {
          // Resolve the reported id against what actually exists rather than handing it
          // straight to a foreign key. content_id references content(id) and widget_id
          // references widgets(id); a stale id from a cached playlist made the INSERT
          // throw and the whole row was lost. Widgets were never attributed at all —
          // widget_id was simply never written. Write whichever column the id belongs
          // in; an id matching neither degrades to NULL references, so content_name
          // still records WHAT played instead of the event vanishing.
          // Prefer an EXPLICIT widget_id. A widget playlist item has no content_id at all, so
          // sniffing content_id could never attribute it — those plays were recorded with both
          // columns null, and Reports read empty for any screen showing a widget. Older players
          // send only content_id (sometimes carrying a widget id), so the sniff stays as their
          // fallback.
          const explicitWidget = widget_id && widgetExists.get(widget_id) ? widget_id : null;
          const isContent = (!explicitWidget && content_id) ? !!contentExists.get(content_id) : false;
          const isWidget = (!explicitWidget && !isContent && content_id) ? !!widgetExists.get(content_id) : false;
          const wid = explicitWidget || (isWidget ? content_id : null);
          const cid = isContent ? content_id : null;
          // device_id is bound TWICE: once as the column, once for the workspace snapshot subquery.
          // (better-sqlite3 refuses positional .run() against ?1-style placeholders, so the
          // parameter cannot simply be reused by number.)
          const info = _insertPlay.run(device_id, cid, wid, zone_id || null, content_name || 'Unknown', Math.floor(nowMs / 1000), device_id);
          // 3.0 campaigns: which layout this zone item played in (sent only by campaign players).
          if (data.layout_id && typeof data.layout_id === 'string') {
            try { if (_layoutForPlay.get(data.layout_id, device_id)) db.prepare('UPDATE play_logs SET layout_id = ? WHERE rowid = ?').run(data.layout_id, info.lastInsertRowid); } catch (_) { /* pre-migration */ }
          }
          /*
           * ⚠️ #307: REMEMBER THE ROW WE JUST OPENED.
           *
           * Closing it used to mean SEARCHING for it — the device's most recent row with
           * ended_at IS NULL matching this content or widget. That is a query over the device's
           * whole play history to find something this line created seconds earlier, and on prod
           * one device has 377,132 rows: measured at 153ms, every advance, on the event loop.
           *
           * An index makes that search cheap. Not searching at all makes it free, and stays free
           * however much history accumulates — which matters because history only grows.
           */
          rememberOpenPlay(device_id, cid, wid, info.lastInsertRowid, zone_id || null);
          playLogAtBeforeOpen.set(device_id, throttleToken);
        }
        /*
         * #299: a new play beginning is the evidence that closes whatever the last outage or
         * reboot left open — the row before this one, in this zone, ran until now. Normally
         * play_end has already closed it and this is a no-op; it only bites when that end was
         * lost, which is exactly the case nothing repaired before.
         *
         * ⚠️ ONCE PER CONNECTION, NOT ONCE PER PLAY — and the difference is the single most
         * expensive thing this server was doing.
         *
         * The repair is a correlated self-join of play_logs against play_logs plus a join to
         * content, grouped per row, across the device's whole history. Measured against a copy of
         * a real fleet database (3.1M rows, 2.7M of them on the busiest device): **362ms**, and
         * **355ms when there was nothing to close** — the cost is paid in full whether or not it
         * finds anything. At roughly one play per second across a 78-panel site that is a ~150ms
         * synchronous block about once a second, for ever, which is exactly the "p50 at the
         * measurement floor with a single fat outlier per window" signature the customer's
         * profile showed: 27.1% of sixty seconds of wall time inside this one call.
         *
         * A lost play_end happens when a session ends abruptly — a reboot, a network drop, a
         * crash. The evidence for it is therefore the FIRST play of a NEW connection, not the
         * four hundredth play of a healthy one: inside a live session every end arrives normally
         * and there is nothing to repair. So the sweep is armed per socket and disarmed after it
         * runs, which keeps the repair exactly where it was designed to help and removes it from
         * the steady state entirely.
         *
         * The deeper leak this cannot reach — rows open so long no later play can bound them —
         * was never this call's job and is still handled by the boot sweep in services/heartbeat.
         */
        if (!ctx.session.strandedSweepDone) {
          ctx.session.strandedSweepDone = true;
          try { closeStrandedPlays(db, device_id); } catch (e) { /* never block a live play */ }
        }

        // Forward to dashboard so it can render a per-device progress bar.
        // Server-side timestamp avoids clock-skew between player and dashboard.
        emitToDeviceWorkspace(_dashboardNsRef, device_id, 'dashboard:playback-progress', {
          device_id,
          content_id: content_id || null,
          content_name: content_name || null,
          duration_sec: typeof duration_sec === 'number' && duration_sec > 0 ? duration_sec : null,
          started_at: Date.now(),
        });
      } else if (event === 'layout_start') {
        /*
         * 3.0 campaigns: a whole layout went on screen for a campaign step. Its own row (trigger_type
         * 'layout', named after the layout), throttled like play_start but on its own clock, so a
         * layout switch and the first zone item starting in the same second both count.
         */
        const nowMs = eventTimeMs(data, ctx);
        if (nowMs - (lastLayoutLogAt.get(device_id) || 0) >= PLAY_LOG_MIN_GAP_MS && typeof data.layout_id === 'string') {
          const l = _layoutForPlay.get(data.layout_id, device_id);
          if (l) {
            lastLayoutLogAt.set(device_id, nowMs);
            try { _insertLayoutPlay.run(device_id, l.name || 'Layout', Math.floor(nowMs / 1000), device_id, l.id); } catch (_) { /* pre-migration */ }
          }
        }
      } else if (event === 'layout_end') {
        // The campaign step left the screen (QA pass 6 fresh6-3): its layout row gets its duration.
        if (typeof data.layout_id === 'string' && data.layout_id) {
          const endSec = Math.floor(eventTimeMs(data, ctx) / 1000);
          try { _closeLayoutPlay.run(endSec, endSec, device_id, data.layout_id); } catch (_) { /* pre-migration */ }
        }
      } else if (event === 'play_offline') {
        /*
         * #299 BACKFILL. A player that kept playing while the socket was down replays what it
         * recorded, as COMPLETE rows carrying their real times.
         *
         * ⚠️ COMPLETE ROWS, NOT REPLAYED start/end PAIRS. play_end closes "the most recent open
         * row for this device+content", so a backlog replayed alongside live playback could
         * close the wrong one — the live row that happens to be open right now. Inserting a
         * closed row in one shot removes that race instead of trying to sequence around it.
         *
         * ⚠️ AND IT DELIBERATELY BYPASSES playThrottle. That throttle bounds a runaway LIVE
         * player (one row per item per 2s); applied here it would silently decimate a flush
         * to roughly one surviving row per 2s of real flush time — the very loss the backfill
         * exists to prevent. boundBatch caps the payload instead.
         */
        const nowSec = Math.floor(Date.now() / 1000);
        const plays = boundBatch(data.plays);
        /*
         * The reply names what it settles (#1252 follow-up): `batch_id` echoed, and `ids`, every
         * client_event_id of this batch that reached a final outcome (stored, already stored, or
         * refused for good). A player removes exactly those, so a lost reply or a late reply to an
         * earlier batch cannot cost a play the server never stored. Older players ignore both and
         * read the counts, which are unchanged.
         */
        const batchId = typeof data.batch_id === 'string' && data.batch_id.length <= 100 ? data.batch_id : undefined;
        const idOf = (raw) => (raw && typeof raw.client_event_id === 'string' && raw.client_event_id ? raw.client_event_id : null);
        /*
         * ⚠️ AN UNPAIRED DEVICE (no workspace) RECORDS NOTHING (QA pass 7 devices-p7-5). A TV that
         * was reset, or pointed at another server, could still hold the backlog of its OLD pairing
         * and replayed it on its first registration here, before a code was even entered: rows with
         * workspace_id null, timed before this device existed, that showed in the screen's play list
         * and not in the Reports summary. Those plays belong to another identity, so they are acked
         * (the player drops them) and never written.
         */
        const owner = db.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(device_id);
        if (!owner || !owner.workspace_id) {
          const dropped = { received: plays.length, written: 0, rejected: plays.length, unpaired: true, ids: plays.map(idOf).filter(Boolean) };
          if (batchId !== undefined) dropped.batch_id = batchId;
          ctx.reply('device:play-offline-ack', dropped);
          if (plays.length) console.log(`[play] backfill from ${device_id} dropped: ${plays.length} plays from a device with no workspace`);
          return;
        }
        let written = 0;
        let rejected = 0;
        let earliest = null;   // QA devices-p9-3: how far back this flush's evidence reaches
        const settled = [];
        let retry = false;
        for (const raw of plays) {
          const id = idOf(raw);
          const p = normalizeBackfillPlay(raw, nowSec);
          if (!p) { rejected++; if (id) settled.push(id); continue; }
          if (earliest === null || p.started_at < earliest) earliest = p.started_at;
          // The paused page played offline is not a play either (see the top of this handler).
          if (pausedCard.isPausedCardId(p.widget_id) || pausedCard.isPausedCardId(p.content_id)) { if (id) settled.push(id); continue; }

          /*
           * INSERT OR IGNORE against the unique client_event_id: a player that flushes, dies
           * before it sees the ack, and flushes again on its next boot must not double-count.
           * An event with no id still stores (the column is nullable, the index partial) — an
           * older player replaying is better than no row at all.
           *
           * ⚠️ A FAILED WRITE STOPS THE BATCH AND IS NOT SETTLED. A busy or full database is
           * transient: the reply names what did land and says `retry`, and the player sends the
           * rest again. Before, the exception skipped the reply entirely and the player dropped the
           * whole batch 4 s later anyway. normalizeBackfillPlay hands only strings and numbers to
           * the statement, so a malformed entry is refused above rather than failing here for ever.
           */
          try {
            const wid = p.widget_id && widgetExists.get(p.widget_id) ? p.widget_id : null;
            const isContent = (!wid && p.content_id) ? !!contentExists.get(p.content_id) : false;
            const isWidget = (!wid && !isContent && p.content_id) ? !!widgetExists.get(p.content_id) : false;
            const cols = [
              device_id,
              isContent ? p.content_id : null,
              wid || (isWidget ? p.content_id : null),
              p.zone_id,
              p.content_name,
              p.started_at,
              p.ended_at,
              p.duration_sec,
              p.completed,
            ];
            // An overlay play (a trigger's item, a cover) keeps its type and its trigger or cover.
            const ov = playOverlay.overlayType(raw);
            const of = ov ? playOverlay.overlayFields(raw) : null;
            const info = ov
              ? _insertBackfillOverlayPlay.run(...cols, ov, of.overlay_id, of.overlay_name, p.client_event_id, device_id)
              : _insertBackfillPlay.run(...cols, p.client_event_id, device_id);   // device_id again: the workspace snapshot
            written += info.changes;
          } catch (e) {
            retry = true;
            console.error(`[play] backfill from ${device_id} stopped after ${settled.length} of ${plays.length}: ${e && e.message} (sent again: by the player, or through a replica by its outbox)`);
            break;
          }
          if (id) settled.push(id);
        }
        /*
         * ⚠️ NOW CLOSE WHAT THE OUTAGE STRANDED. The play that was in flight when the link
         * dropped had its play_start recorded live and its play_end lost, so it sat open with no
         * duration — one per outage, and the backfill alone does not touch it. The plays just
         * inserted are the evidence that closes it: the device advancing proves the previous item
         * ran until the next one started.
         */
        let closed = 0;
        try { closed = closeStrandedPlays(db, device_id); } catch (e) { /* never lose the ack */ }
        /*
         * QA devices-p9-3: and what the maintenance sweep already closed at its ceiling while the
         * player was still away (it came back after clip length + 60 s). The same evidence shortens
         * that row to the next play's start; lib/play-backfill.js correctSweptPlays has the bounds.
         */
        let corrected = 0;
        if (earliest !== null) { try { corrected = correctSweptPlays(db, device_id, earliest); } catch (e) { /* never lose the ack */ } }

        /*
         * Acked so the player can drop exactly what landed. It keeps its queue until this
         * arrives — a flush that vanished into a dead socket would otherwise be the same data
         * loss by a different route.
         */
        const ack = { received: plays.length, written, rejected, ids: settled };
        if (batchId !== undefined) ack.batch_id = batchId;
        if (retry) ack.retry = true;
        ctx.reply('device:play-offline-ack', ack);
        if (plays.length) {
          console.log(`[play] backfill from ${device_id}: ${plays.length} received, ${written} written, ${rejected} rejected, ${closed} stranded closed${corrected ? `, ${corrected} swept corrected` : ''}${retry ? ', stopped early (retry)' : ''}`);
        }
      } else if (event === 'play_end') {
        // A widget play is closed by its widget id. Binding content_id to BOTH columns meant a
        // widget row could never match itself, so it was never closed and never gained a
        // duration — the other half of what made widget reporting useless.
        // (Any comment must stay OUT of the template literal below; inside it, it becomes SQL.)
        /*
         * ⚠️ #307: PREPARED ONCE, at module load. This ran on every play advance for every device
         * and recompiled the statement each time — paid on the hot path, for nothing. The
         * statement text is unchanged; see idx_play_logs_open in db/database.js for the index
         * that made the query itself stop costing 153ms.
         */
        /*
         * ⚠️ #307: the remembered rowid first — a primary-key update, no search, no sort.
         * The search remains as the fallback, and it is not vestigial: it is what closes a play
         * this process did not open (a restart mid-play, a play replayed by the #299 offline
         * backfill, a second server behind the same database).
         */
        /*
         * #649: the item asked to be skipped (a bundle's screentinker:skip), so the row it opened is
         * retracted rather than closed. An older server ignores `skipped` and closes the row with
         * completed=0, which is why the player also sends completed:false.
         */
        if (data.skipped === true) { retractSkippedPlay(device_id, data, Math.floor(eventTimeMs(data, ctx) / 1000)); return; }
        // A zone's end (QA fresh-4) closes that zone's row only; an end with no zone matches any, as before.
        // ago_ms: an item cut short by a cover ended when the cover went up, not when the player said so.
        const known = takeOpenPlay(device_id, content_id || null, widget_id || content_id || null, zone_id || null);
        const endSec = Math.floor((eventTimeMs(data, ctx) - playOverlay.agoMs(data)) / 1000);
        if (known != null) _closePlayById.run(endSec, endSec, completed ? 1 : 0, known);
        else _closePlay.run(endSec, endSec, completed ? 1 : 0, device_id, content_id || null, widget_id || content_id || null, zone_id || null, zone_id || null);
      }
    } catch (err) {
      // Include the identifiers. Without them this is undiagnosable in production: it
      // fired ~360 times in six hours on prod with nothing in the log to point at.
      console.error('Play log error:', err.message,
        `(event=${event} device=${device_id} content=${content_id} zone=${zone_id})`);
    }
  },


  /*
   * The offline transition, after the debounce. Locally it runs from the disconnect timer below;
   * from a replica it arrives as an 'offline' player-event once THAT node's debounce has elapsed.
   * `ctx.closingSocketId` is the socket whose closing armed it (a newer socket cancels the
   * transition); over the mesh it is the replica's virtual socket id.
   */
  'offline'(deviceId, data, ctx) {
    pendingOfflines.delete(deviceId);
    heartbeatFloor.clear(deviceId);   // #777: its first beat back is written (and flips the card) at once
    // Re-check at fire time: did a DIFFERENT socket reclaim during the
    // grace window? If activeConn exists but it's still our (now-closed)
    // socket's entry, the entry is just stale - heartbeat.removeConnection
    // hasn't run yet because we defer it inside this same block. Only
    // abort if a genuinely different socket has registered.
    const activeNow = heartbeat.getConnection(deviceId);
    if (activeNow && activeNow.socketId !== ctx.closingSocketId) return;

    // Exit-signal contract (UNCHANGED): devices.offline_reason stays the app's self-reported
    // manner-of-death — 'crashed'/'clean_exit' if it announced one this session, else 'silent'
    // (a violent/abrupt death is 'silent', never a socket-inferred value — Bold-critical).
    db.prepare("UPDATE devices SET status = 'offline', updated_at = strftime('%s','now'), offline_reason = COALESCE(offline_reason, 'silent'), offline_reason_at = COALESCE(offline_reason_at, strftime('%s','now')) WHERE id = ?").run(deviceId);
    heartbeat.removeConnection(deviceId);
    const _off = db.prepare("SELECT offline_reason, offline_detail, client_type FROM devices WHERE id = ?").get(deviceId) || {};
    // The offline-CAUSE log (device_status_log + device_events) gets the richer signal, which is
    // a SEPARATE axis from the exit-signal field: the app's announced reason if it gave one, else
    // the normalized socket transport reason (transport_close/ping_timeout/...). This never touches
    // devices.offline_reason, so the exit-signal 'silent' semantics above are preserved.
    const finalReason = (_off.offline_reason && _off.offline_reason !== 'silent') ? _off.offline_reason : (data && data.reason) || 'silent';
    logDeviceStatus(deviceId, 'offline', finalReason, null);
    // Offline-cause log: also record the transition in the unified incident feed.
    try { db.prepare("INSERT INTO device_events (device_id, type, reason, detail) VALUES (?, 'offline', ?, NULL)").run(deviceId, finalReason); } catch (_) { /* incident feed is best-effort */ }
    // Offline alerts take over; an open screen-verification incident closes rather than double-paging.
    try { screenVerify.noteOffline(deviceId); } catch (_) { /* best effort */ }
    emitToDeviceWorkspace(_dashboardNsRef, deviceId, 'dashboard:device-status', { device_id: deviceId, status: 'offline', liveness: 'offline', offline_reason: _off.offline_reason || 'silent', offline_detail: _off.offline_detail || null, client_type: _off.client_type || null });

    // If this device was leading a wall, reassign leadership to the next
    // online member so playback stays driven.
    try {
      const wall = db.prepare('SELECT id FROM video_walls WHERE leader_device_id = ?').get(deviceId);
      if (wall) {
        const candidates = db.prepare(`
          SELECT vwd.device_id FROM video_wall_devices vwd
          JOIN devices d ON d.id = vwd.device_id
          WHERE vwd.wall_id = ? AND d.status = 'online' AND vwd.device_id != ?
          ORDER BY vwd.grid_row, vwd.grid_col LIMIT 1
        `).all(wall.id, deviceId);
        const newLeader = candidates[0]?.device_id || null;
        db.prepare('UPDATE video_walls SET leader_device_id = ? WHERE id = ?').run(newLeader, wall.id);
        const members = db.prepare('SELECT device_id FROM video_wall_devices WHERE wall_id = ?').all(wall.id);
        for (const m of members) {
          if (m.device_id !== deviceId) {
            commandQueue.queueOrEmitPlaylistUpdate(_deviceNsRef, m.device_id, buildPlaylistPayload);
          }
        }
      }
    } catch (e) { console.error('Wall leader reassign failed:', e.message); }

    // Save last screenshot to disk as offline snapshot
    const lastB64 = lastScreenshots[deviceId];
    if (lastB64) {
      persistScreenshot(deviceId, lastB64);
      delete lastScreenshots[deviceId];
    }
    screenshotPersistedAt.delete(deviceId);
    previewRefresh.forget(deviceId);
  },

  /*
   * A player came online THROUGH A REPLICA (docs/scale-out-design.md §6). The subset of the local
   * reconnect path that is about the device rather than the socket: status, address, identity,
   * capabilities, the status log, the dashboard — and attached_node_id, which is what
   * deliverCommand reads to send this screen's commands up the edge. Queued commands are drained
   * through the relay. The playlist is NOT sent from here: the replica serves it from its mirror.
   */
  'online'(deviceId, data, ctx) {
    const d = data || {};
    if (!deviceExists(deviceId)) return;
    if (pendingOfflines.has(deviceId)) { clearTimeout(pendingOfflines.get(deviceId)); pendingOfflines.delete(deviceId); }
    db.prepare("UPDATE devices SET status = 'online', last_heartbeat = strftime('%s','now'), ip_address = ?, updated_at = strftime('%s','now'), offline_reason = NULL, offline_reason_at = NULL, offline_detail = NULL, attached_node_id = ? WHERE id = ?")
      .run(ctx.ip || null, ctx.nodeId || null, deviceId);
    if (d.device_info && Object.keys(d.device_info).length > 0) { try { applyDeviceInfo(deviceId, d.device_info); } catch (e) { /* bad blob */ } }
    applyHardwareIdentity(deviceId, d);
    applyCapabilities(deviceId, d);
    heartbeat.registerConnection(deviceId, ctx.closingSocketId || `mesh:${ctx.nodeId}`);
    if (!d.refresh) { heartbeat.recordReconnect(deviceId); screenVerify.noteReconnect(deviceId); persistIdentity(deviceId, d); }
    logDeviceStatus(deviceId, 'online');
    emitToDeviceWorkspace(_dashboardNsRef, deviceId, 'dashboard:device-status', { device_id: deviceId, status: 'online', liveness: heartbeat.livenessFor(deviceId), attached_node_id: ctx.nodeId || null });
    // Commands queued while the screen was away go through the relay; the playlist does not.
    try {
      const relayNs = { adapter: { rooms: new Map() }, to: () => ({ emit: (event, payload) => ctx.reply(event, payload) }) };
      commandQueue.flushQueue(relayNs, deviceId, null);
    } catch (e) { /* best effort */ }
  },
});

module.exports = function setupDeviceSocket(io) {
  // Expose helpers for use by route handlers
  module.exports.lastScreenshots = lastScreenshots;
  module.exports.buildPlaylistPayload = buildPlaylistPayload;
  module.exports.buildPlaylistPayloadUnchecked = buildPlaylistPayloadUnchecked; // dashboard preview only
  module.exports.checkDeviceAccess = checkDeviceAccess;
  module.exports.assemblePayload = assemblePayload;
  module.exports.generateDeviceToken = generateDeviceToken;
  const deviceNs = io.of('/device');
  _dashboardNsRef = io.of('/dashboard');   // so ingestScreenshot() can relay from an HTTP route too
  _deviceNsRef = deviceNs;
  require('../lib/deleted-screens').setDeviceNamespace(deviceNs);   // tenant deletes tell their screens
  /*
   * Screen verification asks for its own occasional screenshot, through exactly the path the
   * dashboard's button uses (dashboardSocket 'dashboard:request-screenshot'): only to a screen
   * connected to THIS node, and only one that declares remote.screenshot (the caller checks).
   * Its state changes go to the device's own workspace room, like every other device event.
   */
  screenVerify.setRequester((deviceId) => {
    if (!heartbeat.getConnection(deviceId)) return false;
    // Verification is opted into on its own, so it still runs on a 'manual' display, never on 'off'.
    if (devicePreview.modeForId(db, deviceId) === 'off') return false;
    deviceNs.to(deviceId).emit('device:screenshot-request', {});
    return true;
  });
  /*
   * The preview refresh (lib/preview-refresh.js) asks the same way, and checks at the moment it
   * fires — not when the change was queued — that the screen is still here, online, and can take
   * a screenshot at all. A false return costs it nothing against its per-minute budget.
   */
  previewRefresh.setRequester((deviceId) => {
    if (!heartbeat.getConnection(deviceId)) return false;
    const d = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId);
    if (!d || d.status !== 'online' || !capsLib.supports(d, 'remote.screenshot')) return false;
    if (devicePreview.effectiveMode(db, d) !== 'auto') return false;   // lib/device-preview.js
    deviceNs.to(deviceId).emit('device:screenshot-request', {});
    return true;
  });
  screenVerify.setEmitter((deviceId, payload) => emitToDeviceWorkspace(_dashboardNsRef, deviceId, 'dashboard:verification-state', payload));
  const dashboardNs = io.of('/dashboard');


  // Disconnect any existing socket that is currently registered for this device_id.
  // Called when a fresh registration comes in for the same device so the old (likely
  // half-dead) socket can't fire its disconnect handler and clobber the new entry.
  function evictPriorSocket(deviceId, exceptSocketId) {
    const prior = heartbeat.getConnection(deviceId);
    if (!prior || prior.socketId === exceptSocketId) return;
    const oldSocket = deviceNs.sockets.get(prior.socketId);
    if (oldSocket) {
      console.log(`Evicting prior socket ${prior.socketId} for device ${deviceId}`);
      // Mark BEFORE disconnect: disconnect(true) fires the old socket's 'disconnect'
      // handler synchronously, so the flag must already be set when it runs.
      evictedSockets.add(prior.socketId);
      try { oldSocket.disconnect(true); } catch (_) { evictedSockets.delete(prior.socketId); }
    }
  }

  /*
   * 3.0 mirrors: what a `?k=` register for display `originalId` from install `fingerprint` is.
   * { mirror, created } | { refused } | {} (= the original itself, today's path).
   */
  function mirrorDecision(originalId, fingerprint, socket) {
    if (!fingerprint || typeof fingerprint !== 'string') return {};
    const own = mirrors.findMirror(originalId, fingerprint);
    if (own) return { mirror: own };
    const conn = heartbeat.getConnection(originalId);
    const incumbent = conn && conn.socketId !== socket.id ? deviceNs.sockets.get(conn.socketId) : null;
    if (!incumbent) return {};
    // A socket that has gone quiet is a dying one (a reboot, a vMix restart): replace it, as ever.
    if (!(Date.now() - (conn.lastHeartbeat || 0) < MIRROR_LIVE_MS)) return {};
    const theirs = incumbent.data && incumbent.data.stFingerprint;
    if (!theirs || theirs === fingerprint) return {};
    const original = db.prepare('SELECT * FROM devices WHERE id = ?').get(originalId);
    if (!original || original.mirror_of) return {};   // links always point at an original
    const out = mirrors.createMirror(original, {
      fingerprint, userAgent: socket.handshake && socket.handshake.headers && socket.handshake.headers['user-agent'], ip: getClientIp(socket),
    });
    if (out.refused) return { refused: out.refused };
    try {
      require('../lib/audit').audit('device.mirror_created', { deviceId: out.mirror.id, workspaceId: original.workspace_id,
        ip: getClientIp(socket), details: { mirror_of: original.id, location: out.mirror.mirror_location } });
      emitToDeviceWorkspace(dashboardNs, out.mirror.id, 'dashboard:device-added',
        require('../lib/device-sanitize').stripDeviceSecretsForList({ ...out.mirror }));
    } catch (e) { /* the dashboard refreshes anyway */ }
    return { mirror: out.mirror, created: true };
  }

  deviceNs.on('connection', (socket) => {
    /*
     * ⚠️ BOOT DEFER REFUSES *AFTER* ACCEPTING, AND THAT DISTINCTION IS THE WHOLE FIX.
     *
     * This used to reject in namespace middleware — `next(err)` — on the reasoning that the client
     * "gets a connect_error carrying the reason, so it backs off on its own reconnect schedule".
     * That is not what a Socket.IO v4 client does with a middleware error. A CONNECT_ERROR is a
     * DENIAL, not a transient fault: the manager calls _destroy -> _close, which sets
     * skipReconnect = true. No `disconnect` event fires, `socket.active` goes false, and
     * `reconnectionAttempts: Infinity` counts for nothing. The web player's reconnect supervisor is
     * only ever armed from its disconnect handler, and Tizen's watchdog gates on socket.connected —
     * so both sit on "Connection failed: maintenance" until somebody physically reloads the panel.
     * Android happened to survive on an unrelated silence backstop.
     *
     * Which made the feature strictly worse than the stampede it prevents, on precisely the large
     * install it was written for: the drain finishes in a minute and the browser/Tizen fleet never
     * comes back. The unit test could not see it because it connects with `reconnection: false`.
     *
     * So the socket is accepted and then refused, in the language the players already speak: the
     * same `device:throttled` the burst throttle, the flap limiter and the session-settle hold use,
     * carrying how long to wait. A client that honours it waits and returns; a client that ignores
     * it still gets an ordinary `disconnect`, which every player's supervisor already handles. The
     * dashboard namespace stays ungated — an operator must be able to watch the drain.
     */
    if (bootDefer.isDeferred()) {
      const r = bootDefer.rejection();
      const waitMs = Math.max(1, Number(r.retry_after_sec) || 30) * 1000;
      try {
        socket.emit('device:throttled', { retry_after_ms: waitMs, reason: 'maintenance', detail: r.reason });
      } catch (_) { /* the disconnect below is what matters */ }
      logCoalescer.record('boot-defer-refused', `[defer] refusing players while ${r.reason}; told to retry in ${waitMs}ms`);
      process.nextTick(() => { try { socket.disconnect(true); } catch (_) { /* */ } });
      return;
    }

    console.log(`Device socket connected: ${socket.id}`);
    let currentDeviceId = null;
    let authenticated = false; // Track whether this socket has been authenticated
    /*
     * Scale-out C2: set when THIS socket belongs to a screen whose workspace is a copy held here
     * (docs/scale-out-design.md §6). It is the edge to that screen's primary; every event after
     * register is forwarded over it instead of being applied to the mirror, and the playlist is
     * served from the mirror. Null for every screen this node owns — nothing else changes.
     */
    let viaEdge = null;

    // #146: wrap every handler on THIS socket so a throw disconnects only this device
    // (logged with its id) instead of crashing the whole server. Backstop to the
    // per-site try/catch in the handlers below.
    protectSocket(socket, () => currentDeviceId);

    const ctx = {
      reply: (event, payload) => socket.emit(event, payload),
      session: { strandedSweepDone: false },
      get ip() { return getClientIp(socket); },
      source: 'local',
    };

    /** The top-level register fields the identity/capability helpers read, forwarded as-is. */
    function pickIdentityFields(data) {
      const out = {};
      for (const k of ['client_type', 'client_version', 'contract_version', 'platform', 'capabilities', 'missing_video_codecs',
                       'bs_model', 'bs_serial', 'bs_os_version', 'bs_screen', 'bs_edid']) {
        if (data && data[k] !== undefined) out[k] = data[k];
      }
      return out;
    }

    /**
     * Is this register for a screen a PRIMARY owns? Returns null for every local screen.
     * @returns {null | {origin:string, edge:object|null, row:object|null, provisioning?:boolean}}
     */
    function classifyForReplica(device_id, pairing_code) {
      if (device_id) {
        const row = db.prepare('SELECT id, user_id, name, workspace_id, blocked FROM devices WHERE id = ?').get(device_id);
        const origin = row ? playerTermination.copiedOriginOf(db, device_id) : null;
        if (origin) return { origin, edge: playerTermination.terminatingEdgeFor(db, origin), row };
        if (!row) {
          // Provisioned through a primary and not yet claimed: the row lives only there.
          const v = db.prepare('SELECT edge_id FROM mesh_player_verdicts WHERE device_id = ?').get(device_id);
          const edge = v && db.prepare('SELECT * FROM mesh_edges WHERE id = ? AND revoked_at IS NULL').get(v.edge_id);
          if (edge && playerTermination.terminatesPlayers(edge)) return { origin: edge.peer_node_id, edge, row: null };
        }
        return null;
      }
      if (pairing_code) {
        const edges = playerTermination.terminatingEdges(db);
        if (edges.length === 1) return { origin: edges[0].peer_node_id, edge: edges[0], row: null, provisioning: true };
        if (edges.length > 1) return { origin: null, edge: null, row: null, provisioning: true, ambiguous: edges.length };
      }
      return null;
    }

    async function handleReplicaRegister(replica, data) {
      const { device_id, device_token, pairing_code } = data;
      const refuse = (payload) => {
        socket.emit('device:auth-error', payload);
        process.nextTick(() => { try { socket.disconnect(true); } catch (_) { /* */ } });
      };
      const wait = (reason) => {
        // ⚠️ WAIT, never reroute. The player retries THIS address (I9).
        socket.emit('device:throttled', { retry_after_ms: playerTermination.PRIMARY_WAIT_MS, reason });
        process.nextTick(() => { try { socket.disconnect(true); } catch (_) { /* */ } });
      };
      if (replica.ambiguous) {
        return refuse({ error: `This server holds copies from ${replica.ambiguous} servers, so it cannot tell which one a new screen belongs to. Pair it on that server directly.`, reason: 'read_replica', primary_url: config.primaryUrl || null });
      }
      if (!replica.edge) {
        // C1's answer, unchanged: this node does not terminate players for that primary.
        return refuse({ error: 'This server holds a read-only copy of that screen\'s workspace. Point the screen at the server that owns it.', reason: 'read_replica', primary_url: config.primaryUrl || null });
      }
      if (replica.row && replica.row.blocked) return refuse({ error: 'Device blocked' });
      const edge = replica.edge;
      const readFrom = playerTermination.readFrom;
      const writeTo = global.__meshWriteTo;
      if (!readFrom || !writeTo) return wait('primary_unreachable');

      /* ---- a NEW screen: provision on the primary, which is the only place a token can be minted ---- */
      if (replica.provisioning) {
        const sentAt = Date.now();
        const res = await writeTo(edge.peer_node_id, {
          type: 'player-provision', opId: crypto.randomUUID(), sentAt, notAfter: sentAt + 60_000,
          payload: { pairing_code, device_info: data.device_info || null, fingerprint: data.fingerprint || null,
                     hw_fingerprint: data.hw_fingerprint || null, ip: getClientIp(socket),
                     capabilities: data.capabilities ?? (data.device_info && data.device_info.capabilities) ?? null },
        });
        if (!res || !res.ok) {
          if (res && (res.offline || res.indeterminate)) return wait('primary_unreachable');
          console.warn(`[replica] primary ${edge.peer_node_id} refused provisioning: ${res && res.reason}`);
          return refuse({ error: 'The server that owns this workspace refused to add a screen through this one.', reason: 'read_replica', primary_url: config.primaryUrl || null });
        }
        const out = res.outcome || {};
        if (!out.device_id || !out.device_token) return wait('primary_unreachable');
        // The token crossed ONCE, primary -> here -> screen. It is not stored; only its hash is.
        playerTermination.rememberVerdict(db, edge, out.device_id, playerTermination.tokenHash(out.device_token));
        viaEdge = edge;
        currentDeviceId = out.device_id;
        socket.data.trafficDeviceId = out.device_id;   // lib/traffic-ledger.js books this socket's bytes to it
        authenticated = true;
        heartbeat.registerConnection(out.device_id, socket.id);
        socket.join(out.device_id);
        socket.emit('device:registered', { device_id: out.device_id, device_token: out.device_token, status: 'provisioning' });
        console.log(`[replica] new screen ${out.device_id} provisioned on ${edge.peer_node_id}`);
        return;
      }

      /* ---- a KNOWN screen: verify with the primary once per socket, then serve from the mirror ---- */
      const hash = playerTermination.tokenHash(device_token);
      const isRefresh = currentDeviceId === device_id && viaEdge && viaEdge.id === edge.id;
      let verdict = isRefresh ? { verified: true, cached: true } : null;
      if (!verdict) {
        const v = await playerTermination.verifyWithPrimary(readFrom, edge, device_id, hash);
        if (v.unreachable) {
          const prior = playerTermination.cachedVerdict(db, device_id, hash);
          if (!prior) return wait('primary_unreachable');
          verdict = { verified: true, cached: true, offline: true };
        } else if (v.refused) {
          // The primary answered but not about this token (no grant, edge not authorised): wait and
          // retry this address, keep the pairing. Not "Invalid device token" (M-1, release review).
          console.warn(`[replica] could not verify ${device_id} with ${edge.peer_node_id}: ${v.reason}`);
          return wait('primary_unverified');
        } else if (!v.verified) {
          playerTermination.forgetVerdict(db, device_id);
          console.warn(`Invalid device token for ${device_id} (via ${edge.peer_node_id}) from ${getClientIp(socket)}`);
          return refuse({ error: 'Invalid device token' });
        } else {
          verdict = v;
          playerTermination.rememberVerdict(db, edge, device_id, hash);
        }
      }
      // Same reconnect discipline as a local screen: throttle, settle, evict the prior socket.
      if (!isRefresh) {
        const t = reconnectThrottle.check(device_id);
        if (!t.allow) {
          socket.emit('device:throttled', { retry_after_ms: t.retryAfterMs, reason: 'reconnect_rate' });
          process.nextTick(() => { try { socket.disconnect(true); } catch (_) { /* */ } });
          return;
        }
      }
      const priorConn = heartbeat.getConnection(device_id);
      const incumbentAlive = !!(priorConn && priorConn.socketId !== socket.id && deviceNs.sockets.has(priorConn.socketId));
      if (sessionSettle.shouldHold(device_id, incumbentAlive)) {
        evictedSockets.add(socket.id);
        socket.emit('device:throttled', { retry_after_ms: config.sessionSettleWindowMs, reason: 'session_settle' });
        process.nextTick(() => { try { socket.disconnect(true); } catch (_) { evictedSockets.delete(socket.id); } });
        return;
      }
      viaEdge = edge;
      currentDeviceId = device_id;
      socket.data.trafficDeviceId = device_id;
      authenticated = true;
      if (pendingOfflines.has(device_id)) { clearTimeout(pendingOfflines.get(device_id)); pendingOfflines.delete(device_id); }
      evictPriorSocket(device_id, socket.id);
      sessionSettle.accepted(device_id);
      heartbeat.registerConnection(device_id, socket.id);
      socket.join(device_id);
      // The mirror's volatile columns — the same ones device-summary writes — so this node's own
      // fleet page sees the screen without waiting for the round trip.
      if (replica.row) {
        db.prepare("UPDATE devices SET status = 'online', last_heartbeat = strftime('%s','now'), ip_address = ?, updated_at = strftime('%s','now') WHERE id = ?")
          .run(getClientIp(socket), device_id);
        emitToDeviceWorkspace(dashboardNs, device_id, 'dashboard:device-status', { device_id, status: 'online', liveness: heartbeat.livenessFor(device_id) });
      }
      const paired = replica.row ? !!replica.row.user_id : !!verdict.paired;
      // An unclaimed screen is still provisioning (QA tv2-1): see the local reconnect path. Only when
      // we KNOW it is unclaimed: a cached verdict (a refresh, or the primary unreachable) carries no
      // paired field, and telling a claimed screen 'provisioning' would put its pairing card up.
      const knownUnclaimed = replica.row ? !replica.row.user_id : verdict.paired === false;
      socket.emit('device:registered', { device_id, device_token, status: knownUnclaimed ? 'provisioning' : 'online' });
      if (paired) socket.emit('device:paired', { device_id, name: (replica.row && replica.row.name) || verdict.name || 'Display' });
      // Assignments and media come from the mirror; an unclaimed screen has nothing yet.
      require('../lib/content-signing').heardFrom(device_id, data, socket);
      sendPlaylist(socket, device_id, replica.row ? buildPlaylistPayload(device_id) : { assignments: [], provisioning: true });
      // The primary learns the screen is up through the same door every later event uses.
      playerTermination.forwardEvent(db, edge, device_id, 'online', {
        device_id, device_info: data.device_info || null, refresh: !!isRefresh,
        hw_fingerprint: data.hw_fingerprint || null, fingerprint: data.fingerprint || null,
        ...pickIdentityFields(data),
      }, ctx, null);
      if (!isRefresh) logCoalescer.record('device-reconnected', `Device reconnected via replica: ${device_id}${verdict.offline ? ' (primary unreachable — cached verdict)' : ''}`);
    }

    // Device registers with a pairing code (first time) or device_id + device_token (reconnect)
    socket.on('device:register', (data) => {
      // `let`, because the enrolment-key exchange below may fill in device_id/device_token.
      let { pairing_code, device_id, device_token, device_info, fingerprint, hw_fingerprint } = data;
      // A pairing code is exactly six digits (lib/numeric-code isPairingCode). A number is accepted
      // as its digits; anything else (markup, a long string) is refused here, before any lookup,
      // insert or log line can see it. Every player generates 100000..999999, so none is affected.
      if (typeof pairing_code === 'number' && Number.isInteger(pairing_code)) pairing_code = String(pairing_code);
      if (pairing_code !== undefined && pairing_code !== null && pairing_code !== ''
          && !require('../lib/numeric-code').isPairingCode(pairing_code)) {
        socket.emit('device:auth-error', { error: 'Invalid pairing code.', reason: 'invalid_pairing_code', retry: false });
        return;
      }
      // 3.0 mirrors: which install this socket is, so a later `?k=` register can tell "the same
      // browser reconnecting" from "the link opened somewhere else" (mirrorDecision).
      if (typeof fingerprint === 'string' && fingerprint) socket.data.stFingerprint = fingerprint.slice(0, 200);

      /*
       * #313 — ENROLMENT KEY EXCHANGE, and it is deliberately the FIRST thing in this handler.
       *
       * A player whose storage does not survive a restart (a vMix browser input deletes its whole
       * CEF profile when vMix closes) arrives with nothing but what is in its URL. This turns the
       * key from that URL into the device_id + device_token pair the rest of this handler already
       * knows how to check — so NOTHING below changes. The blocked gate, the flap limiter, the
       * token validation, the reconnect path and the playlist build all run exactly as they do for
       * a player that read the same pair out of localStorage. This is a credential exchange at the
       * door, not a second way through the building, which is the only version of this feature
       * worth having: a parallel auth path would be a parallel set of bugs.
       *
       * ⚠️ A BAD KEY IS REFUSED, NEVER FALLEN THROUGH. Dropping through to the pairing path would
       * provision a NEW display row — and because this player has no storage, it would do that on
       * every single restart, filling the dashboard with dead screens. That is the exact failure
       * this feature exists to prevent, so a key that does not resolve ends the connection.
       *
       * #630 — AND WHEN THE PLAYER ALSO HAS A STORED IDENTITY. The player used to send the key
       * only when it had no device_id, so a browser that keeps its storage ignored a NEW link: a
       * UniFi Cast whose server had been rebuilt presented its dead stored id, re-paired, and became
       * a new display while the one its link named stayed offline. The player now sends the key from
       * its URL alongside a stored identity, and this decides:
       *   - the key names the SAME display: nothing changes (the key's token is used, which also
       *     heals a player holding a stale token for its own row);
       *   - the key names a DIFFERENT display: the key wins. The link is the operator's latest
       *     instruction and the key is a 256-bit credential for exactly that display, so this is no
       *     more than the same player would get by clearing its storage first;
       *   - the key names NOTHING: it is ignored and the stored identity decides, so a working
       *     screen still holding an old link after a key roll keeps working — unless that screen
       *     got its token THROUGH the link, in which case the roll re-issued the token (GHSA-rvxj
       *     5.2, lib/enrol-key.js) and it needs the new URL like any other holder of the old one.
       */
      const presentedKey = data.enrol_key;
      const resolvedKey = presentedKey && device_id ? enrolKey.resolveEnrolKey(db, presentedKey) : null;
      // (A mirror presenting its own stored id is not a replacement: it is resolved back below.)
      if (resolvedKey && resolvedKey.id !== device_id && mirrors.sourceOf(device_id) !== resolvedKey.id) {
        console.log(`[enrol] ${resolvedKey.id} identified by enrolment key, replacing the player's stored identity ${String(device_id).slice(0, 36)}`);
      }
      if (resolvedKey) device_id = null;   // re-enter the exchange below with the key's identity
      if (!device_id && presentedKey) {
        const resolved = resolvedKey || enrolKey.resolveEnrolKey(db, presentedKey);
        /*
         * ⚠️ AN UNKNOWN KEY IS A STALE URL, NOT AN ATTACK — AND IT MUST NOT FEED THE PAIRING
         * LOCKOUT.
         *
         * The first version counted this toward pairLockout, on the theory that it is the same
         * brute-force shape as a pairing code. It is not, in the one way that matters. A pairing
         * code is six digits and worth guessing; an enrolment key is 256 bits, so the lockout buys
         * nothing against it — while the cost is severe: three ordinary operator actions leave a
         * player holding a dead key (rolling it, revoking it, deleting the display), the player
         * re-derives that key from its own URL on every load and retries about every ten seconds,
         * and five failures locks the WHOLE IP out of pairing for fifteen minutes. Behind one office
         * NAT — the topology assumed all through this file — a single stranded screen in a corner
         * makes every other display in the building un-pairable, on a loop, with nothing in the
         * dashboard to explain why.
         *
         * So it is logged (coalesced: a stranded player is noisy by nature) and falls THROUGH. The
         * register then proceeds exactly as it would for a player that never had a key, which is
         * what an operator expects after rolling one — the display asks for a pairing code and can
         * be adopted again on the spot, instead of looping forever behind a credential nobody can
         * see.
         */
        if (!resolved) {
          logCoalescer.record(`enrol-unknown:${getClientIp(socket)}`,
            `[enrol] unknown enrolment key from ${getClientIp(socket)} — ignoring it and falling back to pairing`);
        }
        /*
         * ...but falling through must not mean falling silent. A player carrying ONLY a stale key
         * (the vMix shape: the URL says it is already enrolled, so it sends no pairing code) would
         * otherwise reach the end of the handler with nothing to act on and simply hang. Tell it
         * plainly that the key is dead, with a reason it can branch on, so it can drop the key and
         * ask for a pairing code instead of retrying the same dead credential forever.
         */
        if (!resolved && !pairing_code) {
          socket.emit('device:auth-error', { error: 'Unknown enrolment key', reason: 'enrol_key_unknown' });
          process.nextTick(() => { try { socket.disconnect(true); } catch (_) { /* */ } });
          return;
        }

        if (resolved) {
          device_id = resolved.id;
          device_token = resolved.device_token;
          /*
           * ⚠️ A ROW WITH NO TOKEN STILL HAS TO BE ENROLLABLE. The key IS the proof of identity, so
           * a display that has never held a token — imported, seeded, or one whose token was cleared
           * — must be issued one here rather than being permanently unable to enrol. Without this the
           * exchange resolves, validateDeviceToken then fails on the missing stored value, and the
           * player falls back to asking for a pairing code: a NEW display row on every restart, which
           * is the exact failure this feature exists to prevent. Same move, same reason, as the
           * fingerprint-match path below, which issues a fresh token to a reinstalled app.
           */
          if (!device_token) {
            device_token = generateDeviceToken();
            db.prepare('UPDATE devices SET device_token = ? WHERE id = ?').run(device_token, resolved.id);
            console.log(`[enrol] ${resolved.id} had no device token — issued one`);
          }
          if (!resolvedKey) console.log(`[enrol] ${resolved.id} identified by enrolment key`);

          /*
           * 3.0 MIRRORS (lib/mirrors.js). The key names display X. If THIS install already owns a
           * mirror of X, it is that mirror — whether or not X is on right now, so a mirror that
           * reloads never turns into the original or into a second mirror. Otherwise, if X is LIVE
           * on a socket from a DIFFERENT install, this opening becomes a new mirror instead of
           * evicting it (which is what made two openings take turns). The same install
           * reconnecting falls through to the ordinary eviction below, so a reload, a reboot or a
           * vMix restart never spawns a mirror.
           */
          const m = mirrorDecision(resolved.id, fingerprint, socket);
          if (m.refused) {
            console.warn(`[mirror] ${resolved.id}: not opening a mirror from ${getClientIp(socket)} — ${m.refused.reason}`);
            // New players show m.refused.error and stop; old ones honour the throttle and retry later.
            socket.emit('device:mirror-refused', m.refused);
            socket.emit('device:throttled', { retry_after_ms: 5 * 60 * 1000, reason: m.refused.reason });
            evictedSockets.add(socket.id);
            process.nextTick(() => { try { socket.disconnect(true); } catch (_) { evictedSockets.delete(socket.id); } });
            return;
          }
          if (m.mirror) {
            if (m.created) console.log(`[mirror] ${resolved.id}: opened in another place (${m.mirror.mirror_location}) — created mirror ${m.mirror.id}`);
            device_id = m.mirror.id;
            device_token = m.mirror.device_token;
          }
          // GHSA-rvxj 5.2: this row's token is about to go to the key holder, so a later roll or
          // clear of the key must re-issue it (lib/enrol-key.js revokeRedeemedCredentials).
          enrolKey.markRedeemed(db, device_id);
        }
      }

      /*
       * ===================== Scale-out C2: a screen that belongs to a PRIMARY =====================
       *
       * Decided BEFORE the token check, because this node has no token to check against: a copied
       * device row carries none. Three shapes arrive here (docs/scale-out-design.md §6):
       *   - a known device whose workspace is copied  -> verify with the primary, serve from mirror;
       *   - a device this replica provisioned through the primary and the operator has not yet
       *     claimed (no local row, a stored verdict)   -> same;
       *   - a NEW pairing while exactly one edge terminates players -> provision ON the primary.
       * Without terminates-players on the edge the answer is C1's: read_replica, and the primary's
       * address as information for the setup screen — never a redirect (I9).
       */
      {
        const replica = classifyForReplica(device_id, pairing_code);
        if (replica) return handleReplicaRegister(replica, data);
      }

      // #146: resolve identity ONCE via the SNAT-safe chain (device_id -> fingerprint
      // -> token -> global anon), used by BOTH the operator block and the flap limiter.
      const ident = resolveIdentity({ device_id, fingerprint, device_token });

      // #143 operator KILL SWITCH — the FIRST gate, before the fingerprint block, the
      // throttle, any DB writes, or playlist build. #146: resolve the effective
      // device_id via the identity chain (device_id directly, OR fingerprint->device_id)
      // so a blocked device that reconnects WITHOUT a device_id is STILL caught — the
      // old `if (device_id)` gate let a device_id-less reconnect slip past. Settable by
      // DIRECT SQLite during an outage (dashboard down), takes effect on the device's
      // NEXT register with NO restart (the row is re-read every register):
      //   UPDATE devices SET blocked = 1 WHERE id = '<device_id>';   (0 to unblock)
      // Unlike nulling the token (#143: that re-provisioned instead of locking out),
      // `blocked` is an explicit, enforceable lever. Also settable via the dashboard
      // (routes/devices.js POST /:id/block) — same DB write, same next-register effect.
      if (ident.deviceId) {
        const blk = db.prepare('SELECT blocked FROM devices WHERE id = ?').get(ident.deviceId);
        if (blk && blk.blocked) {
          console.warn(`[blocked] refused device ${ident.deviceId} (operator block, via ${ident.kind})`);
          socket.emit('device:auth-error', { error: 'Device blocked' });
          process.nextTick(() => { try { socket.disconnect(true); } catch (_) { /* */ } });
          return;
        }
      }

      // #146 Item B: SUSTAINED flap limiter — BEFORE fingerprint tracking, throttle,
      // DB writes, or playlist build, so a refusal is cheap. Skips same-socket playlist
      // refreshes (currentDeviceId===device_id — a periodic pull, not a new connection).
      // Keyed via the same SNAT-safe identity, NEVER IP.
      const isRefreshConnect = device_id && currentDeviceId === device_id;
      if (!isRefreshConnect) {
        // #148: a paired + AUTHENTICATED device reconnecting is exempt from the flap
        // QUARANTINE (not from the soft cooldown). validateDeviceToken confirms device_id +
        // a matching STORED token (false for missing/mismatch), so a spoofed device_id can't
        // claim the exemption — an attacker without the real token is still quarantinable.
        const paired = !!device_id && validateDeviceToken(device_id, device_token);
        /*
         * ⚠️ Only a caller that PROVED it is the device may spend that device's bucket. Device ids
         * are not secret (the update check takes one unauthenticated), so counting tokenless
         * registers that merely NAME a device against 'd:<id>' let anyone trip its cooldown on a
         * loop and keep the real, paired panel offline — the #148 exemption waives only the
         * quarantine, not the cooldown. Unproven attempts get their own bucket instead, so a
         * spoofer throttles itself and nobody else.
         */
        const flapKey = (!paired && ident.key.startsWith('d:')) ? 'u' + ident.key : ident.key;
        const fv = flapLimiter.check(flapKey, Date.now(), { paired });
        if (!fv.allow) {
          // #146 P0: auto-quarantine is IN-MEMORY + TIME-LIMITED (lib/flap-limiter),
          // never a DB block — a stuck-then-recovered device self-heals. The
          // devices.blocked column is now written ONLY by an operator. Log the
          // quarantine START once; coalesce the repeat refusals.
          if (fv.quarantined) {
            console.warn(`[flap] quarantined ${ident.deviceId || ident.key} for ${Math.round(config.connectRateQuarantineMs / 60000)}m after ${fv.trips} trips`);
          } else {
            logCoalescer.record(`flap-refused:${flapKey}`, `[flap] refused ${ident.kind} ${ident.deviceId || flapKey} reason=${fv.reason}`);
          }
          socket.emit('device:throttled', { retry_after_ms: fv.retryAfterMs, reason: 'connect_rate' });
          process.nextTick(() => { try { socket.disconnect(true); } catch (_) { /* */ } });
          return;
        }
      }

      // Track device fingerprint to prevent reinstall abuse
      if (fingerprint) {
        try {
          let existing = db.prepare('SELECT * FROM device_fingerprints WHERE fingerprint = ?').get(fingerprint);

          // MIGRATION ONLY, and only for a caller that has ALREADY proved who it is.
          //
          // An existing player keeps its device_id and token across an update, so it authenticates
          // by token and merely needs its stored fingerprint moved to the new salted form. That is
          // safe: identity was established before we got here, and the hint is only used to find
          // the row that identity already belongs to.
          //
          // A caller WITHOUT credentials must never resolve through the hardware hint, however
          // few rows it appears to match. The value describes a MODEL, not a unit — every
          // identical panel emits the same one — so "exactly one row" means one row was recorded,
          // not that one display exists. Two UniFi Pro Displays at DIFFERENT sites both produced
          // web-m73u8w-5f; whichever connected second would have been handed the other's row,
          // token and content. Such a caller falls through and is provisioned a new device, which
          // costs the operator one pairing code and is the only answer that cannot be wrong.
          //
          // Clients that send no hw_fingerprint (older players, and the APK/.wgt whose fingerprint
          // is a genuinely per-unit hardware id) never enter this branch at all and behave exactly
          // as before.
          const tokenProven = !!(device_id && validateDeviceToken(device_id, device_token));
          if (!existing && hw_fingerprint && tokenProven) {
            const candidates = db.prepare(
              'SELECT * FROM device_fingerprints WHERE (hw_fingerprint = ? OR fingerprint = ?) AND device_id = ?')
              .all(hw_fingerprint, hw_fingerprint, device_id);
            if (candidates.length === 1) {
              const prior = candidates[0].fingerprint;
              db.prepare('UPDATE device_fingerprints SET fingerprint = ?, hw_fingerprint = ? WHERE fingerprint = ?')
                .run(fingerprint, hw_fingerprint, prior);
              existing = { ...candidates[0], fingerprint, hw_fingerprint };
              console.log(`[fingerprint] migrated ${prior} -> per-install identity for authenticated device ${device_id}`);
            }
          }
          if (existing) {
            // device_id arrives from the client and can name a row that no longer exists (a
            // reconnect after the device was deleted — the same case that emits device:unpaired).
            // device_fingerprints.device_id has an FK to devices(id), so writing a stale id
            // throws, the catch below swallows it, and the WHOLE fingerprint block is abandoned
            // — including the #150 settings restore that a post-delete re-pair depends on.
            // Prefer the incoming id, fall back to what is already stored, and only ever write
            // an id that still resolves. Same guard as the INSERT path below; this UPDATE was
            // missed, and it is the one that actually fires (37 FK failures on prod).
            //
            // ⚠️ AUDIT F06: the incoming id is honoured ONLY when the caller proved it owns that id
            // (tokenProven). This block runs BEFORE the token check below, so an unauthenticated
            // register naming a victim's UUID used to rebind a fingerprint the attacker controls to
            // the victim's row; a second register with that fingerprint + any pairing_code then took
            // the "reinstalled app" reclaim path and was minted the victim's NEW token + playlist.
            // An unproven id leaves the existing link alone — the reclaim path must only ever see a
            // link that a token-holding device (or the server's own provisioning) wrote.
            const known = (id) => !!(id && db.prepare('SELECT 1 FROM devices WHERE id = ?').get(id));
            const fpDeviceId = (tokenProven && known(device_id)) ? device_id
              : (known(existing.device_id) ? existing.device_id : null);
            db.prepare("UPDATE device_fingerprints SET last_seen = strftime('%s','now'), device_id = ?, hw_fingerprint = COALESCE(?, hw_fingerprint) WHERE fingerprint = ?")
              .run(fpDeviceId, hw_fingerprint || null, fingerprint);
            // If this fingerprint was previously registered to a different device, block the new registration
            if (!device_id && existing.device_id && pairing_code) {
              // Someone reinstalled - link them back to existing device
              const oldDevice = db.prepare('SELECT * FROM devices WHERE id = ?').get(existing.device_id);
              if (oldDevice) {
                // Fingerprint reclaim guard: a leaked/duplicated fingerprint shouldn't be enough
                // to take over a LIVE device. #143: decide "still alive" from RUNTIME signals —
                // a live socket, OR a genuinely recent heartbeat (within the settle window). The
                // old check used `secondsSince < 24h`, which treated a device merely offline <24h
                // as "active": a legitimately-gone device (liveConn=false, status=offline, stale
                // heartbeat) could never reclaim and retried every ~2s, flooding logs (Bold beta1
                // / 2febcaa9, 1984694c, 139159eb). NOT a missing clear — liveConn IS removed on
                // disconnect + the offline-timeout sweep, and status IS set offline on both; the
                // 24h TIME gate was the cause. A device gone by every runtime signal is reclaimable.
                const liveConn = heartbeat.getConnection(existing.device_id);
                const lastBeat = oldDevice.last_heartbeat || 0;
                const secondsSince = Math.floor(Date.now() / 1000) - lastBeat;
                // Bold 1.9.3->1.9.6 upgrade fix: a reinstalled panel registers with
                // { pairing_code, fingerprint } and NO device_id — it is asking to be
                // PROVISIONED, not to reclaim. The ONLY grounds to reject is a genuinely
                // LIVE socket on the old device row (stops a duplicated fingerprint from
                // hijacking an actively-connected display). The previous guard also rejected
                // on a merely-recent heartbeat (secondsSince < reclaimSettleSeconds), which
                // on an in-place-reinstall upgrade is ALWAYS true — so it returned before the
                // pairing_code INSERT and the code the player was displaying was never created,
                // leaving the dashboard with "code does not exist" until device_fingerprints
                // was cleared by hand. The real security boundary is the operator claiming the
                // code in the dashboard; a cloned fingerprint that falls through only gets an
                // unclaimed, tokenless, content-less row — harmless.
                // Pairing-race (1.9.9): a device mid-DEFERRED-OFFLINE is NOT genuinely live.
                // On disconnect we defer heartbeat.removeConnection() by OFFLINE_DEBOUNCE_MS
                // (anti-flap), so heartbeat.getConnection() keeps returning a ZOMBIE entry for the
                // just-closed socket for the whole grace window. A same-fingerprint reconnect inside
                // that window (this branch is only reached via a device_fingerprints match, so it
                // inherently IS the same physical display) would otherwise hit a FALSE-POSITIVE
                // "active on another connection" reject, and for an unclaimed row the retry then
                // collided on UNIQUE(devices.pairing_code) and wedged the player. Gate the reject on
                // there being NO pending-offline timer for this device.
                //
                // ANTI-HIJACK BOUNDARY (unchanged): a DIFFERENT physical device presenting a CLONED
                // fingerprint while the REAL device is actively connected never disconnected -> no
                // pending-offline timer is armed -> inDeferredOffline is false -> the liveConn reject
                // STILL fires. We ONLY relax the reject when the matched row's OWN connection is in
                // its deferred-offline grace (i.e. it just dropped) — a legitimate reconnect of that
                // same display. Even then, a CLAIMED row is reclaimed only because liveConn (the real
                // anti-hijack check) already passed, and an UNCLAIMED fall-through only ever yields a
                // tokenless, content-less row: the operator claiming the on-screen code stays the
                // real trust boundary, so relaxing this reject grants an attacker nothing.
                const inDeferredOffline = pendingOfflines.has(existing.device_id);
                if (liveConn && !inDeferredOffline) {
                  // Log at most once per device per window so a retrying/stuck device can't flood stdout.
                  const nowMs = Date.now();
                  if (nowMs - (lastReclaimRejectLogAt.get(existing.device_id) || 0) >= config.reclaimRejectLogWindowMs) {
                    lastReclaimRejectLogAt.set(existing.device_id, nowMs);
                    console.warn(`Fingerprint reclaim rejected for ${existing.device_id}: old device has a LIVE socket (status=${oldDevice.status}, ${secondsSince}s since heartbeat)`);
                  }
                  socket.emit('device:auth-error', {
                    error: 'This display is currently active on another connection.'
                  });
                  return;
                }
                // No live socket from here on — the old connection is gone.
                lastReclaimRejectLogAt.delete(existing.device_id);
                /*
                 * ⚠️ A MODEL-LEVEL fingerprint never reclaims a claimed screen. A web player with no
                 * storage sends its bare hardware value (web-<hash>-<len>), which every unit of that
                 * model shares, so "it matched" says nothing about WHICH screen this is: the next
                 * identical panel anywhere, in any tenant, would be handed this one's new token,
                 * settings PIN, queued commands and content. Per-unit ids (Android/Tizen/Roku/native)
                 * and the salted web value (web-<hash>-<len>-<install id>) still reclaim. This caller
                 * falls through and is provisioned a fresh row with its on-screen code instead.
                 */
                const modelLevelFp = fingerprint === hw_fingerprint || /^web-[0-9a-z]+-[0-9a-z]+$/.test(String(fingerprint));
                if (oldDevice.user_id && !modelLevelFp) {
                  // The old row is CLAIMED. A reinstalled panel (MDM wiped its data, so it presents
                  // only its stable fingerprint — no device_id, no token) must REMATCH to this row —
                  // preserving the claim, name, playlist, and content — instead of provisioning a
                  // stranger the operator has to re-pair across the whole fleet. device:paired below
                  // drives the app off the pairing screen, so the fresh code it was displaying is
                  // irrelevant. We reclaim regardless of the settle window: liveConn (checked above)
                  // is the real anti-hijack boundary; the settle delay only postponed a
                  // fingerprint-only reclaim the server already grants once the window elapses.

                // Fingerprint matched — this is a reinstalled app reconnecting to its old device.
                // Issue a fresh token so the app can authenticate going forward.
                const newToken = generateDeviceToken();
                db.prepare('UPDATE devices SET device_token = ? WHERE id = ?').run(newToken, existing.device_id);
                console.log(`Fingerprint match: linking reinstalled app to existing device ${existing.device_id} (new token issued)`);
                authenticated = true;
                // Cancel any pending offline timer - device is back in the grace window
                if (pendingOfflines.has(existing.device_id)) {
                  clearTimeout(pendingOfflines.get(existing.device_id));
                  pendingOfflines.delete(existing.device_id);
                }
                evictPriorSocket(existing.device_id, socket.id);
                db.prepare("UPDATE devices SET status = 'online', last_heartbeat = strftime('%s','now'), ip_address = ?, updated_at = strftime('%s','now'), offline_reason = NULL, offline_reason_at = NULL, offline_detail = NULL WHERE id = ?")
                  .run(getClientIp(socket), existing.device_id);
                socket.emit('device:registered', { device_id: existing.device_id, device_token: newToken, status: 'online' });
                // If device was already claimed by a user, tell the player it's paired
                if (oldDevice.user_id) {
                  socket.emit('device:paired', {
                    device_id: oldDevice.id,
                    name: oldDevice.name || 'Display',
                    settings_pin: oldDevice.settings_pin || undefined,
                    brand: playerBrandForDevice(db, oldDevice.id)   // #674
                  });
                  require('../lib/content-signing').confirmPin(oldDevice.id, oldDevice.settings_pin, (p) => socket.emit('device:settings-pin', p));
                }
                currentDeviceId = existing.device_id;
                heartbeat.registerConnection(existing.device_id, socket.id);
                heartbeat.recordReconnect(existing.device_id); screenVerify.noteReconnect(existing.device_id);   // FIX 2: churn signal
                persistIdentity(existing.device_id, data);       // FIX 3: identity capture
                socket.join(existing.device_id);
                logDeviceStatus(existing.device_id, 'online');
                emitToDeviceWorkspace(dashboardNs, existing.device_id, 'dashboard:device-status', { device_id: existing.device_id, status: 'online', liveness: heartbeat.livenessFor(existing.device_id) });
                // Reconcile the active schedule before the reconnect payload. Without this,
                // a panel that was offline can receive the stale base playlist until the next
                // 60-second sweep overwrites it. Do this before flushing too: a queued
                // playlist marker is rebuilt at flush time and must see the reconciled rows.
                // noPush avoids a duplicate socket update.
                // `existing` is the device_fingerprints row — no capabilities/platform, so it always read as the
                // web baseline and this reconcile never ran. Ask the devices row.
                if (capsLib.supports(db.prepare('SELECT * FROM devices WHERE id = ?').get(existing.device_id), 'offline.schedule_plan')) {
                  require('../services/scheduler').evaluateSchedules(io, undefined, { skipReboots: true, deviceId: existing.device_id, noPush: true });
                }
                // Flush any commands/playlist-updates queued while this device was offline.
                require('../lib/content-signing').heardFrom(existing.device_id, data, socket);
                commandQueue.flushQueue(deviceNs, existing.device_id, buildPlaylistPayload);
                // Send playlist
                sendPlaylist(socket, existing.device_id, buildPlaylistPayload(existing.device_id));
                return;
                }
                // The old row is UNCLAIMED (never paired). Reclaiming it would leave it carrying a
                // stale/null pairing_code while the player shows a fresh one -> "code does not exist".
                // Fall through to the pairing_code path below, which provisions a fresh row with the
                // on-screen code and (#150) relinks the fingerprint to it. reclaimSettleSeconds no
                // longer gates this path — a genuinely live socket (above) is the only rejection.
                //
                // IDEMPOTENCY (pairing-race 1.9.9): EXCEPT when the reconnecting player presents the
                // SAME pairing_code this unclaimed row already holds. That is exactly the zombie case
                // Fix A now lets through: the row is mid-deferred-offline and STILL holds the on-screen
                // code, so the fall-through INSERT below collides on UNIQUE(devices.pairing_code) and
                // wedges the player unclaimed with no content. The stale-code hazard in the comment
                // above applies ONLY when the codes DIFFER; when they MATCH there is no stale code to
                // strand, so ADOPT the existing row (mirror the claimed-reclaim refresh above) instead
                // of re-INSERTing. Deliberately NO device:paired — the row is unclaimed and the
                // operator must still claim the on-screen code (the real trust boundary is untouched).
                if (pairing_code === oldDevice.pairing_code) {
                  const newToken = generateDeviceToken();
                  db.prepare('UPDATE devices SET device_token = ? WHERE id = ?').run(newToken, existing.device_id);
                  console.log(`Fingerprint match: adopting UNCLAIMED same-code row ${existing.device_id} instead of re-provisioning`);
                  authenticated = true;
                  // Cancel any pending offline timer - device is back in the grace window
                  if (pendingOfflines.has(existing.device_id)) {
                    clearTimeout(pendingOfflines.get(existing.device_id));
                    pendingOfflines.delete(existing.device_id);
                  }
                  evictPriorSocket(existing.device_id, socket.id);
                  db.prepare("UPDATE devices SET status = 'online', last_heartbeat = strftime('%s','now'), ip_address = ?, updated_at = strftime('%s','now'), offline_reason = NULL, offline_reason_at = NULL, offline_detail = NULL WHERE id = ?")
                    .run(getClientIp(socket), existing.device_id);
                  // status 'provisioning': the row is unclaimed, so the player must keep (or put back) its
                  // pairing card. Tizen shows the card only on 'provisioning' (QA tv2-1).
                  socket.emit('device:registered', { device_id: existing.device_id, device_token: newToken, status: 'provisioning',
                    pair_link: pairLink.forSocket(pairing_code, socket.handshake) || undefined });   // #962
                  // No device:paired — the row is unclaimed; the player stays on the pairing screen
                  // showing its (still-valid) code for the operator to claim.
                  currentDeviceId = existing.device_id;
                  heartbeat.registerConnection(existing.device_id, socket.id);
                  heartbeat.recordReconnect(existing.device_id); screenVerify.noteReconnect(existing.device_id);
                  persistIdentity(existing.device_id, data);
                  socket.join(existing.device_id);
                  logDeviceStatus(existing.device_id, 'online');
                  emitToDeviceWorkspace(dashboardNs, existing.device_id, 'dashboard:device-status', { device_id: existing.device_id, status: 'online', liveness: heartbeat.livenessFor(existing.device_id) });
                  // This branch is normally unpaired, but may retain a schedule after an
                  // interrupted claim. Make its first payload deterministic as well.
                  // `existing` is the device_fingerprints row — no capabilities/platform, so it always read as the
                // web baseline and this reconcile never ran. Ask the devices row.
                if (capsLib.supports(db.prepare('SELECT * FROM devices WHERE id = ?').get(existing.device_id), 'offline.schedule_plan')) {
                    require('../services/scheduler').evaluateSchedules(io, undefined, { skipReboots: true, deviceId: existing.device_id, noPush: true });
                  }
                  // Flush any commands/playlist-updates queued while this device was offline.
                  require('../lib/content-signing').heardFrom(existing.device_id, data, socket);
                  commandQueue.flushQueue(deviceNs, existing.device_id, buildPlaylistPayload);
                  // Send playlist
                  sendPlaylist(socket, existing.device_id, buildPlaylistPayload(existing.device_id));
                  return;
                }
              }
            }
          } else if (device_id || pairing_code) {
            // device_id can be stale (e.g. a reconnect after the device row was
            // deleted). device_fingerprints.device_id has an FK to devices(id), and
            // INSERT OR IGNORE does NOT suppress FK violations - so null out an
            // unknown id instead of letting it throw (was a caught, noisy error).
            // ⚠️ AUDIT F06: and never link to a client-supplied id the caller has not proved it owns
            // (tokenProven) — see the UPDATE above. An unauthenticated register naming a victim's
            // UUID would otherwise create (attacker-fp -> victim) and the next register with that fp
            // + a pairing_code reclaimed the victim's row and was handed a fresh token for it.
            const fpDeviceId = (tokenProven && db.prepare('SELECT 1 FROM devices WHERE id = ?').get(device_id)) ? device_id : null;
            db.prepare("INSERT OR IGNORE INTO device_fingerprints (fingerprint, device_id, hw_fingerprint) VALUES (?, ?, ?)")
              .run(fingerprint, fpDeviceId, hw_fingerprint || null);
          }
        } catch (e) {
          console.error('Fingerprint tracking error:', e.message);
        }
      }

      if (device_id) {
        // Reconnecting known device — require valid token
        const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(device_id);
        if (device) {
          // A re-register on the SAME socket is a playlist REFRESH, not a reconnect: the
          // player re-emits device:register every ~45-60s (requestPlaylistRefresh) to pull a
          // fresh playlist, and the socket never dropped. currentDeviceId is still null on a
          // genuinely new socket and already === device_id on a same-socket refresh. Tracking
          // this stops a healthy device (~2000 re-registers/day) from spamming "Device
          // reconnected" and reading as connection instability (#134 — there were 1415
          // "reconnected" logs against only ~30 real socket connects and 0 heartbeat timeouts).
          const isPlaylistRefresh = currentDeviceId === device_id;
          // #143 AUTH FIX: an already-provisioned device (it has a row — every row,
          // even `provisioning`, is created WITH a token) presenting a null/empty/
          // invalid token is NOT authenticated — reject and disconnect. The old guard
          // `device.device_token && !validate(...)` short-circuited on a NULL stored
          // token, so nulling a device's token RE-PROVISIONED it (auth skipped + a
          // fresh token minted) instead of locking it out (Bold #143 / 75c2a08a).
          // validateDeviceToken already returns false for null-stored/missing/mismatch.
          // First pairing is the pairing_code path below (no device_id) — unaffected.
          if (!validateDeviceToken(device_id, device_token)) {
            console.warn(`Invalid/missing device token for ${device_id} from ${getClientIp(socket)} — received_len=${(device_token || '').length}, has_stored_token=${!!device.device_token}`);
            socket.emit('device:auth-error', { error: 'Invalid device token' });
            return;
          }

          // #142: per-device reconnect throttle. Only GENUINE reconnects (a new
          // socket) count — same-socket playlist refreshes (isPlaylistRefresh) are
          // exempt. This runs BEFORE the heavy register work (DB writes, playlist
          // build) so a single flapping device cannot saturate the event loop. The
          // verdict is per-device; global lag only scales an already-flagged
          // device's backoff, never gates a healthy one.
          if (!isPlaylistRefresh) {
            const verdict = reconnectThrottle.check(device_id);
            if (!verdict.allow) {
              console.warn(`[throttle] device ${device_id} reconnect throttled: reason=${verdict.reason} band=${verdict.band} observed=${verdict.observed}/${verdict.allowed} per ${config.reconnectWindowMs}ms -> backoff ${verdict.retryAfterMs}ms (level ${verdict.level})`);
              socket.emit('device:throttled', { retry_after_ms: verdict.retryAfterMs, reason: 'reconnect_rate' });
              // nextTick disconnect so the throttle notice flushes first.
              process.nextTick(() => { try { socket.disconnect(true); } catch (_) { /* */ } });
              return;
            }
          }

          // #148 patch2: SESSION-SETTLE debounce. A device opening duplicate/rapid sockets
          // must converge on ONE live connection and stay online, not churn through evictions
          // (the reconnect-throttle's 30s post-restart warm-up skips this — this does NOT).
          // If a LIVE incumbent exists and we accepted a socket for this device within the
          // settle window, soft-refuse THIS duplicate and keep the incumbent.
          // LIVENESS SAFEGUARD (load-bearing): only hold when the incumbent socket is actually
          // in the namespace — a dead/half-open incumbent is replaced below, NEVER stranding
          // the device offline. Soft refusal (paired-safe), never a quarantine.
          const priorConn = heartbeat.getConnection(device_id);
          const incumbentAlive = !!(priorConn && priorConn.socketId !== socket.id && deviceNs.sockets.has(priorConn.socketId));
          if (sessionSettle.shouldHold(device_id, incumbentAlive)) {
            logCoalescer.record(`settle:${device_id}`, `[settle] device ${device_id} keeping live incumbent ${priorConn.socketId}; soft-refusing duplicate ${socket.id}`);
            evictedSockets.add(socket.id);   // this refused socket's disconnect must NOT touch device state
            socket.emit('device:throttled', { retry_after_ms: config.sessionSettleWindowMs, reason: 'session_settle' });
            process.nextTick(() => { try { socket.disconnect(true); } catch (_) { evictedSockets.delete(socket.id); } });
            return;
          }
          /*
           * 3.0 PING-PONG GUARD (lib/mirrors.js). Different installs on one link become mirrors;
           * what can still alternate is one display claimed by two live sockets of the SAME
           * identity (two tabs of one link in one browser profile, a cloned install). Each register
           * would evict the other for ever. After a burst of such evictions keep the live incumbent
           * and soft-refuse the newcomer, with a reason, through the same throttle the players
           * already honour.
           */
          const incumbentFresh = incumbentAlive && (Date.now() - (priorConn.lastHeartbeat || 0) < MIRROR_LIVE_MS);
          if (incumbentFresh) {
            const pp = mirrors.pingPongVerdict(device_id);
            if (pp.refuse) {
              logCoalescer.record(`pingpong:${device_id}`, `[ping-pong] device ${device_id} is open in two places with one identity; keeping ${priorConn.socketId}, refusing ${socket.id}`);
              evictedSockets.add(socket.id);
              socket.emit('device:throttled', { retry_after_ms: pp.retryAfterMs, reason: 'display_open_elsewhere' });
              process.nextTick(() => { try { socket.disconnect(true); } catch (_) { evictedSockets.delete(socket.id); } });
              return;
            }
            mirrors.noteEviction(device_id);
          }

          currentDeviceId = device_id;
          socket.data.trafficDeviceId = device_id;
          authenticated = true;
          // Cancel any pending offline timer - device is back in the grace window
          if (pendingOfflines.has(device_id)) {
            clearTimeout(pendingOfflines.get(device_id));
            pendingOfflines.delete(device_id);
          }
          evictPriorSocket(device_id, socket.id);
          sessionSettle.accepted(device_id);   // #148 patch2: (re)arm the settle window on an accepted connection
          db.prepare("UPDATE devices SET status = 'online', last_heartbeat = strftime('%s','now'), ip_address = ?, updated_at = strftime('%s','now'), offline_reason = NULL, offline_reason_at = NULL, offline_detail = NULL WHERE id = ?")
            .run(getClientIp(socket), device_id);

          // #143: past the validateDeviceToken gate above the stored token is
          // guaranteed non-null, so we just echo it back. The old "mint a token for a
          // null-token device" path is removed — that was the re-provisioning vector.
          const tokenToSend = device.device_token;

          // An EMPTY device_info means "I have nothing new to tell you", not "wipe what you know".
          // The web/BrightSign player's refresh-register sends `device_info: {}` on a 300s timer,
          // and `{}` is truthy — so every five minutes applyDeviceInfo, which is a blind full-row
          // overwrite with no per-field presence check, bound `undefined` for all 17 columns.
          // better-sqlite3 stores those as NULL rather than throwing, so the write succeeded:
          // android_version, app_version, screen_width/height, render_*, ota_*, tier, the four
          // capability flags and the four volume/brightness columns were all nulled. Fleet view,
          // resolution diagnostics and version-based logic read blank for exactly the client family
          // that cannot be inspected any other way. The code around this already anticipates the
          // shape — recordReconnect/persistIdentity are gated behind `if (!isPlaylistRefresh)` —
          // this call was the one that was not.
          if (device_info && Object.keys(device_info).length > 0) applyDeviceInfo(device_id, device_info);
          // AFTER applyDeviceInfo, and unconditionally: these fields ride the top level of the
          // register payload, not device_info, so the emptiness guard above does not apply to
          // them. The function no-ops when the panel reports none of them.
          applyHardwareIdentity(device_id, data);
          // Same reasoning, same unconditional call: capabilities ride the top level and the
          // function no-ops when the panel declares nothing.
          applyCapabilities(device_id, data, socket);

          heartbeat.registerConnection(device_id, socket.id);
          // #134: a same-socket re-register is a playlist REFRESH (~45-60s), NOT a reconnect and NOT
          // a new identity. Match the existing !isPlaylistRefresh gates (:486/:605): don't count it as
          // churn (A2 — else healthy refreshers cross DEGRADED_RECONNECTS and show Degraded) and don't
          // re-write identity (A1 — else a sync UPDATE + WAL churn every ~45-60s per device).
          if (!isPlaylistRefresh) {
            heartbeat.recordReconnect(device_id); screenVerify.noteReconnect(device_id);     // genuine reconnect only
            persistIdentity(device_id, data);         // change-detected write (see persistIdentity)
          }
          socket.join(device_id);
          // The device just proved its identity (device_token, timing-safe). Clear any OTA
          // rate-backoff held against it: /api/update/check is unauthenticated and takes a
          // caller-supplied ?device_id=, so that bucket can have been burned by anyone who
          // merely knows this UUID. A genuine reconnect is the proof that lets us forgive it.
          // ⚠️ AUDIT F17: forgive clears RATE state only. It runs on every accepted register, so if
          // it also cleared the #341 no-progress counter (it used to) a display in the reinstall
          // loop reset that counter on each post-install reconnect and was offered forever.
          try { require('../lib/ota-breaker').forgiveDevice(device_id); } catch (_) { /* non-fatal */ }
          // #962: a screen that is still unclaimed keeps its code, so it keeps its QR deep link too.
          const pairLinkOut = !device.user_id && device.pairing_code ? pairLink.forSocket(device.pairing_code, socket.handshake) : null;
          // QA tv2-1: an UNCLAIMED screen that reconnects with its id/token is still provisioning. It
          // used to be told 'online', and the Tizen app (which shows its pairing card only on
          // 'provisioning') then booted to an empty stage with no code to claim after a power cycle.
          // Every other player keys off its own paired flag (web, Android, native, BrightSign, SSSP3)
          // or treats 'provisioning' as "not paired" (Roku), which is exactly true here. A claimed
          // screen still gets 'online' and the device:paired below.
          socket.emit('device:registered', { device_id, device_token: tokenToSend, status: device.user_id ? 'online' : 'provisioning', pair_link: pairLinkOut || undefined,
            signs: process.env.SIGNER_SOCKET ? true : undefined });   // the page inside an app then changes to the copy packed in that app (player/signed.js)
          // 3.0 screen share: remember the address this screen reaches us on (its QR) and send its
          // meeting-room code if it shows one. No-op for every screen with the code off.
          try { require('../lib/screen-share').onDeviceRegistered(device_id, socket.handshake); } catch (_) { /* never block register */ }
          // #143: a device paired/claimed server-side (user_id set) that RECONNECTS must be told
          // it's paired — the app leaves the Connect page ONLY on 'device:paired' (web: hides the
          // setup screen; Android ProvisioningActivity.onPaired -> MainActivity). The
          // /api/provision/pair endpoint pushes device:paired to a LIVE socket at pair time
          // (server.js), but a screen paired while disconnected — or that reconnects after pairing
          // — never received it and sat on the Connect page forever showing the URL (Bold #143).
          // Re-send the exact event the client already listens for; no client change needed.
          if (device.user_id) {
            socket.emit('device:paired', { device_id, name: device.name || 'Display', settings_pin: device.settings_pin || undefined, brand: playerBrandForDevice(db, device_id) });
            require('../lib/content-signing').confirmPin(device_id, device.settings_pin, (p) => socket.emit('device:settings-pin', p));
          }
          logDeviceStatus(device_id, 'online');
          // Resolve the active schedule before *any* reconnect playlist can be generated.
          // flushQueue rebuilds its pending marker on demand, so its position matters.
          // This prevents an offline Samsung from briefly activating its stale base playlist
          // while it waits for the normal one-minute scheduler sweep.
          if (capsLib.supports(device, 'offline.schedule_plan')) {
            require('../services/scheduler').evaluateSchedules(io, undefined, { skipReboots: true, deviceId: device_id, noPush: true });
          }
          // Flush any commands/playlist-updates queued while this device was offline.
          commandQueue.flushQueue(deviceNs, device_id, buildPlaylistPayload);
          // #720: the screen's managed Wi-Fi list, every connect (a change made while it was offline
          // lands here). Only on this, the direct path: a replica holds no rows and must never send
          // an empty list (lib/device-wifi.js). push() itself checks the capability and the TLS gate.
          try { require('../lib/device-wifi').push(io, device_id); } catch (e) { console.warn(`[wifi] connect push for ${device_id} failed: ${e.message}`); }

          // If this device is part of a wall, re-evaluate leadership.
          // Preferred leader = online member with smallest (canvas_x +
          // canvas_y), falling back to grid 0,0. If the original leader
          // (top-left tile) is back, they reclaim the role and peers re-sync.
          if (device.wall_id) {
            try {
              const wall = db.prepare('SELECT * FROM video_walls WHERE id = ?').get(device.wall_id);
              if (wall) {
                const candidates = db.prepare(`
                  SELECT vwd.device_id, vwd.canvas_x, vwd.canvas_y, vwd.grid_col, vwd.grid_row
                  FROM video_wall_devices vwd
                  JOIN devices d ON d.id = vwd.device_id
                  WHERE vwd.wall_id = ? AND d.status = 'online'
                `).all(wall.id);
                if (candidates.length > 0) {
                  const score = (c) => (c.canvas_x ?? c.grid_col * 320) + (c.canvas_y ?? c.grid_row * 180);
                  candidates.sort((a, b) => score(a) - score(b));
                  const preferredLeader = candidates[0].device_id;
                  if (wall.leader_device_id !== preferredLeader) {
                    db.prepare('UPDATE video_walls SET leader_device_id = ? WHERE id = ?').run(preferredLeader, wall.id);
                    console.log(`Wall ${wall.id} leader reassigned to ${preferredLeader} on reconnect`);
                    // Re-push payload to every member so role flags refresh.
                    const members = db.prepare('SELECT device_id FROM video_wall_devices WHERE wall_id = ?').all(wall.id);
                    for (const m of members) {
                      if (m.device_id !== device_id) {
                        commandQueue.queueOrEmitPlaylistUpdate(deviceNs, m.device_id, buildPlaylistPayload);
                      }
                    }
                  }
                }
              }
            } catch (e) { console.error('Wall leader reclaim failed:', e.message); }
          }

          // #group-sync: on (re)connect of a sync-group member, re-push the payload to the OTHER
          // sync-eligible members so their is_leader flag refreshes — this self-heals leadership
          // when the pinned leader returns or a first-online fallback takes over. The effective
          // leader is COMPUTED (resolveGroupLeader), never persisted, so the operator's pin is
          // preserved. The connecting device gets its own payload below.
          try {
            const syncGroups = db.prepare(`
              SELECT g.id, g.sync_enabled, g.playlist_id FROM device_groups g
              JOIN device_group_members dgm ON dgm.group_id = g.id
              WHERE dgm.device_id = ? AND g.sync_enabled = 1 AND g.playlist_id IS NOT NULL
            `).all(device_id);
            for (const group of syncGroups) {
              // Every cohort (regression-p3-4): a split group has a leader in each.
              const seen = new Set();
              for (const key of corpResolve.groupSyncKeys(db, group)) {
                for (const m of groupSyncMembers(group, String(key).split('|')[0])) {
                  if (m.id !== device_id && !seen.has(m.id)) { seen.add(m.id); commandQueue.queueOrEmitPlaylistUpdate(deviceNs, m.id, buildPlaylistPayload); }
                }
              }
            }
          } catch (e) { console.error('Group sync re-push failed:', e.message); }

          // Check subscription/trial status before sending playlist
          sendPlaylist(socket, device_id, buildPlaylistPayload(device_id));

          emitToDeviceWorkspace(dashboardNs, device_id, 'dashboard:device-status', { device_id, status: 'online' });
          // Only log a genuine reconnect (new socket). Same-socket periodic refreshes stay
          // quiet so the log reflects real connection events, not the 45s refresh cadence.
          if (!isPlaylistRefresh) logCoalescer.record('device-reconnected', `Device reconnected: ${device_id}`);
          return;
        }

        // Device ID not found in database - tell device to re-provision
        console.log(`Device ${device_id} not found in database, sending unpaired`);
        socket.emit('device:unpaired', { reason: 'not_found' });
        return;
      }

      if (pairing_code) {
        // New device registering with pairing code — generate a device_token
        const id = uuidv4();
        const newToken = generateDeviceToken();

        // #146 scale-hardening: a DB error on this INSERT must reject THIS device's
        // registration, never throw out of the handler. The likely error is a UNIQUE
        // pairing_code collision when many devices provision at once (client-supplied
        // 6-digit codes collide by birthday paradox), but ANY error counts. An
        // unhandled throw in a socket handler escalates to uncaughtException ->
        // logFatalAndExit -> the WHOLE server exits and every device drops — one
        // colliding code crash-looped the fleet in the load test. Catch it, log, and
        // tell just this device to retry. currentDeviceId/authenticated are set only
        // AFTER the row exists, so a failed insert leaves no half-authenticated socket.
        try {
          insertProvisioningRow({ id, pairing_code, token: newToken, ip: getClientIp(socket), device_info });
          // ⚠️ NOW, not at the first post-pairing reconnect: the pairing claim acts on what the
          // screen can do (it sends set_timezone to a display that declares system.time), and
          // without this every new screen looked like its platform's baseline at that moment.
          applyCapabilities(id, data, socket);
        } catch (e) {
          console.warn(`Provisioning rejected from ${getClientIp(socket)}: ${e.message}`);
          socket.emit('device:auth-error', { error: 'Registration failed, please retry.', reason: 'register_failed', retry: true });
          return;
        }
        currentDeviceId = id;
        authenticated = true;

        // #150: relink the fingerprint to the NEW device row (the fingerprint block above
        // leaves device_id NULL on a post-delete re-pair) so the settings key is reliable.
        //
        // ⚠️ AUDIT F07: the settings RESTORE no longer runs here. This row was just INSERTed with
        // no workspace_id, so applyToDevice's "same workspace only" guard could never fire and
        // the previous tenant's playlist/layout/default content/team landed on the unclaimed row
        // — then survived the claim into a DIFFERENT tenant. The claim (/api/provision/pair)
        // calls deviceSettings.restoreOnClaim once the row is in its workspace; the link written
        // here is what it keys on.
        if (fingerprint) {
          try {
            db.prepare("INSERT INTO device_fingerprints (fingerprint, device_id, last_seen, hw_fingerprint) VALUES (?, ?, strftime('%s','now'), ?) ON CONFLICT(fingerprint) DO UPDATE SET device_id = excluded.device_id, last_seen = excluded.last_seen, hw_fingerprint = COALESCE(excluded.hw_fingerprint, device_fingerprints.hw_fingerprint)")
              .run(fingerprint, id, hw_fingerprint || null);
          } catch (e) { console.warn(`[#150] fingerprint relink failed for ${id}: ${e.message}`); }
        }

        heartbeat.registerConnection(id, socket.id);
        persistIdentity(id, data);   // FIX 3: capture v4 identity on first provision (degrades for old clients)
        socket.join(id);
        // #962: the dashboard deep link + its QR, drawn beside the code (lib/pair-link.js). Null when
        // this server has no public address a phone could reach; the player then shows the code alone.
        socket.emit('device:registered', { device_id: id, device_token: newToken, status: 'provisioning',
          pair_link: pairLink.forSocket(pairing_code, socket.handshake) || undefined });

        // Newly-provisioned devices have no workspace_id yet (they'll get one
        // on pair claim). emitToDeviceWorkspace silently drops when there's no
        // workspace; that's safer than the previous platform-wide broadcast.
        // Dashboards refresh /api/devices/unassigned on poll for the
        // platform_admin pairing view.
        emitToDeviceWorkspace(dashboardNs, id, 'dashboard:device-added',
          require('../lib/device-sanitize').stripDeviceSecretsForList(db.prepare('SELECT * FROM devices WHERE id = ?').get(id)));
        console.log(`New device registered: ${id}`);
      }
    });

    // Require authentication for all events after register
    function requireDeviceAuth() {
      if (!authenticated || !currentDeviceId) {
        // retry:true says "register again", not "your identity is bad": a client must not forget its
        // pairing over this. Queued events reaching a fresh socket ahead of register land here.
        socket.emit('device:auth-error', { error: 'Not authenticated. Send device:register first.', reason: 'not_registered', retry: true });
        return false;
      }
      return true;
    }

    // #160: lightweight device_info refresh (e.g. after a volume/brightness change) — updates the
    // reported fields WITHOUT a full re-register (no playlist re-push / no reconnect side effects).
    /*
     * Every post-register event: the same guard, then the shared applier. The heartbeat keeps its
     * pre-auth ack (a KNOWN device's watchdog stays armed mid-reconnect) exactly as before.
     */
    /*
     * Scale-out C2: what a replica keeps for itself while forwarding. Only the mirror's VOLATILE
     * columns (the ones device-summary already writes) and its own dashboard relays — never a
     * telemetry row, never a play_logs row: those are the primary's, and arrive there through the
     * forwarded event.
     */
    function localMirrorSideEffects(kind, deviceId, data) {
      if (kind === 'heartbeat') {
        heartbeat.updateHeartbeat(deviceId);
        if (deviceExists(deviceId)) {
          const prev = db.prepare('SELECT status FROM devices WHERE id = ?').get(deviceId);
          db.prepare("UPDATE devices SET status = 'online', last_heartbeat = strftime('%s','now') WHERE id = ?").run(deviceId);
          emitToDeviceWorkspace(dashboardNs, deviceId, 'dashboard:device-status', { device_id: deviceId, status: 'online', liveness: heartbeat.livenessFor(deviceId), telemetry: data && data.telemetry });
          if (prev && prev.status !== 'online') logCoalescer.record(`replica-online:${deviceId}`, `[replica] ${deviceId} back online`);
        }
        return;
      }
      if (kind === 'playback-state') return emitToDeviceWorkspace(dashboardNs, deviceId, 'dashboard:playback-state', playbackStateFor(deviceId, data));
      if (kind === 'content-ack') return emitToDeviceWorkspace(dashboardNs, deviceId, 'dashboard:content-ack', { device_id: deviceId, content_id: data && data.content_id, status: data && data.status });
      if (kind === 'shell-result') return emitToShellUsers(dashboardNs, deviceId, 'dashboard:shell-result', { device_id: deviceId, cmd: String((data && data.cmd) || '').slice(0, 500), output: String((data && data.output) || '').slice(0, 8000), exit: data && data.exit });
      if (kind === 'log') return emitToShellUsers(dashboardNs, deviceId, 'dashboard:device-log', { device_id: deviceId, tag: String((data && data.tag) || '').slice(0, 64), level: String((data && data.level) || 'd').slice(0, 8), message: String((data && data.message) || '').slice(0, 2000), ts: Date.now() });
      if (kind === 'screenshot' && data && data.image_b64) return ingestScreenshot(deviceId, data.image_b64);
      if (kind === 'play-event' && data && data.event === 'play_start') {
        return emitToDeviceWorkspace(dashboardNs, deviceId, 'dashboard:playback-progress', {
          device_id: deviceId, content_id: data.content_id || null, content_name: data.content_name || null,
          duration_sec: typeof data.duration_sec === 'number' && data.duration_sec > 0 ? data.duration_sec : null, started_at: Date.now(),
        });
      }
    }
    function dispatch(kind, data) {
      if (!requireDeviceAuth()) return;
      const claimed = data && data.device_id;
      // A forged / mismatched id is a no-op, as every handler always treated it.
      if (claimed && claimed !== currentDeviceId) return;
      if (viaEdge) return playerTermination.forwardEvent(db, viaEdge, currentDeviceId, kind, data, ctx, localMirrorSideEffects);
      EVENT_APPLIERS[kind](currentDeviceId, data, ctx);
    }

    socket.on('device:info', (data) => dispatch('info', data));

    /*
     * Esc + settings PIN at the panel. Authenticated exactly like every other player event — through
     * dispatch(), which requires the device token and no-ops a mismatched device_id.
     *
     * ⚠️ NOT FORWARDED FROM A REPLICA, and it is the one player event that is not. Every other kind
     * here reports something (a heartbeat, a crash, a play) and the primary is free to believe a
     * peer relaying it. This one CHANGES the pairing state of a screen, and a replica holding a
     * scoped write grant should not gain "unpair any screen in these workspaces" as a side effect of
     * gaining "relay what these screens report". It is also excluded from PLAYER_EVENT_KINDS so the
     * mesh door refuses it outright rather than depending on this guard alone.
     *
     * The cost is stated rather than hidden: on a replica-attached screen the local wipe still
     * happens — that is what the operator asked for and it is what prevents the fingerprint reclaim
     * — but the primary is never told, no ack comes back, and the player says so on the console. The
     * old row is then left paired-looking until someone removes it from the dashboard.
     */
    socket.on('device:self-unpair', (data) => {
      if (viaEdge) {
        console.warn('[unpair] refusing to relay a self-unpair through a replica — unpair from the dashboard');
        return;
      }
      dispatch('self-unpair', data);
    });

    /*
     * Talk session state, relayed straight to the dashboards watching this screen.
     *
     * ⚠️ NOT a dispatch(): this writes nothing. It is a transient fact about a session in progress —
     * most usefully `listen_only_no_mic`, which is how an operator learns the screen they just opened
     * 2-way Talk on has no microphone. Routing it through EVENT_APPLIERS would make it a device-row
     * mutation and a second writer on a replica, for a value that is meaningless a minute later.
     *
     * Workspace-scoped like every other dashboard relay, so a talk state cannot leak to an operator
     * in another tenant who happens to have a socket open.
     */
    socket.on('device:talk-state', (data) => {
      // Authenticated and identity-checked exactly like every other player event: the socket's own
      // device id wins, and a forged one in the payload is a no-op rather than a way to speak as
      // another screen.
      if (!requireDeviceAuth()) return;
      const claimed = data && data.device_id;
      if (claimed && claimed !== currentDeviceId) return;
      const state = data && typeof data.state === 'string' ? data.state.slice(0, 40) : null;
      if (!state) return;
      emitToDeviceWorkspace(_dashboardNsRef, currentDeviceId, 'dashboard:talk-state', {
        device_id: currentDeviceId,
        state,
        reason: data && typeof data.reason === 'string' ? data.reason.slice(0, 120) : null,
      });
    });

    socket.on('device:trigger-status', (data) => dispatch('trigger-status', data));
    socket.on('device:cache-status', (data) => dispatch('cache-status', data));
    socket.on('device:wifi-result', (data) => dispatch('wifi-result', data));

    socket.on('device:heartbeat', (data) => {
      const { device_id } = data || {};
      // v4 PRIMARY + FIX 1 — UNIFORM ACK, BEFORE the auth guard (see EVENT_APPLIERS.heartbeat for the
      // rest). The server is the time authority for group sync; on a replica that is the replica.
      if (liveness.ackableHeartbeat(currentDeviceId, device_id, deviceExists) || (viaEdge && currentDeviceId && device_id === currentDeviceId)) {
        socket.emit('device:heartbeat-ack', { server_ms: Date.now(), client_ms: data?.client_ms ?? null });
      }
      dispatch('heartbeat', data);
    });

    /*
     * A quick clock check for the screens of a wall played as one TV: the heartbeat's comes every 15 s, too
     * seldom to hold several screens within a few milliseconds. Answers only a paired socket, and no
     * more than 20 a second from one. Players send it only while on such a wall.
     */
    let clockWindow = 0, clockCount = 0;
    socket.on('device:clock', (data) => {
      const now = Date.now();
      if (!currentDeviceId || !data || !Number.isFinite(data.t)) return;
      if (now - clockWindow > 1000) { clockWindow = now; clockCount = 0; }
      if (++clockCount > 20) return;
      socket.emit('device:clock-ack', { t: data.t, server_ms: now });
    });

    socket.on('device:screenshot', (data) => dispatch('screenshot', data));

    socket.on('device:http-result', (data) => dispatch('http-result', data));

    /*
     * The answer to an ONVIF relay request (lib/onvif/relay.js). Not through dispatch(): nothing is
     * applied or forwarded, it resolves the request THIS process is waiting on, and handleResult
     * ignores it unless it answers a request made to this very screen.
     */
    socket.on('device:onvif-result', (data) => {
      if (!requireDeviceAuth()) return;
      require('../lib/onvif/relay').handleResult(currentDeviceId, data);
    });

    socket.on('device:shell-result', (data) => dispatch('shell-result', data));

    socket.on('device:content-ack', (data) => dispatch('content-ack', data));

    socket.on('device:playback-state', (data) => dispatch('playback-state', data));

    socket.on('device:log', (data) => dispatch('log', data));

    socket.on('device:ota-status', (data) => dispatch('ota-status', data));

    socket.on('device:os-health', (data) => dispatch('os-health', data));

    /*
     * ⚠️ device:exit is sent AS THE SOCKET DIES, and socket.io would drop it.
     *
     * socket.io's Socket#dispatch defers every event handler by a process.nextTick and then
     * ignores the event if the socket is no longer connected ("ignore packet received after
     * disconnection", node_modules/socket.io/dist/socket.js). A dying app writes its exit frame
     * and then its close (a namespace DISCONNECT, or just the TCP FIN) back to back; when both land
     * in one read — routine on a loaded server — the DISCONNECT is handled synchronously in
     * between, the socket is closed before the deferred handler runs, and the announced reason is
     * silently lost. The offline transition then records 'silent' for an app that told us it
     * crashed.
     *
     * onAny listeners run SYNCHRONOUSLY on receipt, before that deferral, so the exit is noted
     * here and applied by the 'disconnect' handler if the normal handler never got to it. The
     * normal path is unchanged and still wins when it runs; received-vs-dispatched counters (not a
     * cleared flag) so an earlier exit's handler cannot swallow a later, dropped one. Nothing here makes a VIOLENT death
     * look announced: only a device:exit frame this socket actually received is ever applied.
     */
    let exitsReceived = 0, exitsDispatched = 0, lastExitData;
    socket.onAny((event, data) => { if (event === 'device:exit') { exitsReceived++; lastExitData = data; } });
    socket.on('device:exit', (data) => { exitsDispatched++; dispatch('exit', data); });
    function applyUndispatchedExit() {
      if (exitsReceived <= exitsDispatched) return;
      exitsDispatched = exitsReceived;
      try { dispatch('exit', lastExitData); } catch (e) { console.warn(`[exit] late exit for ${currentDeviceId}: ${e && e.message}`); }
    }

    socket.on('device:event', (data) => dispatch('event', data));

    socket.on('device:connectivity-report', (data) => dispatch('connectivity-report', data));

    socket.on('device:play-event', (data) => dispatch('play-event', data));

    socket.on('device:kiosk-sessions', (data) => dispatch('kiosk-sessions', data));
    socket.on('device:audience', (data) => dispatch('audience', data));

    /*
     * Interactive terminal output (lib/pty-relay.js). NOT a dispatch(): it writes nothing, is never
     * forwarded to a primary (a PTY is only ever opened to a screen attached to THIS process), and
     * must reach exactly one dashboard socket rather than the workspace room every applier emits to.
     * The relay drops a frame whose session is not on currentDeviceId — the socket's own
     * authenticated id, never one from the payload.
     */
    socket.on('device:pty-data', (data) => {
      if (!requireDeviceAuth()) return;
      require('../lib/pty-relay').relay().fromDeviceData(currentDeviceId, data);
    });
    socket.on('device:pty-exit', (data) => {
      if (!requireDeviceAuth()) return;
      require('../lib/pty-relay').relay().fromDeviceExit(currentDeviceId, data);
    });


    // Video wall sync relay. Sender must be a member of the wall it claims —
    // otherwise an authenticated device could inject sync packets into a wall
    // it doesn't belong to (jitter/DoS that wall's playback). Exclusion uses
    // currentDeviceId, never the client-supplied data.device_id.
    socket.on('wall:sync', (data) => {
      if (!requireDeviceAuth()) return;
      if (!data?.wall_id) return;
      const isMember = db.prepare(
        'SELECT 1 FROM video_wall_devices WHERE wall_id = ? AND device_id = ?'
      ).get(data.wall_id, currentDeviceId);
      if (!isMember) return;
      /*
       * ⚠️ ONLY THE LEADER SETS THE WALL'S POSITION. Membership alone let any panel of the wall —
       * one whose device token leaked, say — broadcast its own index and position, and every
       * follower jumped to it. Players only send when wall_config.is_leader, so a real wall loses
       * nothing; the sync-request handler below already looks the leader up the same way.
       */
      const leader = db.prepare('SELECT leader_device_id FROM video_walls WHERE id = ?').get(data.wall_id);
      if (!leader || leader.leader_device_id !== currentDeviceId) return;
      const wallDevices = db.prepare(
        'SELECT device_id FROM video_wall_devices WHERE wall_id = ? AND device_id != ?'
      ).all(data.wall_id, currentDeviceId);
      // Stamp device_id with the authenticated id so followers can trust it.
      const payload = { ...data, device_id: currentDeviceId };
      for (const wd of wallDevices) {
        deviceNs.to(wd.device_id).emit('wall:sync', payload);
      }
    });

    // A follower asks for an immediate position update from the leader.
    // Used on (re)connect so the follower doesn't drift for ~1s waiting on
    // the next periodic wall:sync tick. Server forwards only to the leader,
    // and only when the requester is actually a member of the named wall.
    socket.on('wall:sync-request', (data) => {
      if (!requireDeviceAuth()) return;
      if (!data?.wall_id) return;
      const isMember = db.prepare(
        'SELECT 1 FROM video_wall_devices WHERE wall_id = ? AND device_id = ?'
      ).get(data.wall_id, currentDeviceId);
      if (!isMember) return;
      const wall = db.prepare('SELECT leader_device_id FROM video_walls WHERE id = ?').get(data.wall_id);
      if (!wall?.leader_device_id || wall.leader_device_id === currentDeviceId) return;
      deviceNs.to(wall.leader_device_id).emit('wall:sync-request', {
        wall_id: data.wall_id,
        requested_by: currentDeviceId,
      });
    });

    // #group-sync: leader broadcasts its index+position; relay to the OTHER sync-eligible members
    // (same group_id AND on the group's shared playlist — the playlist-match guard). Mirrors
    // wall:sync. The device_id is stamped with the authenticated id so followers can trust it.
    // Sender must be an eligible member: in the group (m2m) AND on the group's shared playlist.
    function groupSenderEligible(group) {
      // Resolved playlist, for the same reason as groupSyncMembers: the raw column is stale for
      // any device that inherits, and this guard decides whose sync broadcasts are trusted. Keyed on
      // the SYNC KEY (critique R2: this fourth reader was the one first missed), so a group whose
      // members play head office's playlist can relay at all.
      return corpResolve.isSyncMember(db, group, currentDeviceId);
    }

    socket.on('group:sync', (data) => {
      if (!requireDeviceAuth()) return;
      if (!data?.group_id) return;
      const group = db.prepare('SELECT id, sync_enabled, playlist_id, leader_device_id FROM device_groups WHERE id = ?').get(data.group_id);
      if (!groupSenderEligible(group)) return;
      /*
       * ONLY THE ELECTED LEADER SETS THE GROUP'S POSITION, as wall:sync does. Membership alone let
       * any member (one whose device token leaked, say) broadcast its own index and position, and
       * every follower jumped to it. Players emit only when group_sync.is_leader, and is_leader comes
       * from this same resolveGroupLeader, so a real group loses nothing. Only the fields the
       * players send and read are relayed, never the sender's whole object.
       */
      // Within the sender's own cohort (regression-p3-4): its leader, and only its members.
      const cohort = corpResolve.resolvedPlaylistOf(db, currentDeviceId);
      if (resolveGroupLeader(group, cohort) !== currentDeviceId) return;
      const payload = {
        group_id: group.id,
        device_id: currentDeviceId,
        content_id: typeof data.content_id === 'string' ? data.content_id : null,
      };
      if (Number.isInteger(data.current_index)) payload.current_index = data.current_index;
      if (Number.isFinite(data.position_sec)) payload.position_sec = data.position_sec;
      if (Number.isFinite(data.sent_at)) payload.sent_at = data.sent_at;
      for (const m of groupSyncMembers(group, cohort)) {
        if (m.id !== currentDeviceId) deviceNs.to(m.id).emit('group:sync', payload);
      }
    });

    // A follower asks the current leader for an immediate position update (on (re)connect, so it
    // doesn't drift a tick). Forwarded only to the group's elected leader, only from an eligible member.
    socket.on('group:sync-request', (data) => {
      if (!requireDeviceAuth()) return;
      if (!data?.group_id) return;
      const group = db.prepare('SELECT id, sync_enabled, playlist_id, leader_device_id FROM device_groups WHERE id = ?').get(data.group_id);
      if (!groupSenderEligible(group)) return;
      const leaderId = resolveGroupLeader(group, corpResolve.resolvedPlaylistOf(db, currentDeviceId));
      if (!leaderId || leaderId === currentDeviceId) return;
      deviceNs.to(leaderId).emit('group:sync-request', { group_id: group.id, requested_by: currentDeviceId });
    });

    socket.on('disconnect', (reason) => {
      // Offline-cause log: capture socket.io's disconnect reason (transport_close /
      // ping_timeout / transport_error / ...) and normalize it to a category token now,
      // while it's in scope; the offline transition below (deferred by the debounce
      // timer) uses it as the fallback offline reason when the device sent no explicit
      // exit signal this session. Falls back to 'silent' when absent.
      const socketOfflineReason = incidentClassify.normalizeDisconnectReason(reason);
      // Interactive terminals end with the socket that carried them — BEFORE the eviction and
      // stale-socket early returns below, because an evicted socket's sessions are just as dead.
      // Scoped to THIS socket id inside the relay, so a late disconnect cannot end a session the
      // screen's newer socket opened. Immediate, not debounced: a terminal that looks alive for the
      // offline debounce window swallows keystrokes into nothing.
      if (currentDeviceId) {
        try { require('../lib/pty-relay').relay().deviceGone(currentDeviceId, socket.id); } catch (_) { /* never block the offline path */ }
      }
      // #146: this socket was force-evicted by a newer registration for the same
      // device. The new socket owns the device now (or is mid-register), so this
      // disconnect must NOT arm an offline timer — doing so was the self-reset race
      // that re-marked just-reconnected devices offline. The map-based stale guard
      // below can't catch it because eviction runs before the new socket is in the
      // map. Drain the flag and bail. (delete() returns true iff it was present.)
      if (evictedSockets.delete(socket.id)) return;

      if (!currentDeviceId) return;
      /*
       * #307: whatever this device had open, this process is no longer the thing that will close
       * it — the play is stranded, and #299's closeStrandedPlays repairs it from the database on
       * the next play_start. Holding the rowid would only risk closing a row a LATER session
       * legitimately reopened.
       */
      openPlayRow.delete(currentDeviceId); playLogAtBeforeOpen.delete(currentDeviceId); openOverlayRow.delete(currentDeviceId);

      // Stale-disconnect guard: a newer socket already took over this device_id
      // via eviction. Skip the offline transition entirely - don't even start a
      // debounce timer.
      const activeConn = heartbeat.getConnection(currentDeviceId);
      if (activeConn && activeConn.socketId !== socket.id) {
        console.log(`Stale disconnect for ${currentDeviceId} (socket ${socket.id}); active is ${activeConn.socketId}, skipping offline`);
        return;
      }

      // An exit frame that arrived with the close and that socket.io is about to drop (see
      // applyUndispatchedExit). Applied here, before the timer is armed, so the offline transition
      // below keeps the reason the app announced. After the guards above on purpose: an evicted or
      // superseded socket's late exit must not label a device a newer socket now owns.
      applyUndispatchedExit();

      const deviceId = currentDeviceId;
      const closingSocketId = socket.id;
      // 3.0 screen share: a share cannot outlive the screen's connection, and its code means nothing
      // now. Immediate (not debounced) for the pty reason above: a share that looks alive for the
      // debounce window is a sharer presenting to a dark TV. After the stale/evicted guards, so a
      // newer socket's share is not ended by an old socket's late disconnect.
      try { require('../lib/screen-share').deviceGone(deviceId); } catch (_) { /* never block the offline path */ }
      console.log(`Device disconnected: ${deviceId} (offline transition deferred ${OFFLINE_DEBOUNCE_MS}ms)`);
      // The heartbeat sweep pauses when many registered screens drop at once (a mass reconnect).
      heartbeat.noteDeviceDisconnect();
      // ...and a reconnect report whose gap began in such a burst is OUR maintenance, not the site's.
      try { reconnectBursts.noteDisconnect(Date.now(), heartbeat.getConnectedCount()); } catch (_) { /* best effort */ }

      // Defensive: clear any existing timer for this device. Shouldn't happen
      // (register would have cleared it), but if two disconnects fire in
      // sequence we want the second to refresh the window, not double up.
      if (pendingOfflines.has(deviceId)) clearTimeout(pendingOfflines.get(deviceId));

      const edgeAtClose = viaEdge;
      pendingOfflines.set(deviceId, setTimeout(() => {
        if (edgeAtClose) {
          /*
           * Scale-out C2: the debounce ran HERE, so the primary gets one 'offline' and applies its
           * transition; the mirror's volatile columns follow so this node's fleet page agrees.
           */
          pendingOfflines.delete(deviceId);
          const activeNow = heartbeat.getConnection(deviceId);
          if (activeNow && activeNow.socketId !== closingSocketId) return;
          heartbeat.removeConnection(deviceId);
          if (deviceExists(deviceId)) {
            db.prepare("UPDATE devices SET status = 'offline', updated_at = strftime('%s','now') WHERE id = ?").run(deviceId);
            emitToDeviceWorkspace(dashboardNs, deviceId, 'dashboard:device-status', { device_id: deviceId, status: 'offline', liveness: 'offline' });
          }
          playerTermination.forwardEvent(db, edgeAtClose, deviceId, 'offline', { device_id: deviceId, reason: socketOfflineReason }, ctx, null);
          return;
        }
        EVENT_APPLIERS.offline(deviceId, { reason: socketOfflineReason }, { closingSocketId, source: 'local', reply: () => {} });
      }, OFFLINE_DEBOUNCE_MS));
    });
  });

  return deviceNs;
};

// #146 test hooks — read-only views of the internal offline-timer / eviction state,
// so the cause-1 re-arm race (evicted socket arming an offline timer for a
// just-reconnected device) is test-PROVEN, not just correct-by-construction. Prefixed
// `__` and never used by production code.
// Test-only, same convention as the handles below: the COALESCE semantics are the whole point of
// this function and are not reachable through a socket handshake in a unit test.
// Used by the BrightSign HTTP capture route: that host cannot deliver over the device socket, but
// its frame must still land through the same ingest as everyone else's.
module.exports.ingestScreenshot = ingestScreenshot;
module.exports.applyPreviewMode = applyPreviewMode;
module.exports.attachDataSourceBag = attachDataSourceBag;   // the dashboard preview's campaign (#977)
module.exports.validateDeviceToken = validateDeviceToken;
module.exports.__applyHardwareIdentity = applyHardwareIdentity;
module.exports.__applyDeviceInfo = applyDeviceInfo;
module.exports.__applyCapabilities = applyCapabilities;   // tests: the capability + missing-codec report
module.exports.__playbackStateFor = playbackStateFor;   // tests: QA hands4-1
module.exports.__hasPendingOffline = (deviceId) => pendingOfflines.has(deviceId);
module.exports.__asInteractiveSlides = asInteractiveSlides;   // tests: with an origin of their choosing
module.exports.__refreshWidgetRevs = refreshWidgetRevs;
module.exports.__pendingOfflineCount = () => pendingOfflines.size;
module.exports.__evictedSize = () => evictedSockets.size;
module.exports.__resetTimers = () => {
  for (const t of pendingOfflines.values()) clearTimeout(t);
  pendingOfflines.clear();
  evictedSockets.clear();
};

// Test seam: which protocol a group runs, and whether a request was refused, is the one piece of
// branching in this file with nothing to do with sockets. Exposing it lets that decision be tested
// against a real database without standing up a socket server.

module.exports.__test = { resolveGroupSync, resolveGroupLeader, groupSyncMembers };
/*
 * Scale-out C2, PRIMARY side: the mesh write path (lib/mesh/node-write.js) applies a forwarded
 * player event by calling the SAME applier the local socket handler calls. `ctx.reply` collects
 * what the applier would have said to the player, so the replica can relay it back.
 */
module.exports.applyPlayerEvent = (kind, deviceId, data, ctx) => {
  const fn = EVENT_APPLIERS[kind];
  if (typeof fn !== 'function') return { ok: false, reason: `unknown player event kind "${kind}"` };
  fn(deviceId, data, ctx);
  return { ok: true };
};
/*
 * ⚠️ WHAT A REPLICA MAY RELAY — every applier EXCEPT the ones that change a screen's pairing.
 *
 * lib/mesh/node-write.js gates an incoming player-event on this list. A replica's write grant says
 * it may relay what its screens report; it does not say it may unpair them. Keeping the exclusion
 * here as well as at the socket means neither door alone is load-bearing.
 */
const NOT_RELAYABLE = Object.freeze(['self-unpair']);
module.exports.PLAYER_EVENT_KINDS = Object.freeze(
  Object.keys(EVENT_APPLIERS).filter((k) => !NOT_RELAYABLE.includes(k))
);
module.exports.provisionViaReplica = provisionViaReplica;
module.exports.__getClientIp = getClientIp; // 3.0 test hook (X-Forwarded-For trust)
