'use strict';

/*
 * Automatic OS updates run as root on the screen and can reboot it, so turning them on takes a
 * workspace admin, the same as the os_update command itself (ADMIN_ONLY_COMMANDS). An editor may
 * still switch a screen or group to 'notify' (it only takes power away) and change nothing else.
 *
 * End-to-end on a real server: the rule lives in two routes (devices and device-groups).
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const DATA_DIR = path.join(os.tmpdir(), 'st-osadmin-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proc, BASE, ownerJwt, editorJwt, workspaceId, db;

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
    body: JSON.stringify({ email, password: 'OsAdminPassw0rd!', name: 'OS' }),
  }).then((r) => r.json());
  const owner = await register('os-owner@test.local', '203.0.113.31');
  ownerJwt = owner.token;
  workspaceId = owner.current_workspace_id;
  const editor = await register('os-editor@test.local', '203.0.113.32');
  editorJwt = editor.token;

  db = new Database(DBPATH);
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(workspaceId, editor.user.id);
  db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, client_type, device_token)
    VALUES ('d-os', ?, ?, 'os screen', '930001', 'offline', 'native', 'tok-d-os')`).run(owner.user.id, workspaceId);
  db.prepare("INSERT INTO device_groups (id, workspace_id, user_id, name) VALUES ('g-os', ?, ?, 'os group')").run(workspaceId, owner.user.id);
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
});

const api = (method, url, body, token) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Workspace-Id': workspaceId },
  ...(body ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

const devPolicy = () => db.prepare("SELECT os_update_policy FROM devices WHERE id = 'd-os'").get().os_update_policy;
const grpPolicy = () => db.prepare("SELECT os_update_policy FROM device_groups WHERE id = 'g-os'").get().os_update_policy;

test('an editor can edit the screen, but cannot turn automatic OS updates on', async () => {
  assert.equal((await api('PUT', '/api/devices/d-os', { notes: 'editor was here' }, editorJwt)).status, 200,
    'the editor really can edit this screen, so a 403 below can only come from the OS rule');
  for (const policy of ['security', 'all']) {
    const r = await api('PUT', '/api/devices/d-os', { os_update_policy: policy, notes: 'not saved' }, editorJwt);
    assert.equal(r.status, 403, policy);
  }
  assert.equal(devPolicy(), null);
  assert.equal(db.prepare("SELECT notes FROM devices WHERE id = 'd-os'").get().notes, 'editor was here', 'a refused PUT changes nothing');
});

test("an editor can always switch a screen to 'notify'; 'follow the group' needs an admin only when the group installs", async () => {
  assert.equal((await api('PUT', '/api/devices/d-os', { os_update_policy: 'all' }, ownerJwt)).status, 200);
  assert.equal(devPolicy(), 'all');
  assert.equal((await api('PUT', '/api/devices/d-os', { os_update_policy: 'notify' }, editorJwt)).status, 200);
  assert.equal(devPolicy(), 'notify');

  // In a group that installs automatically, leaving 'notify' to follow it is turning installs on.
  db.prepare("INSERT INTO device_groups (id, workspace_id, user_id, name, os_update_policy) SELECT 'g-os-all', workspace_id, user_id, 'installs', 'all' FROM device_groups WHERE id = 'g-os'").run();
  db.prepare("INSERT INTO device_group_members (device_id, group_id) VALUES ('d-os', 'g-os-all')").run();
  const refused = await api('PUT', '/api/devices/d-os', { os_update_policy: '' }, editorJwt);
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, /workspace admin/);
  assert.equal(devPolicy(), 'notify');
  db.prepare("DELETE FROM device_group_members WHERE group_id = 'g-os-all'").run();
  db.prepare("DELETE FROM device_groups WHERE id = 'g-os-all'").run();

  // With nothing above it that installs (no group policy, no workspace default), "follow the group"
  // resolves to 'notify': nothing turns on, so it is not refused. This 403 was the misleading one.
  assert.equal((await api('PUT', '/api/devices/d-os', { os_update_policy: '' }, editorJwt)).status, 200);
  assert.equal(devPolicy(), null);
  assert.equal((await api('PUT', '/api/devices/d-os', { os_update_policy: 'notify' }, editorJwt)).status, 200);
  assert.equal(devPolicy(), 'notify');
  // Sending back the value the screen already has is not a change.
  assert.equal((await api('PUT', '/api/devices/d-os', { os_update_policy: 'notify', os_update_time: '04:15' }, editorJwt)).status, 200);
});

test('the same rule on a group', async () => {
  assert.equal((await api('PUT', '/api/groups/g-os', { os_update_policy: 'security' }, editorJwt)).status, 403);
  assert.equal(grpPolicy(), null);
  assert.equal((await api('PUT', '/api/groups/g-os', { os_update_policy: 'security' }, ownerJwt)).status, 200);
  assert.equal(grpPolicy(), 'security');
  assert.equal((await api('PUT', '/api/groups/g-os', { os_update_policy: 'notify' }, editorJwt)).status, 200);
  assert.equal(grpPolicy(), 'notify');
});

test("an API token needs the 'full' scope to turn automatic OS updates on, as the os_update command does", async () => {
  const mint = async (scope) => (await api('POST', '/api/tokens', { name: 'os ' + scope, scope }, ownerJwt)).body.token;
  const write = await mint('write');
  const full = await mint('full');
  assert.ok(write && full, 'tokens minted');
  // Reset to 'notify' with the owner's session first.
  assert.equal((await api('PUT', '/api/devices/d-os', { os_update_policy: 'notify' }, ownerJwt)).status, 200);
  assert.equal((await api('PUT', '/api/groups/g-os', { os_update_policy: 'notify' }, ownerJwt)).status, 200);

  // A write token whose owner is a workspace admin: everything else still works, OS installs do not.
  assert.equal((await api('PUT', '/api/devices/d-os', { notes: 'via write token' }, write)).status, 200, 'the write token can edit the screen');
  const dw = await api('PUT', '/api/devices/d-os', { os_update_policy: 'security' }, write);
  assert.equal(dw.status, 403);
  assert.match(dw.body.error, /full/);
  assert.equal(devPolicy(), 'notify');
  assert.equal((await api('PUT', '/api/groups/g-os', { os_update_policy: 'all' }, write)).status, 403);
  assert.equal(grpPolicy(), 'notify');
  // 'notify' only takes power away, so a write token may set it.
  assert.equal((await api('PUT', '/api/devices/d-os', { os_update_policy: 'notify' }, write)).status, 200);

  // A full token of the same admin may turn them on.
  assert.equal((await api('PUT', '/api/devices/d-os', { os_update_policy: 'security' }, full)).status, 200);
  assert.equal(devPolicy(), 'security');
  assert.equal((await api('PUT', '/api/groups/g-os', { os_update_policy: 'all' }, full)).status, 200);
  assert.equal(grpPolicy(), 'all');
});
