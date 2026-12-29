'use strict';

/*
 * Interactive slides (lib/slide-tap.js, docs/interactive-slides.md):
 *   - the tap action and the "wait" setting are checked, saved, and dropped when bad;
 *   - publish settles every slide's widget id first, so a slide links to one after it or to a new one;
 *     a slide without taps keeps its exact config (no widget_rev bump, no reload for nothing);
 *   - the page carries the taps as data and the ES5 tap script, only when a slide uses them;
 *   - a player with the interactive webpage mode gets a waiting slide AS an interactive webpage at its
 *     own address; zones, other kinds of item and an unknown address are left alone.
 */

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
// The payload test opens the app database: a throwaway one, never a real data directory.
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-islides-' + crypto.randomBytes(4).toString('hex'));
process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const acorn = require('acorn');
const tap = require('../lib/slide-tap');
const deckLib = require('../lib/slide-deck');
const render = require('../lib/slide-render');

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
  `);
  return db;
}

const deckRow = (over = {}) => ({ id: 'd1', workspace_id: 'ws-a', name: 'Morning board', playlist_id: null, ...over });

const slide = (id, headline, over = {}) => ({
  id, name: id, dwell_sec: 8,
  template: { background: '#101820', elements: [
    { slot: 'head', kind: 'head', box: { x: 5, y: 40, w: 60 }, style: { size_cqw: 6 },
      motion: { animation: 'slideU', delay: 0.2, duration: 0.5 } },
  ] },
  fields: { head: headline },
  ...over,
});

/*
 * ⚠️ Mirrors what routes/slide-decks.js does: it threads the SERVER-WRITTEN record of what was
 * published last time, not the widget_id fields inside the document. A helper that quietly passed
 * the document's ids instead would make these tests agree with the bug they exist to catch.
 */
const pub = (db, doc, deck = deckRow(), publishedWidgetIds = []) =>
  deckLib.publishDeck(db, { deck, doc, userId: 'u1', playlistId: deck.playlist_id, publishedWidgetIds });


const tapSlide = (id, over = {}) => slide(id, `Slide ${id}`, over);
const withTap = (s, t) => { s.template.elements[0].tap = t; return s; };
const widgetCfg = (db, id) => JSON.parse(db.prepare('SELECT config FROM widgets WHERE id = ?').get(id).config);

test('normalizeTap: http(s) pages, deck slides and back only', () => {
  assert.deepEqual(tap.normalizeTap({ action: 'url', url: 'https://example.org/menu' }), { action: 'url', url: 'https://example.org/menu' });
  assert.deepEqual(tap.normalizeTap({ action: 'slide', slide: 's_2' }), { action: 'slide', slide: 's_2' });
  assert.deepEqual(tap.normalizeTap({ action: 'back', extra: 1 }), { action: 'back' });
  for (const bad of [
    { action: 'url', url: 'javascript:alert(1)' }, { action: 'url', url: 'data:text/html,x' },
    { action: 'url', url: 'https://user:pw@example.org/' }, { action: 'url', url: 'ftp://example.org' },
    { action: 'url', url: 'https://' + 'a'.repeat(2001) }, { action: 'slide', slide: '../x' },
    { action: 'run', url: 'https://example.org' }, null, 'url', {},
  ]) assert.equal(tap.normalizeTap(bad), null, JSON.stringify(bad).slice(0, 60));
});

test('normalizeInteractive and normalizeLinks', () => {
  assert.deepEqual(tap.normalizeInteractive({ idle_sec: 45 }), { idle_sec: 45 });
  assert.deepEqual(tap.normalizeInteractive({ idle_sec: 2 }), { idle_sec: 15 });
  assert.deepEqual(tap.normalizeInteractive({ idle_sec: 99999 }), { idle_sec: 3600 });
  assert.deepEqual(tap.normalizeInteractive({}), { idle_sec: 30 });
  assert.equal(tap.normalizeInteractive(null), null);
  assert.deepEqual(tap.normalizeLinks({ s_1: 'abc-123', 'bad id': 'x', s_2: '<script>' }), { s_1: 'abc-123' });
  assert.equal(tap.normalizeLinks([]), null);
});

test('saving keeps a good tap and the wait setting, and drops bad ones', () => {
  const s = withTap(tapSlide('s1'), { action: 'url', url: 'https://example.org/menu' });
  s.template.interactive = { idle_sec: 40 };
  const out = deckLib.normalizeDeck({ slides: [s, withTap(tapSlide('s2'), { action: 'url', url: 'javascript:x' })] });
  assert.deepEqual(out.slides[0].template.elements[0].tap, { action: 'url', url: 'https://example.org/menu' });
  assert.deepEqual(out.slides[0].template.interactive, { idle_sec: 40 });
  assert.equal('tap' in out.slides[1].template.elements[0], false, 'a bad address is dropped');
  assert.equal('interactive' in out.slides[1].template, false, 'absent when off');
  assert.equal('links' in out.slides[0].template, false, 'links are publish-only, never stored in the document');
});

test('publish: a slide links to a slide after it, even one published for the first time', () => {
  const db = freshDb();
  const doc = { slides: [withTap(tapSlide('s1'), { action: 'slide', slide: 's3' }), tapSlide('s2'), tapSlide('s3')] };
  const r = pub(db, doc);
  const ids = r.doc.slides.map((s) => s.widget_id);
  assert.ok(ids.every(Boolean));
  assert.deepEqual(widgetCfg(db, ids[0]).template.links, { s3: ids[2] }, 'the link names the third slide\'s widget');
  assert.equal('links' in widgetCfg(db, ids[1]).template, false, 'a slide without taps carries no links');
  // Republishing changes nothing for a slide whose config did not change.
  const before = db.prepare('SELECT id, updated_at, config FROM widgets ORDER BY id').all();
  pub(db, r.doc, deckRow(), ids);
  const after = db.prepare('SELECT id, updated_at, config FROM widgets ORDER BY id').all();
  assert.deepEqual(after, before, 'no widget_rev bump for nothing');
});

test('render: taps ride as data with the ES5 tap script; a slide without them is untouched', () => {
  const cfg = {
    template: {
      background: '#000', interactive: { idle_sec: 25 }, links: { s2: 'w-2' },
      elements: [
        { slot: 'a', kind: 'head', box: { x: 0, y: 0, w: 50 }, tap: { action: 'url', url: 'https://example.org/a?x=1&y="2"' } },
        { slot: 'b', kind: 'body', box: { x: 0, y: 50, w: 50 }, tap: { action: 'slide', slide: 's2' } },
        { slot: 'c', kind: 'body', box: { x: 50, y: 50, w: 50 }, tap: { action: 'slide', slide: 'gone' } },
        { slot: 'd', kind: 'body', box: { x: 50, y: 0, w: 50 }, tap: { action: 'back' } },
      ],
    },
    fields: { a: 'Menu', b: 'Next', c: 'Missing', d: 'Back' },
  };
  const html = render.renderSlideHtml(cfg);
  assert.match(html, /data-st-tap="url" data-st-to="https:\/\/example\.org\/a\?x=1&amp;y=%222%22"/);
  assert.match(html, /data-st-tap="slide" data-st-to="w-2"/);
  assert.match(html, /data-st-tap="back"/);
  assert.equal((html.match(/data-st-tap=/g) || []).length, 3, 'a tap to a slide that is not published does nothing');
  assert.match(html, /<body data-st-idle="25">/);
  assert.ok(html.includes(tap.TAP_SCRIPT));
  const script = tap.TAP_SCRIPT.replace(/^<script>/, '').replace(/<\/script>$/, '');
  assert.doesNotThrow(() => acorn.parse(script, { ecmaVersion: 5 }), 'old TV engines run it');
  const plain = render.renderSlideHtml({ template: { background: '#000', elements: [{ slot: 'a', kind: 'head', box: { x: 0, y: 0, w: 50 } }] }, fields: { a: 'Hi' } });
  assert.equal(plain.includes('data-st-tap'), false);
  assert.equal(plain.includes(tap.TAP_SCRIPT), false);
  assert.match(plain, /<body>/);
});

test('payload: a waiting slide becomes an interactive webpage at its own address; nothing else changes', () => {
  const sock = require('../ws/deviceSocket');
  const { db } = require('../db/database');
  const ws = 'ws-islides';
  db.prepare("INSERT OR IGNORE INTO users (id, email, name, password_hash) VALUES ('u-islides', 'islides@x.test', 'I', 'x')").run();
  db.prepare("INSERT OR IGNORE INTO organizations (id, name, owner_user_id) VALUES ('o-islides', 'Org', 'u-islides')").run();
  db.prepare("INSERT OR IGNORE INTO workspaces (id, organization_id, name) VALUES (?, 'o-islides', 'W')").run(ws);
  db.prepare('INSERT OR IGNORE INTO widgets (id, user_id, workspace_id, widget_type, name, config, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, ?, 1, 77)')
    .run('w-wait', ws, 'slide', 'Waits', JSON.stringify({ template: { interactive: { idle_sec: 40 }, elements: [{ slot: 'a', kind: 'head', tap: { action: 'url', url: 'https://menu.example.org/x' } }] } }));
  db.prepare('INSERT OR IGNORE INTO widgets (id, user_id, workspace_id, widget_type, name, config, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, ?, 1, 78)')
    .run('w-plain', ws, 'slide', 'Plain', JSON.stringify({ template: { elements: [] } }));
  const items = () => [
    { widget_id: 'w-wait', widget_type: 'slide', widget_rev: 77 },
    { widget_id: 'w-plain', widget_type: 'slide', widget_rev: 78 },
    { widget_id: 'w-wait', widget_type: 'slide', widget_rev: 77, zone_id: 'z1' },
    { content_id: 'c1', mime_type: 'image/jpeg' },
  ];
  const list = items();
  sock.__asInteractiveSlides(list, 'dev-1', null, () => 'https://signs.example.com');
  assert.equal(list[0].widget_type, 'webpage');
  assert.equal(list[0].interactive_slide, true);
  const c = JSON.parse(list[0].widget_config);
  assert.equal(c.interactive, true);
  assert.equal(c.url, 'https://signs.example.com/api/widgets/w-wait/render?device=dev-1&rev=77');
  assert.equal(c.idle_timeout_sec, 40);
  assert.deepEqual(c.allowed_domains, ['menu.example.org']);
  assert.equal(c.wipe_site_data, false, 'never wipe the server\'s own site data');
  assert.equal(list[1].widget_type, 'slide', 'a slide that does not wait is untouched');
  assert.equal(list[2].widget_type, 'slide', 'a zone item is never interactive');
  assert.equal(list[3].content_id, 'c1');
  // Unknown address: everything plays as before.
  const none = items();
  sock.__asInteractiveSlides(none, 'dev-1', null, () => null);
  assert.equal(none[0].widget_type, 'slide');
  // A layout with zones: never.
  const zoned = items();
  sock.__asInteractiveSlides(zoned, 'dev-1', { zones: [{ id: 'z1' }, { id: 'z2' }] }, () => 'https://signs.example.com');
  assert.equal(zoned[0].widget_type, 'slide');
  // And the player rules accept it: lib/kiosk-logic.js parse, the same code every player runs.
  const kl = require('../lib/kiosk-logic');
  const parsed = kl.parse(list[0].widget_type, list[0].widget_config);
  assert.ok(parsed, 'the players recognise it as an interactive page');
  assert.equal(parsed.idleTimeoutSec, 40);
  assert.equal(parsed.wipeSiteData, false);
  assert.ok(parsed.allowedDomains.includes('signs.example.com'));
});

test('the Back bar over a web page speaks the screen\'s language', () => {
  assert.equal(tap.backLabel('nb-NO'), 'Tilbake');
  assert.equal(tap.backLabel('ar-EG'), 'رجوع');
  assert.equal(tap.backLabel('de'), 'Zurück');
  assert.equal(tap.backLabel('pt-BR'), 'Voltar');
  assert.equal(tap.backLabel('zh-Hans'), '返回');
  assert.equal(tap.backLabel('xx'), 'Back');
  assert.equal(tap.backLabel(null), 'Back');
  const cfg = { template: { background: '#000', elements: [{ slot: 'a', kind: 'head', box: { x: 0, y: 0, w: 50 }, tap: { action: 'url', url: 'https://example.org/' } }] }, fields: { a: 'Menu' } };
  assert.match(render.renderSlideHtml(cfg, { language: 'fr' }), /<body data-st-back="Retour">/);
  assert.match(render.renderSlideHtml(cfg), /<body>/, 'no language: the script falls back to Back');
  assert.ok(tap.TAP_SCRIPT.includes("getAttribute('data-st-back')||'Back'"));
  for (const [lang, label] of Object.entries(tap.BACK_LABELS)) assert.ok(label && !/[<>"&]/.test(label), lang);
});
