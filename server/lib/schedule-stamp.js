'use strict';

/*
 * A schedule's start_time / end_time as the engine reads them: "YYYY-MM-DDTHH:MM", wall clock.
 *
 * services/scheduler.js compares the first 16 characters of the stored value with the screen's
 * local "YYYY-MM-DDTHH:MM" as STRINGS. Anything else was saved with a 201 and never ran: a space
 * instead of the T (' ' sorts before 'T', so the window is never reached), a lowercase t, an
 * unpadded '2027-4-8T9:00', or a word. The calendar parsed some of those with new Date() and drew
 * them anyway, so the dashboard and the screen disagreed with nothing said (QA time-2).
 *
 * normalizeWallClock accepts "YYYY-MM-DD[T ]HH:MM[:SS[.fff]]" (T in either case) with a real
 * calendar date, an hour below 24 and a minute below 60, and returns it with an upper-case T
 * ("YYYY-MM-DDTHH:MM", plus ":SS" when seconds were sent: the engine reads only the first 16
 * characters, and a valid value is stored as sent). Anything else -> null.
 * Values with Z or an offset are not wall clock; routes/schedules.js converts those first.
 */
const WALL_CLOCK_RE = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;

function normalizeWallClock(value) {
  if (typeof value !== 'string') return null;
  const m = WALL_CLOCK_RE.exec(value.trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), h = Number(m[4]), mi = Number(m[5]);
  const s = m[6] === undefined ? 0 : Number(m[6]);
  if (h > 23 || mi > 59 || s > 59) return null;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}${m[6] === undefined ? '' : ':' + m[6]}`;
}

/*
 * One-time repair of rows saved before the check: the space (or lowercase t) form of an otherwise
 * valid stamp is rewritten with the T. Unambiguous: it is the time the calendar has always drawn
 * for that row, and the time the operator typed. A one-off in that form never ran before; it runs
 * from now on, as the calendar showed. Anything else is left exactly as it was. Returns the number
 * of rows changed.
 */
function normalizeStoredScheduleStamps(db) {
  let n = 0;
  const rows = db.prepare(`SELECT id, start_time, end_time FROM schedules
     WHERE substr(start_time, 11, 1) IN (' ', 't') OR substr(end_time, 11, 1) IN (' ', 't')`).all();
  const upd = db.prepare('UPDATE schedules SET start_time = ?, end_time = ? WHERE id = ?');
  db.transaction(() => {
    for (const r of rows) {
      const fix = (v) => {
        if (typeof v !== 'string' || !/^.{10}[ t]/.test(v.trim())) return v;
        return normalizeWallClock(v) || v;
      };
      const s = fix(r.start_time), e = fix(r.end_time);
      if (s !== r.start_time || e !== r.end_time) { upd.run(s, e, r.id); n++; }
    }
  })();
  return n;
}

module.exports = { normalizeWallClock, normalizeStoredScheduleStamps, WALL_CLOCK_RE };
