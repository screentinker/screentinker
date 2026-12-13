'use strict';

/*
 * A translated deck keeps everything but the words (QA qa-creative-1, qa-creative-2):
 *   - an interactive slide's "show another slide" tap links to the TRANSLATED target slide;
 *   - each published shape variant (#1093) gets its own translation, with that shape's boxes and taps;
 *   - a portrait screen set to a language plays the translated slide in the portrait layout (the
 *     shape is applied first, then the language), and a translation approved before shape variants
 *     were translated still gives the right language (the main layout), never the wrong one.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const deckLib = require('../lib/slide-deck');
const shapes = require('../lib/slide-shapes');
const tr = require('../lib/sign-translate');

function freshDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE playlists (id TEXT PRIMARY KEY, user_id TEXT, workspace_id TEXT, name TEXT,
      description TEXT, created_at INTEGER, updated_at INTEGER, status TEXT,
      published_snapshot TEXT, published_structure TEXT, is_auto_generated INTEGER);
    CREATE TABLE playlist_items (id INTEGER PRIMARY KEY AUTOINCREMENT, playlist_id TEXT,
      content_id TEXT, widget_id TEXT, sort_order INTEGER, duration_sec INTEGER,
      created_at INTEGER, updated_at INTEGER, zone_id TEXT, muted INTEGER, child_playlist_id TEXT,
      play_from TEXT, play_until TEXT);
    CREATE TABLE widgets (id TEXT PRIMARY KEY, user_id TEXT, team_id TEXT, widget_type TEXT NOT NULL,
      name TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, workspace_id TEXT);
    CREATE TABLE slide_decks (id TEXT PRIMARY KEY, workspace_id TEXT, user_id TEXT, name TEXT NOT NULL,
      doc TEXT NOT NULL DEFAULT '{"slides":[]}', playlist_id TEXT, created_at INTEGER, updated_at INTEGER,
      published_widget_ids TEXT NOT NULL DEFAULT '[]', published_variants TEXT NOT NULL DEFAULT '{}',
      published_aspect TEXT);
    CREATE TABLE layout_zones (id TEXT PRIMARY KEY, layout_id TEXT, width_percent REAL NOT NULL DEFAULT 100,
      height_percent REAL NOT NULL DEFAULT 100);
    CREATE TABLE sign_translations (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, source_deck_id TEXT NOT NULL,
      lang TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', doc TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '[]',
      widget_map TEXT NOT NULL DEFAULT '{}', source_rev INTEGER, created_by TEXT, created_at INTEGER, updated_at INTEGER);
    CREATE TABLE device_languages (device_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, mode TEXT NOT NULL,
      langs TEXT NOT NULL DEFAULT '[]', updated_at INTEGER);
  `);
  return db;
}

const WS = 'ws-a';
const slide = (id, words, tap) => ({
  id, name: id, dwell_sec: 8,
  template: { background: '#101820', ...(tap ? { interactive: { idle_sec: 30 } } : {}), elements: [
    { slot: 'head', kind: 'head', box: { x: 5, y: 40, w: 60 }, ...(tap ? { tap } : {}) },
  ] },
  fields: { head: words },
});
const cfgOf = (db, id) => JSON.parse(db.prepare('SELECT config FROM widgets WHERE id = ?').get(id).config);

function setup() {
  const db = freshDb();
  const doc = {
    aspect: '16:9',
    slides: [slide('s1', 'Hello', { action: 'slide', slide: 's2' }), slide('s2', 'World')],
    shapes: { '9:16': { slides: { s1: { elements: { head: { x: 10, y: 10, w: 80 } } } } } },
  };
  const deck = { id: 'd1', workspace_id: WS, name: 'Trans deck', playlist_id: null };
  const r = deckLib.publishDeck(db, { deck, doc, userId: 'u1', playlistId: null, publishedWidgetIds: [], publishedVariants: {} });
  db.prepare("INSERT INTO slide_decks (id, workspace_id, name, doc, published_variants, published_aspect) VALUES ('d1', ?, 'Trans deck', ?, ?, '16:9')")
    .run(WS, JSON.stringify(r.doc), JSON.stringify(r.variants || r.publishedVariants || {}));
  const srcDeck = db.prepare("SELECT * FROM slide_decks WHERE id = 'd1'").get();
  const variants = deckLib.parseVariants(srcDeck.published_variants);
  assert.ok(variants['9:16'], 'the deck published a portrait variant');
  // The German document: the same deck, other words.
  const de = JSON.parse(JSON.stringify(r.doc));
  de.slides[0].fields.head = 'Hallo'; de.slides[1].fields.head = 'Welt';
  for (const s of de.slides) delete s.widget_id;
  db.prepare("INSERT INTO sign_translations (id, workspace_id, source_deck_id, lang, doc) VALUES ('t1', ?, 'd1', 'de', ?)").run(WS, JSON.stringify(de));
  const base = r.doc.slides.map((s) => s.widget_id);
  return { db, srcDeck, base, variants };
}

test('approve links a translated tap to the translated target slide (qa-creative-2)', () => {
  const { db, srcDeck, base } = setup();
  const map = tr.approve(db, { row: db.prepare("SELECT * FROM sign_translations WHERE id = 't1'").get(), srcDeck, userId: 'u1' });
  const de1 = cfgOf(db, map[base[0]]);
  assert.equal(de1.fields.head, 'Hallo');
  assert.deepEqual(de1.template.links, { s2: map[base[1]] }, 'the German slide taps to the German s2');
  assert.equal(cfgOf(db, map[base[1]]).fields.head, 'Welt');
});

test('approve translates each shape variant, with that shape\'s boxes and taps (qa-creative-1)', () => {
  const { db, srcDeck, base, variants } = setup();
  const map = tr.approve(db, { row: db.prepare("SELECT * FROM sign_translations WHERE id = 't1'").get(), srcDeck, userId: 'u1' });
  const v1 = variants['9:16'][base[0]]; const v2 = variants['9:16'][base[1]];
  assert.ok(map[v1] && map[v2], 'every portrait variant has a German one');
  const p1 = cfgOf(db, map[v1]);
  assert.equal(p1.fields.head, 'Hallo');
  const head = p1.template.elements.find((e) => e.slot === 'head');
  assert.deepEqual([head.box.x, head.box.y, head.box.w], [10, 10, 80], 'the portrait layout');
  assert.deepEqual(p1.template.links, { s2: map[v2] }, 'a portrait German tap goes to the portrait German s2');
  // Approving again reuses the same widgets.
  const again = tr.approve(db, { row: db.prepare("SELECT * FROM sign_translations WHERE id = 't1'").get(), srcDeck, userId: 'u1' });
  assert.deepEqual(again, map);
});

test('a portrait screen set to German gets the German slide in the portrait layout', () => {
  const { db, srcDeck, base, variants } = setup();
  const map = tr.approve(db, { row: db.prepare("SELECT * FROM sign_translations WHERE id = 't1'").get(), srcDeck, userId: 'u1' });
  tr.setScreenLanguage(db, { deviceId: 'dev-p', workspaceId: WS, mode: 'fixed', langs: ['de'] });
  const device = { id: 'dev-p', workspace_id: WS, screen_width: 1080, screen_height: 1920 };
  const items = [{ widget_id: base[0], widget_type: 'slide' }];
  // The payload order (ws/deviceSocket.js): shape, then language.
  const out = tr.applyScreenLanguage(db, 'dev-p', WS, shapes.applyScreenShape(db, device, items));
  assert.equal(out[0].widget_id, map[variants['9:16'][base[0]]]);
  // A landscape screen gets the German main layout.
  const land = tr.applyScreenLanguage(db, 'dev-p', WS, shapes.applyScreenShape(db, { ...device, screen_width: 1920, screen_height: 1080 }, items));
  assert.equal(land[0].widget_id, map[base[0]]);
});

test('a translation approved before shape variants were translated still shows the right language', () => {
  const { db, srcDeck, base } = setup();
  const map = tr.approve(db, { row: db.prepare("SELECT * FROM sign_translations WHERE id = 't1'").get(), srcDeck, userId: 'u1' });
  // What an older approval stored: base widgets only.
  db.prepare("UPDATE sign_translations SET widget_map = ? WHERE id = 't1'").run(JSON.stringify({ [base[0]]: map[base[0]], [base[1]]: map[base[1]] }));
  tr.setScreenLanguage(db, { deviceId: 'dev-p', workspaceId: WS, mode: 'fixed', langs: ['de'] });
  const device = { id: 'dev-p', workspace_id: WS, screen_width: 1080, screen_height: 1920 };
  const out = tr.applyScreenLanguage(db, 'dev-p', WS, shapes.applyScreenShape(db, device, [{ widget_id: base[0], widget_type: 'slide' }]));
  assert.equal(out[0].widget_id, map[base[0]], 'German, in the main layout until it is approved again');
});
