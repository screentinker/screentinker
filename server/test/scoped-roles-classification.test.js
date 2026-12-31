'use strict';

/*
 * #1192 scoped roles: nothing a scoped person can reach is left unclassified (lib/resource-scope.js,
 * docs/scoped-roles.md).
 *
 *   1. Every API router in config/api-surface.js is in ROUTERS: 'aware' (filters every row), 'refused'
 *      (scopeGate answers 403 scope_restricted) or, for the routers mounted without resolveTenancy,
 *      'untenanted'. And server.js mounts scopeGate on every one of them.
 *   2. Every app-level /api route of server.js resolves to a classification (APP_ROUTES or a router),
 *      and an inline route that resolves to a refused router either only passes requests on to it
 *      (a limiter) or mounts scopeGate itself. The inline routes that check for themselves do.
 *   3. Every handler scripts/scope-inventory.js lists resolves to a classified router.
 *   4. Every handler of a scope-aware router is in SCOPE_HANDLERS below with what makes it safe, and its
 *      body uses that check. A new handler on content, folders or playlists fails here until it is.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const surface = require('../config/api-surface');
const rscope = require('../lib/resource-scope');
const inventory = require('../scripts/scope-inventory');

const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* Route files mounted outside the api-surface loops, and where. */
const FILE_MOUNTS = Object.freeze({
  'server.js': '',
  'routes/status.js': '/api/status',
  'routes/corporate-slots.js': '/api/corporate',   // registered on the corporate router (routes/corporate.js)
  'routes/embedded.js': '/api/embedded',
  'routes/player-raster.js': '/api/player',
  'routes/mesh.js': '/api/mesh',
  'routes/mesh-enroll.js': '/api/mesh',
  'routes/media.js': '/media',
  'routes/enroll.js': '/api/enroll',
});

function mountOfFile(rel) {
  if (Object.prototype.hasOwnProperty.call(FILE_MOUNTS, rel)) return FILE_MOUNTS[rel];
  const mod = './' + rel.replace(/\.js$/, '');
  const r = [...surface.PUBLIC_ROUTERS, ...surface.JWT_ONLY_ROUTERS, ...surface.AGENCY_ROUTERS].find((x) => x.mod === mod);
  return r ? r.path : null;
}

/* Longest-prefix classification; APP_ROUTES win a tie (an inline public mount on a router's path). */
function resolve(p) {
  let best = null;
  for (const [table, name] of [[rscope.APP_ROUTES, 'app'], [rscope.ROUTERS, 'router']]) {
    for (const k of Object.keys(table)) {
      const hit = k === '/api' ? p === '/api' : (p === k || p.startsWith(k + '/'));
      if (hit && (!best || k.length > best.key.length)) best = { key: k, from: name, ...table[k] };
    }
  }
  return best;
}

test('every config/api-surface.js router is classified, with a reason, and nothing else is', () => {
  const mounted = new Map();
  for (const r of surface.PUBLIC_ROUTERS) mounted.set(r.path, 'tenant');
  for (const r of surface.AGENCY_ROUTERS) mounted.set(r.path, 'tenant');
  for (const r of surface.JWT_ONLY_ROUTERS) mounted.set(r.path, r.tenancy ? 'tenant' : 'untenanted');
  const missing = [...mounted.keys()].filter((p) => !rscope.ROUTERS[p]);
  assert.deepEqual(missing, [], 'add these routers to lib/resource-scope.js ROUTERS (aware only if every handler filters by scope)');
  for (const [p, kind] of mounted) {
    const c = rscope.ROUTERS[p];
    assert.ok(typeof c.why === 'string' && c.why.length > 8, `${p} needs a reason`);
    if (kind === 'untenanted') assert.equal(c.mode, 'untenanted', `${p} is mounted without resolveTenancy`);
    else assert.ok(c.mode === 'aware' || c.mode === 'refused', `${p}: a tenant router is aware or refused, not ${c.mode}`);
  }
  for (const p of Object.keys(rscope.ROUTERS)) assert.ok(mounted.has(p), `${p} is classified but not mounted`);
  // Exactly these are aware. Making another one aware needs its handlers in SCOPE_HANDLERS.
  assert.deepEqual([...rscope.AWARE].sort(), ['/api/approvals', '/api/content', '/api/folders', '/api/my-screens', '/api/playlists', '/api/revisions', '/api/slide-decks', '/api/white-label']);
});

test('server.js mounts the scope gate on every tenant and agency router, and plugins get it too', () => {
  const s = src('server.js');
  assert.match(s, /const withPageGate = \(r, mw\) => \[mw, scopeGate\(r\), pageGate\(r\), writeGate\(r\)\]/);
  assert.match(s, /for \(const r of PUBLIC_ROUTERS\) \{[\s\S]*?\.\.\.withPageGate\(r, resolveTenancy\)/);
  assert.match(s, /if \(r\.tenancy\) app\.use\(r\.path, [^\n]*withPageGate\(r, gate\(resolveTenancy\)\)/);
  assert.match(s, /for \(const r of AGENCY_ROUTERS\) \{[\s\S]*?app\.use\(r\.path, bearerAuth, resolveTenancy, scopeGate\(r\), agencyGate/);
  assert.match(src('lib/plugins/load.js'), /app\.use\(`\/api\/plugins\/\$\{pluginId\}`, requireAuth, resolveTenancy, require\('\.\.\/resource-scope'\)\.scopeGate\('\/api\/plugins'\), router\)/);
  // lib/tenancy refuses a scoped person a row of their workspace on any router that is not aware.
  assert.match(src('lib/tenancy.js'), /if \(ctx && require\('\.\/resource-scope'\)\.blockedOutsideAware\(db, req, workspace\)\) return null;/);
});

test('every app-level /api route of server.js is classified, and the ones that check for themselves do', () => {
  const s = src('server.js');
  const lines = s.split('\n');
  const re = /\bapp\.(use|get|post|put|patch|delete|all|head)\(\s*(\[[^\]]*\]|['"`][^'"`]*['"`])/g;
  const unclassified = [];
  const ungated = [];
  let m;
  while ((m = re.exec(s))) {
    const raw = m[2];
    const paths = raw.startsWith('[') ? [...raw.matchAll(/['"`]([^'"`]*)['"`]/g)].map((x) => x[1]) : [raw.slice(1, -1)];
    const lineNo = s.slice(0, m.index).split('\n').length;
    const line = lines[lineNo - 1];
    for (const p of paths) {
      if (!/^\/(api|mcp)(\/|$)/.test(p)) continue;
      const c = resolve(p);
      if (!c) { unclassified.push(`server.js:${lineNo} ${p}`); continue; }
      // An inline route on a refused or aware router's path: a limiter or a pass-through in front of
      // the router (which carries the gate), or it mounts the gate itself.
      if (c.from === 'router' && c.mode !== 'untenanted') {
        const passesOn = /rateLimit\(|provisionLimiter\(|saveLimit\(|\(req, res, next\) =>|scopeGate\(/.test(line);
        if (!passesOn) ungated.push(`server.js:${lineNo} ${p}`);
      }
      if (c.from === 'app' && c.mode === 'refused' && c.check && c.check.startsWith('server.js scopeGate')) {
        assert.match(line, /scopeGate\(/, `server.js:${lineNo} ${p} must mount scopeGate`);
      }
    }
  }
  assert.deepEqual(unclassified, [], 'classify these in lib/resource-scope.js APP_ROUTES');
  assert.deepEqual(ungated, [], 'an inline handler on a refused router must mount scopeGate (or be classified in APP_ROUTES)');
  // The inline routes that check for themselves.
  assert.match(s, /function requesterCanAccessContent[\s\S]*?resource-scope'\)\.contentInScope[\s\S]*?rscope\.contentInScope\(rscope\.scopeForUser/);
  const status = src('routes/status.js');
  assert.match(status, /router\.get\('\/export'[\s\S]*?rscope\.scopedAnywhere\(db, userId, u\.role\)[\s\S]*?collectExportData/);
  assert.match(status, /function authenticateImport[\s\S]*?resource-scope'\)\.scopeForUser\(db, userId, sessionRole, ws\.id\)/);
  for (const v of Object.values(rscope.APP_ROUTES)) assert.ok(v.why && ['account', 'device', 'via-api', 'refused', 'aware', 'untenanted'].includes(v.mode), JSON.stringify(v));
});

test('every handler the inventory lists belongs to a classified router', () => {
  const unknown = [];
  for (const h of inventory.inventory()) {
    const rel = h.file.replace(/\\/g, '/');
    const mount = mountOfFile(rel);
    if (mount === null) { unknown.push(`${rel}:${h.line} (file not mounted anywhere known)`); continue; }
    const full = rel === 'server.js' ? h.route : (mount + (h.route === '/' ? '' : h.route));
    const c = resolve(full);
    if (!c) unknown.push(`${rel}:${h.line} ${h.method} ${full}`);
  }
  assert.deepEqual(unknown, [], 'map the file in FILE_MOUNTS or classify the path in lib/resource-scope.js');
});

/*
 * Every handler of the scope-aware routers, by method and path, with what keeps it inside the scope and
 * the code its body must use. `uses` is a pattern the handler's own body must contain.
 */
const READ = { why: 'by id: checkContentRead answers out of scope like an unknown id', uses: /checkContentRead\(/ };
const WRITE = { why: 'by id: checkContentWrite answers out of scope like an unknown id', uses: /checkContentWrite\(/ };
const SESSION = { why: 'an upload session of the active workspace (no content row yet); finalize checks the folder', uses: /uploadSession\.get\(req\.params\.id, req\.workspaceId\)/ };
const PL_READ = { why: 'by id: requirePlaylistRead (loadPlaylistAccess: out of scope = 404)', uses: /requirePlaylistRead/ };
const PL_WRITE = { why: 'by id: requirePlaylistWrite (out of scope = 404; scopedBodyRefusal on the body)', uses: /requirePlaylistWrite/ };
const SUBMISSION = { why: 'by id: loadSubmission answers out of scope like an unknown id', uses: /loadSubmission\(req, res\)/ };
const RESOURCE = { why: 'by type and id: loadResource answers out of scope like an unknown id', uses: /loadResource\(req, res\)/ };
const DECK = { why: 'by id: only a granted deck', uses: /checkDeckAccess\(req, res/ };
const SCOPE_HANDLERS = Object.freeze({
  'routes/content.js': {
    'GET /': { why: 'list and search: contentSql', uses: /rscope\.contentSql\(/ },
    'GET /library-summary': { why: 'counts over the scope', uses: /libraryLib\.summary\(db, req\.workspaceId, rscope\.scopeFor/ },
    'POST /:id/bundle-preview': { why: 'by id: contentAllowed', uses: /rscope\.contentAllowed\(db, req, content\)/ },
    'GET /folders': { why: 'legacy folder names over the scope: contentSql', uses: /rscope\.contentSql\(/ },
    'POST /': { why: 'upload into an in-scope folder only', uses: /scopedFolderRefused\(req, res, folderId\)/ },
    'POST /uploads': { why: 'a session opens into an in-scope folder only', uses: /scopedFolderRefused\(req, res, folderId \|\| null\)/ },
    'HEAD /uploads/:id': SESSION,
    'GET /uploads/:id': SESSION,
    'PATCH /uploads/:id': SESSION,
    'POST /uploads/:id/finalize': { why: 'the session folder is checked again at finalize', uses: /scopedFolderRefused\(req, res, session\.folder_id/ },
    'DELETE /uploads/:id': SESSION,
    'POST /remote': { why: 'bodyFolder: an in-scope folder only', uses: /bodyFolder\(req, res\)/ },
    'POST /youtube': { why: 'bodyFolder', uses: /bodyFolder\(req, res\)/ },
    'POST /hls': { why: 'bodyFolder', uses: /bodyFolder\(req, res\)/ },
    'POST /hold': { why: 'bodyFolder', uses: /bodyFolder\(req, res\)/ },
    'POST /batch/delete': { why: 'every id: contentVisible and contentWritable, before any change', uses: /contentVisible\(req, content\)[\s\S]*contentWritable\(req, content\)/ },
    'POST /batch/move': { why: 'every id, and the target folder in scope', uses: /contentVisible\(req, content\)[\s\S]*rscope\.scopeFor\(db, req, content\.workspace_id\)/ },
    'GET /tags/usage': { why: 'smart playlist names filtered to the scope', uses: /visiblePlaylists\(req,/ },
    'POST /tags/rename': { why: 'refused: it rewrites the whole workspace', uses: /rscope\.isScoped\(db, req, req\.workspaceId\)\) return res\.status\(403\)/ },
    'GET /:id/usage': { why: 'by id, and playlist names filtered to the scope', uses: /checkContentRead\(req, res\)[\s\S]*scope\.playlists\.has/ },
    'POST /batch/tags': { why: 'every id: contentVisible and contentWritable', uses: /contentVisible\(req, content\)[\s\S]*contentWritable\(req, content\)/ },
    'GET /:id/tv-copies': READ,
    'GET /:id/image-as-video-status': READ,
    'POST /:id/image-as-video/retry': WRITE,
    'POST /:id/tv-copies/retry': WRITE,
    'GET /:id': READ,
    'PUT /:id': { why: 'by id, and a new folder in scope', uses: /checkContentWrite\(req, res\)[\s\S]*scope\.folders\.has\(String\(folder_id\)\)/ },
    'PUT /:id/replace': { why: 'replacePreflight and the handler: checkContentWrite', uses: /checkContentWrite\(/ },
    'POST /:id/subtitle': WRITE,
    'GET /:id/audio-tracks': READ,
    'POST /:id/audio-tracks': WRITE,
    'PUT /:id/audio-tracks/:lang': WRITE,
    'DELETE /:id/audio-tracks/:lang': WRITE,
    'GET /:id/locations': READ,
    'DELETE /:id': WRITE,
  },
  'routes/folders.js': {
    'GET /': { why: 'the tree over the scope; anchors shown as roots', uses: /rscope\.folderSql\(scope, 'f'\)/ },
    'POST /': { why: 'only under an in-scope folder', uses: /rscope\.isScoped\(db, req, req\.workspaceId\)\) return res\.status\(403\)[\s\S]*accessibleFolder\(req, parentId, true\)/ },
    'PUT /:id': { why: 'in scope, not an anchor, never to the root', uses: /accessibleFolder\(req, req\.params\.id, true\)[\s\S]*anchors\.has\(folder\.id\)[\s\S]*access\.scope\) return res\.status\(403\)/ },
    'DELETE /:id': { why: 'in scope and not an anchor', uses: /accessibleFolder\(req, req\.params\.id, true\)[\s\S]*anchors\.has\(access\.row\.id\)/ },
  },
  'routes/playlists.js': {
    'GET /': { why: 'list: playlistSql', uses: /rscope\.playlistSql\(/ },
    'POST /': { why: 'refused: a new playlist is in no grant', uses: /rscope\.isScoped\(db, req, req\.workspaceId\)\) return res\.status\(403\)/ },
    'POST /smart-preview': { why: 'refused: rules select across the workspace', uses: /rscope\.isScoped\(db, req, req\.workspaceId\)\) return res\.status\(403\)/ },
    'GET /:id': PL_READ,
    'GET /:id/layout-zone-map': PL_READ,
    'GET /:id/preview-payload': PL_READ,
    'PUT /:id': PL_WRITE,
    'POST /:id/publish': PL_WRITE,
    'POST /:id/discard': PL_WRITE,
    'DELETE /:id': { why: 'refused: a granted playlist is the admin\'s anchor', uses: /requirePlaylistWrite[\s\S]*if \(req\.playlistScope\) return res\.status\(403\)/ },
    'GET /:id/items': PL_READ,
    'GET /:id/items/:itemId/schedules': PL_READ,
    'PUT /:id/items/:itemId/schedules': PL_WRITE,
    'POST /:id/items': PL_WRITE,
    'PUT /:id/items/:itemId': PL_WRITE,
    'DELETE /:id/items/:itemId': PL_WRITE,
    'POST /:id/items/:itemId/duplicate': PL_WRITE,
    'POST /:id/items/selection': PL_WRITE,
    'POST /:id/items/bulk': PL_WRITE,
    'POST /:id/items/reorder': PL_WRITE,
    'POST /:id/assign': { why: 'refused: screens are not scoped yet', uses: /requirePlaylistAssign[\s\S]*if \(req\.playlistScope\) return res\.status\(403\)/ },
  },
  'routes/approvals.js': {
    'GET /settings': { why: 'no members or reviewers; counts over the scope', uses: /reviewers: \[\], eligible: \[\], pending_submissions: approvals\.queue\(db, req\.workspaceId, \{ scope \}\)/ },
    'PUT /settings': { why: 'workspace admins only, and an admin is never scoped', uses: /requireWorkspaceAdmin/ },
    'GET /queue': { why: 'the list over the scope', uses: /scope: rscope\.scopeFor\(db, req, req\.workspaceId\)/ },
    'GET /mine': { why: 'their own, over the scope they have now', uses: /scope: rscope\.scopeFor\(db, req, req\.workspaceId\)/ },
    'POST /submit': { why: 'the item by type and id', uses: /rscope\.reviewItemAllowed\(db, req, req\.workspaceId, type, id\)/ },
    'GET /:id': { why: 'loadSubmission, and no pool names', uses: /loadSubmission\(req, res\)[\s\S]*rscope\.isScoped\(db, req, s\.workspace_id\) \? null : poolSummary/ },
    'POST /:id/withdraw': SUBMISSION,
    'POST /:id/approve': SUBMISSION,
    'POST /:id/request-changes': SUBMISSION,
    'POST /:id/publish': { why: 'loadSubmission, and the smart playlists outside the scope', uses: /loadSubmission\(req, res\)[\s\S]*draftChangesUngranted/ },
  },
  // Only the look of the dashboard: a limited person saw the default name and colours instead of the brand.
  'routes/white-label.js': {
    'GET /': { why: 'name, logo and colours of the active workspace, no items', uses: /resolveBranding\(db, \{ workspaceId: req\.workspaceId \|\| null \}\)/ },
    'GET /domain/:domain': { why: 'the public fields the sign-in page shows to anyone', uses: /publicBranding\(/ },
    'POST /': { why: 'workspace admins only, and an admin is never scoped', uses: /requireWorkspaceAdmin/ },
  },
  'routes/my-screens.js': {
    'GET /': { why: 'the granted screens, and playlist names of theirs only', uses: /limited[\s\S]*JSON\.stringify\(\[\.\.\.scope\.screens\]\)[\s\S]*present\(r, scope\)/ },
    'PUT /:id/playlist': { why: 'a granted screen and a granted playlist', uses: /limited[\s\S]*scope\.screens\.has\([\s\S]*scope\.playlists\.has\(/ },
  },
  'routes/slide-decks.js': {
    'GET /fonts': { why: 'the typefaces of the workspace, which screens fetch without a login', uses: /fontsForWorkspace\(req\.workspaceId\)/ },
    'GET /qr-preview': { why: 'draws a code from the request alone, no rows', uses: /slideRender\.qrSvg\(/ },
    'GET /': { why: 'the granted decks', uses: /filter\(\(d\) => !scope \|\| scope\.decks\.has\(d\.id\)\)/ },
    'POST /': { why: 'refused: a new deck is in nobody\'s scope', uses: /rscope\.isScoped\(db, req, req\.workspaceId\)\) return res\.status\(403\)/ },
    'GET /:id': DECK,
    'POST /:id/duplicate': { why: 'refused, after the 404', uses: /checkDeckAccess\(req, res\)[\s\S]*rscope\.isScoped\(db, req, deck\.workspace_id\)\) return res\.status\(403\)/ },
    'PUT /:id': { why: 'by id, and what the document points at', uses: /checkDeckAccess\(req, res, true\)[\s\S]*refuseOutsideScope\(req, res, deck, req\.body\.doc, doc\)/ },
    'POST /:id/preview-session': { why: 'by id, and what the unsaved document points at', uses: /checkDeckAccess\(req, res\)[\s\S]*refuseOutsideScope\([\s\S]*slidePreview\.create\(/ },
    'GET /preview-session/:sid/preview-payload': { why: 'their own preview, of a deck they still reach', uses: /s\.userId !== req\.user\.id[\s\S]*checkDeckAccess\(req, res\)/ },
    'POST /:id/publish': { why: 'by id; the playlist\'s own unpublished changes are checked in releaseSlideDeck', uses: /checkDeckAccess\(req, res, true\)[\s\S]*releaseSlideDeck\(/ },
    'DELETE /:id': { why: 'refused, after the 404', uses: /checkDeckAccess\(req, res, true\)[\s\S]*rscope\.isScoped\(db, req, deck\.workspace_id\)\) return res\.status\(403\)/ },
  },
  'routes/revisions.js': {
    'GET /:type/:id': RESOURCE,
    'GET /:type/:id/:rev': RESOURCE,
    'GET /:type/:id/:rev/diff': RESOURCE,
    'GET /:type/:id/:rev/file': RESOURCE,
    'GET /:type/:id/:rev/render': RESOURCE,
    'POST /:type/:id/:rev/restore': { why: 'refused: an old version can hold what is outside the scope', uses: /rscope\.isScoped\(db, req, req\.workspaceId\)\) return res\.status\(403\)/ },
    'POST /:type/:id/publish-draft': { why: 'loadResource, and the smart playlists outside the scope', uses: /loadResource\(req, res\)[\s\S]*draftChangesUngranted/ },
    'POST /:type/:id/discard-draft': { why: 'loadResource, and the smart playlists outside the scope', uses: /loadResource\(req, res\)[\s\S]*draftChangesUngranted/ },
  },
});

test('every handler of a scope-aware router is classified, and uses its check', () => {
  const fileOf = { '/api/content': 'routes/content.js', '/api/folders': 'routes/folders.js', '/api/playlists': 'routes/playlists.js', '/api/approvals': 'routes/approvals.js', '/api/revisions': 'routes/revisions.js', '/api/slide-decks': 'routes/slide-decks.js', '/api/my-screens': 'routes/my-screens.js', '/api/white-label': 'routes/white-label.js' };
  assert.deepEqual(Object.keys(fileOf).sort(), [...rscope.AWARE].sort());
  for (const rel of Object.values(fileOf)) {
    const table = SCOPE_HANDLERS[rel];
    const seen = new Set();
    for (const h of inventory.allHandlers(path.join(ROOT, rel))) {
      const key = `${h.method} ${h.route}`;
      seen.add(key);
      const c = table[key];
      assert.ok(c, `${rel}:${h.line} ${key} is not in SCOPE_HANDLERS: say what keeps it inside a person's scope (lib/resource-scope.js)`);
      assert.match(h.body, c.uses, `${rel}:${h.line} ${key} should use: ${c.why}`);
    }
    for (const key of Object.keys(table)) assert.ok(seen.has(key), `${rel}: SCOPE_HANDLERS lists ${key}, which no longer exists`);
  }
  // The helpers every by-id route goes through check the scope of the ROW's workspace.
  const content = src('routes/content.js');
  for (const fn of ['checkContentRead', 'checkContentWrite', 'contentWritable', 'contentVisible']) {
    const body = content.slice(content.indexOf(`function ${fn}(`), content.indexOf('\n}\n', content.indexOf(`function ${fn}(`)));
    assert.match(body, /rscope\.contentAllowed\(db, req, content\)/, `${fn} checks the scope`);
  }
  const pl = src('routes/playlists.js');
  const load = pl.slice(pl.indexOf('function loadPlaylistAccess('), pl.indexOf('\n}\n', pl.indexOf('function loadPlaylistAccess(')));
  assert.match(load, /rscope\.scopeFor\(db, req, playlist\.workspace_id\)/);
  assert.match(load, /scopedBodyRefusal\(scope, req\.body\)/);
  assert.match(src('routes/approvals.js'), /function loadSubmission[\s\S]*?s\.request_id \|\| !rscope\.reviewItemAllowed\(db, req, s\.workspace_id[\s\S]*?\|\| outside\)/);
  assert.match(src('routes/revisions.js'), /function loadResource[\s\S]*?!rscope\.reviewItemAllowed\(db, req, req\.workspaceId, type, id\)/);
  const folders = src('routes/folders.js');
  assert.match(folders, /function accessibleFolder[\s\S]*?rscope\.scopeFor\(db, req, row\.workspace_id\)[\s\S]*?scope\.folders\.has\(row\.id\)/);
});
