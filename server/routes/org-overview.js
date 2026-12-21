'use strict';

/*
 * One read-only picture of everything the caller can reach: organizations > workspaces > screens.
 *
 *   GET /api/organizations/overview?page=1&q=&offline=0
 *   GET /api/organizations/overview/workspaces/:id/screens?after_name=&after_id=&limit=100&offline=0
 *
 * An organization is one business (its workspaces, screens, people and billing). Someone who runs
 * several of them, or a platform admin hosting many, had no single place to see which locations
 * have screens down; this is that place. It changes nothing.
 *
 * WHO SEES WHAT. Nothing here is a new permission rule; it is the same reach every other surface
 * already grants:
 *   - Workspaces: exactly lib/tenancy.js accessibleWorkspaceIds() (platform staff: all of them;
 *     otherwise workspace memberships plus every workspace of an organization the caller owns or
 *     administers). That is also who POST /api/auth/switch-workspace lets in, so every workspace
 *     shown here is one the page can switch to. The per-workspace "load more" asks
 *     lib/permissions.js canAccessWorkspace(), the same predicate written for one workspace.
 *     #1192: minus every workspace where a member group limits the caller to some folders and
 *     playlists (lib/resource-scope.js); screens are not a scoped kind, so neither route shows them.
 *   - Organizations: those holding a visible workspace, plus (as GET /api/workspaces/target-orgs
 *     does) any the caller owns or administers even while it has no workspace yet; platform staff
 *     see every organization.
 *   - A workspace member who is not an org owner/admin sees their own workspaces in that
 *     organization and nothing else of it: the organization's counts are computed over the
 *     workspaces they can see, and the row says `partial: true` so the page can say so. That is
 *     what the workspace switcher already shows them; hiding it would make the overview disagree
 *     with the switcher, and showing more would leak sibling workspaces.
 *
 * ONLINE. A screen is online when devices.status = 'online'. That is the column the Displays page
 * counts (dashboard.js statOnline / statOffline: status === 'online', everything else offline),
 * kept by the device socket, the heartbeat sweep and, for a workspace copied to a scale-out replica,
 * the primary's device-summary report (docs/scale-out.md). Reading the same column means this page
 * can never disagree with the device list on any node.
 *
 * SCALE. Organizations come a page at a time (PAGE_SIZE, name search). Each workspace carries at
 * most SCREEN_CAP screens (by name, fewer on a crowded page: SCREEN_BUDGET) plus its total; the rest
 * come from the per-workspace route, by a keyset cursor so nothing is skipped or repeated. A
 * page costs a fixed five statements however many organizations, workspaces or screens it holds.
 *
 * JWT only (requireAuth): an API token is bound to one workspace and must not see across them.
 * Scale-out: read-only, so it is not a second writer for a copied workspace (scale-out-guards).
 */

const express = require('express');
const router = express.Router();
const { db } = require('../db/database');
const { requireAuth, isPlatformStaff } = require('../middleware/auth');
const { accessibleWorkspaceIds } = require('../lib/tenancy');
const { canAccessWorkspace } = require('../lib/permissions');
const { scopeForUser, scopedWorkspaceIds } = require('../lib/resource-scope');

router.use(require('../lib/backstop-limiter'));
router.use(requireAuth);

const PAGE_SIZE = 25;
const SCREEN_CAP = 50;
/*
 * At most this many screens are inlined in one page, shared across its workspaces: a page of 25
 * organizations with 25 workspaces each would otherwise carry 31,000 screens and as many buttons.
 * Each workspace gets min(SCREEN_CAP, floor(SCREEN_BUDGET / workspaces on the page)), possibly 0,
 * and its "Show more" fetches the rest.
 */
const SCREEN_BUDGET = 1000;
const MORE_MAX = 200;
const Q_MAX = 100;
const screenCapFor = (workspaceCount) => (workspaceCount ? Math.min(SCREEN_CAP, Math.floor(SCREEN_BUDGET / workspaceCount)) : SCREEN_CAP);

const int = (v, dflt, min, max) => {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
};
const flag = (v) => v === '1' || v === 'true';
/*
 * Case-insensitive search for every script, not only ASCII. SQLite's LIKE, lower() and NOCASE fold
 * A-Z alone, so "zürich" missed "ZÜRICH" and "αθήνα" missed "ΑΘΗΝΑ". st_fold() is the same JS
 * folding applied to both sides: NFKC, then Unicode lower case. A substring test with instr() also
 * needs no wildcard escaping. Its cost is the same scan a leading-% LIKE already did.
 */
const fold = (v) => (v == null ? null : String(v).normalize('NFKC').toLowerCase());
db.function('st_fold', { deterministic: true }, fold);

/**
 * The caller's visible workspaces, as two parameters for VIS below. Platform staff: every
 * workspace, so no list is built. Everyone else: the ids accessibleWorkspaceIds() returns, passed
 * as one JSON parameter.
 */
function visibility(user) {
  if (isPlatformStaff(user.role)) return { staff: true, params: [1, '[]'] };
  // #1192: not a workspace where a member group limits them to some folders and playlists. Screens
  // are not a scoped kind, so its screens (and the workspace) are left out, as every refused router does.
  const scoped = scopedWorkspaceIds(db, user.id, user.role);   // one statement, however many workspaces
  const ids = accessibleWorkspaceIds(user.id, user.role).filter((id) => !scoped.has(id));
  return { staff: false, params: [0, JSON.stringify(ids)] };
}
/** "Workspace w is visible": takes visibility().params. */
const VIS = `(? = 1 OR w.id IN (SELECT value FROM json_each(?)))`;

/*
 * Which organizations a page is drawn from. Every part is fixed SQL switched by parameters:
 *   scope:   staff (?=1), or an organization holding a visible workspace, or one the caller runs;
 *   search:  no query (? IS NULL), or the organization's name or a VISIBLE workspace's name;
 *   offline: off (?=0), or at least one visible screen that is not online.
 */
const ORG_WHERE = `
  (? = 1
     OR o.id IN (SELECT w.organization_id FROM workspaces w WHERE ${VIS})
     OR o.id IN (SELECT organization_id FROM organization_members WHERE user_id = ? AND role IN ('org_owner', 'org_admin')))
  AND (? IS NULL
     OR instr(st_fold(o.name), ?) > 0
     OR EXISTS (SELECT 1 FROM workspaces w WHERE w.organization_id = o.id AND ${VIS} AND instr(st_fold(w.name), ?) > 0))
  AND (? = 0
     OR EXISTS (SELECT 1 FROM workspaces w JOIN devices d ON d.workspace_id = w.id
                 WHERE w.organization_id = o.id AND ${VIS} AND d.status != 'online'))`;
const orgWhereParams = (vis, userId, needle, offlineOnly) => [
  vis.staff ? 1 : 0, ...vis.params, userId,
  needle, needle, ...vis.params, needle,
  offlineOnly ? 1 : 0, ...vis.params,
];

const COUNT_ORGS_SQL = `SELECT COUNT(*) AS n FROM organizations o WHERE ${ORG_WHERE}`;
const PAGE_ORGS_SQL = `
  SELECT o.id, o.name, om.role AS your_role,
         -- Whether ANY workspace of it is out of the caller's reach (never how many): drives partial.
         EXISTS (SELECT 1 FROM workspaces w WHERE w.organization_id = o.id AND NOT ${VIS}) AS has_hidden
    FROM organizations o
    LEFT JOIN organization_members om ON om.organization_id = o.id AND om.user_id = ?
   WHERE ${ORG_WHERE}
   ORDER BY o.name COLLATE NOCASE, o.id
   LIMIT ? OFFSET ?`;
const WORKSPACES_SQL = `
  SELECT w.id, w.name, w.organization_id,
         (SELECT COUNT(*) FROM devices d WHERE d.workspace_id = w.id) AS screen_count,
         (SELECT COUNT(*) FROM devices d WHERE d.workspace_id = w.id AND d.status = 'online') AS online_count
    FROM workspaces w
   WHERE w.organization_id IN (SELECT value FROM json_each(?)) AND ${VIS}
   ORDER BY w.name COLLATE NOCASE, w.id`;

const SCREEN_COLS = `d.id, d.name, d.status, d.last_heartbeat, d.offline_reason, d.client_type, d.workspace_id`;

/** Group names for a set of screens, one statement: { deviceId: [name, ...] }. */
function groupsFor(deviceIds) {
  const out = {};
  if (!deviceIds.length) return out;
  const rows = db.prepare(`
    SELECT m.device_id, g.name FROM device_group_members m
      JOIN device_groups g ON g.id = m.group_id
     WHERE m.device_id IN (SELECT value FROM json_each(?))
     ORDER BY g.name COLLATE NOCASE`).all(JSON.stringify(deviceIds));
  for (const r of rows) (out[r.device_id] = out[r.device_id] || []).push(r.name);
  return out;
}

const screenOut = (d, groups) => ({
  id: d.id,
  name: d.name,
  status: d.status,
  online: d.status === 'online',
  last_heartbeat: d.last_heartbeat || null,
  offline_reason: d.offline_reason || null,
  client_type: d.client_type || null,
  groups: groups[d.id] || [],
});

router.get('/', (req, res) => {
  const vis = visibility(req.user);
  const page = int(req.query.page, 1, 1, 100000);
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, Q_MAX) : '';
  const offlineOnly = flag(req.query.offline);
  const needle = q ? fold(q) : null;

  const whereParams = orgWhereParams(vis, req.user.id, needle, offlineOnly);

  // 1. How many organizations match, for the pager.
  const total = db.prepare(COUNT_ORGS_SQL).get(...whereParams).n;

  // 2. This page of them, with the caller's own role in each.
  const orgs = db.prepare(PAGE_ORGS_SQL).all(...vis.params, req.user.id, ...whereParams, PAGE_SIZE, (page - 1) * PAGE_SIZE);
  const orgIds = JSON.stringify(orgs.map((o) => o.id));

  // 3. Their visible workspaces with screen counts.
  const workspaces = orgs.length ? db.prepare(WORKSPACES_SQL).all(orgIds, ...vis.params) : [];

  // With "only offline", a workspace with nothing offline has nothing to show.
  const listed = workspaces.filter((w) => !offlineOnly || w.screen_count - w.online_count > 0);
  const listedIds = JSON.stringify(listed.map((w) => w.id));

  // 4. The first screens (by name) of each listed workspace, in one statement, within the budget.
  const cap = screenCapFor(listed.length);
  const screens = listed.length && cap > 0 ? db.prepare(`
    SELECT * FROM (
      SELECT ${SCREEN_COLS},
             ROW_NUMBER() OVER (PARTITION BY d.workspace_id ORDER BY d.name COLLATE NOCASE, d.id) AS rn
        FROM devices d
       WHERE d.workspace_id IN (SELECT value FROM json_each(?))
         AND (? = 0 OR d.status != 'online')
    ) WHERE rn <= ?`).all(listedIds, offlineOnly ? 1 : 0, cap) : [];

  // 5. Their device groups.
  const groups = groupsFor(screens.map((d) => d.id));

  const screensByWs = {};
  for (const d of screens) (screensByWs[d.workspace_id] = screensByWs[d.workspace_id] || []).push(screenOut(d, groups));
  const wsByOrg = {};
  const totals = {};
  for (const w of workspaces) {
    const t = totals[w.organization_id] || (totals[w.organization_id] = { workspace_count: 0, screen_count: 0, online_count: 0 });
    t.workspace_count += 1; t.screen_count += w.screen_count; t.online_count += w.online_count;
  }
  for (const w of listed) {
    const offlineCount = w.screen_count - w.online_count;
    (wsByOrg[w.organization_id] = wsByOrg[w.organization_id] || []).push({
      id: w.id,
      name: w.name,
      screen_count: w.screen_count,
      online_count: w.online_count,
      offline_count: offlineCount,
      // How many screens the "load more" route can still add under the current filter.
      matching_count: offlineOnly ? offlineCount : w.screen_count,
      screens: screensByWs[w.id] || [],
    });
  }

  const runs = (o) => o.your_role === 'org_owner' || o.your_role === 'org_admin';
  res.json({
    page,
    per_page: PAGE_SIZE,
    total,
    has_more: page * PAGE_SIZE < total,
    screen_cap: cap,
    platform: vis.staff,
    organizations: orgs.map((o) => {
      const t = totals[o.id] || { workspace_count: 0, screen_count: 0, online_count: 0 };
      return {
        id: o.id,
        name: o.name,
        your_role: vis.staff ? (o.your_role || 'platform') : (o.your_role || null),
        // Some of its workspaces are not yours to see: the counts are over those you can. Says
        // only THAT something is hidden, never how much.
        partial: !vis.staff && !runs(o) && !!o.has_hidden,
        workspace_count: t.workspace_count,
        screen_count: t.screen_count,
        online_count: t.online_count,
        offline_count: t.screen_count - t.online_count,
        workspaces: wsByOrg[o.id] || [],
      };
    }),
  });
});

/*
 * The rest of one workspace's screens, after the ones the overview carried. Keyset, not offset:
 * the caller passes the (name, id) of the last screen it has, in the same order (name COLLATE
 * NOCASE, id). With "only offline" a screen coming back online between two clicks would shift every
 * offset by one, skipping a screen or showing one twice; a cursor cannot.
 */
const AFTER = `(? IS NULL OR d.name COLLATE NOCASE > ? OR (d.name COLLATE NOCASE = ? AND d.id > ?))`;
router.get('/workspaces/:id/screens', (req, res) => {
  const ws = db.prepare('SELECT id, organization_id FROM workspaces WHERE id = ?').get(String(req.params.id));
  // Not found and not yours answer the same, so the route does not confirm that an id exists.
  if (!ws || !canAccessWorkspace(db, req.user, ws) || scopeForUser(db, req.user.id, req.user.role, ws.id)) return res.status(404).json({ error: 'Workspace not found' });
  const offlineOnly = flag(req.query.offline);
  const limit = int(req.query.limit, MORE_MAX, 1, MORE_MAX);
  const afterName = typeof req.query.after_name === 'string' ? req.query.after_name : null;
  const afterId = afterName != null && typeof req.query.after_id === 'string' ? req.query.after_id : (afterName != null ? '' : null);
  const after = [afterName, afterName, afterName, afterId];
  const off = offlineOnly ? 1 : 0;
  const total = db.prepare(`SELECT COUNT(*) AS n FROM devices d WHERE d.workspace_id = ? AND (? = 0 OR d.status != 'online')`)
    .get(ws.id, off).n;
  const following = db.prepare(`SELECT COUNT(*) AS n FROM devices d WHERE d.workspace_id = ? AND (? = 0 OR d.status != 'online') AND ${AFTER}`)
    .get(ws.id, off, ...after).n;
  const rows = db.prepare(`
    SELECT ${SCREEN_COLS} FROM devices d
     WHERE d.workspace_id = ? AND (? = 0 OR d.status != 'online') AND ${AFTER}
     ORDER BY d.name COLLATE NOCASE, d.id
     LIMIT ?`).all(ws.id, off, ...after, limit);
  const groups = groupsFor(rows.map((d) => d.id));
  const last = rows[rows.length - 1];
  res.json({
    workspace_id: ws.id,
    limit,
    total,
    remaining: Math.max(0, following - rows.length),
    has_more: following > rows.length,
    next: last ? { after_name: last.name, after_id: last.id } : null,
    screens: rows.map((d) => screenOut(d, groups)),
  });
});

module.exports = router;
module.exports.PAGE_SIZE = PAGE_SIZE;
module.exports.SCREEN_CAP = SCREEN_CAP;
module.exports.SCREEN_BUDGET = SCREEN_BUDGET;
