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
 *     rail, not a permission boundary for shared data; edit rights per area are the roles part of
 *     #1153.
 *   - API tokens are not people and are never affected; screens never are either.
 *
 * NO LOCKOUT: a workspace admin always keeps LOCKED_FOR_ADMINS (Members and Settings), so the person
 * who can change the groups can always reach them. Platform staff are never affected.
 */

const CORE_PAGES = Object.freeze({
  dashboard: { api: [] },              // the Screens home (#/, #/screens, #/device/...)
  walls: { api: [] },                  // /api/walls is also read by Schedule and the layout editor
  'site-caches': { api: ['/api/site-caches'] },
  mixer: { api: ['/api/mixer', '/api/stream-out'] },
  content: { api: [] },
  playlists: { api: [] },
  corporate: { api: [] },
  layouts: { api: [] },
  schedule: { api: [] },
  reviews: { api: [] },
  requests: { api: [] },               // the home page also counts open requests
  templates: { api: [] },
  slides: { api: [] },
  'qr-codes': { api: [] },             // /api/qr-links is also used by the slide editor
  queue: { api: ['/api/queues'] },
  curbside: { api: ['/api/curbside'] },
  social: { api: [] },
  widgets: { api: [] },
  kiosk: { api: [] },
  designer: { api: [] },
  triggers: { api: [] },               // /api/triggers is also read by Automation
  alerts: { api: ['/api/alert-channels'] },
  'emergency-feeds': { api: ['/api/cap-feeds'] },
  automation: { api: ['/api/automation'] },
  'data-sources': { api: [] },
  reports: { api: [] },
  audience: { api: ['/api/audience'] },
  experiments: { api: ['/api/experiments'] },
  freshness: { api: [] },              // the home page shows freshness chips
  energy: { api: [] },                 // the home page shows the energy glance
  'os-updates': { api: ['/api/os-updates'] },
  accessibility: { api: [] },          // the sign maker and the badges use it
  activity: { api: [] },
  members: { api: [] },
  settings: { api: [] },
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

/**
 * Validates a group's page settings from a request. Returns { value } or { error }.
 * Duplicates are dropped; unknown core ids and malformed plugin ids are an error, so a typo is
 * caught when it is saved rather than silently hiding nothing.
 */
function cleanPages(body) {
  const out = {};
  for (const key of ['hidden_pages', 'plugin_pages_shown']) {
    if (body[key] === undefined) continue;
    if (!Array.isArray(body[key])) return { error: `${key} must be a list of page ids` };
    const bad = body[key].find((p) => !validPageId(p));
    if (bad !== undefined) return { error: `${key}: unknown page id ${JSON.stringify(String(bad).slice(0, 80))}` };
    if (key === 'plugin_pages_shown' && body[key].some((p) => !isPluginPageId(p))) {
      return { error: 'plugin_pages_shown takes plugin page ids only' };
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
 * The person's access in a workspace: { core: Set of hidden core ids, pluginHidden(pluginId, pageId) }.
 * `exempt` (platform staff) hides nothing. `isAdmin` keeps LOCKED_FOR_ADMINS visible.
 */
function accessFor(db, { workspaceId, userId, isAdmin = false, exempt = false }) {
  const groups = exempt ? [] : groupsFor(db, workspaceId, userId).map((g) => ({
    hidden: new Set(parseList(g.hidden_pages)),
    shown: new Set(parseList(g.plugin_pages_shown)),
    hideNewPlugins: g.plugin_pages_default === 'hide',
  }));
  const core = new Set();
  for (const g of groups) for (const p of g.hidden) if (isCorePage(p)) core.add(p);
  if (isAdmin) for (const p of LOCKED_FOR_ADMINS) core.delete(p);
  function pluginHidden(pluginId, pageId) {
    const exact = pluginKey(pluginId, pageId);
    const all = pluginKey(pluginId, '*');
    // Hidden when ANY group hides it: by name, by the plugin's wildcard, or by its default.
    return groups.some((g) => {
      if (g.hidden.has(exact) || g.hidden.has(all)) return true;
      return g.hideNewPlugins && !g.shown.has(exact) && !g.shown.has(all);
    });
  }
  return { core, pluginHidden, groups: groups.length };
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
 * mount. A person who has the page hidden gets the same 404 an unknown /api/ path gets. API tokens
 * pass: an integration is not a member of a group.
 */
function mountGate(mountPath) {
  const pages = PAGES_BY_API.get(mountPath);
  if (!pages) return null;
  return (req, res, next) => {
    if (!req.user || req.viaToken || !req.workspaceId) return next();
    let access;
    try { access = accessForReq(require('../db/database').db, req); } catch { return next(); }
    if (pages.some((p) => access.core.has(p))) return res.status(404).json({ error: 'Not found' });
    next();
  };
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
    members: members || [],
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

module.exports = {
  CORE_PAGES, LOCKED_FOR_ADMINS, MAX_PAGES, NAME_MAX, DESC_MAX,
  isCorePage, isPluginPageId, validPageId, pluginKey, cleanPages, groupsFor, accessFor, accessForReq,
  mountGate, groupView, parseList,
};
