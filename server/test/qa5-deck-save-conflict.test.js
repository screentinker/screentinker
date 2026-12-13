'use strict';

/*
 * QA pass 5 fresh-5: two people editing one slide deck. The second save used to overwrite the
 * whole document unconditionally (a slide the first person added vanished) and said "Saved". Now
 * the editor sends the revision it loaded; a save over a newer version is a 409 DECK_CHANGED with
 * the current revision, and the dashboard offers to reload or to overwrite.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-deck-409-'));
process.env.DATA_DIR = tmp;
process.env.JWT_SECRET = 'test-secret-deck-409';
process.env.REVISION_COALESCE_SEC = '0';   // every save is its own version, so there is an old one to restore

const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');

const ORG = 'o-409', WS = 'ws-409', ED = 'u-409-editor';
db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role) VALUES (?,?,'x','user')").run(ED, `${ED}@t.local`);
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(ORG, 'Org', ED);
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, ORG, 'W');
db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, ED);

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/api/slide-decks', requireAuth, resolveTenancy, require('../routes/slide-decks'));
app.use('/api/revisions', requireAuth, resolveTenancy, require('../routes/revisions'));
const server = app.listen(0);
test.after(() => { server.close(); });

async function call(method, url, body) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const u = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(ED);
  const full = url.startsWith('/api/') ? url : `/api/slide-decks${url}`;
  const res = await fetch(`http://127.0.0.1:${server.address().port}${full}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(u, WS)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null; try { json = await res.json(); } catch (_) { /* empty */ }
  return { status: res.status, body: json };
}
const slide = (name) => ({ name, dwell_sec: 8, template: { elements: [] }, fields: {} });

test('a save over a newer version is refused with the current revision; saving with it overwrites', async () => {
  const created = await call('POST', '/', { name: 'Deck', doc: { slides: [slide('One')] } });
  assert.equal(created.status, 201);
  const id = created.body.id;
  const tabA = (await call('GET', `/${id}`)).body;
  const tabB = (await call('GET', `/${id}`)).body;
  assert.equal(tabA.revision, 0);

  // Tab A adds a slide and saves.
  const a = await call('PUT', `/${id}`, { name: 'Deck', doc: { slides: [slide('One'), slide('Two')] }, base_revision: tabA.revision });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.revision, 1);

  // Tab B, opened before, renames and saves: refused, nothing overwritten.
  const b = await call('PUT', `/${id}`, { name: 'Deck B', doc: tabB.doc, base_revision: tabB.revision });
  assert.equal(b.status, 409);
  assert.equal(b.body.code, 'DECK_CHANGED');
  assert.equal(b.body.revision, 1);
  const now = (await call('GET', `/${id}`)).body;
  assert.equal(now.doc.slides.length, 2, "A's slide is still there");
  assert.equal(now.name, 'Deck');

  // B chooses "overwrite": saving with the revision the 409 named goes through.
  const over = await call('PUT', `/${id}`, { name: 'Deck B', doc: tabB.doc, base_revision: b.body.revision });
  assert.equal(over.status, 200);
  assert.equal(over.body.name, 'Deck B');
  assert.equal(over.body.revision, 2);
});

test('publish moves the revision on; a save without base_revision is not checked; a bad one is a 400', async () => {
  const id = (await call('POST', '/', { name: 'P', doc: { slides: [slide('One')] } })).body.id;
  const pub = await call('POST', `/${id}/publish`, {});
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  assert.equal(pub.body.revision, 1, 'publish writes the document (widget ids), so it is a new version');
  assert.equal((await call('PUT', `/${id}`, { name: 'Q', base_revision: 0 })).status, 409);
  assert.equal((await call('PUT', `/${id}`, { name: 'Q' })).status, 200, 'API callers without a revision keep working');
  const bad = await call('PUT', `/${id}`, { name: 'Q', base_revision: 'x' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.field, 'base_revision');
});

test('a restore from version history moves the revision on, so a tab opened before it gets 409', async () => {
  const id = (await call('POST', '/', { name: 'R', doc: { slides: [slide('One')] } })).body.id;
  assert.equal((await call('PUT', `/${id}`, { name: 'R', doc: { slides: [slide('Uno')] }, base_revision: 0 })).status, 200);
  assert.equal((await call('PUT', `/${id}`, { name: 'R', doc: { slides: [slide('One'), slide('Two')] }, base_revision: 1 })).status, 200);
  const tab = (await call('GET', `/${id}`)).body;   // an editor open on the two-slide version
  assert.equal(tab.revision, 2);

  // Another session restores the first (one-slide) version.
  const hist = await call('GET', `/api/revisions/slide_deck/${id}`);
  assert.equal(hist.status, 200, JSON.stringify(hist.body));
  const list = hist.body.revisions || hist.body;
  const first = list.find((r) => r.rev_no === 1);
  const rest = await call('POST', `/api/revisions/slide_deck/${id}/${first.id}/restore`, {});
  assert.equal(rest.status, 200, JSON.stringify(rest.body));
  const after = (await call('GET', `/${id}`)).body;
  assert.equal(after.doc.slides.length, 1, 'the restore wrote the old version');
  assert.equal(after.doc.slides[0].name, 'Uno');
  assert.equal(after.revision, 3, 'the restore advanced the revision');

  // The stale tab saves with the revision it loaded: refused, the restore survives.
  const stale = await call('PUT', `/${id}`, { name: 'R', doc: tab.doc, base_revision: tab.revision });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'DECK_CHANGED');
  assert.equal(stale.body.revision, 3);
  assert.equal((await call('GET', `/${id}`)).body.doc.slides.length, 1);
});

test('the editor sends base_revision and offers reload or overwrite on DECK_CHANGED', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'slides.js'), 'utf8');
  assert.match(src, /base_revision: d\.revision/);
  assert.match(src, /e\.code === 'DECK_CHANGED'/);
  assert.match(src, /slides\.editor\.conflict_reload/);
  assert.match(src, /slides\.editor\.conflict_overwrite/);
});
