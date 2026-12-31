import { api, assertLocalCallAllowed } from '../api.js';
import { showToast } from '../components/toast.js';
import { setPreviewSrc } from '../components/frame-asset-bridge.js';
import { t, tn } from '../i18n.js';
import { openHistoryModal } from '../components/history-modal.js';
import { renderApprovalBar } from '../components/approval-actions.js';
import { backgroundField, readBackground } from '../components/background-field.js';

/*
 * Real IANA zones for the clock widget's picker (#316). Intl.supportedValuesOf is the browser's own
 * list; where it is missing (older WebViews), use a free-text field and let the server validate the
 * IANA name on save. That preserves the old workflow without the silent UTC fallback.
 */
function dashboardTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (_) { return 'UTC'; }
}

function supportedTimezones() {
  try { return Intl.supportedValuesOf('timeZone') || []; } catch (_) { return []; }
}

function timezoneField(selected) {
  const zones = supportedTimezones();
  if (!zones.length) {
    return `<input type="text" id="wTimezone" class="input" value="${escAttr(selected)}" placeholder="Europe/London">`;
  }
  const all = [...new Set([selected, dashboardTimezone(), 'UTC', ...zones].filter(Boolean))].sort();
  return `<select id="wTimezone" class="input" style="background:var(--bg-input)">${all.map((z) => `<option value="${escAttr(z)}" ${z === selected ? 'selected' : ''}>${escAttr(z)}</option>`).join('')}</select>`;
}

function dateFormatLabel(format) {
  const key = `widget.field.date_format_${format}`;
  const name = t(key).split(' — ')[0];
  const options = format === 'full' ? { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }
    : format === 'long' ? { year: 'numeric', month: 'long', day: 'numeric' }
      : format === 'medium' ? { year: 'numeric', month: 'short', day: 'numeric' }
        : { year: '2-digit', month: '2-digit', day: '2-digit' };
  return `${name} — ${new Date(Date.UTC(2026, 8, 3)).toLocaleDateString(undefined, options)}`;
}
/*
 * ⚠️ esc IS AN IMPORT, NOT A GLOBAL — and it was missing for sixteen days.
 *
 * The escaping sweep of 2026-08-11 added esc() to three sinks in this file and imported it in none
 * of them, so every one of those lines threw ReferenceError the moment it ran: the image picker
 * died before it could append itself (so "+ Add Background Image" and "Choose Logo" did NOTHING),
 * and the Weather and Social config forms threw while building their HTML, so neither could be
 * opened at all. A syntax check passes, every view still renders, and 2600 tests stayed green —
 * the calls only run on a click. See test/frontend-shared-helpers.test.js.
 */
import { esc, hydrateAuthImages, canWrite, readOnlyNote } from '../utils.js';
import { isPageHiddenNow, widgetTypeHiddenNow } from '../lib/hidden-pages.js';
import { slideSourceUrl } from '../lib/slide-source.js';
import { pluginFieldsHtml, readPluginFields } from '../lib/plugin-fields.js';
import { mountMenuEditor, readMenuConfig } from '../components/menu-board-editor.js';
import { mountBiEditor, readBiConfig } from '../components/bi-dashboard-editor.js';
import { mountSocialEditor, readSocialConfig } from '../components/social-wall-editor.js';
import { mountFeedPicker, readFeedPicker } from '../components/news-feed-picker.js';
import { mountRoomEditor, readRoomConfig } from '../components/room-display-editor.js';
import { mountQueueEditor, readQueueConfig } from '../components/queue-widget-editor.js';
import { mountCurbsideEditor, readCurbsideConfig } from '../components/curbside-widget-editor.js';
import { mountCalendarEditor, readCalendarConfig } from '../components/calendar-widget-editor.js';
import { mountResourceLibrary } from '../components/library/resource-library.js';
import { confirmDialog } from '../components/library/dialog.js';

// A refused request must reject, not resolve.
//
// This helper used to end in `.then(r => r.json())`, so a 403/404/500 body resolved as an ordinary
// value and the surrounding try/catch was unreachable — every handler took the failure for success.
// Concretely: deleting a built-in layout template showed "Layout deleted" while the server had
// returned 403 and the template was still there, and a rejected platform-role change showed "Role
// updated" while the dropdown kept displaying a value the server refused (its revert lives only in
// the dead catch). The shared client in api.js has always thrown on !res.ok; these local copies did
// not. Same contract now, including the 401 session-expiry reload.
const API = (url, opts = {}) => {
  // ⚠️ This helper bypasses api.js's routing, so it must ask the same question itself.
  assertLocalCallAllowed(url, opts.method);
  return fetch('/api' + url, { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}`, ...opts.headers }, ...opts }).then(async (r) => {
  if (r.status === 401) { localStorage.removeItem('token'); window.location.reload(); throw new Error(t('api.err.session_expired')); }
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || t('common.request_failed_status', { status: r.status })); }
  return r.json();
  });
};

// Widget type ids only — name + desc are looked up via t() so they switch
// language with the rest of the UI.
const WIDGET_TYPES = ['clock', 'weather', 'radar', 'rss', 'text', 'webpage', 'cloud-doc', 'social', 'directory-board', 'directory-search', 'menu-board', 'bi-dashboard', 'room-display', 'queue', 'curbside', 'calendar', 'transition'];
const WIDGET_ICONS = {
  clock: '&#128339;',
  weather: '&#9925;',
  radar: '&#127783;',
  rss: '&#128240;',
  text: '&#128221;',
  webpage: '&#127760;',
  social: '&#128172;',
  'directory-board': '&#127970;',
  'directory-search': '&#128269;',
  'menu-board': '&#127860;',
  'cloud-doc': '&#128209;',
  'bi-dashboard': '&#128202;',
  'room-display': '&#128682;',
  queue: '&#127915;',
  curbside: '&#128664;',
  calendar: '&#128197;',
  transition: '&#127916;',
  slide: '&#128444;',
  // Built-in, but never offered in the "new widget" grid: a template widget is created from the
  // Templates library (the server refuses POST /widgets for it) and edited with the same form.
  template: '&#129513;',
};
const widgetTypeName = (id) => t(`widget.type.${id.replace(/-/g, '_')}.name`);
const widgetTypeDesc = (id) => t(`widget.type.${id.replace(/-/g, '_')}.desc`);

// "Where is this?" for weather and radar: the screen's own location (Device Info, resolved on the
// server per screen, lib/widget-location.js) or a place set on the widget.
function locationSourceField(id, value) {
  return `<div class="form-group"><label>${t('widget.field.location_source')}</label><select id="${id}" class="input" style="background:var(--bg-input)">`
    + `<option value="screen" ${value === 'screen' ? 'selected' : ''}>${t('widget.field.location_source_screen')}</option>`
    + `<option value="widget" ${value !== 'screen' ? 'selected' : ''}>${t('widget.field.location_source_widget')}</option>`
    + `</select><div class="form-hint" style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.field.location_source_hint')}</div></div>`;
}

// Plugin widget types fetched from the server. Empty when plugins are off (404/[]).
let pluginTypes = [];
const pluginTypeById = () => {
  const m = new Map();
  for (const p of pluginTypes) m.set(p.type, p);
  return m;
};

// "Template · <catalog>/<id>" for a template widget card. The key is from the stored config, so it
// is escaped by the caller like every other label.
function templateWidgetLabel(w) {
  let key = '';
  try { key = String((JSON.parse(w.config || '{}') || {}).template || ''); } catch { key = ''; }
  return key ? `${t('templates.widget_type_label')} · ${key}` : t('templates.widget_type_label');
}

/*
 * News widget own messages: one row per line (text, optional "show until", remove). Built with DOM
 * calls, never markup, since the text is whatever the operator typed. "Show until" is the browser's
 * local time, stored as epoch ms, so a screen in another timezone still ends it at the same moment.
 */
function localInputValue(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function addOwnMessageRow(box, m = {}) {
  const row = document.createElement('div');
  row.className = 'own-msg-row';
  row.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;align-items:center;flex-wrap:wrap';
  const text = document.createElement('input');
  text.type = 'text'; text.className = 'input'; text.maxLength = 300; text.dataset.ownText = '';
  text.placeholder = t('news.own.placeholder'); text.value = m.text || '';
  text.style.cssText = 'flex:1 1 220px;min-width:0';
  text.setAttribute('aria-label', t('news.own.title'));
  const untilLabel = document.createElement('label');
  untilLabel.style.cssText = 'display:flex;align-items:center;gap:4px;font-size:12px;color:var(--text-muted);margin:0';
  untilLabel.textContent = t('news.own.until');
  const until = document.createElement('input');
  until.type = 'datetime-local'; until.className = 'input'; until.dataset.ownUntil = '';
  until.value = localInputValue(m.until); until.style.cssText = 'width:auto';
  untilLabel.appendChild(until);
  const expired = document.createElement('span');
  expired.style.cssText = 'font-size:12px;color:var(--danger,#f87171)';
  const syncExpired = () => {
    const ms = until.value ? new Date(until.value).getTime() : 0;
    expired.textContent = ms && ms <= Date.now() ? t('news.own.expired') : '';
  };
  until.addEventListener('change', syncExpired);
  syncExpired();
  const remove = document.createElement('button');
  remove.type = 'button'; remove.className = 'btn-icon'; remove.textContent = '\u00d7';
  remove.title = t('news.own.remove'); remove.setAttribute('aria-label', t('news.own.remove'));
  remove.addEventListener('click', () => row.remove());
  row.append(text, untilLabel, expired, remove);
  box.appendChild(row);
  return text;
}

function mountOwnMessages(box, addBtn, messages) {
  if (!box) return;
  box.textContent = '';
  for (const m of Array.isArray(messages) ? messages : []) if (m && typeof m.text === 'string') addOwnMessageRow(box, m);
  addBtn?.addEventListener('click', () => {
    if (box.childElementCount >= 20) return;
    addOwnMessageRow(box).focus();
  });
}

function readOwnMessages(box) {
  if (!box) return [];
  const out = [];
  for (const row of box.querySelectorAll('.own-msg-row')) {
    const text = (row.querySelector('[data-own-text]')?.value || '').trim();
    if (!text) continue;
    const v = row.querySelector('[data-own-until]')?.value || '';
    const ms = v ? new Date(v).getTime() : NaN;
    out.push({ text, until: Number.isFinite(ms) ? ms : null });
  }
  return out;
}

// What an <img> does when it fails to load, without an inline onerror (script-src-attr is 'none'):
// data-img-error="hide" hides it, a number dims it to that opacity. Run right after the innerHTML.
function wireImgErrors(root) {
  root.querySelectorAll('img[data-img-error]').forEach((img) => img.addEventListener('error', () => {
    const how = img.dataset.imgError;
    if (how === 'hide') img.style.display = 'none'; else img.style.opacity = how;
  }));
}

function escAttr(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;');
}

// --- Directory-board bulk import: tolerant parser for JSON, CSV/TSV/pipe/semicolon
// tables, or a sectioned "room name" text list. Returns { meta, categories,
// background_images, warnings, stats }. Pure (no DOM) — unit-tested in node. ---
function _diPick(o, keys) {
  if (!o || typeof o !== 'object') return undefined;
  const low = {};
  for (const k of Object.keys(o)) low[k.toLowerCase()] = o[k];
  for (const k of keys) { const v = low[k]; if (v != null && v !== '') return v; }
  return undefined;
}
function _diBool(v) {
  if (v === true) return true;
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === 'y' || s === '1' || s === 'available' || s === 'open' || s === 'vacant';
}
function _diEntry(e) {
  if (e == null) return null;
  if (typeof e === 'string' || typeof e === 'number') return { identifier: '', name: String(e).trim(), subtitle: '', available: false };
  const id = _diPick(e, ['room', 'identifier', 'id', 'number', 'no', 'suite', 'unit', 'office', 'space']);
  const name = _diPick(e, ['name', 'title', 'company', 'tenant', 'business', 'label', 'text']);
  const sub = _diPick(e, ['subtitle', 'details', 'detail', 'description', 'desc', 'note', 'notes', 'info']);
  const avail = _diPick(e, ['available', 'vacant', 'is_available', 'open', 'status']);
  return {
    identifier: id == null ? '' : String(id).trim(),
    name: name == null ? '' : String(name).trim(),
    subtitle: sub == null ? '' : String(sub).trim(),
    available: avail == null ? false : _diBool(avail),
  };
}
const _DI_META_ARRAY_KEYS = new Set(['advertisements', 'ads', 'announcements', 'backgroundimages', 'background_images', 'backgrounds']);
function _diNormalizeJson(data) {
  const meta = {}; const warnings = [];
  const title = _diPick(data, ['company', 'title', 'name', 'building', 'property']);
  if (title != null) meta.title = String(title).trim();
  let footer = _diPick(data, ['footer_text', 'footer', 'footertext', 'leasing', 'contact']);
  const ads = data.advertisements || data.ads || data.announcements;
  if (footer == null && Array.isArray(ads)) footer = ads.map(a => (typeof a === 'string' ? a : _diPick(a, ['text', 'message', 'content']))).filter(Boolean).join('   •   ');
  if (footer) meta.footer_text = String(footer).trim();
  const theme = _diPick(data, ['theme']); if (theme) meta.theme = String(theme).toLowerCase();
  const speed = _diPick(data, ['scroll_speed', 'scrollspeed', 'speed']); if (speed) meta.scroll_speed = String(speed).toLowerCase();
  const cols = _diPick(data, ['columns', 'cols']); if (cols != null) meta.columns = String(cols).toLowerCase();
  const logo = _diPick(data, ['logo_url', 'logo', 'logourl']); if (logo) meta.logo_url = String(logo);
  const bgSrc = data.background_images || data.backgroundImages || data.backgrounds || [];
  const background_images = []; let skippedBg = 0;
  if (Array.isArray(bgSrc)) for (const b of bgSrc) {
    const s = typeof b === 'string' ? b : _diPick(b, ['url', 'src', 'path']);
    if (!s) continue;
    if (/^(https?:)?\/\//i.test(s) || String(s).startsWith('/')) background_images.push(String(s)); else skippedBg++;
  }
  if (skippedBg) warnings.push(t('widget.dir.import_warn_bg', { n: skippedBg }));
  let categories = [];
  const mapCat = (c) => ({ name: String(_diPick(c, ['name', 'title', 'floor', 'category', 'section', 'label']) || '').trim(), entries: (c.entries || c.tenants || c.items || c.rooms || []).map(_diEntry).filter(Boolean) });
  const tbf = data.tenantsByFloor || data.byfloor || data.tenantsbyfloor || data.sections;
  if (tbf && typeof tbf === 'object' && !Array.isArray(tbf)) categories = Object.keys(tbf).map(fn => ({ name: fn, entries: (Array.isArray(tbf[fn]) ? tbf[fn] : []).map(_diEntry).filter(Boolean) }));
  else if (Array.isArray(data.categories)) categories = data.categories.map(mapCat);
  else if (Array.isArray(data.floors)) categories = data.floors.map(mapCat);
  else if (Array.isArray(data)) {
    if (data.some(x => x && typeof x === 'object' && (x.entries || x.tenants || x.items || x.rooms))) categories = data.map(mapCat);
    else categories = [{ name: '', entries: data.map(_diEntry).filter(Boolean) }];
  } else {
    const floorKeys = Object.keys(data).filter(k => Array.isArray(data[k]) && !_DI_META_ARRAY_KEYS.has(k.toLowerCase()));
    if (floorKeys.length) categories = floorKeys.map(fn => ({ name: fn, entries: data[fn].map(_diEntry).filter(Boolean) }));
  }
  return { meta, categories, background_images, warnings };
}
function _diSplit(line, delim) {
  if (delim !== ',' && delim !== ';') return line.split(delim);
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur); return out;
}
const _DI_HEAD = {
  floor: ['floor', 'category', 'section', 'level', 'wing', 'building', 'group'],
  id: ['room', 'suite', 'unit', 'id', 'number', 'no', 'no.', 'office', 'space', '#'],
  name: ['name', 'tenant', 'company', 'business', 'title', 'occupant'],
  sub: ['subtitle', 'details', 'detail', 'description', 'desc', 'note', 'notes', 'info'],
  avail: ['available', 'vacant', 'status', 'open'],
};
function _diHeaderRole(cell) {
  const c = cell.trim().toLowerCase();
  for (const role of Object.keys(_DI_HEAD)) if (_DI_HEAD[role].includes(c)) return role;
  return null;
}
function _diParseTable(lines, delim, warnings) {
  const rows = lines.map(l => _diSplit(l, delim).map(c => c.trim()));
  const first = rows[0] || [];
  const roles = first.map(_diHeaderRole);
  const hasHeader = roles.filter(Boolean).length >= 2 || (roles.includes('name') && rows.length > 1);
  const idx = { floor: -1, id: -1, name: -1, sub: -1, avail: -1 };
  let body = rows;
  if (hasHeader) { roles.forEach((r, i) => { if (r && idx[r] === -1) idx[r] = i; }); body = rows.slice(1); }
  else {
    const n = Math.max(...rows.map(r => r.length));
    if (n <= 2) { idx.id = 0; idx.name = 1; }
    else if (n === 3) { idx.id = 0; idx.name = 1; idx.sub = 2; }
    else { idx.floor = 0; idx.id = 1; idx.name = 2; idx.sub = 3; }
    warnings.push(t('widget.dir.import_warn_noheader'));
  }
  if (idx.name === -1 && idx.id === -1) { idx.id = 0; idx.name = 1; }
  const cats = new Map();
  const getCat = (nm) => { const k = nm || ''; if (!cats.has(k)) cats.set(k, { name: k, entries: [] }); return cats.get(k); };
  for (const r of body) {
    if (!r.length || r.every(c => c === '')) continue;
    const cell = (i) => (i >= 0 && i < r.length ? r[i] : '');
    const e = { identifier: cell(idx.id), name: idx.name >= 0 ? cell(idx.name) : '', subtitle: idx.sub >= 0 ? cell(idx.sub) : '', available: idx.avail >= 0 ? _diBool(cell(idx.avail)) : false };
    if (!e.identifier && !e.name) continue;
    getCat(idx.floor >= 0 ? cell(idx.floor) : '').entries.push(e);
  }
  return { meta: {}, categories: [...cats.values()], background_images: [], warnings };
}
function _diHeading(line) {
  const l = line.trim();
  if (/:$/.test(l)) return l.replace(/:$/, '').trim();
  if (/^#{1,6}\s+/.test(l)) return l.replace(/^#{1,6}\s+/, '').trim();
  if (/^\[.+\]$/.test(l)) return l.slice(1, -1).trim();
  if (/^=+\s*(.+?)\s*=+$/.test(l)) return l.replace(/^=+\s*/, '').replace(/\s*=+$/, '').trim();
  if (/^-{3,}\s*(.+?)\s*-{3,}$/.test(l)) return l.replace(/^-+\s*/, '').replace(/\s*-+$/, '').trim();
  if (!/^\W*\d/.test(l) && /\b(floor|level|suite|section|wing|building)\b/i.test(l) && l.split(/\s+/).length <= 4) return l;
  return null;
}
function _diParseSectioned(lines, warnings) {
  const cats = []; let cur = null;
  const ensure = () => { if (!cur) { cur = { name: '', entries: [] }; cats.push(cur); } return cur; };
  for (const raw of lines) {
    const heading = _diHeading(raw);
    if (heading != null) { cur = { name: heading, entries: [] }; cats.push(cur); continue; }
    const l = raw.trim();
    const m = l.match(/^(#?\d+[A-Za-z]?)[\s.)\-:–—|]+(.+)$/);
    const e = m ? { identifier: m[1].replace(/^#/, ''), name: m[2].trim(), subtitle: '', available: false }
                : { identifier: '', name: l, subtitle: '', available: false };
    if (e.identifier || e.name) ensure().entries.push(e);
  }
  if (!(cats.length > 1 || cats.some(c => c.name))) warnings.push(t('widget.dir.import_warn_nosections'));
  return { meta: {}, categories: cats, background_images: [], warnings };
}
function _diParseDelimited(raw) {
  const warnings = [];
  const lines = raw.split(/\r?\n/).map(l => l.replace(/\s+$/, '')).filter(l => l.trim() !== '');
  if (!lines.length) throw new Error(t('widget.dir.import_err_empty'));
  const sample = lines.slice(0, 12);
  let delim = null, best = 1;
  for (const d of ['\t', ',', ';', '|']) {
    const counts = sample.map(l => _diSplit(l, d).length);
    const withCols = counts.filter(c => c >= 2).length;
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    if (withCols >= Math.ceil(sample.length * 0.6) && avg > best) { best = avg; delim = d; }
  }
  return delim ? _diParseTable(lines, delim, warnings) : _diParseSectioned(lines, warnings);
}
function parseDirectoryImport(text) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) throw new Error(t('widget.dir.import_err_empty'));
  let json = null;
  if (/^[[{]/.test(raw)) { try { json = JSON.parse(raw); } catch (e) { /* not JSON */ } }
  const res = (json && typeof json === 'object') ? _diNormalizeJson(json) : _diParseDelimited(raw);
  res.categories = (res.categories || [])
    .map(c => ({ name: String(c.name || '').trim(), entries: (c.entries || []).filter(e => (e.identifier || '').trim() || (e.name || '').trim()) }))
    .filter(c => c.name || c.entries.length);
  if (!res.categories.length) throw new Error(t('widget.dir.import_err_norows'));
  res.stats = { categories: res.categories.length, entries: res.categories.reduce((n, c) => n + c.entries.length, 0) };
  return res;
}

/*
 * Pick images for a widget — and, when the one you want is not in the library yet, PUT IT THERE.
 *
 * ⚠️ THIS DIALOG USED TO BE READ-ONLY, AND ITS OWN EMPTY STATE ADMITTED IT: "Upload images first
 * from Content Library". So choosing a directory-board background meant abandoning a half-filled
 * widget form, crossing to another view, uploading, and coming back to start again — and "I
 * couldn't upload a background picture" is precisely what that looks like from the operator's side.
 * For anyone whose picture is still on their laptop, uploading IS the job of this dialog.
 *
 * ⚠️ AND IT ASKED THE SERVER FOR THE WRONG THING. `GET /content` with no query returns the 100
 * newest rows OF EVERY TYPE (routes/content.js caps at 100 by default, 500 max), which this then
 * filtered down to images on the client — so a workspace whose last hundred uploads were videos
 * showed an EMPTY image picker while its library was full of images, and the search box could not
 * find them either because it only ever filtered what had already been fetched. Ask the server for
 * images, and ALL of them: one request at its maximum still stopped at the newest 500 (#1068), so
 * api.getAllContent pages like the playlist picker (#417) and says when it hit its own ceiling.
 */
export function openContentPicker({ multiple = false, title, returnItem = false } = {}) {
  return new Promise(async (resolve) => {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:10000;padding:16px';
    overlay.innerHTML = `
      <div id="cpBox" style="background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-lg);padding:20px;width:100%;max-width:640px;max-height:90vh;display:flex;flex-direction:column">
        <h3 style="margin:0 0 12px;color:var(--text-primary)">${esc(title || t('widget.picker.default_title'))}</h3>
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;flex-wrap:wrap">
          <input type="text" id="cpSearch" class="input" placeholder="${t('widget.picker.search')}" style="flex:1;min-width:150px;margin:0">
          <button type="button" class="btn btn-secondary btn-sm" id="cpUploadBtn">${t('widget.picker.upload')}</button>
          <input type="file" id="cpFile" accept="image/*" ${multiple ? 'multiple' : ''} hidden>
        </div>
        <div style="font-size:11px;color:var(--text-muted);margin-bottom:10px">${t('widget.picker.drop_hint')}</div>
        <div id="cpTruncated" hidden style="font-size:12px;color:var(--warning,#d97706);margin-bottom:8px"></div>
        <div id="cpStatus" style="display:none;font-size:12px;margin-bottom:8px"></div>
        <div id="cpList" style="flex:1;overflow-y:auto;min-height:200px"></div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;gap:8px;flex-wrap:wrap">
          <div style="font-size:12px;color:var(--text-muted)" id="cpSelCount"></div>
          <div style="display:flex;gap:8px;margin-inline-start:auto">
            <button class="btn btn-secondary" id="cpCancel">${t('common.cancel')}</button>
            ${multiple ? `<button class="btn btn-primary" id="cpDone">${t('common.done')}</button>` : ''}
          </div>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    let items = [];
    let uploading = false;
    const selected = new Set();
    // returnItem: the Templates form stores a content ID (validated against the workspace), not a URL.
    const resolveUrl = (item) => (returnItem ? item : (item.remote_url || `/api/content/${item.id}/file`));
    const updateCount = () => {
      const el = overlay.querySelector('#cpSelCount');
      if (el && multiple) el.textContent = t('widget.picker.selected_count', { n: selected.size });
    };
    function setStatus(msg, kind) {
      const el = overlay.querySelector('#cpStatus');
      if (!el) return;
      el.textContent = msg || '';
      el.style.color = kind === 'error' ? '#ff6b6b' : 'var(--text-muted)';
      el.style.display = msg ? 'block' : 'none';
    }

    // The selected state of ONE tile, changed in place.
    //
    // ⚠️ Not a re-render. renderList() rebuilds the grid, which re-hydrates every authenticated
    // thumbnail and drops the scroll position back to the top — so picking a fourth background
    // image threw the operator back to the first row every time.
    function paintTile(el, id) {
      const isSel = selected.has(id);
      el.style.borderColor = isSel ? 'var(--primary, #4a7cff)' : 'transparent';
      const badge = el.querySelector('[data-check]');
      if (badge) badge.style.display = isSel ? 'flex' : 'none';
    }

    function renderList() {
      const searchEl = overlay.querySelector('#cpSearch');
      const q = ((searchEl && searchEl.value) || '').toLowerCase();
      const filtered = items.filter(i => (i.filename || '').toLowerCase().includes(q));
      const list = overlay.querySelector('#cpList');
      if (!list) return;
      if (!filtered.length) {
        list.innerHTML = `<div style="color:var(--text-muted);padding:32px;text-align:center;font-size:13px">${items.length ? t('widget.picker.no_matches') : t('widget.picker.no_images')}</div>`;
        return;
      }
      list.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px">${
        filtered.map(c => {
          const isSel = selected.has(String(c.id));
          const isRemote = !!c.remote_url;
          const thumb = c.remote_url || `/api/content/${c.id}/thumbnail`;
          return `
            <div data-pick-id="${escAttr(c.id)}" style="position:relative;cursor:pointer;border-radius:6px;overflow:hidden;border:2px solid ${isSel ? 'var(--primary, #4a7cff)' : 'transparent'};aspect-ratio:4/3;background:var(--bg-input)">
              <img ${isRemote ? `src="${escAttr(thumb)}"` : `data-auth-src="${escAttr(thumb)}"`} style="width:100%;height:100%;object-fit:cover" loading="lazy" data-img-error="0.2">
              <div style="position:absolute;bottom:0;left:0;right:0;background:rgba(0,0,0,0.75);color:#fff;padding:4px 6px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escAttr(c.filename)}</div>
              <div data-check style="display:${isSel ? 'flex' : 'none'};position:absolute;top:6px;right:6px;width:22px;height:22px;background:var(--primary, #4a7cff);color:#fff;border-radius:50%;align-items:center;justify-content:center;font-size:14px;line-height:1">&#10003;</div>
            </div>`;
        }).join('')
      }</div>`;
      wireImgErrors(list);
      hydrateAuthImages(list, { eager: true });
      list.querySelectorAll('[data-pick-id]').forEach(el => el.onclick = () => {
        const id = el.dataset.pickId;
        if (multiple) {
          if (selected.has(id)) selected.delete(id); else selected.add(id);
          paintTile(el, id);
          updateCount();
        } else {
          const item = items.find(x => String(x.id) === id);
          if (item) { cleanup(); resolve(resolveUrl(item)); }
        }
      });
    }

    /*
     * Upload straight into the library from here.
     *
     * ⚠️ Goes through api.uploadContent, never a bare fetch/XHR: that helper is the one that asks
     * remoteRoute whether we are looking at a LINKED server, and an upload that skips the question
     * lands silently in your own workspace under a heading that says someone else's.
     */
    async function uploadFiles(fileList) {
      if (uploading) return;
      const all = Array.from(fileList || []);
      const picked = all.filter(f => (f.type || '').startsWith('image/'));
      if (!picked.length) { setStatus(t('widget.picker.not_an_image'), 'error'); return; }
      uploading = true;
      setStatus(t('widget.picker.uploading'));
      try {
        const r = await api.uploadContent(multiple ? picked : [picked[0]],
          (pct) => setStatus(t('widget.picker.uploading_pct', { pct })));
        const added = (Array.isArray(r) ? r : [r]).filter(Boolean);
        if (!added.length) throw new Error(t('widget.picker.upload_failed'));
        items = added.concat(items);   // newest first, the order the server itself returns
        setStatus('');
        if (!multiple) {
          // A single-image dialog has nothing left to ask — the operator just chose the file.
          cleanup();
          resolve(resolveUrl(added[0]));
          return;
        }
        for (const c of added) selected.add(String(c.id));
        // A stale filter must never hide the file that was just uploaded.
        const s = overlay.querySelector('#cpSearch');
        if (s) s.value = '';
        updateCount();
        renderList();
      } catch (e) {
        // The server's own words — "Unsupported file type", a storage-limit refusal — or nothing.
        setStatus((e && e.message) || t('widget.picker.upload_failed'), 'error');
      } finally {
        uploading = false;
        const f = overlay.querySelector('#cpFile');
        if (f) f.value = '';   // so re-picking the SAME file fires change again
      }
    }

    function cleanup() { overlay.remove(); }

    overlay.querySelector('#cpSearch').oninput = renderList;
    overlay.querySelector('#cpCancel').onclick = () => { cleanup(); resolve(multiple ? [] : null); };
    overlay.querySelector('#cpUploadBtn').onclick = () => overlay.querySelector('#cpFile').click();
    overlay.querySelector('#cpFile').onchange = (e) => uploadFiles(e.target.files);
    const box = overlay.querySelector('#cpBox');
    box.addEventListener('dragover', (e) => { e.preventDefault(); box.style.outline = '2px dashed var(--primary, #4a7cff)'; });
    box.addEventListener('dragleave', () => { box.style.outline = ''; });
    box.addEventListener('drop', (e) => {
      e.preventDefault();
      box.style.outline = '';
      uploadFiles(e.dataTransfer && e.dataTransfer.files);
    });
    if (multiple) {
      overlay.querySelector('#cpDone').onclick = () => {
        const urls = Array.from(selected).map(id => {
          const item = items.find(x => String(x.id) === id);
          return item ? resolveUrl(item) : null;
        }).filter(Boolean);
        cleanup();
        resolve(urls);
      };
    }
    overlay.onclick = (e) => { if (e.target === overlay) { cleanup(); resolve(multiple ? [] : null); } };
    updateCount();
    renderList();

    // ⚠️ Images, every page of them — see the note above this function.
    try {
      const all = await api.getAllContent({ type: 'image' });
      items = all.items || [];
      const note = overlay.querySelector('#cpTruncated');
      if (note && all.truncated) { note.textContent = t('content.list_truncated', { n: items.length }); note.hidden = false; }
    } catch { items = []; }
    items = (items || []).filter(i => (i.mime_type || '').startsWith('image/'));
    renderList();
  });
}

function showPreviewModal(sessionId, widgetType) {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:10000;padding:16px';
  // #104: webpage widgets pointing at frame-denying sites (X-Frame-Options) can't be
  // embedded in a browser preview — and an XFO refusal is provably indistinguishable
  // client-side from a working embed, so we don't guess. Always show the honest note.
  const webpageNote = widgetType === 'webpage' || widgetType === 'cloud-doc'
    ? `<div style="padding:8px 16px;border-top:1px solid var(--border);color:var(--text-secondary);font-size:13px;text-align:center">${t(widgetType === 'cloud-doc' ? 'widget.cloud.preview_note' : 'widget.webpage_blocked_note')}</div>`
    : '';
  overlay.innerHTML = `
    <div style="max-width:95vw;max-height:92vh;background:var(--bg-card);border-radius:8px;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--border)">
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 16px;border-bottom:1px solid var(--border);gap:12px">
        <strong style="color:var(--text-primary)">${t('widget.preview_title')}</strong>
        <div style="display:flex;gap:8px;align-items:center">
          <button class="btn btn-primary btn-sm" id="pvLandscape">${t('device.form.orientation.landscape')}</button>
          <button class="btn btn-secondary btn-sm" id="pvPortrait">${t('device.form.orientation.portrait')}</button>
          <button class="btn btn-secondary btn-sm" id="pvClose">${t('widget.close')}</button>
        </div>
      </div>
      <!-- ALWAYS 'allow-scripts', never allow-same-origin, regardless of the org's
           widget_sandbox_isolation_disabled setting. This preview loads
           /api/widgets/preview-session/<id> from the DASHBOARD's own origin, and the
           dashboard keeps its session JWT in localStorage.token. Granting same-origin
           here would let anyone who can author a widget (workspace_editor and up) run
           script in the dashboard origin and read the session of whichever admin opens
           the preview — an editor -> admin escalation. The org setting exists to let
           PLAYERS embed origin-strict sites; it is not a licence to de-isolate the
           dashboard. Covered by widget-preview-stays-isolated.test.js. -->
      <!-- #1126: the stage has the screen's shape. A widget lays itself out from its own viewport
           (menu boards size type in vmin and fit their columns to it), so a 9:16 stage shows the
           portrait layout a rotated screen would get; the old fixed wide box made every widget
           look landscape-only. No rotation is needed, unlike the playlist preview's player. -->
      <div style="padding:16px;display:flex;align-items:center;justify-content:center;background:#000">
        <div id="pvStage" style="position:relative;width:min(92vw, calc(74vh * 16 / 9));aspect-ratio:16/9;background:#000">
          <iframe id="pvIframe" sandbox="allow-scripts" style="color-scheme:normal;position:absolute;inset:0;width:100%;height:100%;border:0;background:#000"></iframe>
        </div>
      </div>
      ${webpageNote}
    </div>`;
  document.body.appendChild(overlay);
  setPreviewSrc(overlay.querySelector('#pvIframe'), '/api/widgets/preview-session/' + sessionId);
  const stage = overlay.querySelector('#pvStage');
  const btnL = overlay.querySelector('#pvLandscape');
  const btnP = overlay.querySelector('#pvPortrait');
  const setOrientation = (portrait) => {
    // Resizing the frame is enough: the widget re-lays itself out on resize, no reload needed.
    // Width from the height budget, so the shape holds on a narrow window instead of squashing.
    stage.style.width = portrait ? 'min(92vw, calc(74vh * 9 / 16))' : 'min(92vw, calc(74vh * 16 / 9))';
    stage.style.aspectRatio = portrait ? '9/16' : '16/9';
    btnL.className = 'btn btn-sm ' + (portrait ? 'btn-secondary' : 'btn-primary');
    btnP.className = 'btn btn-sm ' + (portrait ? 'btn-primary' : 'btn-secondary');
  };
  btnL.onclick = () => setOrientation(false);
  btnP.onclick = () => setOrientation(true);
  const close = () => overlay.remove();
  overlay.querySelector('#pvClose').onclick = close;
  overlay.onclick = (e) => { if (e.target === overlay) close(); };
  document.addEventListener('keydown', function esc(ev) {
    if (ev.key === 'Escape') { close(); document.removeEventListener('keydown', esc); }
  });
}

export async function render(container) {
  container.innerHTML = `
    <div class="page-header">
      <div><h1>${t('widget.title')} <span class="help-tip" data-tip="${t('widget.help_tip')}">?</span></h1><div class="subtitle">${t('widget.subtitle')}</div></div>
      <button class="btn btn-primary" id="newWidgetBtn" ${canWrite() ? '' : 'hidden'}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        ${t('widget.new_widget')}
      </button>
    </div>
    <div id="widgetTypeGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px;margin-bottom:24px;display:none">
      ${WIDGET_TYPES.filter((id) => !widgetTypeHiddenNow(id)).map(id => `
        <div class="content-item" style="cursor:pointer" data-create-type="${id}">
          <div style="padding:20px;text-align:center">
            <div style="font-size:36px;margin-bottom:8px">${WIDGET_ICONS[id]}</div>
            <div style="font-weight:600;font-size:14px">${widgetTypeName(id)}</div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${widgetTypeDesc(id)}</div>
          </div>
        </div>
      `).join('')}
    </div>
    ${readOnlyNote()}
    <!-- #796: the library frame (folders, quick views, search, filters, sort). The cards go inside. -->
    <div id="widgetLibrary"><div class="content-grid" id="widgetGrid"></div></div>
    <div id="pluginSubmitCard" style="display:none;margin-top:32px" class="corp-card"></div>

    <!-- Widget Config Modal -->
    <div class="modal-overlay" id="widgetModal" style="display:none">
      <div class="modal" style="width:560px">
        <div class="modal-header"><h3 id="widgetModalTitle">${t('widget.configure')}</h3>
          <button class="btn-icon" data-close-modal="widgetModal">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div class="modal-body" id="widgetConfigForm"></div>
        <div class="modal-footer">
          <button class="btn btn-secondary" data-close-modal="widgetModal">${t('common.cancel')}</button>
          <button class="btn btn-secondary" id="previewWidgetBtn">${t('widget.preview')}</button>
          <button class="btn btn-primary" id="saveWidgetBtn" ${canWrite() ? '' : 'hidden'}>${t('common.save')}</button>
        </div>
      </div>
    </div>
  `;
  container.querySelectorAll('[data-close-modal]').forEach((b) => b.addEventListener('click', () => {
    document.getElementById(b.dataset.closeModal).style.display = 'none';
  }));

  let editingWidget = null;
  // The config the open form was filled from. Saving starts from it, so a key the form has no field
  // for (min_webview, or an idle_warning_sec set through the API) survives a save from the dashboard.
  let formBaseConfig = {};
  let creatingType = null;
  let dirState = { categories: [], logo_url: '', background_images: [] };
  // Cached widget list from the last load — used to populate the directory-search
  // source-board dropdown without a second fetch.
  let loadedWidgets = [];
  let library = null;   // #796, mounted once the plugin types are known (the type filter lists them)

  document.getElementById('newWidgetBtn').onclick = () => {
    const grid = document.getElementById('widgetTypeGrid');
    grid.style.display = grid.style.display === 'none' ? 'grid' : 'none';
  };

  container.querySelectorAll('[data-create-type]').forEach(el => {
    el.onclick = () => {
      creatingType = el.dataset.createType;
      editingWidget = null;
      document.getElementById('widgetTypeGrid').style.display = 'none';
      showConfigForm(creatingType, {});
    };
  });

  async function loadPluginTypes() {
    try {
      const r = await API('/widgets/plugin-types');
      pluginTypes = Array.isArray(r && r.types) ? r.types : [];
    } catch {
      pluginTypes = [];
    }
    // A newer render owns the page (see renderToken below): its own call adds the plugin cards. Ours
    // would bind THIS render's closures to the newer grid, and Save would POST a typeless widget.
    if (container.__stWidgetsRender !== renderToken) return;
    const grid = document.getElementById('widgetTypeGrid');
    if (grid && pluginTypes.length) {
    for (const p of pluginTypes) {
      if (grid.querySelector(`[data-create-type="${CSS.escape(p.type)}"]`)) continue;
      const card = document.createElement('div');
      card.className = 'content-item';
      card.style.cursor = 'pointer';
      card.dataset.createType = p.type;
      card.innerHTML = `
        <div style="padding:20px;text-align:center">
          <div style="font-size:36px;margin-bottom:8px">${esc(p.icon || '🔌')}</div>
          <div style="font-weight:600;font-size:14px">${esc(p.label || p.type)}</div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(p.plugin_id || 'plugin')}</div>
        </div>`;
      card.onclick = () => {
        creatingType = p.type;
        editingWidget = null;
        grid.style.display = 'none';
        showConfigForm(p.type, {});
      };
      grid.appendChild(card);
    }
    }
    await loadPluginSubmit();
  }

  async function loadPluginSubmit() {
    const card = document.getElementById('pluginSubmitCard');
    if (!card) return;
    let mine;
    try {
      const res = await fetch('/api/plugin-submissions', {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
      });
      if (res.status === 404) { card.style.display = 'none'; return; }
      if (!res.ok) { card.style.display = 'none'; return; }
      mine = await res.json();
    } catch {
      card.style.display = 'none';
      return;
    }
    card.style.display = '';
    const pending = (mine.submissions || []).filter((s) => s.status === 'pending');
    card.innerHTML = `
      <h3 style="margin:0 0 6px;font-size:14px">${t('widget.plugin_submit.title')}</h3>
      <p style="margin:0 0 10px;color:var(--text-muted);font-size:12px">${t('widget.plugin_submit.desc')}</p>
      ${pending.length ? `<p style="font-size:12px;margin:0 0 8px">${t('widget.plugin_submit.pending')}: ${pending.map((s) => esc(s.plugin_id)).join(', ')}</p>` : ''}
      <form id="widgetPluginSubmitForm" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
        <input type="file" id="widgetPluginZip" accept=".zip,application/zip" />
        <button type="submit" class="btn btn-secondary btn-sm">${t('widget.plugin_submit.cta')}</button>
      </form>`;
    const form = card.querySelector('#widgetPluginSubmitForm'); // the page may have been drawn again meanwhile
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const input = card.querySelector('#widgetPluginZip');
      const file = input && input.files && input.files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('package', file, file.name);
      try {
        const res = await fetch('/api/plugin-submissions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
          body: fd,
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || String(res.status));
        showToast(t('widget.plugin_submit.ok'), 'success');
        await loadPluginSubmit();
      } catch (e) {
        showToast(e.message || t('admin.plugins.failed'), 'error');
      }
    });
  }

  async function showSlideSource(box, id) {
    try {
      const { slide_source: source } = await api.getWidget(id);
      if (!source) { box.textContent = t('widget.slide_unlinked'); return; }
      const heading = document.createElement('strong');
      heading.textContent = t('widget.slide_source', { number: source.number, count: source.count, deck: source.deck_name });
      const hint = document.createElement('p');
      hint.textContent = t('widget.slide_rename_hint');
      const link = (includeSlide, label) => {
        const a = document.createElement('a');
        a.href = slideSourceUrl(source, includeSlide); // security-ok(url-sink): fixed #/slides path with encoded deck and slide ids.
        a.className = 'btn btn-secondary btn-sm';
        a.textContent = label;
        return a;
      };
      box.replaceChildren(heading, hint,
        link(true, t('slides.go_to_slide', source)), ' ',
        link(false, t('playlist.go_to_slides')));
    } catch (err) { box.textContent = err.message; }
  }

  function showConfigForm(type, config) {
    formBaseConfig = config || {};
    const plugin = pluginTypeById().get(type);
    const typeName = plugin ? (plugin.label || plugin.type) : widgetTypeName(type);
    document.getElementById('widgetModalTitle').textContent = editingWidget
      ? (type === 'slide' ? t('widget.edit_slide_widget') : t('widget.edit_x', { type: typeName }))
      : t('widget.new_x', { type: typeName });

    let html = `<div class="form-group"><label for="wName">${t('widget.field.name')}</label><input type="text" id="wName" class="input" value="${escAttr(config._name || typeName)}"></div>`;

    if (type === 'slide' && !isPageHiddenNow('slides')) {
      html += `<aside id="widgetSlideSource" class="tpl-callout" aria-live="polite">${esc(t('common.loading'))}</aside>`;
    }
    if (plugin) {
      html += pluginFieldsHtml(plugin.fields || [], config, 'wPlugin_');
      document.getElementById('widgetConfigForm').innerHTML = html;
      document.getElementById('widgetModal').style.display = 'flex';
      return;
    }

    /*
     * ⚠️ EVERY stored config value below goes through escAttr — numbers and colours included.
     *
     * `config` is whatever JSON was last saved (the route validates only the timezone), so a
     * "font_size" can be any string. An HTML widget's body is free-form markup BY DESIGN: dropped raw
     * into <textarea>${...}</textarea> a `</textarea><img onerror=…>` closed the box and ran script in
     * the dashboard origin for whoever clicked Edit. Escaping the textarea body is also what makes it
     * ROUND-TRIP: textarea content is RCDATA, so entities are decoded — a widget showing a literal
     * `&lt;b&gt;` came back as a real <b> and a plain re-save (even just a rename) changed the screen.
     * escAttr encodes & < > " so the browser decodes it back to exactly the stored string.
     */
    switch (type) {
      case 'clock':
        {
          const timezone = config.timezone || dashboardTimezone();
          const datePosition = ['above', 'below', 'left', 'right'].includes(config.date_position) ? config.date_position : 'below';
          const dateFormat = ['full', 'long', 'medium', 'short'].includes(config.date_format) ? config.date_format : 'full';
        html += `
          <div class="form-group"><label>${t('widget.field.format')}</label><select id="wFormat" class="input" style="background:var(--bg-input)"><option value="12h" ${config.format === '12h' ? 'selected' : ''}>${t('widget.field.format_12h')}</option><option value="24h" ${config.format === '24h' ? 'selected' : ''}>${t('widget.field.format_24h')}</option></select></div>
          <div class="form-group"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="wTzFromScreen" ${config.timezone_source === 'screen' ? 'checked' : ''}> ${t('widget.field.timezone_from_screen')}</label><div class="form-hint" style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.field.timezone_from_screen_hint')}</div></div>
          <div class="form-group"><label>${t('widget.field.timezone')}</label>${timezoneField(timezone)}<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button type="button" class="btn btn-secondary btn-sm" id="wUseDashboardTimezone">${t('widget.field.use_dashboard_timezone')}</button><button type="button" class="btn btn-secondary btn-sm" id="wUseServerTimezone">${t('widget.field.use_server_timezone')}</button></div><div class="form-hint" id="wTimezoneHint" style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.field.timezone_hint')}</div></div>
          <div class="form-group"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="wShowSeconds" ${config.show_seconds === false ? '' : 'checked'}> ${t('widget.field.show_seconds')}</label></div>
          <div class="form-group"><label>${t('widget.field.locale')}</label><input type="text" id="wLocale" class="input" value="${escAttr(config.locale || '')}" placeholder="es-ES"><div class="form-hint" style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.field.locale_hint')}</div></div>
          <div class="form-group"><label>${t('widget.field.font_size_px')}</label><input type="number" id="wFontSize" class="input" value="${escAttr(config.font_size || 64)}"></div>
          <div class="form-group"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="wShowDate" ${config.show_date === false ? '' : 'checked'}> ${t('widget.field.show_date')}</label></div>
          <div class="form-group"><label>${t('widget.field.date_format')}</label><select id="wDateFormat" class="input" style="background:var(--bg-input)"><option value="full" ${dateFormat === 'full' ? 'selected' : ''}>${dateFormatLabel('full')}</option><option value="long" ${dateFormat === 'long' ? 'selected' : ''}>${dateFormatLabel('long')}</option><option value="medium" ${dateFormat === 'medium' ? 'selected' : ''}>${dateFormatLabel('medium')}</option><option value="short" ${dateFormat === 'short' ? 'selected' : ''}>${dateFormatLabel('short')}</option></select></div>
          <div class="form-group"><label>${t('widget.field.date_position')}</label><select id="wDatePosition" class="input" style="background:var(--bg-input)"><option value="below" ${datePosition === 'below' ? 'selected' : ''}>${t('widget.field.date_position_below')}</option><option value="above" ${datePosition === 'above' ? 'selected' : ''}>${t('widget.field.date_position_above')}</option><option value="left" ${datePosition === 'left' ? 'selected' : ''}>${t('widget.field.date_position_left')}</option><option value="right" ${datePosition === 'right' ? 'selected' : ''}>${t('widget.field.date_position_right')}</option></select></div>
          <div class="form-group"><label>${t('widget.field.date_font_size_px')}</label><input type="number" id="wDateFontSize" class="input" value="${escAttr(config.date_font_size || Math.max(16, Math.round((config.font_size || 64) / 3)))}" min="8"></div>
          <div class="form-group"><label>${t('widget.field.date_color')}</label><input type="color" id="wDateColor" value="${escAttr(config.date_color || config.color || '#FFFFFF')}" style="width:60px;height:32px;border:none"></div>
          <div class="form-group"><label>${t('widget.field.color')}</label><input type="color" id="wColor" value="${escAttr(config.color || '#FFFFFF')}" style="width:60px;height:32px;border:none"></div>
          ${backgroundField('wBg', config.background)}`;
        }
        break;
      case 'weather':
        html += `
          ${locationSourceField('wLocationSource', config.location_source === 'screen' ? 'screen' : 'widget')}
          <div class="form-group"><label>${t('widget.field.location')}</label><input type="text" id="wLocation" class="input" value="${esc(config.location || '')}" placeholder="${t('widget.field.location_placeholder')}"></div>
          <div class="form-group"><label>${t('widget.field.units')}</label><select id="wUnits" class="input" style="background:var(--bg-input)"><option value="imperial" ${config.units !== 'metric' ? 'selected' : ''}>${t('widget.field.units_imperial')}</option><option value="metric" ${config.units === 'metric' ? 'selected' : ''}>${t('widget.field.units_metric')}</option></select></div>
          <div class="form-group"><label>${t('widget.field.font_size')}</label><input type="number" id="wFontSize" class="input" value="${escAttr(config.font_size || 48)}"></div>
          <div class="form-group"><label>${t('widget.field.color')}</label><input type="color" id="wColor" value="${escAttr(config.color || '#FFFFFF')}" style="width:60px;height:32px;border:none"></div>
          <div class="form-group"><label>${t('widget.field.layout')}</label><select id="wLayout" class="input" style="background:var(--bg-input)"><option value="vertical" ${config.layout !== 'horizontal' ? 'selected' : ''}>${t('widget.field.layout_vertical')}</option><option value="horizontal" ${config.layout === 'horizontal' ? 'selected' : ''}>${t('widget.field.layout_horizontal')}</option></select></div>
          <div class="form-group"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="wShowLocation" ${config.show_location === false ? '' : 'checked'}> ${t('widget.field.show_location')}</label></div>
          <div class="form-group"><label>${t('widget.field.locale')}</label><input type="text" id="wWeatherLocale" class="input" value="${escAttr(config.locale || '')}" placeholder="es"><div class="form-hint" style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.field.weather_locale_hint')}</div></div>`;
        break;
      case 'radar':
        {
          const src = config.location_source === 'fixed' ? 'widget' : 'screen';
          const zoom = Math.min(10, Math.max(3, parseInt(config.zoom, 10) || 7));
          const opacity = Math.round(Math.min(1, Math.max(0.2, Number(config.opacity) || 0.8)) * 100);
        html += `
          ${locationSourceField('wRadarSource', src)}
          <div class="form-group" style="display:flex;gap:8px">
            <div style="flex:1"><label>${t('widget.field.latitude')}</label><input type="number" step="0.0001" min="-90" max="90" id="wRadarLat" class="input" value="${escAttr(config.latitude ?? '')}"></div>
            <div style="flex:1"><label>${t('widget.field.longitude')}</label><input type="number" step="0.0001" min="-180" max="180" id="wRadarLon" class="input" value="${escAttr(config.longitude ?? '')}"></div>
          </div>
          <div class="form-group"><label>${t('widget.field.radar_label')}</label><input type="text" id="wRadarLabel" class="input" maxlength="80" value="${escAttr(config.label || '')}"><div class="form-hint" style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.field.radar_label_hint')}</div></div>
          <div class="form-group"><label>${t('widget.field.radar_zoom')}</label><input type="range" id="wRadarZoom" min="3" max="10" value="${zoom}" style="width:100%"><div class="form-hint" style="font-size:12px;color:var(--text-muted)">${t('widget.field.radar_zoom_hint')}</div></div>
          <div class="form-group"><label>${t('widget.field.radar_opacity')}</label><input type="range" id="wRadarOpacity" min="20" max="100" value="${opacity}" style="width:100%"></div>
          <div class="form-group"><label>${t('widget.field.radar_map_style')}</label><select id="wRadarBasemap" class="input" style="background:var(--bg-input)"><option value="dark" ${config.basemap !== 'light' ? 'selected' : ''}>${t('widget.field.radar_map_dark')}</option><option value="light" ${config.basemap === 'light' ? 'selected' : ''}>${t('widget.field.radar_map_light')}</option></select></div>
          <div class="form-group"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="wRadarAnimate" ${config.animate === false ? '' : 'checked'}> ${t('widget.field.radar_animate')}</label></div>
          <div class="form-group"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="wRadarShowLabel" ${config.show_label === false ? '' : 'checked'}> ${t('widget.field.radar_show_label')}</label></div>
          <details class="form-group"><summary style="cursor:pointer">${t('widget.field.radar_own_tiles')}</summary>
            <div style="margin-top:8px"><label>${t('widget.field.radar_tile_url')}</label><input type="url" id="wRadarTileUrl" class="input" maxlength="300" placeholder="https://tiles.example.com/{z}/{x}/{y}.png?key=…" value="${escAttr(config.tile_url || '')}"><div class="form-hint" style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.field.radar_tile_url_hint')}</div></div>
            <div style="margin-top:8px"><label>${t('widget.field.radar_tile_attribution')}</label><input type="text" id="wRadarTileAttribution" class="input" maxlength="120" value="${escAttr(config.tile_attribution || '')}"></div>
          </details>
          <div class="form-hint" style="font-size:12px;color:var(--text-muted)">${t('widget.field.radar_sources')}</div>`;
        }
        break;
      case 'rss':
        html += `
          <!-- 3.0 news feeds: a site or a feed, read by the server (components/news-feed-picker.js). -->
          <div class="form-group" id="wFeedPicker"></div>
          <!-- Own messages: free text before the headlines (or alone with no feed), each with an optional end. -->
          <div class="form-group"><label>${t('news.own.title')}</label>
            <div class="form-hint" style="font-size:12px;color:var(--text-muted);margin-bottom:6px">${t('news.own.hint')}</div>
            <div id="wOwnMsgs"></div>
            <button type="button" class="btn btn-secondary btn-sm" id="wOwnAdd">${t('news.own.add')}</button></div>
          <div class="form-group"><label>${t('news.field.layout')}</label><select id="wNewsLayout" class="input" style="background:var(--bg-input)">
            <option value="ticker" ${config.layout !== 'headlines' ? 'selected' : ''}>${t('news.layout.ticker')}</option>
            <option value="headlines" ${config.layout === 'headlines' ? 'selected' : ''}>${t('news.layout.headlines')}</option></select></div>
          <div class="form-group" data-news-look="ticker"><label>${t('widget.field.scroll_speed_seconds')}</label><input type="number" id="wScrollSpeed" class="input" value="${escAttr(config.scroll_speed || 30)}"></div>
          <div class="form-group" data-news-look="headlines"><label>${t('news.field.interval')}</label><input type="number" id="wNewsInterval" class="input" min="3" max="300" value="${escAttr(config.interval_sec || 10)}"></div>
          <div class="form-group"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="wNewsImages" ${config.show_images === false ? '' : 'checked'}> ${t('news.field.show_images')}</label></div>
          <div class="form-group"><label>${t('widget.field.max_items')}</label><input type="number" id="wMaxItems" class="input" value="${escAttr(config.max_items || 10)}"></div>
          <div class="form-group"><label>${t('widget.field.font_size')}</label><input type="number" id="wFontSize" class="input" value="${escAttr(config.font_size || 24)}"></div>
          <div class="form-group"><label>${t('widget.field.color')}</label><input type="color" id="wColor" value="${escAttr(config.color || '#FFFFFF')}" style="width:60px;height:32px;border:none"></div>
          ${backgroundField('wBg', config.background)}`;
        break;
      case 'text':
        html += `
          <div class="form-group"><label>${t('widget.field.html_content')}</label><textarea id="wHtml" class="input" rows="6" style="font-family:monospace;font-size:12px">${escAttr(config.html || '<h1 style="color:white;text-align:center;margin-top:40px">Hello World</h1>')}</textarea></div>
          <div class="form-group"><label>${t('widget.field.css_optional')}</label><textarea id="wCss" class="input" rows="3" style="font-family:monospace;font-size:12px">${escAttr(config.css || '')}</textarea></div>
          ${backgroundField('wBg', config.background)}`;
        break;
      case 'webpage':
        html += `
          <div class="form-group"><label>${t('widget.field.url')}</label><input type="text" id="wUrl" class="input" value="${escAttr(config.url || '')}" placeholder="https://example.com"></div>
          <div class="form-group"><label>${t('widget.field.zoom_pct')}</label><input type="number" id="wZoom" class="input" value="${escAttr(Number(config.zoom) || 100)}"></div>
          <div class="form-group"><label>${t('widget.field.refresh_interval')}</label><input type="number" id="wRefresh" class="input" value="${escAttr(Number(config.refresh_interval) || 0)}"></div>
          <!-- #473: walk-up interactive page. Android players only; elsewhere it stays a passive page. -->
          <div class="form-group" style="padding:10px;border:1px dashed var(--border);border-radius:6px">
            <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer">
              <input type="checkbox" id="wInteractive" ${config.interactive ? 'checked' : ''} style="margin-top:3px">
              <span><strong>${t('widget.web.interactive')}</strong><br><span style="font-size:12px;color:var(--text-muted)">${t('widget.web.interactive_hint')}</span></span>
            </label>
            <div id="wInteractiveOpts" style="margin-top:10px;${config.interactive ? '' : 'display:none'}">
              <div id="wInteractiveSupport" style="font-size:12px;color:var(--text-muted);margin-bottom:10px"></div>
              <div class="form-group"><label>${t('widget.web.idle_timeout')}</label><input type="number" id="wIdle" class="input" min="15" max="3600" value="${escAttr(Number(config.idle_timeout_sec) || 60)}"></div>
              <div class="form-group"><label>${t('widget.web.idle_warning')}</label>${idleWarningSelect(config)}
                <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.web.idle_warning_hint')}</div></div>
              <div class="form-group"><label>${t('widget.web.allowed_domains')}</label><input type="text" id="wDomains" class="input" value="${esc(Array.isArray(config.allowed_domains) ? config.allowed_domains.join(', ') : (config.allowed_domains || ''))}" placeholder="${esc(t('widget.web.allowed_domains_ph'))}">
                <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.web.allowed_domains_hint')}</div></div>
              <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;margin-bottom:8px">
                <input type="checkbox" id="wHomeBtn" ${config.home_button === false ? '' : 'checked'} style="margin-top:3px">
                <span>${t('widget.web.home_button')}</span>
              </label>
              <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer">
                <input type="checkbox" id="wKeepConsent" ${config.keep_consent ? 'checked' : ''} style="margin-top:3px">
                <span>${t('widget.web.keep_consent')}<br><span style="font-size:12px;color:var(--text-muted)">${t('widget.web.keep_consent_hint')}</span></span>
              </label>
              <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;margin-top:8px">
                <input type="checkbox" id="wWipeSite" ${config.wipe_site_data === false ? '' : 'checked'} style="margin-top:3px">
                <span>${t('widget.web.wipe_site_data')}<br><span style="font-size:12px;color:var(--text-muted)">${t('widget.web.wipe_site_data_hint')}</span></span>
              </label>
              <div id="wKeepNamesRow" class="form-group" style="margin-top:8px;${config.keep_consent ? '' : 'display:none'}"><label>${t('widget.web.keep_cookie_names')}</label><input type="text" id="wKeepNames" class="input" value="${esc(Array.isArray(config.keep_cookie_names) ? config.keep_cookie_names.join(', ') : (config.keep_cookie_names || ''))}" placeholder="${esc(t('widget.web.keep_cookie_names_ph'))}">
                <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.web.keep_cookie_names_hint')}</div></div>
              <div style="font-size:12px;color:var(--text-muted);margin-top:8px">${t('widget.web.zoom_hint')}</div>
              <!-- #1006: the idle attract loop. The playlist list is filled in with textContent when the form opens. -->
              <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border)">
                <strong>${t('widget.web.attract')}</strong>
                <div style="font-size:12px;color:var(--text-muted);margin:2px 0 8px">${t('widget.web.attract_hint')}</div>
                <div class="form-group"><label>${t('widget.web.attract_idle')}</label><input type="number" id="wAttractIdle" class="input" min="0" max="1440" value="${escAttr(Math.max(0, parseInt(config.attract_idle_min, 10) || 0))}">
                  <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.web.attract_idle_hint')}</div></div>
                <div class="form-group"><label>${t('widget.web.attract_playlist')}</label>
                  <select id="wAttractPlaylist" class="input" style="background:var(--bg-input)" data-current="${escAttr(typeof config.attract_playlist_id === 'string' ? config.attract_playlist_id : '')}"><option value="">${esc(t('widget.web.attract_playlist_none'))}</option></select></div>
                <div class="form-group"><label>${t('widget.web.attract_quiet')}</label>
                  <div style="display:flex;gap:8px;align-items:center">
                    <input type="time" id="wAttractQuietStart" class="input" value="${escAttr(typeof config.attract_quiet_start === 'string' ? config.attract_quiet_start : '')}">
                    <span>${t('widget.web.attract_quiet_to')}</span>
                    <input type="time" id="wAttractQuietEnd" class="input" value="${escAttr(typeof config.attract_quiet_end === 'string' ? config.attract_quiet_end : '')}">
                  </div>
                  <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.web.attract_quiet_hint')}</div></div>
              </div>
            </div>
          </div>`;
        break;
      case 'cloud-doc':
        // The server rebuilds the link (lib/cloud-docs.js); #wCloudCheck shows what it resolved to.
        html += `
          <div class="form-group"><label>${t('widget.cloud.url')}</label>
            <textarea id="wCloudUrl" class="input" rows="2" spellcheck="false" placeholder="https://docs.google.com/presentation/d/…">${escAttr(config.url || '')}</textarea>
            <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.cloud.url_hint')}</div>
            <div id="wCloudCheck" style="font-size:12px;margin-top:6px"></div></div>
          <div class="form-group"><label>${t('widget.cloud.delay')}</label><input type="number" id="wCloudDelay" class="input" min="1" max="3600" value="${escAttr(Number(config.delay_sec) || 10)}"></div>
          <div class="form-group"><label>${t('widget.cloud.refresh')}</label><input type="number" id="wCloudRefresh" class="input" min="0" max="1440" value="${escAttr(config.refresh_min ?? '')}" placeholder="${escAttr(t('widget.cloud.refresh_ph'))}">
            <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('widget.cloud.refresh_hint')}</div></div>
          <div class="form-group"><label>${t('widget.field.zoom_pct')}</label><input type="number" id="wZoom" class="input" min="25" max="400" value="${escAttr(Number(config.zoom) || 100)}"></div>
          ${backgroundField('wBg', config.background)}`;
        break;
      case 'social':
        html += `<div id="wSocialEditor"></div>`;
        break;
      case 'menu-board':
        // components/menu-board-editor.js renders into this box once the modal is open.
        html += `<div id="wMenuEditor"></div>`;
        break;
      case 'bi-dashboard':
        html += `<div id="wBiEditor"></div>`;
        break;
      case 'room-display':
        // components/room-display-editor.js renders into this box once the modal is open.
        html += `<div id="wRoomEditor"></div>`;
        break;
      case 'queue':
        // components/queue-widget-editor.js renders into this box once the modal is open.
        html += `<div id="wQueueEditor"></div>`;
        break;
      case 'curbside':
        // components/curbside-widget-editor.js renders into this box once the modal is open.
        html += `<div id="wCurbsideEditor"></div>`;
        break;
      case 'calendar':
        // components/calendar-widget-editor.js renders into this box once the modal is open.
        html += `<div id="wCalendarEditor"></div>`;
        break;
      case 'directory-board':
        html += `
          <div class="form-group" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px;border:1px dashed var(--border);border-radius:6px;background:var(--bg-input)">
            <button type="button" class="btn btn-secondary btn-sm" id="dbImportData">${t('widget.dir.import_btn')}</button>
            <span style="font-size:11px;color:var(--text-muted);flex:1;min-width:160px">${t('widget.dir.import_hint')}</span>
          </div>
          <div class="form-group"><label>${t('widget.dir.title_label')}</label><input type="text" id="wTitle" class="input" value="${escAttr(config.title)}" placeholder="${t('widget.dir.title_placeholder')}"></div>
          <div class="form-group"><label>${t('widget.dir.logo_label')}</label><div id="wLogoBox"></div></div>
          <div class="form-group"><label>${t('widget.dir.footer_text_label')}</label><input type="text" id="wFooter" class="input" value="${escAttr(config.footer_text)}" placeholder="${t('widget.dir.footer_placeholder')}"></div>
          <div class="form-group">
            <label>${t('widget.dir.bg_images_label')}</label>
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px">${t('widget.dir.bg_images_hint')}</div>
            <div id="wBgList"></div>
            <button type="button" class="btn btn-secondary btn-sm" id="wBgAdd" style="margin-top:8px">${t('widget.dir.add_bg_image')}</button>
          </div>
          <div class="form-group" style="display:flex;gap:12px;flex-wrap:wrap">
            <div style="flex:1;min-width:140px"><label>${t('widget.dir.theme')}</label><select id="wTheme" class="input" style="background:var(--bg-input)">
              <option value="dark" ${!config.theme || config.theme === 'dark' ? 'selected' : ''}>${t('widget.dir.theme_dark')}</option>
              <option value="light" ${config.theme === 'light' ? 'selected' : ''}>${t('widget.dir.theme_light')}</option>
            </select></div>
            <div style="flex:1;min-width:140px"><label>${t('widget.dir.scroll_speed')}</label><select id="wSpeed" class="input" style="background:var(--bg-input)">
              <option value="slow" ${config.scroll_speed === 'slow' ? 'selected' : ''}>${t('widget.dir.speed_slow')}</option>
              <option value="medium" ${!config.scroll_speed || config.scroll_speed === 'medium' ? 'selected' : ''}>${t('widget.dir.speed_medium')}</option>
              <option value="fast" ${config.scroll_speed === 'fast' ? 'selected' : ''}>${t('widget.dir.speed_fast')}</option>
            </select></div>
            <div style="flex:1;min-width:140px"><label>${t('widget.dir.columns')}</label><select id="wCols" class="input" style="background:var(--bg-input)">
              <option value="auto" ${!config.columns || config.columns === 'auto' ? 'selected' : ''}>${t('widget.dir.columns_auto')}</option>
              <option value="1" ${config.columns === '1' ? 'selected' : ''}>1</option>
              <option value="2" ${config.columns === '2' ? 'selected' : ''}>2</option>
              <option value="3" ${config.columns === '3' ? 'selected' : ''}>3</option>
              <option value="4" ${config.columns === '4' ? 'selected' : ''}>4</option>
            </select></div>
          </div>
          <div class="form-group">
            <label>${t('widget.dir.categories')}</label>
            <div id="dbCategories"></div>
            <button type="button" class="btn btn-secondary btn-sm" id="dbAddCategory" style="margin-top:10px">${t('widget.dir.add_category')}</button>
          </div>`;
        break;
      case 'directory-search': {
        const boards = (loadedWidgets || []).filter(w => w.widget_type === 'directory-board');
        const sourceField = boards.length
          ? `<select id="wSource" class="input" style="background:var(--bg-input)">
               ${boards.map(w => `<option value="${escAttr(w.id)}" ${config.source_widget_id === w.id ? 'selected' : ''}>${escAttr(w.name)}</option>`).join('')}
             </select>
             <div style="font-size:11px;color:var(--text-muted);margin-top:6px">${t('widget.dirsearch.source_hint')}</div>`
          : `<div style="font-size:13px;color:var(--text-muted);padding:10px;border:1px dashed var(--border);border-radius:6px">${t('widget.dirsearch.source_empty')}</div>`;
        html += `
          <div class="form-group"><label>${t('widget.dirsearch.source_label')}</label>${sourceField}</div>
          <div class="form-group"><label>${t('widget.dirsearch.title_label')}</label><input type="text" id="wTitle" class="input" value="${escAttr(config.title)}" placeholder="${t('widget.dirsearch.title_placeholder')}"></div>
          <div class="form-group"><label>${t('widget.dirsearch.logo_label')}</label><div id="wLogoBox"></div></div>
          <div class="form-group"><label>${t('widget.dirsearch.placeholder_label')}</label><input type="text" id="wPlaceholder" class="input" value="${escAttr(config.placeholder_text)}" placeholder="${t('widget.dirsearch.placeholder_hint')}"></div>
          <div class="form-group" style="max-width:220px"><label>${t('widget.dirsearch.theme')}</label><select id="wTheme" class="input" style="background:var(--bg-input)">
            <option value="dark" ${!config.theme || config.theme === 'dark' ? 'selected' : ''}>${t('widget.dir.theme_dark')}</option>
            <option value="light" ${config.theme === 'light' ? 'selected' : ''}>${t('widget.dir.theme_light')}</option>
          </select></div>
          <div class="form-group"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="wKeyboard" ${config.show_onscreen_keyboard === false ? '' : 'checked'}> ${t('widget.dirsearch.keyboard_label')}</label></div>`;
        break;
      }
      case 'transition':
        html += `
          <div class="form-group"><label>${t('widget.trans.shader')}</label>
            <div id="wTransList" style="max-height:158px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;padding:4px;background:var(--bg-input)"></div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:6px">
              <button type="button" class="btn btn-secondary btn-sm" id="wTransUpload">${t('widget.trans.upload')}</button>
              <input type="file" id="wTransUploadFile" accept=".glsl,text/plain" style="display:none">
              <span style="font-size:12px;color:var(--text-muted)">${t('widget.trans.upload_hint')}</span>
            </div>
            <div class="hint" style="font-size:11px;color:var(--text-muted);margin-top:6px">${t('widget.trans.multi_hint')}</div>
            <div id="wTransBlurb" style="font-size:11px;color:var(--text-muted);margin-top:4px"></div></div>
          <div class="form-group">
            <div style="position:relative;background:#000;border-radius:8px;overflow:hidden;aspect-ratio:16/9">
              <canvas id="wTransCanvas" style="width:100%;height:100%;display:block"></canvas>
            </div>
            <div style="display:flex;align-items:center;gap:10px;margin-top:8px">
              <button type="button" id="wTransPlay" class="btn btn-secondary" style="min-width:84px">${t('widget.trans.play')}</button>
              <input type="range" id="wTransScrub" min="0" max="1000" value="0" style="flex:1;accent-color:var(--accent)">
            </div>
            <div id="wTransProgress" style="font-size:11px;color:var(--text-muted);text-align:end;margin-top:2px">0.00</div>
          </div>
          <div class="form-group"><label>${t('widget.trans.params')}</label><div id="wTransParams"></div></div>
          <div class="form-group" style="max-width:220px"><label>${t('widget.trans.duration')}</label>
            <input type="number" id="wTransDuration" class="input" value="${escAttr(config.durationMs || 800)}" min="150" max="3000" step="50"></div>
          <div class="form-group" style="max-width:300px"><label>${t('widget.trans.scope')}</label>
            <select id="wTransScope" class="input" style="background:var(--bg-input)">
              <option value="all" ${config.scope !== 'next' ? 'selected' : ''}>${t('widget.trans.scope_all')}</option>
              <option value="next" ${config.scope === 'next' ? 'selected' : ''}>${t('widget.trans.scope_next')}</option>
            </select>
            <div style="font-size:11px;color:var(--text-muted);margin-top:6px">${t('widget.trans.scope_hint')}</div></div>`;
        break;
    }

    document.getElementById('widgetConfigForm').innerHTML = html;
    const modalEl = document.querySelector('#widgetModal .modal');
    if (modalEl) modalEl.style.width = type === 'menu-board' ? '860px' : type === 'directory-board' ? '720px' : (type === 'transition' ? '620px' : '560px');
    document.getElementById('widgetModal').style.display = 'flex';
    if (type === 'slide') {
      document.getElementById('wName').focus();
      const box = document.getElementById('widgetSlideSource');
      if (box) showSlideSource(box, editingWidget.id);
    }
    // Transitions carry their own live preview, so the iframe "Preview" button doesn't apply.
    const pvBtn = document.getElementById('previewWidgetBtn');
    // A room display reads its saved room's live state, which an unsaved preview has no id for.
    if (pvBtn) pvBtn.style.display = (type === 'transition' || type === 'room-display') ? 'none' : '';

    if (type === 'webpage') {
      const box = document.getElementById('wInteractive');
      const opts = document.getElementById('wInteractiveOpts');
      if (box && opts) box.addEventListener('change', () => { opts.style.display = box.checked ? '' : 'none'; });
      // Which screens here will actually give a visitor the full kiosk (#473): full, limited, or none.
      const sup = document.getElementById('wInteractiveSupport');
      if (sup) {
        api.getDevices().then((list) => {
          const n = { full: 0, framed: 0, none: 0 };
          for (const d of (Array.isArray(list) ? list : [])) {
            const c = Array.isArray(d.capabilities) ? d.capabilities : [];
            if (c.includes('playback.web_interactive')) n.full++;
            else if (c.includes('playback.web_interactive_framed')) n.framed++;
            else n.none++;
          }
          if (n.full + n.framed + n.none) sup.textContent = t('widget.web.support', n);
        }).catch(() => {});
      }
      // #1006: the attract playlist is one of this workspace's playlists (the server checks it too).
      const attractSel = document.getElementById('wAttractPlaylist');
      if (attractSel) {
        api.getPlaylists().then((list) => {
          const current = attractSel.dataset.current || '';
          for (const p of (Array.isArray(list) ? list : [])) {
            if (!p || !p.id) continue;
            const o = document.createElement('option');
            o.value = p.id;
            o.textContent = p.name || p.id;
            if (p.id === current) o.selected = true;
            attractSel.appendChild(o);
          }
          attractSel.dataset.loaded = '1';
        }).catch(() => {});
      }
      const keep = document.getElementById('wKeepConsent');
      const names = document.getElementById('wKeepNamesRow');
      if (keep && names) keep.addEventListener('change', () => { names.style.display = keep.checked ? '' : 'none'; });
    }

    if (type === 'directory-board') {
      dirState.logo_url = config.logo_url || '';
      dirState.background_images = Array.isArray(config.background_images) ? config.background_images.slice() : [];
      dirState.categories = (config.categories || []).map(cat => ({
        name: cat.name || '',
        _expanded: false,
        entries: (cat.entries || []).map(e => ({
          identifier: e.identifier || '',
          name: e.name || '',
          subtitle: e.subtitle || '',
          available: !!e.available,
        })),
      }));
      renderLogoPicker();
      renderBgList();
      renderDirCategories();
      document.getElementById('dbAddCategory').onclick = () => {
        dirState.categories.push({ name: '', _expanded: true, entries: [] });
        renderDirCategories({ focusCatName: dirState.categories.length - 1 });
      };
      document.getElementById('wBgAdd').onclick = pickBgImages;
      document.getElementById('dbImportData').onclick = openDirImport;
    }

    if (type === 'directory-search') {
      // Reuse the board's logo picker box (#wLogoBox + dirState.logo_url).
      dirState.logo_url = config.logo_url || '';
      renderLogoPicker();
    }

    if (type === 'menu-board') mountMenuEditor(document.getElementById('wMenuEditor'), config, { apiGet: (u) => API(u) });
    if (type === 'cloud-doc') initCloudDocForm();
    if (type === 'rss') mountFeedPicker(document.getElementById('wFeedPicker'), { url: config.feed_url || '', mode: config.feed_mode });
    if (type === 'rss') mountOwnMessages(document.getElementById('wOwnMsgs'), document.getElementById('wOwnAdd'), config.messages);
    // Show only the settings of the chosen look (scroll speed for the ticker, seconds per headline for headlines).
    const newsLook = document.getElementById('wNewsLayout');
    if (newsLook) {
      const syncLook = () => document.querySelectorAll('[data-news-look]').forEach((el) => { el.style.display = el.dataset.newsLook === newsLook.value ? '' : 'none'; });
      newsLook.addEventListener('change', syncLook);
      syncLook();
    }
    if (type === 'bi-dashboard') mountBiEditor(document.getElementById('wBiEditor'), config, { apiGet: (u) => API(u) });
    if (type === 'social') mountSocialEditor(document.getElementById('wSocialEditor'), config, { apiGet: (u) => API(u) });
    if (type === 'room-display') mountRoomEditor(document.getElementById('wRoomEditor'), config, {
      get: (u) => API(u),
      post: (u, b) => API(u, { method: 'POST', body: JSON.stringify(b || {}) }),
      put: (u, b) => API(u, { method: 'PUT', body: JSON.stringify(b || {}) }),
    });
    if (type === 'queue') mountQueueEditor(document.getElementById('wQueueEditor'), config, { get: (u) => API(u) });
    if (type === 'curbside') mountCurbsideEditor(document.getElementById('wCurbsideEditor'), config, { get: (u) => API(u) });
    if (type === 'calendar') mountCalendarEditor(document.getElementById('wCalendarEditor'), config, {
      get: (u) => API(u),
      post: (u, b) => API(u, { method: 'POST', body: JSON.stringify(b || {}) }),
    });
    if (type === 'transition') initTransitionForm(config);
    if (type === 'clock') initClockForm();
  }

  function initCloudDocForm() {
    const box = document.getElementById('wCloudUrl');
    const out = document.getElementById('wCloudCheck');
    if (!box || !out) return;
    const KIND = { slides: t('widget.cloud.kind_slides'), doc: t('widget.cloud.kind_doc'), sheet: t('widget.cloud.kind_sheet'), office: t('widget.cloud.kind_office') };
    let seq = 0;
    const check = async () => {
      const url = box.value.trim();
      if (!url) { out.textContent = ''; return; }
      const mine = ++seq;
      try {
        const r = await API('/widgets/cloud-doc/check', { method: 'POST', body: JSON.stringify({ url, delay_sec: document.getElementById('wCloudDelay')?.value }) });
        if (mine !== seq) return;
        out.style.color = 'var(--success,#15803d)';
        out.innerHTML = `✓ ${esc(r.provider === 'google' ? 'Google' : 'Microsoft')} · ${esc(KIND[r.kind] || r.kind)} — <a href="${escAttr(r.url)}" target="_blank" rel="noopener noreferrer">${esc(t('widget.cloud.open'))}</a>`;
      } catch (e) {
        if (mine !== seq) return;
        out.style.color = 'var(--danger,#b91c1c)';
        out.textContent = e.message;
      }
    };
    box.addEventListener('change', check);
    box.addEventListener('blur', check);
    check();
  }

  function initClockForm() {
    const timezone = document.getElementById('wTimezone');
    const setTimezone = (zone) => {
      if (!timezone || !zone) return;
      if (timezone.tagName === 'SELECT' && !Array.from(timezone.options).some((option) => option.value === zone)) {
        timezone.add(new Option(zone, zone));
      }
      timezone.value = zone;
    };
    document.getElementById('wUseDashboardTimezone')?.addEventListener('click', () => setTimezone(dashboardTimezone()));
    document.getElementById('wUseServerTimezone')?.addEventListener('click', async () => {
      try {
        const defaults = await API('/widgets/clock-defaults');
        setTimezone(defaults.timezone);
      } catch (err) { showToast(err.message, 'error'); }
    });
  }

  // Live transition picker: a CHECKLIST of effects (pick one or several — the player randomizes among
  // the chosen set per advance), a WebGL preview of the focused effect crossing two placeholder images,
  // param sliders (from the shader's declared ranges) + duration + scope. Uses the same runtime the
  // player ships (/player/transitions.js), so the preview IS the shipping renderer.
  let transState = { renderer: null, from: null, to: null, raf: 0, playing: false, t0: 0, params: {}, focus: null };
  function ensureTransitionRuntime() {
    if (window.TransitionRenderer && window.__TRANSITION_MANIFEST) return Promise.resolve(true);
    return new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = '/player/transitions.js';
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
  }
  function transPlaceholder(color, label) {
    const c = document.createElement('canvas'); c.width = 640; c.height = 360;
    const cx = c.getContext('2d');
    const g = cx.createLinearGradient(0, 0, 640, 360);
    g.addColorStop(0, color[0]); g.addColorStop(1, color[1]); cx.fillStyle = g; cx.fillRect(0, 0, 640, 360);
    cx.fillStyle = 'rgba(255,255,255,.9)'; cx.textBaseline = 'middle';
    cx.font = '700 64px system-ui,sans-serif'; cx.fillText(label, 44, 176);
    return c;
  }
  async function initTransitionForm(config) {
    const canvas = document.getElementById('wTransCanvas');
    const list = document.getElementById('wTransList');
    const blurb = document.getElementById('wTransBlurb');
    const scrub = document.getElementById('wTransScrub');
    const progLbl = document.getElementById('wTransProgress');
    const playBtn = document.getElementById('wTransPlay');
    const paramsBox = document.getElementById('wTransParams');
    if (!canvas || !list) return;

    // #320: upload your own. A .glsl file is read in the browser and posted as text; the server
    // validates shape and size and reads the name and blurb out of the header comments exactly as
    // generate-manifest.js does for the shipped set.
    const upBtn = document.getElementById('wTransUpload');
    const upFile = document.getElementById('wTransUploadFile');
    if (upBtn && upFile && !upBtn.dataset.wired) {
      upBtn.dataset.wired = '1';
      upBtn.addEventListener('click', () => upFile.click());
      upFile.addEventListener('change', async () => {
        const f = upFile.files && upFile.files[0];
        if (!f) return;
        try {
          const text = await f.text();
          await api.uploadCustomShader(text, f.name.replace(/\.glsl$/i, ''));
          showToast(t('widget.trans.uploaded'), 'success');
          initTransitionForm(config);   // re-read the list so it appears in the picker
        } catch (e) {
          showToast(e.message, 'error');   // the server's own words: why it was refused
        } finally { upFile.value = ''; }
      });
    }

    const ready = await ensureTransitionRuntime();
    if (!ready || !window.__TRANSITION_MANIFEST) { blurb.textContent = t('widget.trans.unavailable'); return; }
    /*
     * #320: the workspace's uploaded shaders join the shipped manifest for the picker and the live
     * preview. Appended, never merged over: a built-in with the same id would win, and the server
     * prefixes uploads `custom-` so the case cannot arise anyway. A failure to load them leaves the
     * shipped set working, because a picker with fourteen effects beats an error dialog.
     */
    const MAN = window.__TRANSITION_MANIFEST.slice();
    try {
      const customs = await api.listCustomShaders();
      for (const c of customs || []) {
        if (MAN.some((m) => m.id === c.shader_id)) continue;
        MAN.push({ id: c.shader_id, name: c.name, blurb: c.blurb || '', params: c.params || [], custom: true });
        if (c.source && window.__TRANSITION_SHADERS) window.__TRANSITION_SHADERS[c.shader_id] = c.source;
      }
    } catch (e) { /* shipped set only */ }
    const byId = (id) => MAN.find((x) => x.id === id);

    // initial selection: config.shaders, else legacy single config.shader, else the first effect
    const initialSel = (Array.isArray(config.shaders) && config.shaders.length ? config.shaders
      : (config.shader ? [config.shader] : [MAN[0].id])).filter(byId);
    transState.params = {}; // id -> resolved param values (lazily seeded)

    canvas.width = 640; canvas.height = 360;
    try {
      transState.renderer = window.TransitionRenderer.createRenderer(canvas, window.TransitionParams, { preserveDrawingBuffer: true });
      transState.from = transPlaceholder(['#f97316', '#b91c1c'], 'A');
      transState.to = transPlaceholder(['#0ea5e9', '#155e75'], 'B');
      transState.renderer.setFrom(transState.from);
      transState.renderer.setTo(transState.to);
    } catch (e) { blurb.textContent = t('widget.trans.unavailable'); return; }

    const paramsFor = (id) => {
      if (transState.params[id]) return transState.params[id];
      const m = byId(id);
      const stored = (config.params && config.params[id]) || (config.shader === id && config.params) || {};
      transState.params[id] = window.TransitionParams.resolveParams(
        m.params.map((pp) => ({ name: pp.name, default: pp.default, min: pp.min, max: pp.max })), stored);
      return transState.params[id];
    };
    const render = () => {
      if (!transState.focus) return;
      const p = (+scrub.value) / 1000; progLbl.textContent = p.toFixed(2);
      try { transState.renderer.render(p, paramsFor(transState.focus)); } catch (e) {}
    };
    const buildSliders = (id) => {
      const m = byId(id), vals = paramsFor(id);
      paramsBox.innerHTML = '';
      m.params.forEach((pp) => {
        const row = document.createElement('div'); row.style.cssText = 'display:flex;align-items:center;gap:10px;margin-bottom:6px';
        const lab = document.createElement('label'); lab.textContent = pp.name; lab.style.cssText = 'font-size:12px;color:var(--text-muted);min-width:104px';
        const r = document.createElement('input'); r.type = 'range'; r.min = pp.min; r.max = pp.max; r.step = (pp.max - pp.min) / 200 || 0.001; r.value = vals[pp.name]; r.style.cssText = 'flex:1;accent-color:var(--accent)';
        const v = document.createElement('span'); v.textContent = (+vals[pp.name]).toFixed(2); v.style.cssText = 'font:600 11px ui-monospace,monospace;color:var(--text-muted);min-width:44px;text-align:end';
        r.oninput = () => { vals[pp.name] = +r.value; v.textContent = (+r.value).toFixed(2); render(); };
        row.appendChild(lab); row.appendChild(r); row.appendChild(v); paramsBox.appendChild(row);
      });
    };
    const focusShader = (id) => {
      transState.focus = id;
      const m = byId(id); blurb.textContent = m ? (m.blurb || '') : '';
      list.querySelectorAll('[data-focus]').forEach((el) => { el.style.fontWeight = el.dataset.focus === id ? '700' : '400'; });
      try { transState.renderer.setShader(window.__TRANSITION_SHADERS[id]); }
      catch (e) { blurb.textContent = t('widget.trans.compile_error'); return; }
      buildSliders(id); render();
    };

    list.innerHTML = MAN.map((m) => `
      <label style="display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:6px;cursor:pointer">
        <input type="checkbox" data-id="${escAttr(m.id)}" ${initialSel.includes(m.id) ? 'checked' : ''}>
        <span data-focus="${escAttr(m.id)}" style="flex:1">${escAttr(m.name)}</span>
      </label>`).join('');
    list.querySelectorAll('input[type=checkbox]').forEach((cb) => {
      cb.onchange = () => { if (cb.checked) focusShader(cb.dataset.id); };
    });
    // clicking the NAME previews/tunes it; preventDefault so the label doesn't also toggle its checkbox
    list.querySelectorAll('[data-focus]').forEach((sp) => { sp.onclick = (e) => { e.preventDefault(); focusShader(sp.dataset.focus); }; });
    scrub.oninput = render;

    // auto-play loop (eased, with holds); auto-stops when the modal closes (canvas leaves the DOM)
    const DUR = 1600, HOLD = 500;
    const loop = (ts) => {
      if (!document.body.contains(canvas)) { transState.playing = false; return; }
      if (!transState.t0) transState.t0 = ts;
      const cycle = DUR + HOLD * 2, e = (ts - transState.t0) % cycle;
      let p = e < HOLD ? 0 : e > HOLD + DUR ? 1 : (e - HOLD) / DUR;
      p = p <= 0 ? 0 : p >= 1 ? 1 : (1 - Math.cos(p * Math.PI)) / 2;
      scrub.value = Math.round(p * 1000); render();
      if (transState.playing) transState.raf = requestAnimationFrame(loop);
    };
    playBtn.onclick = () => {
      transState.playing = !transState.playing;
      playBtn.textContent = transState.playing ? t('widget.trans.pause') : t('widget.trans.play');
      if (transState.playing) { transState.t0 = 0; transState.raf = requestAnimationFrame(loop); }
      else cancelAnimationFrame(transState.raf);
    };
    focusShader(initialSel[0] || MAN[0].id);
  }

  function renderDirCategories(opts = {}) {
    const cont = document.getElementById('dbCategories');
    if (!cont) return;
    if (!dirState.categories.length) {
      cont.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-muted);border:1px dashed var(--border);border-radius:6px;font-size:13px">${t('widget.dir.empty_categories')}</div>`;
      return;
    }
    cont.innerHTML = dirState.categories.map((cat, i) => {
      const entryRows = (cat.entries || []).map((e, j) => `
        <div class="db-entry" style="display:flex;gap:6px;align-items:flex-start;margin-bottom:8px;flex-wrap:wrap">
          <input type="text" class="input" data-entry-id="${i}-${j}" value="${escAttr(e.identifier)}" placeholder="${t('widget.dir.entry_id_placeholder')}" style="width:90px">
          <div style="display:flex;flex-direction:column;gap:4px;flex:1;min-width:140px">
            <input type="text" class="input" data-entry-name="${i}-${j}" value="${escAttr(e.name)}" placeholder="${t('widget.dir.entry_name_placeholder')}">
            <input type="text" class="input" data-entry-subtitle="${i}-${j}" value="${escAttr(e.subtitle)}" placeholder="${t('widget.dir.entry_subtitle_placeholder')}" style="font-size:12px">
          </div>
          <label style="display:flex;align-items:center;gap:4px;font-size:12px;white-space:nowrap;color:var(--text-muted);padding-top:8px">
            <input type="checkbox" data-entry-avail="${i}-${j}" ${e.available ? 'checked' : ''}> ${t('widget.dir.available')}
          </label>
          <button type="button" class="btn-icon" data-entry-up="${i}-${j}" ${j === 0 ? 'disabled' : ''} title="${t('widget.dir.move_up')}" style="padding:4px 6px">&#8593;</button>
          <button type="button" class="btn-icon" data-entry-down="${i}-${j}" ${j === cat.entries.length - 1 ? 'disabled' : ''} title="${t('widget.dir.move_down')}" style="padding:4px 6px">&#8595;</button>
          <button type="button" class="btn-icon" data-entry-delete="${i}-${j}" title="${t('widget.dir.delete_entry')}" style="padding:4px 6px;color:#ff6b6b">&#215;</button>
        </div>
      `).join('');

      const entryCount = cat.entries.length;
      const entriesLabel = entryCount === 1 ? t('widget.dir.entry') : t('widget.dir.entries');

      return `
        <div class="db-category" style="border:1px solid var(--border);border-radius:6px;margin-bottom:8px;padding:8px;background:var(--bg-input)">
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <button type="button" class="btn-icon" data-cat-toggle="${i}" title="${cat._expanded ? t('widget.dir.collapse') : t('widget.dir.expand')}" style="padding:4px 8px">${cat._expanded ? '&#9660;' : '&#9654;'}</button>
            <input type="text" class="input" data-cat-name="${i}" value="${escAttr(cat.name)}" placeholder="${t('widget.dir.category_name_placeholder')}" style="flex:1;min-width:140px;font-weight:600">
            <span style="font-size:11px;color:var(--text-muted);white-space:nowrap">${entryCount} ${entriesLabel}</span>
            <button type="button" class="btn-icon" data-cat-up="${i}" ${i === 0 ? 'disabled' : ''} title="${t('widget.dir.move_up')}" style="padding:4px 6px">&#8593;</button>
            <button type="button" class="btn-icon" data-cat-down="${i}" ${i === dirState.categories.length - 1 ? 'disabled' : ''} title="${t('widget.dir.move_down')}" style="padding:4px 6px">&#8595;</button>
            <button type="button" class="btn-icon" data-cat-delete="${i}" title="${t('widget.dir.delete_category')}" style="padding:4px 6px;color:#ff6b6b">&#215;</button>
          </div>
          ${cat._expanded ? `
            <div style="padding:10px 0 4px 4px;margin-top:8px;border-top:1px solid var(--border)">
              ${entryRows || `<div style="font-size:12px;color:var(--text-muted);padding:4px 0 8px">${t('widget.dir.no_entries')}</div>`}
              <button type="button" class="btn btn-secondary btn-sm" data-add-entry="${i}" style="margin-top:4px">${t('widget.dir.add_entry')}</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    wireDirHandlers(opts);
  }

  function wireDirHandlers(opts = {}) {
    const cont = document.getElementById('dbCategories');
    if (!cont) return;

    cont.querySelectorAll('[data-cat-toggle]').forEach(b => b.onclick = () => {
      const i = +b.dataset.catToggle;
      dirState.categories[i]._expanded = !dirState.categories[i]._expanded;
      renderDirCategories();
    });
    cont.querySelectorAll('[data-cat-name]').forEach(inp => inp.oninput = () => {
      dirState.categories[+inp.dataset.catName].name = inp.value;
    });
    cont.querySelectorAll('[data-cat-up]').forEach(b => b.onclick = () => {
      const i = +b.dataset.catUp;
      if (i === 0) return;
      [dirState.categories[i - 1], dirState.categories[i]] = [dirState.categories[i], dirState.categories[i - 1]];
      renderDirCategories();
    });
    cont.querySelectorAll('[data-cat-down]').forEach(b => b.onclick = () => {
      const i = +b.dataset.catDown;
      if (i >= dirState.categories.length - 1) return;
      [dirState.categories[i + 1], dirState.categories[i]] = [dirState.categories[i], dirState.categories[i + 1]];
      renderDirCategories();
    });
    cont.querySelectorAll('[data-cat-delete]').forEach(b => b.onclick = async () => {
      const i = +b.dataset.catDelete;
      const label = dirState.categories[i].name || t('widget.dir.unnamed');
      if (!(await confirmDialog({ message: t('widget.dir.confirm_delete_category', { name: label }), danger: true }))) return;
      dirState.categories.splice(i, 1);
      renderDirCategories();
    });

    cont.querySelectorAll('[data-entry-id]').forEach(inp => inp.oninput = () => {
      const [i, j] = inp.dataset.entryId.split('-').map(Number);
      dirState.categories[i].entries[j].identifier = inp.value;
    });
    cont.querySelectorAll('[data-entry-name]').forEach(inp => inp.oninput = () => {
      const [i, j] = inp.dataset.entryName.split('-').map(Number);
      dirState.categories[i].entries[j].name = inp.value;
    });
    cont.querySelectorAll('[data-entry-subtitle]').forEach(inp => inp.oninput = () => {
      const [i, j] = inp.dataset.entrySubtitle.split('-').map(Number);
      dirState.categories[i].entries[j].subtitle = inp.value;
    });
    cont.querySelectorAll('[data-entry-avail]').forEach(inp => inp.onchange = () => {
      const [i, j] = inp.dataset.entryAvail.split('-').map(Number);
      dirState.categories[i].entries[j].available = inp.checked;
    });
    cont.querySelectorAll('[data-entry-up]').forEach(b => b.onclick = () => {
      const [i, j] = b.dataset.entryUp.split('-').map(Number);
      if (j === 0) return;
      const es = dirState.categories[i].entries;
      [es[j - 1], es[j]] = [es[j], es[j - 1]];
      renderDirCategories();
    });
    cont.querySelectorAll('[data-entry-down]').forEach(b => b.onclick = () => {
      const [i, j] = b.dataset.entryDown.split('-').map(Number);
      const es = dirState.categories[i].entries;
      if (j >= es.length - 1) return;
      [es[j + 1], es[j]] = [es[j], es[j + 1]];
      renderDirCategories();
    });
    cont.querySelectorAll('[data-entry-delete]').forEach(b => b.onclick = () => {
      const [i, j] = b.dataset.entryDelete.split('-').map(Number);
      dirState.categories[i].entries.splice(j, 1);
      renderDirCategories();
    });
    cont.querySelectorAll('[data-add-entry]').forEach(b => b.onclick = () => {
      const i = +b.dataset.addEntry;
      dirState.categories[i].entries.push({ identifier: '', name: '', subtitle: '', available: false });
      renderDirCategories({ focusEntryId: `${i}-${dirState.categories[i].entries.length - 1}` });
    });

    if (opts.focusCatName != null) {
      const inp = cont.querySelector(`[data-cat-name="${opts.focusCatName}"]`);
      if (inp) { inp.focus(); inp.select(); }
    }
    if (opts.focusEntryId) {
      const inp = cont.querySelector(`[data-entry-id="${opts.focusEntryId}"]`);
      if (inp) inp.focus();
    }
  }

  function openDirImport() {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:10001;padding:16px';
    const hasExisting = dirState.categories.length > 0;
    overlay.innerHTML = `
      <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-lg);padding:20px;width:100%;max-width:660px;max-height:90vh;display:flex;flex-direction:column;gap:12px">
        <h3 style="font-size:16px;font-weight:600">${t('widget.dir.import_title')}</h3>
        <div style="font-size:12px;color:var(--text-muted)">${t('widget.dir.import_desc')}</div>
        <textarea id="diText" class="input" style="flex:1;min-height:220px;font-family:monospace;font-size:12px;white-space:pre;overflow:auto" placeholder="${escAttr(t('widget.dir.import_placeholder'))}"></textarea>
        <div id="diError" style="display:none;font-size:12px;color:#ff6b6b;white-space:pre-wrap"></div>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer"><input type="checkbox" id="diReplace" ${hasExisting ? 'checked' : ''}> ${t('widget.dir.import_replace')}</label>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn btn-secondary" id="diCancel">${t('common.cancel')}</button>
          <button type="button" class="btn btn-primary" id="diGo">${t('widget.dir.import_populate')}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const ta = overlay.querySelector('#diText');
    ta.focus();
    const cleanup = () => overlay.remove();
    overlay.querySelector('#diCancel').onclick = cleanup;
    overlay.onclick = (e) => { if (e.target === overlay) cleanup(); };
    overlay.querySelector('#diGo').onclick = () => {
      const errBox = overlay.querySelector('#diError');
      let result;
      try { result = parseDirectoryImport(ta.value); }
      catch (e) { errBox.textContent = e.message || t('widget.dir.import_err_norows'); errBox.style.display = 'block'; return; }
      applyDirImport(result, overlay.querySelector('#diReplace').checked);
      cleanup();
    };
  }

  function applyDirImport(result, replace) {
    const m = result.meta || {};
    const setVal = (id, v) => { const el = document.getElementById(id); if (el && v != null && v !== '') el.value = v; };
    setVal('wTitle', m.title);
    setVal('wFooter', m.footer_text);
    const setSel = (id, v, allowed) => { if (v == null) return; const el = document.getElementById(id); if (el && allowed.includes(String(v))) el.value = String(v); };
    setSel('wTheme', m.theme, ['dark', 'light']);
    setSel('wSpeed', m.scroll_speed, ['slow', 'medium', 'fast']);
    setSel('wCols', m.columns, ['auto', '1', '2', '3', '4']);
    if (m.logo_url && (/^(https?:)?\/\//i.test(m.logo_url) || m.logo_url.startsWith('/'))) { dirState.logo_url = m.logo_url; renderLogoPicker(); }
    if (Array.isArray(result.background_images) && result.background_images.length) {
      const seen = new Set(dirState.background_images);
      for (const u of result.background_images) if (!seen.has(u)) { dirState.background_images.push(u); seen.add(u); }
      renderBgList();
    }
    const mapped = result.categories.map(c => ({
      name: c.name || '', _expanded: false,
      entries: c.entries.map(e => ({ identifier: e.identifier || '', name: e.name || '', subtitle: e.subtitle || '', available: !!e.available })),
    }));
    dirState.categories = replace ? mapped : dirState.categories.concat(mapped);
    renderDirCategories();
    const warnings = result.warnings || [];
    const msg = [t('widget.dir.import_done', { cats: result.stats.categories, entries: result.stats.entries })].concat(warnings).join(' ');
    showToast(msg, warnings.length ? 'info' : 'success');
  }

  function renderLogoPicker() {
    const box = document.getElementById('wLogoBox');
    if (!box) return;
    if (dirState.logo_url) {
      box.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;padding:10px;border:1px solid var(--border);border-radius:6px;background:var(--bg-input)">
          <img ${dirState.logo_url && dirState.logo_url.startsWith('/api/') ? `data-auth-src="${escAttr(dirState.logo_url)}"` : `src="${escAttr(dirState.logo_url)}"`} style="max-height:50px;max-width:120px;object-fit:contain;background:#0003;border-radius:3px" data-img-error="0.3">
          <div style="flex:1;min-width:0;font-size:11px;color:var(--text-muted);word-break:break-all;overflow:hidden;text-overflow:ellipsis">${escAttr(dirState.logo_url)}</div>
          <button type="button" class="btn btn-secondary btn-sm" id="wLogoChange">${t('widget.dir.change')}</button>
          <button type="button" class="btn-icon" id="wLogoClear" title="${t('widget.dir.remove_logo')}" style="color:#ff6b6b;padding:4px 8px">&#215;</button>
        </div>`;
      document.getElementById('wLogoChange').onclick = pickLogo;
      document.getElementById('wLogoClear').onclick = () => { dirState.logo_url = ''; renderLogoPicker(); };
    } else {
      box.innerHTML = `<button type="button" class="btn btn-secondary btn-sm" id="wLogoChoose">${t('widget.dir.choose_logo')}</button>`;
      document.getElementById('wLogoChoose').onclick = pickLogo;
    }
    wireImgErrors(box);
    hydrateAuthImages(box);
  }

  async function pickLogo() {
    const url = await openContentPicker({ multiple: false, title: t('widget.picker.select_logo') });
    if (url) { dirState.logo_url = url; renderLogoPicker(); }
  }

  function renderBgList() {
    const list = document.getElementById('wBgList');
    if (!list) return;
    if (!dirState.background_images.length) {
      list.innerHTML = `<div style="font-size:12px;color:var(--text-muted);font-style:italic;padding:4px 0">${t('widget.dir.no_bg_images')}</div>`;
      return;
    }
    list.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap">${
      dirState.background_images.map((u, i) => `
        <div style="position:relative;width:90px;height:68px;border-radius:4px;overflow:hidden;background:var(--bg-input);border:1px solid var(--border)">
          <img ${u && u.startsWith('/api/') ? `data-auth-src="${escAttr(u)}"` : `src="${escAttr(u)}"`} style="width:100%;height:100%;object-fit:cover" data-img-error="hide">
          <button type="button" data-bg-remove="${i}" title="${t('widget.dir.remove_bg')}" style="position:absolute;top:3px;right:3px;width:22px;height:22px;border-radius:50%;border:0;background:rgba(0,0,0,0.75);color:#fff;cursor:pointer;font-size:14px;line-height:1;padding:0">&#215;</button>
        </div>
      `).join('')
    }</div>`;
    wireImgErrors(list);
    hydrateAuthImages(list);
    list.querySelectorAll('[data-bg-remove]').forEach(b => b.onclick = () => {
      dirState.background_images.splice(+b.dataset.bgRemove, 1);
      renderBgList();
    });
  }

  async function pickBgImages() {
    const urls = await openContentPicker({ multiple: true, title: t('widget.picker.select_bg_images') });
    if (urls && urls.length) {
      dirState.background_images.push(...urls);
      renderBgList();
    }
  }

  /* The "Still there?" warning before an interactive page resets, in seconds: Off / 5 / 10 / 20 s, plus whatever
     value the widget already has (set through the API), so opening the form never changes it. */
  function idleWarningSelect(cfg) {
    const current = cfg ? cfg.idle_warning_sec : undefined;   // a number, clamped below; never markup
    const cur = current === undefined || current === null || current === '' ? 10 : Math.min(60, Math.max(0, parseInt(current, 10) || 0));
    const opts = [0, 5, 10, 20];
    if (!opts.includes(cur)) opts.push(cur);
    opts.sort((a, b) => a - b);
    return `<select id="wIdleWarn" class="input" style="background:var(--bg-input)">${opts.map((n) =>
      `<option value="${n}" ${n === cur ? 'selected' : ''}>${n === 0 ? esc(t('widget.web.idle_warning_off')) : esc(t('widget.web.idle_warning_sec', { n }))}</option>`).join('')}</select>`;
  }

  function getConfigFromForm(type) {
    // The deck owns the slide content. Preview its real config and save only the name.
    if (type === 'slide') {
      const { _name, ...slideConfig } = formBaseConfig;
      return slideConfig;
    }
    const config = {};
    const val = id => document.getElementById(id)?.value;
    const plugin = pluginTypeById().get(type);
    if (plugin) return readPluginFields(plugin.fields || [], 'wPlugin_');
    switch (type) {
      case 'clock': {
        const fontSize = parseInt(val('wFontSize')) || 64;
        const dateFontSize = parseInt(val('wDateFontSize'));
        Object.assign(config, { format: val('wFormat'), timezone: val('wTimezone'), font_size: fontSize, color: val('wColor'), background: readBackground('wBg'),
        // The screen's own time zone (lib/widget-location.js); the zone above is the fallback.
        timezone_source: document.getElementById('wTzFromScreen') && document.getElementById('wTzFromScreen').checked ? 'screen' : 'widget',
        // #323: seconds were always on with no way to turn them off, and the clock was formatted
        // in en-US regardless of the operator's language. Both are settings now.
        show_seconds: document.getElementById('wShowSeconds') ? document.getElementById('wShowSeconds').checked : true,
        locale: (val('wLocale') || '').trim(),
        show_date: document.getElementById('wShowDate') ? document.getElementById('wShowDate').checked : true,
        date_format: val('wDateFormat') || 'full',
        date_position: val('wDatePosition') || 'below',
        date_font_size: dateFontSize || Math.max(16, Math.round(fontSize / 3)),
        date_color: val('wDateColor') }); break;
      }
      case 'weather': Object.assign(config, { location: val('wLocation'), units: val('wUnits'), font_size: parseInt(val('wFontSize')) || 48, color: val('wColor'),
        location_source: val('wLocationSource') === 'screen' ? 'screen' : 'widget',
        // #324: layout, an optional city line, and a language for the condition text.
        layout: val('wLayout') || 'vertical',
        show_location: document.getElementById('wShowLocation') ? document.getElementById('wShowLocation').checked : true,
        locale: (val('wWeatherLocale') || '').trim() }); break;
      case 'radar': {
        const num = (id) => { const v = val(id); return v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v); };
        Object.assign(config, {
          location_source: val('wRadarSource') === 'widget' ? 'fixed' : 'screen',
          latitude: num('wRadarLat'), longitude: num('wRadarLon'),
          label: (val('wRadarLabel') || '').trim(),
          zoom: parseInt(val('wRadarZoom'), 10) || 7,
          opacity: (parseInt(val('wRadarOpacity'), 10) || 80) / 100,
          basemap: val('wRadarBasemap') === 'light' ? 'light' : 'dark',
          animate: document.getElementById('wRadarAnimate') ? document.getElementById('wRadarAnimate').checked : true,
          show_label: document.getElementById('wRadarShowLabel') ? document.getElementById('wRadarShowLabel').checked : true,
          tile_url: (val('wRadarTileUrl') || '').trim(),
          tile_attribution: (val('wRadarTileAttribution') || '').trim(),
        });
        break;
      }
      case 'rss': Object.assign(config, readFeedPicker(document.getElementById('wFeedPicker')), {
        messages: readOwnMessages(document.getElementById('wOwnMsgs')),
        layout: val('wNewsLayout') === 'headlines' ? 'headlines' : 'ticker',
        scroll_speed: parseInt(val('wScrollSpeed')) || 30,
        interval_sec: Math.min(300, Math.max(3, parseInt(val('wNewsInterval')) || 10)),
        show_images: document.getElementById('wNewsImages') ? document.getElementById('wNewsImages').checked : true,
        max_items: parseInt(val('wMaxItems')) || 10, font_size: parseInt(val('wFontSize')) || 24, color: val('wColor'), background: readBackground('wBg') }); break;
      case 'text': Object.assign(config, { html: val('wHtml'), css: val('wCss'), background: readBackground('wBg') }); break;
      case 'webpage': {
        // Start from what the form was filled from: keys it has no field for are kept, not dropped.
        for (const [k, v] of Object.entries(formBaseConfig || {})) if (k !== '_name') config[k] = v;
        Object.assign(config, { url: val('wUrl'), zoom: parseInt(val('wZoom')) || 100, refresh_interval: parseInt(val('wRefresh')) || 0 });
        const on = !!document.getElementById('wInteractive')?.checked;
        config.interactive = on;
        if (on) {
          config.idle_timeout_sec = Math.min(3600, Math.max(15, parseInt(val('wIdle')) || 60));
          config.allowed_domains = String(val('wDomains') || '').split(/[\s,]+/).map((d) => d.trim()).filter(Boolean);
          config.home_button = !!document.getElementById('wHomeBtn')?.checked;
          config.idle_warning_sec = Math.min(60, Math.max(0, parseInt(val('wIdleWarn'), 10) || 0));
          config.wipe_site_data = !!document.getElementById('wWipeSite')?.checked;
          config.keep_consent = !!document.getElementById('wKeepConsent')?.checked;
          config.keep_cookie_names = config.keep_consent
            ? String(val('wKeepNames') || '').split(/[\s,]+/).map((d) => d.trim()).filter((d) => /^[A-Za-z0-9_.-]+[*]?$/.test(d) && d !== '*')
            : [];
          // #1006 idle attract loop. Before the playlist list has loaded, keep the stored choice.
          const sel = document.getElementById('wAttractPlaylist');
          config.attract_idle_min = Math.min(1440, Math.max(0, parseInt(val('wAttractIdle'), 10) || 0));
          config.attract_playlist_id = sel && sel.dataset.loaded !== '1' ? (sel.dataset.current || '') : String(val('wAttractPlaylist') || '');
          config.attract_quiet_start = String(val('wAttractQuietStart') || '');
          config.attract_quiet_end = String(val('wAttractQuietEnd') || '');
        }
        break;
      }
      case 'cloud-doc': {
        const refresh = String(val('wCloudRefresh') || '').trim();
        Object.assign(config, { url: val('wCloudUrl'), delay_sec: parseInt(val('wCloudDelay')) || 10, zoom: parseInt(val('wZoom')) || 100, background: readBackground('wBg') });
        if (refresh !== '') config.refresh_min = Math.max(0, parseInt(refresh) || 0);
        break;
      }
      case 'social': Object.assign(config, readSocialConfig()); break;
      case 'menu-board': Object.assign(config, readMenuConfig()); break;
      case 'bi-dashboard': Object.assign(config, readBiConfig()); break;
        break;
      case 'room-display': Object.assign(config, readRoomConfig()); break;
      case 'queue': Object.assign(config, readQueueConfig()); break;
      case 'curbside': Object.assign(config, readCurbsideConfig()); break;
      case 'calendar': Object.assign(config, readCalendarConfig(document.getElementById('wCalendarEditor'))); break;
      case 'transition': {
        const shaders = Array.from(document.querySelectorAll('#wTransList input[type=checkbox]:checked')).map(c => c.dataset.id);
        const params = {}; // per-shader tuned values held in transState.params
        shaders.forEach(id => { if (transState.params[id]) params[id] = transState.params[id]; });
        Object.assign(config, {
          shaders,
          params,
          durationMs: parseInt(val('wTransDuration')) || 800,
          scope: val('wTransScope') || 'all',
        });
        break;
      }
      case 'directory-board': Object.assign(config, {
        title: val('wTitle') || ' ',
        logo_url: dirState.logo_url || '',
        footer_text: val('wFooter') || '',
        background_images: dirState.background_images.slice(),
        theme: val('wTheme') || 'dark',
        scroll_speed: val('wSpeed') || 'medium',
        columns: val('wCols') || 'auto',
        categories: dirState.categories.map(cat => ({
          name: cat.name || '',
          entries: (cat.entries || []).map(e => ({
            identifier: e.identifier || '',
            name: e.name || '',
            subtitle: e.subtitle || '',
            available: !!e.available,
          })),
        })),
      }); break;
      case 'directory-search': Object.assign(config, {
        source_widget_id: val('wSource') || '',
        title: val('wTitle') || '',
        logo_url: dirState.logo_url || '',
        theme: val('wTheme') || 'dark',
        placeholder_text: val('wPlaceholder') || '',
        show_onscreen_keyboard: document.getElementById('wKeyboard') ? document.getElementById('wKeyboard').checked : true,
      }); break;
    }
    return config;
  }

  document.getElementById('saveWidgetBtn').onclick = async () => {
    const type = editingWidget?.widget_type || creatingType;
    const name = document.getElementById('wName').value;
    const config = type === 'slide' ? undefined : getConfigFromForm(type);
    try {
      let saved;
      if (editingWidget) {
        saved = await API(`/widgets/${editingWidget.id}`, { method: 'PUT', body: JSON.stringify({ name, config }) });
      } else {
        saved = await API('/widgets', { method: 'POST', body: JSON.stringify({ widget_type: type, name, config }) });
        // #796: made while a folder is open, it is filed there (organisational only).
        if (library && saved && saved.id) await library.fileNew(saved.id);
      }
      document.getElementById('widgetModal').style.display = 'none';
      showToast(saved && saved.pending_review ? t('review.toast.saved_as_draft') : t('widget.toast.saved'), 'success');
      loadWidgets();
    } catch (err) { showToast(err.message, 'error'); }
  };

  document.getElementById('previewWidgetBtn').onclick = async () => {
    const type = editingWidget?.widget_type || creatingType;
    if (!type) return;
    const config = getConfigFromForm(type);
    try {
      const res = await fetch('/api/widgets/preview-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
        body: JSON.stringify({ widget_type: type, config }),
      });
      if (!res.ok) throw new Error(t('widget.toast.preview_failed'));
      const { id } = await res.json();
      showPreviewModal(id, type);
    } catch (err) { showToast(err.message, 'error'); }
  };

  async function loadWidgets() {
    const widgets = await API('/widgets');
    loadedWidgets = Array.isArray(widgets) ? widgets : [];
    if (library) { library.setItems(loadedWidgets); library.reloadFolders(); }
  }

  const typeLabelOf = (w) => {
    const plugin = pluginTypeById().get(w.widget_type);
    return (w.widget_type === 'slide' || WIDGET_TYPES.includes(w.widget_type))
      ? widgetTypeName(w.widget_type)
      : w.widget_type === 'template' ? templateWidgetLabel(w)
        : (plugin ? (plugin.label || plugin.type) : w.widget_type);
  };

  /*
   * #796: the widget library. Folders and moves are organisational only: filing a widget never
   * touches the widget row, so its revision (updated_at, which reloads every screen showing it) and
   * every playlist that uses it are exactly as they were.
   */
  function mountLibrary() {
    const host = document.getElementById('widgetLibrary');
    if (!host) return;
    const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
    const typeOptions = [
      ...[...WIDGET_TYPES, 'slide'].map((id) => [id, widgetTypeName(id)]),
      ['template', t('widget.lib.type_template')],
      ...pluginTypes.map((p) => [p.type, p.label || p.type]),
    ];
    library = mountResourceLibrary(host, {
      kind: 'widget',
      idPrefix: 'wlib',
      allLabel: t('widget.lib.all'),
      searchLabel: t('widget.lib.search_label'),
      searchPlaceholder: t('widget.lib.search_placeholder'),
      views: [
        { id: 'recent', icon: 'recent', label: t('library.nav.recent'), test: (w, c) => Number(w.created_at || 0) * 1000 >= c.now - c.recentDays * 86400000 },
        { id: 'unused', icon: 'unused', label: t('widget.lib.unused'), test: (w, c) => !c.usage[w.id] },
      ],
      viewNote: (c) => t('widget.lib.views_note', { days: c.recentDays }),
      filters: [
        { id: 'type', label: t('widget.lib.filter_type'), allText: t('widget.lib.type_all'), options: typeOptions, test: (w, v) => w.widget_type === v },
        { id: 'usage', label: t('library.filter.usage_label'), allText: t('library.filter.usage_all'),
          options: [['used', t('library.filter.used')], ['unused', t('library.usage.unused')]],
          test: (w, v, c) => (v === 'used' ? !!c.usage[w.id] : !c.usage[w.id]) },
        { id: 'source', label: t('widget.lib.filter_source'), allText: t('widget.lib.source_all'),
          options: [['mine', t('widget.lib.source_workspace')], ['template', t('widget.lib.source_template')]],
          test: (w, v) => (v === 'template' ? !w.workspace_id : !!w.workspace_id) },
      ],
      sorts: [
        ['date_desc', t('content.sort_newest'), (a, b) => (b.created_at || 0) - (a.created_at || 0)],
        ['date_asc', t('content.sort_oldest'), (a, b) => (a.created_at || 0) - (b.created_at || 0)],
        ['modified', t('rlib.sort.modified'), (a, b) => (b.updated_at || 0) - (a.updated_at || 0)],
        ['name', t('content.sort_name'), byName],
        ['name_desc', t('library.sort.name_desc'), (a, b) => byName(b, a)],
        ['type', t('library.sort.type'), (a, b) => typeLabelOf(a).localeCompare(typeLabelOf(b))],
      ],
      defaultSort: 'date_desc',
      // A platform template is shared by every workspace, so no one workspace files it.
      canFile: (w) => !!w.workspace_id,
      emptyHtml: () => `<div class="empty-state"><h3>${t('widget.empty_title')}</h3><p>${t('widget.empty_desc')}</p></div>`,
      renderItems: (box, list, h) => renderWidgetCards(box, list, h),
    });
  }

  async function editWidget(id) {
    const w = loadedWidgets.find((widget) => widget.id === id);
    if (!w || widgetTypeHiddenNow(w.widget_type)) return showToast(t('widget.not_found'), 'error');
    /*
     * ⚠️ THE DRAFT IS WHAT THE EDITOR MUST SHOW, when there is one.
     *
     * Under workspace approval a save does not touch `config`; the server parks it in
     * `draft_config` as {name, config} and the live widget keeps playing. Reading `config`
     * here reopened the editor on the LIVE version, so the author's saved-but-unreviewed
     * work looked lost - and saving again posted the stale form back, silently overwriting
     * the pending draft and any submission built on it.
     */
    const draft = w.draft_config ? (() => { try { return JSON.parse(w.draft_config); } catch { return null; } })() : null;
    const config = draft ? (draft.config || {}) : JSON.parse(w.config || '{}');
    // Reopen designer-made widgets IN the designer for visual editing instead of the raw HTML form.
    // New designs carry a `design` source; legacy ones (HTML only) are detected by the designer's
    // signature output (every element is absolutely positioned) — the designer reconstructs their
    // elements from the HTML. Hand-written HTML text widgets lack the pattern and keep the editor.
    const designerMade = (config.design && Array.isArray(config.design.elements))
      || (w.widget_type === 'text' && typeof config.html === 'string' && /position:absolute;left:/.test(config.html));
    if (designerMade) {
      window.location.hash = '#/designer/' + w.id;
      return;
    }
    // A template widget is its template's form, never the generic editor: the server rebuilds
    // its config from `values` and refuses anything else.
    if (w.widget_type === 'template') {
      const { openUseModal } = await import('./templates.js');
      openUseModal({ widget: w, values: config.values || {}, fillZone: config.fill_zone === true, name: draft && draft.name ? draft.name : w.name, onSaved: () => loadWidgets() });
      return;
    }
    editingWidget = w;
    creatingType = w.widget_type;
    config._name = draft && draft.name ? draft.name : w.name;
    showConfigForm(w.widget_type, config);
  }

  function renderWidgetCards(box, list, h) {
    const widgets = loadedWidgets;
    box.innerHTML = '<div class="content-grid" id="widgetGrid"></div>';
    // Scoped to `box`, as in playlists.js: a late render after the user left the page found no
    // #widgetGrid in the document (seen in CI as "Cannot set properties of null").
    const grid = box.querySelector('#widgetGrid');
    if (!grid) return;
    grid.innerHTML = list.map(w => {
      const plugin = pluginTypeById().get(w.widget_type);
      const icon = WIDGET_ICONS[w.widget_type] || (plugin ? esc(plugin.icon || '🔌') : '?');
      const typeLabel = typeLabelOf(w);
      const uses = h.usageOf(w);
      return `
        <div class="content-item rl-item${h.isSelected(w) ? ' is-selected' : ''}" ${h.dragAttrs(w)}>
          ${h.selectBox(w)}
          <div class="content-item-preview" style="display:flex;align-items:center;justify-content:center;flex-direction:column;gap:4px">
            <span style="font-size:36px">${icon}</span>
          </div>
          <div class="content-item-body">
            <div class="content-item-name">${escAttr(w.name)}</div>
            <div class="content-item-size">${escAttr(typeLabel)} · ${escAttr(uses ? tn('widget.lib.used_n', uses) : t('widget.lib.unused_badge'))}</div>
            ${h.folderLine(w)}
          </div>
          <div class="content-item-actions">
            <button class="btn btn-secondary btn-sm" data-edit-widget="${escAttr(w.id)}">${t('common.edit')}</button>
            <button class="btn btn-secondary btn-sm btn-icon-only" ${canWrite() ? '' : 'hidden'} data-duplicate-widget="${escAttr(w.id)}" title="${escAttr(t('widget.duplicate_hint'))}" aria-label="${escAttr(t('widget.duplicate'))}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
            <button class="btn btn-secondary btn-sm btn-icon-only" data-history-widget="${escAttr(w.id)}" title="${t('history.button')}" aria-label="${t('history.button')}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg></button>
            <button class="btn btn-danger btn-sm btn-icon-only" ${canWrite() ? '' : 'hidden'} data-delete-widget="${escAttr(w.id)}" title="${t('common.delete')}" aria-label="${t('common.delete')}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
          </div>
          <div data-approval-widget="${escAttr(w.id)}" style="padding:0 12px 10px"></div>
        </div>
      `;
    }).join('');

    // Draft / review state per card. Only widgets with a pending draft or open submission render
    // anything beyond History, so the grid stays quiet when approval is off.
    for (const w of list) {
      const host = grid.querySelector(`[data-approval-widget="${CSS.escape(w.id)}"]`);
      if (host) renderApprovalBar(host, { type: 'widget', id: w.id, name: w.name, onChanged: () => loadWidgets() }).then(() => {
        // Hide the History button the bar renders; the card already has one.
        const hb = host.querySelector('[data-history]'); if (hb) hb.remove();
        if (!host.textContent.trim()) host.style.display = 'none';
      });
    }
    grid.onclick = async (e) => {
      /*
       * Duplicate: an independent copy (same type and settings, same workspace), opened straight in
       * its editor — one menu per screen without typing the first one in again. The server copies
       * the LIVE config, never a pending draft, and rebuilds a template widget through its template.
       */
      const dupBtn = e.target.closest('[data-duplicate-widget]');
      if (dupBtn) {
        const src = widgets.find(x => x.id === dupBtn.dataset.duplicateWidget);
        dupBtn.disabled = true;
        try {
          const copy = await API(`/widgets/${encodeURIComponent(dupBtn.dataset.duplicateWidget)}/duplicate`, {
            method: 'POST',
            body: JSON.stringify({ name: src ? t('widget.copy_name', { name: src.name }).slice(0, 120) : undefined }),
          });
          showToast(t('widget.toast.duplicated', { name: copy.name }), 'success');
          // #796: the copy is filed beside its source (organisational only).
          const srcFolder = src ? h.folderIdOf(src) : null;
          if (srcFolder && copy && copy.id) { try { await api.moveLibraryItems('widget', [copy.id], srcFolder); } catch (_) { /* stays at the root */ } }
          await loadWidgets();
          const edit = document.querySelector(`#widgetGrid [data-edit-widget="${CSS.escape(copy.id)}"]`);
          if (edit) { edit.scrollIntoView({ block: 'center' }); edit.click(); }
        } catch (err) {
          showToast(err.message, 'error');
          dupBtn.disabled = false;
        }
        return;
      }
      const histBtn = e.target.closest('[data-history-widget]');
      if (histBtn) {
        const w = widgets.find(x => x.id === histBtn.dataset.historyWidget);
        openHistoryModal('widget', histBtn.dataset.historyWidget, { name: w?.name, onChanged: () => loadWidgets() });
        return;
      }
      const editBtn = e.target.closest('[data-edit-widget]');
      if (editBtn) {
        return editWidget(editBtn.dataset.editWidget);
      }
      const deleteBtn = e.target.closest('[data-delete-widget]');
      if (deleteBtn) {
        const w = widgets.find(x => x.id === deleteBtn.dataset.deleteWidget);
        const label = w ? w.name : t('widget.this_widget');
        if (!(await confirmDialog({ message: t('widget.confirm_delete', { name: label }), danger: true }))) return;
        try {
          await API(`/widgets/${deleteBtn.dataset.deleteWidget}`, { method: 'DELETE' });
          showToast(t('widget.toast.deleted'), 'success');
          loadWidgets();
        } catch (err) { showToast(err.message, 'error'); }
      }
    };
  }

  /*
   * ⚠️ ONLY THE NEWEST RENDER MAY FINISH. Everything above is synchronous and belongs to this render's
   * DOM; the library (and with it the grid's click handler) is mounted only after loadPluginTypes()
   * resolves. When the page renders twice in a row, the OLDER render's wait could resolve last and
   * mount ITS closures onto the NEWER render's DOM: Edit then set the old render's editingWidget,
   * Save (bound by the new render) saw none and POSTed a new widget with no type, which the server
   * refused. Every save failed until the page was left. Found by the news widget editor e2e test.
   */
  const renderToken = {};
  container.__stWidgetsRender = renderToken;
  loadPluginTypes().then(async () => {
    if (container.__stWidgetsRender !== renderToken) return;   // a newer render owns the page now
    mountLibrary();
    await loadWidgets();
    if (container.__stWidgetsRender !== renderToken || !container.querySelector('#widgetModal')) return;
    const editId = new URLSearchParams(window.location.hash.split('?')[1]).get('edit');
    if (editId) {
      history.replaceState(null, '', '#/widgets');
      await editWidget(editId);
    }
  });
}

export function cleanup() {}
