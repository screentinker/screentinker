'use strict';

/*
 * #714 admin-only playlists and slide decks: a deck publishes into its own playlist, so when a
 * workspace admin locks that playlist an editor may no longer change it through the deck either:
 * publish (and the approvals queue, which releases through the same lib/releases.releaseSlideDeck)
 * and delete ?with_published=1 answer 403 PLAYLIST_ADMIN_LOCKED. Saving the document is not
 * publishing and stays allowed, but the follow-along rename leaves a locked playlist's name alone.
 * An admin is unaffected.
 */
process.env.DATA_DIR = require('path').join(require('os').tmpdir(), 'st-decklock-' + process.pid + '-' + Date.now());
process.env.JWT_SECRET = 'test-secret-decklock';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');

const O = 'org-dl', WS = 'ws-dl';
const users = { admin: 'u-dl-admin', editor: 'u-dl-editor' };
for (const [k, id] of Object.entries(users)) {
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user',?)").run(id, `${k}@dl.local`, k);
}
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', users.admin);
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'DeckLock WS');
const mem = db.prepare('INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,?)');
mem.run(WS, users.admin, 'workspace_admin');
mem.run(WS, users.editor, 'workspace_editor');

const app = express();
app.use(express.json());
const nsp = { adapter: { rooms: new Map() }, to: () => ({ emit: () => {} }), emit: () => {} };
app.set('io', { of: () => nsp });
for (const p of ['playlists', 'slide-decks']) {
  app.use(`/api/${p}`, requireAuth, resolveTenancy, require(`../routes/${p}`));
}
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

const row = (id) => db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id);
async function call(method, pathname, who, body) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const res = await fetch(`http://127.0.0.1:${server.address().port}${pathname}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(row(users[who]), WS)}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, json };
}

const slide = (id, headline) => ({
  id, name: id, dwell_sec: 8,
  template: { background: '#101820', elements: [{ slot: 'head', kind: 'head', box: { x: 5, y: 40, w: 60 }, style: { size_cqw: 6 } }] },
  fields: { head: headline },
});
const items = (pl) => db.prepare('SELECT COUNT(*) AS n FROM playlist_items WHERE playlist_id = ?').get(pl).n;
const S = {};

before(async () => {
  const d = await call('POST', '/api/slide-decks', 'admin', { name: 'Notices', doc: { slides: [slide('s1', 'One')] } });
  assert.equal(d.status, 201, JSON.stringify(d.json));
  S.deck = d.json.id;
  const p = await call('POST', `/api/slide-decks/${S.deck}/publish`, 'admin');
  assert.equal(p.status, 200, JSON.stringify(p.json));
  S.pl = p.json.published.playlist_id;
  assert.ok(S.pl);
  const lock = await call('PUT', `/api/playlists/${S.pl}`, 'admin', { admin_locked: 1 });
  assert.equal(lock.status, 200, JSON.stringify(lock.json));
});

test('an editor cannot publish a deck into a locked playlist, nor delete its published slides', async () => {
  assert.equal(items(S.pl), 1);
  const save = await call('PUT', `/api/slide-decks/${S.deck}`, 'editor', { name: 'Renamed by editor', doc: { slides: [slide('s1', 'One'), slide('s2', 'Two'), slide('s3', 'Three')] } });
  assert.equal(save.status, 200, 'saving the document is not publishing: ' + JSON.stringify(save.json));
  assert.equal(db.prepare('SELECT name FROM playlists WHERE id = ?').get(S.pl).name, 'Notices', 'the locked playlist keeps its name');

  const pub = await call('POST', `/api/slide-decks/${S.deck}/publish`, 'editor');
  assert.equal(pub.status, 403, JSON.stringify(pub.json));
  assert.equal(pub.json.code, 'PLAYLIST_ADMIN_LOCKED');
  assert.equal(items(S.pl), 1, 'the locked playlist is unchanged');

  const del = await call('DELETE', `/api/slide-decks/${S.deck}?with_published=1`, 'editor');
  assert.equal(del.status, 403, JSON.stringify(del.json));
  assert.equal(del.json.code, 'PLAYLIST_ADMIN_LOCKED');
  assert.equal(items(S.pl), 1);
  assert.ok(db.prepare('SELECT 1 FROM slide_decks WHERE id = ?').get(S.deck), 'the deck is still there');
});

test('an admin is unaffected: publish goes through', async () => {
  const pub = await call('POST', `/api/slide-decks/${S.deck}/publish`, 'admin');
  assert.equal(pub.status, 200, JSON.stringify(pub.json));
  assert.equal(items(S.pl), 3);
});

test('an editor can still publish once the playlist is unlocked', async () => {
  assert.equal((await call('PUT', `/api/playlists/${S.pl}`, 'admin', { admin_locked: 0 })).status, 200);
  const pub = await call('POST', `/api/slide-decks/${S.deck}/publish`, 'editor');
  assert.equal(pub.status, 200, JSON.stringify(pub.json));
});
