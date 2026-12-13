'use strict';

/*
 * QA pass 5 fresh-1, fresh-2, fresh-3 (and verify5-2): a workspace export imported elsewhere plays.
 *
 * Before: every imported playlist arrived as an unpublished draft (a paired player showed "Waiting
 * for content"), playlist items lost their zone (a two-zone layout played everything in one zone),
 * and data sources and slide decks were not exported at all (a menu board's bindings rendered
 * empty). An export written before #1225 could also bring back a widget config encoded twice.
 *
 * Full path against a real server process: build a workspace, export it, import it into another
 * account's fresh workspace, pair a simulated player into a waiting screen, check what it is sent.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const ioClient = require('socket.io-client');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DATA_DIR = path.join(os.tmpdir(), 'st-qa5exp-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';
let proc, BASE, db;

const call = async (token, method, p, body, extra = {}) => {
  const res = await fetch(BASE + p, { method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, body: json };
};
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
async function register() {
  const xff = `198.18.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}`;
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
    body: JSON.stringify({ email: 'x' + crypto.randomBytes(4).toString('hex') + '@example.com', password: 'Passw0rd123', name: 'X' }) })).json();
  return { token: reg.token, userId: reg.user.id, wsId: reg.current_workspace_id };
}
function startPlayer(code) {
  const sock = ioClient(`${BASE}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
  const got = { registered: null, paired: null, updates: [] };
  sock.on('connect', () => sock.emit('device:register', { pairing_code: code, device_info: { app_version: 'test', screen_width: 1920, screen_height: 1080 } }));
  sock.on('device:registered', (d) => { got.registered = d; });
  sock.on('device:paired', (d) => { got.paired = d; });
  sock.on('device:playlist-update', (p) => { got.updates.push(p); });
  return { sock, got };
}
async function until(fn, ms = 8000) {
  for (let t = 0; t < ms; t += 50) { if (fn()) return true; await sleep(50); }
  return false;
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
});

after(() => { try { db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } });

function addDevice(ws, userId, name) {
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, created_at)
              VALUES (?, ?, 'offline', ?, ?, ?, 'apk', strftime('%s','now'))`).run(id, name, ws, userId, crypto.randomBytes(32).toString('hex'));
  return id;
}

test('fresh-1/2/3: a published two-zone playlist, a deck on a data source and a wall survive export and import', async () => {
  const a = await register();
  const H = { 'X-Workspace-Id': a.wsId };
  // A two-zone layout and a playlist on it: a text in Main, a clock in Side. Published, assigned.
  const L = ok(await call(a.token, 'POST', '/api/layouts', { name: 'Counter split', zones: [
    { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 70, height_percent: 100 },
    { name: 'Side', x_percent: 70, y_percent: 0, width_percent: 30, height_percent: 100 }] }, H), 'layout');
  const main = L.zones.find((z) => z.name === 'Main').id;
  const side = L.zones.find((z) => z.name === 'Side').id;
  const txt = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'text', name: 'Hello', config: { html: '<p>HELLO</p>' } }, H), 'text widget');
  const clk = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'clock', name: 'Clock', config: {} }, H), 'clock widget');
  const pl = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Zoned' }, H), 'playlist');
  ok(await call(a.token, 'PUT', `/api/playlists/${pl.id}`, { layout_id: L.id }, H), 'playlist layout');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: txt.id, zone_id: main, duration_sec: 5 }, H), 'main item');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: clk.id, zone_id: side, duration_sec: 5 }, H), 'side item');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/publish`, {}, H), 'publish');
  // A draft edit after the publish: the import must restore what was PUBLISHED, not this draft.
  const extra = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'text', name: 'Draft only', config: { html: '<p>DRAFT</p>' } }, H), 'draft widget');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: extra.id, zone_id: main, duration_sec: 5 }, H), 'draft item');
  const counter = addDevice(a.wsId, a.userId, 'Shop counter');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/assign`, { device_id: counter }, H), 'assign');

  // A menu board: a table source, a deck that names it, published; plus a source with a secret.
  const ds = ok(await call(a.token, 'POST', '/api/data-sources', { name: 'Specials', slug: 'specials', type: 'table',
    config: { columns: ['key', 'value'], rows: [['soup', 'Tomato'], ['main', 'Risotto']], key_column: 'key' } }, H), 'data source');
  assert.equal(ds.slug, 'specials');
  const rest = await call(a.token, 'POST', '/api/data-sources', { name: 'Stock', slug: 'stock', type: 'rest',
    config: { url: 'https://example.com/stock.json', auth_type: 'bearer', auth_token: 'TOPSECRET-123' } }, H);
  const deck = ok(await call(a.token, 'POST', '/api/slide-decks', { name: 'Lunch menu', doc: { slides: [{
    template: { elements: [{ slot: 'n', kind: 'head', box: { x: 0, y: 0, w: 100, h: 20 } }] },
    fields: { n: 'Soup: {{ds:specials.soup}}' }, dwell_sec: 8 }] } }, H), 'deck');
  const dp = ok(await call(a.token, 'POST', `/api/slide-decks/${deck.id}/publish`, {}, H), 'deck publish');
  const menu = addDevice(a.wsId, a.userId, 'Menu board');
  ok(await call(a.token, 'POST', `/api/playlists/${dp.published.playlist_id}/assign`, { device_id: menu }, H), 'assign menu');

  // A 2x1 wall.
  const wl = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Wall loop' }, H), 'wall playlist');
  ok(await call(a.token, 'POST', `/api/playlists/${wl.id}/items`, { widget_id: txt.id, duration_sec: 5 }, H), 'wall item');
  ok(await call(a.token, 'POST', `/api/playlists/${wl.id}/publish`, {}, H), 'wall publish');
  const wA = addDevice(a.wsId, a.userId, 'Wall left'), wB = addDevice(a.wsId, a.userId, 'Wall right');
  const w = ok(await call(a.token, 'POST', '/api/walls', { name: 'FRONT', grid_cols: 2, grid_rows: 1 }, H), 'wall');
  ok(await call(a.token, 'PUT', `/api/walls/${w.id}/devices`, { devices: [
    { device_id: wA, grid_col: 0, grid_row: 0 }, { device_id: wB, grid_col: 1, grid_row: 0 }] }, H), 'wall panels');
  ok(await call(a.token, 'PUT', `/api/walls/${w.id}`, { playlist_id: wl.id, leader_device_id: wA }, H), 'wall playlist');

  const ex = await call(a.token, 'GET', '/api/status/export');
  assert.equal(ex.status, 200);
  assert.equal(ex.body.format, 'screentinker-export-v3');
  const exPl = ex.body.playlists.find((p) => p.id === pl.id);
  assert.equal(exPl.status, 'draft', 'the draft edit is pending');
  assert.ok(exPl.published_structure, 'the published version travels');
  assert.deepEqual(ex.body.playlist_items.filter((i) => i.playlist_id === pl.id).map((i) => i.zone_id).sort(), [main, main, side].sort(), 'items carry their zone');
  assert.equal(ex.body.data_sources.find((d) => d.slug === 'specials').name, 'Specials');
  assert.equal(ex.body.slide_decks.length, 1);
  assert.equal(JSON.stringify(ex.body).includes('TOPSECRET-123'), false, 'no decrypted secret in the file');
  // The personal export carries the sources its decks and widgets name; the workspace export all.
  assert.equal(ex.body.data_sources.some((d) => d.slug === 'stock'), false, 'an unused source is not "my data"');
  const exw = await call(a.token, 'GET', '/api/status/export?scope=workspace');
  assert.equal(exw.status, 200, JSON.stringify(exw.body).slice(0, 300));
  assert.equal(exw.body.format, 'screentinker-export-v3');
  assert.equal(JSON.stringify(exw.body).includes('TOPSECRET-123'), false, 'no decrypted secret in the workspace file');
  assert.equal(rest.status, 201, JSON.stringify(rest.body));
  const st = exw.body.data_sources.find((d) => d.slug === 'stock');
  assert.ok(st, 'the source with a secret is exported');
  assert.equal(JSON.stringify(st).includes('enc:v1:'), false, 'nor an encrypted one');
  // A row another member created in the workspace is in the workspace export, not in "my data".
  const colleague = await register();
  const other = crypto.randomUUID();
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config, created_at) VALUES (?, ?, ?, 'text', 'Colleague', '{}', strftime('%s','now'))").run(other, colleague.userId, a.wsId);
  assert.ok((await call(a.token, 'GET', '/api/status/export?scope=workspace')).body.widgets.some((x) => x.id === other));
  assert.equal((await call(a.token, 'GET', '/api/status/export')).body.widgets.some((x) => x.id === other), false);

  // The other side: a fresh workspace. The zoned playlist's draft edit is published by hand here so
  // the export holds one published playlist with a pending draft, and one exactly as published.
  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', exw.body, { 'X-Forwarded-For': '198.51.100.91' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.ok(im.body.stats.playlists_published >= 3, JSON.stringify(im.body.stats) + JSON.stringify(exw.body.playlists.map((p) => [p.name, p.status])) + JSON.stringify(exw.body.widgets.map((x) => [x.name, x.widget_type])));
  assert.equal(im.body.stats.slide_decks, 1);
  assert.ok(im.body.stats.data_sources >= 1);

  const newPl = db.prepare("SELECT * FROM playlists WHERE workspace_id = ? AND name = 'Zoned'").get(b.wsId);
  assert.equal(newPl.status, 'draft', 'its unpublished edits are still unpublished');
  assert.ok(newPl.published_snapshot, 'and its published version is live');
  const newLayout = db.prepare("SELECT id FROM layouts WHERE workspace_id = ? AND name = 'Counter split'").get(b.wsId);
  assert.equal(newPl.published_layout_id, newLayout.id);
  const zones = Object.fromEntries(db.prepare('SELECT id, name FROM layout_zones WHERE layout_id = ?').all(newLayout.id).map((z) => [z.name, z.id]));
  const items = db.prepare('SELECT zone_id FROM playlist_items WHERE playlist_id = ?').all(newPl.id).map((r) => r.zone_id).sort();
  assert.deepEqual(items, [zones.Main, zones.Main, zones.Side].sort(), 'fresh-2: every item keeps its zone');
  const snap = JSON.parse(newPl.published_snapshot);
  assert.equal(snap.length, 2, 'the published version (without the later draft item)');
  assert.deepEqual(snap.map((i) => i.zone_id).sort(), [zones.Main, zones.Side].sort());

  const newDs = db.prepare("SELECT * FROM data_sources WHERE workspace_id = ? AND slug = 'specials'").get(b.wsId);
  assert.ok(newDs, 'fresh-3: the data source keeps its slug');
  const stockHere = db.prepare("SELECT * FROM data_sources WHERE workspace_id = ? AND slug = 'stock'").get(b.wsId);
  assert.equal(stockHere.last_status, 'error', 'a source whose secret did not travel says so: ' + JSON.stringify(stockHere) + JSON.stringify(st));
  assert.ok(im.body.notes.some((n) => /credentials/.test(n)));
  const newDeck = db.prepare('SELECT * FROM slide_decks WHERE workspace_id = ?').get(b.wsId);
  assert.ok(newDeck && newDeck.doc.includes('{{ds:specials.soup}}'), 'the deck and its binding');
  const deckPl = db.prepare('SELECT * FROM playlists WHERE id = ?').get(newDeck.playlist_id);
  assert.equal(deckPl.workspace_id, b.wsId, "the deck's playlist is the imported one");
  const pubIds = JSON.parse(newDeck.published_widget_ids);
  assert.equal(pubIds.length, 1);
  assert.equal(db.prepare('SELECT workspace_id FROM widgets WHERE id = ?').get(pubIds[0]).workspace_id, b.wsId);
  assert.equal(JSON.parse(newDeck.doc).slides[0].widget_id, pubIds[0], "the slide names the imported widget");

  // Pair a player into the waiting "Shop counter": it gets both zones at once.
  const place = im.body.device_pairings.find((d) => d.name === 'Shop counter').device_id;
  const code = String(crypto.randomInt(100000, 1000000));
  const player = startPlayer(code);
  try {
    assert.ok(await until(() => player.got.registered), 'the player registers');
    const pr = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: place });
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.ok(await until(() => player.got.updates.some((u) => (u.assignments || []).length)), 'fresh-1: the player gets content at once');
    const u = [...player.got.updates].reverse().find((x) => (x.assignments || []).length);
    assert.ok(u.layout && Array.isArray(u.layout.zones) && u.layout.zones.length === 2, `two zones: ${JSON.stringify(u.layout).slice(0, 300)}`);
    const zoneIds = new Set(u.layout.zones.map((z) => z.id));
    assert.deepEqual(new Set(u.assignments.map((x) => x.zone_id)), zoneIds, 'one item in each zone');
  } finally { player.sock.close(); }

  // The menu board's player gets the slide.
  const placeMenu = im.body.device_pairings.find((d) => d.name === 'Menu board').device_id;
  const code2 = String(crypto.randomInt(100000, 1000000));
  const p2 = startPlayer(code2);
  try {
    assert.ok(await until(() => p2.got.registered));
    assert.equal((await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code2, replaces_device_id: placeMenu })).status, 200);
    assert.ok(await until(() => p2.got.updates.some((x) => (x.assignments || []).some((it) => it.widget_id === pubIds[0]))), 'the menu board plays its slide');
  } finally { p2.sock.close(); }
});

test('fresh-1: an older (v2) export still imports; its playlists arrive as drafts and the notes say so', async () => {
  const b = await register();
  const v2 = { format: 'screentinker-export-v2', widgets: [{ id: 'w1', widget_type: 'text', name: 'T', config: { html: 'x' } }],
    playlists: [{ id: 'p1', name: 'Old' }], playlist_items: [{ id: 1, playlist_id: 'p1', widget_id: 'w1', sort_order: 0, duration_sec: 5 }] };
  const im = await call(b.token, 'POST', '/api/status/import', v2, { 'X-Forwarded-For': '198.51.100.92' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.equal(db.prepare("SELECT status FROM playlists WHERE workspace_id = ? AND name = 'Old'").get(b.wsId).status, 'draft');
  assert.ok(im.body.notes.some((n) => /drafts/.test(n)), JSON.stringify(im.body.notes));
});

test('fresh-1: a structure naming another tenant\'s content is not restored', async () => {
  const a = await register();
  const foreign = crypto.randomUUID();
  db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size, created_at) VALUES (?, ?, ?, 'secret.png', 'secret.png', 'image/png', 1, strftime('%s','now'))").run(foreign, a.userId, a.wsId);
  const b = await register();
  const v3 = { format: 'screentinker-export-v3', widgets: [{ id: 'w1', widget_type: 'text', name: 'T', config: { html: 'x' } }],
    playlists: [{ id: 'p1', name: 'Sneaky', status: 'published', published_structure: JSON.stringify([{ content_id: foreign, sort_order: 0, duration_sec: 5 }, { widget_id: 'w1', sort_order: 1, duration_sec: 5 }]) }],
    playlist_items: [{ id: 1, playlist_id: 'p1', widget_id: 'w1', sort_order: 0, duration_sec: 5 }] };
  const im = await call(b.token, 'POST', '/api/status/import', v3, { 'X-Forwarded-For': '198.51.100.93' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  const row = db.prepare("SELECT * FROM playlists WHERE workspace_id = ? AND name = 'Sneaky'").get(b.wsId);
  assert.equal(row.status, 'published');
  assert.equal(row.published_snapshot.includes(foreign), false, 'the foreign id is dropped');
  assert.equal(row.published_structure.includes(foreign), false);
  assert.equal(JSON.parse(row.published_snapshot).length, 1);
});

test('verify5-2: a widget config encoded twice in an old export is imported as the object', async () => {
  const b = await register();
  const twice = JSON.stringify(JSON.stringify({ html: '<p>HELLO</p>' }));   // a string holding a JSON string
  const v2 = { format: 'screentinker-export-v2', widgets: [
    { id: 'w1', widget_type: 'text', name: 'Twice', config: twice },
    { id: 'w2', widget_type: 'text', name: 'Once', config: JSON.stringify({ html: '<p>ONCE</p>' }) },
    { id: 'w3', widget_type: 'text', name: 'Object', config: { html: '<p>OBJ</p>' } }] };
  const im = await call(b.token, 'POST', '/api/status/import', v2, { 'X-Forwarded-For': '198.51.100.94' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  for (const [name, html] of [['Twice', '<p>HELLO</p>'], ['Once', '<p>ONCE</p>'], ['Object', '<p>OBJ</p>']]) {
    const row = db.prepare('SELECT config FROM widgets WHERE workspace_id = ? AND name = ?').get(b.wsId, name);
    assert.deepEqual(JSON.parse(row.config), { html }, `${name} is stored once`);
  }
});

test('fresh-3: a data source slug already taken here gets a new one and the imported deck follows it', async () => {
  const b = await register();
  const H = { 'X-Workspace-Id': b.wsId };
  ok(await call(b.token, 'POST', '/api/data-sources', { name: 'Specials', slug: 'specials', type: 'table', config: { columns: ['key', 'value'], rows: [['soup', 'Local']], key_column: 'key' } }, H), 'existing source');
  const v3 = { format: 'screentinker-export-v3',
    data_sources: [{ id: 'ds_x', slug: 'specials', name: 'Specials', type: 'table', config: JSON.stringify({ columns: ['key', 'value'], rows: [['soup', 'Imported']], key_column: 'key' }) }],
    slide_decks: [{ id: 'd1', name: 'Menu', doc: JSON.stringify({ slides: [{ template: { elements: [{ slot: 'n', kind: 'head', box: { x: 0, y: 0, w: 100, h: 20 } }] }, fields: { n: 'Soup: {{ds:specials.soup}}' }, dwell_sec: 8 }] }) }] };
  const im = await call(b.token, 'POST', '/api/status/import', v3, { 'X-Forwarded-For': '198.51.100.95' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  const slugs = db.prepare('SELECT slug FROM data_sources WHERE workspace_id = ? ORDER BY slug').all(b.wsId).map((r) => r.slug);
  assert.deepEqual(slugs, ['specials', 'specials_1']);
  const doc = db.prepare("SELECT doc FROM slide_decks WHERE workspace_id = ? AND name = 'Menu'").get(b.wsId).doc;
  assert.ok(doc.includes('{{ds:specials_1.soup}}'), doc);
});

test('Export this workspace is for its admins: an editor is refused and told what they can export', async () => {
  const a = await register();
  const c = await register();
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(a.wsId, c.userId);
  const sw = await call(c.token, 'POST', '/api/auth/switch-workspace', { workspace_id: a.wsId });
  assert.equal(sw.status, 200, JSON.stringify(sw.body));
  const tok = sw.body.token;
  const xff = { 'X-Forwarded-For': '198.51.100.96' };
  const r = await call(tok, 'GET', '/api/status/export?scope=workspace', undefined, xff);
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'workspace_admin_required');
  const mine = await call(tok, 'GET', '/api/status/export', undefined, xff);
  assert.equal(mine.status, 200, 'their own data still exports: ' + JSON.stringify(mine.body));
});
