'use strict';

/*
 * OS updates across the workspace (lib/device-health.js; the user guide is
 * frontend/guides/digital-signage-screen-health-settings.html): one page that shows every
 * screen's OS update state, the workspace default policy, and each group's policy.
 *
 * Mounted JWT-only with resolveTenancy (config/api-surface.js): every handler acts on the caller's
 * ACTIVE workspace and never takes a workspace id from the request. An integrator with an API token
 * still sets a group's or a screen's policy through /api/groups and /api/devices.
 *
 *   GET /             { workspace, groups, screens, summary, risk } (any member; read-only)
 *   PUT /workspace    { os_update_policy, os_update_time }, workspace admins only
 *
 * Snooze and formal risk acceptance of security findings (lib/os-risk.js,
 * docs/os-update-risk-acceptance.md). The organization is always the active workspace's.
 *
 *   POST   /risk/snoozes       { scope: 'device'|'organization', device_id?, code?, days, reason }
 *                              a screen: workspace admins; the whole organization: org admins
 *   DELETE /risk/snoozes/:id   end a snooze early (who may create it may end it)
 *   GET    /risk/acceptances   every acceptance record of the organization, snapshots included (org admins)
 *   POST   /risk/acceptances   { confirm: 'I accept the risk' } accept or renew (org admins)
 *   PUT    /risk/settings      { renewal_md?: 'MM-DD', snooze_max_days?: 7|30|90 } (org admins)
 */

const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { db } = require('../db/database');
const dh = require('../lib/device-health');
const playerCapabilities = require('../lib/player-capabilities');
const { canRead, canAdmin, canAdminWorkspace, isOrgAdmin } = require('../lib/permissions');
const risk = require('../lib/os-risk');
const { latestTelemetryIdSql } = require('../lib/latest-row');
const { logActivity, getClientIp } = require('../services/activity');

const CAP = 'system.os_update';

function loadWorkspace(req, res) {
  if (!req.workspaceId) { res.status(403).json({ error: 'No workspace context' }); return null; }
  if (!canRead(req)) { res.status(403).json({ error: 'Workspace access required' }); return null; }
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.workspaceId);
  if (!ws) { res.status(404).json({ error: 'workspace not found' }); return null; }
  return ws;
}

function workspaceView(req, ws) {
  return {
    os_update_policy: dh.validPolicy(ws.os_update_policy) ? ws.os_update_policy : null,
    os_update_time: ws.os_update_time && dh.validTime(ws.os_update_time) ? ws.os_update_time : null,
    can_admin: !!canAdminWorkspace(db, req.user, ws),
  };
}

router.get('/', (req, res) => {
  const ws = loadWorkspace(req, res);
  if (!ws) return;
  const nowS = Math.floor(Date.now() / 1000);
  const wsDefault = dh.workspaceOsUpdate(db, ws.id);
  // d.* is read for the capability and platform rules; only the fields below are returned, so no
  // device secret (device_token and the like) can leave through this route.
  // security-ok(sql-dynamic): only constant text and latestTelemetryIdSql('d.id'), a fixed subquery over a literal column (lib/latest-row.js)
  const devices = db.prepare(`
    SELECT d.*, t.storage_free_mb, t.storage_total_mb, t.temperature_c,
           t.cache_mb, t.content_mb, t.media_storage, t.media_free_mb
    FROM devices d
    LEFT JOIN device_telemetry t ON t.rowid = ${latestTelemetryIdSql('d.id')}
    WHERE d.workspace_id = ?
    ORDER BY d.sort_order ASC, d.created_at ASC
  `).all(ws.id);
  const summary = { screens: 0, capable: 0, reporting: 0, with_updates: 0, with_security: 0, reboot_needed: 0, failed: 0 };
  const rk = ws.organization_id ? risk.classifier(db, ws.organization_id, nowS) : null;
  const riskCounts = { accepted: 0, snoozed: 0, overdue: 0, pending: 0 };
  const capableIds = new Set();
  const screens = devices.map((d) => {
    const capable = playerCapabilities.supports(d, CAP);
    if (capable) capableIds.add(d.id);
    const health = dh.parseStored(d.os_health);
    const healthAt = d.os_health_at ? Number(d.os_health_at) : null;
    const stale = !!health && (!healthAt || nowS - healthAt > dh.STALE_S);
    const fresh = !!health && !stale;
    summary.screens++;
    if (capable) summary.capable++;
    if (fresh) {
      summary.reporting++;
      if (health.updates > 0) summary.with_updates++;
      if (health.security_updates > 0) summary.with_security++;
      if (health.reboot_required) summary.reboot_needed++;
      if (health.last_upgrade && health.last_upgrade.state === 'failed') summary.failed++;
    }
    const findings = rk ? risk.findingsOf(d, nowS).map((f) => {
      const c = rk.classify(d.id, f.code);
      riskCounts[c.state]++;
      return { ...f, state: c.state, until: c.until, snooze: c.snooze || null };
    }) : [];
    return {
      id: d.id,
      name: d.name,
      status: d.status,
      findings,
      platform_family: playerCapabilities.platformFamily(d),
      capable,
      health,
      health_at: healthAt,
      stale,
      warnings: dh.healthWarnings(health, healthAt, d, nowS),
      policy: dh.validPolicy(d.os_update_policy) ? d.os_update_policy : null,
      time: d.os_update_time && dh.validTime(d.os_update_time) ? d.os_update_time : null,
      effective: dh.effectiveOsUpdate(db, d, wsDefault),
      last_date: d.os_update_last_date || null,
    };
  });
  const groups = db.prepare(`
    SELECT g.id, g.name, g.color, g.os_update_policy, g.os_update_time,
      (SELECT COUNT(*) FROM device_group_members m WHERE m.group_id = g.id) AS members
    FROM device_groups g WHERE g.workspace_id = ? ORDER BY g.created_at ASC
  `).all(ws.id);
  const memberRows = db.prepare(`
    SELECT m.group_id, m.device_id FROM device_group_members m
    JOIN device_groups g ON g.id = m.group_id WHERE g.workspace_id = ?
  `).all(ws.id);
  const capableCount = {};
  for (const m of memberRows) if (capableIds.has(m.device_id)) capableCount[m.group_id] = (capableCount[m.group_id] || 0) + 1;
  res.json({
    workspace: workspaceView(req, ws),
    groups: groups.map((g) => ({
      id: g.id, name: g.name, color: g.color,
      os_update_policy: dh.validPolicy(g.os_update_policy) ? g.os_update_policy : null,
      os_update_time: g.os_update_time && dh.validTime(g.os_update_time) ? g.os_update_time : null,
      members: Number(g.members) || 0,
      capable_members: capableCount[g.id] || 0,
    })),
    screens,
    summary,
    risk: rk ? riskView(req, ws, rk, riskCounts) : null,
  });
});

/* The organization's cycle as one workspace sees it. Someone who is not an org admin sees the
 * acceptance's snapshot only for this workspace's screens, and its counts for those. */
function riskView(req, ws, rk, counts) {
  const orgAdmin = isOrgAdmin(req);
  const cyc = rk.cycle;
  const acc = risk.acceptanceView(cyc.acceptance, { onlyWorkspace: orgAdmin ? null : ws.id });
  if (acc && !orgAdmin) {
    acc.device_count = acc.devices.length;
    acc.finding_count = acc.devices.reduce((n, d) => n + d.findings.length, 0);
    acc.rolled_snoozes = undefined;
  }
  return {
    status: cyc.status,
    renewal_md: cyc.renewal_md,
    next_renewal_at: cyc.next_renewal_at,
    window_opens_at: cyc.window_opens_at,
    can_renew: cyc.can_renew,
    acceptance: acc,
    counts,
    snooze_max_days: cyc.snooze_max_days,
    snooze_days: risk.SNOOZE_DAYS.filter((n) => n <= cyc.snooze_max_days),
    org_snoozes: rk.snoozes.filter((z) => !z.device_id).map((z) => ({
      id: z.id, code: z.code, days: z.days, reason: z.reason, by: z.created_by_name, at: z.created_at, until: z.expires_at,
    })),
    phrase: risk.CONFIRM_PHRASE,
    // What an acceptance made now would cover, across the organization: org admins only.
    open_findings: orgAdmin ? risk.orgFindings(db, ws.organization_id).map((d) => ({
      id: d.id, name: d.name, workspace_name: d.workspace_name, findings: d.findings.map((f) => ({ code: f.code })),
    })) : undefined,
    can_snooze: !!canAdmin(req),
    can_org: !!orgAdmin,
  };
}

function riskContext(req, res) {
  const ws = loadWorkspace(req, res);
  if (!ws) return null;
  if (!ws.organization_id) { res.status(409).json({ error: 'This workspace belongs to no organization.' }); return null; }
  return ws;
}

router.post('/risk/snoozes', (req, res) => {
  const ws = riskContext(req, res);
  if (!ws) return;
  const body = req.body || {};
  const scope = body.scope === 'organization' ? 'organization' : body.scope === 'device' ? 'device' : null;
  if (!scope) return res.status(400).json({ error: "scope must be 'device' or 'organization'" });
  const code = body.code == null || body.code === '' ? null : body.code;
  if (code !== null && !risk.FINDING_CODES.includes(code)) {
    return res.status(400).json({ error: `code must be one of ${risk.FINDING_CODES.join(', ')}, or null for every finding` });
  }
  const days = Number(body.days);
  if (!risk.SNOOZE_DAYS.includes(days)) return res.status(400).json({ error: 'days must be 7, 30 or 90' });
  const reason = risk.cleanReason(body.reason);
  if (!reason) return res.status(400).json({ error: 'Say why (a reason of at least 3 characters).' });
  const nowS = Math.floor(Date.now() / 1000);
  const max = risk.cycle(db, ws.organization_id, nowS).snooze_max_days;
  if (days > max) return res.status(400).json({ error: `Your organization allows snoozes of at most ${max} days.` });

  let device = null;
  if (scope === 'device') {
    if (!canAdmin(req)) return res.status(403).json({ error: 'Only a workspace admin can snooze a finding.' });
    device = typeof body.device_id === 'string'
      ? db.prepare('SELECT id, name, workspace_id, os_health, os_health_at FROM devices WHERE id = ?').get(body.device_id)
      : null;
    // Another workspace's screen answers exactly like one that does not exist.
    if (!device || device.workspace_id !== ws.id) return res.status(404).json({ error: 'Device not found' });
    const rk = risk.classifier(db, ws.organization_id, nowS);
    const open = risk.findingsOf(device, nowS)
      .filter((f) => (code === null || f.code === code) && rk.classify(device.id, f.code).state !== 'accepted');
    if (!open.length) return res.status(409).json({ error: 'This screen has no open, unaccepted finding to snooze.' });
  } else if (!isOrgAdmin(req)) {
    return res.status(403).json({ error: 'Only an organization admin can snooze findings across the organization.' });
  }
  const row = risk.createSnooze(db, {
    orgId: ws.organization_id, workspaceId: device ? ws.id : null, deviceId: device ? device.id : null,
    code, days, reason, userId: req.user.id, nowS,
  });
  try {
    logActivity(req.user.id, 'os_finding_snoozed',
      `Snoozed ${code || 'every OS security finding'} ${device ? `on ${device.name || device.id}` : 'across the organization'} for ${days} days. Reason: ${reason}`,
      device ? device.id : null, getClientIp(req), ws.id);
  } catch (_) { /* never fail the snooze over its log line */ }
  res.status(201).json({
    id: row.id, scope, device_id: row.device_id, code: row.code, days: row.days, reason: row.reason,
    by: row.created_by_name, at: row.created_at, until: row.expires_at,
  });
});

router.delete('/risk/snoozes/:id', (req, res) => {
  const ws = riskContext(req, res);
  if (!ws) return;
  const z = db.prepare('SELECT * FROM os_risk_snoozes WHERE id = ? AND organization_id = ?').get(req.params.id, ws.organization_id);
  // A screen snooze in another workspace is invisible here, like one that does not exist.
  if (!z || (z.device_id && z.workspace_id !== ws.id && !isOrgAdmin(req))) return res.status(404).json({ error: 'Snooze not found' });
  if (z.device_id ? !canAdmin(req) : !isOrgAdmin(req)) {
    return res.status(403).json({ error: z.device_id ? 'Only a workspace admin can end a snooze.' : 'Only an organization admin can end an organization snooze.' });
  }
  const nowS = Math.floor(Date.now() / 1000);
  if (z.ended_at || z.expires_at <= nowS) return res.status(409).json({ error: 'This snooze has already ended.' });
  db.prepare("UPDATE os_risk_snoozes SET ended_at = ?, ended_reason = 'cancelled', ended_by = ? WHERE id = ?").run(nowS, req.user.id, z.id);
  try {
    logActivity(req.user.id, 'os_snooze_ended', `Ended the snooze of ${z.code || 'every OS security finding'} early`,
      z.device_id && z.workspace_id === ws.id ? z.device_id : null, getClientIp(req), ws.id);
  } catch (_) { /* never fail over the log line */ }
  res.json({ ok: true });
});

router.get('/risk/acceptances', (req, res) => {
  const ws = riskContext(req, res);
  if (!ws) return;
  if (!isOrgAdmin(req)) return res.status(403).json({ error: 'Organization admin required' });
  const rows = db.prepare('SELECT * FROM os_risk_acceptances WHERE organization_id = ? ORDER BY accepted_at DESC, rowid DESC').all(ws.organization_id);
  res.json({ acceptances: rows.map((r) => risk.acceptanceView(r)) });
});

router.post('/risk/acceptances', (req, res) => {
  const ws = riskContext(req, res);
  if (!ws) return;
  if (!isOrgAdmin(req)) return res.status(403).json({ error: 'Only an organization admin can accept the risk.' });
  const typed = typeof (req.body || {}).confirm === 'string' ? req.body.confirm.trim() : '';
  if (typed !== risk.CONFIRM_PHRASE) {
    return res.status(400).json({ error: `Type "${risk.CONFIRM_PHRASE}" exactly to confirm.` });
  }
  const nowS = Math.floor(Date.now() / 1000);
  const cyc = risk.cycle(db, ws.organization_id, nowS);
  if (!cyc.can_renew) {
    return res.status(409).json({
      error: 'The current risk acceptance is in force. Renewal opens 30 days before it expires; snooze new findings until then.',
      window_opens_at: cyc.window_opens_at,
    });
  }
  const row = risk.accept(db, { orgId: ws.organization_id, userId: req.user.id, statement: risk.CONFIRM_PHRASE, nowS });
  // The record is organization-wide, so every workspace's activity log carries it.
  const detail = `${cyc.status === 'none' ? 'Accepted' : 'Renewed'} the OS security risk: ${row.finding_count} findings on ${row.device_count} screens, `
    + `${row.rolled_snoozes} snoozes rolled in, expires ${new Date(row.expires_at * 1000).toISOString().slice(0, 10)}`;
  for (const w of db.prepare('SELECT id FROM workspaces WHERE organization_id = ?').all(ws.organization_id)) {
    try { logActivity(req.user.id, 'os_risk_accepted', detail, null, getClientIp(req), w.id); } catch (_) { /* never fail over the log line */ }
  }
  res.status(201).json(risk.acceptanceView(row));
});

router.put('/risk/settings', (req, res) => {
  const ws = riskContext(req, res);
  if (!ws) return;
  if (!isOrgAdmin(req)) return res.status(403).json({ error: 'Only an organization admin can change these settings.' });
  const body = req.body || {};
  const sets = [], values = [];
  if (body.renewal_md !== undefined) {
    if (!risk.validRenewalMd(body.renewal_md)) return res.status(400).json({ error: 'renewal_md must be "MM-DD" (not 02-29)' });
    sets.push('os_risk_renewal_md = ?'); values.push(body.renewal_md);
  }
  if (body.snooze_max_days !== undefined) {
    if (!risk.SNOOZE_DAYS.includes(Number(body.snooze_max_days))) return res.status(400).json({ error: 'snooze_max_days must be 7, 30 or 90' });
    sets.push('os_snooze_max_days = ?'); values.push(Number(body.snooze_max_days));
  }
  if (!sets.length) return res.status(400).json({ error: 'Send renewal_md and/or snooze_max_days' });
  db.prepare(`UPDATE organizations SET ${sets.join(', ')} WHERE id = ?`).run(...values, ws.organization_id);
  const cyc = risk.cycle(db, ws.organization_id);
  try {
    logActivity(req.user.id, 'os_risk_settings',
      `OS risk settings: renewal date ${cyc.renewal_md || 'unset'}, longest snooze ${cyc.snooze_max_days} days`, null, getClientIp(req), ws.id);
  } catch (_) { /* never fail over the log line */ }
  res.json({ renewal_md: cyc.renewal_md, snooze_max_days: cyc.snooze_max_days });
});

router.put('/workspace', (req, res) => {
  const ws = loadWorkspace(req, res);
  if (!ws) return;
  const body = req.body || {};
  const policy = body.os_update_policy === '' ? null : body.os_update_policy;
  const time = body.os_update_time === '' ? null : body.os_update_time;
  if (policy === undefined && time === undefined) {
    return res.status(400).json({ error: 'Send os_update_policy and/or os_update_time' });
  }
  if (policy !== undefined && policy !== null && !dh.validPolicy(policy)) {
    return res.status(400).json({ error: "os_update_policy must be 'notify', 'security', 'all' or null" });
  }
  if (time !== undefined && time !== null && !dh.validTime(time)) {
    return res.status(400).json({ error: 'os_update_time must be "HH:MM" (24h) or null' });
  }
  // The workspace default reaches every screen that has no policy of its own or from a group, so
  // any change to it is a workspace admin's, not only turning installs on.
  if (!canAdminWorkspace(db, req.user, ws)) {
    return res.status(403).json({ error: 'Only a workspace admin can change the workspace OS update policy.' });
  }
  // Turning automatic installs on also needs the 'full' scope on an API token, as on a screen or a
  // group (routes/devices.js, routes/device-groups.js). This router is JWT-only today, so this only
  // matters if it ever moves to the token door.
  if (policy && policy !== 'notify' && policy !== (ws.os_update_policy ?? null)
      && req.viaToken && !require('../middleware/apiToken').scopeAllows(req.tokenScope, 'full')) {
    return res.status(403).json({ error: "An API token needs the 'full' scope to turn on automatic OS updates." });
  }
  const sets = [], values = [];
  if (policy !== undefined) { sets.push('os_update_policy = ?'); values.push(policy); }
  if (time !== undefined) { sets.push('os_update_time = ?'); values.push(time); }
  db.prepare(`UPDATE workspaces SET ${sets.join(', ')} WHERE id = ?`).run(...values, ws.id);
  // A changed policy or time can make tonight's run due again, as on a screen (routes/devices.js).
  db.prepare(`UPDATE devices SET os_update_last_date = NULL
    WHERE workspace_id = ? AND os_update_policy IS NULL AND os_update_last_date IS NOT NULL`).run(ws.id);
  const fresh = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(ws.id);
  try {
    logActivity(req.user.id, 'workspace_os_update_policy',
      `OS updates default: ${fresh.os_update_policy || 'notify (default)'} at ${fresh.os_update_time || dh.DEFAULT_TIME}`,
      null, getClientIp(req), ws.id);
  } catch (_) { /* never fail the change over its log line */ }
  res.json(workspaceView(req, fresh));
});

module.exports = router;
