'use strict';

/*
 * "Transparent background" on a slide (slide editor), for overlay banners: a slide in a top zone
 * over a slideshow.
 *
 *   - the stored field is the boolean `true` or absent, so a deck without it keeps its exact shape;
 *   - the rendered page drops the stage colour and the black letterbox when it is on, and a slide
 *     without it renders byte-for-byte as before (players cache the page by widget_rev);
 *   - the payload carries the EFFECTIVE flag: the item's own tick OR the slide's setting, worked out
 *     from the widget's CURRENT config when the payload is built (lib/backgrounds.js), so toggling it
 *     and republishing the deck reaches a screen that plays the slide through another playlist,
 *     without that playlist being republished;
 *   - zone items, campaign zones and the playlist preview carry it too.
 */

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-slide-clear-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Server } = require('socket.io');
const { db } = require('../db/database');
const setupDeviceSocket = require('../ws/deviceSocket');
const playlists = require('../routes/playlists');
const slideDecks = require('../routes/slide-decks');
const deckLib = require('../lib/slide-deck');
const slideRender = require('../lib/slide-render');
const bg = require('../lib/backgrounds');
const commandQueue = require('../lib/command-queue');

let io, srv;
const W = {};
const uid = (p) => `${p}-${crypto.randomUUID()}`;
const CAPS = JSON.stringify(['playback.video', 'playback.image', 'playback.widget', 'playback.zones', 'layout.campaign']);

const TEMPLATE = {
  background: '#123456',
  elements: [{ slot: 'headline', kind: 'headline', box: { x: 5, y: 10, w: 90 }, style: { color: '#FFFFFF', size_cqw: 5 } }],
};
const FIELDS = { headline: 'Today: free coffee' };

function playlist(name) {
  const id = uid('pl');
  db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name, status) VALUES (?, ?, ?, ?, 'draft')").run(id, W.user, W.ws, name);
  return id;
}
let order = 0;
function item(pl, cols) {
  const r = db.prepare(`INSERT INTO playlist_items (playlist_id, content_id, widget_id, zone_id, sort_order, duration_sec, layout_ref_id, transparent_bg)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(pl, cols.content || null, cols.widget || null, cols.zone || null, ++order, cols.dur || 10, cols.layout || null, cols.clear ? 1 : null);
  for (const [zid, pid] of Object.entries(cols.sources || {})) db.prepare('INSERT INTO playlist_item_zone_sources (item_id, zone_id, playlist_id) VALUES (?, ?, ?)').run(r.lastInsertRowid, zid, pid);
  return r.lastInsertRowid;
}
function device(name, cols = {}) {
  const id = uid('d');
  db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, playlist_id, playlist_source, capabilities, orientation, layout_id, reported_timezone)
              VALUES (?, ?, ?, ?, ?, 'online', ?, 'device', ?, 'landscape', ?, 'UTC')`)
    .run(id, W.user, W.ws, name, crypto.randomBytes(3).toString('hex'), cols.playlist, cols.caps === undefined ? CAPS : cols.caps, cols.layout || null);
  return id;
}
function layout(name, zones) {
  const id = uid('L');
  db.prepare('INSERT INTO layouts (id, user_id, workspace_id, name, width, height) VALUES (?, ?, ?, ?, 1920, 1080)').run(id, W.user, W.ws, name);
  const z = {};
  zones.forEach(([n, x, y, w, h], i) => {
    const zid = uid('z');
    db.prepare('INSERT INTO layout_zones (id, layout_id, name, x_percent, y_percent, width_percent, height_percent, z_index, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(zid, id, n, x, y, w, h, i, i);
    z[n] = zid;
  });
  return { id, zones: z };
}
const payload = (id) => setupDeviceSocket.buildPlaylistPayloadUnchecked(id);
const snapshotText = (pl) => db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(pl).published_snapshot;
const widgetRow = (id) => ({ ...db.prepare('SELECT * FROM widgets WHERE id = ?').get(id) });
const fakeReq = () => ({ user: { id: W.user }, app: { get: (k) => (k === 'io' ? io : undefined) } });

/** Save the deck's document with the slide's setting on or off, then publish the deck. */
function setSlideClear(on) {
  const deck = db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(W.deck);
  const doc = JSON.parse(deck.doc);
  if (on) doc.slides[0].template.transparent_bg = true; else delete doc.slides[0].template.transparent_bg;
  db.prepare('UPDATE slide_decks SET doc = ? WHERE id = ?').run(JSON.stringify(deckLib.normalizeDeck(doc)), W.deck);
  // Publish stamps updated_at in whole seconds: start from 1 so a changed config visibly moves it.
  db.prepare('UPDATE widgets SET updated_at = 1 WHERE id = ?').run(W.slideWidget || '');
  return slideDecks.publishDeckNow(db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(W.deck), fakeReq());
}

before(() => {
  W.user = uid('u');
  db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(W.user, `${W.user}@x.test`, 'C', 'x');
  W.org = uid('o');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(W.org, 'Org', W.user);
  W.ws = uid('ws');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(W.ws, W.org, 'A');
  srv = http.createServer(); io = new Server(srv); setupDeviceSocket(io);

  // A one-slide deck, published: its slide widget is the banner.
  W.deck = uid('deck');
  const doc = deckLib.normalizeDeck({ slides: [{ id: 'banner', name: 'Banner', dwell_sec: 10, template: TEMPLATE, fields: FIELDS }] });
  db.prepare('INSERT INTO slide_decks (id, workspace_id, user_id, name, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)')
    .run(W.deck, W.ws, W.user, 'Banner deck', JSON.stringify(doc));
  setSlideClear(false);
  W.slideWidget = JSON.parse(db.prepare('SELECT doc FROM slide_decks WHERE id = ?').get(W.deck).doc).slides[0].widget_id;
  assert.ok(W.slideWidget, 'publish gave the slide a widget');

  // A clock widget, for the item tick on its own.
  W.clock = uid('w');
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, ?, ?, 'clock', 'Clock', '{}')").run(W.clock, W.user, W.ws);
  W.img = uid('c');
  db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type) VALUES (?, ?, ?, 'bg.jpg', '/uploads/bg.jpg', 'image/jpeg')").run(W.img, W.user, W.ws);

  // A separate "overlay" playlist that plays the slide by hand (not the deck's own playlist):
  // full-screen photo underneath, the banner slide on top, plus a ticked clock and a ticked slide.
  W.layout = layout('Overlay', [['Full', 0, 0, 100, 100], ['Banner', 0, 0, 100, 15]]);
  W.P = playlist('Overlay');
  item(W.P, { content: W.img, zone: W.layout.zones.Full });
  item(W.P, { widget: W.slideWidget, zone: W.layout.zones.Banner });
  item(W.P, { widget: W.clock, clear: true });
  playlists.publishPlaylist(W.P, null);
  W.dev = device('overlay-screen', { playlist: W.P, layout: W.layout.id });
});
after(() => {
  try { io.close(); } catch { /* */ }
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

// ------------------------------------------------------------------ the stored field

test('the stored field is boolean true or absent; anything else is dropped', () => {
  const norm = (v) => deckLib.normalizeDeck({ slides: [{ id: 's', template: { ...TEMPLATE, transparent_bg: v }, fields: FIELDS }] }).slides[0].template;
  assert.equal(norm(true).transparent_bg, true);
  for (const v of [false, 'true', 1, '1', 'on', {}, [], null, undefined]) {
    assert.equal('transparent_bg' in norm(v), false, `dropped: ${JSON.stringify(v)}`);
  }
  const plain = deckLib.normalizeDeck({ slides: [{ id: 's', template: TEMPLATE, fields: FIELDS }] });
  assert.equal(JSON.stringify(plain).includes('transparent'), false, 'a slide without it keeps its exact stored shape');
  assert.equal('transparent' in slideRender.normalizeSlide({ template: TEMPLATE, fields: FIELDS }), false);
  assert.equal(slideRender.normalizeSlide({ template: { ...TEMPLATE, transparent_bg: true } }).transparent, true);
});

test('lib/backgrounds reads the same strict field from a widget config', () => {
  const cfg = (v) => JSON.stringify({ template: { ...TEMPLATE, transparent_bg: v }, fields: {} });
  assert.equal(bg.slideTransparent('slide', cfg(true)), true);
  assert.equal(bg.slideTransparent('slide', JSON.parse(cfg(true))), true, 'object or text');
  for (const v of [false, 'true', 1]) assert.equal(bg.slideTransparent('slide', cfg(v)), false, JSON.stringify(v));
  assert.equal(bg.slideTransparent('clock', cfg(true)), false, 'slides only');
  for (const c of [null, '', '{', '{"template":null}', '[]']) assert.equal(bg.slideTransparent('slide', c), false, String(c));
  const it = { widget_id: 'w' };
  bg.applySlideTransparent(it, 'slide', cfg(false));
  assert.equal('transparent_bg' in it, false, 'nothing added when off');
  const ticked = { widget_id: 'w', transparent_bg: 1 };
  bg.applySlideTransparent(ticked, 'slide', cfg(false));
  assert.equal(ticked.transparent_bg, 1, 'never clears the item\'s own tick');
});

// ------------------------------------------------------------------ the rendered page

test('the page drops the stage colour and the letterbox when on, and keeps the photo', () => {
  const opts = { resolveImage: (id) => `/uploads/${id}.jpg` };
  const on = slideRender.renderSlideHtml({ template: { ...TEMPLATE, transparent_bg: true, background_content_id: 'pic' }, fields: FIELDS }, opts);
  const off = slideRender.renderSlideHtml({ template: { ...TEMPLATE, background_content_id: 'pic' }, fields: FIELDS }, opts);
  assert.match(on, /html,body \{ margin:0; height:100%; overflow:hidden; background:transparent; \}/);
  assert.match(on, /\.stage \{[^}]*background:transparent; container-type:size; \}/);
  assert.ok(!on.includes('#123456'), 'the slide colour is not painted');
  assert.ok(on.includes('class="bg"'), 'a photo set on the slide still shows');
  // The ONLY difference: the two background values.
  assert.equal(on.replace('background:transparent; }', 'background:#000; }').replace('background:transparent; container-type', 'background:#123456; container-type'), off);
});

test('a slide without the setting renders byte for byte as it did (false or a non-boolean too)', () => {
  const base = slideRender.renderSlideHtml({ template: TEMPLATE, fields: FIELDS });
  assert.match(base, /background:#000; \}/);
  assert.match(base, /background:#123456; container-type:size;/);
  for (const v of [false, 'true', 1, null]) {
    assert.equal(slideRender.renderSlideHtml({ template: { ...TEMPLATE, transparent_bg: v }, fields: FIELDS }), base, JSON.stringify(v));
  }
});

test('a11y: text on a see-through slide is "unverified", not measured against the hidden colour', () => {
  const { checkSlide } = require('../lib/a11y/slides');
  const L = require('../lib/a11y/legibility');
  const sz = L.screenSize(55, 1920, 1080);
  const VIEW = { distanceM: 3, widthMm: sz.widthMm, heightMm: sz.heightMm, pxW: 1920, pxH: 1080 };
  // Near-black text on a black slide: a contrast error, unless the slide is see-through.
  const dark = { background: '#000000', elements: [{ slot: 'h', kind: 'headline', box: { x: 5, y: 10, w: 90 }, style: { color: '#111111', size_cqw: 8 } }] };
  const codes = (tpl) => checkSlide({ template: tpl, fields: { h: 'Hello' } }, VIEW).map((i) => i.code);
  assert.ok(codes(dark).includes('contrast'));
  const on = checkSlide({ template: { ...dark, transparent_bg: true }, fields: { h: 'Hello' } }, VIEW);
  assert.equal(on.some((i) => i.code === 'contrast'), false);
  assert.ok(on.some((i) => i.code === 'contrast_unverified' && i.values.why === 'transparent'));
});

// ------------------------------------------------------------------ the payload

const slideItem = (p) => p.assignments.find((a) => a.widget_id === W.slideWidget);
const clockItem = (p) => p.assignments.find((a) => a.widget_id === W.clock);

test('off: the slide item carries no flag; the item tick alone still does', () => {
  const p = payload(W.dev);
  assert.equal('transparent_bg' in slideItem(p), false);
  assert.equal(clockItem(p).transparent_bg, 1, 'item flag alone');
  assert.equal(p.assignments.find((a) => a.content_id === W.img).transparent_bg, undefined);
});

test('on: toggling the slide and publishing the deck bumps the rev, pushes, and flags the item, with no republish of the overlay playlist', () => {
  const snapBefore = snapshotText(W.P);
  const pushed = [];
  const orig = commandQueue.queueOrEmitPlaylistUpdate;
  commandQueue.queueOrEmitPlaylistUpdate = (ns, id) => { pushed.push(id); };
  let out;
  try { out = setSlideClear(true); } finally { commandQueue.queueOrEmitPlaylistUpdate = orig; }

  assert.deepEqual(out.changedWidgetIds, [W.slideWidget]);
  assert.ok(widgetRow(W.slideWidget).updated_at > 1, 'widget_rev moved');
  assert.equal(JSON.parse(widgetRow(W.slideWidget).config).template.transparent_bg, true, 'stored in the widget config');
  assert.ok(pushed.includes(W.dev), 'the overlay screen (another playlist) was pushed');
  assert.equal(snapshotText(W.P), snapBefore, 'the overlay playlist was not republished');

  const p = payload(W.dev);
  assert.equal(slideItem(p).transparent_bg, 1, 'effective flag from the slide');
  assert.equal(clockItem(p).transparent_bg, 1);
  assert.equal(p.assignments.find((a) => a.content_id === W.img).transparent_bg, undefined, 'the photo underneath is untouched');
  assert.equal(slideItem(p).zone_id, W.layout.zones.Banner, 'a zone item carries it');
});

test('both: the item tick and the slide setting together give 1', () => {
  db.prepare('UPDATE playlist_items SET transparent_bg = 1 WHERE playlist_id = ? AND widget_id = ?').run(W.P, W.slideWidget);
  playlists.publishPlaylist(W.P, null);
  assert.equal(slideItem(payload(W.dev)).transparent_bg, 1);
  db.prepare('UPDATE playlist_items SET transparent_bg = NULL WHERE playlist_id = ? AND widget_id = ?').run(W.P, W.slideWidget);
  playlists.publishPlaylist(W.P, null);
});

test('the deck\'s own playlist, a campaign zone and the preview carry it too', () => {
  const deckPl = db.prepare('SELECT playlist_id FROM slide_decks WHERE id = ?').get(W.deck).playlist_id;
  const onDeck = device('deck-screen', { playlist: deckPl });
  assert.equal(payload(onDeck).assignments[0].transparent_bg, 1);

  // A campaign: a layout step whose Banner zone plays the deck's playlist.
  const C = playlist('Campaign');
  item(C, { layout: W.layout.id, dur: 30, sources: { [W.layout.zones.Banner]: deckPl } });
  item(C, { content: W.img, zone: W.layout.zones.Full });
  playlists.publishPlaylist(C, null);
  const step = payload(device('campaign-screen', { playlist: C })).campaign.steps[0];
  assert.equal(step.zones[W.layout.zones.Banner][0].widget_id, W.slideWidget);
  assert.equal(step.zones[W.layout.zones.Banner][0].transparent_bg, 1, 'campaign zone item');

  const prev = playlists.previewPayload(db.prepare('SELECT * FROM playlists WHERE id = ?').get(W.P), 'landscape');
  assert.equal(prev.assignments.find((a) => a.widget_id === W.slideWidget).transparent_bg, 1, 'playlist preview');
  const prevC = playlists.previewPayload(db.prepare('SELECT * FROM playlists WHERE id = ?').get(C), 'landscape');
  assert.equal(prevC.campaign.steps[0].zones[W.layout.zones.Banner][0].transparent_bg, 1, 'campaign preview');
});

test('off again: the flag goes with the next deck publish, still with no republish', () => {
  const snapBefore = snapshotText(W.P);
  setSlideClear(false);
  assert.equal(snapshotText(W.P), snapBefore);
  const p = payload(W.dev);
  assert.equal('transparent_bg' in slideItem(p), false);
  assert.equal(clockItem(p).transparent_bg, 1, 'the clock keeps its own tick');
  const prev = playlists.previewPayload(db.prepare('SELECT * FROM playlists WHERE id = ?').get(W.P), 'landscape');
  assert.equal('transparent_bg' in prev.assignments.find((a) => a.widget_id === W.slideWidget), false);
});

test('an unchanged deck republish changes no widget and pushes nothing extra', () => {
  const pushed = [];
  const orig = commandQueue.queueOrEmitPlaylistUpdate;
  commandQueue.queueOrEmitPlaylistUpdate = (ns, id) => { pushed.push(id); };
  let out;
  try {
    out = slideDecks.publishDeckNow(db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(W.deck), fakeReq());
  } finally { commandQueue.queueOrEmitPlaylistUpdate = orig; }
  assert.deepEqual(out.changedWidgetIds, []);
  assert.equal(pushed.includes(W.dev), false);
});

// ------------------------------------------------------------------ the editors (static)

test('the slide editor has the option and the playlist row locks its tick when the slide sets it', () => {
  const root = path.join(__dirname, '..', '..', 'frontend', 'js');
  const slides = fs.readFileSync(path.join(root, 'views', 'slides.js'), 'utf8');
  const pls = fs.readFileSync(path.join(root, 'views', 'playlists.js'), 'utf8');
  const en = fs.readFileSync(path.join(root, 'i18n', 'en.js'), 'utf8');
  assert.match(slides, /id="sBgClear"/);
  assert.match(slides, /s\.template\.transparent_bg = true/);
  assert.match(slides, /id="sBg"[^>]*\$\{slideIsTransparent\(s\) \? ' disabled' : ''\}/, 'the colour picker is disabled when on');
  assert.match(pls, /function slideSetsTransparent\(item\)/);
  assert.match(pls, /<input type="checkbox" checked disabled>/);
  for (const k of ['slides.slide.transparent', 'slides.slide.transparent_note', 'playlist.transparent_bg_from_slide', 'playlist.transparent_bg_from_slide_hint']) {
    assert.ok(en.includes(`'${k}':`), k);
  }
});

// ------------------------------------------------------------------ review follow-ups

test('a screen playing the slide through a campaign ZONE SOURCE that is not the deck\'s playlist is pushed on deck publish', () => {
  // P2: a hand-made banner playlist holding the slide; C: a campaign whose Banner zone plays P2.
  const P2 = playlist('Banner loop');
  item(P2, { widget: W.slideWidget });
  playlists.publishPlaylist(P2, null);
  const C = playlist('Campaign via P2');
  item(C, { layout: W.layout.id, dur: 30, sources: { [W.layout.zones.Banner]: P2 } });
  playlists.publishPlaylist(C, null);
  const D = device('campaign-p2-screen', { playlist: C });
  // A layout item inside a nested child: its parent's screens play it too.
  const parent = playlist('Parent of campaign');
  db.prepare('INSERT INTO playlist_items (playlist_id, child_playlist_id, sort_order, duration_sec) VALUES (?, ?, ?, 10)').run(parent, C, ++order);
  const Dn = device('parent-screen', { playlist: parent });
  // And one whose playlist does NOT use P2 at all.
  const other = playlist('Unrelated');
  item(other, { content: W.img });
  const Dx = device('unrelated-screen', { playlist: other });

  const dp = require('../lib/devices-playing');
  const found = dp.devicesPlayingWidget(W.slideWidget);
  assert.ok(found.includes(D), 'campaign screen (zone source)');
  assert.ok(found.includes(Dn), 'a screen whose playlist nests the campaign');
  assert.equal(found.includes(Dx), false);

  const pushed = [];
  const orig = commandQueue.queueOrEmitPlaylistUpdate;
  commandQueue.queueOrEmitPlaylistUpdate = (ns, id) => { pushed.push(id); };
  try { setSlideClear(true); } finally { commandQueue.queueOrEmitPlaylistUpdate = orig; }
  assert.ok(pushed.includes(D), 'the campaign screen was pushed');
  assert.ok(pushed.includes(Dn));
  const step = payload(D).campaign.steps[0];
  assert.equal(step.zones[W.layout.zones.Banner][0].transparent_bg, 1);
  setSlideClear(false);
});

test('a translated variant follows the SOURCE slide\'s setting (fixed and rotate)', () => {
  const variant = uid('w');
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config, updated_at) VALUES (?, ?, ?, 'slide', 'Banner · fr', ?, 5)")
    .run(variant, W.user, W.ws, JSON.stringify({ template: TEMPLATE, fields: { headline: 'Café gratuit' } }));
  db.prepare("INSERT INTO sign_translations (id, workspace_id, source_deck_id, lang, status, doc, widget_map) VALUES (?, ?, ?, 'fr', 'approved', '{}', ?)")
    .run(uid('tr'), W.ws, W.deck, JSON.stringify({ [W.slideWidget]: variant }));
  const fixed = device('fr-fixed', { playlist: W.P });
  const rotate = device('fr-rotate', { playlist: W.P });
  db.prepare("INSERT INTO device_languages (device_id, workspace_id, mode, langs) VALUES (?, ?, 'fixed', '[\"fr\"]'), (?, ?, 'rotate', '[\"fr\"]')").run(fixed, W.ws, rotate, W.ws);
  const flags = (dev) => payload(dev).assignments.filter((a) => a.widget_id === W.slideWidget || a.widget_id === variant).map((a) => [a.widget_id === variant ? 'fr' : 'src', a.transparent_bg || 0]);

  assert.deepEqual(flags(fixed), [['fr', 0]], 'off: the variant is opaque');
  setSlideClear(true);
  assert.deepEqual(flags(fixed), [['fr', 1]], 'fixed: the variant follows the source');
  assert.deepEqual(flags(rotate), [['src', 1], ['fr', 1]], 'rotate: both see-through, no alternating');
  setSlideClear(false);
  assert.deepEqual(flags(rotate), [['src', 0], ['fr', 0]]);
});

test('a slide config is parsed once per payload, however many items show it', () => {
  const L = playlist('Three times');
  for (let i = 0; i < 3; i++) item(L, { widget: W.slideWidget });
  playlists.publishPlaylist(L, null);
  const D = device('three', { playlist: L });
  const cfgText = widgetRow(W.slideWidget).config;
  const orig = JSON.parse;
  let n = 0;
  JSON.parse = function (text, ...rest) { if (text === cfgText) n++; return orig.call(this, text, ...rest); };
  let p;
  try { p = payload(D); } finally { JSON.parse = orig; }
  assert.equal(p.assignments.filter((a) => a.widget_id === W.slideWidget).length, 3);
  assert.ok(n <= 1, `parsed ${n} times in refreshWidgetRevs`);
  assert.ok(Array.isArray(p.assignments[0].widget_media) || p.assignments[0].widget_media === undefined);
  assert.equal(p.assignments[0].widget_offline, true, 'offline facts unchanged');
});

test('a11y: a see-through slide whose photo has no reading under the text is unverified too', () => {
  const { checkSlide } = require('../lib/a11y/slides');
  const La = require('../lib/a11y/legibility');
  const sz = La.screenSize(55, 1920, 1080);
  const VIEW = { distanceM: 3, widthMm: sz.widthMm, heightMm: sz.heightMm, pxW: 1920, pxH: 1080 };
  const tpl = { background: '#000000', background_content_id: 'pic', elements: [{ slot: 'h', kind: 'headline', box: { x: 5, y: 10, w: 90 }, style: { color: '#111111', size_cqw: 8 } }] };
  const opts = { imageGrid: () => ({ grid: { w: 1, h: 1 } }) };   // a grid with no luminance: no reading
  const off = checkSlide({ template: tpl, fields: { h: 'Hello' } }, VIEW, opts);
  assert.ok(off.some((i) => i.code === 'contrast'), 'opaque: measured against the colour');
  const on = checkSlide({ template: { ...tpl, transparent_bg: true }, fields: { h: 'Hello' } }, VIEW, opts);
  assert.equal(on.some((i) => i.code === 'contrast'), false);
  assert.ok(on.some((i) => i.code === 'contrast_unverified' && i.values.why === 'transparent'));
});

test('embedded: a see-through slide is captured over the render\'s background colour, else black, never white', () => {
  const er = require('../lib/embedded-render');
  const clearCfg = JSON.stringify({ template: { ...TEMPLATE, transparent_bg: true }, fields: FIELDS });
  const slide = { widget_id: 'w', widget_type: 'slide', widget_config: clearCfg };
  assert.deepEqual(er.transparentBackdrop(slide, { backgroundColor: '#ff8000' }), { r: 255, g: 128, b: 0, a: 1 });
  assert.deepEqual(er.transparentBackdrop(slide, { device: { background_color: '#0f0' } }), { r: 0, g: 255, b: 0, a: 1 });
  assert.deepEqual(er.transparentBackdrop(slide, {}), { r: 0, g: 0, b: 0, a: 1 }, 'black fallback');
  assert.deepEqual(er.transparentBackdrop(slide, { backgroundColor: 'white;}' }), { r: 0, g: 0, b: 0, a: 1 }, 'never an unchecked colour');
  assert.deepEqual(er.transparentBackdrop({ widget_id: 'w', widget_type: 'clock', transparent_bg: 1 }, {}), { r: 0, g: 0, b: 0, a: 1 }, 'a ticked item too');
  assert.equal(er.transparentBackdrop({ widget_id: 'w', widget_type: 'slide', widget_config: JSON.stringify({ template: TEMPLATE }) }, {}), null, 'an opaque slide is left alone');
  assert.equal(er.transparentBackdrop(null, {}), null);
  assert.equal(er.transparentBackdrop({ content_id: 'c' }, {}), null);
});

// A real capture needs Chromium; CI has none, so this runs where CHROME_PATH is set.
test('embedded: the captured pixels are the background colour, not white', { skip: !process.env.CHROME_PATH }, async () => {
  const er = require('../lib/embedded-render');
  const { Jimp } = require('jimp');
  const cfg = JSON.stringify({ template: { background: '#ffffff', transparent_bg: true, elements: [] }, fields: {} });
  const it = { widget_id: W.slideWidget, widget_type: 'slide', widget_config: cfg, widget_workspace_id: W.ws };
  const prof = { width: 64, height: 16, colorDepth: '24bit-rgb888', outputFormat: 'raw' };
  try {
    const px = async (opts) => {
      const { png } = await er.render(it, null, prof, opts);
      const img = await Jimp.fromBuffer(png);
      return [...img.bitmap.data.subarray(0, 3)];
    };
    assert.deepEqual(await px({ backgroundColor: '#ff0000' }), [255, 0, 0]);
    assert.deepEqual(await px({}), [0, 0, 0], 'black, not white');
  } finally {
    await er.closeBrowser();
  }
});
