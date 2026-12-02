/*
 * The calendar widget's settings in the widget editor (server: lib/calendar-widget.js, #1002).
 *
 * Each calendar is an iCal data source of this workspace: pick which ones to show, a colour each,
 * and whether every event of that calendar counts down. A calendar can be added here by its address
 * (it becomes an iCal data source, fetched and refreshed by the server, never by the screen), or on
 * the Data sources page. Then the days to show, countdown words, time format, look and time zone.
 *
 * Built with DOM nodes: data source names and anything else from the server are set as text,
 * never as HTML.
 */
import { t } from '../i18n.js';
import { h } from '../lib/curbside-dom.js';

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const PALETTE = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#14b8a6', '#ec4899', '#64748b'];
const MAX_SOURCES = 8;
const clampInt = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

/** The rows the calendar list shows: every iCal source, plus a chosen one that no longer exists. */
export function calendarRows(sources, config = {}) {
  const chosen = Array.isArray(config.sources) ? config.sources.filter((s) => s && typeof s.slug === 'string') : [];
  const bySlug = new Map(chosen.map((s, i) => [s.slug.toLowerCase(), { ...s, order: i }]));
  const rows = [];
  for (const ds of (Array.isArray(sources) ? sources : []).filter((d) => d && d.type === 'ical' && d.slug)) {
    const slug = String(ds.slug).toLowerCase();
    const c = bySlug.get(slug);
    rows.push({ slug, name: String(ds.name || slug), on: !!c, color: c && HEX.test(c.color || '') ? c.color : null, countdown: !!(c && c.countdown === true), order: c ? c.order : 1000 + rows.length, missing: false });
    bySlug.delete(slug);
  }
  for (const c of bySlug.values()) rows.push({ slug: c.slug.toLowerCase(), name: c.name || c.slug, on: true, color: HEX.test(c.color || '') ? c.color : null, countdown: c.countdown === true, order: c.order, missing: true });
  rows.sort((a, b) => a.order - b.order);
  rows.forEach((r, i) => { if (!r.color) r.color = PALETTE[i % PALETTE.length]; });
  return rows;
}

function zones() {
  try { return Intl.supportedValuesOf('timeZone') || []; } catch (_) { return []; }
}

export async function mountCalendarEditor(box, config = {}, { get, post }) {
  if (!box) return;
  const c = config || {};
  const hint = (key) => h('div', { style: 'font-size:12px;color:var(--text-muted);margin-top:4px', text: t(key) });
  const list = h('div', { attrs: { id: 'wCalList' }, style: 'display:flex;flex-direction:column;gap:6px' }, h('div', { style: 'font-size:13px;color:var(--text-muted)', text: t('calendar.widget.loading') }));
  const err = h('div', { style: 'font-size:12px;color:var(--danger, #ef4444);margin-top:4px' });

  let rows = calendarRows([], c);
  // readCalendarConfig reads the rows through this, set first: a save before (or despite) the rest
  // of the form keeps the chosen calendars instead of sending none.
  box.calendarRows = () => rows;
  const drawRows = () => {
    list.textContent = '';
    if (!rows.length) { list.appendChild(h('div', { style: 'font-size:13px;color:var(--text-muted)', text: t('calendar.widget.none') })); return; }
    rows.forEach((r) => {
      const on = h('input', { attrs: { type: 'checkbox', checked: r.on }, dataset: { calSlug: r.slug, calField: 'on' } });
      const colour = h('input', { attrs: { type: 'color', value: r.color, title: t('calendar.widget.colour') }, dataset: { calSlug: r.slug, calField: 'color' } });
      const cd = h('input', { attrs: { type: 'checkbox', checked: r.countdown }, dataset: { calSlug: r.slug, calField: 'countdown' } });
      on.addEventListener('change', () => { r.on = on.checked; });
      colour.addEventListener('input', () => { r.color = colour.value; });
      cd.addEventListener('change', () => { r.countdown = cd.checked; });
      list.appendChild(h('div', { style: 'display:flex;align-items:center;gap:10px;flex-wrap:wrap' },
        h('label', { style: 'display:flex;align-items:center;gap:6px;min-width:180px' }, on, h('span', { text: r.missing ? t('calendar.widget.missing', { name: r.name }) : r.name })),
        colour,
        h('label', { style: 'display:flex;align-items:center;gap:6px;font-size:13px' }, cd, t('calendar.widget.countdown_all'))));
    });
  };

  const load = async (selectSlug) => {
    try {
      const sources = await get('/data-sources');
      const prev = new Map(rows.map((r) => [r.slug, r]));
      rows = calendarRows(sources, { sources: rows.filter((r) => r.on).map((r) => ({ slug: r.slug, color: r.color, countdown: r.countdown, name: r.missing ? r.name : undefined })) });
      for (const r of rows) {
        const p = prev.get(r.slug);
        if (p && !p.on) { r.color = p.color; r.countdown = p.countdown; }
        if (selectSlug && r.slug === selectSlug) r.on = true;
      }
      drawRows();
    } catch (e) {
      list.textContent = '';
      list.appendChild(h('div', { style: 'font-size:13px', text: e.message }));
    }
  };

  // Add a calendar by its address: an iCal data source, so the server fetches it (SSRF-guarded, cached).
  const addName = h('input', { className: 'input', attrs: { type: 'text', maxlength: 60, placeholder: t('calendar.widget.add_name_ph') } });
  const addUrl = h('input', { className: 'input', attrs: { type: 'url', placeholder: 'https://… .ics / webcal://…' } });
  const addCd = h('input', { attrs: { type: 'checkbox' } });
  const addBtn = h('button', { className: 'btn btn-secondary btn-sm', attrs: { type: 'button' }, text: t('calendar.widget.add') });
  addBtn.addEventListener('click', async () => {
    err.textContent = '';
    const name = addName.value.trim();
    const url = addUrl.value.trim();
    if (!name || !url) { err.textContent = t('calendar.widget.add_missing'); return; }
    addBtn.disabled = true;
    try {
      // A year ahead for a countdown calendar (birthdays, holidays), two months for an everyday one.
      const created = await post('/data-sources', { name, type: 'ical', config: { url, lookahead_days: addCd.checked ? 365 : 60, max_events: 200, interval_min: 15 } });
      addName.value = ''; addUrl.value = '';
      const slug = String(created && created.slug || '').toLowerCase();
      await load(slug);
      const r = rows.find((x) => x.slug === slug);
      if (r && addCd.checked) { r.countdown = true; drawRows(); }
      addCd.checked = false;
    } catch (e) {
      err.textContent = e.message;
    } finally {
      addBtn.disabled = false;
    }
  });

  const num = (id, v, lo, hi) => h('input', { className: 'input', attrs: { type: 'number', id, min: lo, max: hi, value: v }, style: 'width:100px' });
  const select = (id, value, opts) => {
    const s = h('select', { className: 'input', attrs: { id }, style: 'max-width:260px' }, ...opts.map(([v, key]) => h('option', { attrs: { value: v }, text: t(key) })));
    s.value = opts.some(([v]) => v === value) ? value : opts[0][0];
    return s;
  };
  const tzSource = select('wCalTzSource', c.timezone_source === 'fixed' ? 'fixed' : 'screen', [['screen', 'calendar.widget.tz_screen'], ['fixed', 'calendar.widget.tz_fixed']]);
  const all = zones();
  const tzValue = typeof c.timezone === 'string' ? c.timezone : '';
  const tz = all.length
    ? h('select', { className: 'input', attrs: { id: 'wCalTz' }, style: 'max-width:260px' },
      h('option', { attrs: { value: '' }, text: t('calendar.widget.tz_pick') }),
      ...[...new Set([tzValue, ...all].filter(Boolean))].sort().map((z) => h('option', { attrs: { value: z }, text: z })))
    : h('input', { className: 'input', attrs: { type: 'text', id: 'wCalTz', placeholder: 'Europe/London' } });
  tz.value = tzValue;
  const tzBox = h('div', { style: 'margin-top:6px' }, tz, hint('calendar.widget.tz_hint'));
  const syncTz = () => { tzBox.style.display = tzSource.value === 'fixed' ? '' : 'none'; };
  tzSource.addEventListener('change', syncTz);
  syncTz();

  box.textContent = '';
  box.append(
    h('div', { className: 'form-group' }, h('label', { text: t('calendar.widget.calendars') }), list, hint('calendar.widget.calendars_hint')),
    h('details', { className: 'form-group' },
      h('summary', { style: 'cursor:pointer', text: t('calendar.widget.add_title') }),
      h('div', { style: 'display:flex;flex-direction:column;gap:6px;margin-top:6px' },
        addName, addUrl,
        h('label', { style: 'display:flex;align-items:center;gap:6px;font-size:13px' }, addCd, t('calendar.widget.add_countdown')),
        h('div', {}, addBtn), err, hint('calendar.widget.add_hint'))),
    h('div', { className: 'form-group' }, h('label', { text: t('calendar.widget.title') }),
      h('input', { className: 'input', attrs: { type: 'text', id: 'wCalTitle', maxlength: 60, value: typeof c.title === 'string' ? c.title : '', placeholder: t('calendar.widget.title_ph') } })),
    h('div', { className: 'form-group' }, h('label', { text: t('calendar.widget.days') }), num('wCalDays', clampInt(c.days, 1, 7, 3), 1, 7)),
    h('div', { className: 'form-group' }, h('label', { text: t('calendar.widget.keywords') }),
      h('input', { className: 'input', attrs: { type: 'text', id: 'wCalKeywords', maxlength: 300, value: typeof c.countdown_keywords === 'string' ? c.countdown_keywords : '', placeholder: t('calendar.widget.keywords_ph') } }),
      hint('calendar.widget.keywords_hint')),
    h('div', { className: 'form-group', style: 'display:flex;gap:16px;flex-wrap:wrap' },
      h('label', { style: 'font-size:13px' }, t('calendar.widget.countdown_max'), h('br'), num('wCalCdMax', clampInt(c.countdown_max, 0, 6, 3), 0, 6)),
      h('label', { style: 'font-size:13px' }, t('calendar.widget.countdown_days'), h('br'), num('wCalCdDays', clampInt(c.countdown_days, 1, 366, 366), 1, 366))),
    h('div', { className: 'form-group' }, h('label', { text: t('calendar.widget.hour_cycle') }),
      select('wCalHour', c.hour_cycle === '12' || c.hour_cycle === '24' ? c.hour_cycle : 'auto', [['auto', 'calendar.widget.hour_auto'], ['12', 'calendar.widget.hour_12'], ['24', 'calendar.widget.hour_24']])),
    h('div', { className: 'form-group' }, h('label', { text: t('calendar.widget.locale') }),
      h('input', { className: 'input', attrs: { type: 'text', id: 'wCalLocale', maxlength: 20, value: typeof c.locale === 'string' ? c.locale : '', placeholder: 'en-GB' }, style: 'max-width:160px' }),
      hint('calendar.widget.locale_hint')),
    h('div', { className: 'form-group' }, h('label', { text: t('calendar.widget.theme') }),
      select('wCalTheme', c.theme === 'light' ? 'light' : 'dark', [['dark', 'calendar.widget.theme_dark'], ['light', 'calendar.widget.theme_light']])),
    h('div', { className: 'form-group' },
      h('label', { style: 'display:flex;align-items:center;gap:8px' }, h('input', { attrs: { type: 'checkbox', id: 'wCalLoc', checked: c.show_location !== false } }), t('calendar.widget.show_location'))),
    h('div', { className: 'form-group' }, h('label', { text: t('calendar.widget.timezone') }), tzSource, tzBox),
  );
  drawRows();
  await load();
}

export function readCalendarConfig(box) {
  const v = (id) => document.getElementById(id);
  const rows = box && typeof box.calendarRows === 'function' ? box.calendarRows() : [];
  return {
    sources: rows.filter((r) => r.on).slice(0, MAX_SOURCES).map((r) => {
      const s = { slug: r.slug, color: HEX.test(r.color || '') ? r.color : PALETTE[0], countdown: r.countdown === true };
      if (r.missing) s.name = r.name;
      return s;
    }),
    title: (v('wCalTitle')?.value || '').trim().slice(0, 60),
    days: clampInt(v('wCalDays')?.value, 1, 7, 3),
    countdown_keywords: (v('wCalKeywords')?.value || '').trim().slice(0, 300),
    countdown_max: clampInt(v('wCalCdMax')?.value, 0, 6, 3),
    countdown_days: clampInt(v('wCalCdDays')?.value, 1, 366, 366),
    hour_cycle: v('wCalHour')?.value || 'auto',
    locale: (v('wCalLocale')?.value || '').trim(),
    theme: v('wCalTheme')?.value === 'light' ? 'light' : 'dark',
    show_location: !!v('wCalLoc')?.checked,
    timezone_source: v('wCalTzSource')?.value === 'fixed' ? 'fixed' : 'screen',
    timezone: v('wCalTzSource')?.value === 'fixed' ? (v('wCalTz')?.value || '') : '',
  };
}
