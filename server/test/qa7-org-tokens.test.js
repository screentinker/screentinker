'use strict';

/*
 * QA pass 7 (fresh7-1): WHEN SOMEONE LEAVES AN ORGANIZATION, THEIR API TOKENS DO NOT DIE SILENTLY.
 *
 * Tokens follow their creator (lib/tenancy.js refuses a token whose creator lost its workspace; the
 * owner decided that, and it stays). The owner handed the organization over and left, and the agency
 * tokens feeding three stores stopped at once: the answer, the activity log and the new owner's
 * token list said nothing. The invariant:
 *   - leaving, or being removed, revokes the tokens the person made in the organization's workspaces,
 *     and the answer and the activity log name them;
 *   - "Your organizations" counts them before the person leaves;
 *   - the organization's owner and admins list every token of its workspaces (never the secret) and
 *     can revoke any of them; a plain member and an outsider cannot.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');

process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa7tok-' + crypto.randomBytes(4).toString('hex'));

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
const router = require('../routes/org-ownership');

const rid = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;
function person(name) {
  const id = rid(name);
  db.prepare(`INSERT INTO users (id, email, name, password_hash, auth_provider, role, plan_id, email_verified) VALUES (?, ?, ?, 'x', 'local', 'user', 'free', 1)`).run(id, `${id}@t.local`, name);
  return id;
}
function organization(owner, name) {
  const o = rid('org'), w = rid('ws');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(o, name, owner);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(o, owner);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(w, o, name + ' HQ');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(w, owner);
  return { o, w };
}
function workspaceIn(o, name) { const w = rid('ws'); db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(w, o, name); return w; }
const join = (w, u, role = 'workspace_editor') => db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(w, u, role);
const orgJoin = (o, u, role) => db.prepare('INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, ?)').run(o, u, role);
function token(user, ws, name, scope = 'agency') {
  const id = rid('tok');
  db.prepare(`INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`)
    .run(id, crypto.randomBytes(32).toString('hex'), 'st_' + crypto.randomBytes(3).toString('hex'), name, user, ws, scope);
  return id;
}
const revoked = (id) => db.prepare('SELECT revoked_at FROM api_tokens WHERE id = ?').get(id).revoked_at;

let server, base;
const req = (method, p, user, body) => fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': user }, body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

before(async () => {
  db.prepare(`INSERT INTO plans (id, name, display_name, max_devices, max_storage_mb) VALUES ('free', 'free', 'free', 5, 100)
              ON CONFLICT(id) DO UPDATE SET max_devices = excluded.max_devices`).run();
  const app = express();
  app.use(express.json());
  app.use('/api/organizations', router);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); });

test('the owner hands over and leaves: her tokens are revoked and named in the answer and the log', async () => {
  const olivia = person('olivia'), mark = person('mark');
  const { o, w } = organization(olivia, 'Brewline');
  const down = workspaceIn(o, 'Downtown'), up = workspaceIn(o, 'Uptown');
  join(down, olivia, 'workspace_admin'); join(up, olivia, 'workspace_admin');
  orgJoin(o, mark, 'org_admin'); join(w, mark, 'workspace_admin');
  const t1 = token(olivia, down, 'Ad agency'), t2 = token(olivia, up, 'Ad agency');
  const marks = token(mark, w, 'Mark reporting', 'read');
  const other = organization(olivia, 'Her own');
  const elsewhere = token(olivia, other.w, 'Personal');
  const already = token(olivia, down, 'Old'); db.prepare('UPDATE api_tokens SET revoked_at = 1 WHERE id = ?').run(already);

  const mine = (await req('GET', '/api/organizations/mine', olivia)).body.organizations.find((x) => x.id === o);
  assert.equal(mine.api_tokens, 2, 'the leave dialog can warn before she goes');

  const r = await req('POST', `/api/organizations/${o}/leave`, olivia, { new_owner_id: mark });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.released.api_tokens_stopped, 2);
  assert.deepEqual(r.body.api_tokens_stopped.map((t) => `${t.name} (${t.workspace})`).sort(), ['Ad agency (Downtown)', 'Ad agency (Uptown)']);
  assert.ok(revoked(t1) && revoked(t2), 'revoked explicitly, so an invitation back does not bring them back to life');
  assert.equal(revoked(marks), null, 'nobody else\'s token is touched');
  assert.equal(revoked(elsewhere), null, 'a token in another organization of hers is untouched');
  const log = db.prepare("SELECT details FROM activity_log WHERE action = 'org:member_left' ORDER BY id DESC LIMIT 1").get();
  assert.match(log.details, /2 API tokens stopped: Ad agency \(Downtown\), Ad agency \(Uptown\)/);

  // The new owner sees them (and why), with no secret.
  const list = await req('GET', `/api/organizations/${o}/tokens`, mark);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const byId = Object.fromEntries(list.body.tokens.map((t) => [t.id, t]));
  assert.equal(byId[t1].status, 'revoked');
  assert.equal(byId[t1].created_by.id, olivia);
  assert.equal(byId[t1].workspace.name, 'Downtown');
  assert.equal(byId[marks].status, 'active');
  assert.ok(!byId[elsewhere], 'only this organization\'s tokens');
  for (const t of list.body.tokens) assert.ok(!('token_hash' in t) && !('token' in t), 'never the secret or its hash');
});

test('an admin removing someone: the answer and the log say which tokens stopped', async () => {
  const owner = person('owner'), sam = person('sam');
  const { o, w } = organization(owner, 'Removal');
  join(w, sam);
  const t = token(sam, w, 'Price feed', 'write');
  const r = await req('DELETE', `/api/organizations/${o}/members/${sam}`, owner);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.released.api_tokens_stopped, 1);
  assert.equal(r.body.api_tokens_stopped[0].id, t);
  assert.ok(revoked(t));
  const log = db.prepare("SELECT details FROM activity_log WHERE action = 'org:member_removed' ORDER BY id DESC LIMIT 1").get();
  assert.match(log.details, /1 API token stopped: Price feed/);
});

test('owners and admins list and revoke any token of the organization; members and outsiders cannot', async () => {
  const owner = person('owner'), admin = person('admin'), member = person('member'), outsider = person('outsider');
  const { o, w } = organization(owner, 'Tokens');
  orgJoin(o, admin, 'org_admin'); orgJoin(o, member, 'org_member'); join(w, member);
  const t = token(member, w, 'Member feed', 'read');
  const demoted = person('demoted'); const t2 = token(demoted, w, 'Gone feed', 'read');   // creator never had access: stopped
  const theirs = organization(outsider, 'Elsewhere');
  const foreign = token(outsider, theirs.w, 'Foreign');

  assert.equal((await req('GET', `/api/organizations/${o}/tokens`, member)).status, 403);
  assert.equal((await req('GET', `/api/organizations/${o}/tokens`, outsider)).status, 404);
  assert.equal((await req('DELETE', `/api/organizations/${o}/tokens/${t}`, member)).status, 403);

  const list = (await req('GET', `/api/organizations/${o}/tokens`, admin)).body.tokens;
  assert.equal(list.find((x) => x.id === t2).status, 'stopped', 'a token whose creator cannot reach its workspace is shown as stopped');

  assert.equal((await req('DELETE', `/api/organizations/${o}/tokens/${foreign}`, admin)).status, 404, 'another organization\'s token is not found');
  assert.equal(revoked(foreign), null);
  const r = await req('DELETE', `/api/organizations/${o}/tokens/${t}`, admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(revoked(t));
  assert.ok(db.prepare("SELECT 1 FROM activity_log WHERE action = 'org:token_revoked' AND details LIKE '%Member feed%'").get());
  assert.equal((await req('DELETE', `/api/organizations/${o}/tokens/${t}`, admin)).body.already_revoked, true);
});
