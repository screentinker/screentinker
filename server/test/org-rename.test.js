'use strict';

/*
 * #951: renaming an organization (routes/org-ownership.js PUT /api/organizations/:orgId/name).
 * Who may (owner, organization admin, platform admin), who may not (member, workspace-only member,
 * outsider), what a name may be, and that a copy owned by another server refuses.
 */
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-org-rename-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-org-rename';
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');
const { generateToken } = require('../middleware/auth');

const U = { owner: 'u-rn-owner', admin: 'u-rn-admin', member: 'u-rn-member', wsonly: 'u-rn-wsonly', outsider: 'u-rn-out', plat: 'u-rn-plat' };
for (const [k, id] of Object.entries(U)) {
  db.prepare("INSERT INTO users (id, email, password_hash, role, name) VALUES (?, ?, 'x', ?, ?)").run(id, `${k}@rename.test`, k === 'plat' ? 'platform_admin' : 'user', k);
}
const ORIGINAL = "owner's organization";
beforeEach(() => {
  db.pragma('foreign_keys = OFF');
  for (const t of ['workspace_members', 'organization_members', 'workspaces', 'organizations', 'activity_log']) db.prepare(`DELETE FROM ${t}`).run();
  db.pragma('foreign_keys = ON');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run('org-rn', ORIGINAL, U.owner);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES ('ws-rn', 'org-rn', 'Main')").run();
  for (const [u, role] of [[U.owner, 'org_owner'], [U.admin, 'org_admin'], [U.member, 'org_member']]) {
    db.prepare('INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, ?)').run('org-rn', u, role);
  }
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ('ws-rn', ?, 'workspace_admin')").run(U.wsonly);
});

const app = express();
app.use(express.json());
app.use('/api/organizations', require('../routes/org-ownership'));
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

async function call(method, p, who, body) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const row = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(U[who]);
  const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(row)}` },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const rename = (who, name) => call('PUT', '/api/organizations/org-rn/name', who, { name });
const nameNow = () => db.prepare("SELECT name FROM organizations WHERE id = 'org-rn'").get().name;

test('the owner renames it; the change is logged with the old and new name', async () => {
  const r = await rename('owner', 'Breeze Vision');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json, { organization: { id: 'org-rn', name: 'Breeze Vision' }, changed: true });
  assert.equal(nameNow(), 'Breeze Vision');
  const log = db.prepare("SELECT user_id, details FROM activity_log WHERE action = 'org:renamed'").get();
  assert.equal(log.user_id, U.owner);
  assert.equal(log.details, `org-rn: "${ORIGINAL}" -> "Breeze Vision"`);
});

test('an organization admin and a platform admin may rename it', async () => {
  assert.equal((await rename('admin', 'By the admin')).status, 200);
  assert.equal(nameNow(), 'By the admin');
  assert.equal((await rename('plat', 'By the operator')).status, 200, 'not a member, but the instance operator');
  assert.equal(nameNow(), 'By the operator');
});

test('a member, a workspace-only admin and an outsider may not, and nothing changes', async () => {
  assert.equal((await rename('member', 'Nope')).status, 403);
  assert.equal((await rename('wsonly', 'Nope')).status, 403, 'a workspace admin does not run the organization');
  assert.equal((await rename('outsider', 'Nope')).status, 404, 'an outsider is not told it exists');
  assert.equal(nameNow(), ORIGINAL);
});

test('names: trimmed and whitespace collapsed; empty, too long, line breaks and control characters refused', async () => {
  let r = await rename('owner', '  Acme \t  Signage  ');
  assert.equal(r.status, 200);
  assert.equal(nameNow(), 'Acme Signage');
  for (const bad of ['', '   ', 'x'.repeat(121), 'two\nlines', 'bell\u0007', 'nul\u0000', 42, null]) {
    r = await rename('owner', bad);
    assert.equal(r.status, 400, `refused: ${JSON.stringify(bad)}`);
  }
  assert.equal(nameNow(), 'Acme Signage');
  assert.equal((await rename('owner', 'x'.repeat(120))).status, 200, '120 characters is allowed');
  assert.equal((await rename('owner', 'Café Zürich 東京')).status, 200, 'any language');
  assert.equal(nameNow(), 'Café Zürich 東京');
});

test('the same name again changes nothing', async () => {
  const r = await rename('owner', ORIGINAL);
  assert.equal(r.status, 200);
  assert.equal(r.json.changed, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'org:renamed'").get().n, 0);
});

test('a copy owned by another server refuses, and says where to go', async () => {
  db.prepare("UPDATE workspaces SET origin_node_id = 'node-home' WHERE id = 'ws-rn'").run();
  const r = await rename('owner', 'Elsewhere');
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'COPIED_ORGANIZATION');
  assert.equal(nameNow(), ORIGINAL);
});

test('GET /mine says who may rename', async () => {
  const flag = async (who) => ((await call('GET', '/api/organizations/mine', who)).json.organizations.find((o) => o.id === 'org-rn') || {}).can_rename;
  assert.equal(await flag('owner'), true);
  assert.equal(await flag('admin'), true);
  assert.equal(await flag('member'), false);
  assert.equal(await flag('wsonly'), false);
});
