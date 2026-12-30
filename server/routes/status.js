const express = require('express');
const router = express.Router();
const { db } = require('../db/database');
const os = require('os');
const path = require('path');
const { copyFileBytes } = require('../lib/fsutil'); // exFAT-safe; see lib/fsutil.js
const fs = require('fs');
const { resolveWithin } = require('../lib/safe-path');
const config = require('../config');
const replicaProxy = require('../lib/replica-proxy');
const VERSION = require('../version');
const { PLATFORM_ROLES, resolveSessionUser } = require('../middleware/auth');
const { accessContext, firstAccessibleWorkspace } = require('../lib/tenancy');

/**
 * Scale-out roles read off the edges, never off a NODE_ROLE. Returns null on a stock install.
 *   replicas   — up edges carrying workspace-replication (this node is their primary): acked rev.
 *   replica_of — down edges with serves-dashboard + workspace-replication (this node copies them):
 *                position, as-of, lag (null while the edge is down), phase.
 */
function scaleOutStatus() {
  const parse = (v) => { try { return JSON.parse(v || '[]'); } catch (_) { return []; } };
  let edges = [];
  try { edges = db.prepare("SELECT * FROM mesh_edges WHERE revoked_at IS NULL").all(); } catch (_) { return null; }
  // The live link per up edge (this node's own uplink), so "the replica ended it" is visible here:
  // connected false with the refusal the other side gave at the door.
  let links = [];
  try { links = global.__meshUplinks && typeof global.__meshUplinks.status === 'function' ? global.__meshUplinks.status() : []; } catch (_) { links = []; }
  const replicas = edges.filter((e) => e.direction === 'up' && parse(e.grant_categories).includes('workspace-replication'))
    .map((e) => {
      const l = links.find((x) => x.edgeId === e.id) || null;
      return { node_id: e.peer_node_id, acked_rev: e.acked_rev ?? null, last_sync_at: e.last_sync_at ?? null,
               link: l ? { connected: !!l.connected, last_error: l.lastError || null } : null };
    });
  const rep = global.__meshReplica;
  const replicaOf = rep ? rep.status() : [];
  if (!replicas.length && !replicaOf.length) return null;
  const role = [];
  if (replicas.length) role.push('primary');
  if (replicaOf.length) role.push('replica');
  let head = null;
  if (replicas.length) { try { head = require('../lib/mesh/replication').headRev(db); } catch (_) { /* absent */ } }
  // Scale-out C2: what this node still owes each primary for the screens attached here.
  let players = [];
  try { const ob = require('../lib/mesh/player-termination').getOutbox(); players = ob ? ob.status() : []; } catch (_) { players = []; }
  let caches = [];
  try { caches = require('../lib/mesh/content-cache').status(db, config); } catch (_) { caches = []; }
  // Scale-out dial-out: for a primary this replica dials, whether that socket is up and why not.
  let dials = [];
  try { dials = global.__meshDialer ? global.__meshDialer.status() : []; } catch (_) { dials = []; }
  for (const r of replicaOf) {
    const p = players.find((x) => x.node_id === r.node_id);
    if (p) r.players = { pending: p.pending, oldest_age_s: p.oldest_age_s, last_error: p.last_error, refused_at_cap: p.refused_at_cap, expired: p.expired, sent: p.sent };
    // Scale-out C3: present only when this node caches media for that primary.
    const c = caches.find((x) => x.node_id === r.node_id);
    const d = dials.find((x) => x.node_id === r.node_id);
    if (d) r.dial = { connected: d.connected, last_error: d.last_error, attempt: d.attempt };
    if (c) r.cache = { files: c.files, videos: c.videos, bytes: c.bytes, pinned_bytes: c.pinned_bytes, cap_bytes: c.cap_bytes, last_error: c.last_error, prefetch_pending: c.prefetch_pending, stored: c.stored };
  }
  const out = { role, head_rev: head, replicas, replica_of: replicaOf };
  // REPLICA_JOIN_CODE still joining, or refused: the only place a cache node with no edge yet says why.
  try {
    const j = global.__meshAutoJoin ? global.__meshAutoJoin.status() : null;
    if (j && (j.pending || j.last_error)) out.join = { pending: j.pending, attempt: j.attempt, last_error: j.last_error };
  } catch (_) { /* absent */ }
  return out;
}

// The JWT's current_workspace_id is a stored claim. Import and export resolve the session themselves
// (they do not run behind resolveTenancy), so they must RE-VALIDATE that claim against current
// membership: a user removed from a workspace still holds a JWT naming it, and must not be able to
// import into it or export its branding. Mirrors resolveTenancy's discard-if-stale, then falls back
// to the user's first accessible workspace.
function sessionWorkspaceId(userId, role, jwtWorkspaceId) {
  if (jwtWorkspaceId) {
    const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(jwtWorkspaceId);
    if (ws && accessContext(userId, role, ws)) return jwtWorkspaceId;
  }
  const first = firstAccessibleWorkspace(userId);
  return first ? first.id : null;
}
const { INLINE_SAFE_EXTS } = require('../lib/upload-sniff');
const { digestFileSync, isDigestName } = require('../lib/content-digest');
const loopLag = require('../services/loop-lag');
// #146 P3.8: soak observability — internal limiter/maintenance states.
const flapLimiter = require('../lib/flap-limiter');
const otaBreaker = require('../lib/ota-breaker');
const otaDownloadGuard = require('../lib/ota-download-guard');
const logCoalescer = require('../lib/log-coalescer');
const { getMaintenanceStats } = require('../db/database');
const { getCheckpointerState } = require('../db/wal-checkpointer');   // #240
const heartbeat = require('../services/heartbeat');
const appSettings = require('../lib/app-settings');
const bootDefer = require('../lib/boot-defer');   // 2.0.1 first-boot player defer
// Restored throwaways are still generated even when the backup predates the flag.
const { backfillScheduledPlaylists, createAutoGeneratedPlaylist } = require('../lib/auto-playlist');

// Public status page
router.get('/', (req, res) => {
  const uptime = process.uptime();
  const version = VERSION;

  const body = {
    status: 'ok',
    version,
    uptime_human: formatUptime(uptime),
    timestamp: new Date().toISOString(),
    // #142: current event-loop lag snapshot, so site lag is diagnosable from the
    // health endpoint independent of any throttling. Cheap (in-memory read).
    loop_lag: loopLag.getLag(),
    // #146: ALWAYS-ON live-fleet gauge — devices with a live WS socket THIS INSTANT
    // (from the heartbeat connection map), NOT devices.status='online' (which lags by
    // the offline-timeout). The single most-glanced operational number; never gated.
    devices_connected: heartbeat.getConnectedCount(),
    /*
     * Can THIS process capture the screen? True only on a BrightSign whose Node context can load
     * @brightsign/screenshot — i.e. a server-on-a-player, where the player's own widget has no
     * `require` and therefore cannot capture itself.
     *
     * ⚠️ Reported because its ABSENCE is invisible otherwise. A capture request is accepted, does
     * nothing, and leaves the previous screenshot in place: on a live XT245 that meant a ten-day-old
     * frame while every request returned success. One boolean on the health endpoint is the
     * difference between "screenshots are broken here" and an afternoon of guessing.
     */
    screen_capture: require('../lib/brightsign-capture').available(),
    // #go2rtc: whether live video is enabled server-wide (the master switch). The dashboard uses
    // this to decide whether to OFFER the per-workspace/per-device toggles at all; both of those
    // flags are inert unless this is on. A boolean, no sidecar detail leaks here.
    features: { live_video: !!config.liveVideoEnabled, talk: !!config.talkEnabled, view_only: !!config.viewOnlyEnabled,
      // 3.0: screen share (lib/screen-share.js) — on unless SCREEN_SHARE_ENABLED=false.
      screen_share: !!config.screenShareEnabled },
  };

  /*
   * Scale-out (docs/scale-out-design.md §8). Present ONLY when this node is a primary for some
   * replica or a replica of some primary — a stock install has no `scale_out` key at all. lag_s is
   * null when the edge is down: silence is reported as unknown, never as zero.
   */
  try {
    const so = scaleOutStatus();
    if (so) body.scale_out = so;
  } catch (e) { /* the health endpoint must never fail over an observer relationship */ }

  /*
   * 2.0.1 — WHY PLAYERS ARE BEING REFUSED, on the endpoint compose already polls.
   *
   * ⚠️ STILL 200, STILL `status: 'ok'`. The healthcheck in docker-compose.example.yml treats a
   * non-2xx as unhealthy and restarts the container; failing it during scheduled maintenance would
   * restart the very boot that is trying to finish — the #146 restart loop with a new cause. The
   * container IS healthy. It is deliberately not taking players yet, and this block says so.
   *
   * Omitted entirely once players are accepted normally, so a healthy install's status payload is
   * byte-identical to 2.0.0's.
   */
  const maintenance = bootDefer.statusBlock();
  if (maintenance) body.maintenance = maintenance;

  // #146: the debug block is admin-toggleable (app_settings.status_debug_enabled),
  // defaulting to the STATUS_DEBUG_ENABLED env behavior. Cheap cached boolean. When off,
  // the `debug` key is omitted entirely. Aggregate counts only (no ids/secrets).
  if (appSettings.getBool('status_debug_enabled', config.statusDebugEnabled)) {
    body.debug = {
      flap: flapLimiter.stats(),                  // buckets, quarantined, refused{Total,LastWindow}, quarantineStarts{Total,LastWindow}
      ota_breaker: otaBreaker.stats(),            // rateBackoff{Total,LastWindow}
      ota_download: otaDownloadGuard.stats(),     // inFlight, served/shed ThisWindow + Total
      maintenance: getMaintenanceStats(),         // deleted, ms, at, running, sweepsTotal
      wal_checkpoint: getCheckpointerState(),     // #240 worker alive?, sticky fallback?, respawns, WAL bytes
      log_coalescer_buffer: logCoalescer._size(),
    };
  }

  res.json(body);
});

function formatUptime(seconds) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

// These routes take the session token from the query string (export) or the Authorization header
// (backup, import) and resolve it themselves rather than sitting behind requireAuth. resolveSessionUser is
// the SAME resolver requireAuth uses, so they inherit every check it makes (pre-TOTP
// refusal, live user row, forced password change). Each keeps the exact status/body it
// returned before for the invalid-token case.
function denySession(res, err) {
  if (err && err.code === 'mfa_required') return res.status(401).json({ error: 'mfa_required' });
  if (err && err.code === 'password_change_required') return res.status(403).json({ error: 'password_change_required' });
  return res.status(401).json({ error: 'Invalid token' });
}

// Full database backup (superadmin only)
//
// ⚠️ GHSA-rvxj (D): AUTHORIZATION HEADER ONLY. It accepted `?token=<session JWT>` for a plain <a
// href> download, which put a full platform-admin session into proxy access logs and browser
// history. The admin page now fetches it with a Bearer header and saves the blob
// (frontend/js/views/admin.js), and no script or doc used the query form.
router.get('/backup', (req, res) => {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Token required' });

  let session;
  try {
    session = resolveSessionUser(token);
  } catch (err) {
    // An unknown user id stays indistinguishable from "not a platform admin" (as before),
    // so this endpoint never confirms whether a given id exists.
    if (err.code === 'user_not_found') return res.status(403).json({ error: 'Platform admin only' });
    return denySession(res, err);
  }
  // A break-glass identity has no users row, so it could never pass the role check here
  // before; keep it that way rather than letting the synthetic role claim decide.
  if (session.viaRecovery || !PLATFORM_ROLES.includes(session.user.role)) {
    return res.status(403).json({ error: 'Platform admin only' });
  }

  sendDbSnapshot(req, res, require('../config').dbPath);
});

/*
 * The backup download is a SNAPSHOT made through SQLite, never the database file itself.
 *
 * ⚠️ WHY. The database runs in WAL mode (db/wal-checkpointer.js): a commit lands in
 * remote_display.db-wal and reaches remote_display.db only at the next checkpoint, which can be
 * minutes or hours (up to 16 MB of WAL) away. Streaming the main file alone therefore handed out a
 * backup that passed integrity_check and silently lacked every recent change, and a checkpoint
 * during the download could tear it. scripts/db-tool.js snapshot is what the nightly backup uses:
 * VACUUM INTO through the server's own SQLite (never the host's sqlite3 tool), with the WAL
 * checkpointer paused while it reads, then quick_check on the copy. It runs as a child process so a
 * large database does not stop this one serving screens.
 *
 * The copy is a dotfile in the database's own folder (same filesystem, and the prune globs for
 * remote_display.* never match it), streamed, then deleted: when the download ends, when the client
 * goes away, and on the next backup if this process died in between.
 */
const SNAPSHOT_PREFIX = '.backup-download-';
const BACKUP_NOTE = 'Database only. It cannot restore two-factor sign-in, secrets saved in the dashboard or media on its own: '
  + 'also keep the encryption key (certs/.jwt_secret in the data folder, or your JWT_SECRET) and the uploads folder. See README, Backups.';
const DB_TOOL = path.join(__dirname, '..', '..', 'scripts', 'db-tool.js');

function sendDbSnapshot(req, res, dbPath) {
  const { execFile } = require('child_process');
  const dir = path.dirname(dbPath);
  // Leftovers of a download this process (or an earlier one) never finished: older than an hour.
  try {
    for (const n of fs.readdirSync(dir)) {
      if (!n.startsWith(SNAPSHOT_PREFIX)) continue;
      const f = path.join(dir, n);
      try { if (Date.now() - fs.statSync(f).mtimeMs > 60 * 60 * 1000) fs.unlinkSync(f); } catch { /* gone */ }
    }
  } catch { /* unreadable folder: the snapshot below says so */ }
  const tmp = path.join(dir, `${SNAPSHOT_PREFIX}${process.pid}-${require('crypto').randomBytes(6).toString('hex')}.db`);
  let done = false;
  // The copy and the files SQLite keeps beside it while writing it (a killed copy can leave a
  // -journal behind, seen on node:sqlite).
  const removeCopy = () => { for (const f of [tmp, `${tmp}-journal`, `${tmp}-wal`, `${tmp}-shm`]) fs.rm(f, { force: true }, () => {}); };
  const cleanup = () => { done = true; removeCopy(); };
  const child = execFile(process.execPath, [DB_TOOL, 'snapshot', dbPath, tmp], { timeout: 30 * 60 * 1000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
    if (done) return cleanup();                               // the client left while we were copying
    if (err || String(stdout).trim() !== 'ok') {
      cleanup();
      console.error(`[backup] database snapshot failed: ${String((err && err.message) || stdout).split('\n')[0]}`);
      return res.status(500).json({ error: 'Could not make a consistent copy of the database. The server log has the reason.' });
    }
    /*
     * ⚠️ THE DATABASE ONLY, AND THE RESPONSE SAYS SO (QA gaps-9). The encryption key is left out on
     * purpose: a file that held both could decrypt every stored secret for whoever has it. But a
     * restore from this file alone locks out every two-factor user and loses every saved secret,
     * so the download names what else to keep (the admin page shows the same note).
     */
    res.set('X-Backup-Contents', 'database-only');
    res.set('X-Backup-Note', BACKUP_NOTE);
    // dotfiles: 'allow', because the temporary copy is a dotfile on purpose (see above).
    res.download(tmp, `remotedisplay-backup-${new Date().toISOString().split('T')[0]}.db`, { dotfiles: 'allow' }, (e) => {
      cleanup();
      if (e && !res.headersSent) res.status(500).json({ error: 'Could not send the database copy.' });
    });
  });
  res.on('close', () => {
    // Still copying: stop it; the child's exit callback removes what it wrote (done is set).
    if (!done) { done = true; try { child.kill(); } catch { /* already gone */ } return; }
    removeCopy();
  });
}

/*
 * The data of one export in the screentinker-export-v3 format: the person's own resources
 * (byWorkspace false — GET /export), or every resource of one workspace (byWorkspace true — used by
 * the complete organization export, which writes one re-importable export.json per workspace).
 * Returns null when the user row is gone.
 */
/*
 * v3 adds playlists' published state, playlist items' zone, data sources, slide decks and sign
 * translations. The import reads v2 and v3 the same way (every v3 key is optional), so an older
 * export still imports.
 */
const EXPORT_FORMAT = 'screentinker-export-v3';
const V2_FORMATS = new Set(['screentinker-export-v2', 'screentinker-export-v3']);

/*
 * QA pass 7: what an item's own settings say about when and how it plays travels with it: its play
 * window (play_from, play_until), on/off (enabled), data-source condition (play_when), weight, mute,
 * fit, proof-of-play logging, "play every N seconds", play to end, transparent background, and its
 * daypart blocks. Only the values that differ from the defaults are written, so an item with none
 * looks as it did before. The import checks each with the playlist editor's own rules.
 */
function exportedItemSettings(row) {
  const out = {};
  if (row.muted) out.muted = 1;
  if (row.play_from) out.play_from = row.play_from;
  if (row.play_until) out.play_until = row.play_until;
  if (row.enabled === 0) out.enabled = 0;
  if (row.log_play === 0) out.log_play = 0;
  if (row.fit_mode) out.fit_mode = row.fit_mode;
  if (row.play_when) { try { out.play_when = JSON.parse(row.play_when); } catch (_) { /* unreadable: not exported */ } }
  if (row.weight && Number(row.weight) !== 1) out.weight = Number(row.weight);
  if (row.repeat_every_sec) out.repeat_every_sec = row.repeat_every_sec;
  if (row.play_to_end) out.play_to_end = 1;
  if (row.transparent_bg) out.transparent_bg = 1;
  try {
    const blocks = require('./playlists').itemSettingRules.schedulesForItem(row.id);
    if (blocks.length) out.schedules = blocks;
  } catch (_) { /* no daypart table on this schema */ }
  return out;
}

/*
 * The same settings from an untrusted file, each checked with the playlist editor's rules (routes/
 * playlists.js PUT /:id/items/:itemId and its schedules route). A value that fails is dropped (the
 * item imports with that setting at its default) and counted in stats.item_settings_dropped.
 * `followSlugs` rewrites a data source slug the import had to rename.
 */
function importedItemSettings(pi, { mime, isWidget, isNested, followSlugs, stats }) {
  const rules = require('./playlists').itemSettingRules;
  const drop = () => { stats.item_settings_dropped = (stats.item_settings_dropped || 0) + 1; };
  const out = { muted: pi.muted ? 1 : 0, enabled: pi.enabled === 0 || pi.enabled === false ? 0 : 1, log_play: pi.log_play === 0 || pi.log_play === false ? 0 : 1,
    play_from: null, play_until: null, fit_mode: null, play_when: null, weight: 1, repeat_every_sec: null, play_to_end: null, transparent_bg: null, blocks: [] };
  for (const k of ['play_from', 'play_until']) {
    if (pi[k] == null || pi[k] === '') continue;
    const v = rules.normalizePlayStamp(pi[k]);
    if (v === false) drop(); else out[k] = v;
  }
  if (out.play_from && out.play_until && out.play_from > out.play_until) { drop(); out.play_from = null; out.play_until = null; }
  if (pi.fit_mode != null && pi.fit_mode !== '') { const v = rules.normalizeFitMode(pi.fit_mode); if (v === false) drop(); else out.fit_mode = v; }
  if (pi.play_when != null && pi.play_when !== '') {
    let when = pi.play_when;
    if (typeof when === 'object') { try { when = JSON.parse(followSlugs(JSON.stringify(when))); } catch (_) { when = null; } }
    const v = when == null ? false : rules.parsePlayWhen(when);
    if (!v) drop(); else out.play_when = JSON.stringify(v);
  }
  if (pi.weight != null && pi.weight !== 1) { const v = rules.normalizeWeight(pi.weight); if (v === false) drop(); else out.weight = v; }
  if (pi.repeat_every_sec != null) {
    const v = require('../lib/repeat-every').normalizeRepeatEvery(pi.repeat_every_sec);
    if (v === false || (v && isNested)) drop(); else out.repeat_every_sec = v || null;
  }
  if (pi.play_to_end) {
    const pte = require('../lib/play-to-end');
    if (pte.appliesTo(mime)) out.play_to_end = pte.normalizePlayToEnd(pi.play_to_end); else drop();
  }
  if (pi.transparent_bg) {
    if (require('../lib/backgrounds').transparentApplies({ widget_id: isWidget ? 'w' : null, mime_type: mime })) out.transparent_bg = 1; else drop();
  }
  if (pi.schedules !== undefined) {
    if (rules.validateBlocks(pi.schedules) || isNested) drop(); else out.blocks = pi.schedules;
  }
  return out;
}

function collectExportData({ userId, workspaceId, byWorkspace = false }) {
  // Re-read with the export's own column list (it needs created_at, which the session
  // resolver doesn't select).
  const user = db.prepare('SELECT id, email, name, role, auth_provider, plan_id, created_at FROM users WHERE id = ?').get(userId);
  if (!user) return null;
  // The rows this export covers: the person's own (the original GET /export), or one whole
  // workspace's (3.0 complete organization export, lib/trust/export.js). Never interpolated from input.
  const col = byWorkspace ? 'workspace_id' : 'user_id';
  const key = byWorkspace ? workspaceId : userId;

  const devices = db.prepare(`SELECT id, name, status, ip_address, android_version, app_version, screen_width, screen_height, tags, created_at FROM devices WHERE ${col} = ?`).all(key);
  const deviceIds = devices.map(d => d.id);
  const devicePlaceholders = deviceIds.map(() => '?').join(',') || "'__none__'";

  /*
   * QA pass 7 verify7-1: what decides whether an item plays travels with it. expires_at and is_active
   * (the #157 expiry: an expired item is inactive and left out of every snapshot) and tags/meta (smart
   * playlist rules and the player's play rules read them). Without them an item that had expired came
   * back active and played on the imported screens, and a future expiry was lost.
   */
  const { parseTags: exportTags, parseMeta: exportMeta } = require('../lib/content-tags');
  const content = db.prepare(`SELECT id, filename, mime_type, file_size, duration_sec, remote_url, width, height, created_at, expires_at, is_active, tags, meta FROM content WHERE ${col} = ?`).all(key)
    .map(({ tags, meta, expires_at, is_active, ...c }) => {
      const t = exportTags(tags);
      const m = exportMeta(meta);
      return { ...c, expires_at: expires_at || null, is_active: is_active === 0 ? 0 : 1, ...(t.length ? { tags: t } : {}), ...(Object.keys(m).length ? { meta: m } : {}) };
    });
  const widgets = db.prepare(`SELECT id, widget_type, name, config, created_at FROM widgets WHERE ${col} = ?`).all(key);
  const layouts = db.prepare(`SELECT id, name, width, height, is_template, template_category, created_at FROM layouts WHERE ${col} = ? AND is_template = 0`).all(key);
  const layoutIds = layouts.map(l => l.id);
  const layoutPlaceholders = layoutIds.map(() => '?').join(',') || "'__none__'";
  const layoutZones = layoutIds.length ? db.prepare(`SELECT * FROM layout_zones WHERE layout_id IN (${layoutPlaceholders})`).all(...layoutIds) : [];

  /*
   * v3 (QA fresh-1): the released state travels too. status and published_structure (the rows as
   * last published, before nesting is expanded) let the import publish the same version again, so a
   * player paired into an imported screen plays at once instead of "Waiting for content". The
   * device-facing published_snapshot is carried for reference only: it names this server's file
   * paths, so the import rebuilds it from the structure through its id maps, never stores it as found.
   */
  const probe = require('../lib/corporate/schema-probe');
  const hasPl = (c) => probe.hasColumn(db, 'playlists', c);
  const playlists = db.prepare(`SELECT id, name, description, is_auto_generated, smart_rules, created_at, updated_at, corporate, status, playback_order${hasPl('layout_id') ? ', layout_id' : ''}${hasPl('published_layout_id') ? ', published_layout_id' : ''}${hasPl('published_structure') ? ', published_structure, published_snapshot, published_playback_order' : ''}${hasPl('published_background_color') ? ', background_color, published_background_color' : ''}${hasPl('default_zone_id') ? ', default_zone_id' : ''} FROM playlists WHERE ${col} = ?`).all(key)
    .map(({ corporate, ...p }) => (corporate ? { ...p, corporate: 1 } : p));
  const playlistIds = playlists.map(p => p.id);
  const playlistPlaceholders = playlistIds.map(() => '?').join(',') || "'__none__'";
  // zone_id (QA fresh-2): which zone of the playlist's layout an item plays in.
  const playlistItems = playlistIds.length ? db.prepare(`SELECT * FROM playlist_items WHERE playlist_id IN (${playlistPlaceholders})`).all(...playlistIds)
    .map((row) => {
      const { id, playlist_id, content_id, widget_id, child_playlist_id, zone_id, sort_order, duration_sec, slot_id } = row;
      return { id, playlist_id, content_id, widget_id, child_playlist_id, sort_order, duration_sec,
        ...(zone_id ? { zone_id } : {}), ...(slot_id ? { slot_id } : {}), ...exportedItemSettings(row) };
    }) : [];
  /*
   * ⚠️ CORPORATE (spec §6.3). A corporate playlist travels with its local slots, so a re-import into
   * the same org's head office keeps the slot ids the stores' content is attached to. What does NOT
   * travel is said in the manifest, explicitly: "Where it plays" (mandates) and stores' slot content
   * (fills) name other workspaces, and the workspace export has silently dropped things before.
   */
  const corporateIds = playlists.filter((p) => p.corporate).map((p) => p.id);
  let corporateSlots = [];
  let corporateManifest = null;
  let fillsNotExported = 0;
  try {
    if (corporateIds.length) {
      corporateSlots = db.prepare(`SELECT id, playlist_id, name, help_text, max_items, max_total_sec, allow_video, allow_widgets,
                                          fallback_content_id, fallback_widget_id, fallback_duration_sec, retired_at
                                     FROM corporate_slots WHERE playlist_id IN (${corporateIds.map(() => '?').join(',')})`).all(...corporateIds);
      const orgRow = db.prepare('SELECT w.organization_id FROM playlists p JOIN workspaces w ON w.id = p.workspace_id WHERE p.id = ?').get(corporateIds[0]);
      corporateManifest = {
        organization_id: orgRow ? orgRow.organization_id : null,
        playlists: corporateIds.length,
        slots: corporateSlots.length,
        mandates_not_exported: db.prepare(`SELECT COUNT(*) AS n FROM corporate_mandates WHERE playlist_id IN (${corporateIds.map(() => '?').join(',')})`).get(...corporateIds).n,
      };
    }
    if (playlistIds.length) {
      fillsNotExported = db.prepare(`SELECT COUNT(*) AS n FROM corporate_slot_fills WHERE fill_playlist_id IN (${playlistPlaceholders})`).get(...playlistIds).n;
    }
  } catch (_) { /* no corporate tables */ }

  const schedules = db.prepare(`SELECT * FROM schedules WHERE ${col} = ?`).all(key).map(({ id, device_id, group_id, wall_id, zone_id, content_id, widget_id, layout_id, playlist_id, title, start_time, end_time, timezone, timezone_explicit, recurrence, recurrence_end, priority, enabled, color, created_at }) => ({ id, device_id, group_id, wall_id: wall_id || null, zone_id, content_id, widget_id, layout_id, playlist_id, title, start_time, end_time, timezone, timezone_explicit: timezone_explicit ? 1 : 0, recurrence, recurrence_end, priority, enabled, color, created_at }));
  const videoWalls = db.prepare(`SELECT * FROM video_walls WHERE ${col} = ?`).all(key);
  const wallIds = videoWalls.map(w => w.id);
  const wallPlaceholders = wallIds.map(() => '?').join(',') || "'__none__'";
  const wallDevices = wallIds.length ? db.prepare(`SELECT * FROM video_wall_devices WHERE wall_id IN (${wallPlaceholders})`).all(...wallIds) : [];

  const kioskPages = db.prepare(`SELECT id, name, config, created_at FROM kiosk_pages WHERE ${col} = ?`).all(key);
  /*
   * QA pass 6 fresh6-1: the group's own settings travel with it. Without playlist_id a classroom
   * screen that played its group's default loop had nothing to play after an import outside its
   * scheduled lessons. audience_enabled is not exported: counting viewers is an organization admin's
   * consent on this server (routes/audience.js), never something a file turns on.
   */
  const GROUP_EXPORT_COLS = ['id', 'name', 'color', 'rules', 'created_at', 'playlist_id', 'priority', 'sync_enabled', 'leader_device_id', 'sync_backend', 'reboot_schedule', 'os_update_policy', 'os_update_time'];
  const deviceGroups = db.prepare(`SELECT * FROM device_groups WHERE ${col} = ?`).all(key)
    .map((g) => Object.fromEntries(GROUP_EXPORT_COLS.filter((c) => c in g).map((c) => [c, g[c]])));
  const groupIds = deviceGroups.map(g => g.id);
  const groupPlaceholders = groupIds.map(() => '?').join(',') || "'__none__'";
  const groupMembers = groupIds.length ? db.prepare(`SELECT * FROM device_group_members WHERE group_id IN (${groupPlaceholders})`).all(...groupIds) : [];
  /*
   * QA pass 7 verify7-2: zone overrides (#1094) of the exported screens and groups, when the zone and
   * the playlist are exported too (a row naming anything else could not be mapped on import). Without
   * them a classroom whose group showed the cafeteria menu in the side zone showed the layout's own
   * side items after a move.
   */
  let zoneOverrides = [];
  try {
    const exportedZones = new Set(layoutZones.map((z) => z.id));
    const exportedPlaylists = new Set(playlistIds);
    const targets = [...deviceIds.map((id) => ['device', id]), ...groupIds.map((id) => ['group', id])];
    const stmt = db.prepare('SELECT target_type, target_id, zone_id, playlist_id FROM zone_overrides WHERE target_type = ? AND target_id = ? ORDER BY zone_id');
    for (const [type, id] of targets) {
      for (const r of stmt.all(type, id)) {
        if (exportedZones.has(r.zone_id) && exportedPlaylists.has(r.playlist_id)) zoneOverrides.push(r);
      }
    }
  } catch (_) { zoneOverrides = []; /* pre-migration schema: no overrides */ }
  const alertConfigs = db.prepare(`SELECT id, alert_type, enabled, config, created_at FROM alert_configs WHERE ${col} = ?`).all(key);
  /*
   * QA pass 8 fresh8-2: a workspace's "Now serving" queues and curbside locations travel as their
   * settings only, so the import creates them again (with NEW customer and staff links: those are
   * credentials that never leave a server) and points the widgets at them. Not today's tickets, cars
   * or the staff log. They belong to a workspace, so a personal export carries none.
   */
  let queues = [];
  let curbsideLocations = [];
  if (byWorkspace) {
    try {
      queues = db.prepare('SELECT id, name, timezone, max_per_day, sound_on, created_at FROM queues WHERE workspace_id = ? ORDER BY created_at').all(workspaceId)
        .map((q) => ({ ...q, sound_on: q.sound_on ? 1 : 0 }));
    } catch (_) { queues = []; }
    try {
      curbsideLocations = db.prepare('SELECT id, name, timezone, spots, texts, created_at FROM curbside_locations WHERE workspace_id = ? ORDER BY created_at').all(workspaceId)
        .map((l) => {
          let spots = []; let texts = {};
          try { spots = JSON.parse(l.spots || '[]'); } catch (_) { spots = []; }
          try { texts = JSON.parse(l.texts || '{}'); } catch (_) { texts = {}; }
          return { ...l, spots, texts };
        });
    } catch (_) { curbsideLocations = []; }
  }
  const whiteLabel = workspaceId ? db.prepare('SELECT * FROM white_labels WHERE workspace_id = ?').get(workspaceId) : null;
  const signs = collectSignsExport({ col, key, workspaceId, byWorkspace, widgets });

  return {
    format: EXPORT_FORMAT,
    exported_at: new Date().toISOString(),
    user,
    devices: devices.map(d => {
      // playlist_source travels with the id: without it a restore cannot tell an operator's
      // deliberate override from a playlist the device merely inherited, which is the exact
      // distinction the whole inheritance model exists to record.
      const dev = db.prepare('SELECT playlist_id, playlist_source FROM devices WHERE id = ?').get(d.id);
      // QA pass 6: a screen head office's playlist plays on says so. The mandate names head office's
      // workspace and does not travel, so the import tells the operator what the screen shows now.
      const m = require('../lib/corporate/resolve').mandateFor(db, d.id);
      const headOffice = m ? { head_office_playlist: m.dark ? null : (m.playlist_name || null), ...(m.dark ? { head_office_dark: 1 } : {}) } : {};
      return { ...d, playlist_id: dev?.playlist_id || null, playlist_source: dev?.playlist_source || null, ...headOffice };
    }),
    content,
    widgets: widgets.map(w => ({ ...w, config: JSON.parse(w.config || '{}') })),
    layouts,
    layout_zones: layoutZones,
    playlists,
    playlist_items: playlistItems,
    ...(corporateManifest ? { corporate: corporateManifest, corporate_slots: corporateSlots } : {}),
    // Store content for head office's slots is a playlist like any other (exported above); which slot
    // and level it fills names head office's workspace, so that link is not exported.
    ...(fillsNotExported ? { corporate_fills_not_exported: fillsNotExported } : {}),
    schedules,
    video_walls: videoWalls,
    video_wall_devices: wallDevices,
    kiosk_pages: kioskPages.map(k => ({ ...k, config: JSON.parse(k.config || '{}') })),
    device_groups: deviceGroups,
    device_group_members: groupMembers,
    ...(zoneOverrides.length ? { zone_overrides: zoneOverrides } : {}),
    alert_configs: alertConfigs.map(a => ({ ...a, config: JSON.parse(a.config || '{}') })),
    ...(queues.length ? { queues } : {}),
    ...(curbsideLocations.length ? { curbside_locations: curbsideLocations } : {}),
    white_label: whiteLabel || null,
    data_sources: signs.dataSources,
    slide_decks: signs.decks,
    sign_translations: signs.translations,
  };
}

/*
 * Data sources, slide decks and their translations for an export (QA fresh-3: a menu board did not
 * survive export/import). A workspace export carries every one of the workspace; a personal export
 * carries the person's own decks, their translations, and the data sources of the same workspaces
 * that those decks or the exported widgets name ({{ds:slug.field}}, a menu board's source slug).
 *
 * ⚠️ SECRETS FOLLOW THE COMPLETE EXPORT'S RULE (lib/trust/export.js redactRow): a data source's
 * config is scrubbed of encrypted values, secret-named keys and secrets inside its addresses
 * (lib/mesh/replication.js scrubJson with urls), so a password or API key never reaches the file; the import marks such a source as needing its
 * credentials entered again.
 */
function collectSignsExport({ col, key, workspaceId, byWorkspace, widgets }) {
  const out = { dataSources: [], decks: [], translations: [] };
  const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  try {
    if (has('slide_decks')) {
      const deckCol = col === 'user_id' ? 'user_id' : 'workspace_id';
      out.decks = db.prepare(`SELECT id, workspace_id, name, doc, playlist_id, published_widget_ids, published_variants, published_aspect, created_at, updated_at FROM slide_decks WHERE ${deckCol} = ?`).all(key);
      const ids = out.decks.map((d) => d.id);
      if (ids.length && has('sign_translations')) {
        out.translations = db.prepare(`SELECT id, source_deck_id, lang, status, doc, notes, widget_map, created_at, updated_at FROM sign_translations WHERE source_deck_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
      }
    }
    if (has('data_sources')) {
      const { scrubJson } = require('../lib/mesh/replication');
      let rows;
      if (byWorkspace) {
        rows = db.prepare('SELECT id, workspace_id, slug, name, type, config, cached_data, created_at, updated_at FROM data_sources WHERE workspace_id = ?').all(workspaceId);
      } else {
        // The sources the exported decks and widgets name, in the workspaces they belong to.
        const texts = [...out.decks.map((d) => ({ ws: d.workspace_id, text: d.doc })), ...out.translations.map((t) => ({ ws: (out.decks.find((d) => d.id === t.source_deck_id) || {}).workspace_id, text: t.doc }))];
        const wsOfWidget = new Map();
        if (widgets.length) {
          for (const r of db.prepare(`SELECT id, workspace_id, config FROM widgets WHERE id IN (${widgets.map(() => '?').join(',')})`).all(...widgets.map((w) => w.id))) wsOfWidget.set(r.id, r);
        }
        for (const w of wsOfWidget.values()) texts.push({ ws: w.workspace_id, text: w.config });
        const slugRefs = require('../lib/data-sources/slug-refs');
        rows = [];
        const seen = new Set();
        for (const ws of new Set(texts.map((x) => x.ws).filter(Boolean))) {
          for (const r of db.prepare('SELECT id, workspace_id, slug, name, type, config, cached_data, created_at, updated_at FROM data_sources WHERE workspace_id = ?').all(ws)) {
            if (seen.has(r.id)) continue;
            if (texts.some((x) => x.ws === ws && slugRefs.referencesSlug(x.text, r.slug))) { rows.push(r); seen.add(r.id); }
          }
        }
      }
      // credentials_removed: the scrub took something out (a key, a token, the auth settings that
      // go with them, or a key or password inside an address: verify7-6), so the import knows to ask
      // for them again.
      out.dataSources = rows.map(({ workspace_id, ...r }) => {
        const config = scrubJson(r.config, { urls: true });
        return { ...r, config, ...(config !== r.config ? { credentials_removed: true } : {}) };
      });
    }
  } catch (e) { console.warn('[export] slide decks / data sources:', e.message); }
  // The workspace column only scoped the search above; the file does not need it.
  out.decks = out.decks.map(({ workspace_id, ...d }) => d);
  return out;
}

/*
 * ⚠️ GHSA-rvxj (D follow-up): the export used to be reached with ?token=<session JWT>, so a full
 * 7-day session landed in proxy access logs and browser history. A browser download cannot send an
 * Authorization header, and fetching the export into a blob would hold a possibly large zip (with
 * every media file) in browser memory. So the page asks for a TICKET with its header, then navigates
 * to ?ticket=. The ticket is random, single-use and lives 60 seconds; it names the session token,
 * which is resolved again at download time, so every session check below still applies (and a
 * session revoked in between is refused). In-memory is enough: both requests come from one browser
 * to the same node within a minute.
 */
const crypto = require('crypto');
const EXPORT_TICKET_TTL_MS = 60 * 1000;
const EXPORT_TICKETS_MAX = 1000;
const exportTickets = new Map(); // ticket -> { token, expires }

function sweepExportTickets(now = Date.now()) {
  for (const [k, v] of exportTickets) if (v.expires <= now) exportTickets.delete(k);
}

router.post('/export-ticket', (req, res) => {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Token required' });
  try {
    resolveSessionUser(token);
  } catch (err) {
    if (err.code === 'user_not_found') return res.status(404).json({ error: 'User not found' });
    return denySession(res, err);
  }
  sweepExportTickets();
  if (exportTickets.size >= EXPORT_TICKETS_MAX) return res.status(429).json({ error: 'Too many pending exports. Try again in a minute.' });
  const ticket = crypto.randomBytes(24).toString('base64url');
  exportTickets.set(ticket, { token, expires: Date.now() + EXPORT_TICKET_TTL_MS });
  res.json({ ticket, expires_in: EXPORT_TICKET_TTL_MS / 1000 });
});

// User data export (own data only)
router.get('/export', async (req, res) => {
  // The header (scripts, tests) or a single-use ticket (the browser download). Never ?token=.
  const authHeader = req.headers.authorization;
  let token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token && typeof req.query.ticket === 'string') {
    const t = exportTickets.get(req.query.ticket);
    exportTickets.delete(req.query.ticket);
    if (t && t.expires > Date.now()) token = t.token;
    else return res.status(401).json({ error: 'This download link has expired. Start the export again.' });
  }
  if (!token) return res.status(401).json({ error: 'Token required' });

  let userId;
  let workspaceId;
  try {
    const session = resolveSessionUser(token);
    // For a break-glass identity this is the synthetic recovery id, which has no users
    // row - the lookup below then 404s exactly as the inline verify did before.
    userId = session.user.id;
    // Re-validate the JWT's workspace claim against current membership (stale-access), then fall back.
    workspaceId = sessionWorkspaceId(session.user.id, session.user.role, session.decoded.current_workspace_id || null);
    if (!userId) return res.status(401).json({ error: 'Invalid token' });
  } catch (err) {
    if (err.code === 'user_not_found') return res.status(404).json({ error: 'User not found' });
    return denySession(res, err);
  }

  /*
   * ?scope=workspace (QA pass 5 friction): every resource of the CURRENT workspace, whoever created
   * it, the same data the organization export writes per workspace (workspaces/<id>/export.json).
   * The default stays the person's own resources in every workspace ("Export my data"). A whole
   * workspace is for its admins: a workspace admin, or an owner or admin of its organization.
   */
  const wholeWorkspace = req.query.scope === 'workspace';
  if (wholeWorkspace) {
    const ws = workspaceId ? db.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId) : null;
    if (!ws) return res.status(403).json({ error: 'No workspace context. Switch to a workspace first.' });
    const member = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(ws.id, userId);
    const orgRole = (db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(ws.organization_id, userId) || {}).role;
    if (!(member && member.role === 'workspace_admin') && orgRole !== 'org_owner' && orgRole !== 'org_admin') {
      return res.status(403).json({ error: 'Only an admin of this workspace can export all of it. "Export my data" exports what you created.', code: 'workspace_admin_required' });
    }
  }
  /*
   * #1192: someone limited to some folders and playlists in any workspace would export, as "what you
   * created", items that may now be outside their scope. Refused until the export can filter by scope.
   */
  {
    const u = db.prepare('SELECT role FROM users WHERE id = ?').get(userId);
    const rscope = require('../lib/resource-scope');
    if (u && rscope.scopedAnywhere(db, userId, u.role)) return res.status(403).json(rscope.refusedBody());
  }
  const exportData = collectExportData({ userId, workspaceId, byWorkspace: wholeWorkspace });
  if (!exportData) return res.status(404).json({ error: 'User not found' });
  const filePrefix = wholeWorkspace ? 'screentinker-workspace-export' : 'screentinker-export';

  // If include_files requested, bundle as ZIP with content files
  if (req.query.include_files === 'true') {
    const { ZipArchive } = require('archiver');
    const dateStr = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename=${filePrefix}-${dateStr}.zip`);

    const archive = new ZipArchive({ zlib: { level: 5 } });
    archive.pipe(res);

    // Collect file info and add files to archive
    const filesToInclude = [];
    const storageLoc = require('../lib/storage/locations');
    for (const c of exportData.content) {
      if (c.remote_url || !c.filename) continue;
      const row = db.prepare('SELECT * FROM content WHERE id = ?').get(c.id);
      /*
       * A row whose bytes live in a storage backend (lib/storage) is fetched into the storage cache
       * first, so the archive is complete wherever the media is kept. A copy that cannot be read
       * is left out, exactly as a missing local file always has been.
       */
      if (row && storageLoc.hasExplicitLocations(row.id)) {
        for (const [kind, col, field] of [['asset', 'filepath', 'original_filepath'], ['thumb', 'thumbnail_path', 'original_thumbnail']]) {
          if (!row[col] || (kind === 'thumb' && row.thumbnail_path === row.filepath)) continue;
          try {
            const abs = await storageLoc.ensureLocalFile(row, kind);
            if (abs && fs.existsSync(abs)) {
              c[field] = path.basename(row[col]);
              archive.file(abs, { name: `files/${c.id}/${c[field]}` });
            }
          } catch (_) { /* unreadable everywhere: omitted */ }
        }
        continue;
      }
      if (row?.filepath) {
        const filePath = path.join(config.contentDir, path.basename(row.filepath));
        if (fs.existsSync(filePath)) {
          c.original_filepath = path.basename(row.filepath);
          archive.file(filePath, { name: `files/${c.id}/${c.original_filepath}` });
        }
      }
      if (row?.thumbnail_path) {
        const thumbPath = path.join(config.contentDir, path.basename(row.thumbnail_path));
        if (fs.existsSync(thumbPath)) {
          c.original_thumbnail = path.basename(row.thumbnail_path);
          archive.file(thumbPath, { name: `files/${c.id}/${c.original_thumbnail}` });
        }
      }
    }

    // Add JSON manifest (after filepath fields are populated)
    archive.append(JSON.stringify(exportData, null, 2), { name: 'export.json' });
    archive.finalize();
    return;
  }

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename=${filePrefix}-${new Date().toISOString().split('T')[0]}.json`);
  res.json(exportData);
});

// User data import (JSON or ZIP with files)
const multer = require('multer');
const IMPORT_UPLOAD_DIR = path.join(os.tmpdir(), 'screentinker-import');
const importUpload = multer({ dest: IMPORT_UPLOAD_DIR, limits: { fileSize: 2 * 1024 * 1024 * 1024 } }); // 2GB max
// A "Kiosk: <name>" webpage widget's /api/kiosk/<id>/render URL is moved to the imported page
// (lib/kiosk-relink.js, shared with the organization import).
const { relinkKioskUrls } = require('../lib/kiosk-relink');

/*
 * Content ids inside an imported kiosk page's config (a URL field such as logoUrl naming an
 * uploaded file, /uploads/content/<content id>.png) are rewritten to the content this import
 * created, as lib/device-bring.js does for a moved screen.
 * An id that is not in the map is left as written.
 */
const UUID_G = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
function remapIdsIn(text, map) {
  if (typeof text !== 'string') return text;
  return text.replace(UUID_G, (u) => {
    if (Object.prototype.hasOwnProperty.call(map, u)) return map[u];
    const low = u.toLowerCase();
    return Object.prototype.hasOwnProperty.call(map, low) ? map[low] : u;
  });
}

// The uploaded zip's path, contained to the directory multer writes it into. Every open and unlink
// below goes through this, so none of them can be pointed outside that directory.
function importZipPath(req) {
  return req.file && req.file.path ? resolveWithin(IMPORT_UPLOAD_DIR, req.file.path) : null;
}
function discardImportZip(req) {
  const p = importZipPath(req);
  if (p) { try { fs.unlinkSync(p); } catch (_) { /* already gone */ } }
}

/*
 * ⚠️ LEFTOVERS FROM A CRASH OR A KILLED REQUEST ARE SWEPT AT LOAD. Uploads land in
 * IMPORT_UPLOAD_DIR and are extracted into IMPORT_EXTRACT_PREFIX<random>; both are removed per
 * request now, but a process that dies mid-import leaves up to 2 GB (plus its extraction) in /tmp
 * forever. Anything older than an hour cannot belong to a live import (the route is rate-limited
 * to 3/min and an import is one request).
 */
const IMPORT_EXTRACT_PREFIX = 'screentinker-import-';
const IMPORT_STALE_MS = 60 * 60 * 1000;
function sweepImportTmp(now = Date.now()) {
  const old = (p) => { try { return now - fs.statSync(p).mtimeMs > IMPORT_STALE_MS; } catch (_) { return false; } };
  try {
    for (const f of fs.readdirSync(IMPORT_UPLOAD_DIR)) {
      const p = resolveWithin(IMPORT_UPLOAD_DIR, f);
      if (p && old(p)) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) {} }
    }
  } catch (_) { /* no upload dir yet */ }
  try {
    for (const f of fs.readdirSync(os.tmpdir())) {
      if (!f.startsWith(IMPORT_EXTRACT_PREFIX)) continue;
      const p = resolveWithin(os.tmpdir(), f);
      if (p && old(p)) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) {} }
    }
  } catch (_) { /* tmpdir unreadable: nothing to sweep */ }
}
sweepImportTmp();

/*
 * ⚠️ EXTRACTION IS CAPPED ON REAL BYTES. unzipper.Extract wrote whatever the archive inflated to,
 * so a 2 GB upload of zeros (or a few-MB bomb) could fill /tmp. Only the two shapes an export
 * contains are written — export.json and files/<content id>/<name> — every other entry is ignored,
 * symlinks are refused, names go through the bundle path normaliser (zip slip) and resolveWithin.
 * Each entry is capped at its claimed size, and the whole extraction at a total and a ratio.
 */
const IMPORT_MAX_ENTRIES = 50000;
const IMPORT_MAX_TOTAL_BYTES = 8 * 1024 * 1024 * 1024;   // an export is mostly already-compressed media
const IMPORT_MAX_RATIO = 50;                             // real bytes out per archive byte, whole archive
const IMPORT_MIN_BUDGET = 256 * 1024 * 1024;             // so a small, JSON-heavy export is never refused
// One entry's claimed ratio, as lib/html-bundle.js and lib/plugins/inbox.js check it. Real bytes are
// capped at the claim (inflateToFileCapped), so a claim that passes here bounds what is written.
const IMPORT_MAX_RATIO_ENTRY = 200;
async function extractImportZip(zipPath, extractDir) {
  const unzipper = require('unzipper');
  const { normalizeEntryPath } = require('../lib/html-bundle');
  const { inflateToFileCapped } = require('../lib/zip-inflate');
  const zipBytes = fs.statSync(zipPath).size;
  const budget = { remaining: Math.min(IMPORT_MAX_TOTAL_BYTES, Math.max(IMPORT_MIN_BUDGET, zipBytes * IMPORT_MAX_RATIO)) };
  const directory = await unzipper.Open.file(zipPath);
  const entries = directory.files || [];
  if (entries.length > IMPORT_MAX_ENTRIES) throw new Error(`archive has more than ${IMPORT_MAX_ENTRIES} entries`);
  const tooBig = (kind) => new Error(kind === 'too-large' ? 'archive inflates past the import limit' : 'archive entry is corrupt');
  for (const e of entries) {
    if (e.type === 'Directory') continue;
    if ((((Number(e.externalFileAttributes) || 0) >>> 16) & 0xF000) === 0xA000) throw new Error('archive contains a symlink');
    const name = normalizeEntryPath(e.path);
    if (!name) throw new Error('archive entry has an unsafe path');
    const parts = name.split('/');
    if (!(name === 'export.json' || (parts.length === 3 && parts[0] === 'files'))) continue;
    const claimed = Number(e.uncompressedSize) || 0;
    const packed = Number(e.compressedSize) || 0;
    if (claimed > 0 && (packed <= 0 || claimed / packed > IMPORT_MAX_RATIO_ENTRY)) {
      throw new Error(`archive entry claims a ${packed > 0 ? Math.round(claimed / packed) : 'infinite'}:1 compression ratio`);
    }
    if (claimed > budget.remaining) throw tooBig('too-large');
    const dest = resolveWithin(extractDir, name);
    if (!dest) throw new Error('archive entry has an unsafe path');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    await inflateToFileCapped(e, dest, claimed, budget, tooBig);
  }
}

/*
 * ⚠️ AUTHENTICATE BEFORE MULTER. The session check used to run inside the handler, AFTER
 * importUpload had already streamed up to 2 GB to disk — for anyone, token or not — and the 401 /
 * denySession returns never removed it. This resolves the same session, with the same statuses and
 * bodies, before a byte of the upload is accepted, and hands the result to the handler.
 */
const IMPORT_AREAS = Object.freeze(['dashboard', 'content', 'kiosk', 'widgets', 'layouts', 'playlists', 'schedule', 'walls', 'alerts', 'settings']);
function importStorageRefusal() {
  return { error: 'Storage limit reached: the files in this export do not fit in what is left of your storage. Free some space or upgrade, then import again.', code: 'STORAGE_LIMIT' };
}
function authenticateImport(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return res.status(401).json({ error: 'Token required' });

  let userId;
  let workspaceId;
  let sessionRole = null;
  let canBrand = false;
  const importBlocked = new Set();
  try {
    const session = resolveSessionUser(authHeader.split(' ')[1]);
    // A break-glass identity has no users row: the lookup this replaced returned nothing
    // for it, so the route 404'd. Preserve that.
    if (session.viaRecovery) return res.status(404).json({ error: 'User not found' });
    userId = session.user.id;
    sessionRole = session.user.role;
    // Import WRITES into the workspace and can overwrite its branding, so re-validate the JWT's
    // workspace claim against current membership (stale-access) rather than trusting it, then fall back.
    workspaceId = sessionWorkspaceId(session.user.id, session.user.role, session.decoded.current_workspace_id || null);
    if (!userId) return res.status(401).json({ error: 'Invalid token' });
  } catch (err) {
    if (err.code === 'user_not_found') return res.status(404).json({ error: 'User not found' });
    return denySession(res, err);
  }

  if (!workspaceId) return res.status(403).json({ error: 'No workspace context for import. Switch to a workspace first.' });

  /*
   * ⚠️ AN IMPORT IS A WRITE, SO A READ-ONLY MEMBER MAY NOT RUN ONE. This route is outside the
   * tenancy middleware (it resolves its own session to take a multipart upload), so nothing else
   * applied denyReadOnly's rule — a workspace_viewer could create devices, playlists and widgets
   * and overwrite the workspace's branding. Same rule as lib/tenancy.js denyReadOnly.
   */
  try {
    const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId);
    const ctx = ws && accessContext(userId, sessionRole, ws);
    if (!ctx || (!ctx.actingAs && ctx.workspaceRole === 'workspace_viewer')) {
      return res.status(403).json({ error: 'Read-only access' });
    }
    // #1192: an import writes every area; a person limited to some folders and playlists may not run one.
    if (require('../lib/resource-scope').scopeForUser(db, userId, sessionRole, ws.id)) {
      return res.status(403).json(require('../lib/resource-scope').refusedBody());
    }
    /*
     * View-only areas (#1153): this route is mounted at app level, outside the tenant router loops,
     * so lib/page-access.js writeGate never runs here. An import writes screens, content, kiosk
     * pages, widgets, layouts, playlists, schedules, walls, alerts and branding, so a member whose
     * groups make any of those areas view only (or hide it) may not run one. Staff are exempt.
     */
    /*
     * Branding is a workspace admin power (routes/white-label.js requireWorkspaceAdmin, i.e.
     * lib/permissions canAdmin): the same test decides whether the import may apply white_label.
     */
    const orgM = require('../lib/tenancy').orgMembershipOf(userId, ws.organization_id);
    canBrand = !!require('../lib/permissions').canAdmin({
      isPlatformAdmin: PLATFORM_ROLES.includes(sessionRole),
      orgRole: orgM ? orgM.role : null,
      workspaceRole: ctx.workspaceRole,
    });
    if (!require('../middleware/auth').isPlatformStaff(sessionRole)) {
      const pa = require('../lib/page-access');
      const access = pa.accessFor(db, { workspaceId, userId, isAdmin: !!ctx.actingAs || ctx.workspaceRole === 'workspace_admin' });
      const blocked = IMPORT_AREAS.find((area) => pa.writeBlocked(access, area));
      if (blocked) return res.status(403).json(pa.readOnlyBody(blocked));
      // Queues and curbside locations are not refused as a whole: the import skips them, and says so.
      for (const area of ['queue', 'curbside']) if (pa.writeBlocked(access, area)) importBlocked.add(area);
    }
  } catch (err) {
    return res.status(403).json({ error: 'Access denied' });
  }
  /*
   * ⚠️ THE STORAGE ALLOWANCE, BEFORE A BYTE IS ACCEPTED. The restored files land in the shared
   * content dir like any upload, so an account already at its limit may not import any. The
   * handler then checks the real size of what it is about to copy against what is left.
   */
  let storageRoom = null;
  try { storageRoom = require('../middleware/subscription').storageRoomBytes(userId, workspaceId); } catch (_) { storageRoom = null; }
  if (storageRoom !== null && storageRoom <= 0) return res.status(403).json(importStorageRefusal());
  req.importAuth = { userId, workspaceId, sessionRole, canBrand, storageRoom, blockedAreas: importBlocked };
  next();
}

/*
 * QA pass 7 verify7-1: the play state of an imported content row. expires_at only as a positive
 * integer (seconds); is_active 0 or 1, and 0 when the expiry has already passed (an export taken
 * before the expiry and imported after it must not play the item). A file without the keys (older
 * exports) imports active with no expiry, as before. Tags and meta go through the editor's own
 * normalizers, so a hand-edited file stores nothing the content routes would refuse.
 */
function importedContentPlayState(c) {
  const exp = Number(c && c.expires_at);
  const expiresAt = Number.isInteger(exp) && exp > 0 ? exp : null;
  let isActive = c && (c.is_active === 0 || c.is_active === false || c.is_active === '0') ? 0 : 1;
  if (expiresAt !== null && expiresAt <= Math.floor(Date.now() / 1000)) isActive = 0;
  const { normalizeTags, normalizeMeta } = require('../lib/content-tags');
  const tags = c && c.tags !== undefined ? normalizeTags(c.tags) : undefined;
  const meta = c && c.meta !== undefined ? normalizeMeta(c.meta) : undefined;
  return {
    expiresAt,
    isActive,
    tagsText: Array.isArray(tags) && tags.length ? JSON.stringify(tags) : null,
    metaText: meta && typeof meta === 'object' && Object.keys(meta).length ? JSON.stringify(meta) : null,
  };
}

/*
 * Imported content rows: the URL and type get the same gates the content routes apply
 * (routes/content.js POST /remote, PUT /:id). A live transport is player-opened (LAN allowed);
 * a hold is hold://blank|freeze; everything else is server-retrievable and SSRF-gated. Returns
 * null when the row may be imported, else a reason.
 */
function importedContentRefusal(c) {
  const mime = c.mime_type;
  if (mime != null && (typeof mime !== 'string' || !/^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,99}$/i.test(mime))) {
    return 'invalid mime_type';
  }
  const url = c.remote_url;
  const { HOLD_MIME } = require('../lib/hold-item');
  if (mime === HOLD_MIME) return url && !/^hold:\/\/(blank|freeze)$/.test(String(url)) ? 'invalid hold url' : null;
  if (!url) return null;
  if (typeof url !== 'string') return 'invalid remote_url';
  const ru = require('../lib/remote-url');
  let err;
  if (mime === ru.RTSP_MIME) err = ru.validateRtspUrl(url);
  else if (mime === ru.HDMI_IN_MIME) err = ru.validateHdmiInUrl(url);
  else if (mime === ru.LIVE_MIME) err = ru.validatePlayerOpenedUrl(url);
  else err = ru.validateRemoteUrl(url);
  return err ? err.error : null;
}

/*
 * ⚠️ A DIGEST NAME IS A CLAIM UNTIL THE BYTES ARE HASHED. The restore keeps <sha256><ext> names
 * (see below), and contentDir is SHARED across workspaces — so an archive naming a file after
 * another tenant's digest overwrote that tenant's media with its own bytes. The name is kept only
 * when the bytes hash to it, and an existing file is never written over: if it is there and its
 * bytes match, it is reused (refcounted, lib/content-files.js); otherwise a fresh uuid name is used.
 * Returns the destination basename, or null when the copy failed.
 */
function restoreImportedFile(srcPath, srcName, newId, ext) {
  if (isDigestName(srcName)) {
    const claimed = path.basename(srcName).split('.')[0];
    if (digestFileSync(srcPath) === claimed) {
      const name = path.basename(srcName);
      const dest = path.join(config.contentDir, name);
      if (fs.existsSync(dest)) {
        if (digestFileSync(dest) === claimed) return name;
      } else if (copyFileExclusive(srcPath, dest)) {
        return name;
      }
    }
  }
  // A row's file and its thumbnail can share an extension, so the second one gets its own uuid
  // instead of truncating the first (which the old 'w' copy did).
  for (const name of [`${newId}${ext}`, `${require('uuid').v4()}${ext}`]) {
    if (copyFileExclusive(srcPath, path.join(config.contentDir, name))) return name;
  }
  return null;
}
// copyFileBytes truncates; refuse to overwrite by claiming the name with O_EXCL first.
function copyFileExclusive(src, dest) {
  try { fs.closeSync(fs.openSync(dest, 'wx')); } catch (_) { return false; }
  try { copyFileBytes(src, dest); return true; } catch (_) {
    try { fs.unlinkSync(dest); } catch (_2) {}
    return false;
  }
}

/*
 * Scale-out (docs/scale-out.md): an import WRITES into the session's workspace. When that workspace
 * is a copy (origin_node_id set) the whole upload is forwarded to the primary — before multer, so
 * the multipart stream is still intact — and nothing lands here. Session errors are left to
 * authenticateImport, which reports them exactly as the handler always has.
 */
function proxyImportIfCopied(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return next();
  let ws = null;
  try {
    const session = resolveSessionUser(authHeader.split(' ')[1]);
    if (session.viaRecovery) return next();
    const wsId = sessionWorkspaceId(session.user.id, session.user.role, session.decoded.current_workspace_id || null);
    ws = wsId ? db.prepare('SELECT id, origin_node_id FROM workspaces WHERE id = ?').get(wsId) : null;
  } catch (e) { return next(); }
  if (ws && replicaProxy.shouldIntercept(req, ws)) return replicaProxy.proxyToPrimary(req, res, config);
  next();
}

router.post('/import', proxyImportIfCopied, authenticateImport, importUpload.single('file'), async (req, res) => {
  // The upload and its extraction are removed however the handler ends (return, throw, or success).
  // ⚠️ AND BEFORE THE RESPONSE LEAVES. The finally alone ran after res.json() had already written
  // the reply, so a client could read it, look in tmp, and still find screentinker-import-*. Every
  // response handleImport sends is its last act, so cleaning up as the response ends is safe.
  const cleanup = () => {
    discardImportZip(req);
    if (req.importExtractDir) { try { fs.rmSync(req.importExtractDir, { recursive: true, force: true }); } catch (_) {} }
  };
  const end = res.end;
  res.end = function (...args) { cleanup(); return end.apply(this, args); };
  try {
    await handleImport(req, res);
  } finally {
    cleanup();
  }
});

/* ───────────── v3 import helpers (QA pass 5 fresh-1, fresh-2, fresh-3) ───────────── */

function importableDataSourceType(type) {
  if (!type || type.length > 64) return false;
  if (type === 'ical' || type === 'weather') return true;
  try { if (require('../lib/data-sources/builtin-types').getBuiltinType(type)) return true; } catch (_) { /* no builtins */ }
  try { return !!require('../lib/plugins/registry').hasDataSource(type); } catch (_) { return false; }
}

/** A zone id from the file: the zone this import created, or a built-in template's own zone. */
function importedZoneId(zoneId, idMap) {
  if (!zoneId) return null;
  if (idMap.zones[zoneId]) return idMap.zones[zoneId];
  const z = db.prepare('SELECT l.is_template FROM layout_zones z JOIN layouts l ON l.id = z.layout_id WHERE z.id = ?').get(String(zoneId));
  return z && z.is_template ? String(zoneId) : null;
}

/** A layout id from the file: one this import created, or a built-in template (shared by every tenant). */
function importedLayoutId(layoutId, idMap) {
  if (!layoutId) return null;
  if (idMap.layouts[layoutId]) return idMap.layouts[layoutId];
  return (db.prepare('SELECT is_template FROM layouts WHERE id = ?').get(String(layoutId)) || {}).is_template ? String(layoutId) : null;
}

/*
 * A playlist's published_structure from the file, with every id moved through the import's maps.
 * ⚠️ AN ID THAT IS NOT IN A MAP NEVER STAYS: the file is untrusted, and a raw content or widget id
 * could name another tenant's row on this server. A row whose content, widget or child is unknown is
 * dropped (as the draft items are), an unknown zone becomes "no zone", and the rows the draft import
 * does not carry either (local slots, campaign layout items, experiment markers) are left out.
 * Returns null when the file has no usable structure.
 */
function importedStructure(text, idMap) {
  let rows;
  try { rows = typeof text === 'string' ? JSON.parse(text) : text; } catch (_) { return null; }
  if (!Array.isArray(rows)) return null;
  const out = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object' || r.slot_id || r.layout_ref_id) continue;
    const content = r.content_id ? idMap.content[r.content_id] : null;
    const widget = r.widget_id ? idMap.widgets[r.widget_id] : null;
    const child = r.child_playlist_id ? idMap.playlists[r.child_playlist_id] : null;
    if ((r.content_id && !content) || (r.widget_id && !widget) || (r.child_playlist_id && !child)) continue;
    if (!content && !widget && !child) continue;
    const { experiment_id, zone_sources, ...rest } = r;
    void experiment_id; void zone_sources;
    out.push({ ...rest, content_id: content, widget_id: widget, child_playlist_id: child, zone_id: importedZoneId(r.zone_id, idMap) });
  }
  return out;
}

/*
 * Slide decks and sign translations from the file. Every id inside a document moves through the
 * maps; a slide's widget_id that this import did not create is cleared (publish would otherwise reuse
 * a widget the deck does not own, the reason POST /slide-decks/:id/duplicate clears them too).
 * published_widget_ids and published_variants keep only widgets this import created, so a later
 * publish or delete can only ever touch this deck's own widgets.
 */
function importSlideDecks(data, { userId, workspaceId, idMap, stats, followSlugs, uuid }) {
  const decks = Array.isArray(data.slide_decks) ? data.slide_decks : [];
  if (!decks.length) return;
  const deckLib = require('../lib/slide-deck');
  const own = new Set(Object.values(idMap.widgets));
  const ids = { ...idMap.content, ...idMap.widgets };
  const mapDoc = (docText) => {
    let doc;
    try { doc = JSON.parse(followSlugs(remapIdsIn(typeof docText === 'string' ? docText : JSON.stringify(docText || {}), ids))); } catch (_) { doc = { slides: [] }; }
    doc = deckLib.normalizeDeck(doc);
    for (const sl of doc.slides || []) if (sl.widget_id && !own.has(sl.widget_id)) sl.widget_id = null;
    return doc;
  };
  const deckMap = {};
  for (const d of decks) {
    if (!d || typeof d !== 'object' || !d.id) continue;
    const name = String(d.name || '').trim().slice(0, 120) || 'Imported deck';
    let pub = [];
    try { pub = JSON.parse(d.published_widget_ids || '[]'); } catch (_) { pub = []; }
    pub = (Array.isArray(pub) ? pub : []).map((w) => idMap.widgets[w]).filter(Boolean);
    let variants = {};
    try { variants = JSON.parse(d.published_variants || '{}') || {}; } catch (_) { variants = {}; }
    const mappedVariants = {};
    for (const [aspect, m] of Object.entries(variants && typeof variants === 'object' ? variants : {})) {
      if (!m || typeof m !== 'object') continue;
      const inner = {};
      for (const [base, v] of Object.entries(m)) if (idMap.widgets[base] && idMap.widgets[v]) inner[idMap.widgets[base]] = idMap.widgets[v];
      if (Object.keys(inner).length) mappedVariants[String(aspect).slice(0, 20)] = inner;
    }
    const newId = uuid.v4();
    deckMap[d.id] = newId;
    const ts = Math.floor(Date.now() / 1000);
    db.prepare(`INSERT INTO slide_decks (id, workspace_id, user_id, name, doc, playlist_id, published_widget_ids, published_variants, published_aspect, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(newId, workspaceId, userId, name, JSON.stringify(mapDoc(d.doc)), d.playlist_id ? (idMap.playlists[d.playlist_id] || null) : null,
        JSON.stringify(pub), JSON.stringify(mappedVariants), typeof d.published_aspect === 'string' ? d.published_aspect.slice(0, 20) : null, d.created_at || ts, ts);
    stats.slide_decks = (stats.slide_decks || 0) + 1;
  }
  const needsReview = require('../lib/release-policy').approvalRequired(db, workspaceId);
  for (const t of (Array.isArray(data.sign_translations) ? data.sign_translations : [])) {
    if (!t || typeof t !== 'object' || !deckMap[t.source_deck_id]) continue;
    const lang = String(t.lang || '').slice(0, 20);
    if (!lang) continue;
    let wm = {};
    try { wm = JSON.parse(t.widget_map || '{}') || {}; } catch (_) { wm = {}; }
    const mappedWm = {};
    for (const [a, b] of Object.entries(wm && typeof wm === 'object' ? wm : {})) if (idMap.widgets[a] && idMap.widgets[b]) mappedWm[idMap.widgets[a]] = idMap.widgets[b];
    const ts = Math.floor(Date.now() / 1000);
    /*
     * An approved translation changes what a screen set to its language shows, with no playlist
     * publish, so where review is required only a reviewer or an admin approves one (routes/
     * ai-private.js). The file's "approved" is not that: here it is a draft, and its widgets are not
     * used until it is approved.
     */
    db.prepare(`INSERT OR IGNORE INTO sign_translations (id, workspace_id, source_deck_id, lang, status, doc, notes, widget_map, created_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(uuid.v4(), workspaceId, deckMap[t.source_deck_id], lang, t.status === 'approved' && !needsReview ? 'approved' : 'draft', JSON.stringify(mapDoc(t.doc)),
        typeof t.notes === 'string' ? t.notes : '[]', JSON.stringify(needsReview ? {} : mappedWm), userId, t.created_at || ts, ts);
    stats.sign_translations = (stats.sign_translations || 0) + 1;
    if (needsReview && t.status === 'approved') stats.sign_translations_held = (stats.sign_translations_held || 0) + 1;
  }
}

/*
 * QA pass 6 fresh6-1: a group's own settings from an export, each checked the way PUT
 * /api/groups/:id and POST /:id/assign-playlist check it. The default playlist only through the
 * import's playlist map (never a raw id from the file, which could name another tenant's). An older
 * export without these fields imports as before. Automatic OS installs need a workspace admin, as
 * on the route; anyone else's import keeps only 'notify'.
 */
function importGroupSettings(g, groupId, { idMap, canAdmin }) {
  const dh = require('../lib/device-health');
  const hhmm = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const playlistId = g.playlist_id && idMap.playlists[g.playlist_id] ? idMap.playlists[g.playlist_id] : null;
  const priority = Number.isInteger(g.priority) && Math.abs(g.priority) <= 1000000 ? g.priority : 0;
  const backend = typeof g.sync_backend === 'string' && require('../lib/sync-backend').BACKENDS.includes(g.sync_backend) ? g.sync_backend : 'auto';
  const reboot = typeof g.reboot_schedule === 'string' && hhmm.test(g.reboot_schedule) ? g.reboot_schedule : null;
  const osPolicy = g.os_update_policy && dh.validPolicy(g.os_update_policy) && (canAdmin || g.os_update_policy === 'notify') ? g.os_update_policy : null;
  const osTime = g.os_update_time && dh.validTime(g.os_update_time) ? g.os_update_time : null;
  db.prepare(`UPDATE device_groups SET playlist_id = ?, priority = ?, sync_enabled = ?, sync_backend = ?, reboot_schedule = ?, os_update_policy = ?, os_update_time = ?
              WHERE id = ?`).run(playlistId, priority, g.sync_enabled ? 1 : 0, backend, reboot, osPolicy, osTime, groupId);
}

/*
 * Publish again, after the import's transaction has committed, every playlist that was published in
 * the export. With a structure in the file the RELEASED version is rebuilt (the rows as last
 * published, which may differ from the draft that came with it), through the same path an approval
 * workspace uses to rebuild a release (publishPlaylist fromPublishedStructure). The device-facing
 * snapshot is then built here from this server's rows, never copied from the file. A smart playlist
 * is published from its rules; an older export with no structure from its imported rows.
 *
 * ⚠️ NOT IN A WORKSPACE THAT REQUIRES APPROVAL. "Published" in the file is a decision made in another
 * workspace, or typed into a file. publishPlaylist is the last step AFTER the approval gate
 * (lib/release-policy.js), so calling it here put the file's playlists on screens nobody here had
 * reviewed. They stay the drafts the import wrote, for everyone, admins included, as a publish by
 * hand would (lib/releases.js releasePlaylist): submit, approve, publish.
 * Returns { done, failed, held }.
 */
function republishImported(list, req) {
  let done = 0, failed = 0;
  if (!list.length) return { done, failed, held: 0 };
  if (require('../lib/release-policy').approvalRequired(db, req.importAuth.workspaceId)) return { done, failed, held: list.length };
  const playlists = require('./playlists');
  const io = req.app && req.app.get('io');
  const order = (v) => (['shuffle', 'weighted', 'sequential'].includes(String(v || '').toLowerCase()) ? String(v).toLowerCase() : 'sequential');
  // Nested playlists first (QA verify6-1), so a parent is flattened from each child's release
  // (publishPlaylist, nestedReleased), never from a child whose release is not restored yet.
  const ids = list.map((p) => p.id);
  const nested = new Set(db.prepare(`SELECT DISTINCT child_playlist_id AS id FROM playlist_items WHERE child_playlist_id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.id));
  list = [...list.filter((p) => nested.has(p.id)), ...list.filter((p) => !nested.has(p.id))];
  for (const p of list) {
    try {
      if (!p.smart && Array.isArray(p.structure)) {
        // The draft that came with it differs from the release: it stays marked as unpublished edits.
        const sets = [p.pendingDraft ? "status = 'draft'" : "status = 'published'", "published_snapshot = '[]'", 'published_structure = ?', 'published_playback_order = ?', 'published_smart_rules = smart_rules'];
        const args = [JSON.stringify(p.structure), order(p.order)];
        if (p.layout !== undefined) { sets.push('published_layout_id = ?'); args.push(p.layout); } else sets.push('published_layout_id = layout_id');
        // The released background colour (QA pass 6), like the released layout.
        if (p.bg !== undefined) { sets.push('published_background_color = ?'); args.push(p.bg); }
        db.prepare(`UPDATE playlists SET ${sets.join(', ')} WHERE id = ?`).run(...args, p.id);
        playlists.publishPlaylist(p.id, io, undefined, { fromPublishedStructure: true });
      } else {
        playlists.publishPlaylist(p.id, io);
      }
      done++;
    } catch (e) {
      failed++;
      console.warn('[import] republish', p.id, e && e.message);
      try { db.prepare("UPDATE playlists SET status = 'draft', published_snapshot = NULL, published_structure = NULL WHERE id = ? AND published_snapshot = '[]'").run(p.id); } catch (_) { /* left as is */ }
    }
  }
  return { done, failed, held: 0 };
}

async function handleImport(req, res) {
  const { userId, workspaceId, sessionRole, canBrand, storageRoom, blockedAreas = new Set() } = req.importAuth;
  const importerIsPlatformAdmin = PLATFORM_ROLES.includes(sessionRole);

  let data;
  let extractedFiles = {}; // Map of old content ID -> { filepath, thumbnail }

  if (req.file) {
    // ZIP upload — extract export.json and files/
    const zipPath = importZipPath(req);
    if (!zipPath) return res.status(400).json({ error: 'Upload not found' });
    try {
      const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), IMPORT_EXTRACT_PREFIX));
      req.importExtractDir = extractDir;   // removed by the route wrapper's finally

      await extractImportZip(zipPath, extractDir);

      // Read the JSON manifest
      const jsonPath = path.join(extractDir, 'export.json');
      if (!fs.existsSync(jsonPath)) {
        discardImportZip(req);
        return res.status(400).json({ error: 'ZIP does not contain export.json' });
      }
      data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

      // Map extracted files by content ID, with path traversal validation
      const filesDir = path.join(extractDir, 'files');
      if (fs.existsSync(filesDir)) {
        for (const contentDir of fs.readdirSync(filesDir)) {
          // Contained to files/ (lib/safe-path). The bare startsWith(extractDir) this replaced
          // also admitted a sibling sharing the prefix, `screentinker-import-<ts>x/...`.
          const contentPath = resolveWithin(filesDir, contentDir);
          if (!contentPath) continue;
          if (!fs.statSync(contentPath).isDirectory()) continue;
          const files = fs.readdirSync(contentPath);
          extractedFiles[contentDir] = files.map(f => {
            const filePath = resolveWithin(contentPath, f);
            if (!filePath) return null;
            return { name: f, path: filePath };
          }).filter(Boolean);
        }
      }

      // Cleanup uploaded zip
      discardImportZip(req);
    } catch (err) {
      discardImportZip(req);
      return res.status(400).json({ error: 'Failed to extract ZIP: ' + err.message });
    }
  } else {
    data = req.body;
  }
  if (!data || !data.format || !data.format.startsWith('screentinker-export')) {
    return res.status(400).json({ error: 'Invalid export file. Must be a ScreenTinker export JSON.' });
  }

  const isV2 = V2_FORMATS.has(data.format);
  const uuid = require('uuid');
  const stats = { devices: 0, content: 0, widgets: 0, layouts: 0, playlists: 0, schedules: 0, video_walls: 0, kiosk_pages: 0, device_groups: 0 };

  // Map old IDs to new IDs
  const idMap = { devices: {}, content: {}, widgets: {}, layouts: {}, zones: {}, playlists: {}, groups: {}, walls: {}, kiosk: {} };
  // QA pass 8 fresh8-2: queues and curbside locations created again, and what the import says about them.
  const queueMap = {};
  const curbsideMap = {};
  const queuesMade = [];
  const locationsMade = [];
  const linkNotes = [];

  /*
   * ⚠️ CORPORATE (spec §6.3). Corporate playlists come back as corporate ONLY when the importer can
   * author them AND the target is the org's head office workspace; anywhere else they are ordinary
   * playlists and each local slot becomes its fallback item (or is dropped), reported in the summary.
   * This route is outside resolveTenancy, so the actor is built here.
   */
  let corpImport = false;
  let corpOrgId = null;
  const actorLib = require('../lib/corporate/actor');
  // The importer, as the corporate backstop must judge every write below: this route resolves its own
  // session (multipart), so it never passes resolveTenancy where the request actor is normally set.
  const importer = actorLib.fromUser({ id: userId, role: sessionRole });
  // For the rest of THIS request (the transaction and the v1 conversion after it): fail closed.
  actorLib.als.enterWith(importer);
  try {
    const wsOrg = db.prepare('SELECT w.organization_id, o.hq_workspace_id FROM workspaces w JOIN organizations o ON o.id = w.organization_id WHERE w.id = ?').get(workspaceId);
    corpOrgId = wsOrg ? wsOrg.organization_id : null;
    corpImport = !!(wsOrg && wsOrg.hq_workspace_id === workspaceId && actorLib.canAuthorOrg(importer, corpOrgId));
  } catch (_) { corpImport = false; }
  const exportedSlots = new Map((Array.isArray(data.corporate_slots) ? data.corporate_slots : []).map((x) => [x.id, x]));

  /*
   * ⚠️ THE FILES MUST FIT, CHECKED ON THEIR REAL SIZE BEFORE ANY IS COPIED. Every file the content
   * loop below could restore (a row that passes the gates, an allowed extension) is counted by its
   * bytes on disk, never by the export's file_size, which the archive's author writes. Refusing here,
   * before the transaction, leaves nothing behind in the shared content dir.
   */
  if (storageRoom !== null) {
    let need = 0;
    for (const c of (data.content || [])) {
      if (!c || importedContentRefusal(c)) continue;
      for (const f of (extractedFiles[c.id] || [])) {
        if (!INLINE_SAFE_EXTS.has(path.extname(f.name).toLowerCase())) continue;
        try { need += fs.statSync(f.path).size; } catch (_) { /* not there: not copied */ }
      }
    }
    if (need > storageRoom) return res.status(403).json(importStorageRefusal());
  }

  const whiteLabelSkipped = !!(data.white_label && workspaceId && !canBrand);
  const toRepublish = [];     // playlists that were published in the export (republishImported)
  const slugMap = {};         // exported data source slug -> its slug here, only where they differ
  const scheduleSkips = [];   // schedule rows refused by importedScheduleFields, with the reason
  let schedulesUnpinned = 0;
  const importDb = db.transaction(() => {
    /*
     * Import devices as screens WAITING FOR A PLAYER (lib/import-adopt.js). A new player is paired
     * with its own code and pointed at one of these (Add screen, "Takes the place of"), which moves
     * this row's configuration onto it. No pairing code (QA verify-2): no player can be told one,
     * and a player that generated the same code was refused on the UNIQUE index for ever.
     */
    for (const d of (data.devices || [])) {
      const newId = uuid.v4();
      idMap.devices[d.id] = newId;
      const tags = require('../lib/content-tags').normalizeTags(d.tags == null ? undefined : require('../lib/content-tags').parseTags(d.tags));
      db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, screen_width, screen_height, tags, created_at) VALUES (?, ?, ?, ?, NULL, 'provisioning', ?, ?, ?, ?)`).run(newId, userId, workspaceId, d.name, d.screen_width || null, d.screen_height || null, tags && tags.length ? JSON.stringify(tags) : null, d.created_at || Math.floor(Date.now() / 1000));
      stats.devices++;
    }

    // Import content metadata + files from ZIP if available
    for (const c of (data.content || [])) {
      // Same URL / type gates as the content routes; a refused row is left out (items naming it
      // are dropped like any other unknown content id) and counted.
      if (importedContentRefusal(c)) {
        stats.content_refused = (stats.content_refused || 0) + 1;
        continue;
      }
      const newId = uuid.v4();
      idMap.content[c.id] = newId;

      let newFilepath = '';
      let newThumbnail = null;

      // Copy files from ZIP extract if available
      const files = extractedFiles[c.id];
      if (files && files.length > 0) {
        for (const f of files) {
          // The archive chooses this name, so the extension is caller-controlled — the
          // same defect the upload path fixes. Constrain it to the media allowlist; an
          // entry with any other extension is skipped rather than written to the content
          // dir under a name the browser would treat as an active document.
          const ext = path.extname(f.name).toLowerCase();
          if (!INLINE_SAFE_EXTS.has(ext)) continue;
          /*
           * ⚠️ A CONTENT-ADDRESSED NAME IS KEPT, and everything else is re-named to the new id.
           *
           * Files received over the mesh are stored as <sha256><ext>, and `filepath` sits inside
           * the player's structural fingerprint. Renaming them on restore therefore changed the
           * fingerprint of every playlist holding one — restarting playback at item 1 on every web
           * and BrightSign screen in the estate, for files whose bytes had not changed at all.
           *
           * It also broke the far side: a hub re-pushing after a restore found no matching digest,
           * concluded the assets were absent, re-transferred every one of them and charged the
           * customer's storage allowance a second time for bytes they already had.
           *
           * Keeping the name is safe precisely because it IS the digest: identical name means
           * identical bytes, so two rows sharing one is correct rather than a collision — and
           * unlinking is refcounted now (lib/content-files.js), so neither row can take the other's
           * file with it.
           */
          // ...and only once its bytes are hashed and nothing is written over: restoreImportedFile.
          try {
            const destName = restoreImportedFile(f.path, f.name, newId, ext);
            if (!destName) throw new Error('copy failed');
            // Match original filepath vs thumbnail
            if (c.original_filepath && f.name === c.original_filepath) {
              newFilepath = destName;
            } else if (c.original_thumbnail && f.name === c.original_thumbnail) {
              newThumbnail = destName;
            } else if (!newFilepath) {
              // Fallback: first non-thumbnail file is the content
              newFilepath = destName;
            }
            stats.files_restored = (stats.files_restored || 0) + 1;
          } catch (err) {
            // File copy failed, content will need re-upload
          }
        }
      }

      /*
       * ⚠️ byte_digest IS COMPUTED FROM THE RESTORED BYTES — the fifth writer named in that
       * column's own migration note, and the one that was missed when the other four were done.
       *
       * Without it every restored row carries NULL, so the dedup lookup can never match one: a
       * hub re-pushing content this server already holds transfers all of it again and spends the
       * operator's allowance on storage they have already paid for. Hashing here costs one streamed
       * read of a file written moments ago; failing to hash degrades to "cannot dedup", which is
       * where the row would have been anyway, so it must never lose the restore.
       */
      let restoredDigest = null;
      // file_size is what the storage allowance sums, so it is the restored file's real size, never
      // the export's claim (0, or negative, would hide the bytes from the allowance). No file, no bytes.
      let restoredSize = 0;
      if (newFilepath) {
        // Synchronous because this runs inside the restore's transaction — see digestFileSync.
        restoredDigest = digestFileSync(path.join(config.contentDir, newFilepath));
        try { restoredSize = fs.statSync(path.join(config.contentDir, newFilepath)).size; } catch (_) { restoredSize = 0; }
      }

      // verify7-1: the expiry and active flag as exported (an expired item stays inactive, and the
      // #157 sweep ends a future expiry on time), tags and meta through the editor's own normalizers.
      const { expiresAt, isActive, tagsText, metaText } = importedContentPlayState(c);
      db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size, duration_sec, remote_url, thumbnail_path, width, height, created_at, byte_digest, expires_at, is_active, tags, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(newId, userId, workspaceId, c.filename, newFilepath, c.mime_type, restoredSize, c.duration_sec || null, c.remote_url || null, newThumbnail, c.width || null, c.height || null, c.created_at || Math.floor(Date.now() / 1000), restoredDigest, expiresAt, isActive, tagsText, metaText);
      stats.content++;
      // The restored file is local; if the workspace writes to a bucket it moves there once this
      // transaction has committed (a rolled-back import leaves no row, and the settle is a no-op).
      if (newFilepath) require('../lib/storage/locations').settleSoon(newId);
    }

    /*
     * Import kiosk pages BEFORE widgets: a page reaches a screen through a webpage widget that frames
     * /api/kiosk/<page id>/render ("Kiosk: <name>"). The widget loop below rewrites that id to the
     * page's new one, so the imported widget shows the imported page (and the revision recorded for
     * it says so). Left as exported, it framed the SOURCE workspace's page on this server, or
     * nothing on another server, and the imported copy had no widget pointing at it. Content is
     * imported above, so a page's content references move to the imported copies here too.
     */
    for (const k of (data.kiosk_pages || [])) {
      const newId = uuid.v4();
      idMap.kiosk[k.id] = newId;
      const config = remapIdsIn(typeof k.config === 'string' ? k.config : JSON.stringify(k.config || {}), idMap.content);
      db.prepare(`INSERT INTO kiosk_pages (id, user_id, workspace_id, name, config, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(newId, userId, workspaceId, k.name, config, k.created_at || Math.floor(Date.now() / 1000));
      stats.kiosk_pages++;
    }

    /*
     * Data sources (v3, QA fresh-3) BEFORE widgets and decks: slides and widgets name a source by its
     * slug ({{ds:slug.field}}), so the slug is kept when it is free in this workspace. When it is
     * taken, the source gets a new one and every imported widget, deck and translation that named
     * the old one is rewritten to it (lib/data-sources/slug-refs.js, the rename's own rewrite).
     * A source whose credentials the export could not carry (they are removed from every export)
     * arrives with its status saying to enter them again.
     */
    for (const ds of (Array.isArray(data.data_sources) ? data.data_sources : [])) {
      if (!ds || typeof ds !== 'object') continue;
      const type = String(ds.type || '');
      if (!importableDataSourceType(type)) { stats.data_sources_skipped = (stats.data_sources_skipped || 0) + 1; continue; }
      let cfg = ds.config;
      if (typeof cfg === 'string') { try { cfg = JSON.parse(cfg); } catch (_) { cfg = null; } }
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) { stats.data_sources_skipped = (stats.data_sources_skipped || 0) + 1; continue; }
      // A hand-edited file that carries an encrypted value, a secret-named key or a key inside an
      // address anyway does not bring it in, and the source then asks for its credentials.
      const cfgText = JSON.stringify(cfg);
      const configText = require('../lib/mesh/replication').scrubJson(cfgText, { urls: true });
      // Capped before any regex, and the underscores trimmed without /^_+|_+$/ (slow on a long run of
      // underscores from a hand-made file).
      let base = String(ds.slug || ds.name || 'source').slice(0, 200).toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
      let a0 = 0, a1 = base.length;
      while (a0 < a1 && base[a0] === '_') a0++;
      while (a1 > a0 && base[a1 - 1] === '_') a1--;
      base = base.slice(a0, a1).slice(0, 60) || 'source';
      let slug = base;
      for (let n = 1; db.prepare('SELECT 1 FROM data_sources WHERE workspace_id = ? AND slug = ?').get(workspaceId, slug); n++) slug = `${base}_${n}`;
      if (ds.slug && slug !== ds.slug) slugMap[ds.slug] = slug;
      const need = ds.credentials_removed || configText !== cfgText ? { needs: true } : require('../lib/trust/import-restore').dataSourceNeedsSecret({ type, config: configText });
      const cached = typeof ds.cached_data === 'string' ? ds.cached_data : (ds.cached_data != null ? JSON.stringify(ds.cached_data) : null);
      const ts = Math.floor(Date.now() / 1000);
      db.prepare(`INSERT INTO data_sources (id, workspace_id, slug, name, type, config, cached_data, last_fetched_at, last_status, last_error, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`)
        .run(`ds_${uuid.v4()}`, workspaceId, slug, String(ds.name || slug).slice(0, 200), type, configText, cached,
          need.needs ? 'error' : 'pending', need.needs ? 'Imported from another server: enter the credentials again.' : null, ds.created_at || ts, ts);
      stats.data_sources = (stats.data_sources || 0) + 1;
      if (need.needs) stats.data_sources_need_credentials = (stats.data_sources_need_credentials || 0) + 1;
    }
    const slugRefs = require('../lib/data-sources/slug-refs');
    const followSlugs = (text) => {
      if (!Object.keys(slugMap).length || typeof text !== 'string') return text;
      let obj;
      try { obj = JSON.parse(text); } catch (_) { return text; }
      let changed = false;
      for (const [from, to] of Object.entries(slugMap)) if (slugRefs.rewriteConfig(obj, from, to)) changed = true;
      return changed ? JSON.stringify(obj) : text;
    };

    // QA pass 8 fresh8-2: queues and curbside locations, created again with new links (see the export).
    // lib/queue-curbside-carry.js does the creating and the widget relink, the same for the
    // organization restore (QA pass 9 verify9-3).
    const carry = require('../lib/queue-curbside-carry');
    const clip = (v) => String(v == null ? '' : v).slice(0, 80);
    // QA pass 9 (verify9-2): ids in the file that were skipped for the importer's access, so a widget
    // that showed one is not also reported as showing something "not in this file".
    const skippedQueues = new Map();
    const skippedLocations = new Map();
    if (Array.isArray(data.queues) && data.queues.length) {
      if (blockedAreas.has('queue')) {
        for (const q of data.queues) if (q && typeof q.id === 'string') skippedQueues.set(q.id, q.name);
        linkNotes.push(`Not created: ${data.queues.length} "Now serving" queue(s) (${data.queues.slice(0, 5).map((q) => `"${clip(q && q.name)}"`).join(', ')}), because Now serving is view-only or hidden for you. Ask a workspace admin to create them.`);
      } else {
        for (const q of data.queues) {
          if (!q || typeof q.id !== 'string') continue;
          const made = carry.recreateQueue(db, q, { workspaceId, userId });
          queueMap[q.id] = made.id;
          queuesMade.push(made.name);
        }
        if (queuesMade.length) stats.queues = queuesMade.length;
      }
    }
    if (Array.isArray(data.curbside_locations) && data.curbside_locations.length) {
      if (blockedAreas.has('curbside')) {
        for (const l of data.curbside_locations) if (l && typeof l.id === 'string') skippedLocations.set(l.id, l.name);
        linkNotes.push(`Not created: ${data.curbside_locations.length} curbside location(s) (${data.curbside_locations.slice(0, 5).map((l) => `"${clip(l && l.name)}"`).join(', ')}), because Curbside pickup is view-only or hidden for you. Ask a workspace admin to create them.`);
      } else {
        for (const l of data.curbside_locations) {
          if (!l || typeof l.id !== 'string') continue;
          const made = carry.recreateLocation(db, l, { workspaceId, userId });
          curbsideMap[l.id] = made.id;
          locationsMade.push(made.name);
        }
        if (locationsMade.length) stats.curbside_locations = locationsMade.length;
      }
    }
    if (queuesMade.length) linkNotes.push(`${queuesMade.length} "Now serving" queue(s) created again with new links (${queuesMade.slice(0, 5).map((n) => `"${clip(n)}"`).join(', ')}${queuesMade.length > 5 ? ', ...' : ''}): the old QR codes and staff links do not work here. Print each queue's new QR code and hand staff the new staff link (Now serving). Today's numbers start again at 1.`);
    if (locationsMade.length) linkNotes.push(`${locationsMade.length} curbside location(s) created again with new links (${locationsMade.slice(0, 5).map((n) => `"${clip(n)}"`).join(', ')}${locationsMade.length > 5 ? ', ...' : ''}): print the new QR codes and hand staff the new staff link (Curbside pickup).`);
    // A widget is pointed at the queue or location created from the one it showed. One whose queue was
    // skipped for the importer's access, or that names one this file does not carry, shows nothing:
    // one note per widget, saying which.
    const relinkWidget = (type, config, name) => {
      const spec = type === 'queue' ? { map: queueMap, skipped: skippedQueues, what: '"Now serving" widget', thing: 'queue', area: 'Now serving', fix: 'create the queue in Now serving, pick it in the widget and print its QR code' }
        : type === 'curbside' ? { map: curbsideMap, skipped: skippedLocations, what: 'curbside widget', thing: 'location', area: 'Curbside pickup', fix: 'create the location in Curbside pickup and pick it in the widget' } : null;
      if (!spec) return config;
      const out = carry.relinkWidgetConfig(type, config, (id) => spec.map[id]);
      if (out.dropped) {
        if (spec.skipped.has(out.dropped)) {
          linkNotes.push(`${spec.what} "${clip(name)}" shows nothing: its ${spec.thing} "${clip(spec.skipped.get(out.dropped))}" was not created because ${spec.area} is view-only or hidden for you. Once a workspace admin creates it, pick it in the widget.`);
        } else {
          linkNotes.push(`${spec.what} "${clip(name)}" showed a ${spec.thing} that is not in this file, so it shows nothing until you ${spec.fix}.`);
        }
      }
      return out.config;
    };

    // Import widgets
    const { decodeOverEncoded } = require('../lib/widget-config-input');
    for (const w of (data.widgets || [])) {
      const newId = uuid.v4();
      idMap.widgets[w.id] = newId;
      let config = typeof w.config === 'string' ? w.config : JSON.stringify(w.config || {});
      /*
       * QA verify5-2: an export written before #1225 can hold a config that was encoded twice (a JSON
       * string of an object), which renders as an empty widget. Same rule as the one-time repair of
       * stored rows (widget_config_double_encoding_v1): decoded to the object, anything else as found.
       */
      config = decodeOverEncoded(config) || config;
      config = followSlugs(config);
      // A template widget's config is only ever built by lib/templates. From an export it is
      // re-validated against what THIS server has installed and THIS workspace owns; anything
      // that does not pass keeps only the template key, and render falls back to defaults.
      if (w.widget_type === 'template') {
        let parsed = {};
        try { parsed = JSON.parse(config); } catch { parsed = {}; }
        try {
          config = JSON.stringify(require('../lib/templates/widget').buildConfig(parsed.template, parsed.values, workspaceId));
        } catch {
          config = JSON.stringify({ template: typeof parsed.template === 'string' ? parsed.template.slice(0, 100) : '', values: {}, ds_refs: [] });
        }
      }
      // A dashboard widget's config is validated as a whole (lib/bi/widget.js), against a connection
      // of THIS workspace's organization. One that does not pass — an export from another server
      // names connections that do not exist here — keeps only its provider, and the screen says to
      // choose a connection.
      if (w.widget_type === 'bi-dashboard') {
        const bi = require('../lib/bi/widget');
        let parsed = {};
        try { parsed = JSON.parse(config); } catch { parsed = {}; }
        try {
          config = JSON.stringify(bi.normaliseConfig(db, require('../lib/bi/connections').orgOfWorkspace(db, workspaceId), parsed));
        } catch {
          config = JSON.stringify(bi.PROVIDERS.includes(parsed && parsed.provider) ? { provider: parsed.provider, mode: 'connection' } : {});
        }
      }
      // A kiosk page's widget frames the page this import just created, not the exported id. Only
      // ids of pages IN this export move: a platform template page (workspace_id NULL, never
      // exported) keeps the shared id it names.
      if (w.widget_type === 'webpage') config = relinkKioskUrls(config, idMap.kiosk);
      config = relinkWidget(w.widget_type, config, w.name);
      db.prepare(`INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(newId, userId, workspaceId, w.widget_type, w.name, config, w.created_at || Math.floor(Date.now() / 1000));
      stats.widgets++;
    }

    // Import layouts and zones
    for (const l of (data.layouts || [])) {
      const newId = uuid.v4();
      idMap.layouts[l.id] = newId;
      db.prepare(`INSERT INTO layouts (id, user_id, workspace_id, name, width, height, is_template, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`).run(newId, userId, workspaceId, l.name, l.width || 1920, l.height || 1080, l.created_at || Math.floor(Date.now() / 1000));
      stats.layouts++;
    }
    for (const z of (data.layout_zones || [])) {
      const newLayoutId = idMap.layouts[z.layout_id];
      if (!newLayoutId) continue;
      const newId = uuid.v4();
      idMap.zones[z.id] = newId;
      db.prepare(`INSERT INTO layout_zones (id, layout_id, name, x_percent, y_percent, width_percent, height_percent, z_index, zone_type, fit_mode, background_color, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(newId, newLayoutId, z.name, z.x_percent, z.y_percent, z.width_percent, z.height_percent, z.z_index || 0, z.zone_type || 'content', z.fit_mode || 'cover', z.background_color || '#000000', z.sort_order || 0);
      // QA pass 6 fresh6-1: which zone is the layout's MAIN one (Replace and new items aim at it).
      if (z.is_main) db.prepare('UPDATE layout_zones SET is_main = 1 WHERE id = ?').run(newId);
    }

    // Import playlists (v2) or convert assignments to playlists (v1)
    if (isV2) {
      for (const p of (data.playlists || [])) {
        const newId = uuid.v4();
        idMap.playlists[p.id] = newId;
        // smart_rules is re-validated: an import is untrusted input, and a rule set this build cannot
        // read must not reach a screen. Folder ids inside rules are the source workspace's and will
        // not match here until the operator re-points them.
        const smartRules = p.smart_rules ? require('../lib/smart-playlist').normalizeRules(p.smart_rules) : null;
        const asCorporate = corpImport && p.corporate && !smartRules ? 1 : 0;
        if (asCorporate) idMap.corporate = { ...(idMap.corporate || {}), [p.id]: newId };
        db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name, description, is_auto_generated, smart_rules, created_at, updated_at, corporate) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(newId, userId, workspaceId, p.name, p.description || '', p.is_auto_generated || 0, smartRules ? JSON.stringify(smartRules) : null, p.created_at || Math.floor(Date.now() / 1000), p.updated_at || Math.floor(Date.now() / 1000), asCorporate);
        // 3.0 playlist layout: only a layout this same import created (its id is remapped), never a
        // raw id from the file — that could name another tenant's layout on this server.
        // A built-in template (shared by every tenant) keeps its id.
        const importedLayout = p.layout_id && !asCorporate ? (idMap.layouts[p.layout_id]
          || ((db.prepare('SELECT is_template FROM layouts WHERE id = ?').get(String(p.layout_id)) || {}).is_template ? String(p.layout_id) : null)) : null;
        if (importedLayout) db.prepare('UPDATE playlists SET layout_id = ? WHERE id = ?').run(importedLayout, newId);
        if (p.playback_order && ['shuffle', 'weighted'].includes(p.playback_order)) db.prepare('UPDATE playlists SET playback_order = ? WHERE id = ?').run(p.playback_order, newId);
        // QA pass 6 fresh6-1: the playlist's own background colour (published again with it below)
        // and the zone new items go to, through the zone map.
        const plBg = p.background_color ? require('../lib/backgrounds').normalizePlaylistBg(p.background_color) : null;
        if (plBg) db.prepare('UPDATE playlists SET background_color = ? WHERE id = ?').run(plBg, newId);
        const defZone = importedLayout && p.default_zone_id ? importedZoneId(p.default_zone_id, idMap) : null;
        if (defZone) db.prepare('UPDATE playlists SET default_zone_id = ? WHERE id = ?').run(defZone, newId);
        stats.playlists++;
      }
      /*
       * Local slots of the playlists imported as corporate. A slot id is KEPT when this export came
       * from this organization and the id is free — or still names this org's slot with no placement
       * (then it is updated in place and the stores' content still attached to it comes along:
       * fills_rebound). Otherwise (another org's export, or the slot is still placed in its original
       * playlist) it gets a new id: re-pointing stores' content away from a playlist that still plays
       * would change what those screens show.
       */
      const slotMap = {};
      if (corpImport && idMap.corporate) {
        const sameOrg = !!(data.corporate && data.corporate.organization_id && data.corporate.organization_id === corpOrgId);
        for (const sl of exportedSlots.values()) {
          const newPl = idMap.corporate[sl.playlist_id];
          if (!newPl) continue;
          const fbContent = sl.fallback_content_id ? (idMap.content[sl.fallback_content_id] || null) : null;
          const fbWidget = !fbContent && sl.fallback_widget_id ? (idMap.widgets[sl.fallback_widget_id] || null) : null;
          const cfg = [sl.name || 'Local slot', sl.help_text || null, sl.max_items ?? null, sl.max_total_sec ?? null, sl.allow_video === 0 ? 0 : 1, sl.allow_widgets === 0 ? 0 : 1, fbContent, fbWidget, sl.fallback_duration_sec ?? null];
          const existing = db.prepare('SELECT id, organization_id FROM corporate_slots WHERE id = ?').get(sl.id);
          const placed = existing && db.prepare('SELECT 1 FROM playlist_items WHERE slot_id = ?').get(sl.id);
          let id;
          if (sameOrg && !existing) {
            id = sl.id;
            db.prepare(`INSERT INTO corporate_slots (id, organization_id, playlist_id, name, help_text, max_items, max_total_sec, allow_video, allow_widgets,
                          fallback_content_id, fallback_widget_id, fallback_duration_sec, retired_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
              .run(id, corpOrgId, newPl, ...cfg, sl.retired_at || null, userId);
            stats.slots_kept = (stats.slots_kept || 0) + 1;
          } else if (sameOrg && existing && existing.organization_id === corpOrgId && !placed) {
            id = sl.id;
            db.prepare(`UPDATE corporate_slots SET playlist_id = ?, name = ?, help_text = ?, max_items = ?, max_total_sec = ?, allow_video = ?, allow_widgets = ?,
                          fallback_content_id = ?, fallback_widget_id = ?, fallback_duration_sec = ?, retired_at = ?, updated_at = strftime('%s','now') WHERE id = ?`)
              .run(newPl, ...cfg, sl.retired_at || null, id);
            stats.slots_kept = (stats.slots_kept || 0) + 1;
            stats.fills_rebound = (stats.fills_rebound || 0) + db.prepare('SELECT COUNT(*) AS n FROM corporate_slot_fills WHERE slot_id = ?').get(id).n;
          } else {
            id = uuid.v4();
            db.prepare(`INSERT INTO corporate_slots (id, organization_id, playlist_id, name, help_text, max_items, max_total_sec, allow_video, allow_widgets,
                          fallback_content_id, fallback_widget_id, fallback_duration_sec, retired_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
              .run(id, corpOrgId, newPl, ...cfg, sl.retired_at || null, userId);
            stats.slots_remapped = (stats.slots_remapped || 0) + 1;
          }
          slotMap[sl.id] = id;
        }
      }
      for (const pi of (data.playlist_items || [])) {
        const playlistId = idMap.playlists[pi.playlist_id];
        if (!playlistId) continue;
        if (pi.slot_id) {
          // A slot placement: kept in a corporate import, else its fallback item (or nothing).
          if (slotMap[pi.slot_id]) {
            db.prepare('INSERT INTO playlist_items (playlist_id, slot_id, sort_order, duration_sec) VALUES (?, ?, ?, 10)').run(playlistId, slotMap[pi.slot_id], pi.sort_order || 0);
            continue;
          }
          const sl = exportedSlots.get(pi.slot_id);
          const fbContent = sl && sl.fallback_content_id ? (idMap.content[sl.fallback_content_id] || null) : null;
          const fbWidget = sl && !fbContent && sl.fallback_widget_id ? (idMap.widgets[sl.fallback_widget_id] || null) : null;
          if (fbContent || fbWidget) {
            db.prepare('INSERT INTO playlist_items (playlist_id, content_id, widget_id, sort_order, duration_sec) VALUES (?, ?, ?, ?, ?)')
              .run(playlistId, fbContent, fbWidget, pi.sort_order || 0, (sl && sl.fallback_duration_sec) || 10);
            stats.converted_slots = (stats.converted_slots || 0) + 1;
          } else {
            stats.dropped_slots = (stats.dropped_slots || 0) + 1;
          }
          continue;
        }
        const contentId = pi.content_id ? idMap.content[pi.content_id] : null;
        const widgetId = pi.widget_id ? idMap.widgets[pi.widget_id] : null;
        // Nested items remap through the SAME playlist id map — every playlist is inserted above,
        // before any item, so a child's new id is always known here. Without this a nested item had
        // no content and no widget and was dropped by the guard below: exporting a workspace and
        // importing it silently returned playlists SHORTER than the ones exported.
        const childPlaylistId = pi.child_playlist_id ? idMap.playlists[pi.child_playlist_id] : null;
        if (!contentId && !widgetId && !childPlaylistId) continue;
        // QA fresh-2: the item's zone, through the zone map (or a built-in template's own zone).
        const zoneId = importedZoneId(pi.zone_id, idMap);
        // QA pass 7: the item's own settings (play window, on/off, condition, weight, dayparts...), checked.
        const mime = contentId ? (db.prepare('SELECT mime_type FROM content WHERE id = ?').get(contentId) || {}).mime_type : null;
        const st = importedItemSettings(pi, { mime, isWidget: !!widgetId, isNested: !!childPlaylistId, followSlugs, stats });
        const itemRow = db.prepare(`INSERT INTO playlist_items (playlist_id, content_id, widget_id, child_playlist_id, zone_id, sort_order, duration_sec,
            muted, play_from, play_until, enabled, log_play, fit_mode, play_when, weight, repeat_every_sec, play_to_end) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(playlistId, contentId, widgetId, childPlaylistId, zoneId, pi.sort_order || 0, pi.duration_sec || 10,
            st.muted, st.play_from, st.play_until, st.enabled, st.log_play, st.fit_mode, st.play_when, st.weight, st.repeat_every_sec, st.play_to_end);
        if (st.transparent_bg) { try { db.prepare('UPDATE playlist_items SET transparent_bg = 1 WHERE id = ?').run(itemRow.lastInsertRowid); } catch (_) { /* older schema */ } }
        st.blocks.forEach((b, i) => db.prepare('INSERT INTO playlist_item_schedules (id, playlist_item_id, active_days, start_time, end_time, start_date, end_date, sort_order) VALUES (?,?,?,?,?,?,?,?)')
          .run(uuid.v4(), itemRow.lastInsertRowid, b.days.join(','), b.start, b.end, b.start_date || null, b.end_date || null, i));
      }
      // What each playlist had published, for after the transaction (republishImported below).
      for (const p of (data.playlists || [])) {
        // Published at some point: a released structure in the file (status 'draft' then only means
        // there were unpublished edits on top of it, which arrive as the draft), or status 'published'.
        if (!idMap.playlists[p.id] || !(p.published_structure || p.status === 'published')) continue;
        const layout = p.published_layout_id ? importedLayoutId(p.published_layout_id, idMap) : undefined;
        const relBg = p.published_background_color !== undefined ? p.published_background_color : p.background_color;
        const bg = relBg === undefined ? undefined : (relBg ? require('../lib/backgrounds').normalizePlaylistBg(relBg) : null);
        toRepublish.push({ id: idMap.playlists[p.id], smart: !!p.smart_rules, structure: importedStructure(p.published_structure, idMap), order: p.published_playback_order || null, layout, bg, pendingDraft: p.status === 'draft' });
      }
      // Set device playlist_id references
      for (const d of (data.devices || [])) {
        if (d.playlist_id && idMap.playlists[d.playlist_id]) {
          /*
           * ⚠️ An export written before playlist_source existed has none, and a restored device with
           * an id but no classification would be resolved by the view's LAST-RESORT branch — which
           * works, but sits BELOW its group and wall, so a restored override would quietly lose to
           * a group it happens to be in. Defaulting an old export's rows to 'device' preserves what
           * the backup actually recorded: an id on the device row and no notion of inheritance.
           */
          db.prepare('UPDATE devices SET playlist_id = ?, playlist_source = ? WHERE id = ?')
            .run(idMap.playlists[d.playlist_id], d.playlist_source || 'device', idMap.devices[d.id]);
        }
      }
    } else {
      // v1: defer playlist creation to after the transaction so we can async-probe videos
      // Just stash the mapping for now; actual insertion happens below after importDb()
    }

    // Slide decks and their translations (v3, QA fresh-3), after the widgets, content and
    // playlists their documents name.
    importSlideDecks(data, { userId, workspaceId, idMap, stats, followSlugs, uuid });

    // Version history: the imported rows get their first revision, attributed to the import, from
    // the state that was just written (items and zones included, since this runs after them).
    try { require('../lib/revisions').recordMissingIn(db, workspaceId, { userId, kind: 'import', label: 'workspace import' }, 'Imported'); } catch (e) { console.warn('[import] revisions:', e.message); }

    // Import video walls, into the importer's workspace like every other row here (without it the
    // wall, and the schedules aimed at it, were invisible after an import).
    // With what it plays and how it is laid out (QA regression-p3-2): its playlist, layout and
    // leader through the id maps (all imported above), the player rect, and each panel's free-form
    // canvas rect. Without them an imported wall arrived empty and leaderless and played nothing.
    const wallNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const wallLeaders = new Map();   // new wall id -> new leader device id, set once its panel is in
    for (const w of (data.video_walls || [])) {
      const newId = uuid.v4();
      idMap.walls[w.id] = newId;
      const playlistId = w.playlist_id ? (idMap.playlists[w.playlist_id] || null) : null;
      const layoutId = w.layout_id ? (idMap.layouts[w.layout_id] || null) : null;
      db.prepare(`INSERT INTO video_walls (id, user_id, workspace_id, name, grid_cols, grid_rows, bezel_h_mm, bezel_v_mm, screen_w_mm, screen_h_mm, sync_mode, content_id, playlist_id, layout_id, player_x, player_y, player_width, player_height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(newId, userId, workspaceId || null, w.name, w.grid_cols, w.grid_rows, w.bezel_h_mm || 0, w.bezel_v_mm || 0, w.screen_w_mm || 400, w.screen_h_mm || 225, w.sync_mode || 'leader', w.content_id ? (idMap.content[w.content_id] || null) : null, playlistId, layoutId, wallNum(w.player_x), wallNum(w.player_y), wallNum(w.player_width), wallNum(w.player_height), w.created_at || Math.floor(Date.now() / 1000));
      if (w.leader_device_id && idMap.devices[w.leader_device_id]) wallLeaders.set(newId, idMap.devices[w.leader_device_id]);
      stats.video_walls++;
    }
    const wallPanels = new Map();    // new wall id -> its imported panel device ids
    for (const wd of (data.video_wall_devices || [])) {
      const wallId = idMap.walls[wd.wall_id];
      const devId = idMap.devices[wd.device_id];
      if (!wallId || !devId) continue;
      db.prepare(`INSERT INTO video_wall_devices (wall_id, device_id, grid_col, grid_row, rotation, canvas_x, canvas_y, canvas_width, canvas_height) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(wallId, devId, wd.grid_col, wd.grid_row, wd.rotation || 0, wallNum(wd.canvas_x), wallNum(wd.canvas_y), wallNum(wd.canvas_width), wallNum(wd.canvas_height));
      // Membership IS the assignment (routes/video-walls.js): the panel plays its wall.
      db.prepare('UPDATE devices SET wall_id = ? WHERE id = ?').run(wallId, devId);
      if (!wallPanels.has(wallId)) wallPanels.set(wallId, []);
      wallPanels.get(wallId).push(devId);
    }
    // The leader only when it is one of the wall's own imported panels.
    for (const [wallId, leader] of wallLeaders) {
      if ((wallPanels.get(wallId) || []).includes(leader)) db.prepare('UPDATE video_walls SET leader_device_id = ? WHERE id = ?').run(leader, wallId);
    }

    // Import device groups
    for (const g of (data.device_groups || [])) {
      const newId = uuid.v4();
      idMap.groups[g.id] = newId;
      const rules = require('../lib/device-group-rules').parseRules(g.rules);   // invalid -> a hand-built group
      db.prepare(`INSERT INTO device_groups (id, user_id, workspace_id, name, color, rules, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(newId, userId, workspaceId, g.name, g.color || '#3B82F6', rules ? JSON.stringify(rules) : null, g.created_at || Math.floor(Date.now() / 1000));
      importGroupSettings(g, newId, { idMap, canAdmin: canBrand });
      stats.device_groups++;
    }
    for (const gm of (data.device_group_members || [])) {
      const groupId = idMap.groups[gm.group_id];
      const devId = idMap.devices[gm.device_id];
      if (!groupId || !devId) continue;
      db.prepare(`INSERT OR IGNORE INTO device_group_members (group_id, device_id) VALUES (?, ?)`).run(groupId, devId);
    }
    // A sync group's leader, only when it is one of the group's own imported members (as PUT does).
    for (const g of (data.device_groups || [])) {
      const groupId = idMap.groups[g && g.id];
      const leader = g && g.leader_device_id ? idMap.devices[g.leader_device_id] : null;
      if (!groupId || !leader) continue;
      if (db.prepare('SELECT 1 FROM device_group_members WHERE group_id = ? AND device_id = ?').get(groupId, leader)) {
        db.prepare('UPDATE device_groups SET leader_device_id = ? WHERE id = ?').run(leader, groupId);
      }
    }

    /*
     * QA pass 7 verify7-2: zone overrides (#1094), after the screens, groups, layouts and playlists
     * they name. Every id goes through its map (a row naming anything not imported is dropped), and
     * each row gets the checks PUT /zone-overrides applies (zone and playlist in this workspace, a
     * plain list, not head office's, not a wall panel). The screens are new and waiting for a player,
     * so there is nothing to push: the payload a paired player gets is built with the rows in place.
     */
    {
      const zo = require('../lib/zone-overrides');
      for (const o of (Array.isArray(data.zone_overrides) ? data.zone_overrides : [])) {
        if (!o || typeof o !== 'object') continue;
        const targetType = o.target_type === 'device' || o.target_type === 'group' ? o.target_type : null;
        const targetId = targetType === 'device' ? idMap.devices[o.target_id] : targetType === 'group' ? idMap.groups[o.target_id] : null;
        const zoneId = idMap.zones[o.zone_id];
        const playlistId = idMap.playlists[o.playlist_id];
        if (!targetId || !zoneId || !playlistId) { stats.zone_overrides_skipped = (stats.zone_overrides_skipped || 0) + 1; continue; }
        const target = db.prepare(`SELECT workspace_id${targetType === 'device' ? ', wall_id' : ''} FROM ${targetType === 'device' ? 'devices' : 'device_groups'} WHERE id = ?`).get(targetId);
        if (zo.refusal(db, { targetType, target, zoneId, playlistId, req })) { stats.zone_overrides_skipped = (stats.zone_overrides_skipped || 0) + 1; continue; }
        zo.set(db, { targetType, targetId, workspaceId: target.workspace_id, zoneId, playlistId });
        stats.zone_overrides = (stats.zone_overrides || 0) + 1;
      }
    }

    /*
     * Import schedules, AFTER the groups and walls they can target (they were imported before
     * either, so a group schedule never found its group and was dropped). Into the importer's
     * workspace: a row with no workspace_id is invisible to the dashboard and the API (QA
     * regression-7), and with its pin (timezone_explicit), or it runs on each screen's clock
     * instead of its own zone's.
     */
    const schedWallCol = db.prepare('PRAGMA table_info(schedules)').all().some((c) => c.name === 'wall_id');
    // Each row is checked the way POST /api/schedules checks a body (routes/schedules.js
    // importedScheduleFields, QA regression-p3-3); a row that fails is skipped and reported.
    const { importedScheduleFields } = require('./schedules');
    for (const s of (data.schedules || [])) {
      if (!s || typeof s !== 'object') continue;
      const devId = s.device_id ? (idMap.devices[s.device_id] || null) : null;
      const grpId = s.group_id ? (idMap.groups[s.group_id] || null) : null;
      const wallId = schedWallCol && s.wall_id ? (idMap.walls[s.wall_id] || null) : null;
      // Must have exactly one mapped target
      if ([devId, grpId, wallId].filter(Boolean).length !== 1) continue;
      const checked = importedScheduleFields(s);
      if (checked.skip) {
        scheduleSkips.push(`"${String(s.title || s.id || '').slice(0, 60)}": ${checked.skip}`);
        continue;
      }
      if (checked.unpinned) schedulesUnpinned++;
      const v = checked.values;
      const newId = uuid.v4();
      const playlistId = s.playlist_id ? (idMap.playlists[s.playlist_id] || null) : null;
      db.prepare(`INSERT INTO schedules (id, user_id, workspace_id, device_id, group_id, zone_id, content_id, widget_id, layout_id, playlist_id, title, start_time, end_time, timezone, timezone_explicit, recurrence, recurrence_end, priority, enabled, color, created_at${wallId ? ', wall_id' : ''}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${wallId ? ', ?' : ''})`).run(newId, userId, workspaceId || null, devId, grpId, s.zone_id ? (idMap.zones[s.zone_id] || null) : null, s.content_id ? (idMap.content[s.content_id] || null) : null, s.widget_id ? (idMap.widgets[s.widget_id] || null) : null, s.layout_id ? (idMap.layouts[s.layout_id] || null) : null, playlistId, s.title || '', v.start_time, v.end_time, v.timezone, v.timezone_explicit, v.recurrence, s.recurrence_end || null, s.priority || 0, s.enabled !== undefined ? s.enabled : 1, s.color || '#3B82F6', s.created_at || Math.floor(Date.now() / 1000), ...(wallId ? [wallId] : []));
      stats.schedules++;
    }
    // A backup written before generated playlists carried the flag restores them as
    // plain rows, and the boot backfill has already run, so re-derive the flag from
    // the restored schedules here, or the throwaways stay visible forever.
    backfillScheduledPlaylists(db);

    // Import alert configs
    for (const a of (data.alert_configs || [])) {
      const newId = uuid.v4();
      const config = typeof a.config === 'string' ? a.config : JSON.stringify(a.config || {});
      db.prepare(`INSERT INTO alert_configs (id, user_id, alert_type, enabled, config, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(newId, userId, a.alert_type, a.enabled !== undefined ? a.enabled : 1, config, a.created_at || Math.floor(Date.now() / 1000));
    }

    // Import white label - UPSERT into the importer's current workspace. Branding is a workspace
    // admin power (POST /api/white-label): for anyone else the section is skipped, and said so.
    if (data.white_label && workspaceId && canBrand) {
      const wl = data.white_label;
      // custom_domain and custom_css stay platform-admin only, exactly as routes/white-label.js
      // enforces: the domain drives the pre-auth branding resolver, the CSS lands on the login page.
      const existing = db.prepare('SELECT id, custom_domain, custom_css FROM white_labels WHERE workspace_id = ?').get(workspaceId);
      // GHSA-rvxj (E): the brand name is plain text, checked as POST /api/white-label checks it.
      // ⚠️ WHY fall back instead of failing: one bad field in an old export must not throw away the
      // whole import (devices, playlists, schedules); the admin can rename it afterwards.
      const { brandNameProblem, HARDCODED_BRANDING } = require('../lib/branding');
      const brandName = (wl.brand_name && !brandNameProblem(wl.brand_name)) ? (wl.brand_name.trim() || HARDCODED_BRANDING.brand_name) : HARDCODED_BRANDING.brand_name;
      if (existing) {
        db.prepare(`UPDATE white_labels SET brand_name=?, logo_url=?, favicon_url=?, primary_color=?, bg_color=?, custom_domain=?, custom_css=?, hide_branding=?, updated_at=strftime('%s','now') WHERE workspace_id=?`).run(brandName, wl.logo_url || null, wl.favicon_url || null, wl.primary_color || '#3B82F6', wl.bg_color || '#111827', importerIsPlatformAdmin ? (wl.custom_domain || null) : (existing.custom_domain ?? null), importerIsPlatformAdmin ? (wl.custom_css || null) : (existing.custom_css ?? null), wl.hide_branding || 0, workspaceId);
      } else {
        db.prepare(`INSERT INTO white_labels (id, user_id, workspace_id, brand_name, logo_url, favicon_url, primary_color, bg_color, custom_domain, custom_css, hide_branding) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid.v4(), userId, workspaceId, brandName, wl.logo_url || null, wl.favicon_url || null, wl.primary_color || '#3B82F6', wl.bg_color || '#111827', importerIsPlatformAdmin ? (wl.custom_domain || null) : null, importerIsPlatformAdmin ? (wl.custom_css || null) : null, wl.hide_branding || 0);
      }
    }
  });

  try {
    importDb();

    // v1: convert assignments to per-device playlists AFTER transaction (content files now on disk)
    if (!isV2 && data.assignments?.length) {
      const { execFile } = require('child_process');

      async function probeImportedContent(newContentId) {
        const c = db.prepare('SELECT id, mime_type, filepath, duration_sec FROM content WHERE id = ?').get(newContentId);
        if (!c || !c.mime_type?.startsWith('video/') || !c.filepath) return c?.duration_sec ? Math.ceil(c.duration_sec) : null;
        if (c.duration_sec) return Math.ceil(c.duration_sec);
        try {
          const fullPath = path.join(config.contentDir, c.filepath);
          const stdout = await new Promise((resolve, reject) => {
            execFile('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', fullPath],
              { timeout: 15000 }, (err, out) => err ? reject(err) : resolve(out));
          });
          const info = JSON.parse(stdout);
          if (info.format?.duration) {
            const dur = parseFloat(info.format.duration);
            db.prepare('UPDATE content SET duration_sec = ? WHERE id = ?').run(dur, c.id);
            return Math.ceil(dur);
          }
        } catch (e) { /* probe failed, fall back to default */ }
        return null;
      }

      const assignmentsByDevice = {};
      for (const a of (data.assignments || [])) {
        if (!assignmentsByDevice[a.device_id]) assignmentsByDevice[a.device_id] = [];
        assignmentsByDevice[a.device_id].push(a);
      }

      for (const [oldDevId, assignments] of Object.entries(assignmentsByDevice)) {
        const devId = idMap.devices[oldDevId];
        if (!devId) continue;
        const devName = (data.devices || []).find(d => d.id === oldDevId)?.name || 'Display';

        const items = [];
        for (const a of assignments) {
          const contentId = a.content_id ? idMap.content[a.content_id] : null;
          const widgetId = a.widget_id ? idMap.widgets[a.widget_id] : null;
          if (!contentId && !widgetId) continue;
          let duration = a.duration_sec || 10;
          if (contentId) {
            const probed = await probeImportedContent(contentId);
            if (probed) duration = probed;
          }
          items.push({ contentId, widgetId, sort_order: a.sort_order || 0, duration });
        }

        const playlistId = createAutoGeneratedPlaylist(db, {
          name: `${devName} (imported)`, workspaceId, userId,
          description: 'Converted from v1 assignments',
        });
        for (const item of items) {
          db.prepare('INSERT INTO playlist_items (playlist_id, content_id, widget_id, sort_order, duration_sec) VALUES (?, ?, ?, ?, ?)')
            .run(playlistId, item.contentId, item.widgetId, item.sort_order, item.duration);
        }
        db.prepare('UPDATE devices SET playlist_id = ? WHERE id = ?').run(playlistId, devId);
        stats.playlists++;
      }
    }

    // QA fresh-1: publish again what was published, so a paired player plays at once.
    const republished = republishImported(toRepublish, req);
    if (republished.done) stats.playlists_published = republished.done;
    const drafts = (stats.playlists || 0) - republished.done;

    // The imported screens, each waiting for a player to take its place (lib/import-adopt.js).
    const devicePairings = (data.devices || []).map(d => {
      const newId = idMap.devices[d.id];
      const dev = db.prepare('SELECT id, name FROM devices WHERE id = ?').get(newId);
      return dev ? { device_id: dev.id, name: dev.name, waiting_for_player: true } : null;
    }).filter(Boolean);

    /*
     * QA pass 6: screens that played head office's playlist on the old server. What head office puts
     * on a screen is not in a workspace export (it names head office's workspace), so each one is
     * named with what it will show here instead: its own, group's or wall's playlist, or nothing.
     */
    const headOfficeNotes = [];
    for (const d of (data.devices || [])) {
      if (!d || !(d.head_office_playlist || d.head_office_dark) || !idMap.devices[d.id]) continue;
      const nowId = require('../lib/resolve-device-playlist').resolveDevicePlaylistId(idMap.devices[d.id]);
      const now = nowId ? db.prepare('SELECT name FROM playlists WHERE id = ?').get(nowId) : null;
      const was = d.head_office_playlist ? `head office's playlist "${String(d.head_office_playlist).slice(0, 80)}"` : "head office's blank screen";
      headOfficeNotes.push(`"${String(d.name || '').slice(0, 80)}" played ${was}, which is not part of a workspace export; here it will show ${now ? `"${String(now.name).slice(0, 80)}"` : 'nothing until you assign it a playlist (or head office places its playlist on it again)'}.`);
    }
    if (headOfficeNotes.length) stats.head_office_screens = headOfficeNotes.length;

    res.json({
      success: true,
      message: 'Import complete',
      stats,
      ...(whiteLabelSkipped ? { white_label_skipped: true } : {}),
      device_pairings: devicePairings,
      notes: [
        ...(devicePairings.length ? ['Each imported screen is waiting for a player. Start a player, then in Screens choose Add screen, enter the code it shows and pick the imported screen under "Takes the place of" (or use Pair a player on the waiting screen\'s card). Its playlist, wall position, groups and schedules move onto the new player.'] : []),
        stats.files_restored ? `${stats.files_restored} content files restored from export.` : 'File-based content needs to be re-uploaded. Remote URL content works immediately.',
        'All IDs have been regenerated to avoid conflicts.',
        ...(republished.done ? [`${republished.done} playlist(s) were published as they were on the old server.`] : []),
        ...(republished.held ? [`This workspace requires approval, so nothing imported was published. ${republished.held} playlist(s) that were published on the old server are drafts here: submit each one for review, and publish it once it is approved.`] : []),
        ...(stats.sign_translations_held ? [`${stats.sign_translations_held} slide translation(s) that were approved on the old server are drafts here. They are not submitted: a reviewer or an admin approves each one in Slides, and until then screens show the original words.`] : []),
        ...(drafts > 0 && !republished.held ? [`${drafts} playlist(s) arrived as drafts (they were not published in the export, or the export is from an older version): publish each one in Playlists before its screens can play it.`] : []),
        ...(republished.failed ? [`${republished.failed} playlist(s) could not be published automatically: publish them in Playlists.`] : []),
        ...(stats.data_sources_need_credentials ? [`${stats.data_sources_need_credentials} data source(s) need their credentials entered again (exports never carry passwords or keys): open Data sources and edit each one.`] : []),
        ...(Object.keys(slugMap).length ? [`${Object.keys(slugMap).length} data source(s) got a new short name because this workspace already used theirs; the imported slides and widgets follow it.`] : []),
        ...(whiteLabelSkipped ? ['Branding was not imported: only a workspace admin can change it.'] : []),
        ...(scheduleSkips.length ? [`${scheduleSkips.length} schedule(s) were not imported because the file's values would never run: ${scheduleSkips.slice(0, 5).join('; ')}${scheduleSkips.length > 5 ? '; ...' : ''}`] : []),
        ...headOfficeNotes.slice(0, 20),
        ...(headOfficeNotes.length > 20 ? [`${headOfficeNotes.length - 20} more screen(s) played head office's content too.`] : []),
        ...(schedulesUnpinned ? [`${schedulesUnpinned} schedule(s) named a timezone this server does not know, so they follow each screen's own clock.`] : []),
        ...linkNotes.slice(0, 20),
        ...(linkNotes.length > 20 ? [`${linkNotes.length - 20} more queue or curbside note(s).`] : []),
      ],
      ...(scheduleSkips.length ? { schedules_skipped: scheduleSkips.length } : {}),
    });
  } catch (err) {
    console.error('Import error:', err);
    res.status(500).json({ error: 'Import failed: ' + err.message });
  }
}

module.exports = router;
// Scale-out NOC (routes/mesh-enroll.js /noc) reads the same block rather than recomputing it.
module.exports.scaleOutStatus = scaleOutStatus;
// 3.0 complete exports (lib/trust/export.js) write this same format for each workspace and person.
module.exports.collectExportData = collectExportData;
// 3.0 organization import (lib/trust/import-restore.js) applies the same URL and type gates to the
// content rows it restores.
module.exports.importedContentRefusal = importedContentRefusal;
module.exports.relinkKioskUrls = relinkKioskUrls;
module.exports.remapIdsIn = remapIdsIn;
