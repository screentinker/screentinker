'use strict';
/*
 * #1192 scoped roles on a scale-out replica (docs/scoped-roles.md, "Data, migration, replication").
 * member_groups, member_group_members, member_group_scopes, memberships and users are copied from the
 * primary (lib/mesh/replication.js). A copy that limits someone must take their open dashboards on the
 * replica out of the workspace's socket room, as a change through the API does on the primary: applying
 * those rows calls lib/resource-scope.js scopesChangedIn (ws/dashboardSocket.js applyScopes) for every
 * workspace they touch.
 */
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-scope-replica-'));
process.env.DATA_DIR = TMP;
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-scope-replica-' + crypto.randomBytes(8).toString('hex');

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const { applyBatch, scopeWorkspacesOf } = require('../lib/mesh/replica');
const dashboardSocket = require('../ws/dashboardSocket');

after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* */ } });

const uid = () => crypto.randomUUID();
const PRIMARY = 'primary-' + crypto.randomBytes(3).toString('hex');
const ownerId = uid(), editorId = uid(), orgId = uid(), wsA = uid(), wsB = uid(), local = uid(), groupId = uid();
db.prepare("INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, 'Owner', 'x', 'user')").run(ownerId, `o-${ownerId.slice(0, 6)}@x.local`);
db.prepare("INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, 'Editor', 'x', 'user')").run(editorId, `e-${editorId.slice(0, 6)}@x.local`);
db.prepare("INSERT INTO organizations (id, name, owner_user_id, plan_id) VALUES (?, 'Acme', ?, 'free')").run(orgId, ownerId);
for (const ws of [wsA, wsB]) db.prepare('INSERT INTO workspaces (id, organization_id, name, origin_node_id) VALUES (?, ?, ?, ?)').run(ws, orgId, 'Copied', PRIMARY);
db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(local, orgId, 'Local');
db.prepare("INSERT INTO member_groups (id, workspace_id, name, scope_mode) VALUES (?, ?, 'Info desk', 'limited')").run(groupId, wsA);

function applied(changes) {
  const calls = [];
  const real = dashboardSocket.applyScopes;
  dashboardSocket.applyScopes = (ws) => calls.push(ws);
  try { applyBatch(db, changes, PRIMARY); } finally { dashboardSocket.applyScopes = real; }
  return calls.sort();
}

test('a copied group membership re-applies the scopes of its workspace on the replica', () => {
  const calls = applied([{ op: 'upsert', table: 'member_group_members', row: { group_id: groupId, user_id: editorId } }]);
  assert.deepEqual(calls, [wsA]);
  assert.ok(db.prepare('SELECT 1 FROM member_group_members WHERE group_id = ? AND user_id = ?').get(groupId, editorId));
});

test('a copied group, scope or membership names its workspace; a change feed entry carries it too', () => {
  assert.deepEqual(applied([{ op: 'upsert', table: 'member_groups', row: { id: groupId, workspace_id: wsA, name: 'Info desk', scope_mode: 'limited' } }]), [wsA]);
  assert.deepEqual(applied([{ op: 'upsert', table: 'member_group_scopes', row: { group_id: groupId, kind: 'playlist', resource_id: uid() } }]), [wsA]);
  assert.deepEqual(applied([{ op: 'delete', table: 'member_group_members', row_id: JSON.stringify([groupId, editorId]), workspace_id: wsA }]), [wsA]);
  assert.deepEqual(applied([{ op: 'upsert', table: 'workspace_members', row: { id: 900001, workspace_id: wsB, user_id: editorId, role: 'workspace_editor' } }]), [wsB]);
});

test('a change that names no workspace (a role, an organization membership) re-applies every copied workspace', () => {
  const ws = scopeWorkspacesOf(db, [{ op: 'upsert', table: 'organization_members', row: { id: 900002, organization_id: orgId, user_id: editorId, role: 'org_member' } }], PRIMARY);
  assert.deepEqual([...ws].sort(), [wsA, wsB].sort(), 'every workspace copied from this primary, not the local one');
});

test('other tables do not touch the sockets', () => {
  assert.deepEqual(applied([{ op: 'upsert', table: 'content_folders', row: { id: uid(), workspace_id: wsA, user_id: ownerId, name: 'F' } }]), []);
});
