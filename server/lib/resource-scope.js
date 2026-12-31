'use strict';
/*
 * #1192 scoped roles (docs/scoped-roles.md): a member group can limit its members to some content
 * folders and playlists of a workspace. This file is the ONE place that decides who is limited and
 * to what; routes ask it, they never re-derive it.
 *
 * WHO IS SCOPED in a workspace: a direct member who is not a workspace admin, not an owner or admin
 * of the workspace's organization, and not platform staff, when at least one member group that
 * applies to them there (their own groups and everyone-groups) has scope_mode 'limited'. Their reach
 * is the UNION of the grants of those groups. A group left on 'all' grants nothing and does not lift
 * a limit another group sets (otherwise any group that only hides pages would undo every scope).
 *
 * FAIL CLOSED:
 *   - A limited group with no grants (or whose folders and playlists were all deleted) reaches
 *     nothing. member_group_scopes has no foreign key to the folder or playlist on purpose.
 *   - A content folder grant covers its subtree at request time. Root content (folder_id NULL) is
 *     never in a scope; platform template content (workspace_id NULL) stays readable as before.
 *   - A grant whose folder or playlist is in another workspace grants nothing.
 *   - Every API router a scoped person can reach is listed in ROUTERS below. Only the 'aware' ones
 *     (content, folders, playlists, and the reviews and version history of those) let them in, and those filter every row; every other tenant router
 *     answers 403 scope_restricted, reads included, because their reads name playlists and content.
 *     server.js mounts scopeGate on every router; test/scoped-roles-classification.test.js holds
 *     that every mounted /api router is classified.
 *   - The scope is computed in the workspace of the ROW, never the X-Workspace-Id one: a person
 *     scoped in A and free in B cannot reach A's items by naming B in the header. lib/tenancy.js
 *     reachableContext refuses a scoped person in the row's workspace on any router that is not
 *     scope aware (scopeMount below), and the aware routers check the row against its own scope.
 *
 * An API token runs as the person who minted it (middleware/apiToken.js), so all of this follows the
 * minter at request time in the token's bound workspace. MCP calls the HTTP API with the token.
 */

// middleware/auth loads the database; required lazily so the classification tables load without it.
function isPlatformStaff(role) { return require('../middleware/auth').isPlatformStaff(role); }

const SCOPE_MODES = Object.freeze(['all', 'limited']);
const GRANT_KINDS = Object.freeze({ content_folders: 'content_folder', playlists: 'playlist', slide_decks: 'slide_deck', screens: 'screen' });
const MAX_GRANTS = 500;
// The dashboard pages a scoped person can still open (everything else is hidden for them in /me).
const SCOPE_PAGES = Object.freeze(['content', 'playlists', 'reviews']);
// And these when at least one deck, or one screen, is granted to them. For a limited person the Screens
// page is the small one (frontend/js/views/my-screens.js, routes/my-screens.js).

const DECK_PAGE = 'slides';
const SCREEN_PAGE = 'dashboard';

const REFUSED = 'This is outside what you can reach in this workspace.';
function refusedBody() { return { error: REFUSED, code: 'scope_restricted' }; }
function folderRequiredBody() {
  return { error: 'Choose one of the folders you can reach: you cannot add content outside them.', code: 'scope_folder_required' };
}
function smartPlaylistBody() {
  return {
    error: 'A smart playlist a workspace admin set up, outside the folders and playlists you can reach, would pick this up or drop it. Ask a workspace admin to make this change.',
    code: 'scope_smart_playlist',
  };
}

/*
 * Every API router, by what it does for a scoped person.
 *   aware      filters every row by the person's scope (the per-row checks below).
 *   refused    answers 403 scope_restricted to a person scoped in the request's workspace (scopeGate),
 *              and lib/tenancy refuses them a row of a workspace they are scoped in.
 *   untenanted mounted without resolveTenancy; targets a workspace by id and checks the role inside.
 *              Any row it loads with resourceAccess is refused to a scoped person (lib/tenancy).
 * The config/api-surface.js routers are listed here; the app-level routes of server.js are listed in
 * APP_ROUTES. The reason is what the router holds that a scoped person must not see or change.
 */
const ROUTERS = Object.freeze({
  '/api/content': { mode: 'aware', why: 'content: every list, search, by-id route and batch filtered (routes/content.js)' },
  '/api/folders': { mode: 'aware', why: 'content folders: the tree, create, rename, move and delete filtered (routes/folders.js)' },
  '/api/playlists': { mode: 'aware', why: 'playlists and their items filtered (routes/playlists.js loadPlaylistAccess)' },
  // PUBLIC_ROUTERS
  '/api/devices': { mode: 'refused', why: 'screens, and the playlist and content each one plays' },
  '/api/my-screens': { mode: 'aware', why: 'the granted screens: list, and which of their playlists plays (routes/my-screens.js)' },
  '/api/assignments': { mode: 'refused', why: 'what plays on a screen: playlist and content ids' },
  '/api/layouts': { mode: 'refused', why: 'layouts are not a scoped kind yet; deleting one rewrites playlists' },
  '/api/widgets': { mode: 'refused', why: 'widgets are not a scoped kind yet; their config names content' },
  '/api/schedules': { mode: 'refused', why: 'schedules name playlists and content' },
  '/api/walls': { mode: 'refused', why: 'video walls name playlists and content' },
  '/api/reports': { mode: 'refused', why: 'proof of play names content and playlists' },
  '/api/groups': { mode: 'refused', why: 'screen groups assign playlists and content' },
  '/api/slide-decks': { mode: 'aware', why: 'the granted slide decks: open, edit and publish; no new, copied or deleted decks (routes/slide-decks.js checkDeckAccess)' },
  '/api/fonts': { mode: 'refused', why: 'workspace fonts belong to Slides' },
  '/api/transitions/custom': { mode: 'refused', why: 'workspace transitions belong to Widgets' },
  '/api/approvals': { mode: 'aware', why: 'reviews of content and playlists in the scope: submit, follow, withdraw, publish when approved (routes/approvals.js loadSubmission)' },
  '/api/revisions': { mode: 'aware', why: 'version history of content and playlists in the scope; restoring is refused (routes/revisions.js loadResource)' },
  '/api/activity': { mode: 'refused', why: 'the activity log names items of the whole workspace' },
  '/api/kiosk': { mode: 'refused', why: 'kiosk pages create and reference playlists' },
  '/api/pip': { mode: 'refused', why: 'picture in picture on screens' },
  '/api/mixer': { mode: 'refused', why: 'the mixer puts playlists on air' },
  '/api/data-sources': { mode: 'refused', why: 'data sources feed slides and widgets' },
  '/api/triggers': { mode: 'refused', why: 'triggers switch screens to playlists' },
  '/api/cap-feeds': { mode: 'refused', why: 'emergency feeds name playlists' },
  '/api/qr-links': { mode: 'refused', why: 'tracked QR links belong to Slides' },
  '/api/zapier': { mode: 'refused', why: 'its actions switch screens and playlists' },
  '/api/display-power-schedules': { mode: 'refused', why: 'screen power schedules' },
  '/api/device-endpoints': { mode: 'refused', why: 'screen endpoints' },
  '/api/enrollment-keys': { mode: 'refused', why: 'enrollment keys add screens (and their group and playlist) to the workspace; workspace admins only, and an admin is never scoped' },
  // JWT_ONLY_ROUTERS with tenancy
  '/api/stream-out': { mode: 'refused', why: 'stream out plays content and playlists' },
  '/api/ai/hosted': { mode: 'refused', why: 'AI generation saves into content and slides' },
  '/api/ai/private': { mode: 'refused', why: 'private AI makes slide decks and translations' },
  '/api/ai': { mode: 'refused', why: 'AI generation reads and saves content by id' },
  '/api/onvif': { mode: 'refused', why: 'camera import writes content into any folder' },
  '/api/device-wifi': { mode: 'refused', why: 'screen settings' },
  '/api/device-led': { mode: 'refused', why: 'screen settings' },
  '/api/library-folders': { mode: 'refused', why: 'playlist folders are phase 2: the snapshot lists every playlist' },
  '/api/provision': { mode: 'refused', why: 'pairing screens' },
  '/api/teams': { mode: 'refused', why: 'disabled (503); refused like everything else' },
  '/api/white-label': { mode: 'aware', why: 'the look of the dashboard: name, logo and colours, no items; changing it is for workspace admins, and an admin is never scoped' },
  '/api/signs': { mode: 'refused', why: 'signs make slide decks and playlists' },
  '/api/brand-kit': { mode: 'refused', why: 'the brand kit names content' },
  '/api/experiments': { mode: 'refused', why: 'experiments rewrite playlist items' },
  '/api/os-updates': { mode: 'refused', why: 'screen OS updates' },
  '/api/member-groups': { mode: 'refused', why: 'workspace admins only, and an admin is never scoped' },
  '/api/storage-profiles': { mode: 'refused', why: 'storage import writes content into any folder' },
  '/api/alert-channels': { mode: 'refused', why: 'alerts about screens' },
  '/api/site-caches': { mode: 'refused', why: 'site caches hold the workspace content' },
  '/api/screen-verification': { mode: 'refused', why: 'screen verification' },
  '/api/canva': { mode: 'refused', why: 'Canva import and sync write content by id and folder' },
  '/api/m365': { mode: 'refused', why: 'Microsoft 365 folders write content' },
  '/api/stock': { mode: 'refused', why: 'stock import writes content into any folder' },
  '/api/bi-connections': { mode: 'refused', why: 'BI connections feed widgets' },
  '/api/trust': { mode: 'refused', why: 'trust exports carry the whole workspace' },
  '/api/org-import': { mode: 'refused', why: 'an import writes every area' },
  '/api/automation': { mode: 'refused', why: 'automation switches screens and playlists' },
  '/api/social': { mode: 'refused', why: 'social walls are widgets' },
  '/api/news-feeds': { mode: 'refused', why: 'news feeds are widgets' },
  '/api/rooms': { mode: 'refused', why: 'room panels are widgets' },
  '/api/queues': { mode: 'refused', why: 'queues are widgets on screens' },
  '/api/curbside': { mode: 'refused', why: 'curbside boards are widgets on screens' },
  '/api/audience': { mode: 'refused', why: 'audience data from screens' },
  '/api/plugin-submissions': { mode: 'refused', why: 'plugins are trusted server code that can read any table' },
  '/api/plugin-pages': { mode: 'refused', why: 'plugin pages are refused with the plugins (/api/plugins)' },
  '/api/templates': { mode: 'refused', why: 'installing a template makes widgets, slides and playlists' },
  '/api/tokens': { mode: 'refused', why: 'token targets name playlists and folders; tokens minted earlier stay confined to the scope' },
  '/api/corporate': { mode: 'refused', why: 'head office playlists and mandates' },
  '/api/freshness': { mode: 'refused', why: 'freshness of every screen and item' },
  '/api/screen-share': { mode: 'refused', why: 'sharing to screens' },
  '/api/content-requests': { mode: 'refused', why: 'content requests are phase 2: options list every playlist and folder' },
  '/api/energy': { mode: 'refused', why: 'screen energy' },
  '/api/migrate': { mode: 'refused', why: 'an import from another CMS writes content and playlists' },
  '/api/accessibility': { mode: 'refused', why: 'captions and checks read and write content by id' },
  // AGENCY_ROUTERS
  '/api/agency': { mode: 'refused', why: 'agency tokens of a scoped person are phase 2 (their targets are not intersected with the scope yet)' },
  // JWT_ONLY_ROUTERS without tenancy
  '/api/workspaces': { mode: 'untenanted', why: 'workspace settings and members by id, role checked inside; talk publish uses resourceAccess' },
  '/api/admin/ota-rollouts': { mode: 'untenanted', why: 'platform admin only' },
  '/api/admin': { mode: 'untenanted', why: 'platform admin only' },
  '/api/admin/diagnostics': { mode: 'untenanted', why: 'platform admin only' },
});

/*
 * App-level routes of server.js (outside the config/api-surface.js loops), by path prefix. A path is
 * judged by its longest prefix here or in ROUTERS. Classes besides those above:
 *   account  the signed-in person's own account, session, billing or product feedback; no workspace content
 *   device   answers a screen, a guest, a webhook or a public link by its own key, never a member session
 *   via-api  calls the HTTP API with the caller's own token, so the API's rules apply
 *   refused  an inline route that checks for itself (named in `check`)
 */
const APP_ROUTES = Object.freeze({
  '/api': { mode: 'account', why: 'the API index' },
  '/mcp': { mode: 'via-api', why: 'every tool is an HTTP call with the caller\'s token (routes/mcp.js callTool)' },
  '/api/auth': { mode: 'account', why: 'sign-in and the account; /me carries the scope and the pages it hides' },
  '/api/organizations': { mode: 'account', why: 'organization settings for its owners and admins, who are never scoped; the overview (routes/org-overview.js) is open to every member and leaves out each workspace where the caller is scoped' },
  '/api/subscription': { mode: 'account', why: 'billing' },
  '/api/billing': { mode: 'account', why: 'billing' },
  '/api/stripe': { mode: 'device', why: 'Stripe webhooks' },
  '/api/feedback': { mode: 'account', why: 'product feedback' },
  '/api/contact': { mode: 'account', why: 'the contact form' },
  '/api/branding': { mode: 'account', why: 'instance branding' },
  '/api/version': { mode: 'account', why: 'version' },
  '/api/release-notes': { mode: 'account', why: 'release notes' },
  '/api/update/check': { mode: 'device', why: 'player update check' },
  '/api/public': { mode: 'device', why: 'public pages by key (requests, queue, curbside, trust, timezone)' },
  '/api/hardware-submissions': { mode: 'device', why: 'public hardware reports' },
  '/api/brightsign': { mode: 'device', why: 'BrightSign players' },
  '/api/canva/callback': { mode: 'device', why: 'the Canva OAuth callback' },
  '/api/hooks/in': { mode: 'device', why: 'inbound hooks by secret' },
  '/api/room-panel': { mode: 'device', why: 'room panels by key' },
  '/api/site-cache/node': { mode: 'device', why: 'site cache nodes by key' },
  '/api/share': { mode: 'device', why: 'screen share guests by code' },
  '/api/view': { mode: 'device', why: 'view-only display links by key' },
  '/api/embedded': { mode: 'device', why: 'embedded players' },
  '/api/player': { mode: 'device', why: 'player raster' },
  '/api/player-debug': { mode: 'device', why: 'player debug logs' },
  '/api/device': { mode: 'device', why: 'player exit and audio guide' },
  '/api/pair-qr.png': { mode: 'device', why: 'a pairing QR picture' },
  '/api/trigger': { mode: 'device', why: 'trigger ingress to screens on the LAN' },
  '/api/enroll': { mode: 'device', why: 'a player exchanges an enrollment key for a new screen, authenticated by the key, never a member session (routes/enroll.js); the key\'s creator must still administer the workspace (lib/enrollment-keys.js creatorMayEnroll), and admins are never scoped' },
  '/api/mesh': { mode: 'untenanted', why: 'mesh hub and enrollment: platform staff and MSP client grants, not workspace members' },
  '/api/status': { mode: 'account', why: 'server status and the platform backup' },
  '/api/status/export': { mode: 'refused', why: 'Export my data and the workspace export', check: 'routes/status.js' },
  '/api/status/import': { mode: 'refused', why: 'an import writes every area', check: 'routes/status.js' },
  '/api/content/:id': { mode: 'aware', why: 'files and thumbnails: requesterCanAccessContent checks the scope; a file a playlist uses stays public by id for players', check: 'server.js requesterCanAccessContent' },
  '/api/devices/:id/screenshot': { mode: 'refused', why: 'a screen\'s screenshot', check: 'server.js scopeGate' },
  '/api/devices/web-player': { mode: 'refused', why: 'adds a screen', check: 'server.js scopeGate' },
  '/api/devices/:id/live/publish': { mode: 'device', why: 'a screen publishing its live video with its device token' },
  '/api/provision/pair': { mode: 'refused', why: 'pairs a screen', check: 'server.js scopeGate' },
  '/api/provision/device-owner-qr': { mode: 'account', why: 'the APK provisioning QR; no resolveTenancy, so only platform staff pass its write check' },
  '/api/widgets/:id': { mode: 'device', why: 'a widget\'s render and data for screens, by id' },
  '/api/kiosk/:id/render': { mode: 'device', why: 'a kiosk page\'s render for screens, by id' },
  '/api/news-feeds/items': { mode: 'device', why: 'feed items for screens' },
  '/api/news-feeds/image': { mode: 'device', why: 'feed images for screens' },
  '/api/templates': { mode: 'device', why: 'template previews and thumbnails by token or hash (the JWT router is refused)' },
  '/api/plugin-kiosk': { mode: 'device', why: 'plugin kiosk doors: the plugin key and the LAN fence, no member session (lib/plugins/kiosk.js)' },
  '/media': { mode: 'device', why: 'players fetch a content item\'s remote image through it by id, without a session (like the file routes)' },
  '/api/plugins': { mode: 'refused', why: 'plugin routers: trusted server code that can read any table', check: 'lib/plugins/load.js scopeGate' },
});

const AWARE = new Set(Object.keys(ROUTERS).filter((p) => ROUTERS[p].mode === 'aware'));

/* ------------------------------------------------------------------------------------------------
 * Who is scoped, and to what.
 * ---------------------------------------------------------------------------------------------- */

function missingSchema(e) { return /no such (table|column)/i.test(String(e && e.message)); }

/**
 * null when this person is not limited in this workspace; otherwise
 * { workspaceId, folders: Set (granted folders and every folder below them), anchors: Set (the granted
 *   folders themselves), playlists: Set, decks: Set,
 *   screens: Set }.
 */
function scopeForUser(db, userId, role, workspaceId) {
  if (!userId || !workspaceId) return null;
  if (isPlatformStaff(role)) return null;
  const ws = db.prepare('SELECT id, organization_id FROM workspaces WHERE id = ?').get(workspaceId);
  if (!ws) return null;
  const member = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(ws.id, userId);
  // Not a direct member: they reach it as an organization admin or platform staff (never scoped), or not at all.
  if (!member || member.role === 'workspace_admin') return null;
  const org = ws.organization_id && db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(ws.organization_id, userId);
  if (org && (org.role === 'org_owner' || org.role === 'org_admin')) return null;
  let groups;
  try {
    groups = db.prepare(`
      SELECT g.id FROM member_groups g
      WHERE g.workspace_id = ? AND g.scope_mode = 'limited' AND (g.everyone = 1
        OR EXISTS (SELECT 1 FROM member_group_members m WHERE m.group_id = g.id AND m.user_id = ?))`).all(ws.id, userId);
  } catch (e) {
    // Without the column (a bare fixture, or before the migration) no group can be limited.
    if (missingSchema(e)) return null;
    throw e;
  }
  if (!groups.length) return null;
  const scope = { workspaceId: ws.id, folders: new Set(), anchors: new Set(), playlists: new Set(), decks: new Set(), screens: new Set() };
  let grants = [];
  // ⚠️ Fail closed: a limited group whose grants cannot be read reaches nothing.
  try {
    grants = db.prepare(`SELECT kind, resource_id FROM member_group_scopes WHERE group_id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(groups.map((g) => g.id)));
  } catch (e) { if (!missingSchema(e)) throw e; grants = []; }
  const folderIds = grants.filter((g) => g.kind === 'content_folder').map((g) => g.resource_id);
  const playlistIds = grants.filter((g) => g.kind === 'playlist').map((g) => g.resource_id);
  if (folderIds.length) {
    for (const r of db.prepare('SELECT id FROM content_folders WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))').all(ws.id, JSON.stringify(folderIds))) {
      scope.anchors.add(r.id);
    }
    if (scope.anchors.size) {
      const sub = db.prepare(`
        WITH RECURSIVE sub(id) AS (
          SELECT id FROM content_folders WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))
          UNION
          SELECT cf.id FROM content_folders cf JOIN sub ON cf.parent_id = sub.id WHERE cf.workspace_id = ?
        ) SELECT id FROM sub`).all(ws.id, JSON.stringify([...scope.anchors]), ws.id);
      for (const r of sub) scope.folders.add(r.id);
    }
  }
  if (playlistIds.length) {
    for (const r of db.prepare('SELECT id FROM playlists WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))').all(ws.id, JSON.stringify(playlistIds))) {
      scope.playlists.add(r.id);
    }
  }
  const deckIds = grants.filter((g) => g.kind === 'slide_deck').map((g) => g.resource_id);
  if (deckIds.length) {
    for (const r of db.prepare('SELECT id FROM slide_decks WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))').all(ws.id, JSON.stringify(deckIds))) {
      scope.decks.add(r.id);
    }
  }
  const screenIds = grants.filter((g) => g.kind === 'screen').map((g) => g.resource_id);
  if (screenIds.length) {
    for (const r of db.prepare('SELECT id FROM devices WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))').all(ws.id, JSON.stringify(screenIds))) {
      scope.screens.add(r.id);
    }
  }
  return scope;
}

/** The same for a user id alone (background jobs, mail recipients): reads the account's role. */
function scopeForUserId(db, userId, workspaceId) {
  if (!userId || !workspaceId) return null;
  const u = db.prepare('SELECT role FROM users WHERE id = ?').get(userId);
  return u ? scopeForUser(db, userId, u.role, workspaceId) : null;
}

/** The same for a request (req.user is the signed-in person, or the minter of an API token). Memoised per request. */
function scopeFor(db, req, workspaceId) {
  if (!req || !req.user || !workspaceId) return null;
  if (!req.__resourceScope) Object.defineProperty(req, '__resourceScope', { value: new Map(), enumerable: false });
  const memo = req.__resourceScope;
  if (!memo.has(workspaceId)) memo.set(workspaceId, scopeForUser(db, req.user.id, req.user.role, workspaceId));
  return memo.get(workspaceId);
}

function isScoped(db, req, workspaceId) { return !!scopeFor(db, req, workspaceId); }

/*
 * A person's workspace or organization role, or a membership, changed. Every writer of those rows
 * calls this (test/scoped-roles-bypass.test.js holds that), so a person who is now limited somewhere
 * leaves that workspace's live socket room at once, as a member group change does (applyScopes). HTTP
 * needs nothing: the scope is read fresh on every request.
 */
function membershipChanged(userId) {
  try { require('../ws/dashboardSocket').applyUserScopes(userId); } catch (_) { /* best-effort: socket actions re-check live */ }
}

/*
 * Every workspace where this person is scoped, in ONE statement (the same rule as scopeForUser: a
 * direct member who is not a workspace admin nor an organization owner or admin, with a limited group
 * applying to them). For lists over many workspaces (routes/org-overview.js), which must not cost a
 * statement per workspace.
 */
function scopedWorkspaceIds(db, userId, role) {
  if (!userId || isPlatformStaff(role)) return new Set();
  try {
    return new Set(db.prepare(`
      SELECT wm.workspace_id AS id FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id
       WHERE wm.user_id = ? AND wm.role != 'workspace_admin'
         AND NOT EXISTS (SELECT 1 FROM organization_members om WHERE om.organization_id = w.organization_id
                          AND om.user_id = wm.user_id AND om.role IN ('org_owner', 'org_admin'))
         AND EXISTS (SELECT 1 FROM member_groups g WHERE g.workspace_id = wm.workspace_id AND g.scope_mode = 'limited'
                      AND (g.everyone = 1 OR EXISTS (SELECT 1 FROM member_group_members m WHERE m.group_id = g.id AND m.user_id = wm.user_id)))`)
      .all(userId).map((r) => r.id));
  } catch (e) {
    if (missingSchema(e)) return new Set();
    throw e;
  }
}

/*
 * Every column of the schema that holds a content id (a foreign key to content, or a column named
 * *content_id or *_content), and what deleting the content does to it for a scoped person.
 *   use  something the person cannot reach uses the item (screens, schedules, walls, corporate slots,
 *        stream outputs, the brand kit, syncs and data sources, content requests: kinds refused to
 *        them), so the delete is refused. 'scan' marks a column of JSON text, scanned for the id.
 *   own  the item's own records (history, metrics, caches, its storage copies, its own link to a
 *        source), which go or stay with it and change nothing anyone else plays.
 * playlist_items is judged apart: granted playlists may lose the item, others may not.
 * test/scoped-roles-bypass.test.js fails on a column that is in the schema and not here.
 */
const CONTENT_REFERENCES = Object.freeze({
  'playlist_items.content_id': 'playlists',
  'assignments.content_id': 'use',
  'schedules.content_id': 'use',
  'devices.default_content_id': 'use',
  'device_settings.default_content_id': 'use',
  'video_walls.content_id': 'use',
  'corporate_slots.fallback_content_id': 'use',
  'stream_outputs.audio_content_id': 'use',
  'brand_kits.logo_content_id': 'use',
  'cloud_folder_items.content_id': 'use',
  'cloud_folder_playlists.frozen_content': 'scan',
  'data_source_images.content_id': 'use',
  'data_source_image_fields.content_id': 'use',
  'content_requests.content_id': 'use',
  'play_logs.content_id': 'own',
  'play_log_hourly.content_id': 'own',
  'agency_notifications.content_id': 'own',
  'mesh_content_provenance.origin_content_id': 'own',
  'mesh_content_provenance.local_content_id': 'own',
  'mesh_content_cache.content_id': 'own',
  'ai_credit_reservations.content_id': 'own',
  'content_locations.content_id': 'own',
  'a11y_media_checks.content_id': 'own',
  'content_video_variants.content_id': 'own',
  'content_image_as_video_variants.content_id': 'own',
  'sssp3_fit_renditions.content_id': 'own',
  'content_video_posters.content_id': 'own',
  'content_audio_tracks.content_id': 'own',
  'canva_links.content_id': 'own',
  'cloud_folder_removed.content_id': 'own',
});
/*
 * JSON text that names content ids in kinds a scoped person cannot reach: published playlist versions
 * (judged apart, granted ones excepted), widgets and their drafts, slide decks, stream output sound
 * pads, and the content a removed cloud folder froze. Each is read once and scanned for the ids.
 */
const CONTENT_TEXT_SOURCES = Object.freeze([
  { sql: 'SELECT config AS a, draft_config AS b FROM widgets WHERE workspace_id = ? OR workspace_id IS NULL' },
  { sql: 'SELECT doc AS a, NULL AS b FROM slide_decks WHERE workspace_id = ?' },
  { sql: 'SELECT audio_mix AS a, NULL AS b FROM stream_outputs WHERE workspace_id = ?' },
  { sql: 'SELECT p.frozen_content AS a, NULL AS b FROM cloud_folder_playlists p JOIN cloud_folders f ON f.id = p.folder_id WHERE f.workspace_id = ?' },
]);

/*
 * Is any of these content rows (of the scope's workspace) used by something outside this scope? As an
 * item of a playlist that is not granted, in such a playlist's published version or composition
 * (which hold what nested and smart playlists put there), by its smart rules (lib/smart-playlist.js
 * ungrantedContentChange with the rows gone), or by any kind CONTENT_REFERENCES marks 'use' or the
 * text sources name. For deleting content: every one of those would be deleted, cleared or left
 * dangling by the delete (routes/content.js purgeContentRow and the foreign keys).
 *
 * ⚠️ A FIXED NUMBER OF STATEMENTS FOR THE WHOLE BATCH. A delete of 500 items used to scan every
 * playlist's published version once per item (seconds of blocked event loop with large snapshots):
 * here the ids go in as one JSON list, each text source is read once and scanned once for ids, and
 * the smart rules are judged once for all rows. test/scoped-roles-inprocess.test.js holds the count.
 */
const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
function contentUsedOutside(db, scope, rows) {
  if (!scope || !rows || !rows.length) return false;
  const ids = rows.map((r) => r.id);
  const idList = JSON.stringify(ids);
  const granted = JSON.stringify([...scope.playlists]);
  const want = new Set(ids.map((id) => String(id).toLowerCase()));
  const names = (text) => { const found = text ? String(text).match(UUID_IN_TEXT) : null; return !!found && found.some((x) => want.has(x.toLowerCase())); };

  if (db.prepare(`SELECT 1 FROM playlist_items WHERE content_id IN (SELECT value FROM json_each(?))
                   AND playlist_id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`).get(idList, granted)) return true;
  // Every 'use' column of a table this database has, in one statement.
  const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  const uses = Object.entries(CONTENT_REFERENCES).filter(([, k]) => k === 'use').map(([tc]) => tc.split('.')).filter(([t]) => have.has(t));
  if (uses.length) {
    const sql = uses.map(([t, c]) => `EXISTS (SELECT 1 FROM ${t} WHERE ${c} IN (SELECT value FROM json_each(?)))`).join(' OR ');
    // security-ok(sql-dynamic): table and column names come only from the frozen CONTENT_REFERENCES keys; the ids are bound
    if (db.prepare(`SELECT (${sql}) AS used`).get(...uses.map(() => idList)).used) return true;
  }
  // The workspace's own playlists: the ones a delete scrubs (routes/content.js purgeContentRow).
  let pl;
  try {
    pl = db.prepare(`SELECT published_snapshot AS a, published_composable AS b FROM playlists WHERE workspace_id = ?
                      AND (published_snapshot IS NOT NULL OR published_composable IS NOT NULL)
                      AND id NOT IN (SELECT value FROM json_each(?))`);
  } catch (e) {
    if (!missingSchema(e)) throw e;
    pl = db.prepare(`SELECT published_snapshot AS a, NULL AS b FROM playlists WHERE workspace_id = ? AND published_snapshot IS NOT NULL
                      AND id NOT IN (SELECT value FROM json_each(?))`);
  }
  for (const r of pl.iterate(scope.workspaceId, granted)) if (names(r.a) || names(r.b)) return true;
  for (const src of CONTENT_TEXT_SOURCES) {
    let stmt;
    // security-ok(sql-dynamic): src.sql is one of the fixed strings of the frozen CONTENT_TEXT_SOURCES
    try { stmt = db.prepare(src.sql); } catch (e) { if (missingSchema(e)) continue; throw e; }
    for (const r of stmt.iterate(scope.workspaceId)) if (names(r.a) || names(r.b)) return true;
  }
  return require('./smart-playlist').ungrantedContentChange(db, scope, rows.map((r) => ({ row: r, gone: true })));
}

/*
 * Member groups or memberships of a workspace changed without going through the API (a scale-out
 * replica applying the primary's rows, lib/mesh/replica.js): re-apply the scopes to the live sockets
 * there, as routes/member-groups.js does after its own writes.
 */
function scopesChangedIn(workspaceId) {
  try { require('../ws/dashboardSocket').applyScopes(workspaceId); } catch (_) { /* best-effort: socket actions re-check live */ }
}

/** Does this workspace have a member group limited to some folders and playlists? (The smart playlist editor warns.) */
function hasLimitedGroups(db, workspaceId) {
  if (!workspaceId) return false;
  try { return !!db.prepare("SELECT 1 FROM member_groups WHERE workspace_id = ? AND scope_mode = 'limited' LIMIT 1").get(workspaceId); } catch (e) {
    if (missingSchema(e)) return false;
    throw e;
  }
}

/** Is any workspace this person belongs to limited for them? (Export my data.) */
function scopedAnywhere(db, userId, role) {
  if (!userId || isPlatformStaff(role)) return false;
  const rows = db.prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?').all(userId);
  return rows.some((r) => !!scopeForUser(db, userId, role, r.workspace_id));
}

/* ------------------------------------------------------------------------------------------------
 * Rows. Each takes the scope of the ROW's workspace (scopeFor(db, req, row.workspace_id)).
 * ---------------------------------------------------------------------------------------------- */

function contentInScope(scope, row) {
  if (!scope) return true;
  if (!row) return false;
  if (!row.workspace_id) return true;                       // platform template: readable by everyone
  if (row.workspace_id !== scope.workspaceId) return false;
  return !!row.folder_id && scope.folders.has(row.folder_id);
}
function folderInScope(scope, folderId) { return !scope || (!!folderId && scope.folders.has(folderId)); }
function playlistInScope(scope, row) {
  if (!scope) return true;
  return !!row && row.workspace_id === scope.workspaceId && scope.playlists.has(row.id);
}

function contentAllowed(db, req, row) { return !!row && contentInScope(row.workspace_id ? scopeFor(db, req, row.workspace_id) : null, row); }
function playlistAllowed(db, req, row) { return !!row && playlistInScope(row.workspace_id ? scopeFor(db, req, row.workspace_id) : null, row); }
function folderAllowed(db, req, row) {
  if (!row) return false;
  if (!row.workspace_id) return true;
  return folderInScope(scopeFor(db, req, row.workspace_id), row.id);
}

/*
 * Reviews and version history (routes/approvals.js, routes/revisions.js) name an item by type and id.
 * Content, playlists and slide decks are scoped kinds; a widget or layout is outside every scope.
 */
function reviewItemAllowed(db, req, workspaceId, type, id) {
  const scope = scopeFor(db, req, workspaceId);
  if (!scope) return true;
  if (type === 'playlist') return scope.playlists.has(String(id));
  if (type === 'slide_deck') return scope.decks.has(String(id));
  if (type !== 'content') return false;
  const row = db.prepare('SELECT workspace_id, folder_id FROM content WHERE id = ?').get(String(id));
  return !!row && row.workspace_id === workspaceId && contentInScope(scope, row);
}

/** The same as a condition on `submissions s`. Requests from outside (request_id) are not a scoped kind. */
function submissionSql(scope) {
  if (!scope) return { sql: '', params: [] };
  return {
    sql: ` AND s.request_id IS NULL AND ((s.resource_type = 'playlist' AND s.resource_id IN (SELECT value FROM json_each(?)))
      OR (s.resource_type = 'slide_deck' AND s.resource_id IN (SELECT value FROM json_each(?)))
      OR (s.resource_type = 'content' AND s.resource_id IN (SELECT id FROM content WHERE workspace_id = ? AND folder_id IN (SELECT value FROM json_each(?)))))`,
    params: [JSON.stringify([...scope.playlists]), JSON.stringify([...scope.decks]), scope.workspaceId, JSON.stringify([...scope.folders])],
  };
}

/*
 * What a scoped person may write into a slide deck. The editor always sends the WHOLE document, so
 * what was already in it stays allowed (an admin put it there); anything NEW it points at must be
 * theirs. Returns null, 'content' (answers like an unknown id) or 'refused'.
 *   - Every string of the document is looked at, not a list of known fields, so a field added to
 *     slides later cannot open a hole.
 *   - A widget id is only taken from the deck itself: publish writes the slide INTO the widget its
 *     slide names, so another deck's id would overwrite that deck on every screen that plays it.
 *   - A data source ({{ds:slug.key}}) shows workspace data, and data sources are not a scoped kind.
 */
function deckRefs(doc) {
  const ids = new Set(), sources = new Set();
  let deep = false;
  (function walk(v, depth) {
    if (typeof v === 'string') {
      if (v.length <= 64) ids.add(v);
      for (const m of v.matchAll(/\{\{\s*ds:([^.}|]*)/gi)) sources.add(m[1].trim().toLowerCase());
      return;
    }
    if (v === null || typeof v !== 'object') return;
    if (depth > 24) { deep = true; return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    for (const [k, x] of Object.entries(v)) { walk(k, depth + 1); walk(x, depth + 1); }
  })(doc, 0);
  return { ids, sources, deep };
}
function deckDocRefusal(db, scope, before, after) {
  if (!scope) return null;
  const was = deckRefs(before), now = deckRefs(after);
  if (now.deep) return 'refused';
  if ([...now.sources].some((s) => !was.sources.has(s))) return 'refused';
  const fresh = JSON.stringify([...now.ids].filter((id) => !was.ids.has(id)));
  const content = db.prepare('SELECT id, workspace_id, folder_id FROM content WHERE id IN (SELECT value FROM json_each(?))').all(fresh);
  if (content.some((row) => !contentInScope(scope, row))) return 'content';
  const known = db.prepare(`SELECT 1 FROM widgets WHERE id IN (SELECT value FROM json_each(?))
      UNION ALL SELECT 1 FROM playlists WHERE id IN (SELECT value FROM json_each(?)) LIMIT 1`).get(fresh, fresh);
  return known ? 'refused' : null;
}

/*
 * Publishing a deck publishes its playlist as a whole. When that playlist is not granted and somebody
 * changed it since its last release, the publish would put THEIR unfinished changes on the screens.
 */
function deckPublishRefused(db, req, deck) {
  const scope = deck && deck.workspace_id ? scopeFor(db, req, deck.workspace_id) : null;
  if (!scope || !deck.playlist_id || scope.playlists.has(deck.playlist_id)) return false;
  const pl = db.prepare('SELECT status, workspace_id FROM playlists WHERE id = ?').get(deck.playlist_id);
  return !!pl && pl.workspace_id === deck.workspace_id && pl.status !== 'published';
}

/*
 * Would putting this item's draft live, or throwing it away, change what an ungranted smart playlist
 * picks? A person's own edits were judged when they made them, but the draft may be someone else's
 * (an admin's restore), and the rules may have changed since.
 */
function draftChangesUngranted(db, req, contentId, { discard = false } = {}) {
  const row = db.prepare('SELECT * FROM content WHERE id = ?').get(String(contentId));
  const scope = row && row.workspace_id ? scopeFor(db, req, row.workspace_id) : null;
  if (!scope || !row.draft_json) return false;
  let draft = null;
  try { draft = JSON.parse(row.draft_json); } catch (_) { return true; }
  if (!draft || typeof draft !== 'object') return true;
  const live = { ...row, draft_json: null };
  const drafted = { ...live, ...draft };
  return require('./smart-playlist').ungrantedContentChange(db, scope, [discard ? { row: drafted, live } : { row: live, live: drafted }]);
}

/*
 * SQL to AND onto a list query: '' when not scoped. Bound through json_each, so the number of grants
 * never reaches SQLite's variable limit. `alias` is a fixed table alias from the calling route.
 */
function contentSql(scope, alias = 'c') {
  if (!scope) return { sql: '', params: [] };
  return { sql: ` AND (${alias}.workspace_id IS NULL OR ${alias}.folder_id IN (SELECT value FROM json_each(?)))`, params: [JSON.stringify([...scope.folders])] };
}
function playlistSql(scope, alias = 'p') {
  if (!scope) return { sql: '', params: [] };
  return { sql: ` AND ${alias}.id IN (SELECT value FROM json_each(?))`, params: [JSON.stringify([...scope.playlists])] };
}
function folderSql(scope, alias = 'f') {
  if (!scope) return { sql: '', params: [] };
  return { sql: ` AND (${alias}.workspace_id IS NULL OR ${alias}.id IN (SELECT value FROM json_each(?)))`, params: [JSON.stringify([...scope.folders])] };
}

/* ------------------------------------------------------------------------------------------------
 * The router gate and the tenancy hook.
 * ---------------------------------------------------------------------------------------------- */

function classify(path) {
  if (Object.prototype.hasOwnProperty.call(ROUTERS, path)) return ROUTERS[path];
  return null;
}

/*
 * Mounted by server.js right after resolveTenancy on every router (and by lib/plugins/load.js on
 * plugin routers). Records whether this router is scope aware for lib/tenancy, then refuses a person
 * scoped in the request's workspace on every router that is not. An unknown router counts as refused.
 */
function scopeGate(mountPath, { db: dbOverride } = {}) {
  const c = classify(mountPath);
  const aware = !!c && c.mode === 'aware';
  return function resourceScopeGate(req, res, next) {
    req.scopeMount = { mountPath, aware };
    if (aware || !req.user || !req.workspaceId) return next();
    const db = dbOverride || require('../db/database').db;
    if (scopeFor(db, req, req.workspaceId)) return res.status(403).json(refusedBody());
    next();
  };
}

/*
 * For lib/tenancy reachableContext: is this person scoped in `workspace` while the request is on a
 * router that does not filter by scope? Then the row answers like one that does not exist. A request
 * that never passed scopeGate (an inline route, a socket, a lib call with a hand-made req) counts as
 * not aware: fail closed.
 */
function blockedOutsideAware(db, req, workspace) {
  if (!req || !req.user || !workspace) return false;
  if (req.scopeMount && req.scopeMount.aware) return false;
  return !!scopeFor(db, req, workspace.id);
}

/* ------------------------------------------------------------------------------------------------
 * Member groups: reading and writing a group's scope.
 * ---------------------------------------------------------------------------------------------- */

/* The folders or playlists of one workspace among a JSON list of ids, with their names. */
const NAMED_SQL = Object.freeze({
  content_folder: 'SELECT id, name FROM content_folders WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY name COLLATE NOCASE',
  playlist: 'SELECT id, name FROM playlists WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY name COLLATE NOCASE',
  slide_deck: 'SELECT id, name FROM slide_decks WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY name COLLATE NOCASE',
  screen: 'SELECT id, name FROM devices WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY name COLLATE NOCASE',
});

/** Validates body.scope ({ mode, content_folders?, playlists?, slide_decks?, screens? }) for a group of this workspace. */
function cleanScope(db, workspaceId, raw) {
  if (raw === undefined) return { value: undefined };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'scope must be an object: { mode, content_folders, playlists, slide_decks, screens }' };
  if (!SCOPE_MODES.includes(raw.mode)) return { error: "scope.mode must be 'all' or 'limited'" };
  const out = { mode: raw.mode, content_folders: [], playlists: [], slide_decks: [], screens: [] };
  for (const key of Object.keys(GRANT_KINDS)) {
    const list = raw[key] === undefined ? [] : raw[key];
    if (!Array.isArray(list) || list.some((x) => typeof x !== 'string' || !x || x.length > 64)) return { error: `scope.${key} must be a list of ids` };
    out[key] = [...new Set(list)];
  }
  const total = Object.keys(GRANT_KINDS).reduce((n, key) => n + out[key].length, 0);
  if (total > MAX_GRANTS) return { error: `A group can reach at most ${MAX_GRANTS} folders, playlists, slide decks and screens.` };
  if (out.mode === 'all' && total) {
    return { error: "scope lists folders, playlists, slide decks or screens only when scope.mode is 'limited'" };
  }
  // Every id must be a folder or playlist of THIS workspace. Another workspace's id is the same 400
  // as an unknown one.
  const known = (kind, ids) => new Set(ids.length ? db.prepare(NAMED_SQL[kind]).all(workspaceId, JSON.stringify(ids)).map((r) => r.id) : []);
  const folders = known('content_folder', out.content_folders);
  const bad = out.content_folders.find((id) => !folders.has(id));
  if (bad) return { error: 'scope.content_folders must be folders of this workspace' };
  const pls = known('playlist', out.playlists);
  if (out.playlists.some((id) => !pls.has(id))) return { error: 'scope.playlists must be playlists of this workspace' };
  const decks = known('slide_deck', out.slide_decks);
  if (out.slide_decks.some((id) => !decks.has(id))) return { error: 'scope.slide_decks must be slide decks of this workspace' };
  const screens = known('screen', out.screens);
  if (out.screens.some((id) => !screens.has(id))) return { error: 'scope.screens must be screens of this workspace' };
  return { value: out };
}

function setScope(db, groupId, scope, byUser) {
  db.prepare('UPDATE member_groups SET scope_mode = ? WHERE id = ?').run(scope.mode, groupId);
  db.prepare('DELETE FROM member_group_scopes WHERE group_id = ?').run(groupId);
  const ins = db.prepare('INSERT INTO member_group_scopes (group_id, kind, resource_id, added_by) VALUES (?, ?, ?, ?)');
  for (const [key, kind] of Object.entries(GRANT_KINDS)) for (const id of scope[key]) ins.run(groupId, kind, id, byUser || null);
}

/** A group's scope for the API: { mode, content_folders: [{ id, name }], playlists: [{ id, name }], slide_decks: [{ id, name }], screens: [{ id, name }] }. Deleted grants are left out. */
function groupScopeView(db, group) {
  const mode = group && group.scope_mode === 'limited' ? 'limited' : 'all';
  const out = { mode, content_folders: [], playlists: [], slide_decks: [], screens: [] };
  if (mode !== 'limited') return out;
  let rows = [];
  try { rows = db.prepare('SELECT kind, resource_id FROM member_group_scopes WHERE group_id = ?').all(group.id); } catch (e) { if (!missingSchema(e)) throw e; }
  const ids = (kind) => JSON.stringify(rows.filter((r) => r.kind === kind).map((r) => r.resource_id));
  out.content_folders = db.prepare(NAMED_SQL.content_folder).all(group.workspace_id, ids('content_folder'));
  out.playlists = db.prepare(NAMED_SQL.playlist).all(group.workspace_id, ids('playlist'));
  out.slide_decks = db.prepare(NAMED_SQL.slide_deck).all(group.workspace_id, ids('slide_deck'));
  out.screens = db.prepare(NAMED_SQL.screen).all(group.workspace_id, ids('screen'));
  return out;
}

/** For GET /api/auth/me: what the person reaches in this workspace, or null. */
function describeScope(db, req, workspaceId) {
  const scope = scopeFor(db, req, workspaceId);
  if (!scope) return null;
  const list = (kind, set) => (set.size ? db.prepare(NAMED_SQL[kind]).all(workspaceId, JSON.stringify([...set])) : []);
  return { content_folders: list('content_folder', scope.anchors), playlists: list('playlist', scope.playlists), slide_decks: list('slide_deck', scope.decks), screens: list('screen', scope.screens) };
}

/** Core page ids hidden for a scoped person: every page but SCOPE_PAGES, and Slides or Screens when none is granted. */
function pagesHiddenByScope(corePageIds, scope) {
  const decks = !!(scope && scope.slide_decks && scope.slide_decks.length);
  const screens = !!(scope && scope.screens && scope.screens.length);
  return corePageIds.filter((p) => !SCOPE_PAGES.includes(p) && !(decks && p === DECK_PAGE) && !(screens && p === SCREEN_PAGE));
}

module.exports = {
  SCOPE_MODES, GRANT_KINDS, MAX_GRANTS, SCOPE_PAGES, ROUTERS, APP_ROUTES, AWARE, REFUSED,
  refusedBody, folderRequiredBody, smartPlaylistBody,
  scopeForUser, scopeForUserId, scopeFor, isScoped, scopedAnywhere, scopedWorkspaceIds, membershipChanged, scopesChangedIn, contentUsedOutside, hasLimitedGroups, CONTENT_REFERENCES,
  contentInScope, folderInScope, playlistInScope, contentAllowed, playlistAllowed, folderAllowed,
  contentSql, playlistSql, folderSql, reviewItemAllowed, submissionSql, draftChangesUngranted, deckDocRefusal, deckPublishRefused, DECK_PAGE,
  classify, scopeGate, blockedOutsideAware,
  cleanScope, setScope, groupScopeView, describeScope, pagesHiddenByScope,
};
