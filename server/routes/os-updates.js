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
 *   GET /             { workspace, groups, screens, summary } (any member; read-only)
 *   PUT /workspace    { os_update_policy, os_update_time }, workspace admins only
 */

const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { db } = require('../db/database');
const dh = require('../lib/device-health');
const playerCapabilities = require('../lib/player-capabilities');
const { canRead, canAdminWorkspace } = require('../lib/permissions');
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
    SELECT d.*, t.storage_free_mb, t.storage_total_mb, t.temperature_c
    FROM devices d
    LEFT JOIN device_telemetry t ON t.rowid = ${latestTelemetryIdSql('d.id')}
    WHERE d.workspace_id = ?
    ORDER BY d.sort_order ASC, d.created_at ASC
  `).all(ws.id);
  const summary = { screens: 0, capable: 0, reporting: 0, with_updates: 0, with_security: 0, reboot_needed: 0, failed: 0 };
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
    return {
      id: d.id,
      name: d.name,
      status: d.status,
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
  });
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
