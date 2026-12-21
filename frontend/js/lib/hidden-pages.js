/*
 * #1069: pages the operator hid on this instance (ST_HIDE_MIXER, ST_HIDE_WALLS, ST_HIDE_QUEUE,
 * ST_HIDE_CURBSIDE, ST_HIDE_KIOSK, ST_HIDE_QR_CODES). The server lists them in /me as
 * `hidden_pages`, by nav id (data-view in index.html); server/lib/hidden-pages.js is the other half.
 *
 * nav-prime.js repeats the mixer check in ES5 before first paint. Keep the two in step.
 */

// nav id -> does this hash belong to that page? The ids are the ones server/lib/page-access.js
// CORE_PAGES lets a member group hide (a superset of the ST_HIDE_* pages); test/page-access.test.js
// keeps the two lists equal. Personal pages (password, privacy, delete account) are never here.
import { scopeRefusesAddress, isScopeLimited } from './scope-limits.js';

const under = (base) => (h) => h === base || h.startsWith(base + '/') || h.startsWith(base + '?');
const ROUTES = {
  dashboard: (h) => h === '' || h === '#' || h === '#/' || under('#/screens')(h) || h.startsWith('#/device/') || under('#/add-screen')(h),
  mixer: (h) => h === '#/mixer' || h.startsWith('#/mixer/'),
  walls: (h) => h === '#/walls' || h.startsWith('#/wall/'),
  'site-caches': under('#/site-caches'),
  content: under('#/content'),
  playlists: under('#/playlists'),
  corporate: under('#/corporate'),
  layouts: (h) => under('#/layouts')(h) || h.startsWith('#/layout/'),
  schedule: under('#/schedule'),
  reviews: under('#/reviews'),
  requests: under('#/requests'),
  templates: under('#/templates'),
  slides: (h) => under('#/slides')(h) || under('#/signs')(h),
  'qr-codes': (h) => h === '#/qr-codes',
  queue: (h) => h === '#/queue',
  curbside: (h) => h === '#/curbside',
  social: under('#/social'),
  widgets: under('#/widgets'),
  kiosk: (h) => h === '#/kiosk' || h.startsWith('#/kiosk/'),
  designer: under('#/designer'),
  triggers: under('#/triggers'),
  alerts: under('#/alerts'),
  'emergency-feeds': under('#/emergency-feeds'),
  automation: under('#/automation'),
  'data-sources': under('#/data-sources'),
  reports: under('#/reports'),
  audience: under('#/audience'),
  experiments: under('#/experiments'),
  freshness: under('#/freshness'),
  energy: under('#/energy'),
  'os-updates': under('#/os-updates'),
  accessibility: under('#/accessibility'),
  activity: under('#/activity'),
  members: (h) => under('#/members')(h) || (h.startsWith('#/workspace/') && h.includes('/members')),
  settings: under('#/settings'),
};
export const HIDEABLE_PAGES = Object.keys(ROUTES);

/*
 * QA pass 3 (journey-2): Settings is also where a person changes their OWN password, two-factor,
 * passkeys, signed-in devices and language. A group that hides Settings hides the workspace part
 * only: the page still opens, with just the personal sections (views/settings.js account-only
 * mode), and its sidebar entry stays. Without this a member of the "Content editor" preset had no
 * way to change their password or language at all.
 */
const ACCOUNT_PART_STAYS = new Set(['settings']);

/** True when Settings opens with the personal sections only (a member group hides the rest). */
export function settingsAccountOnly(user) {
  return isPageHidden(user, 'settings');
}

// Where a person lands when their home (the Screens page) is hidden: the first of these they can see.
const FALLBACK_HOMES = [
  ['content', '#/content'], ['playlists', '#/playlists'], ['slides', '#/slides'], ['schedule', '#/schedule'],
  ['layouts', '#/layouts'], ['templates', '#/templates'], ['widgets', '#/widgets'], ['reports', '#/reports'],
];

/*
 * The Simple view (views/simple-home.js, and the whole Manager app) has its own task routes. Each
 * counts as the page that owns that work, so a member group hides it in Simple view too. Help and
 * Passkey are personal and never hidden. In Simple view #/ is the Simple home and is never hidden:
 * hiding Screens takes the screen list and Share off it instead (simple-home.js).
 */
const SIMPLE_TASKS = [
  ['#/simple/change', 'playlists'],
  ['#/simple/upload', 'content'],
  ['#/simple/import', 'content'],
  ['#/simple/sign', 'slides'],
  ['#/simple/ai-setup', 'slides'],
  ['#/simple/brand', 'slides'],
  ['#/simple/news', 'widgets'],
  ['#/simple/requests', 'requests'],
  ['#/simple/team', 'members'],
  ['#/simple/share', 'dashboard'],
];

/** The page a Simple view task route belongs to, or null (home, help, passkey, not a task). */
export function simpleTaskPage(hash) {
  const h = String(hash || '');
  for (const [base, page] of SIMPLE_TASKS) {
    if (h === base || h.startsWith(base + '/') || h.startsWith(base + '?')) return page;
  }
  return null;
}

/**
 * The hidden page an address opens, in either view: a Simple task by its owner page, otherwise the
 * page from ROUTES. With `simple`, the home (#/) is never hidden.
 */
export function hiddenPageForAddress(user, hash, { simple = false } = {}) {
  // #1192: what a person limited to some folders and playlists is always refused (lib/scope-limits.js).
  if (scopeRefusesAddress(user, hash)) return 'scope';
  const task = simpleTaskPage(hash);
  if (task) return isPageHidden(user, task) ? task : null;
  const h = String(hash || '');
  if (simple && (h === '' || h === '#' || h === '#/')) return null;
  return hiddenPageForHash(user, h);
}

/*
 * Take links to hidden pages out of a Simple view page (tiles, menu entries, buttons). A screen card
 * stays, without its link; an "import" offer goes with its sentence. Safe to call again after more
 * links were added.
 */
export function pruneHiddenLinks(root, user) {
  if (!root || !user) return;
  const hasHidden = Array.isArray(user.hidden_pages) && user.hidden_pages.length;
  if (!hasHidden && !isScopeLimited(user)) return;
  root.querySelectorAll('a[href^="#/"]').forEach((a) => {
    if (!hiddenPageForAddress(user, a.getAttribute('href'), { simple: true })) return;
    if (a.classList.contains('simple-screen')) { a.removeAttribute('href'); a.removeAttribute('title'); return; }
    (a.closest('.simple-import-offer') || a).remove();
  });
}

/** The address to send someone to instead of a hidden page: home, or the first page they can see. */
export function homeHashFor(user, { simple = false } = {}) {
  if (simple || !isPageHidden(user, 'dashboard')) return '#/';
  for (const [page, hash] of FALLBACK_HOMES) if (!isPageHidden(user, page)) return hash;
  return '#/help';
}

export function isPageHidden(user, page) {
  return !!user && Array.isArray(user.hidden_pages) && user.hidden_pages.includes(page);
}

/** The same, for the signed-in account as cached by app.js (localStorage 'user'). Never throws. */
export function isPageHiddenNow(page) {
  try { return isPageHidden(JSON.parse(localStorage.getItem('user') || 'null'), page); } catch { return false; }
}

/*
 * Widget types that belong to a hidden page: their editors read that page's API, which answers 404.
 * Widgets that already exist keep playing; only creating a new one is not offered.
 */
const WIDGET_TYPE_PAGE = { queue: 'queue', curbside: 'curbside' };
export function widgetTypeHiddenNow(type) {
  return !!WIDGET_TYPE_PAGE[type] && isPageHiddenNow(WIDGET_TYPE_PAGE[type]);
}

/** The hidden page this hash would open, or null. */
export function hiddenPageForHash(user, hash) {
  if (scopeRefusesAddress(user, hash)) return 'scope';   // #1192 (lib/scope-limits.js)
  if (!user || !Array.isArray(user.hidden_pages)) return null;
  for (const page of user.hidden_pages) {
    if (ACCOUNT_PART_STAYS.has(page)) continue;
    if (ROUTES[page] && ROUTES[page](String(hash || ''))) return page;
  }
  return null;
}

/*
 * #1153 view-only areas: /me lists `readonly_pages`, the core pages a member group lets this person
 * look at but not change (hidden wins over view only, so a page in both is just hidden). The server
 * is the boundary: a write to such a page's API answers 403 with code area_read_only. The dashboard
 * only says so (components/readonly-banner.js); it does not take edit buttons away.
 */
export function isPageReadonly(user, page) {
  return !!user && Array.isArray(user.readonly_pages) && user.readonly_pages.includes(page) && !isPageHidden(user, page);
}

/** The same, for the signed-in account as cached by app.js (localStorage 'user'). Never throws. */
export function isPageReadonlyNow(page) {
  try { return isPageReadonly(JSON.parse(localStorage.getItem('user') || 'null'), page); } catch { return false; }
}

/**
 * The view-only page an address opens, in either view, or null. A Simple task counts as its owner
 * page; the Simple home (#/ in Simple view) mixes several pages and is never marked.
 */
export function readonlyPageForAddress(user, hash, { simple = false } = {}) {
  if (!user || !Array.isArray(user.readonly_pages) || !user.readonly_pages.length) return null;
  const task = simpleTaskPage(hash);
  if (task) return isPageReadonly(user, task) ? task : null;
  const h = String(hash || '');
  if (simple && (h === '' || h === '#' || h === '#/')) return null;
  for (const page of user.readonly_pages) {
    if (ROUTES[page] && ROUTES[page](h) && isPageReadonly(user, page)) return page;
  }
  return null;
}

/** Broadcast (the vision mixer) is offered on self-hosted instances only, and not when it is hidden. */
export function mixerAvailable(user) {
  return !!user && user.self_hosted === true && !isPageHidden(user, 'mixer');
}

/** Hide (or show again) the sidebar entries of the hidden pages. Safe to call on every /me. */
export function syncHiddenNav(user, root = document) {
  for (const page of Object.keys(ROUTES)) {
    const hidden = isPageHidden(user, page) && !ACCOUNT_PART_STAYS.has(page);
    root.querySelectorAll(`.nav-link[data-view="${page}"]`).forEach((link) => {
      const li = link.closest('li');
      if (!li) return;
      // Inline display, not a class: nav-groups.js counts a group's shown links by it. Only undo
      // what this function did, never a hide that came from somewhere else.
      if (hidden) { li.style.display = 'none'; li.dataset.hiddenPage = '1'; }
      else if (li.dataset.hiddenPage) { delete li.dataset.hiddenPage; li.style.display = ''; }
    });
  }
}
