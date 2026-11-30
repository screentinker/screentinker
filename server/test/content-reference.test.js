'use strict';

/*
 * The public /api/content/:id/{file,thumbnail,bundle} gate (lib/content-reference.js).
 *
 * ⚠️ The case this was extended for: a device's standby image (default_content_id) that is in no
 * playlist. The Android player downloads it through /file so it can show offline; the gate refused
 * it with 403, so the standby never reached an Android screen.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { isReferencedForPlayers } = require('../lib/content-reference');

function fixture() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE playlist_items (id INTEGER PRIMARY KEY, content_id TEXT);
    CREATE TABLE widgets (id TEXT PRIMARY KEY, workspace_id TEXT, config TEXT);
    CREATE TABLE devices (id TEXT PRIMARY KEY, workspace_id TEXT, default_content_id TEXT);
  `);
  return db;
}
const content = { id: 'c1', workspace_id: 'ws-a' };

test('unreferenced content is not served to players', () => {
  assert.equal(isReferencedForPlayers(fixture(), content), false);
});

test('content in a playlist is', () => {
  const db = fixture();
  db.prepare('INSERT INTO playlist_items (content_id) VALUES (?)').run('c1');
  assert.equal(isReferencedForPlayers(db, content), true);
});

test("content named by a widget in the content's own workspace is; another workspace's widget is not", () => {
  const db = fixture();
  db.prepare('INSERT INTO widgets VALUES (?,?,?)').run('w-other', 'ws-b', '{"bg":"/api/content/c1/file"}');
  assert.equal(isReferencedForPlayers(db, content), false, 'naming the UUID from elsewhere unlocks nothing');
  db.prepare('INSERT INTO widgets VALUES (?,?,?)').run('w-own', 'ws-a', '{"bg":"/api/content/c1/file"}');
  assert.equal(isReferencedForPlayers(db, content), true);
});

test("a device's standby image is served, even in no playlist — scoped to the content's workspace", () => {
  const db = fixture();
  db.prepare('INSERT INTO devices VALUES (?,?,?)').run('d-other', 'ws-b', 'c1');
  assert.equal(isReferencedForPlayers(db, content), false, "another workspace's device cannot unlock it");
  db.prepare('INSERT INTO devices VALUES (?,?,?)').run('d-own', 'ws-a', 'c1');
  assert.equal(isReferencedForPlayers(db, content), true);
});

/*
 * #948: a slide names its photos and clips by bare content id (template.background_video_content_id,
 * an element's content_id), never by /api/content/ URL. The Android player caches them through /file
 * (widget_media), so the gate has to know a slide uses them.
 */
const slideCfg = (template) => JSON.stringify({ template: { background: '#000000', elements: [], ...template }, fields: {} });

test("a slide's background video and an image element are served — scoped to the content's workspace", () => {
  const db = fixture();
  db.prepare('INSERT INTO widgets VALUES (?,?,?)').run('s-other', 'ws-b', slideCfg({ background_video_content_id: 'c1' }));
  assert.equal(isReferencedForPlayers(db, content), false, "another workspace's slide cannot unlock it");
  db.prepare('INSERT INTO widgets VALUES (?,?,?)').run('s-own', 'ws-a', slideCfg({ background_video_content_id: 'c1' }));
  assert.equal(isReferencedForPlayers(db, content), true);

  const db2 = fixture();
  db2.prepare('INSERT INTO widgets VALUES (?,?,?)').run('s-img', 'ws-a',
    slideCfg({ elements: [{ kind: 'image', content_id: 'c1', box: { x: 0, y: 0, w: 10, h: 10 } }] }));
  assert.equal(isReferencedForPlayers(db2, content), true);
});

test('the id merely appearing in a widget field that the slide does not render unlocks nothing', () => {
  const db = fixture();
  db.prepare('INSERT INTO widgets VALUES (?,?,?)').run('w-text', 'ws-a', JSON.stringify({ note: 'c1', template: { elements: [{ kind: 'body', text: 'c1' }] } }));
  db.prepare('INSERT INTO widgets VALUES (?,?,?)').run('w-bad', 'ws-a', '{"x":"c1"');   // not JSON
  assert.equal(isReferencedForPlayers(db, content), false);
});

test('platform content (no workspace) is not unlocked through a slide', () => {
  const db = fixture();
  db.prepare('INSERT INTO widgets VALUES (?,?,?)').run('s', null, slideCfg({ background_video_content_id: 'c1' }));
  assert.equal(isReferencedForPlayers(db, { id: 'c1', workspace_id: null }), false);
});
