'use strict';
// #1344: a deck plays as it is in the editor, and nothing in the database changes for it (lib/slide-preview.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-deck-preview-'));
process.env.DATA_DIR = tmp;
process.env.JWT_SECRET = 'test-secret-deck-preview';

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
app.get('/api/widgets/:id/render', (req, res, next) => { req._skipAuth = true; next(); });
app.use('/api/widgets', (req, res, next) => (req._skipAuth ? next() : requireAuth(req, res, next)), require('../routes/widgets'));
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

const io = new (require('socket.io').Server)(server);
require('../ws/deviceSocket')(io);   // started as in server.js: what a screen is sent is built there
test.after(() => io.close());
const preview = require('../lib/slide-preview');
const doc = (words, more = {}) => ({ aspect: '16:9', slides: words.map((w, i) => ({ id: `s${i}`, name: w, dwell_sec: 5 + i, template: { elements: [{ id: 'el1', kind: 'text', slot: 'k', x: 5, y: 5, w: 80, h: 30 }] }, fields: { k: w } })), ...more });
const everything = () => Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
  .map(({ name }) => { try { return [name, JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all())]; } catch { return [name, '']; } }));
const page = async (id) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/widgets/${id}/render`); return { status: r.status, text: await r.text() }; };
const newDeck = async (d, as, ws) => { const made = await call('POST', '', { name: 'Lobby' }, as, ws); assert.equal(made.status, 201, JSON.stringify(made.body)); const r = await call('PUT', `/${made.body.id}`, { doc: d }, as, ws); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const open = async (id, body, as) => { const r = await call('POST', `/${id}/preview-session`, body, as); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
const payload = (id, as, ws) => call('GET', `/preview-session/${id}/preview-payload`, undefined, as, ws);

test('unsaved edits play, on a deck that was never published, and nothing is written', async () => {
  const deck = await newDeck(doc(['SAVED']));
  const was = everything();
  const p = await open(deck.id, { doc: doc(['UNSAVED one', 'UNSAVED two']) });
  assert.match(p.player_url, /^\/player\?preview=1&deck_preview=[0-9a-f-]{36}$/);
  const got = await payload(p.id);
  assert.equal(got.status, 200);
  assert.deepEqual(got.body.assignments.map((a) => a.duration_sec), [5, 6]);
  const pages = await Promise.all(got.body.assignments.map((a) => page(a.widget_id)));
  assert.match(pages[0].text, /UNSAVED one/); assert.match(pages[1].text, /UNSAVED two/);
  assert.deepEqual(everything(), was);
  assert.equal(db.inTransaction, false);
});

test('a published deck keeps its own widgets: the preview has others', async () => {
  const deck = await newDeck(doc(['LIVE']));
  const live = (await call('POST', `/${deck.id}/publish`)).body, liveId = live.doc.slides[0].widget_id;
  const was = everything(), edit = structuredClone(live.doc);
  edit.slides[0].fields.k = 'EDITED';
  const got = (await payload((await open(deck.id, { doc: edit })).id)).body;
  assert.notEqual(got.assignments[0].widget_id, liveId);
  assert.match((await page(got.assignments[0].widget_id)).text, /EDITED/);
  assert.match((await page(liveId)).text, /LIVE/);
  assert.deepEqual(everything(), was);
});

test('without a document the saved one plays, also for a viewer', async () => {
  const deck = await newDeck(doc(['SAVED WORDS']));
  const p = await open(deck.id, {}, VIEWER);
  assert.match((await page((await payload(p.id, VIEWER)).body.assignments[0].widget_id)).text, /SAVED WORDS/);
});

test('only for the one who opened it, and not from another organization', async () => {
  const deck = await newDeck(doc(['MINE'])), p = await open(deck.id, {});
  assert.equal((await payload(p.id, VIEWER)).status, 410);
  assert.equal((await payload(p.id, OWNER_B, WS_B)).status, 410);
  assert.equal((await payload('nope')).status, 410);
  assert.equal((await call('POST', `/${deck.id}/preview-session`, {}, OWNER_B, WS_B)).status, 404);
  const theirs = await open(deck.id, {}, VIEWER);
  assert.equal((await payload(theirs.id, VIEWER)).status, 200);
  db.prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?').run(WS, VIEWER);
  const after = await payload(theirs.id, VIEWER);
  db.prepare("INSERT INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_viewer')").run(WS, VIEWER);
  assert.ok([403, 404].includes(after.status), `a member who was removed still reads it: ${after.status}`);
});

test('an extra shape plays its own layout', async () => {
  const d = doc(['SHAPED'], { shapes: { '9:16': { slides: { s0: { elements: { k: { x: 1, y: 60, w: 98, h: 20 } } } } } } });
  const deck = await newDeck(d);
  assert.ok(deck.doc.shapes && deck.doc.shapes['9:16'], 'the test deck has no such shape');
  const ids = [];
  for (const aspect of [undefined, '9:16', '4:3']) ids.push((await payload((await open(deck.id, { doc: d, aspect })).id)).body.assignments[0].widget_id);
  const [main, tall, unknown] = (await Promise.all(ids.map(page))).map((x) => x.text);
  assert.notEqual(tall, main); assert.match(tall, /SHAPED/); assert.equal(unknown, main);
});

test('a document that is none is refused, and an oversized slide too', async () => {
  const deck = await newDeck(doc(['X']));
  for (const bad of ['text', [], 5, null]) assert.equal((await call('POST', `/${deck.id}/preview-session`, { doc: bad })).status, 400);
  const big = doc(['X']); big.slides[0].template.elements = Array.from({ length: 5000 }, (_, i) => ({ id: `e${i}`, kind: 'text', slot: `k${i}`, x: 1, y: 1, w: 5, h: 5 }));
  assert.equal((await call('POST', `/${deck.id}/preview-session`, { doc: big })).status, 422);
});

test('old ones make room, with their pages, and an unused one expires', async (t) => {
  const deck = await newDeck(doc(['X'])), all = [];
  for (let i = 0; i < preview.MAX_PER_USER + 1; i++) { all.push(await open(deck.id, {})); preview._sessions.get(all[i].id).used += i; }
  assert.equal((await payload(all[0].id)).status, 410);
  const last = await payload(all.at(-1).id), wid = last.body.assignments[0].widget_id;
  assert.equal((await page(wid)).status, 200);
  preview._sessions.get(all.at(-1).id).used -= 31 * 60 * 1000;
  assert.equal((await page(wid)).status, 404);
  assert.equal((await payload(all.at(-1).id)).status, 410);
});

test('audio of a slide is only ever a file of its own workspace, previewed and published', async () => {
  const file = db.prepare("INSERT INTO content (id,user_id,workspace_id,filename,filepath,mime_type,file_size,remote_url) VALUES (?,?,?,?,?,'audio/mpeg',1,?)");
  file.run('snd-own', EDITOR, WS, 'v.mp3', 'own-file.mp3', null); file.run('snd-bed', EDITOR, WS, 'm.mp3', 'own-bed.mp3', null);
  file.run('snd-foreign', OWNER_B, WS_B, 'b.mp3', 'foreign-file.mp3', null); file.run('snd-remote', OWNER_B, WS_B, 'c.mp3', '', 'https://files.example/c.mp3?key=foreign-key');
  const withAudio = (vo, music) => { const d = doc(['A'], { music }); d.slides[0].template.audio = { vo }; return d; };
  const deck = await newDeck(withAudio('snd-own', 'snd-bed'));
  const own = (await payload((await open(deck.id, {})).id)).body.assignments[0].audio;
  assert.equal(own.vo_url, '/uploads/content/own-file.mp3'); assert.equal(own.music_url, '/uploads/content/own-bed.mp3');
  for (const id of ['snd-foreign', 'snd-remote']) {
    const seen = JSON.stringify((await payload((await open(deck.id, { doc: withAudio(id, id) })).id)).body);
    assert.doesNotMatch(seen, /foreign-file|foreign-key|vo_url|music_url/);
    await call('PUT', `/${deck.id}`, { doc: withAudio(id, id) }); const pub = (await call('POST', `/${deck.id}/publish`)).body;
    assert.doesNotMatch(db.prepare('SELECT published_snapshot s FROM playlists WHERE id = ?').get(pub.playlist_id).s, /foreign-file|foreign-key|vo_url/);
  }
});
