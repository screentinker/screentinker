const express = require('express');
const reportRunner = () => require('../lib/report-runner').defaultRunner();   // lib/play-report (raw + rollup, one series), on a worker
const { overlayFilterSql } = require('../lib/play-overlay');   // trigger / cover rows in a listing
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { db } = require('../db/database');

// Phase 2.2g: scope reports to the caller's current workspace.
// No platform_admin bypass - cross-workspace reporting comes from
// switch-workspace, not a magic role-based "see all" path. This matches
// the precedent set in devices.js.
function getWorkspaceDeviceFilter(req) {
  if (!req.workspaceId) return { sql: ' AND 1=0', params: [] }; // no workspace -> empty result
  return { sql: ' AND d.workspace_id = ?', params: [req.workspaceId] };
}

function getWorkspaceDeviceSubquery(req) {
  if (!req.workspaceId) return { sql: ' AND device_id IN (SELECT id FROM devices WHERE 1=0)', params: [] };
  return { sql: ' AND device_id IN (SELECT id FROM devices WHERE workspace_id = ?)', params: [req.workspaceId] };
}

/*
 * ⚠️ PLAY HISTORY IS SCOPED ON THE SNAPSHOTTED pl.workspace_id, NOT THE DEVICE'S CURRENT ONE.
 * Filtering on d.workspace_id handed a moved screen's whole history to its new workspace (and hid
 * it from the old one) — the same leak lib/play-report's note describes for /summary. A NULL
 * snapshot is only a play from before the device was in any workspace (the boot backfill gave every
 * other legacy row its device's workspace), so those alone fall back to current membership: nobody
 * owned them at play time, and that is exactly what the backfill would have attributed.
 */
function getPlayLogScope(req) {
  if (!req.workspaceId) return { sql: ' AND 1=0', params: [] };
  return {
    sql: ' AND (pl.workspace_id = ? OR (pl.workspace_id IS NULL AND d.workspace_id = ?))',
    params: [req.workspaceId, req.workspaceId],
  };
}

/*
 * ⚠️ One CSV cell: quotes doubled (a `"` in a content name used to break out of its cell), and a
 * value starting with = + - @ TAB or CR is prefixed with ' so Excel/Sheets treat it as text rather
 * than a formula. Content and device names are user-supplied; the export is opened by someone else.
 */
function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

// Query play logs
router.get('/plays', (req, res) => {
  const { device_id, content_id, start, end, limit: lim } = req.query;
  const scope = getPlayLogScope(req);
  let sql = `SELECT pl.*, d.name as device_name
    FROM play_logs pl
    JOIN devices d ON pl.device_id = d.id
    WHERE 1=1${scope.sql}`;
  const params = [...scope.params];

  if (device_id) { sql += ' AND pl.device_id = ?'; params.push(device_id); }
  if (content_id) { sql += ' AND pl.content_id = ?'; params.push(content_id); }
  if (start) { sql += ' AND pl.started_at >= ?'; params.push(Math.floor(new Date(start).getTime() / 1000)); }
  if (end) { sql += ' AND pl.started_at <= ?'; params.push(Math.floor(new Date(end).getTime() / 1000)); }
  sql += overlayFilterSql(req.query);

  sql += ' ORDER BY pl.started_at DESC LIMIT ?';
  params.push(parseInt(lim) || 500);

  res.json(db.prepare(sql).all(...params));
});

/*
 * Parse a `start`/`end` query parameter into an epoch second.
 *
 * ⚠️ THIS REPLACED `new Date(end + 'T23:59:59')`, WHICH RETURNED NOTHING FOR A VALID DATETIME.
 *
 * The old line assumed `end` was a bare `YYYY-MM-DD` and glued a time onto it to mean "the whole of
 * that day". Hand it a full ISO timestamp — which is what a client library, a script, or an AI agent
 * calling the documented API naturally sends — and the concatenation produced
 * `2026-09-25T15:53:06.947ZT23:59:59`, an Invalid Date, `NaN`, and a WHERE clause that matched no
 * rows. The endpoint then answered 200 with `[]`: not an error, just "nothing played", which is a
 * plausible enough answer that nobody questions it. Found when an agent asked for a week of uptime
 * and was told, convincingly, that every screen had been dark.
 *
 * Now: a date-only value still means the whole of that day (the original intent, preserved because
 * the dashboard sends dates and `end=2026-09-25` must keep including the 25th). A datetime is taken
 * as given. Anything unparseable is a 400 rather than a silent empty result — an explicit refusal is
 * the one answer a caller can act on.
 */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseRangeParam(value, { endOfDay = false } = {}) {
  if (value === undefined || value === null || value === '') return { ok: true, epoch: null };
  const raw = String(value).trim();
  /*
   * ⚠️ `Z`, BECAUSE THE TWO ENDS WERE IN DIFFERENT TIME ZONES.
   *
   * `new Date('2026-09-25')` is UTC midnight, but `new Date('2026-09-25T23:59:59')` — no offset — is
   * LOCAL. So a start and an end given as the same kind of date resolved into different zones, and
   * the window was skewed by the server's UTC offset. It has never shown up here because prod and
   * alpha both run UTC, where the two happen to agree; a self-hosted instance in Chicago has been
   * getting a five-hour skew on every report. No change where it is deployed, a fix where it is not.
   */
  const text = (endOfDay && DATE_ONLY.test(raw)) ? `${raw}T23:59:59.999Z` : raw;
  const ms = new Date(text).getTime();
  if (!Number.isFinite(ms)) return { ok: false, epoch: null };
  return { ok: true, epoch: Math.floor(ms / 1000) };
}

/* Resolve both ends, or send the 400. Returns null when it has already answered. */
function resolveRange(req, res, { defaultStart, defaultEnd }) {
  const start = parseRangeParam(req.query.start);
  const end = parseRangeParam(req.query.end, { endOfDay: true });
  if (!start.ok || !end.ok) {
    res.status(400).json({
      error: `Invalid ${!start.ok ? 'start' : 'end'} date. Use YYYY-MM-DD or a full ISO 8601 timestamp.`,
    });
    return null;
  }
  return {
    startEpoch: start.epoch === null ? defaultStart() : start.epoch,
    endEpoch: end.epoch === null ? defaultEnd() : end.epoch,
  };
}

// Summary report
router.get('/summary', async (req, res) => {
  const { device_id, group_by } = req.query;
  const range = resolveRange(req, res, {
    defaultStart: () => Math.floor(Date.now() / 1000) - 30 * 86400,
    defaultEnd: () => Math.floor(Date.now() / 1000),
  });
  if (!range) return;
  const { startEpoch, endEpoch } = range;

  /*
   * Phase 2.2g workspace scoping still applies, but it is now expressed as a workspace id passed
   * to the helper rather than an `AND device_id IN (...)` fragment — see the helper's note on why
   * filtering by CURRENT device membership leaks history across tenants when a device is moved.
   *
   * ⚠️ READ THROUGH lib/play-report, NOT play_logs DIRECTLY.
   *
   * Raw rows are pruned on config.playLogRetentionDays once services/play-rollup has aggregated
   * them into play_log_hourly. Querying play_logs alone therefore silently reports ZERO for any
   * period older than retention — a proof-of-play report that gets quieter the further back you
   * look, with nothing to indicate the data was summarised rather than absent. The helper splits
   * the range at the oldest surviving raw row and reads each side from the only table that still
   * has it.
   *
   * ⚠️ AND THE DAY BUCKET IS THE DEVICE'S, NOT THE SERVER'S. These queries used
   * date(started_at,'unixepoch','localtime'), which is whatever zone the SERVER runs in. That is
   * correct on production only because it runs Etc/UTC; on a self-hosted box in another zone the
   * same report bucketed differently, and would now disagree with the UTC-keyed rollup at the
   * seam. Bucketing moves into the helper, which uses each device's reported zone.
   */
  // On a worker (lib/report-runner.js): computed here it stopped the whole server while it read.
  const summary = await reportRunner().run('summary', {
    startEpoch,
    endEpoch,
    workspaceId: req.workspaceId || null,
    deviceId: device_id ? String(device_id) : null,
  });
  if (!summary) return res.status(503).json({ error: 'The report could not be prepared right now. Please try again in a minute.' });

  // Device names are joined here rather than in the helper: the helper deals in play facts, and a
  // device renamed or deleted since the play does not change what was played.
  const deviceNames = new Map(db.prepare('SELECT id, name FROM devices').all().map((d) => [d.id, d.name]));
  const byContent = summary.by_content;
  /*
   * QA pass 3 (journey-f19): a video wall's plays are logged once, on its leader panel, so the report
   * showed one panel with every play and the others with none. The leader's row names its wall.
   */
  let wallOfLeader = new Map();
  try {
    wallOfLeader = new Map(db.prepare(`SELECT w.leader_device_id AS id, w.name, (SELECT COUNT(*) FROM video_wall_devices m WHERE m.wall_id = w.id) AS panels
                                         FROM video_walls w WHERE w.leader_device_id IS NOT NULL`).all().map((w) => [w.id, { name: w.name, panels: w.panels }]));
  } catch { /* no walls table: no wall rows */ }
  const byDevice = summary.by_device.map((d) => ({ ...d, device_name: deviceNames.get(d.device_id) || null, wall: wallOfLeader.get(d.device_id) || null }));
  /*
   * QA pass 5 (fresh friction): a follower panel logs nothing (only the leader does), so on its own
   * it read as a screen that played nothing all day. Each follower of this workspace's walls is
   * listed with its wall and leader, so the report can say where its plays are counted.
   */
  let wallFollowers = [];
  if (req.workspaceId) {
    try {
      wallFollowers = db.prepare(`SELECT m.device_id, w.id AS wall_id, w.name AS wall_name, w.leader_device_id
                                    FROM video_wall_devices m JOIN video_walls w ON w.id = m.wall_id
                                   WHERE w.workspace_id = ? AND w.leader_device_id IS NOT NULL AND m.device_id != w.leader_device_id
                                     ${device_id ? 'AND m.device_id = ?' : ''}
                                   ORDER BY w.name, m.grid_row, m.grid_col`)
        .all(...[req.workspaceId, ...(device_id ? [String(device_id)] : [])])
        .map((f) => ({ device_id: f.device_id, device_name: deviceNames.get(f.device_id) || null,
          wall: { id: f.wall_id, name: f.wall_name }, leader_device_id: f.leader_device_id, leader_name: deviceNames.get(f.leader_device_id) || null }));
    } catch { /* no walls table: no followers */ }
  }
  const byHour = summary.by_hour;
  const byDay = summary.by_day;
  const overall = summary.overall;

  res.json({
    period: { start: new Date(startEpoch * 1000).toISOString(), end: new Date(endEpoch * 1000).toISOString() },
    overall: {
      total_plays: overall.total_plays,
      total_hours: Math.round(overall.total_duration_sec / 3600 * 10) / 10,
      unique_content: overall.unique_content,
      unique_devices: overall.unique_devices,
      avg_duration_sec: Math.round(overall.avg_duration_sec || 0),
    },
    by_content: byContent,
    by_device: byDevice,
    wall_followers: wallFollowers,
    by_hour: byHour,
    by_day: byDay,
  });
});

/*
 * #473 v2: interactive web page usage — visitor sessions per day and their average engaged length,
 * per webpage widget. Scoped by the workspace snapshotted on each row (as play_logs is), so a
 * screen moved between workspaces keeps its history where it happened.
 *
 * Days are UTC. Sessions are few (one per visitor, not one per loop), so this reads the raw table.
 */
router.get('/kiosk-sessions', (req, res) => {
  const range = resolveRange(req, res, {
    defaultStart: () => Math.floor(Date.now() / 1000) - 30 * 86400,
    defaultEnd: () => Math.floor(Date.now() / 1000),
  });
  if (!range) return;
  const { startEpoch, endEpoch } = range;
  if (!req.workspaceId) return res.json({ overall: { sessions: 0, avg_duration_sec: 0, total_duration_sec: 0 }, by_widget: [], by_day: [] });
  const where = 'ks.workspace_id = ? AND ks.started_at >= ? AND ks.started_at <= ?';
  const params = [req.workspaceId, startEpoch, endEpoch];
  const dev = typeof req.query.device_id === 'string' && req.query.device_id ? req.query.device_id : null;
  const devSql = dev ? ' AND ks.device_id = ?' : '';
  if (dev) params.push(dev);

  const overall = db.prepare(`SELECT COUNT(*) AS sessions, COALESCE(SUM(duration_sec), 0) AS total_duration_sec,
      COALESCE(AVG(duration_sec), 0) AS avg_duration_sec, COALESCE(AVG(pages), 0) AS avg_pages
    FROM kiosk_sessions ks WHERE ${where}${devSql}`).get(...params);
  const byWidget = db.prepare(`SELECT ks.widget_id, w.name AS widget_name, COUNT(*) AS sessions,
      SUM(ks.duration_sec) AS total_duration_sec, AVG(ks.duration_sec) AS avg_duration_sec, AVG(ks.pages) AS avg_pages,
      COUNT(DISTINCT date(ks.started_at, 'unixepoch')) AS active_days,
      SUM(CASE WHEN ks.end_reason = 'error' THEN 1 ELSE 0 END) AS ended_by_error
    FROM kiosk_sessions ks LEFT JOIN widgets w ON w.id = ks.widget_id
    WHERE ${where}${devSql} GROUP BY ks.widget_id ORDER BY sessions DESC`).all(...params);
  const byDay = db.prepare(`SELECT date(ks.started_at, 'unixepoch') AS day, COUNT(*) AS sessions, AVG(ks.duration_sec) AS avg_duration_sec
    FROM kiosk_sessions ks WHERE ${where}${devSql} GROUP BY day ORDER BY day`).all(...params);

  const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
  res.json({
    period: { start: new Date(startEpoch * 1000).toISOString(), end: new Date(endEpoch * 1000).toISOString() },
    overall: { sessions: overall.sessions, total_duration_sec: overall.total_duration_sec,
      avg_duration_sec: Math.round(overall.avg_duration_sec), avg_pages: r1(overall.avg_pages) },
    by_widget: byWidget.map((w) => ({ ...w, avg_duration_sec: Math.round(w.avg_duration_sec || 0), avg_pages: r1(w.avg_pages),
      sessions_per_day: w.active_days ? r1(w.sessions / w.active_days) : 0 })),
    by_day: byDay.map((d) => ({ ...d, avg_duration_sec: Math.round(d.avg_duration_sec || 0) })),
  });
});

// Export CSV. Phase 2.2g: workspace-scoped. Previously this route had no scope
// filter at all - any authenticated user could export the entire platform's
// play_logs. The added WHERE clause closes that pre-existing cross-tenant leak.
router.get('/export', (req, res) => {
  const { device_id, content_id, widget_id } = req.query;
  const range = resolveRange(req, res, { defaultStart: () => 0, defaultEnd: () => Math.floor(Date.now() / 1000) });
  if (!range) return;
  const { startEpoch, endEpoch } = range;

  /*
   * QA pass 8: a sponsor's file. Layout and Zone say where a play ran (a campaign's layout step and
   * the zone of a poster), so the file needs no hand filtering, and content_id / widget_id narrow it
   * to one item. Both are appended after the original columns, so a script reading them by position
   * keeps working. A play row does not record its playlist (only its layout), so there is no
   * playlist column. A 0 s row prints 0; an empty cell means the play has not ended.
   */
  const scope = getPlayLogScope(req);
  let sql = `SELECT pl.*, d.name as device_name, lay.name AS layout_name, z.name AS zone_name
    FROM play_logs pl JOIN devices d ON pl.device_id = d.id
    LEFT JOIN layouts lay ON lay.id = pl.layout_id
    LEFT JOIN layout_zones z ON z.id = pl.zone_id
    WHERE pl.started_at >= ? AND pl.started_at <= ?${scope.sql}`;
  const params = [startEpoch, endEpoch, ...scope.params];
  if (device_id) { sql += ' AND pl.device_id = ?'; params.push(String(device_id)); }
  if (content_id) { sql += ' AND pl.content_id = ?'; params.push(String(content_id)); }
  if (widget_id) { sql += ' AND pl.widget_id = ?'; params.push(String(widget_id)); }
  /*
   * QA pass 9: a campaign's layout step has a row of its own named after the layout, which read as
   * a played content item in a sponsor's file. Its zones' items have their own rows (with the
   * layout in the Layout column), so the step row is left out unless ?include_layouts=1 asks.
   */
  if (!(req.query.include_layouts === '1' || req.query.include_layouts === 'true')) sql += " AND COALESCE(pl.trigger_type, '') != 'layout'";
  /*
   * What covered the screen (lib/play-overlay): a trigger overlay's items are plays of their content
   * and are kept unless ?exclude_triggers=1; a cover (another app's window) is left out unless
   * ?include_covers=1. Source says which a row is (playlist, layout, trigger, cover), Overlay names the
   * trigger or cover, Overlay ref the trigger's id or the cover's reference. Appended after the
   * others, like Layout and Zone.
   */
  sql += overlayFilterSql(req.query);
  sql += ' ORDER BY pl.started_at ASC';

  const rows = db.prepare(sql).all(...params);

  const header = 'Device,Content,Started,Ended,Duration (sec),Completed,Layout,Zone,Source,Overlay,Overlay ref\n';
  const csv = header + rows.map(r => {
    const started = new Date(r.started_at * 1000).toISOString();
    const ended = r.ended_at ? new Date(r.ended_at * 1000).toISOString() : '';
    const dur = r.duration_sec === null || r.duration_sec === undefined ? '' : r.duration_sec;
    return `${csvCell(r.device_name)},${csvCell(r.content_name)},"${started}","${ended}",${dur},${r.completed ? 'Yes' : 'No'},${csvCell(r.layout_name || '')},${csvCell(r.zone_name || '')},${csvCell(r.trigger_type || 'playlist')},${csvCell(r.overlay_name || '')},${csvCell(r.overlay_id || '')}`;
  }).join('\n');

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename=proof-of-play.csv');
  res.send(csv);
});

// ⚠️ Uptime still scopes by the device's CURRENT workspace: device_telemetry has no snapshotted
// workspace_id (that needs a schema change), so a moved screen's heartbeats follow it. Low impact —
// counts and timestamps only, no content — but not the same guarantee as the play-log routes above.
// Device uptime report. Phase 2.2g: workspace-scoped. Previously this route
// had no scope filter at all - any authenticated user could see telemetry
// summaries for every device on the platform. The added WHERE clause closes
// that pre-existing cross-tenant leak.
router.get('/uptime', (req, res) => {
  const { device_id } = req.query;
  const range = resolveRange(req, res, {
    defaultStart: () => Math.floor(Date.now() / 1000) - 30 * 86400,
    defaultEnd: () => Math.floor(Date.now() / 1000),
  });
  if (!range) return;
  const { startEpoch, endEpoch } = range;

  const scope = getWorkspaceDeviceFilter(req);
  let sql = `SELECT dt.device_id, d.name as device_name, d.created_at AS device_added_at,
    COUNT(*) as heartbeat_count,
    MIN(dt.reported_at) as first_seen,
    MAX(dt.reported_at) as last_seen
    FROM device_telemetry dt
    JOIN devices d ON dt.device_id = d.id
    WHERE dt.reported_at >= ? AND dt.reported_at <= ?${scope.sql}`;
  const params = [startEpoch, endEpoch, ...scope.params];
  if (device_id) { sql += ' AND dt.device_id = ?'; params.push(device_id); }
  sql += ' GROUP BY dt.device_id ORDER BY d.name';

  const uptimeData = db.prepare(sql).all(...params);

  // Estimate uptime: heartbeats are every 15s, so heartbeat_count * 15 / period. QA pass 8: the
  // period starts when the screen was added if that is later than the range start, so a screen paired
  // today is not judged over 30 days it did not exist (it read ~0%).
  uptimeData.forEach(d => {
    const added = Number(d.device_added_at) || 0;
    const from = Math.min(Math.max(startEpoch, added), endEpoch);
    const period = Math.max(endEpoch - from, 15);
    d.period_start = from;
    d.estimated_uptime_pct = Math.min(100, Math.round((d.heartbeat_count * 15 / period) * 100 * 10) / 10);
    delete d.device_added_at;
  });

  res.json(uptimeData);
});

module.exports = router;
// Exported for tests: the parsing rule is the bug, so it is tested directly.
module.exports.parseRangeParam = parseRangeParam;
module.exports.csvCell = csvCell;
