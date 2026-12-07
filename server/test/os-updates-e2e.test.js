'use strict';

/*
 * The OS updates page (routes/os-updates.js) end to end on a real server: the shape of
 * GET /api/os-updates, that another workspace's screens never appear in it, who may change the
 * workspace default (PUT /api/os-updates/workspace), its validation, that the default reaches a
 * screen through effectiveOsUpdate, and that an API token cannot reach the router at all.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const DATA_DIR = path.join(os.tmpdir(), 'st-osupd-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proc, BASE, db;
let ownerJwt, editorJwt, otherJwt, wsA, wsB;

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
  const register = (email, ip) => fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email, password: 'OsUpdPassw0rd!', name: 'OS' }),
  }).then((r) => r.json());
  const owner = await register('osu-owner@test.local', '203.0.113.41');
  ownerJwt = owner.token; wsA = owner.current_workspace_id;
  const editor = await register('osu-editor@test.local', '203.0.113.42');
  editorJwt = editor.token;
  const other = await register('osu-other@test.local', '203.0.113.43');
  otherJwt = other.token; wsB = other.current_workspace_id;
  assert.ok(wsA && wsB && wsA !== wsB, 'two separate workspaces');

  db = new Database(DBPATH);
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(wsA, editor.user.id);
  const nowS = Math.floor(Date.now() / 1000);
  const health = JSON.stringify({
    os: 'Debian GNU/Linux 13 (trixie)', updates: 12, security_updates: 3, reboot_required: true,
    security_packages: ['openssl'], power: {}, last_upgrade: { mode: 'security', state: 'failed', exit_code: 100 }, checked_at: 1,
  });
  const ins = db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, client_type, device_token, capabilities, os_health, os_health_at)
    VALUES (?, ?, ?, ?, ?, ?, 'native', ?, ?, ?, ?)`);
  ins.run('osu-pi', owner.user.id, wsA, 'Lobby Pi', '940001', 'online', 'tok-secret-osu-pi', JSON.stringify(['system.reboot', 'system.os_update']), health, nowS);
  ins.run('osu-pi-old', owner.user.id, wsA, 'Old Pi', '940002', 'offline', 'tok-secret-osu-old', JSON.stringify(['system.os_update']), health, nowS - 10 * 86400);
  ins.run('osu-tv', owner.user.id, wsA, 'Lobby TV', '940003', 'online', 'tok-secret-osu-tv', JSON.stringify(['system.reboot']), null, null);
  ins.run('osu-b', other.user.id, wsB, 'Other tenant Pi', '940004', 'online', 'tok-secret-osu-b', JSON.stringify(['system.os_update']), health, nowS);
  db.prepare("INSERT INTO device_groups (id, workspace_id, user_id, name, color, os_update_time) VALUES ('osu-g', ?, ?, 'Pis', '#22AA55', '04:45')").run(wsA, owner.user.id);
  db.prepare("INSERT INTO device_group_members (device_id, group_id) VALUES ('osu-pi', 'osu-g'), ('osu-tv', 'osu-g')").run();
  db.prepare("INSERT INTO device_groups (id, workspace_id, user_id, name) VALUES ('osu-gb', ?, ?, 'B group')").run(wsB, other.user.id);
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

const wsRow = (id) => db.prepare('SELECT os_update_policy, os_update_time FROM workspaces WHERE id = ?').get(id);

test('GET /api/os-updates: the documented shape, for any member', async () => {
  const r = await api('GET', '/api/os-updates', null, editorJwt, wsA);
  assert.equal(r.status, 200);
  const b = r.body;
  assert.deepEqual(b.workspace, { os_update_policy: null, os_update_time: null, can_admin: false }, 'an editor is not an admin');
  assert.deepEqual(b.screens.map((s) => s.id).sort(), ['osu-pi', 'osu-pi-old', 'osu-tv']);
  const pi = b.screens.find((s) => s.id === 'osu-pi');
  assert.equal(pi.capable, true);
  assert.equal(pi.name, 'Lobby Pi');
  assert.equal(pi.status, 'online');
  assert.equal(pi.stale, false);
  assert.equal(pi.health.updates, 12);
  assert.equal(pi.health.security_updates, 3);
  assert.ok(Array.isArray(pi.warnings) && pi.warnings.some((w) => w.code === 'os_upgrade_failed'));
  assert.equal(pi.policy, null);
  assert.deepEqual(pi.effective, { policy: 'notify', time: '04:45', source: 'default' }, 'the group time applies; no policy anywhere');
  assert.ok('platform_family' in pi && 'health_at' in pi && 'last_date' in pi);
  const old = b.screens.find((s) => s.id === 'osu-pi-old');
  assert.equal(old.stale, true);
  assert.deepEqual(old.warnings.filter((w) => w.code.startsWith('os_')), [], 'a stale report raises no OS warning');
  assert.equal(b.screens.find((s) => s.id === 'osu-tv').capable, false);
  assert.deepEqual(b.summary, { screens: 3, capable: 2, reporting: 1, with_updates: 1, with_security: 1, reboot_needed: 1, failed: 1 });
  assert.deepEqual(b.groups, [{ id: 'osu-g', name: 'Pis', color: '#22AA55', os_update_policy: null, os_update_time: '04:45', members: 2, capable_members: 1 }]);
  assert.ok(!JSON.stringify(b).includes('tok-secret'), 'no device token leaves through this route');
  assert.ok(!JSON.stringify(b).includes('pairing_code'));
  const own = await api('GET', '/api/os-updates', null, ownerJwt, wsA);
  assert.equal(own.body.workspace.can_admin, true);
});

test("another workspace's screens and groups never appear", async () => {
  const a = await api('GET', '/api/os-updates', null, ownerJwt, wsA);
  assert.ok(!a.body.screens.some((s) => s.id === 'osu-b'));
  assert.ok(!a.body.groups.some((g) => g.id === 'osu-gb'));
  const b = await api('GET', '/api/os-updates', null, otherJwt, wsB);
  assert.equal(b.status, 200);
  assert.deepEqual(b.body.screens.map((s) => s.id), ['osu-b']);
  assert.deepEqual(b.body.groups.map((g) => g.id), ['osu-gb']);
  // Naming a workspace the caller is not in does not hand it over.
  const c = await api('GET', '/api/os-updates', null, otherJwt, wsA);
  assert.ok(c.status !== 200 || !c.body.screens.some((s) => s.workspace_id === wsA || s.id.startsWith('osu-pi')),
    'a stranger never sees workspace A');
  // A stranger naming workspace A in the header acts on their OWN workspace (resolveTenancy ignores
  // a workspace they are not in), never on A.
  await api('PUT', '/api/os-updates/workspace', { os_update_policy: 'all' }, otherJwt, wsA);
  assert.equal(wsRow(wsA).os_update_policy, null, 'a stranger cannot change workspace A');
  db.prepare('UPDATE workspaces SET os_update_policy = NULL WHERE id = ?').run(wsB);
});

test('PUT /api/os-updates/workspace: validation answers 400 and writes nothing', async () => {
  for (const body of [{ os_update_policy: 'dist-upgrade' }, { os_update_time: '25:00' }, { os_update_time: '3am' }, {}]) {
    const r = await api('PUT', '/api/os-updates/workspace', body, ownerJwt, wsA);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  assert.deepEqual(wsRow(wsA), { os_update_policy: null, os_update_time: null });
});

test('PUT /api/os-updates/workspace: a non-admin member is refused, an admin may', async () => {
  for (const body of [{ os_update_policy: 'security' }, { os_update_policy: 'notify' }, { os_update_time: '02:00' }]) {
    const r = await api('PUT', '/api/os-updates/workspace', body, editorJwt, wsA);
    assert.equal(r.status, 403, JSON.stringify(body));
  }
  assert.deepEqual(wsRow(wsA), { os_update_policy: null, os_update_time: null });
  const ok = await api('PUT', '/api/os-updates/workspace', { os_update_policy: 'security', os_update_time: '01:15' }, ownerJwt, wsA);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { os_update_policy: 'security', os_update_time: '01:15', can_admin: true });
  assert.deepEqual(wsRow(wsA), { os_update_policy: 'security', os_update_time: '01:15' });
  assert.equal(wsRow(wsB).os_update_policy, null, 'only the active workspace changes');
});

test('the workspace default reaches a screen: device > group > workspace > default', async () => {
  const g = await api('GET', '/api/os-updates', null, ownerJwt, wsA);
  const pi = g.body.screens.find((s) => s.id === 'osu-pi');
  assert.deepEqual(pi.effective, { policy: 'security', time: '04:45', source: 'workspace' }, 'workspace policy, group time');
  const tv = g.body.screens.find((s) => s.id === 'osu-tv');
  assert.deepEqual(tv.effective, { policy: 'security', time: '04:45', source: 'workspace' });
  const old = g.body.screens.find((s) => s.id === 'osu-pi-old');
  assert.deepEqual(old.effective, { policy: 'security', time: '01:15', source: 'workspace' }, 'not in a group: workspace policy and time');
  const one = await api('GET', '/api/devices/osu-pi-old', null, ownerJwt, wsA);
  assert.equal(one.status, 200);
  assert.equal(one.body.os_update_effective.source, 'workspace');
  assert.equal((await api('PUT', '/api/groups/osu-g', { os_update_policy: 'all' }, ownerJwt, wsA)).status, 200);
  assert.equal((await api('PUT', '/api/devices/osu-pi', { os_update_policy: 'notify' }, ownerJwt, wsA)).status, 200);
  const h = await api('GET', '/api/os-updates', null, ownerJwt, wsA);
  assert.equal(h.body.screens.find((s) => s.id === 'osu-pi').effective.source, 'device');
  assert.deepEqual(h.body.screens.find((s) => s.id === 'osu-tv').effective, { policy: 'all', time: '04:45', source: 'group' });
  assert.equal(h.body.groups[0].os_update_policy, 'all');
});

test("clearing a group's policy needs an admin only when its screens would then install MORE", async () => {
  const grp = () => db.prepare("SELECT os_update_policy FROM device_groups WHERE id = 'osu-g'").get().os_update_policy;
  // Group 'all', workspace default 'security': clearing the group moves its screen (osu-tv) from
  // 'all' down to 'security'. That installs less, so an editor may do it.
  assert.equal(grp(), 'all');
  assert.equal((await api('PUT', '/api/groups/osu-g', { os_update_policy: null }, editorJwt, wsA)).status, 200);
  assert.equal(grp(), null);

  // Group 'notify': clearing it moves osu-tv from 'notify' up to the workspace's 'security'. That
  // turns installs on, so it takes an admin.
  assert.equal((await api('PUT', '/api/groups/osu-g', { os_update_policy: 'notify' }, editorJwt, wsA)).status, 200, "'notify' is always allowed");
  const r = await api('PUT', '/api/groups/osu-g', { os_update_policy: null }, editorJwt, wsA);
  assert.equal(r.status, 403);
  assert.equal(grp(), 'notify');
  assert.equal(db.prepare("SELECT os_update_policy FROM devices WHERE id = 'osu-tv'").get().os_update_policy, null, 'the dry run wrote nothing');
  assert.equal((await api('PUT', '/api/groups/osu-g', { os_update_policy: '' }, ownerJwt, wsA)).status, 200, 'an admin may clear it');
  assert.equal(grp(), null);
});

test("clearing a group while the fallback is 'notify' is not refused (the misleading 403)", async () => {
  const grp = () => db.prepare("SELECT os_update_policy FROM device_groups WHERE id = 'osu-g'").get().os_update_policy;
  db.prepare("UPDATE workspaces SET os_update_policy = 'notify' WHERE id = ?").run(wsA);
  assert.equal((await api('PUT', '/api/groups/osu-g', { os_update_policy: 'notify' }, editorJwt, wsA)).status, 200);
  assert.equal((await api('PUT', '/api/groups/osu-g', { os_update_policy: null }, editorJwt, wsA)).status, 200);
  assert.equal(grp(), null);
  db.prepare("UPDATE workspaces SET os_update_policy = 'security' WHERE id = ?").run(wsA);
});

test('the router is dashboard-only: an API token, even a full one, gets 401 and changes nothing', async () => {
  const mint = async (scope) => (await api('POST', '/api/tokens', { name: 'osu ' + scope, scope }, ownerJwt, wsA)).body.token;
  for (const scope of ['write', 'full']) {
    const tok = await mint(scope);
    assert.ok(tok, 'token minted');
    assert.equal((await api('GET', '/api/os-updates', null, tok)).status, 401);
    assert.equal((await api('PUT', '/api/os-updates/workspace', { os_update_policy: 'all' }, tok)).status, 401);
  }
  assert.equal(wsRow(wsA).os_update_policy, 'security');
});
