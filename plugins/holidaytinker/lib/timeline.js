/*
 * HolidayTinker time rules: which scene an experience shows now, countdowns, annual recurrence,
 * and the five-minute demo clock.
 *
 * ONE implementation, two places. The server requires this file, and lib/render.js inlines the
 * same source into every widget page, so a screen and the dashboard can never disagree about what
 * plays when. That is why it is ES5 (old Tizen and webOS engines run it): no const/let, arrows,
 * template literals, classes, or Intl.
 *
 * Time model. Every rule is written in the experience's LOCAL wall-clock time ("12-24T18:00").
 * The server, which has Intl, sends the experience's current UTC offset in minutes with every feed
 * answer (and bakes one into the page), so a screen works with "local ms" = UTC ms + offset and the
 * Date UTC getters, with no time zone database of its own. A DST change is picked up at the next
 * feed poll. The real system clock is never changed; the demo has its own clock.
 *
 * Recurrence is yearly: "MM-DD" or "MM-DDTHH:MM" repeats every year. February 29 falls on
 * February 28 in a year without one. A range whose end is before its start runs across New Year
 * (12-26 to 01-06).
 */
(function (root) {
  'use strict';

  var MIN = 60 * 1000;
  var HOUR = 60 * MIN;
  var DAY = 24 * HOUR;
  var MD_RE = /^(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;

  function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
  function daysIn(y, m) { return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]; }

  /** "12-24T18:00" or "12-25" -> { m, d, h, mi } or null. */
  function parseMD(s) {
    if (typeof s !== 'string') return null;
    var r = MD_RE.exec(s);
    if (!r) return null;
    var m = +r[1], d = +r[2], h = r[3] === undefined ? 0 : +r[3], mi = r[4] === undefined ? 0 : +r[4];
    if (m < 1 || m > 12 || d < 1 || d > (m === 2 ? 29 : daysIn(2000, m)) || h > 23 || mi > 59) return null;
    return { m: m, d: d, h: h, mi: mi };
  }

  /** Local ms for a date in year y (Feb 29 -> Feb 28 in a common year). */
  function at(y, md) {
    var d = Math.min(md.d, daysIn(y, md.m));
    return Date.UTC(y, md.m - 1, d, md.h, md.mi, 0, 0);
  }

  function parts(localMs) {
    var t = new Date(localMs);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds(), dow: t.getUTCDay() };
  }

  function toLocal(utcMs, offsetMin) { return utcMs + (Number(offsetMin) || 0) * MIN; }
  function toUtc(localMs, offsetMin) { return localMs - (Number(offsetMin) || 0) * MIN; }

  /*
   * The occurrence of a yearly moment that matters at `localNow`: this year's, unless it ended more
   * than `holdMs` ago, then next year's. With holdMs = one day, a Christmas countdown shows
   * "Merry Christmas" all of December 25 and starts counting to next year on the 26th.
   */
  function occurrence(mdStr, localNow, holdMs) {
    var md = typeof mdStr === 'string' ? parseMD(mdStr) : mdStr;
    if (!md) return null;
    var y = parts(localNow).y;
    var t = at(y, md);
    if (t + (holdMs || 0) <= localNow) t = at(y + 1, md);
    return t;
  }

  /* A yearly range [from, to). Returns { start, end } of the occurrence containing localNow, or null. */
  function rangeAt(from, to, localNow) {
    var a = parseMD(from), b = parseMD(to);
    if (!a || !b) return null;
    var y = parts(localNow).y;
    var years = [y - 1, y];
    for (var i = 0; i < years.length; i++) {
      var s = at(years[i], a);
      var e = at(years[i], b);
      if (e <= s) e = at(years[i] + 1, b);   // runs across New Year
      if (localNow >= s && localNow < e) return { start: s, end: e };
    }
    return null;
  }

  /** Days, hours, minutes, seconds from localNow to target (all >= 0). */
  function countdown(target, localNow) {
    var ms = Math.max(0, target - localNow);
    var s = Math.floor(ms / 1000);
    return { total: ms, d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
  }

  /*
   * The scene an experience shows at utcNow. In order:
   *   1. a running or paused demo           -> 'demo'
   *   2. a manual override that has not expired (until null = until cleared)
   *   3. the first enabled timeline segment containing now
   *   4. exp.default_scene, else 'countdown'
   * Returns { scene, theme, source, until } where until (UTC ms) is when this answer can next
   * change on its own, or null when it cannot be known (override without an end).
   */
  function activeScene(exp, utcNow, offsetMin) {
    var e = exp || {};
    var local = toLocal(utcNow, offsetMin);
    if (e.demo && (e.demo.state === 'running' || e.demo.state === 'paused')) {
      return { scene: 'demo', theme: e.theme || null, source: 'demo', until: null };
    }
    var o = e.override;
    if (o && o.scene && (o.until === null || o.until === undefined || o.until > utcNow)) {
      return { scene: o.scene, theme: o.theme || e.theme || null, source: 'override', since: o.set_at || null, until: o.until || null };
    }
    var list = e.timeline || [];
    for (var i = 0; i < list.length; i++) {
      var seg = list[i];
      if (!seg || seg.disabled) continue;
      var r = rangeAt(seg.from, seg.to, local);
      if (r) {
        return { scene: seg.scene, theme: seg.theme || e.theme || null, source: 'timeline', segment: seg.id || null,
          sections: seg.sections || null, since: toUtc(r.start, offsetMin), until: toUtc(r.end, offsetMin) };
      }
    }
    return { scene: e.default_scene || 'countdown', theme: e.theme || null, source: 'default', until: null };
  }

  /* ---------------------------------------------------------------- demo clock */

  /*
   * The demo runs on its own clock, isolated to the demo scene: position = time since started_at
   * (server ms) while running, the stored position while paused. Nothing else reads it.
   */
  function demoPosition(demo, serverNow) {
    if (!demo) return 0;
    if (demo.state === 'paused') return Math.max(0, demo.position_ms || 0);
    if (demo.state === 'running') return Math.max(0, serverNow - (demo.started_at || serverNow));
    return 0;
  }

  /** Sequence [{ id, scene, seconds }] -> the step at pos (ms), looping. */
  function demoStep(sequence, pos) {
    var seq = sequence || [];
    var total = 0, i;
    for (i = 0; i < seq.length; i++) total += Math.max(1, seq[i].seconds || 1) * 1000;
    if (!total) return null;
    var p = pos % total, acc = 0;
    for (i = 0; i < seq.length; i++) {
      var len = Math.max(1, seq[i].seconds || 1) * 1000;
      if (p < acc + len) return { index: i, step: seq[i], t: p - acc, length: len, start: acc, total: total, loop: Math.floor(pos / total) };
      acc += len;
    }
    return null;
  }

  /** Start offset (ms) of step i, for next / previous. */
  function demoStepStart(sequence, i) {
    var seq = sequence || [];
    var acc = 0;
    for (var j = 0; j < seq.length && j < i; j++) acc += Math.max(1, seq[j].seconds || 1) * 1000;
    return acc;
  }

  var T = {
    MIN: MIN, HOUR: HOUR, DAY: DAY,
    isLeap: isLeap, daysIn: daysIn, parseMD: parseMD, at: at, parts: parts, toLocal: toLocal, toUtc: toUtc,
    occurrence: occurrence, rangeAt: rangeAt, countdown: countdown, activeScene: activeScene,
    demoPosition: demoPosition, demoStep: demoStep, demoStepStart: demoStepStart,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = T;
  else root.HT_TIME = T;
})(this);
