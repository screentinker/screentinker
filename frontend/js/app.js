import { connectSocket, on as onSocket } from './socket.js';
import { applyAccountPrefs } from './lib/account-prefs.js';
import * as dashboard from './views/dashboard.js';
import * as deviceDetail from './views/device-detail.js';
import * as contentLibrary from './views/content-library.js';
import * as settings from './views/settings.js';
import * as login from './views/login.js';
import * as billing from './views/billing.js';
import * as layoutEditor from './views/layout-editor.js';
import * as schedule from './views/schedule.js';
import * as widgets from './views/widgets.js';
import * as slides from './views/slides.js';
import * as templates from './views/templates.js';
import * as makeSign from './views/make-sign.js';
import * as aiSetup from './views/ai-setup.js';
import * as translateView from './views/translate.js';
import * as dataSources from './views/data-sources.js';
import * as reviews from './views/reviews.js';
import * as contentRequests from './views/requests.js';
import * as videoWall from './views/video-wall.js';
import * as mixer from './views/mixer.js';
import * as reports from './views/reports.js';
import * as audience from './views/audience.js';
import * as servers from './views/servers.js';
import * as noc from './views/noc.js';
import * as triggers from './views/triggers.js';
import * as qrCodes from './views/qr-codes.js';
import * as queuePage from './views/queue.js';
import * as curbsidePage from './views/curbside.js';
import * as experiments from './views/experiments.js';
import { installFrameAssetBridge } from './components/frame-asset-bridge.js';
import * as socialFeeds from './views/social.js';
import * as alerts from './views/alerts.js';
import * as capFeeds from './views/cap-feeds.js';
import * as automation from './views/automation.js';
import * as corporate from './views/corporate.js';
import * as activity from './views/activity.js';
import * as freshness from './views/freshness.js';
import * as energy from './views/energy.js';
import * as osUpdates from './views/os-updates.js';
import * as migrate from './views/migrate.js';
import { installFreshnessChips } from './components/freshness-chips.js';
import * as accessibility from './views/accessibility.js';
import { installA11yBadges } from './components/accessibility.js';
import * as kiosk from './views/kiosk.js';
import * as onboarding from './views/onboarding.js';
import * as help from './views/help.js';
import * as teams from './views/teams.js';
import * as admin from './views/admin.js';
import * as privacy from './views/privacy.js';   // 3.0 "Your data, provably" (#/privacy)
import * as deleteAccount from './views/delete-account.js'; // self-service account deletion (#/delete-account)
import { DELETE_ACCOUNT_ROUTES, stashReturnRoute, takeReturnRoute } from './components/delete-account.js';
import { isPairRoute, parsePairHash, stashPendingPair, peekPendingPair, clearPendingPair, openPairLinkDialog } from './components/pair-link.js';   // #962
import * as orgImport from './views/org-import.js';   // 3.0 move an organization to another server (#/org-import)
import * as adminPlayerDebug from './views/admin-player-debug.js';
import * as designer from './views/designer.js';
import * as playlists from './views/playlists.js';
import * as workspaceMembers from './views/workspace-members.js';
import * as orgOverview from './views/org-overview.js';   // All organizations (#/organizations)
import * as forcePasswordChange from './views/force-password-change.js';
import * as noWorkspace from './views/no-workspace.js';
import { markWorkspaceJoined } from './workspace-joined.js';
import * as siteCaches from './views/site-caches.js';
import * as pluginPage from './views/plugin-page.js';   // #945 a plugin's dashboard page (#/plugins/<id>/<page>)
import { syncPluginNav, pluginPagesEnabled } from './components/plugin-nav.js';
import { applyBranding } from './branding.js';
import { t, tn } from './i18n.js';
import { openLanguageDialog, languageButtonHtml } from './components/language-menu.js';
import { isPlatformAdmin, showOrgOverview } from './utils.js';
import { initNavGroups } from './components/nav-groups.js';
import { applyUiMode, isSimpleMode, setUiMode } from './components/ui-mode.js';
import { hiddenPageForHash, hiddenPageForAddress, syncHiddenNav, mixerAvailable, homeHashFor } from './lib/hidden-pages.js';
import { applyScopeClass, hasMyScreens } from './lib/scope-limits.js';
import * as myScreens from './views/my-screens.js';
import * as simpleHome from './views/simple-home.js';
import { installBrowserKey } from './lib/browser-key.js';
import { syncReadonlyBanner, installReadonlyToast } from './components/readonly-banner.js';
import { installPlanNudges, updateTrialBanner } from './components/plan-nudges.js';
import { maybeShowFeedbackPrompt, openFeedback } from './components/feedback-prompt.js';
import { renderWorkspaceSwitcher, selectedRemoteOrg, clearRemoteOrg } from './components/workspace-switcher.js';
import { corporateSettings, renderHqContextBar } from './components/corporate-ui.js';

/*
 * ⚠️ A PERSISTENT BANNER WHILE VIEWING SOMEBODY ELSE'S SERVER, and it is not decoration.
 *
 * Every screen in the app now potentially shows another company's estate, and the single most
 * expensive mistake available here is acting on the wrong customer's screens because the page
 * looked like home. The banner names the org, says the data is read-only for now, and offers one
 * click back — so "which server am I on" is never a question the UI leaves to memory.
 */
function renderRemoteOrgBanner() {
  /*
   * ⚠️ MOUNTED IN #banners, INSIDE the content column — not prepended to <body>.
   *
   * The first version used document.body.prepend with position:sticky, which put a full-width block
   * above the app shell: it sat beside the sidebar rather than above the page, painted a slab of
   * amber down the left column and shoved the layout apart. The app already has a slot for exactly
   * this, above the view and inside the content area, and using it means the notice moves with the
   * page instead of fighting the chrome.
   *
   * ⚠️ Restrained on purpose. The workspace switcher already reads "Acme Retail · remote" a few
   * pixels away, so this is a reminder, not an alarm — a solid warning-coloured bar for a normal,
   * chosen state is the kind of thing people stop seeing within a day.
   */
  const host = document.getElementById('banners');
  if (!host) return;
  const existing = document.getElementById('remoteOrgBanner');
  const org = selectedRemoteOrg();
  if (!org) { if (existing) existing.remove(); return; }

  const el = existing || document.createElement('div');
  el.id = 'remoteOrgBanner';
  el.style.cssText = 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;' +
    'border-inline-start:3px solid var(--warning,#f59e0b);background:var(--bg-card);' +
    'padding:8px 12px;margin:0 0 12px;font-size:12px;border-radius:0 4px 4px 0';
  const name = String(org.name || '').replace(/[&<>"]/g, '');
  el.innerHTML = `
    <span>${esc(t('app.remote.viewing_prefix'))} <strong>${name}</strong> ${esc(t(
      org.stale ? 'app.remote.viewing_suffix_stale' : 'app.remote.viewing_suffix'))}</span>
    <!-- ⚠️ Says what this operator may actually do, rather than a fixed "read-only for now" that
         stayed on the screen after write shipped. The flag is what the CHILD announced, so a
         customer who has granted nothing still reads as read-only — which is both true and the
         safe way for this to be wrong. Playlists only, and it says so: an operator who reads
         "you can make changes" and then cannot upload has been misled by a half-truth. -->
    <span style="color:var(--text-muted)">${org.writable
      ? esc(t('app.remote.writable'))
      : esc(t('app.remote.read_only'))}</span>
    <button id="leaveRemoteOrg" class="btn btn-secondary btn-sm" style="margin-inline-start:auto">
      ${esc(t('app.remote.back'))}</button>`;
  if (!existing) host.appendChild(el);
  el.querySelector('#leaveRemoteOrg').onclick = () => { clearRemoteOrg(); window.location.reload(); };
}
import { showToast } from './components/toast.js';
import { api, meshCapability, setErrorTranslator } from './api.js';
import { esc } from './utils.js';
import { closeTransientOverlays } from './components/transient-overlay.js';
import { holdForUnsaved } from './components/unsaved.js';
import { emailChangeToast } from './components/email-change.js';

// Head office (corporate) refusals arrive with a code; show them in the viewer's language.
setErrorTranslator(t);
installReadonlyToast();

const app = document.getElementById('app');
const sidebar = document.querySelector('.sidebar');
// The sidebar offset lives on .main-wrapper (margin-inline-start: var(--sidebar-width)), NOT on
// #app. The sidebar-hidden routes (login, onboarding, no-workspace, change-password) must
// zero THIS margin, or the content stays pushed right by the sidebar width and reads as
// off-centre. Toggling #app's own margin (as this used to) did nothing once #app was
// wrapped. #login-centre
const mainWrapper = document.querySelector('.main-wrapper');
let currentView = null;

// ==================== Slice 2C: accept-invite plumbing ====================
//
// Flow shape (covers all six auth entry points - login, register, support,
// Google, Microsoft, first-user-setup - because they all funnel through
// onAuthSuccess() in login.js which calls window.location.reload()):
//
//   1. Hash route #/accept-invite/{id}:
//      - unauthed: stash inviteId in localStorage, redirect to login
//      - authed:   call consumeAcceptInvite() directly (no stash)
//   2. App boot (every route() call once auth checks pass): if a valid
//      non-stale stash is present, fire consumeAcceptInvite. After login
//      reload lands here and picks it up automatically.
//   3. consumeAcceptInvite on success: stash toast text, switch workspace,
//      reload. Reload re-fires route() which picks up the toast stash and
//      shows it on dashboard. Reload is needed for the new JWT/socket/
//      sidebar /me to pick up the new workspace context.
//   4. consumeAcceptInvite on error: showToast directly + clear stash.
//      No reload (no state change to propagate).

const PENDING_INVITE_KEY = 'pending_invite';
const PENDING_INVITE_TOAST_KEY = 'pending_invite_toast';
// Mirrors the backend INVITE_EXPIRY_DAYS default (7). If an operator changes
// the backend default, this should be updated to match - tracked in handoff.
const INVITE_EXPIRY_DAYS_FRONTEND = 7;

// Non-reentrant guard: route() can fire multiple times (hashchange events).
// Once consume is in flight, additional calls no-op until reload completes.
let _acceptInFlight = false;

function stashPendingInvite(inviteId) {
  localStorage.setItem(PENDING_INVITE_KEY, JSON.stringify({
    inviteId,
    stashedAt: Math.floor(Date.now() / 1000),
  }));
}

function readPendingInvite() {
  const raw = localStorage.getItem(PENDING_INVITE_KEY);
  if (!raw) return null;
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { localStorage.removeItem(PENDING_INVITE_KEY); return null; }
  if (!parsed?.inviteId || !parsed?.stashedAt) {
    localStorage.removeItem(PENDING_INVITE_KEY);
    return null;
  }
  const ageSecs = Math.floor(Date.now() / 1000) - parsed.stashedAt;
  if (ageSecs > INVITE_EXPIRY_DAYS_FRONTEND * 86400) {
    localStorage.removeItem(PENDING_INVITE_KEY);
    return null;
  }
  return parsed.inviteId;
}

function clearPendingInvite() {
  localStorage.removeItem(PENDING_INVITE_KEY);
}

// Map backend error message text to a translated toast string. We match
// English text because api.js doesn't surface HTTP status codes today;
// refactor to err.status when that lands - tracked in handoff doc.
function mapAcceptError(err) {
  const msg = err?.message || '';
  if (/Invite not found/i.test(msg)) return t('accept.error.not_found');
  if (/Invite has expired|Workspace no longer exists/i.test(msg)) return t('accept.error.expired');
  if (/different email address/i.test(msg)) return t('accept.error.wrong_account');
  return t('accept.error.generic');
}

async function consumeAcceptInvite(inviteId) {
  if (_acceptInFlight) return;
  _acceptInFlight = true;
  try {
    const result = await api.acceptInvite(inviteId);

    // Switch to the joined workspace. New JWT carries the workspace context;
    // reload picks it up for sidebar /me + socket rooms + data fetches. If
    // the switch fails, log and reload anyway - the membership was created
    // so the user can switch manually via the dropdown.
    try {
      const sw = await api.switchWorkspace(result.workspace_id);
      if (sw?.token) localStorage.setItem('token', sw.token);
    } catch (e) {
      console.warn('switchWorkspace after accept failed (non-fatal):', e.message);
    }
    markWorkspaceJoined(result.workspace_id);

    // Stash the toast text in a scoped key (not a generic pending-toast
    // channel) so app boot below fires it after reload.
    const toastKey = result.already_member ? 'accept.already_member' : 'accept.success';
    localStorage.setItem(PENDING_INVITE_TOAST_KEY, JSON.stringify({
      message: t(toastKey, { name: result.workspace_name }),
      kind: 'success',
    }));

    clearPendingInvite();
    // history.replaceState mutates the hash WITHOUT firing hashchange.
    // Important: a plain `location.hash = '#/'` would fire hashchange
    // synchronously, causing route() to fire a second time before the
    // reload runs - that second route() call would consume the toast key
    // and attach the toast to a DOM that's about to be destroyed by the
    // reload. Using replaceState bypasses that race so the post-reload
    // route() is the only one that picks up the toast.
    history.replaceState(null, '', window.location.pathname + '#/');
    window.location.reload();
  } catch (err) {
    showToast(mapAcceptError(err), 'error');
    clearPendingInvite();
    _acceptInFlight = false;
    // Nothing was drawn for the invite address: go to the first page, or it stays blank.
    if (window.location.hash.startsWith('#/accept-invite')) window.location.hash = '#/';
  }
}

// Fires once per page load (single-shot key in localStorage). If the
// previous routeApp cycle stashed a toast across reload, show it now.
function consumePendingInviteToast() {
  const raw = localStorage.getItem(PENDING_INVITE_TOAST_KEY);
  if (!raw) return;
  localStorage.removeItem(PENDING_INVITE_TOAST_KEY);
  try {
    const { message, kind } = JSON.parse(raw);
    if (message) showToast(message, kind || 'info');
  } catch {}
}

// #1192: the Screens page; the small one for a person limited to some screens.
const screensView = () => (hasMyScreens(getCurrentUser()) ? myScreens : dashboard);

// Map nav-link data-view to its translation key.
const NAV_LABEL_KEYS = {
  dashboard: 'nav.displays',
  content: 'nav.content',
  playlists: 'nav.playlists',
  layouts: 'nav.layouts',
  widgets: 'nav.widgets',
  slides: 'nav.slides',
  templates: 'nav.templates',
  'data-sources': 'nav.data_sources',
  reviews: 'nav.reviews',
  requests: 'nav.requests',
  schedule: 'nav.schedule',
  walls: 'nav.walls',
  reports: 'nav.reports',
  audience: 'nav.audience',
  experiments: 'nav.experiments',
  servers: 'nav.servers',
  triggers: 'nav.triggers',
  'qr-codes': 'nav.qr_codes',
  queue: 'nav.queue',
  curbside: 'nav.curbside',
  social: 'nav.social',
  alerts: 'nav.alerts',
  'site-caches': 'nav.site_caches',
  'emergency-feeds': 'nav.emergency_feeds',
  automation: 'nav.automation',
  // corporate is relabelled per viewer (Corporate / Head office) by syncCorporateNav.
  kiosk: 'nav.kiosk',
  designer: 'nav.designer',
  activity: 'nav.activity',
  freshness: 'nav.freshness',
  energy: 'nav.energy',
  'os-updates': 'nav.os_updates',
  accessibility: 'nav.accessibility',
  teams: 'nav.teams',
  members: 'nav.members',
  help: 'nav.help',
  settings: 'nav.settings',
  billing: 'nav.subscription',
  admin: 'nav.admin',
};

function renderNavLabels() {
  document.querySelectorAll('.nav-link').forEach((link) => {
    const key = NAV_LABEL_KEYS[link.dataset.view];
    if (!key) return;
    const span = link.querySelector('span');
    if (span) span.textContent = t(key);
  });
}

// Translate any element marked with data-i18n / data-i18n-placeholder. Runs on
// init and on every language change. Used for static HTML in index.html (e.g.
// the Add-Display modal) where t() can't be inlined at template time.
//
// There used to be a data-i18n-html variant that assigned t(key) to innerHTML.
// Nothing carried the attribute, and it was a trap waiting to be used: a missing
// key falls back to the key text itself, and {brandName} is a white-label
// setting, both of which it would have parsed as markup. Text only now.
function translateStaticDom(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    el.textContent = t(key);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.placeholder = t(el.getAttribute('data-i18n-placeholder'));
  });
  root.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria-label')));
  });
}

function isAuthenticated() {
  return !!localStorage.getItem('token');
}

function getCurrentUser() {
  try {
    return JSON.parse(localStorage.getItem('user'));
  } catch { return null; }
}

// #12: true when a signed-in user provably has zero accessible workspaces and
// no platform-level reach. Requires accessible_workspaces to be present (only
// /me populates it) - undefined means "not loaded yet", so we DON'T trigger and
// fall through to the normal (workspace-empty-safe) views until /me resolves.
function hasNoAccessibleWorkspace(u) {
  return !!u
    && Array.isArray(u.accessible_workspaces)
    && u.accessible_workspaces.length === 0
    && !u.current_workspace_id
    && !isPlatformAdmin(u);
}

// Refresh the cached user from the server. The server reads plan_id fresh
// from the DB on every request, but the frontend only wrote `user` into
// localStorage at login — so plan/role changes made by an admin weren't
// visible until the user logged out and back in.
async function refreshCurrentUser() {
  const token = localStorage.getItem('token');
  if (!token) return;
  try {
    const res = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return;
    const fresh = await res.json();
    localStorage.setItem('user', JSON.stringify(fresh));
    // Language and theme saved on the account follow the person to this browser (lib/account-prefs.js).
    applyAccountPrefs(fresh);
    // Re-render the workspace switcher on every /me refresh - cheap, and keeps
    // the dropdown in sync if a workspace was added/removed in another tab.
    //
    // ⚠️ Remote orgs are fetched separately and FAIL SILENTLY. A server with no mesh has no such
    // endpoint, and an install that has never heard of the feature must not see an error about it.
    // #329: /orgs is a HUB route. On a server that is not a hub it 404s, and this runs on every
    // /me refresh, so the console filled up with them. `null` means the server did not say, and
    // the old ask-and-shrug path stands.
    let remoteOrgs = [];
    if (meshCapability('hub') !== false) {
      try {
        const r = await fetch('/api/mesh/orgs', { headers: { Authorization: `Bearer ${token}` } });
        if (r.ok) remoteOrgs = (await r.json()).orgs || [];
      } catch (e) { remoteOrgs = []; }
    }
    renderWorkspaceSwitcher(fresh, remoteOrgs);
    renderRemoteOrgBanner();
    window.dispatchEvent(new CustomEvent('user-refreshed', { detail: fresh }));
    // #12: /me is the first place accessible_workspaces is known. If it resolves
    // to zero (org-less user), send them to the empty state now - on a fresh
    // load route() may have already rendered the dashboard before /me returned.
    // Guard against the login / change-password / already-there screens to avoid
    // a redirect loop.
    const hash = window.location.hash || '#/';
    // And the other way: a workspace arrived (invite accepted, own workspace created, an admin added
    // them) while the empty state is showing.
    if (hash === '#/no-workspace' && !hasNoAccessibleWorkspace(fresh)) { window.location.hash = '#/'; return; }
    if (hasNoAccessibleWorkspace(fresh)
        && hash !== '#/no-workspace' && !hash.startsWith('#/login') && hash !== '#/change-password' && hash !== '#/delete-account') {
      window.location.hash = '#/no-workspace';
    }
    // #945: a plugin page opened before /me said plugins are on (first load after sign-in) fell
    // through to the home page. Now that it has said so, show the page that was asked for.
    if (hash.startsWith('#/plugins/') && pluginPagesEnabled(fresh) && !selectedRemoteOrg() && currentView !== pluginPage) route();
    // #1192: and the Screens page, drawn before /me said whether this person is limited to some screens.
    // A reload for the reason given below: the full page may still be loading and would draw over it.
    else if ((currentView === dashboard || currentView === myScreens) && currentView !== screensView()) window.location.reload();
    // #1069: and a hidden page opened from a cached account that did not know it was hidden yet.
    // That includes the Broadcast home: #/ IS the mixer desk there, and hiddenPageForHash('#/') is
    // null, so a desk still showing once /me says the mixer is gone is sent to the normal home.
    // Member groups: the page that was already starting may still be loading its data, and a late
    // render of it would land on top of the redirect. Start clean on the person's home instead; the
    // account is cached now, so the first route() after the reload already knows the page is hidden.
    else if (hiddenPageForAddress(fresh, hash, { simple: isSimpleMode() })) {
      history.replaceState(null, '', window.location.pathname + homeHashFor(fresh, { simple: isSimpleMode() }));
      window.location.reload();
    }
    else if (currentView === mixer && !mixerAvailable(fresh)) route();
    // #1153: and a view-only rule that changed since the cached account (or arrived with it).
    else if (!hash.startsWith('#/login')) syncReadonlyBanner(fresh, hash, { simple: isSimpleMode() });
  } catch {}
}

// Help tips are the main in-product explanation, and they were reachable by HOVER only —
// invisible on a tablet or phone, and unreachable from a keyboard. Bound once at the document
// level so every view's tips work without each having to opt in: tapping toggles one, Escape or
// a tap elsewhere closes it, and the marker is made focusable so Tab can reach it.
let tipsBound = false;

// #721: a help tip inside the device-detail tab bar opens above a tab, but on mobile that bar is a
// scroll container (overflow-x:auto) with a mask, which clips anything extending out of it and
// cannot be escaped with z-index. For the tap-open state we render the tip as a fixed-position
// element on <body> (outside the scroll/mask box) and position it under the tapped marker. Only
// used for tips inside .tabs; everything else keeps the CSS ::after tooltip.
function positionTabHelpTip(tip) {
  let el = document.getElementById('helpTipFloating');
  if (!el) {
    el = document.createElement('div');
    el.id = 'helpTipFloating';
    el.className = 'help-tip-floating';
    el.setAttribute('role', 'tooltip');
    document.body.appendChild(el);
  }
  el.textContent = tip.dataset.tip || '';
  const r = tip.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const margin = 12;
  const width = Math.min(250, vw - margin * 2);
  el.style.width = width + 'px';
  let left = r.left + r.width / 2 - width / 2;
  left = Math.max(margin, Math.min(left, vw - margin - width));
  el.style.left = left + 'px';
  // Open BELOW the tab (the pseudo opened above, which is the clipped direction); below the bar is
  // unobstructed. getBoundingClientRect is viewport-relative, which matches position:fixed.
  el.style.top = (r.bottom + 6) + 'px';
}
function hideTabHelpTip() {
  const el = document.getElementById('helpTipFloating');
  if (el) el.remove();
}

function enableHelpTips() {
  document.querySelectorAll('.help-tip:not([tabindex])').forEach((el) => {
    el.setAttribute('tabindex', '0');
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', el.dataset.tip || t('nav.help'));
  });
  if (tipsBound) return;
  tipsBound = true;
  // A native title= is hover-only too, so icon-only buttons (rename a wall, remove a device
  // from one, manage members) explain themselves on a desktop and say nothing at all on a
  // touchscreen. Long-press one and show its label as a toast — the text already exists and is
  // translated, it simply had no way to reach a finger.
  let pressTimer = null;
  const cancelPress = () => { clearTimeout(pressTimer); pressTimer = null; };
  document.addEventListener('touchstart', (e) => {
    const el = e.target.closest('[title]');
    if (!el) return;
    const label = el.getAttribute('title');
    if (!label) return;
    pressTimer = setTimeout(() => showToast(label, 'info'), 500);
  }, { passive: true });
  ['touchend', 'touchmove', 'touchcancel'].forEach(ev =>
    document.addEventListener(ev, cancelPress, { passive: true }));
  // Views render from ~20 call sites and modals appear later still, so watch the DOM rather
  // than trying to call this after each one — a tip added by a route nobody remembered to hook
  // would otherwise be keyboard-unreachable again.
  const host = document.getElementById('app') || document.body;
  let pending = null;
  new MutationObserver(() => {
    clearTimeout(pending);
    pending = setTimeout(() => {
      document.querySelectorAll('.help-tip:not([tabindex])').forEach((el) => {
        el.setAttribute('tabindex', '0');
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', el.dataset.tip || t('nav.help'));
      });
    }, 50);
  }).observe(host, { childList: true, subtree: true });
  document.addEventListener('click', (e) => {
    const tip = e.target.closest('.help-tip');
    document.querySelectorAll('.help-tip.is-open').forEach((o) => { if (o !== tip) o.classList.remove('is-open'); });
    hideTabHelpTip();   // #721: clear any floating tip before (re)deciding below
    if (tip) {
      e.preventDefault();
      const nowOpen = tip.classList.toggle('is-open');
      if (nowOpen && tip.closest('.tabs')) positionTabHelpTip(tip);   // #721: escape the tab scroll/mask box
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { document.querySelectorAll('.help-tip.is-open').forEach((o) => o.classList.remove('is-open')); hideTabHelpTip(); }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('help-tip')) {
      e.preventDefault();
      const nowOpen = e.target.classList.toggle('is-open');
      hideTabHelpTip();
      if (nowOpen && e.target.closest('.tabs')) positionTabHelpTip(e.target);
    }
  });
  // #721: a fixed-position tip does not track its anchor, so dismiss it (and the open state) when
  // the page or the tab bar scrolls or the viewport resizes. Capture catches the tab bar's own
  // scroll, which does not bubble.
  const closeAllTips = () => {
    document.querySelectorAll('.help-tip.is-open').forEach((o) => o.classList.remove('is-open'));
    hideTabHelpTip();
  };
  ['scroll', 'resize'].forEach((ev) => window.addEventListener(ev, closeAllTips, { passive: true, capture: true }));
}

function route() {
  if (holdForUnsaved()) return;   // an editor with unsaved changes asks first
  // Cleanup previous view
  if (currentView && currentView.cleanup) currentView.cleanup();
  // A dialog left open by the previous page (Back, a hash link) must not cover the next one.
  closeTransientOverlays();

  let hash = window.location.hash || '#/';
  // #1153: the view-only banner belongs to one page; the branches below that show a page put it back.
  syncReadonlyBanner(null, hash);
  // The admin page became the Platform area (#/platform/<section>). Old links, bookmarks and the
  // SSO-removal notification emails say #/admin: send them to the overview without a history entry.
  if (hash === '#/admin' || hash === '#/platform' || hash === '#/platform/') {
    history.replaceState(null, '', window.location.pathname + '#/platform/overview');
    hash = '#/platform/overview';
  }

  // #962: a pairing QR deep link (#/pair?code=...). Kept FIRST, whatever happens next (a sign-in, an
  // SSO round trip, a forced password change), and opened once the session is ready (below). A
  // malformed one clears any older stashed code rather than reviving it.
  if (isPairRoute(hash)) {
    const c = parsePairHash(hash);
    if (c) stashPendingPair(c); else clearPendingPair();
  }

  // Slice 2C - direct hits on #/accept-invite/{id}. Handle BEFORE the
  // auth-redirect-to-login because an unauthed visit needs to stash the
  // inviteId so it survives the redirect.
  if (hash.startsWith('#/accept-invite/')) {
    const inviteId = hash.split('#/accept-invite/')[1].split('/')[0];
    if (inviteId) {
      if (!isAuthenticated()) {
        stashPendingInvite(inviteId);
        window.location.hash = '#/login';
        return;
      }
      consumeAcceptInvite(inviteId); // helper handles routing (reload to '#/')
      return;
    }
  }

  // Password-reset links arrive from email on a browser that is by definition NOT logged
  // in, and carry a one-time token in the hash. This must be handled BEFORE the redirect
  // below: rewriting the hash would discard the token and the emailed link would silently
  // do nothing. The login view reads the token off the hash and shows the new-password form.
  const isResetRoute = hash.startsWith('#/reset-password');

  /*
   * ⚠️ The SAME rule the comment above states, for the login route.
   *
   * The server finishes every single sign-on by redirecting to `#/login?sso=1` (claim the session)
   * or `#/login?sso_error=<code>` (say what went wrong). Matching the hash EXACTLY meant neither
   * survived: an unauthenticated browser — the only kind that arrives here — had the hash rewritten
   * to a bare `#/login` and the query was gone before the login view ever ran. So a user who
   * authenticated perfectly at their identity provider landed back on a clean login page, still
   * signed out, with no message; and all sixteen error codes rendered SILENCE, which is worse than
   * a wrong message because there is nothing to report or search for.
   *
   * It took the pre-existing `?verified=1` email-verification toast with it.
   */
  const isLoginRoute = hash === '#/login' || hash.startsWith('#/login?');

  // Auth check - redirect to login if not authenticated
  if (!isAuthenticated() && !isLoginRoute && !isResetRoute) {
    // The public /delete-account page links straight to the deletion card: keep that destination
    // across the sign-in (allowlisted routes only; components/delete-account.js).
    if (DELETE_ACCOUNT_ROUTES.includes(hash)) stashReturnRoute(hash);
    window.location.hash = '#/login';
    return;
  }

  // If authenticated and on login page, redirect to dashboard or onboarding
  if (isAuthenticated() && (isLoginRoute || isResetRoute)) {
    // #965: the email-change link redirects here; a browser that is still signed in skips the login
    // view, so its outcome is said here instead (views/login.js says it to everyone else).
    emailChangeToast(hash);
    window.location.hash = localStorage.getItem('rd_onboarded') ? '#/' : '#/onboarding';
    return;
  }

  // Slice 2C - past the auth gates. (a) Show any toast stashed across the
  // accept-invite reload boundary. (b) If a stash exists (from an unauthed
  // accept-invite visit + subsequent login/register), consume it now. The
  // helper's in-flight guard prevents double-fire on subsequent hashchanges.
  if (isAuthenticated()) {
    consumePendingInviteToast();
    const stashedInviteId = readPendingInvite();
    if (stashedInviteId) {
      consumeAcceptInvite(stashedInviteId);
      return;
    }
  }

  // #10: forced first-login password change. An admin-provisioned user carries
  // must_change_password until they set their own password. Block every other
  // authenticated view and force them to the change-password screen; the server
  // clears the flag on a successful PUT /api/auth/me. The screen itself is the
  // one exception (so they can actually change it).
  if (isAuthenticated()) {
    const u = getCurrentUser();
    if (u && u.must_change_password && hash !== '#/change-password') {
      window.location.hash = '#/change-password';
      return;
    }
    if (hash === '#/change-password') {
      if (!u || !u.must_change_password) {
        // Not (or no longer) required - don't strand the user on a dead screen.
        window.location.hash = '#/';
        return;
      }
      sidebar.style.display = 'none';
      if (mainWrapper) mainWrapper.style.marginInlineStart = '0';
      const mb = document.getElementById('mobileMenuBtn');
      if (mb) mb.style.display = 'none';
      currentView = forcePasswordChange;
      forcePasswordChange.render(app);
      return;
    }
  }

  // #12: a signed-in user with zero accessible workspaces (org-less self-signup
  // on an AUTO_CREATE_ORG_ON_SIGNUP=false deployment) lands on a "no workspaces
  // yet" empty state instead of being bounced into onboarding (whose pairing
  // step needs a workspace). Only fires once /me has populated
  // accessible_workspaces; until then the workspace-empty-safe dashboard shows.
  if (isAuthenticated()) {
    const u = getCurrentUser();
    // #/delete-account stays reachable: an account with no workspace must still be able to leave.
    if (hasNoAccessibleWorkspace(u) && hash !== '#/no-workspace' && hash !== '#/delete-account') {
      window.location.hash = '#/no-workspace';
      return;
    }
    if (hash === '#/no-workspace') {
      if (!hasNoAccessibleWorkspace(u)) { window.location.hash = '#/'; return; }
      sidebar.style.display = 'none';
      if (mainWrapper) mainWrapper.style.marginInlineStart = '0';
      const mb = document.getElementById('mobileMenuBtn');
      if (mb) mb.style.display = 'none';
      currentView = noWorkspace;
      noWorkspace.render(app);
      return;
    }
  }

  // Back to where a sign-in was asked for (the account-deletion card, after re-authenticating or
  // arriving signed out from /delete-account). Consumed once; expires on its own.
  if (isAuthenticated()) {
    const back = takeReturnRoute();
    if (back && back !== hash) { window.location.hash = back; return; }
  }

  /*
   * #962: the pairing QR deep link stashed at the top of route(), arriving now or across a sign-in.
   * The hash becomes the dashboard (no history entry, so Back does not reopen it) and the dialog
   * ASKS: nothing is paired until the person presses Connect screen (components/pair-link.js).
   */
  if (isAuthenticated()) {
    const onPairRoute = isPairRoute(hash);
    const pairCode = peekPendingPair();
    if (onPairRoute) {
      history.replaceState(null, '', window.location.pathname + window.location.search + '#/');
      hash = '#/';
    }
    if (pairCode) openPairLinkDialog(pairCode);
    else if (onPairRoute) showToast(t('pair_link.invalid'), 'error');
  }

  // 3.0: the Manager app's "Advanced" lands here in the phone's browser: turn Advanced on for this
  // account and go to the dashboard (or ?next=help). Never inside the app itself.
  if (hash.startsWith('#/switch-advanced') && isAuthenticated()) {
    const next = new URLSearchParams(hash.split('?')[1] || '').get('next') === 'help' ? '#/help' : '#/';
    Promise.resolve(setUiMode('advanced')).finally(() => { window.location.hash = next; });
    return;
  }

  // Onboarding for new users
  // 3.0: #/add-screen is the same guide, for every later screen (Simple view's Add screen).
  // QA pass 7 verify7-4: #/add-screen?replaces=<id> is "Pair a player" on a waiting imported screen.
  const guideHash = hash.split('?')[0];
  if ((hash === '#/onboarding' || guideHash === '#/add-screen') && isAuthenticated()) {
    // A view-only member cannot add a screen; Simple view does not offer it, so a stray link goes home.
    if (guideHash === '#/add-screen' && !simpleHome.simpleCanChange(getCurrentUser())) { window.location.hash = '#/'; return; }
    simpleHome.removeBackBar();
    sidebar.style.display = 'none';
    if (mainWrapper) mainWrapper.style.marginInlineStart = '0';
    currentView = onboarding;
    const replaces = guideHash === '#/add-screen' ? (new URLSearchParams(hash.split('?')[1] || '').get('replaces') || null) : null;
    onboarding.render(app, { mode: guideHash === '#/add-screen' ? 'add' : 'first', replaces });
    return;
  }

  // Login page (and password-reset links from email) - hide sidebar.
  // Matches `#/login?...` too: the single sign-on return carries `?sso=1` / `?sso_error=<code>`,
  // and an exact comparison meant the login view was never rendered for either.
  if (isLoginRoute || isResetRoute) {
    sidebar.style.display = 'none';
    if (mainWrapper) mainWrapper.style.marginInlineStart = '0';
    const mb = document.getElementById('mobileMenuBtn');
    if (mb) mb.style.display = 'none';
    currentView = login;
    login.render(app);
    return;
  }

  /*
   * 3.0 Simple view: guide-style home and tasks, no sidebar (views/simple-home.js). Only these
   * routes; every other page — a bookmark, a link from Help — opens with the full shell as before.
   */
  if (isSimpleMode() && simpleHome.isSimpleRoute(hash)) {
    // Member groups: a Simple task counts as the page that owns its work (lib/hidden-pages.js
    // simpleTaskPage). A hidden one opens the Simple home; the home itself is never hidden.
    if (hiddenPageForAddress(getCurrentUser(), hash, { simple: true })) {
      history.replaceState(null, '', window.location.pathname + '#/');
      hash = '#/';
    }
    document.documentElement.classList.remove('nav-pending');
    sidebar.style.display = 'none';
    if (mainWrapper) mainWrapper.style.marginInlineStart = '0';
    const smb = document.getElementById('mobileMenuBtn');
    if (smb) smb.style.display = 'none';
    updateSidebarUser(); // banners (trial, billing, verify) and the view switch stay in step
    currentView = simpleHome;
    syncReadonlyBanner(getCurrentUser(), hash, { simple: true });
    simpleHome.render(app, hash);
    return;
  }

  // Show sidebar for authenticated views (and drop nav-prime.js's first-paint hide).
  document.documentElement.classList.remove('nav-pending');
  const mb = document.getElementById('mobileMenuBtn');
  if (isSimpleMode()) {
    // 3.0 Simple view on any other page: no sidebar, and a bar with the way home (simple-home.js).
    sidebar.style.display = 'none';
    if (mainWrapper) mainWrapper.style.marginInlineStart = '0';
    if (mb) mb.style.display = 'none';
    simpleHome.mountBackBar();
  } else {
    simpleHome.removeBackBar();
    sidebar.style.display = '';
    if (mainWrapper) mainWrapper.style.marginInlineStart = '';
    if (mb) mb.style.display = '';
  }

  // Update user info in sidebar
  updateSidebarUser();

  // #1069: a page the operator hid (ST_HIDE_*, hidden_pages in /me) is unreachable by its address
  // too: it opens the home page, like #/mixer off a self-hosted instance. replaceState, as for
  // #/billing below, so the back button does not loop into the guard.
  if (hiddenPageForHash(getCurrentUser(), hash)) {
    // A member group can hide the Screens home itself: then home is the first page they can see.
    // In Simple view home is always the Simple home, which draws itself without the hidden parts.
    const simple = isSimpleMode();
    const home = homeHashFor(getCurrentUser(), { simple });
    history.replaceState(null, '', window.location.pathname + home);
    if (simple) return route();
    hash = home;
  }
  // #1153: a page this person's member group made view only says so above the page.
  syncReadonlyBanner(getCurrentUser(), hash, { simple: isSimpleMode() });

  const navLinks = document.querySelectorAll('.nav-link');
  navLinks.forEach(link => {
    link.classList.remove('active');
    if (hash === '#/' && link.dataset.view === 'dashboard') link.classList.add('active');
    else if ((hash.startsWith('#/content') || hash.startsWith('#/migrate')) && link.dataset.view === 'content') link.classList.add('active');
    else if ((hash.startsWith('#/settings') || hash === '#/privacy' || hash === '#/delete-account' || hash.startsWith('#/org-import')) && link.dataset.view === 'settings') link.classList.add('active');
    else if (hash.startsWith('#/billing') && link.dataset.view === 'billing') link.classList.add('active');
    else if ((hash.startsWith('#/layout') || hash === '#/layouts') && link.dataset.view === 'layouts') link.classList.add('active');
    else if ((hash === '#/playlists' || hash.startsWith('#/playlists/')) && link.dataset.view === 'playlists') link.classList.add('active');
    else if (hash === '#/schedule' && link.dataset.view === 'schedule') link.classList.add('active');
    else if ((hash === '#/widgets' || hash.startsWith('#/widgets?')) && link.dataset.view === 'widgets') link.classList.add('active');
    else if ((hash === '#/slides' || hash.startsWith('#/slides?') || hash.startsWith('#/signs') || hash.startsWith('#/ai-setup') || hash.startsWith('#/translate')) && link.dataset.view === 'slides') link.classList.add('active');
    else if (hash === '#/social' && link.dataset.view === 'social') link.classList.add('active');
    else if (hash === '#/templates' && link.dataset.view === 'templates') link.classList.add('active');
    else if ((hash === '#/data-sources' || hash.startsWith('#/data-sources/')) && link.dataset.view === 'data-sources') link.classList.add('active');
    else if ((hash.startsWith('#/wall') || hash === '#/walls') && link.dataset.view === 'walls') link.classList.add('active');
    else if (hash === '#/mixer' && link.dataset.view === 'mixer') link.classList.add('active');
    // Broadcast view's own menu: the desk is home there, and each section is a page of it.
    else if (link.dataset.view && link.dataset.view.startsWith('bc-')) {
      const section = hash.startsWith('#/mixer/') ? hash.split('/')[2] : (hash === '#/mixer' || ((hash === '#/' || hash === '' || hash === '#') && document.documentElement.classList.contains('ui-broadcast')) ? 'desk'
        : hash === '#/screens' ? 'screens' : (hash === '#/settings' || hash.startsWith('#/settings/')) ? 'settings' : null);
      if (section && link.dataset.view === 'bc-' + section) link.classList.add('active');
    }
    else if (hash === '#/site-caches' && link.dataset.view === 'site-caches') link.classList.add('active');
    else if (hash === '#/reports' && link.dataset.view === 'reports') link.classList.add('active');
    else if (hash === '#/audience' && link.dataset.view === 'audience') link.classList.add('active');
    else if ((hash === '#/experiments' || hash.startsWith('#/experiments/')) && link.dataset.view === 'experiments') link.classList.add('active');
    else if (hash === '#/activity' && link.dataset.view === 'activity') link.classList.add('active');
    else if ((hash === '#/freshness' || hash.startsWith('#/freshness?')) && link.dataset.view === 'freshness') link.classList.add('active');
    else if ((hash === '#/energy' || hash.startsWith('#/energy?')) && link.dataset.view === 'energy') link.classList.add('active');
    else if (hash === '#/accessibility' && link.dataset.view === 'accessibility') link.classList.add('active');
    else if (hash === '#/os-updates' && link.dataset.view === 'os-updates') link.classList.add('active');
    else if ((hash === '#/designer' || hash.startsWith('#/designer/')) && link.dataset.view === 'designer') link.classList.add('active');
    else if ((hash === '#/kiosk' || hash.startsWith('#/kiosk/')) && link.dataset.view === 'kiosk') link.classList.add('active');
    else if (hash === '#/help' && link.dataset.view === 'help') link.classList.add('active');
    else if (hash.startsWith('#/device/') && link.dataset.view === 'dashboard') link.classList.add('active');
    else if (hash.startsWith('#/platform/') && link.dataset.view === 'platform-' + hash.slice(11).split(/[/?]/)[0]) link.classList.add('active');
    else if (hash.startsWith('#/admin/player-debug') && link.dataset.view === 'platform-system') link.classList.add('active');
    else if ((hash === '#/members' || (hash.startsWith('#/workspace/') && hash.includes('/members'))) && link.dataset.view === 'members') link.classList.add('active');
    else if (hash === '#/organizations' && link.dataset.view === 'organizations') link.classList.add('active');
    else if ((hash === '#/corporate' || hash.startsWith('#/corporate/')) && link.dataset.view === 'corporate') link.classList.add('active');
    else if (hash.startsWith('#/plugins/') && link.dataset.view === 'plugin:' + hash.slice(10).replace(/\/$/, '')) link.classList.add('active');
  });

  // Route to view
  if ((hash === '#/' || hash === '#' || hash === '') && document.documentElement.classList.contains('ui-broadcast')
      && mixerAvailable(getCurrentUser())) {
    // Broadcast view: the desk is home. Screens and Settings are at the foot of its menu.
    currentView = mixer;
    mixer.render(app);
  } else if ((hash === '#/mixer' || hash.startsWith('#/mixer/')) && !document.documentElement.classList.contains('has-broadcast')) {
    // The mixer is for self-hosted instances; anywhere else its address is just the home page.
    currentView = screensView();
    currentView.render(app);
  } else if (hash === '#/mixer' || hash.startsWith('#/mixer/')) {
    currentView = mixer;
    mixer.render(app, hash.split('/')[2] || 'desk');
  } else if (hash === '#/screens') {
    currentView = screensView();
    currentView.render(app);
  } else if (hash === '#/' || hash === '#' || hash === '') {
    currentView = screensView();
    currentView.render(app);
  } else if (hash.startsWith('#/device/')) {
    const deviceId = hash.split('#/device/')[1].split('/')[0];
    currentView = deviceDetail;
    deviceDetail.render(app, deviceId);
  } else if (hash === '#/content' || hash.startsWith('#/content?')) {
    // ?canva=connected / ?canva_error=… come back from the Canva connect round trip.
    currentView = contentLibrary;
    contentLibrary.render(app);
  } else if (hash === '#/playlists' || hash.startsWith('#/playlists/')) {
    currentView = playlists;
    playlists.render(app);
  } else if (hash === '#/layouts' || hash.startsWith('#/layout/')) {
    currentView = layoutEditor;
    layoutEditor.render(app);
  } else if (hash === '#/schedule') {
    currentView = schedule;
    schedule.render(app);
  } else if (hash === '#/slides' || hash.startsWith('#/slides?')) {
    currentView = slides;
    slides.render(app);
  } else if (hash === '#/signs' || hash.startsWith('#/signs?')) {
    // 3.0 Make a sign, in the full shell (Slides → New from template). Simple view has #/simple/sign.
    currentView = makeSign;
    makeSign.render(app, hash);
  } else if (hash === '#/ai-setup' || hash.startsWith('#/ai-setup?')) {
    // 3.0 Private AI: "Set up my screens with AI" in the full shell. Simple view has #/simple/ai-setup.
    currentView = aiSetup;
    aiSetup.render(app, hash);
  } else if (hash === '#/translate' || hash.startsWith('#/translate?')) {
    // 3.0 Private AI: auto-translate signs and decks, and each screen's language.
    currentView = translateView;
    translateView.render(app, hash);
  } else if (hash === '#/templates') {
    currentView = templates;
    templates.render(app);
  } else if (hash === '#/migrate' || hash.startsWith('#/migrate?')) {
    // 3.0 switch to ScreenTinker: import from another signage CMS (views/migrate.js).
    currentView = migrate;
    migrate.render(app);
  } else if (hash === '#/data-sources' || hash.startsWith('#/data-sources/')) {
    currentView = dataSources;
    dataSources.render(app);
  } else if (hash === '#/reviews') {
    currentView = reviews;
    reviews.render(app);
  } else if (hash === '#/requests' || hash.startsWith('#/requests?')) {
    currentView = contentRequests;
    contentRequests.render(app);
  } else if (hash === '#/widgets' || hash.startsWith('#/widgets?')) {
    currentView = widgets;
    widgets.render(app);
  } else if (hash === '#/walls' || hash.startsWith('#/wall/')) {
    currentView = videoWall;
    videoWall.render(app);
  } else if (hash === '#/triggers') {
    currentView = triggers;
    triggers.render(app);
  } else if (hash === '#/qr-codes') {
    currentView = qrCodes;
    qrCodes.render(app);
  } else if (hash === '#/queue') {
    // "Now serving" queues (views/queue.js, docs/now-serving-queue.md).
    currentView = queuePage;
    queuePage.render(app);
  } else if (hash === '#/curbside') {
    // Curbside pickup (views/curbside.js, docs/curbside-pickup.md).
    currentView = curbsidePage;
    curbsidePage.render(app);
  } else if (hash === '#/social') {
    currentView = socialFeeds;
    socialFeeds.render(app);
  } else if (hash === '#/site-caches') {
    // 3.0 site caches (docs/site-cache.md): LAN cache boxes, their status and which screens use them.
    currentView = siteCaches;
    siteCaches.render(app);
  } else if (hash === '#/alerts') {
    currentView = alerts;
    alerts.render(app);
  } else if (hash === '#/emergency-feeds') {
    currentView = capFeeds;
    capFeeds.render(app);
  } else if (hash === '#/automation') {
    currentView = automation;
    automation.render(app);
  } else if (hash === '#/corporate' || hash.startsWith('#/corporate/')) {
    // Head office (corporate) playlists: head office's face or a store's, chosen inside the view.
    currentView = corporate;
    corporate.render(app);
  } else if (hash === '#/servers') {
    /*
     * ⚠️ Its own route, deliberately NOT behind the workspace switcher. The switcher
     * mints a JWT with current_workspace_id and reloads — it assumes a LOCAL, WRITABLE
     * workspace. Putting remote ones behind it would give every write surface (bulk
     * assign, drag-to-group, playlist assign, the schedule editor) a disabled state,
     * and a UI full of dead controls teaches people the product is broken.
     */
    currentView = servers;
    servers.render(app);
  } else if (hash === '#/noc') {
    // The live graph of THIS server's mesh (docs/scale-out.md "NOC on this server"). Same gate as
    // Servers: only shown where the mesh is on, and the route behind it is instance-owner only.
    currentView = noc;
    noc.render(app);
  } else if (hash === '#/reports') {
    currentView = reports;
    reports.render(app);
  } else if (hash === '#/freshness' || hash.startsWith('#/freshness?')) {
    // 3.0 content freshness: what is going stale, worst first (?ws= from the weekly digest).
    currentView = freshness;
    freshness.render(app);
  } else if (hash === '#/energy' || hash.startsWith('#/energy?')) {
    // 3.0 energy & carbon: estimated kWh / CO2e, schedule savings, what-if, ESG exports.
    currentView = energy;
    energy.render(app);
  } else if (hash === '#/os-updates') {
    // OS updates across the workspace: what is waiting, the workspace default, group policies.
    currentView = osUpdates;
    osUpdates.render(app);
  } else if (hash === '#/accessibility') {
    // 3.0 accessibility checker: what on the screens may be hard to read or unsafe, worst first.
    currentView = accessibility;
    accessibility.render(app);
  } else if (hash === '#/audience') {
    currentView = audience;
    audience.render(app);
  } else if (hash === '#/experiments' || hash.startsWith('#/experiments/')) {
    // 3.0 Experiments: list, #/experiments/new(?id=…) and #/experiments/<id> (views/experiments.js).
    currentView = experiments;
    experiments.render(app);
  } else if (hash === '#/kiosk' || hash.startsWith('#/kiosk/')) {
    currentView = kiosk;
    kiosk.render(app);
  } else if (hash === '#/designer' || hash.startsWith('#/designer/')) {
    currentView = designer;
    // #/designer/<widgetId> reopens a designer-made widget for editing; #/designer starts fresh.
    const wid = hash.startsWith('#/designer/') ? hash.split('#/designer/')[1].split('/')[0] : null;
    designer.render(app, wid || undefined);
  } else if (hash === '#/activity') {
    currentView = activity;
    activity.render(app);
  } else if (hash === '#/teams' || hash.startsWith('#/team/')) {
    currentView = teams;
    teams.render(app);
  } else if (hash === '#/members') {
    // The static nav link cannot know the workspace id, so resolve it here from the signed-in
    // user. Falls back to the first accessible workspace, and to the dashboard when there is
    // none at all — better than rendering a members page for nothing.
    // /me is cached in localStorage by refreshCurrentUser(); there is no in-memory copy.
    let me = null;
    try { me = JSON.parse(localStorage.getItem('user') || 'null'); } catch (_) { me = null; }
    const activeWs = me?.current_workspace_id
      || (Array.isArray(me?.accessible_workspaces) && me.accessible_workspaces[0]?.id);
    if (!activeWs) { window.location.hash = '#/'; return; }
    currentView = workspaceMembers;
    workspaceMembers.render(app, activeWs);
  } else if (hash === '#/organizations') {
    // All organizations: every organization, workspace and screen this person can reach (read-only).
    currentView = orgOverview;
    orgOverview.render(app);
  } else if (hash.startsWith('#/workspace/') && hash.includes('/members')) {
    const wsId = hash.split('#/workspace/')[1].split('/')[0];
    currentView = workspaceMembers;
    workspaceMembers.render(app, wsId);
  } else if (hash === '#/help' || hash.startsWith('#/help')) {
    currentView = help;
    help.render(app);
  } else if (hash.startsWith('#/admin/player-debug')) {
    // Match prefix so query params (?page=2&ua=Tizen) route correctly.
    currentView = adminPlayerDebug;
    adminPlayerDebug.render(app);
  } else if (hash.startsWith('#/platform/')) {
    currentView = admin;
    admin.render(app, hash.slice(11).split(/[/?]/)[0]);
  } else if (hash === '#/privacy') {
    // 3.0 Settings -> Data & privacy (docs/trust.md).
    currentView = privacy;
    privacy.render(app);
  } else if (hash.startsWith('#/org-import')) {
    // 3.0 Import an organization / the whole server (docs/move-server.md). Prefix: ?job=… and ?kind=….
    currentView = orgImport;
    orgImport.render(app);
  } else if (hash === '#/delete-account') {
    currentView = deleteAccount;
    deleteAccount.render(app);
  } else if (hash === '#/settings' || hash.startsWith('#/settings?')) {
    // `?` prefix too: a credit-pack Checkout returns to `#/settings?credits=success` (the same trap
    // the #/billing route below documents). Not a bare startsWith, so no future #/settings-x matches.
    currentView = settings;
    settings.render(app);
  } else if (hash.startsWith('#/plugins/') && pluginPagesEnabled(getCurrentUser()) && !selectedRemoteOrg()) {
    // #945 plugin dashboard pages. Only a route at all when /me says plugins are on (P1); otherwise
    // the address falls through to the home page like any unknown one. Not with a remote (mesh)
    // organization selected either: the pages belong to THIS server, as the sidebar group does.
    currentView = pluginPage;
    pluginPage.render(app, hash);
  } else if (hash.startsWith('#/billing')) {
    // Prefix, not equality: Stripe returns to `#/billing?payment=success`, and `hash === '#/billing'`
    // sent every one of those to the default view — a customer who had just paid saw the Displays
    // list and no confirmation. Same reasoning as the admin/player-debug route above.
    // #116: when HIDE_BILLING is set, a direct #/billing navigation is bounced to the
    // dashboard. replaceState (not a hash assignment) so it doesn't add a history entry
    // — the back button skips over it instead of looping back into the guard.
    if (getCurrentUser()?.hide_billing) {
      history.replaceState(null, '', window.location.pathname + '#/');
      currentView = screensView();
      currentView.render(app);
    } else {
      currentView = billing;
      billing.render(app);
    }
  } else {
    currentView = screensView();
    currentView.render(app);
  }
}

/*
 * Head office (corporate) playlists in the sidebar (spec §7.1). Two labels for one route: "Corporate"
 * for the people who make head office's playlists (authors, org admins), "Head office" for a store
 * whose screens head office drives. Hidden for everyone else — an install that never turns the
 * feature on never sees it.
 *
 * ⚠️ ASKED ONCE PER PAGE LOAD (the settings read is cached in components/corporate-ui.js) and it
 * never throws: no organization, a server without the route, or a remote org all mean "hidden".
 * Admins see it while a head office workspace is set even with corporate playlists off, because
 * emergency alerts work without them.
 */
function syncCorporateNav() {
  const li = document.getElementById('corporateNavItem');
  if (!li) return;
  if (selectedRemoteOrg()) { li.style.display = 'none'; return; }
  corporateSettings().then((s) => {
    const hqFace = !!s && (s.can_author || s.is_admin);
    const show = !!s && ((s.corporate_enabled && (hqFace || s.active_workspace_mandated)) || (s.is_admin && !!s.hq_workspace_id));
    li.style.display = show ? '' : 'none';
    const span = li.querySelector('span');
    if (span) span.textContent = hqFace ? t('nav.corporate') : t('nav.head_office');
    renderHqContextBar(s);
  });
}

/*
 * The role under the name: platform staff by their platform role (it is what governs their
 * access everywhere), everyone else by their role in the CURRENT workspace (or their org role when
 * they reach it as an org owner/admin). Their global users.role is 'user' for nearly everyone, which
 * told a workspace admin nothing about what they can do here.
 */
function sidebarRoleLabel(user) {
  const STAFF = ['platform_admin', 'platform_operator', 'superadmin'];
  if (STAFF.includes(user.role)) return t('admin.role.' + user.role);
  if (['workspace_admin', 'workspace_editor', 'workspace_viewer'].includes(user.current_workspace_role)) return t('members.role.' + user.current_workspace_role);
  if (['org_owner', 'org_admin'].includes(user.current_org_role)) return t('members.role.' + user.current_org_role);
  return user.role === 'user' ? t('admin.role.user') : String(user.role || '');
}

function updateSidebarUser() {
  const user = getCurrentUser();
  if (!user) return;
  updateVerifyBanner(user);
  updateBillingBanner(user);
  updateTrialBanner(user);
  maybeShowFeedbackPrompt(user);   // once per page load; the server decides whether there is a moment to ask about
  updateWidgetSandboxWarningBanner(user);
  applyUiMode(user);

  // The Platform nav group is for platform admins only (legacy 'superadmin' or 'platform_admin').
  // nav-groups.js hides a group whose every link is hidden, so hiding the items hides the group.
  const platformAdmin = isPlatformAdmin(user);
  document.querySelectorAll('.platform-nav').forEach((li) => { li.style.display = platformAdmin ? '' : 'none'; });

  // All organizations: only worth a menu entry for someone who can reach more than one workspace
  // (several businesses, or several locations) or who runs the platform. Single-workspace users
  // already see everything on the Displays page.
  const orgOverviewNav = document.getElementById('orgOverviewNavItem');
  if (orgOverviewNav) orgOverviewNav.style.display = showOrgOverview(user) ? '' : 'none';

  // #116: hide the Subscription nav item when HIDE_BILLING is set (surfaced on /me).
  // Runs at boot from the cached user (no flash on warm loads) and again after /me.
  const billingNav = document.getElementById('billingNavItem');
  if (billingNav) billingNav.style.display = user.hide_billing ? 'none' : '';

  // #1069: the nav entries of the pages this instance hides (ST_HIDE_*), from /me's hidden_pages.
  syncHiddenNav(user);
  // #1192: a person limited to some folders and playlists is not offered what is always refused to them.
  applyScopeClass(document, user);

  /*
   * Servers appears only when this node is actually a hub.
   *
   * ⚠️ ASKED, NOT ASSUMED. There is no client-side flag for MESH_ACCEPT_ENROLLMENT and there should
   * not be: the server mounts /api/mesh only when it is set, so the honest test is whether the API
   * answers. A hardcoded flag in the bundle would drift the moment someone changed the env var.
   *
   * It starts hidden and is revealed on success, so an ordinary install never flashes a section it
   * does not have — the same no-flash reasoning as the billing item above.
   */
  const serversNav = document.getElementById('serversNavItem');
  if (serversNav) {
    /*
     * ⚠️ EITHER ROLE REVEALS IT, and gating on the hub role alone was a real bug.
     *
     * /mesh/nodes exists only when MESH_ACCEPT_ENROLLMENT is set — the HUB half. A node configured
     * only to report UPWARD has no such route, so the section stayed hidden — and the Connect tab,
     * which is how that node enrols and how its operator later severs the link, lives inside the
     * section. A child could be configured to join a mesh and then had no way to do it, or to see
     * that it had.
     *
     * That directly contradicts consent-from-below, which the API already honours: GET /mesh/uplink
     * answers whatever the flags say, precisely so a link can never be made and then hidden. The nav
     * gate defeated it one layer up.
     *
     * /mesh/capabilities is mounted when EITHER flag is on, or when an uplink already exists, so it
     * is the honest question to ask: "is this node part of a mesh in any way?"
     */
    /*
     * #329: /me answers this now, so the common case costs no requests at all. The probe below is
     * kept for when it does NOT answer — a server older than this field, or a cached user from
     * before it — because a silent `false` there would hide the section on a real mesh node.
     */
    const meshEnroll = meshCapability('enroll');
    if (meshEnroll !== null) {
      serversNav.style.display = meshEnroll ? '' : 'none';
      syncNocNav();
    } else {
      api.get('/mesh/capabilities')
        .then(() => { serversNav.style.display = ''; syncNocNav(); })
        .catch(() => api.get('/mesh/nodes')
          .then(() => { serversNav.style.display = ''; syncNocNav(); })
          .catch(() => { serversNav.style.display = 'none'; syncNocNav(); }));
    }
  }

  /*
   * The NOC follows the Servers gate exactly (it is that section's live graph) and is additionally
   * owner-only, because the route behind it refuses everyone else. Derived, never asked separately:
   * one gate, so the two items can never disagree about whether this node is in a mesh.
   */
  function syncNocNav() {
    const nocNav = document.getElementById('nocNavItem');
    if (!nocNav || !serversNav) return;
    const role = (() => { try { return JSON.parse(localStorage.getItem('user') || '{}').role; } catch (_) { return null; } })();
    nocNav.style.display = serversNav.style.display !== 'none' && role === 'platform_admin' ? '' : 'none';
  }

  syncCorporateNav();
  // #945: the Plugins group, built only when /me says plugins are on (components/plugin-nav.js).
  syncPluginNav(user);

  let userEl = document.getElementById('sidebarUser');
  if (!userEl) {
    const footer = document.querySelector('.sidebar-footer');
    userEl = document.createElement('div');
    userEl.id = 'sidebarUser';
    userEl.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid var(--border)';
    footer.insertBefore(userEl, footer.firstChild);
  }

  userEl.innerHTML = `
    ${user.avatar_url ? `<img src="${user.avatar_url}" style="width:28px;height:28px;border-radius:50%">` :
      `<div style="width:28px;height:28px;border-radius:50%;background:var(--accent);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;color:white">${esc(((user.name || user.email || '?')[0] || '?').toUpperCase())}</div>`}
    <div style="flex:1;min-width:0">
      <div style="font-size:12px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(user.name || user.email || '')}</div>
      <div style="font-size:10px;color:var(--text-muted)">${esc(sidebarRoleLabel(user))}</div>
    </div>
    ${languageButtonHtml('langMenuBtn')}
    <button id="logoutBtn" class="btn-icon" title="${t('auth.sign_out')}" style="flex-shrink:0">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
        <polyline points="16 17 21 12 16 7"/>
        <line x1="21" y1="12" x2="9" y2="12"/>
      </svg>
    </button>
  `;

  document.getElementById('langMenuBtn')?.addEventListener('click', () => openLanguageDialog());
  document.getElementById('logoutBtn')?.addEventListener('click', () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    window.location.hash = '#/login';
    window.location.reload();
  });
}

// Soft-nudge banner for a logged-in but unverified local user (self-host path — hosted never
// issues a session while unverified, so this only appears there). Sits above #app so it persists
// across view swaps. Only shown when email_verified is explicitly 0 (undefined on stale caches
// stays hidden). Cleared automatically once the account verifies.
function updateVerifyBanner(user) {
  const existing = document.getElementById('verifyBanner');
  const unverified = user && user.email_verified === 0 && user.auth_provider === 'local';
  if (!unverified) { if (existing) existing.remove(); return; }
  if (existing) return;
  const bannersEl = document.getElementById('banners');
  if (!bannersEl) return;
  const b = document.createElement('div');
  b.id = 'verifyBanner';
  b.style.cssText = 'background:var(--warning,#f59e0b);color:#1a1200;padding:9px 16px;font-size:13px;display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap';
  b.innerHTML = `<span>✉️ ${t('auth.verify_banner')}</span>`;
  const btn = document.createElement('button');
  btn.className = 'btn btn-sm';
  btn.style.cssText = 'background:#1a1200;color:#fff;padding:4px 12px';
  btn.textContent = t('auth.verify_banner_resend');
  btn.addEventListener('click', async () => {
    try { await api.resendVerification(user.email); showToast(t('auth.verify_resent'), 'success'); }
    catch { showToast(t('auth.verify_resend_failed'), 'error'); }
  });
  b.appendChild(btn);
  bannersEl.appendChild(b);
}

/*
 * A payment that failed, said out loud. Until this existed the only signal a customer got was
 * their screens quietly hitting the Free limit a week later — `subscription_status` was written by
 * the Stripe webhook and read by nothing.
 *
 * Two states, deliberately worded differently: `past_due` is "this is fixable and nothing has
 * happened yet", `unpaid` is "the grace ran out and you are on Free now". An undefined status —
 * a user object cached before this shipped — stays hidden rather than guessing, the same rule the
 * verify banner uses.
 */
function updateBillingBanner(user) {
  const existing = document.getElementById('billingBanner');
  const state = user && user.subscription_status;
  if (state !== 'past_due' && state !== 'unpaid') { if (existing) existing.remove(); return; }
  if (existing && existing.dataset.state === state) return;
  if (existing) existing.remove();
  const bannersEl = document.getElementById('banners');
  if (!bannersEl) return;
  const lapsed = state === 'unpaid';
  const b = document.createElement('div');
  b.id = 'billingBanner';
  b.dataset.state = state;
  b.style.cssText = `background:${lapsed ? 'var(--danger,#ef4444)' : 'var(--warning,#f59e0b)'};color:${lapsed ? '#fff' : '#1a1200'};padding:9px 16px;font-size:13px;display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap`;
  b.innerHTML = `<span>${lapsed ? '⚠️' : '💳'} ${esc(t(lapsed ? 'billing.banner.lapsed' : 'billing.banner.past_due'))}</span>`;
  const btn = document.createElement('button');
  btn.className = 'btn btn-sm';
  btn.style.cssText = `background:${lapsed ? '#7f1d1d' : '#1a1200'};color:#fff;padding:4px 12px`;
  btn.textContent = t('billing.banner.update_card');
  btn.addEventListener('click', () => { window.location.hash = '#/billing'; });
  b.appendChild(btn);
  bannersEl.appendChild(b);
}

function updateWidgetSandboxWarningBanner(user) {
  const existing = document.getElementById('widgetSandboxWarningBanner');
  // Hosted ignores the flag (always isolated), so the warning is only true on a self-hosted install.
  const disabled = user?.self_hosted === true && !!user?.current_organization?.widget_sandbox_isolation_disabled;
  if (!disabled) { if (existing) existing.remove(); return; }
  if (existing) return;
  const bannersEl = document.getElementById('banners');
  if (!bannersEl) return;
  const b = document.createElement('div');
  b.id = 'widgetSandboxWarningBanner';
  b.style.cssText = 'background:var(--danger,#dc2626);color:#fff;padding:10px 16px;font-size:13px;display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;font-weight:600';
  const text = document.createElement('span');
  text.style.whiteSpace = 'pre-line';
  text.textContent = t('app.sandbox_disabled');
  const link = document.createElement('a');
  link.href = '#/settings';
  link.textContent = t('app.sandbox_open_settings');
  link.style.cssText = 'color:#fff;text-decoration:underline;font-weight:700';
  b.appendChild(text);
  b.appendChild(link);
  bannersEl.appendChild(b);
}

// Reviews nav badge: how many submissions are waiting on the signed-in user. Silent when approval
// is off for the workspace (the endpoint returns an empty queue), so nothing lights up unasked.
async function refreshReviewsBadge() {
  const badge = document.getElementById('reviewsNavBadge');
  if (!badge || !isAuthenticated()) return;
  try {
    const s = await api.getApprovalSettings();
    const n = s && s.require_approval ? Number(s.pending_submissions || 0) : 0;
    badge.textContent = String(n);
    badge.style.display = n > 0 ? '' : 'none';
    updateApprovalBlockedBanner(s);
  } catch { badge.style.display = 'none'; }
}

/*
 * Approval on, nobody able to approve (server/lib/approvals.js approvalGap: the last reviewer was
 * demoted or left). Admins see it on every page until it is fixed, because the editors waiting on a
 * review cannot fix it and nothing else would tell the admin. Text only; it changes nothing.
 */
function updateApprovalBlockedBanner(s) {
  const existing = document.getElementById('approvalBlockedBanner');
  const show = !!(s && s.can_admin && s.require_approval && Array.isArray(s.blocked_reasons) && s.blocked_reasons.length);
  if (!show) { if (existing) existing.remove(); return; }
  if (existing) return;
  const bannersEl = document.getElementById('banners');
  if (!bannersEl) return;
  const b = document.createElement('div');
  b.id = 'approvalBlockedBanner';
  b.setAttribute('role', 'alert');
  b.style.cssText = 'background:var(--warning,#f59e0b);color:#1a1200;padding:9px 16px;font-size:13px;display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap';
  const text = document.createElement('span');
  text.textContent = t('approval.banner.blocked');
  const link = document.createElement('a');
  link.href = '#/members';
  link.textContent = t('approval.banner.open');
  link.style.cssText = 'color:#1a1200;text-decoration:underline;font-weight:700';
  b.appendChild(text);
  b.appendChild(link);
  bannersEl.appendChild(b);
}
window.addEventListener('hashchange', () => { if (location.hash === '#/reviews' || location.hash === '#/members') refreshReviewsBadge(); });

// 3.0 content requests: how many requests from outside are waiting for a decision. Requests need an
// approve step whether or not the workspace requires approval, so this lights up either way.
async function refreshRequestsBadge() {
  const badge = document.getElementById('requestsNavBadge');
  if (!badge || !isAuthenticated()) return;
  try {
    const rows = await api.get('/content-requests/requests?status=pending');
    const n = Array.isArray(rows) ? rows.length : 0;
    badge.textContent = String(n);
    badge.style.display = n > 0 ? '' : 'none';
  } catch { badge.style.display = 'none'; }
}
window.addEventListener('hashchange', () => { if (location.hash.startsWith('#/requests')) refreshRequestsBadge(); });
setTimeout(refreshRequestsBadge, 1800);
setTimeout(refreshReviewsBadge, 1500);

/*
 * 3.0: the first-run guide, reached. 2.x only sent someone to #/onboarding when they loaded #/login
 * while already signed in, and a new signup's login handler goes straight to #/ and reloads — so the
 * wizard was effectively unreachable and nearly every new account started on an empty dashboard.
 *
 * Now /me says whether this ACCOUNT has finished or skipped it (users.onboarded_at). Sent there only
 * from the dashboard, only once per browser session, never for a viewer (they cannot pair), and
 * never into a workspace that already has screens — a colleague joining an existing estate is
 * marked done instead of being walked through pairing a screen someone else already set up.
 */
let firstRunChecked = false;
async function maybeStartFirstRun(user) {
  if (firstRunChecked || !user || user.onboarded_at !== null) return; // undefined = older server
  if (readPendingInvite()) return; // an invite is being accepted: the server marks it done, the reload decides
  firstRunChecked = true;
  const hash = window.location.hash || '#/';
  if (hash !== '#/' && hash !== '#') return;
  if (localStorage.getItem('rd_onboarded')) { api.updateMe({ onboarded: true }).catch(() => {}); return; }
  if (!user.current_workspace_id || user.current_workspace_role === 'workspace_viewer') return;
  try {
    const devices = await api.getDevices();
    if (Array.isArray(devices) && devices.length > 0) { api.updateMe({ onboarded: true }).catch(() => {}); return; }
  } catch { return; }
  if ((window.location.hash || '#/') === hash) window.location.hash = '#/onboarding';
}

// Initialize
renderNavLabels();
translateStaticDom();
initNavGroups();
installPlanNudges();
document.getElementById('sendFeedbackLink')?.addEventListener('click', (e) => { e.preventDefault(); openFeedback(); });
window.addEventListener('user-refreshed', (e) => {
  const fresh = e.detail;
  applyUiMode(fresh);
  // The past-due banner used to be drawn once at boot from the cached user; /me now carries
  // subscription_status (3.0), so keep it in step with every refresh.
  updateBillingBanner(fresh);
  maybeStartFirstRun(fresh);
});
window.addEventListener('language-changed', () => {
  renderNavLabels();
  translateStaticDom();
});

if (isAuthenticated()) {
  connectSocket();
  applyBranding();
  refreshCurrentUser().then(() => updateSidebarUser());
}

// Refresh the cached user on every route transition so plan/role changes
// made by an admin propagate without requiring a re-login.
window.addEventListener('hashchange', () => { if (isAuthenticated()) refreshCurrentUser(); });
// A hand-over or a departure changed what this person may do in an organization (the server already
// applies it on every request; only this page's copy of them is old): re-read it and redraw.
onSocket('access-changed', () => { if (isAuthenticated()) refreshCurrentUser().then(() => { updateSidebarUser(); route(); }); });

// Register PWA service worker, scoped to the dashboard (/app), NOT the whole origin.
//
// The web player registers /sw.js at the root scope '/' (it has to, to cache /uploads and
// /api/content). When this worker was registered at '/' too, the two shared ONE registration: every
// dashboard load replaced the player's worker with this one and every player load put the player's
// back. Each swap (a) ran this worker's activate, which wiped the player's offline media along with
// every other cache on the origin, and (b) held every navigation on the origin, the dashboard's own
// included, until the new worker finished activating. That hold is what made pair-link-qr's
// signed-in page load time out in CI (Node 22.14.0). Only a single-origin, single-browser setup
// (a self-hosted server whose dashboard and player run in one browser, and the browser tests) ever
// had both. Scoped to '/app', each has its own registration and neither touches the other.
if ('serviceWorker' in navigator) {
  const sw = navigator.serviceWorker;
  sw.register('/sw-admin.js', { scope: '/app' }).catch(() => {});
  // A browser that ran an older dashboard still has this worker holding the root scope: give the
  // root back (the player re-registers its own worker on its next load).
  if (typeof sw.getRegistrations === 'function') {
    sw.getRegistrations().then((regs) => {
      for (const reg of regs) {
        const w = reg.active || reg.waiting || reg.installing;
        let root = false, ours = false;
        try {
          root = new URL(reg.scope).pathname === '/';
          ours = !!w && new URL(w.scriptURL).pathname === '/sw-admin.js';
        } catch (e) { /* not a URL we can read: leave it */ }
        if (root && ours) reg.unregister().catch(() => {});
      }
    }).catch(() => {});
  }
}

// Mobile sidebar: open/close via hamburger, backdrop, nav tap, Escape
const sidebarEl = document.querySelector('.sidebar');
const backdropEl = document.getElementById('sidebarBackdrop');
const menuBtn = document.getElementById('mobileMenuBtn');

function setMobileNav(open) {
  if (!sidebarEl || !backdropEl) return;
  sidebarEl.classList.toggle('open', open);
  backdropEl.classList.toggle('open', open);
  menuBtn?.setAttribute('aria-expanded', open ? 'true' : 'false');
}

menuBtn?.addEventListener('click', () => {
  setMobileNav(!sidebarEl.classList.contains('open'));
});
backdropEl?.addEventListener('click', () => setMobileNav(false));
window.addEventListener('hashchange', () => setMobileNav(false));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sidebarEl?.classList.contains('open')) setMobileNav(false);
});

// Auto-reload on frontend update (no more hard refresh needed)
let knownHash = null;
export function updateVersionIndicator({ version, latest_version, update_available }) {
  // Published like window.__ST_BRAND_NAME, and for the same reason: things that need the running
  // version should not each fetch it. components/whats-new.js reads this to decide whether it has
  // anything to fetch at all, so a dashboard load on an unchanged build costs no extra request.
  try { if (version) window.__ST_VERSION = version; } catch (_) { /* non-fatal */ }
  const label = document.getElementById('versionLabel');
  const badge = document.getElementById('versionBadge');
  if (label) label.textContent = version ? 'v' + version : '-';
  if (badge) {
    badge.hidden = !update_available;
    // #1168: for a platform admin the badge opens the System page, where the update details and
    // the Update button are. Anyone else cannot open that page, so for them it stays a label
    // (an <a> without href is not a link).
    if (update_available && isPlatformAdmin(getCurrentUser())) {
      badge.setAttribute('href', '#/platform/system');
      badge.title = t('nav.update_badge_title', { version: latest_version || '' });
    } else {
      badge.removeAttribute('href');
      badge.removeAttribute('title');
    }
  }
}

// Show loading state while first poll resolves
const verLabel = document.getElementById('versionLabel');
if (verLabel) verLabel.textContent = t('common.checking');

async function checkVersion() {
  try {
    const res = await fetch('/api/version');
    const data = await res.json();
    if (knownHash === null) { knownHash = data.hash; }
    else if (data.hash !== knownHash) {
      knownHash = data.hash;
      const toast = document.getElementById('toastContainer');
      if (toast) {
        const notice = document.createElement('div');
        notice.className = 'toast info';
        const span = document.createElement('span');
        span.textContent = t('app.updated') + ' ';
        const link = document.createElement('a');
        link.textContent = t('app.reload_now');
        link.href = '#';
        link.style.cssText = 'color:var(--accent);text-decoration:underline;font-weight:600';
        // The dashboard CSP is `script-src 'self'` (no 'unsafe-inline'), which blocks
        // `javascript:` URIs — so the old `href="javascript:location.reload()"` link was dead
        // (click did nothing, only a CSP console warning). Use a real click listener, which
        // runs as first-party script and is CSP-clean.
        link.addEventListener('click', (e) => { e.preventDefault(); location.reload(); });
        span.appendChild(link);
        notice.appendChild(span);
        toast.appendChild(notice);
      }
    }
    updateVersionIndicator(data);
  } catch {}
}
checkVersion(); // Fire first poll immediately
setInterval(checkVersion, 15000);

// Session timeout warning - check JWT expiry every minute
if (isAuthenticated()) {
  setInterval(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    try {
      const payload = JSON.parse(atob(token.split('.')[1]));
      const expiresIn = (payload.exp * 1000) - Date.now();
      const minutesLeft = Math.floor(expiresIn / 60000);
      if (minutesLeft <= 0) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.hash = '#/login';
        window.location.reload();
      } else if (minutesLeft <= 30 && minutesLeft % 10 === 0) {
        // Warn at 30, 20, 10 minutes
        const toast = document.getElementById('toastContainer');
        if (toast && !toast.querySelector('.session-warn')) {
          const warn = document.createElement('div');
          warn.className = 'toast info session-warn';
          warn.innerHTML = `<span>${esc(tn('app.session_expires', minutesLeft))} <a href="#/login" style="color:var(--accent);text-decoration:underline">${esc(t('app.relogin'))}</a></span>`;
          warn.querySelector('a').addEventListener('click', () => { localStorage.removeItem('token'); localStorage.removeItem('user'); });
          toast.appendChild(warn);
          setTimeout(() => warn.remove(), 10000);
        }
      }
    } catch {}
  }, 60000);
}
window.addEventListener('hashchange', route);
// 3.0 content freshness: "Stale" / "Mentions a past date" chips on screen, playlist and content cards.
installFreshnessChips(app);
// 3.0 accessibility: badges on content items, playlists and slide decks with errors or warnings.
installA11yBadges(app);
// Previews behind a login proxy (forward auth in front of the host): fill in what a frame could not load.
installFrameAssetBridge();
// 3.0: Simple and Advanced render #/ differently, so a view switch re-routes the current page.
window.addEventListener('st:ui-mode', () => { if (isAuthenticated()) route(); });
enableHelpTips();
route();
installBrowserKey();   // only does something where a signer asks for it

// Close-modal buttons (replaces inline onclick handlers — required for CSP).
document.addEventListener('click', (e) => {
  const closer = e.target.closest('[data-close-modal]');
  if (!closer) return;
  const id = closer.dataset.closeModal;
  const modal = document.getElementById(id);
  if (modal) modal.style.display = 'none';
});
