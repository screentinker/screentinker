'use strict';
/*
 * OS update findings: snooze and formal risk acceptance (docs/os-update-risk-acceptance.md).
 *
 * A FINDING is one security warning code on one screen, from lib/device-health.js healthWarnings():
 * FINDING_CODES below. Each open finding is always in exactly one state:
 *
 *   accepted  covered by the organization's current risk acceptance (its snapshot names this screen
 *             and this code) and the acceptance has not expired. Shows its expiry date.
 *   snoozed   an active snooze covers it (on this screen, or organization-wide), and it is not
 *             accepted. Shows when the snooze ends.
 *   overdue   the organization's acceptance expired (its renewal date passed) and nothing above
 *             covers the finding.
 *   pending   none of the above: flagged, not accepted. A finding that appears mid-cycle lands here.
 *
 * Tier one, SNOOZE: per screen or per organization, 7, 30 or 90 days (the organization's maximum,
 * 30 unless an org admin raises it to 90). One click and a reason; no typed confirmation. The snooze
 * row records who, when and why, and the activity log gets a line.
 *
 * Tier two, RISK ACCEPTANCE: organization-wide, by an org admin who types CONFIRM_PHRASE exactly.
 * The record keeps the admin's name, the time, and a snapshot of every screen in the organization
 * with an open finding and the findings themselves. It expires on the organization's fixed annual
 * renewal date (renewal_md, "MM-DD", UTC), never a per-screen date. A new acceptance (the renewal)
 * is allowed when there is none, when the current one expired, or in the RENEWAL_WINDOW_DAYS
 * before it expires. The renewal refreshes the snapshot and ends every active snooze in the
 * organization as "rolled" into the new record, so snoozed findings become accepted ones.
 *
 * ⚠️ Nothing is dismissed for good without an acceptance on record: a snooze always expires (at most
 * 90 days), acceptance records are never deleted or edited, and the API has no "dismiss" at all.
 */

const crypto = require('crypto');
const dh = require('./device-health');

const FINDING_CODES = Object.freeze(['os_upgrade_failed', 'old_security_patch', 'os_security_updates', 'reboot_required']);
const SNOOZE_DAYS = Object.freeze([7, 30, 90]);
const DEFAULT_SNOOZE_MAX = 30;
const CONFIRM_PHRASE = 'I accept the risk';
const RENEWAL_WINDOW_DAYS = 30;
const DAY_S = 86400;
const MD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const REASON_MAX = 500;
const STATES = Object.freeze(['accepted', 'snoozed', 'overdue', 'pending']);

/** "MM-DD" that exists in every year (so never 02-29), or false. */
function validRenewalMd(v) {
  if (typeof v !== 'string' || !MD.test(v)) return false;
  const [m, d] = v.split('-').map(Number);
  const probe = new Date(Date.UTC(2023, m - 1, d));
  return probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

function mdOf(epochS) {
  const dt = new Date(epochS * 1000);
  let m = dt.getUTCMonth() + 1, d = dt.getUTCDate();
  if (m === 2 && d === 29) d = 28;
  return `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * When an acceptance made at `fromS` expires: 00:00 UTC on the organization's renewal date, the
 * first one more than RENEWAL_WINDOW_DAYS after `fromS`. Renewing inside the window therefore covers
 * the next full year, and an acceptance made on the renewal date itself runs one year.
 */
function expiryFor(renewalMd, fromS) {
  const [m, d] = renewalMd.split('-').map(Number);
  const base = fromS + RENEWAL_WINDOW_DAYS * DAY_S;
  let y = new Date(base * 1000).getUTCFullYear();
  let at = Date.UTC(y, m - 1, d) / 1000;
  if (at <= base) at = Date.UTC(y + 1, m - 1, d) / 1000;
  return at;
}

function snoozeMax(org) {
  const n = Number(org && org.os_snooze_max_days);
  return SNOOZE_DAYS.includes(n) ? n : DEFAULT_SNOOZE_MAX;
}

/** The open findings of one screen: its fresh OS warnings whose code is a finding code. */
function findingsOf(device, nowS = Math.floor(Date.now() / 1000)) {
  const health = dh.parseStored(device.os_health);
  const at = device.os_health_at ? Number(device.os_health_at) : null;
  return dh.healthWarnings(health, at, null, nowS)
    .filter((w) => FINDING_CODES.includes(w.code))
    .map((w) => {
      const f = { code: w.code, level: w.level };
      if (w.count != null) f.count = w.count;
      if (w.patch) f.patch = w.patch;
      return f;
    });
}

function parseSnapshot(text) {
  try {
    const s = JSON.parse(text);
    return s && Array.isArray(s.devices) ? s : { devices: [] };
  } catch { return { devices: [] }; }
}

function loadOrg(db, orgId) {
  return db.prepare('SELECT id, name, os_risk_renewal_md, os_snooze_max_days FROM organizations WHERE id = ?').get(orgId) || null;
}

function latestAcceptance(db, orgId) {
  return db.prepare('SELECT * FROM os_risk_acceptances WHERE organization_id = ? ORDER BY accepted_at DESC, rowid DESC LIMIT 1').get(orgId) || null;
}

/**
 * The organization's cycle: { status: 'none' | 'current' | 'renewal_due' | 'overdue', acceptance,
 * renewal_md, next_renewal_at, window_opens_at, can_renew, snooze_max_days }.
 */
function cycle(db, orgId, nowS = Math.floor(Date.now() / 1000)) {
  const org = loadOrg(db, orgId);
  const acc = latestAcceptance(db, orgId);
  const renewalMd = org && validRenewalMd(org.os_risk_renewal_md) ? org.os_risk_renewal_md : null;
  let status = 'none';
  if (acc) {
    if (nowS >= acc.expires_at) status = 'overdue';
    else if (nowS >= acc.expires_at - RENEWAL_WINDOW_DAYS * DAY_S) status = 'renewal_due';
    else status = 'current';
  }
  return {
    status,
    acceptance: acc,
    renewal_md: renewalMd,
    next_renewal_at: acc ? acc.expires_at : null,
    window_opens_at: acc ? acc.expires_at - RENEWAL_WINDOW_DAYS * DAY_S : null,
    can_renew: status !== 'current',
    snooze_max_days: snoozeMax(org),
  };
}

function activeSnoozes(db, orgId, nowS = Math.floor(Date.now() / 1000)) {
  return db.prepare(`SELECT * FROM os_risk_snoozes
    WHERE organization_id = ? AND ended_at IS NULL AND expires_at > ? ORDER BY expires_at DESC`).all(orgId, nowS);
}

/**
 * A classifier for one organization at one moment: classify(deviceId, code) -> { state, until,
 * snooze }. Reads the cycle and the snoozes once, so a page of many screens costs two queries.
 */
function classifier(db, orgId, nowS = Math.floor(Date.now() / 1000)) {
  const cyc = cycle(db, orgId, nowS);
  const snoozes = activeSnoozes(db, orgId, nowS);
  const accepted = new Set();
  const acceptedLive = cyc.acceptance && (cyc.status === 'current' || cyc.status === 'renewal_due');
  if (acceptedLive) {
    for (const d of parseSnapshot(cyc.acceptance.snapshot).devices) {
      for (const f of d.findings || []) accepted.add(`${d.id}|${f.code}`);
    }
  }
  function classify(deviceId, code) {
    if (acceptedLive && accepted.has(`${deviceId}|${code}`)) {
      return { state: 'accepted', until: cyc.acceptance.expires_at, acceptance_id: cyc.acceptance.id };
    }
    // Ordered by expires_at DESC: the first match is the one that lasts longest.
    const s = snoozes.find((z) => (z.device_id == null || z.device_id === deviceId) && (z.code == null || z.code === code));
    if (s) {
      return {
        state: 'snoozed', until: s.expires_at,
        snooze: { id: s.id, scope: s.device_id ? 'device' : 'organization', code: s.code, by: s.created_by_name, at: s.created_at, reason: s.reason, days: s.days },
      };
    }
    if (cyc.status === 'overdue') return { state: 'overdue', until: cyc.acceptance.expires_at };
    return { state: 'pending', until: null };
  }
  return { cycle: cyc, snoozes, classify };
}

/** Every screen in the organization with an open finding, for a snapshot. */
function orgFindings(db, orgId, nowS = Math.floor(Date.now() / 1000)) {
  const rows = db.prepare(`
    SELECT d.id, d.name, d.workspace_id, w.name AS workspace_name, d.os_health, d.os_health_at
    FROM devices d JOIN workspaces w ON w.id = d.workspace_id
    WHERE w.organization_id = ? AND d.os_health IS NOT NULL
    ORDER BY w.name, d.name, d.id`).all(orgId);
  const out = [];
  for (const d of rows) {
    const findings = findingsOf(d, nowS);
    if (findings.length) out.push({ id: d.id, name: d.name || d.id, workspace_id: d.workspace_id, workspace_name: d.workspace_name, findings });
  }
  return out;
}

function cleanReason(v) {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, REASON_MAX);
  return s.length >= 3 ? s : null;
}

function userLabel(db, userId) {
  const u = db.prepare('SELECT name, email FROM users WHERE id = ?').get(userId) || {};
  return { name: (u.name && u.name.trim()) || u.email || String(userId), email: u.email || null };
}

/**
 * Snooze. scope 'device' (deviceRow given) or 'organization'. code null = every finding in scope.
 * Returns the row. The caller has checked who may do it and validated days against snoozeMax.
 */
function createSnooze(db, { orgId, workspaceId, deviceId, code, days, reason, userId, nowS = Math.floor(Date.now() / 1000) }) {
  const who = userLabel(db, userId);
  const row = {
    id: crypto.randomUUID(),
    organization_id: orgId,
    workspace_id: workspaceId || null,
    device_id: deviceId || null,
    code: code || null,
    days,
    reason,
    created_by: userId,
    created_by_name: who.name,
    created_at: nowS,
    expires_at: nowS + days * DAY_S,
  };
  db.prepare(`INSERT INTO os_risk_snoozes (id, organization_id, workspace_id, device_id, code, days, reason, created_by, created_by_name, created_at, expires_at)
    VALUES (@id, @organization_id, @workspace_id, @device_id, @code, @days, @reason, @created_by, @created_by_name, @created_at, @expires_at)`).run(row);
  return row;
}

/**
 * The formal acceptance (or its annual renewal), in one transaction: snapshot every open finding
 * in the organization, insert the record, fix the renewal date if the organization has none (the
 * first acceptance's day), and roll every active snooze into the record.
 */
function accept(db, { orgId, userId, statement, nowS = Math.floor(Date.now() / 1000) }) {
  return db.transaction(() => {
    const org = loadOrg(db, orgId);
    let md = org && validRenewalMd(org.os_risk_renewal_md) ? org.os_risk_renewal_md : null;
    if (!md) {
      md = mdOf(nowS);
      db.prepare('UPDATE organizations SET os_risk_renewal_md = ? WHERE id = ?').run(md, orgId);
    }
    const devices = orgFindings(db, orgId, nowS);
    const prev = latestAcceptance(db, orgId);
    const who = userLabel(db, userId);
    const open = activeSnoozes(db, orgId, nowS);
    const row = {
      id: crypto.randomUUID(),
      organization_id: orgId,
      accepted_by: userId,
      accepted_by_name: who.name,
      accepted_by_email: who.email,
      accepted_at: nowS,
      expires_at: expiryFor(md, nowS),
      renewal_md: md,
      statement,
      snapshot: JSON.stringify({ taken_at: nowS, devices }),
      device_count: devices.length,
      finding_count: devices.reduce((n, d) => n + d.findings.length, 0),
      rolled_snoozes: open.length,
      previous_id: prev ? prev.id : null,
    };
    db.prepare(`INSERT INTO os_risk_acceptances (id, organization_id, accepted_by, accepted_by_name, accepted_by_email, accepted_at, expires_at,
        renewal_md, statement, snapshot, device_count, finding_count, rolled_snoozes, previous_id)
      VALUES (@id, @organization_id, @accepted_by, @accepted_by_name, @accepted_by_email, @accepted_at, @expires_at,
        @renewal_md, @statement, @snapshot, @device_count, @finding_count, @rolled_snoozes, @previous_id)`).run(row);
    db.prepare(`UPDATE os_risk_snoozes SET ended_at = ?, ended_reason = 'rolled', acceptance_id = ?
      WHERE organization_id = ? AND ended_at IS NULL AND expires_at > ?`).run(nowS, row.id, orgId, nowS);
    return row;
  })();
}

/** An acceptance row as the API returns it. `onlyWorkspace` limits the snapshot to one workspace. */
function acceptanceView(row, { onlyWorkspace = null } = {}) {
  if (!row) return null;
  let devices = parseSnapshot(row.snapshot).devices;
  if (onlyWorkspace) devices = devices.filter((d) => d.workspace_id === onlyWorkspace);
  return {
    id: row.id,
    accepted_by_name: row.accepted_by_name,
    accepted_at: row.accepted_at,
    expires_at: row.expires_at,
    renewal_md: row.renewal_md,
    statement: row.statement,
    device_count: row.device_count,
    finding_count: row.finding_count,
    rolled_snoozes: row.rolled_snoozes,
    previous_id: row.previous_id,
    devices: devices.map((d) => ({
      id: d.id, name: d.name, workspace_id: d.workspace_id, workspace_name: d.workspace_name,
      findings: (d.findings || []).map((f) => ({ code: f.code, level: f.level, count: f.count, patch: f.patch })),
    })),
  };
}

/**
 * For the device page: tags each finding warning in `warnings` with { risk: { state, until } } (in
 * place) and returns { snooze_days, can_snooze } for the card, or null when the screen has no
 * organization. `req` decides can_snooze (a workspace admin).
 */
function deviceRisk(db, device, warnings, req) {
  const ws = device.workspace_id ? db.prepare('SELECT organization_id FROM workspaces WHERE id = ?').get(device.workspace_id) : null;
  if (!ws || !ws.organization_id) return null;
  const rk = classifier(db, ws.organization_id);
  for (const w of warnings) {
    if (!FINDING_CODES.includes(w.code)) continue;
    const c = rk.classify(device.id, w.code);
    w.risk = { state: c.state, until: c.until, snooze_id: c.snooze && c.snooze.scope === 'device' ? c.snooze.id : null };
  }
  const { canAdmin } = require('./permissions');
  return {
    status: rk.cycle.status,
    snooze_days: SNOOZE_DAYS.filter((n) => n <= rk.cycle.snooze_max_days),
    can_snooze: !!canAdmin(req),
  };
}

/**
 * For the screens list, whose screens all belong to one workspace: tags each finding warning with
 * { risk: { state, until } }, so a snoozed or accepted one does not light the card's badge (#1375).
 * `rows` is [{ id, health_warnings }]. No finding anywhere costs no query.
 */
function tagListRisk(db, workspaceId, rows) {
  const open = rows.filter((r) => r.health_warnings.some((w) => FINDING_CODES.includes(w.code)));
  if (!open.length) return;
  const ws = db.prepare('SELECT organization_id FROM workspaces WHERE id = ?').get(workspaceId);
  if (!ws || !ws.organization_id) return;
  const rk = classifier(db, ws.organization_id);
  for (const r of open) {
    for (const w of r.health_warnings) {
      if (!FINDING_CODES.includes(w.code)) continue;
      const c = rk.classify(r.id, w.code);
      w.risk = { state: c.state, until: c.until };
    }
  }
}

module.exports = {
  deviceRisk, tagListRisk,
  FINDING_CODES, SNOOZE_DAYS, DEFAULT_SNOOZE_MAX, CONFIRM_PHRASE, RENEWAL_WINDOW_DAYS, STATES, DAY_S,
  validRenewalMd, mdOf, expiryFor, snoozeMax, findingsOf, cycle, activeSnoozes, classifier, orgFindings,
  cleanReason, createSnooze, accept, acceptanceView, parseSnapshot,
};
