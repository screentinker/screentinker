'use strict';
/*
 * Member groups that hide dashboard pages (#1153, first part; docs/member-groups.md).
 *
 * A workspace admin makes a GROUP: a name, its members (or everyone in the workspace), and the pages
 * it hides. A person's hidden pages in a workspace are the UNION over every group that applies to
 * them there, plus the pages the instance hides for everyone (ST_HIDE_*, lib/hidden-pages.js).
 *
 * PAGE IDS
 *   - Core pages: the dashboard's own nav ids (data-view in frontend/index.html), the same ids
 *     ST_HIDE_* uses. CORE_PAGES below lists the ones a group may hide; the client's route table
 *     (frontend/js/lib/hidden-pages.js ROUTES) must list the same ids (test/page-access.test.js).
 *   - Plugin pages: "plugin:<pluginId>/<pageId>", or "plugin:<pluginId>/*" for every page of that
 *     plugin. ⚠️ A plugin page id is validated by its SHAPE only, never against the plugins loaded
 *     now: a group can name a page of a plugin that is not installed yet (or is off, or failed to
 *     load), and the rule applies the moment it appears.
 *   - Plugin pages a group does not name follow the group's plugin_pages_default: 'show' (the
 *     default) or 'hide'. With 'hide', plugin_pages_shown lists the exceptions. So a group can say
 *     "hide every plugin page, including ones installed later, except these".
 *
 * WHAT HIDING DOES
 *   - The sidebar entry goes and the page's address opens the member's home instead (dashboard).
 *   - A hidden plugin page is left out of GET /api/plugin-pages, which the sidebar and the
 *     #/plugins/<id>/<page> route both read.
 *   - The APIs that belong to one page and nothing else (CORE_PAGES[id].api) answer 404 to the member,
 *     exactly like a path that does not exist. An API another page also uses is NOT gated: hiding a
 *     page must never break a page the member can still see. So hiding is a declutter and a guard
 *     rail, not a permission boundary for shared data; edit rights per area are VIEW ONLY below.
 *   - An API token follows the person who minted it, evaluated at request time for the token's
 *     bound workspace: a page hidden for them answers 404 to their tokens too, and a group change
 *     applies to tokens minted before it at once. Screens are never affected.
 *
 * VIEW ONLY (#1153 step 3): a group can also make a core page view only (readonly_pages). The member
 * still sees the page, but every write to the mounts its area owns (CORE_PAGES[id].write,
 * WRITE_BY_SEGMENT) answers 403 { code: 'area_read_only', area }, and the dashboard socket refuses
 * the screen-changing events for the 'dashboard' area (ws/dashboardSocket.js). A HIDDEN core page
 * refuses writes the same way (403 area_read_only on the mounts its area owns): most areas have no
 * api of their own to 404, so without this hiding a page would leave its writes open. In the UI
 * hidden wins (the page redirects, no banner). Some POSTs only read (READ_POSTS) and stay allowed.
 * An admin keeps full access to LOCKED_FOR_ADMINS; platform staff are never affected. An API token's
 * writes follow the view-only areas of the person who minted it (as above).
 * Plugin pages can only be shown or hidden.
 *
 * NO LOCKOUT: a workspace admin always keeps LOCKED_FOR_ADMINS (Members and Settings), so the person
 * who can change the groups can always reach them. Platform staff are never affected.
 */

/*
 * api:   mounts whose whole API belongs to this page and nothing else (hiding answers 404 there).
 * write: mounts whose WRITES (anything but GET, HEAD, OPTIONS) belong to this area: a person whose
 *        group makes the area view only gets 403 area_read_only on them (writeGate below). Every
 *        tenant mount in config/api-surface.js is owned by exactly one area, split by path segment
 *        (WRITE_BY_SEGMENT), or listed in WRITE_UNGATED with the reason (test/page-access.test.js).
 */
const CORE_PAGES = Object.freeze({
  // the Screens home (#/, #/screens, #/device/...): screens, their groups, what plays on them and
  // their per-screen settings.
  dashboard: {
    api: [],
    write: ['/api/devices', '/api/my-screens', '/api/groups', '/api/assignments', '/api/pip', '/api/display-power-schedules',
      '/api/device-endpoints', '/api/device-wifi', '/api/device-led', '/api/provision', '/api/screen-verification',
      '/api/screen-share', '/api/enrollment-keys'],
  },
  walls: { api: [], write: ['/api/walls'] },           // /api/walls is also read by Schedule and the layout editor
  'site-caches': { api: ['/api/site-caches'], write: ['/api/site-caches'] },
  mixer: { api: ['/api/mixer', '/api/stream-out'], write: ['/api/mixer', '/api/stream-out'] },
  content: {
    api: [],
    write: ['/api/content', '/api/folders', '/api/canva', '/api/m365', '/api/stock', '/api/onvif', '/api/migrate'],
  },
  playlists: { api: [], write: ['/api/playlists'] },
  corporate: { api: [], write: ['/api/corporate'] },
  layouts: { api: [], write: ['/api/layouts'] },
  schedule: { api: [], write: ['/api/schedules'] },
  reviews: { api: [], write: ['/api/approvals'] },
  requests: { api: [], write: ['/api/content-requests'] },   // the home page also counts open requests
  templates: { api: [], write: ['/api/templates'] },
  slides: { api: [], write: ['/api/slide-decks', '/api/fonts', '/api/signs', '/api/brand-kit'] },
  'qr-codes': { api: [], write: ['/api/qr-links'] },          // /api/qr-links is also used by the slide editor
  queue: { api: ['/api/queues'], write: ['/api/queues'] },
  curbside: { api: ['/api/curbside'], write: ['/api/curbside'] },
  social: { api: [], write: ['/api/social'] },
  widgets: { api: [], write: ['/api/widgets', '/api/transitions/custom', '/api/bi-connections', '/api/rooms'] },
  kiosk: { api: [], write: ['/api/kiosk'] },
  designer: { api: [], write: [] },                    // saves through widgets and content
  triggers: { api: [], write: ['/api/triggers'] },     // /api/triggers is also read by Automation
  alerts: { api: ['/api/alert-channels'], write: ['/api/alert-channels'] },
  'emergency-feeds': { api: ['/api/cap-feeds'], write: ['/api/cap-feeds'] },
  automation: { api: ['/api/automation'], write: ['/api/automation'] },
  'data-sources': { api: [], write: ['/api/data-sources'] },
  reports: { api: [], write: ['/api/reports'] },
  audience: { api: ['/api/audience'], write: ['/api/audience'] },
  experiments: { api: ['/api/experiments'], write: ['/api/experiments'] },
  freshness: { api: [], write: ['/api/freshness'] },   // the home page shows freshness chips
  energy: { api: [], write: ['/api/energy'] },         // the home page shows the energy glance
  'os-updates': { api: ['/api/os-updates'], write: ['/api/os-updates'] },
  accessibility: { api: [], write: ['/api/accessibility'] },   // the sign maker and the badges use it
  activity: { api: [], write: ['/api/activity'] },
  members: { api: [], write: [] },                     // member admin is /api/workspaces (not a tenant mount)
  settings: { api: [], write: ['/api/white-label', '/api/storage-profiles', '/api/trust', '/api/org-import', '/api/tokens'] },
});

/*
 * Mounts whose writes are split between areas by the first path segment (/:type/...). The segment is
 * percent-decoded and lower-cased before the lookup. A segment that is not listed is NOT gated: on
 * /api/revisions and /api/library-folders the route itself answers 400 or 404 for it, and on
 * /api/ai/private the unlisted segments (settings, test, allow-host, policy: admin only; starter:
 * returns proposals and saves nothing) are deliberately left open.
 * On /api/ai and /api/ai/hosted the unlisted ones answer with a design and save nothing, or are for
 * admins (settings, checkout).
 */
const WRITE_BY_SEGMENT = Object.freeze({
  // Version history: restore, publish draft and discard draft for each resource type.
  '/api/revisions': Object.freeze({ content: 'content', playlist: 'playlists', layout: 'layouts', slide_deck: 'slides', widget: 'widgets' }),
  // #796 library folders: one folder tree per library.
  '/api/library-folders': Object.freeze({ widget: 'widgets', playlist: 'playlists', schedule: 'schedule', slide_deck: 'slides' }),
  // Private AI: translations of signs belong to Slides (approve and delete push to screens), a
  // screen's language belongs to the Screens home.
  '/api/ai/private': Object.freeze({ translate: 'slides', translations: 'slides', screens: 'dashboard' }),
  // The AI tools that save a picture to the content library: the same write as an upload. The other
  // AI tools answer with a design that is saved through the area that owns it, and stay open.
  '/api/ai': Object.freeze({ 'generate-background': 'content', 'generate-layered': 'content' }),
  '/api/ai/hosted': Object.freeze({ generate: 'content' }),
});

/*
 * POSTs on gated mounts that only read (live view, previews, checks). They stay allowed for a
 * view-only member, exactly as for a plain viewer. Tested against the path below the mount; every
 * pattern is anchored at both ends.
 */
const READ_POSTS = Object.freeze({
  '/api/devices': Object.freeze([/^\/[^/]+\/live\/webrtc\/?$/]),
  '/api/content': Object.freeze([/^\/[^/]+\/bundle-preview\/?$/]),
  '/api/widgets': Object.freeze([/^\/(preview|preview-session|cloud-doc\/check)\/?$/]),
  '/api/playlists': Object.freeze([/^\/smart-preview\/?$/]),
  '/api/slide-decks': Object.freeze([/^\/[^/]+\/preview-session\/?$/]),
  '/api/accessibility': Object.freeze([/^\/check\/sign\/?$/]),
});

/* Tenant mounts no area owns the writes of, and why. View only never blocks these. */
const WRITE_UNGATED = Object.freeze({
  '/api/member-groups': 'the groups themselves: workspace admins only, and an admin always keeps Members',
  '/api/teams': 'disabled: every method answers 503',
  '/api/news-feeds': 'its POSTs are previews (find feeds, preview items) that change nothing',
  '/api/plugin-submissions': 'plugins: plugin pages are not covered by view only yet',
  '/api/plugin-pages': 'read only: it only lists the plugin pages a person may see',
  '/api/zapier': 'an integration surface whose actions change several areas: routes/zapier.js access() refuses each write for the area it changes (data: data-sources, emergency and playlist: dashboard, trigger: triggers, subscriptions: automation)',
});
const LOCKED_FOR_ADMINS = Object.freeze(['members', 'settings']);
const PLUGIN_ID = /^plugin:([a-z][a-z0-9-]{1,63})\/(\*|[a-z][a-z0-9-]{0,63})$/;
const MAX_PAGES = 200;
const NAME_MAX = 80;
const DESC_MAX = 300;

function isCorePage(id) { return Object.prototype.hasOwnProperty.call(CORE_PAGES, id); }
function isPluginPageId(id) { return typeof id === 'string' && PLUGIN_ID.test(id); }
function validPageId(id) { return typeof id === 'string' && (isCorePage(id) || isPluginPageId(id)); }
function pluginKey(pluginId, pageId) { return `plugin:${pluginId}/${pageId}`; }

function parseList(text) {
  try { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? v.filter(validPageId) : []; } catch { return []; }
}
function parseCoreList(text) { return parseList(text).filter(isCorePage); }

/**
 * Validates a group's page settings from a request. Returns { value } or { error }.
 * Duplicates are dropped; unknown core ids and malformed plugin ids are an error, so a typo is
 * caught when it is saved rather than silently hiding nothing.
 */
function cleanPages(body) {
  const out = {};
  for (const key of ['hidden_pages', 'plugin_pages_shown', 'readonly_pages']) {
    if (body[key] === undefined) continue;
    if (!Array.isArray(body[key])) return { error: `${key} must be a list of page ids` };
    const bad = body[key].find((p) => !validPageId(p));
    if (bad !== undefined) return { error: `${key}: unknown page id ${JSON.stringify(String(bad).slice(0, 80))}` };
    if (key === 'plugin_pages_shown' && body[key].some((p) => !isPluginPageId(p))) {
      return { error: 'plugin_pages_shown takes plugin page ids only' };
    }
    if (key === 'readonly_pages' && body[key].some((p) => !isCorePage(p))) {
      return { error: 'readonly_pages takes dashboard page ids only: a plugin page can be shown or hidden, not made view only' };
    }
    const uniq = [...new Set(body[key])];
    if (uniq.length > MAX_PAGES) return { error: `${key}: at most ${MAX_PAGES} pages` };
    out[key] = uniq;
  }
  if (body.plugin_pages_default !== undefined) {
    if (!['show', 'hide'].includes(body.plugin_pages_default)) return { error: "plugin_pages_default must be 'show' or 'hide'" };
    out.plugin_pages_default = body.plugin_pages_default;
  }
  return { value: out };
}

/** The groups that apply to this person in this workspace (everyone-groups and their own). */
function groupsFor(db, workspaceId, userId) {
  if (!workspaceId || !userId) return [];
  try {
    return db.prepare(`
      SELECT g.* FROM member_groups g
      WHERE g.workspace_id = ? AND (g.everyone = 1
        OR EXISTS (SELECT 1 FROM member_group_members m WHERE m.group_id = g.id AND m.user_id = ?))
      ORDER BY g.created_at, g.id`).all(workspaceId, userId);
  } catch { return []; }   // a bare test fixture without the tables
}

/**
 * The person's access in a workspace: { core: Set of hidden core ids, readonly: Set of view-only core
 * ids (never one that is also hidden), pluginHidden(pluginId, pageId) }.
 * `exempt` (platform staff) hides nothing. `isAdmin` keeps LOCKED_FOR_ADMINS visible.
 */
function accessFor(db, { workspaceId, userId, isAdmin = false, exempt = false }) {
  const groups = exempt ? [] : groupsFor(db, workspaceId, userId).map((g) => ({
    hidden: new Set(parseList(g.hidden_pages)),
    shown: new Set(parseList(g.plugin_pages_shown)),
    hideNewPlugins: g.plugin_pages_default === 'hide',
    readonly: parseCoreList(g.readonly_pages),
  }));
  const core = new Set();
  for (const g of groups) for (const p of g.hidden) if (isCorePage(p)) core.add(p);
  if (isAdmin) for (const p of LOCKED_FOR_ADMINS) core.delete(p);
  // View only: the union over the groups, minus what is hidden (hidden wins), minus what an admin
  // always keeps. An admin keeps full access to LOCKED_FOR_ADMINS, so it is never view only for them.
  const readonly = new Set();
  for (const g of groups) for (const p of g.readonly) if (!core.has(p)) readonly.add(p);
  if (isAdmin) for (const p of LOCKED_FOR_ADMINS) readonly.delete(p);
  function pluginHidden(pluginId, pageId) {
    const exact = pluginKey(pluginId, pageId);
    const all = pluginKey(pluginId, '*');
    // Hidden when ANY group hides it: by name, by the plugin's wildcard, or by its default.
    return groups.some((g) => {
      if (g.hidden.has(exact) || g.hidden.has(all)) return true;
      return g.hideNewPlugins && !g.shown.has(exact) && !g.shown.has(all);
    });
  }
  return { core, readonly, pluginHidden, groups: groups.length };
}

/** The same, from an Express request after resolveTenancy. */
function accessForReq(db, req) {
  const { canAdmin } = require('./permissions');
  return accessFor(db, {
    workspaceId: req.workspaceId,
    userId: req.user && req.user.id,
    isAdmin: !!canAdmin(req),
    exempt: !!req.isPlatformStaff,
  });
}

/** Core page ids that own an API mount path: path -> [page ids]. */
const PAGES_BY_API = (() => {
  const m = new Map();
  for (const [id, def] of Object.entries(CORE_PAGES)) for (const p of def.api) m.set(p, [...(m.get(p) || []), id]);
  return m;
})();

/*
 * The gate server.js puts on an API mount right after resolveTenancy, or null when no page owns the
 * mount. A person who has the page hidden gets the same 404 an unknown /api/ path gets. An API token
 * gets the same answer as the person who minted it (req.user is its owner, req.workspaceId its bound
 * workspace), worked out on every request, so a group change applies to existing tokens at once.
 */
/*
 * Reads below a gated mount that another page needs, so they stay open (GET and HEAD only) when the
 * owning page is hidden. QA pass 7 (fresh7-3): the Screens page's "Emergency alert live" banner reads
 * GET /api/automation/emergency; a member group that hid Automation got its 404 and no banner, on
 * screens that were showing an evacuation alert. Raising and ending stay gated (they are POSTs).
 * Tested against the path below the mount; every pattern is anchored at both ends.
 */
const HIDDEN_READ_OPEN = Object.freeze({
  '/api/automation': Object.freeze([/^\/emergency\/?$/]),
});
const isOpenRead = (mountPath, req) => (req.method === 'GET' || req.method === 'HEAD')
  && !!HIDDEN_READ_OPEN[mountPath] && HIDDEN_READ_OPEN[mountPath].some((re) => re.test(String(req.path || '')));

function mountGate(mountPath) {
  const pages = PAGES_BY_API.get(mountPath);
  if (!pages) return null;
  return (req, res, next) => {
    if (!req.user || !req.workspaceId) return next();
    if (isOpenRead(mountPath, req)) return next();
    let access;
    try { access = accessForReq(require('../db/database').db, req); } catch { return next(); }
    if (pages.some((p) => access.core.has(p))) return res.status(404).json({ error: 'Not found' });
    next();
  };
}

/* Area that owns a mount's writes: path -> page id. */
const AREA_BY_WRITE = (() => {
  const m = new Map();
  for (const [id, def] of Object.entries(CORE_PAGES)) for (const p of def.write) m.set(p, id);
  return m;
})();
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/*
 * The area a write to subPath (the path below the mount) belongs to, or null. On a WRITE_BY_SEGMENT
 * mount the first segment is percent-decoded and lower-cased first (Express decodes req.params, so
 * /%63ontent must count as /content). A segment that cannot be decoded answers ANY_AREA, which
 * writeGate treats as blocked when any area of the mount is (fail closed).
 */
const ANY_AREA = '*';
function writeAreaFor(mountPath, subPath) {
  if (AREA_BY_WRITE.has(mountPath)) return AREA_BY_WRITE.get(mountPath);
  const seg = WRITE_BY_SEGMENT[mountPath];
  if (!seg) return null;
  const raw = String(subPath || '').split('/').filter(Boolean)[0] || '';
  let first;
  try { first = decodeURIComponent(raw).toLowerCase(); } catch { first = null; }
  if (first === null) return ANY_AREA;
  return Object.prototype.hasOwnProperty.call(seg, first) ? seg[first] : null;
}

/*
 * Whether writes to `area` are refused for this access: view only, or hidden (a hidden page must not
 * stay writable through its API; most areas have no api of their own to answer 404).
 */
function writeBlocked(access, area) {
  return !!access && (access.readonly.has(area) || access.core.has(area));
}

/*
 * QA pass 8 fresh8-3: on /api/approvals, submitting an item for review, withdrawing a submission and
 * publishing an approved one are writes to the ITEM's area (Playlists, Content, Slides, ...), not to
 * Reviews. A member group that hides Reviews (a cafeteria editor who only needs Content and
 * Playlists) could otherwise never get anything published in a workspace that requires approval.
 * Approve, request changes and the settings stay Reviews. An unknown type or submission stays
 * Reviews too (the route answers 400 / 404 for it).
 */
const APPROVAL_TYPE_AREA = WRITE_BY_SEGMENT['/api/revisions'];
function approvalsWriteArea(db, req) {
  const p = String(req.path || '');
  let type = null;
  if (req.method === 'POST' && /^\/submit\/?$/.test(p)) {
    type = req.body && typeof req.body.resource_type === 'string' ? req.body.resource_type : null;
  } else {
    const m = req.method === 'POST' && /^\/([^/]+)\/(withdraw|publish)\/?$/.exec(p);
    if (m) {
      try {
        const row = db.prepare('SELECT resource_type FROM submissions WHERE id = ?').get(decodeURIComponent(m[1]));
        type = row ? row.resource_type : null;
      } catch { type = null; }
    }
  }
  return type && Object.prototype.hasOwnProperty.call(APPROVAL_TYPE_AREA, type) ? APPROVAL_TYPE_AREA[type] : 'reviews';
}

/* Whether a POST to subPath on this mount is one of the read-only POSTs (READ_POSTS). */
function isReadPost(mountPath, method, subPath) {
  if (method !== 'POST') return false;
  const list = READ_POSTS[mountPath];
  return !!list && list.some((re) => re.test(String(subPath || '')));
}

const READ_ONLY_ERROR = 'This area is view-only for you.';
function readOnlyBody(area) { return { error: READ_ONLY_ERROR, code: 'area_read_only', area }; }

/*
 * The view-only gate server.js puts on a mount right after resolveTenancy (and the page gate), or
 * null when no area owns the mount's writes. A write (any method but GET, HEAD, OPTIONS) by a person
 * whose groups make the owning area view only answers 403 area_read_only. An API token's write is
 * judged for the person who minted it, in the token's bound workspace, at request time. Not
 * affected: platform staff, and people whose role cannot write anyway (a viewer gets the route's own
 * refusal, unchanged).
 */
function writeGate(mountPath, { db: dbOverride } = {}) {
  if (!AREA_BY_WRITE.has(mountPath) && !WRITE_BY_SEGMENT[mountPath]) return null;
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    if (isReadPost(mountPath, req.method, req.path)) return next();
    if (!req.user || req.isPlatformStaff) return next();
    let area = writeAreaFor(mountPath, req.path);
    if (area === 'reviews' && mountPath === '/api/approvals') {
      try { area = approvalsWriteArea(dbOverride || require('../db/database').db, req); } catch { /* stays reviews */ }
    }
    if (!area) return next();
    // A by-id route acts on the item's OWN workspace (lib/tenancy resourceAccess), which can differ
    // from the X-Workspace-Id one checked here. Record the area so resourceAccess applies the
    // view-only rules of the item's workspace too (resourceWriteBlocked below).
    req.pageWriteArea = { mountPath, area };
    if (!req.workspaceId) return next();
    let access;
    try {
      const { canWrite } = require('./permissions');
      if (!canWrite(req)) return next();
      access = accessForReq(dbOverride || require('../db/database').db, req);
    } catch { return next(); }
    if (area === ANY_AREA) {
      const blocked = Object.values(WRITE_BY_SEGMENT[mountPath] || {}).find((a) => writeBlocked(access, a));
      if (blocked) return res.status(403).json(readOnlyBody(blocked));
      return next();
    }
    if (writeBlocked(access, area)) return res.status(403).json(readOnlyBody(area));
    next();
  };
}

/*
 * The same question for a dashboard socket, which never passes resolveTenancy: is `area` view only
 * for this user in this workspace? `ctx` is lib/tenancy accessContext's answer for them there.
 * Platform staff are exempt, a viewer is left to the socket's own write-tier refusal.
 */
function areaReadOnlyFor(db, { userId, role, workspaceId, ctx, area }) {
  if (!userId || !workspaceId || !ctx) return false;
  const { isPlatformStaff } = require('../middleware/auth');
  if (isPlatformStaff(role)) return false;
  if (!ctx.actingAs && ctx.workspaceRole !== 'workspace_editor' && ctx.workspaceRole !== 'workspace_admin') return false;
  const isAdmin = !!ctx.actingAs || ctx.workspaceRole === 'workspace_admin';
  try { return writeBlocked(accessFor(db, { workspaceId, userId, isAdmin }), area); } catch { return false; }
}

/*
 * For lib/tenancy resourceAccess: is this write (recorded by writeGate in req.pageWriteArea) refused
 * by the view-only or hidden areas of `workspace`, the workspace of the item the route acts on?
 * `ctx` is accessContext's answer for the person there. The workspace in the header is already
 * checked by writeGate, so only another workspace is looked at here.
 */
function resourceWriteBlocked(db, req, workspace, ctx) {
  const w = req && req.pageWriteArea;
  if (!w || !workspace || !ctx || workspace.id === req.workspaceId) return false;
  const areas = w.area === ANY_AREA ? [...new Set(Object.values(WRITE_BY_SEGMENT[w.mountPath] || {}))] : [w.area];
  return areas.some((area) => areaReadOnlyFor(db, { userId: req.user && req.user.id, role: req.user && req.user.role, workspaceId: workspace.id, ctx, area }));
}

function groupView(row, members) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    everyone: !!row.everyone,
    hidden_pages: parseList(row.hidden_pages),
    plugin_pages_default: row.plugin_pages_default === 'hide' ? 'hide' : 'show',
    plugin_pages_shown: parseList(row.plugin_pages_shown),
    readonly_pages: parseCoreList(row.readonly_pages),
    members: members || [],
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

module.exports = {
  CORE_PAGES, LOCKED_FOR_ADMINS, MAX_PAGES, NAME_MAX, DESC_MAX, WRITE_UNGATED, WRITE_BY_SEGMENT, READ_POSTS, READ_ONLY_ERROR, HIDDEN_READ_OPEN,
  isCorePage, isPluginPageId, validPageId, pluginKey, cleanPages, groupsFor, accessFor, accessForReq,
  mountGate, writeGate, writeAreaFor, approvalsWriteArea, writeBlocked, isReadPost, readOnlyBody, areaReadOnlyFor, resourceWriteBlocked, groupView, parseList, parseCoreList,
};
