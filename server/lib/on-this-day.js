'use strict';

/*
 * "On this day" (#1004): the date arithmetic behind the smart playlist rule
 * { field: 'date', op: 'on_this_day' | 'uploaded_on_this_day' }.
 *
 * A row's date is its capture date (content.taken_at, lib/capture-date.js) when the rule asks for
 * it and the library has one, otherwise its upload date (content.created_at). It matches when its
 * month and day are TODAY's, in an earlier year. "Today" is the calendar date in the zone the
 * playlist is evaluated in (evaluationZone below).
 *
 * Dates:
 *   - A wall-clock capture time ('YYYY-MM-DD HH:MM:SS', EXIF) is read as is: a photo taken on
 *     4 July is a 4 July photo, whatever zone the screen is in.
 *   - An instant (created_at, a video's UTC creation time 'YYYY-...Z') is converted to the
 *     evaluation zone first, so an upload at 23:30 local is that day's, not UTC's next day.
 *   - 29 February: in a year without one, those memories show on 28 February (with that day's
 *     own). In a leap year they show on the 29th only.
 *
 * ⚠️ PER PLAYLIST, NOT PER SCREEN. A smart playlist is resolved once, at publish, into the flat
 * snapshot every screen on it receives (lib/smart-playlist.js), so there is one "today" per
 * playlist. evaluationZone() picks it: the rule's own zone if the operator set one, else the zone
 * most of the playlist's screens are in, else the server's. Screens in several zones on one
 * playlist get the majority's day; the editor says so and offers the explicit zone.
 */

const { effectiveDeviceTz, isRealTimezone } = require('./device-timezone');

const DAY_MS = 24 * 60 * 60 * 1000;
const formatters = new Map();

function formatter(tz) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    if (formatters.size > 500) formatters.clear();
    formatters.set(tz, f);
  }
  return f;
}

/** { y, m, d, h, mi } of an instant in a zone. */
function localParts(ms, tz) {
  const p = {};
  for (const part of formatter(tz).formatToParts(new Date(ms))) p[part.type] = part.value;
  return { y: +p.year, m: +p.month, d: +p.day, h: (+p.hour) % 24, mi: +p.minute };
}

function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }

function serverZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (_) { return 'UTC'; }
}

/** A usable IANA zone name or null. */
function cleanZone(tz) {
  return typeof tz === 'string' && tz.length <= 64 && isRealTimezone(tz) ? tz : null;
}

/** Today's calendar date in a zone: { y, m, d }. */
function today(tz, nowMs = Date.now()) {
  const p = localParts(nowMs, tz);
  return { y: p.y, m: p.m, d: p.d };
}

/** The "MM-DD" keys a memory may carry to show on `day`. */
function dayKeys(day) {
  const keys = [`${String(day.m).padStart(2, '0')}-${String(day.d).padStart(2, '0')}`];
  if (day.m === 2 && day.d === 28 && !isLeap(day.y)) keys.push('02-29');
  return keys;
}

/*
 * The date of one row, for a rule op, in a zone: { y, key: 'MM-DD', source: 'taken'|'uploaded' }.
 *
 * Instants are converted with Intl, which is the expensive part on a big library. A local date is
 * within a day of the UTC one, so an instant whose UTC date is not within a day of the target is
 * dropped without converting: only ~1% of a library ever reaches Intl. `near` is that prefilter
 * (a Set of UTC 'MM-DD' keys), built once per evaluation.
 */
function rowDate(c, op, tz, near) {
  const taken = op === 'on_this_day' && typeof c.taken_at === 'string' ? c.taken_at : '';
  if (taken && /^\d{4}-\d{2}-\d{2}[ T]/.test(taken) && !taken.endsWith('Z')) {
    return { y: +taken.slice(0, 4), key: taken.slice(5, 10), source: 'taken' };
  }
  let ms; let source;
  if (taken && taken.endsWith('Z')) {
    ms = Date.parse(taken); source = 'taken';
  } else {
    ms = Number(c.created_at) * 1000; source = 'uploaded';
  }
  if (!Number.isFinite(ms) || ms <= 0) return null;
  if (near && !near.has(new Date(ms).toISOString().slice(5, 10))) return null;
  const p = localParts(ms, tz);
  return { y: p.y, key: `${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`, source };
}

// UTC 'MM-DD' keys within a day of any target key, in any year (so 28 Feb and 1 Mar border 29 Feb).
function nearKeys(keys) {
  const out = new Set();
  for (const k of keys) {
    const [m, d] = k.split('-').map(Number);
    for (const year of [2023, 2024]) {   // one common year, one leap year
      const base = Date.UTC(year, m - 1, d);
      if (new Date(base).getUTCMonth() !== m - 1) continue;   // 29 Feb in the common year
      for (const delta of [-1, 0, 1]) out.add(new Date(base + delta * DAY_MS).toISOString().slice(5, 10));
    }
  }
  return out;
}

/**
 * A matcher for one evaluation: (row, op) -> { year, source } | null. Built once per resolve, so
 * the zone formatter and the prefilter are shared by every row.
 */
function makeMatcher(tz, nowMs = Date.now()) {
  const zone = cleanZone(tz) || 'UTC';
  const day = today(zone, nowMs);
  const keys = new Set(dayKeys(day));
  const near = nearKeys(keys);
  const fn = (c, op) => {
    const r = rowDate(c, op, zone, near);
    if (!r || !keys.has(r.key) || !(r.y < day.y)) return null;
    return { year: r.y, source: r.source };
  };
  fn.zone = zone;
  fn.day = day;
  return fn;
}

/**
 * The first instant after `nowMs` at which the calendar date in `tz` changes (local midnight, or
 * whatever a DST jump at midnight makes of it). Exact to the minute.
 */
function nextLocalMidnight(tz, nowMs = Date.now()) {
  const zone = cleanZone(tz) || 'UTC';
  const p = localParts(nowMs, zone);
  const key = (q) => q.y * 10000 + q.m * 100 + q.d;
  const todayKey = key(p);
  // Guess: the wall-clock midnight minus today's offset. DST can move it by an hour or so either
  // way, so step to the exact minute from there.
  const offset = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(nowMs / 60000) * 60000;
  let t = Date.UTC(p.y, p.m - 1, p.d + 1) - offset;
  if (t <= nowMs) t = Math.floor(nowMs / 60000) * 60000 + 60000;
  for (let i = 0; i < 24 * 60 && key(localParts(t, zone)) === todayKey; i++) t += 60000;
  for (let i = 0; i < 24 * 60 && t - 60000 > nowMs && key(localParts(t - 60000, zone)) !== todayKey; i++) t -= 60000;
  return t;
}

/*
 * The zone a playlist is evaluated in: { zone, source: 'rule'|'screens'|'server', zones }.
 *
 * 'screens' counts the screens that play the playlist directly or through a parent that nests it
 * (one level, the common "memories inside the family loop" shape), in the playlist's own
 * workspace, by their effective zone (lib/device-timezone.js: an override, else what the player
 * reports). The most common zone wins; a tie goes to the alphabetically first, so the answer is
 * stable between sweeps. `zones` lists every zone seen, so the editor can warn about a mix.
 *
 * `cache` (optional Map) holds one workspace's screen zones for the length of one refresh: every
 * date playlist of a workspace then shares a single read of its screens.
 */
function evaluationZone(db, playlist, rules, cache) {
  const own = cleanZone(rules && rules.timezone);
  if (own) return { zone: own, source: 'rule', zones: [] };
  const counts = new Map();
  if (playlist && playlist.id && playlist.workspace_id) {
    let screens = cache && cache.get(playlist.workspace_id);
    if (!screens) {
      try {
        screens = db.prepare(`SELECT r.playlist_id, d.timezone, d.reported_timezone
                                FROM devices d JOIN device_resolved_playlist r ON r.device_id = d.id
                               WHERE d.workspace_id = ? AND r.playlist_id IS NOT NULL`).all(playlist.workspace_id);
      } catch (_) { screens = []; }
      if (cache) cache.set(playlist.workspace_id, screens);
    }
    if (screens.length) {
      const ids = new Set([playlist.id]);
      try {
        for (const r of db.prepare(`SELECT DISTINCT pi.playlist_id FROM playlist_items pi
                                     JOIN playlists parent ON parent.id = pi.playlist_id
                                    WHERE pi.child_playlist_id = ? AND parent.workspace_id = ?`).all(playlist.id, playlist.workspace_id)) ids.add(r.playlist_id);
      } catch (_) { /* no nesting table: direct screens only */ }
      for (const s of screens) {
        if (!ids.has(s.playlist_id)) continue;
        const z = cleanZone(effectiveDeviceTz(s));
        if (z) counts.set(z, (counts.get(z) || 0) + 1);
      }
    }
  }
  if (counts.size) {
    const zones = [...counts.keys()].sort();
    const zone = zones.reduce((best, z) => (counts.get(z) > counts.get(best) ? z : best), zones[0]);
    return { zone, source: 'screens', zones };
  }
  return { zone: cleanZone(serverZone()) || 'UTC', source: 'server', zones: [] };
}

module.exports = { makeMatcher, nextLocalMidnight, evaluationZone, today, isLeap, cleanZone, serverZone };
