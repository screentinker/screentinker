'use strict';

/*
 * Folders for slide decks: the Slides page in the library frame of #796 (lib/library-folders.js,
 * kind 'slide_deck').
 *
 *   - the CHECK migration: a database made before decks had folders gets both tables rebuilt with
 *     the full kind list, keeping every folder and every filing (foreign keys stay on afterwards),
 *     and a second run is a no-op
 *   - filing a deck is organisational only: the slide_decks row is byte-for-byte what it was
 *   - another workspace's deck cannot be filed; a read-only member cannot file
 *   - deleting a deck forgets where it was filed
 *   - the frontend mounts the library frame for decks, with every new string in every locale
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-deckfolders-'));
process.env.DATA_DIR = tmp;
process.env.JWT_SECRET = 'test-secret-deck-folders';

const Database = require('better-sqlite3');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const lib = require('../lib/library-folders');

/* ------------------------------------------------------------------ the migration */

// The two tables exactly as #796 created them, on a database of their own.
function oldShapeDb() {
  const d = new Database(':memory:');
  d.pragma('foreign_keys = ON');
  d.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY);
    CREATE TABLE library_folders (
      id           TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      kind         TEXT NOT NULL CHECK (kind IN ('widget','playlist','schedule')),
      parent_id    TEXT REFERENCES library_folders(id),
      name         TEXT NOT NULL,
      created_by   TEXT,
      created_at   INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      updated_at   INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );
    CREATE INDEX idx_library_folders_ws ON library_folders (workspace_id, kind, parent_id);
    CREATE TABLE library_folder_items (
      kind         TEXT NOT NULL CHECK (kind IN ('widget','playlist','schedule')),
      item_id      TEXT NOT NULL,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      folder_id    TEXT NOT NULL REFERENCES library_folders(id) ON DELETE CASCADE,
      filed_at     INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      PRIMARY KEY (kind, item_id)
    );
    CREATE INDEX idx_library_folder_items_folder ON library_folder_items (folder_id);
    CREATE INDEX idx_library_folder_items_ws ON library_folder_items (workspace_id, kind);
    INSERT INTO workspaces VALUES ('ws');
    INSERT INTO library_folders (id, workspace_id, kind, parent_id, name, created_at, updated_at) VALUES
      ('f-a', 'ws', 'widget', NULL, 'Lobby', 100, 100),
      ('f-b', 'ws', 'widget', 'f-a', 'Floor 4', 200, 200),
      ('f-c', 'ws', 'playlist', NULL, 'Clinics', 300, 300);
    INSERT INTO library_folder_items (kind, item_id, workspace_id, folder_id, filed_at) VALUES
      ('widget', 'w-1', 'ws', 'f-b', 400),
      ('playlist', 'p-1', 'ws', 'f-c', 500);
  `);
  return d;
}

test('migration: an old database gains the slide_deck kind and keeps every folder and filing', () => {
  const d = oldShapeDb();
  const before = {
    folders: d.prepare('SELECT * FROM library_folders ORDER BY id').all(),
    items: d.prepare('SELECT * FROM library_folder_items ORDER BY kind, item_id').all(),
  };
  assert.throws(() => d.prepare("INSERT INTO library_folders (id, workspace_id, kind, name) VALUES ('x', 'ws', 'slide_deck', 'X')").run(),
    /CHECK constraint/, 'the old shape refuses a deck folder');

  const r = lib.widenKindCheck(d);
  assert.equal(r.status, 'widened');
  assert.deepEqual(r.tables.sort(), ['library_folder_items', 'library_folders']);

  // ⚠️ The point of switching foreign keys off: with them on, dropping the old library_folders
  // cascades into library_folder_items and every filing is gone.
  assert.deepEqual(d.prepare('SELECT * FROM library_folders ORDER BY id').all(), before.folders);
  assert.deepEqual(d.prepare('SELECT * FROM library_folder_items ORDER BY kind, item_id').all(), before.items);
  assert.equal(d.pragma('foreign_keys', { simple: true }), 1, 'foreign keys are back on');
  assert.deepEqual(d.prepare('PRAGMA foreign_key_check').all(), []);

  const idx = d.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_library_folder%' ORDER BY name").all().map((x) => x.name);
  assert.deepEqual(idx, ['idx_library_folder_items_folder', 'idx_library_folder_items_ws', 'idx_library_folders_ws']);
  for (const t of ['library_folders', 'library_folder_items']) {
    const sql = d.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(t).sql;
    assert.match(sql, /CHECK \(kind IN \('widget','playlist','schedule','slide_deck'\)\)/, t);
    assert.doesNotMatch(sql, /_kinds_new/, `${t} carries its own name`);
  }

  // The new kind is accepted, the cascade from a folder to its filings still works, and an
  // unknown kind is still refused.
  d.prepare("INSERT INTO library_folders (id, workspace_id, kind, name) VALUES ('f-d', 'ws', 'slide_deck', 'Promos')").run();
  d.prepare("INSERT INTO library_folder_items (kind, item_id, workspace_id, folder_id) VALUES ('slide_deck', 'deck-1', 'ws', 'f-d')").run();
  d.prepare("DELETE FROM library_folders WHERE id = 'f-d'").run();
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM library_folder_items WHERE kind = 'slide_deck'").get().n, 0, 'ON DELETE CASCADE survived the rebuild');
  assert.throws(() => d.prepare("INSERT INTO library_folders (id, workspace_id, kind, name) VALUES ('y', 'ws', 'content', 'Y')").run(), /CHECK constraint/);

  assert.equal(lib.widenKindCheck(d).status, 'current', 'a second run changes nothing');
  d.close();
});

test('migration: the real database is already on the full list (fresh install and boot step)', () => {
  assert.equal(lib.widenKindCheck(db).status, 'current');
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
});

/* ------------------------------------------------------------------ the routes */

const O = 'o-df', WS = 'ws-df', WS2 = 'ws-df2';
for (const [id, email] of [['u-df-owner', 'dfowner@t.local'], ['u-df-editor', 'dfeditor@t.local'], ['u-df-viewer', 'dfviewer@t.local'], ['u-df-other', 'dfother@t.local']]) {
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role) VALUES (?,?,'x','user')").run(id, email);
}
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', 'u-df-owner');
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run('o-df2', 'Org2', 'u-df-other');
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'WS');
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS2, 'o-df2', 'WS2');
db.prepare("INSERT OR IGNORE INTO organization_members (organization_id,user_id,role) VALUES (?,?,'org_owner')").run(O, 'u-df-owner');
db.prepare("INSERT OR IGNORE INTO organization_members (organization_id,user_id,role) VALUES (?,?,'org_owner')").run('o-df2', 'u-df-other');
db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, 'u-df-editor');
db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_viewer')").run(WS, 'u-df-viewer');

const deckDoc = JSON.stringify({ slides: [{ id: 's1', name: 'Slide 1', dwell_sec: 8, elements: [] }] });
const addDeck = db.prepare('INSERT INTO slide_decks (id, workspace_id, user_id, name, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1000, 1000)');
addDeck.run('deck-1', WS, 'u-df-owner', 'Lunch menu', deckDoc);
addDeck.run('deck-2', WS, 'u-df-owner', 'Happy hour', deckDoc);
addDeck.run('deck-other', WS2, 'u-df-other', 'Theirs', deckDoc);

const app = express();
app.use(express.json());
app.set('io', { of: () => ({ to: () => ({ emit() {} }), emit() {} }) });
app.use('/api/library-folders', requireAuth, resolveTenancy, require('../routes/library-folders'));
app.use('/api/slide-decks', requireAuth, resolveTenancy, require('../routes/slide-decks'));
const server = app.listen(0);
test.after(() => { server.close(); });

const user = (id) => db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id);
async function call(method, pathname, who = 'u-df-editor', body, ws = WS) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const res = await fetch(`http://127.0.0.1:${server.address().port}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(user(who), ws)}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null;
  try { json = await res.json(); } catch (_) { /* no body */ }
  return { status: res.status, body: json };
}
const decks = () => db.prepare('SELECT * FROM slide_decks ORDER BY id').all();

let promos;
test('decks: create a folder, file decks into it, and the decks themselves do not change', async () => {
  const empty = await call('GET', '/api/library-folders/slide_deck');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.placements, {}, 'existing decks start at the root');
  assert.deepEqual(empty.body.usage, {}, 'decks have no usage count');

  promos = (await call('POST', '/api/library-folders/slide_deck/folders', 'u-df-editor', { name: 'Promos' })).body;
  assert.ok(promos && promos.id);
  const before = decks();
  const r = await call('POST', '/api/library-folders/slide_deck/move', 'u-df-editor', { ids: ['deck-1', 'deck-2'], folder_id: promos.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(decks(), before, 'filing touches no slide_decks row');

  const snap = (await call('GET', '/api/library-folders/slide_deck')).body;
  assert.equal(snap.placements['deck-1'], promos.id);
  assert.equal(snap.placements['deck-2'], promos.id);
  assert.equal(snap.folders.find((f) => f.id === promos.id).count, 2);

  // Folders are per kind: a deck folder is not a widget folder.
  const w = (await call('GET', '/api/library-folders/widget')).body;
  assert.ok(!w.folders.some((f) => f.id === promos.id));
  assert.notEqual((await call('POST', '/api/library-folders/widget/move', 'u-df-editor', { ids: ['deck-1'], folder_id: promos.id })).status, 200);
});

test('decks: another workspace\'s deck cannot be filed, and a read-only member cannot file', async () => {
  const r = await call('POST', '/api/library-folders/slide_deck/move', 'u-df-editor', { ids: ['deck-other'], folder_id: promos.id });
  assert.ok(r.status >= 400, `refused, got ${r.status}`);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM library_folder_items WHERE item_id = 'deck-other'").get().n, 0);
  const v = await call('POST', '/api/library-folders/slide_deck/move', 'u-df-viewer', { ids: ['deck-1'], folder_id: null });
  assert.equal(v.status, 403);
  assert.equal((await call('GET', '/api/library-folders/slide_deck', 'u-df-viewer')).status, 200, 'but may browse');
});

test('decks: the list carries created_at for "Recently added"', async () => {
  const r = await call('GET', '/api/slide-decks');
  assert.equal(r.status, 200);
  assert.equal(r.body.find((d) => d.id === 'deck-1').created_at, 1000);
});

test('decks: deleting a deck forgets where it was filed; its folder stays', async () => {
  const r = await call('DELETE', '/api/slide-decks/deck-2', 'u-df-owner');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM library_folder_items WHERE kind = 'slide_deck' AND item_id = 'deck-2'").get().n, 0);
  const snap = (await call('GET', '/api/library-folders/slide_deck')).body;
  assert.equal(snap.folders.find((f) => f.id === promos.id).count, 1);
  assert.equal(snap.placements['deck-1'], promos.id);
});

/* ------------------------------------------------------------------ the page */

test('the Slides page lists decks in the library frame, and every new string is in every locale', () => {
  const root = path.join(__dirname, '..', '..', 'frontend', 'js');
  const src = fs.readFileSync(path.join(root, 'views', 'slides.js'), 'utf8');
  assert.match(src, /mountResourceLibrary\(host, \{\s*kind: 'slide_deck'/);
  assert.match(src, /deckLibrary\.fileNew\(d\.id\)/, 'a new deck lands in the open folder');
  const keys = [...new Set([...src.matchAll(/t\('(slides\.lib\.[a-z_]+)'/g)].map((m) => m[1]))];
  assert.ok(keys.length >= 8, `found ${keys.length} slides.lib keys`);
  const dir = path.join(root, 'i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const k of keys) assert.ok(text.includes(`'${k}':`), `${k} in ${f}`);
  }
});
