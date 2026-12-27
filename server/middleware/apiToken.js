// Public API token auth — a parallel front door to requireAuth, used ONLY on the
// documented public routers (see server.js). A token (Authorization: Bearer st_...)
// authenticates as its owner user, bound to ONE workspace, with a scope
// (read|write|full).
//
// SECURITY MODEL: a token NEVER carries platform/cross-org powers. apiTokenAuth
// forces the effective platform role to 'user', so every PLATFORM_ROLES /
// ELEVATED_ROLES / isPlatformStaff check downstream evaluates false and the token
// acts purely as a workspace member — workspace permissions still come from
// req.workspaceRole (resolved by resolveTenancy from the token's bound workspace),
// exactly as for a JWT session. Combined with mount-by-exclusion (tokens are never
// attached to /api/admin, auth, billing, workspaces, provisioning, status), a token
// cannot reach any privileged surface. #827: the two display-creation routes in server.js
// (POST /api/provision/pair and POST /api/devices/web-player) are the deliberate exceptions,
// each mounted with bearerAuth + requireScope('full'); the /api/provision router stays JWT-only.

const crypto = require('crypto');
const { db } = require('../db/database');
const { requireAuth, isPlatformRole } = require('./auth');

const TOKEN_PREFIX = 'st_';

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Generate a new token string: st_ + 32 random bytes, base64url (~43 chars).
function generateToken() {
  return TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
}

// Display prefix kept in the DB for the UI list (never the secret).
function displayPrefix(token) {
  return token.slice(0, TOKEN_PREFIX.length + 8); // e.g. 'st_a1b2c3d4'
}

// Separate from the row read above so a database without the 3.0 column still authenticates.
function ownerDisabled(userId) {
  try {
    const r = db.prepare('SELECT disabled_at FROM users WHERE id = ?').get(userId);
    return !!(r && r.disabled_at);
  } catch (e) {
    if (/no such column: disabled_at/i.test(e.message)) return false;
    throw e;
  }
}

// Throttle last_used_at writes to at most once/min per token (no write per request).
const lastUsedThrottle = new Map();
function touchLastUsed(tokenId) {
  const now = Date.now();
  if (now - (lastUsedThrottle.get(tokenId) || 0) < 60_000) return;
  lastUsedThrottle.set(tokenId, now);
  try { db.prepare("UPDATE api_tokens SET last_used_at = strftime('%s','now') WHERE id = ?").run(tokenId); } catch { /* best-effort */ }
}

function apiTokenAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const raw = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!raw.startsWith(TOKEN_PREFIX)) {
    return res.status(401).json({ error: 'Invalid API token' });
  }
  const row = db.prepare('SELECT * FROM api_tokens WHERE token_hash = ?').get(hashToken(raw));
  if (!row || row.revoked_at) {
    return res.status(401).json({ error: 'Invalid or revoked API token' });
  }
  const user = db.prepare(
    'SELECT id, email, name, role, auth_provider, avatar_url, plan_id, email_alerts, must_change_password FROM users WHERE id = ?'
  ).get(row.user_id);
  if (!user) return res.status(401).json({ error: 'Token owner not found' });
  // 3.0: an owner deactivated by their organization's identity provider (SCIM) has no API either —
  // a token is the one credential that would otherwise outlive the sessions deactivation ends.
  if (ownerDisabled(row.user_id)) return res.status(401).json({ error: 'Invalid or revoked API token' });
  if (user.must_change_password) {
    return res.status(403).json({ error: 'Token owner must change their password before using the API' });
  }

  // Act AS the owner but with platform powers stripped (role forced to 'user').
  req.user = { ...user, role: 'user' };
  // The token's workspace is authoritative: drop X-Workspace-Id / ?workspace_id so a
  // token can't be steered out of its bound workspace into another the owner happens
  // to have access to (resolveTenancy precedence is header > query > jwt).
  delete req.headers['x-workspace-id'];
  if (req.query) delete req.query.workspace_id;
  req.jwtWorkspaceId = row.workspace_id;   // resolveTenancy scopes to the bound workspace
  req.viaToken = true;
  req.tokenScope = row.scope;
  // The owner's real platform role, kept apart from req.user.role (forced to 'user' above) for the
  // one gate that needs it: requireBillingRead.
  req.tokenOwnerRole = user.role;
  // #73: auto_publish read from the TOKEN ROW (admin-set), so the agency endpoint can
  // never take it from the request body. `|| 0` keeps it fail-safe for any row predating it.
  // #158: upload_folder_id (admin-set) confines agency uploads to a folder subtree; read from
  // the token row, never the request body. `|| null` keeps it fail-safe for pre-#158 rows.
  req.apiToken = { id: row.id, prefix: row.prefix, name: row.name, workspace_id: row.workspace_id, auto_publish: row.auto_publish || 0, upload_folder_id: row.upload_folder_id || null };
  touchLastUsed(row.id);
  if (process.env.SIGNER_SOCKET) require('../lib/content-signing').keyUsed(req, res, raw);   // the key vouches for what it brings in
  next();
}

/*
 * May this token READ things belonging to `workspaceId`? For the few routes that sit in front of
 * the authenticated routers and do their own gate (the content file and thumbnail, which players
 * and <img> tags also use). The same conditions apiTokenAuth and the tenancy layer apply: a live
 * token on the read / write / full ladder, bound to that workspace, whose owner is still enabled,
 * past any forced password change, and still a member there. Never throws; false on any doubt.
 */
function tokenReadsWorkspace(raw, workspaceId) {
  try {
    if (typeof raw !== 'string' || !raw.startsWith(TOKEN_PREFIX) || !workspaceId) return false;
    const row = db.prepare('SELECT id, user_id, workspace_id, scope, revoked_at FROM api_tokens WHERE token_hash = ?').get(hashToken(raw));
    if (!row || row.revoked_at || row.workspace_id !== workspaceId) return false;
    if (!scopeAllows(row.scope, 'read')) return false;            // agency / billing tokens are off the ladder
    const user = db.prepare('SELECT id, must_change_password FROM users WHERE id = ?').get(row.user_id);
    if (!user || user.must_change_password || ownerDisabled(row.user_id)) return false;
    const member = db.prepare('SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(workspaceId, row.user_id);
    if (!member) return false;
    touchLastUsed(row.id);
    // Truthy: who the token answers for (#1192: their scope decides which content it reads).
    return { user_id: row.user_id };
  } catch { return false; }
}

// Front door: token path for "Bearer st_...", else the existing JWT requireAuth
// (unchanged). Used in place of requireAuth on the public routers only.
function bearerAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ' + TOKEN_PREFIX)) return apiTokenAuth(req, res, next);
  return requireAuth(req, res, next);
}

// Scope ordering: read < write < full.
const SCOPE_RANK = { read: 1, write: 2, full: 3 };
function scopeAllows(have, need) {
  return (SCOPE_RANK[have] || 0) >= (SCOPE_RANK[need] || 99);
}

// Method-based scope gate, mounted on the token routers AFTER resolveTenancy.
// JWT sessions pass straight through (their role gates apply). For tokens:
// GET/HEAD -> 'read', any mutation -> 'write'. Operational routes additionally
// apply requireScope('full').
function tokenScopeGate(req, res, next) {
  if (!req.viaToken) return next();
  const need = (req.method === 'GET' || req.method === 'HEAD') ? 'read' : 'write';
  if (!scopeAllows(req.tokenScope, need)) {
    return res.status(403).json({ error: `API token scope '${req.tokenScope}' cannot perform a '${need}' operation` });
  }
  next();
}

// Per-route override for fleet-affecting actions (device/group commands, reboot).
function requireScope(need) {
  return (req, res, next) => {
    if (!req.viaToken) return next();
    if (!scopeAllows(req.tokenScope, need)) {
      return res.status(403).json({ error: `API token scope '${req.tokenScope}' insufficient (need '${need}')` });
    }
    next();
  };
}

// #73: mount seam for capability-restricted ('agency') tokens. SCOPE/off-ladder check ONLY:
// only an agency token reaches the agency router (a read/write/full token or a JWT is
// rejected). The PER-TARGET check CANNOT live here - Express doesn't populate req.params at
// app.use-level middleware (params land at route match, inside the router), so a mount-level
// target check is silently bypassed (the integration bite-suite caught exactly this). The
// target check is router.param('playlistId') in routes/agency.js - it fires WITH the param
// before the handler and can't be skipped by any :playlistId route. Two single-registration,
// drift-proof seams: scope (here) + target (router.param).
function agencyGate(req, res, next) {
  if (!req.viaToken || req.tokenScope !== 'agency') {
    return res.status(403).json({ error: 'agency token required' });
  }
  // ⚠️ RE-CHECK THE OWNER'S ROLE ON EVERY USE. Minting refuses a viewer (routes/tokens.js), but the
  // agency handlers never consult req.workspaceRole, so an owner later DEMOTED to viewer kept an
  // upload/publish credential. resolveTenancy has just resolved the owner's CURRENT role in the
  // bound workspace (role forced to 'user', so actingAs here means org_owner/org_admin only).
  if (!req.actingAs && req.workspaceRole === 'workspace_viewer') {
    return res.status(403).json({ error: "agency token's owner is now read-only in this workspace" });
  }
  // Member groups (#1153): a token follows the person who minted it, at request time, the same way
  // lib/page-access.js writeGate judges their other tokens. An upload writes the Content area, an
  // item the Playlists area; when the owner's groups make that area view only (or hide it), refuse.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const area = agencyWriteArea(req.path);
    if (area) {
      const pa = require('../lib/page-access');
      let access = null;
      try { access = pa.accessForReq(db, req); } catch { access = null; }
      if (pa.writeBlocked(access, area)) return res.status(403).json(pa.readOnlyBody(area));
    }
  }
  next();
}

// The member-group area an agency write belongs to (routes/agency.js): uploads are Content, items
// added to a designated playlist are Playlists. Anything else is a read.
function agencyWriteArea(subPath) {
  const first = String(subPath || '').split('/').filter(Boolean)[0] || '';
  let seg;
  try { seg = decodeURIComponent(first).toLowerCase(); } catch { return 'content'; }
  if (seg === 'content') return 'content';
  if (seg === 'playlists') return 'playlists';
  return null;
}

// #146 BILLING: dual-path gate for GET /api/billing/usage. Authorize if EITHER path holds,
// written as an EXPLICIT OR so neither can lock out the other:
//   (a) a valid API token whose scope is 'billing:read'  (tooling / invoice-time pulls), OR
//   (b) an authenticated platform-admin SESSION (no token) — admins keep read access but
//       are NOT required.
// 'billing:read' is OFF the read/write/full ladder (not in SCOPE_RANK), so tokenScopeGate
// rejects a billing token on every PUBLIC_ROUTER and JWT-only routers reject any st_ token
// (jwt.verify → 401): the scope grants billing-read and NOTHING else.
function requireBillingRead(req, res, next) {
  // Minting needs a platform admin, and so does every use: an owner since demoted keeps no
  // instance-wide billing access through a token made before.
  const viaBillingToken = req.viaToken && req.tokenScope === 'billing:read' && isPlatformRole(req.tokenOwnerRole);
  const viaAdminSession = !req.viaToken && req.user && isPlatformRole(req.user.role);
  if (viaBillingToken || viaAdminSession) return next();
  return res.status(403).json({ error: 'billing read requires a billing:read token or a platform-admin session' });
}

/*
 * QA pass 7 (friction): a token checked at the start of a request can be revoked while the request is
 * still in flight. An agency upload of a few megabytes, revoked a third of the way through, still
 * landed in the library (201); only the next request was refused. Upload paths call this once the
 * bytes have arrived (a single-shot upload, each chunk) and before a resumable upload is finalized,
 * and refuse with TOKEN_REVOKED_BODY. False for anything but an API token.
 * QA pass 8 (verify8-2): a token whose creator was removed from its workspace (or from the
 * organization that gave them access) since the request started is "stopped", not revoked, and is
 * refused here too, by the same rule the organization's token list uses (tenancy.tokenCreatorReaches).
 */
function tokenRevokedSince(req) {
  if (!req || !req.viaToken || !req.apiToken || !req.apiToken.id) return false;
  const row = db.prepare('SELECT user_id, workspace_id, revoked_at FROM api_tokens WHERE id = ?').get(req.apiToken.id);
  if (!row || row.revoked_at || ownerDisabled(row.user_id)) return true;
  const workspace = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(row.workspace_id);
  return !require('../lib/tenancy').tokenCreatorReaches(row.user_id, workspace);
}
const TOKEN_REVOKED_BODY = Object.freeze({ error: 'This API token was revoked while the upload was in progress. Nothing was saved.', code: 'TOKEN_REVOKED' });

module.exports = {
  tokenRevokedSince, TOKEN_REVOKED_BODY,
  tokenReadsWorkspace,
  bearerAuth, apiTokenAuth, tokenScopeGate, requireScope, agencyGate, requireBillingRead,
  hashToken, generateToken, displayPrefix, TOKEN_PREFIX, scopeAllows,
};
