'use strict';

/*
 * Automation (lib/automation) — the dashboard's Automation page: inbound hooks, their call log,
 * and the REST-hook subscriptions Zapier (or anything else) has made.
 *
 * JWT ONLY (config/api-surface.js), like alert channels: a hook's URL is a credential that can take
 * over screens, so minting or rotating one is a signed-in admin's act, not an API token's. Zapier's
 * own surface (subscriptions, events, actions) is routes/zapier.js, on the token door.
 *
 * WHO: reading needs workspace membership; changing anything needs a workspace admin (or an org
 * admin acting as one) — an emergency hook can take over every screen in the workspace.
 */

const express = require('express');
const crypto = require('crypto');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { db } = require('../db/database');
const { resourceAccess } = require('../lib/tenancy');
const { logActivity, getClientIp, namedEventCovers } = require('../services/activity');
const hooks = require('../lib/automation/hooks');
const events = require('../lib/automation/events');

function access(req, res, { write = false } = {}) {
  if (!req.workspaceId) { res.status(403).json({ error: 'No workspace context' }); return null; }
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.workspaceId);
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) { res.status(403).json({ error: 'Access denied' }); return null; }
  if (write && !ctx.actingAs && ctx.workspaceRole !== 'workspace_admin') {
    res.status(403).json({ error: 'Only a workspace admin can change automation.', code: 'AUTOMATION_ADMIN_REQUIRED' }); return null;
  }
  return ctx;
}

/*
 * Express 4 does not await a handler and server.js exits on an unhandled rejection: an async handler
 * here is wrapped so a throw is a 500, not a dead server (asyncRoute in routes/auth.js).
 */
function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch((err) => {
    console.error('[automation] unhandled error in %s %s:', req.method, req.path, err && err.message);
    try {
      if (!res.headersSent) res.status(500).json({ error: 'Something went wrong' });
    } catch (e2) {
      console.error('[automation] failed to report an error:', e2 && e2.message);
    }
  });
}

function meshRefusal(req) {
  try {
    if (require('../lib/corporate/guard').isReplicatedWorkspace(db, req.workspaceId)) {
      return 'Automation is not available in a workspace replicated over the mesh: hooks are not replicated, so its screens would never see what a hook does.';
    }
  } catch (_) { /* no mesh */ }
  return null;
}

function publicOrigin(req) {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  return configured || `${req.protocol}://${req.get('host')}`;
}
const hookUrl = (req, id, secret) => `${publicOrigin(req)}/api/hooks/in/${id}/${secret}`;

function present(req, h) {
  const cfg = hooks.parseConfig(h);
  const live = hooks.liveCount(db, h);
  const now = Math.floor(Date.now() / 1000);
  const overrides = db.prepare('SELECT COUNT(*) AS n FROM automation_overrides WHERE hook_id = ? AND ends_at > ?').get(h.id, now).n;
  return {
    id: h.id, name: h.name, kind: h.kind, enabled: !!h.enabled, config: cfg,
    // The secret is never stored, so the URL can only be shown at creation or after a rotation.
    url_hint: `${publicOrigin(req)}/api/hooks/in/${h.id}/…`,
    has_signing_secret: !!h.hmac_secret_enc,
    live_alerts: live, screens_overridden: overrides,
    call_count: h.call_count, last_called_at: h.last_called_at,
    created_at: h.created_at, updated_at: h.updated_at,
  };
}

function loadHook(req, res) {
  const h = db.prepare('SELECT * FROM automation_hooks WHERE id = ? AND workspace_id = ?').get(req.params.id, req.workspaceId);
  if (!h) { res.status(404).json({ error: 'Hook not found' }); return null; }
  return h;
}

router.get('/', (req, res) => {
  if (!access(req, res)) return;
  const rows = db.prepare('SELECT * FROM automation_hooks WHERE workspace_id = ? ORDER BY name').all(req.workspaceId);
  res.json({ hooks: rows.map((h) => present(req, h)), kinds: hooks.KINDS, events: events.EVENTS, api_base: `${publicOrigin(req)}/api/zapier` });
});

router.get('/subscriptions', (req, res) => {
  if (!access(req, res)) return;
  const rows = db.prepare('SELECT * FROM automation_subscriptions WHERE workspace_id = ? ORDER BY created_at DESC').all(req.workspaceId);
  res.json(rows.map((s) => {
    let host = '';
    try { host = new URL(s.target_url).host; } catch { host = ''; }
    const counts = db.prepare("SELECT status, COUNT(*) AS n FROM automation_deliveries WHERE subscription_id = ? GROUP BY status").all(s.id);
    const tok = s.token_id ? db.prepare('SELECT name FROM api_tokens WHERE id = ?').get(s.token_id) : null;
    // The target URL is the receiver's credential (a Zapier catch-hook URL): only its host is shown.
    return { id: s.id, event: s.event, target_host: host, token_name: tok ? tok.name : null, last_ok_at: s.last_ok_at, last_error: s.last_error,
      deliveries: Object.fromEntries(counts.map((c) => [c.status, c.n])), created_at: s.created_at };
  }));
});

router.delete('/subscriptions/:id', (req, res) => {
  if (!access(req, res, { write: true })) return;
  const r = db.prepare('DELETE FROM automation_subscriptions WHERE id = ? AND workspace_id = ?').run(req.params.id, req.workspaceId);
  if (!r.changes) return res.status(404).json({ error: 'Subscription not found' });
  db.prepare("UPDATE automation_deliveries SET status = 'failed', last_error = 'unsubscribed' WHERE subscription_id = ? AND status = 'pending'").run(req.params.id);
  logActivity(req.user.id, 'automation:unsubscribed', `subscription ${req.params.id}`, null, getClientIp(req), req.workspaceId);
  res.json({ ok: true });
});

router.get('/events', (req, res) => {
  if (!access(req, res)) return;
  const type = events.EVENTS.includes(req.query.event) ? req.query.event : null;
  res.json(events.recent(db, req.workspaceId, type, req.query.limit));
});

/*
 * QA pass 3 (journey-f2): "raise an emergency alert now" from the dashboard, without first building a
 * webhook. It is the SAME machinery as an emergency hook (lib/automation/hooks.js): the workspace gets
 * one hook marked via = 'manual' (created on first use, every screen, shown on the Automation page
 * like the Zapier one), and Raise runs it for real with the headline and message typed in. The
 * Screens page reads GET /emergency to show what is live, and End now ends every emergency and mass
 * notification hook's live alerts, the same as each card's End now.
 */
const EMERGENCY_KINDS = ['emergency', 'mass_notification'];

function liveEmergency(workspaceId) {
  const feeds = require('../lib/cap/feeds');
  const rows = db.prepare(`SELECT * FROM automation_hooks WHERE workspace_id = ? AND kind IN (${EMERGENCY_KINDS.map(() => '?').join(',')})`)
    .all(workspaceId, ...EMERGENCY_KINDS);
  const live = [];
  const screens = new Set();
  for (const h of rows) {
    for (const f of hooks.hookFeeds(db, h)) {
      const alerts = feeds.liveAlerts(db, f);
      if (!alerts.length) continue;
      for (const d of feeds.devicesInScope(db, f)) screens.add(d);
      // QA pass 4 (ui4-2): the message too. Raise takes a message without a headline, and then the
      // headline is empty and the dashboard had nothing to say about what is live.
      for (const a of alerts) live.push({ hook_id: h.id, hook_name: h.name, headline: a.headline || '', message: String(a.description || '').slice(0, 500), severity: a.severity || null, expires: a.expires || null });
    }
  }
  return { live, screens: screens.size, hooks: rows };
}

/*
 * QA pass 5 (friction): an organization-wide drill had to be raised once per workspace, switching
 * workspace each time, and ended the same way. An organization owner or admin may now raise (and end)
 * one alert in EVERY workspace of the organization at once (`organization: true`). It is the same
 * per-workspace machinery run once per workspace, nothing new on the screens: each workspace gets its
 * own manual hook, its own audit entry and its own End now. A workspace that cannot take it (replicated
 * over the mesh, or its emergency hook switched off) is skipped and named in the answer. The org-wide
 * Corporate emergency alerts (routes/corporate-emergency.js) stay the path for triggers on screens.
 */
function orgScope(req) {
  const ws = req.workspaceId ? db.prepare('SELECT id, organization_id FROM workspaces WHERE id = ?').get(req.workspaceId) : null;
  if (!ws || !ws.organization_id || req.viaToken) return null;
  const m = db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(ws.organization_id, req.user.id);
  const isPlatformAdmin = require('../middleware/auth').isPlatformRole(req.user.role);
  if (!isPlatformAdmin && !(m && (m.role === 'org_owner' || m.role === 'org_admin'))) return null;
  const workspaces = db.prepare('SELECT id, name FROM workspaces WHERE organization_id = ? ORDER BY name').all(ws.organization_id);
  return { organizationId: ws.organization_id, workspaces };
}

function isReplicated(workspaceId) {
  try { return !!require('../lib/corporate/guard').isReplicatedWorkspace(db, workspaceId); } catch (_) { return false; }
}

/*
 * QA pass 7 (friction): alerts a CAP feed raised (Emergency feeds page) on this workspace's screens.
 * They were shown only on that page, so the Screens page said nothing while two screens showed a
 * warning. Listed apart from `live` (the hook alerts End now ends): a feed's alert ends when the
 * feed drops it, so the banner shows it without End now.
 */
function liveCap(workspaceId) {
  const feeds = require('../lib/cap/feeds');
  const live = [];
  const screens = new Set();
  for (const f of db.prepare("SELECT * FROM cap_feeds WHERE workspace_id = ? AND enabled = 1 AND IFNULL(source, '') != 'hook' ORDER BY created_at, rowid").all(workspaceId)) {
    const alerts = feeds.liveAlerts(db, f);
    if (!alerts.length) continue;
    for (const d of feeds.devicesInScope(db, f)) screens.add(d);
    for (const a of alerts) live.push({ feed_id: f.id, feed_name: f.name, headline: a.headline || '', message: String(a.description || '').slice(0, 500), severity: a.severity || null, expires: a.expires || null });
  }
  return { live, screens: screens.size };
}

/*
 * The live part is read by the Screens page for everyone who sees Screens, even with Automation
 * hidden by a member group (lib/page-access.js HIDDEN_READ_OPEN). For them can_raise is false:
 * raising and ending stay behind the Automation page.
 */
function automationHidden(req) {
  try { return require('../lib/page-access').accessForReq(db, req).core.has('automation'); } catch (_) { return false; }
}

router.get('/emergency', (req, res) => {
  const ctx = access(req, res); if (!ctx) return;
  const { live, screens } = liveEmergency(req.workspaceId);
  const hidden = automationHidden(req);
  const org = hidden ? null : orgScope(req);
  const cap = liveCap(req.workspaceId);
  const out = { live, screens, can_raise: !hidden && !!(ctx.actingAs || ctx.workspaceRole === 'workspace_admin'), cap_live: cap.live, cap_screens: cap.screens };
  if (org && org.workspaces.length > 1) {
    let liveWs = 0, liveScreens = 0;
    for (const w of org.workspaces) {
      const l = liveEmergency(w.id);
      if (l.live.length) { liveWs++; liveScreens += l.screens; }
    }
    Object.assign(out, { can_raise_org: true, org_workspaces: org.workspaces.length, org_live: { workspaces: liveWs, screens: liveScreens } });
  }
  res.json(out);
});

/** Raise one alert in one workspace through its manual emergency hook. Never throws a refusal: returns it. */
async function raiseIn(req, workspaceId, { headline, message, expires_min }) {
  if (isReplicated(workspaceId)) return { ok: false, status: 409, code: 'MESH_REPLICATED', error: 'Automation is not available in a workspace replicated over the mesh: hooks are not replicated, so its screens would never see what a hook does.' };
  const v = hooks.validateConfig(db, workspaceId, 'emergency', {
    op: 'raise', scopes: [{ scope_kind: 'workspace' }], expires_min, severity: 'Extreme',
    headline: '{{body.headline}}', description: '{{body.message}}', alert_id: '{{body.id}}', event: 'Emergency',
  });
  if (v.error) return { ok: false, status: 400, error: v.error };
  const cfg = { ...v.config, via: 'manual' };
  let h = db.prepare("SELECT * FROM automation_hooks WHERE workspace_id = ? AND kind = 'emergency' AND json_extract(config, '$.via') = 'manual'").get(workspaceId);
  if (h && !h.enabled) {
    return { ok: false, status: 409, code: 'EMERGENCY_HOOK_DISABLED', error: 'The emergency alert hook is switched off on the Automation page. Switch it back on there to raise an alert.' };
  }
  if (!h) {
    const id = crypto.randomUUID();
    db.prepare(`INSERT INTO automation_hooks (id, workspace_id, name, kind, config, secret_hash, enabled, created_by)
      VALUES (?, ?, ?, 'emergency', ?, ?, 1, ?)`).run(id, workspaceId, 'Emergency alert (dashboard)', JSON.stringify(cfg), hooks.newSecret().hash, req.user.id);
    h = db.prepare('SELECT * FROM automation_hooks WHERE id = ?').get(id);
  } else {
    db.prepare("UPDATE automation_hooks SET config = ?, updated_at = strftime('%s','now') WHERE id = ?").run(JSON.stringify(cfg), h.id);
    h = db.prepare('SELECT * FROM automation_hooks WHERE id = ?').get(h.id);
  }
  const body = { id: `manual-${crypto.randomUUID()}`, headline, message };
  const r = await hooks.run(db, h, { body, text: JSON.stringify(body), format: 'json' }, { io: req.app.get('io') });
  logActivity(req.user.id, 'automation:emergency_raised', `${headline || message}`.slice(0, 200), null, getClientIp(req), workspaceId);
  if (r.ok) namedEventCovers(req);   // the named event covers the request row (verify5-4)
  return { ok: !!r.ok, status: r.ok ? 200 : (r.status || 500), raised: r.raised || 0, screens: r.screens || 0, hook_id: h.id, ...(r.ok ? {} : { error: r.outcome }) };
}

function endIn(req, workspaceId) {
  const before = liveEmergency(workspaceId);
  for (const h of before.hooks) {
    hooks.endAll(db, h);
    require('../lib/automation/overrides').stop(db, { workspaceId: h.workspace_id, hookId: h.id });
  }
  logActivity(req.user.id, 'automation:emergency_ended', `${before.live.length} alert(s)`, null, getClientIp(req), workspaceId);
  namedEventCovers(req);   // the named event covers the request row (verify5-4)
  return { ended: before.live.length, screens: before.screens };
}

const ORG_ONLY = 'Only an owner or admin of the organization can raise or end an alert in every workspace.';

router.post('/emergency/raise', asyncRoute(async (req, res) => {
  if (!access(req, res, { write: true })) return;
  const b = req.body || {};
  const headline = typeof b.headline === 'string' ? b.headline.trim().slice(0, 500) : '';
  const message = typeof b.message === 'string' ? b.message.trim().slice(0, 2000) : '';
  if (b.organization === true) {
    const org = orgScope(req);
    if (!org) return res.status(403).json({ error: ORG_ONLY, code: 'EMERGENCY_ORG_ADMIN_REQUIRED' });
    if (!headline && !message) return res.status(400).json({ error: 'An alert needs a headline or a message.', code: 'EMERGENCY_EMPTY' });
    const workspaces = [];
    let screens = 0;
    for (const w of org.workspaces) {
      const r = await raiseIn(req, w.id, { headline, message, expires_min: b.expires_min });
      screens += r.ok ? r.screens : 0;
      workspaces.push({ id: w.id, name: w.name, ok: r.ok, screens: r.screens || 0, ...(r.ok ? {} : { error: r.error, code: r.code || null }) });
    }
    const okCount = workspaces.filter((w) => w.ok).length;
    return res.status(okCount ? 200 : 409).json({ ok: okCount > 0, organization: true, screens, workspaces, skipped: workspaces.length - okCount });
  }
  const mesh = meshRefusal(req);
  if (mesh) return res.status(409).json({ error: mesh, code: 'MESH_REPLICATED' });
  if (!headline && !message) return res.status(400).json({ error: 'An alert needs a headline or a message.', code: 'EMERGENCY_EMPTY' });
  const r = await raiseIn(req, req.workspaceId, { headline, message, expires_min: b.expires_min });
  if (!r.ok && r.code) return res.status(r.status).json({ error: r.error, code: r.code });
  if (!r.ok && r.status === 400) return res.status(400).json({ error: r.error });
  res.status(r.status).json({ ok: r.ok, raised: r.raised || 0, screens: r.screens || 0, hook_id: r.hook_id, ...(r.ok ? {} : { error: r.error }) });
}));

router.post('/emergency/end', (req, res) => {
  if (!access(req, res, { write: true })) return;
  if (req.body && req.body.organization === true) {
    const org = orgScope(req);
    if (!org) return res.status(403).json({ error: ORG_ONLY, code: 'EMERGENCY_ORG_ADMIN_REQUIRED' });
    let ended = 0, screens = 0;
    const workspaces = [];
    for (const w of org.workspaces) {
      const r = endIn(req, w.id);
      ended += r.ended; screens += r.screens;
      if (r.ended) workspaces.push({ id: w.id, name: w.name, ended: r.ended, screens: r.screens });
    }
    return res.json({ ok: true, organization: true, ended, screens, workspaces });
  }
  const r = endIn(req, req.workspaceId);
  res.json({ ok: true, ended: r.ended, screens: r.screens });
});

router.get('/:id', (req, res) => {
  if (!access(req, res)) return;
  const h = loadHook(req, res); if (!h) return;
  res.json(present(req, h));
});

router.get('/:id/calls', (req, res) => {
  if (!access(req, res)) return;
  const h = loadHook(req, res); if (!h) return;
  res.json(db.prepare('SELECT at, status, outcome, test FROM automation_hook_calls WHERE hook_id = ? ORDER BY id DESC LIMIT 50').all(h.id)
    .map((c) => ({ ...c, test: !!c.test })));
});

router.post('/', (req, res) => {
  if (!access(req, res, { write: true })) return;
  const mesh = meshRefusal(req);
  if (mesh) return res.status(409).json({ error: mesh, code: 'MESH_REPLICATED' });
  const n = hooks.normaliseInput(db, req.workspaceId, req.body);
  if (n.error) return res.status(400).json(require('../lib/api-errors').errorBody(n.error, n.field));
  const count = db.prepare('SELECT COUNT(*) AS n FROM automation_hooks WHERE workspace_id = ?').get(req.workspaceId).n;
  if (count >= 100) return res.status(409).json({ error: 'A workspace can have up to 100 hooks.' });
  const id = crypto.randomUUID();
  const { secret, hash } = hooks.newSecret();
  const f = n.fields;
  db.prepare(`INSERT INTO automation_hooks (id, workspace_id, name, kind, config, secret_hash, hmac_secret_enc, enabled, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, req.workspaceId, f.name, f.kind, f.config, hash, f.hmac_secret_enc || null, f.enabled === undefined ? 1 : f.enabled, req.user.id);
  logActivity(req.user.id, 'automation:hook_created', `${f.name} (${f.kind})`, null, getClientIp(req), req.workspaceId);
  const h = db.prepare('SELECT * FROM automation_hooks WHERE id = ?').get(id);
  res.status(201).json({ ...present(req, h), url: hookUrl(req, id, secret) });
});

router.put('/:id', (req, res) => {
  if (!access(req, res, { write: true })) return;
  const h = loadHook(req, res); if (!h) return;
  const n = hooks.normaliseInput(db, req.workspaceId, req.body, h);
  if (n.error) return res.status(400).json(require('../lib/api-errors').errorBody(n.error, n.field));
  const cols = Object.keys(n.fields);
  if (cols.length) {
    db.prepare(`UPDATE automation_hooks SET ${cols.map((c) => `${c} = @${c}`).join(', ')}, updated_at = strftime('%s','now') WHERE id = @id`)
      .run({ ...n.fields, id: h.id });
  }
  const after = db.prepare('SELECT * FROM automation_hooks WHERE id = ?').get(h.id);
  // Disabling an emergency hook takes down what it raised; re-enabling does not resurrect it.
  if (h.enabled && !after.enabled) {
    hooks.endAll(db, after);
    require('../lib/automation/overrides').stop(db, { workspaceId: h.workspace_id, hookId: h.id });
  }
  logActivity(req.user.id, 'automation:hook_updated', `${after.name} (${after.kind})`, null, getClientIp(req), req.workspaceId);
  res.json(present(req, after));
});

router.post('/:id/rotate', (req, res) => {
  if (!access(req, res, { write: true })) return;
  const h = loadHook(req, res); if (!h) return;
  const { secret, hash } = hooks.newSecret();
  db.prepare("UPDATE automation_hooks SET secret_hash = ?, updated_at = strftime('%s','now') WHERE id = ?").run(hash, h.id);
  logActivity(req.user.id, 'automation:hook_rotated', h.name, null, getClientIp(req), req.workspaceId);
  res.json({ ...present(req, db.prepare('SELECT * FROM automation_hooks WHERE id = ?').get(h.id)), url: hookUrl(req, h.id, secret) });
});

/*
 * Test-fire: runs the hook for real with the body given (or a representative one), marked as a test
 * in the call log. It is not a dry run — a test of an emergency hook shows the alert on screens, so
 * the page says so and offers End now (POST /:id/end) while the hook has something live. The one
 * exception is a table hook: its test is a dry run (lib/automation/hooks.js runData), because the
 * sample body is an empty list and a "Replace all rows" hook run for real with it empties the table.
 */
router.post('/:id/test', asyncRoute(async (req, res) => {
  if (!access(req, res, { write: true })) return;
  const h = loadHook(req, res); if (!h) return;
  const body = req.body && req.body.body !== undefined ? req.body.body : sampleBody(h);
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const parsed = hooks.parseBody(Buffer.from(raw), typeof body === 'string' && raw.trimStart().startsWith('<') ? 'application/xml' : 'application/json');
  const r = await hooks.run(db, h, parsed, { io: req.app.get('io'), test: true });
  logActivity(req.user.id, 'automation:hook_tested', `${h.name}: ${r.outcome}`, null, getClientIp(req), req.workspaceId);
  // QA pass 3 (journey-f18): counts as well as the log line, so the dashboard words it in the
  // person's language ("Shown on 2 screens") instead of showing the English outcome.
  res.status(r.ok ? 200 : 422).json({ ok: r.ok, outcome: r.outcome,
    ...(Number.isFinite(r.raised) ? { raised: r.raised, cleared: r.cleared || 0, screens: r.screens || 0 } : {}) });
}));

/*
 * End now: take down what a hook has live — the alerts it raised and the screens it switched — the
 * same as switching it off (PUT above), but the hook stays on. A test's clear, and a manual one.
 */
router.post('/:id/end', (req, res) => {
  if (!access(req, res, { write: true })) return;
  const h = loadHook(req, res); if (!h) return;
  hooks.endAll(db, h);
  require('../lib/automation/overrides').stop(db, { workspaceId: h.workspace_id, hookId: h.id });
  logActivity(req.user.id, 'automation:hook_ended', `${h.name} (${h.kind})`, null, getClientIp(req), req.workspaceId);
  res.json(present(req, db.prepare('SELECT * FROM automation_hooks WHERE id = ?').get(h.id)));
});

function sampleBody(h) {
  if (h.kind === 'emergency') return { id: 'test-1', headline: 'Test alert', message: 'This is a test of the emergency hook.', status: 'active' };
  if (h.kind === 'mass_notification') return { alertId: 'test-1', title: 'Test alert', message: 'This is a test of the mass notification hook.', status: 'active' };
  if (h.kind === 'data') return sampleDataBody(h);
  return {};
}

/*
 * A table hook's test body: ONE sample row, built from the table's own columns and put where the hook's
 * Rows field reads from ({{body.items}} -> { items: [row] }, {{body}} -> [row]). It used to be an empty
 * list, so the guide's own example (Rows: {{body.items}}) failed with "No rows in the body" before the
 * dry run (#703) could say what a real call would do. A test is a dry run, so the sample never lands.
 */
function sampleDataBody(h) {
  const cfg = hooks.parseConfig(h) || {};
  const ds = db.prepare('SELECT config FROM data_sources WHERE id = ? AND workspace_id = ?').get(cfg.data_source_id || '', h.workspace_id);
  let columns = [];
  try { columns = (JSON.parse((ds && ds.config) || '{}').columns || []).map(String); } catch { /* no columns: runData says so */ }
  const row = Object.fromEntries(columns.map((c) => [c, `sample ${c}`]));
  const m = /^\s*\{\{\s*body((?:\.[A-Za-z0-9_-]+)*)\s*\}\}\s*$/.exec(String(cfg.rows || '{{body}}'));
  const path = m && m[1] ? m[1].slice(1).split('.') : [];
  return path.reduceRight((inner, key) => ({ [key]: inner }), [row]);
}

router.delete('/:id', (req, res) => {
  if (!access(req, res, { write: true })) return;
  const h = loadHook(req, res); if (!h) return;
  hooks.removeHook(db, h);
  logActivity(req.user.id, 'automation:hook_deleted', `${h.name} (${h.kind})`, null, getClientIp(req), req.workspaceId);
  res.json({ ok: true });
});

module.exports = router;
