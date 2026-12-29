'use strict';
/*
 * #1192 scoped roles, checks that need the server's own modules in this process (docs/scoped-roles.md):
 *
 *   - the file replace race: a tag edit made while the new bytes are being measured is judged together
 *     with the new type (lib/content-replace.js judges again after its last await). Deterministic: the
 *     measuring step (content-ingest deriveMediaMetadata) waits on a promise the test releases after
 *     the edit;
 *   - a Canva sync of a link made before its owner was limited is judged for that owner (scopeUser);
 *   - deleting a batch of content costs a fixed number of statements however many items it holds
 *     (lib/resource-scope.js contentUsedOutside), not one scan of every playlist per item.
 */
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-scope-inproc-'));
process.env.DATA_DIR = TMP;
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-scope-inproc-' + crypto.randomBytes(8).toString('hex');
process.env.ST_SKIP_DEP_PREFLIGHT = '1';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const config = require('../config');

// The measuring step waits on `gate` when one is set; `entered` resolves once it is waiting.
const ingest = require('../lib/content-ingest');
const realDerive = ingest.deriveMediaMetadata;
let gate = null;
let entered = null;
ingest.deriveMediaMetadata = async (...args) => {
  if (gate) { entered.resolve(); await gate.promise; }
  return realDerive(...args);
};
// Required AFTER the stub: content-replace takes deriveMediaMetadata when it loads.
const { replaceContentBytes } = require('../lib/content-replace');
const rscope = require('../lib/resource-scope');

after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* */ } });

const uid = () => crypto.randomUUID();
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const ownerId = uid(), editorId = uid(), orgId = uid(), ws = uid(), lobby = uid(), cafe = uid(), groupId = uid(), granted = uid();
db.prepare("INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, 'Owner', 'x', 'user')").run(ownerId, `o-${ownerId.slice(0, 6)}@x.local`);
db.prepare("INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, 'Editor', 'x', 'user')").run(editorId, `e-${editorId.slice(0, 6)}@x.local`);
db.prepare("INSERT INTO organizations (id, name, owner_user_id, plan_id) VALUES (?, 'Acme', ?, 'free')").run(orgId, ownerId);
db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, 'Main')").run(ws, orgId);
db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(orgId, ownerId);
db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(ws, ownerId);
db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(ws, editorId);
for (const [id, name] of [[lobby, 'Lobby'], [cafe, 'Cafe']]) db.prepare('INSERT INTO content_folders (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(id, ownerId, ws, name);
db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, 'Lobby loop')").run(granted, ownerId, ws);
db.prepare("INSERT INTO member_groups (id, workspace_id, name, scope_mode) VALUES (?, ?, 'Info desk', 'limited')").run(groupId, ws);
db.prepare('INSERT INTO member_group_members (group_id, user_id) VALUES (?, ?)').run(groupId, editorId);
db.prepare("INSERT INTO member_group_scopes (group_id, kind, resource_id) VALUES (?, 'content_folder', ?)").run(groupId, lobby);
db.prepare("INSERT INTO member_group_scopes (group_id, kind, resource_id) VALUES (?, 'playlist', ?)").run(groupId, granted);

function smartPlaylist(rules) {
  const id = uid();
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name, smart_rules) VALUES (?, ?, ?, ?, ?)')
    .run(id, ownerId, ws, 'SECRET smart', JSON.stringify({ match: 'all', rules }));
  return id;
}
function imageRow(name) {
  const id = uid();
  db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, folder_id, tags)
              VALUES (?, ?, ?, ?, '', 'image/jpeg', ?, '[]')`).run(id, ownerId, ws, name, lobby);
  return db.prepare('SELECT * FROM content WHERE id = ?').get(id);
}
function stagedVideo() {
  fs.mkdirSync(config.contentDir, { recursive: true });
  const name = uid() + '.upload';
  const abs = path.join(config.contentDir, name);
  fs.copyFileSync(path.join(__dirname, 'fixtures/media/clip-3s.webm'), abs);
  return { path: abs, originalname: 'clip.webm', size: fs.statSync(abs).size, mimetype: 'video/webm' };
}
const editorReq = () => ({ user: { id: editorId, role: 'user' } });

test('scope: the editor is limited in the workspace (fixture sanity)', () => {
  const scope = rscope.scopeForUser(db, editorId, 'user', ws);
  assert.ok(scope && scope.folders.has(lobby) && scope.playlists.has(granted));
});

test('replace race: a tag edit made while the bytes are measured is judged with the new type', async () => {
  const sp = smartPlaylist([{ field: 'tag', op: 'has', value: 'race' }, { field: 'type', op: 'is', value: 'video' }]);
  const item = imageRow('race.jpg');
  gate = deferred(); entered = deferred();
  const running = replaceContentBytes({ content: item, file: stagedVideo(), actor: { userId: editorId, kind: 'user' }, writer: editorReq() });
  await entered.promise;
  // The concurrent PUT {tags} passed its own check against the OLD type (an image).
  db.prepare('UPDATE content SET tags = ? WHERE id = ?').run('["race"]', item.id);
  gate.resolve();
  const r = await running;
  gate = null;
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.code, 'scope_smart_playlist');
  assert.equal(db.prepare('SELECT mime_type FROM content WHERE id = ?').get(item.id).mime_type, 'image/jpeg', 'the row was not changed');
  db.prepare('DELETE FROM playlists WHERE id = ?').run(sp);
});

test('replace control: with no smart playlist affected the same replace goes through', async () => {
  const sp = smartPlaylist([{ field: 'tag', op: 'has', value: 'race' }, { field: 'type', op: 'is', value: 'video' }]);
  const item = imageRow('calm.jpg');
  const r = await replaceContentBytes({ content: item, file: stagedVideo(), actor: { userId: editorId, kind: 'user' }, writer: editorReq() });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(db.prepare('SELECT mime_type FROM content WHERE id = ?').get(item.id).mime_type, /^video\//);
  db.prepare('DELETE FROM playlists WHERE id = ?').run(sp);
});

test('Canva: a sync that runs for a limited owner is judged for them (scopeUser)', async () => {
  const sp = smartPlaylist([{ field: 'type', op: 'is', value: 'image' }]);
  const item = imageRow('canva.jpg');
  const owner = { id: editorId, role: 'user' };
  const writer = require('../lib/corporate/actor').fromUser(owner);   // what lib/canva.js passes
  const r = await replaceContentBytes({ content: item, file: stagedVideo(), actor: { userId: editorId, kind: 'import', label: 'Canva sync' }, writer, scopeUser: owner });
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(db.prepare('SELECT mime_type FROM content WHERE id = ?').get(item.id).mime_type, 'image/jpeg');
  // lib/canva.js hands the link's owner over as scopeUser.
  assert.match(fs.readFileSync(path.join(__dirname, '../lib/canva.js'), 'utf8'), /await replaceContentBytes\(\{.*reqOrIo, scopeUser: owner \}\)/);
  db.prepare('DELETE FROM playlists WHERE id = ?').run(sp);
});

test('delete: a batch is judged in a fixed number of statements, however many items and playlists', () => {
  // 300 playlists outside the scope with ~27 KB published versions, 500 items in the editor's folder.
  const filler = () => JSON.stringify(Array.from({ length: 300 }, () => ({ content_id: uid(), duration_sec: 10, zone_id: null, sort_order: 1 })));
  const ins = db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name, published_snapshot) VALUES (?, ?, ?, ?, ?)');
  db.transaction(() => { for (let i = 0; i < 300; i++) ins.run(uid(), ownerId, ws, `P${i}`, filler()); })();
  const rows = [];
  const insC = db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, folder_id, tags)
                           VALUES (?, ?, ?, ?, '', 'text/plain', ?, '[]')`);
  db.transaction(() => { for (let i = 0; i < 500; i++) { const id = uid(); insC.run(id, ownerId, ws, `n${i}.txt`, lobby); rows.push({ id, workspace_id: ws, folder_id: lobby, filename: `n${i}.txt`, mime_type: 'text/plain', tags: '[]' }); } })();
  smartPlaylist([{ field: 'type', op: 'is', value: 'image' }]);
  const scope = rscope.scopeForUser(db, editorId, 'user', ws);

  const realPrepare = db.prepare.bind(db);
  let n = 0;
  db.prepare = (sql) => { n++; return realPrepare(sql); };
  let small, big, ms;
  try {
    n = 0; assert.equal(rscope.contentUsedOutside(db, scope, rows.slice(0, 5)), false); small = n;
    const t0 = Date.now();
    n = 0; assert.equal(rscope.contentUsedOutside(db, scope, rows), false); big = n;
    ms = Date.now() - t0;
  } finally {
    db.prepare = realPrepare;
  }
  assert.equal(big, small, `statements must not grow with the batch (5 items: ${small}, 500 items: ${big})`);
  assert.ok(big <= 10, `a handful of statements, got ${big}`);
  assert.ok(ms < 5000, `500 items against 300 large playlists took ${ms} ms`);
  // And it still finds a use: one of the items in one of those published versions.
  const one = rows[250];
  db.prepare('UPDATE playlists SET published_snapshot = ? WHERE id = (SELECT id FROM playlists WHERE name = ?)').run(JSON.stringify([{ content_id: one.id }]), 'P150');
  assert.equal(rscope.contentUsedOutside(db, scope, rows), true);
  // An item of a granted playlist only is not a use outside the scope.
  db.prepare('INSERT INTO playlist_items (playlist_id, content_id, sort_order) VALUES (?, ?, 1)').run(granted, rows[0].id);
  assert.equal(rscope.contentUsedOutside(db, scope, [rows[0]]), false);
});
