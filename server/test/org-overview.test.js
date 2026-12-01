'use strict';

/*
 * GET /api/organizations/overview (routes/org-overview.js): one read-only tree of organizations >
 * workspaces > screens. Who sees what (it must never show an organization, workspace or screen the
 * caller cannot otherwise reach), paging and search, the per-workspace screen cap and its load-more,
 * the "only offline" filter, a fixed number of statements per page, and online counts that agree
 * with the Displays page (GET /api/devices, status === 'online').
 *
 * node:sqlite (ST_SQLITE_DRIVER=node) returns null-prototype rows, so nothing here deepEquals a raw
 * row against an object literal: payloads come back through JSON, rows are compared field by field.
 */
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-org-overview-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-org-overview';
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');
const { generateToken } = require('../middleware/auth');
const { bearerAuth, tokenScopeGate, hashToken } = require('../middleware/apiToken');
const { resolveTenancy } = require('../lib/tenancy');
const { canAccessWorkspace } = require('../lib/permissions');
const overview = require('../routes/org-overview');

/* ---------------------------------------------------------------------------------------------- */
/* Fixture: two businesses with two locations each, plus people at every level of reach.          */

const U = {
  plat: ['platform_admin'], oper: ['platform_operator'],
  ownerA: ['user'], adminA: ['user'], memberA: ['user'], wsonly: ['user'], ownerB: ['user'], nobody: ['user'],
};
for (const [k, [role]] of Object.entries(U)) {
  db.prepare("INSERT INTO users (id, email, password_hash, role, name) VALUES (?, ?, 'x', ?, ?)").run('u-ov-' + k, `${k}@overview.test`, role, k);
}
const uid = (k) => 'u-ov-' + k;

const org = (id, name, owner) => {
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(id, name, uid(owner));
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(id, uid(owner));
};
const ws = (id, orgId, name) => db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(id, orgId, name);
const dev = (id, wsId, name, status) => db.prepare('INSERT INTO devices (id, user_id, name, workspace_id, status, last_heartbeat) VALUES (?, ?, ?, ?, ?, ?)')
  .run(id, uid('ownerA'), name, wsId, status, status === 'online' ? Math.floor(Date.now() / 1000) : null);

org('org-ov-a', 'Fitness Studio', 'ownerA');
org('org-ov-b', 'Hotel Group', 'ownerB');
org('org-ov-empty', 'Empty Org', 'ownerB');                 // no workspace at all
ws('ws-ov-a1', 'org-ov-a', 'Camarillo'); ws('ws-ov-a2', 'org-ov-a', 'Ventura');
ws('ws-ov-b1', 'org-ov-b', 'Malibu'); ws('ws-ov-b2', 'org-ov-b', 'Oxnard');
db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES ('org-ov-a', ?, 'org_admin')").run(uid('adminA'));
db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES ('org-ov-a', ?, 'org_member')").run(uid('memberA'));
db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ('ws-ov-a1', ?, 'workspace_viewer')").run(uid('wsonly'));

dev('d-ov-a1-1', 'ws-ov-a1', 'Reception', 'online');
dev('d-ov-a1-2', 'ws-ov-a1', 'Lobby', 'offline');
dev('d-ov-a1-3', 'ws-ov-a1', 'Spin room', 'provisioning');  // not online: counted offline, as the dashboard does
dev('d-ov-a2-1', 'ws-ov-a2', 'Front desk', 'online');
dev('d-ov-a2-2', 'ws-ov-a2', 'Weights', 'online');
dev('d-ov-b1-1', 'ws-ov-b1', 'Hotel lobby SECRET-B', 'online');
dev('d-ov-b1-2', 'ws-ov-b1', 'Pool', 'offline');
dev('d-ov-b2-1', 'ws-ov-b2', 'Bar', 'offline');

db.prepare("INSERT INTO device_groups (id, user_id, name, workspace_id) VALUES ('g-ov-1', ?, 'Front of house', 'ws-ov-a1')").run(uid('ownerA'));
db.prepare("INSERT INTO device_group_members (device_id, group_id) VALUES ('d-ov-a1-1', 'g-ov-1')").run();

/* ---------------------------------------------------------------------------------------------- */

const app = express();
app.use(express.json());
const io = { of: () => ({ to: () => ({ emit() {} }), emit() {} }), to: () => ({ emit() {} }), emit() {} };
app.set('io', io);
app.use('/api/organizations/overview', overview);
// The Displays page's own list, mounted as server.js mounts it, to compare online counts with.
app.use('/api/devices', bearerAuth, resolveTenancy, tokenScopeGate, require('../routes/devices'));
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

const tokenFor = (who, workspaceId) => {
  const row = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(uid(who));
  return generateToken({ id: row.id, email: row.email, role: row.role }, workspaceId);
};
async function get(p, who, { token, workspaceId } = {}) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, {
    headers: { Authorization: `Bearer ${token || tokenFor(who, workspaceId)}` },
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const overviewOf = async (who, qs = '') => {
  const r = await get('/api/organizations/overview' + qs, who);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
};
const orgIds = (body) => body.organizations.map((o) => o.id);
const wsIds = (body) => body.organizations.flatMap((o) => o.workspaces.map((w) => w.id)).sort();
const screenIds = (body) => body.organizations.flatMap((o) => o.workspaces.flatMap((w) => w.screens.map((s) => s.id))).sort();
const fixtureOrgs = (body) => orgIds(body).filter((id) => id.startsWith('org-ov-'));

/* --- who sees what ---------------------------------------------------------------------------- */

test('a platform admin sees every organization, including one with no workspace', async () => {
  const body = await overviewOf('plat');
  assert.deepEqual(fixtureOrgs(body), ['org-ov-empty', 'org-ov-a', 'org-ov-b'], 'sorted by name');
  assert.equal(body.platform, true);
  const a = body.organizations.find((o) => o.id === 'org-ov-a');
  assert.equal(a.workspace_count, 2);
  assert.equal(a.screen_count, 5);
  assert.equal(a.online_count, 3);
  assert.equal(a.offline_count, 2);
  assert.equal(a.partial, false);
  assert.deepEqual(a.workspaces.map((w) => w.name), ['Camarillo', 'Ventura']);
  const cam = a.workspaces[0];
  assert.equal(cam.screen_count, 3); assert.equal(cam.online_count, 1); assert.equal(cam.offline_count, 2);
  assert.deepEqual(cam.screens.map((s) => s.name), ['Lobby', 'Reception', 'Spin room'], 'screens by name');
  const reception = cam.screens.find((s) => s.id === 'd-ov-a1-1');
  assert.equal(reception.online, true);
  assert.equal(reception.status, 'online');
  assert.ok(reception.last_heartbeat > 0);
  assert.deepEqual(reception.groups, ['Front of house']);
  assert.equal(body.organizations.find((o) => o.id === 'org-ov-empty').workspaces.length, 0);
});

test('a platform operator (read-only staff) sees every organization too, as the workspace switcher does', async () => {
  assert.deepEqual(fixtureOrgs(await overviewOf('oper')), ['org-ov-empty', 'org-ov-a', 'org-ov-b']);
});

test('an organization admin sees only their organization, and nothing of anyone else\'s', async () => {
  for (const who of ['adminA', 'ownerA']) {
    const r = await get('/api/organizations/overview', who);
    assert.equal(r.status, 200);
    assert.deepEqual(orgIds(r.json), ['org-ov-a'], who);
    assert.deepEqual(wsIds(r.json), ['ws-ov-a1', 'ws-ov-a2']);
    assert.equal(r.json.organizations[0].partial, false);
    assert.equal(r.json.platform, false);
    const raw = JSON.stringify(r.json);
    for (const leak of ['org-ov-b', 'Hotel Group', 'ws-ov-b1', 'Malibu', 'd-ov-b1-1', 'SECRET-B', 'org-ov-empty']) {
      assert.ok(!raw.includes(leak), `${who} must not see ${leak}`);
    }
  }
  // And the other owner sees theirs, including the empty one they own.
  assert.deepEqual(orgIds(await overviewOf('ownerB')), ['org-ov-empty', 'org-ov-b']);
});

test('a plain organization member with no workspace, and an outsider, see nothing', async () => {
  for (const who of ['memberA', 'nobody']) {
    const body = await overviewOf(who);
    assert.deepEqual(body.organizations, [], who);
    assert.equal(body.total, 0);
  }
});

test('a workspace-only member sees their own workspace and no sibling, marked partial', async () => {
  const body = await overviewOf('wsonly');
  assert.deepEqual(orgIds(body), ['org-ov-a']);
  const a = body.organizations[0];
  assert.equal(a.partial, true);
  assert.equal(a.your_role, null);
  assert.deepEqual(wsIds(body), ['ws-ov-a1']);
  // Counts are over what they can see, so they do not reveal the sibling's screens either.
  assert.equal(a.workspace_count, 1);
  assert.equal(a.screen_count, 3);
  const raw = JSON.stringify(body);
  for (const leak of ['ws-ov-a2', 'Ventura', 'd-ov-a2-1', 'Weights', 'org-ov-b']) assert.ok(!raw.includes(leak), leak);
  // A search for the sibling's name finds nothing rather than confirming it exists.
  assert.deepEqual((await overviewOf('wsonly', '?q=Ventura')).organizations, []);
});

test('every workspace shown is exactly one canAccessWorkspace() allows, for every caller', async () => {
  const all = db.prepare("SELECT id, organization_id FROM workspaces WHERE id LIKE 'ws-ov-%'").all();
  for (const who of Object.keys(U)) {
    const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(uid(who));
    const expected = all.filter((w) => canAccessWorkspace(db, user, w)).map((w) => w.id).sort();
    const shown = wsIds(await overviewOf(who)).filter((id) => id.startsWith('ws-ov-'));
    assert.deepEqual(shown, expected, who);
  }
});

test('the load-more route answers 404 for a workspace the caller cannot reach, and for none at all', async () => {
  assert.equal((await get('/api/organizations/overview/workspaces/ws-ov-b1/screens', 'adminA')).status, 404);
  assert.equal((await get('/api/organizations/overview/workspaces/ws-ov-a2/screens', 'wsonly')).status, 404);
  assert.equal((await get('/api/organizations/overview/workspaces/ws-nope/screens', 'plat')).status, 404);
  const ok = await get('/api/organizations/overview/workspaces/ws-ov-a1/screens', 'wsonly');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.total, 3);
});

test('signed-out callers and API tokens are refused: a token is bound to one workspace', async () => {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const bare = await fetch(`http://127.0.0.1:${server.address().port}/api/organizations/overview`);
  assert.equal(bare.status, 401);
  const secret = 'st_' + crypto.randomBytes(16).toString('hex');
  db.prepare("INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope) VALUES (?, ?, ?, 'n', ?, 'ws-ov-a1', 'full')")
    .run(crypto.randomUUID(), hashToken(secret), secret.slice(0, 11), uid('ownerA'));
  assert.equal((await get('/api/organizations/overview', null, { token: secret })).status, 401);
});

/* --- online status agrees with the device list ------------------------------------------------- */

test('online and offline counts agree with the Displays page list for every workspace', async () => {
  const body = await overviewOf('plat');
  const shown = body.organizations.flatMap((o) => o.workspaces).filter((w) => w.id.startsWith('ws-ov-'));
  assert.equal(shown.length, 4);
  for (const w of shown) {
    const list = await get('/api/devices', 'plat', { workspaceId: w.id });
    assert.equal(list.status, 200, JSON.stringify(list.json));
    // dashboard.js: statOnline = status === 'online', statOffline = everything else.
    assert.equal(w.screen_count, list.json.length, w.name);
    assert.equal(w.online_count, list.json.filter((d) => d.status === 'online').length, w.name);
    assert.equal(w.offline_count, list.json.filter((d) => d.status !== 'online').length, w.name);
    for (const s of w.screens) assert.equal(s.status, list.json.find((d) => d.id === s.id).status);
  }
});

test('"only offline" lists offline screens and the places that have them, with full counts', async () => {
  const body = await overviewOf('plat', '?offline=1');
  const fx = body.organizations.filter((o) => o.id.startsWith('org-ov-'));
  assert.deepEqual(fx.map((o) => o.id), ['org-ov-a', 'org-ov-b'], 'the empty org has nothing offline');
  const a = fx[0];
  assert.deepEqual(a.workspaces.map((w) => w.id), ['ws-ov-a1'], 'Ventura is all online');
  assert.deepEqual(a.workspaces[0].screens.map((s) => s.id).sort(), ['d-ov-a1-2', 'd-ov-a1-3']);
  assert.equal(a.workspaces[0].matching_count, 2);
  assert.equal(a.screen_count, 5, 'the organization total still counts every screen');
  assert.ok(screenIds(body).every((id) => !['d-ov-a1-1', 'd-ov-a2-1', 'd-ov-b1-1'].includes(id)));
});

/* --- paging, search, screen cap ------------------------------------------------------------------ */

test('organizations come 25 to a page, in name order, with a total', async () => {
  // 30 more organizations, each with one workspace and one screen.
  db.transaction(() => {
    for (let i = 0; i < 30; i++) {
      const n = String(i).padStart(2, '0');
      org(`org-pg-${n}`, `Paged ${n}`, 'ownerB');
      ws(`ws-pg-${n}`, `org-pg-${n}`, `Site ${n}`);
      dev(`d-pg-${n}`, `ws-pg-${n}`, `Screen ${n}`, i % 2 ? 'online' : 'offline');
    }
  })();
  const total = db.prepare('SELECT COUNT(*) AS n FROM organizations').get().n;
  const p1 = await overviewOf('plat');
  assert.equal(p1.per_page, 25);
  assert.equal(p1.organizations.length, 25);
  assert.equal(p1.total, total);
  assert.equal(p1.has_more, true);
  const p2 = await overviewOf('plat', '?page=2');
  assert.equal(p2.organizations.length, total - 25);
  assert.equal(p2.has_more, false);
  const ids = [...orgIds(p1), ...orgIds(p2)];
  assert.equal(new Set(ids).size, total, 'no organization on two pages');
  const names = [...p1.organizations, ...p2.organizations].map((o) => o.name.toLowerCase());
  assert.deepEqual(names, [...names].sort(), 'name order across pages');
  // A page past the end is empty, not an error; garbage is page 1.
  assert.deepEqual((await overviewOf('plat', '?page=99')).organizations, []);
  assert.equal((await overviewOf('plat', '?page=abc')).page, 1);
});

test('search matches an organization name or one of its workspace names, and treats % and _ literally', async () => {
  assert.deepEqual(orgIds(await overviewOf('plat', '?q=hotel')), ['org-ov-b']);
  assert.deepEqual(orgIds(await overviewOf('plat', '?q=camarillo')), ['org-ov-a'], 'by workspace name');
  const paged = await overviewOf('plat', '?q=Paged%201');
  assert.deepEqual(orgIds(paged), ['org-pg-10', 'org-pg-11', 'org-pg-12', 'org-pg-13', 'org-pg-14', 'org-pg-15', 'org-pg-16', 'org-pg-17', 'org-pg-18', 'org-pg-19']);
  assert.equal(paged.total, 10);
  assert.deepEqual((await overviewOf('plat', '?q=%25')).organizations, [], 'a literal % matches no name');
  assert.deepEqual((await overviewOf('plat', '?q=_')).organizations, [], 'a literal _ matches no name');
  // An org admin's search never reaches outside their organization.
  assert.deepEqual((await overviewOf('adminA', '?q=hotel')).organizations, []);
});

test('a workspace carries at most 50 screens by name plus its total; load-more returns the rest in order', async () => {
  ws('ws-ov-big', 'org-ov-a', 'Warehouse');
  db.transaction(() => {
    for (let i = 0; i < 63; i++) dev(`d-big-${String(i).padStart(2, '0')}`, 'ws-ov-big', `Bay ${String(i).padStart(2, '0')}`, i < 40 ? 'online' : 'offline');
  })();
  const body = await overviewOf('adminA');
  const big = body.organizations[0].workspaces.find((w) => w.id === 'ws-ov-big');
  assert.equal(body.screen_cap, overview.SCREEN_CAP);
  assert.equal(big.screens.length, 50);
  assert.equal(big.screen_count, 63);
  assert.equal(big.online_count, 40);
  assert.equal(big.matching_count, 63);
  assert.equal(big.screens[0].name, 'Bay 00'); assert.equal(big.screens[49].name, 'Bay 49');

  const more = await get('/api/organizations/overview/workspaces/ws-ov-big/screens?offset=50', 'adminA');
  assert.equal(more.status, 200);
  assert.equal(more.json.total, 63);
  assert.deepEqual(more.json.screens.map((s) => s.name), Array.from({ length: 13 }, (_, i) => `Bay ${50 + i}`));
  assert.equal(more.json.has_more, false);
  const limited = await get('/api/organizations/overview/workspaces/ws-ov-big/screens?offset=0&limit=5000', 'adminA');
  assert.equal(limited.json.screens.length, 63, 'limit is capped at 200, which is more than 63');
  const offline = await get('/api/organizations/overview/workspaces/ws-ov-big/screens?offline=1&offset=10', 'adminA');
  assert.equal(offline.json.total, 23);
  assert.equal(offline.json.screens.length, 13);
  assert.ok(offline.json.screens.every((s) => !s.online));
});

test('a page costs a fixed number of statements however many organizations, workspaces and screens it holds', async () => {
  const realPrepare = db.prepare.bind(db);
  let n = 0;
  db.prepare = (sql) => { n++; return realPrepare(sql); };
  try {
    n = 0; await overviewOf('plat', '?q=Fitness');           // 1 org, 3 workspaces, 68 screens
    const small = n;
    n = 0; await overviewOf('plat');                         // 25 orgs
    const full = n;
    n = 0; await overviewOf('adminA');                       // a non-staff caller adds the visibility lookup
    const scoped = n;
    assert.equal(full, small, `statements per page must not grow with the page (small ${small}, full ${full})`);
    assert.ok(full <= 12, `a page is a handful of statements (five of its own plus sign-in), got ${full}`);
    assert.ok(scoped <= full + 2, `non-staff: ${scoped}`);
  } finally {
    db.prepare = realPrepare;
  }
});
