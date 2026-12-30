'use strict';

/*
 * Whose objects a caller may browse and import (lib/storage/object-scope.js).
 *
 * One bucket can hold several organizations' media: the instance profile is used by every
 * organization without storage of its own. Being allowed to USE a profile is not owning what is in
 * it, so listing and importing are both held to the namespace the caller's own organization and
 * workspace write to (st/<org>/<workspace>/), worked out from the session, never from the request.
 *
 * A key outside it answers exactly like a key that does not exist, and nothing is asked of the
 * bucket: no head, no read, no copy, no library row, no thumbnail job.
 */
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-objscope-' + crypto.randomBytes(4).toString('hex'));
delete process.env.SELF_HOSTED;
delete process.env.STORAGE_PROVIDER;
process.env.NODE_ENV = 'test';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { db } = require('../db/database');
const storage = require('../lib/storage');
const { installMemoryBackends } = require('./helpers/storage-memory');

const id = () => crypto.randomUUID();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const userId = id(), orgA = id(), orgB = id(), wsA1 = id(), wsA2 = id(), wsB = id();
const goneOrg = id(), goneWs = id();                    // deleted: their media can outlive them
const CALLERS = {
  orgAdminA: { organizationId: orgA, workspaceId: wsA1, orgRole: 'org_admin' },
  orgAdminB: { organizationId: orgB, workspaceId: wsB, orgRole: 'org_admin' },
  wsAdminA1: { organizationId: orgA, workspaceId: wsA1, orgRole: null, workspaceRole: 'workspace_admin' },
  wsAdminA2: { organizationId: orgA, workspaceId: wsA2, orgRole: null, workspaceRole: 'workspace_admin' },
  editorA1: { organizationId: orgA, workspaceId: wsA1, orgRole: null, workspaceRole: 'workspace_editor' },
  viewerA1: { organizationId: orgA, workspaceId: wsA1, orgRole: null, workspaceRole: 'workspace_viewer' },
  platform: { organizationId: orgA, workspaceId: wsA1, orgRole: null, isPlatformAdmin: true, isPlatformStaff: true },
};
const K = {
  a1: `st/${orgA}/${wsA1}/${sha('a1')}.png`, a1b: `st/${orgA}/${wsA1}/${sha('a1b')}.png`, a1c: `st/${orgA}/${wsA1}/${sha('a1c')}.png`,
  a2: `st/${orgA}/${wsA2}/${sha('a2')}.png`,
  b: `st/${orgB}/${wsB}/${sha('b')}.png`,
  legacyOrg: `st/_/_/${sha('legacy')}.png`,           // written with no organization: nobody can be shown to own it
  operator: 'brand/operator.png',                     // the operator's own file, next to st/
  goneOrg: `st/${goneOrg}/${id()}/${sha('gone org')}.png`,
  goneWs: `st/${orgA}/${goneWs}/${sha('gone ws')}.png`,
  noWs: `st/${orgA}/loose.png`,                       // in the organization's folder, in no workspace's
  noOrg: 'st/loose.png',
  deepB: `old/st/${orgB}/${wsB}/${sha('deep b')}.png`,       // another profile's namespace, seen from above its prefix
  deepA2: `old/st/${orgA}/${wsA2}/${sha('deep a2')}.png`,
  lookalike: 'photos/st/2024/party.png',              // an ordinary folder that happens to be called st
};
const ABSENT = `st/${orgA}/${wsA1}/${sha('absent')}.png`;
let server, base, reg, INSTANCE, SHARED, OWN_WS;

before(async () => {
  db.prepare('INSERT INTO users (id,email,name,password_hash) VALUES (?,?,?,?)').run(userId, `o-${userId}@e.test`, 'O', 'x');
  for (const o of [orgA, orgB]) db.prepare(`INSERT INTO organizations (id,name,owner_user_id,storage_workspace_choice) VALUES (?,?,?,1)`).run(o, 'Org', userId);
  for (const [w, o] of [[wsA1, orgA], [wsA2, orgA], [wsB, orgB]]) db.prepare('INSERT INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(w, o, 'W');
  const add = db.prepare(`INSERT INTO storage_profiles (id, org_id, workspace_id, name, provider, bucket, mode, manage_scope) VALUES (?, ?, ?, ?, 's3', 'media', 'rw', 'st')`);
  INSTANCE = storage.newId(); SHARED = storage.newId(); OWN_WS = storage.newId();
  add.run(INSTANCE, null, null, 'instance'); add.run(SHARED, orgA, null, 'org shared'); add.run(OWN_WS, orgA, wsA1, 'workspace own');
  reg = installMemoryBackends(storage);
  for (const p of [INSTANCE, SHARED, OWN_WS]) {
    storage.backendFor(storage.getProfile(p));
    for (const k of Object.values(K)) reg.get(p).objects.set(k, { body: PNG, contentType: 'image/png' });
  }
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { Object.assign(req, { user: { id: userId } }, CALLERS[req.headers['x-who']] || {}); next(); });
  app.use('/api/storage-profiles', require('../routes/storage-profiles'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/api/storage-profiles`;
});
after(() => { storage._setBackendFactory(null); server.close(); });
beforeEach(() => { for (const m of reg.values()) m.calls.length = 0; });

async function call(who, method, p, body) {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', 'x-who': who }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text();
  return { status: r.status, text, body: JSON.parse(text) };
}
const list = (who, profile, q = {}) => call(who, 'GET', `/${profile}/objects?${new URLSearchParams(q)}`);
const imp = (who, profile, keys, mode = 'reference') => call(who, 'POST', `/${profile}/import`, { keys, mode });
const contentCount = () => db.prepare('SELECT (SELECT COUNT(*) FROM content) + (SELECT COUNT(*) FROM content_locations) AS n').get().n;
// The background thumbnail jobs, however long they take. The pause is for anything else a request might have started.
const settle = async () => { await new Promise((r) => setTimeout(r, 150)); await require('../lib/storage/attach').idle(); };

/** Every key and folder a caller can reach by opening folders and following pages. */
async function walk(who, profile) {
  const seen = new Set(), todo = [''], done = new Set();
  while (todo.length) {
    const prefix = todo.pop();
    if (done.has(prefix)) continue;
    done.add(prefix);
    let cursor = null;
    do {
      const r = await list(who, profile, { prefix, ...(cursor ? { cursor } : {}) });
      assert.equal(r.status, 200, r.text);
      for (const o of r.body.objects) seen.add(o.key);
      for (const f of r.body.folders) { seen.add(f); todo.push(f); }
      cursor = r.body.cursor;
    } while (cursor);
  }
  return [...seen].sort();
}
const files = (keys) => keys.filter((k) => !k.endsWith('/'));

test('instance storage: an organization admin browses their own organization\'s objects and nothing else', async () => {
  assert.deepEqual(files(await walk('orgAdminA', INSTANCE)), [K.a1, K.a1b, K.a1c, K.a2, K.goneWs, K.noWs].sort());
  assert.deepEqual(files(await walk('orgAdminB', INSTANCE)), [K.b]);
  const seen = (await walk('orgAdminA', INSTANCE)).join('\n');
  for (const secret of [orgB, wsB, 'brand', 'st/_']) assert.ok(!seen.includes(secret), `the listing names ${secret}`);
});

test('instance storage: a workspace admin browses their own workspace only', async () => {
  assert.deepEqual(files(await walk('wsAdminA1', INSTANCE)), [K.a1, K.a1b, K.a1c].sort());
});

// Before the imports below: their background thumbnail jobs store files too.
test('the number of files stored on instance storage is the caller\'s own, not everybody\'s', async () => {
  const cid = id();
  db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type) VALUES (?,?,?,?,?,?)`).run(cid, userId, wsB, 'x', 'x.png', 'image/png');
  const add = (n) => db.prepare(`INSERT INTO content_locations (content_id, kind, storage_profile_id, object_key) VALUES (?, 'asset', ?, ?)`).run(cid, INSTANCE, n);
  const count = async (who) => (await call(who, 'GET', '/')).body.profiles.find((p) => p.id === INSTANCE).in_use;
  const before = { a: await count('orgAdminA'), b: await count('orgAdminB'), p: await count('platform') };
  add(K.b);
  assert.equal(await count('orgAdminA'), before.a);
  assert.equal(await count('orgAdminB'), before.b + 1);
  assert.equal(await count('platform'), before.p + 1);
});

test('instance storage: asking for another tenant\'s folder answers like an empty one, and the bucket is not asked', async () => {
  const nowhere = await list('orgAdminA', INSTANCE, { prefix: `st/${id()}/` });
  for (const prefix of [`st/${orgB}/`, `st/${orgB}/${wsB}/`, 'brand/', 'st/_/']) {
    reg.get(INSTANCE).calls.length = 0;
    const r = await list('orgAdminA', INSTANCE, { prefix });
    assert.equal(r.status, nowhere.status);
    assert.deepEqual({ ...r.body, prefix: null }, { ...nowhere.body, prefix: null }, `${prefix} is told apart from a folder that does not exist`);
    assert.equal(reg.get(INSTANCE).calls.length, 0, `${prefix} reached the bucket`);
  }
});

test('organization, bucket and workspace ids in the request change nothing', async () => {
  const q = { prefix: `st/${orgB}/`, org_id: orgB, organization_id: orgB, workspace_id: wsB, bucket: 'other' };
  assert.deepEqual((await list('orgAdminA', INSTANCE, q)).body.objects, []);
  const before = contentCount();
  const r = await call('orgAdminA', 'POST', `/${INSTANCE}/import`, { keys: [K.b], mode: 'reference', org_id: orgB, workspace_id: wsB, workspaceId: wsB });
  assert.equal(r.body.imported.length, 0);
  assert.equal(contentCount(), before);
});

test('a page token works for the folder and the caller it was given to, and names no key', async () => {
  const prefix = `st/${orgA}/${wsA1}/`;
  const first = await list('orgAdminA', INSTANCE, { prefix, limit: 1 });
  assert.equal(first.body.objects.length, 1);
  assert.ok(first.body.cursor, 'there is a next page');
  assert.ok(!first.body.cursor.includes('st/'), 'the token does not spell out a key');
  const second = await list('orgAdminA', INSTANCE, { prefix, limit: 1, cursor: first.body.cursor });
  assert.equal(second.status, 200, second.text);
  assert.notEqual(second.body.objects[0].key, first.body.objects[0].key);
  // The same token for another folder, by another tenant, on another profile, or made up.
  const cases = [
    ['orgAdminA', INSTANCE, `st/${orgA}/${wsA2}/`, first.body.cursor],
    ['orgAdminB', INSTANCE, `st/${orgB}/${wsB}/`, first.body.cursor],
    ['orgAdminA', SHARED, prefix, first.body.cursor],
    ['orgAdminA', INSTANCE, prefix, K.b],
  ];
  for (const [who, profile, p, cursor] of cases) {
    reg.get(profile).calls.length = 0;
    const r = await list(who, profile, { prefix: p, cursor });
    assert.equal(r.status, 400, `${who} ${p}: ${r.text}`);
    assert.equal(reg.get(profile).ops('list').length, 0, 'a refused token still reached the bucket');
  }
});

for (const mode of ['reference', 'copy']) {
  test(`import by ${mode}: a key outside the caller's namespace is refused like a missing one, with no side effect`, async () => {
    const missing = await imp('orgAdminA', INSTANCE, [ABSENT], mode);
    await settle();
    for (const [who, key] of [['orgAdminA', K.b], ['orgAdminB', K.a1], ['wsAdminA1', K.a2], ['orgAdminA', K.operator], ['orgAdminA', K.legacyOrg]]) {
      reg.get(INSTANCE).calls.length = 0;
      const before = contentCount();
      const r = await imp(who, INSTANCE, [key], mode);
      await settle();
      assert.equal(r.status, missing.status, `${who} ${key}: ${r.text}`);
      assert.deepEqual(r.body.imported, []);
      assert.equal(r.body.errors[0].error, missing.body.errors[0].error, 'the refusal says more than "does not exist"');
      assert.equal(reg.get(INSTANCE).calls.length, 0, `${who} ${key}: the object was touched`);
      assert.equal(contentCount(), before, `${who} ${key}: a library row was made`);
    }
  });

  test(`import by ${mode}: the caller's own media still imports, and a mixed request takes only that`, async () => {
    const r = await imp('orgAdminA', INSTANCE, [K.a1, K.b], mode);
    assert.equal(r.status, 201, r.text);
    assert.equal(r.body.imported.length, 1);
    assert.equal(r.body.imported[0].workspace_id, wsA1);
    assert.deepEqual(r.body.errors.map((e) => e.key), [K.b]);
    await settle();
    assert.ok(!reg.get(INSTANCE).calls.some((c) => c.key === K.b), 'the other tenant\'s object was touched');
  });
}

test('an editor and a viewer reach none of it', async () => {
  for (const who of ['editorA1', 'viewerA1']) {
    assert.equal((await list(who, INSTANCE)).status, 403);
    assert.equal((await imp(who, INSTANCE, [K.a1])).status, 403);
  }
  assert.equal(reg.get(INSTANCE).calls.length, 0);
});

test('a platform admin, who runs the bucket, still sees and imports all of it', async () => {
  const seen = files(await walk('platform', INSTANCE));
  for (const k of Object.values(K)) assert.ok(seen.includes(k), k);
  assert.equal((await imp('platform', INSTANCE, [K.operator])).status, 201);
});

/*
 * The whole policy, for every kind of profile: what each caller may list, and that both imports agree
 * with the list. The kind of profile changes what happens to ORDINARY files, never to managed media.
 */
const ORDINARY = ['operator', 'lookalike'];
const ORG_A = ['a1', 'a1b', 'a1c', 'a2', 'goneWs', 'noWs'], WS_A1 = ['a1', 'a1b', 'a1c'];
const MATRIX = [
  // caller, what of the managed media, on the instance / the organization's / the workspace's profile
  ['orgAdminA', { INSTANCE: ORG_A, SHARED: [...ORG_A, 'deepA2', ...ORDINARY], OWN_WS: [...ORG_A, 'deepA2', ...ORDINARY] }],
  ['wsAdminA1', { INSTANCE: WS_A1, SHARED: [...WS_A1, ...ORDINARY], OWN_WS: [...WS_A1, ...ORDINARY] }],
  ['platform', { INSTANCE: Object.keys(K), SHARED: Object.keys(K), OWN_WS: Object.keys(K) }],
];
const contentFiles = () => { try { return require('node:fs').readdirSync(require('../config').contentDir).length; } catch { return 0; } };

for (const [who, allowed] of MATRIX) {
  for (const kind of ['INSTANCE', 'SHARED', 'OWN_WS']) {
    test(`policy: ${who} on ${kind}: the list, import by reference and import by copy agree`, async () => {
      const profile = { INSTANCE, SHARED, OWN_WS }[kind];
      assert.deepEqual(files(await walk(who, profile)).filter((k) => Object.values(K).includes(k)), allowed[kind].map((n) => K[n]).sort());
      for (const mode of ['reference', 'copy']) {
        const no = Object.keys(K).filter((n) => !allowed[kind].includes(n));
        await settle();                                  // jobs of allowed imports before
        reg.get(profile).calls.length = 0;
        const rows = contentCount(), disk = contentFiles();
        if (no.length) {
          const r = await imp(who, profile, no.map((n) => K[n]), mode);
          assert.equal(r.status, 400, r.text);
          assert.equal(r.body.imported.length, 0);
          assert.deepEqual(r.body.errors, no.map((n) => ({ key: K[n], error: 'The object does not exist.' })));
          await settle();
        }
        assert.equal(reg.get(profile).calls.length, 0, `${mode}: the bucket was asked`);
        assert.deepEqual([contentCount(), contentFiles()], [rows, disk], `${mode}: something was written`);
        const yes = await imp(who, profile, allowed[kind].map((n) => K[n]), mode);
        assert.equal(yes.status, 201, yes.text);
        assert.deepEqual(yes.body.errors, []);
        assert.ok(yes.body.imported.every((row) => row.workspace_id === wsA1), 'into the caller\'s own workspace');
      }
      await settle();
    });
  }
}

test('another workspace, another organization, an editor and a viewer cannot use a workspace\'s own profile at all', async () => {
  for (const who of ['wsAdminA2', 'orgAdminB', 'editorA1', 'viewerA1']) {
    reg.get(OWN_WS).calls.length = 0;
    const rows = contentCount();
    assert.ok([403, 404].includes((await list(who, OWN_WS)).status), who);
    for (const mode of ['reference', 'copy']) assert.ok([403, 404].includes((await imp(who, OWN_WS, [K.operator], mode)).status), `${who} ${mode}`);
    assert.equal(reg.get(OWN_WS).calls.length, 0);
    assert.equal(contentCount(), rows);
  }
});

test('an item imported before the rule keeps its reference, and nothing in the bucket is moved or deleted', async () => {
  const cid = id();
  db.prepare('INSERT INTO content (id,user_id,workspace_id,filename,filepath,mime_type,storage_profile_id,object_key) VALUES (?,?,?,?,?,?,?,?)').run(cid, userId, wsA1, 'old', `ref-${cid}.png`, 'image/png', OWN_WS, K.a2);
  await walk('wsAdminA1', OWN_WS);
  await imp('wsAdminA1', OWN_WS, [K.a2]);
  assert.deepEqual({ ...db.prepare('SELECT storage_profile_id p, object_key k FROM content WHERE id = ?').get(cid) }, { p: OWN_WS, k: K.a2 });
  for (const m of reg.values()) {
    for (const k of Object.values(K)) assert.ok(m.objects.has(k), k);
    assert.equal(m.calls.filter((c) => c.op === 'delete' && Object.values(K).includes(c.key)).length, 0);
  }
});
