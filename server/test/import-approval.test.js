'use strict';

/*
 * Importing a workspace export into a workspace that requires approval (docs/approvals-and-history.md).
 *
 * The file says which playlists were published where it came from. That is the other workspace's
 * decision, and the file can say anything: here nothing goes live until this workspace's own review
 * has approved it. The imported playlists arrive as drafts, what was already playing keeps playing,
 * and the ordinary submit / approve / publish path releases them. With approval off an import
 * publishes what was published, as before.
 *
 * Against the real server, with simulated players: what counts is what a screen is sent.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const ioClient = require('socket.io-client');
const { freePort } = require('./helpers/free-port');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-impappr-'));
const LOG = path.join(DATA_DIR, 'server.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc, BASE, db, ipN = 1;

const call = async (token, method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Forwarded-For': `198.18.7.${ipN++ % 250 + 1}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
async function register(name) {
  const r = await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `198.18.9.${ipN++}` },
    body: JSON.stringify({ email: `${name}-${crypto.randomBytes(3).toString('hex')}@imp.test`, password: 'Passw0rd123', name }) });
  const b = await r.json();
  assert.equal(r.status, 201, JSON.stringify(b));
  return { token: b.token, id: b.user.id, ws: b.current_workspace_id };
}
async function until(fn, ms = 8000) { for (let t = 0; t < ms; t += 50) { if (fn()) return true; await sleep(50); } return false; }

/** A workspace with an admin, two editors, and a reviewer when `approval` is on. */
async function workspace(approval) {
  const admin = await register('admin'), editor = await register('editor'), reviewer = await register('reviewer');
  const ws = admin.ws;
  for (const p of [editor, reviewer]) {
    db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(ws, p.id);
    const sw = ok(await call(p.token, 'POST', '/api/auth/switch-workspace', { workspace_id: ws }), 'switch workspace');
    p.token = sw.token;
  }
  if (approval) ok(await call(admin.token, 'PUT', '/api/approvals/settings', { require_approval: true, reviewers: [reviewer.id] }), 'turn approval on');
  return { ws, admin, editor, reviewer };
}

const row = (ws, name) => db.prepare('SELECT * FROM playlists WHERE workspace_id = ? AND name = ?').get(ws, name);
const text = (id, word) => ({ id, widget_type: 'text', name: word, config: { html: `<p>${word}</p>` } });
/** An export whose playlists all claim to have been published, in every way a file can say it. */
const exported = () => ({
  format: 'screentinker-export-v3',
  widgets: [text('w1', 'NEW-ONE'), text('w2', 'NEW-TWO'), text('w3', 'INNER')],
  playlists: [
    { id: 'p1', name: 'Structure', status: 'published', published_structure: JSON.stringify([{ widget_id: 'w1', sort_order: 0, duration_sec: 5 }]), published_snapshot: '[{"widget_id":"w1"}]' },
    { id: 'p2', name: 'Status only', status: 'published' },
    { id: 'p3', name: 'Pending edits', status: 'draft', published_structure: JSON.stringify([{ widget_id: 'w2', sort_order: 0, duration_sec: 5 }]) },
    { id: 'p4', name: 'Inner', status: 'published', published_structure: JSON.stringify([{ widget_id: 'w3', sort_order: 0, duration_sec: 5 }]) },
    { id: 'p5', name: 'Smart', status: 'published', smart_rules: JSON.stringify({ match: 'all', rules: [{ field: 'type', op: 'is', value: 'image' }] }) },
  ],
  playlist_items: [
    { id: 1, playlist_id: 'p1', widget_id: 'w1', sort_order: 0, duration_sec: 5 },
    { id: 2, playlist_id: 'p2', widget_id: 'w2', sort_order: 0, duration_sec: 5 },
    { id: 3, playlist_id: 'p3', widget_id: 'w1', sort_order: 0, duration_sec: 5 },
    { id: 4, playlist_id: 'p4', widget_id: 'w3', sort_order: 0, duration_sec: 5 },
  ],
  devices: [{ id: 'd1', name: 'Imported screen', playlist_id: 'p1' }],
  slide_decks: [{ id: 'k1', name: 'Deck', doc: { slides: [] }, playlist_id: 'p1' }],
  sign_translations: [{ id: 't1', source_deck_id: 'k1', lang: 'de', status: 'approved', doc: { slides: [] }, widget_map: JSON.stringify({ w1: 'w2' }) }],
});
const NAMES = ['Structure', 'Status only', 'Pending edits', 'Inner', 'Smart'];

function player() {
  const code = String(crypto.randomInt(100000, 1000000));
  const sock = ioClient(`${BASE}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
  const got = { registered: null, updates: [] };
  sock.on('connect', () => sock.emit('device:register', { pairing_code: code, device_info: { app_version: 'test', screen_width: 1920, screen_height: 1080 } }));
  sock.on('device:registered', (d) => { got.registered = d; });
  sock.on('device:playlist-update', (p) => { got.updates.push(p); });
  const last = () => got.updates[got.updates.length - 1];
  return { code, sock, got, plays: () => ((last() && last().assignments) || []).map((a) => a.widget_id).filter(Boolean) };
}
/** Pair a player, in the place of an imported screen when `replaces` is given. */
async function pair(token, replaces, playlistId) {
  const p = player();
  assert.ok(await until(() => p.got.registered), 'the player registers');
  const r = ok(await call(token, 'POST', '/api/provision/pair', { pairing_code: p.code, name: 'Player', ...(replaces ? { replaces_device_id: replaces } : {}) }), 'pair');
  if (playlistId) ok(await call(token, 'POST', `/api/playlists/${playlistId}/assign`, { device_id: r.id || r.device_id || p.got.registered.device_id }), 'assign');
  return p;
}

before(async () => {
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const fd = fs.openSync(LOG, 'a');
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), stdio: ['ignore', fd, fd],
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' } });
  let up = false;
  for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ } if (!up) await sleep(200); }
  if (!up) throw new Error('server did not boot: ' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  await register('platform');   // the first account is the platform admin: not one of the people below
});
after(async () => {
  try { db.close(); } catch { /* */ }
  if (proc) await new Promise((r) => { proc.once('exit', r); proc.kill('SIGKILL'); });
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

/** The imported playlists hold nothing a screen could be sent. */
function assertAllDrafts(ws, label) {
  for (const name of NAMES) {
    const p = row(ws, name);
    assert.ok(p, `${label}: ${name} was imported`);
    assert.equal(p.status, 'draft', `${label}: ${name} went live`);
    assert.equal(p.published_snapshot, null, `${label}: ${name} has a published copy`);
    assert.equal(p.published_structure, null, `${label}: ${name} keeps the file's claim of what was published`);
  }
}

test('approval on: an editor\'s import goes to no screen, and what is playing stays', async () => {
  const w = await workspace(true);
  // Something approved is already on a screen here, and has the same name as an imported playlist.
  db.prepare('UPDATE workspaces SET require_approval = 0 WHERE id = ?').run(w.ws);
  const live = ok(await call(w.admin.token, 'POST', '/api/widgets', { widget_type: 'text', name: 'LIVE', config: { html: '<p>LIVE</p>' } }), 'widget');
  const pl = ok(await call(w.admin.token, 'POST', '/api/playlists', { name: 'Structure' }), 'playlist');
  ok(await call(w.admin.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: live.id, duration_sec: 5 }), 'item');
  ok(await call(w.admin.token, 'POST', `/api/playlists/${pl.id}/publish`, {}), 'publish');
  db.prepare('UPDATE workspaces SET require_approval = 1 WHERE id = ?').run(w.ws);
  const screen = await pair(w.admin.token, null, pl.id);
  try {
    assert.ok(await until(() => screen.plays().includes(live.id)), 'the screen plays what was approved');
    const snap = db.prepare('SELECT published_snapshot, status FROM playlists WHERE id = ?').get(pl.id);
    db.prepare("UPDATE playlists SET name = 'Already here' WHERE id = ?").run(pl.id);

    const im = ok(await call(w.editor.token, 'POST', '/api/status/import', exported()), 'import');
    assert.equal(im.stats.playlists_published || 0, 0, 'the import says it published something');
    assert.ok(im.notes.some((n) => /review/i.test(n)), `the person is told what happens next: ${JSON.stringify(im.notes)}`);
    assertAllDrafts(w.ws, 'editor');
    assert.deepEqual(db.prepare('SELECT published_snapshot, status FROM playlists WHERE id = ?').get(pl.id), snap, 'the live playlist changed');

    const place = im.device_pairings.find((d) => d.name === 'Imported screen').device_id;
    const imported = await pair(w.admin.token, place);
    try {
      await until(() => imported.got.updates.length > 0, 3000);
      await sleep(700);
      assert.deepEqual(imported.plays(), [], 'an imported playlist reached a screen without review');
      assert.deepEqual(screen.plays(), [live.id], 'the other screen still plays what was approved');

      // Submitted, sent back: still nothing. Submitted again, approved, published: now it plays.
      const mine = row(w.ws, 'Structure');
      const submit = async () => ok(await call(w.editor.token, 'POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: mine.id }), 'submit');
      const s1 = await submit();
      const id1 = (s1.submission || s1).id;
      assert.equal((await call(w.editor.token, 'POST', `/api/approvals/${id1}/approve`, {})).status >= 400, true, 'an editor cannot approve their own import');
      ok(await call(w.reviewer.token, 'POST', `/api/approvals/${id1}/request-changes`, { comment: 'Not yet' }), 'request changes');
      assert.equal((await call(w.editor.token, 'POST', `/api/playlists/${mine.id}/publish`, {})).status, 409);
      await sleep(300);
      assert.deepEqual(imported.plays(), []);
      const s2 = await submit();
      const id2 = (s2.submission || s2).id;
      ok(await call(w.reviewer.token, 'POST', `/api/approvals/${id2}/approve`, {}), 'approve');
      if (row(w.ws, 'Structure').status !== 'published') ok(await call(w.editor.token, 'POST', `/api/playlists/${mine.id}/publish`, {}), 'publish');
      const expected = db.prepare("SELECT id FROM widgets WHERE workspace_id = ? AND name = 'NEW-ONE'").get(w.ws).id;
      assert.ok(await until(() => imported.plays().includes(expected)), 'once approved it plays');
    } finally { imported.sock.close(); }
  } finally { screen.sock.close(); }

  // Who did it is on record.
  const rev = db.prepare("SELECT * FROM revisions WHERE resource_type = 'playlist' AND resource_id = ? ORDER BY rowid LIMIT 1").get(row(w.ws, 'Status only').id);
  assert.ok(rev, 'the import is in the version history');
  assert.ok(Object.values(rev).includes(w.editor.id), 'with the person who imported it');
});

test('approval on: an admin\'s import waits for review as well, and importing again changes nothing live', async () => {
  const w = await workspace(true);
  for (const [n, who] of [[1, w.admin], [2, w.editor]]) {
    ok(await call(who.token, 'POST', '/api/status/import', exported()), 'import ' + n);
    for (const p of db.prepare('SELECT name, status, published_snapshot FROM playlists WHERE workspace_id = ?').all(w.ws)) {
      assert.equal(p.status, 'draft', p.name); assert.equal(p.published_snapshot, null, p.name);
    }
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM playlists WHERE workspace_id = ? AND name = 'Structure'").get(w.ws).n, 2);
});

test('approval on: a translation the file calls approved is a draft here, and no screen is sent its words', async () => {
  const w = await workspace(true);
  ok(await call(w.editor.token, 'POST', '/api/status/import', exported()), 'import');
  const t = db.prepare('SELECT status, widget_map FROM sign_translations WHERE workspace_id = ?').get(w.ws);
  assert.ok(t, 'the translation was imported');
  assert.deepEqual(t, { status: 'draft', widget_map: '{}' });
});

/*
 * The whole way round with a real deck: published and translated in one workspace, exported, imported
 * into one that requires approval. The original words need the playlist approved; the German words
 * need the translation approved as well, by a reviewer, in Slides, Translations. There is no
 * submit step for a translation: the drafts are listed there for whoever may approve them.
 */
test('a translated deck, imported: the original words until a reviewer approves the translation, then the screen\'s language', async () => {
  const from = await workspace(false);
  const one = (words) => ({ id: 's1', name: 'Hello', dwell_sec: 8, template: { background: '#101820', elements: [{ slot: 'head', kind: 'head', box: { x: 5, y: 40, w: 60 } }] }, fields: { head: words } });
  const deck = ok(await call(from.admin.token, 'POST', '/api/slide-decks', { name: 'Welcome', doc: { slides: [one('Hello')] } }), 'deck');
  ok(await call(from.admin.token, 'POST', `/api/slide-decks/${deck.id}/publish`, {}), 'publish the deck');
  const stored = JSON.parse(db.prepare('SELECT doc FROM slide_decks WHERE id = ?').get(deck.id).doc);
  const de = { ...stored, slides: stored.slides.map((s) => ({ ...s, widget_id: undefined, fields: { head: 'Hallo' } })) };
  const tid = crypto.randomUUID(), now = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO sign_translations (id, workspace_id, source_deck_id, lang, status, doc, created_by, created_at, updated_at) VALUES (?, ?, ?, 'de', 'draft', ?, ?, ?, ?)")
    .run(tid, from.ws, deck.id, JSON.stringify(de), from.admin.id, now, now);
  ok(await call(from.admin.token, 'POST', `/api/ai/private/translations/${tid}/approve`, {}), 'approve at home');
  const file = ok(await call(from.admin.token, 'GET', '/api/status/export'), 'export');
  assert.equal(file.sign_translations[0].status, 'approved');
  assert.equal(Object.keys(JSON.parse(file.sign_translations[0].widget_map)).length, 1, 'the file carries a real mapping');

  const w = await workspace(true);
  const im = ok(await call(w.editor.token, 'POST', '/api/status/import', file), 'import');
  assert.ok(im.notes.some((n) => /^1 slide translation\(s\).*reviewer or an admin/.test(n)), JSON.stringify(im.notes));
  const held = () => db.prepare('SELECT * FROM sign_translations WHERE workspace_id = ?').get(w.ws);
  assert.deepEqual([held().status, held().widget_map], ['draft', '{}']);
  const deckHere = db.prepare('SELECT * FROM slide_decks WHERE workspace_id = ?').get(w.ws);
  const original = JSON.parse(deckHere.doc).slides[0].widget_id;
  assert.ok(db.prepare('SELECT 1 FROM widgets WHERE id = ? AND workspace_id = ?').get(original, w.ws), 'the deck points at its own widget here');

  // The playlist's own review, so there is something on the screen to translate.
  const sub = ok(await call(w.editor.token, 'POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: deckHere.playlist_id }), 'submit');
  ok(await call(w.reviewer.token, 'POST', `/api/approvals/${(sub.submission || sub).id}/approve`, {}), 'approve the playlist');
  if (db.prepare('SELECT status FROM playlists WHERE id = ?').get(deckHere.playlist_id).status !== 'published') {
    ok(await call(w.editor.token, 'POST', `/api/playlists/${deckHere.playlist_id}/publish`, {}), 'publish');
  }
  const german = await pair(w.admin.token, null, deckHere.playlist_id);
  const plain = await pair(w.admin.token, null, deckHere.playlist_id);
  try {
    ok(await call(w.editor.token, 'PUT', `/api/ai/private/screens/${german.got.registered.device_id}`, { mode: 'fixed', langs: ['de'] }), 'screen language');
    assert.ok(await until(() => german.plays().length && plain.plays().length), 'both play');
    await sleep(500);
    assert.deepEqual(german.plays(), [original], 'unapproved words reached a screen');

    // Listed for the reviewer as a draft; the person who imported it cannot approve it.
    const list = ok(await call(w.reviewer.token, 'GET', '/api/ai/private/translations'), 'list');
    assert.equal((list.translations || list).find((t) => t.id === held().id).status, 'draft');
    assert.equal((await call(w.editor.token, 'POST', `/api/ai/private/translations/${held().id}/approve`, {})).status, 403);
    await sleep(300);
    assert.deepEqual([held().status, held().widget_map, german.plays()], ['draft', '{}', [original]], 'the refused approval changed nothing');

    ok(await call(w.reviewer.token, 'POST', `/api/ai/private/translations/${held().id}/approve`, {}), 'the reviewer approves');
    const map = JSON.parse(held().widget_map);
    assert.deepEqual(Object.keys(map), [original], 'the mapping is rebuilt, for this workspace\'s slide');
    const translated = db.prepare('SELECT workspace_id, config FROM widgets WHERE id = ?').get(map[original]);
    assert.equal(translated.workspace_id, w.ws);
    assert.equal(JSON.parse(translated.config).fields.head, 'Hallo');
    assert.ok(await until(() => german.plays().includes(map[original])), 'the German screen is sent the German slide');
    assert.deepEqual(plain.plays(), [original], 'a screen with no language set keeps the original');
    const page = async (id) => (await fetch(`${BASE}/api/widgets/${id}/render`)).text();
    assert.match(await page(german.plays()[0]), /Hallo/);
    assert.match(await page(plain.plays()[0]), /Hello/);
  } finally { german.sock.close(); plain.sock.close(); }
});

test('approval off: what was published is published again, as before', async () => {
  const w = await workspace(false);
  const im = ok(await call(w.editor.token, 'POST', '/api/status/import', exported()), 'import');
  assert.ok(im.stats.playlists_published >= 4, JSON.stringify(im.stats));
  for (const name of ['Structure', 'Status only', 'Inner']) {
    assert.equal(row(w.ws, name).status, 'published', name);
    assert.equal(JSON.parse(row(w.ws, name).published_snapshot).length, 1, name);
  }
  assert.equal(row(w.ws, 'Pending edits').status, 'draft');
  assert.ok(row(w.ws, 'Pending edits').published_snapshot, 'its published version is live');
  assert.equal(db.prepare('SELECT status FROM sign_translations WHERE workspace_id = ?').get(w.ws).status, 'approved');
  const p = await pair(w.admin.token, im.device_pairings[0].device_id);
  try { assert.ok(await until(() => p.plays().length === 1), 'the imported screen plays at once'); } finally { p.sock.close(); }
});
