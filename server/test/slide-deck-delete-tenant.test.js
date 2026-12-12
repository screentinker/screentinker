'use strict';

/*
 * DELETE /api/slide-decks/:id?with_published=1 removes the widgets the deck PUBLISHED, and nothing
 * else. It used to read the delete set out of the deck document (slide.widget_id), which the caller
 * writes with PUT, so a member could put another tenant's orphaned slide widget id on a slide and
 * delete that widget. The set now comes from published_widget_ids (written only by publish) and
 * every delete is pinned to the deck's workspace. Follow-up to #1040.
 *
 * Real routes end to end: create, publish and save go through the same router the editor calls.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-deck-del-tenant-'));
process.env.DATA_DIR = tmp;
process.env.JWT_SECRET = 'test-secret-deck-del-tenant';

const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');

// Org A: the caller's workspace WS plus a sibling WS_SIB the caller is not a member of.
// Org B: an unrelated tenant.
const OA = 'o-dd-a', OB = 'o-dd-b';
const WS = 'ws-dd', WS_SIB = 'ws-dd-sib', WS_B = 'ws-dd-b';
const OWNER_A = 'u-dd-owner-a', OWNER_B = 'u-dd-owner-b', EDITOR = 'u-dd-editor', VIEWER = 'u-dd-viewer';

const user = (id) => db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role) VALUES (?,?,'x','user')").run(id, `${id}@t.local`);
[OWNER_A, OWNER_B, EDITOR, VIEWER].forEach(user);
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(OA, 'Org A', OWNER_A);
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(OB, 'Org B', OWNER_B);
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, OA, 'Mine');
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS_SIB, OA, 'Sibling');
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS_B, OB, 'Other org');
db.prepare("INSERT OR IGNORE INTO organization_members (organization_id,user_id,role) VALUES (?,?,'org_owner')").run(OA, OWNER_A);
db.prepare("INSERT OR IGNORE INTO organization_members (organization_id,user_id,role) VALUES (?,?,'org_owner')").run(OB, OWNER_B);
db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, EDITOR);
db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_viewer')").run(WS, VIEWER);

// An orphaned slide widget: in no playlist, which is the condition the old delete checked.
const slideWidget = (id, ws, owner) => db.prepare(
  "INSERT INTO widgets (id,user_id,workspace_id,widget_type,name,config,created_at,updated_at) VALUES (?,?,?,'slide',?,'{}',0,0)",
).run(id, owner, ws, `victim ${id}`);
const widgetExists = (id) => !!db.prepare('SELECT 1 FROM widgets WHERE id = ?').get(id);

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/api/slide-decks', requireAuth, resolveTenancy, require('../routes/slide-decks'));
const server = app.listen(0);
test.after(() => { server.close(); });

async function call(method, url, body, as = EDITOR) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const u = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(as);
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/slide-decks${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(u, WS)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch (_) { /* empty */ }
  return { status: res.status, body: json };
}

const slide = (name, extra = {}) => ({ name, dwell_sec: 8, elements: [], ...extra });

/** A real deck: created, published (so it owns slide widgets and a playlist), returned fresh. */
async function publishedDeck(name, slideCount = 2) {
  const slides = Array.from({ length: slideCount }, (_, i) => slide(`${name} ${i + 1}`));
  const made = await call('POST', '/', { name, doc: { slides } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const pub = await call('POST', `/${made.body.id}/publish`);
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  const row = db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(made.body.id);
  const own = JSON.parse(row.published_widget_ids);
  assert.equal(own.length, slideCount);
  return { id: row.id, playlistId: row.playlist_id, own, doc: JSON.parse(row.doc) };
}

/** Save the deck with extra slides whose widget_id names whatever the caller likes. */
async function plantIds(deck, ids) {
  const doc = { ...deck.doc, slides: [...deck.doc.slides, ...ids.map((id, i) => slide(`planted ${i}`, { widget_id: id }))] };
  const put = await call('PUT', `/${deck.id}`, { doc });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const saved = JSON.parse(db.prepare('SELECT doc FROM slide_decks WHERE id = ?').get(deck.id).doc);
  for (const id of ids) assert.ok(saved.slides.some((s) => s.widget_id === id), `planted ${id} is in the saved doc`);
}

test('another workspace\'s and another org\'s slide widgets named in the deck doc survive the delete', async () => {
  slideWidget('w-dd-sib', WS_SIB, OWNER_A);
  slideWidget('w-dd-orgb', WS_B, OWNER_B);
  const deck = await publishedDeck('Cross tenant');
  await plantIds(deck, ['w-dd-sib', 'w-dd-orgb']);

  const del = await call('DELETE', `/${deck.id}?with_published=1`);
  assert.equal(del.status, 200);
  assert.ok(widgetExists('w-dd-sib'), 'sibling workspace widget must survive');
  assert.ok(widgetExists('w-dd-orgb'), 'other org widget must survive');
  // The deck's own published widgets go, exactly as before, and only those are counted.
  for (const id of deck.own) assert.ok(!widgetExists(id), `own widget ${id} removed`);
  assert.deepEqual(del.body, { success: true, removed_widgets: deck.own.length, playlist_kept: true });
  assert.ok(!db.prepare('SELECT 1 FROM slide_decks WHERE id = ?').get(deck.id));
});

test('the answer for foreign ids is the same as for ids that do not exist', async () => {
  slideWidget('w-dd-sib-2', WS_SIB, OWNER_A);
  slideWidget('w-dd-orgb-2', WS_B, OWNER_B);
  const foreign = await publishedDeck('Foreign ids');
  await plantIds(foreign, ['w-dd-sib-2', 'w-dd-orgb-2']);
  const unknown = await publishedDeck('Unknown ids');
  await plantIds(unknown, ['w-dd-nope-1', 'w-dd-nope-2']);

  const a = await call('DELETE', `/${foreign.id}?with_published=1`);
  const b = await call('DELETE', `/${unknown.id}?with_published=1`);
  assert.equal(a.status, b.status);
  assert.deepEqual(a.body, b.body);
  assert.ok(widgetExists('w-dd-sib-2'));
  assert.ok(widgetExists('w-dd-orgb-2'));
});

test('the deck\'s own published widgets are deleted, its playlist kept, and a widget played elsewhere kept', async () => {
  const deck = await publishedDeck('Own widgets', 3);
  // One of its widgets is also in a hand-made playlist in the same workspace: that one must stay.
  db.prepare("INSERT INTO playlists (id,user_id,workspace_id,name,created_at,updated_at,status) VALUES ('pl-dd-hand',?,?,'Hand made',0,0,'draft')").run(EDITOR, WS);
  db.prepare('INSERT INTO playlist_items (playlist_id,widget_id,sort_order,duration_sec) VALUES (?,?,0,8)').run('pl-dd-hand', deck.own[0]);

  const del = await call('DELETE', `/${deck.id}?with_published=1`);
  assert.equal(del.status, 200);
  assert.deepEqual(del.body, { success: true, removed_widgets: 2, playlist_kept: true });
  assert.ok(widgetExists(deck.own[0]), 'a widget another playlist plays is kept');
  assert.ok(!widgetExists(deck.own[1]));
  assert.ok(!widgetExists(deck.own[2]));
  assert.ok(db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(deck.playlistId), 'the published playlist is kept');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM playlist_items WHERE playlist_id = ?').get(deck.playlistId).n, 0);
});

test('without with_published nothing but the deck goes', async () => {
  const deck = await publishedDeck('Doc only');
  const del = await call('DELETE', `/${deck.id}`);
  assert.equal(del.status, 200);
  assert.equal(del.body.removed_widgets, 0);
  for (const id of deck.own) assert.ok(widgetExists(id));
});

test('a viewer cannot delete a deck or its published widgets', async () => {
  const deck = await publishedDeck('Viewer');
  const del = await call('DELETE', `/${deck.id}?with_published=1`, undefined, VIEWER);
  assert.equal(del.status, 403);
  assert.ok(db.prepare('SELECT 1 FROM slide_decks WHERE id = ?').get(deck.id), 'deck kept');
  for (const id of deck.own) assert.ok(widgetExists(id), `widget ${id} kept`);
});

test('even a bad server record cannot reach outside the deck\'s workspace', async () => {
  // published_widget_ids is server-written, but the delete is pinned to the workspace anyway. A
  // foreign id in the record (an import or replication gone wrong) must still be left alone.
  slideWidget('w-dd-sib-3', WS_SIB, OWNER_A);
  slideWidget('w-dd-orgb-3', WS_B, OWNER_B);
  const deck = await publishedDeck('Bad record');
  db.prepare('UPDATE slide_decks SET published_widget_ids = ? WHERE id = ?')
    .run(JSON.stringify([...deck.own, 'w-dd-sib-3', 'w-dd-orgb-3']), deck.id);

  const del = await call('DELETE', `/${deck.id}?with_published=1`);
  assert.equal(del.status, 200);
  assert.ok(widgetExists('w-dd-sib-3'));
  assert.ok(widgetExists('w-dd-orgb-3'));
  assert.deepEqual(del.body, { success: true, removed_widgets: deck.own.length, playlist_kept: true });
});

test('#1093: shape variants are recorded on publish, kept on republish and deleted with the deck', async () => {
  const doc = {
    aspect: '16:9',
    slides: [
      { id: 'sv1', name: 'One', dwell_sec: 8, template: { elements: [{ slot: 'head', kind: 'head', box: { x: 5, y: 5, w: 50 } }] }, fields: { head: 'Hi' } },
      { id: 'sv2', name: 'Two', dwell_sec: 8, template: { elements: [] }, fields: {} },
    ],
    shapes: { '9:16': { slides: { sv1: { elements: { head: { x: 10, y: 60, w: 80 } } } } } },
  };
  const made = await call('POST', '/', { name: 'Shapes', doc });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.ok(made.body.doc.shapes['9:16'], 'the shapes survive the save');
  const pub = await call('POST', `/${made.body.id}/publish`);
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  const row = db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(made.body.id);
  const variants = JSON.parse(row.published_variants);
  const own = JSON.parse(row.published_widget_ids);
  assert.deepEqual(Object.keys(variants), ['9:16']);
  assert.deepEqual(Object.keys(variants['9:16']).sort(), [...own].sort());
  const vIds = Object.values(variants['9:16']);
  for (const id of vIds) assert.ok(widgetExists(id));

  const again = await call('POST', `/${made.body.id}/publish`);
  assert.equal(again.status, 200);
  assert.deepEqual(JSON.parse(db.prepare('SELECT published_variants FROM slide_decks WHERE id = ?').get(made.body.id).published_variants), variants);

  const del = await call('DELETE', `/${made.body.id}?with_published=1`);
  assert.equal(del.status, 200);
  assert.equal(del.body.removed_widgets, own.length + vIds.length);
  for (const id of [...own, ...vIds]) assert.ok(!widgetExists(id), `widget ${id} removed`);
});

test('#1093: a plain delete (no with_published) still removes the shape variants, keeps the rest', async () => {
  const doc = {
    aspect: '16:9',
    slides: [
      { id: 'sp1', name: 'One', dwell_sec: 8, template: { elements: [{ slot: 'head', kind: 'head', box: { x: 5, y: 5, w: 50 } }] }, fields: { head: 'Hi' } },
      { id: 'sp2', name: 'Two', dwell_sec: 8, template: { elements: [] }, fields: {} },
    ],
    shapes: { '9:16': { slides: { sp1: { elements: { head: { x: 10, y: 60, w: 80 } } } } } },
  };
  const made = await call('POST', '/', { name: 'Plain delete', doc });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await call('POST', `/${made.body.id}/publish`)).status, 200);
  const row = db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(made.body.id);
  const own = JSON.parse(row.published_widget_ids);
  const vIds = Object.values(JSON.parse(row.published_variants)['9:16']);
  assert.equal(vIds.length, 2);

  // An operator put one variant in a playlist by hand: that one survives.
  const handPl = 'pl-dd-hand-shape';
  db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?,?,?,'Hand')").run(handPl, OWNER_A, WS);
  db.prepare('INSERT INTO playlist_items (playlist_id, widget_id, sort_order) VALUES (?,?,0)').run(handPl, vIds[0]);

  const del = await call('DELETE', `/${made.body.id}`);
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(del.body.removed_widgets, 1, 'only the unused variant is removed');
  assert.ok(widgetExists(vIds[0]), 'a hand-placed variant is kept');
  assert.ok(!widgetExists(vIds[1]), 'the unused variant is gone');
  for (const id of own) assert.ok(widgetExists(id), `base widget ${id} kept`);
  const left = db.prepare('SELECT COUNT(*) AS n FROM playlist_items WHERE playlist_id = ?').get(row.playlist_id).n;
  assert.equal(left, own.length, 'the deck\'s playlist keeps its items');
  assert.ok(!db.prepare('SELECT 1 FROM slide_decks WHERE id = ?').get(made.body.id), 'deck removed');
});

test('#1093: saving a new main shape without publishing does not change what a portrait screen plays', async () => {
  const doc = {
    aspect: '16:9',
    slides: [{ id: 'sa1', name: 'One', dwell_sec: 8, template: { elements: [{ slot: 'head', kind: 'head', box: { x: 5, y: 5, w: 50 } }] }, fields: { head: 'Hi' } }],
    shapes: { '9:16': { slides: {} } },
  };
  const made = await call('POST', '/', { name: 'Aspect saved', doc });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await call('POST', `/${made.body.id}/publish`)).status, 200);
  let row = db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(made.body.id);
  assert.equal(row.published_aspect, '16:9');
  const [base] = JSON.parse(row.published_widget_ids);
  const variant = JSON.parse(row.published_variants)['9:16'][base];
  assert.ok(variant);

  const saved = await call('PUT', `/${made.body.id}`, { doc: { ...JSON.parse(row.doc), aspect: '9:16', shapes: undefined } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  row = db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(made.body.id);
  assert.equal(JSON.parse(row.doc).aspect, '9:16', 'the save went through');

  const device = { workspace_id: WS, screen_width: 1080, screen_height: 1920, orientation: 'landscape' };
  const got = require('../lib/slide-shapes').applyScreenShape(db, device, [{ widget_id: base }]);
  assert.equal(got[0].widget_id, variant, 'the published main shape still decides');
});
