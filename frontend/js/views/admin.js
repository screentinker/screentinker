import { api } from '../api.js';
import { mountPromotionsAdmin } from '../components/promotions-admin.js';
import { showToast } from '../components/toast.js';
import { esc, isPlatformAdmin, amount } from '../utils.js';
import { t, tn } from '../i18n.js';
import { confirmDialog, promptDialog } from '../components/library/dialog.js';
import { pluginFieldsHtml, readPluginFields } from '../lib/plugin-fields.js';
import { openAddUserModal, addUserSuccessMessage } from '../components/workspace-members-add-user-modal.js';
import { openManageWorkspacesModal } from '../components/admin-user-workspaces-modal.js';
import { openCreateOrgModal } from '../components/admin-create-org-modal.js';
import { openTypeToConfirmModal } from '../components/type-to-confirm-modal.js';
// Reuse the members view's server-error -> friendly-string mapper (handles the
// 409 duplicate-email / weak-password / invalid-email cases) so we don't fork a
// second mapper.
import { mapMutationError } from './workspace-members.js';
import { mountInstanceStorage } from '../components/storage-settings.js';
import { reportHtml, mountOutbound, mountPublicToggle } from '../components/trust-report.js';
import { mountServerMove } from '../components/org-move.js';

async function loadTrustInstance() {
  const el = document.getElementById('trustInstance');
  if (!el) return;
  try { el.innerHTML = reportHtml(await api.get('/trust/report?scope=instance')); }
  catch (e) { el.innerHTML = `<p style="color:var(--text-muted)">${esc(e.message)}</p>`; }
  mountOutbound(document.getElementById('trustOutboundInstance'), { instance: true });
  mountPublicToggle(document.getElementById('trustPublic'));
  // 3.0 export / import the whole server (components/org-move.js, docs/move-server.md).
  mountServerMove(document.getElementById('trustServerMove'));
}

const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' });
// A refused request must reject, not resolve.
//
// This helper used to end in `.then(r => r.json())`, so a 403/404/500 body resolved as an ordinary
// value and the surrounding try/catch was unreachable — every handler took the failure for success.
// Concretely: deleting a built-in layout template showed "Layout deleted" while the server had
// returned 403 and the template was still there, and a rejected platform-role change showed "Role
// updated" while the dropdown kept displaying a value the server refused (its revert lives only in
// the dead catch). The shared client in api.js has always thrown on !res.ok; these local copies did
// not. Same contract now, including the 401 session-expiry reload.
const API = (url, opts = {}) => fetch('/api' + url, { headers: headers(), ...opts }).then(async (r) => {
  if (r.status === 401) { localStorage.removeItem('token'); window.location.reload(); throw new Error(t('api.err.session_expired')); }
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || t('common.request_failed_status', { status: r.status })); }
  return r.json();
});

// #14: the platform user-management dropdown manages users.role (the
// PLATFORM-level role) only - workspace/org roles are managed in the members
// views. Options are the current model; the legacy 'admin'/'superadmin' strings
// were normalized away. #13 adds 'platform_operator' (cross-org staff).
const PLATFORM_ROLE_OPTIONS = ['user', 'platform_operator', 'platform_admin'];

// Platform staff have cross-org access (no single workspace), so the Workspace
// column shows read-only "Platform (all)" for them. Note utils.isPlatformAdmin
// only covers admin/superadmin; operators are staff here too.
function isPlatformStaffRole(role) {
  return role === 'platform_admin' || role === 'superadmin' || role === 'platform_operator';
}

// Short summary of a user's workspace membership for the Users-table cell.
// Platform staff have cross-org access (not per-workspace membership) -> "Platform
// (all)". Otherwise: Unassigned (0), the workspace name (1), or "N workspaces".
function workspaceSummary(u) {
  if (isPlatformStaffRole(u.role)) return t('admin.workspace.platform_all');
  const count = u.workspace_count || 0;
  if (count === 0) return t('admin.workspace.unassigned');
  if (count === 1) return esc(u.workspace_name || '');
  return t('admin.workspace.multi', { n: count });
}

// Workspace cell: a summary + a "Manage" button that opens the full membership
// modal (add/remove workspaces, set per-workspace role). Manage is offered for
// everyone, including staff (you can grant them explicit memberships too).
function workspaceCell(u) {
  return `<td style="padding:8px">
    <div style="display:flex;align-items:center;gap:8px">
      <span style="color:var(--text-muted);font-size:12px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${workspaceSummary(u)}</span>
      <button class="btn btn-secondary btn-sm" type="button" data-ws-manage="${esc(u.id)}">${t('admin.workspace.manage')}</button>
    </div>
  </td>`;
}

export async function render(container, section = 'overview') {
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  if (!isPlatformAdmin(user)) {
    container.innerHTML = `<div class="empty-state"><h3>${t('admin.access_denied')}</h3><p>${t('admin.access_denied_desc')}</p></div>`;
    return;
  }

  // #/admin (bookmarks, old emails) lands on the overview. app.js routes #/platform/<section> here.
  const def = SECTIONS[section] ? SECTIONS[section] : SECTIONS.overview;
  const current = SECTIONS[section] ? section : 'overview';

  container.innerHTML = `
    <div class="page-header">
      <div><h1>${esc(t(def.title))}</h1><div class="subtitle">${esc(t(def.subtitle))}</div></div>
      <div style="display:flex;gap:8px">${def.actions ? def.actions() : ''}</div>
    </div>
    <nav class="platform-tabs" aria-label="${esc(t('platform.nav_label'))}">
      ${Object.entries(SECTIONS).map(([id, d]) => `<a href="#/platform/${id}" class="platform-tab${id === current ? ' active' : ''}"${id === current ? ' aria-current="page"' : ''}>${esc(t(d.tab))}</a>`).join('')}
    </nav>
    ${current === 'overview' || current === 'users' ? '<div id="platformRegNotice"></div>' : ''}
    ${def.html()}
  `;
  def.load();
  if (user.self_hosted === true) showOpenRegistrationNotice(document.getElementById('platformRegNotice'));
}

/*
 * QA pass 3 (journey-f4): on a self-hosted server sign-up stays open after setup (the default is
 * not changed), so a first-time self-hoster did not know that a stranger who can reach the address
 * can make an account. Say so on Platform > Overview and Users, with how to turn it off.
 * /api/auth/config's registration_enabled is true here only when DISABLE_REGISTRATION is off (users
 * exist: this person is signed in).
 */
async function showOpenRegistrationNotice(host) {
  if (!host) return;
  let cfg = null;
  try { cfg = await fetch('/api/auth/config').then((r) => (r.ok ? r.json() : null)); } catch { cfg = null; }
  if (!host.isConnected || !cfg || cfg.registration_enabled !== true) return;
  const box = document.createElement('div');
  box.className = 'corp-notice corp-notice-warn';
  box.dataset.openRegistration = '1';
  box.style.cssText = 'margin-bottom:16px';
  const head = document.createElement('strong');
  head.textContent = t('platform.open_registration.title');
  const body = document.createElement('div');
  body.style.cssText = 'margin-top:4px;font-size:13px';
  body.textContent = t('platform.open_registration.body');
  const code = document.createElement('code');
  code.textContent = 'DISABLE_REGISTRATION=true';
  const how = document.createElement('div');
  how.style.cssText = 'margin-top:6px;font-size:13px';
  how.append(document.createTextNode(t('platform.open_registration.how') + ' '), code);
  box.append(head, body, how);
  host.replaceChildren(box);
}

/*
 * The Platform area: one page per job instead of ten unrelated sections on one scroll.
 * Each entry renders ONLY its own markup and runs ONLY its own loaders, so opening Branding no
 * longer fires the diagnostics, plugin and user-table requests as well.
 * ⚠️ The section markup and loaders are the ones the single page used, moved, not rewritten:
 * every loader still finds its container by id, and returns quietly when that container is absent.
 */
const section = (title, desc, body) => `
    <div class="settings-section">
      <h3>${title}</h3>
      ${desc ? `<p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">${desc}</p>` : ''}
      ${body}
    </div>`;
const loading = () => `<p style="color:var(--text-muted)">${t('common.loading')}</p>`;

const SECTIONS = {
  overview: {
    tab: 'platform.tab.overview', title: 'platform.overview.title', subtitle: 'platform.overview.subtitle',
    html: () => `<div id="platformOverview">${loading()}</div>`,
    load: () => loadOverview(),
  },
  users: {
    tab: 'platform.tab.users', title: 'platform.users.title', subtitle: 'platform.users.subtitle',
    actions: () => `<button class="btn btn-primary" id="adminAddUserBtn">${t('admin.add_user')}</button>`,
    html: () => section(t('admin.all_users'), '', `
      <div class="platform-filters">
        <input type="search" class="input" id="userSearch" placeholder="${esc(t('platform.users.search'))}" aria-label="${esc(t('platform.users.search'))}">
        <select class="input" id="userRoleFilter" aria-label="${esc(t('platform.users.role_filter'))}">
          <option value="">${esc(t('platform.users.role_all'))}</option>
          <option value="platform">${esc(t('platform.users.role_platform'))}</option>
          <option value="user">${esc(t('platform.users.role_user'))}</option>
        </select>
        <span class="platform-count" id="userCount"></span>
      </div>
      <div id="allUsersTable">${loading()}</div>`),
    load: () => { wireAddUser(); loadUsers(); },
  },
  orgs: {
    tab: 'platform.tab.orgs', title: 'platform.orgs.title', subtitle: 'platform.orgs.subtitle',
    actions: () => `<a class="btn btn-secondary" href="#/organizations">${esc(t('orgov.see_all_short'))}</a> <button class="btn btn-primary" id="adminCreateOrgBtn">${t('admin.create_org.button')}</button>`,
    html: () => `
    <div class="settings-section" id="ssoOnlySection" style="display:none">
      <h3>${t('admin.sso_only.title')}</h3>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">${t('admin.sso_only.desc')}</p>
      <div id="ssoOnlyRequests"><p style="color:var(--text-muted)">${t('common.loading')}</p></div>
    </div>
${section(t('admin.orgs.title'), `${t('admin.orgs.desc')} ${esc(t('orgov.what_is_org'))}`, `
      <div class="platform-filters">
        <input type="search" class="input" id="orgSearch" placeholder="${esc(t('platform.orgs.search'))}" aria-label="${esc(t('platform.orgs.search'))}">
        <span class="platform-count" id="orgCount"></span>
      </div>
      <div id="orgsTable">${loading()}</div>`)}`,
    load: () => { wireCreateOrg(); loadSsoOnlyRequests(); loadOrgs(); },
  },
  billing: {
    tab: 'platform.tab.billing', title: 'platform.billing.title', subtitle: 'platform.billing.subtitle',
    html: () => section(t('admin.plans'), '', `<div id="plansTable">${loading()}</div>`)
      + section(t('admin.promo.title'), t('admin.promo.desc'), `<div id="promotionsAdmin">${loading()}</div>`),
    load: () => { loadPlans(); mountPromotionsAdmin(document.getElementById('promotionsAdmin')); },
  },
  branding: {
    tab: 'platform.tab.branding', title: 'platform.branding.title', subtitle: 'platform.branding.subtitle',
    html: () => section(t('admin.branding.title'), t('admin.branding.desc'), `<div id="brandingForm">${loading()}</div>`),
    load: () => loadBranding(),
  },
  rollouts: {
    tab: 'platform.tab.rollouts', title: 'platform.rollouts.title', subtitle: 'platform.rollouts.subtitle',
    html: () => section(t('platform.rollouts.title'), t('platform.rollouts.desc'), `<div id="rolloutsBody">${loading()}</div>`),
    load: () => loadRollouts(),
  },
  traffic: {
    tab: 'platform.tab.traffic', title: 'platform.traffic.title', subtitle: 'platform.traffic.subtitle',
    actions: () => `<select id="trafficDays" class="input" style="width:auto">
      ${[1, 7, 30, 90].map((d) => `<option value="${d}" ${d === 7 ? 'selected' : ''}>${esc(t('platform.traffic.range', { n: d }))}</option>`).join('')}
    </select>`,
    html: () => `<div id="platformTraffic">${loading()}</div>`,
    load: () => { document.getElementById('trafficDays')?.addEventListener('change', loadTraffic); loadTraffic(); },
  },
  system: {
    tab: 'platform.tab.system', title: 'platform.system.title', subtitle: 'platform.system.subtitle',
    html: () => `
      ${section(t('admin.system'), '', `<div id="systemInfo">${loading()}</div>`)}
      ${section('Instance storage', '', `<div id="instanceStorage">${loading()}</div>`)}
    <div class="settings-section">
      <h3>${t('admin.diag.title')}</h3>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">${t('admin.diag.desc')}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        <button class="btn btn-secondary" id="diagRefreshBtn">${t('admin.diag.refresh')}</button>
        <select id="diagProfileSecs" class="input" style="width:auto">
          <option value="30">30s</option><option value="60">60s</option><option value="15">15s</option>
        </select>
        <button class="btn btn-secondary" id="diagProfileBtn">${t('admin.diag.profile')}</button>
        <button class="btn btn-secondary" id="diagDownloadBtn" style="display:none">${t('admin.diag.download')}</button>
      </div>
      <div id="diagBody"><p style="color:var(--text-muted)">${t('common.loading')}</p></div>
    </div>
      ${section(esc(t('platform.system.status_endpoint')), '', `<div id="statusDebugForm">${loading()}</div>`)}
      ${section(esc(t('platform.tvsafe.title')), esc(t('platform.tvsafe.desc')), `<div id="tvSafeForm">${loading()}</div>`)}
      ${section(esc(t('platform.image_as_video.title')), esc(t('platform.image_as_video.desc')), `<div id="imageAsVideoForm">${loading()}</div>`)}
      <div id="sharePresentersSection">${section(esc(t('screen_share.admin.title')), esc(t('screen_share.admin.desc')), `<div id="sharePresentersForm">${loading()}</div>`)}</div>
      <div id="stockKeysSection">${section(esc(t('stock.admin.title')), esc(t('stock.admin.desc')), `<div id="stockKeysForm">${loading()}</div>`)}</div>
      ${section(esc(t('platform.system.player_debug')), esc(t('platform.system.player_debug_desc')), `<a class="btn btn-secondary" href="#/admin/player-debug">${esc(t('platform.system.player_debug_open'))} &rarr;</a>`)}`,
    load: () => { loadSystem(); mountInstanceStorage(document.getElementById('instanceStorage')); loadDiagnostics(); wireDiagnostics(); loadStatusDebug(); loadTvSafe(); loadImageAsVideo(); loadSharePresenters(); loadStockKeys(); },
  },
  // 3.0 "Your data, provably" (components/trust-report.js, docs/trust.md): the instance's data
  // handling report, every external host contacted, and the optional public /trust page.
  privacy: {
    tab: 'platform.tab.privacy', title: 'trust.platform.title', subtitle: 'trust.platform.subtitle',
    html: () => `<div id="trustInstance">${loading()}</div>
      ${section(esc(t('trust.out.title')), esc(t('trust.out.desc_instance')), '<div id="trustOutboundInstance"></div>')}
      ${section(esc(t('imp.server.title')), '', '<div id="trustServerMove"></div>')}
      ${section(esc(t('trust.pub.title_admin')), '', '<div id="trustPublic"></div>')}`,
    load: () => loadTrustInstance(),
  },
  cleanup: {
    tab: 'platform.tab.cleanup', title: 'platform.cleanup.title', subtitle: 'platform.cleanup.subtitle',
    html: () => `<div id="cleanupPane">${loading()}</div>`,
    load: () => mountCleanup(document.getElementById('cleanupPane')),
  },
  plugins: {
    tab: 'platform.tab.plugins', title: 'platform.plugins.title', subtitle: 'platform.plugins.subtitle',
    html: () => `
    <div class="settings-section" id="pluginsSection" style="display:none">
      <h3>${t('admin.plugins.title')}</h3>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">${t('admin.plugins.desc')}</p>
      <form id="pluginUploadForm" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:16px">
        <input type="file" id="pluginZipInput" accept=".zip,application/zip" />
        <button type="submit" class="btn btn-primary btn-sm">${t('admin.plugins.upload_cta')}</button>
        <span style="color:var(--text-muted);font-size:12px">${t('admin.plugins.upload_hint')}</span>
      </form>
      <h4 style="margin:16px 0 8px;font-size:13px">${t('admin.plugins.pending')}</h4>
      <div id="pluginSubmissions"><p style="color:var(--text-muted)">${t('common.loading')}</p></div>
      <h4 style="margin:16px 0 8px;font-size:13px">${t('admin.plugins.title')}</h4>
      <div id="pluginsTable"><p style="color:var(--text-muted)">${t('common.loading')}</p></div>
      <h4 style="margin:16px 0 8px;font-size:13px">${t('admin.plugins.allowlist_title')}</h4>
      <div id="pluginAllowlist"><p style="color:var(--text-muted)">${t('common.loading')}</p></div>
    </div>
      <p class="platform-empty" id="pluginsOff" hidden>${esc(t('platform.plugins.off'))}</p>`,
    load: () => loadPlugins(),
  },
};

// Add User (#10): platform admin provisions a user into ANY workspace. The modal opens in picker
// mode (no fixed workspace) so the admin chooses the target org/workspace. The endpoint
// additionally enforces canAdminWorkspace (platform_admin passes everywhere).
function wireAddUser() {
  document.getElementById('adminAddUserBtn')?.addEventListener('click', () => {
    openAddUserModal(null, {
      onSuccess: (result) => {
        showToast(addUserSuccessMessage(result), 'success');
        loadUsers();
      },
      mapError: mapMutationError,
    });
  });
}

// Create Organization (#35): platform admin provisions a new customer org + its first workspace
// (owned by the admin). The modal reloads on success so the new org shows up in the switcher.
function wireCreateOrg() {
  document.getElementById('adminCreateOrgBtn')?.addEventListener('click', () => {
    openCreateOrgModal({
      onSuccess: (result) => showToast(t('admin.create_org.success', { name: result.name }), 'success'),
    });
  });
}

/*
 * Overview: the numbers an operator checks first, and a list of what needs them — the SSO-only
 * removal requests (a tenant is locked out while one waits), plugin submissions, an available
 * update. Each item links to the page that deals with it. Server: GET /api/admin/overview.
 */
function formatBytes(n) {
  const b = Number(n) || 0;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b < 1024 ** 4) return `${(b / 1024 ** 3).toFixed(b < 100 * 1024 ** 3 ? 2 : 0)} GB`;
  return `${(b / 1024 ** 4).toFixed(2)} TB`;
}

/*
 * One expanded "Needs your attention" item: what exactly is wrong, and a link to where it is fixed.
 * Every value is escaped: organization names, emails and screen names are customer-chosen.
 */
async function loadAttentionDetail(d) {
  const body = d.querySelector('.att-body');
  const item = d.dataset.item;
  const go = (label) => `<a class="att-go" href="${body.dataset.href}">${esc(label)} &rarr;</a>`;
  const ago = (sec) => (sec ? relAgo(sec) : t('platform.att.never'));
  const table = (heads, rows) => rows.length ? `<div class="table-wrap"><table class="att-table"><thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<p class="platform-empty">${esc(t('platform.att.nothing_now'))}</p>`;
  let r = {};
  if (item !== 'host') try { r = await api.adminAttention(item); } catch (err) { body.innerHTML = `<p style="color:var(--danger)">${esc(err.message)}</p>`; return; }
  switch (item) {
    case 'sso':
      body.innerHTML = `<p class="att-why">${esc(t('platform.att.sso_why'))}</p>` +
        table([t('platform.att.col_org'), t('platform.att.col_requested_by'), t('platform.att.col_reason'), t('platform.att.col_waiting')],
          r.rows.map((x) => [esc(x.organization || '—'), esc(x.requested_by || '—'), esc(x.reason || '—'), esc(ago(x.created_at))])) + go(t('platform.att.go_orgs'));
      break;
    case 'plugins':
      body.innerHTML = `<p class="att-why">${esc(t('platform.att.plugins_why'))}</p>` +
        table([t('platform.att.col_plugin'), t('platform.att.col_version'), t('platform.att.col_submitted_by'), t('platform.att.col_waiting')],
          r.rows.map((x) => [esc(x.name || x.plugin_id), esc(x.version || '—'), esc(x.submitted_by || '—'), esc(ago(x.submitted_at))])) + go(t('platform.att.go_plugins'));
      break;
    case 'host':
      body.innerHTML = `<p class="att-why">${esc(t('platform.host.att_why'))}</p>`;
      break;
    case 'update':
      body.innerHTML = `<p class="att-why">${esc(t('platform.att.update_why', { current: r.current, latest: r.latest || '?' }))}</p>` + go(t('platform.att.go_system'));
      break;
    case 'orphans':
      body.innerHTML = `<p class="att-why">${esc(t('platform.att.orphans_why'))}</p>` +
        table([t('platform.att.col_missing_plan'), t('platform.att.col_accounts'), t('platform.att.col_examples')],
          r.rows.map((x) => [`<code>${esc(x.plan_id)}</code>`, esc(String(x.accounts)), esc(x.emails)])) + go(t('platform.att.go_billing'));
      break;
    case 'offline':
      body.innerHTML = `<p class="att-why">${esc(t('platform.att.offline_why'))}</p>` +
        table([t('platform.att.col_screen'), t('platform.att.col_org'), t('platform.att.col_workspace'), t('platform.att.col_last_seen'), t('platform.att.col_app')],
          r.rows.map((x) => [esc(x.screen), esc(x.organization), esc(x.workspace), esc(ago(x.last_heartbeat)), esc(x.app_version || '—')])) + go(t('platform.att.go_orgs'));
      break;
    case 'stale': {
      const c = r.counts || {};
      body.innerHTML = `<p class="att-why">${esc(t('platform.att.stale_why', { a: c.not_warned || 0, b: c.notice || 0, c: c.ready || 0 }))}</p>` +
        table([t('platform.att.col_account'), t('platform.att.col_last_activity'), t('platform.att.col_notice'), t('platform.att.col_uploads')],
          r.rows.map((x) => [esc(x.email), esc(ago(x.last_activity)), esc(t(NOTICE_KEYS[x.notice] || NOTICE_KEYS.not_warned)), esc(x.content_bytes ? formatBytes(x.content_bytes) : '—')])) + go(t('platform.att.go_cleanup'));
      break;
    }
    default:
      body.innerHTML = go(t('platform.att.open'));
  }
}

const NOTICE_KEYS = {
  not_warned: 'platform.att.notice_not_warned',
  notice: 'platform.att.notice_notice',
  ready: 'platform.att.notice_ready',
};

function relAgo(sec) {
  const d = Math.max(0, Math.floor(Date.now() / 1000) - sec);
  if (d < 3600) return t('platform.att.ago_min', { n: Math.max(1, Math.round(d / 60)) });
  if (d < 86400) return t('platform.att.ago_h', { n: Math.round(d / 3600) });
  return t('platform.att.ago_d', { n: Math.round(d / 86400) });
}

/*
 * 3.0: this server's machine — disk, CPU, memory (GET /api/admin/host, lib/host-stats.js). Refreshed
 * every 10 s while the overview is on screen; the timer stops itself once the section is gone.
 */
let hostTimer = null;
function pctBar(pct, warnAt = 85) {
  const p = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  return `<span class="host-bar"><span class="${pct != null && pct >= warnAt ? 'warn' : ''}" style="width:${p}%"></span></span>`;
}
function durationShort(sec) {
  if (!(sec > 0)) return '—';
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? t('platform.host.uptime_d', { d, h }) : h ? t('platform.host.uptime_h', { h, m }) : t('platform.host.uptime_m', { m });
}
// 3.0 TV-safe video copies (server/lib/video-variants.js): the encode queue beside the CPU it uses.
// Shown once the server has had any copy to make (or when the feature is switched off).
function tvCard(v) {
  if (!v || (!v.queued && !(v.running || []).length && !v.failed && !v.ready && v.enabled)) return '';
  const now = (v.running || [])[0];
  const wait = { cpu: 'platform.host.tv_wait_cpu', window: 'platform.host.tv_wait_window', no_ffmpeg: 'platform.host.tv_wait_ffmpeg', disabled: 'platform.host.tv_wait_disabled' }[v.waiting];
  const main = now ? t('platform.host.tv_now', { name: now.filename || now.content_id, secs: now.seconds })
    : wait ? t(wait) : v.queued ? t('platform.host.tv_queue', { n: v.queued }) : t('platform.host.tv_idle');
  const sub = [now && v.queued ? t('platform.host.tv_queue', { n: v.queued }) : '', v.failed ? t('platform.host.tv_failed', { n: v.failed }) : '', v.encoder || '']
    .filter(Boolean).join(' · ');
  return `<div class="host-card">
        <span class="host-k">${esc(t('platform.host.tv'))}</span>
        <span class="host-v" style="font-size:14px">${esc(main)}</span>
        <span class="host-s">${esc(sub)}</span>
      </div>`;
}
/*
 * Traffic (server/lib/traffic-ledger.js): what this server served, attributed, beside the network
 * interface's own totals. Bars per hour (up to 7 days) or per day; the host line includes what never
 * reaches the web server (live video, backups, updates).
 */
async function loadTraffic() {
  const el = document.getElementById('platformTraffic');
  if (!el) return;
  const days = Number(document.getElementById('trafficDays')?.value || 7);
  let r;
  try { r = await api.adminTraffic(days); } catch (err) { el.innerHTML = `<p class="host-warn">${esc(err.message)}</p>`; return; }
  if (!document.contains(el)) return;
  const tot = r.totals || {};
  const card = (k, v, s = '') => `<div class="host-card"><span class="host-k">${esc(k)}</span><span class="host-v">${esc(v)}</span>${s ? `<span class="host-s">${esc(s)}</span>` : ''}</div>`;
  const gap = tot.host_tx > 0 ? Math.max(0, tot.host_tx - tot.attributed_out) : null;
  const m = r.month || {};
  const quota = m.quota_bytes > 0
    ? `<div class="host-card"><span class="host-k">${esc(t('platform.traffic.month'))}</span>
         <span class="host-v">${esc(t('platform.host.pct_used', { n: Math.round(m.quota_pct) }))}</span>${pctBar(m.quota_pct, 80)}
         <span class="host-s">${esc(t('platform.traffic.month_of', { used: formatBytes(m.host_tx), quota: formatBytes(m.quota_bytes) }))}</span></div>`
    : card(t('platform.traffic.month'), formatBytes(m.host_tx || m.attributed_out || 0), t('platform.traffic.no_quota'));
  // Bars: attributed out (solid) with the host's out behind it (faint), same scale.
  const hostBy = new Map((r.host_series || []).map((x) => [String(x.t), x.tx]));
  const pts = (r.series || []).map((x) => ({ t: x.t, out: x.out || 0, host: hostBy.get(String(x.t)) || 0 }));
  for (const [tKey, tx] of hostBy) if (!pts.some((p) => String(p.t) === tKey)) pts.push({ t: tKey, out: 0, host: tx });
  pts.sort((a, b) => (String(a.t) < String(b.t) ? -1 : 1));
  const max = Math.max(1, ...pts.map((p) => Math.max(p.out, p.host)));
  const W = 720, H = 140, bw = pts.length ? W / pts.length : W;
  const label = (p) => r.granularity === 'hour' ? new Date(Number(p.t) * 1000).toLocaleString() : String(p.t);
  const chart = pts.length ? `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:140px;display:block" role="img" aria-label="${esc(t('platform.traffic.chart'))}">
      ${pts.map((p, i) => `<g><title>${esc(label(p))}: ${esc(formatBytes(p.out))} / ${esc(formatBytes(p.host))}</title>
        <rect x="${i * bw}" y="${H - (p.host / max) * H}" width="${Math.max(1, bw - 1)}" height="${(p.host / max) * H}" fill="var(--text-muted)" opacity=".25"/>
        <rect x="${i * bw}" y="${H - (p.out / max) * H}" width="${Math.max(1, bw - 1)}" height="${(p.out / max) * H}" fill="var(--accent, #3b82f6)"/></g>`).join('')}
    </svg>
    <p style="font-size:12px;color:var(--text-muted)">${esc(t('platform.traffic.legend'))}</p>` : `<p style="color:var(--text-muted)">${esc(t('platform.traffic.empty'))}</p>`;
  const table = (head, rows) => rows.length ? `<table class="corp-table"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<p style="color:var(--text-muted)">—</p>`;
  const share = (v) => tot.attributed_out > 0 ? `${Math.round((v / tot.attributed_out) * 100)}%` : '';
  el.innerHTML = `
    <div class="host-grid">
      ${card(t('platform.traffic.served'), formatBytes(tot.attributed_out || 0), t('platform.traffic.requests', { n: (tot.requests || 0).toLocaleString() }))}
      ${card(t('platform.traffic.host_out'), r.host_available ? formatBytes(tot.host_tx || 0) : '—', r.host_available ? t('platform.traffic.host_in', { n: formatBytes(tot.host_rx || 0) }) : t('platform.traffic.host_na'))}
      ${card(t('platform.traffic.other'), gap == null ? '—' : formatBytes(gap), t('platform.traffic.other_hint'))}
      ${quota}
    </div>
    ${section(esc(t('platform.traffic.over_time')), '', chart)}
    ${section(esc(t('platform.traffic.by_category')), '', table([t('platform.traffic.col_category'), t('platform.traffic.col_out'), t('platform.traffic.col_share'), t('platform.traffic.col_requests')],
      (r.by_category || []).map((c) => [esc(t(`platform.traffic.cat.${c.category}`)), esc(formatBytes(c.out || 0)), esc(share(c.out || 0)), esc((c.req || 0).toLocaleString())])))}
    ${section(esc(t('platform.traffic.top_workspaces')), '', table([t('platform.traffic.col_workspace'), t('platform.traffic.col_org'), t('platform.traffic.col_out'), t('platform.traffic.col_share')],
      (r.top_workspaces || []).map((w) => [esc(w.name || w.id), esc(w.org || ''), esc(formatBytes(w.out || 0)), esc(share(w.out || 0))])))}
    ${section(esc(t('platform.traffic.top_screens')), esc(t('platform.traffic.top_screens_hint')), table([t('platform.traffic.col_screen'), t('platform.traffic.col_workspace'), t('platform.traffic.col_out')],
      (r.top_devices || []).map((d) => [esc(d.name || d.id), esc(d.workspace || ''), esc(formatBytes(d.out || 0))])))}
    ${r.nodes && r.nodes.length > 1 ? `<p style="font-size:12px;color:var(--text-muted)">${esc(t('platform.traffic.nodes', { n: r.nodes.length }))}</p>` : ''}`;
}

async function loadHost() {
  clearTimeout(hostTimer);
  const el = document.getElementById('platformHost');
  if (!el) return;
  let h;
  try { h = await api.adminHost(); } catch (err) { el.innerHTML = ''; return; }
  if (!document.contains(el)) return;
  const disk = (d) => {
    const used = d.total - d.free;
    const pct = Math.round((used / d.total) * 1000) / 10;
    return `<div class="host-card" title="${esc(d.path)}">
      <span class="host-k">${esc(t(d.role === 'uploads' ? 'platform.host.disk_uploads' : 'platform.host.disk'))}</span>
      <span class="host-v">${esc(t('platform.host.pct_used', { n: Math.round(pct) }))}</span>
      ${pctBar(pct, 90)}
      <span class="host-s">${esc(t('platform.host.disk_free', { free: formatBytes(d.free), total: formatBytes(d.total) }))}</span>
    </div>`;
  };
  const cpu = h.cpu || {};
  const mem = h.memory || {};
  const memUsed = mem.total && mem.available != null ? mem.total - mem.available : null;
  const memPct = memUsed != null ? Math.round((memUsed / mem.total) * 1000) / 10 : null;
  const warn = (h.warnings || []).map((w) => w.kind === 'disk_low'
    ? t('platform.host.warn_disk', { free: formatBytes(w.free) })
    : t('platform.host.warn_mem', { free: formatBytes(w.available) }));
  el.innerHTML = `
    <h3 class="platform-subhead">${esc(t('platform.host.title'))} <span class="host-name">${esc(h.hostname || '')}</span></h3>
    ${warn.length ? `<p class="host-warn">&#9888;&#65039; ${warn.map(esc).join(' ')}</p>` : ''}
    <div class="host-grid">
      ${(h.disks || []).map(disk).join('') || `<div class="host-card"><span class="host-k">${esc(t('platform.host.disk'))}</span><span class="host-v">—</span></div>`}
      <div class="host-card">
        <span class="host-k">${esc(t('platform.host.cpu'))}</span>
        <span class="host-v">${cpu.pct == null ? '—' : esc(t('platform.host.pct_busy', { n: Math.round(cpu.pct) }))}</span>
        ${pctBar(cpu.pct)}
        <span class="host-s">${esc(tn('platform.host.cores', cpu.cores || 0))}${cpu.load ? ` · ${esc(t('platform.host.load', { l: cpu.load.join(' / ') }))}` : ''}</span>
      </div>
      ${tvCard(h.video_variants)}
      <div class="host-card">
        <span class="host-k">${esc(t('platform.host.memory'))}</span>
        <span class="host-v">${memPct == null ? '—' : esc(t('platform.host.pct_used', { n: Math.round(memPct) }))}</span>
        ${pctBar(memPct, 90)}
        <span class="host-s">${memUsed == null ? '' : esc(t('platform.host.mem_used', { used: formatBytes(memUsed), total: formatBytes(mem.total) }))}${mem.process_rss ? ` · ${esc(t('platform.host.mem_app', { n: formatBytes(mem.process_rss) }))}` : ''}</span>
      </div>
    </div>
    <p class="host-foot">${esc(t('platform.host.foot', { db: h.db_bytes ? formatBytes(h.db_bytes) : '—', up: durationShort(h.uptime && h.uptime.process_sec), host: durationShort(h.uptime && h.uptime.host_sec) }))}</p>`;
  hostTimer = setTimeout(loadHost, 10000);
}

async function loadOverview() {
  const el = document.getElementById('platformOverview');
  if (!el) return;
  try {
    const o = await api.adminOverview();
    const card = (href, value, label, sub) => `
      <a class="platform-stat" href="${href}">
        <span class="platform-stat-n">${esc(String(value))}</span>
        <span class="platform-stat-l">${esc(label)}</span>
        ${sub ? `<span class="platform-stat-s">${esc(sub)}</span>` : ''}
      </a>`;
    const attention = [];
    if (o.sso_only_requests > 0) attention.push(['sso', '#/platform/orgs', tn('platform.overview.att_sso', o.sso_only_requests), 'warn']);
    if (o.plugin_submissions > 0) attention.push(['plugins', '#/platform/plugins', tn('platform.overview.att_plugins', o.plugin_submissions), 'info']);
    if (o.update_available) attention.push(['update', '#/platform/system', t('platform.overview.att_update', { v: o.latest_version }), 'info']);
    for (const w of o.host_warnings || []) {
      attention.push(['host', '#/platform/overview', w.kind === 'disk_low'
        ? t('platform.host.warn_disk', { free: formatBytes(w.free) })
        : t('platform.host.warn_mem', { free: formatBytes(w.available) }), 'warn']);
    }
    if (o.orphaned_plan_users > 0) attention.push(['orphans', '#/platform/billing', tn('platform.overview.att_orphans', o.orphaned_plan_users), 'warn']);
    if (o.stale_accounts_180d > 0) attention.push(['stale', '#/platform/cleanup', tn('platform.overview.att_stale', o.stale_accounts_180d), 'info']);
    if (o.screens_offline_24h > 0) attention.push(['offline', '#/platform/orgs', tn('platform.overview.att_offline', o.screens_offline_24h), 'info']);
    const mini = (href, value, label, sub) => `
      <a class="platform-mini" href="${href}">
        <span class="platform-mini-n">${esc(String(value))}</span>
        <span class="platform-mini-l">${esc(label)}</span>
        ${sub ? `<span class="platform-mini-s">${esc(sub)}</span>` : ''}
      </a>`;
    el.innerHTML = `
      <div class="platform-stats">
        ${card('#/platform/users', o.users, t('platform.overview.users'), tn('platform.overview.users_sub', o.platform_staff))}
        ${card('#/platform/orgs', o.organizations, t('platform.overview.orgs'), tn('platform.overview.workspaces', o.workspaces))}
        ${card('#/platform/orgs', o.devices, t('platform.overview.devices'), t('platform.overview.online', { n: o.devices_online }))}
        ${card('#/platform/billing', o.paying_accounts, t('platform.overview.paying'), tn('platform.overview.trialing', o.trialing))}
      </div>
      <div id="platformHost"></div>
      <h3 class="platform-subhead">${esc(t('platform.overview.health'))}</h3>
      <div class="platform-minis">
        ${mini('#/platform/users', o.new_users_7d, t('platform.overview.new_7d'))}
        ${mini('#/platform/cleanup', o.inactive_30d, t('platform.overview.inactive_30d'), tn('platform.overview.never_signed_in', o.never_signed_in))}
        ${mini('#/platform/cleanup', o.accounts_no_screens, t('platform.overview.no_screens'), tn('platform.overview.orgs_no_screens', o.orgs_no_screens))}
        ${mini('#/platform/orgs', o.screens_offline_24h, t('platform.overview.offline_24h'))}
        ${mini('#/platform/billing', o.trials_ending_7d, t('platform.overview.trials_ending'))}
        ${mini('#/platform/users', o.unverified_emails, t('platform.overview.unverified'))}
        ${mini('#/platform/system', formatBytes(o.storage_bytes), t('platform.overview.storage'))}
        ${mini('#/platform/cleanup', o.stale_accounts_180d, t('platform.overview.stale'), t('platform.overview.stale_sub'))}
      </div>
      <div id="platformFunnel"></div>
      <div id="platformFeedback"></div>
      <div class="settings-section">
        <h3>${esc(t('platform.overview.attention'))}</h3>
        ${attention.length ? `<div class="platform-attention">${attention.map(([item, href, text, kind]) => `
          <details class="att att-${kind}" data-item="${item}">
            <summary><span>${esc(text)}</span><span class="att-chev" aria-hidden="true"></span></summary>
            <div class="att-body" data-href="${href}"><p class="platform-empty">${esc(t('common.loading'))}</p></div>
          </details>`).join('')}</div>`
          : `<p class="platform-empty">${esc(t('platform.overview.all_clear'))}</p>`}
      </div>
      <p class="platform-version">${esc(t('platform.overview.version', { v: o.version }))}</p>`;
    loadFunnel();
    loadFeedback();
    loadHost();
    // Details load the first time an item is opened (GET /admin/overview/attention/:item).
    el.querySelectorAll('details.att').forEach((d) => {
      d.addEventListener('toggle', () => { if (d.open && !d.dataset.loaded) { d.dataset.loaded = '1'; loadAttentionDetail(d); } });
    });
  } catch (err) {
    el.innerHTML = `<p style="color:var(--danger)">${esc(err.message)}</p>`;
  }
}

/*
 * 3.0: the trial-to-paid funnel (GET /api/subscription/funnel, lib/conversion-events.js). Hidden on
 * a self-hosted instance, which records nothing. Each step is the share of the last 30 days' signups
 * who reached it, so a change to onboarding or pricing shows up as a moved number, not an anecdote.
 */
async function loadFunnel() {
  const host = document.getElementById('platformFunnel');
  if (!host) return;
  let f;
  try { f = await api.adminConversionFunnel(30); } catch { return; }
  if (!f || !f.enabled || !Array.isArray(f.steps)) return;
  const base = (f.steps[0] && f.steps[0].accounts) || 0;
  const rows = f.steps.map((st) => {
    const pct = base ? Math.round((st.accounts / base) * 100) : 0;
    return `<div class="funnel-row">
        <span class="funnel-label">${esc(t('platform.funnel.step.' + st.event))}</span>
        <span class="funnel-bar"><span style="width:${pct}%"></span></span>
        <span class="funnel-n">${esc(String(st.accounts))}${base ? ` · ${pct}%` : ''}</span>
      </div>`;
  }).join('');
  const hits = (f.limit_hits || []).map((h) => `${esc(String(h.code || '?'))}: ${esc(String(h.n))}`).join(' · ');
  host.innerHTML = `<div class="settings-section">
      <h3>${esc(t('platform.funnel.title'))}</h3>
      <p class="platform-empty" style="margin-bottom:10px">${esc(t('platform.funnel.sub', { days: f.days }))}</p>
      <div class="funnel">${rows}</div>
      ${hits ? `<p class="platform-empty" style="margin-top:8px">${esc(t('platform.funnel.limit_hits'))} ${hits}</p>` : ''}
      ${sourcesHtml(f)}
    </div>`;
  host.querySelectorAll('[data-touch]').forEach((b) => b.addEventListener('click', () => {
    host.querySelectorAll('[data-touch-table]').forEach((tb) => { tb.hidden = tb.dataset.touchTable !== b.dataset.touch; });
    host.querySelectorAll('[data-touch]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
}

// Signups by source (lib/referral-source.js, conversion-events bySource): first touch, or last touch.
function sourcesHtml(f) {
  const table = (rows, touch, hidden) => `<div class="table-wrap" data-touch-table="${touch}"${hidden ? ' hidden' : ''}><table class="corp-table">
      <thead><tr>${['source', 'channel', 'signups', 'paired', 'checkout', 'paid'].map((c) => `<th scope="col">${esc(t('platform.funnel.col.' + c))}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${esc(String(r.source))}</td><td>${esc(String(r.channel))}</td><td>${esc(String(r.signups))}</td><td>${esc(String(r.paired))}</td><td>${esc(String(r.checkout))}</td><td>${esc(String(r.paid))}</td></tr>`).join('')}</tbody>
    </table></div>`;
  if (!Array.isArray(f.by_source) || !f.by_source.length) return '';
  return `<h4 style="margin:16px 0 4px">${esc(t('platform.funnel.sources_title'))}</h4>
    <p class="platform-empty" style="margin:0 0 8px">${esc(t('platform.funnel.sources_sub'))}</p>
    <div role="group" style="display:flex;gap:6px;margin-bottom:6px">
      <button type="button" class="btn btn-secondary btn-sm" data-touch="first" aria-pressed="true">${esc(t('platform.funnel.sources_first'))}</button>
      <button type="button" class="btn btn-secondary btn-sm" data-touch="last" aria-pressed="false">${esc(t('platform.funnel.sources_last'))}</button>
      <button type="button" class="btn btn-secondary btn-sm" data-touch="journey" aria-pressed="false">${esc(t('platform.funnel.sources_journey'))}</button>
    </div>
    ${table(f.by_source, 'first', false)}${table(f.by_last_source || [], 'last', true)}${journeyTable(f.by_journey || [])}`;
}

// First landing page bucketed by journey (lib/referral-source.js journeyOf): calculator, migration, ...
function journeyTable(rows) {
  return `<div class="table-wrap" data-touch-table="journey" hidden><table class="corp-table">
      <thead><tr>${['journey', 'signups', 'paired', 'checkout', 'paid'].map((c) => `<th scope="col">${esc(t('platform.funnel.col.' + c))}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${esc(t('platform.funnel.journey.' + r.journey))}</td><td>${esc(String(r.signups))}</td><td>${esc(String(r.paired))}</td><td>${esc(String(r.checkout))}</td><td>${esc(String(r.paid))}</td></tr>`).join('')}</tbody>
    </table></div>`;
}

/*
 * The feedback loop (GET /api/feedback/admin, server/lib/feedback.js): every rating and comment of
 * the last 30 days, each with what that account went on to do, so "why are people not converting"
 * is answered in their words next to the funnel above. Hidden on a self-hosted instance.
 */
async function loadFeedback() {
  const host = document.getElementById('platformFeedback');
  if (!host) return;
  let f;
  try { f = await api.adminFeedback(30); } catch { return; }
  if (!f || !f.enabled) return;
  const trig = (k) => t('platform.feedback.trigger.' + k);
  const journey = (j) => [j.screens ? `${j.screens} ${j.screens === 1 ? 'screen' : 'screens'}` : 'no screens', j.first_publish ? 'published' : '',
    j.limit_hit ? 'hit a limit' : '', j.checkout_start ? 'checkout' : '', j.checkout_complete ? 'paid' : ''].filter(Boolean).join(' · ');
  const by = (f.by_trigger || []).map((b) => `<span class="platform-empty">${esc(trig(b.trigger))}: <b>${esc(String(b.answers))}</b>${b.average != null ? ` · ${esc(String(b.average))}/5` : ''}</span>`).join(' &nbsp; ');
  const reasons = (f.reasons || []).slice(0, 8).map((r) => `${esc(trig(r.trigger))} · ${esc(t('feedback.reason.' + r.reason))}: ${esc(String(r.n))}`).join(' &nbsp;·&nbsp; ');
  const items = (f.entries || []).slice(0, 100).map((e) => `<div class="feedback-item${e.rating != null && e.rating <= 2 ? ' low' : ''}">
      <div><b>${e.rating != null ? esc(String(e.rating)) + '/5' : '–'}</b> · ${esc(trig(e.trigger))} · ${esc(e.email || '?')}
        <span class="meta">· ${esc(new Date(e.created_at * 1000).toLocaleDateString())} · ${esc(journey(e.journey || {}))}${e.source === 'email' ? ' · email' : ''}</span></div>
      ${e.reasons && e.reasons.length ? `<div class="meta">${e.reasons.map((r) => esc(t('feedback.reason.' + r))).join(', ')}</div>` : ''}
      ${e.comment ? `<div>${esc(e.comment)}</div>` : ''}
    </div>`).join('');
  host.innerHTML = `<div class="settings-section">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <h3 style="margin:0">${esc(t('platform.feedback.title'))}</h3>
        <button type="button" class="btn btn-secondary btn-sm" id="feedbackCsvBtn">${esc(t('platform.feedback.csv'))}</button>
      </div>
      <p class="platform-empty" style="margin:6px 0 10px">${esc(t('platform.feedback.sub', { days: f.days }))}</p>
      ${f.total ? `<p style="margin:0 0 6px">${esc(tn('platform.feedback.total', f.total, { avg: f.average ?? '–' }))}</p><div>${by}</div>
        ${reasons ? `<p class="platform-empty" style="margin-top:8px">${esc(t('platform.feedback.reasons'))}: ${reasons}</p>` : ''}
        <div class="feedback-list">${items}</div>` : `<p class="platform-empty">${esc(t('platform.feedback.none'))}</p>`}
    </div>`;
  document.getElementById('feedbackCsvBtn')?.addEventListener('click', async () => {
    try {
      const r = await fetch('/api/feedback/admin.csv?days=90', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a'); a.href = url; a.download = 'screentinker-feedback-90d.csv'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { showToast(e.message, 'error'); }
  });
}

// #36: list organizations with owner + resource counts; platform admin can
// cascade-delete an org or an individual workspace (type-the-name confirm).
/*
 * Pending "stop requiring single sign-on" requests.
 *
 * The notification email tells the operator to review this under Admin, and for a while it did not
 * exist — the only way to approve was curl, while the customer sat locked out. The section hides
 * itself when there is nothing pending so it is never noise.
 */
async function loadSsoOnlyRequests() {
  const section = document.getElementById('ssoOnlySection');
  const host = document.getElementById('ssoOnlyRequests');
  if (!section || !host) return;
  // NB: `api` is a map of named methods, not a generic client — there is no api.get(), and calling
  // one silently hid this whole section behind the catch below.
  const authed = (path, init = {}) => fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}`, ...(init.headers || {}) },
  });

  let requests = [];
  try {
    const res = await authed('/organizations/sso-only/removal-requests');
    if (!res.ok) throw new Error(String(res.status));
    requests = (await res.json()).requests || [];
  } catch {
    section.style.display = 'none';
    return;
  }
  // Clear as well as hide: leaving the last decided request in the tree kept its live
  // Approve/Reject listeners attached to a request that no longer exists.
  if (!requests.length) { host.innerHTML = ''; section.style.display = 'none'; return; }
  section.style.display = '';

  host.innerHTML = requests.map((r) => `
    <div style="border:1px solid var(--border);border-radius:var(--radius);padding:12px;margin-bottom:8px">
      <div><strong>${esc(r.organization_name || r.organization_id)}</strong></div>
      <div style="font-size:12px;color:var(--text-muted);margin-top:2px">
        ${esc(t('admin.sso_only.requested_by', { who: r.requested_by_email || 'unknown' }))}
      </div>
      ${r.reason ? `<div style="font-size:12px;margin-top:6px">${esc(r.reason)}</div>` : ''}
      <div style="font-size:12px;color:var(--warning,#b45309);margin-top:8px">${esc(t('admin.sso_only.effect'))}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
        <button class="btn btn-danger btn-sm" data-sso-approve="${esc(r.id)}">${esc(t('admin.sso_only.approve'))}</button>
        <button class="btn btn-secondary btn-sm" data-sso-reject="${esc(r.id)}">${esc(t('admin.sso_only.reject'))}</button>
      </div>
    </div>`).join('');

  const decide = async (id, decision) => {
    try {
      const res = await authed(`/organizations/sso-only/removal-requests/${id}/${decision}`, { method: 'POST', body: '{}' });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))).error) || String(res.status));
      showToast(t(decision === 'approve' ? 'admin.sso_only.approved' : 'admin.sso_only.rejected'), 'success');
      await loadSsoOnlyRequests();
    } catch (e) {
      showToast((e && e.message) || t('admin.sso_only.failed'), 'error');
    }
  };
  // Approving RE-OPENS password sign-in for a whole organization, so it is confirmed; rejecting
  // only leaves the safe state in place and is not.
  host.querySelectorAll('[data-sso-approve]').forEach((b) => b.addEventListener('click', async () => {
    if (await confirmDialog({ message: t('admin.sso_only.confirm') })) decide(b.dataset.ssoApprove, 'approve');
  }));
  host.querySelectorAll('[data-sso-reject]').forEach((b) => b.addEventListener('click', () => decide(b.dataset.ssoReject, 'reject')));
}

// Search the organization cards by org name, owner name/email or workspace name.
function wireOrgFilter(el) {
  const search = document.getElementById('orgSearch');
  const count = document.getElementById('orgCount');
  if (!search) return;
  const cards = [...el.querySelectorAll('.org-card[data-filter-text]')];
  const apply = () => {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    for (const c of cards) { const ok = !q || c.dataset.filterText.includes(q); c.hidden = !ok; if (ok) shown++; }
    if (count) count.textContent = t('platform.orgs.showing', { n: shown, total: cards.length });
  };
  search.oninput = apply;
  apply();
}

async function loadOrgs() {
  const el = document.getElementById('orgsTable');
  if (!el) return;
  let orgs;
  try {
    orgs = await api.adminListOrgs();
  } catch (err) {
    el.innerHTML = `<p style="color:var(--danger)">${esc(err.message || t('platform.load_orgs_failed'))}</p>`;
    return;
  }
  // #talk: the per-org Talk controls are only meaningful when the TALK_ENABLED master switch is on.
  // (The per-org flag gates on top of it, so with the master off the toggle would be a no-op.)
  let talkMaster = false;
  try { const s = await api.getServerStatus(); talkMaster = !!(s && s.features && s.features.talk); } catch (_) {}
  if (!orgs.length) {
    el.innerHTML = `<p style="color:var(--text-muted)">${t('admin.orgs.empty')}</p>`;
    return;
  }
  el.innerHTML = orgs.map(o => {
    const wsRows = (o.workspaces || []).map(w => `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 10px;border-top:1px solid var(--border)">
        <div style="font-size:13px">${esc(w.name)}
          <span style="color:var(--text-muted);font-size:11px">· ${w.device_count} ${t('admin.orgs.devices')} · ${w.member_count} ${t('admin.orgs.members')}</span>
        </div>
        <button class="btn btn-danger btn-sm" data-del-ws="${esc(w.id)}" data-ws-name="${esc(w.name)}">${t('admin.orgs.delete_ws')}</button>
      </div>`).join('');
    return `
      <div class="org-card" style="border:1px solid var(--border);border-radius:var(--radius);margin-bottom:10px" data-filter-text="${esc([o.name, o.owner_email, o.owner_name, ...(o.workspaces || []).map((w) => w.name)].filter(Boolean).join(' ').toLowerCase())}">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:var(--bg-secondary)">
          <div>
            <div style="font-weight:600">${esc(o.name)}</div>
            <div style="color:var(--text-muted);font-size:11px">
              ${t('admin.orgs.owner')}: ${esc(o.owner_email || '—')} ·
              ${o.workspace_count} ${t('admin.orgs.workspaces')} · ${o.device_count} ${t('admin.orgs.devices')} · ${o.member_count} ${t('admin.orgs.members')}
            </div>
          </div>
          <button class="btn btn-secondary btn-sm" data-rename-org="${esc(o.id)}" data-org-name="${esc(o.name)}">${t('org_rename.rename')}</button>
          <button class="btn btn-danger btn-sm" data-del-org="${esc(o.id)}" data-org-name="${esc(o.name)}">${t('admin.orgs.delete_org')}</button>
        </div>
        ${talkMaster ? `
        <div style="padding:10px 12px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:8px">
          <label style="display:flex;align-items:center;gap:8px;font-size:13px">
            <input type="checkbox" data-org-talk="${esc(o.id)}"${o.talk_enabled ? ' checked' : ''}>
            ${t('admin.orgs.talk_enable')}
          </label>
          <label style="font-size:12px;color:var(--text-muted)">${t('admin.orgs.talk_ice_label')}</label>
          <textarea data-org-ice="${esc(o.id)}" rows="2" placeholder='[{"urls":"turn:turn.example.com:3478","username":"u","credential":"p"}]'
            style="font-family:monospace;font-size:12px;width:100%;box-sizing:border-box">${esc(o.ice_servers || '')}</textarea>
          <div><button class="btn btn-secondary btn-sm" data-org-talk-save="${esc(o.id)}">${t('admin.orgs.talk_save')}</button></div>
        </div>` : ''}
        ${wsRows}
      </div>`;
  }).join('');
  wireOrgFilter(el);

  if (talkMaster) el.querySelectorAll('[data-org-talk-save]').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.dataset.orgTalkSave;
    const enabled = el.querySelector(`[data-org-talk="${id}"]`)?.checked ? 1 : 0;
    const ice = (el.querySelector(`[data-org-ice="${id}"]`)?.value || '').trim();
    try {
      await api.adminSetOrgTalk(id, { talk_enabled: enabled, ice_servers: ice || null });
      showToast(t('admin.orgs.talk_saved'), 'success');
    } catch (e) { showToast((e && e.message) || t('admin.orgs.talk_save_failed'), 'error'); }
  }));

  // #951: rename (PUT /api/organizations/:id/name; a platform admin may rename any organization).
  el.querySelectorAll('[data-rename-org]').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.dataset.renameOrg, old = btn.dataset.orgName;
    const name = ((await promptDialog({ label: t('org_rename.prompt', { name: old }), value: old })) || '').trim();
    if (!name || name === old) return;
    try {
      await api.renameOrganization(id, name);
      showToast(t('org_rename.done', { name }), 'success');
      loadOrgs();
    } catch (e) { showToast((e && e.message) || t('org_rename.failed'), 'error'); }
  }));

  el.querySelectorAll('[data-del-org]').forEach(btn => btn.addEventListener('click', () => {
    const id = btn.dataset.delOrg, name = btn.dataset.orgName;
    openTypeToConfirmModal({
      title: t('admin.orgs.delete_org_title'),
      body: t('admin.orgs.delete_org_body', { name: esc(name) }),
      expected: name,
      confirmLabel: t('admin.orgs.delete_org'),
      onConfirm: async () => {
        try {
          await api.adminDeleteOrg(id);
        } catch (e) {
          // Stripe still charges for it: say which subscriptions, so they can be cancelled or moved there first.
          if (!e || e.code !== 'STRIPE_PAYMENTS') throw e;
          const subs = ((e.body && e.body.subscriptions) || []).map((x) => `  ${x.id}${x.status ? ' (' + x.status + ')' : ''}, ${x.holder === 'owner' ? t('admin.orgs.stripe_owner') : t('admin.orgs.stripe_org')}${x.customer ? ' ' + x.customer : ''}`).join('\n');
          if (!(await confirmDialog({ message: `${e.message}\n\n${subs}\n\n${t('admin.orgs.stripe_delete_anyway')}`, danger: true }))) throw new Error(t('admin.orgs.stripe_not_deleted'));
          await api.adminDeleteOrg(id, { acknowledge_stripe: true });
        }
        showToast(t('admin.orgs.org_deleted', { name }), 'success');
        loadOrgs(); loadUsers();
      },
    });
  }));
  el.querySelectorAll('[data-del-ws]').forEach(btn => btn.addEventListener('click', () => {
    const id = btn.dataset.delWs, name = btn.dataset.wsName;
    openTypeToConfirmModal({
      title: t('admin.orgs.delete_ws_title'),
      body: t('admin.orgs.delete_ws_body', { name: esc(name) }),
      expected: name,
      confirmLabel: t('admin.orgs.delete_ws'),
      onConfirm: async () => {
        await api.adminDeleteWorkspace(id);
        showToast(t('admin.orgs.ws_deleted', { name }), 'success');
        loadOrgs();
      },
    });
  }));
}

// #15: instance-level default branding form (platform default; every workspace
// without its own white-label inherits this, as does the login page).
async function loadBranding() {
  const el = document.getElementById('brandingForm');
  if (!el) return;
  let b = {};
  try { b = await api.adminGetBranding(); } catch (e) { el.innerHTML = `<p style="color:var(--danger)">${esc(e.message || t('platform.load_failed'))}</p>`; return; }
  const v = (x) => esc(x == null ? '' : x);
  el.innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;max-width:640px">
      <div class="form-group" style="grid-column:1/-1"><label>${t('admin.branding.brand_name')}</label><input type="text" id="brBrandName" class="input" placeholder="ScreenTinker" value="${v(b.brand_name)}"></div>
      <div class="form-group"><label>${t('admin.branding.primary_color')}</label><input type="text" id="brPrimary" class="input" placeholder="#3B82F6" value="${v(b.primary_color)}"></div>
      <div class="form-group"><label>${t('admin.branding.bg_color')}</label><input type="text" id="brBg" class="input" placeholder="#111827" value="${v(b.bg_color)}"></div>
      <div class="form-group" style="grid-column:1/-1"><label>${t('admin.branding.logo_url')}</label><input type="text" id="brLogo" class="input" placeholder="https://…/logo.png" value="${v(b.logo_url)}"></div>
      <div class="form-group" style="grid-column:1/-1"><label>${t('admin.branding.favicon_url')}</label><input type="text" id="brFavicon" class="input" placeholder="https://…/favicon.ico" value="${v(b.favicon_url)}"></div>
      <div class="form-group" style="grid-column:1/-1"><label>${t('admin.branding.custom_css')}</label><textarea id="brCss" class="input" rows="3" placeholder="/* optional */">${v(b.custom_css)}</textarea></div>
      <label style="grid-column:1/-1;display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
        <input type="checkbox" id="brHide" ${b.hide_branding ? 'checked' : ''}> ${t('admin.branding.hide_branding')}
      </label>
    </div>
    <button class="btn btn-primary btn-sm" id="brSave" style="margin-top:12px">${t('admin.branding.save')}</button>
  `;
  document.getElementById('brSave').onclick = async () => {
    try {
      await api.adminSetBranding({
        // Empty stays empty (the placeholder shows the default): with Hide platform branding an
        // empty name is what gives screens no product name at all (server lib/branding.js playerBrand).
        brand_name: document.getElementById('brBrandName').value.trim(),
        primary_color: document.getElementById('brPrimary').value.trim() || null,
        bg_color: document.getElementById('brBg').value.trim() || null,
        logo_url: document.getElementById('brLogo').value.trim() || null,
        favicon_url: document.getElementById('brFavicon').value.trim() || null,
        custom_css: document.getElementById('brCss').value.trim() || null,
        hide_branding: document.getElementById('brHide').checked,
      });
      showToast(t('admin.branding.saved'), 'success');
    } catch (err) { showToast(err.message, 'error'); }
  };
}

/*
 * Search + role filter over the rendered users table (Platform → Users). Client-side: the list is
 * already fully loaded, and filtering must not re-fire the plan and role selects' requests.
 */
function wireUserFilters(el) {
  const search = document.getElementById('userSearch');
  const role = document.getElementById('userRoleFilter');
  const count = document.getElementById('userCount');
  if (!search || !role) return;
  const rows = [...el.querySelectorAll('tr[data-filter-text]')];
  const apply = () => {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    for (const r of rows) {
      const ok = (!q || r.dataset.filterText.includes(q)) && (!role.value || r.dataset.filterKind === role.value);
      r.hidden = !ok;
      if (ok) shown++;
    }
    if (count) count.textContent = t('platform.users.showing', { n: shown, total: rows.length });
  };
  search.oninput = apply;
  role.onchange = apply;
  apply();
}

async function loadUsers() {
  const el = document.getElementById('allUsersTable');
  try {
    // Every plan, hidden ones included. /api/subscription/plans filters `active = 1` for the pricing
    // page, so a hidden plan (a customer's own plan, a comped or beta tier) could not be assigned
    // here, although the plan editor promises it can. The admin list needs a platform admin, the
    // same role /subscription/assign needs; anyone else still gets the public list to look at.
    const [users, plans] = await Promise.all([
      API('/auth/users'),
      api.adminListPlans()
        .then(r => r.plans)
        .catch(() => fetch('/api/subscription/plans').then(r => r.json())),
    ]);
    const currentUser = JSON.parse(localStorage.getItem('user') || '{}');

    el.innerHTML = `
      <div class="table-wrap">
      <table style="width:100%;border-collapse:collapse;font-size:13px;min-width:720px">
        <thead><tr style="border-bottom:1px solid var(--border)">
          <th style="padding:8px;text-align:left;color:var(--text-muted)">${t('admin.col.user')}</th>
          <th style="padding:8px;text-align:left;color:var(--text-muted)">${t('admin.col.auth')}</th>
          <th style="padding:8px;text-align:left;color:var(--text-muted)">${t('admin.col.last_login')}</th>
          <th style="padding:8px;text-align:left;color:var(--text-muted)">${t('admin.col.role')}</th>
          <th style="padding:8px;text-align:left;color:var(--text-muted)">${t('admin.col.plan')}</th>
          <th style="padding:8px;text-align:left;color:var(--text-muted)">${t('admin.col.workspace')}</th>
          <th style="padding:8px;text-align:left;color:var(--text-muted)">${t('admin.col.actions')}</th>
        </tr></thead>
        <tbody>
          ${users.map(u => `
            <tr style="border-bottom:1px solid var(--border)" data-filter-text="${esc([u.id, u.name, u.email, workspaceSummary(u)].filter(Boolean).join(' ').toLowerCase())}" data-filter-kind="${isPlatformStaffRole(u.role) ? 'platform' : 'user'}">
              <!-- ESCAPED: these come from self-registration and from an identity provider's
                   email claim, so they are attacker-chosen. A reviewer registered an address whose
                   local part was an img tag with an onerror handler, anonymously, and got script
                   execution in the PLATFORM ADMIN's session on this page - the very page operators
                   are now emailed to. Note backticks are illegal here: this sits inside a template
                   literal. -->
              <td style="padding:8px"><div style="font-weight:500">${esc(u.name || u.email)}</div><div style="font-size:11px;color:var(--text-muted)">${esc(u.email)}</div></td>
              <td style="padding:8px"><span style="background:var(--bg-primary);padding:2px 8px;border-radius:10px;font-size:11px">${esc(u.auth_provider)}</span></td>
              <td style="padding:8px;font-size:11px;color:var(--text-muted)">${u.last_login ? new Date(u.last_login * 1000).toLocaleString() : t('common.never')}</td>
              <td style="padding:8px">
                <select class="input" style="max-width:120px;width:100%;background:var(--bg-input);font-size:12px;padding:4px" data-role-user="${esc(u.id)}">
                  ${PLATFORM_ROLE_OPTIONS.map(r => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${t('admin.role.' + r)}</option>`).join('')}
                </select>
              </td>
              <td style="padding:8px">
                <select class="input" style="max-width:130px;width:100%;background:var(--bg-input);font-size:12px;padding:4px" data-plan-user="${u.id}">
                  ${plans.map(p => `<option value="${esc(p.id)}" ${u.plan_id === p.id ? 'selected' : ''}>${esc(p.display_name)}${p.active === 0 ? ` (${esc(t('admin.plan_hidden'))})` : ''}</option>`).join('')}
                </select>
              </td>
              ${workspaceCell(u)}
              <td style="padding:8px;white-space:nowrap">
                ${u.auth_provider === 'local' && u.id !== currentUser.id ? `<button class="btn btn-secondary btn-sm" data-reset-pw-user="${esc(u.id)}" data-user-email="${esc(u.email)}" style="margin-right:4px">${t('admin.reset_password')}</button>` : ''}
                ${!isPlatformAdmin(u) ? `<button class="btn btn-danger btn-sm" data-delete-user="${u.id}">${t('admin.remove')}</button>` : `<span style="color:var(--text-muted);font-size:11px">${t('admin.owner')}</span>`}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      </div>
      <p style="color:var(--text-muted);font-size:11px;margin-top:8px">${t('admin.total_users', { n: users.length })}</p>
    `;
    wireUserFilters(el);

    el.querySelectorAll('[data-role-user]').forEach(select => {
      select.onchange = async () => {
        try {
          await API(`/auth/users/${select.dataset.roleUser}/role`, { method: 'PUT', body: JSON.stringify({ role: select.value }) });
          showToast(t('admin.toast.role_updated'), 'success');
        } catch (err) { showToast(err.message, 'error'); loadUsers(); }
      };
    });

    el.querySelectorAll('[data-plan-user]').forEach(select => {
      select.onchange = async () => {
        try {
          await API('/subscription/assign', { method: 'POST', body: JSON.stringify({ user_id: select.dataset.planUser, plan_id: select.value }) });
          showToast(t('admin.toast.plan_updated'), 'success');
        } catch (err) { showToast(err.message, 'error'); loadUsers(); }
      };
    });

    // Manage workspaces: open the per-user membership modal (add/remove
    // workspaces, set per-workspace role). Refresh the table on close only if
    // something changed (the modal calls onClose then).
    el.querySelectorAll('[data-ws-manage]').forEach(btn => {
      btn.onclick = () => {
        const u = users.find(x => x.id === btn.dataset.wsManage);
        if (!u) return;
        openManageWorkspacesModal(u, { onClose: () => loadUsers() });
      };
    });

    // Reset password handlers
    el.querySelectorAll('[data-reset-pw-user]').forEach(btn => {
      btn.onclick = async () => {
        const email = btn.dataset.userEmail;
        const pw = await promptDialog({ label: t('admin.prompt_reset_password', { email }) });
        if (pw === null) return;
        if (pw.length < 8) { showToast(t('admin.toast.password_min_8'), 'error'); return; }
        try {
          await api.resetUserPassword(btn.dataset.resetPwUser, pw);
          showToast(t('admin.toast.password_reset'), 'success');
        } catch (err) { showToast(err.message, 'error'); }
      };
    });

    el.querySelectorAll('[data-delete-user]').forEach(btn => {
      let confirming = false;
      btn.onclick = async () => {
        if (confirming) {
          // #947: say what goes with them before it goes. Organizations they are the only member of are
          // deleted with them; one with anything in it needs its name typed (the server refuses otherwise).
          const id = btn.dataset.deleteUser;
          let preview;
          try { preview = await api.userDeletePreview(id); }
          catch (err) { showToast(err.message, 'error'); return; }
          if (preview.shared_organizations.length) {
            showToast(t('admin.delete_user.shared', { orgs: preview.shared_organizations.map((o) => o.name).join(', ') }), 'error');
            return;
          }
          const orgs = preview.organizations;
          const risky = orgs.filter((o) => o.needs_confirmation);
          const done = () => { showToast(t('admin.toast.user_removed'), 'success'); loadUsers(); };
          if (!risky.length) {
            try { await api.deleteUser(id, orgs.map((o) => o.id)); done(); }
            catch (err) { showToast(err.message, 'error'); }
            return;
          }
          const list = risky.map((o) => `<li><strong>${esc(o.name)}</strong>: ${esc(t('admin.delete_user.org_counts', { screens: o.screens, playlists: o.playlists, media: o.media }))}</li>`).join('');
          openTypeToConfirmModal({
            title: t('admin.delete_user.title'),
            body: `<p>${t('admin.delete_user.body', { email: esc(preview.user.email) })}</p><ul style="margin:8px 0 8px 18px">${list}</ul>`
              + `<p style="color:var(--text-muted)">${esc(t('admin.delete_user.keep_hint'))}</p>`,
            // One organization: its name. Several: the person's email, which names them all at once.
            expected: risky.length === 1 ? risky[0].name : preview.user.email,
            confirmLabel: t('admin.delete_user.confirm'),
            onConfirm: async () => { await api.deleteUser(id, orgs.map((o) => o.id)); done(); },
          });
          return;
        }
        confirming = true; btn.textContent = t('admin.confirm'); btn.style.background = 'var(--danger)'; btn.style.color = 'white';
        setTimeout(() => { confirming = false; btn.textContent = t('admin.remove'); btn.style.background = ''; btn.style.color = ''; }, 3000);
      };
    });
  } catch (err) { el.innerHTML = `<p style="color:var(--danger)">${esc(err.message)}</p>`; }
}

// #146: toggle /api/status debug-metrics exposure. Mirrors loadBranding's
// load-then-save pattern; takes effect on the next status poll (no restart).
async function loadStatusDebug() {
  const el = document.getElementById('statusDebugForm');
  if (!el) return;
  let enabled = false;
  try { enabled = (await api.adminGetStatusDebug()).enabled; }
  catch (e) { el.innerHTML = `<p style="color:var(--danger)">${esc(e.message || t('platform.load_failed'))}</p>`; return; }
  el.innerHTML = `
    <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
      <input type="checkbox" id="statusDebugChk" ${enabled ? 'checked' : ''}> ${esc(t('platform.status_debug.label'))}
    </label>
    <p style="color:var(--text-muted);font-size:12px;margin:4px 0 0 24px">${esc(t('platform.status_debug.hint'))}</p>
  `;
  const chk0 = el.querySelector('#statusDebugChk');
  if (!chk0) return;   // the platform page was left while the setting loaded
  chk0.onchange = async (e) => {
    const chk = e.target;
    chk.disabled = true;
    try { await api.adminSetStatusDebug(chk.checked); showToast(chk.checked ? t('platform.status_debug.enabled') : t('platform.status_debug.disabled'), 'success'); }
    catch (err) { showToast(err.message, 'error'); chk.checked = !chk.checked; }
    finally { chk.disabled = false; }
  };
}

/*
 * 3.0 TV-safe video copies (server/lib/video-variants.js, docs/tv-safe-video.md): how much of this
 * server's CPU may go to re-encoding tall videos for Samsung TVs. Platform admins only (the server
 * enforces it); each value also has a VIDEO_VARIANTS_* env default.
 */
async function loadTvSafe() {
  const el = document.getElementById('tvSafeForm');
  if (!el) return;
  let data;
  try { data = await api.adminGetVideoVariants(); }
  catch (e) { el.innerHTML = `<p style="color:var(--danger)">${esc(e.message || t('platform.load_failed'))}</p>`; return; }
  const s = data.settings || {};
  const row = (label, input, hint = '') => `<div class="form-group" style="margin-bottom:10px"><label style="font-size:13px">${esc(label)}</label>${input}${hint ? `<p style="color:var(--text-muted);font-size:12px;margin:4px 0 0">${esc(hint)}</p>` : ''}</div>`;
  el.innerHTML = `
    <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;margin-bottom:10px">
      <input type="checkbox" id="tvSafeEnabled" ${s.enabled ? 'checked' : ''}> ${esc(t('platform.tvsafe.enabled'))}
    </label>
    ${row(t('platform.tvsafe.window'), `<input class="input" id="tvSafeWindow" style="max-width:140px" placeholder="22-6" value="${esc(s.window || '')}">`, t('platform.tvsafe.window_hint'))}
    ${row(t('platform.tvsafe.concurrency'), `<select class="input" id="tvSafeConc" style="width:auto">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${Number(s.concurrency) === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
    ${row(t('platform.tvsafe.max_cpu'), `<input class="input" type="number" min="10" max="100" id="tvSafeCpu" style="max-width:100px" value="${esc(String(s.max_cpu ?? 70))}">`, t('platform.tvsafe.max_cpu_hint'))}
    ${row(t('platform.tvsafe.minutes'), `<input class="input" type="number" min="0" id="tvSafeMinutes" style="max-width:120px" value="${esc(String(s.org_monthly_minutes ?? 0))}">`)}
    <p style="color:var(--text-muted);font-size:12px;margin:0 0 10px">${esc(t('platform.tvsafe.env_hint'))}</p>
    <button class="btn btn-primary btn-sm" id="tvSafeSave">${esc(t('platform.tvsafe.save'))}</button>`;
  document.getElementById('tvSafeSave').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api.adminSetVideoVariants({
        enabled: document.getElementById('tvSafeEnabled').checked,
        window: document.getElementById('tvSafeWindow').value.trim(),
        concurrency: Number(document.getElementById('tvSafeConc').value),
        max_cpu: Number(document.getElementById('tvSafeCpu').value),
        org_monthly_minutes: Number(document.getElementById('tvSafeMinutes').value),
      });
      showToast(t('platform.tvsafe.saved'), 'success');
    } catch (err) { showToast(err.message, 'error'); }
    finally { btn.disabled = false; }
  };
}

/*
 * Image as video (server/lib/image-as-video-variants.js, docs/tv-safe-video.md): failed conversions
 * of large stills for Android's video plane. They stay failed so an image that exhausts memory is
 * not converted again at every start; once the cause is fixed, queue them all again here.
 */
async function loadImageAsVideo() {
  const el = document.getElementById('imageAsVideoForm');
  if (!el) return;
  // The button stays visible (disabled while nothing has failed) so admins know where it is.
  const render = (failed) => {
    const any = failed > 0;
    el.innerHTML = `
      <p style="font-size:13px;margin:0 0 4px">${esc(any ? tn('platform.image_as_video.failed', failed) : t('platform.image_as_video.none_failed'))}</p>
      <p style="color:var(--text-muted);font-size:12px;margin:0 0 8px">${esc(t('platform.image_as_video.failed_hint'))}</p>
      <button class="btn btn-secondary btn-sm" id="imageAsVideoRetry" ${any ? '' : 'disabled'}>${esc(t('platform.image_as_video.retry'))}</button>`;
    if (!any) return;
    document.getElementById('imageAsVideoRetry').onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const out = await api.adminRetryImageAsVideo();
        showToast(tn('platform.image_as_video.requeued', out.requeued || 0), 'success');
        render(out.failed);
      } catch (err) { showToast(err.message, 'error'); btn.disabled = false; }
    };
  };
  try { render((await api.adminGetImageAsVideo()).failed); }
  catch (e) { el.innerHTML = `<p style="color:var(--danger)">${esc(e.message || t('platform.load_failed'))}</p>`; }
}

/*
 * 3.0 screen share: how many people may present on one screen at once where a workspace admin has
 * switched "several people at once" on (server/routes/admin.js /screen-share, 1-4). Platform admins
 * only: for anyone else the section is removed rather than shown broken.
 */
async function loadSharePresenters() {
  const el = document.getElementById('sharePresentersForm');
  if (!el) return;
  let cur;
  try { cur = (await api.adminGetScreenShare()).max_presenters; }
  catch (_) { document.getElementById('sharePresentersSection')?.remove(); return; }
  el.innerHTML = `
    <label style="display:flex;align-items:center;gap:10px;font-size:13px">
      ${esc(t('screen_share.admin.label'))}
      <select class="input" id="sharePresentersSel" style="width:auto">
        ${[1, 2, 3, 4].map((n) => `<option value="${n}" ${n === cur ? 'selected' : ''}>${n}</option>`).join('')}
      </select>
    </label>`;
  document.getElementById('sharePresentersSel').onchange = async (e) => {
    const sel = e.target;
    sel.disabled = true;
    try { await api.adminSetScreenShare(Number(sel.value)); showToast(t('screen_share.admin.saved'), 'success'); }
    catch (err) { showToast(err.message, 'error'); }
    finally { sel.disabled = false; }
  };
}

/*
 * 3.0 free stock photos (server/routes/stock-media.js): the instance's Pexels / Pixabay keys. A key
 * is never sent back, only whether one is set and where from; one set in the environment is shown
 * as such and cannot be changed here. Platform admins only (the server enforces it): for anyone
 * else the section is removed rather than shown broken.
 */
const STOCK_KEY_PAGES = { pexels: 'https://www.pexels.com/api/', pixabay: 'https://pixabay.com/api/docs/' };
async function loadStockKeys() {
  const el = document.getElementById('stockKeysForm');
  if (!el) return;
  let data;
  try { data = await api.adminGetStockKeys(); }
  catch (e) {
    if (e.status === 403) { document.getElementById('stockKeysSection')?.remove(); return; }
    el.innerHTML = `<p style="color:var(--danger)">${esc(e.message || t('platform.load_failed'))}</p>`;
    return;
  }
  const stateText = (p) => p.source === 'env' ? t('stock.admin.from_env', { env: p.env })
    : p.source === 'settings' ? t('stock.admin.saved') : t('stock.admin.not_set');
  el.innerHTML = (data.providers || []).map((p) => `
    <div class="stock-admin-row" data-stock-provider="${esc(p.id)}">
      <div class="stock-admin-head">
        <strong>${esc(p.name)}</strong>
        <span class="stock-admin-state ${p.configured ? 'on' : ''}">${esc(stateText(p))}</span>
        <a href="${esc(STOCK_KEY_PAGES[p.id] || '#')}" target="_blank" rel="noopener noreferrer">${esc(t('stock.admin.get_key'))}</a>
      </div>
      ${p.env_locked ? '' : `<form class="stock-admin-form" data-stock-form>
        <label class="lib-visually-hidden" for="stockKey-${esc(p.id)}">${esc(t('stock.admin.key_label', { provider: p.name }))}</label>
        <input id="stockKey-${esc(p.id)}" class="input" type="password" autocomplete="off" spellcheck="false" maxlength="200"
          placeholder="${esc(t(p.configured ? 'stock.admin.key_ph_replace' : 'stock.admin.key_ph'))}">
        <button type="submit" class="btn btn-primary btn-sm">${esc(t('common.save'))}</button>
        ${p.configured ? `<button type="button" class="btn btn-secondary btn-sm" data-stock-remove>${esc(t('stock.admin.remove'))}</button>` : ''}
      </form>`}
      ${p.configured ? `<button type="button" class="btn btn-secondary btn-sm" data-stock-test>${esc(t('stock.admin.test'))}</button>` : ''}
      <span class="stock-admin-result" data-stock-result role="status"></span>
    </div>`).join('') + `<p style="color:var(--text-muted);font-size:12px;margin-top:8px">${esc(t('stock.admin.note'))}</p>`;
  el.querySelectorAll('[data-stock-provider]').forEach((row) => {
    const id = row.dataset.stockProvider;
    const result = row.querySelector('[data-stock-result]');
    row.querySelector('[data-stock-form]')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = row.querySelector('input');
      const key = input.value.trim();
      if (!key) return;
      try { await api.adminSetStockKey(id, key); input.value = ''; showToast(t('stock.admin.saved_toast'), 'success'); loadStockKeys(); }
      catch (err) { result.textContent = err.message; }
    });
    row.querySelector('[data-stock-remove]')?.addEventListener('click', async () => {
      try { await api.adminSetStockKey(id, ''); loadStockKeys(); }
      catch (err) { result.textContent = err.message; }
    });
    row.querySelector('[data-stock-test]')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      result.textContent = t('stock.admin.testing');
      try {
        const r = await api.adminTestStockKey(id);
        result.textContent = r.ok ? t('stock.admin.test_ok') : (r.error || t('stock.admin.test_failed'));
      } catch (err) { result.textContent = err.message; }
      finally { e.target.disabled = false; }
    });
  });
}

async function loadPlans() {
  const el = document.getElementById('plansTable');
  try {
    // Admin endpoint, not /api/subscription/plans: that one filters `active = 1` because it feeds
    // the pricing page, so a deliberately hidden plan (a comped or beta tier) was invisible to the
    // operator too. Here we want every plan, plus who is actually on each one.
    const { plans, orphaned, stripe_configured: stripeConfigured } = await api.adminListPlans();
    // Platform operators look; only platform admins change plans (the server enforces it).
    const canEdit = isPlatformAdmin(JSON.parse(localStorage.getItem('user') || '{}'));
    // Whether a paid plan can actually be bought: checkout charges its linked Stripe price.
    const checkout = (p) => {
      if (!(p.price_monthly > 0) && !(p.price_yearly > 0)) return `<span style="color:var(--text-muted)">${esc(t('admin.plan.checkout_none'))}</span>`;
      const missing = (p.price_monthly > 0 && !p.stripe_price_monthly) || (p.price_yearly > 0 && !p.stripe_price_yearly);
      return missing ? `<span style="color:var(--warning)">${esc(t('admin.plan.checkout_missing'))}</span>` : esc(t('admin.plan.checkout_linked'));
    };
    el.innerHTML = `
      ${canEdit ? `<div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button type="button" class="btn btn-primary btn-sm" id="planNewBtn">${esc(t('admin.plan.new'))}</button></div>` : ''}
      <div class="table-wrap">
      <table style="width:100%;border-collapse:collapse;font-size:13px;min-width:640px">
        <thead><tr style="border-bottom:1px solid var(--border)">
          <th style="padding:8px;text-align:left;color:var(--text-muted)">${t('admin.col.plan')}</th>
          <th style="padding:8px;text-align:right;color:var(--text-muted)">${t('admin.col.devices')}</th>
          <th style="padding:8px;text-align:right;color:var(--text-muted)">${t('admin.col.storage')}</th>
          <th style="padding:8px;text-align:right;color:var(--text-muted)">${t('admin.col.monthly')}</th>
          <th style="padding:8px;text-align:right;color:var(--text-muted)">${t('admin.col.yearly')}</th>
          <th style="padding:8px;text-align:right;color:var(--text-muted)">${t('admin.col.accounts')}</th>
          <th style="padding:8px;text-align:right;color:var(--text-muted)">${t('admin.col.screens')}</th>
          <th style="padding:8px;text-align:left;color:var(--text-muted)">${t('admin.plan.checkout')}</th>
          ${canEdit ? `<th style="padding:8px"><span class="lib-visually-hidden">${esc(t('admin.col.actions'))}</span></th>` : ''}
        </tr></thead>
        <tbody>
          ${plans.map(p => `
            <tr style="border-bottom:1px solid var(--border)${p.active ? '' : ';opacity:.7'}">
              <td style="padding:8px;font-weight:500">${esc(p.display_name)}
                <span style="color:var(--text-muted);font-weight:400;font-size:11px">${esc(p.id)}</span>
                ${p.active ? '' : `<span style="margin-left:6px;font-size:10px;padding:1px 6px;border:1px solid var(--border);border-radius:8px;color:var(--text-muted)">${t('admin.plan_hidden')}</span>`}
              </td>
              <td style="padding:8px;text-align:right">${p.max_devices === -1 ? t('admin.unlimited') : p.max_devices}</td>
              <td style="padding:8px;text-align:right">${p.max_storage_mb === -1 ? t('admin.unlimited') : p.max_storage_mb >= 1024 ? (p.max_storage_mb/1024)+'GB' : p.max_storage_mb+'MB'}</td>
              <td style="padding:8px;text-align:right">${p.price_monthly > 0 ? '$'+amount(p.price_monthly) : t('admin.free')}</td>
              <td style="padding:8px;text-align:right">${p.price_yearly > 0 ? '$'+amount(p.price_yearly) : '-'}</td>
              <td style="padding:8px;text-align:right${p.user_count ? ';font-weight:500' : ';color:var(--text-muted)'}">${p.user_count}</td>
              <td style="padding:8px;text-align:right;color:var(--text-muted)">${p.device_count}</td>
              <td style="padding:8px;font-size:12px">${checkout(p)}</td>
              ${canEdit ? `<td style="padding:8px;text-align:right"><button type="button" class="btn btn-secondary btn-sm" data-plan-edit="${esc(p.id)}" aria-label="${esc(t('admin.plan.edit_named', { name: p.display_name }))}">${esc(t('admin.plan.edit'))}</button></td>` : ''}
            </tr>
          `).join('')}
        </tbody>
      </table>
      </div>
      ${(orphaned && orphaned.length) ? `
        <p style="margin-top:10px;color:var(--danger);font-size:12px">
          ${t('admin.plan_orphaned')}: ${orphaned.map(o => `<strong>${esc(o.plan_id)}</strong> (${o.user_count})`).join(', ')}
        </p>` : ''}
    `;
    el.querySelector('#planNewBtn')?.addEventListener('click', async () => {
      const { openPlanEditor } = await import('../components/plan-editor.js');
      openPlanEditor({ stripeConfigured, onSaved: () => loadPlans() });
    });
    el.querySelectorAll('[data-plan-edit]').forEach((b) => b.addEventListener('click', async () => {
      const { openPlanEditor } = await import('../components/plan-editor.js');
      openPlanEditor({ plan: plans.find((x) => x.id === b.dataset.planEdit), stripeConfigured, onSaved: () => loadPlans() });
    }));
  } catch (err) { el.innerHTML = `<p style="color:var(--danger)">${esc(err.message)}</p>`; }
}

// #1162: the server learns the latest version from its first registry poll, 30s after it starts.
// Right after an update (or any restart) /api/version has no latest_version yet, and the card said
// "Checking..." forever because nothing asked again. Platform admins force one check per page load;
// if that still finds nothing (offline, registry down) the card says "Unknown" instead of "Checking...".
let latestAutoCheck = null; // null = not tried, 'running', 'done'

async function loadSystem() {
  const el = document.getElementById('systemInfo');
  try {
    const version = await fetch('/api/version').then(r => r.json());
    const platformAdmin = isPlatformAdmin(JSON.parse(localStorage.getItem('user') || '{}'));
    if (!version.latest_version && platformAdmin && latestAutoCheck === null) {
      latestAutoCheck = 'running';
      fetch('/api/admin/check-update', { method: 'POST', headers: headers() })
        .catch(() => {})
        .finally(() => { latestAutoCheck = 'done'; if (document.getElementById('systemInfo')) loadSystem(); });
    }
    const stillChecking = !platformAdmin || latestAutoCheck !== 'done';
    // Platform admins only (the route enforces it); anyone else just gets the version cards.
    // ⚠️ isPlatformAdmin needs the user. Called bare it was always false, so this page never asked:
    // no "Updater ready" card, no confirm before Update Now, and no progress after a reload.
    const updateStatus = platformAdmin
      ? await fetch('/api/admin/update-status', { headers: headers() }).then(r => (r.ok ? r.json() : null)).catch(() => null)
      : null;
    const updaterInfo = updateStatus?.updater || null;

    const versionComparison = version.latest_version
      ? `<div class="info-card">
           <div class="info-card-label">${t('admin.latest_version')}</div>
           <div class="info-card-value small">${esc(version.latest_version)}</div>
         </div>
         <div class="info-card">
           <div class="info-card-label">${t('admin.status')}</div>
           <div class="info-card-value small" style="color:${version.update_available ? 'var(--warning)' : 'var(--success)'}">${version.update_available ? (t('admin.update_available')) : (t('admin.up_to_date'))}</div>
         </div>`
      : `<div class="info-card">
           <div class="info-card-label">${t('admin.latest_version')}</div>
           <div class="info-card-value small" style="color:var(--text-muted)">${stillChecking ? t('admin.checking') : t('common.unknown')}</div>
         </div>`;

    el.innerHTML = `
      <div class="info-grid">
        <div class="info-card"><div class="info-card-label">${t('admin.version')}</div><div class="info-card-value small">${esc(version.version)}</div></div>
        ${versionComparison}
        ${updaterInfo ? `<div class="info-card">
           <div class="info-card-label">${t('admin.updater')}</div>
           <div class="info-card-value small" style="color:${updaterInfo.available ? 'var(--success)' : 'var(--text-muted)'}">${
             updaterInfo.available ? esc(t('admin.updater_ready', { kind: updaterInfo.kind }))
             : updaterInfo.reason === 'not_running' ? t('admin.updater_not_running') : t('admin.updater_not_installed')}</div>
         </div>` : ''}
      </div>
      <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
        <button class="btn btn-secondary btn-sm" id="checkUpdateBtn">${t('admin.check_now')}</button>
        <button class="btn btn-primary btn-sm" id="triggerUpdateBtn"${!version.update_available ? ' style="display:none"' : ''}>${t('admin.update_now')}</button>
        <button class="btn btn-secondary btn-sm" id="dbBackupBtn">${t('admin.download_db_backup')}</button>
        <a href="/api/status" target="_blank" class="btn btn-secondary btn-sm" style="text-decoration:none">${t('admin.server_status')}</a>
      </div>
      <p class="form-hint" id="dbBackupNote" style="margin-top:8px;max-width:72ch">${esc(t('admin.db_backup_note'))}</p>
      <div id="updateResult" style="margin-top:12px"></div>
    `;

    /*
     * ⚠️ GHSA-rvxj (D): the database backup is fetched with a Bearer header and saved from a blob.
     * It was a plain <a href> with the session as a query parameter, which put a full platform-admin session in
     * a URL — proxy access logs, browser history, a copied link. routes/status.js now takes the
     * Authorization header only.
     */
    document.getElementById('dbBackupBtn')?.addEventListener('click', async () => {
      const btn = document.getElementById('dbBackupBtn');
      btn.disabled = true;
      try {
        const r = await fetch('/api/status/backup', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
        if (!r.ok) {
          let msg = `HTTP ${r.status}`;
          try { msg = (await r.json()).error || msg; } catch (_) { /* not JSON */ }
          throw new Error(msg);
        }
        const cd = r.headers.get('Content-Disposition') || '';
        const m = /filename="?([^";]+)"?/i.exec(cd);
        const obj = URL.createObjectURL(await r.blob());
        const a = document.createElement('a');
        a.href = obj;
        a.download = m ? m[1] : 'remotedisplay-backup.db';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(obj), 10000);
        // The file is the database only (X-Backup-Contents): say what else a restore needs.
        showToast(t('admin.db_backup_note'), 'info');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    // Check Now button
    document.getElementById('checkUpdateBtn')?.addEventListener('click', async () => {
      const btn = document.getElementById('checkUpdateBtn');
      btn.disabled = true;
      btn.textContent = t('admin.checking');
      try {
        const res = await fetch('/api/admin/check-update', { method: 'POST', headers: headers() });
        const data = await res.json();
        const updBtn = document.getElementById('triggerUpdateBtn');
        if (data.update_available && updBtn) {
          updBtn.style.display = '';
        }
        loadSystem(); // refresh the whole card
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = t('admin.check_now');
      }
    });

    // Update Now button. Queues an upgrade for the host-side updater (docs/instance-updater.md);
    // without one installed, the server answers with the command to run by hand instead.
    document.getElementById('triggerUpdateBtn')?.addEventListener('click', async () => {
      const btn = document.getElementById('triggerUpdateBtn');
      const resultEl = document.getElementById('updateResult');
      const target = version.latest_version;
      if (updaterInfo?.available
          && !(await confirmDialog({ message: t('admin.update_confirm', { from: version.version, to: target }) }))) return;
      btn.disabled = true;
      btn.textContent = t('admin.updating');
      try {
        const res = await fetch('/api/admin/trigger-update', {
          method: 'POST',
          headers: { ...headers(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ target }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        if (data.queued) {
          watchUpdate(resultEl, data.id);
          return;  // the button stays disabled until the job ends
        }
        resultEl.innerHTML = `
          <div style="margin-top:12px;border:1px solid var(--border);border-radius:var(--radius);padding:12px;background:var(--bg-secondary)">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
              <strong style="font-size:13px">${t('admin.manual_update')}</strong>
              <button class="btn btn-secondary btn-sm" id="copyCmdBtn">${t('admin.copy_command')}</button>
            </div>
            <p style="font-size:12px;color:var(--text-muted);margin-bottom:8px">${t('admin.manual_update_desc')}</p>
            <pre style="font-size:11px;margin:0;background:var(--bg-primary);padding:8px;border-radius:4px;white-space:pre-wrap;word-break:break-all">${esc(data.instructions || '')}</pre>
            <p style="font-size:12px;color:var(--text-muted);margin:8px 0 0">${t('admin.updater_hint')}</p>
          </div>`;
        document.getElementById('copyCmdBtn')?.addEventListener('click', () => copyText(resultEl.querySelector('pre')?.textContent || ''));
      } catch (err) {
        showToast(err.message, 'error');
      }
      btn.disabled = false;
      btn.textContent = t('admin.update_now');
    });

    // An upgrade already running (this page was reloaded, or opened mid-upgrade): pick it up.
    if (updateStatus?.running || updateStatus?.pending?.length) {
      const btn = document.getElementById('triggerUpdateBtn');
      if (btn) { btn.disabled = true; btn.textContent = t('admin.updating'); }
      watchUpdate(document.getElementById('updateResult'), updateStatus.pending?.[0] || updateStatus.job?.id);
    } else if (updateStatus?.job && ['failed', 'rolled_back'].includes(updateStatus.job.state)
               && Date.now() / 1000 - updateStatus.job.updated_at < 86400) {
      renderUpdateJob(document.getElementById('updateResult'), updateStatus);
    }
  } catch (err) { el.innerHTML = `<p style="color:var(--danger)">${esc(err.message)}</p>`; }
}

let updatePollTimer = null;

function copyText(text) {
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).then(() => showToast(t('admin.copied'), 'success'));
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
  showToast(t('admin.copied'), 'success');
}

const UPDATE_STATE_KEYS = {
  starting: 'admin.update_state_starting', backup: 'admin.update_state_backup', fetch: 'admin.update_state_fetch',
  pull: 'admin.update_state_fetch', install: 'admin.update_state_install', restart: 'admin.update_state_restart',
  verify: 'admin.update_state_verify', players: 'admin.update_state_players', rollback: 'admin.update_state_rollback', done: 'admin.update_success',
  failed: 'admin.update_failed', rolled_back: 'admin.update_rolled_back',
};

function renderUpdateJob(el, s, { unreachable = false } = {}) {
  if (!el) return;
  const job = s?.job;
  const state = job?.state || 'starting';
  const color = state === 'done' ? 'var(--success)' : ['failed', 'rolled_back'].includes(state) ? 'var(--danger)' : 'var(--text-primary)';
  const title = unreachable ? t('admin.update_state_restart') : t(UPDATE_STATE_KEYS[state] || 'admin.updating');
  el.innerHTML = `
    <div style="margin-top:12px;border:1px solid var(--border);border-radius:var(--radius);padding:12px;background:var(--bg-card)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px">
        <strong style="font-size:13px;color:${color}">${esc(title)}${job?.target ? ` · v${esc(job.from || '?')} → v${esc(job.target)}` : ''}</strong>
        <button class="btn btn-secondary btn-sm" id="copyUpdateLogBtn">${t('admin.copy')}</button>
      </div>
      ${job?.message ? `<p style="font-size:12px;margin:0 0 8px;color:var(--text-muted)">${esc(job.message)}</p>` : ''}
      <pre style="max-height:300px;overflow:auto;font-size:11px;margin:0;background:var(--bg-primary);padding:8px;border-radius:4px;white-space:pre-wrap;word-break:break-all">${esc(s?.log || '')}</pre>
    </div>`;
  document.getElementById('copyUpdateLogBtn')?.addEventListener('click', () => copyText(el.querySelector('pre')?.textContent || ''));
}

// Poll the updater's status until the job ends. The server going away mid-upgrade is the normal
// case (it is being restarted), so a failed poll means "restarting", not an error.
function watchUpdate(el, jobId) {
  clearTimeout(updatePollTimer);
  const tick = async () => {
    let s = null;
    try {
      const r = await fetch('/api/admin/update-status', { headers: headers() });
      if (r.ok) s = await r.json();
    } catch (_) { /* restarting */ }
    if (!s) {
      renderUpdateJob(el, null, { unreachable: true });
    } else {
      const mine = !jobId || s.job?.id === jobId;
      renderUpdateJob(el, mine ? s : { ...s, job: { state: 'starting' } });
      if (mine && s.job && ['done', 'failed', 'rolled_back'].includes(s.job.state)) {
        if (s.job.state === 'done') {
          showToast(t('admin.update_success'), 'success');
          setTimeout(() => location.reload(), 2500);  // load the new version's dashboard
        } else {
          const btn = document.getElementById('triggerUpdateBtn');
          if (btn) { btn.disabled = false; btn.textContent = t('admin.update_now'); }
        }
        return;
      }
    }
    if (document.getElementById('updateResult') === el) updatePollTimer = setTimeout(tick, 3000);
  };
  tick();
}

export function cleanup() { clearTimeout(updatePollTimer); clearTimeout(hostTimer); }


/* ------------------------------------------------------------------ server diagnostics */

const num = (n) => (n == null ? '—' : Number(n).toLocaleString());
const mb = (b) => (b == null ? '—' : `${(b / 1048576).toFixed(1)} MB`);

/*
 * ⚠️ THE POINT OF THIS SCREEN. Diagnosing a slow install used to mean sending someone a shell
 * script and talking them through running it as root on production. Every number here was already
 * being recorded — the loop-lag table gets a row a second and had never been read back — so this is
 * mostly a matter of showing what the server already knows.
 */
async function loadDiagnostics() {
  const el = document.getElementById('diagBody');
  if (!el) return;
  el.innerHTML = `<p style="color:var(--text-muted)">${t('common.loading')}</p>`;
  let shape; let lag;
  try {
    [shape, lag] = await Promise.all([api.adminDiagShape(), api.adminDiagLag(14)]);
  } catch (e) {
    el.innerHTML = `<p style="color:var(--danger)">${esc(e.message || t('platform.load_diagnostics_failed'))}</p>`;
    return;
  }

  const live = lag.live || {};
  const bandColour = live.band === 'critical' ? 'var(--danger)' : live.band === 'elevated' ? 'var(--warning, #f59e0b)' : 'var(--success, #10b981)';

  /*
   * The daily trend first, because it answers the question that actually starts an investigation:
   * did this step up on a date? That turns "why is the server slow" into "what changed on the 14th".
   */
  const daily = (lag.daily || []).map((d) => `
    <tr><td>${esc(d.day)}</td><td>${num(d.samples)}</td><td>${num(d.avg_p50)}</td>
        <td style="color:${d.avg_p99 >= 100 ? 'var(--danger)' : 'inherit'}">${num(d.avg_p99)}</td>
        <td>${num(d.worst)}</td><td>${d.samples ? Math.round((100 * d.not_normal) / d.samples) : 0}%</td></tr>`).join('');

  const tables = (shape.tables || []).filter((r) => r.rows > 0).slice(0, 12)
    .map((r) => `<tr><td>${esc(r.table)}</td><td>${num(r.rows)}</td></tr>`).join('');

  el.innerHTML = `
    <div style="display:flex;gap:24px;flex-wrap:wrap;margin-bottom:16px">
      <div><div style="font-size:11px;color:var(--text-muted)">${t('admin.diag.band')}</div>
           <div style="font-size:20px;font-weight:700;color:${bandColour}">${esc(live.band || '—')}</div></div>
      <div><div style="font-size:11px;color:var(--text-muted)">${esc(t('admin.diag.sustained_p99'))}</div>
           <div style="font-size:20px;font-weight:700">${num(Math.round(live.sustained_p99_ms || 0))} ms</div></div>
      <div><div style="font-size:11px;color:var(--text-muted)">${esc(t('admin.diag.database'))}</div>
           <div style="font-size:20px;font-weight:700">${mb((shape.db || {}).path_bytes)}</div></div>
      <div><div style="font-size:11px;color:var(--text-muted)">${esc(t('admin.diag.displays'))}</div>
           <div style="font-size:20px;font-weight:700">${num((shape.devices || {}).online)} / ${num((shape.devices || {}).total)}</div></div>
    </div>

    <h4 style="margin:12px 0 6px">${t('admin.diag.lag_daily')}</h4>
    <div class="table-wrap"><table class="corp-table"><thead><tr>
      <th>${esc(t('admin.diag.col_day'))}</th><th>${esc(t('admin.diag.col_samples'))}</th><th>${esc(t('admin.diag.col_avg_p50'))}</th><th>${esc(t('admin.diag.col_avg_p99'))}</th><th>${esc(t('admin.diag.col_worst'))}</th><th>${esc(t('admin.diag.col_not_normal'))}</th>
    </tr></thead><tbody>${daily || `<tr><td colspan="6">${t('admin.diag.no_history')}</td></tr>`}</tbody></table></div>

    <h4 style="margin:16px 0 6px">${t('admin.diag.shape')}</h4>
    <div style="display:flex;gap:24px;flex-wrap:wrap;font-size:13px;margin-bottom:8px">
      <span>${esc(t('admin.diag.plays'))} <b>${num((shape.play_logs || {}).total)}</b> (${esc(t('admin.diag.plays_open', { n: num((shape.play_logs || {}).still_open) }))})</span>
      <span>${esc(t('admin.diag.largest_playlist'))} <b>${mb((shape.assigned_playlists || {}).max_snapshot_bytes)}</b></span>
      <span>${esc(t('admin.diag.largest_widget'))} <b>${mb((shape.widgets || {}).max_config_bytes)}</b></span>
      <span>${esc(t('admin.diag.workspaces'))} <b>${num(shape.workspaces)}</b></span>
    </div>
    <div class="table-wrap"><table class="corp-table"><thead><tr><th>${esc(t('admin.diag.col_table'))}</th><th>${esc(t('admin.diag.col_rows'))}</th></tr></thead>
      <tbody>${tables}</tbody></table></div>
    <div id="diagProfileOut"></div>`;
}

let lastProfile = null;

function wireDiagnostics() {
  const refresh = document.getElementById('diagRefreshBtn');
  if (refresh) refresh.addEventListener('click', loadDiagnostics);

  const dl = document.getElementById('diagDownloadBtn');
  if (dl) dl.addEventListener('click', () => {
    if (!lastProfile) return;
    /*
     * A .cpuprofile is what DevTools opens directly (Performance -> Load profile), which is the
     * whole reason to hand back the raw profile as well as the summary: the table says WHERE, the
     * file lets somebody see the call tree around it.
     */
    const blob = new Blob([JSON.stringify(lastProfile)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `screentinker-${new Date().toISOString().replace(/[:.]/g, '-')}.cpuprofile`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });

  const btn = document.getElementById('diagProfileBtn');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const secs = Number(document.getElementById('diagProfileSecs').value) || 30;
    const out = document.getElementById('diagProfileOut');
    btn.disabled = true;
    const original = btn.textContent;
    // It is supposed to take this long; say so, or it reads as a hung button.
    btn.textContent = t('admin.diag.profiling', { seconds: secs });
    if (out) out.innerHTML = `<p style="color:var(--text-muted);margin-top:12px">${t('admin.diag.profiling_note')}</p>`;
    try {
      const r = await api.adminDiagProfile(secs);
      lastProfile = r.profile;
      const rows = (r.top || []).map((x) => `
        <tr><td style="text-align:right">${x.pct}%</td><td>${esc(x.fn)}</td><td style="color:var(--text-muted)">${esc(x.at)}</td></tr>`).join('');
      if (out) out.innerHTML = `
        <h4 style="margin:16px 0 6px">${t('admin.diag.top_self')}</h4>
        <div class="table-wrap"><table class="corp-table"><thead><tr>
          <th>${esc(t('admin.diag.col_self'))}</th><th>${esc(t('admin.diag.col_function'))}</th><th>${esc(t('admin.diag.col_where'))}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
      const d = document.getElementById('diagDownloadBtn');
      if (d) d.style.display = '';
      showToast(t('admin.diag.profile_done'), 'success');
    } catch (e) {
      if (out) out.innerHTML = `<p style="color:var(--danger);margin-top:12px">${esc(e.message || t('platform.profile_failed'))}</p>`;
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });
}

async function loadPlugins() {
  const section = document.getElementById('pluginsSection');
  const host = document.getElementById('pluginsTable');
  const subHost = document.getElementById('pluginSubmissions');
  const pinHost = document.getElementById('pluginAllowlist');
  if (!section || !host) return;
  const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };
  let body;
  try {
    const res = await fetch('/api/admin/plugins', { headers });
    if (res.status === 404) {
      section.style.display = 'none';
      // PLUGINS_ENABLED is unset: say so, rather than leave the Plugins page blank.
      const off = document.getElementById('pluginsOff');
      if (off) off.hidden = false;
      return;
    }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || String(res.status));
    body = await res.json();
  } catch (e) {
    section.style.display = 'none';
    return;
  }
  section.style.display = '';
  const plugins = Array.isArray(body.plugins) ? body.plugins : [];

  let pending = [];
  try {
    const r = await fetch('/api/admin/plugins/submissions?status=pending', { headers });
    if (r.ok) pending = ((await r.json()).submissions) || [];
  } catch { pending = []; }

  let pins = [];
  try {
    const r = await fetch('/api/admin/plugins/allowlist', { headers });
    if (r.ok) pins = ((await r.json()).allowlist) || [];
  } catch { pins = []; }

  if (subHost) {
    if (!pending.length) {
      subHost.innerHTML = `<p style="color:var(--text-muted);font-size:12px">${t('admin.plugins.pending_empty')}</p>`;
    } else {
      subHost.innerHTML = pending.map((s) => `
        <details class="corp-card" style="margin-bottom:8px;padding:12px">
          <summary style="cursor:pointer;font-weight:600">${esc(s.name || s.plugin_id)} <span style="font-weight:400;color:var(--text-muted);font-family:monospace;font-size:12px">${esc(s.plugin_id)} @ ${esc(s.version || '')}</span></summary>
          <p style="font-size:12px;color:var(--text-muted);margin:8px 0">${esc(s.description || '')}</p>
          <p style="font-size:11px;font-family:monospace;word-break:break-all">sha256 ${esc(s.sha256)}</p>
          <details style="margin:8px 0">
            <summary style="cursor:pointer;font-size:12px">${t('admin.plugins.manifest')}</summary>
            <pre style="font-size:11px;overflow:auto;max-height:240px;background:var(--bg-primary);padding:8px;border-radius:6px">${esc(JSON.stringify(s.manifest || {}, null, 2))}</pre>
          </details>
          <p style="font-size:12px;margin:8px 0 4px">${t('admin.plugins.files')}</p>
          <ul style="font-size:12px;font-family:monospace;margin:0 0 8px 16px">${(s.files || []).map((f) => `<li><button type="button" class="btn btn-secondary btn-sm" data-plugin-inspect="${s.id}" data-plugin-path="${esc(f.name)}">${t('admin.plugins.inspect')} ${esc(f.name)}</button> (${f.size})</li>`).join('')}</ul>
          <pre data-plugin-inspect-out="${s.id}" style="display:none;font-size:11px;overflow:auto;max-height:320px;background:var(--bg-primary);padding:8px;border-radius:6px;white-space:pre-wrap"></pre>
          <div style="display:flex;gap:8px">
            <button class="btn btn-primary btn-sm" data-plugin-approve="${s.id}">${t('admin.plugins.approve')}</button>
            <button class="btn btn-secondary btn-sm" data-plugin-reject="${s.id}">${t('admin.plugins.reject')}</button>
          </div>
        </details>`).join('');
    }
  }

  if (!plugins.length) {
    host.innerHTML = `<p style="color:var(--text-muted)">${t('admin.plugins.empty')}</p>`;
  } else {
    host.innerHTML = `<div class="table-wrap"><table class="corp-table"><thead><tr>
      <th>${t('admin.plugins.col_name')}</th>
      <th>${esc(t('admin.plugins.col_id'))}</th>
      <th>${t('admin.plugins.col_origin')}</th>
      <th>${t('admin.plugins.col_status')}</th>
      <th>${t('admin.plugins.col_hash')}</th>
      <th></th>
    </tr></thead><tbody>${plugins.map((p) => {
      const status = p.error
        ? t('admin.plugins.error')
        : (p.enabled ? (p.loaded ? t('admin.plugins.loaded') : t('admin.plugins.enabled')) : t('admin.plugins.disabled'));
      const action = p.enabled
        ? `<button class="btn btn-secondary btn-sm" data-plugin-disable="${esc(p.id)}">${t('admin.plugins.disable')}</button>`
        : `<button class="btn btn-primary btn-sm" data-plugin-enable="${esc(p.id)}">${t('admin.plugins.enable')}</button>`;
      const pinBtn = p.allowlisted
        ? `<button class="btn btn-secondary btn-sm" data-plugin-unpin="${esc(p.id)}">${t('admin.plugins.unpin')}</button>`
        : `<button class="btn btn-secondary btn-sm" data-plugin-pin="${esc(p.id)}">${t('admin.plugins.pin')}</button>`;
      const err = p.error ? `<div style="color:var(--danger);font-size:12px;margin-top:4px">${esc(p.error)}</div>` : '';
      const hash = p.allowlist_sha256 ? `<span style="font-family:monospace;font-size:11px">${esc(p.allowlist_sha256.slice(0, 12))}…</span>` : '—';
      return `<tr>
        <td>${esc(p.name || p.id)}${err}</td>
        <td style="font-family:monospace;font-size:12px">${esc(p.id)}</td>
        <td>${esc(p.origin || '')}</td>
        <td>${esc(status)}</td>
        <td>${hash}</td>
        <td style="display:flex;gap:6px;flex-wrap:wrap">${action}${pinBtn}</td>
      </tr>`;
    }).join('')}</tbody></table></div>
    <p style="color:var(--text-muted);font-size:12px;margin-top:8px">${t('admin.plugins.restart')}</p>
    ${plugins.filter((p) => Array.isArray(p.settings_fields) && p.settings_fields.length).map((p) => `
      <details class="corp-card" style="margin-top:12px;padding:12px" data-plugin-settings="${esc(p.id)}">
        <summary style="cursor:pointer;font-weight:600">${esc(p.name || p.id)} — ${t('admin.plugins.settings')}</summary>
        <form data-plugin-settings-form="${esc(p.id)}" style="margin-top:12px">
          ${pluginFieldsHtml(p.settings_fields, p.settings || {}, 'plugset_' + p.id + '_')}
          <button type="submit" class="btn btn-primary btn-sm" style="margin-top:8px">${t('admin.plugins.save_settings')}</button>
        </form>
      </details>`).join('')}`;
  }

  if (pinHost) {
    if (!pins.length) {
      pinHost.innerHTML = `<p style="color:var(--text-muted);font-size:12px">${t('admin.plugins.allowlist_empty')}</p>`;
    } else {
      pinHost.innerHTML = `<div class="table-wrap"><table class="corp-table"><thead><tr>
        <th>${esc(t('admin.plugins.col_id'))}</th><th>sha256</th><th>${esc(t('admin.plugins.col_source'))}</th></tr></thead><tbody>
        ${pins.map((r) => `<tr>
          <td style="font-family:monospace;font-size:12px">${esc(r.plugin_id)}</td>
          <td style="font-family:monospace;font-size:11px;word-break:break-all">${esc(r.sha256)}</td>
          <td>${esc(r.source)}</td>
        </tr>`).join('')}</tbody></table></div>`;
    }
  }

  const post = async (url, extra, okMsg) => {
    try {
      const send = (body) => fetch(url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : '{}',
      });
      let res = await send(extra);
      /*
       * Disable / unpin of a plugin whose widget is on screens answers 409 PLUGIN_IN_USE with the
       * counts (QA gaps-10). Say so in a dialog and send it again with confirm only if asked to.
       */
      if (res.status === 409) {
        const e = await res.json().catch(() => ({}));
        if (e.code !== 'PLUGIN_IN_USE') throw new Error(e.error || String(res.status));
        const go = await confirmDialog({
          title: t('admin.plugins.in_use_title'),
          message: t('admin.plugins.in_use_confirm', { widgets: Number(e.widgets) || 0, screens: Number(e.screens) || 0 }),
          confirmLabel: t('admin.plugins.in_use_go'),
          danger: true,
        });
        if (!go) return;
        res = await send({ ...(extra || {}), confirm: true });
      }
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || String(res.status));
      const r = await res.json().catch(() => ({}));
      showToast(okMsg || (r.restart_required ? t('admin.plugins.restart_now') : t('admin.plugins.saved')), 'success');
      await loadPlugins();
    } catch (e) {
      showToast(e.message || t('admin.plugins.failed'), 'error');
    }
  };

  const toggle = (id, enable) => post(`/api/admin/plugins/${encodeURIComponent(id)}/${enable ? 'enable' : 'disable'}`);
  host.querySelectorAll('[data-plugin-enable]').forEach((b) => b.addEventListener('click', () => toggle(b.dataset.pluginEnable, true)));
  host.querySelectorAll('[data-plugin-disable]').forEach((b) => b.addEventListener('click', () => toggle(b.dataset.pluginDisable, false)));
  host.querySelectorAll('[data-plugin-pin]').forEach((b) => b.addEventListener('click', () => post(`/api/admin/plugins/${encodeURIComponent(b.dataset.pluginPin)}/pin`, null, t('admin.plugins.pinned_ok'))));
  host.querySelectorAll('[data-plugin-unpin]').forEach((b) => b.addEventListener('click', async () => {
    const plugin = plugins.find((p) => p.id === b.dataset.pluginUnpin);
    if (plugin && plugin.allowlist_source === 'upload' && !(await confirmDialog({ message: t('admin.plugins.unpin_upload_confirm') }))) return;
    post(`/api/admin/plugins/${encodeURIComponent(b.dataset.pluginUnpin)}/unpin`);
  }));
  host.querySelectorAll('[data-plugin-settings-form]').forEach((form) => {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const id = form.dataset.pluginSettingsForm;
      const plugin = plugins.find((p) => p.id === id);
      if (!plugin) return;
      const settings = readPluginFields(plugin.settings_fields || [], 'plugset_' + id + '_');
      try {
        const res = await fetch(`/api/admin/plugins/${encodeURIComponent(id)}/settings`, {
          method: 'PUT',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ settings }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || String(res.status));
        showToast(t('admin.plugins.settings_saved'), 'success');
        await loadPlugins();
      } catch (e) {
        showToast(e.message || t('admin.plugins.failed'), 'error');
      }
    });
  });
  if (subHost) {
    const approveOne = async (id) => {
      if (!(await confirmDialog({ message: t('admin.plugins.approve_confirm') }))) return;
      try {
        const res = await fetch(`/api/admin/plugins/submissions/${id}/approve`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (res.status === 409) {
          const e = await res.json().catch(() => ({}));
          if (!(await confirmDialog({ message: (e.error ? e.error + '\n\n' : '') + t('admin.plugins.replace_confirm') }))) return;
          const res2 = await fetch(`/api/admin/plugins/submissions/${id}/approve`, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ replace: true }),
          });
          if (!res2.ok) throw new Error((await res2.json().catch(() => ({}))).error || String(res2.status));
          // A replacement for a loaded plugin runs only after a restart (restart_required).
          const r2 = await res2.json().catch(() => ({}));
          showToast(r2.restart_required ? t('admin.plugins.restart_now') : t('admin.plugins.approved_ok'), 'success');
          await loadPlugins();
          return;
        }
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || String(res.status));
        showToast(t('admin.plugins.approved_ok'), 'success');
        await loadPlugins();
      } catch (e) {
        showToast(e.message || t('admin.plugins.failed'), 'error');
      }
    };
    subHost.querySelectorAll('[data-plugin-approve]').forEach((b) => b.addEventListener('click', () => approveOne(b.dataset.pluginApprove)));
    subHost.querySelectorAll('[data-plugin-reject]').forEach((b) => b.addEventListener('click', () => post(`/api/admin/plugins/submissions/${b.dataset.pluginReject}/reject`, { note: '' }, t('admin.plugins.rejected_ok'))));
    subHost.querySelectorAll('[data-plugin-inspect]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.pluginInspect;
      const rel = b.dataset.pluginPath;
      const out = subHost.querySelector(`[data-plugin-inspect-out="${id}"]`);
      if (!out || !rel) return;
      try {
        const res = await fetch(`/api/admin/plugins/submissions/${id}/file?path=${encodeURIComponent(rel)}`, { headers });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || String(res.status));
        const body = await res.json();
        out.style.display = '';
        out.textContent = body.binary ? `${rel} (${body.size} bytes, binary)` : (body.text || '');
      } catch (e) {
        showToast(e.message || t('admin.plugins.failed'), 'error');
      }
    }));
  }

  const form = document.getElementById('pluginUploadForm');
  if (form && !form.dataset.bound) {
    form.dataset.bound = '1';
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const input = document.getElementById('pluginZipInput');
      const file = input && input.files && input.files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('package', file, file.name);
      try {
        const res = await fetch('/api/admin/plugins/submissions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
          body: fd,
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || String(res.status));
        showToast(t('admin.plugins.queued'), 'success');
        input.value = '';
        await loadPlugins();
      } catch (e) {
        showToast(e.message || t('admin.plugins.failed'), 'error');
      }
    });
  }
}

/*
 * Platform → Cleanup: stale customer accounts (server: lib/account-cleanup.js).
 *
 * Notice first, then delete: select → "Send notice" (emails "deleted on <date> unless you sign in")
 * → after the notice period, the accounts still silent are "Ready" → select → type "DELETE N".
 * The server re-checks every account at each step. Deleting without notice is an explicit override
 * with its own phrase. Nothing here decides what "stale" or "ready" means; the server does.
 */
async function mountCleanup(el, days = 180, lastResult = null, noticeDays = 14) {
  if (!el) return;
  el.innerHTML = `<p style="color:var(--text-muted)">${esc(t('common.loading'))}</p>`;
  let data;
  try { data = await api.adminStaleAccounts(days); } catch (err) { el.innerHTML = `<p style="color:var(--danger)">${esc(err.message)}</p>`; return; }
  const when = (sec) => (sec ? new Date(sec * 1000).toLocaleDateString() : t('platform.cleanup.never'));
  const noticeCell = (a) => {
    if (a.notice === 'ready') return `<span class="notice-pill notice-ready">${esc(t('platform.cleanup.st_ready'))}</span>`;
    if (a.notice === 'notice') return `<span class="notice-pill notice-running">${esc(t('platform.cleanup.st_notice', { date: when(a.cleanup_delete_after) }))}</span>`;
    return `<span class="notice-pill">${esc(t('platform.cleanup.st_not_warned'))}</span>`;
  };
  const rows = data.accounts.map((a) => `
    <tr data-notice="${esc(a.notice)}">
      <td><input type="checkbox" class="cleanup-pick" value="${esc(a.id)}" data-notice="${esc(a.notice)}" aria-label="${esc(t('platform.cleanup.select', { email: a.email }))}"></td>
      <td><div style="font-weight:500">${esc(a.name || a.email)}</div><div style="font-size:11px;color:var(--text-muted)">${esc(a.email)}</div></td>
      <td>${esc(when(a.created_at))}</td>
      <td>${a.never_signed_in ? `<span class="cleanup-never">${esc(t('platform.cleanup.never'))}</span>` : esc(when(a.last_login))}<div style="font-size:11px;color:var(--text-muted)">${esc(t('platform.cleanup.last_activity', { date: when(a.last_activity) }))}</div></td>
      <td>${esc(String(a.workspaces))} · ${esc(String(a.content_items))}${a.content_bytes ? ` <span style="color:var(--text-muted)">(${esc(formatBytes(a.content_bytes))})</span>` : ''}</td>
      <td>${noticeCell(a)}</td>
    </tr>`).join('');
  const summary = lastResult ? `
    <div class="cleanup-summary">
      <strong>${esc(lastResult.warned ? tn('platform.cleanup.warned_done', lastResult.warned.length) : tn('platform.cleanup.done', lastResult.deleted.length))}</strong>
      ${lastResult.files_removed ? ` · ${esc(t('platform.cleanup.freed', { n: lastResult.files_removed, size: formatBytes(lastResult.bytes_freed) }))}` : ''}
      ${lastResult.skipped.length ? `<div class="cleanup-skipped">${esc(tn('platform.cleanup.skipped', lastResult.skipped.length))}<ul>${lastResult.skipped.map((k) => `<li>${esc(k.email || k.id)}: ${esc(k.reason)}</li>`).join('')}</ul></div>` : ''}
    </div>` : '';
  el.innerHTML = `
    ${summary}
    <div class="settings-section">
      <h3>${esc(t('platform.cleanup.rules_title'))}</h3>
      <div class="cleanup-rules">
        <label>${esc(t('platform.cleanup.inactive_for'))}
          <select class="input" id="cleanupDays">${[30, 90, 180, 365].map((d) => `<option value="${d}" ${d === data.inactive_days ? 'selected' : ''}>${esc(tn('platform.cleanup.days', d))}</option>`).join('')}</select>
        </label>
        <label>${esc(t('platform.cleanup.notice_period'))}
          <select class="input" id="cleanupNotice">${[14, 30].map((d) => `<option value="${d}" ${d === noticeDays ? 'selected' : ''}>${esc(tn('platform.cleanup.days', d))}</option>`).join('')}</select>
        </label>
        <ul>
          <li>${esc(tn('platform.cleanup.rule_login', data.inactive_days))}</li>
          <li>${esc(t('platform.cleanup.rule_screens'))}</li>
          <li>${esc(t('platform.cleanup.rule_paying'))}</li>
          <li>${esc(t('platform.cleanup.rule_shared'))}</li>
          <li>${esc(t('platform.cleanup.rule_staff'))}</li>
        </ul>
      </div>
      <ol class="cleanup-steps">
        <li>${esc(t('platform.cleanup.step1'))}</li>
        <li>${esc(t('platform.cleanup.step2'))}</li>
        <li>${esc(t('platform.cleanup.step3'))}</li>
      </ol>
      ${data.email_configured ? '' : `<p class="cleanup-warn">${esc(t('platform.cleanup.no_email'))}</p>`}
    </div>
    <div class="settings-section">
      <div class="cleanup-head">
        <h3 style="margin:0">${esc(tn('platform.cleanup.found', data.total))}${data.reclaimable_bytes ? ` <span class="cleanup-bytes">${esc(t('platform.cleanup.reclaim', { size: formatBytes(data.reclaimable_bytes) }))}</span>` : ''}</h3>
        <span style="flex:1"></span>
        <button class="btn btn-secondary btn-sm" id="cleanupExport" ${data.total ? '' : 'disabled'}>${esc(t('platform.cleanup.export'))}</button>
      </div>
      ${data.total ? `
      <div class="cleanup-filters">
        <button class="chip-btn" data-pick="not_warned">${esc(tn('platform.cleanup.pick_not_warned', data.counts.not_warned))}</button>
        <button class="chip-btn" data-pick="notice">${esc(tn('platform.cleanup.pick_notice', data.counts.notice))}</button>
        <button class="chip-btn chip-ready" data-pick="ready">${esc(tn('platform.cleanup.pick_ready', data.counts.ready))}</button>
        <button class="chip-btn" data-pick="none">${esc(t('platform.cleanup.pick_none'))}</button>
      </div>
      <div class="table-wrap"><table class="org-members-table cleanup-table">
        <thead><tr><th><input type="checkbox" id="cleanupAll" aria-label="${esc(t('platform.cleanup.select_all'))}"></th>
          <th>${esc(t('platform.cleanup.col_account'))}</th><th>${esc(t('platform.cleanup.col_created'))}</th><th>${esc(t('platform.cleanup.col_last_login'))}</th>
          <th>${esc(t('platform.cleanup.col_holdings'))}</th><th>${esc(t('platform.cleanup.col_notice'))}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="cleanup-actions">
        <button class="btn btn-primary btn-sm" id="cleanupWarn" disabled>${esc(t('platform.cleanup.warn_selected'))}</button>
        <button class="btn btn-danger btn-sm" id="cleanupDelete" disabled>${esc(t('platform.cleanup.delete_selected'))}</button>
        <label class="cleanup-override"><input type="checkbox" id="cleanupSkipNotice"> ${esc(t('platform.cleanup.skip_notice'))}</label>
      </div>` : `<p class="platform-empty">${esc(t('platform.cleanup.none'))}</p>`}
      <p class="cleanup-note">${esc(t('platform.cleanup.note'))}</p>
    </div>`;

  const reload = (result) => mountCleanup(el, data.inactive_days, result, noticeDays);
  el.querySelector('#cleanupDays').onchange = (e) => mountCleanup(el, parseInt(e.target.value, 10), null, noticeDays);
  el.querySelector('#cleanupNotice').onchange = (e) => { noticeDays = parseInt(e.target.value, 10); };
  el.querySelector('#cleanupExport').onclick = () => {
    const csvCell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = [['email', 'name', 'created', 'last_login', 'last_activity', 'workspaces', 'content_items', 'content_bytes', 'notice'].join(',')]
      .concat(data.accounts.map((a) => [a.email, a.name, when(a.created_at), a.never_signed_in ? 'never' : when(a.last_login), when(a.last_activity), a.workspaces, a.content_items, a.content_bytes, a.notice].map(csvCell).join(',')));
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    link.download = `stale-accounts-${data.inactive_days}d-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  if (!data.total) return;

  const boxes = [...el.querySelectorAll('.cleanup-pick')];
  const picked = () => boxes.filter((c) => c.checked);
  const warnBtn = el.querySelector('#cleanupWarn');
  const delBtn = el.querySelector('#cleanupDelete');
  const skip = el.querySelector('#cleanupSkipNotice');
  const sync = () => {
    const sel = picked();
    const toWarn = sel.filter((c) => c.dataset.notice === 'not_warned').length;
    const toDelete = skip.checked ? sel.length : sel.filter((c) => c.dataset.notice === 'ready').length;
    warnBtn.disabled = !toWarn || !data.email_configured;
    warnBtn.textContent = toWarn ? tn('platform.cleanup.warn_n', toWarn) : t('platform.cleanup.warn_selected');
    delBtn.disabled = !toDelete;
    delBtn.textContent = toDelete ? tn(skip.checked ? 'platform.cleanup.delete_n_now' : 'platform.cleanup.delete_n', toDelete) : t('platform.cleanup.delete_selected');
  };
  boxes.forEach((c) => { c.onchange = sync; });
  skip.onchange = sync;
  const all = el.querySelector('#cleanupAll');
  all.onchange = () => { boxes.forEach((c) => { c.checked = all.checked; }); sync(); };
  el.querySelectorAll('[data-pick]').forEach((b) => {
    b.onclick = () => { boxes.forEach((c) => { c.checked = b.dataset.pick !== 'none' && c.dataset.notice === b.dataset.pick; }); all.checked = false; sync(); };
  });

  warnBtn.onclick = () => {
    const ids = picked().filter((c) => c.dataset.notice === 'not_warned').map((c) => c.value);
    if (!ids.length) return;
    const phrase = `NOTIFY ${ids.length}`;
    openTypeToConfirmModal({
      title: tn('platform.cleanup.warn_title', ids.length),
      body: esc(tn('platform.cleanup.warn_body', noticeDays)),
      expected: phrase,
      confirmLabel: tn('platform.cleanup.warn_n', ids.length),
      onConfirm: async () => {
        const out = await api.adminWarnStale({ ids, days: data.inactive_days, notice_days: noticeDays });
        showToast(tn('platform.cleanup.warned_done', out.warned.length), 'success');
        reload(out);
      },
    });
  };

  delBtn.onclick = () => {
    const sel = picked();
    const ids = (skip.checked ? sel : sel.filter((c) => c.dataset.notice === 'ready')).map((c) => c.value);
    if (!ids.length) return;
    const phrase = skip.checked ? `DELETE ${ids.length} WITHOUT NOTICE` : `DELETE ${ids.length}`;
    openTypeToConfirmModal({
      title: tn('platform.cleanup.confirm_title', ids.length),
      body: esc(t(skip.checked ? 'platform.cleanup.confirm_body_now' : 'platform.cleanup.confirm_body')),
      expected: phrase,
      confirmLabel: tn(skip.checked ? 'platform.cleanup.delete_n_now' : 'platform.cleanup.delete_n', ids.length),
      onConfirm: async () => {
        const out = await api.adminPurgeStale({ ids, days: data.inactive_days, confirm: phrase, skip_notice: skip.checked });
        showToast(tn('platform.cleanup.done', out.deleted.length), 'success');
        reload(out);
      },
    });
  };
}


/* ── Player rollouts (server lib/ota-rollout.js) ─────────────────────────────────────────────── */
const ROLLOUT_ACTIONS = { rolling: ['pause', 'release', 'halt'], paused: ['resume', 'release', 'halt'], halted: ['clear'], complete: [], superseded: [] };
async function loadRollouts() {
  const host = document.getElementById('rolloutsBody');
  if (!host) return;
  let data;
  try { data = await api.get('/admin/ota-rollouts'); } catch (e) { host.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
  const rows = data.rollouts || [];
  host.innerHTML = `
    ${data.enabled ? '' : `<p style="color:#ca8a04;font-size:13px">${esc(t('platform.rollouts.disabled'))}</p>`}
    ${rows.length ? `<div class="table-wrap"><table class="corp-table" style="min-width:640px"><thead><tr>
      <th>${esc(t('platform.rollouts.col.player'))}</th><th>${esc(t('platform.rollouts.col.status'))}</th>
      <th>${esc(t('platform.rollouts.col.health'))}</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr>
        <td><strong>${esc(t(`platform.rollouts.family.${r.family}`))} ${esc(r.version)}</strong>
          <div class="corp-help">${esc(t('platform.rollouts.started', { when: new Date(r.started_at * 1000).toLocaleString() }))}</div></td>
        <td>${esc(t(`platform.rollouts.status.${r.status}`, { pct: r.wave_percent }))}
          ${r.status === 'halted' ? `<div style="font-size:12px;color:#dc2626;max-width:340px">${esc(r.halted_reason || '')}</div>
            <div class="corp-help">${esc(r.family === 'android' ? t('platform.rollouts.android_note') : r.can_roll_back ? t('platform.rollouts.rolled_back', { v: r.prev_version }) : t('platform.rollouts.no_prev'))}</div>` : ''}</td>
        <td style="font-size:12px">${r.health ? esc(t('platform.rollouts.health', { updated: r.health.updated, bad: r.health.bad, size: r.health.family_size })) : ''}</td>
        <td style="white-space:nowrap">${(ROLLOUT_ACTIONS[r.status] || []).map((a) => `<button class="btn btn-secondary btn-sm" data-ro="${esc(r.family)}|${esc(r.version)}|${a}" style="margin:2px">${esc(t(`platform.rollouts.act.${a}`))}</button>`).join('')}</td>
      </tr>`).join('')}</tbody></table></div>` : `<div class="corp-empty">${esc(t('platform.rollouts.empty'))}</div>`}`;
  host.querySelectorAll('[data-ro]').forEach((b) => b.addEventListener('click', async () => {
    const [family, version, action] = b.dataset.ro.split('|');
    if ((action === 'halt' || action === 'release') && !(await confirmDialog({ message: t(`platform.rollouts.confirm.${action}`, { v: version }), danger: action === 'halt' }))) return;
    try { await api.post(`/admin/ota-rollouts/${encodeURIComponent(family)}/${encodeURIComponent(version)}/${action}`, {}); showToast(t('platform.rollouts.done'), 'success'); loadRollouts(); }
    catch (e) { showToast(e.message, 'error'); }
  }));
}
