/*
 * The slide editor's "Condition" tab: show an element only when a data field, a time or a weekday
 * says so. The condition is stored on the element as `visible_when`; its meaning, and the one
 * evaluator every screen runs, are in server/lib/slide-visibility.js (served to the dashboard at
 * /player/slide-visibility.js, so this preview decides exactly as a screen does).
 *
 * Times: a time of day and the weekday boxes are wall clock on each screen, in its own zone; a fixed
 * date and time is entered in the author's zone and stored as UTC. The preview zone here only
 * changes the preview, never the slide.
 */
import { esc } from '../utils.js';
import { t, getLanguage } from '../i18n.js';

let visPromise = null;
let statusTimer = null;   // the open panel's once-a-second verdict; one at a time

/** The screens' evaluator, loaded once. Resolves to window.STSlideVis, or null if it cannot load. */
export function loadSlideVis() {
  if (window.STSlideVis) return Promise.resolve(window.STSlideVis);
  if (!visPromise) {
    visPromise = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = '/player/slide-visibility.js';
      s.onload = () => resolve(window.STSlideVis || null);
      s.onerror = () => { visPromise = null; resolve(null); };
      document.head.appendChild(s);
    });
  }
  return visPromise;
}

const vis = () => window.STSlideVis || null;

export function browserZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) { return ''; }
}

/* The zone the preview evaluates in. Editor state only: never saved into the slide. */
let previewZone = '';
const zoneOf = () => previewZone || browserZone();

/** The raw values a condition reads, keyed like the screen keeps them ('slug.key'). */
function valuesFor(cond, rawValue) {
  const V = vis(); const out = {};
  if (!V || !cond) return out;
  for (const tag of V.refs(cond)) {
    const k = V.tagKey(tag);
    if (!k) continue;
    const v = rawValue(tag);
    out[k] = v === undefined || (v !== null && typeof v === 'object') ? null : v;
  }
  return out;
}

/**
 * Whether the element shows right now, for the canvas: null when it has no (complete) condition,
 * else { shown, known } where `known` is false when a value is missing or unreadable.
 */
export function previewVisibility(e, rawValue, now = Date.now()) {
  const V = vis();
  if (!V || !e || !e.visible_when) return null;
  const c = V.normalize(e.visible_when);
  if (!c) return null;
  const values = valuesFor(c, rawValue);
  const r = V.test(c, values, now, zoneOf());
  return { shown: r === null ? c.missing === 'show' : r, known: r !== null };
}

/** True when the element carries a condition that would be saved. */
export function hasCondition(e) {
  const V = vis();
  return !!(e && e.visible_when && (V ? V.normalize(e.visible_when) : true));
}

/* Monday-first short weekday names in the dashboard's language (2024-01-01 was a Monday). */
function weekdayLabels() {
  let fmt = null;
  try { fmt = new Intl.DateTimeFormat(getLanguage(), { weekday: 'short', timeZone: 'UTC' }); } catch (_) { fmt = null; }
  const out = [];
  for (let d = 1; d <= 7; d++) out.push(fmt ? fmt.format(new Date(Date.UTC(2024, 0, d))) : String(d));
  return out;
}

/* A stored ISO instant as a datetime-local value in the AUTHOR's zone, and back. */
function isoToLocalInput(iso) {
  const n = Date.parse(iso || '');
  if (!Number.isFinite(n)) return '';
  return new Date(n - new Date(n).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function localInputToIso(v) {
  const n = new Date(v).getTime();   // a datetime-local value without offset is read as local time
  return Number.isFinite(n) ? new Date(n).toISOString() : '';
}

function formatInstant(ms, zone) {
  try {
    return new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'medium', timeStyle: 'short', ...(zone ? { timeZone: zone } : {}) }).format(new Date(ms));
  } catch (_) { return new Date(ms).toISOString(); }
}
function formatNow(zone) {
  try {
    return new Intl.DateTimeFormat(getLanguage(), { weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', ...(zone ? { timeZone: zone } : {}) }).format(new Date());
  } catch (_) { return new Date().toLocaleTimeString(); }
}

const ROW = 'style="grid-template-columns:92px 1fr"';
const row = (label, inner, forId = '') =>
  `<div class="sl-row" ${ROW}><label${forId ? ` for="${forId}"` : ''}>${esc(label)}</label>${inner}</div>`;
const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;

/* A fresh condition of a kind, prefilled so it is complete (and saved) straight away. */
function starter(kind, firstTag) {
  switch (kind) {
    case 'value': return firstTag ? { kind, field: firstTag, op: 'filled', missing: 'hide' } : { kind, op: 'filled', missing: 'hide' };
    case 'time': return { kind, op: 'between', from: { time: '08:00' }, from_offset: 0, to: { time: '17:00' }, to_offset: 0, missing: 'hide' };
    case 'weekday': return firstTag ? { kind, field: firstTag, op: 'in', missing: 'hide' } : { kind, op: 'in', missing: 'hide' };
    case 'days': return { kind, days: [1, 2, 3, 4, 5], missing: 'hide' };
    default: return null;
  }
}

/*
 * The point editor of a time condition ("From", "Until", or the one point of before/after):
 * a time of day, a field, or a fixed date and time, plus an offset in minutes.
 */
function pointHtml(prefix, label, p, offset, ctx) {
  const type = p && p.field !== undefined ? 'field' : (p && p.at !== undefined ? 'at' : 'time');
  const input = type === 'field'
    ? `<select class="input" id="${prefix}Field"><option value="">${esc(t('slides.ds_image.pick_field'))}</option>${ctx.dsOptions((p && p.field) || '')}</select>`
    : type === 'at'
      ? `<input class="input" type="datetime-local" id="${prefix}At" value="${esc(isoToLocalInput(p && p.at))}">`
      : `<input class="input" type="time" id="${prefix}Time" value="${esc((p && p.time) || '')}">`;
  return `<div class="sl-group"><p class="sl-legend">${esc(label)}</p>`
    + row(t('slides.when.point_type'), `<select class="input" id="${prefix}Type">${
      opt('time', t('slides.when.point_time'), type)}${opt('field', t('slides.when.point_field'), type)}${opt('at', t('slides.when.point_at'), type)}</select>`, `${prefix}Type`)
    + row(type === 'field' ? t('slides.when.field') : (type === 'at' ? t('slides.when.point_at_short') : t('slides.when.point_time_short')), input)
    + row(t('slides.when.offset'), `<input class="input sl-num" type="number" id="${prefix}Off" step="1" min="-10080" max="10080" value="${Number(offset) || 0}">`, `${prefix}Off`)
    + `</div>`;
}

/*
 * Draw the tab for element `e`.
 *   ctx.dsOptions(selected)  the <optgroup>s of every data source field, as '{{ds:…}}' tags
 *   ctx.firstDsTag()         a field to start with, or null when there is no data source
 *   ctx.rawValue(tag)        a field's current value, as the editor knows it
 *   ctx.changed(rebuild)     the condition changed; rebuild = the panel's rows change too
 */
export function renderWhenPanel(host, e, ctx) {
  if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
  const V = vis();
  if (!V) {
    host.innerHTML = `<p class="sl-note">${esc(t('slides.when.loading'))}</p>`;
    loadSlideVis().then((ok) => { if (ok) ctx.changed(true); });
    return;
  }
  const c = (e.visible_when && typeof e.visible_when === 'object') ? e.visible_when : null;
  const kind = c && typeof c.kind === 'string' ? c.kind : '';
  const set = (next, rebuild) => {
    if (next) e.visible_when = next; else delete e.visible_when;
    ctx.changed(rebuild);
  };

  let html = `<div class="sl-group"><p class="sl-legend">${esc(t('slides.when.legend'))}</p>`
    + row(t('slides.when.kind'), `<select class="input" id="wKind">${
      opt('', t('slides.when.kind_always'), kind)}${opt('value', t('slides.when.kind_value'), kind)}${
      opt('time', t('slides.when.kind_time'), kind)}${opt('weekday', t('slides.when.kind_weekday'), kind)}${
      opt('days', t('slides.when.kind_days'), kind)}</select>`, 'wKind');

  if ((kind === 'value' || kind === 'weekday' || (kind === 'time' && c && ((c.from && c.from.field !== undefined) || (c.to && c.to.field !== undefined))))
    && !ctx.firstDsTag()) {
    html += `<p class="sl-note">${esc(t('slides.when.no_source'))}</p>`;
  }

  if (kind === 'value') {
    const op = c.op || 'filled';
    html += row(t('slides.when.field'), `<select class="input" id="wField"><option value="">${esc(t('slides.ds_image.pick_field'))}</option>${ctx.dsOptions(c.field || '')}</select>`, 'wField')
      + row(t('slides.when.op'), `<select class="input" id="wOp">${['filled', 'empty', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte']
        .map((o) => opt(o, t(`slides.when.op_${o}`), op)).join('')}</select>`, 'wOp');
    if (op !== 'filled' && op !== 'empty') {
      const cmp = c.other !== undefined ? 'field' : 'value';
      html += row(t('slides.when.compare'), `<select class="input" id="wCmp">${opt('value', t('slides.when.compare_value'), cmp)}${opt('field', t('slides.when.compare_field'), cmp)}</select>`, 'wCmp')
        + (cmp === 'field'
          ? row(t('slides.when.other'), `<select class="input" id="wOther"><option value="">${esc(t('slides.ds_image.pick_field'))}</option>${ctx.dsOptions(c.other || '')}</select>`, 'wOther')
          : row(t('slides.when.value'), `<input class="input" id="wValue" maxlength="200" value="${esc(c.value == null ? '' : String(c.value))}">`, 'wValue'));
      html += `<p class="sl-note">${esc(t('slides.when.compare_note'))}</p>`;
    }
  } else if (kind === 'time') {
    const op = c.op || 'after';
    html += row(t('slides.when.op'), `<select class="input" id="wOp">${['after', 'before', 'between']
      .map((o) => opt(o, t(`slides.when.op_${o}`), op)).join('')}</select>`, 'wOp');
  } else if (kind === 'weekday') {
    html += row(t('slides.when.field'), `<select class="input" id="wField"><option value="">${esc(t('slides.ds_image.pick_field'))}</option>${ctx.dsOptions(c.field || '')}</select>`, 'wField')
      + row(t('slides.when.op'), `<select class="input" id="wOp">${opt('in', t('slides.when.weekday_in'), c.op || 'in')}${opt('not_in', t('slides.when.weekday_not_in'), c.op || 'in')}</select>`, 'wOp')
      + `<p class="sl-note">${esc(t('slides.when.weekday_note'))}</p>`;
  }
  html += `</div>`;

  if (kind === 'time') {
    const op = c.op || 'after';
    html += pointHtml('wFrom', op === 'between' ? t('slides.when.from') : t('slides.when.point'), c.from, c.from_offset, ctx);
    if (op === 'between') html += pointHtml('wTo', t('slides.when.to'), c.to, c.to_offset, ctx);
    html += `<p class="sl-note">${esc(t('slides.when.offset_note'))} ${esc(t('slides.when.date_note'))}</p>`;
  }

  if (kind) {
    const days = Array.isArray(c.days) ? c.days.map(Number) : [];
    html += `<div class="sl-group"><p class="sl-legend">${esc(kind === 'days' ? t('slides.when.days_kind') : t('slides.when.days'))}</p>
      <div style="display:flex;flex-wrap:wrap;gap:4px 10px" id="wDays">${weekdayLabels().map((lbl, i) =>
        `<label style="display:flex;align-items:center;gap:4px;font-size:12px;cursor:pointer"><input type="checkbox" data-day="${i + 1}" style="margin:0"${
          days.includes(i + 1) ? ' checked' : ''}> ${esc(lbl)}</label>`).join('')}</div></div>`;
    html += `<div class="sl-group">`
      + row(t('slides.when.missing'), `<select class="input" id="wMissing">${opt('hide', t('slides.when.missing_hide'), c.missing === 'show' ? 'show' : 'hide')}${
        opt('show', t('slides.when.missing_show'), c.missing === 'show' ? 'show' : 'hide')}</select>`, 'wMissing')
      + row(t('slides.when.tz'), `<input class="input" id="wTz" maxlength="64" placeholder="${esc(t('slides.when.tz_screen'))}" value="${esc(c.tz || '')}">`, 'wTz')
      + `<p class="sl-note">${esc(t('slides.when.zone_note'))}</p></div>`;

    html += `<div class="sl-group"><p class="sl-legend">${esc(t('slides.when.preview'))}</p>`
      + row(t('slides.when.preview_tz'), `<input class="input" id="wPrevTz" maxlength="64" placeholder="${esc(browserZone())}" value="${esc(previewZone)}">`, 'wPrevTz')
      + `<p class="sl-note" id="wStatus" aria-live="polite"></p><div id="wValues"></div></div>`;
  }
  // security-ok(dom-html-sink): every value in html is esc()'d where it is built above (labels via t(), stored strings, field options from the caller's escaped dsFieldOptions)
  host.innerHTML = html;

  /* ---------- wiring ---------- */
  const q = (id) => host.querySelector(`#${id}`);
  const cur = () => ({ ...(e.visible_when || {}) });
  q('wKind').onchange = (ev) => set(starter(ev.target.value, ctx.firstDsTag()), true);
  if (!kind) return;

  const bindSel = (id, key, rebuild = false) => {
    const el = q(id); if (!el) return;
    el.onchange = (ev) => { const n = cur(); if (ev.target.value) n[key] = ev.target.value; else delete n[key]; set(n, rebuild); };
  };
  bindSel('wField', 'field');
  bindSel('wOther', 'other');
  if (q('wOp')) {
    q('wOp').onchange = (ev) => {
      const n = cur(); n.op = ev.target.value;
      if (n.kind === 'time' && n.op === 'between' && !n.to) { n.to = { time: '17:00' }; n.to_offset = 0; }
      if (n.kind === 'time' && n.op !== 'between') { delete n.to; delete n.to_offset; }
      if (n.kind === 'value' && (n.op === 'filled' || n.op === 'empty')) { delete n.value; delete n.other; }
      else if (n.kind === 'value' && n.other === undefined && n.value === undefined) n.value = '';
      set(n, true);
    };
  }
  if (q('wCmp')) {
    q('wCmp').onchange = (ev) => {
      const n = cur();
      if (ev.target.value === 'field') { delete n.value; n.other = ctx.firstDsTag() || ''; } else { delete n.other; n.value = ''; }
      set(n, true);
    };
  }
  if (q('wValue')) q('wValue').oninput = (ev) => { const n = cur(); n.value = ev.target.value; set(n, false); paintStatus(); };

  for (const prefix of ['wFrom', 'wTo']) {
    const key = prefix === 'wFrom' ? 'from' : 'to';
    if (!q(`${prefix}Type`)) continue;
    q(`${prefix}Type`).onchange = (ev) => {
      const n = cur(); const tp = ev.target.value;
      n[key] = tp === 'field' ? { field: ctx.firstDsTag() || '' } : tp === 'at' ? { at: new Date(Math.ceil(Date.now() / 3600000) * 3600000).toISOString() } : { time: key === 'from' ? '08:00' : '17:00' };
      set(n, true);
    };
    if (q(`${prefix}Field`)) q(`${prefix}Field`).onchange = (ev) => { const n = cur(); n[key] = { field: ev.target.value }; set(n, false); paintStatus(); };
    if (q(`${prefix}Time`)) q(`${prefix}Time`).onchange = (ev) => { const n = cur(); n[key] = { time: ev.target.value }; set(n, false); paintStatus(); };
    if (q(`${prefix}At`)) q(`${prefix}At`).onchange = (ev) => { const n = cur(); n[key] = { at: localInputToIso(ev.target.value) }; set(n, false); paintStatus(); };
    q(`${prefix}Off`).onchange = (ev) => {
      const n = cur(); const v = Math.round(Number(ev.target.value));
      n[`${key}_offset`] = Number.isFinite(v) ? Math.max(-10080, Math.min(10080, v)) : 0;
      set(n, false); paintStatus();
    };
  }
  host.querySelectorAll('#wDays [data-day]').forEach((box) => {
    box.onchange = () => {
      const n = cur();
      const days = [...host.querySelectorAll('#wDays [data-day]')].filter((b) => b.checked).map((b) => Number(b.dataset.day));
      if (days.length) n.days = days; else delete n.days;
      set(n, false); paintStatus();
    };
  });
  q('wMissing').onchange = (ev) => { const n = cur(); n.missing = ev.target.value; set(n, false); paintStatus(); };
  q('wTz').onchange = (ev) => { const n = cur(); const v = ev.target.value.trim(); if (v) n.tz = v; else delete n.tz; set(n, false); paintStatus(); };
  q('wPrevTz').onchange = (ev) => { previewZone = ev.target.value.trim(); ctx.changed(false); paintStatus(); };

  /* ---------- the preview: verdict now, and how each field is read ---------- */
  function paintStatus() {
    const status = q('wStatus'); const box = q('wValues');
    if (!status || !host.isConnected) return;
    const V2 = vis(); const n = V2 && V2.normalize(e.visible_when);
    if (!n) { status.textContent = t('slides.when.incomplete'); box.innerHTML = ''; return; }
    const zone = n.tz || zoneOf();
    const values = valuesFor(n, ctx.rawValue);
    const r = V2.test(n, values, Date.now(), zoneOf());
    const time = formatNow(zone);
    status.textContent = r === null
      ? t(n.missing === 'show' ? 'slides.when.now_missing_shown' : 'slides.when.now_missing_hidden', { time, zone: zone || '?' })
      : t(r ? 'slides.when.now_shown' : 'slides.when.now_hidden', { time, zone: zone || '?' });
    status.style.color = (r === null ? n.missing === 'show' : r) ? 'var(--success, #16a34a)' : 'var(--text-muted)';
    const lines = V2.refs(n).map((tag) => {
      const m = /^\{\{ds:([^.]+)\.(.+)\}\}$/.exec(tag);
      const name = m ? `${m[1]}.${m[2]}` : tag;
      const raw = values[V2.tagKey(tag)];
      if (raw === null || raw === undefined) return t('slides.when.value_none', { field: name });
      const shown = String(raw).slice(0, 60);
      if (n.kind === 'weekday' && tag === n.field) {
        const d = V2.parseDays(raw, zone);
        const labels = weekdayLabels();
        return d ? t('slides.when.value_read', { field: name, value: shown, read: d.map((x) => labels[x - 1]).join(', ') })
          : t('slides.when.value_unreadable_days', { field: name, value: shown });
      }
      if (n.kind === 'time') {
        const mo = V2.parseMoment(raw, zone);
        if (!mo) return t('slides.when.value_unreadable', { field: name, value: shown });
        const read = mo.ms !== undefined ? formatInstant(mo.ms, zone)
          : `${String(Math.floor(mo.mod / 60)).padStart(2, '0')}:${String(Math.floor(mo.mod % 60)).padStart(2, '0')}`;
        return t('slides.when.value_read', { field: name, value: shown, read });
      }
      return t('slides.when.value_plain', { field: name, value: shown });
    });
    box.innerHTML = lines.map((l) => `<p class="sl-note" style="margin:0 0 3px">${esc(l)}</p>`).join('');
  }
  paintStatus();
  // The verdict follows the clock while the tab is open; the timer ends with the panel.
  const status = q('wStatus');
  statusTimer = setInterval(() => {
    if (!status.isConnected) { clearInterval(statusTimer); statusTimer = null; } else paintStatus();
  }, 1000);
}
