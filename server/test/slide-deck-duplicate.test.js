'use strict';

/*
 * #1093: POST /api/slide-decks/:id/duplicate copies a deck so it can be reworked for another screen
 * shape. The load-bearing rule: the copy must not carry the original's published widget ids. Publish
 * reuses the widget a slide names when it is in the same workspace, so a copy that kept them would,
 * on its first publish, overwrite the ORIGINAL deck's widgets and the original's screens would start
 * showing the copy. Real routes end to end, through the same router the editor calls.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-deck-dup-'));
process.env.DATA_DIR = tmp;
process.env.JWT_SECRET = 'test-secret-deck-dup';

const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');

const OA = 'o-dup-a', OB = 'o-dup-b';
const WS = 'ws-dup', WS_B = 'ws-dup-b';
const OWNER_B = 'u-dup-owner-b', EDITOR = 'u-dup-editor', VIEWER = 'u-dup-viewer';

const user = (id) => db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role) VALUES (?,?,'x','user')").run(id, `${id}@t.local`);
[OWNER_B, EDITOR, VIEWER].forEach(user);
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(OA, 'Org A', EDITOR);
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(OB, 'Org B', OWNER_B);
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, OA, 'Mine');
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS_B, OB, 'Other org');
db.prepare("INSERT OR IGNORE INTO organization_members (organization_id,user_id,role) VALUES (?,?,'org_owner')").run(OB, OWNER_B);
db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, EDITOR);
db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_viewer')").run(WS, VIEWER);

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/api/slide-decks', requireAuth, resolveTenancy, require('../routes/slide-decks'));
const server = app.listen(0);
test.after(() => { server.close(); });

async function call(method, url, body, as = EDITOR, ws = WS) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const u = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(as);
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/slide-decks${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(u, ws)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch (_) { /* empty */ }
  return { status: res.status, body: json };
}

const slides = (prefix, n) => Array.from({ length: n }, (_, i) => ({
  name: `${prefix} ${i + 1}`, dwell_sec: 8,
  template: { elements: [{ id: 'el1', kind: 'text', slot: 'title', x: 10, y: 10, w: 80, h: 20 }] },
  fields: { title: `${prefix} words ${i + 1}` },
}));

async function publishedDeck(name) {
  const made = await call('POST', '/', { name, doc: { slides: slides(name, 2) } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const pub = await call('POST', `/${made.body.id}/publish`);
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  return (await call('GET', `/${made.body.id}`)).body;
}

const widgetConfig = (id) => db.prepare('SELECT config FROM widgets WHERE id = ?').get(id).config;

test('a copy keeps the content, drops every published widget id, and is unpublished', async () => {
  const orig = await publishedDeck('Lobby');
  const origWidgets = orig.doc.slides.map((s) => s.widget_id);
  assert.ok(origWidgets.every(Boolean), 'the original is published');

  const dup = await call('POST', `/${orig.id}/duplicate`, { name: 'Lobby portrait' });
  assert.equal(dup.status, 201, JSON.stringify(dup.body));
  assert.notEqual(dup.body.id, orig.id);
  assert.equal(dup.body.name, 'Lobby portrait');
  assert.equal(dup.body.playlist_id, null);
  assert.equal(dup.body.doc.slides.length, 2);
  assert.deepEqual(dup.body.doc.slides.map((s) => s.fields.title), orig.doc.slides.map((s) => s.fields.title));
  assert.ok(dup.body.doc.slides.every((s) => !s.widget_id), 'no slide of the copy names a widget');
  const row = db.prepare('SELECT workspace_id, published_widget_ids FROM slide_decks WHERE id = ?').get(dup.body.id);
  assert.equal(row.workspace_id, WS);
  assert.equal(row.published_widget_ids, '[]');
});

test("publishing an edited copy leaves the original's widgets alone", async () => {
  const orig = await publishedDeck('Menu');
  const before = orig.doc.slides.map((s) => widgetConfig(s.widget_id));

  const dup = (await call('POST', `/${orig.id}/duplicate`, {})).body;
  dup.doc.slides[0].fields.title = 'CHANGED IN THE COPY';
  assert.equal((await call('PUT', `/${dup.id}`, { name: dup.name, doc: dup.doc })).status, 200);
  assert.equal((await call('POST', `/${dup.id}/publish`)).status, 200);

  const after = orig.doc.slides.map((s) => widgetConfig(s.widget_id));
  assert.deepEqual(after, before, "the original's widgets are unchanged");
  const copyNow = (await call('GET', `/${dup.id}`)).body;
  const copyWidgets = copyNow.doc.slides.map((s) => s.widget_id);
  assert.ok(copyWidgets.every((id) => id && !orig.doc.slides.some((s) => s.widget_id === id)), 'the copy got widgets of its own');
});

test('without a name the copy is called "<name> (copy)"', async () => {
  const made = (await call('POST', '/', { name: 'Hallway', doc: { slides: slides('H', 1) } })).body;
  const dup = await call('POST', `/${made.id}/duplicate`, {});
  assert.equal(dup.status, 201);
  assert.equal(dup.body.name, 'Hallway (copy)');
});

test('a read-only member cannot copy a deck', async () => {
  const made = (await call('POST', '/', { name: 'Viewer target', doc: { slides: slides('V', 1) } })).body;
  const n = db.prepare('SELECT COUNT(*) AS n FROM slide_decks').get().n;
  const dup = await call('POST', `/${made.id}/duplicate`, {}, VIEWER);
  assert.equal(dup.status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM slide_decks').get().n, n);
});

test("another tenant's deck is not found, and nothing is created", async () => {
  const theirs = (await call('POST', '/', { name: 'Theirs', doc: { slides: slides('T', 1) } }, OWNER_B, WS_B)).body;
  assert.ok(theirs && theirs.id);
  const n = db.prepare('SELECT COUNT(*) AS n FROM slide_decks').get().n;
  const dup = await call('POST', `/${theirs.id}/duplicate`, {});
  assert.equal(dup.status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM slide_decks').get().n, n);
  assert.equal((await call('POST', '/not-a-deck/duplicate', {})).status, 404);
});
