'use strict';

/*
 * QA pass 7 (fresh7-2, part 1): AFTER A WHOLE-SERVER RESTORE, THE RESTORED ORGANIZATION'S OWNER
 * CAN SEE HER PART OF IT AND PAIR HER SCREENS.
 *
 * docs/move-server.md "Who can do what": owners/admins of the organization an import restored into
 * can see it and pair a screen into an imported screen. A whole-server restore makes one child job
 * per organization (parent_id set), and loadJob/GET /jobs only ever let a non-platform user see a
 * top-level org job, so her child job, its screens and the pair action answered 404 to her.
 * The invariant: the child job is listed for, and readable by, its organization's owners and admins;
 * its screens list and pair action work for them; changing the import (cancel, restore, link) stays
 * the platform administrator's; another organization's owner and a plain member get 404.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');

process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa7imp-' + crypto.randomBytes(4).toString('hex'));

const { db } = require('../db/database');
const router = require('../routes/org-import');

const rid = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;
function person(name, role = 'user') {
  const id = rid(name);
  db.prepare(`INSERT INTO users (id, email, name, password_hash, auth_provider, role, plan_id, email_verified) VALUES (?, ?, ?, 'x', 'local', ?, 'free', 1)`).run(id, `${id}@t.local`, name, role);
  return id;
}
function organization(owner, name) {
  const o = rid('org'), w = rid('ws');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(o, name, owner);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(o, owner);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(w, o, name + ' store');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(w, owner);
  return { o, w };
}

let server, base, platform, olivia, member, otherOwner, org, other, parentId, childId, restoredScreen;
// The tenancy the real middleware would resolve: the user, their active organization and org role.
const as = (userId, orgId) => ({ 'x-test-user': userId, 'x-test-org': orgId || '' });
const req = (method, p, h, body) => fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...h }, body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

before(async () => {
  platform = person('platform', 'platform_admin');
  olivia = person('olivia'); member = person('member'); otherOwner = person('other');
  org = organization(olivia, 'Brewline');
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_member')").run(org.o, member);
  other = organization(otherOwner, 'Elsewhere');
  parentId = rid('imp'); childId = rid('imp');
  db.prepare("INSERT INTO org_imports (id, kind, requested_by, source, status) VALUES (?, 'instance', ?, 'disk', 'done')").run(parentId, platform);
  db.prepare("INSERT INTO org_imports (id, kind, parent_id, organization_id, requested_by, source, status) VALUES (?, 'org', ?, ?, ?, 'bundle', 'done')").run(childId, parentId, org.o, platform);
  db.prepare("INSERT INTO org_import_ids (job_id, tbl, old_id, new_id) VALUES (?, 'workspaces', 'old-ws', ?)").run(childId, org.w);
  // As lib/trust/import-restore.js leaves a restored screen: offline, no token, never seen.
  restoredScreen = rid('dev');
  db.prepare("INSERT INTO devices (id, name, status, user_id, workspace_id, device_token, last_heartbeat, enrol_key) VALUES (?, 'Downtown menu', 'offline', ?, ?, NULL, NULL, ?)")
    .run(restoredScreen, olivia, org.w, crypto.randomBytes(12).toString('hex'));
  db.prepare("INSERT INTO org_import_ids (job_id, tbl, old_id, new_id) VALUES (?, 'devices', 'old-dev', ?)").run(childId, restoredScreen);

  const app = express();
  app.use(express.json());
  app.use((rq, res, next) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(rq.headers['x-test-user'] || '');
    if (!u) return res.status(401).json({ error: 'no test user' });
    rq.user = u;
    rq.isPlatformAdmin = u.role === 'platform_admin';
    rq.organizationId = rq.headers['x-test-org'] || null;
    const m = rq.organizationId && db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(rq.organizationId, u.id);
    rq.orgRole = m ? m.role : null;
    rq.workspaceRole = 'workspace_admin';
    next();
  });
  app.use('/api/org-import', router);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); });

test('the restored organization\'s owner sees her part of a whole-server restore and its screens', async () => {
  const list = await req('GET', '/api/org-import/jobs', as(olivia, org.o));
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.jobs.map((j) => j.id), [childId], 'her organization\'s child job is listed (and not the whole-server parent)');

  const job = await req('GET', `/api/org-import/jobs/${childId}`, as(olivia, org.o));
  assert.equal(job.status, 200, JSON.stringify(job.body));
  const screens = await req('GET', `/api/org-import/jobs/${childId}/screens`, as(olivia, org.o));
  assert.equal(screens.status, 200, JSON.stringify(screens.body));
  assert.deepEqual(screens.body.screens.map((s) => s.name), ['Downtown menu']);

  // The pair action is reached (a made-up code is the pairing's own 404, not "Import not found").
  const pair = await req('POST', `/api/org-import/jobs/${childId}/screens/${restoredScreen}/pair`, as(olivia, org.o), { pairing_code: '123456' });
  assert.equal(pair.status, 404);
  assert.match(pair.body.error, /pairing code/);
});

test('changing the import stays the platform administrator\'s; outsiders and members get 404', async () => {
  assert.equal((await req('POST', `/api/org-import/jobs/${childId}/cancel`, as(olivia, org.o))).status, 404);
  assert.equal((await req('POST', `/api/org-import/jobs/${childId}/restore`, as(olivia, org.o), {})).status, 404);
  assert.equal((await req('GET', `/api/org-import/jobs/${parentId}`, as(olivia, org.o))).status, 404, 'the whole-server job is not hers');
  assert.equal((await req('GET', `/api/org-import/jobs/${childId}`, as(otherOwner, other.o))).status, 404, 'another organization\'s owner');
  assert.equal((await req('GET', `/api/org-import/jobs/${childId}/screens`, as(member, org.o))).status, 404, 'a plain member of it');
  assert.equal((await req('GET', `/api/org-import/jobs/${childId}/screens`, as(platform, org.o))).status, 200, 'the platform admin still can');
});
