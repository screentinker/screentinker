// Wall-clock time in an IANA time zone <-> UTC, with Intl only. Shared by the dashboard page
// (window.TTTZ) and the server (require), so both convert the same way. ES5.
//
// A wall time that does not exist (the hour skipped when clocks go forward) resolves to the same
// clock reading after the jump; a wall time that happens twice (clocks go back) resolves to the FIRST
// occurrence. Both are deterministic, and tested.
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TTTZ = api;
})(this, function () {
  'use strict';
  function parts(ms, tz) {
    var f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    var o = {};
    f.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
    return o;
  }
  function offsetAt(ms, tz) {
    var p = parts(ms, tz);
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
  }
  /* UTC ms for the wall-clock reading y-mo(1-12)-d hh:mi in tz. */
  function zonedUtc(y, mo, d, hh, mi, tz) {
    var want = Date.UTC(y, mo - 1, d, hh, mi || 0);
    // Try both offsets around the instant; prefer the earliest candidate that reads back exactly.
    var o1 = offsetAt(want - 86400000, tz);
    var o2 = offsetAt(want + 86400000, tz);
    var cands = [want - o1, want - o2].sort(function (a, b) { return a - b; });
    for (var i = 0; i < cands.length; i++) {
      var p = parts(cands[i], tz);
      if (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) === want) return cands[i];
    }
    // Skipped wall time (spring forward): keep the reading, apply the offset from before the jump.
    return want - o1;
  }
  /* "YYYY-MM-DDTHH:MM" (a datetime-local value) in tz -> ISO string in UTC, or null. */
  function fromLocalInput(v, tz) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v || '');
    if (!m) return null;
    return new Date(zonedUtc(+m[1], +m[2], +m[3], +m[4], +m[5], tz || 'UTC')).toISOString();
  }
  /* UTC ms -> "YYYY-MM-DDTHH:MM" in tz. */
  function toLocalInput(ms, tz) {
    if (ms === null || ms === undefined) return '';
    var p = parts(ms, tz || 'UTC');
    return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute;
  }
  return { zonedUtc: zonedUtc, fromLocalInput: fromLocalInput, toLocalInput: toLocalInput, parts: parts };
});
