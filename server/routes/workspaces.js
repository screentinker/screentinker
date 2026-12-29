const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const crypto = require('crypto');
const { db } = require('../db/database');
const { canAdminWorkspace, canAccessWorkspace } = require('../lib/permissions');
const { resourceAccess } = require('../lib/tenancy');
const { isPlatformRole, isPlatformStaff } = require('../middleware/auth');
const go2rtc = require('../lib/go2rtc');
const orgWebrtc = require('../lib/org-webrtc');   // #talk: per-org talk flag + ICE override
const { ALLOWED_COMMANDS, deliverCommand, validateCommand } = require('../lib/device-command');
const appConfig = require('../config');
const replicaProxy = require('../lib/replica-proxy');
const lanFence = require('../lib/lan-fence');
const { logActivity, getClientIp } = require('../services/activity');
const { sendEmail } = require('../services/email');
const { releaseWorkspaceMember } = require('../lib/user-deletion');

// Workspace management routes. Operates on a target workspace specified by
// URL param, NOT the caller's currently active workspace - so this router
// does NOT use resolveTenancy. Permission is gated via canAdminWorkspace() /
// canAccessWorkspace() which evaluate against the target workspace, not
// req.workspaceRole.

const NAME_MAX = 80;
const SLUG_MAX = 60;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Markup characters are not legal here. The looser form admitted < > " ' and an admin-
// chosen email became stored XSS in the platform admin's user list.
const EMAIL_RE = /^[^\s@<>"'`\\;,()\[\]]+@[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)+$/;
const WORKSPACE_ROLES = ['workspace_admin', 'workspace_editor', 'workspace_viewer'];
const WIDGET_SANDBOX_CONFIRM_PHRASE = 'I understand I am enabling a security hole';

// Operational policy - env-configurable with conservative defaults. Restart
// required to take effect. The guarded parseInt rejects garbage strings
// (e.g. INVITE_RATE_LIMIT_PER_HOUR=fifty) so an operator typo surfaces as
// "default fired" rather than silently sticking. Future cleanup: DB-backed
// platform_settings + admin UI for runtime tuning; env vars become fallback
// defaults when that lands. See handoff doc.
const INVITE_RATE_LIMIT_PER_HOUR = (() => {
  const parsed = parseInt(process.env.INVITE_RATE_LIMIT_PER_HOUR, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 50;
})();
const INVITE_EXPIRY_DAYS = (() => {
  const parsed = parseInt(process.env.INVITE_EXPIRY_DAYS, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 7;
})();

/*
 * Scale-out (docs/scale-out.md): this router acts on a URL-param workspace, not the caller's active
 * one, so it does not run behind resolveTenancy — and so it is the one JWT router that could become
 * a second writer for a COPIED workspace (origin_node_id set). The same interception the resolver
 * does happens here, on every mutating route that names a workspace: the request is forwarded to
 * the primary (or refused with 409 when PRIMARY_URL is unset) and nothing is applied locally.
 * router.param runs before route-level middleware, so a text/multipart body is still an intact
 * stream when it is proxied. Membership and invite changes count: a copied workspace's members are
 * the primary's rows too. test_copied_workspace_rows_are_never_mutated_on_a_replica holds this.
 */
router.param('id', (req, res, next, id) => {
  if (!replicaProxy.isMutating(req)) return next();
  let ws = null;
  try { ws = db.prepare('SELECT id, origin_node_id FROM workspaces WHERE id = ?').get(id); } catch (e) { /* fall through to the handler's 404 */ }
  if (ws && replicaProxy.shouldIntercept(req, ws)) return replicaProxy.proxyToPrimary(req, res, appConfig);
  next();
});

/** An organization is a copy when any of its workspaces is — organizations arrive by the same replication. */
function isCopiedOrganization(organizationId) {
  return !!db.prepare('SELECT 1 FROM workspaces WHERE organization_id = ? AND origin_node_id IS NOT NULL LIMIT 1').get(organizationId);
}

/*
 * How many workspaces one organization may create.
 *
 * Not a plan limit — the plans table has no such column, and inventing one here would put a
 * billing decision in a routes file. This is a runaway guard: without any cap, a scripted caller
 * can mint workspaces until the switcher is unusable and the /me query that lists them is the
 * slowest thing on the dashboard. Same env-configurable shape as the invite limits above.
 */
const MAX_WORKSPACES_PER_ORG = (() => {
  const parsed = parseInt(process.env.MAX_WORKSPACES_PER_ORG, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 25;
})();

/*
 * GET /target-orgs — the organizations this caller is allowed to create a workspace inside.
 *
 * Lifted out of GET /api/auth/me so the dashboard's every-page-load /me response stays light: a
 * hosted instance can carry hundreds of tenants, and only the workspace-create modal needs the full
 * list. Returning it lazily keeps the per-request payload to the few rows the modal actually reads.
 *
 * Same authorization rule as the create route's resolveTargetOrg:
 *   - Platform admin (isPlatformRole): every organization on the server — the create route allows a
 *     platform admin to land a workspace in any tenant, so anything less would force them to type an
 *     org id blind, and the picker is the one place that guesswork lives.
 *   - Otherwise: only organizations where the caller holds org_owner or org_admin. An ordinary
 *     org_member cannot create siblings, so including those orgs would be a lie about what Save does.
 *
 * Empty array is a real answer — it means "you administer no organization", which the modal renders
 * as a disabled Save. A null/undefined orgId field in /me is now (since the lift) the only way to
 * detect "this caller is from an older session", and the modal handles that as "let the server
 * resolve", preserving the pre-multi-org behaviour.
 *
 * Mounted BEFORE /:id/* so the literal "target-orgs" path is not eaten by the URL-param routes
 * below; router.param('id') only fires on mutating requests anyway, but being explicit is cheaper
 * than re-debugging it later.
 */
router.get('/target-orgs', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  const rows = isPlatformRole(req.user.role)
    ? db.prepare(`SELECT id, name, 'platform_admin' AS role FROM organizations ORDER BY name COLLATE NOCASE`).all()
    : db.prepare(`
        SELECT o.id, o.name, om.role
          FROM organizations o
          JOIN organization_members om ON om.organization_id = o.id
         WHERE om.user_id = ? AND om.role IN ('org_owner', 'org_admin')
         ORDER BY o.name COLLATE NOCASE
      `).all(req.user.id);
  res.json(rows);
});

/*
 * Which organization a create lands in.
 *
 * ⚠️ NEVER THE BODY ALONE. `organization_id` is honoured only after confirming the caller actually
 * administers that org — otherwise this endpoint mints a workspace inside somebody else's tenant,
 * and every workspace-scoped route downstream would treat it as legitimately theirs.
 *
 * With no id supplied we resolve it from membership, which is the normal case: one org, one
 * owner. Several orgs and no id is AMBIGUOUS and says so rather than guessing — picking "the first
 * one" would silently create the workspace in the wrong tenant.
 */
const ORG_ADMIN_NEEDED_TO_CREATE = "Only an organization owner or admin can create a workspace. Ask your organization's owner or an org admin to make you an org admin (Members > Whole organization).";
function resolveTargetOrg(req) {
  const requested = req.body && req.body.organization_id ? String(req.body.organization_id) : null;

  if (requested) {
    const org = db.prepare('SELECT id FROM organizations WHERE id = ?').get(requested);
    if (!org) return { error: { status: 404, message: 'Organization not found' } };
    if (isPlatformRole(req.user.role)) return { organizationId: org.id };
    const om = db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?')
      .get(org.id, req.user.id);
    if (!om || (om.role !== 'org_owner' && om.role !== 'org_admin')) {
      return { error: { status: 403, message: 'You do not administer that organization' } };
    }
    return { organizationId: org.id };
  }

  const owned = db.prepare(
    "SELECT organization_id FROM organization_members WHERE user_id = ? AND role IN ('org_owner','org_admin')"
  ).all(req.user.id);
  if (owned.length === 1) return { organizationId: owned[0].organization_id };
  if (owned.length === 0) {
    // #970: say who can grant it, and where; the role is changed in Members > Whole organization.
    return { error: { status: 403, message: ORG_ADMIN_NEEDED_TO_CREATE, code: 'ORG_ADMIN_REQUIRED' } };
  }
  return { error: { status: 400, message: 'You administer more than one organization — specify organization_id' } };
}

/*
 * Create a workspace inside an organization the caller administers.
 *
 * ⚠️ ORG-LEVEL, SO IT NEEDS AN ORG ROLE. A workspace_admin administers ONE workspace; letting that
 * mint siblings would let a delegated editor grow the tenant they were given a corner of. Same
 * reasoning the org security-settings route already applies.
 *
 * The creator is added as workspace_admin, or they would create a workspace they cannot administer
 * and cannot invite anyone into — reachable only via their org role, which is a confusing half-state
 * for anyone who is org_admin today and not tomorrow.
 */
router.post('/', (req, res) => {
  const target = resolveTargetOrg(req);
  if (target.error) return res.status(target.error.status).json({ error: target.error.message, ...(target.error.code ? { code: target.error.code } : {}) });
  const organizationId = target.organizationId;
  // A new workspace inside a copied organization is the primary's to create (see router.param above).
  if (isCopiedOrganization(organizationId)) return replicaProxy.proxyToPrimary(req, res, appConfig);

  // Same rule as PATCH (QA verify6-3): an object or array is refused, not stored as "[object Object]".
  const { notTextField, notTextBody } = require('../lib/api-errors');
  const badText = notTextField(req.body, ['name', 'slug']);
  if (badText) return res.status(400).json(notTextBody(badText));
  const name = String((req.body && req.body.name) || '').trim();
  if (!name) return res.status(400).json({ error: 'Name is required' });
  if (name.length > NAME_MAX) return res.status(400).json({ error: `Name must be ${NAME_MAX} characters or fewer` });

  let slug = null;
  if (req.body && req.body.slug !== undefined && String(req.body.slug).trim() !== '') {
    slug = String(req.body.slug).trim().toLowerCase();
    if (slug.length > SLUG_MAX) return res.status(400).json({ error: `Slug must be ${SLUG_MAX} characters or fewer` });
    if (!SLUG_RE.test(slug)) {
      return res.status(400).json({ error: 'Slug must be lowercase letters, digits, and hyphens (no leading/trailing/double hyphens)' });
    }
  }

  const existing = db.prepare('SELECT COUNT(*) AS c FROM workspaces WHERE organization_id = ?').get(organizationId);
  if (existing.c >= MAX_WORKSPACES_PER_ORG) {
    return res.status(409).json({ error: `This organization already has the maximum of ${MAX_WORKSPACES_PER_ORG} workspaces` });
  }

  const id = crypto.randomUUID();
  try {
    db.transaction(() => {
      db.prepare('INSERT INTO workspaces (id, organization_id, name, slug, created_by) VALUES (?, ?, ?, ?, ?)')
        .run(id, organizationId, name, slug, req.user.id);
      db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')")
        .run(id, req.user.id);
    })();
  } catch (e) {
    if (e.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE/i.test(e.message)) {
      return res.status(409).json({ error: 'Slug already used in this organization' });
    }
    throw e;
  }

  // Attribute the audit row to the workspace that was just created, not to whatever the caller
  // happened to be looking at — this router has no resolveTenancy, so nothing else would.
  req.workspaceId = id;
  logActivity(req.user.id, 'workspace_created', `Created workspace "${name}"`, null, getClientIp(req), id);

  const created = db.prepare('SELECT id, name, slug, organization_id, created_at FROM workspaces WHERE id = ?').get(id);
  res.status(201).json({ ...created, can_admin: true });
});

// Rename a workspace. MVP scope: name + slug only. Permission: platform_admin,
// org_owner/admin of the parent org, or workspace_admin of the target ws.
router.patch('/:id', (req, res) => {
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.params.id);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  if (!canAdminWorkspace(db, req.user, ws)) {
    return res.status(403).json({ error: 'Admin access required' });
  }

  // Stamp the target workspace_id so activityLogger captures the right
  // tenant attribution. This route doesn't use resolveTenancy (operates on
  // a URL-param target, not the caller's active workspace), so req.workspaceId
  // would otherwise be undefined and the audit row would have NULL workspace.
  req.workspaceId = ws.id;

  const updates = [];
  const values = [];

  if (req.body.name !== undefined) {
    if (require('../lib/api-errors').notTextField(req.body, ['name']) || req.body.name === null) {
      return res.status(400).json({ error: 'name must be text', field: 'name' });
    }
    const name = String(req.body.name).trim();
    if (!name) return res.status(400).json({ error: 'Name cannot be empty' });
    if (name.length > NAME_MAX) return res.status(400).json({ error: `Name must be ${NAME_MAX} characters or fewer` });
    updates.push('name = ?');
    values.push(name);
  }

  if (req.body.slug !== undefined) {
    // A list (["a"] would pass as "a") or an object is refused like name is (QA verify6-3).
    if (require('../lib/api-errors').notTextField(req.body, ['slug'])) return res.status(400).json({ error: 'slug must be text', field: 'slug' });
    // Empty string -> NULL (workspace has no slug). Otherwise normalize +
    // validate against the URL-safe segment pattern.
    const raw = String(req.body.slug || '').trim().toLowerCase();
    if (raw === '') {
      updates.push('slug = NULL');
    } else {
      if (raw.length > SLUG_MAX) return res.status(400).json({ error: `Slug must be ${SLUG_MAX} characters or fewer` });
      if (!SLUG_RE.test(raw)) {
        return res.status(400).json({ error: 'Slug must be lowercase letters, digits, and hyphens (no leading/trailing/double hyphens)' });
      }
      updates.push('slug = ?');
      values.push(raw);
    }
  }

  // #go2rtc: opt this workspace into live video. Off by default; only meaningful when the server
  // master switch (LIVE_VIDEO_ENABLED) is also on. Admin-gated by the canAdminWorkspace check above.
  if (req.body.live_video_enabled !== undefined) {
    updates.push('live_video_enabled = ?');
    values.push(req.body.live_video_enabled ? 1 : 0);
  }

  if (updates.length === 0) {
    return res.status(400).json({ error: 'No fields to update' });
  }

  updates.push("updated_at = strftime('%s','now')");
  values.push(req.params.id);

  try {
    db.prepare(`UPDATE workspaces SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  } catch (e) {
    if (e.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE/i.test(e.message)) {
      return res.status(409).json({ error: 'Slug already used in this organization' });
    }
    throw e;
  }

  const updated = db.prepare('SELECT id, name, slug, organization_id, live_video_enabled FROM workspaces WHERE id = ?').get(req.params.id);
  res.json(updated);
});

// Organization security settings for the workspace's parent org.
// Update is restricted to org_owner/org_admin (or platform admin); workspace_admin
// alone is intentionally insufficient for this org-wide security switch.
router.put('/:id/security-settings', (req, res) => {
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.params.id);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  if (!canAdminWorkspace(db, req.user, ws)) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  const isPlatformAdmin = isPlatformRole(req.user.role);
  const orgMember = db.prepare(
    'SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?'
  ).get(ws.organization_id, req.user.id);
  const isOrgAdmin = !!(orgMember && (orgMember.role === 'org_owner' || orgMember.role === 'org_admin'));
  if (!isPlatformAdmin && !isOrgAdmin) {
    return res.status(403).json({ error: 'Organization admin required' });
  }

  if (typeof req.body?.widgetSandboxIsolationDisabled !== 'boolean') {
    return res.status(400).json({ error: 'widgetSandboxIsolationDisabled must be boolean' });
  }
  const next = req.body.widgetSandboxIsolationDisabled ? 1 : 0;
  /*
   * Self-hosted only. With isolation off, a widget runs as THIS server's origin, the origin whose
   * localStorage holds every dashboard session. On a hosted instance that origin is shared by every
   * tenant, so one org switching it off could lift another org's (or a platform admin's) session by
   * getting them to open a widget's /render link. A self-hosted operator owns the whole origin.
   */
  if (next === 1 && !appConfig.selfHosted) {
    return res.status(403).json({ error: 'Turning off widget sandbox isolation is only available on self-hosted installs', code: 'WIDGET_ISOLATION_SELF_HOSTED_ONLY' });
  }
  if (next === 1) {
    const typed = String(req.body?.confirmationPhrase || '').trim();
    if (typed !== WIDGET_SANDBOX_CONFIRM_PHRASE) {
      return res.status(400).json({ error: 'Exact confirmation phrase required' });
    }
  }

  const current = db.prepare(
    'SELECT COALESCE(widget_sandbox_isolation_disabled, 0) AS v FROM organizations WHERE id = ?'
  ).get(ws.organization_id);
  db.prepare(
    "UPDATE organizations SET widget_sandbox_isolation_disabled = ?, updated_at = strftime('%s','now') WHERE id = ?"
  ).run(next, ws.organization_id);

  /*
   * The setting changes two things a screen already holds: the sandbox the player frames each widget
   * in (widget_allow_same_origin in the payload) and the sandbox baked into a webpage widget's render
   * page, which a player caches for a year under ?rev=<updated_at>. Without a rev bump and a push,
   * turning isolation off changed nothing on screen (a page that needs its own origin, e.g. one
   * that reads localStorage, stayed white) until each widget happened to be edited.
   */
  let bumped = 0;
  if (!current || Number(current.v || 0) !== next) {
    try {
      const ids = db.prepare('SELECT id FROM widgets WHERE workspace_id IN (SELECT id FROM workspaces WHERE organization_id = ?)')
        .all(ws.organization_id).map((r) => r.id);
      if (ids.length) {
        bumped = db.prepare(
          "UPDATE widgets SET updated_at = strftime('%s','now') WHERE workspace_id IN (SELECT id FROM workspaces WHERE organization_id = ?)"
        ).run(ws.organization_id).changes || 0;
        const io = req.app.get('io');
        if (io) {
          const { devicesPlayingWidget } = require('../lib/devices-playing');
          const { buildPlaylistPayload } = require('../ws/deviceSocket');
          const commandQueue = require('../lib/command-queue');
          const devices = new Set();
          for (const id of ids) for (const d of devicesPlayingWidget(id)) devices.add(d);
          for (const d of devices) commandQueue.queueOrEmitPlaylistUpdate(io.of('/device'), d, buildPlaylistPayload);
        }
      }
    } catch (e) { console.warn(`[widget-sandbox] refresh after toggle failed: ${e && e.message}`); }
  }

  req.workspaceId = ws.id; // stamp tenant for activityLogger row
  logActivity(
    req.user.id,
    'org_widget_sandbox_isolation_setting_changed',
    `organization_id=${ws.organization_id} widgetSandboxIsolationDisabled=${next} widgetsBumped=${bumped}`,
    null,
    getClientIp(req),
    ws.id
  );

  res.json({
    organization_id: ws.organization_id,
    widgetSandboxIsolationDisabled: !!next,
    changed: !!current && Number(current.v || 0) !== next,
    widgetsBumped: bumped,
  });
});

// #790 live field patch (beta): org-wide toggle set through a workspace-scoped admin route, gated
// exactly like security-settings above (org_owner/org_admin or platform admin). When it flips, the
// RENDER of data-source-bound slide/template widgets changes (they gain or lose the patch agent and
// field markers), so bump their revision to force players to re-fetch the new shape. The value also
// rides on current_organization (getMe) for the Settings toggle.
router.put('/:id/live-field-patch', (req, res) => {
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.params.id);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  if (!canAdminWorkspace(db, req.user, ws)) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  const isPlatformAdmin = isPlatformRole(req.user.role);
  const orgMember = db.prepare(
    'SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?'
  ).get(ws.organization_id, req.user.id);
  const isOrgAdmin = !!(orgMember && (orgMember.role === 'org_owner' || orgMember.role === 'org_admin'));
  if (!isPlatformAdmin && !isOrgAdmin) {
    return res.status(403).json({ error: 'Organization admin required' });
  }

  if (typeof req.body?.liveFieldPatch !== 'boolean') {
    return res.status(400).json({ error: 'liveFieldPatch must be boolean' });
  }
  const next = req.body.liveFieldPatch ? 1 : 0;
  const current = db.prepare(
    'SELECT COALESCE(live_field_patch, 0) AS v FROM organizations WHERE id = ?'
  ).get(ws.organization_id);
  db.prepare(
    "UPDATE organizations SET live_field_patch = ?, updated_at = strftime('%s','now') WHERE id = ?"
  ).run(next, ws.organization_id);

  // The render shape of data-source-bound slide/template widgets depends on this flag, so advance
  // their revision in this org (a '{{ds:' config in a workspace of this org) to republish them.
  let bumped = 0;
  if (!current || Number(current.v || 0) !== next) {
    try {
      const r = db.prepare(
        `UPDATE widgets SET updated_at = strftime('%s','now')
           WHERE widget_type IN ('slide','template')
             AND config LIKE '%{{ds:%'
             AND workspace_id IN (SELECT id FROM workspaces WHERE organization_id = ?)`
      ).run(ws.organization_id);
      bumped = r.changes || 0;
    } catch (_) { /* a bump failure must not fail the toggle; next natural render still corrects */ }
  }

  req.workspaceId = ws.id; // stamp tenant for the activity row
  logActivity(
    req.user.id,
    'org_live_field_patch_setting_changed',
    `organization_id=${ws.organization_id} liveFieldPatch=${next} widgetsBumped=${bumped}`,
    null,
    getClientIp(req),
    ws.id
  );
  res.json({ organization_id: ws.organization_id, liveFieldPatch: !!next, widgetsBumped: bumped });
});

// Organization PDF import resolution for the workspace's parent org. Org-wide (stored on
// organizations.pdf_max_edge), set through a workspace-scoped admin route exactly like the
// security switch above, and restricted the same way: org_owner/org_admin or platform admin.
// The client reads the current value from current_organization (getMe) and hands it to the
// browser PDF renderer, so raising the quality needs no local patch on a self-hosted install.
const PDF_MAX_EDGE_ALLOWED = [1920, 2560, 3840];
router.put('/:id/pdf-settings', (req, res) => {
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.params.id);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  if (!canAdminWorkspace(db, req.user, ws)) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  const isPlatformAdmin = isPlatformRole(req.user.role);
  const orgMember = db.prepare(
    'SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?'
  ).get(ws.organization_id, req.user.id);
  const isOrgAdmin = !!(orgMember && (orgMember.role === 'org_owner' || orgMember.role === 'org_admin'));
  if (!isPlatformAdmin && !isOrgAdmin) {
    return res.status(403).json({ error: 'Organization admin required' });
  }

  const val = Number(req.body?.pdfMaxEdge);
  if (!PDF_MAX_EDGE_ALLOWED.includes(val)) {
    return res.status(400).json({ error: `pdfMaxEdge must be one of ${PDF_MAX_EDGE_ALLOWED.join(', ')}` });
  }
  db.prepare(
    "UPDATE organizations SET pdf_max_edge = ?, updated_at = strftime('%s','now') WHERE id = ?"
  ).run(val, ws.organization_id);
  req.workspaceId = ws.id; // stamp tenant for the activity row
  logActivity(
    req.user.id,
    'org_pdf_resolution_setting_changed',
    `organization_id=${ws.organization_id} pdfMaxEdge=${val}`,
    null,
    getClientIp(req),
    ws.id
  );
  res.json({ organization_id: ws.organization_id, pdfMaxEdge: val });
});

// ==================== #1007 LAN fence ====================
/*
 * The networks this workspace's login-free writes are accepted from (lib/lan-fence.js,
 * docs/lan-fence.md). Workspace admins (and org owners/admins, platform admin) only, both to read and
 * to change: the list describes the site's network. Anyone who cannot see the workspace at all gets
 * the same 404 as an unknown id, so a probe cannot tell the two apart. API tokens never reach this
 * router (JWT only). A copied workspace's PUT is forwarded to the primary by router.param above.
 * There is no corporate lock on it: corporate mandates govern playlists and screens, not workspace
 * settings (docs/lan-fence.md says so).
 */
function lanFenceWorkspace(req, res) {
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.params.id);
  if (!ws || !canAccessWorkspace(db, req.user, ws)) { res.status(404).json({ error: 'Workspace not found' }); return null; }
  if (!canAdminWorkspace(db, req.user, ws)) { res.status(403).json({ error: 'Admin access required' }); return null; }
  req.workspaceId = ws.id;
  return ws;
}

router.get('/:id/lan-fence', (req, res) => {
  const ws = lanFenceWorkspace(req, res); if (!ws) return;
  res.json(lanFence.describe(ws.lan_fence));
});

router.put('/:id/lan-fence', (req, res) => {
  const ws = lanFenceWorkspace(req, res); if (!ws) return;
  const b = req.body || {};
  if (typeof b.enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });
  const c = lanFence.normaliseEntries(b.cidrs === undefined ? [] : b.cidrs);
  if (c.error) return res.status(400).json({ error: c.error, invalid: c.invalid || [] });
  const sc = lanFence.normaliseScopes(b.scopes);
  if (sc.error) return res.status(400).json({ error: sc.error });
  if (b.enabled && !c.cidrs.length) return res.status(400).json({ error: 'Add at least one network before turning the fence on.' });
  if (b.enabled && !sc.scopes.length) return res.status(400).json({ error: 'Choose at least one kind of request to fence.' });
  const stored = (!b.enabled && !c.cidrs.length) ? null : JSON.stringify({ enabled: b.enabled, cidrs: c.cidrs, scopes: sc.scopes });
  db.prepare('UPDATE workspaces SET lan_fence = ? WHERE id = ?').run(stored, ws.id);
  logActivity(req.user.id, 'workspace_lan_fence_changed',
    `enabled=${b.enabled} networks=${c.cidrs.join(',') || '-'} scopes=${sc.scopes.join(',') || '-'}`.slice(0, 500),
    null, getClientIp(req), ws.id);
  res.json(lanFence.describe(stored));
});

// ==================== Members / invites ====================

// Load workspace by req.params.id and verify caller has the required level
// of access. Returns the workspace row on success. On failure, sends the
// appropriate response and returns null - caller bails on null. Also stamps
// req.workspaceId so the activityLogger middleware captures the right
// tenant attribution (mirrors the rename pattern).
function loadWorkspace(req, res, requireAdmin) {
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.params.id);
  if (!ws) {
    res.status(404).json({ error: 'Workspace not found' });
    return null;
  }
  const allowed = requireAdmin
    ? canAdminWorkspace(db, req.user, ws)
    : canAccessWorkspace(db, req.user, ws);
  if (!allowed) {
    res.status(403).json({ error: requireAdmin ? 'Admin access required' : 'Workspace access required' });
    return null;
  }
  req.workspaceId = ws.id;
  return ws;
}

function countWorkspaceAdmins(workspaceId) {
  return db.prepare(
    "SELECT COUNT(*) AS c FROM workspace_members WHERE workspace_id = ? AND role = 'workspace_admin'"
  ).get(workspaceId).c;
}

// Members listing: direct workspace_members + the org_owner/admin users who
// reach this workspace via org-level access.
//
// Response shape contract: entries with via_org=true are READ-ONLY from the
// workspace context. They cannot have their role changed or be removed via
// these endpoints because they aren't managed via workspace_members - their
// access lives in organization_members. UI must render them with reduced
// affordances (no role select, no remove button). The role field on a
// via_org entry reflects their ORG role (org_owner / org_admin), not a
// workspace role - it's display-only.
function listMembers(workspaceId, organizationId) {
  const direct = db.prepare(`
    SELECT u.id AS user_id, u.email, u.name, wm.role, wm.joined_at
    FROM workspace_members wm
    JOIN users u ON u.id = wm.user_id
    WHERE wm.workspace_id = ?
    ORDER BY wm.joined_at ASC
  `).all(workspaceId);
  const directIds = new Set(direct.map(r => r.user_id));

  const viaOrg = db.prepare(`
    SELECT u.id AS user_id, u.email, u.name, om.role, om.joined_at
    FROM organization_members om
    JOIN users u ON u.id = om.user_id
    WHERE om.organization_id = ? AND om.role IN ('org_owner', 'org_admin')
  `).all(organizationId);

  const out = direct.map(r => ({ ...r, via_org: false }));
  for (const r of viaOrg) {
    if (directIds.has(r.user_id)) continue;
    out.push({ ...r, via_org: true });
  }
  return out;
}

function buildInviteEmail({ workspaceName, organizationName, inviterName, role, acceptUrl }) {
  const subject = `You've been invited to ${workspaceName} on ScreenTinker`;
  const roleLabel = role.replace(/^workspace_/, '');
  const text = [
    `${inviterName || 'A ScreenTinker user'} invited you to join ${workspaceName}`
      + (organizationName ? ` (${organizationName})` : '') + ` as ${roleLabel}.`,
    '',
    `To accept, sign in to ScreenTinker and open:`,
    acceptUrl,
    '',
    `This invite expires in ${INVITE_EXPIRY_DAYS} days.`,
  ].join('\n');
  return { subject, text };
}

// GET /:id/members - any member (or org-level/platform admin) of the workspace
router.get('/:id/members', (req, res) => {
  const ws = loadWorkspace(req, res, false);
  if (!ws) return;
  // #1192: the Members page is hidden for a person limited to some folders and playlists here, and
  // like every other workspace area its API is refused to them (leaving, below, is not).
  if (require('../lib/resource-scope').scopeForUser(db, req.user.id, req.user.role, ws.id)) {
    return res.status(403).json(require('../lib/resource-scope').refusedBody());
  }
  res.json(listMembers(ws.id, ws.organization_id));
});

/*
 * GET /:id/organization-members — everyone in the ORGANIZATION this workspace belongs to: its
 * org owners/admins plus every direct member of any of its workspaces, each with the workspaces
 * they are in and their role there. Powers Members → "Whole organization".
 *
 * ⚠️ ORG ADMINS AND PLATFORM STAFF ONLY. A workspace admin sees their own workspace (/:id/members)
 * and nothing more: the org-wide list names people in workspaces they have no access to. And it is
 * scoped by the workspace's organization_id, never by a caller-supplied org id, so it can only
 * ever describe the organization the caller was already allowed into.
 */
router.get('/:id/organization-members', (req, res) => {
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.params.id);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const orgId = ws.organization_id;
  const isOrgAdmin = !!db.prepare(
    "SELECT 1 FROM organization_members WHERE organization_id = ? AND user_id = ? AND role IN ('org_owner','org_admin')"
  ).get(orgId, req.user.id);
  if (!isOrgAdmin && !isPlatformStaff(req.user.role)) {
    return res.status(403).json({ error: 'Organization admin access required' });
  }
  req.workspaceId = ws.id;
  const org = db.prepare('SELECT id, name FROM organizations WHERE id = ?').get(orgId) || { id: orgId, name: '' };
  const workspaces = db.prepare('SELECT id, name FROM workspaces WHERE organization_id = ? ORDER BY name COLLATE NOCASE').all(orgId);
  const people = new Map();
  const person = (r) => {
    if (!people.has(r.user_id)) {
      // #965: whether an org admin may change this person's address (routes/org-member-email.js):
      // only when the account signs in through this organization's own identity provider. A hint
      // for the button; the PUT checks again.
      let orgIdentity = false;
      try { const o = require('../lib/oidc-providers').ownerOf(r.auth_provider); orgIdentity = !!(o && o.organizationId === orgId); } catch (_) { /* no SSO */ }
      people.set(r.user_id, { user_id: r.user_id, email: r.email, name: r.name, org_role: null, workspaces: [], last_login: r.last_login || null, email_editable: orgIdentity && r.user_id !== req.user.id });
    }
    return people.get(r.user_id);
  };
  for (const r of db.prepare(`
    SELECT u.id AS user_id, u.email, u.name, u.last_login, u.auth_provider, om.role
      FROM organization_members om JOIN users u ON u.id = om.user_id
     WHERE om.organization_id = ?
  `).all(orgId)) person(r).org_role = r.role;
  for (const r of db.prepare(`
    SELECT u.id AS user_id, u.email, u.name, u.last_login, u.auth_provider, wm.role, w.id AS ws_id, w.name AS ws_name
      FROM workspace_members wm
      JOIN workspaces w ON w.id = wm.workspace_id
      JOIN users u ON u.id = wm.user_id
     WHERE w.organization_id = ?
     ORDER BY w.name COLLATE NOCASE
  `).all(orgId)) person(r).workspaces.push({ id: r.ws_id, name: r.ws_name, role: r.role });
  const rank = { org_owner: 0, org_admin: 1 };
  const members = [...people.values()].sort((a, b) =>
    (rank[a.org_role] ?? 2) - (rank[b.org_role] ?? 2) || String(a.name || a.email).localeCompare(String(b.name || b.email)));
  // #970: who the caller may change the organization role of, or remove (routes/org-ownership.js
  // PUT /:orgId/members/:userId/role, DELETE /:orgId/members/:userId). The owner is never one of them,
  // and nobody is removed here by themself (that is leaving). Hints for the controls; those routes check again.
  const canManage = isOrgAdmin || isPlatformRole(req.user.role);
  const ownerId = (db.prepare('SELECT owner_user_id FROM organizations WHERE id = ?').get(orgId) || {}).owner_user_id;
  // Someone their identity provider manages (SCIM on, an active provisioned account) is changed there.
  let scimManaged = new Set();
  try {
    const on = db.prepare('SELECT enabled FROM org_scim_settings WHERE organization_id = ?').get(orgId);
    if (on && on.enabled) scimManaged = new Set(db.prepare('SELECT user_id FROM scim_users WHERE organization_id = ? AND active = 1').all(orgId).map((r) => r.user_id));
  } catch (_) { /* no SCIM tables */ }
  for (const m of members) {
    const owner = m.org_role === 'org_owner' || m.user_id === ownerId;
    m.scim_managed = scimManaged.has(m.user_id);
    // Anyone listed here but the owner: a workspace member with no org role yet gets one created
    // by the role endpoint (routes/org-ownership.js).
    m.role_editable = canManage && !owner && !m.scim_managed;
    m.removable = canManage && !owner && m.user_id !== req.user.id && !m.scim_managed;
  }
  res.json({ organization: org, workspaces, members, can_manage_roles: canManage, viewer_user_id: req.user.id });
});

// GET /:id/invites - admin only. Pending (non-expired) rows.
router.get('/:id/invites', (req, res) => {
  const ws = loadWorkspace(req, res, true);
  if (!ws) return;
  const invites = db.prepare(`
    SELECT i.id, i.email, i.role, i.expires_at, i.created_at,
           inv.email AS invited_by_email
    FROM workspace_invites i
    LEFT JOIN users inv ON inv.id = i.invited_by
    WHERE i.workspace_id = ? AND i.expires_at > strftime('%s','now')
    ORDER BY i.created_at DESC
  `).all(ws.id);
  res.json(invites);
});

// POST /:id/invites - admin only. Rate-limited (per-user, per-workspace,
// hour window). Idempotent against in-flight duplicate invites via a
// transaction-bounded collision check (workspace_invites has no UNIQUE
// constraint on (workspace_id, email), so the txn is what prevents the
// TOCTOU race between two simultaneous POSTs).
router.post('/:id/invites', async (req, res) => {
  const ws = loadWorkspace(req, res, true);
  if (!ws) return;

  const email = String(req.body?.email || '').trim().toLowerCase();
  const role = String(req.body?.role || '').trim();
  if (!email || !EMAIL_RE.test(email)) {
    return res.status(400).json({ error: 'Valid email required' });
  }
  if (!WORKSPACE_ROLES.includes(role)) {
    return res.status(400).json({ error: 'Role must be workspace_admin, workspace_editor, or workspace_viewer' });
  }

  // Block invite to existing direct member of this workspace. (Org-level
  // members are not "members" of this specific workspace via workspace_members,
  // so they're allowed to also be invited as direct members if desired.)
  const existingMember = db.prepare(`
    SELECT 1 FROM workspace_members wm
    JOIN users u ON u.id = wm.user_id
    WHERE wm.workspace_id = ? AND lower(u.email) = ?
  `).get(ws.id, email);
  if (existingMember) {
    return res.status(400).json({ error: 'User is already a member of this workspace' });
  }

  // Rate limit: per-(inviter, workspace), hour window, counts rows actually
  // created. Generic 429 message - don't echo the configured limit value
  // (info leak about deployment policy).
  const recentCount = db.prepare(`
    SELECT COUNT(*) AS c FROM workspace_invites
    WHERE invited_by = ? AND workspace_id = ?
      AND created_at > strftime('%s','now') - 3600
  `).get(req.user.id, ws.id).c;
  if (recentCount >= INVITE_RATE_LIMIT_PER_HOUR) {
    return res.status(429).json({ error: 'Invite rate limit reached - try again later' });
  }

  // Transaction-bounded collision-check-then-insert. Closes the race where
  // two simultaneous POSTs both pass the SELECT and both INSERT.
  const inviteId = crypto.randomUUID();
  const expiresAt = Math.floor(Date.now() / 1000) + (INVITE_EXPIRY_DAYS * 86400);
  const txn = db.transaction(() => {
    const dupe = db.prepare(`
      SELECT id FROM workspace_invites
      WHERE workspace_id = ? AND lower(email) = ? AND expires_at > strftime('%s','now')
    `).get(ws.id, email);
    if (dupe) return { collision: true };
    db.prepare(`
      INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(inviteId, ws.id, email, role, req.user.id, expiresAt);
    return { collision: false };
  });
  const txnResult = txn();
  if (txnResult.collision) {
    return res.status(409).json({ error: 'An invite for this email is already pending' });
  }

  // Build accept URL. APP_URL env var (when set) pins the public-facing
  // origin regardless of how the request arrived - recommended in prod so
  // invites triggered from non-browser sources (curl, future API automation)
  // always carry the canonical origin. Same env var the rest of the codebase
  // uses for Stripe callbacks (see README env-var table). Falls back to
  // request-derived for local dev and when APP_URL isn't set; with trust
  // proxy on, req.protocol + req.get('host') reflect Cloudflare-forwarded
  // X-Forwarded-Proto + Host. Path is /app#/accept-invite/<id> - the SPA
  // lives at /app, so a bare /#/accept-invite/<id> would land on the
  // marketing landing page in dev (and rely on the DISABLE_HOMEPAGE
  // redirect in prod). /app is explicit.
  // ⚠️ lib/public-origin, never the raw Host header (host-header poisoning of an emailed link).
  const publicBase = require('../lib/public-origin').publicOrigin(req);
  const acceptUrl = `${publicBase}/app#/accept-invite/${inviteId}`;
  const org = db.prepare('SELECT name FROM organizations WHERE id = ?').get(ws.organization_id);
  const { subject, text } = buildInviteEmail({
    workspaceName: ws.name,
    organizationName: org?.name || '',
    inviterName: req.user.name || req.user.email,
    role,
    acceptUrl,
  });

  const sendResult = await sendEmail({ to: email, subject, text });

  // Rollback rule: only graph_error (real send attempted, Graph rejected)
  // deletes the row. not_configured and dev_restricted are intentional
  // non-sends - keep the row, count against the rate limit, allow local
  // accept-invite testing to proceed.
  if (sendResult.reason === 'graph_error') {
    db.prepare('DELETE FROM workspace_invites WHERE id = ?').run(inviteId);
    return res.status(502).json({ error: 'Email send failed - invite not created' });
  }

  // 3.0 (additive): whether the email actually went out, and the link itself, so the inviter can pass
  // it on when it did not (no mail transport on a self-hosted server) or from a phone. The link only
  // works for the invited email address (accept-invite checks it).
  logActivity(req.user.id, 'workspace:invite_created', `${ws.name}: ${maskedAddress(email)} as ${role}${sendResult.sent ? '' : ' (email not sent)'}`, null, getClientIp(req), ws.id);
  res.status(201).json({ id: inviteId, email, role, expires_at: expiresAt, email_sent: !!sendResult.sent, accept_url: acceptUrl });
});

// DELETE /:id/invites/:inviteId - admin only. Cancels a pending invite.
router.delete('/:id/invites/:inviteId', (req, res) => {
  const ws = loadWorkspace(req, res, true);
  if (!ws) return;
  const invite = db.prepare('SELECT id, email, role FROM workspace_invites WHERE id = ? AND workspace_id = ?')
    .get(req.params.inviteId, ws.id);
  if (!invite) return res.status(404).json({ error: 'Invite not found' });
  db.prepare('DELETE FROM workspace_invites WHERE id = ?').run(invite.id);
  logActivity(req.user.id, 'workspace:invite_cancelled', `${ws.name}: ${maskedAddress(invite.email)} as ${invite.role}`, null, getClientIp(req), ws.id);
  res.json({ success: true });
});

/*
 * Member changes name the person and the roles in the activity log (the generic request row only had
 * the path, and the workspace id in its device_id). People by account id and masked address
 * (lib/log-privacy.js personRef, so the row reads well after the account is deleted); an invited
 * address by its masked form only.
 */
function memberRef(userId) {
  const u = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
  return require('../lib/log-privacy').personRef(userId, u && u.email);
}
const maskedAddress = (email) => require('../lib/log-privacy').maskEmail(email);

/*
 * Approval on, and this member change left nobody who can approve (lib/approvals.js approvalGap): the
 * change still happens (refusing would keep a departing person's access), nothing about approval
 * changes, and the answer and the activity log say so, so the admin who made it learns it now
 * rather than when an editor's publish waits forever. `before` is the gap before the change.
 */
function approvalGapNotice(req, ws, before) {
  let after = [];
  try { after = require('../lib/approvals').approvalGap(db, ws.id); } catch (_) { return {}; }
  if (!after.length) return {};
  if (!before.length) {
    logActivity(req.user.id, 'approval:no_reviewer', `${ws.name}: approval is required but nobody can approve (${after.join(', ')}); assign a reviewer or turn approval off`, null, getClientIp(req), ws.id);
  }
  return { approval_blocked: after };
}
const approvalGapNow = (wsId) => { try { return require('../lib/approvals').approvalGap(db, wsId); } catch (_) { return []; } };

// PUT /:id/members/:userId - admin only. Change role.
router.put('/:id/members/:userId', (req, res) => {
  const ws = loadWorkspace(req, res, true);
  if (!ws) return;
  const newRole = String(req.body?.role || '').trim();
  if (!WORKSPACE_ROLES.includes(newRole)) {
    return res.status(400).json({ error: 'Role must be workspace_admin, workspace_editor, or workspace_viewer' });
  }
  const member = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
    .get(ws.id, req.params.userId);
  if (!member) return res.status(404).json({ error: 'Member not found' });
  // ⚠️ The DELETE below refuses to remove the org owner; this is the same guard for a role change,
  // widened to org_admin. A direct workspace_members row WINS over org-level access in
  // accessContext, so a workspace_admin demoting an org_owner/org_admin's row to viewer here made
  // their senior locked out of writing in this workspace. Only someone at org level (or the
  // platform owner) may change an org-level member's row.
  if (newRole !== 'workspace_admin') {
    const targetOrg = db.prepare(
      "SELECT 1 FROM organization_members WHERE organization_id = ? AND user_id = ? AND role IN ('org_owner', 'org_admin')"
    ).get(ws.organization_id, req.params.userId);
    if (targetOrg && !isPlatformRole(req.user.role)) {
      const callerOrg = db.prepare(
        "SELECT 1 FROM organization_members WHERE organization_id = ? AND user_id = ? AND role IN ('org_owner', 'org_admin')"
      ).get(ws.organization_id, req.user.id);
      if (!callerOrg) return res.status(403).json({ error: 'Cannot change the role of an organization owner or admin' });
    }
  }
  if (member.role === 'workspace_admin' && newRole !== 'workspace_admin') {
    if (countWorkspaceAdmins(ws.id) <= 1) {
      return res.status(409).json({ error: 'Cannot demote the last admin' });
    }
  }
  const gapBefore = approvalGapNow(ws.id);
  db.prepare('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?')
    .run(newRole, ws.id, req.params.userId);
  // #1192: an admin demoted to editor or viewer may now be limited by a member group here.
  require('../lib/resource-scope').membershipChanged(req.params.userId);
  if (member.role !== newRole) {
    logActivity(req.user.id, 'workspace:member_role_changed', `${ws.name}: ${memberRef(req.params.userId)} from ${member.role} to ${newRole}`, null, getClientIp(req), ws.id);
  }
  res.json({ user_id: req.params.userId, role: newRole, ...approvalGapNotice(req, ws, gapBefore) });
});

// DELETE /:id/members/:userId - admin only. Removes the workspace_members
// row. Blocks (a) removing the parent-org's org_owner via the workspace path,
// since their access comes from org_members anyway, and (b) removing the
// last workspace_admin which would leave the workspace headless.
router.delete('/:id/members/:userId', (req, res) => {
  // Leaving is the member's own call: anyone may remove THEMSELF (it used to answer "Admin access
  // required"). Removing someone else is still an administrator's. The two guards below apply
  // either way, worded for the person they are stopping.
  const self = req.params.userId === req.user.id;
  const ws = loadWorkspace(req, res, !self);
  if (!ws) return;
  const member = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
    .get(ws.id, req.params.userId);
  if (!member) return res.status(404).json({ error: 'Member not found' });
  const orgOwner = db.prepare(
    "SELECT 1 FROM organization_members WHERE organization_id = ? AND user_id = ? AND role = 'org_owner'"
  ).get(ws.organization_id, req.params.userId);
  if (orgOwner) {
    if (self) return res.status(409).json({ error: 'You own this organization. Hand it to someone else first (Settings), then you can leave.', code: 'OWNER_MUST_HAND_OVER' });
    return res.status(403).json({ error: 'Cannot remove the organization owner' });
  }
  if (member.role === 'workspace_admin' && countWorkspaceAdmins(ws.id) <= 1) {
    const others = db.prepare('SELECT COUNT(*) AS c FROM workspace_members WHERE workspace_id = ? AND user_id != ?').get(ws.id, req.params.userId).c;
    // The last person in a workspace leaves nobody without an administrator.
    if (!(self && others === 0)) {
      return res.status(409).json(self
        ? { error: 'You are the only administrator here. Make someone else an administrator first.', code: 'LAST_WORKSPACE_ADMIN' }
        : { error: 'Cannot remove the last admin' });
    }
  }
  // What they set up here under their own name goes with the membership (Canva links, folder syncs,
  // REST-hook subscriptions) - lib/user-deletion.js releaseWorkspaceMember.
  let released = null;
  const who = memberRef(req.params.userId);   // before the row goes (the account stays; read it first anyway)
  const gapBefore = approvalGapNow(ws.id);
  db.transaction(() => {
    db.prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
      .run(ws.id, req.params.userId);
    released = releaseWorkspaceMember(db, { userId: req.params.userId, workspaceIds: [ws.id] });
  })();
  require('../lib/user-deletion').pushMovedScreens(req.app.get('io'), released, req.params.userId);
  // Their open dashboards joined this workspace's socket room at connect; take them out of it.
  try { require('../ws/dashboardSocket').dropUserFromWorkspace(req.params.userId, ws.id); } catch (_) { /* best-effort: writes are re-checked live anyway */ }
  require('../lib/resource-scope').membershipChanged(req.params.userId);
  logActivity(req.user.id, self ? 'workspace:member_left' : 'workspace:member_removed', `${ws.name}: ${who} (was ${member.role})`, null, getClientIp(req), ws.id);
  res.json({ success: true, ...approvalGapNotice(req, ws, gapBefore) });
});

/*
 * #talk broadcast (one-way PA to every device in the workspace). Same shape as the per-group
 * routes in device-groups.js: the operator publishes their mic to the workspace's shared go2rtc
 * stream, and the dashboard tells every device in the workspace to listen. Gated on the live-video
 * master switch + the workspace flag + a live sidecar.
 *
 * ⚠️ PUBLISHING NEEDS WRITE ACCESS, as dashboard:group-talk-start does per device and as the group
 * routes do (requireGroupWrite). This used to say "any workspace member may talk", which let a
 * read-only workspace_viewer put their microphone on every screen in a broadcast an editor had
 * started (the same gap as the per-device routes had). Reading the session info stays open to members.
 */
function loadTalkWorkspace(req, res) {
  const ws = db.prepare('SELECT id, live_video_enabled FROM workspaces WHERE id = ?').get(req.params.id);
  if (!ws) { res.status(404).json({ error: 'Workspace not found' }); return null; }
  if (!canAccessWorkspace(db, req.user, ws)) { res.status(403).json({ error: 'Access denied' }); return null; }
  // #1192: talk is a screen feature; a person limited to some folders and playlists here has none.
  if (require('../lib/resource-scope').scopeForUser(db, req.user.id, req.user.role, ws.id)) {
    res.status(403).json(require('../lib/resource-scope').refusedBody()); return null;
  }
  return ws;
}

router.get('/:id/talk', async (req, res) => {
  const ws = loadTalkWorkspace(req, res); if (!ws) return;
  if (!orgWebrtc.talkEnabledForWorkspace(ws.id)) return res.json({ mode: 'off', reason: 'disabled' });
  if (!go2rtc.enabled()) return res.json({ mode: 'off', reason: 'no_sidecar' });
  if (!(await go2rtc.healthy())) return res.json({ mode: 'off', reason: 'sidecar_down' });
  res.json({
    mode: 'webrtc',
    scope: { kind: 'workspace', id: ws.id },
    publishPath: `/api/workspaces/${ws.id}/talk/publish`,
    iceServers: orgWebrtc.iceServersForWorkspace(ws.id),
    expiresAt: Date.now() + 30000,
  });
});

router.post('/:id/talk/publish', express.text({ type: ['application/sdp', 'text/plain'], limit: '256kb' }), async (req, res) => {
  const ws = loadTalkWorkspace(req, res); if (!ws) return;
  const ctx = resourceAccess(req, ws);
  if (!ctx || (!ctx.actingAs && ctx.workspaceRole === 'workspace_viewer')) {
    return res.status(403).json({ error: 'Read-only access' });
  }
  if (!orgWebrtc.talkEnabledForWorkspace(ws.id) || !go2rtc.enabled()) {
    return res.status(409).json({ error: 'Talk is not available for this workspace' });
  }
  const name = go2rtc.broadcastTalkStreamName('workspace', ws.id);
  const offer = typeof req.body === 'string' ? req.body : '';
  if (!offer) return res.status(400).json({ error: 'SDP offer required' });
  try { await go2rtc.ensureStream(name); } catch (_) { /* go2rtc may auto-create on dst */ }
  const answer = await go2rtc.webrtcExchange(name, offer, 'pub');
  if (!answer) return res.status(502).json({ error: 'go2rtc did not answer' });
  res.type('application/sdp').send(answer.sdp);
});

/*
 * #312 follow-up: fan a command out to EVERY device in a workspace. Today this exists for the
 * workspace-wide server-URL rewrite (relocating a server without visiting every panel), but it is
 * the same shape as the per-group /command route and takes any ALLOWED_COMMANDS type.
 *
 * Admin-gated (loadWorkspace requireAdmin), not editor: a fleet-wide command — a reboot, or
 * pointing every screen at a new address — is a workspace-owner decision, and the blast radius is
 * the whole workspace. Per-device capability refusals are reported rather than failing the lot, so
 * a mixed fleet (a browser tab that cannot honour set_server_url among Android panels) still does
 * the right thing for the members that can.
 */
router.post('/:id/command', (req, res) => {
  const ws = loadWorkspace(req, res, /* requireAdmin */ true);
  if (!ws) return;
  const { type, payload } = req.body || {};
  if (!type) return res.status(400).json({ error: 'command type required' });
  if (!ALLOWED_COMMANDS.includes(type)) return res.status(400).json({ error: 'invalid command type' });
  const v = validateCommand(type, payload);
  if (!v.ok) return res.status(400).json({ error: v.error });

  const deviceNs = req.app.get('io')?.of('/device');
  if (!deviceNs) return res.status(503).json({ error: 'The realtime layer is not available.' });

  const devices = db.prepare('SELECT * FROM devices WHERE workspace_id = ?').all(ws.id);
  // #964: identify links to this server's dashboard; the request knows the address it arrived on.
  const origin = type === 'identify' ? require('../lib/public-origin').publicOrigin(req) : undefined;
  // ⚠️ This router does not pass resolveTenancy, so there is no ambient actor: pass it explicitly,
  // or deliverCommand would judge the call as system and skip the head office device-control rule.
  const actor = require('../lib/corporate/actor').fromReq(req);
  const results = devices.map((device) => ({
    device_id: device.id, name: device.name, ...deliverCommand(deviceNs, device, type, payload, { actor, origin }),
  }));
  const sent = results.filter(r => r.status === 'sent' || r.status === 'relayed').length;
  const offline = results.filter(r => r.status === 'offline' || r.status === 'queued').length;
  const unsupported = results.filter(r => r.status === 'unsupported').length;
  const refused = results.filter(r => r.status === 'refused').length;
  logActivity(req.user.id, 'workspace_command', `workspace: ${ws.name} (${ws.id}) type=${type} sent=${sent}`, null, getClientIp(req), ws.id);
  res.json({ success: true, type, total: results.length, sent, offline, unsupported, ...(refused ? { refused } : {}), results });
});

module.exports = router;
