'use strict';

/*
 * The calendar widget (widget_type 'calendar', #1002): today and the next few days from one or more
 * calendars, plus countdowns to what is coming up ("Pizza night, in 3 days"). Made for a wall or a
 * kitchen screen.
 *
 * ⚠️ IT FETCHES NOTHING. Each calendar is an iCal DATA SOURCE of the widget's own workspace
 * (lib/data-sources/ical-resolver.js), named by slug in `config.sources`. That source already does
 * the dangerous and the tedious parts: the fetch goes through lib/ssrf-guard.js (public addresses
 * only, DNS pinned, every redirect re-checked) with a size cap and a timeout, RRULE series are
 * expanded with a bounded window, the result is cached in data_sources.cached_data and refreshed on
 * the source's interval by the poller, and a failed fetch keeps the last good copy. The private
 * calendar address stays in the data source's config; it never reaches this page, a player, or the
 * widget's own config.
 *
 * ⚠️ THE EVENTS ARE BAKED INTO THE PAGE, LIKE A MENU BOARD'S ITEMS. The config holds
 * `"slug":"<slug>"`, which is the whole-source binding lib/data-sources/service.js looks for: a sync
 * that changed the calendar's events (SHOWN_KEY_RE; not the source's status and next-event fields,
 * which move at every event start) moves this widget's revision and the screens fetch the new page. So a
 * rev-pinned page (cached for a year) is always the data as of that revision, and the page needs no
 * network at all: a screen that loses its connection keeps showing the last calendar it had
 * (lib/widget-offline.js lets players hold it). What changes with the clock (which day is today,
 * what has finished, how many days to go) is worked out ON THE SCREEN, every minute.
 *
 * TIME ZONE. The screen's effective zone by default (lib/widget-location.js, `timezone_source`
 * 'screen'), or a fixed zone. The page does no zone arithmetic of its own: the server sends the
 * zone's UTC-offset table for the next 400 days (lib/tz-table.js), so DST is right even on player
 * engines whose Intl has no time-zone data. With no zone at all, the screen's own clock decides.
 *
 * ⚠️ EVERY EVENT FIELD IS SOMEBODY ELSE'S TEXT (anyone who can send an invitation to that calendar).
 * It reaches the page only as JSON inside <script type="application/json"> with < > & escaped, and
 * goes on screen through textContent. Calendar colours are rebuilt from the parsed hex number
 * (lib/safe-color.js) and checked again on the screen before they touch a style. The page runs in
 * the same opaque-origin sandbox as the alert card (CSP below), with no connect-src.
 *
 * ES5 on purpose: widget pages also run on old player WebViews (Tizen, webOS, legacy player).
 */

const { hexColor } = require('./safe-color');
const { FIX_HOUR_CYCLE_JS } = require('./hour-cycle');

const MAX_SOURCES = 8;
const MAX_EVENTS_PER_SOURCE = 200;   // the iCal source's own ceiling (ical-resolver MAX_EVENTS_CEILING)
const MAX_KEYWORDS = 20;
const DAY_MS = 86400000;
const TZ_TABLE_MS = 400 * DAY_MS;
const PALETTE = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#14b8a6', '#ec4899', '#64748b'];
const SLUG_RE = /^[a-z0-9_-]{1,64}$/i;
const LOCALE_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;
const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})/;

// The page: scripts and styles inline, nothing else, opaque origin wherever it is opened.
const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox allow-scripts";

// Words on the screen. English for now; dates and times use the widget's locale (Intl).
const STRINGS = Object.freeze({
  today: 'Today',
  tomorrow: 'Tomorrow',
  allDay: 'All day',
  nothing: 'Nothing planned',
  more: '+%d more',
  until: 'until %s',
  days: 'days',
  day: 'day',
  comingUp: 'Coming up',
  noCalendar: 'No calendar chosen',
  weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
});

const THEMES = Object.freeze({
  dark: { bg: '#0f172a', fg: '#f8fafc', muted: '#94a3b8', card: 'rgba(255,255,255,0.07)', now: 'rgba(250,204,21,0.18)', rule: 'rgba(255,255,255,0.14)' },
  light: { bg: '#f8fafc', fg: '#0f172a', muted: '#475569', card: 'rgba(15,23,42,0.06)', now: 'rgba(234,179,8,0.22)', rule: 'rgba(15,23,42,0.14)' },
});

// Control characters out (a title is one line of text), then capped.
const text = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const intIn = (v, lo, hi, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};

/** Countdown keywords: "birthday, holiday; trip" -> ['birthday', 'holiday', 'trip']. */
function keywordList(v) {
  const raw = Array.isArray(v) ? v.join(',') : String(v == null ? '' : v);
  const out = [];
  for (const part of raw.split(/[,;\n]/)) {
    const k = text(part, 40).toLowerCase();
    if (k && !out.includes(k)) out.push(k);
    if (out.length >= MAX_KEYWORDS) break;
  }
  return out;
}

/**
 * The widget's settings, cleaned. Stored like this (routes/widgets.js) and applied again at render,
 * so a config written straight to the database cannot reach the page uncleaned either.
 */
function normalizeConfig(config) {
  const c = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
  const sources = [];
  const seen = new Set();
  for (const s of Array.isArray(c.sources) ? c.sources : []) {
    if (sources.length >= MAX_SOURCES) break;
    if (!s || typeof s !== 'object') continue;
    const slug = typeof s.slug === 'string' ? s.slug.trim().toLowerCase() : '';
    if (!SLUG_RE.test(slug) || seen.has(slug)) continue;
    seen.add(slug);
    sources.push({
      slug,
      name: text(s.name, 60),
      color: hexColor(s.color, PALETTE[sources.length % PALETTE.length], [3, 6]),
      countdown: s.countdown === true,
    });
  }
  const tz = typeof c.timezone === 'string' ? c.timezone.trim().slice(0, 64) : '';
  return {
    sources,
    days: intIn(c.days, 1, 7, 3),
    countdown_keywords: keywordList(c.countdown_keywords).join(', '),
    countdown_max: intIn(c.countdown_max, 0, 6, 3),
    countdown_days: intIn(c.countdown_days, 1, 366, 366),
    hour_cycle: c.hour_cycle === '12' || c.hour_cycle === '24' ? c.hour_cycle : 'auto',
    locale: typeof c.locale === 'string' && LOCALE_RE.test(c.locale.trim()) ? c.locale.trim() : '',
    theme: c.theme === 'light' ? 'light' : 'dark',
    title: text(c.title, 60),
    show_location: c.show_location !== false,
    timezone_source: c.timezone_source === 'fixed' ? 'fixed' : 'screen',
    timezone: tz,
  };
}

/** Days since 1970-01-01 of an all-day ISO key ('2027-01-05T00:00:00.000Z'), or null. */
function isoDay(v) {
  const m = ISO_DAY_RE.exec(typeof v === 'string' ? v : '');
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Date.UTC rolls 2027-02-31 into March; a key that does not round-trip is not a date.
  const d = new Date(ms);
  if (!Number.isFinite(ms) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return null;
  return Math.floor(ms / DAY_MS);
}

/*
 * The keys of a source that collectEvents reads. A sync that changed none of them (the iCal source's
 * status, is_busy, current_* and next_* move at every event start) leaves the widget's revision
 * alone (lib/data-sources/service.js showsChange), so screens do not reload for nothing.
 */
const SHOWN_KEY_RE = /^event_(?:count|\d+_(?:title|all_day|start_iso|end_iso|location))$/;

/**
 * The events of every chosen calendar, from the cached data of the widget's OWN workspace
 * (`resolveData(slug, key)`, routes/widgets.js dataResolverFor). Compact on purpose, it is sent in
 * the page: t title, l location, a all-day, s/e start/end (ms for timed events; for all-day ones the
 * day number, end exclusive as in DTEND), c calendar index, k counts down.
 */
function collectEvents(cfg, resolveData) {
  const out = [];
  if (typeof resolveData !== 'function') return out;
  const keywords = keywordList(cfg.countdown_keywords);
  cfg.sources.forEach((src, ci) => {
    const read = (key) => { try { return resolveData(src.slug, key); } catch (_) { return null; } };
    const count = intIn(read('event_count'), 0, MAX_EVENTS_PER_SOURCE, 0);
    for (let i = 0; i < count; i++) {
      const title = text(read(`event_${i}_title`), 200);
      const allDay = String(read(`event_${i}_all_day`)) === 'true';
      let s; let e;
      if (allDay) {
        s = isoDay(read(`event_${i}_start_iso`));
        e = isoDay(read(`event_${i}_end_iso`));
        if (s === null) continue;
        if (e === null || e <= s) e = s + 1;
        if (e - s > 366) e = s + 366;
      } else {
        s = Date.parse(String(read(`event_${i}_start_iso`) || ''));
        e = Date.parse(String(read(`event_${i}_end_iso`) || ''));
        if (!Number.isFinite(s)) continue;
        if (!Number.isFinite(e) || e < s) e = s;
        if (e - s > 366 * DAY_MS) e = s + 366 * DAY_MS;
      }
      const lower = title.toLowerCase();
      const k = src.countdown || keywords.some((w) => lower.includes(w));
      out.push({ t: title, l: cfg.show_location ? text(read(`event_${i}_location`), 120) : '', a: allDay ? 1 : 0, s, e, c: ci, k: k ? 1 : 0 });
    }
  });
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * Run ON THE SCREEN (inlined with toString()) and tested directly in Node: test/calendar-widget.test.js.
 * ES5 only.
 * ---------------------------------------------------------------------------------------------- */

/* The zone's UTC offset in minutes at instant ms, from the server's table; no table: the screen's own. */
function calOffset(spans, ms) {
  if (!spans || !spans.length) return -new Date(ms).getTimezoneOffset();
  var o = spans[0].offset_min;
  for (var i = 1; i < spans.length && ms >= spans[i].from_ms; i++) o = spans[i].offset_min;
  return o;
}

/* The local calendar day (days since 1970-01-01) that instant ms falls on. */
function calDay(spans, ms) {
  return Math.floor((ms + calOffset(spans, ms) * 60000) / 86400000);
}

/*
 * What the screen shows at `now`: one column per day from today, each with the events on that day
 * (finished ones left out), and the countdowns.
 *
 * A countdown is the NEXT occurrence of a countdown event (one per title, so a weekly "Pizza night"
 * shows once), not yet over, starting today or within `horizon` days. Sorted soonest first.
 */
function calPlan(evs, now, spans, days, cdMax, horizon) {
  var today = calDay(spans, now);
  var last = today + days - 1;
  var cols = [];
  var d;
  for (d = 0; d < days; d++) cols.push({ day: today + d, items: [] });
  var cands = [];
  for (var i = 0; i < evs.length; i++) {
    var e = evs[i];
    var sd, ed, over;
    if (e.a) {
      sd = e.s; ed = e.e - 1; if (ed < sd) ed = sd;
      over = ed < today;
    } else {
      sd = calDay(spans, e.s);
      // An event ending at midnight exactly ends on the day before.
      ed = calDay(spans, e.e > e.s ? e.e - 1 : e.s);
      over = e.e > e.s ? e.e <= now : e.s < now;
    }
    if (over) continue;
    for (d = Math.max(sd, today); d <= Math.min(ed, last); d++) {
      cols[d - today].items.push({ ev: e, first: d === sd, last: d === ed });
    }
    if (e.k && sd >= today && sd - today <= horizon) cands.push({ ev: e, days: sd - today });
  }
  var order = function (x, y) {
    if (x.a !== y.a) return y.a - x.a;          // all-day first
    var xs = x.a ? x.s * 86400000 : x.s, ys = y.a ? y.s * 86400000 : y.s;
    if (xs !== ys) return xs - ys;
    return x.t < y.t ? -1 : x.t > y.t ? 1 : 0;
  };
  for (d = 0; d < cols.length; d++) cols[d].items.sort(function (p, q) { return order(p.ev, q.ev); });
  cands.sort(function (p, q) { return p.days !== q.days ? p.days - q.days : order(p.ev, q.ev); });
  var cds = [], seen = {};
  for (i = 0; i < cands.length && cds.length < cdMax; i++) {
    var key = '~' + String(cands[i].ev.t).toLowerCase();
    if (seen[key]) continue;
    seen[key] = 1;
    cds.push(cands[i]);
  }
  return { today: today, cols: cols, cds: cds };
}

const jsonForScript = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
  .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function validZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return null;
  try { return new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone; } catch (_) { return null; }
}

/**
 * The page. `config` is the widget's config after lib/widget-location.js applied the screen's zone;
 * `resolveData` reads the widget's own workspace's cached data sources.
 */
function renderCalendarWidget(config, { resolveData, now = Date.now() } = {}) {
  const cfg = normalizeConfig(config);
  const zone = validZone(cfg.timezone);
  /*
   * Anchored to the day, not the hour: the table is then built once per zone per day and cached
   * (lib/tz-table.js), and the page still has 399 days ahead. Nothing to draw, no table: the page
   * then only shows the date, which the screen's own clock gives.
   */
  const tz = zone && cfg.sources.length ? require('./tz-table').tzTable(zone, Math.floor(now / DAY_MS) * DAY_MS, TZ_TABLE_MS).spans : null;
  const data = {
    cal: cfg.sources.map((s) => ({ n: s.name || s.slug, c: s.color })),
    ev: collectEvents(cfg, resolveData),
    tz,
    days: cfg.days,
    cdMax: cfg.countdown_max,
    horizon: cfg.countdown_days,
    hc: cfg.hour_cycle,
    loc: cfg.locale || null,
    title: cfg.title,
    str: STRINGS,
  };
  const th = THEMES[cfg.theme];
  // security-ok(server-html-interp): th is one of the fixed THEMES constants, the function text is this file's own code and FIX_HOUR_CYCLE_JS lib/hour-cycle.js's; all data goes through jsonForScript
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
* { margin:0; padding:0; box-sizing:border-box; }
html { font-size:2.3vmin; }
html, body { width:100%; height:100%; overflow:hidden; }
body { background:${th.bg}; color:${th.fg}; font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; line-height:1.25; }
#root { display:flex; flex-direction:column; height:100%; padding:2.4vmin 3vmin; }
.hd { display:flex; align-items:baseline; justify-content:space-between; flex:none; margin-bottom:1.6vmin; }
.ti { font-size:2.2rem; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; margin-right:1rem; }
.dt { font-size:1.4rem; color:${th.muted}; white-space:nowrap; }
.lg { display:flex; flex-wrap:wrap; flex:none; margin-bottom:1.2vmin; font-size:0.95rem; color:${th.muted}; }
.lg span { margin-right:1.4rem; white-space:nowrap; }
.lg i { display:inline-block; width:0.8rem; height:0.8rem; border-radius:50%; margin-right:0.4rem; vertical-align:middle; }
.main { flex:1; display:flex; flex-direction:row; min-height:0; }
.days { flex:1; display:flex; flex-direction:row; min-width:0; min-height:0; }
.day { flex:1; display:flex; flex-direction:column; min-width:0; min-height:0; margin-right:1.6vmin; }
.dh { flex:none; display:flex; align-items:baseline; justify-content:space-between; border-bottom:2px solid ${th.rule}; padding-bottom:0.5vmin; margin-bottom:1vmin; }
.dn { font-size:1.5rem; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.dd { font-size:1rem; color:${th.muted}; white-space:nowrap; margin-left:0.6rem; }
.list { flex:1; min-height:0; overflow:hidden; }
.ev { display:flex; background:${th.card}; border-left:0.45rem solid ${th.muted}; border-radius:0.4rem; padding:0.55rem 0.7rem; margin-bottom:0.6rem; }
.ev.now { background:${th.now}; }
.tm { flex:none; width:5.6rem; font-size:1.05rem; color:${th.muted}; padding-top:0.1rem; }
.tx { flex:1; min-width:0; }
.tt { font-size:1.25rem; font-weight:600; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; word-wrap:break-word; }
.lo { font-size:0.95rem; color:${th.muted}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.none, .more { font-size:1.05rem; color:${th.muted}; padding:0.3rem 0.2rem; }
.cds { flex:none; width:27%; display:flex; flex-direction:column; min-height:0; margin-left:0.4vmin; }
.cdh { flex:none; font-size:1.5rem; font-weight:700; border-bottom:2px solid ${th.rule}; padding-bottom:0.5vmin; margin-bottom:1vmin; }
.cdl { flex:1; min-height:0; overflow:hidden; display:flex; flex-direction:column; }
.cd { background:${th.card}; border-left:0.45rem solid ${th.muted}; border-radius:0.4rem; padding:0.7rem 0.9rem; margin-bottom:0.8rem; }
.num { font-size:2.8rem; font-weight:800; line-height:1.05; }
.num small { font-size:1.1rem; font-weight:600; margin-left:0.4rem; color:${th.muted}; }
.ct { font-size:1.25rem; font-weight:600; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; word-wrap:break-word; }
.cdd { font-size:0.95rem; color:${th.muted}; }
.msg { margin:auto; font-size:1.6rem; color:${th.muted}; }
@media (orientation: portrait) {
  html { font-size:1.5vmax; }
  .hd { display:block; }
  .ti { margin-right:0; }
  .main { flex-direction:column; }
  .days { flex-direction:column; }
  .day { margin-right:0; margin-bottom:1.2vmin; }
  .day:first-child { flex:2; }
  .cds { width:auto; flex:none; margin-left:0; }
  .cdl { flex-direction:row; }
  .cd { flex:1; min-width:0; margin-right:0.8rem; }
}
</style></head><body>
<div id="root"></div>
<script type="application/json" id="cal-data">${jsonForScript(data)}</script>
<script>
${FIX_HOUR_CYCLE_JS}
${calOffset.toString()}
${calDay.toString()}
${calPlan.toString()}
(function () {
  var cfg;
  try { cfg = JSON.parse(document.getElementById('cal-data').textContent); } catch (e) { return; }
  var S = cfg.str, root = document.getElementById('root'), loc = cfg.loc || undefined;
  var COLOR = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i;
  function el(tag, cls, txt) { var n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = String(txt); return n; }
  function colourOf(i) { var c = cfg.cal[i] && cfg.cal[i].c; return typeof c === 'string' && COLOR.test(c) ? c : ''; }
  /* A Date whose UTC fields are the wall clock in the widget's zone. */
  function wall(ms) { return new Date(ms + calOffset(cfg.tz, ms) * 60000); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(ms) {
    var d = wall(ms);
    try {
      var o = { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' };
      if (cfg.hc === '12') o.hour12 = true; else if (cfg.hc === '24') o.hour12 = false;
      return d.toLocaleTimeString(loc, fixHourCycle(loc, o));
    } catch (e) {
      var h = d.getUTCHours();
      if (cfg.hc === '12') return (h % 12 || 12) + ':' + pad(d.getUTCMinutes()) + (h < 12 ? ' AM' : ' PM');
      return pad(h) + ':' + pad(d.getUTCMinutes());
    }
  }
  function weekday(day) {
    var d = new Date(day * 86400000);
    try { return d.toLocaleDateString(loc, { weekday: 'long', timeZone: 'UTC' }); } catch (e) { return S.weekdays[d.getUTCDay()]; }
  }
  function dayMonth(day) {
    var d = new Date(day * 86400000);
    try { return d.toLocaleDateString(loc, { day: 'numeric', month: 'long', timeZone: 'UTC' }); } catch (e) { return S.months[d.getUTCMonth()] + ' ' + d.getUTCDate(); }
  }
  function fullDate(day) {
    var d = new Date(day * 86400000);
    try { return d.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); } catch (e) { return weekday(day) + ', ' + dayMonth(day) + ' ' + d.getUTCFullYear(); }
  }
  function dayName(day, today) { return day === today ? S.today : day === today + 1 ? S.tomorrow : weekday(day); }
  function timeCell(it) {
    var e = it.ev;
    if (e.a) return S.allDay;
    if (it.first) return fmtTime(e.s);
    if (it.last) return S.until.replace('%s', fmtTime(e.e));
    return S.allDay;
  }
  /* Drop events from the bottom of a list until it fits, and say how many are not shown. */
  function fit(list) {
    var hidden = 0, more = null;
    while (list.scrollHeight > list.clientHeight + 1) {
      var evs = list.getElementsByClassName('ev');
      if (!evs.length) break;
      list.removeChild(evs[evs.length - 1]);
      hidden++;
      if (!more) { more = el('div', 'more'); list.appendChild(more); }
      more.textContent = S.more.replace('%d', hidden);
    }
  }
  function draw() {
    var now = new Date().getTime();
    var plan = calPlan(cfg.ev, now, cfg.tz, cfg.days, cfg.cdMax, cfg.horizon);
    while (root.firstChild) root.removeChild(root.firstChild);
    if (!cfg.cal.length) { root.appendChild(el('div', 'msg', S.noCalendar)); return; }
    var hd = el('div', 'hd');
    hd.appendChild(el('div', 'ti', cfg.title || S.today));
    hd.appendChild(el('div', 'dt', fullDate(plan.today)));
    root.appendChild(hd);
    if (cfg.cal.length > 1) {
      var lg = el('div', 'lg');
      for (var c = 0; c < cfg.cal.length; c++) {
        var sp = el('span'), dot = el('i'), col = colourOf(c);
        if (col) dot.style.backgroundColor = col;
        sp.appendChild(dot); sp.appendChild(document.createTextNode(cfg.cal[c].n));
        lg.appendChild(sp);
      }
      root.appendChild(lg);
    }
    var main = el('div', 'main'), daysBox = el('div', 'days'), lists = [];
    for (var i = 0; i < plan.cols.length; i++) {
      var colm = plan.cols[i], dayEl = el('div', 'day'), dh = el('div', 'dh');
      dh.appendChild(el('div', 'dn', dayName(colm.day, plan.today)));
      dh.appendChild(el('div', 'dd', dayMonth(colm.day)));
      dayEl.appendChild(dh);
      var list = el('div', 'list');
      if (!colm.items.length) list.appendChild(el('div', 'none', S.nothing));
      for (var j = 0; j < colm.items.length; j++) {
        var it = colm.items[j], ev = el('div', 'ev'), cc = colourOf(it.ev.c);
        if (cc) ev.style.borderLeftColor = cc;
        if (!it.ev.a && it.ev.s <= now && now < it.ev.e) ev.className = 'ev now';
        ev.appendChild(el('div', 'tm', timeCell(it)));
        var tx = el('div', 'tx');
        tx.appendChild(el('div', 'tt', it.ev.t));
        if (it.ev.l) tx.appendChild(el('div', 'lo', it.ev.l));
        ev.appendChild(tx);
        list.appendChild(ev);
      }
      dayEl.appendChild(list); lists.push(list);
      daysBox.appendChild(dayEl);
    }
    main.appendChild(daysBox);
    if (plan.cds.length) {
      var cds = el('div', 'cds'), cdl = el('div', 'cdl');
      cds.appendChild(el('div', 'cdh', S.comingUp));
      for (var k = 0; k < plan.cds.length; k++) {
        var cd = plan.cds[k], box = el('div', 'cd'), kc = colourOf(cd.ev.c), num = el('div', 'num');
        if (kc) box.style.borderLeftColor = kc;
        if (cd.days === 0) num.textContent = S.today;
        else if (cd.days === 1) num.textContent = S.tomorrow;
        else { num.textContent = String(cd.days); num.appendChild(el('small', '', S.days)); }
        box.appendChild(num);
        box.appendChild(el('div', 'ct', cd.ev.t));
        var sd = cd.ev.a ? cd.ev.s : calDay(cfg.tz, cd.ev.s);
        box.appendChild(el('div', 'cdd', weekday(sd) + ', ' + dayMonth(sd) + (cd.ev.a ? '' : ', ' + fmtTime(cd.ev.s))));
        cdl.appendChild(box);
      }
      cds.appendChild(cdl);
      main.appendChild(cds);
    }
    root.appendChild(main);
    for (var f = 0; f < lists.length; f++) fit(lists[f]);
  }
  var lastKey = '';
  function tick() {
    var key = Math.floor(new Date().getTime() / 60000);
    if (key !== lastKey) { lastKey = key; try { draw(); } catch (e) { /* keep what is on screen */ } }
  }
  tick();
  setInterval(tick, 15000);
  window.addEventListener('resize', function () { lastKey = ''; tick(); });
})();
</script></body></html>`;
}

module.exports = {
  CSP,
  SHOWN_KEY_RE,
  STRINGS,
  PALETTE,
  MAX_SOURCES,
  normalizeConfig,
  collectEvents,
  keywordList,
  isoDay,
  renderCalendarWidget,
  calOffset,
  calDay,
  calPlan,
};
