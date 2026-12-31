'use strict';

/*
 * Snooze and formal risk acceptance (routes/os-updates.js /risk/*, lib/os-risk.js) end to end on a
 * real server: who may snooze and accept, the typed phrase, the snooze lengths, that GET
 * /api/os-updates shows each finding's state, that another organization's ids answer 404, that an
 * acceptance cannot be made again mid-cycle, and that the device page tags its warnings.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const DATA_DIR = path.join(os.tmpdir(), 'st-osrisk-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proc, BASE, db;
let ownerJwt, wsAdminJwt, editorJwt, otherJwt, wsA, wsB, orgA;

before(async () => {
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', GO2RTC_URL: '' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) break; } catch { /* booting */ }
    await sleep(150);
  }
  const register = (email, ip, name) => fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email, password: 'OsRiskPassw0rd!', name }),
  }).then((r) => r.json());
  const owner = await register('risk-owner@test.local', '203.0.113.61', 'Olive Owner');
  ownerJwt = owner.token; wsA = owner.current_workspace_id;
  const wsAdmin = await register('risk-wsadmin@test.local', '203.0.113.62', 'Wes Admin');
  wsAdminJwt = wsAdmin.token;
  const editor = await register('risk-editor@test.local', '203.0.113.63', 'Eddie Editor');
  editorJwt = editor.token;
  const other = await register('risk-other@test.local', '203.0.113.64', 'Otto Other');
  otherJwt = other.token; wsB = other.current_workspace_id;

  db = new Database(DBPATH);
  orgA = db.prepare('SELECT organization_id FROM workspaces WHERE id = ?').get(wsA).organization_id;
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(wsA, wsAdmin.user.id);
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(wsA, editor.user.id);
  const nowS = Math.floor(Date.now() / 1000);
  const sec = JSON.stringify({ updates: 3, security_updates: 2, reboot_required: true, power: {}, checked_at: 1 });
  const ins = db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, client_type, device_token, capabilities, os_health, os_health_at)
    VALUES (?, ?, ?, ?, ?, 'online', 'native', ?, ?, ?, ?)`);
  ins.run('risk-pi', owner.user.id, wsA, 'Lobby Pi', '950001', 'tok-risk-1', JSON.stringify(['system.os_update']), sec, nowS);
  ins.run('risk-clean', owner.user.id, wsA, 'Clean Pi', '950002', 'tok-risk-2', JSON.stringify(['system.os_update']), JSON.stringify({ updates: 0, security_updates: 0, power: {} }), nowS);
  ins.run('risk-b', other.user.id, wsB, 'Other org Pi', '950003', 'tok-risk-3', JSON.stringify(['system.os_update']), sec, nowS);
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
});

const api = (method, url, body, token, ws) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(ws ? { 'X-Workspace-Id': ws } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

const finding = (b, dev, code) => b.screens.find((s) => s.id === dev).findings.find((f) => f.code === code);

test('GET /api/os-updates: every finding is pending before anything is done, and the risk block says who can do what', async () => {
  const r = await api('GET', '/api/os-updates', null, editorJwt, wsA);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.screens.find((s) => s.id === 'risk-pi').findings.map((f) => [f.code, f.state]).sort(),
    [['os_security_updates', 'pending'], ['reboot_required', 'pending']]);
  assert.deepEqual(r.body.screens.find((s) => s.id === 'risk-clean').findings, []);
  const rk = r.body.risk;
  assert.equal(rk.status, 'none');
  assert.deepEqual(rk.counts, { accepted: 0, snoozed: 0, overdue: 0, pending: 2 });
  assert.deepEqual(rk.snooze_days, [7, 30], 'the default maximum is 30 days');
  assert.equal(rk.phrase, 'I accept the risk');
  assert.equal(rk.can_snooze, false, 'an editor cannot snooze');
  assert.equal(rk.can_org, false);
  assert.equal(rk.open_findings, undefined, 'only an org admin sees the organization-wide preview');
  const own = await api('GET', '/api/os-updates', null, ownerJwt, wsA);
  assert.equal(own.body.risk.can_org, true);
  assert.deepEqual(own.body.risk.open_findings.map((d) => d.id), ['risk-pi']);
});

test('snooze a finding on a screen: workspace admins only, a reason, 7/30 days by default, 404 across organizations', async () => {
  const base = { scope: 'device', device_id: 'risk-pi', code: 'os_security_updates', days: 7, reason: 'patching Friday' };
  assert.equal((await api('POST', '/api/os-updates/risk/snoozes', base, editorJwt, wsA)).status, 403);
  assert.equal((await api('POST', '/api/os-updates/risk/snoozes', { ...base, reason: '' }, wsAdminJwt, wsA)).status, 400);
  assert.equal((await api('POST', '/api/os-updates/risk/snoozes', { ...base, days: 14 }, wsAdminJwt, wsA)).status, 400);
  const tooLong = await api('POST', '/api/os-updates/risk/snoozes', { ...base, days: 90 }, wsAdminJwt, wsA);
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.body.error, /at most 30 days/);
  assert.equal((await api('POST', '/api/os-updates/risk/snoozes', { ...base, code: 'hot' }, wsAdminJwt, wsA)).status, 400, 'not a finding code');
  assert.equal((await api('POST', '/api/os-updates/risk/snoozes', { ...base, device_id: 'risk-b' }, wsAdminJwt, wsA)).status, 404, "another organization's screen");
  assert.equal((await api('POST', '/api/os-updates/risk/snoozes', { ...base, device_id: 'nope' }, wsAdminJwt, wsA)).status, 404);
  assert.equal((await api('POST', '/api/os-updates/risk/snoozes', { ...base, device_id: 'risk-clean' }, wsAdminJwt, wsA)).status, 409, 'nothing to snooze');

  const ok = await api('POST', '/api/os-updates/risk/snoozes', base, wsAdminJwt, wsA);
  assert.equal(ok.status, 201);
  assert.equal(ok.body.by, 'Wes Admin');
  assert.equal(ok.body.reason, 'patching Friday');
  assert.ok(Math.abs(ok.body.until - ok.body.at - 7 * 86400) < 2);
  const log = db.prepare("SELECT * FROM activity_log WHERE action = 'os_finding_snoozed' ORDER BY id DESC").get();
  assert.ok(log && log.details.includes('patching Friday') && log.device_id === 'risk-pi' && log.workspace_id === wsA, 'the audit line says who, what and why');

  const r = await api('GET', '/api/os-updates', null, editorJwt, wsA);
  const f = finding(r.body, 'risk-pi', 'os_security_updates');
  assert.equal(f.state, 'snoozed');
  assert.equal(f.snooze.reason, 'patching Friday');
  assert.equal(finding(r.body, 'risk-pi', 'reboot_required').state, 'pending');
  assert.deepEqual(r.body.risk.counts, { accepted: 0, snoozed: 1, overdue: 0, pending: 1 });

  // The other organization cannot see it, end it, or tell it exists.
  assert.equal((await api('DELETE', '/api/os-updates/risk/snoozes/' + ok.body.id, null, otherJwt, wsB)).status, 404);
  assert.equal((await api('DELETE', '/api/os-updates/risk/snoozes/' + ok.body.id, null, editorJwt, wsA)).status, 403);
  const end = await api('DELETE', '/api/os-updates/risk/snoozes/' + ok.body.id, null, wsAdminJwt, wsA);
  assert.equal(end.status, 200);
  assert.equal((await api('DELETE', '/api/os-updates/risk/snoozes/' + ok.body.id, null, wsAdminJwt, wsA)).status, 409);
  assert.equal(finding((await api('GET', '/api/os-updates', null, editorJwt, wsA)).body, 'risk-pi', 'os_security_updates').state, 'pending');
});

test('organization snooze and settings: org admins only', async () => {
  const z = { scope: 'organization', code: 'reboot_required', days: 30, reason: 'reboots wait for the holiday freeze' };
  assert.equal((await api('POST', '/api/os-updates/risk/snoozes', z, wsAdminJwt, wsA)).status, 403);
  assert.equal((await api('PUT', '/api/os-updates/risk/settings', { snooze_max_days: 90 }, wsAdminJwt, wsA)).status, 403);
  assert.equal((await api('PUT', '/api/os-updates/risk/settings', { snooze_max_days: 60 }, ownerJwt, wsA)).status, 400);
  assert.equal((await api('PUT', '/api/os-updates/risk/settings', { renewal_md: '02-29' }, ownerJwt, wsA)).status, 400);
  const s = await api('PUT', '/api/os-updates/risk/settings', { snooze_max_days: 90 }, ownerJwt, wsA);
  assert.deepEqual(s.body, { renewal_md: null, snooze_max_days: 90 });
  const made = await api('POST', '/api/os-updates/risk/snoozes', { ...z, days: 90 }, ownerJwt, wsA);
  assert.equal(made.status, 201);
  const r = await api('GET', '/api/os-updates', null, editorJwt, wsA);
  assert.deepEqual(r.body.risk.snooze_days, [7, 30, 90]);
  assert.equal(r.body.risk.org_snoozes.length, 1);
  assert.equal(r.body.risk.org_snoozes[0].by, 'Olive Owner');
  assert.equal(finding(r.body, 'risk-pi', 'reboot_required').state, 'snoozed');
  assert.equal(finding(r.body, 'risk-pi', 'reboot_required').snooze.scope, 'organization');
  // The other organization is untouched by it.
  const b = await api('GET', '/api/os-updates', null, otherJwt, wsB);
  assert.equal(b.body.risk.org_snoozes.length, 0);
  assert.equal(finding(b.body, 'risk-b', 'reboot_required').state, 'pending');
});

test('formal risk acceptance: org admins, the exact phrase, a snapshot, snoozes rolled in, then no second one mid-cycle', async () => {
  assert.equal((await api('POST', '/api/os-updates/risk/acceptances', { confirm: 'I accept the risk' }, wsAdminJwt, wsA)).status, 403);
  assert.equal((await api('GET', '/api/os-updates/risk/acceptances', null, wsAdminJwt, wsA)).status, 403);
  for (const wrong of [undefined, '', 'i accept the risk', 'I accept', 'I accept the risk!']) {
    assert.equal((await api('POST', '/api/os-updates/risk/acceptances', { confirm: wrong }, ownerJwt, wsA)).status, 400, String(wrong));
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM os_risk_acceptances').get().n, 0);

  const ok = await api('POST', '/api/os-updates/risk/acceptances', { confirm: 'I accept the risk' }, ownerJwt, wsA);
  assert.equal(ok.status, 201);
  assert.equal(ok.body.accepted_by_name, 'Olive Owner');
  assert.equal(ok.body.statement, 'I accept the risk');
  assert.equal(ok.body.device_count, 1);
  assert.equal(ok.body.finding_count, 2);
  assert.equal(ok.body.rolled_snoozes, 1, 'the organization snooze rolled in');
  assert.deepEqual(ok.body.devices.map((d) => d.id), ['risk-pi'], "never the other organization's screens");
  assert.ok(ok.body.expires_at > ok.body.accepted_at + 360 * 86400);
  assert.match(ok.body.renewal_md, /^\d{2}-\d{2}$/);
  assert.ok(db.prepare("SELECT 1 FROM activity_log WHERE action = 'os_risk_accepted' AND workspace_id = ?").get(wsA));

  const r = await api('GET', '/api/os-updates', null, editorJwt, wsA);
  assert.equal(r.body.risk.status, 'current');
  assert.equal(r.body.risk.can_renew, false);
  assert.deepEqual(r.body.risk.counts, { accepted: 2, snoozed: 0, overdue: 0, pending: 0 });
  assert.equal(finding(r.body, 'risk-pi', 'os_security_updates').until, ok.body.expires_at);
  assert.equal(r.body.risk.acceptance.accepted_by_name, 'Olive Owner');
  assert.equal(r.body.risk.org_snoozes.length, 0);

  const again = await api('POST', '/api/os-updates/risk/acceptances', { confirm: 'I accept the risk' }, ownerJwt, wsA);
  assert.equal(again.status, 409, 'renewal only opens 30 days before expiry');

  // A finding that shows up mid-cycle is pending, and a workspace admin can snooze it.
  const nowS = Math.floor(Date.now() / 1000);
  db.prepare("UPDATE devices SET os_health = ?, os_health_at = ? WHERE id = 'risk-clean'")
    .run(JSON.stringify({ updates: 1, security_updates: 1, power: {} }), nowS);
  const mid = await api('GET', '/api/os-updates', null, editorJwt, wsA);
  assert.equal(finding(mid.body, 'risk-clean', 'os_security_updates').state, 'pending');
  assert.equal((await api('POST', '/api/os-updates/risk/snoozes',
    { scope: 'device', device_id: 'risk-pi', code: 'os_security_updates', days: 7, reason: 'already accepted' }, wsAdminJwt, wsA)).status, 409,
  'an accepted finding has nothing to snooze');
  assert.equal((await api('POST', '/api/os-updates/risk/snoozes',
    { scope: 'device', device_id: 'risk-clean', days: 30, reason: 'until renewal' }, wsAdminJwt, wsA)).status, 201);

  const hist = await api('GET', '/api/os-updates/risk/acceptances', null, ownerJwt, wsA);
  assert.equal(hist.status, 200);
  assert.equal(hist.body.acceptances.length, 1);
  assert.equal((await api('GET', '/api/os-updates/risk/acceptances', null, otherJwt, wsB)).body.acceptances.length, 0);
});

test('overdue: past the renewal date every unsnoozed finding is overdue, and the renewal brings them back', async () => {
  // Move the record's expiry into the past, as the calendar would.
  const past = Math.floor(Date.now() / 1000) - 86400;
  db.prepare('UPDATE os_risk_acceptances SET expires_at = ? WHERE organization_id = ?').run(past, orgA);
  const r = await api('GET', '/api/os-updates', null, editorJwt, wsA);
  assert.equal(r.body.risk.status, 'overdue');
  assert.equal(finding(r.body, 'risk-pi', 'os_security_updates').state, 'overdue');
  assert.equal(finding(r.body, 'risk-clean', 'os_security_updates').state, 'snoozed', 'a running snooze still holds');
  assert.deepEqual(r.body.risk.counts, { accepted: 0, snoozed: 1, overdue: 2, pending: 0 });

  const ren = await api('POST', '/api/os-updates/risk/acceptances', { confirm: 'I accept the risk' }, ownerJwt, wsA);
  assert.equal(ren.status, 201);
  assert.equal(ren.body.rolled_snoozes, 1);
  assert.deepEqual(ren.body.devices.map((d) => d.id).sort(), ['risk-clean', 'risk-pi'], 'the snapshot is refreshed');
  assert.ok(ren.body.previous_id);
  const after = await api('GET', '/api/os-updates', null, editorJwt, wsA);
  assert.deepEqual(after.body.risk.counts, { accepted: 3, snoozed: 0, overdue: 0, pending: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM os_risk_acceptances WHERE organization_id = ?').get(orgA).n, 2, 'records are never replaced');
});

test("the device page tags each finding with its state", async () => {
  const r = await api('GET', '/api/devices/risk-pi', null, wsAdminJwt, wsA);
  assert.equal(r.status, 200);
  const w = r.body.health_warnings.find((x) => x.code === 'os_security_updates');
  assert.equal(w.risk.state, 'accepted');
  assert.ok(w.risk.until > 0);
  assert.equal(r.body.os_risk.can_snooze, true);
  assert.deepEqual(r.body.os_risk.snooze_days, [7, 30, 90]);
  const e = await api('GET', '/api/devices/risk-pi', null, editorJwt, wsA);
  assert.equal(e.body.os_risk.can_snooze, false);
});

test('#1375: the screens list tags its findings too, and a snoozed one lights no badge', async () => {
  const { pathToFileURL } = require('node:url');
  globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} }; // i18n.js reads the language from it
  const health = await import(pathToFileURL(path.join(__dirname, '..', '..', 'frontend', 'js', 'components', 'device-health.js')).href);
  const row = async () => (await api('GET', '/api/devices', null, editorJwt, wsA)).body.find((d) => d.id === 'risk-pi');
  assert.equal((await row()).health_warnings.find((w) => w.code === 'os_security_updates').risk.state, 'accepted');

  // No acceptance on record any more: pending, so the card is marked.
  db.prepare('UPDATE os_risk_acceptances SET expires_at = 1 WHERE organization_id = ?').run(orgA);
  let d = await row();
  assert.equal(d.health_warnings.find((w) => w.code === 'os_security_updates').risk.state, 'overdue');
  assert.ok(health.worstLevel(d), 'an open finding is marked');

  const z = await api('POST', '/api/os-updates/risk/snoozes', { scope: 'device', device_id: 'risk-pi', days: 7, reason: 'old tablet, no patches' }, wsAdminJwt, wsA);
  assert.equal(z.status, 201);
  d = await row();
  assert.ok(d.health_warnings.length >= 2, 'the warnings themselves are still there');
  assert.equal(health.worstLevel(d), null, 'every one is snoozed: no mark');
  assert.equal(health.worstLevel({ health_warnings: [...d.health_warnings, { code: 'low_disk', level: 'error' }] }), 'error', 'a new problem still is');

  db.prepare('UPDATE os_risk_snoozes SET expires_at = 1 WHERE device_id = ? AND ended_at IS NULL').run('risk-pi');
  assert.ok(health.worstLevel(await row()), 'the snooze ran out: marked again');
});

test('the risk routes are JWT-only, like the rest of the OS updates page', async () => {
  const tok = 'st_' + crypto.randomBytes(16).toString('hex');
  const r = await fetch(BASE + '/api/os-updates/risk/acceptances', {
    method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: 'I accept the risk' }),
  });
  assert.ok(r.status === 401 || r.status === 403, String(r.status));
});
