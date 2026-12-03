'use strict';

/*
 * Slide element visibility ("show this element when ..."): the ONE evaluator.
 *
 * Three places must agree on whether an element shows, and all three run this file:
 *   - lib/slide-render.js, for the first paint of the slide page (Node, require)
 *   - the slide page itself, which re-evaluates every second and on a data patch: slide-render
 *     inlines THIS SOURCE into the page, so the screen runs the very code the tests cover
 *   - the slide editor's preview and condition panel (served at /player/slide-visibility.js)
 *
 * ⚠️ ES5, NO DEPENDENCIES, NO CLOSING-TAG SEQUENCE (less-than, slash) ANYWHERE IN THIS FILE. It is inlined into a <script> on panels
 * whose engines are old Tizen and webOS builds (AGENTS.md), so no const/let, arrows or template
 * literals, and the closing-tag sequence would end the script early (test/slide-visibility.test.js
 * checks both).
 *
 * The condition, as stored on a slide element (`visible_when`) and as normalize() returns it:
 *
 *   kind      'value'    a data field compared with a value or with another field
 *             'time'     now before / after / between points in time
 *             'weekday'  today is one of the days a data field names
 *             'days'     only the weekday boxes below, nothing else
 *   field     '{{ds:slug.key}}', the field tested ('value', 'weekday')
 *   op        value: filled | empty | eq | neq | gt | gte | lt | lte
 *             time: before | after | between      weekday: in | not_in
 *   value     the text compared with (value kind, when `other` is absent)
 *   other     '{{ds:slug.key}}', a second field compared with instead of `value`
 *   from, to  a point: { field: tag } | { time: 'HH:MM' } | { at: ISO-8601 UTC }
 *   from_offset, to_offset   minutes added to the point (-15 = a quarter of an hour earlier)
 *   days      ISO weekdays 1 (Monday) to 7 (Sunday): only on these days, on top of the rest
 *   missing   'hide' (default) | 'show': the answer when a value is absent or cannot be read
 *   tz        an IANA zone that replaces the screen's own (optional)
 *
 * TIME MODEL, the same one lib/schedule-eval.js uses. A fixed point in time (`at`) is an instant
 * and is stored in UTC. A time of day (`time`, a field holding "14:00") and the weekday boxes are
 * WALL-CLOCK rules, read in the screen's zone: stored in UTC they would move by an hour across
 * daylight saving and mean a different hour on a screen in another zone. A field value with an
 * offset or Z is an instant; one without ("2026-12-03 14:00", "03.12.2026 14:00") is wall clock
 * in the screen's zone. A date without a time is the start of that day.
 *
 * The screen's zone comes from the server (the device's effective zone, ?device= on the render
 * URL, lib/widget-location.js). With no zone, or an engine without Intl time zones, the panel's
 * own clock zone is used.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.STSlideVis = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TAG_RE = /^\{\{ds:([a-zA-Z0-9_-]{1,64})\.([a-zA-Z0-9_]{1,100})\}\}$/;
  var TZ_RE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/;
  var HM_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
  var OPS = {
    value: ['filled', 'empty', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte'],
    time: ['before', 'after', 'between'],
    weekday: ['in', 'not_in'],
    days: []
  };
  var MAX_VALUE = 200;
  var MAX_OFFSET = 10080;              // a week, in minutes
  var MAX_INSTANT = Date.UTC(2200, 0, 1);

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isArray(a) { return Object.prototype.toString.call(a) === '[object Array]'; }
  function inList(a, v) { for (var i = 0; i < a.length; i++) if (a[i] === v) return true; return false; }
  function trim(s) { return String(s).replace(/^\s+|\s+$/g, ''); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /** '{{ds:Menu.price}}' -> 'menu.price', the key values are kept under (slugs match case-insensitively). */
  function tagKey(tag) {
    var m = typeof tag === 'string' ? TAG_RE.exec(tag) : null;
    return m ? m[1].toLowerCase() + '.' + m[2] : null;
  }
  function normTag(t) { return typeof t === 'string' && TAG_RE.test(t) ? t : null; }

  /* ============ normalize: total, like normalizeSlide; null = no condition ============ */

  function normOffset(v) {
    var n = Number(v);
    if (!isFinite(n)) return 0;
    n = Math.round(n);
    return Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, n));
  }

  function normPoint(p) {
    if (!p || typeof p !== 'object') return null;
    if (normTag(p.field)) return { field: p.field };
    if (typeof p.time === 'string') {
      var m = HM_RE.exec(p.time);
      if (m) return { time: pad2(+m[1]) + ':' + m[2] };
    }
    if (p.at !== undefined && p.at !== null && p.at !== '') {
      var n = typeof p.at === 'number' ? p.at : Date.parse(String(p.at));
      if (isFinite(n) && n >= 0 && n <= MAX_INSTANT) return { at: new Date(n).toISOString() };
    }
    return null;
  }

  function normDays(a) {
    if (!isArray(a)) return [];
    var seen = {}, out = [];
    for (var i = 0; i < a.length && i < 14; i++) {
      var d = Number(a[i]);
      if (d === 0) d = 7;
      if (d >= 1 && d <= 7 && d % 1 === 0 && !seen[d]) { seen[d] = 1; out.push(d); }
    }
    out.sort(function (x, y) { return x - y; });
    return out;
  }

  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || isArray(raw)) return null;
    var kind = raw.kind;
    if (typeof kind !== 'string' || !own(OPS, kind)) return null;
    var c = { kind: kind };
    var days = normDays(raw.days);
    if (kind === 'value') {
      c.field = normTag(raw.field);
      if (!c.field) return null;
      c.op = inList(OPS.value, raw.op) ? raw.op : 'filled';
      if (c.op !== 'filled' && c.op !== 'empty') {
        if (normTag(raw.other)) c.other = raw.other;
        else c.value = raw.value === undefined || raw.value === null || typeof raw.value === 'object'
          ? '' : String(raw.value).slice(0, MAX_VALUE);
      }
    } else if (kind === 'time') {
      c.op = inList(OPS.time, raw.op) ? raw.op : 'after';
      c.from = normPoint(raw.from);
      if (!c.from) return null;
      c.from_offset = normOffset(raw.from_offset);
      if (c.op === 'between') {
        c.to = normPoint(raw.to);
        if (!c.to) return null;
        c.to_offset = normOffset(raw.to_offset);
      }
    } else if (kind === 'weekday') {
      c.field = normTag(raw.field);
      if (!c.field) return null;
      c.op = raw.op === 'not_in' ? 'not_in' : 'in';
    } else if (!days.length) {
      return null;             // 'days' with no day ticked says nothing
    }
    if (days.length) c.days = days;
    c.missing = raw.missing === 'show' ? 'show' : 'hide';
    if (typeof raw.tz === 'string' && raw.tz.length <= 64 && TZ_RE.test(raw.tz)) c.tz = raw.tz;
    return c;
  }

  /** The data fields a condition reads, as '{{ds:…}}' tags. */
  function refs(c) {
    var out = [];
    if (!c) return out;
    if (c.field) out.push(c.field);
    if (c.other) out.push(c.other);
    if (c.from && c.from.field) out.push(c.from.field);
    if (c.to && c.to.field) out.push(c.to.field);
    return out;
  }

  /* ============ clocks and zones ============ */

  var DOW_SHORT = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  var fmtCache = {};
  var intlTz = null;
  function hasIntlTz() {
    if (intlTz === null) {
      try {
        intlTz = typeof Intl === 'object' && typeof Intl.DateTimeFormat === 'function'
          && typeof new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).formatToParts === 'function';
      } catch (e) { intlTz = false; }
    }
    return intlTz;
  }

  /** The wall clock in `tz` at instant `ms`: { y, mo, d, h, mi, s, dow (1 = Monday … 7 = Sunday) }. */
  function parts(ms, tz) {
    if (tz && hasIntlTz()) {
      try {
        var f = fmtCache[tz];
        if (!f) {
          f = new Intl.DateTimeFormat('en-US', {
            timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, weekday: 'short'
          });
          fmtCache[tz] = f;
        }
        var p = {}, a = f.formatToParts(new Date(ms));
        for (var i = 0; i < a.length; i++) p[a[i].type] = a[i].value;
        if (own(DOW_SHORT, p.weekday)) {
          /*
           * hour12: false, not hourCycle: 'h23'. Chrome < 73 (Tizen 5, webOS 5, old WebViews) ignores
           * hourCycle, so en-US stayed on its 12-hour clock and 14:00 read as "02". `% 24` covers
           * engines that show midnight as 24; a dayPeriod part, should an engine still give one,
           * is folded back in so the hour is never 12 hours off (early V8 named it "dayperiod").
           */
          var h = (+p.hour) % 24, period = p.dayPeriod || p.dayperiod;
          if (period) h = h % 12 + (/^p/i.test(period) ? 12 : 0);
          return { y: +p.year, mo: +p.month, d: +p.day, h: h, mi: +p.minute, s: +p.second, dow: DOW_SHORT[p.weekday] };
        }
      } catch (e) { /* unknown zone: the panel's own clock below */ }
    }
    var x = new Date(ms);
    return { y: x.getFullYear(), mo: x.getMonth() + 1, d: x.getDate(), h: x.getHours(), mi: x.getMinutes(), s: x.getSeconds(), dow: x.getDay() || 7 };
  }

  /** The instant at which the wall clock in `tz` shows this date and time. */
  function wallToMs(y, mo, d, h, mi, s, tz) {
    if (!(tz && hasIntlTz())) return new Date(y, mo - 1, d, h, mi, s).getTime();
    var want = Date.UTC(y, mo - 1, d, h, mi, s);
    var ms = want;
    // Two corrections settle every real offset, a daylight-saving edge included.
    for (var i = 0; i < 2; i++) {
      var p = parts(ms, tz);
      ms += want - Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
    }
    return ms;
  }

  /* ============ reading values ============ */

  var NUM_RE = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v !== 'string') return null;
    var s = trim(v);
    return NUM_RE.test(s) ? parseFloat(s.replace(',', '.')) : null;
  }

  var ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i;
  var DMY_RE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*uhr)?$/i;
  var TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*uhr)?$/i;
  var EPOCH_RE = /^\d{9,10}$/;

  function validDate(y, mo, d) {
    return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && new Date(Date.UTC(y, mo - 1, d)).getUTCDate() === d;
  }
  function validTime(h, mi, s) { return h <= 23 && mi <= 59 && s <= 59; }

  /*
   * A value as a moment: { ms } for a point in time, { mod } (minutes after midnight) for a bare
   * time of day, or null. Accepted: ISO 8601 (with or without offset), DD.MM.YYYY [HH:MM],
   * HH:MM[:SS], and Unix SECONDS as 9 or 10 digits (milliseconds are not guessed at).
   */
  function parseMoment(v, tz) {
    if (typeof v === 'number') v = String(v);
    if (typeof v !== 'string') return null;
    var s = trim(v), m, y, mo, d, h, mi, se;
    if (!s || s.length > 64) return null;
    if (EPOCH_RE.test(s)) return { ms: +s * 1000 };
    if ((m = TIME_RE.exec(s))) {
      h = +m[1]; mi = +m[2]; se = m[3] ? +m[3] : 0;
      return validTime(h, mi, se) ? { mod: h * 60 + mi + se / 60 } : null;
    }
    if ((m = ISO_RE.exec(s))) {
      y = +m[1]; mo = +m[2]; d = +m[3];
      h = m[4] ? +m[4] : 0; mi = m[5] ? +m[5] : 0; se = m[6] ? +m[6] : 0;
      if (!validDate(y, mo, d) || !validTime(h, mi, se)) return null;
      if (m[7]) {
        var off = 0;
        if (m[7].toUpperCase() !== 'Z') {
          var o = m[7].replace(':', '');
          off = (+o.slice(1, 3)) * 60 + (o.length > 3 ? +o.slice(3, 5) : 0);
          if (o.charAt(0) === '-') off = -off;
        }
        return { ms: Date.UTC(y, mo - 1, d, h, mi, se) - off * 60000 };
      }
      return { ms: wallToMs(y, mo, d, h, mi, se, tz) };
    }
    if ((m = DMY_RE.exec(s))) {
      d = +m[1]; mo = +m[2]; y = +m[3];
      h = m[4] ? +m[4] : 0; mi = m[5] ? +m[5] : 0; se = m[6] ? +m[6] : 0;
      if (!validDate(y, mo, d) || !validTime(h, mi, se)) return null;
      return { ms: wallToMs(y, mo, d, h, mi, se, tz) };
    }
    return null;
  }

  /*
   * Weekday names in the dashboard's languages, lower case, and their abbreviations. 1 = Monday.
   * No entry is claimed by two days (checked by the tests), so "mar" is Tuesday in French, Spanish
   * and Italian alike, and "do" is Thursday in German and Dutch.
   */
  var DAY_NAMES = [
    null,
    'monday mon montag mo lundi lun lunes lunedì lunedi segunda segunda-feira seg maandag ma mandag man poniedziałek poniedzialek pon понедельник пн 月曜日 月曜 月 星期一 周一 礼拜一 सोमवार सोम',
    'tuesday tue tues dienstag di mardi mar martes martedì martedi terça terca terça-feira terca-feira ter dinsdag tirsdag tir wtorek wt вторник вт 火曜日 火曜 火 星期二 周二 礼拜二 मंगलवार मंगल',
    'wednesday wed mittwoch mi mercredi mer miércoles miercoles mié mie mercoledì mercoledi quarta quarta-feira qua woensdag wo onsdag ons środa sroda śr sr среда ср 水曜日 水曜 水 星期三 周三 礼拜三 बुधवार बुध',
    'thursday thu thur thurs donnerstag do jeudi jeu jueves jue giovedì giovedi gio quinta quinta-feira qui donderdag torsdag tor czwartek czw четверг чт 木曜日 木曜 木 星期四 周四 礼拜四 गुरुवार गुरु बृहस्पतिवार',
    'friday fri freitag fr vendredi ven viernes vie venerdì venerdi sexta sexta-feira sex vrijdag vr fredag fre piątek piatek pt pią пятница пт 金曜日 金曜 金 星期五 周五 礼拜五 शुक्रवार शुक्र',
    'saturday sat samstag sonnabend sa samedi sam sábado sabado sáb sab sabato zaterdag za lørdag lør sobota sob суббота сб 土曜日 土曜 土 星期六 周六 礼拜六 शनिवार शनि',
    'sunday sun sonntag so dimanche dim domingo dom domenica zondag zo søndag søn niedziela niedz nd воскресенье вс 日曜日 日曜 日 星期日 星期天 周日 周天 礼拜日 礼拜天 रविवार रवि'
  ];
  var DAY_INDEX = null;
  function dayIndex() {
    if (!DAY_INDEX) {
      DAY_INDEX = {};
      for (var d = 1; d <= 7; d++) {
        var names = DAY_NAMES[d].split(' ');
        for (var i = 0; i < names.length; i++) DAY_INDEX[names[i]] = d;
      }
    }
    return DAY_INDEX;
  }
  function oneDay(tok) {
    var t = tok.toLowerCase().replace(/\.$/, '');
    if (/^[0-7]$/.test(t)) return +t === 0 ? 7 : +t;   // ISO 8601: 1 = Monday, 7 (or 0) = Sunday
    var idx = dayIndex();
    return own(idx, t) ? idx[t] : null;
  }

  /*
   * The weekdays a value names, as ISO numbers, or null when any part cannot be read.
   * "Mo", "Montag", "1", "Mo,Mi,Fr", "Mo-Fr", "Fr-Mo" (wraps the weekend), or a date, whose weekday
   * it is in the screen's zone.
   */
  function parseDays(v, tz) {
    if (typeof v === 'number') v = String(v);
    if (typeof v !== 'string') return null;
    var s = trim(v);
    if (!s || s.length > 120) return null;
    var asDate = parseMoment(s, tz);
    if (asDate && asDate.ms !== undefined) return [parts(asDate.ms, tz).dow];
    var toks = s.replace(/\s*[-–—~]\s*/g, '-').split(/[\s,;\/+&]+/);
    var seen = {}, out = [];
    function add(d) { if (!seen[d]) { seen[d] = 1; out.push(d); } }
    for (var i = 0; i < toks.length; i++) {
      var tok = toks[i];
      if (!tok) continue;
      var whole = oneDay(tok);
      if (whole) { add(whole); continue; }
      // A range, split at the hyphen whose two sides both name a day ("segunda-feira-sexta-feira").
      var done = false;
      for (var j = tok.indexOf('-'); j > 0 && !done; j = tok.indexOf('-', j + 1)) {
        var a = oneDay(tok.slice(0, j)), b = oneDay(tok.slice(j + 1));
        if (a && b) {
          for (var k = 0, d = a; k < 7; k++) { add(d); if (d === b) break; d = d === 7 ? 1 : d + 1; }
          done = true;
        }
      }
      if (!done) return null;
    }
    out.sort(function (x, y) { return x - y; });
    return out.length ? out : null;
  }

  /* ============ evaluate ============ */

  function lookup(values, tag) {
    var k = tagKey(tag);
    if (!k || !values || !own(values, k)) return undefined;
    var v = values[k];
    return v !== null && typeof v === 'object' ? undefined : v;
  }

  function testValue(c, values, zone) {
    var a = lookup(values, c.field);
    if (a === undefined || a === null) return null;
    if (c.op === 'filled') return trim(a) !== '';
    if (c.op === 'empty') return trim(a) === '';
    var b = c.other ? lookup(values, c.other) : (c.value === undefined ? '' : c.value);
    if (b === undefined || b === null) return null;
    var cmp = null;
    var na = num(a), nb = num(b);
    if (na !== null && nb !== null) cmp = na < nb ? -1 : (na > nb ? 1 : 0);
    else {
      var ma = parseMoment(a, zone), mb = parseMoment(b, zone);
      if (ma && mb && (ma.ms === undefined) === (mb.ms === undefined)) {
        var x = ma.ms !== undefined ? ma.ms : ma.mod, y = mb.ms !== undefined ? mb.ms : mb.mod;
        cmp = x < y ? -1 : (x > y ? 1 : 0);
      }
    }
    // Text is compared trimmed and without regard to case: "Frei" in a sheet is "frei" in the editor.
    if (c.op === 'eq' || c.op === 'neq') {
      var same = cmp !== null ? cmp === 0 : trim(a).toLowerCase() === trim(b).toLowerCase();
      return c.op === 'eq' ? same : !same;
    }
    if (cmp === null) return null;
    if (c.op === 'gt') return cmp > 0;
    if (c.op === 'gte') return cmp >= 0;
    if (c.op === 'lt') return cmp < 0;
    if (c.op === 'lte') return cmp <= 0;
    return null;
  }

  function point(p, values, zone) {
    if (!p) return null;
    if (p.field) return parseMoment(lookup(values, p.field), zone);
    if (p.time) { var m = HM_RE.exec(p.time); return m ? { mod: (+m[1]) * 60 + (+m[2]) } : null; }
    if (p.at) { var n = Date.parse(p.at); return isFinite(n) ? { ms: n } : null; }
    return null;
  }
  // A time of day as today's instant in the zone, for mixing it with a full date and time.
  function todayAt(mod, P, zone) {
    var whole = Math.floor(mod);
    return wallToMs(P.y, P.mo, P.d, Math.floor(whole / 60), whole % 60, Math.round((mod - whole) * 60), zone);
  }
  function wrapMod(m) { return ((m % 1440) + 1440) % 1440; }

  function testTime(c, values, now, P, zone) {
    var f = point(c.from, values, zone);
    if (!f) return null;
    var fOff = c.from_offset || 0;
    var nowMod = P.h * 60 + P.mi + P.s / 60;
    if (c.op === 'between') {
      var t = point(c.to, values, zone);
      if (!t) return null;
      var tOff = c.to_offset || 0;
      if (f.mod !== undefined && t.mod !== undefined) {
        // Two times of day: a daily window, which may cross midnight (22:00 to 02:00).
        var a = wrapMod(f.mod + fOff), b = wrapMod(t.mod + tOff);
        if (a === b) return false;
        return a < b ? (nowMod >= a && nowMod < b) : (nowMod >= a || nowMod < b);
      }
      var from = (f.ms !== undefined ? f.ms : todayAt(f.mod, P, zone)) + fOff * 60000;
      var to = (t.ms !== undefined ? t.ms : todayAt(t.mod, P, zone)) + tOff * 60000;
      return now >= from && now < to;
    }
    var after;
    if (f.mod !== undefined) after = nowMod >= f.mod + fOff;
    else after = now >= f.ms + fOff * 60000;
    return c.op === 'before' ? !after : after;
  }

  /** true / false, or null when a value is missing or unreadable. Never throws. */
  function test(c, values, now, tz) {
    try {
      if (!c) return true;
      var zone = c.tz || tz || '';
      var P = parts(now, zone);
      if (c.days && c.days.length && !inList(c.days, P.dow)) return false;
      if (c.kind === 'days') return true;
      if (c.kind === 'value') return testValue(c, values, zone);
      if (c.kind === 'time') return testTime(c, values, now, P, zone);
      if (c.kind === 'weekday') {
        var v = lookup(values, c.field);
        if (v === undefined || v === null) return null;
        var list = parseDays(v, zone);
        if (!list) return null;
        var has = inList(list, P.dow);
        return c.op === 'not_in' ? !has : has;
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  /** Whether the element shows: the test, with `missing` deciding when it cannot be answered. */
  function evaluate(c, values, now, tz) {
    var r = test(c, values, now, tz);
    return r === null ? (c && c.missing === 'show') : r;
  }

  return {
    normalize: normalize,
    refs: refs,
    tagKey: tagKey,
    evaluate: evaluate,
    test: test,
    parseMoment: parseMoment,
    parseDays: parseDays,
    parts: parts,
    wallToMs: wallToMs,
    DAY_NAMES: DAY_NAMES
  };
});
