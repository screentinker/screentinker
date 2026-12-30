'use strict';

/*
 * The Audience report's SQL and shaping (split from lib/audience.js). ⚠️ Takes its connection as an
 * argument and must not require db/database: lib/report-worker.js loads this on a worker thread, where
 * opening the app's own connection would run the migrations a second time.
 */

const DWELL_LABELS = ['<2s', '2-5s', '5-15s', '15-30s', '30-60s', '60s+'];
const DWELL_MID_SEC = [1, 3.5, 10, 22.5, 45, 90];

const avgDwellSql = `(${DWELL_MID_SEC.map((m, i) => `SUM(d${i}) * ${m}`).join(' + ')}) * 1.0 / NULLIF(${DWELL_MID_SEC.map((_, i) => `SUM(d${i})`).join(' + ')}, 0)`;
const metricsSql = `SUM(arrivals) AS arrivals, SUM(impressions) AS impressions, MAX(present_max) AS peak_present,
  ${avgDwellSql} AS avg_dwell_sec, ${DWELL_MID_SEC.map((_, i) => `SUM(d${i}) AS d${i}`).join(', ')},
  SUM(present_avg_x100 * observed_ms) / 100000.0 AS person_seconds, SUM(observed_ms) / 1000.0 AS observed_sec`;

function shapeMetrics(r) {
  const n = (v) => Number(v) || 0;
  return {
    arrivals: n(r.arrivals), impressions: n(r.impressions), peak_present: n(r.peak_present),
    avg_dwell_sec: r.avg_dwell_sec == null ? 0 : Math.round(r.avg_dwell_sec * 10) / 10,
    dwell: DWELL_LABELS.map((label, i) => ({ label, count: n(r[`d${i}`]) })),
    /*
     * Average people in view, weighted by how long each bucket was actually watched: an item on
     * screen for 10 s of a minute weighs 10 s, not 60, and a bucket that only carries departures
     * (observed_ms 0) adds no time at all. Minutes are the sum of that time, not one per bucket.
     */
    avg_present: n(r.observed_sec) ? Math.round((n(r.person_seconds) / n(r.observed_sec)) * 100) / 100 : 0,
    observed_minutes: Math.round((n(r.observed_sec) / 60) * 10) / 10,
  };
}

/**
 * The Audience report for one workspace. `tzOffsetMin` shifts hour-of-day and days into the viewer's
 * time zone (as Date.getTimezoneOffset() reports it: minutes BEHIND UTC, so UTC-5 is 300).
 */
function report(db, workspaceId, { start, end, deviceId = null, tzOffsetMin = 0 }) {
  const empty = { overall: shapeMetrics({}), by_item: [], by_device: [], by_playlist: [], by_hour: [], by_day: [] };
  if (!workspaceId) return empty;
  const shift = -Math.trunc(tzOffsetMin) * 60;   // seconds to ADD to UTC for local time
  const where = 'ab.workspace_id = ? AND ab.bucket_start >= ? AND ab.bucket_start <= ?' + (deviceId ? ' AND ab.device_id = ?' : '');
  const p = [workspaceId, start, end, ...(deviceId ? [deviceId] : [])];

  // security-ok(sql-dynamic): metricsSql and where are built from this file's constants; every value is a ? placeholder
  const overall = shapeMetrics(db.prepare(`SELECT ${metricsSql} FROM audience_buckets ab WHERE ${where}`).get(...p) || {});
  // security-ok(sql-dynamic): metricsSql and where are built from this file's constants; every value is a ? placeholder
  const byItem = db.prepare(`SELECT ab.item_kind, ab.item_id, COALESCE(c.filename, w.name) AS item_name, ${metricsSql}
      FROM audience_buckets ab
      LEFT JOIN content c ON ab.item_kind = 'content' AND c.id = ab.item_id
      LEFT JOIN widgets w ON ab.item_kind = 'widget' AND w.id = ab.item_id
      WHERE ${where} GROUP BY ab.item_kind, ab.item_id ORDER BY impressions DESC LIMIT 200`).all(...p);
  /*
   * Proof-of-play beside the counts: impressions per play is the number a buyer asks for. Only plays
   * that STARTED on a screen in a minute it was counting are the denominator — a play on a screen
   * with no camera, or while the camera was off, had no chance to make an impression, and counting
   * it would make one counting screen among ten look a tenth as good.
   */
  /*
   * ⚠️ BY SCREEN, NOT BY TIME. play_logs has no workspace index, so filtering it on workspace and time
   * read every tenant's plays in the range (prod 2026-12-28: 20 s with the server frozen, 1.4 GB read).
   * Only a screen that counted people can have a play here (the EXISTS), and those are few: read their
   * plays through (device_id, started_at). Same rows, and none at all where no camera is in use.
   */
  const counting = db.prepare(`SELECT DISTINCT device_id FROM audience_buckets
      WHERE bucket_start > ? AND bucket_start <= ?`).all(start - 3600, end).map((r) => r.device_id)
    .filter((id) => !deviceId || id === deviceId);
  const playsOf = db.prepare(`SELECT pl.content_id, COUNT(*) AS plays FROM play_logs pl
      WHERE pl.device_id = ? AND pl.started_at >= ? AND pl.started_at <= ? AND pl.workspace_id = ?
        AND EXISTS (SELECT 1 FROM audience_buckets ab WHERE ab.device_id = pl.device_id
          AND ab.bucket_start > pl.started_at - 3600 AND ab.bucket_start <= pl.started_at
          AND ab.bucket_start + ab.bucket_sec > pl.started_at)
      GROUP BY pl.content_id`);
  const playsBy = new Map();
  for (const id of counting) {
    for (const r of playsOf.all(id, start, end, workspaceId)) playsBy.set(r.content_id, (playsBy.get(r.content_id) || 0) + r.plays);
  }
  // security-ok(sql-dynamic): metricsSql and where are built from this file's constants; every value is a ? placeholder
  const byDevice = db.prepare(`SELECT ab.device_id, d.name AS device_name, ${metricsSql}
      FROM audience_buckets ab LEFT JOIN devices d ON d.id = ab.device_id
      WHERE ${where} GROUP BY ab.device_id ORDER BY impressions DESC`).all(...p);
  // security-ok(sql-dynamic): metricsSql and where are built from this file's constants; every value is a ? placeholder
  const byPlaylist = db.prepare(`SELECT ab.playlist_id, pl.name AS playlist_name, ${metricsSql}
      FROM audience_buckets ab LEFT JOIN playlists pl ON pl.id = ab.playlist_id
      WHERE ${where} AND ab.playlist_id IS NOT NULL GROUP BY ab.playlist_id ORDER BY impressions DESC`).all(...p);
  // security-ok(sql-dynamic): metricsSql and where are built from this file's constants; every value is a ? placeholder
  const byHour = db.prepare(`SELECT CAST(strftime('%H', ab.bucket_start + ?, 'unixepoch') AS INTEGER) AS hour, ${metricsSql}
      FROM audience_buckets ab WHERE ${where} GROUP BY hour ORDER BY hour`).all(shift, ...p);
  // security-ok(sql-dynamic): metricsSql and where are built from this file's constants; every value is a ? placeholder
  const byDay = db.prepare(`SELECT date(ab.bucket_start + ?, 'unixepoch') AS day, ${metricsSql}
      FROM audience_buckets ab WHERE ${where} GROUP BY day ORDER BY day`).all(shift, ...p);

  return {
    overall,
    by_item: byItem.map((r) => {
      const m = shapeMetrics(r);
      const pl = r.item_id ? (playsBy.get(r.item_id) || 0) : 0;
      return { item_kind: r.item_kind, item_id: r.item_id || null, item_name: r.item_name || null, plays: pl,
        impressions_per_play: pl ? Math.round((m.impressions / pl) * 100) / 100 : null, ...m };
    }),
    by_device: byDevice.map((r) => ({ device_id: r.device_id, device_name: r.device_name || null, ...shapeMetrics(r) })),
    by_playlist: byPlaylist.map((r) => ({ playlist_id: r.playlist_id, playlist_name: r.playlist_name || null, ...shapeMetrics(r) })),
    by_hour: Array.from({ length: 24 }, (_, h) => {
      const r = byHour.find((x) => x.hour === h);
      return { hour: h, ...(r ? shapeMetrics(r) : shapeMetrics({})) };
    }),
    by_day: byDay.map((r) => ({ day: r.day, ...shapeMetrics(r) })),
  };
}

module.exports = { report, DWELL_LABELS, DWELL_MID_SEC };
