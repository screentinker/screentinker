'use strict';

/*
 * Reading proof-of-play across the raw/rollup seam.
 *
 * Raw play_logs are pruned on config.playLogRetentionDays; services/play-rollup aggregates every
 * hour into play_log_hourly before the prune is allowed past it. So a report whose range predates
 * the raw floor has to read the aggregate, a recent one reads raw, and one spanning the boundary
 * reads both — without counting the overlap twice.
 *
 * ⚠️ THE SEAM IS THE HOUR OF THE OLDEST SURVIVING RAW ROW, NOT THE ROLLUP WATERMARK.
 *
 * Both sources describe the same hours: the rollup is written BEFORE raw is pruned, so for a
 * window either side of the watermark the plays exist in both tables at once. Splitting on the
 * watermark would count that overlap twice — every play in it reported at double. Splitting on
 * the oldest raw row's HOUR is exact by construction: an hour either still has its raw rows, or it
 * does not and the rollup is the only copy. It also self-corrects if retention is changed, or if a
 * prune is interrupted partway.
 *
 * The hour, not MIN(started_at) itself (QA time-6): the first surviving play is almost never at
 * HH:00:00, and splitting mid-hour read that hour from BOTH sides (its rollup row, whose hour_utc is
 * below the split, and its raw rows above it), so every report reaching back past it counted the
 * oldest raw hour twice. And never below raw_floor_hour (services/play-rollup.js): an old-style
 * prune stopped mid-hour, so the hour of the oldest row may be partial in raw, and the rollup holds
 * the whole of it.
 *
 * ⚠️ BOTH SOURCES ARE NORMALISED TO THE SAME HOURLY GRAIN, which is what makes them addable at
 * all. Raw is grouped to (workspace, device, content, widget, hour) in SQL — the rollup's own key — so a
 * caller cannot tell which side of the seam a row came from, and a range that crosses it produces
 * one uniform series instead of two that have to be reconciled.
 *
 * ⚠️ RAW ROWS CARRY A 15-MINUTE bucket_utc FOR LOCAL BUCKETING (QA time-7). Every UTC offset is a
 * multiple of 15 minutes, so a quarter hour lies wholly inside one local hour in any zone; a UTC
 * hour does not (03:00-04:00Z is 08:30-09:30 in Kolkata). Bucketing the UTC hour's START put every
 * play in 08:30-09:30 at hour 8, and 23:30-00:30 on the previous day. A rollup row (pruned data)
 * only has its UTC hour: it is attributed to the local hour containing the hour's MIDPOINT, which is
 * exact in whole-hour zones and the hour holding most of it in a :30 or :45 zone.
 *
 * ⚠️ DAY AND HOUR-OF-DAY BUCKETING HAPPENS IN JAVASCRIPT, NOT SQL. The bucket must be the DEVICE'S
 * local day, and SQLite has no IANA timezone support — its 'localtime' modifier is the SERVER's
 * zone, which is a third answer that belongs to neither the device nor the viewer. reports.js used
 * 'localtime' and was correct only because production happens to run Etc/UTC; the same report on a
 * self-hoster's box in another zone bucketed differently, and would now disagree with the
 * UTC-keyed rollup. Intl.DateTimeFormat does real zone conversion, including DST.
 */

// Loaded on use: lib/report-worker.js runs this file on a worker thread with its own read-only connection.
const mainDb = () => require('../db/database').db;
const { effectiveDeviceTz } = require('./device-timezone');

const HOUR = 3600;
const QUARTER = 900;

/**
 * The oldest raw play still on disk. null when play_logs is empty, in which case every hour in
 * range must come from the rollup.
 */
function rawFloor(db = mainDb()) {
  const row = db.prepare('SELECT MIN(started_at) AS t FROM play_logs').get();
  return row && row.t != null ? row.t : null;
}

/*
 * The first hour whose raw rows are all still on disk (services/play-rollup rawFloor; 0 = never
 * pruned), but only as far as the rollup has written (its watermark names the last hour written):
 * an hour the rollup does not hold yet is better read from whatever raw is left than not at all.
 */
function rawCompleteFrom(db = mainDb()) {
  try {
    const r = db.prepare('SELECT raw_floor_hour, rolled_through_hour FROM play_log_rollup_state WHERE id = 1').get() || {};
    const rolledUntil = r.rolled_through_hour > 0 ? r.rolled_through_hour + HOUR : 0;
    return Math.min(r.raw_floor_hour || 0, rolledUntil);
  } catch (_) { return 0; }
}

/*
 * QA pass 8 devices-p8-3: every emergency alert's play row carries the same widget_id (the hook's
 * or feed's hidden 'cap_alert' card), so grouping on widget_id alone folded "Fire drill" and
 * "Gas leak" into one line under whichever name MAX() picked. An alert row is told apart by its
 * name ("Emergency alert: <headline>", #1239), so its name is part of its group. Ordinary widgets
 * stay grouped on widget_id alone, so a renamed sign is still one line. The hourly rollup keys on
 * widget_id (its primary key), so hours read from it still hold one line per card.
 */
const ALERT_NAME_SQL = `CASE WHEN content_id IS NULL AND (content_name LIKE 'Emergency alert: %'
    OR widget_id IN (SELECT id FROM widgets WHERE widget_type = 'cap_alert')) THEN content_name END`;

/**
 * The whole hours in [from, endEpoch] the rollup can answer exactly as raw would, as { from, to } (to
 * exclusive), or null. Stops before the first hour waiting to be recomputed (a late or changed play).
 */
function wholeRolledHours(db, { from, endEpoch, workspaceId, deviceId }) {
  try {
    const st = db.prepare('SELECT rolled_through_hour AS h FROM play_log_rollup_state WHERE id = 1').get();
    if (!st || !(st.h > 0)) return null;
    const lo = Math.ceil(from / HOUR) * HOUR;
    let hi = Math.min(st.h + HOUR, Math.floor((endEpoch + 1) / HOUR) * HOUR);
    const dirty = db.prepare('SELECT MIN(hour_utc) AS h FROM play_log_rollup_dirty WHERE hour_utc >= ?').get(lo);
    if (dirty && dirty.h != null) hi = Math.min(hi, dirty.h);
    if (hi <= lo) return null;
    const one = deviceId ? ' AND device_id = ?' : '';
    const p = [workspaceId, ...(deviceId ? [deviceId] : []), lo, hi];
    if (db.prepare(`SELECT 1 FROM play_log_hourly WHERE workspace_id = ?${one} AND hour_utc >= ? AND hour_utc < ?
                      AND ((content_id = '' AND content_name LIKE 'Emergency alert: %')
                        OR widget_id IN (SELECT id FROM widgets WHERE widget_type = 'cap_alert')) LIMIT 1`).get(...p)) return null;
    const zones = deviceZones(db);
    const ids = db.prepare(`SELECT DISTINCT device_id FROM play_log_hourly WHERE workspace_id = ?${one} AND hour_utc >= ? AND hour_utc < ?`).all(...p);
    for (const { device_id: id } of ids) if (!wholeHourZone(zones.get(id) || 'UTC', lo) || !wholeHourZone(zones.get(id) || 'UTC', hi)) return null;
    return { from: lo, to: hi };
  } catch (_) { return null; }   // no rollup tables: raw, as before
}

/** Is `zone` a whole number of hours from UTC at `epoch`? An unknown zone is bucketed as UTC, which is. */
function wholeHourZone(zone, epoch) {
  try {
    const m = new Intl.DateTimeFormat('en-US', { timeZone: zone, minute: 'numeric' }).format(new Date(Math.floor(epoch / HOUR) * HOUR * 1000));
    return Number(m) === 0;
  } catch (_) { return true; }
}

/**
 * Hourly-grained rows for [startEpoch, endEpoch], combining rollup and raw with no overlap.
 *
 * ⚠️ TENANCY IS FILTERED ON THE SNAPSHOTTED workspace_id, NOT ON CURRENT DEVICE MEMBERSHIP.
 *
 * The obvious filter — `device_id IN (SELECT id FROM devices WHERE workspace_id = ?)` — asks where
 * each device is NOW, and so re-creates on the read side exactly the leak the stored column exists
 * to prevent: a display moved from one client's workspace to another drags its entire play history
 * into the new tenant's reports and out of the previous tenant's. Both tables carry the workspace
 * the play actually happened in; that is what is matched here.
 *
 * Rows whose workspace could not be determined (an unattributed pre-migration row, a device
 * deleted before the backfill ran) match no tenant and are therefore invisible to tenant-scoped
 * reports. Showing them to an arbitrary workspace would be worse than omitting them.
 */
function hourlyRows({ startEpoch, endEpoch, workspaceId = null, deviceId = null }, db = mainDb()) {
  const scope = [];
  const scopeParams = [];
  // A request with no workspace context matches nothing, mirroring getWorkspaceDeviceSubquery's
  // `WHERE 1=0` — an unscoped read of this table is a cross-tenant export.
  if (!workspaceId) return [];
  scope.push('workspace_id = ?');
  scopeParams.push(workspaceId);
  if (deviceId) { scope.push('device_id = ?'); scopeParams.push(deviceId); }
  const scopeSql = scope.length ? ` AND ${scope.join(' AND ')}` : '';
  const floor = rawFloor(db);

  // Where the two sources meet. Everything below `split` comes from the rollup, everything at or
  // above it from raw. floor === null => no raw at all => rollup covers the whole range.
  // The seam is on an hour boundary (see the header): the oldest raw row's hour, or the first hour
  // raw still holds whole if a legacy prune left that one partial.
  const seam = floor == null ? null : Math.max(Math.floor(floor / HOUR) * HOUR, rawCompleteFrom(db));
  const split = floor == null ? endEpoch + 1 : Math.max(startEpoch, seam);

  // One row at a time: push(...rows) overflows the stack on a busy workspace (over ~120k rows).
  const out = [];
  const add = (rows) => { for (const r of rows) out.push(r); };

  /*
   * The hours both sources hold are read from the ROLLUP where that gives the same answer. Raw has no
   * workspace index, so reading seven days of it to answer for one workspace reads every workspace's
   * plays (prod 2026-12-28: 1.4 GB from disk, 50 s). Same answer means: no screen here in a :30 or :45
   * zone (time-7 above needs the quarter hour) and no emergency-alert card (devices-p8-3 needs the
   * name). Otherwise the raw rows are read as before.
   */
  const whole = floor == null ? null : wholeRolledHours(db, { from: split, endEpoch, workspaceId, deviceId });

  if (split > startEpoch) {
    // Rollup side. hour_utc is the START of the hour, so an hour is in range when its start is
    // below `split`; it cannot straddle the seam because `split` is itself derived from raw rows.
    add(db.prepare(`
      SELECT workspace_id, device_id,
             NULLIF(content_id, '') AS content_id,
             NULLIF(widget_id, '') AS widget_id,
             content_name, hour_utc,
             play_count AS plays,
             duration_sec AS seconds
        FROM play_log_hourly
       WHERE hour_utc >= ? AND hour_utc < ?${scopeSql}
    `).iterate(startEpoch, split, ...scopeParams));
  }
  if (whole) {
    add(db.prepare(`
      SELECT workspace_id, device_id, NULLIF(content_id, '') AS content_id, NULLIF(widget_id, '') AS widget_id,
             content_name, hour_utc, play_count AS plays, duration_sec AS seconds
        FROM play_log_hourly
       WHERE hour_utc >= ? AND hour_utc < ?${scopeSql}
    `).iterate(whole.from, whole.to, ...scopeParams));
  }

  // What is left for raw: everything from `split`, or the part hours either side of the rolled ones.
  const rawRanges = floor == null ? [] : whole ? [[split, whole.from - 1], [whole.to, endEpoch]] : [[split, endEpoch]];
  for (const [rawFrom, rawTo] of rawRanges) {
    if (rawTo < rawFrom) continue;
    add(db.prepare(`
      SELECT workspace_id, device_id, content_id, widget_id, MAX(content_name) AS content_name,
             ${ALERT_NAME_SQL} AS alert_name,
             (started_at / ${QUARTER}) * ${QUARTER} AS bucket_utc,
             ((started_at / ${QUARTER}) * ${QUARTER} / ${HOUR}) * ${HOUR} AS hour_utc,
             COUNT(*) AS plays,
             COALESCE(SUM(duration_sec), 0) AS seconds
        FROM play_logs
       WHERE started_at >= ? AND started_at <= ?${scopeSql}
         -- QA pass 9: a campaign's layout step (trigger_type 'layout', named after the layout) is not a
         -- played content item. Its zones' items have rows of their own and are what Top content counts.
         -- Nor is a cover (lib/play-overlay): another app's window over the screen, not content.
         AND COALESCE(trigger_type, '') NOT IN ('layout', 'cover')
       GROUP BY workspace_id, device_id, content_id, widget_id, alert_name, bucket_utc
    `).iterate(rawFrom, rawTo, ...scopeParams));
  }

  return out;
}

/**
 * Each device's IANA zone, for local-day bucketing.
 *
 * The same zone the scheduler, the payload and the preview use (lib/device-timezone
 * effectiveDeviceTz): an operator-set override first, where 'UTC' is the unset default and carries
 * no information, then what the panel itself reports. Reading the reported zone first (QA time-8)
 * bucketed a Pi left on its image default Europe/London by London's clock while its schedules ran
 * on the zone the operator chose. 46% of devices report nothing, so UTC is the documented fallback
 * rather than an error.
 */
function deviceZones(db = mainDb()) {
  const map = new Map();
  for (const r of db.prepare('SELECT id, reported_timezone, timezone FROM devices').all()) {
    map.set(r.id, effectiveDeviceTz(r) || 'UTC');
  }
  return map;
}

/*
 * Formatter construction is the expensive part of Intl, not formatting, so one per zone is built
 * and reused across every row. A 90-day report is ~214k rows and a handful of distinct zones.
 *
 * An invalid or unknown zone throws inside the Intl constructor. A display reporting a zone this
 * Node build does not know must not fail the whole report, so it degrades to UTC.
 */
function zoneFormatter(cache, zone) {
  if (cache.has(zone)) return cache.get(zone);
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false,
    });
  } catch (_) {
    fmt = zoneFormatter(cache, 'UTC');
  }
  cache.set(zone, fmt);
  return fmt;
}

/** { day: 'YYYY-MM-DD', hour: 0-23 } for an epoch second, in `zone`. */
function localParts(fmt, epochSec) {
  const parts = fmt.formatToParts(new Date(epochSec * 1000));
  let y = '', m = '', d = '', h = '0';
  for (const p of parts) {
    if (p.type === 'year') y = p.value;
    else if (p.type === 'month') m = p.value;
    else if (p.type === 'day') d = p.value;
    else if (p.type === 'hour') h = p.value;
  }
  // 'en-CA' with hour12:false renders midnight as 24 in some ICU versions; normalise so an hour
  // histogram has 24 buckets (0-23) rather than a phantom 24th that is really 0.
  const hour = Number(h) % 24;
  return { day: `${y}-${m}-${d}`, hour };
}

/**
 * Fold hourly rows into the shapes the summary report renders.
 *
 * `zones` maps device_id -> IANA zone; a device missing from it is bucketed in UTC.
 */
function summarise(rows, zones = new Map()) {
  const fmtCache = new Map();
  const byContent = new Map();
  const byDevice = new Map();
  const byDay = new Map();
  const byHour = new Array(24).fill(0);
  const contentIds = new Set();
  const deviceIds = new Set();
  let plays = 0, seconds = 0;

  for (const r of rows) {
    plays += r.plays;
    seconds += r.seconds;
    // One row per thing played: a content file, or a widget (a sign, each slide of a deck), which
    // has no content_id. Keyed on content alone, every widget used to fold into one null row.
    const widgetId = r.widget_id || null;
    // An alert row (devices-p8-3, ALERT_NAME_SQL) is one line per alert, not per card widget.
    const alertName = !r.content_id && r.alert_name ? r.alert_name : null;
    const key = r.content_id ? `c:${r.content_id}` : (widgetId ? `w:${widgetId}${alertName ? `:a:${alertName}` : ''}` : '');
    if (key) contentIds.add(key);
    deviceIds.add(r.device_id);

    const c = byContent.get(key) || { content_id: r.content_id || null, widget_id: r.content_id ? null : widgetId, content_name: r.content_name, plays: 0, total_seconds: 0 };
    c.plays += r.plays; c.total_seconds += r.seconds;
    if (!c.content_name && r.content_name) c.content_name = r.content_name;
    byContent.set(key, c);

    const d = byDevice.get(r.device_id) || { device_id: r.device_id, plays: 0, total_seconds: 0 };
    d.plays += r.plays; d.total_seconds += r.seconds;
    byDevice.set(r.device_id, d);

    // A raw row's quarter hour is wholly in one local hour; a rollup row's hour by its midpoint.
    const at = r.bucket_utc != null ? r.bucket_utc : r.hour_utc + HOUR / 2;
    const { day, hour } = localParts(zoneFormatter(fmtCache, zones.get(r.device_id) || 'UTC'), at);
    const dd = byDay.get(day) || { day, plays: 0, total_seconds: 0 };
    dd.plays += r.plays; dd.total_seconds += r.seconds;
    byDay.set(day, dd);
    byHour[hour] += r.plays;
  }

  return {
    overall: {
      total_plays: plays,
      total_duration_sec: seconds,
      unique_content: contentIds.size,
      unique_devices: deviceIds.size,
      // Derived, because a mean of hourly means is not the mean. The rollup keeps SUM and COUNT
      // precisely so this stays exact once the raw rows behind it are gone.
      avg_duration_sec: plays ? seconds / plays : 0,
    },
    by_content: [...byContent.values()].sort((a, b) => b.plays - a.plays).slice(0, 50),
    by_device: [...byDevice.values()].sort((a, b) => b.plays - a.plays),
    by_day: [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
    by_hour: byHour.map((n, hour) => ({ hour, plays: n })),
  };
}

module.exports = { hourlyRows, summarise, deviceZones, rawFloor, HOUR };
