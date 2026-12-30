'use strict';

/**
 * iCal (.ics) Data Source Resolver for ScreenTinker.
 *
 * Ingests VCALENDAR feeds, handles RRULE recurring series, timezones,
 * and extracts standard structured fields for room signage and agenda displays.
 */

const ical = require('node-ical');
const { SsrfError, GuardedRequestError, guardedRequest } = require('../ssrf-guard');

const FETCH_TIMEOUT_MS = 10000;
const MAX_REDIRECTS = 4;
const MAX_BODY_BYTES = 2 * 1024 * 1024; // refuse calendar feeds larger than 2 MB
// Most events listed as event_N_* keys. Each event is 9 keys, so 200 events stay well inside the
// 3000-key cap a code template receives (templates/widget.js) with room for the summary keys.
const MAX_EVENTS_CEILING = 200;
// Most occurrences one recurring event may expand to in one fetch (see rulePerDayBound).
const MAX_RRULE_CANDIDATES = 10000;
/*
 * And all the recurring events of one calendar together (#1002). Expansion runs on the server's
 * event loop (about 0.1 ms an occurrence when this was written, ~0.01 ms since dateKey keeps one
 * formatter): a 1 MB feed of 1000 daily series read a year ahead held it for 43 s. Before expanding anything, each series the filters keep is estimated over
 * its own window (see seriesPlan); over budget, only the series above a common level shrink, each
 * to about that level (budgetLevel), so a hostile series costs itself its window and nobody else's.
 * A shrunk window still holds today and tomorrow, or for a series that dense its next few
 * occurrences (MIN_KEPT_OCCURRENCES). Should the estimates still be wrong by twice the budget, every
 * series after that point gets only that minimum window.
 */
const RRULE_BUDGET = 20000;
const MIN_SCALED_WINDOW_MS = 2 * 86400000;
const MIN_KEPT_OCCURRENCES = 4;

/*
 * The per-series level that shares `budget` between series estimated at `estimates`: series at or
 * under it keep their whole window, the ones above it get about `level` occurrences each. Infinity
 * when everything fits. (Water filling: the cheapest series are served in full first.)
 */
function budgetLevel(estimates, budget = RRULE_BUDGET) {
  const sorted = estimates.filter((e) => e > 0).sort((a, b) => a - b);
  let total = 0;
  for (const e of sorted) total += e;
  if (total <= budget) return Infinity;
  let left = budget;
  for (let i = 0; i < sorted.length; i++) {
    const share = left / (sorted.length - i);
    if (sorted[i] > share) return share;
    left -= sorted[i];
  }
  return Infinity;
}

/*
 * The most occurrences a rule can produce in one day: its frequency's own (24 for HOURLY, 1440 for
 * MINUTELY, 86400 for SECONDLY, else 1) unless BYHOUR / BYMINUTE / BYSECOND lists set the count of
 * each, which they do for any frequency. An upper bound: INTERVAL and BYSETPOS only ever thin it.
 */
function rulePerDayBound(opts, freq) {
  const n = (a, b) => {
    const v = Array.isArray(a) ? a : Array.isArray(b) ? b : null;
    return v && v.length ? v.length : null;
  };
  const sub = freq === 'HOURLY' ? 2 : freq === 'MINUTELY' ? 3 : freq === 'SECONDLY' ? 4 : 1;
  const hours = n(opts.byHour, opts.byhour) || (sub >= 2 ? 24 : 1);
  const minutes = n(opts.byMinute, opts.byminute) || (sub >= 3 ? 60 : 1);
  const seconds = n(opts.bySecond, opts.bysecond) || (sub >= 4 ? 60 : 1);
  return Math.max(1, hours * minutes * seconds);
}

// A rule's FREQ as a name (older rrule builds gave a number).
const ruleFreqOf = (rrule) => {
  const FREQ_NAMES = { 4: 'HOURLY', 5: 'MINUTELY', 6: 'SECONDLY' };
  const rawFreq = rrule && (rrule.options?.freq ?? rrule.origOptions?.freq);
  return String(FREQ_NAMES[rawFreq] || rawFreq || '').toUpperCase();
};
/*
 * Roughly how many occurrences a rule produces per day: the time-of-day count above times the share
 * of days it falls on (BYDAY of a week, days of a month, days of a year), over INTERVAL. Used only to
 * share RRULE_BUDGET between the series of one calendar, so it errs high.
 */
function ruleDensity(opts, freq) {
  const n = (a, b) => (Array.isArray(a) ? a.length : Array.isArray(b) ? b.length : 0);
  const days = n(opts.byDay, opts.byweekday);
  const monthDays = n(opts.byMonthDay, opts.bymonthday);
  const months = n(opts.byMonth, opts.bymonth);
  let share = 1;
  if (freq === 'WEEKLY') share = Math.max(1, days) / 7;
  else if (freq === 'MONTHLY') share = Math.max(1, monthDays + days * 5) / 28;
  else if (freq === 'YEARLY') {
    // BYDAY alone in a YEARLY rule is every such weekday of the year, not of one month.
    const perMonth = monthDays + days * 5;
    const inYear = months ? months * Math.max(1, perMonth) : (monthDays * 12 + days * 53);
    share = Math.max(1, inYear + n(opts.byYearDay, opts.byyearday) + n(opts.byWeekNo, opts.byweekno) * 7) / 365;
  }
  const interval = Math.max(1, Number(opts.interval) || 1);
  return rulePerDayBound(opts, freq) * Math.min(1, share) / interval;
}

// STATUS:CANCELLED (RFC 5545 3.8.1.11), on an event, a series or one changed occurrence of it.
const isCancelled = (ev) => String(ev?.status || '').toUpperCase() === 'CANCELLED';

/**
 * Fetch a calendar feed over HTTPS/HTTP with the project's SSRF guard applied.
 *
 * @param {string} urlString - http(s) or webcal:// URL
 * @returns {Promise<string>} The raw calendar text
 */
async function fetchCalendar(urlString) {
  const raw = String(urlString || '').trim().replace(/^webcal:\/\//i, 'https://');
  try {
    const res = await guardedRequest(raw, {
      maxRedirects: MAX_REDIRECTS,
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: MAX_BODY_BYTES,
      responseType: 'text',
      headers: {
        'User-Agent': 'ScreenTinker-DataSource/2.0',
        'Accept': 'text/calendar, application/json, text/plain',
      },
    });
    if (res.notModified || !res.text) {
      throw new GuardedRequestError('Calendar feed responded 304', 'upstream-status', 304);
    }
    return res.text;
  } catch (err) {
    if (err instanceof SsrfError) throw err;
    if (err.code === 'timeout') throw new GuardedRequestError('Calendar feed timed out', 'timeout');
    if (err.code === 'too-many-redirects') throw new GuardedRequestError('Too many redirects fetching calendar feed', 'too-many-redirects');
    if (err.code === 'bad-redirect') throw new GuardedRequestError('Invalid redirect from calendar feed', 'bad-redirect');
    if (err.code === 'size-limit') throw new GuardedRequestError('Calendar feed exceeds size limit', 'size-limit');
    if (err.code === 'upstream-status') throw new GuardedRequestError(`Calendar feed responded ${err.statusCode}`, 'upstream-status', err.statusCode);
    throw err;
  }
}

/*
 * #i18n — room-status strings for the iCal room-booking output, one entry per language the app
 * ships. The resolver produces these as literal text bound into slides via {{ds:name.status}},
 * so localization has to happen here (server-side), keyed off the data source's `locale` setting.
 * Unknown / unset locale falls back to English. busyUntil/freeUntil take an already-formatted time.
 *
 * Latin-script status words are upper-cased to match the existing BUSY/AVAILABLE convention.
 * ⚠️ The CJK and Hindi entries (ja/zh/hi) are best-effort and worth a native-speaker check.
 */
const ROOM_STRINGS = {
  en: { intl: 'en-US', hour12: true,  busy: 'BUSY', available: 'AVAILABLE', busyUntil: (t) => `Busy until ${t}`, freeUntil: (t) => `Free until ${t}`, freeAllDay: 'Free all day', allDay: 'All day', today: 'Today', tomorrow: 'Tomorrow', busyMask: 'Busy', eventFallback: 'Event' },
  de: { intl: 'de-DE', hour12: false, busy: 'BELEGT', available: 'FREI', busyUntil: (t) => `Belegt bis ${t}`, freeUntil: (t) => `Frei bis ${t}`, freeAllDay: 'Ganztägig frei', allDay: 'Ganztägig', today: 'Heute', tomorrow: 'Morgen', busyMask: 'Belegt', eventFallback: 'Termin' },
  nl: { intl: 'nl-NL', hour12: false, busy: 'BEZET', available: 'BESCHIKBAAR', busyUntil: (t) => `Bezet tot ${t}`, freeUntil: (t) => `Vrij tot ${t}`, freeAllDay: 'De hele dag vrij', allDay: 'Hele dag', today: 'Vandaag', tomorrow: 'Morgen', busyMask: 'Bezet', eventFallback: 'Afspraak' },
  es: { intl: 'es-ES', hour12: false, busy: 'OCUPADO', available: 'DISPONIBLE', busyUntil: (t) => `Ocupado hasta las ${t}`, freeUntil: (t) => `Libre hasta las ${t}`, freeAllDay: 'Libre todo el día', allDay: 'Todo el día', today: 'Hoy', tomorrow: 'Mañana', busyMask: 'Ocupado', eventFallback: 'Evento' },
  fr: { intl: 'fr-FR', hour12: false, busy: 'OCCUPÉ', available: 'LIBRE', busyUntil: (t) => `Occupé jusqu'à ${t}`, freeUntil: (t) => `Libre jusqu'à ${t}`, freeAllDay: 'Libre toute la journée', allDay: 'Journée entière', today: "Aujourd'hui", tomorrow: 'Demain', busyMask: 'Occupé', eventFallback: 'Événement' },
  pt: { intl: 'pt-PT', hour12: false, busy: 'OCUPADO', available: 'DISPONÍVEL', busyUntil: (t) => `Ocupado até ${t}`, freeUntil: (t) => `Livre até ${t}`, freeAllDay: 'Livre o dia todo', allDay: 'Dia inteiro', today: 'Hoje', tomorrow: 'Amanhã', busyMask: 'Ocupado', eventFallback: 'Evento' },
  it: { intl: 'it-IT', hour12: false, busy: 'OCCUPATO', available: 'LIBERO', busyUntil: (t) => `Occupato fino alle ${t}`, freeUntil: (t) => `Libero fino alle ${t}`, freeAllDay: 'Libero tutto il giorno', allDay: 'Tutto il giorno', today: 'Oggi', tomorrow: 'Domani', busyMask: 'Occupato', eventFallback: 'Evento' },
  hi: { intl: 'hi-IN', hour12: false, busy: 'व्यस्त', available: 'उपलब्ध', busyUntil: (t) => `${t} तक व्यस्त`, freeUntil: (t) => `${t} तक उपलब्ध`, freeAllDay: 'पूरे दिन उपलब्ध', allDay: 'पूरा दिन', today: 'आज', tomorrow: 'कल', busyMask: 'व्यस्त', eventFallback: 'कार्यक्रम' },
  ja: { intl: 'ja-JP', hour12: false, busy: '使用中', available: '空き', busyUntil: (t) => `${t} まで使用中`, freeUntil: (t) => `${t} まで空き`, freeAllDay: '終日空き', allDay: '終日', today: '今日', tomorrow: '明日', busyMask: '使用中', eventFallback: '予定' },
  zh: { intl: 'zh-CN', hour12: false, busy: '使用中', available: '空闲', busyUntil: (t) => `使用中，至 ${t}`, freeUntil: (t) => `空闲，至 ${t}`, freeAllDay: '全天空闲', allDay: '全天', today: '今天', tomorrow: '明天', busyMask: '使用中', eventFallback: '活动' },
  // Latin digits, as in the Arabic dashboard; plain 'ar' depends on the ICU version.
  ar: { intl: 'ar-u-nu-latn', hour12: true, busy: 'مشغولة', available: 'متاحة', busyUntil: (t) => `مشغولة حتى ${t}`, freeUntil: (t) => `متاحة حتى ${t}`, freeAllDay: 'متاحة طوال اليوم', allDay: 'طوال اليوم', today: 'اليوم', tomorrow: 'غدًا', busyMask: 'مشغول', eventFallback: 'حدث' },
};

// Map a data source's `locale` (may be null, 'en-US', 'nl', etc.) to a table key. Default English.
function pickRoomLocale(raw) {
  const code = String(raw || 'en').toLowerCase().split(/[-_]/)[0];
  return ROOM_STRINGS[code] ? code : 'en';
}

/**
 * Fetch and parse an iCal feed from a URL or raw string.
 *
 * @param {object} config Configuration object:
 *   - url: string (HTTP/HTTPS/webcal URL)
 *   - ics_data: string (optional raw .ics content)
 *   - locale: string ('de', 'en', default 'de')
 *   - timezone: string (IANA timezone, default 'local')
 *   - lookahead_days: number (default 14)
 *   - max_events: number (default 10, at most MAX_EVENTS_CEILING = 200)
 *   - event_type: 'all' | 'timed' | 'allday' (default 'all')
 *   - filter_text: string (case-insensitive include keyword)
 *   - exclude_text: string (case-insensitive exclude keyword)
 *   - hide_private: boolean (mask summary as 'Busy' / 'Belegt')
 * @param {Date} [nowRef] Reference timestamp for testing (default new Date())
 * @returns {Promise<object>} Structured data dictionary for template interpolation
 */
async function resolveIcalData(config = {}, nowRef = new Date()) {
  const url = (config?.url || '').trim().replace(/^webcal:\/\//i, 'https://');
  const locale = pickRoomLocale(config?.locale);
  const L = ROOM_STRINGS[locale];
  const lookaheadDays = Math.max(1, Math.min(365, parseInt(config?.lookahead_days, 10) || 14));
  const maxEvents = Math.max(1, Math.min(MAX_EVENTS_CEILING, parseInt(config?.max_events, 10) || 10));
  const eventType = config?.event_type || 'all';
  const filterText = (config?.filter_include || config?.filter_text || '').trim();
  const excludeText = (config?.filter_exclude || config?.exclude_text || '').trim();
  const hidePrivate = !!config?.hide_private;
  // IANA timezone for display; defaults to the server's local zone when unset.
  const timezone = (config?.timezone || '').trim() || undefined;

  let parsedEvents = {};

  const inlineIcs = config?.ics_data || config?.raw_data || config?.raw_ics;
  if (inlineIcs) {
    try {
      parsedEvents = ical.sync.parseICS(inlineIcs);
    } catch (e) {
      throw new Error(`Invalid inline calendar data: ${e.message}`);
    }
  } else if (url) {
    const text = await fetchCalendar(url);
    try {
      parsedEvents = ical.sync.parseICS(text);
    } catch (e) {
      throw new Error(`Remote calendar data could not be parsed: ${e.message}`);
    }
  } else {
    throw new Error('No valid iCal URL or data provided');
  }

  const now = new Date(nowRef);
  const tzOpts = timezone ? { timeZone: timezone } : {};
  // YYYY-MM-DD in target zone. One formatter, not toLocaleDateString: that builds a new one on every
  // call (~40 us), and this runs twice for every occurrence a series expands to (#1002).
  const dayKeyFormat = new Intl.DateTimeFormat('en-CA', tzOpts);
  const dateKey = (d) => dayKeyFormat.format(d);
  const todayKey = dateKey(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowKey = dateKey(tomorrow);

  // Helper to format a calendar-day key honoring node-ical contract (d.dateOnly means local Y-M-D)
  const formatLocalDayKey = (d) => {
    if (!d || !(d instanceof Date) || isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const formatDayLabel = (key) => {
    if (key === todayKey) return L.today;
    if (key === tomorrowKey) return L.tomorrow;
    const [y, m, d] = key.split('-').map(Number);
    const noonUtc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return noonUtc.toLocaleDateString(L.intl, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  };

  const formatTime = (d) => d.toLocaleTimeString(L.intl, { hour: '2-digit', minute: '2-digit', hour12: L.hour12, ...tzOpts });

  const formatDate = (ev) => {
    if (ev.isAllDay) return formatDayLabel(ev.dayKey);
    const key = dateKey(ev.start);
    if (key === todayKey) return L.today;
    if (key === tomorrowKey) return L.tomorrow;
    return ev.start.toLocaleDateString(L.intl, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...tzOpts,
    });
  };

  const endWindow = new Date(now);
  endWindow.setDate(endWindow.getDate() + lookaheadDays);
  endWindow.setHours(23, 59, 59, 999);
  const endWindowDayKey = dateKey(endWindow);

  const flatEvents = [];

  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const SPAN_MS = { HOURLY: 60 * 86400000, MINUTELY: 2 * 86400000, SECONDLY: 2 * 3600000 };

  // Whether the event is on and the feed's filters keep it: null if not, else whether it is all-day.
  const keptEvent = (ev) => {
    if (isCancelled(ev)) return null;
    // Filter by text if configured (case-insensitive substring match; deliberately NOT a
    // regular expression so user-supplied patterns cannot cause ReDoS on adversarial input).
    const summaryLower = (ev.summary || '').toLowerCase();
    if (filterText && !summaryLower.includes(filterText.toLowerCase())) return null;
    if (excludeText && summaryLower.includes(excludeText.toLowerCase())) return null;

    // Check if event is all-day (datetype === 'date' or midnight-to-midnight whole days)
    const isAllDay = Boolean(ev.datetype === 'date' || ev.start?.dateOnly || (
      ev.start instanceof Date && ev.end instanceof Date &&
      ev.start.getHours() === 0 && ev.start.getMinutes() === 0 && ev.start.getSeconds() === 0 &&
      ev.end.getHours() === 0 && ev.end.getMinutes() === 0 && ev.end.getSeconds() === 0 &&
      (ev.end - ev.start) >= 86400000 &&
      (ev.end - ev.start) % 86400000 === 0
    ));
    if (eventType === 'timed' && isAllDay) return null;
    if (eventType === 'allday' && !isAllDay) return null;
    return { isAllDay };
  };

  /*
   * The window one series is expanded over, and how many occurrences that should produce (for
   * RRULE_BUDGET). The estimate uses the series' real window (the frequency spans and the dense cap
   * below), stops at UNTIL and never exceeds COUNT, so a series that ended years ago costs nothing.
   */
  const seriesPlan = (ev, isAllDay) => {
    const durationMs = ev.end ? (new Date(ev.end).getTime() - new Date(ev.start).getTime()) : (isAllDay ? 86400000 : 3600000);
    const freq = ruleFreqOf(ev.rrule);
    const opts = ev.rrule.options || {};
    // #1002: BYHOUR/BYMINUTE/BYSECOND lists multiply a DAILY (or YEARLY...) rule just as a high
    // frequency does: FREQ=DAILY;BYHOUR=0..23;BYMINUTE=0..59;BYSECOND=0..59 is 86400 a day, and a
    // month of it held the event loop for 24 s and took a gigabyte. The window is cut so a rule
    // can produce at most MAX_RRULE_CANDIDATES occurrences, starting from now like the frequencies above.
    const denseMs = Math.floor(MAX_RRULE_CANDIDATES / rulePerDayBound(opts, freq) * 86400000);
    const dense = !SPAN_MS[freq] && denseMs < endWindow.getTime() - startOfToday.getTime();
    const seriesStart = SPAN_MS[freq] || dense
      ? new Date(now.getTime() - durationMs)
      : new Date(Math.min(startOfToday.getTime(), now.getTime() - durationMs));
    const seriesEnd = new Date(Math.min(
      SPAN_MS[freq] ? Math.min(endWindow.getTime(), seriesStart.getTime() + SPAN_MS[freq]) : endWindow.getTime(),
      seriesStart.getTime() + denseMs,
    ));
    const until = opts.until instanceof Date ? opts.until.getTime() : NaN;
    const lastMs = Number.isFinite(until) ? Math.min(seriesEnd.getTime(), until) : seriesEnd.getTime();
    let estimate = 0;
    if (lastMs >= seriesStart.getTime()) {
      const days = (lastMs - seriesStart.getTime()) / 86400000;
      let perDay;
      try { perDay = ruleDensity(opts, freq); } catch (_) { perDay = 1; }
      estimate = Math.ceil(perDay * days) || 1;
      const count = Number(opts.count);
      if (count > 0) estimate = Math.min(estimate, count);
    }
    return { durationMs, seriesStart, seriesEnd, estimate };
  };

  // RRULE_BUDGET: every kept series is estimated before any is expanded.
  const plans = new Map();
  for (const k in parsedEvents) {
    if (!Object.prototype.hasOwnProperty.call(parsedEvents, k)) continue;
    const ev = parsedEvents[k];
    if (!ev || ev.type !== 'VEVENT' || !ev.rrule) continue;
    const kept = keptEvent(ev);
    if (!kept) continue;
    try { plans.set(k, seriesPlan(ev, kept.isAllDay)); } catch (_) { /* expanded (and reported) below */ }
  }
  const budgetPerSeries = budgetLevel([...plans.values()].map((p) => p.estimate));
  let expanded = 0;
  let budgetWarned = false;

  for (const k in parsedEvents) {
    if (!Object.prototype.hasOwnProperty.call(parsedEvents, k)) continue;
    const ev = parsedEvents[k];
    if (ev.type !== 'VEVENT') continue;

    const kept = keptEvent(ev);
    if (!kept) continue;
    const { isAllDay } = kept;
    const rawSummary = ev.summary || '';

    const summary = hidePrivate ? L.busyMask : (rawSummary || L.eventFallback);
    // Facts only the raw_events mode (lib/rooms/ics.js) reads: the room display decides free/busy
    // and privacy itself, so it needs TRANSP and CLASS rather than the display strings below.
    const rawFacts = {
      uid: ev.uid || k,
      transparent: String(ev.transparency || '').toUpperCase() === 'TRANSPARENT',
      private: /^(PRIVATE|CONFIDENTIAL)$/i.test(String(ev.class || '')),
      status: String(ev.status || '').toUpperCase(),
      organizerName: (ev.organizer && ev.organizer.params && ev.organizer.params.CN) ? String(ev.organizer.params.CN).replace(/^"|"$/g, '') : '',
    };
    const organizer = hidePrivate ? '' : (ev.organizer?.val || ev.organizer || '');
    const location = ev.location || '';
    const description = hidePrivate ? '' : (ev.description || '');

    // Collect EXDATE exclusions
    const exdateKeys = new Set();
    if (ev.exdate) {
      const exList = Array.isArray(ev.exdate) ? ev.exdate : Object.values(ev.exdate);
      for (const ex of exList) {
        const d = new Date(ex);
        if (!isNaN(d.getTime())) {
          exdateKeys.add(d.toISOString().slice(0, 10));
          exdateKeys.add(d.getTime());
          if (isAllDay) exdateKeys.add(formatLocalDayKey(d));
        }
      }
    }

    // Handle RRULE series.
    if (ev.rrule) {
      try {
        const maxRruleExpansion = Math.max(50, maxEvents * 5);
        const plan = plans.get(k) || seriesPlan(ev, isAllDay);
        const { durationMs, seriesStart } = plan;
        let seriesEnd = plan.seriesEnd;
        // Over budget (budgetLevel): only the series above the common level shrink, never below the
        // shorter of two days and MIN_KEPT_OCCURRENCES of their own.
        const span = seriesEnd.getTime() - seriesStart.getTime();
        const minSpan = Math.min(span, MIN_SCALED_WINDOW_MS, plan.estimate > 0 ? span * MIN_KEPT_OCCURRENCES / plan.estimate : span);
        if (expanded > 2 * RRULE_BUDGET) {
          if (!budgetWarned) { budgetWarned = true; console.warn('[ical-resolver] recurring events over the expansion budget; the rest are cut to their next occurrences'); }
          seriesEnd = new Date(seriesStart.getTime() + minSpan);
        } else if (plan.estimate > budgetPerSeries) {
          seriesEnd = new Date(seriesStart.getTime() + Math.max(minSpan, span * budgetPerSeries / plan.estimate));
        }
        let dates;
        try {
          dates = ev.rrule.between(seriesStart, seriesEnd, true) || [];
        } catch (capErr) {
          const narrowEnd = new Date(Math.min(seriesEnd.getTime(), now.getTime() + 86400000));
          dates = ev.rrule.between(seriesStart, narrowEnd, true) || [];
        }
        expanded += dates.length;

        const hasOverride = (d) => {
          if (!ev.recurrences) return false;
          const dt = new Date(d);
          return Boolean(ev.recurrences[dt.toISOString().slice(0, 10)] || ev.recurrences[dt.toISOString()]);
        };
        dates = dates.filter((d) => isAllDay
          ? (formatLocalDayKey(new Date(d.getTime() + durationMs)) > todayKey)
          : (hasOverride(d) || (new Date(d).getTime() + durationMs) >= now.getTime()));
        if (dates.length > maxRruleExpansion) dates = dates.slice(0, maxRruleExpansion);

        for (const date of dates) {
          let occStart = new Date(date);
          let occEnd = new Date(occStart.getTime() + durationMs);
          const dateKeyIso = occStart.toISOString().slice(0, 10);
          const dayKey = isAllDay ? formatLocalDayKey(occStart) : dateKey(occStart);
          const endDayKey = isAllDay ? formatLocalDayKey(occEnd) : dateKey(occEnd);

          if (exdateKeys.has(dateKeyIso) || exdateKeys.has(occStart.getTime()) || (isAllDay && exdateKeys.has(dayKey))) continue;

          // One cancelled occurrence. node-ical files a change with a time under its instant and also
          // under its date, where it can belong to another occurrence: only the instant counts. A pure
          // date has just the date key. (isAllDay also covers midnight-to-midnight times, so not that.)
          if (isCancelled(ev.recurrences?.[ev.start?.dateOnly ? dayKey : occStart.toISOString()])) continue;

          let occSummary = summary;
          let occLocation = location;
          let occDescription = description;
          const rec = ev.recurrences && (ev.recurrences[occStart.toISOString()] || ev.recurrences[dateKeyIso]);
          if (rec && !isCancelled(rec)) {
            if (rec.summary && !hidePrivate) occSummary = rec.summary;
            if (rec.location) occLocation = rec.location;
            if (rec.description && !hidePrivate) occDescription = rec.description;
            if (rec.start) occStart = new Date(rec.start);
            if (rec.end) occEnd = new Date(rec.end);
            else if (rec.start) occEnd = new Date(occStart.getTime() + durationMs);
          }

          const occIsPast = isAllDay ? (endDayKey <= todayKey) : (occEnd < now);
          if (occIsPast) continue;

          flatEvents.push({
            summary: occSummary,
            start: occStart,
            end: occEnd,
            isAllDay,
            dayKey,
            endDayKey,
            organizer,
            location: occLocation,
            description: occDescription,
            ...rawFacts,
            uid: `${rawFacts.uid}@${occStart.toISOString()}`,
          });
        }
      } catch (e) {
        console.warn(`[ical-resolver] Failed to expand RRULE for "${ev.summary}": ${e.message}`);
      }
    } else if (ev.start) {
      const evStart = new Date(ev.start);
      const evEnd = ev.end ? new Date(ev.end) : new Date(evStart.getTime() + (isAllDay ? 86400000 : 3600000));
      const dayKey = isAllDay ? formatLocalDayKey(evStart) : dateKey(evStart);
      const endDayKey = isAllDay ? formatLocalDayKey(evEnd) : dateKey(evEnd);

      const isPast = isAllDay ? (endDayKey <= todayKey) : (evEnd < now);
      const isWithinWindow = isAllDay ? (dayKey <= endWindowDayKey) : (evStart <= endWindow);

      if (!isPast && isWithinWindow) {
        flatEvents.push({
          summary,
          start: evStart,
          end: evEnd,
          isAllDay,
          dayKey,
          endDayKey,
          organizer,
          location,
          description,
          ...rawFacts,
        });
      }
    }
  }

  // Sort events chronologically
  flatEvents.sort((a, b) => a.start.getTime() - b.start.getTime());

  // The expanded occurrences themselves, for callers that compute their own view (room displays).
  if (config && config.raw_events) return flatEvents;

  // Truncate to max events
  const selectedEvents = flatEvents.slice(0, maxEvents);

  // Determine current active event (timed event with DTSTART <= now < DTEND)
  const currentEvent = flatEvents.find(e => !e.isAllDay && e.start <= now && e.end > now) || null;

  // Determine next upcoming event (DTSTART > now for timed, dayKey > todayKey for all-day)
  const nextEvent = flatEvents.find(e => e.isAllDay ? e.dayKey > todayKey : e.start > now) || null;

  const isBusy = !!currentEvent;
  const statusDe = isBusy ? ROOM_STRINGS.de.busy : ROOM_STRINGS.de.available;
  const statusEn = isBusy ? ROOM_STRINGS.en.busy : ROOM_STRINGS.en.available;
  const status = isBusy ? L.busy : L.available;

  let statusDetail = '';
  if (isBusy) {
    statusDetail = L.busyUntil(formatTime(currentEvent.end));
  } else if (nextEvent) {
    const nextIsToday = nextEvent.isAllDay
      ? (nextEvent.dayKey <= todayKey && nextEvent.endDayKey > todayKey)
      : (dateKey(nextEvent.start) === todayKey);
    if (nextIsToday && !nextEvent.isAllDay) {
      statusDetail = L.freeUntil(formatTime(nextEvent.start));
    } else {
      statusDetail = L.freeAllDay;
    }
  } else {
    statusDetail = L.freeAllDay;
  }

  /*
   * Machine-readable times for code templates, which do their own formatting (the _date/_time
   * strings above are display text in the source's locale and zone, and stay exactly as they were).
   * Timed events: the real instants, UTC ISO 8601. All-day events: midnight UTC of the calendar
   * dates the existing allDay logic already settled on (dayKey/endDayKey, end EXCLUSIVE as in
   * DTEND), so the date part never shifts with the server's or the screen's zone — read the first
   * ten characters, do not convert it to local time.
   */
  const startIso = (ev) => (ev.isAllDay ? `${ev.dayKey}T00:00:00.000Z` : ev.start.toISOString());
  const endIso = (ev) => (ev.isAllDay ? `${ev.endDayKey}T00:00:00.000Z` : ev.end.toISOString());

  // Build root dictionary payload
  const payload = {
    status,
    status_de: statusDe,
    status_en: statusEn,
    status_detail: statusDetail,
    is_busy: isBusy,

    current_title: currentEvent ? currentEvent.summary : '',
    current_summary: currentEvent ? currentEvent.summary : '',
    current_event_summary: currentEvent ? currentEvent.summary : '',
    current_time: currentEvent ? `${formatTime(currentEvent.start)} – ${formatTime(currentEvent.end)}` : '',
    current_organizer: currentEvent ? currentEvent.organizer : '',
    current_location: currentEvent ? currentEvent.location : '',
    current_event_location: currentEvent ? currentEvent.location : '',
    current_event_description: currentEvent ? currentEvent.description : '',

    next_title: nextEvent ? nextEvent.summary : '',
    next_summary: nextEvent ? nextEvent.summary : '',
    next_event_summary: nextEvent ? nextEvent.summary : '',
    next_time: nextEvent ? (nextEvent.isAllDay ? formatDate(nextEvent) : `${formatDate(nextEvent)}, ${formatTime(nextEvent.start)}`) : '',
    next_event_time: nextEvent ? (nextEvent.isAllDay ? formatDate(nextEvent) : `${formatDate(nextEvent)}, ${formatTime(nextEvent.start)}`) : '',
    next_date: nextEvent ? formatDate(nextEvent) : '',
    next_organizer: nextEvent ? nextEvent.organizer : '',

    current_start_iso: currentEvent ? startIso(currentEvent) : '',
    current_end_iso: currentEvent ? endIso(currentEvent) : '',
    current_all_day: currentEvent ? String(currentEvent.isAllDay) : '',
    next_start_iso: nextEvent ? startIso(nextEvent) : '',
    next_end_iso: nextEvent ? endIso(nextEvent) : '',
    next_all_day: nextEvent ? String(nextEvent.isAllDay) : '',

    total_upcoming_count: selectedEvents.length,
    event_count: selectedEvents.length,
    events_today_count: flatEvents.filter(e => e.isAllDay ? (e.dayKey <= todayKey && e.endDayKey > todayKey) : (dateKey(e.start) === todayKey)).length,
  };

  // Populate indexed items (event_0_title, event_1_title, ...)
  selectedEvents.forEach((ev, idx) => {
    payload[`event_${idx}_title`] = ev.summary;
    payload[`event_${idx}_summary`] = ev.summary;
    payload[`event_${idx}_date`] = ev.isAllDay ? formatDate(ev) : `${formatDate(ev)}, ${formatTime(ev.start)}`;
    payload[`event_${idx}_time`] = ev.isAllDay ? L.allDay : `${formatTime(ev.start)} – ${formatTime(ev.end)}`;
    payload[`event_${idx}_location`] = ev.location || '';
    payload[`event_${idx}_organizer`] = ev.organizer || '';
    payload[`event_${idx}_start_iso`] = startIso(ev);
    payload[`event_${idx}_end_iso`] = endIso(ev);
    payload[`event_${idx}_all_day`] = ev.isAllDay ? 'true' : 'false';
  });

  // Multi-line formatted agenda text
  payload.agenda_text = selectedEvents
    .map(ev => `${ev.isAllDay ? formatDate(ev) : formatTime(ev.start)}: ${ev.summary}`)
    .join('\n');

  return payload;
}

module.exports = {
  resolveIcalData,
  MAX_EVENTS_CEILING,
};
