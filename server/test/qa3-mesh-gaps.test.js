'use strict';

/*
 * QA pass 3, mesh write gaps.
 *
 *   gaps-1  One hub file pushed to two workspaces here: the second push answered "already held"
 *           with the first workspace's row, so the second workspace never got a row and its
 *           playlist item was refused. Provenance is now keyed per workspace.
 *   gaps-2  A re-push after the hub replaced a file made a second row; the screen kept the old
 *           picture and the allowance leaked. The existing row is now updated in place.
 *   gaps-3  The device-command grant could not reboot, launch or set a time zone: the loopback
 *           token was `write` and those commands need `full`.
 *   gaps-4  The child's own refusal reason is passed back to the hub.
 */

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa3mesh-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');
const config = require('../config');
const { evaluateManifest, commitStagedAsset } = require('../lib/mesh/content-sync');
const { applyWrite } = require('../lib/mesh/node-write');
const { createLocalApply } = require('../lib/mesh/local-apply');
const writeProxy = require('../lib/mesh/write-proxy');
const { MESH_COMMANDS, requireCommandScope } = require('../lib/device-command');
const { apiTokenAuth } = require('../middleware/apiToken');
const { releaseMeshProvenance } = require('../lib/content-files');
const { digestFile } = require('../lib/content-digest');

const id = () => crypto.randomUUID();
let wsA, wsB, plA, plB, userId, contentDir;

before(() => {
  userId = id(); const org = id();
  db.prepare('INSERT INTO users (id,email,name,password_hash) VALUES (?,?,?,?)').run(userId, `m-${userId}@e.com`, 'M', 'x');
  db.prepare(`INSERT INTO organizations (id,name,owner_user_id,created_at,updated_at)
              VALUES (?,?,?,strftime('%s','now'),strftime('%s','now'))`).run(org, 'Org', userId);
  wsA = id(); wsB = id();
  for (const w of [wsA, wsB]) {
    db.prepare(`INSERT INTO workspaces (id,organization_id,name,created_at,updated_at)
                VALUES (?,?,?,strftime('%s','now'),strftime('%s','now'))`).run(w, org, 'ws');
  }
  plA = id(); plB = id();
  db.prepare('INSERT INTO playlists (id,user_id,workspace_id,name) VALUES (?,?,?,?)').run(plA, userId, wsA, 'A');
  db.prepare('INSERT INTO playlists (id,user_id,workspace_id,name) VALUES (?,?,?,?)').run(plB, userId, wsB, 'B');
  contentDir = config.contentDir;
  fs.mkdirSync(contentDir, { recursive: true });
});

const mkEdge = ({ grant = ['content-push'], budget = 1000000 } = {}) => {
  const e = id();
  db.prepare(`INSERT INTO mesh_edges (id, peer_node_id, direction, role_capabilities, grant_categories,
              transport_direction, tls_verify, created_at, write_grant, write_scope, write_bytes_budget, write_bytes_used)
              VALUES (?,?,'up','[]','["health"]','we-dial',1,strftime('%s','now'),?,?,?,0)`)
    .run(e, id(), JSON.stringify(grant), JSON.stringify([wsA, wsB]), budget);
  return db.prepare('SELECT * FROM mesh_edges WHERE id = ?').get(e);
};
const edgeNow = (e) => db.prepare('SELECT * FROM mesh_edges WHERE id = ?').get(e.id);
const stage = (bytes) => { const p = path.join(contentDir, `${id()}.part`); fs.writeFileSync(p, bytes); return p; };
const sniff = () => ({ mime: 'image/png', ext: '.png' });
const entryFor = async (staged, oid) => ({ oid, kind: 'local', sz: fs.statSync(staged).size, mt: 'image/png', fn: 'red.png', dg: await digestFile(staged) });
const req = (o = {}) => ({ opId: id(), method: 'POST', body: {}, sentAt: Date.now(), notAfter: Date.now() + 120000, ...o });

/* ------------------------------------------------------------------------------------ gaps-1 */

test('gaps-1: the same hub file pushed to a second workspace gets its own row there', async () => {
  const edge = mkEdge();
  const oid = 'hub-red';
  const s1 = stage('red bytes for both');
  const entry = await entryFor(s1, oid);
  const a = await commitStagedAsset(db, edge, entry, s1, { contentDir, sniff, workspaceId: wsA, userId });
  assert.equal(a.ok, true, a.reason);

  const forB = evaluateManifest(db, edgeNow(edge), { content: [entry] }, { contentDir, workspaceId: wsB });
  assert.equal(forB.have.length, 0, 'a row in workspace A is not "already held" for workspace B');
  assert.equal(forB.need.length, 1);

  const s2 = stage('red bytes for both');
  const b = await commitStagedAsset(db, edgeNow(edge), entry, s2, { contentDir, sniff, workspaceId: wsB, userId });
  assert.equal(b.ok, true, b.reason);
  assert.notEqual(b.localId, a.localId);
  assert.equal(db.prepare('SELECT workspace_id FROM content WHERE id = ?').get(b.localId).workspace_id, wsB);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mesh_content_provenance WHERE origin_content_id = ?').get(oid).n, 2);

  // The hub's id resolves to the copy in the playlist's own workspace.
  const seen = [];
  const apply = async (call) => { seen.push(call); return { ok: true }; };
  const rB = await applyWrite(db, edgeNow(edge), req({ path: `/api/playlists/${plB}/items`, body: { content_id: oid } }), { apply });
  assert.equal(rB.ok, true, rB.reason);
  assert.equal(seen[0].body.content_id, b.localId, 'workspace B gets B\'s row, not A\'s');
  const rA = await applyWrite(db, edgeNow(edge), req({ path: `/api/playlists/${plA}/items`, body: { content_id: oid } }), { apply });
  assert.equal(rA.ok, true, rA.reason);
  assert.equal(seen[1].body.content_id, a.localId);
});

/* ------------------------------------------------------------------------------------ gaps-2 */

test('gaps-2: a re-push after the hub replaced the file updates the same row and the allowance', async () => {
  const edge = mkEdge({ budget: 1000 });
  const oid = 'hub-logo';
  const s1 = stage(Buffer.alloc(168, 1));
  const e1 = await entryFor(s1, oid);
  const first = await commitStagedAsset(db, edge, e1, s1, { contentDir, sniff, workspaceId: wsA, userId });
  assert.equal(first.ok, true, first.reason);
  assert.equal(edgeNow(edge).write_bytes_used, 168);
  const before = db.prepare('SELECT * FROM content WHERE id = ?').get(first.localId);
  db.prepare('UPDATE content SET updated_at = updated_at - 10 WHERE id = ?').run(first.localId);

  // The hub replaced it: same origin id, different (smaller) bytes.
  const s2 = stage(Buffer.alloc(153, 2));
  const e2 = await entryFor(s2, oid);
  const ev = evaluateManifest(db, edgeNow(edge), { content: [e2] }, { contentDir, workspaceId: wsA });
  assert.equal(ev.need.length, 1);
  assert.equal(ev.need[0].why, 'digest-mismatch');
  assert.equal(ev.bytesNeeded, 0, 'a smaller replacement needs no extra allowance');

  const second = await commitStagedAsset(db, edgeNow(edge), e2, s2, { contentDir, sniff, workspaceId: wsA, userId });
  assert.equal(second.ok, true, second.reason);
  assert.equal(second.localId, first.localId, 'the same row, so playlist items follow');
  assert.equal(second.reusedRow, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM content WHERE workspace_id = ? AND filename = 'red.png' AND id = ?").get(wsA, first.localId).n, 1);
  const row = db.prepare('SELECT * FROM content WHERE id = ?').get(first.localId);
  assert.equal(row.file_size, 153);
  assert.notEqual(row.filepath, before.filepath);
  assert.ok(row.updated_at > before.updated_at - 10, 'the rev moved, so players refetch');
  assert.equal(fs.existsSync(path.join(contentDir, before.filepath)), false, 'the old bytes are gone');
  assert.equal(edgeNow(edge).write_bytes_used, 153, 'only the current size is charged');
  assert.equal(db.prepare('SELECT bytes FROM mesh_content_provenance WHERE local_content_id = ?').get(first.localId).bytes, 153);

  releaseMeshProvenance(first.localId);
  assert.equal(edgeNow(edge).write_bytes_used, 0, 'deleting it refunds all of it');
});

/* ------------------------------------------------------------------------------------ gaps-3 */

let server, origin;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', apiTokenAuth);
  app.post('/api/devices/:id/command', requireCommandScope, (q, r) => r.json({ ok: true, type: q.body.type, scope: q.tokenScope }));
  app.post('/api/playlists/:id/items', (q, r) => r.json({ ok: true, scope: q.tokenScope }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

test('gaps-3: every MESH_COMMANDS command passes the command scope gate under the device-command grant', async () => {
  const apply = createLocalApply(db, { port: 1 }, { apiOrigin: origin });
  const p = '/api/devices/dev-1/command';
  const rule = writeProxy.matchPath(p, 'POST');
  assert.equal(rule.grant, 'device-command');
  for (const type of MESH_COMMANDS) {
    const r = await apply({ path: p, method: 'POST', body: { type }, workspaceId: wsA, edge: { id: 'e', peer_node_id: 'hub' }, rule });
    assert.equal(r.status, 200, `${type} must be accepted`);
    assert.equal(r.result.type, type);
  }
  const live = db.prepare("SELECT COUNT(*) AS n FROM api_tokens WHERE prefix LIKE 'st_mesh_%' AND revoked_at IS NULL").get().n;
  assert.equal(live, 0, 'every full-scope token was revoked after its one request');
});

test('gaps-3: a command outside MESH_COMMANDS, or a write under another grant, still gets a write token', async () => {
  const apply = createLocalApply(db, { port: 1 }, { apiOrigin: origin });
  const p = '/api/devices/dev-1/command';
  const rule = writeProxy.matchPath(p, 'POST');
  for (const type of ['shell', 'install_apk', 'set_server_url', 'update', 'http_request']) {
    await assert.rejects(
      () => apply({ path: p, method: 'POST', body: { type }, workspaceId: wsA, edge: { id: 'e', peer_node_id: 'hub' }, rule }),
      /insufficient \(need 'full'\)/, `${type} must not ride the mesh grant`);
  }
  const contentRule = writeProxy.matchPath(`/api/playlists/${plA}/items`, 'POST');
  const r = await apply({ path: `/api/playlists/${plA}/items`, method: 'POST', body: { type: 'reboot' }, workspaceId: wsA, edge: { id: 'e', peer_node_id: 'hub' }, rule: contentRule });
  assert.equal(r.result.scope, 'write', 'a content-push write never gets a full token, whatever its body says');
});

/* ------------------------------------------------------------------------------------ gaps-4 */

test("gaps-4: the child's own refusal reason reaches the hub, on the first answer and on a replay", async () => {
  const edge = mkEdge();
  const apply = async () => { throw Object.assign(new Error('Content not found'), { status: 404 }); };
  const opId = id();
  const r = await applyWrite(db, edge, req({ opId, path: `/api/playlists/${plA}/items`, body: {} }), { apply });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'Content not found');
  const again = await applyWrite(db, edge, req({ opId, path: `/api/playlists/${plA}/items`, body: {} }), { apply });
  assert.equal(again.replayed, true);
  assert.match(again.reason, /already refused: Content not found/);
});

/* ------------------------------------------------------------------------------------ migration */

test('gaps-1 migration: an old two-column provenance table is rebuilt with every row kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-qa3mig-'));
  const env = { ...process.env, DATA_DIR: dir, SELF_HOSTED: 'true', NODE_ENV: 'test' };
  const cwd = path.join(__dirname, '..');
  const run = (code) => spawnSync(process.execPath, ['-e', code], { cwd, env, encoding: 'utf8', timeout: 60000 });
  // 1. A current database, then put the table back in its old shape with two rows.
  const setup = run(`
    const { db } = require('./db/database');
    db.exec("INSERT INTO users (id,email,name) VALUES ('u','u@e','u')");
    db.exec("INSERT INTO organizations (id,name,owner_user_id) VALUES ('o','o','u')");
    db.exec("INSERT INTO workspaces (id,organization_id,name) VALUES ('w1','o','w')");
    db.exec("INSERT INTO content (id,user_id,workspace_id,filename,filepath,mime_type,file_size) VALUES ('c1','u','w1','a','a.png','image/png',5)");
    db.exec('DROP TABLE mesh_content_provenance');
    db.exec(\`CREATE TABLE mesh_content_provenance (origin_node_id TEXT NOT NULL, origin_content_id TEXT NOT NULL,
      local_content_id TEXT NOT NULL, edge_id TEXT, bytes INTEGER NOT NULL DEFAULT 0, first_seen_at INTEGER NOT NULL,
      relayable INTEGER NOT NULL DEFAULT 0, last_seen_at INTEGER NOT NULL, PRIMARY KEY (origin_node_id, origin_content_id))\`);
    db.exec("INSERT INTO mesh_content_provenance VALUES ('hub','o1','c1','e1',5,1,1,2)");
    db.exec("INSERT INTO mesh_content_provenance VALUES ('hub','o2','gone','e1',7,1,0,2)");
  `);
  assert.equal(setup.status, 0, setup.stderr);
  // 2. Boot again: the rebuild runs.
  const check = run(`
    const { db } = require('./db/database');
    const cols = db.prepare('PRAGMA table_info(mesh_content_provenance)').all();
    const pk = cols.filter((c) => c.pk).map((c) => c.name);
    const rows = db.prepare('SELECT * FROM mesh_content_provenance ORDER BY origin_content_id').all();
    const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='mesh_content_provenance'").all().map((r) => r.name);
    process.stdout.write(JSON.stringify({ pk, rows, idx }));
  `);
  assert.equal(check.status, 0, check.stderr);
  const out = JSON.parse(check.stdout.trim().split('\n').pop());
  assert.deepEqual(out.pk.sort(), ['origin_content_id', 'origin_node_id', 'workspace_id']);
  assert.equal(out.rows.length, 2);
  assert.equal(out.rows[0].workspace_id, 'w1', 'a row takes its local content row\'s workspace');
  assert.equal(out.rows[0].relayable, 1);
  assert.equal(out.rows[0].bytes, 5);
  assert.equal(out.rows[1].workspace_id, '', 'a row whose content is gone is kept, with no workspace');
  assert.ok(out.idx.includes('idx_mesh_prov_local') && out.idx.includes('idx_mesh_prov_edge'));
  fs.rmSync(dir, { recursive: true, force: true });
});
