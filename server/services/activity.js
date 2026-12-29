const { db } = require('../db/database');
const proxyaddr = require('proxy-addr');
const { cloudflareIps } = require('../config/cloudflareIps');
const forwardedClientIp = require('../lib/forwarded-client-ip');
const { normaliseIp } = require('../lib/normalise-ip');

// Peer gate for CF-Connecting-IP: ONLY Cloudflare's published edge ranges, deliberately
// NOT the loopback/linklocal/uniquelocal entries that `trust proxy` also carries.
//
// Those entries are right for X-Forwarded-For, because a local reverse proxy APPENDS to
// XFF and Express then walks the chain right-to-left, so a client-supplied value cannot
// end up as the resolved address. CF-Connecting-IP has no chain: nginx passes through
// whatever single value the client sent. Treating a loopback peer as evidence that the
// request came through Cloudflare therefore means trusting the client.
//
// This is also the portable behaviour. Most self-hosted installs do NOT sit behind
// Cloudflare; for them this header is now simply ignored and attribution comes from
// req.ip via whatever `trust proxy` the operator configured. An install that DOES front
// with Cloudflare is unaffected: its peer really is a CF edge.
const isCloudflarePeer = proxyaddr.compile(cloudflareIps);

// Resolve the real client IP. This value keys every per-IP control (the auth/pairing rate
// limiters, lib/pair-lockout) and the ip_address column in activity_log, so a caller must
// never be able to choose it.
function getClientIp(req) {
  if (!req) return null;
  // This server calling itself on a client's behalf (routes/mcp.js). Believed only from loopback,
  // with a valid per-process HMAC, fresh, for this path — lib/forwarded-client-ip.js says why.
  const forwarded = forwardedClientIp.verify(req);
  if (forwarded) return normaliseIp(forwarded);
  const cf = req.headers && req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim().length > 0) {
    const peer = req.socket && req.socket.remoteAddress;
    // Believe it only when the request demonstrably arrived through Cloudflare.
    if (peer && isCloudflarePeer(peer, 0)) return normaliseIp(cf.trim());
  }
  return req.ip ? normaliseIp(req.ip) : null;
}

// Phase 2.2 writer-leak fix: activity_log rows now stamp workspace_id so
// tenant-scoped queries don't miss new events. Callers pass the workspace
// when known; the middleware below sources it from resolveTenancy. When
// workspaceId is null but a device_id is provided, fall back to the device's
// workspace - matches the backfill rule for consistency.
function logActivity(userId, action, details = null, deviceId = null, ipAddress = null, workspaceId = null, statusCode = null) {
  try {
    // A break-glass identity ('recovery-<jti>') is synthetic and has no users row, so
    // activity_log.user_id's foreign key rejects it and the row is lost — which is exactly
    // why a recovery session used to leave no trail whatsoever. Record it with a NULL
    // user_id and the identity in `details`, so the action IS audited.
    if (typeof userId === 'string' && userId.startsWith('recovery-')) {
      details = `[break-glass ${userId}] ${details || ''}`.trim();
      userId = null;
    }
    // Same for a support session ('support:<jti>', lib/support-access): everything a support
    // engineer does on a customer's instance must land in the customer's audit log.
    if (typeof userId === 'string' && userId.startsWith('support:')) {
      details = `[support ${userId}] ${details || ''}`.trim();
      userId = null;
    }
    let ws = workspaceId || null;
    if (!ws && deviceId) {
      const d = db.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(deviceId);
      ws = d?.workspace_id || null;
    }
    db.prepare(
      'INSERT INTO activity_log (user_id, device_id, action, details, ip_address, workspace_id, status_code) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(userId || null, deviceId || null, action, details || null, ipAddress || null, ws,
          Number.isInteger(statusCode) ? statusCode : null);
  } catch (e) {
    // LOUD on purpose. A silently-dropped audit row is how a break-glass session went
    // unrecorded for months: the insert failed a foreign key, this catch swallowed it, and
    // nothing anywhere reported that the audit trail had a hole in it. If this fires, the
    // audit log is INCOMPLETE and that is worth someone's attention.
    console.error(`[AUDIT-DROP] activity_log insert FAILED — the audit trail is incomplete. action=${action} user=${userId || 'null'} device=${deviceId || 'null'}: ${e.message}`);
    auditDrops++;
  }
}

// Count of audit rows we failed to persist, so the gap is observable rather than only
// greppable in stdout.
let auditDrops = 0;
function auditDropCount() { return auditDrops; }

function getActivity(options = {}) {
  const { userId, deviceId, workspaceId, alsoUserId, action, limit = 50, offset = 0, viewer = null } = options;
  let sql = `SELECT al.*, u.name as user_name, u.email as user_email
    FROM activity_log al LEFT JOIN users u ON al.user_id = u.id WHERE 1=1`;
  const params = [];

  if (userId) { sql += ' AND al.user_id = ?'; params.push(userId); }
  if (deviceId) { sql += ' AND al.device_id = ?'; params.push(deviceId); }
  /*
   * ⚠️ WORKSPACE FILTERING, which this could not do — rows have carried workspace_id since the
   * Phase 2.2 writer-leak fix and nothing could query on it. On a multi-tenant install that made
   * the audit trail readable only in full or not at all: an operator who administers one workspace
   * could not ask what happened in it, and any caller wanting to show them a scoped view had to
   * fetch everything and filter in the process, which is the shape that leaks the moment somebody
   * adds a count or a total.
   */
  // alsoUserId: the workspace's rows plus that person's own (their rows that carry no workspace,
  // or another one, stay visible to them as they always were).
  if (workspaceId && alsoUserId) { sql += ' AND (al.workspace_id = ? OR al.user_id = ?)'; params.push(workspaceId, alsoUserId); }
  else if (workspaceId) { sql += ' AND al.workspace_id = ?'; params.push(workspaceId); }
  if (action) { sql += ' AND al.action = ?'; params.push(action); }

  sql += ' ORDER BY al.created_at DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);

  const rows = db.prepare(sql).all(...params);
  return viewer ? revealLiveRefs(rows, viewer) : rows;
}

/*
 * Rows name people as "user <id> (p***@domain)" (lib/log-privacy.js personRef) because the row
 * outlives the account. While the account exists, show its live address to a viewer who could see
 * who that is anyway: the instance operator (viewer.all), whoever runs a workspace for the people
 * its member list shows them (viewer.workspaceId), anyone for themself (viewer.selfId). Nobody else
 * learns a live identity from a reference; a deleted account stays masked.
 */
function revealLiveRefs(rows, viewer) {
  const lp = require('../lib/log-privacy');
  // Only rows the server wrote with personRef (lib/log-privacy.js REVEAL_ACTIONS), never user-typed text.
  const eligible = (r) => lp.REVEAL_ACTIONS.has(r.action);
  const ids = lp.referencedIds(rows.filter(eligible).map((r) => r.details));
  if (!ids.size) return rows;
  let canSee;
  if (viewer.all) canSee = () => true;
  else if (viewer.workspaceId) {
    // Exactly who the workspace's member list shows its admin (routes/workspaces.js listMembers): its
    // direct members, and its organization's owners and admins. Not every org member.
    const inWs = db.prepare(`SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ?
      UNION ALL SELECT 1 FROM organization_members om JOIN workspaces w ON w.organization_id = om.organization_id
      WHERE w.id = ? AND om.user_id = ? AND om.role IN ('org_owner', 'org_admin') LIMIT 1`);
    canSee = (id) => id === viewer.selfId || !!inWs.get(viewer.workspaceId, id, viewer.workspaceId, id);
  } else canSee = (id) => id === viewer.selfId;
  const live = lp.liveAddresses(db, ids, canSee);
  if (!live.size) return rows;
  return rows.map((r) => (eligible(r) ? { ...r, details: lp.revealRefs(r.details, live, r.action) } : r));
}

/*
 * Prune old activity logs.
 *
 * ⚠️ This existed and was NEVER CALLED — not by a route, not by a scheduler, not by anything. So
 * activity_log grew for the life of the install while a comment described a 90-day retention that
 * was never applied. It is scheduled now (services/scheduler.js); see the note there about why it
 * does not run at boot.
 *
 * The horizon is a parameter rather than a literal so a caller can be explicit, but the default is
 * unchanged — silently shortening anyone's retention on upgrade would be its own kind of bug.
 */
function pruneActivityLog(days = 90) {
  const keep = Number.isFinite(days) && days > 0 ? Math.floor(days) : 90;
  return db.prepare(
    "DELETE FROM activity_log WHERE created_at < strftime('%s','now') - (? * 86400)",
  ).run(keep).changes;
}

const AUDITED_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];

/*
 * POST routes that change nothing: they only compute or fetch an answer for the page (a live sign
 * preview after every keystroke, the update check each time Platform > System opens). Auditing them
 * filled the activity log with "created signs/preview" rows that were not changes at all.
 *
 * ⚠️ AN EXPLICIT LIST, NOT A GUESS FROM THE PATH. A route whose name says "preview" or "test" can
 * still have an effect (an alert channel test sends a real message, a data source test fetches a
 * URL the user typed), and those stay audited. Each key is the matched route, method + mount +
 * route path exactly as Express reports it; test/activity-non-mutating.test.js checks that every
 * entry still names a real POST route. A 5xx on one of these is still audited (above).
 */
const NON_MUTATING_POSTS = new Set([
  'POST /api/signs/preview',
  'POST /api/admin/check-update',
  'POST /api/news-feeds/preview',
  'POST /api/playlists/smart-preview',
  'POST /api/groups/rules-preview',
  'POST /api/accessibility/check/sign',
  'POST /api/widgets/preview',
  'POST /api/widgets/preview-session',
  'POST /api/widgets/cloud-doc/check',
  // The template form's live preview (400 ms after every keystroke) and an HTML bundle's Open
  // preview: both mint an in-memory preview token and write nothing to the database.
  'POST /api/templates/installed/:catalog/:id/preview',
  'POST /api/content/:id/bundle-preview',
  // Device-authenticated reads in server.js (QA pass 8 fresh8-4): a web player asks for its audio
  // guide QR on every boot and once a minute while a guide item plays, and a player offers its
  // screen to go2rtc for a live view. Neither writes anything; each wrote a "created device" row.
  // POST /api/device/exit stays audited: it records the device's offline reason.
  'POST /api/device/audio-guide',
  'POST /api/devices/:id/live/publish',
]);
function routeKey(req) {
  if (!req.route || typeof req.route.path !== 'string') return null;
  return `${req.method} ${req.baseUrl || ''}${req.route.path}`;
}

/*
 * Should this finished request become an audit row?
 *
 * Successes: yes, unchanged — that is the audit trail.
 *
 * The rule is ownership, and it applies to successes and failures alike: a row is written when the
 * request belongs to an authenticated user or a known device, or when it is a 5xx.
 *
 * ⚠️ ANONYMOUS REQUESTS ARE NOT AUDITED, AND THAT IS LOAD-BEARING. The public surface is scanned
 * constantly (≈1,000 probes/day for /wp-login.php, /.env and friends) and carries genuinely
 * anonymous high-frequency endpoints — widget telemetry reports once per widget per device,
 * forever. Auditing those buries the operator's own history in noise and hands a stranger unlimited
 * writes to this table. test/widget-telemetry-bounded.test.js pins exactly this.
 *
 * ⚠️ THIS USED TO BE ENFORCED BY ACCIDENT. The old middleware wrapped res.json, so an endpoint
 * could opt out of auditing by replying with res.end() instead — and routes/widgets.js telemetry
 * did precisely that, with a comment explaining the trick. Hooking 'finish' removed that escape
 * hatch, so the property now has to be stated rather than inherited from how a handler replies.
 *
 * ⚠️ BEHAVIOUR CHANGE: `POST /api/telemetry/report` (657 rows on prod) is anonymous and therefore
 * no longer audited. That is the same principle applied consistently, not an oversight.
 */
function shouldAudit(req, res) {
  if (!AUDITED_METHODS.includes(req.method)) return false;
  // A 5xx is OUR fault. Keep it whoever triggered it — that is the row worth having.
  if (res.statusCode >= 500) return true;
  if (NON_MUTATING_POSTS.has(routeKey(req))) return false;
  // Everything else must belong to someone. An anonymous caller cannot write here.
  if (req.user?.id) return true;
  return !!knownDeviceId(req);
}

/*
 * ⚠️ "A KNOWN DEVICE" MEANS A ROW IN `devices`, NOT A VALUE IN THE REQUEST.
 *
 * This used to be `req.params.deviceId || req.body.device_id`: whatever the caller typed. So a
 * refused anonymous request became an audit row as long as it named any device at all, real or
 * invented, which is exactly the unlimited anonymous write the rule above forbids (and a
 * non-string value went on to fail the insert, one [AUDIT-DROP] line per request).
 *
 * One primary-key lookup, and only for a finished mutation that carries no user.
 */
function knownDeviceId(req) {
  const id = req.params?.deviceId || req.params?.id || req.body?.device_id;
  if (typeof id !== 'string' || !id || id.length > 100) return null;
  try { return db.prepare('SELECT 1 FROM devices WHERE id = ?').get(id) ? id : null; }
  catch (_) { return null; }
}

/*
 * The screen a logged request is about, for the row's device_id. req.params.id is a SCREEN only on
 * the screens mount: elsewhere it is a workspace, a playlist, a content id, and a workspace id in
 * device_id made role changes look like something done to a screen. So :deviceId, the screens
 * mount's :id (taken as is: after a DELETE the row is gone), or another id only when it names a
 * screen that exists. Only ever a string: the column is TEXT and a caller can send anything.
 */
function rowDeviceId(req) {
  const str = (v) => (typeof v === 'string' && v ? v.slice(0, 100) : null);
  if (str(req.params?.deviceId)) return str(req.params.deviceId);
  if (/^\/api\/devices(\/|$)/.test(req.baseUrl || '') && str(req.params?.id)) return str(req.params.id);
  for (const v of [req.params?.id, req.body?.device_id]) {
    const id = str(v);
    if (id && knownDeviceId({ params: { id } })) return id;
  }
  return null;
}

/*
 * Express middleware to auto-log API mutations.
 *
 * ⚠️ HOOKS res.on('finish'), NOT res.json.
 *
 * Wrapping res.json only saw responses that happened to be sent AS JSON. A route ending in
 * res.send(), res.sendStatus(), res.end() or an unhandled throw produced no row at all, so the
 * audit trail silently depended on how each handler chose to reply. 'finish' fires once per
 * response however it was sent, and by then res.statusCode is final — which is the whole point,
 * since the old wrapper read the status BEFORE the body was written.
 *
 * Everything it reads (req.user, req.params, req.body, req.route) is still populated at finish;
 * the response object is done, the request object is not.
 */
/*
 * verify5-4: a route that writes its OWN named event for what the request did (automation:
 * emergency_raised, data_source.create, release:playlist) marks the request, and the generic row is
 * then left out, so Activity lists the action once. The named row is the record: it carries the
 * details the request row cannot (which alert, which data source). Only a success is covered: a
 * 5xx still gets its request row with the status, and a route that did not write its event (a
 * refusal) never marks.
 */
const COVERED = Symbol('activity.coveredByNamedEvent');
function namedEventCovers(req) {
  if (req && typeof req === 'object') req[COVERED] = true;
}

function activityLogger(req, res, next) {
  res.on('finish', () => {
    try {
      if (!shouldAudit(req, res)) return;
      if (req[COVERED] && res.statusCode < 500) return;
      const action = `${req.method} ${req.baseUrl || ''}${req.route?.path || req.path}`;
      const userId = req.user?.id;
      const deviceId = rowDeviceId(req);
      // The summary is a convenience; the row is the record. A summary that cannot be built is left out.
      let details = null;
      try { details = summarizeAction(req); } catch { details = null; }
      logActivity(userId, action, details, deviceId, getClientIp(req), req.workspaceId || null, res.statusCode);
    } catch (e) {
      // A finish handler runs outside the request's error path: throwing here would be an
      // unhandled 'error' on the response, so contain it. logActivity already shouts on its own.
      console.error(`[AUDIT-DROP] activityLogger finish handler failed: ${e.message}`);
    }
  });
  next();
}

// A request's own text, cut to a length worth reading in a log. Uncapped, one request could put
// megabytes into a row.
const SUMMARY_PART_MAX = 120;
// Only text and numbers are quoted. String() THROWS on an object whose toString is not a function,
// and a throw here lost the whole row: the action happened and was never logged.
const brief = (v) => {
  if (typeof v !== 'string' && typeof v !== 'number') return `[${Array.isArray(v) ? 'list' : typeof v}]`;
  const s = String(v);
  return s.length > SUMMARY_PART_MAX ? s.slice(0, SUMMARY_PART_MAX) + '...' : s;
};

// Routes whose body.name is a PERSON's name (a platform admin creating an account, someone renaming
// themself). The row outlives the account, and the explicit admin_create_user row names the person
// by id + masked address (lib/log-privacy.js), so the name is left out here.
const PERSON_NAME_ROUTE = /^\/api\/(admin\/users|auth\/me)(\/|$)/;

function summarizeAction(req) {
  const parts = [];
  const personRoute = PERSON_NAME_ROUTE.test(`${req.baseUrl || ''}${req.route?.path || req.path || ''}`);
  if (req.body?.name && !personRoute) parts.push(`name: ${brief(req.body.name)}`);
  if (req.body?.filename) parts.push(`file: ${brief(req.body.filename)}`);
  if (req.body?.pairing_code) parts.push('device paired');
  if (req.body?.plan_id) parts.push(`plan: ${brief(req.body.plan_id)}`);
  if (req.file?.originalname) parts.push(`uploaded: ${brief(req.file.originalname)}`);
  return parts.join(', ') || null;
}

module.exports = { logActivity, getActivity, pruneActivityLog, activityLogger, getClientIp, auditDropCount, NON_MUTATING_POSTS, namedEventCovers };
