'use strict';

/*
 * #946 and #947: deleting a person, an organization or a workspace.
 *
 *  #946  The screens' play and telemetry history is cleared in small batches BEFORE the cascade
 *        (lib/user-deletion.js drainTenantHistory), yielding between batches, and only for what is
 *        really being deleted: never another tenant's history, never when the delete will be refused.
 *  #947  The admin route says what goes with the person and refuses (409 DELETES_ORGANIZATIONS)
 *        unless the request names every organization with anything in it.
 *
 * Real schema (db/database.js), foreign_keys ON, like user-deletion-integrity.test.js.
 */

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-userdel-safety-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-user-delete-safety';

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');
const { generateToken } = require('../middleware/auth');
const del = require('../lib/user-deletion');

function user(id, role = 'user') {
  db.prepare("INSERT INTO users (id, email, name, password_hash, auth_provider, role) VALUES (?, ?, ?, 'x', 'local', ?)")
    .run(id, `${id}@t.test`, id, role);
}
function org(id, ownerId, name = id) {
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(id, name, ownerId);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(id, ownerId);
}
function ws(id, orgId, ...members) {
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(id, orgId, id);
  for (const m of members) db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(id, m);
}
/** A screen in `wsId` with `n` rows in each history table. */
function screen(id, wsId, n) {
  db.prepare("INSERT INTO devices (id, name, workspace_id, status) VALUES (?, ?, ?, 'online')").run(id, id, wsId);
  const pl = db.prepare('INSERT INTO play_logs (device_id, workspace_id, started_at) VALUES (?, ?, ?)');
  const te = db.prepare('INSERT INTO device_telemetry (device_id, reported_at) VALUES (?, ?)');
  const sl = db.prepare("INSERT INTO device_status_log (device_id, status) VALUES (?, 'offline')");
  const vi = db.prepare("INSERT INTO screen_verification_incidents (device_id, workspace_id, kind, opened_at) VALUES (?, ?, 'blank', ?)");
  db.transaction(() => { for (let i = 0; i < n; i++) { pl.run(id, wsId, 1000 + i); te.run(id, 1000 + i); sl.run(id); vi.run(id, wsId, 1000 + i); } })();
}
const history = (deviceId) => Object.fromEntries(del.HISTORY_TABLES.map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE device_id = ?`).get(deviceId).n]));
const zero = Object.fromEntries(del.HISTORY_TABLES.map((t) => [t, 0]));
const exists = (table, id) => !!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id);
const integrityOk = () => {
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  assert.deepEqual(db.pragma('foreign_key_check'), []);
};

beforeEach(() => {
  db.pragma('foreign_keys = OFF');
  for (const t of [...del.HISTORY_TABLES, 'playlists', 'content', 'devices', 'workspace_members', 'organization_members',
    'workspaces', 'organizations', 'activity_log', 'users']) db.prepare(`DELETE FROM ${t}`).run();
  db.pragma('foreign_keys = ON');
  user('admin', 'platform_admin');
  user('solo'); user('owner'); user('member');
  org('orgSolo', 'solo', 'EMNK Delights'); ws('wsSolo', 'orgSolo', 'solo');
  org('orgOther', 'owner'); ws('wsOther', 'orgOther', 'owner', 'member');
  screen('dSolo1', 'wsSolo', 25); screen('dSolo2', 'wsSolo', 7);
  screen('dOther', 'wsOther', 25);
});

// ── #946: the drain ──────────────────────────────────────────────────────────────────────────────

test('#946: history is cleared in batches, yielding between them, for the deleted tenant only', async () => {
  let ticks = 0;
  const spin = setInterval(() => { ticks++; }, 0);   // runs only while the drain yields
  let out;
  try { out = await del.drainBeforeUserDelete(db, 'solo', { batch: 4 }); } finally { clearInterval(spin); }
  assert.deepEqual(out, { play_logs: 32, device_telemetry: 32, screen_verification_incidents: 32, device_status_log: 32 });
  assert.deepEqual(history('dSolo1'), zero);
  assert.deepEqual(history('dSolo2'), zero);
  assert.deepEqual(history('dOther'), { play_logs: 25, device_telemetry: 25, screen_verification_incidents: 25, device_status_log: 25 },
    'another organization keeps every row');
  assert.ok(ticks > 0, 'the event loop ran between batches');
  // Nothing else was touched: the screens, the organization and the person are all still there.
  assert.ok(exists('devices', 'dSolo1') && exists('organizations', 'orgSolo') && exists('users', 'solo'));
  integrityOk();
});

test('#946: a delete that will be refused (shared organization) clears nothing', async () => {
  const out = await del.drainBeforeUserDelete(db, 'owner', { batch: 4 });   // orgOther has another member
  assert.deepEqual(out, {});
  assert.equal(history('dOther').play_logs, 25);
  assert.throws(() => del.deleteUserCascade(db, { targetId: 'owner', actingAdminId: 'admin' }), del.OrgHasOtherMembersError);
  assert.equal(history('dOther').play_logs, 25);
});

test('#946: deleting a member of someone else\'s organization clears nothing of that organization', async () => {
  assert.deepEqual(await del.drainBeforeUserDelete(db, 'member', { batch: 4 }), {});
  assert.equal(history('dOther').device_telemetry, 25);
});

test('#946: drain then cascade leaves a clean database, for a person, an organization and a workspace', async () => {
  await del.drainBeforeUserDelete(db, 'solo', { batch: 4 });
  del.deleteUserCascade(db, { targetId: 'solo', actingAdminId: 'admin', unlink: () => ({}) });
  assert.ok(!exists('organizations', 'orgSolo') && !exists('devices', 'dSolo1') && !exists('users', 'solo'));
  integrityOk();

  await del.drainBeforeOrgDelete(db, 'orgOther', { batch: 4 });
  assert.deepEqual(history('dOther'), zero);
  del.deleteOrgCascade(db, { orgId: 'orgOther', unlink: () => ({}) });
  assert.ok(!exists('organizations', 'orgOther'));
  integrityOk();
});

test('#946: the workspace drain stays inside that workspace', async () => {
  ws('wsOther2', 'orgOther', 'owner'); screen('dOther2', 'wsOther2', 9);
  await del.drainBeforeWorkspaceDelete(db, 'wsOther2', { batch: 4 });
  assert.deepEqual(history('dOther2'), zero);
  assert.equal(history('dOther').play_logs, 25);
  del.deleteWorkspaceCascade(db, { workspaceId: 'wsOther2', unlink: () => ({}) });
  assert.ok(exists('workspaces', 'wsOther') && !exists('workspaces', 'wsOther2'));
  integrityOk();
});

test('#946: rows that arrive between the drain and the cascade still go with the cascade', async () => {
  await del.drainBeforeUserDelete(db, 'solo', { batch: 4 });
  db.prepare("INSERT INTO play_logs (device_id, workspace_id, started_at) VALUES ('dSolo1', 'wsSolo', 5)").run();
  del.deleteUserCascade(db, { targetId: 'solo', actingAdminId: 'admin', unlink: () => ({}) });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM play_logs WHERE device_id = 'dSolo1'").get().n, 0);
  integrityOk();
});

test('#946: every history table is batched through an index whose first column is device_id', () => {
  for (const t of del.HISTORY_TABLES) {
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT rowid FROM ${t} WHERE device_id = ? LIMIT 10`).all('x').map((r) => r.detail).join(' | ');
    assert.match(plan, /USING (COVERING )?INDEX/, `${t}: ${plan}`);
  }
});

// ── #947: the preview and the admin route ────────────────────────────────────────────────────────

test('#947: the preview names what goes with the person', () => {
  db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name) VALUES ('p1', 'solo', 'wsSolo', 'Menu')").run();
  db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type) VALUES ('c1', 'solo', 'wsSolo', 'a.png', 'a.png', 'image/png')").run();
  const p = del.previewUserDelete(db, 'solo');
  assert.deepEqual(p.shared, []);
  assert.deepEqual(p.solo, [{ id: 'orgSolo', name: 'EMNK Delights', workspaces: 1, screens: 2, playlists: 1, media: 1 }]);
  assert.deepEqual(del.previewUserDelete(db, 'owner').shared.map((o) => o.id), ['orgOther']);
  assert.deepEqual(del.previewUserDelete(db, 'member'), { shared: [], solo: [] });
});

const app = express();
app.use(express.json());
app.use('/api/auth', require('../routes/auth'));
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });
async function call(method, p) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const row = db.prepare("SELECT id, email, role FROM users WHERE id = 'admin'").get();
  const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method, headers: { Authorization: `Bearer ${generateToken(row)}` } });
  return { status: res.status, json: await res.json().catch(() => null) };
}

test('#947: DELETE refuses to take an organization the request did not name, and deletes nothing', async () => {
  const r = await call('DELETE', '/api/auth/users/solo');
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'DELETES_ORGANIZATIONS');
  assert.match(r.json.error, /EMNK Delights \(2 screens, 0 playlists, 0 media\)/);
  assert.ok(exists('users', 'solo') && exists('organizations', 'orgSolo'));
  assert.equal(history('dSolo1').play_logs, 25, 'a refused delete clears no history');

  const wrong = await call('DELETE', '/api/auth/users/solo?confirm_orgs=orgOther');
  assert.equal(wrong.status, 409, 'naming some other organization is not a confirmation');
  assert.ok(exists('organizations', 'orgSolo'));
});

test('#947: GET delete-preview lists them, with which ones need confirming', async () => {
  const r = await call('GET', '/api/auth/users/solo/delete-preview');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.organizations.map((o) => [o.id, o.needs_confirmation]), [['orgSolo', true]]);
});

test('#947: DELETE with the organization named deletes the person, the organization and its history', async () => {
  const r = await call('DELETE', '/api/auth/users/solo?confirm_orgs=orgSolo');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.organizations_deleted, [{ id: 'orgSolo', name: 'EMNK Delights' }]);
  assert.ok(!exists('users', 'solo') && !exists('organizations', 'orgSolo') && !exists('devices', 'dSolo1'));
  assert.deepEqual(history('dSolo1'), zero);
  assert.equal(history('dOther').play_logs, 25);
  const log = db.prepare("SELECT details FROM activity_log WHERE action = 'delete_user'").get();
  assert.match(log.details, /organizations deleted with them: EMNK Delights \(orgSolo\)/);
  integrityOk();
});

test('#947: an empty organization (nothing in it) needs no confirmation', async () => {
  user('staff'); org('orgEmpty', 'staff'); ws('wsEmpty', 'orgEmpty', 'staff');
  const r = await call('DELETE', '/api/auth/users/staff');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(!exists('users', 'staff') && !exists('organizations', 'orgEmpty'));
});

test('#947: a shared organization is still refused, with the organizations named', async () => {
  const r = await call('DELETE', '/api/auth/users/owner?confirm_orgs=orgOther');
  assert.equal(r.status, 409);
  assert.deepEqual(r.json.shared_organizations.map((o) => o.id), ['orgOther']);
  assert.ok(exists('users', 'owner'));
});
