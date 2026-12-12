'use strict';

/*
 * #1093: one slide deck, a layout per screen shape, sharing its content.
 *
 *   - normalize: the shapes map is whitelisted, clamped and limited like the rest of the document
 *   - render: a shape moves boxes only, and a deck without shapes renders exactly as before
 *   - publish: one variant widget per slide per extra shape, recorded and cleaned up like base widgets
 *   - playback: applyScreenShape picks the closest shape (portrait screens included) within tolerance
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const deckLib = require('../lib/slide-deck');
const R = require('../lib/slide-render');
const shapes = require('../lib/slide-shapes');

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
  `);
  return db;
}

const slide = (id, words = 'Hello') => ({
  id, name: id, dwell_sec: 8,
  template: { background: '#101820', elements: [
    { slot: 'head', kind: 'head', box: { x: 5, y: 40, w: 60 }, style: { size_cqw: 6 } },
    { slot: 'logo', kind: 'body', box: { x: 70, y: 5, w: 20, h: 10 } },
  ] },
  fields: { head: words, logo: 'ACME' },
});

const deckRow = (over = {}) => ({ id: 'd1', workspace_id: 'ws-a', name: 'Board', playlist_id: null, ...over });

const pub = (db, doc, deck = deckRow(), prior = {}) => deckLib.publishDeck(db, {
  deck, doc, userId: 'u1', playlistId: deck.playlist_id,
  publishedWidgetIds: prior.ids || [], publishedVariants: prior.variants || {},
});

// ===== normalize =====

test('normalize: a deck without shapes keeps its exact stored shape (no shapes key)', () => {
  const n = deckLib.normalizeDeck({ slides: [slide('s1')] });
  assert.equal(Object.prototype.hasOwnProperty.call(n, 'shapes'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(deckLib.normalizeDeck({ slides: [slide('s1')], shapes: {} }), 'shapes'), false);
});

test('normalize: shapes are whitelisted, clamped and limited', () => {
  const n = deckLib.normalizeDeck({
    aspect: '16:9',
    slides: [slide('s1')],
    shapes: {
      '9:16': { slides: {
        s1: { elements: {
          head: { x: 999, y: -999, w: 0, h: 50, hidden: 'yes', evil: '<script>' },
          logo: { hidden: true },
          nope: { x: 1 },                              // not a slot of this slide
        } },
        ghost: { elements: { head: { x: 1 } } },       // not a slide of this deck
      }, extra: 1 },
      '16:9': { slides: {} },                          // the main shape is not an extra
      'bogus': { slides: {} },                         // not a shape the editor offers
      '64:8': { slides: { s1: { elements: { head: { x: '5' } } } } },   // custom, string number ignored
      '1:1': {}, '4:3': {}, '21:9': {},                // 5th valid extra is over the limit
    },
  });
  assert.deepEqual(Object.keys(n.shapes), ['9:16', '64:8', '1:1', '4:3']);
  assert.equal(Object.keys(n.shapes).length, deckLib.MAX_EXTRA_SHAPES);
  assert.deepEqual(n.shapes['9:16'], { slides: { s1: { elements: {
    head: { x: 150, y: -50, w: 0.5, h: 50 },
    logo: { hidden: true },
  } } } });
  assert.deepEqual(n.shapes['64:8'], { slides: {} });
  assert.deepEqual(n.shapes['1:1'], { slides: {} });
});

test('normalize: garbage shapes never break the deck', () => {
  for (const bad of [null, 'x', 7, [], [{ a: 1 }], { '9:16': null }, { '9:16': { slides: [] } }, { '9:16': { slides: { s1: null } } }]) {
    const n = deckLib.normalizeDeck({ slides: [slide('s1')], shapes: bad });
    assert.equal(n.slides.length, 1);
  }
});

// ===== render =====

test('render: no shape renders byte for byte as before', () => {
  const cfg = { template: slide('s1').template, fields: slide('s1').fields };
  const plain = R.renderSlideHtml(cfg);
  assert.equal(R.renderSlideHtml(cfg, {}), plain);
  assert.equal(R.renderSlideHtml(cfg, { shape: null }), plain);
  // A shape with an unusable aspect is ignored rather than half-applied.
  assert.equal(R.renderSlideHtml(cfg, { shape: { aspect: 'nope', elements: { head: { x: 1 } } } }), plain);
});

test('render: a shape moves boxes, hides elements, and keeps the content', () => {
  const cfg = { template: slide('s1').template, fields: slide('s1').fields };
  const shape = { aspect: '9:16', elements: { head: { x: 10, y: 20, w: 80 }, logo: { hidden: true } } };
  const shaped = R.applyShapeLayout(cfg, shape);
  assert.equal(shaped.template.aspect, '9:16');
  assert.equal(shaped.template.elements.length, 1);
  assert.deepEqual(shaped.template.elements[0].box, { x: 10, y: 20, w: 80 });
  assert.equal(shaped.fields.head, 'Hello');
  // The input is not mutated.
  assert.equal(cfg.template.elements.length, 2);
  assert.deepEqual(cfg.template.elements[0].box, { x: 5, y: 40, w: 60 });

  const html = R.renderSlideHtml(cfg, { shape });
  assert.equal(html, R.renderSlideHtml(shaped));
  assert.notEqual(html, R.renderSlideHtml(cfg));
  assert.match(html, /Hello/);
  assert.doesNotMatch(html, /ACME/);
});

test('render: an element with no override keeps its main box', () => {
  const cfg = { template: slide('s1').template, fields: slide('s1').fields };
  const shaped = R.applyShapeLayout(cfg, { aspect: '1:1', elements: { head: { y: 70 } } });
  assert.deepEqual(shaped.template.elements[0].box, { x: 5, y: 70, w: 60 });
  assert.deepEqual(shaped.template.elements[1].box, { x: 70, y: 5, w: 20, h: 10 });
});

// ===== publish =====

test('publish: a deck without shapes publishes exactly as before', () => {
  const a = freshDb(); const b = freshDb();
  const doc = { slides: [slide('s1'), slide('s2', 'Two')] };
  const outA = pub(a, doc);
  const outB = pub(b, { ...doc, shapes: { '9:16': { slides: { s1: { elements: { head: { x: 1 } } } } } } });
  assert.deepEqual(outA.publishedVariants, {});
  assert.equal(outA.removedVariants, 0);
  assert.equal(a.prepare('SELECT COUNT(*) n FROM widgets').get().n, 2);
  // The base widgets of a deck WITH shapes are the very same configs: shapes never leak into them.
  const cfgs = (db) => db.prepare('SELECT config FROM widgets WHERE id IN (SELECT widget_id FROM playlist_items) ORDER BY config').all().map((r) => r.config);
  assert.deepEqual(cfgs(a), cfgs(b));
  for (const c of cfgs(a)) assert.doesNotMatch(c, /shapes/);
});

test('publish: one variant per slide per extra shape, with that shape baked in and not in the playlist', () => {
  const db = freshDb();
  const doc = { aspect: '16:9', slides: [slide('s1'), slide('s2', 'Two')],
    shapes: { '9:16': { slides: { s1: { elements: { head: { x: 10, y: 60, w: 80 }, logo: { hidden: true } } } } }, '1:1': {} } };
  const out = pub(db, doc);
  assert.deepEqual(Object.keys(out.publishedVariants).sort(), ['1:1', '9:16']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM widgets').get().n, 6);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM playlist_items').get().n, 2, 'variants must not join the playlist');

  const s1 = out.doc.slides[0];
  const vId = out.publishedVariants['9:16'][s1.widget_id];
  const v = db.prepare('SELECT * FROM widgets WHERE id = ?').get(vId);
  assert.equal(v.workspace_id, 'ws-a');
  assert.equal(v.widget_type, 'slide');
  const cfg = JSON.parse(v.config);
  assert.equal(cfg.template.aspect, '9:16');
  assert.equal(cfg.template.elements.length, 1);
  assert.deepEqual(cfg.template.elements[0].box, { x: 10, y: 60, w: 80 });
  assert.equal(cfg.fields.head, 'Hello');
  // A slide with no overrides in a shape plays its main boxes at that shape.
  const sq = JSON.parse(db.prepare('SELECT config FROM widgets WHERE id = ?').get(out.publishedVariants['1:1'][s1.widget_id]).config);
  assert.equal(sq.template.aspect, '1:1');
  assert.equal(sq.template.elements.length, 2);
});

test('publish: republish reuses variants, bumps only what changed, and removes dropped shapes', () => {
  const db = freshDb();
  const deck = deckRow();
  const doc = { slides: [slide('s1'), slide('s2')], shapes: { '9:16': {}, '1:1': {} } };
  const first = pub(db, doc, deck);
  deck.playlist_id = first.playlistId;
  const prior = { ids: first.publishedWidgetIds, variants: first.publishedVariants };

  // Unchanged: same ids, no changes reported, no new rows.
  const again = pub(db, first.doc, deck, prior);
  assert.deepEqual(again.publishedVariants, first.publishedVariants);
  assert.deepEqual(again.changedWidgetIds, []);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM widgets').get().n, 6);

  // Move an element in 9:16 only: that variant changes, the base is reported so its screens are pushed.
  const moved = JSON.parse(JSON.stringify(first.doc));
  moved.shapes['9:16'].slides = { s1: { elements: { head: { x: 33 } } } };
  const third = pub(db, moved, deck, { ids: again.publishedWidgetIds, variants: again.publishedVariants });
  assert.deepEqual(third.publishedVariants, first.publishedVariants);
  assert.deepEqual(third.changedWidgetIds, [first.doc.slides[0].widget_id]);

  // Drop the 1:1 shape: its two variants are deleted, 9:16 stays.
  const fewer = JSON.parse(JSON.stringify(moved));
  delete fewer.shapes['1:1'];
  const fourth = pub(db, fewer, deck, { ids: third.publishedWidgetIds, variants: third.publishedVariants });
  assert.deepEqual(Object.keys(fourth.publishedVariants), ['9:16']);
  assert.equal(fourth.removedVariants, 2);
  for (const id of Object.values(first.publishedVariants['1:1'])) {
    assert.equal(db.prepare('SELECT COUNT(*) n FROM widgets WHERE id = ?').get(id).n, 0);
  }

  // Remove a slide: its variant goes with it.
  const oneSlide = { ...fewer, slides: [fewer.slides[0]] };
  const fifth = pub(db, oneSlide, deck, { ids: fourth.publishedWidgetIds, variants: fourth.publishedVariants });
  assert.equal(Object.keys(fifth.publishedVariants['9:16']).length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM widgets').get().n, 2);
});

test('publish: a variant someone added to a playlist by hand is not deleted', () => {
  const db = freshDb();
  const deck = deckRow();
  const first = pub(db, { slides: [slide('s1')], shapes: { '9:16': {} } }, deck);
  const vId = Object.values(first.publishedVariants['9:16'])[0];
  db.prepare("INSERT INTO playlist_items (playlist_id, widget_id, sort_order) VALUES ('other', ?, 0)").run(vId);
  deck.playlist_id = first.playlistId;
  const out = pub(db, { slides: first.doc.slides }, deck, { ids: first.publishedWidgetIds, variants: first.publishedVariants });
  assert.deepEqual(out.publishedVariants, {});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM widgets WHERE id = ?').get(vId).n, 1);
});

test('publish: a forged prior record cannot delete another workspace\'s widget', () => {
  const db = freshDb();
  db.prepare("INSERT INTO widgets (id, widget_type, name, config, created_at, updated_at, workspace_id) VALUES ('foreign', 'slide', 'x', '{}', 1, 1, 'ws-b')").run();
  pub(db, { slides: [slide('s1')] }, deckRow(), { variants: { '9:16': { whatever: 'foreign' } } });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM widgets WHERE id = 'foreign'").get().n, 1);
  // Nor be reused as a variant: a fresh one is made in this workspace.
  const out = pub(freshDb(), { slides: [slide('s1')], shapes: { '9:16': {} } }, deckRow(), { variants: { '9:16': {} } });
  assert.ok(Object.values(out.publishedVariants['9:16'])[0] !== 'foreign');
});

test('variantIds and dropVariantWidget read the stored record defensively', () => {
  assert.deepEqual(deckLib.variantIds('not json'), []);
  assert.deepEqual(deckLib.variantIds('{"9:16":{"a":"v1","b":7},"1:1":null}'), ['v1']);
});

// ===== playback =====

test('pickShape: closest shape within tolerance, main layout otherwise', () => {
  const p = shapes.pickShape;
  assert.equal(p(9 / 16, '16:9', ['9:16']), '9:16');
  assert.equal(p(1080 / 1920, '16:9', ['9:16', '1:1']), '9:16');
  assert.equal(p(16 / 9, '16:9', ['9:16']), null, 'a landscape screen keeps the main layout');
  assert.equal(p(10 / 16, '16:9', ['9:16']), '9:16', '10:16 is within tolerance of 9:16');
  assert.equal(p(1, '16:9', ['9:16']), null, 'a square screen is not close enough to 9:16');
  assert.equal(p(1280 / 1024, '16:9', ['9:16', '4:3']), '4:3', 'a 5:4 screen gets the 4:3 layout');
  assert.equal(p(1, '16:9', ['4:3']), null, 'a 1:1 screen is too far from 4:3');
  assert.equal(p(21 / 9, '16:9', ['4:1']), null, '21:9 is nearer to 16:9 than to 4:1');
  assert.equal(p(NaN, '16:9', ['9:16']), null);
});

test('screenRatio: a portrait setting turns a landscape panel, never twice', () => {
  assert.equal(shapes.screenRatio({ screen_width: 1920, screen_height: 1080, orientation: 'portrait' }), 1080 / 1920);
  assert.equal(shapes.screenRatio({ screen_width: 1080, screen_height: 1920, orientation: 'portrait' }), 1080 / 1920);
  assert.equal(shapes.screenRatio({ screen_width: 1080, screen_height: 1920, orientation: 'landscape' }), 1080 / 1920);
  assert.equal(shapes.screenRatio({ orientation: 'portrait-flipped' }), 9 / 16);
  assert.equal(shapes.screenRatio({}), 16 / 9);
});

test('applyScreenShape: swaps slide items on a portrait screen, leaves others and other screens alone', () => {
  const db = freshDb();
  const out = pub(db, { slides: [slide('s1'), slide('s2')], shapes: { '9:16': {} } });
  db.prepare('INSERT INTO slide_decks (id, workspace_id, name, doc, published_variants) VALUES (?,?,?,?,?)')
    .run('d1', 'ws-a', 'Board', JSON.stringify(out.doc), JSON.stringify(out.publishedVariants));
  const [w1, w2] = out.publishedWidgetIds;
  const items = [{ widget_id: w1, duration_sec: 8 }, { content_id: 'c1' }, { widget_id: w2 }];

  const portrait = { workspace_id: 'ws-a', screen_width: 1920, screen_height: 1080, orientation: 'portrait' };
  const got = shapes.applyScreenShape(db, portrait, items);
  assert.equal(got[0].widget_id, out.publishedVariants['9:16'][w1]);
  assert.equal(got[0].duration_sec, 8, 'item settings are kept');
  assert.match(got[0].widget_config, /"aspect":"9:16"/);
  assert.ok(got[0].widget_rev);
  assert.equal(got[1], items[1]);
  assert.equal(got[2].widget_id, out.publishedVariants['9:16'][w2]);

  const landscape = { workspace_id: 'ws-a', screen_width: 1920, screen_height: 1080, orientation: 'landscape' };
  assert.deepEqual(shapes.applyScreenShape(db, landscape, items), items);
  // Another workspace's screen never sees this deck's variants.
  assert.deepEqual(shapes.applyScreenShape(db, { ...portrait, workspace_id: 'ws-b' }, items), items);
});

test('applyScreenShape: a zoned item uses the zone\'s own shape; walls and unknown zones are left alone', () => {
  const db = freshDb();
  const out = pub(db, { aspect: '16:9', slides: [slide('s1')], shapes: { '9:16': {} } });
  db.prepare('INSERT INTO slide_decks (id, workspace_id, name, doc, published_variants, published_aspect) VALUES (?,?,?,?,?,?)')
    .run('d1', 'ws-a', 'Board', JSON.stringify(out.doc), JSON.stringify(out.publishedVariants), '16:9');
  db.prepare("INSERT INTO layout_zones (id, layout_id, width_percent, height_percent) VALUES ('banner', 'l', 100, 30), ('full', 'l', 100, 100), ('flat', 'l', 100, 0)").run();
  const [w1] = out.publishedWidgetIds;
  const v1 = out.publishedVariants['9:16'][w1];
  const portrait = { workspace_id: 'ws-a', screen_width: 1080, screen_height: 1920, orientation: 'portrait' };

  // 1080x1920 with a 100% x 30% zone is 1080:576, landscape: the main layout stays.
  const banner = [{ widget_id: w1, zone_id: 'banner' }];
  assert.deepEqual(shapes.applyScreenShape(db, portrait, banner), banner);
  // The same deck filling the screen in a zone gets the 9:16 variant.
  assert.equal(shapes.applyScreenShape(db, portrait, [{ widget_id: w1, zone_id: 'full' }])[0].widget_id, v1);
  // No zone (null or empty) is the whole screen.
  assert.equal(shapes.applyScreenShape(db, portrait, [{ widget_id: w1, zone_id: null }])[0].widget_id, v1);
  assert.equal(shapes.applyScreenShape(db, portrait, [{ widget_id: w1, zone_id: '' }])[0].widget_id, v1);
  // Both in one payload: each item gets its own answer.
  const mixed = shapes.applyScreenShape(db, portrait, [{ widget_id: w1, zone_id: 'banner' }, { widget_id: w1, zone_id: 'full' }]);
  assert.deepEqual(mixed.map((x) => x.widget_id), [w1, v1]);
  // An unknown zone, or one without a size, is left as published.
  const ghost = [{ widget_id: w1, zone_id: 'ghost' }, { widget_id: w1, zone_id: 'flat' }];
  assert.deepEqual(shapes.applyScreenShape(db, portrait, ghost), ghost);
  // A video-wall member plays the wall canvas: never swapped.
  const items = [{ widget_id: w1 }];
  assert.equal(shapes.applyScreenShape(db, { ...portrait, wall_id: 'wall1' }, items), items);
});

test('applyScreenShape: the main shape is the PUBLISHED one, not the saved document', () => {
  const db = freshDb();
  const out = pub(db, { aspect: '16:9', slides: [slide('s1')], shapes: { '9:16': {} } });
  // The saved doc now says main 9:16 (an unpublished edit); what was published still says 16:9.
  db.prepare('INSERT INTO slide_decks (id, workspace_id, name, doc, published_variants, published_aspect) VALUES (?,?,?,?,?,?)')
    .run('d1', 'ws-a', 'Board', JSON.stringify({ aspect: '9:16', slides: [] }), JSON.stringify(out.publishedVariants), out.publishedAspect);
  assert.equal(out.publishedAspect, '16:9');
  const [w1] = out.publishedWidgetIds;
  const got = shapes.applyScreenShape(db, { workspace_id: 'ws-a', screen_width: 1080, screen_height: 1920 }, [{ widget_id: w1 }]);
  assert.equal(got[0].widget_id, out.publishedVariants['9:16'][w1]);
});

test('applyScreenShape: total, any failure returns the items as published', () => {
  const items = [{ widget_id: 'w' }];
  assert.equal(shapes.applyScreenShape(null, { workspace_id: 'ws' }, items), items);
  assert.equal(shapes.applyScreenShape(new Database(':memory:'), { workspace_id: 'ws' }, items), items, 'no table');
  const db = freshDb();
  db.prepare("INSERT INTO slide_decks (id, workspace_id, name, doc, published_variants) VALUES ('d', 'ws', 'x', 'nope', '{\"9:16\":{\"w\":\"gone\"}}')").run();
  assert.deepEqual(shapes.applyScreenShape(db, { workspace_id: 'ws', screen_width: 1080, screen_height: 1920 }, items), items, 'variant widget missing');
  assert.equal(shapes.applyScreenShape(db, null, items), items);
  assert.deepEqual(shapes.applyScreenShape(db, { workspace_id: 'ws' }, []), []);
});
