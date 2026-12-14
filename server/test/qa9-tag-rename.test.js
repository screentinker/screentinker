'use strict';

/*
 * QA pass 9 friction: renaming a tag that a smart playlist chooses by. The only way was to add the
 * new tag and remove the old one, which emptied the smart playlist at once (its screen fell to
 * "Waiting for content"), and POST /content/batch/tags said nothing about the playlist.
 *
 * POST /content/tags/rename renames the tag on the workspace's content and in its smart playlists'
 * rules in one transaction, so the playlist keeps matching the same items; GET /content/tags/usage
 * names the smart playlists that use a tag (the library asks before a removal); batch/tags names
 * them in its answer when it removes one.
 */

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-qa9-tags-'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { db } = require('../db/database');
const smart = require('../lib/smart-playlist');

const USER = 'u-tags';
const WS = 'ws-tags';
let server, base, role = 'platform_admin', wsRole = null;

function call(method, p, body) {
  const data = body ? Buffer.from(JSON.stringify(body)) : null;
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${p}`, { method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {} },
      (r) => { let o = ''; r.on('data', (c) => (o += c)); r.on('end', () => resolve({ status: r.statusCode, json: o ? JSON.parse(o) : null })); });
    req.on('error', reject);
    req.end(data || undefined);
  });
}
function mk(name, tags) {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO content (id, filename, mime_type, filepath, workspace_id, tags, duration_sec) VALUES (?, ?, 'image/png', ?, ?, ?, 10)")
    .run(id, name, id + '.png', WS, JSON.stringify(tags));
  return id;
}
function smartPlaylist(name, tag) {
  const id = crypto.randomUUID();
  const rules = JSON.stringify(smart.normalizeRules({ match: 'all', rules: [{ field: 'tag', op: 'has', value: tag }] }));
  db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name, status, smart_rules, published_smart_rules) VALUES (?, ?, ?, ?, 'published', ?, ?)")
    .run(id, USER, WS, name, rules, rules);
  return id;
}
const matches = (plId) => {
  const pl = db.prepare('SELECT * FROM playlists WHERE id = ?').get(plId);
  return smart.resolveMatches(db, pl, smart.parseRules(pl.smart_rules)).rows.map((r) => r.id).sort();
};
const tagsOf = (id) => JSON.parse(db.prepare('SELECT tags FROM content WHERE id = ?').get(id).tags);

before(async () => {
  fs.mkdirSync(require('../config').contentDir, { recursive: true });
  db.prepare("INSERT INTO users (id, email, password_hash, plan_id) VALUES (?, ?, 'x', 'free')").run(USER, USER + '@t.local');
  db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('org-tags', 'Northfield', ?)").run(USER);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, 'org-tags', 'Comms')").run(WS);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.workspaceId = WS; req.user = { id: USER, role }; if (wsRole) req.workspaceRole = wsRole; next(); });
  app.use('/content', require('../routes/content'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { try { server.close(); } catch { /* */ } });

test('rename: content and the smart playlist follow, so the playlist never empties', async () => {
  const a = mk('a.png', ['open-day', 'lobby']);
  const b = mk('b.png', ['open-day']);
  const c = mk('c.png', ['open-day', 'open-day-2027']);   // already has the new name: merged
  const other = mk('other.png', ['lobby']);
  const pl = smartPlaylist('Open day screens', 'open-day');
  const before = matches(pl);
  assert.equal(before.length, 3);

  const u = await call('GET', '/content/tags/usage?tag=open-day');
  assert.equal(u.status, 200);
  assert.deepEqual(u.json.smart_playlists, [{ id: pl, name: 'Open day screens', tags: ['open-day'] }]);

  const r = await call('POST', '/content/tags/rename', { from: '#open-day', to: 'Open Day 2027' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.from, 'open-day');
  assert.equal(r.json.to, 'open-day-2027');
  assert.equal(r.json.updated, 3);
  assert.deepEqual(r.json.smart_playlists, [{ id: pl, name: 'Open day screens' }]);
  assert.deepEqual(tagsOf(a), ['open-day-2027', 'lobby']);
  assert.deepEqual(tagsOf(c), ['open-day-2027'], 'merged, no duplicate');
  assert.deepEqual(tagsOf(other), ['lobby'], 'untouched');
  const row = db.prepare('SELECT smart_rules, published_smart_rules, status FROM playlists WHERE id = ?').get(pl);
  assert.equal(JSON.parse(row.smart_rules).rules[0].value, 'open-day-2027');
  assert.equal(row.smart_rules, row.published_smart_rules, 'the released rules follow too: nothing waits for review');
  assert.equal(row.status, 'published');
  assert.deepEqual(matches(pl), before, 'the playlist plays the same items');
  void b;
  assert.deepEqual((await call('GET', '/content/tags/usage?tag=open-day')).json.smart_playlists, []);
});

test('rename refuses nonsense and read-only members', async () => {
  assert.equal((await call('POST', '/content/tags/rename', { from: 'x', to: 'x' })).status, 400);
  assert.equal((await call('POST', '/content/tags/rename', { from: '', to: 'y' })).status, 400);
  assert.equal((await call('POST', '/content/tags/rename', { from: ['a'], to: 'y' })).status, 400);
  role = 'user'; wsRole = 'workspace_viewer';
  try {
    mk('v.png', ['viewer-tag']);
    const r = await call('POST', '/content/tags/rename', { from: 'viewer-tag', to: 'other' });
    assert.ok(r.status === 403 || r.status === 404, 'a viewer cannot rename: ' + r.status);
  } finally { role = 'platform_admin'; wsRole = null; }
});

test('batch/tags names the smart playlists that chose by a removed tag', async () => {
  const id = mk('poster.png', ['sports']);
  const pl = smartPlaylist('Sports results', 'sports');
  const r = await call('POST', '/content/batch/tags', { ids: [id], remove: ['sports'] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.smart_playlists_using_removed, [{ id: pl, name: 'Sports results', tags: ['sports'] }]);
  const plain = await call('POST', '/content/batch/tags', { ids: [id], add: ['news'] });
  assert.equal(plain.json.smart_playlists_using_removed, undefined, 'an add says nothing extra');
});

test('the library asks before removing a tag a smart playlist uses, and offers Rename', () => {
  const ROOT = path.join(__dirname, '..', '..', 'frontend', 'js');
  const lib = fs.readFileSync(path.join(ROOT, 'views/content-library.js'), 'utf8');
  assert.match(lib, /if \(remove\.length && !\(await confirmTagRemoval\(remove\)\)\)/);
  assert.match(lib, /api\.renameTag\(from, to\)/);
  const insp = fs.readFileSync(path.join(ROOT, 'components/library/inspector.js'), 'utf8');
  assert.match(insp, /if \(removedTags\.length && !\(await confirmTagRemoval\(removedTags\)\)\) return;/);
  const usage = fs.readFileSync(path.join(ROOT, 'components/library/tag-usage.js'), 'utf8');
  assert.match(usage, /esc\(t\('library\.tag\.smart_row'/, 'names are escaped');
  const en = fs.readFileSync(path.join(ROOT, 'i18n/en.js'), 'utf8');
  for (const k of ['library.tag.rename_label', 'library.tag.renamed_smart', 'library.tag.smart_title', 'library.tag.smart_remove']) assert.ok(en.includes(`'${k}'`), k);
});
