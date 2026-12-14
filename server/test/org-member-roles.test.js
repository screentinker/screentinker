'use strict';

/*
 * #970: AN ORGANIZATION ROLE CAN BE CHANGED, AND SOMEONE CAN BE TAKEN OUT OF THE ORGANIZATION.
 *
 * Members > Whole organization showed each person's organization role and nothing could change it,
 * while creating a workspace needs org_owner or org_admin. So a team whose owner was not around had
 * nobody who could create a workspace, and no way to make anyone able to.
 *
 * The invariant (routes/org-ownership.js):
 *   - the owner, an org admin, or a platform admin may move someone between org_member and
 *     org_admin, and take someone out of the organization; an org admin may do it to other admins;
 *   - a plain member, platform staff below admin, and anyone outside the organization may not, and
 *     an outsider (or a target in ANOTHER organization) gets the same 404 as an id that does not exist;
 *   - the owner is never changed or removed here, and nobody is removed here by themself;
 *   - no change leaves the organization without an owner or admin;
 *   - each change is in the activity log and tells the person's open dashboards.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');

process.env.DATA_DIR = path.join(os.tmpdir(), 'st-orgroles-' + crypto.randomBytes(4).toString('hex'));

const realAuth = require('../middleware/auth');
const authPath = require.resolve('../middleware/auth');
let dbRef;
const asHeaderUser = (req, res, next) => {
  const u = dbRef.prepare('SELECT * FROM users WHERE id = ?').get(req.headers['x-test-user'] || '');
  if (!u) return res.status(401).json({ error: 'no test user' });
  req.user = u; next();
};
require.cache[authPath].exports = { ...realAuth, requireAuth: asHeaderUser };

const { db } = require('../db/database');
dbRef = db;
const sock = require('../ws/dashboardSocket');
const told = [];
sock.tellAccessChanged = (id) => { told.push(id); };
const orgRouter = require('../routes/org-ownership');
const wsRouter = require('../routes/workspaces');

const rid = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;
const orgRole = (o, u) => (db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(o, u) || {}).role || null;
let clock = 5000;

function person(name, fields = {}) {
  const id = rid(name);
  db.prepare(`INSERT INTO users (id, email, name, password_hash, auth_provider, role, plan_id, email_verified) VALUES (?, ?, ?, 'x', 'local', 'user', 'free', 1)`).run(id, `${id}@t.local`, name);
  const keys = Object.keys(fields);
  if (keys.length) db.prepare(`UPDATE users SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), id);
  return id;
}
function organization(owner, name) {
  const o = rid('org'), w = rid('ws');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id, created_at) VALUES (?, ?, ?, ?)').run(o, name, owner, clock++);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(o, owner);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(w, o, name + ' ws');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(w, owner);
  return { o, w };
}
const joinOrg = (o, u, role) => db.prepare('INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, ?)').run(o, u, role);
const joinWorkspace = (w, u, role = 'workspace_editor') => db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(w, u, role);
/** An organization with an owner, an org admin, an org member, and a workspace-only member. */
function team(name) {
  const owner = person('owner'), admin = person('admin'), member = person('member'), wsOnly = person('wsonly');
  const { o, w } = organization(owner, name);
  joinOrg(o, admin, 'org_admin'); joinOrg(o, member, 'org_member'); joinWorkspace(w, member); joinWorkspace(w, wsOnly);
  return { o, w, owner, admin, member, wsOnly };
}

function screen(ws, by) {
  const id = rid('d');
  db.prepare(`INSERT INTO devices (id, name, status, user_id, workspace_id, device_token, client_type, created_at) VALUES (?, 'S', 'online', ?, ?, ?, 'apk', ?)`)
    .run(id, by, ws, crypto.randomBytes(16).toString('hex'), clock++);
  return id;
}
function file(ws, by) {
  const id = rid('c');
  db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size) VALUES (?, ?, ?, 'a.png', ?, 'image/png', 1)").run(id, by, ws, '/tmp/' + id);
  return id;
}
function folderSync(ws, o, by) {
  const id = rid('f');
  db.prepare(`INSERT INTO cloud_folders (id, workspace_id, organization_id, user_id, name, share_url, drive_id, item_id) VALUES (?, ?, ?, ?, 'F', 'https://x', 'd', 'i')`).run(id, ws, o, by);
  return id;
}
const ownerOf = (table, id) => db.prepare(`SELECT user_id FROM ${table} WHERE id = ?`).get(id).user_id;
const folderOn = (id) => db.prepare('SELECT enabled FROM cloud_folders WHERE id = ?').get(id).enabled;
function scimOn(o, u, active = 1) {
  db.prepare('INSERT OR REPLACE INTO org_scim_settings (organization_id, enabled) VALUES (?, 1)').run(o);
  db.prepare('INSERT INTO scim_users (id, organization_id, user_id, user_name, active) VALUES (?, ?, ?, ?, ?)').run(rid('su'), o, u, u + '@t.local', active);
}

let server, base;
const req = (method, p, user, body) => fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': user }, body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const setRole = (o, target, by, role) => req('PUT', `/api/organizations/${o}/members/${target}/role`, by, { role });
const remove = (o, target, by) => req('DELETE', `/api/organizations/${o}/members/${target}`, by);

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/organizations', orgRouter);
  app.use('/api/workspaces', asHeaderUser, wsRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); });

test('who may change an organization role: the owner, an org admin, a platform admin', async () => {
  const t = team('Matrix');
  const operator = person('platadmin', { role: 'platform_admin' });
  const staff = person('staff', { role: 'platform_operator' });
  const outsider = person('outsider');

  let r = await setRole(t.o, t.member, t.owner, 'org_admin');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(orgRole(t.o, t.member), 'org_admin', 'the owner promoted a member');
  r = await setRole(t.o, t.member, t.admin, 'org_member');
  assert.equal(r.status, 200, 'an org admin may demote another org admin: ' + JSON.stringify(r.body));
  assert.equal(orgRole(t.o, t.member), 'org_member');
  r = await setRole(t.o, t.member, operator, 'org_admin');
  assert.equal(r.status, 200, 'a platform admin outside the organization may: ' + JSON.stringify(r.body));
  assert.equal(orgRole(t.o, t.member), 'org_admin');
  await setRole(t.o, t.member, t.owner, 'org_member');

  assert.equal((await setRole(t.o, t.member, t.member, 'org_admin')).status, 403, 'a member cannot promote themself');
  assert.equal((await setRole(t.o, t.wsOnly, t.member, 'org_admin')).status, 403, 'nor anyone else');
  assert.equal((await setRole(t.o, t.wsOnly, t.wsOnly, 'org_admin')).status, 403, 'nor can a workspace-only member');
  const nope = await setRole(t.o, t.member, outsider, 'org_admin');
  assert.equal(nope.status, 404, 'an outsider does not learn the organization exists');
  assert.deepEqual(nope.body, (await setRole('org-does-not-exist', t.member, outsider, 'org_admin')).body, 'the same 404 as an organization that does not exist');
  assert.equal((await setRole(t.o, t.member, staff, 'org_admin')).status, 404, 'platform staff below admin cannot');
  assert.equal(orgRole(t.o, t.member), 'org_member', 'nothing above changed anything');
  assert.equal(orgRole(t.o, t.wsOnly), null);
});

test('only org_member and org_admin can be set', async () => {
  const t = team('Values');
  for (const role of ['org_owner', 'workspace_admin', '', 'ORG_ADMIN']) {
    assert.equal((await setRole(t.o, t.member, t.owner, role)).status, 400, JSON.stringify(role));
  }
  assert.equal((await req('PUT', `/api/organizations/${t.o}/members/${t.member}/role`, t.owner, {})).status, 400);
  assert.equal(orgRole(t.o, t.member), 'org_member');
});

test('a workspace member with no org role (invited the ordinary way) can be given one: the membership is created', async () => {
  const t = team('WsOnly');
  // The QA case: an invited workspace member was a 404 here, so the create-a-workspace refusal's
  // advice ("ask an org admin to make you an org admin") could not be followed.
  const r = await setRole(t.o, t.wsOnly, t.admin, 'org_admin');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.changed, true);
  assert.equal(orgRole(t.o, t.wsOnly), 'org_admin', 'the organization membership was made');
  const made = dbRef.prepare('SELECT invited_by FROM organization_members WHERE organization_id = ? AND user_id = ?').get(t.o, t.wsOnly);
  assert.equal(made.invited_by, t.admin);
  assert.ok(dbRef.prepare("SELECT 1 FROM activity_log WHERE action = 'org:member_role_changed' AND details LIKE '%from no org role to org_admin%'").get());
  // Someone who is not in the organization at all is still the same 404 as an unknown id.
  const outsider = person('ws-outsider');
  const out = await setRole(t.o, outsider, t.admin, 'org_admin');
  assert.equal(out.status, 404);
  assert.deepEqual(out.body, (await setRole(t.o, 'user-that-does-not-exist', t.admin, 'org_admin')).body);
  assert.equal(orgRole(t.o, outsider), null, 'no row was made for an outsider');
  // A plain member still cannot hand it out.
  const t2 = team('WsOnly2');
  assert.equal((await setRole(t2.o, t2.wsOnly, t2.member, 'org_admin')).status, 403);
  assert.equal(orgRole(t2.o, t2.wsOnly), null);
  assert.equal((await setRole(t2.o, t2.wsOnly, t2.owner, 'org_member')).status, 200);
  assert.equal(orgRole(t2.o, t2.wsOnly), 'org_member');
});

test('targets in another organization, or that do not exist, are the same 404', async () => {
  const a = team('Alpha'), b = team('Beta');
  const foreign = await setRole(a.o, b.member, a.owner, 'org_admin');
  const missing = await setRole(a.o, 'user-that-does-not-exist', a.owner, 'org_admin');
  assert.equal(foreign.status, 404);
  assert.deepEqual(foreign.body, missing.body, 'a person in another organization looks like nobody');
  assert.equal(orgRole(b.o, b.member), 'org_member', 'and their role in their own organization is untouched');
  const foreignDel = await remove(a.o, b.member, a.owner);
  assert.equal(foreignDel.status, 404);
  assert.deepEqual(foreignDel.body, (await remove(a.o, 'user-that-does-not-exist', a.owner)).body);
  // An admin of B aiming at A: A does not exist for them.
  const cross = await setRole(a.o, a.member, b.admin, 'org_admin');
  assert.equal(cross.status, 404);
  assert.equal(orgRole(a.o, a.member), 'org_member');
});

test('the owner is never changed or removed here, by anyone', async () => {
  const t = team('Owner');
  const operator = person('platadmin', { role: 'platform_admin' });
  for (const by of [t.admin, t.owner, operator]) {
    const r = await setRole(t.o, t.owner, by, 'org_member');
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.code, 'ORG_OWNER');
    assert.match(r.body.error, /Hand the organization to someone else/);
    assert.equal((await setRole(t.o, t.owner, by, 'org_admin')).status, 403, 'not even "down" to admin');
    assert.equal((await remove(t.o, t.owner, by)).status, 403);
  }
  assert.equal(orgRole(t.o, t.owner), 'org_owner');
  assert.equal(db.prepare('SELECT owner_user_id FROM organizations WHERE id = ?').get(t.o).owner_user_id, t.owner);
});

test('an org admin may step down while an owner remains, but the organization is never left headless', async () => {
  const t = team('Headless');
  const r = await setRole(t.o, t.admin, t.admin, 'org_member');
  assert.equal(r.status, 200, 'the owner is still there: ' + JSON.stringify(r.body));
  assert.equal(orgRole(t.o, t.admin), 'org_member');
  assert.equal((await setRole(t.o, t.member, t.admin, 'org_admin')).status, 403, 'and they no longer can change roles');

  // An organization whose owner row was lost: its one admin cannot step down or be removed.
  const u = team('Lost owner');
  db.prepare("DELETE FROM organization_members WHERE organization_id = ? AND role = 'org_owner'").run(u.o);
  const self = await setRole(u.o, u.admin, u.admin, 'org_member');
  assert.equal(self.status, 409, JSON.stringify(self.body));
  assert.equal(self.body.code, 'LAST_ORG_ADMIN');
  const operator = person('platadmin', { role: 'platform_admin' });
  assert.equal((await remove(u.o, u.admin, operator)).body.code, 'LAST_ORG_ADMIN');
  assert.equal(orgRole(u.o, u.admin), 'org_admin');
  // Make someone else an admin first, then it is allowed.
  assert.equal((await setRole(u.o, u.member, u.admin, 'org_admin')).status, 200);
  assert.equal((await setRole(u.o, u.admin, u.admin, 'org_member')).status, 200);
});

test('each change is in the activity log and tells the person\'s open dashboards', async () => {
  const t = team('Audit');
  told.length = 0;
  assert.equal((await setRole(t.o, t.member, t.owner, 'org_admin')).status, 200);
  const log = db.prepare("SELECT user_id, details FROM activity_log WHERE action = 'org:member_role_changed' ORDER BY id DESC LIMIT 1").get();
  assert.ok(log, 'logged');
  assert.equal(log.user_id, t.owner, 'against the person who made the change');
  assert.match(log.details, /Audit: .+ from org_member to org_admin/);
  // By account id and masked address (lib/log-privacy.js): the row outlives the account.
  assert.ok(log.details.includes(`user ${t.member} (${t.member[0]}***@t.local)`), 'naming who it happened to');
  assert.ok(!log.details.includes(`${t.member}@t.local`), 'never by the address itself');
  assert.deepEqual(told, [t.member], 'their dashboards are told to re-read their role');
  told.length = 0;
  assert.equal((await setRole(t.o, t.member, t.owner, 'org_admin')).body.changed, false);
  assert.deepEqual(told, [], 'no change, nobody told');
  assert.equal(db.prepare("SELECT COUNT(*) c FROM activity_log WHERE action = 'org:member_role_changed' AND details LIKE ?").get('Audit:%').c, 1, 'and nothing logged');

  assert.equal((await remove(t.o, t.wsOnly, t.admin)).status, 200);
  const rm = db.prepare("SELECT user_id, details FROM activity_log WHERE action = 'org:member_removed' ORDER BY id DESC LIMIT 1").get();
  assert.equal(rm.user_id, t.admin);
  assert.match(rm.details, /Audit: .+ \(1 workspace\)/);
  assert.ok(told.includes(t.wsOnly));
});

test('removing someone takes them out of the organization and all of its workspaces', async () => {
  const t = team('Remove');
  const w2 = rid('ws');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(w2, t.o, 'Second');
  joinWorkspace(w2, t.member, 'workspace_viewer');
  const r = await remove(t.o, t.member, t.owner);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.left_workspaces, 2);
  assert.equal(orgRole(t.o, t.member), null);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM workspace_members WHERE user_id = ?').get(t.member).c, 0);
  assert.ok(db.prepare('SELECT 1 FROM users WHERE id = ?').get(t.member), 'their account stays');

  assert.equal((await remove(t.o, t.wsOnly, t.wsOnly)).status, 403, 'a member cannot remove anyone, themself included (that is leaving)');
  const self = await remove(t.o, t.admin, t.admin);
  assert.equal(self.status, 400);
  assert.equal(self.body.code, 'USE_LEAVE');
  assert.equal(orgRole(t.o, t.admin), 'org_admin');
  assert.equal((await remove(t.o, t.admin, t.owner)).status, 200, 'the owner can remove an org admin');
});

test('someone who is the only admin of a workspace others are in is not removed', async () => {
  const t = team('Last ws admin');
  const w2 = rid('ws');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(w2, t.o, 'Side');
  joinWorkspace(w2, t.wsOnly, 'workspace_admin');
  joinWorkspace(w2, t.member, 'workspace_viewer');
  const r = await remove(t.o, t.wsOnly, t.admin);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, 'LAST_WORKSPACE_ADMIN');
  assert.ok(db.prepare('SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(w2, t.wsOnly), 'still there');
});

test('an organization copied from another server is changed on its home server only', async (tc) => {
  const cols = db.prepare('PRAGMA table_info(workspaces)').all().map((c) => c.name);
  if (!cols.includes('origin_node_id')) return tc.skip('no scale-out columns');
  const t = team('Copied');
  db.prepare("UPDATE workspaces SET origin_node_id = 'node-elsewhere' WHERE id = ?").run(t.w);
  for (const r of [await setRole(t.o, t.member, t.owner, 'org_admin'), await remove(t.o, t.member, t.owner)]) {
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'COPIED_ORGANIZATION');
  }
  assert.equal(orgRole(t.o, t.member), 'org_member');
});

test('the Whole organization list says which rows the viewer may change', async () => {
  const t = team('List');
  const operator = person('platadmin', { role: 'platform_admin' });
  const byOwner = await req('GET', `/api/workspaces/${t.w}/organization-members`, t.owner);
  assert.equal(byOwner.status, 200, JSON.stringify(byOwner.body));
  assert.equal(byOwner.body.can_manage_roles, true);
  assert.equal(byOwner.body.viewer_user_id, t.owner);
  const row = (body, id) => ({ ...body.members.find((m) => m.user_id === id) });
  assert.deepEqual([row(byOwner.body, t.owner).role_editable, row(byOwner.body, t.owner).removable], [false, false], 'never the owner');
  assert.deepEqual([row(byOwner.body, t.admin).role_editable, row(byOwner.body, t.admin).removable], [true, true]);
  assert.deepEqual([row(byOwner.body, t.wsOnly).role_editable, row(byOwner.body, t.wsOnly).removable, row(byOwner.body, t.wsOnly).org_role], [true, true, null], 'no organization role yet: one can be given (and they can be removed)');
  const byAdmin = await req('GET', `/api/workspaces/${t.w}/organization-members`, t.admin);
  assert.deepEqual([row(byAdmin.body, t.admin).role_editable, row(byAdmin.body, t.admin).removable], [true, false], 'their own role yes, removing themself no (that is leaving)');
  assert.equal((await req('GET', `/api/workspaces/${t.w}/organization-members`, operator)).body.can_manage_roles, true);
  assert.equal((await req('GET', `/api/workspaces/${t.w}/organization-members`, t.member)).status, 403, 'members still cannot see the list');
});

test('the create-a-workspace refusal says who can grant it, and where', async () => {
  const t = team('Create');
  const r = await req('POST', '/api/workspaces', t.member, { name: 'New one' });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'ORG_ADMIN_REQUIRED');
  assert.match(r.body.error, /^Only an organization owner or admin can create a workspace\./, 'the old sentence still leads');
  assert.match(r.body.error, /make you an org admin \(Members > Whole organization\)/);
  // And once they are made one, they can.
  assert.equal((await setRole(t.o, t.member, t.owner, 'org_admin')).status, 200);
  const ok = await req('POST', '/api/workspaces', t.member, { name: 'New one' });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const en = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'i18n', 'en.js'), 'utf8');
  assert.match(en, /'switcher\.create_org_ask': 'Ask your organization\\'s owner or an org admin to make you an org admin \(Members > Whole organization\)\.'/);
});

test('the Whole organization tab escapes every name and email it puts in markup', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'workspace-members.js'), 'utf8');
  const cell = src.slice(src.indexOf('function orgRoleCell('), src.indexOf('function openMemberEmailDialog('));
  assert.ok(cell.length > 100, 'orgRoleCell exists');
  assert.ok(!/\$\{m\.(name|email)/.test(cell), 'no raw name or email interpolated');
  assert.match(cell, /esc\(t\('members\.org\.role_for', \{ name: m\.name \|\| m\.email \}\)\)/);
  assert.match(cell, /esc\(m\.user_id\)/);
  const list = src.slice(src.indexOf('async function renderOrgMembers('), src.indexOf('function orgRoleCell('));
  assert.match(list, /data-org-remove="\$\{esc\(m\.user_id\)\}" data-name="\$\{esc\(m\.name \|\| m\.email\)\}"/);
  assert.ok(!/innerHTML[^;]*\$\{m\.name/.test(list));
});

test('removing an org admin hands what they added in workspaces they reached only as admin to the owner', async () => {
  const t = team('Release');
  // The admin is not a member of t.w; they reached it as an org admin and added things there.
  const d = screen(t.w, t.admin), c = file(t.w, t.admin), f = folderSync(t.w, t.o, t.admin);
  const r = await remove(t.o, t.admin, t.owner);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([ownerOf('devices', d), ownerOf('content', c)], [t.owner, t.owner], 'screens and files are the owner\'s now');
  assert.equal(folderOn(f), 0, 'their folder sync is paused');
  assert.equal(r.body.released.devices_moved, 1);
  assert.equal(r.body.released.content_moved, 1);
  assert.equal(r.body.released.cloud_folders_paused, 1);
  const log = db.prepare("SELECT details FROM activity_log WHERE action = 'org:member_removed' ORDER BY id DESC LIMIT 1").get();
  assert.match(log.details, /Release: .+1 screen and 1 file moved to the owner, 1 folder sync paused/);
});

test('demoting an org admin releases the workspaces they lose, and keeps the ones they are a member of', async () => {
  const t = team('Demote');
  const w2 = rid('ws');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(w2, t.o, 'Mine');
  joinWorkspace(w2, t.admin, 'workspace_editor');
  const lostScreen = screen(t.w, t.admin), keptScreen = screen(w2, t.admin), lostFolder = folderSync(t.w, t.o, t.admin), keptFolder = folderSync(w2, t.o, t.admin);
  const r = await setRole(t.o, t.admin, t.owner, 'org_member');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(ownerOf('devices', lostScreen), t.owner, 'in the workspace they lost');
  assert.equal(ownerOf('devices', keptScreen), t.admin, 'not in the one they are still a member of');
  assert.deepEqual([folderOn(lostFolder), folderOn(keptFolder)], [0, 1]);
  assert.equal(r.body.released.devices_moved, 1);
  assert.match(db.prepare("SELECT details FROM activity_log WHERE action = 'org:member_role_changed' ORDER BY id DESC LIMIT 1").get().details,
    /from org_admin to org_member; 1 screen moved to the owner, 1 folder sync paused/);
  // Promoting releases nothing.
  const up = await setRole(t.o, t.admin, t.owner, 'org_admin');
  assert.deepEqual(up.body.released, { devices_moved: 0, content_moved: 0, cloud_folders_paused: 0, canva_links: 0, subscriptions: 0, api_tokens_stopped: 0 });
});

test('an org admin who leaves releases every workspace of the organization too (shared with removal)', async () => {
  const t = team('Leave');
  const d = screen(t.w, t.admin);
  const r = await req('POST', `/api/organizations/${t.o}/leave`, t.admin, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(ownerOf('devices', d), t.owner);
});

test('a removed person\'s pending invites in the organization are cancelled, and the removal is recorded', async () => {
  const t = team('Invites'), other = team('Elsewhere');
  const email = `${t.member}@t.local`;
  const inv = (w) => db.prepare("INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by, expires_at) VALUES (?, ?, ?, 'workspace_viewer', ?, strftime('%s','now') + 3600)").run(rid('i'), w, email, t.owner);
  inv(t.w); inv(other.w);
  const r = await remove(t.o, t.member, t.owner);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.invites_cancelled, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM workspace_invites WHERE email = ? AND workspace_id = ?').get(email, t.w).c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM workspace_invites WHERE email = ? AND workspace_id = ?').get(email, other.w).c, 1, 'not another organization\'s');
  const tomb = db.prepare('SELECT removed_by FROM org_removed_members WHERE organization_id = ? AND user_id = ?').get(t.o, t.member);
  assert.equal(tomb && tomb.removed_by, t.owner, 'single sign-on will not re-add them (routes/auth.js, saml-sso.test.js)');
});

test('someone the identity provider manages (SCIM on) is changed there, not here', async () => {
  const t = team('Scim');
  scimOn(t.o, t.member);
  scimOn(t.o, t.admin);
  for (const r of [await remove(t.o, t.member, t.owner), await setRole(t.o, t.member, t.owner, 'org_admin'), await setRole(t.o, t.admin, t.owner, 'org_member')]) {
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.code, 'SCIM_MANAGED');
    assert.match(r.body.error, /managed by your identity provider/);
  }
  assert.deepEqual([orgRole(t.o, t.member), orgRole(t.o, t.admin)], ['org_member', 'org_admin'], 'nothing changed');
  const list = await req('GET', `/api/workspaces/${t.w}/organization-members`, t.owner);
  const m = list.body.members.find((x) => x.user_id === t.member);
  assert.deepEqual([m.scim_managed, m.role_editable, m.removable], [true, false, false], 'the list says so');
  // Someone provisioning deactivated, or with SCIM off, is not held by it.
  db.prepare('UPDATE scim_users SET active = 0 WHERE organization_id = ? AND user_id = ?').run(t.o, t.member);
  assert.equal((await setRole(t.o, t.member, t.owner, 'org_admin')).status, 200);
  db.prepare('UPDATE org_scim_settings SET enabled = 0 WHERE organization_id = ?').run(t.o);
  assert.equal((await setRole(t.o, t.admin, t.owner, 'org_member')).status, 200);
});
