import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { esc, canWrite, readOnlyNote } from '../utils.js';
import { t, getAvailableLanguages } from '../i18n.js';
import { pluginFieldsHtml, readPluginFields } from '../lib/plugin-fields.js';
import { confirmDialog } from '../components/library/dialog.js';

/*
 * Data Sources: connect a calendar, the weather, a Google Sheet, any REST API, a CSV file, a
 * news/status feed, or a table typed in right here — then bind the values into slides with
 * {{ds:slug.key}}.
 *
 * Two rules drive the layout:
 *   1. START FROM THE OUTCOME. Creating a source opens a gallery that says what each connector is
 *      FOR ("menus, price lists, KPIs"), not how it works; the form comes second.
 *   2. SHOW THE REAL DATA. A test (and every card's variables drawer) lists the actual keys with
 *      their current values, click to copy — nobody should have to guess what "row3_price" holds.
 *      The old drawer showed ten hardcoded iCal keys for every source.
 */

let dataSourcesList = [];
let pluginDsTypes = [];

// Type catalogue. `accent` tints the icon tile; `tag` is a small marketing badge on the gallery.
const TYPES = [
  { type: 'sheets', accent: '#16a34a', tag: 'popular', icon: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M4 15h16M10 3v18"/>' },
  { type: 'rest', accent: '#8b5cf6', icon: '<path d="M8 4c-2 0-3 1-3 3v2c0 1.5-1 2.5-2 3 1 .5 2 1.5 2 3v2c0 2 1 3 3 3M16 4c2 0 3 1 3 3v2c0 1.5 1 2.5 2 3-1 .5-2 1.5-2 3v2c0 2-1 3-3 3"/><circle cx="12" cy="12" r="1"/>' },
  { type: 'ical', accent: '#3b82f6', icon: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="M8 14h3v3H8z"/>' },
  { type: 'weather', accent: '#f59e0b', tag: 'no_setup', icon: '<circle cx="8" cy="9" r="3"/><path d="M8 2v1.5M2.5 9H1M3.8 4.8l1 1M12.2 4.8l-1 1"/><path d="M9 19h9a3.5 3.5 0 0 0 0-7 5 5 0 0 0-9.6 1.4A3 3 0 0 0 9 19z"/>' },
  { type: 'table', accent: '#ec4899', tag: 'no_setup', icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 14h18M9 9v11"/><path d="M15 16.5l1.5-1.5 2 2"/>' },
  { type: 'csv', accent: '#14b8a6', icon: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M8 13h8M8 17h5"/>' },
  { type: 'rss', accent: '#f97316', icon: '<path d="M5 11a8 8 0 0 1 8 8M5 5a14 14 0 0 1 14 14"/><circle cx="6" cy="18" r="1.5"/>' },
  // Point of sale (docs/pos-menus.md). Generic till / shop-bag icons: never a provider's logo.
  { type: 'square', accent: '#0f766e', icon: '<rect x="3" y="11" width="18" height="10" rx="2"/><path d="M6 11V5h12v6M9 8h6M7 15h2M11 15h2M15 15h2M7 18h10"/>' },
  { type: 'shopify', accent: '#65a30d', icon: '<path d="M5 8h14l-1 12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/>' },
  // Home Assistant entity states, read-only (docs/home-assistant.md). A generic house, not their logo.
  { type: 'homeassistant', accent: '#0ea5e9', icon: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><circle cx="12" cy="14" r="2"/><path d="M12 16v4"/>' },
];
const POS_TYPES = new Set(['square', 'shopify']);
const PLUGIN_ICON = '<path d="M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0zM12 16v5"/>';
const typeMeta = (type) => TYPES.find((x) => x.type === type) || { type, accent: '#64748b', icon: PLUGIN_ICON };
const typeLabel = (type) => {
  if (TYPES.some((x) => x.type === type)) return t(`data_sources.kind.${type}`);
  const p = pluginDsTypes.find((x) => x.type === type);
  return (p && (p.label || p.type)) || type;
};
const iconSvg = (type, size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${typeMeta(type).icon}</svg>`;
const iconTile = (type, cls = '') => `<span class="ds-icon ${cls}" style="--ds-accent:${typeMeta(type).accent}">${iconSvg(type)}</span>`;

// Types whose data is rows and columns (lib/data-sources/tabular.js on the server).
const TABULAR = new Set(['sheets', 'csv', 'table', 'rest', 'square', 'shopify']);

export async function render(container) {
  container.innerHTML = `
    <div class="ds-page">
      <header class="ds-hero">
        <div>
          <h1>${esc(t('data_sources.title'))}</h1>
          <p>${esc(t('data_sources.subtitle2'))}</p>
        </div>
        <button id="newDataSourceBtn" class="btn btn-primary ds-cta" ${canWrite() ? '' : 'hidden'}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
          <span>${esc(t('data_sources.connect'))}</span>
        </button>
      </header>
      ${readOnlyNote()}
      <div id="dataSourcesContainer"><div class="ds-loading"><span class="spinner"></span></div></div>
    </div>
  `;
  document.getElementById('newDataSourceBtn').onclick = () => openEditModal(null);
  try {
    const r = await api.getDataSourcePluginTypes();
    pluginDsTypes = Array.isArray(r && r.types) ? r.types : [];
  } catch {
    pluginDsTypes = [];
  }
  await loadDataSources();
}

async function loadDataSources() {
  const container = document.getElementById('dataSourcesContainer');
  if (!container) return;
  try {
    dataSourcesList = await api.getDataSources();
    renderDataSourcesList(container);
  } catch (err) {
    container.innerHTML = `
      <div class="ds-alert ds-alert-error">
        <strong>${esc(t('data_sources.failed_load'))}</strong>
        <span>${esc(err.message)}</span>
      </div>`;
  }
}

// ─── gallery (empty state + step 1 of "Connect data") ──────────────────────────
function galleryHtml() {
  const tiles = TYPES.map((m) => `
    <button type="button" class="ds-tile" data-pick="${m.type}" style="--ds-accent:${m.accent}">
      ${iconTile(m.type)}
      <span class="ds-tile-text">
        <span class="ds-tile-title">${esc(t(`data_sources.kind.${m.type}`))}
          ${m.tag ? `<span class="ds-tag">${esc(t(`data_sources.tag.${m.tag}`))}</span>` : ''}</span>
        <span class="ds-tile-pitch">${esc(t(`data_sources.pitch.${m.type}`))}</span>
      </span>
    </button>`).join('');
  const plugins = pluginDsTypes.map((p) => `
    <button type="button" class="ds-tile" data-pick="${esc(p.type)}" style="--ds-accent:#64748b">
      ${iconTile(p.type)}
      <span class="ds-tile-text">
        <span class="ds-tile-title">${esc(p.label || p.type)} <span class="ds-tag ds-tag-muted">${esc(t('data_sources.tag.plugin'))}</span></span>
        <span class="ds-tile-pitch">${esc(p.description || t('data_sources.pitch.plugin'))}</span>
      </span>
    </button>`).join('');
  return `<div class="ds-gallery">${tiles}${plugins}</div>`;
}

function renderDataSourcesList(container) {
  if (!dataSourcesList.length) {
    container.innerHTML = `
      <section class="ds-empty">
        <h2>${esc(t('data_sources.empty_title2'))}</h2>
        <p>${esc(t('data_sources.empty_desc2'))}</p>
        ${canWrite() ? galleryHtml() : ''}
        <div class="ds-how">
          <div><b>1</b><span>${esc(t('data_sources.how1'))}</span></div>
          <div><b>2</b><span>${esc(t('data_sources.how2'))}</span></div>
          <div><b>3</b><span>${esc(t('data_sources.how3'))}</span></div>
        </div>
      </section>`;
    container.querySelectorAll('[data-pick]').forEach((b) => { b.onclick = () => openEditModal(null, b.dataset.pick); });
    return;
  }

  container.innerHTML = `<div class="ds-grid">${dataSourcesList.map(renderDataSourceCard).join('')}</div>`;

  container.querySelectorAll('[data-act="refresh"]').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      btn.classList.add('is-busy');
      try {
        const r = await api.refreshDataSource(btn.dataset.id);
        if (r && r.last_status === 'error') showToast(r.last_error || t('common.error'), 'error');
        else showToast(syncResultMessage(r), 'success');
        await loadDataSources();
        // #940: the slide images download after the answer; refresh the card until the pass ends.
        if (r && r.images_pending) pollImagePass(btn.dataset.id);
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.classList.remove('is-busy');
      }
    };
  });
  container.querySelectorAll('[data-act="edit"]').forEach((btn) => {
    btn.onclick = () => {
      const ds = dataSourcesList.find((x) => x.id === btn.dataset.id);
      if (ds) openEditModal(ds);
    };
  });
  container.querySelectorAll('[data-act="del"]').forEach((btn) => {
    btn.onclick = async () => {
      const ds = dataSourcesList.find((x) => x.id === btn.dataset.id);
      if (!ds) return;
      // Say what goes empty with it, as changing its slug does.
      const refs = await api.getDataSourceReferences(ds.id).catch(() => null);
      const used = usedByText(refs, 'data_sources.delete_used_by');
      if (!(await confirmDialog({ message: t('data_sources.confirm_delete', { name: ds.name }) + (used && '\n\n' + used), danger: true }))) return;
      try {
        await api.deleteDataSource(ds.id);
        showToast(t('data_sources.deleted_ok'), 'success');
        await loadDataSources();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
  container.querySelectorAll('[data-act="toggle-variables"]').forEach((btn) => {
    btn.onclick = () => {
      const ds = dataSourcesList.find((x) => x.id === btn.dataset.id);
      const drawer = document.getElementById(`vars-drawer-${btn.dataset.id}`);
      if (!ds || !drawer) return;
      const open = drawer.hidden;
      drawer.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open && !drawer.dataset.ready) {
        drawer.dataset.ready = '1';
        mountVariables(drawer, ds.slug, ds.data || {}, ds.type, !!(ds.config && ds.config.key_column));
      }
    };
  });
  bindCopy(container);
}

function relTime(sec) {
  if (!sec) return t('data_sources.never_synced');
  const d = Math.max(0, Math.round(Date.now() / 1000 - sec));
  if (d < 45) return t('data_sources.just_now');
  if (d < 3600) return t('data_sources.min_ago', { n: Math.round(d / 60) });
  if (d < 86400) return t('data_sources.hr_ago', { n: Math.round(d / 3600) });
  return new Date(sec * 1000).toLocaleString();
}

function sourceSummary(ds) {
  const c = ds.config || {};
  const host = (u) => { try { return new URL(u).host; } catch { return ''; } };
  switch (ds.type) {
    case 'weather': return `Open-Meteo · ${c.location || (c.latitude != null ? `${c.latitude}, ${c.longitude}` : '')}`;
    case 'sheets': return c.sheet ? `Google Sheets · ${c.sheet}` : 'Google Sheets';
    case 'table': return t('data_sources.summary_table', { r: (c.rows || []).length, c: (c.columns || []).length });
    case 'rest': return `${(c.method || 'GET').toUpperCase()} ${host(c.url)}${c.json_path ? ` · ${c.json_path}` : ''}`;
    case 'square': return `Square${c.environment === 'sandbox' ? ' (Sandbox)' : ''} · ${c.location_name || c.location_id || t('pos.all_locations')}`;
    case 'shopify': return `Shopify · ${c.store_domain || ''}${c.collections ? ` · ${c.collections}` : ''}`;
    case 'homeassistant': return `${host(c.url)} · ${t('home_assistant.n_entities', { n: haEntities(c.entities).length })}`;
    default: return c.url ? String(c.url).replace(/^(https?|webcal):\/\//, '') : t('data_sources.inline_data');
  }
}

/*
 * #940: the last image pass of a source whose fields slides show as photos: how many images it
 * shows and, when some could not be fetched, why (the server's operator-safe words). Those fields
 * keep their last good image, so this is a warning, not an outage.
 */
function imageStatusLine(ds) {
  const st = ds.image_status;
  if (st && typeof st === 'object' && st.running) return `<div class="ds-card-sub" role="status" style="margin:4px 0 0">${esc(t('data_sources.images_running'))}</div>`;
  if (!st || typeof st !== 'object' || !(st.fields > 0)) return '';
  const errs = Array.isArray(st.errors) ? st.errors.slice(0, 5) : [];
  const line = t('data_sources.images_line', { n: Number(st.images) || 0 });
  if (!errs.length) return `<div class="ds-card-sub" style="margin:4px 0 0">${esc(line)}</div>`;
  return `<div class="ds-card-error" role="status" style="background:rgba(202,138,4,.12);border-color:rgba(202,138,4,.4)">
    ${esc(line)} ${esc(t('data_sources.images_warn'))}<ul style="margin:4px 0 0;padding-inline-start:18px">${errs.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>`;
}

function renderDataSourceCard(ds) {
  const st = ds.last_status === 'ok' ? 'ok' : ds.last_status === 'pending' ? 'pending' : 'error';
  // A short state word; the real error is in the box under the meta rows (and the pill's tooltip).
  const stLabel = st === 'ok' ? t('data_sources.status_live') : st === 'pending' ? t('common.pending') : t('data_sources.status_failed');
  const data = ds.data && typeof ds.data === 'object' ? ds.data : {};
  const nVars = Object.keys(data).length;
  const headline = cardHeadline(ds.type, data);
  return `
    <article class="ds-card" style="--ds-accent:${typeMeta(ds.type).accent}">
      <div class="ds-card-head">
        ${iconTile(ds.type)}
        <div class="ds-card-id">
          <h3 title="${esc(ds.name)}">${esc(ds.name)}</h3>
          <div class="ds-card-sub">${esc(typeLabel(ds.type))} · <code>${esc(ds.slug)}</code></div>
        </div>
        <span class="ds-status ds-status-${st}"${st === 'error' && ds.last_error ? ` title="${esc(ds.last_error)}"` : ''}><i></i>${esc(stLabel)}</span>
      </div>
      ${headline ? `<div class="ds-headline">${headline}</div>` : ''}
      <dl class="ds-meta">
        <div><dt>${esc(t('data_sources.source_label2'))}</dt><dd title="${esc(sourceSummary(ds))}">${esc(sourceSummary(ds))}</dd></div>
        <div><dt>${esc(t('data_sources.last_sync_label2'))}</dt><dd>${esc(relTime(ds.last_fetched_at))}</dd></div>
        <div><dt>${esc(t('data_sources.last_changed_label'))}</dt><dd title="${esc(t('data_sources.last_changed_hint'))}">${esc(relTime(ds.updated_at))}</dd></div>
      </dl>
      ${ds.last_error ? `<div class="ds-card-error" role="alert">${esc(ds.last_error)}</div>` : ''}
      ${imageStatusLine(ds)}
      <button class="ds-vars-toggle" data-act="toggle-variables" data-id="${esc(ds.id)}" aria-expanded="false" aria-controls="vars-drawer-${esc(ds.id)}">
        <span>${esc(t('data_sources.variables_n', { n: nVars }))}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      <div id="vars-drawer-${esc(ds.id)}" class="ds-vars-drawer" hidden></div>
      <div class="ds-card-actions">
        <button class="btn btn-sm btn-secondary" data-act="refresh" data-id="${esc(ds.id)}" ${canWrite() ? '' : 'hidden'}>${esc(t('data_sources.sync_now'))}</button>
        <span class="ds-spacer"></span>
        <button class="btn btn-sm btn-secondary" data-act="edit" data-id="${esc(ds.id)}" ${canWrite() ? '' : 'hidden'}>${esc(t('common.edit'))}</button>
        <button class="btn btn-sm btn-danger" data-act="del" data-id="${esc(ds.id)}" ${canWrite() ? '' : 'hidden'}>${esc(t('common.delete'))}</button>
      </div>
    </article>`;
}

/*
 * After "Sync now" the image pass runs on the server in the background: reload the list every few
 * seconds while this source's pass is running, at most ~2.5 minutes (the pass's own time budget).
 */
// One timer PER SOURCE: syncing a second card must not stop watching the first one's pass.
const imagePollTimers = new Map();
function pollImagePass(id, tries = 30) {
  clearTimeout(imagePollTimers.get(id));
  imagePollTimers.delete(id);
  if (tries <= 0) return;
  imagePollTimers.set(id, setTimeout(async () => {
    imagePollTimers.delete(id);
    if (!document.getElementById('dataSourcesContainer')) return;   // left the page
    let list;
    try { list = await api.getDataSources(); } catch (_) { return; }
    const ds = (list || []).find((x) => x.id === id);
    // Still running: ask again without repainting (an open variables drawer stays open).
    if (ds && ds.image_status && ds.image_status.running) { pollImagePass(id, tries - 1); return; }
    await loadDataSources();
  }, 5000));
}

/*
 * What "Sync now" did. A changed source re-renders every slide bound to it, so "synced" alone hides
 * the one thing an operator chasing a reloading slide needs: whether this sync changed anything,
 * and if so which variables. A key that changes on every sync (a timestamp, a request id) is why
 * a slide reloads with "the same" data (#790).
 */
function syncResultMessage(r) {
  if (!r || r.changed !== true) return t('data_sources.synced_unchanged');
  const keys = Array.isArray(r.changed_keys) ? r.changed_keys : [];
  if (!keys.length) return t('data_sources.synced_changed');
  // Only slides that SHOW a changed field reload; a change in an unused field moves nothing.
  if (r.slides_updated === 0) return t('data_sources.synced_changed_keys_unused', { keys: keys.join(', ') });
  return t('data_sources.synced_changed_keys', { keys: keys.join(', ') });
}

/* A glanceable line of the live data on each card — what the screen is showing right now. */
function cardHeadline(type, d) {
  const kv = (label, value) => (value === undefined || value === null || value === '' ? '' : `<span class="ds-hl"><em>${esc(label)}</em>${esc(String(value))}</span>`);
  if (type === 'weather' && d.temperature != null) return kv(d.location || '', `${d.icon || ''} ${d.temperature}°${d.units || ''} · ${d.condition || ''}`);
  if (type === 'ical' && d.status) return kv(d.status, d.status_detail || d.next_title || '');
  if (type === 'rss' && d.item1_title) return kv(t('data_sources.hl_latest'), d.item1_title);
  if (type === 'homeassistant' && d.entity_count != null) return kv(t('home_assistant.n_entities', { n: d.entity_count }), d.missing ? t('home_assistant.hl_missing', { ids: d.missing }) : t('home_assistant.hl_all_found'));
  if (TABULAR.has(type) && d.row_count != null) return kv(t('data_sources.hl_rows', { n: d.row_count }), d.columns || '');
  return '';
}

// ─── variables list: real keys, real values, click to copy ────────────────────
function tagFor(slug, key) { return `{{ds:${slug || 'slug'}.${key}}}`; }
// The key-column hint, in this source's own slug ("menu" until there is one).
function keyHint(slug) { return t('data_sources.key_column_hint', { a: tagFor(slug || 'menu', 'latte_price'), b: tagFor(slug || 'menu', 'row3_price') }); }

// Mirrors toSlug() in server/routes/data-sources.js. Accents are folded first ("Café" → cafe,
// not caf); a letter with no ASCII form is still dropped, and the server falls back to "source".
const FOLD = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };
function toSlug(str) {
  return String(str || '').toLowerCase().trim()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[ßæœøłđðþı]/g, (ch) => FOLD[ch])
    .replace(/[^\w\s-]/g, '').replace(/[\s_-]+/g, '_').replace(/^_|_$/g, '');
}

function mountVariables(host, slug, data, type, hasKey) {
  const keys = Object.keys(data || {});
  if (!keys.length) {
    host.innerHTML = `<p class="ds-muted">${esc(t('data_sources.no_data_yet'))}</p>`;
    return;
  }
  host.innerHTML = `
    ${keys.length > 12 ? `<input type="search" class="input ds-var-search" placeholder="${esc(t('data_sources.search_vars', { n: keys.length }))}" aria-label="${esc(t('data_sources.search_vars', { n: keys.length }))}">` : ''}
    <p class="ds-hint">${esc(t('data_sources.copy_as', { tag: tagFor(slug, 'KEY') }))}</p>
    ${TABULAR.has(type) && !POS_TYPES.has(type) && !hasKey && 'row_count' in data ? `<p class="ds-hint">${esc(t('data_sources.tip_lookup'))}</p>` : ''}
    <div class="ds-var-list" role="list"></div>
    <p class="ds-muted ds-var-more" hidden></p>`;
  const list = host.querySelector('.ds-var-list');
  const more = host.querySelector('.ds-var-more');
  const paint = (q) => {
    const needle = String(q || '').trim().toLowerCase();
    const hits = needle ? keys.filter((k) => k.includes(needle) || String(data[k]).toLowerCase().includes(needle)) : keys;
    const shown = hits.slice(0, 150);
    list.innerHTML = shown.map((k) => {
      const v = data[k];
      const vs = v === null || v === undefined ? '' : String(v);
      return `<div class="ds-var" role="listitem">
        <button type="button" class="ds-var-tag" data-copy="${esc(tagFor(slug, k))}" title="${esc(t('data_sources.copy_tag'))}: ${esc(tagFor(slug, k))}">${esc(k)}</button>
        <span class="ds-var-val${vs ? '' : ' is-empty'}" title="${esc(vs.slice(0, 500))}">${esc(vs ? vs.slice(0, 160) : t('data_sources.empty_value'))}</span>
      </div>`;
    }).join('') || `<p class="ds-muted">${esc(t('data_sources.no_match'))}</p>`;
    more.hidden = hits.length <= shown.length;
    more.textContent = t('data_sources.more_vars', { n: hits.length - shown.length });
  };
  paint('');
  const search = host.querySelector('.ds-var-search');
  if (search) search.oninput = () => paint(search.value);
  bindCopy(host);
}

function copyText(text) {
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch { /* nothing more to try */ }
    ta.remove();
  };
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).catch(fallback);
  fallback();
  return Promise.resolve();
}

function bindCopy(root) {
  root.querySelectorAll('[data-copy]').forEach((b) => {
    if (b.dataset.bound) return;
    b.dataset.bound = '1';
    b.onclick = () => copyText(b.dataset.copy).then(() => {
      showToast(t('data_sources.tag_copied'), 'info');
      b.classList.add('is-copied');
      setTimeout(() => b.classList.remove('is-copied'), 900);
    });
  });
}

// ─── Create / Edit modal ───────────────────────────────────────────────────────
const field = (label, control, hint, cls = '') => `
  <label class="ds-field ${cls}">
    <span class="ds-label">${label}</span>
    ${control}
    ${hint ? `<span class="ds-field-hint">${hint}</span>` : ''}
  </label>`;
const opt = (value, label, cur) => `<option value="${esc(value)}" ${String(cur) === String(value) ? 'selected' : ''}>${esc(label)}</option>`;
const langOptions = (cur) => getAvailableLanguages().map((l) => opt(l.code, l.name, cur || 'en')).join('');
// #667: weather words come in the languages the server has files for (GET /weather-languages), which include
// some the dashboard itself isn't translated into, like Danish. Fetched once; until it answers (or if it
// can't), the dashboard's own languages are offered. The saved choice is always kept in the list.
let weatherLangs = null;
function loadWeatherLanguages() {
  if (!weatherLangs) weatherLangs = api.get('/data-sources/weather-languages').then((r) => r.languages).catch(() => null);
  return weatherLangs;
}
function languageName(code) {
  try {
    const n = new Intl.DisplayNames([code], { type: 'language' }).of(code);
    return n ? n.charAt(0).toLocaleUpperCase(code) + n.slice(1) : code;
  } catch { return code; }
}
const weatherLangOptions = (codes, cur) => {
  const list = (codes || getAvailableLanguages().map((l) => l.code)).slice();
  if (cur && !list.includes(cur)) list.push(cur);
  return list.map((c) => ({ c, n: languageName(c) })).sort((a, b) => a.n.localeCompare(b.n))
    .map(({ c, n }) => opt(c, n, cur || 'en')).join('');
};
const intervalSelect = (id, cur, choices) => `<select id="${id}" class="input">${choices.map((m) => opt(m, t(`data_sources.every_${m}`), cur || 15)).join('')}</select>`;

function formHtml(type, cfg, isEdit) {
  const v = (k, d = '') => esc(cfg[k] == null ? d : cfg[k]);
  // Stored secrets come back blank (redacted); say one is saved only where it really is — the
  // auth type it was saved under — or an operator switching auth thinks a key is already there.
  const savedSecret = (forAuth) => (isEdit && cfg.auth_type === forAuth ? t('data_sources.secret_saved') : '');
  switch (type) {
    case 'sheets': return `
      <div class="ds-callout">
        <b>${esc(t('data_sources.sheets_steps_title'))}</b>
        <ol><li>${esc(t('data_sources.sheets_step1'))}</li><li>${esc(t('data_sources.sheets_step2'))}</li><li>${esc(t('data_sources.sheets_step3'))}</li></ol>
      </div>
      ${field(esc(t('data_sources.sheets_url')) + ' *', `<input id="f_url" class="input" type="url" autocomplete="off" spellcheck="false" placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=0" value="${v('url')}">`, `<span id="f_url_status">${esc(t('data_sources.sheets_url_hint'))}</span>`)}
      <div class="ds-row2">
        ${field(esc(t('data_sources.sheets_tab')), `<input id="f_sheet" class="input" maxlength="100" placeholder="${esc(t('data_sources.sheets_tab_ph'))}" value="${v('sheet')}">`)}
        ${field(esc(t('data_sources.sheets_range')), `<input id="f_range" class="input" maxlength="20" placeholder="A1:D50" value="${v('range')}">`)}
      </div>
      ${tableOptions(cfg, [5, 15, 60])}`;
    case 'rest': return `
      <div class="ds-row-url">
        ${field(esc(t('data_sources.method')), `<select id="f_method" class="input">${opt('GET', 'GET', cfg.method || 'GET')}${opt('POST', 'POST', cfg.method)}</select>`, '', 'ds-method')}
        ${field(esc(t('data_sources.api_url')) + ' *', `<input id="f_url" class="input" type="url" autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1/stats" value="${v('url')}">`)}
      </div>
      ${field(esc(t('data_sources.body')), `<textarea id="f_body" class="input ds-mono" rows="3" spellcheck="false" placeholder='{"query": "open tickets"}'>${v('body')}</textarea>`, esc(t('data_sources.body_hint')), 'ds-post-only')}
      <fieldset class="ds-fieldset">
        <legend>${esc(t('data_sources.auth'))}</legend>
        <div class="ds-seg" role="radiogroup" aria-label="${esc(t('data_sources.auth'))}">
          ${['none', 'bearer', 'header', 'basic'].map((a) => `<label><input type="radio" name="f_auth" value="${a}" ${(cfg.auth_type || 'none') === a ? 'checked' : ''}><span>${esc(t(`data_sources.auth_${a}`))}</span></label>`).join('')}
        </div>
        <div class="ds-auth" data-auth="bearer">${field(esc(t('data_sources.token')), `<input id="f_token_b" class="input" type="password" autocomplete="new-password" placeholder="${esc(savedSecret('bearer'))}">`)}</div>
        <div class="ds-auth ds-row2" data-auth="header">
          ${field(esc(t('data_sources.header_name')), `<input id="f_header" class="input" placeholder="X-API-Key" value="${v('auth_header')}">`)}
          ${field(esc(t('data_sources.header_value')), `<input id="f_token_h" class="input" type="password" autocomplete="new-password" placeholder="${esc(savedSecret('header'))}">`)}
        </div>
        <div class="ds-auth ds-row2" data-auth="basic">
          ${field(esc(t('data_sources.username')), `<input id="f_user" class="input" autocomplete="off" value="${v('auth_username')}">`)}
          ${field(esc(t('data_sources.password')), `<input id="f_pass" class="input" type="password" autocomplete="new-password" placeholder="${esc(savedSecret('basic'))}">`)}
        </div>
        <p class="ds-field-hint ds-lock">${esc(t('data_sources.secret_note'))}</p>
      </fieldset>
      <div class="ds-row2">
        ${field(esc(t('data_sources.json_path')), `<input id="f_path" class="input ds-mono" spellcheck="false" placeholder="data.items" value="${v('json_path')}">`, esc(t('data_sources.json_path_hint')))}
        ${field(esc(t('data_sources.format')), `<select id="f_format" class="input">${opt('auto', t('data_sources.format_auto'), cfg.response_format || 'auto')}${opt('json', 'JSON', cfg.response_format)}${opt('csv', 'CSV', cfg.response_format)}</select>`)}
      </div>
      ${tableOptions(cfg, [1, 5, 15, 60], true)}`;
    case 'csv': return `
      ${field(esc(t('data_sources.csv_url')) + ' *', `<input id="f_url" class="input" type="url" autocomplete="off" spellcheck="false" placeholder="https://example.com/export/menu.csv" value="${v('url')}">`, esc(t('data_sources.csv_url_hint')))}
      ${field(esc(t('data_sources.delimiter')), `<select id="f_delim" class="input">${[['auto', t('data_sources.delim_auto')], [',', t('data_sources.delim_comma')], [';', t('data_sources.delim_semicolon')], ['tab', t('data_sources.delim_tab')], ['|', t('data_sources.delim_pipe')]].map(([a, b]) => opt(a, b, cfg.delimiter || 'auto')).join('')}</select>`)}
      ${tableOptions(cfg, [1, 5, 15, 60])}`;
    case 'rss': return `
      ${field(esc(t('data_sources.feed_url')) + ' *', `<input id="f_url" class="input" type="url" autocomplete="off" spellcheck="false" placeholder="https://www.githubstatus.com/history.rss" value="${v('url')}">`, esc(t('data_sources.feed_url_hint')))}
      <div class="ds-row3">
        ${field(esc(t('data_sources.max_items')), `<input id="f_items" class="input" type="number" min="1" max="50" value="${v('max_items', 10)}">`)}
        ${field(esc(t('data_sources.summary_chars')), `<input id="f_chars" class="input" type="number" min="40" max="1000" step="20" value="${v('summary_chars', 200)}">`)}
        ${field(esc(t('data_sources.interval_label')), intervalSelect('f_interval', cfg.interval_min, [5, 15, 60]))}
      </div>
      <div class="ds-row2">
        ${field(esc(t('data_sources.language_label2')), `<select id="f_locale" class="input">${langOptions(cfg.locale)}</select>`)}
        ${field(esc(t('data_sources.timezone_label')), `<input id="f_tz" class="input" value="${v('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')}">`)}
      </div>`;
    case 'table': return `
      <p class="ds-field-hint">${esc(t('data_sources.table_hint'))}</p>
      <div class="ds-grid-editor" id="f_grid"></div>
      <div class="ds-grid-tools">
        <button type="button" class="btn btn-sm btn-secondary" id="f_addrow">${esc(t('data_sources.add_row'))}</button>
        <button type="button" class="btn btn-sm btn-secondary" id="f_addcol">${esc(t('data_sources.add_col'))}</button>
        <span class="ds-spacer"></span>
        <span class="ds-muted" id="f_gridsize"></span>
      </div>
      ${field(esc(t('data_sources.key_column')), `<select id="f_key" class="input"></select>`, `<span class="ds-key-hint">${esc(keyHint())}</span>`)}`;
    case 'square': return `
      <div class="ds-callout">
        <b>${esc(t('pos.square_steps_title'))}</b>
        <ol><li>${esc(t('pos.square_step1'))}</li><li>${esc(t('pos.square_step2'))}</li><li>${esc(t('pos.square_step3'))}</li></ol>
        <span class="ds-field-hint">${esc(t('pos.square_token_note'))}</span>
      </div>
      <div class="ds-row2">
        ${field(esc(t('pos.square_token')) + (isEdit ? '' : ' *'), `<input id="f_token" class="input" type="password" autocomplete="new-password" spellcheck="false" placeholder="${esc(isEdit ? t('data_sources.secret_saved') : 'EAAA…')}">`)}
        ${field(esc(t('pos.environment')), `<select id="f_env" class="input">${opt('production', t('pos.env_production'), cfg.environment || 'production')}${opt('sandbox', t('pos.env_sandbox'), cfg.environment)}</select>`)}
      </div>
      ${field(esc(t('pos.location')), `<select id="f_location" class="input">${opt('', t('pos.all_locations'), cfg.location_id || '')}${cfg.location_id ? opt(cfg.location_id, cfg.location_name || cfg.location_id, cfg.location_id) : ''}</select>`, esc(t('pos.location_hint')))}
      <p class="ds-field-hint ds-lock">${esc(t('pos.secret_note'))}</p>
      ${posOptions(cfg)}`;
    case 'shopify': {
      const mode = cfg.connect_with === 'client_credentials' ? 'client_credentials' : 'token';
      return `
      <div class="ds-callout">
        <b>${esc(t('pos.shopify_steps_title'))}</b>
        <ol><li>${esc(t('pos.shopify_step1'))}</li><li>${esc(t('pos.shopify_step2'))}</li><li>${esc(t('pos.shopify_step3'))}</li></ol>
      </div>
      ${field(esc(t('pos.store_domain')) + ' *', `<input id="f_store" class="input" autocomplete="off" spellcheck="false" placeholder="my-cafe.myshopify.com" value="${v('store_domain')}">`, `<span id="f_store_status">${esc(t('pos.store_domain_hint'))}</span>`)}
      <fieldset class="ds-fieldset">
        <legend>${esc(t('pos.connect_with'))}</legend>
        <div class="ds-seg" role="radiogroup" aria-label="${esc(t('pos.connect_with'))}">
          ${['token', 'client_credentials'].map((m) => `<label><input type="radio" name="f_connect" value="${m}" ${mode === m ? 'checked' : ''}><span>${esc(t(`pos.connect_${m}`))}</span></label>`).join('')}
        </div>
        <div class="ds-auth" data-auth="token">${field(esc(t('pos.admin_token')), `<input id="f_token" class="input" type="password" autocomplete="new-password" spellcheck="false" placeholder="${esc(isEdit && mode === 'token' ? t('data_sources.secret_saved') : 'shpat_…')}">`, esc(t('pos.admin_token_hint')))}</div>
        <div class="ds-auth ds-row2" data-auth="client_credentials">
          ${field(esc(t('pos.client_id')), `<input id="f_client_id" class="input" autocomplete="off" spellcheck="false" value="${v('client_id')}">`)}
          ${field(esc(t('pos.client_secret')), `<input id="f_client_secret" class="input" type="password" autocomplete="new-password" placeholder="${esc(isEdit && mode === 'client_credentials' ? t('data_sources.secret_saved') : '')}">`)}
        </div>
        <p class="ds-field-hint ds-lock">${esc(t('pos.shopify_scope_note'))}</p>
      </fieldset>
      <div class="ds-row2">
        ${field(esc(t('pos.collections')), `<input id="f_collections" class="input" list="f_collections_list" autocomplete="off" spellcheck="false" placeholder="hot-drinks, pastries" value="${esc(listText(cfg.collections))}"><datalist id="f_collections_list"></datalist>`, esc(t('pos.collections_hint')))}
        ${field(esc(t('pos.tag')), `<input id="f_tag" class="input" maxlength="80" placeholder="${esc(t('pos.tag_ph'))}" value="${v('tag')}">`, esc(t('pos.tag_hint')))}
      </div>
      ${posOptions(cfg)}`;
    }
    case 'homeassistant': return `
      <div class="ds-callout">
        <b>${esc(t('home_assistant.steps_title'))}</b>
        <ol><li>${esc(t('home_assistant.step1'))}</li><li>${esc(t('home_assistant.step2'))}</li><li>${esc(t('home_assistant.step3'))}</li></ol>
      </div>
      ${field(esc(t('home_assistant.url')) + ' *', `<input id="f_url" class="input" type="url" autocomplete="off" spellcheck="false" placeholder="http://homeassistant.local:8123" value="${v('url')}">`, esc(t('home_assistant.url_hint')))}
      ${field(esc(t('home_assistant.token')) + (isEdit ? '' : ' *'), `<input id="f_token" class="input" type="password" autocomplete="new-password" spellcheck="false" placeholder="${esc(isEdit ? t('data_sources.secret_saved') : '')}">`, esc(t('home_assistant.token_hint')))}
      ${field(esc(t('home_assistant.entities')) + ' *', `<textarea id="f_entities" class="input ds-mono" rows="4" spellcheck="false" placeholder="sensor.kitchen_temperature&#10;weather.home&#10;person.alex">${esc(haEntities(cfg.entities).join('\n'))}</textarea>`, esc(t('home_assistant.entities_hint')))}
      ${field(esc(t('data_sources.interval_label')), intervalSelect('f_interval', cfg.interval_min || 5, [1, 5, 15, 60]))}
      <p class="ds-field-hint ds-lock">${esc(t('home_assistant.secret_note'))}</p>`;
    default: return '';
  }
}

/* "a.b, c.d" or ['a.b'] as a list (server: lib/data-sources/homeassistant-resolver.js entityList). */
const haEntities = (v) => (Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);

const listText = (v) => (Array.isArray(v) ? v.join(', ') : String(v || ''));

/* The menu options both point-of-sale sources share (server lib/data-sources/pos-common.js). */
function posOptions(cfg) {
  const open = cfg.include_sections || cfg.exclude_sections || cfg.hide_sold_out || (cfg.variations && cfg.variations !== 'columns') || cfg.price_format === 'number' || cfg.locale;
  return `
    <details class="ds-adv" ${open ? 'open' : ''}>
      <summary>${esc(t('pos.menu_options'))}</summary>
      <div class="ds-adv-body">
        <div class="ds-row2">
          ${field(esc(t('pos.include_sections')), `<input id="f_include" class="input" placeholder="${esc(t('pos.include_ph'))}" value="${esc(listText(cfg.include_sections))}">`, esc(t('pos.include_hint')))}
          ${field(esc(t('pos.exclude_sections')), `<input id="f_exclude" class="input" placeholder="${esc(t('pos.exclude_ph'))}" value="${esc(listText(cfg.exclude_sections))}">`)}
        </div>
        <div class="ds-row3">
          ${field(esc(t('pos.variations')), `<select id="f_variations" class="input">${['columns', 'rows', 'first'].map((m) => opt(m, t(`pos.variations_${m}`), cfg.variations || 'columns')).join('')}</select>`)}
          ${field(esc(t('pos.price_format')), `<select id="f_price_format" class="input">${opt('currency', t('pos.price_currency'), cfg.price_format || 'currency')}${opt('number', t('pos.price_number'), cfg.price_format)}</select>`)}
          ${field(esc(t('pos.locale')), `<input id="f_locale" class="input" maxlength="20" spellcheck="false" placeholder="${esc(t('pos.locale_ph'))}" value="${esc(cfg.locale || '')}">`)}
        </div>
        <div class="ds-row3">
          <label class="ds-check"><input type="checkbox" id="f_hide_sold_out" ${cfg.hide_sold_out ? 'checked' : ''}><span>${esc(t('pos.hide_sold_out'))}</span></label>
          ${field(esc(t('data_sources.interval_label')), intervalSelect('f_interval', cfg.interval_min || 5, [5, 15, 60]))}
          ${field(esc(t('data_sources.max_rows')), `<input id="f_maxrows" class="input" type="number" min="1" max="100" placeholder="100" value="${esc(cfg.max_rows || '')}">`)}
        </div>
        <p class="ds-field-hint">${esc(t('pos.variations_hint'))}</p>
        <p class="ds-field-hint">${esc(t('pos.sync_note'))}</p>
      </div>
    </details>`;
}

/* Options every table-shaped source shares: header row, key column (lookup), refresh. */
function tableOptions(cfg, intervals, restShape = false) {
  return `
    <details class="ds-adv" ${cfg.key_column || cfg.header_row === false || cfg.max_rows ? 'open' : ''}>
      <summary>${esc(t('data_sources.table_options'))}</summary>
      <div class="ds-adv-body">
        ${field(esc(t('data_sources.key_column')), `<input id="f_key" class="input" list="f_key_list" autocomplete="off" placeholder="${esc(t('data_sources.key_column_ph'))}" value="${esc(cfg.key_column || '')}"><datalist id="f_key_list"></datalist>`, `<span class="ds-key-hint">${esc(keyHint())}</span>`)}
        <div class="ds-row3">
          ${restShape
            ? field(esc(t('data_sources.shape')), `<select id="f_shape" class="input">${opt('auto', t('data_sources.shape_auto'), cfg.shape || 'auto')}${opt('table', t('data_sources.shape_table'), cfg.shape)}${opt('object', t('data_sources.shape_object'), cfg.shape)}</select>`)
            : field(esc(t('data_sources.max_rows')), `<input id="f_maxrows" class="input" type="number" min="1" max="100" placeholder="100" value="${esc(cfg.max_rows || '')}">`)}
          ${field(esc(t('data_sources.interval_label')), intervalSelect('f_interval', cfg.interval_min, intervals))}
          <label class="ds-check"><input type="checkbox" id="f_header_row" ${cfg.header_row === false ? '' : 'checked'}><span>${esc(t('data_sources.header_row'))}</span></label>
        </div>
      </div>
    </details>`;
}

function icalFormHtml(cfg) {
  return `
    ${field(esc(t('data_sources.url_label')), `<input type="text" id="dsUrlInput" class="input" placeholder="${esc(t('data_sources.url_placeholder'))}" value="${esc(cfg.url || '')}">`, esc(t('data_sources.url_hint')))}
    <details class="ds-adv">
      <summary>${esc(t('data_sources.advanced_options'))}</summary>
      <div class="ds-adv-body">
        <div class="ds-row2">
          ${field(esc(t('data_sources.interval_label')), `<select id="dsIntervalInput" class="input">
              ${opt(1, t('data_sources.interval_1min'), cfg.interval_min || 15)}${opt(5, t('data_sources.interval_5min'), cfg.interval_min || 15)}
              ${opt(15, t('data_sources.interval_15min'), cfg.interval_min || 15)}${opt(60, t('data_sources.interval_1hr'), cfg.interval_min || 15)}</select>`)}
          ${field(esc(t('data_sources.lookahead_label')), `<input type="number" id="dsLookaheadInput" class="input" value="${esc(cfg.lookahead_days || 14)}" min="1" max="365">`)}
        </div>
        ${field(esc(t('data_sources.max_events_label')), `<input type="number" id="dsMaxEventsInput" class="input" value="${esc(cfg.max_events || 10)}" min="1" max="200">`, esc(t('data_sources.max_events_hint')))}
        <div class="ds-row2">
          ${field(esc(t('data_sources.filter_include_label')), `<input type="text" id="dsFilterIncludeInput" class="input" placeholder="${esc(t('data_sources.filter_include_placeholder'))}" value="${esc(cfg.filter_include || cfg.filter_text || '')}">`)}
          ${field(esc(t('data_sources.filter_exclude_label')), `<input type="text" id="dsFilterExcludeInput" class="input" placeholder="${esc(t('data_sources.filter_exclude_placeholder'))}" value="${esc(cfg.filter_exclude || cfg.exclude_text || '')}">`)}
        </div>
        <div class="ds-row2">
          ${field(esc(t('data_sources.language_label')), `<select id="dsLocaleInput" class="input">${langOptions(cfg.locale)}</select>`)}
          ${field(esc(t('data_sources.timezone_label')), `<input type="text" id="dsTzInput" class="input" value="${esc(cfg.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')}">`)}
        </div>
        <label class="ds-check"><input type="checkbox" id="dsPrivacyInput" ${cfg.hide_private ? 'checked' : ''}><span>${esc(t('data_sources.privacy_label'))}</span></label>
      </div>
    </details>`;
}

function weatherFormHtml(cfg) {
  return `
    ${field(esc(t('data_sources.weather_location_label')), `<input type="text" id="dsWxLocationInput" class="input" maxlength="100" placeholder="${esc(t('data_sources.weather_location_placeholder'))}" value="${esc(cfg.location || '')}">`, esc(t('data_sources.weather_location_hint')))}
    <div class="ds-row2">
      ${field(esc(t('data_sources.weather_latitude_label')), `<input type="number" id="dsWxLatInput" class="input" step="any" min="-90" max="90" value="${esc(cfg.latitude != null ? cfg.latitude : '')}">`)}
      ${field(esc(t('data_sources.weather_longitude_label')), `<input type="number" id="dsWxLonInput" class="input" step="any" min="-180" max="180" value="${esc(cfg.longitude != null ? cfg.longitude : '')}">`)}
    </div>
    <div class="ds-row3">
      ${field(esc(t('data_sources.weather_units_label')), `<select id="dsWxUnitsInput" class="input">${opt('metric', t('data_sources.weather_units_metric'), cfg.units || 'metric')}${opt('imperial', t('data_sources.weather_units_imperial'), cfg.units)}</select>`)}
      ${field(esc(t('data_sources.weather_locale_label')), `<select id="dsWxLocaleInput" class="input">${weatherLangOptions(null, cfg.locale)}</select>`)}
      ${field(esc(t('data_sources.interval_label')), intervalSelect('dsWxIntervalInput', cfg.interval_min >= 60 ? 60 : cfg.interval_min == 30 ? 30 : 15, [15, 30, 60]))}
    </div>
    <p class="ds-field-hint">${esc(t('data_sources.weather_attribution'))}</p>`;
}

/*
 * The connect dialog on its own, for a shortcut elsewhere (the menu board editor's "Menu from
 * Square / Shopify"): opens straight on the type's form; onSaved(created) gets { id, slug, … }.
 */
export function openConnectModal(type, opts = {}) {
  openEditModal(null, type, opts);
}

/** "Used by" with the first five names, or '' when nothing uses it. */
function usedByText(refs, key) {
  const list = refs && Array.isArray(refs.widgets) ? refs.widgets : [];
  if (!list.length) return '';
  return t(key, { n: list.length }) + '\n' + list.slice(0, 5).map((w) => `• ${w.name || w.id}`).join('\n') + (list.length > 5 ? '\n…' : '');
}

function openEditModal(ds, presetType, opts = {}) {
  const isEdit = !!ds;
  const cfg = (ds && ds.config) || {};
  let type = ds ? ds.type : presetType || null;
  let lastColumns = [];

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay ds-overlay';
  overlay.innerHTML = `
    <div class="modal ds-modal" role="dialog" aria-modal="true" aria-labelledby="dsModalTitle">
      <div class="ds-modal-head">
        <button type="button" class="ds-back" id="dsBack" aria-label="${esc(t('data_sources.back'))}" hidden>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>
        </button>
        <span id="dsHeadIcon"></span>
        <div class="ds-modal-titles">
          <h2 id="dsModalTitle"></h2>
          <p id="dsModalSub"></p>
        </div>
        <button type="button" id="closeDsModalBtn" class="ds-x" aria-label="${esc(t('common.cancel'))}">&times;</button>
      </div>
      <div class="ds-modal-body" id="dsBody"></div>
      <div class="ds-modal-foot" id="dsFoot" hidden>
        <button type="button" id="dsTestBtn" class="btn btn-secondary">${esc(t('data_sources.test_btn2'))}</button>
        <span class="ds-spacer"></span>
        <button type="button" id="cancelDsModalBtn" class="btn btn-secondary">${esc(t('common.cancel'))}</button>
        <button type="button" id="saveDsModalBtn" class="btn btn-primary">${isEdit ? esc(t('common.save')) : esc(t('data_sources.save_connect'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
  overlay.querySelector('#closeDsModalBtn').onclick = close;
  overlay.querySelector('#cancelDsModalBtn').onclick = close;

  const $ = (sel) => overlay.querySelector(sel);
  const body = $('#dsBody');
  const plugin = () => pluginDsTypes.find((p) => p.type === type) || null;

  function showGallery() {
    type = null;
    $('#dsBack').hidden = true;
    $('#dsHeadIcon').innerHTML = '';
    $('#dsModalTitle').textContent = t('data_sources.gallery_title');
    $('#dsModalSub').textContent = t('data_sources.gallery_sub');
    $('#dsFoot').hidden = true;
    body.innerHTML = galleryHtml();
    body.querySelectorAll('[data-pick]').forEach((b) => { b.onclick = () => showForm(b.dataset.pick); });
    const first = body.querySelector('[data-pick]');
    if (first) first.focus();
  }

  function showForm(nextType) {
    type = nextType;
    lastColumns = [];
    $('#dsBack').hidden = isEdit || !!opts.onSaved;   // a shortcut opened this type on purpose
    $('#dsHeadIcon').innerHTML = iconTile(type, 'ds-icon-sm');
    $('#dsModalTitle').textContent = isEdit ? t('data_sources.edit_named', { name: ds.name }) : typeLabel(type);
    $('#dsModalSub').textContent = TYPES.some((x) => x.type === type) ? t(`data_sources.pitch.${type}`) : (plugin() && plugin().description) || '';
    $('#dsFoot').hidden = false;
    const typeCfg = ds && ds.type === type ? cfg : {};
    let specific;
    if (type === 'ical') specific = icalFormHtml(typeCfg);
    else if (type === 'weather') specific = weatherFormHtml(typeCfg);
    else if (plugin()) specific = pluginFieldsHtml(plugin().fields || [], typeCfg, 'dsPlugin_');
    else specific = formHtml(type, typeCfg, isEdit);
    body.innerHTML = `
      <div class="ds-row2">
        ${field(esc(t('data_sources.name_label2')) + ' *', `<input type="text" id="dsNameInput" class="input" maxlength="80" placeholder="${esc(t(`data_sources.name_ph.${type}`) === `data_sources.name_ph.${type}` ? t('data_sources.name_placeholder') : t(`data_sources.name_ph.${type}`))}" value="${esc((ds && ds.name) || '')}">`)}
        ${field(esc(t('data_sources.slug_label')), `<input type="text" id="dsSlugInput" class="input ds-mono" maxlength="60" placeholder="${esc(t('data_sources.slug_placeholder'))}" value="${esc((ds && ds.slug) || '')}">`, `<span id="dsSlugHint"></span>`)}
      </div>
      <div class="ds-form">${specific}</div>
      <div id="dsTestResult" class="ds-result" aria-live="polite"></div>`;
    wireForm(typeCfg);
    if (type === 'weather') {
      loadWeatherLanguages().then((codes) => {
        const sel = $('#dsWxLocaleInput');
        if (codes && sel && sel.isConnected) sel.innerHTML = weatherLangOptions(codes, sel.value);
      });
    }
    const nameInput = $('#dsNameInput');
    if (nameInput) nameInput.focus();
  }

  function wireForm(typeCfg) {
    const nameInput = $('#dsNameInput');
    const slugInput = $('#dsSlugInput');
    const slugHint = $('#dsSlugHint');
    let slugTouched = isEdit;
    const paintSlug = () => {
      const tag = tagFor(slugInput.value.trim() || 'slug', 'key');
      slugHint.textContent = t('data_sources.slug_used_as', { tag });
      overlay.querySelectorAll('.ds-key-hint').forEach((el) => { el.textContent = keyHint(toSlug(slugInput.value)); });
    };
    slugInput.oninput = () => { slugTouched = true; paintSlug(); };
    nameInput.oninput = () => {
      if (!slugTouched) slugInput.value = toSlug(nameInput.value);
      paintSlug();
    };
    paintSlug();

    if (type === 'rest') {
      const method = $('#f_method');
      const postOnly = $('.ds-post-only');
      const paintMethod = () => { postOnly.hidden = method.value !== 'POST'; };
      method.onchange = paintMethod; paintMethod();
      const paintAuth = () => {
        const a = (overlay.querySelector('input[name="f_auth"]:checked') || {}).value || 'none';
        overlay.querySelectorAll('.ds-auth').forEach((el) => { el.hidden = el.dataset.auth !== a; });
        $('.ds-lock').hidden = a === 'none';
      };
      overlay.querySelectorAll('input[name="f_auth"]').forEach((r) => { r.onchange = paintAuth; });
      paintAuth();
    }
    if (type === 'sheets') {
      const url = $('#f_url');
      const status = $('#f_url_status');
      const paint = () => {
        const r = parseSheetLink(url.value);
        status.className = r ? 'ds-ok-text' : '';
        if (!url.value.trim()) status.textContent = t('data_sources.sheets_url_hint');
        else if (!r) { status.textContent = t('data_sources.sheets_url_bad'); status.className = 'ds-err-text'; }
        else status.textContent = r.kind === 'published' ? t('data_sources.sheets_url_published') : r.gid ? t('data_sources.sheets_url_ok_gid', { gid: r.gid }) : t('data_sources.sheets_url_ok');
      };
      url.oninput = paint; paint();
    }
    if (type === 'table') mountGridEditor(typeCfg);
    if (type === 'shopify') {
      const paintConnect = () => {
        const m = (overlay.querySelector('input[name="f_connect"]:checked') || {}).value || 'token';
        overlay.querySelectorAll('.ds-auth').forEach((el) => { el.hidden = el.dataset.auth !== m; });
      };
      overlay.querySelectorAll('input[name="f_connect"]').forEach((r) => { r.onchange = paintConnect; });
      paintConnect();
      const store = $('#f_store');
      const status = $('#f_store_status');
      const paint = () => {
        const d = shopDomain(store.value);
        if (!store.value.trim()) { status.className = ''; status.textContent = t('pos.store_domain_hint'); }
        else if (!d) { status.className = 'ds-err-text'; status.textContent = t('pos.store_domain_bad'); }
        else { status.className = 'ds-ok-text'; status.textContent = d; }
      };
      store.oninput = paint; paint();
    }
  }

  // ─── manual table editor ─────────────────────────────────────────────────────
  let grid = null;
  function mountGridEditor(c) {
    grid = {
      columns: Array.isArray(c.columns) && c.columns.length ? [...c.columns] : [t('data_sources.table_col_item'), t('data_sources.table_col_price')],
      rows: Array.isArray(c.rows) && c.rows.length ? c.rows.map((r) => [...r]) : [['', ''], ['', '']],
      key: c.key_column || '',
    };
    paintGrid();
    $('#f_addrow').onclick = () => { if (grid.rows.length < 200) { grid.rows.push(grid.columns.map(() => '')); paintGrid(); focusCell(grid.rows.length - 1, 0); } };
    $('#f_addcol').onclick = () => { if (grid.columns.length < 20) { grid.columns.push(''); grid.rows.forEach((r) => r.push('')); paintGrid(); } };
  }
  function focusCell(r, c) {
    const el = overlay.querySelector(`[data-r="${r}"][data-c="${c}"]`);
    if (el) el.focus();
  }
  function paintGrid() {
    const host = $('#f_grid');
    host.innerHTML = `
      <table class="ds-edit-table">
        <thead><tr>${grid.columns.map((name, c) => `<th><div class="ds-th">
          <input class="ds-cell ds-cell-head" data-h="${c}" value="${esc(name)}" maxlength="80" placeholder="${esc(t('data_sources.column_n', { n: c + 1 }))}" aria-label="${esc(t('data_sources.column_n', { n: c + 1 }))}">
          ${grid.columns.length > 1 ? `<button type="button" class="ds-del" data-delcol="${c}" aria-label="${esc(t('data_sources.remove_col'))}" title="${esc(t('data_sources.remove_col'))}">×</button>` : ''}
        </div></th>`).join('')}<th class="ds-th-x"></th></tr></thead>
        <tbody>${grid.rows.map((row, r) => `<tr>${grid.columns.map((_, c) => `<td><input class="ds-cell" data-r="${r}" data-c="${c}" value="${esc(row[c] == null ? '' : row[c])}" maxlength="500" aria-label="${esc(t('data_sources.cell_label', { r: r + 1, c: grid.columns[c] || c + 1 }))}"></td>`).join('')}
          <td class="ds-th-x"><button type="button" class="ds-del" data-delrow="${r}" aria-label="${esc(t('data_sources.remove_row'))}" title="${esc(t('data_sources.remove_row'))}">×</button></td></tr>`).join('')}</tbody>
      </table>`;
    $('#f_gridsize').textContent = t('data_sources.grid_size', { r: grid.rows.length, c: grid.columns.length });
    const key = $('#f_key');
    key.innerHTML = opt('', t('data_sources.key_none'), grid.key) + grid.columns.filter((n) => n.trim()).map((n) => opt(n, n, grid.key)).join('');
    key.onchange = () => { grid.key = key.value; };
    host.querySelectorAll('[data-h]').forEach((inp) => {
      inp.oninput = () => { grid.columns[+inp.dataset.h] = inp.value; };
      inp.onchange = () => paintGrid();
    });
    host.querySelectorAll('[data-r]').forEach((inp) => {
      inp.oninput = () => { grid.rows[+inp.dataset.r][+inp.dataset.c] = inp.value; };
      inp.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const r = +inp.dataset.r;
          if (r === grid.rows.length - 1 && grid.rows.length < 200) { grid.rows.push(grid.columns.map(() => '')); paintGrid(); }
          focusCell(r + 1, +inp.dataset.c);
        }
      };
      // Paste a block copied from Excel / Sheets (tab-separated lines) and it fills the grid.
      inp.onpaste = (e) => {
        const text = (e.clipboardData || window.clipboardData).getData('text');
        if (!text || (!text.includes('\t') && !text.includes('\n'))) return;
        e.preventDefault();
        const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
        const r0 = +inp.dataset.r;
        const c0 = +inp.dataset.c;
        lines.forEach((cells, i) => {
          const r = r0 + i;
          if (r >= 200) return;
          while (grid.rows.length <= r) grid.rows.push(grid.columns.map(() => ''));
          cells.forEach((v, j) => {
            const c = c0 + j;
            if (c >= 20) return;
            while (grid.columns.length <= c) { grid.columns.push(''); grid.rows.forEach((row) => row.push('')); }
            grid.rows[r][c] = v.slice(0, 500);
          });
        });
        paintGrid();
      };
    });
    host.querySelectorAll('[data-delrow]').forEach((b) => { b.onclick = () => { grid.rows.splice(+b.dataset.delrow, 1); if (!grid.rows.length) grid.rows.push(grid.columns.map(() => '')); paintGrid(); }; });
    host.querySelectorAll('[data-delcol]').forEach((b) => { b.onclick = () => { const c = +b.dataset.delcol; grid.columns.splice(c, 1); grid.rows.forEach((row) => row.splice(c, 1)); paintGrid(); }; });
  }

  // ─── read the form ───────────────────────────────────────────────────────────
  const val = (sel) => { const el = $(sel); return el ? el.value.trim() : ''; };
  const num = (sel, d) => { const n = parseInt(val(sel), 10); return Number.isFinite(n) ? n : d; };
  function readConfig() {
    if (type === 'ical') {
      return {
        url: val('#dsUrlInput'),
        interval_min: num('#dsIntervalInput', 15),
        lookahead_days: num('#dsLookaheadInput', 14),
        filter_include: val('#dsFilterIncludeInput'),
        filter_exclude: val('#dsFilterExcludeInput'),
        locale: val('#dsLocaleInput'),
        timezone: val('#dsTzInput'),
        hide_private: $('#dsPrivacyInput').checked,
        max_events: Math.max(1, Math.min(200, num('#dsMaxEventsInput', 10))),
        // Settable through the API but not on this form: carried over so saving here keeps them.
        ...Object.fromEntries(['event_type']
          .filter((k) => ds && ds.type === 'ical' && cfg[k] != null)
          .map((k) => [k, cfg[k]])),
      };
    }
    if (type === 'weather') {
      const out = { units: val('#dsWxUnitsInput') === 'imperial' ? 'imperial' : 'metric', locale: val('#dsWxLocaleInput'), interval_min: num('#dsWxIntervalInput', 15) };
      const location = val('#dsWxLocationInput');
      const lat = val('#dsWxLatInput');
      const lon = val('#dsWxLonInput');
      if (location) out.location = location;
      if (lat !== '' || lon !== '') { out.latitude = lat === '' ? null : Number(lat); out.longitude = lon === '' ? null : Number(lon); }
      return out;
    }
    if (plugin()) return readPluginFields(plugin().fields || [], 'dsPlugin_');
    const tableOpts = () => {
      const o = { key_column: val('#f_key'), interval_min: num('#f_interval', 15), header_row: $('#f_header_row') ? $('#f_header_row').checked : true };
      if ($('#f_maxrows') && val('#f_maxrows')) o.max_rows = num('#f_maxrows', 100);
      return o;
    };
    if (type === 'sheets') return { url: val('#f_url'), sheet: val('#f_sheet'), range: val('#f_range'), ...tableOpts() };
    if (type === 'csv') return { url: val('#f_url'), delimiter: val('#f_delim') || 'auto', ...tableOpts() };
    if (type === 'rss') return { url: val('#f_url'), max_items: num('#f_items', 10), summary_chars: num('#f_chars', 200), locale: val('#f_locale'), timezone: val('#f_tz'), interval_min: num('#f_interval', 15) };
    if (type === 'table') {
      // Trailing empty rows are the editor's spare lines, not data.
      const rows = grid.rows.map((r) => r.map((v) => String(v == null ? '' : v)));
      while (rows.length && rows[rows.length - 1].every((v) => !v.trim())) rows.pop();
      return { columns: grid.columns.map((n) => n.trim()), rows, key_column: grid.key };
    }
    if (POS_TYPES.has(type)) {
      const o = {
        include_sections: val('#f_include'), exclude_sections: val('#f_exclude'), hide_sold_out: $('#f_hide_sold_out').checked,
        variations: val('#f_variations') || 'columns', price_format: val('#f_price_format') || 'currency', locale: val('#f_locale'),
        interval_min: num('#f_interval', 5),
      };
      if (val('#f_maxrows')) o.max_rows = num('#f_maxrows', 100);
      // A blank secret on an edit means "keep the saved one" (the server merges it back).
      if (type === 'square') {
        const loc = $('#f_location');
        const locName = loc && loc.selectedIndex > 0 ? loc.options[loc.selectedIndex].textContent : '';
        return { ...o, environment: val('#f_env') || 'production', access_token: $('#f_token').value.trim(), location_id: val('#f_location'), location_name: locName };
      }
      const mode = (overlay.querySelector('input[name="f_connect"]:checked') || {}).value || 'token';
      const c = { ...o, store_domain: shopDomain(val('#f_store')) || val('#f_store'), connect_with: mode, collections: val('#f_collections'), tag: val('#f_tag') };
      if (mode === 'token') c.access_token = $('#f_token').value.trim();
      else { c.client_id = val('#f_client_id'); c.client_secret = $('#f_client_secret').value.trim(); }
      return c;
    }
    if (type === 'homeassistant') {
      // A blank token on an edit means "keep the saved one" (the server merges it back).
      return { url: val('#f_url'), access_token: $('#f_token').value.trim(), entities: haEntities($('#f_entities').value), interval_min: num('#f_interval', 5) };
    }
    if (type === 'rest') {
      const auth = (overlay.querySelector('input[name="f_auth"]:checked') || {}).value || 'none';
      const c = { url: val('#f_url'), method: val('#f_method') || 'GET', json_path: val('#f_path'), response_format: val('#f_format') || 'auto', shape: val('#f_shape') || 'auto', auth_type: auth, ...tableOpts() };
      if (c.method === 'POST' && val('#f_body')) c.body = $('#f_body').value;
      if (auth === 'bearer') c.auth_token = $('#f_token_b').value;
      if (auth === 'header') { c.auth_header = val('#f_header'); c.auth_token = $('#f_token_h').value; }
      if (auth === 'basic') { c.auth_username = val('#f_user'); c.auth_password = $('#f_pass').value; }
      return c;
    }
    return {};
  }

  function missing(c) {
    if (type === 'weather') return !c.location && (c.latitude == null || c.longitude == null) ? t('data_sources.weather_location_required') : null;
    if (plugin()) return (plugin().fields || []).some((f) => f.required && (c[f.name] == null || c[f.name] === '')) ? t('data_sources.fill_required2') : null;
    if (type === 'table') return c.columns.some((n) => n) ? null : t('data_sources.table_need_col');
    if (type === 'sheets' && !parseSheetLink(c.url)) return t('data_sources.sheets_url_bad');
    if (type === 'square') return c.access_token || isEdit ? null : t('pos.token_required');
    if (type === 'homeassistant') {
      if (!c.url) return t('data_sources.url_required');
      if (!c.entities.length) return t('home_assistant.entities_required');
      // Server rule (homeassistant-resolver.js minIntervalMin): one request per entity per sync.
      if (c.entities.length > 10 && c.interval_min < 5) return t('home_assistant.interval_too_short');
      return c.access_token || isEdit ? null : t('home_assistant.token_required');
    }
    if (type === 'shopify') {
      if (!shopDomain(c.store_domain)) return t('pos.store_domain_bad');
      if (c.connect_with === 'client_credentials') return c.client_id && (c.client_secret || isEdit) ? null : t('pos.client_required');
      return c.access_token || isEdit ? null : t('pos.token_required');
    }
    return c.url ? null : t('data_sources.url_required');
  }

  // ─── test ────────────────────────────────────────────────────────────────────
  const testBtn = $('#dsTestBtn');
  testBtn.onclick = async () => {
    const result = $('#dsTestResult');
    const c = readConfig();
    const why = missing(c);
    if (why) { result.innerHTML = `<div class="ds-alert ds-alert-error">${esc(why)}</div>`; return; }
    testBtn.disabled = true;
    testBtn.classList.add('is-busy');
    result.innerHTML = `<div class="ds-testing"><span class="spinner"></span>${esc(t('data_sources.testing'))}</div>`;
    try {
      const res = await api.testDataSource(type, c, ds && ds.id);
      renderTestResult(result, res);
    } catch (err) {
      result.innerHTML = `<div class="ds-alert ds-alert-error"><strong>${esc(t('data_sources.test_failed2'))}</strong><span>${esc(err.message)}</span></div>`;
    } finally {
      testBtn.disabled = false;
      testBtn.classList.remove('is-busy');
    }
  };

  function renderTestResult(host, res) {
    const data = res.preview && typeof res.preview === 'object' ? res.preview : {};
    const n = Object.keys(data).length;
    let head = t('data_sources.test_ok_vars', { n });
    if (type === 'ical') head = t('data_sources.test_success', { n: data.event_count || 0 });
    else if (type === 'weather') head = t('data_sources.weather_test_success', { location: data.location || '' });
    else if (type === 'rss') head = t('data_sources.test_ok_feed', { title: data.feed_title || '', n: data.item_count || 0 });
    else if (POS_TYPES.has(type) && data.row_count != null) {
      const currency = res.meta && res.meta.currency ? res.meta.currency : '';
      head = t('pos.test_ok', { n: data.row_count, currency });
    }
    else if (data.row_count != null) head = t('data_sources.test_ok_rows', { rows: data.row_count, cols: data.column_count, n });
    applyPosMeta(res.meta);
    const tbl = res.table && Array.isArray(res.table.columns) && res.table.columns.length ? res.table : null;
    lastColumns = tbl ? tbl.columns : [];
    const keyList = $('#f_key_list');
    if (keyList) keyList.innerHTML = lastColumns.map((col) => `<option value="${esc(col.name)}">`).join('');
    host.innerHTML = `
      <div class="ds-alert ds-alert-ok"><strong>${esc(head)}</strong></div>
      ${tbl ? `
        <div class="ds-sample">
          <div class="ds-sample-title">${esc(t('data_sources.sample_title'))}
            ${TABULAR.has(type) && type !== 'table' && !POS_TYPES.has(type) && !val('#f_key') ? `<span class="ds-muted"> · ${esc(t('data_sources.pick_key'))}</span>` : ''}</div>
          <div class="ds-sample-scroll"><table class="ds-sample-table">
            <thead><tr>${tbl.columns.map((col) => `<th>${TABULAR.has(type) && type !== 'table' && !POS_TYPES.has(type)
              ? `<button type="button" class="ds-colkey" data-key="${esc(col.name)}" title="${esc(t('data_sources.use_as_key'))}">${esc(col.name)}</button>`
              : esc(col.name)}<code>${esc(col.key)}</code></th>`).join('')}</tr></thead>
            <tbody>${(tbl.sample || []).map((r) => `<tr>${tbl.columns.map((col) => `<td>${esc(String(r[col.key] == null ? '' : r[col.key]).slice(0, 80))}</td>`).join('')}</tr>`).join('')}</tbody>
          </table></div>
        </div>` : ''}
      ${res.raw != null && !tbl ? `<details class="ds-adv"><summary>${esc(t('data_sources.raw_title'))}</summary><pre class="ds-raw">${esc(JSON.stringify(res.raw, null, 2).slice(0, 4000))}</pre></details>` : ''}
      <div class="ds-sample-title">${esc(t('data_sources.vars_title'))}</div>
      <div class="ds-vars-inline"></div>`;
    mountVariables(host.querySelector('.ds-vars-inline'), val('#dsSlugInput') || 'slug', data, type, !!(type === 'table' ? grid && grid.key : val('#f_key')));
    host.querySelectorAll('.ds-colkey').forEach((b) => {
      b.onclick = () => {
        const key = $('#f_key');
        if (!key) return;
        key.value = b.dataset.key;
        const adv = key.closest('details');
        if (adv) adv.open = true;
        showToast(t('data_sources.key_set', { col: b.dataset.key }), 'info');
        testBtn.click();
      };
    });
  }

  // After a test: Square's locations into the picker, Shopify's collections into the suggestions.
  function applyPosMeta(meta) {
    if (!meta) return;
    const loc = $('#f_location');
    if (loc && Array.isArray(meta.locations)) {
      const cur = loc.value || (meta.location && meta.location.id) || '';
      loc.innerHTML = opt('', t('pos.all_locations'), cur) + meta.locations.map((l) => opt(l.id, l.name, cur)).join('');
    }
    const dl = $('#f_collections_list');
    if (dl && Array.isArray(meta.collections)) dl.innerHTML = meta.collections.map((c) => `<option value="${esc(c.handle)}">${esc(c.title)}</option>`).join('');
  }

  // ─── save ────────────────────────────────────────────────────────────────────
  const saveBtn = $('#saveDsModalBtn');
  saveBtn.onclick = async () => {
    const name = val('#dsNameInput');
    const slug = val('#dsSlugInput');
    const c = readConfig();
    const why = !name ? t('data_sources.name_required') : missing(c);
    const result = $('#dsTestResult');
    if (why) {
      result.innerHTML = `<div class="ds-alert ds-alert-error">${esc(why)}</div>`;
      result.scrollIntoView({ block: 'nearest' });
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = t('data_sources.saving');
    try {
      const payload = { name, slug: slug || undefined, type, config: c };
      if (isEdit) {
        // A new slug empties every {{ds:old.…}} tag still naming the old one: say so, and
        // rewrite them (server: lib/data-sources/slug-refs.js) unless the operator backs out.
        const newSlug = slug ? toSlug(slug) || 'source' : ds.slug;
        if (newSlug !== ds.slug) {
          const refs = await api.getDataSourceReferences(ds.id).catch(() => null);
          const n = refs && Array.isArray(refs.widgets) ? refs.widgets.length : 0;
          if (n) {
            const names = refs.widgets.slice(0, 5).map((w) => `• ${w.name || w.id}`).join('\n') + (n > 5 ? '\n…' : '');
            if (!(await confirmDialog({ message: t('data_sources.slug_rewrite_confirm', { n, old: tagFor(ds.slug, '…'), new: tagFor(newSlug, '…') }) + '\n\n' + names }))) {
              saveBtn.disabled = false;
              saveBtn.textContent = t('common.save');
              return;
            }
            payload.rewrite_tags = true;
          }
        }
        const saved = await api.updateDataSource(ds.id, payload);
        showToast(saved && saved.rewritten ? t('data_sources.saved_rewritten', { n: saved.rewritten }) : t('data_sources.saved_ok'), 'success');
      } else {
        const created = await api.createDataSource(payload);
        showToast(t('data_sources.created_ok'), 'success');
        if (opts.onSaved) { close(); opts.onSaved(created); return; }
      }
      close();
      await loadDataSources();
      // The first sync runs in the background; show its result without a manual refresh.
      setTimeout(() => { if (document.getElementById('dataSourcesContainer')) loadDataSources(); }, 2500);
    } catch (err) {
      result.innerHTML = `<div class="ds-alert ds-alert-error">${esc(err.message || t('common.error'))}</div>`;
      saveBtn.disabled = false;
      saveBtn.textContent = isEdit ? t('common.save') : t('data_sources.save_connect');
    }
  };
  $('#dsBack').onclick = showGallery;

  if (type) showForm(type); else showGallery();
}

/* Mirrors server/lib/data-sources/shopify-resolver.js normalizeShopDomain, for the as-you-type hint. */
function shopDomain(raw) {
  let s = String(raw || '').trim().toLowerCase().replace(/^https?:\/\//, '');
  const admin = /^admin\.shopify\.com\/store\/([a-z0-9][a-z0-9-]{0,62})(?:[/?#]|$)/.exec(s);
  if (admin) return `${admin[1]}.myshopify.com`;
  s = s.replace(/[/?#].*$/, '');
  if (/^[a-z0-9][a-z0-9-]{0,62}$/.test(s)) s += '.myshopify.com';
  return /^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/.test(s) ? s : null;
}

/* Mirrors server/lib/data-sources/sheets-resolver.js parseSheetUrl, for the as-you-type hint. */
function parseSheetLink(raw) {
  const s = String(raw || '').trim();
  if (/^[A-Za-z0-9_-]{20,128}$/.test(s)) return { kind: 'shared', gid: null };
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.hostname !== 'docs.google.com') return null;
  const g = u.searchParams.get('gid') || ((/(?:^|[#&])gid=(\d+)/.exec(u.hash) || [])[1]) || null;
  if (/^\/spreadsheets\/d\/e\/[A-Za-z0-9_-]{20,}/.test(u.pathname)) return { kind: 'published', gid: g };
  if (/^\/spreadsheets(?:\/u\/\d+)?\/d\/[A-Za-z0-9_-]{20,}/.test(u.pathname)) return { kind: 'shared', gid: g };
  return null;
}
