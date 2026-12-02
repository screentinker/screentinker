/*
 * All organizations (#/organizations): every organization the signed-in person can reach, the
 * workspaces inside each one, and their screens with an online dot. Read-only.
 *
 * Server: GET /api/organizations/overview (routes/org-overview.js) decides who sees what; this page
 * only draws what it was given. Online is the same `status === 'online'` the Displays page counts.
 *
 * ⚠️ Organization, workspace and screen names are other people's data. Every one of them goes into
 * the page through textContent (the `h()` helper below never touches innerHTML), so a name like
 * `<img onerror=...>` is shown as text. The only innerHTML here is the static skeleton, and the
 * strings in it are translations passed through esc().
 */
import { api } from '../api.js';
import { t, tn } from '../i18n.js';
import { esc, livenessBadge } from '../utils.js';
import { showToast } from '../components/toast.js';
import { switchWorkspaceTo } from '../components/corporate-ui.js';

let state = null;

function currentWorkspaceId() {
  try { return (JSON.parse(localStorage.getItem('user') || 'null') || {}).current_workspace_id || null; } catch { return null; }
}

/** createElement with attributes and children; strings become text nodes, never markup. */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function ago(sec) {
  if (!sec) return t('orgov.never_seen');
  const s = Math.max(0, Math.floor(Date.now() / 1000) - sec);
  if (s < 90) return t('orgov.seen_now');
  if (s < 3600) return t('orgov.seen_min', { n: Math.round(s / 60) });
  if (s < 86400) return t('orgov.seen_h', { n: Math.round(s / 3600) });
  return t('orgov.seen_d', { n: Math.round(s / 86400) });
}

async function go(wsId, hash) {
  if (wsId === currentWorkspaceId()) { window.location.hash = hash; return; }
  try { await switchWorkspaceTo(wsId, hash); } catch (e) { showToast((e && e.message) || t('orgov.switch_failed'), 'error'); }
}

function counts(o) {
  return h('span', { class: 'org-ov-counts' },
    h('span', { text: tn('orgov.screens', o.screen_count) }),
    h('span', { class: 'org-ov-online' }, h('span', { class: 'status-dot online', 'aria-hidden': 'true' }), t('orgov.online_n', { n: o.online_count })),
    h('span', { class: o.offline_count ? 'org-ov-offline has' : 'org-ov-offline' }, h('span', { class: 'status-dot offline', 'aria-hidden': 'true' }), t('orgov.offline_n', { n: o.offline_count })));
}

function screenRow(s, wsId) {
  const badge = livenessBadge(s, { short: true });
  const dot = s.status === 'online' ? 'online' : (s.status === 'provisioning' ? 'provisioning' : 'offline');
  return h('li', null, h('button', {
    type: 'button', class: 'org-ov-screen', 'data-device-id': s.id,
    title: badge.title || null,
    onclick: () => go(wsId, '#/device/' + encodeURIComponent(s.id)),
  },
  h('span', { class: 'status-dot ' + dot, 'aria-hidden': 'true' }),
  h('span', { class: 'org-ov-screen-name', text: s.name }),
  s.groups && s.groups.length ? h('span', { class: 'org-ov-screen-groups', text: s.groups.join(', ') }) : null,
  h('span', { class: 'org-ov-screen-meta', text: s.status === 'online' ? badge.label : `${badge.label} · ${ago(s.last_heartbeat)}` })));
}

/*
 * Which workspaces start expanded. A choice made on this page (sessionStorage, per workspace) wins,
 * except that "only offline" opens every workspace with something offline and a search opens the
 * workspaces whose name it matched: both are what the person just asked to see. Otherwise a page of
 * at most COLLAPSE_OVER workspaces is all open (small setups look unchanged) and a bigger one shows
 * only the workspace you are in.
 */
const COLLAPSE_OVER = 6;
const EXPANDED_KEY = 'orgov.expanded';
function storedExpanded() {
  try { return JSON.parse(sessionStorage.getItem(EXPANDED_KEY) || '{}') || {}; } catch { return {}; }
}
function rememberExpanded(wsId, open) {
  try {
    const all = storedExpanded();
    all[wsId] = open;
    sessionStorage.setItem(EXPANDED_KEY, JSON.stringify(all));
  } catch { /* private window or storage blocked: the default next time */ }
}
const fold = (v) => String(v || '').normalize('NFKC').toLowerCase();
export function startsExpanded(w, { total, offline, q, current, stored }) {
  if (offline && w.offline_count > 0) return true;
  if (q && fold(w.name).includes(fold(q))) return true;
  if (stored && typeof stored[w.id] === 'boolean') return stored[w.id];
  return total <= COLLAPSE_OVER || w.id === current;
}

function workspaceBlock(w, offline, view) {
  const current = w.id === currentWorkspaceId();
  let open = startsExpanded(w, { ...view, current: currentWorkspaceId(), stored: view.stored });
  const list = h('ul', { class: 'org-ov-screens' }, w.screens.map((s) => screenRow(s, w.id)));
  const bodyId = 'orgOvWs-' + String(w.id).replace(/[^A-Za-z0-9_-]/g, '_');
  const body = h('div', { class: 'org-ov-ws-body', id: bodyId },
    w.screen_count === 0 ? h('p', { class: 'org-ov-empty', text: t('orgov.no_screens') }) : list);
  const toggle = h('button', { type: 'button', class: 'org-ov-ws-toggle', 'aria-controls': bodyId },
    h('span', { class: 'org-ov-chevron', 'aria-hidden': 'true' }),
    h('span', { class: 'org-ov-ws-title' },
      h('span', { class: 'org-ov-ws-label', text: w.name }),
      current ? h('span', { class: 'org-ov-chip', text: t('orgov.current') }) : null),
    counts(w));
  const block = h('div', { class: 'org-ov-ws' + (current ? ' is-current' : ''), 'data-workspace-id': w.id },
    h('div', { class: 'org-ov-ws-head' },
      toggle,
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm org-ov-ws-open', title: t('orgov.open_ws'), 'aria-label': t('orgov.open_ws') + ': ' + w.name, onclick: () => go(w.id, '#/') }, t('orgov.open'))),
    body);
  const apply = () => {
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    block.classList.toggle('is-collapsed', !open);
    body.hidden = !open;
  };
  toggle.addEventListener('click', () => { open = !open; rememberExpanded(w.id, open); apply(); });
  apply();

  // The first screens came with the page; the rest of this workspace's come on request, after the
  // last one shown (a keyset cursor: a screen changing status between clicks is never skipped or
  // shown twice).
  const lastShown = w.screens[w.screens.length - 1];
  let cursor = lastShown ? { after_name: lastShown.name, after_id: lastShown.id } : null;
  let remaining = w.matching_count - w.screens.length;
  if (remaining > 0) {
    const more = h('button', { type: 'button', class: 'btn btn-secondary btn-sm org-ov-more' });
    const label = () => { more.textContent = t('orgov.show_more', { n: remaining }); };
    label();
    more.addEventListener('click', async () => {
      more.disabled = true;
      try {
        const r = await api.orgOverviewScreens(w.id, { cursor, offline });
        r.screens.forEach((s) => list.append(screenRow(s, w.id)));
        if (r.next) cursor = r.next;
        remaining = r.remaining;
        if (!r.has_more || !r.screens.length) more.remove(); else { label(); more.disabled = false; }
      } catch (e) {
        more.disabled = false;
        showToast((e && e.message) || t('orgov.load_failed'), 'error');
      }
    });
    body.append(more);
  }
  return block;
}

function orgCard(o, offline, view) {
  const role = o.your_role === 'org_owner' ? t('members.role.org_owner')
    : o.your_role === 'org_admin' ? t('members.role.org_admin') : null;
  return h('section', { class: 'org-ov-org', 'data-org-id': o.id },
    h('header', { class: 'org-ov-org-head' },
      h('div', { class: 'org-ov-org-title' },
        h('h2', { text: o.name }),
        role ? h('span', { class: 'org-ov-chip', text: role }) : null),
      h('div', { class: 'org-ov-org-sub' },
        h('span', { text: tn('orgov.workspaces', o.workspace_count) }),
        counts(o))),
    o.partial ? h('p', { class: 'org-ov-note', text: t('orgov.partial') }) : null,
    o.workspaces.length
      ? h('div', { class: 'org-ov-ws-grid' }, o.workspaces.map((w) => workspaceBlock(w, offline, view)))
      : h('p', { class: 'org-ov-empty', text: offline ? t('orgov.none_offline_here') : t('orgov.no_workspaces') }));
}

async function load() {
  const list = document.getElementById('orgOvList');
  const countEl = document.getElementById('orgOvCount');
  const pager = document.getElementById('orgOvPager');
  if (!list || !state) return;
  const st = state;
  const seq = ++st.seq;
  const fresh = () => st === state && seq === st.seq && document.contains(list);   // a newer search or page wins
  list.setAttribute('aria-busy', 'true');
  let r;
  try {
    r = await api.orgOverview({ page: st.page, q: st.q, offline: st.offline });
  } catch (e) {
    if (!fresh()) return;
    list.replaceChildren(h('p', { class: 'org-ov-error', text: (e && e.message) || t('orgov.load_failed') }));
    list.removeAttribute('aria-busy');
    return;
  }
  if (!fresh()) return;
  list.removeAttribute('aria-busy');
  if (!r.organizations.length) {
    list.replaceChildren(h('div', { class: 'empty-state' },
      h('p', { text: st.q || st.offline ? t('orgov.no_match') : t('orgov.none') })));
  } else {
    const view = {
      total: r.organizations.reduce((n, o) => n + o.workspaces.length, 0),
      offline: st.offline, q: st.q, stored: storedExpanded(),
    };
    list.replaceChildren(...r.organizations.map((o) => orgCard(o, st.offline, view)));
  }
  const from = r.total ? (r.page - 1) * r.per_page + 1 : 0;
  const to = (r.page - 1) * r.per_page + r.organizations.length;
  countEl.textContent = r.total ? t('orgov.showing', { from, to, total: r.total }) : '';
  pager.replaceChildren();
  if (r.page > 1 || r.has_more) {
    pager.append(
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', disabled: r.page <= 1, onclick: () => { st.page -= 1; load(); window.scrollTo(0, 0); } }, t('orgov.prev')),
      h('span', { class: 'org-ov-page', text: t('orgov.page', { n: r.page, of: Math.max(1, Math.ceil(r.total / r.per_page)) }) }),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', disabled: !r.has_more, onclick: () => { st.page += 1; load(); window.scrollTo(0, 0); } }, t('orgov.next')));
  }
}

export function render(container) {
  state = { page: 1, q: '', offline: false, seq: 0 };
  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1>${esc(t('orgov.title'))}</h1>
        <div class="subtitle">${esc(t('orgov.subtitle'))}</div>
      </div>
    </div>
    <p class="org-ov-explain">${esc(t('orgov.what_is_org'))}</p>
    <div class="platform-filters org-ov-filters">
      <input type="search" class="input" id="orgOvSearch" maxlength="100" placeholder="${esc(t('orgov.search'))}" aria-label="${esc(t('orgov.search'))}">
      <label class="org-ov-toggle"><input type="checkbox" id="orgOvOffline"> <span>${esc(t('orgov.only_offline'))}</span></label>
      <span class="platform-count" id="orgOvCount" role="status"></span>
    </div>
    <div id="orgOvList" class="org-ov-list"><p class="org-ov-empty">${esc(t('common.loading'))}</p></div>
    <nav class="org-ov-pager" id="orgOvPager" aria-label="${esc(t('orgov.pages'))}"></nav>`;

  let timer = null;
  container.querySelector('#orgOvSearch').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (!state) return; state.q = e.target.value.trim(); state.page = 1; load(); }, 300);
  });
  container.querySelector('#orgOvOffline').addEventListener('change', (e) => {
    if (!state) return;
    state.offline = e.target.checked; state.page = 1; load();
  });
  load();
}

export function cleanup() { state = null; }
