'use strict';

/*
 * QA pass 6 verify findings, against a real server process (verify6-1, 2, 3, 4, 7) and the
 * dashboard source (verify6-5, 6).
 *
 *   verify6-1  a nested child's unpublished draft reached the parent's screens after an import (and
 *              after any system republish of the parent, such as a sibling child's publish)
 *   verify6-2  the pairing lockout's 429 gave no wait, and the per-minute limit promised 60 s while
 *              a 15 minute lockout was armed
 *   verify6-3  POST /api/workspaces stored a name sent as an object or a list
 *   verify6-4  "name must be text" 400s without `field`
 *   verify6-5  "Reload their version" left the discarded deck name in the header
 *   verify6-6  the playlist Sort button never re-read a stale list
 *   verify6-7  a data source without credentials was exported as "credentials removed"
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
const DATA_DIR = path.join(os.tmpdir(), 'st-qa6v-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';
const FE = path.join(__dirname, '..', '..', 'frontend', 'js');
let proc, BASE, db;

const xff = () => `198.18.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}`;
const call = async (token, method, p, body, extra = {}) => {
  const res = await fetch(BASE + p, { method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, body: json, headers: res.headers };
};
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
async function register() {
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff() },
    body: JSON.stringify({ email: 'x' + crypto.randomBytes(4).toString('hex') + '@example.com', password: 'Passw0rd123', name: 'X' }) })).json();
  return { token: reg.token, userId: reg.user.id, wsId: reg.current_workspace_id };
}
function startPlayer(code) {
  const sock = ioClient(`${BASE}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
  const got = { registered: null, updates: [] };
  sock.on('connect', () => sock.emit('device:register', { pairing_code: code, device_info: { app_version: 'test', screen_width: 1920, screen_height: 1080 } }));
  sock.on('device:registered', (d) => { got.registered = d; });
  sock.on('device:playlist-update', (p) => { got.updates.push(p); });
  return { sock, got };
}
async function until(fn, ms = 8000) {
  for (let t = 0; t < ms; t += 50) { if (fn()) return true; await sleep(50); }
  return false;
}
function addDevice(ws, userId, name) {
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, created_at)
              VALUES (?, ?, 'offline', ?, ?, ?, 'apk', strftime('%s','now'))`).run(id, name, ws, userId, crypto.randomBytes(32).toString('hex'));
  return id;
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

const widget = async (a, name) => ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'text', name, config: { html: `<p>${name}</p>` } }), 'widget ' + name);
const snapshotNames = (playlistId) => JSON.parse(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(playlistId).published_snapshot || '[]')
  .map((i) => (db.prepare('SELECT name FROM widgets WHERE id = ?').get(i.widget_id) || {}).name);

test('verify6-1: a nested child\'s draft stays off the parent\'s screens after a sibling\'s publish and after an import', async () => {
  const a = await register();
  const red = await widget(a, 'Red'), green = await widget(a, 'Green'), blue = await widget(a, 'Blue');
  const loop = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Loop' }), 'Loop');
  ok(await call(a.token, 'POST', `/api/playlists/${loop.id}/items`, { widget_id: green.id, duration_sec: 5 }), 'Loop item');
  ok(await call(a.token, 'POST', `/api/playlists/${loop.id}/publish`, {}), 'Loop publish');
  const other = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Other' }), 'Other');
  ok(await call(a.token, 'POST', `/api/playlists/${other.id}/items`, { widget_id: blue.id, duration_sec: 5 }), 'Other item');
  ok(await call(a.token, 'POST', `/api/playlists/${other.id}/publish`, {}), 'Other publish');
  const parent = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Parent' }), 'Parent');
  ok(await call(a.token, 'POST', `/api/playlists/${parent.id}/items`, { widget_id: red.id, duration_sec: 5 }), 'Parent item');
  ok(await call(a.token, 'POST', `/api/playlists/${parent.id}/items`, { child_playlist_id: loop.id, duration_sec: 5 }), 'Parent -> Loop');
  ok(await call(a.token, 'POST', `/api/playlists/${parent.id}/items`, { child_playlist_id: other.id, duration_sec: 5 }), 'Parent -> Other');
  ok(await call(a.token, 'POST', `/api/playlists/${parent.id}/publish`, {}), 'Parent publish');
  assert.deepEqual(snapshotNames(parent.id), ['Red', 'Green', 'Blue']);
  const screen = addDevice(a.wsId, a.userId, 'Nested');
  ok(await call(a.token, 'POST', `/api/playlists/${parent.id}/assign`, { device_id: screen }), 'assign');

  // Loop gets a draft-only item (its published item stays Green).
  ok(await call(a.token, 'POST', `/api/playlists/${loop.id}/items`, { widget_id: red.id, duration_sec: 5 }), 'Loop draft item');
  assert.equal(db.prepare('SELECT status FROM playlists WHERE id = ?').get(loop.id).status, 'draft');

  // A sibling child's publish republishes Parent: Loop contributes its published rows, not its draft.
  ok(await call(a.token, 'POST', `/api/playlists/${other.id}/items`, { widget_id: green.id, duration_sec: 5 }), 'Other new item');
  ok(await call(a.token, 'POST', `/api/playlists/${other.id}/publish`, {}), 'Other publish again');
  assert.deepEqual(snapshotNames(parent.id), ['Red', 'Green', 'Blue', 'Green'], 'Loop\'s draft item did not ride along');

  // Export, import elsewhere, pair a player into the waiting screen.
  const ex = await call(a.token, 'GET', '/api/status/export?scope=workspace', undefined, { 'X-Forwarded-For': xff() });
  assert.equal(ex.status, 200);
  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', ex.body, { 'X-Forwarded-For': xff() });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  const newLoop = db.prepare("SELECT * FROM playlists WHERE workspace_id = ? AND name = 'Loop'").get(b.wsId);
  const newParent = db.prepare("SELECT * FROM playlists WHERE workspace_id = ? AND name = 'Parent'").get(b.wsId);
  assert.equal(newLoop.status, 'draft', 'the imported Loop keeps its unpublished edit as a draft');
  assert.deepEqual(snapshotNames(newLoop.id), ['Green'], 'and plays its published version');
  assert.deepEqual(snapshotNames(newParent.id), ['Red', 'Green', 'Blue', 'Green'], 'the imported Parent flattens Loop\'s published rows');

  const place = im.body.device_pairings.find((d) => d.name === 'Nested').device_id;
  const code = String(crypto.randomInt(100000, 1000000));
  const player = startPlayer(code);
  try {
    assert.ok(await until(() => player.got.registered), 'the player registers');
    const pr = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: place }, { 'X-Forwarded-For': xff() });
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.ok(await until(() => player.got.updates.some((u) => (u.assignments || []).length)), 'the player gets content');
    const u = player.got.updates.find((x) => (x.assignments || []).length);
    const names = u.assignments.map((x) => (db.prepare('SELECT name FROM widgets WHERE id = ?').get(x.widget_id) || {}).name);
    assert.deepEqual(names, ['Red', 'Green', 'Blue', 'Green'], 'the player plays no never-published item');
  } finally { player.sock.close(); }
});

test('verify6-2: the pairing lockout says how long it lasts, on its own 429 and on the per-minute one', async () => {
  const a = await register();
  const net1 = '203.0.113.17';
  for (let i = 0; i < 5; i++) {
    const r = await call(a.token, 'POST', '/api/provision/pair', { pairing_code: String(100000 + i) }, { 'X-Forwarded-For': net1 });
    assert.equal(r.status, 404, `wrong code ${i}: ${JSON.stringify(r.body)}`);
  }
  // Sixth from the same network: the per-minute limit, but the wait is the armed lockout's.
  const r6 = await call(a.token, 'POST', '/api/provision/pair', { pairing_code: '100009' }, { 'X-Forwarded-For': net1 });
  assert.equal(r6.status, 429);
  assert.equal(r6.body.code, 'PAIR_RATE_LIMITED');
  assert.ok(r6.body.retry_after > 60 && r6.body.retry_after <= 15 * 60, `the lockout's wait, not 60 s: ${r6.body.retry_after}`);
  assert.equal(r6.headers.get('retry-after'), String(r6.body.retry_after));
  assert.match(r6.body.error, new RegExp(`Wait ${r6.body.retry_after} seconds, then try again`));

  // A VALID code from another network (the per-minute limit does not apply): the lockout, documented
  // as 15 minutes on the account, refuses it and says the same wait.
  const code = String(crypto.randomInt(100000, 1000000));
  const player = startPlayer(code);
  try {
    assert.ok(await until(() => player.got.registered));
    const r = await call(a.token, 'POST', '/api/provision/pair', { pairing_code: code }, { 'X-Forwarded-For': '192.0.2.44' });
    assert.equal(r.status, 429, JSON.stringify(r.body));
    assert.equal(r.body.code, 'PAIR_RATE_LIMITED');
    assert.ok(r.body.retry_after > 60 && r.body.retry_after <= 15 * 60, String(r.body.retry_after));
    assert.equal(r.headers.get('retry-after'), String(r.body.retry_after));
    assert.match(r.body.error, /Wait \d+ seconds, then try again/);
  } finally { player.sock.close(); }

  // Code and docs agree on the rule.
  const lock = require('../lib/pair-lockout');
  assert.equal(lock.MAX_FAILS, 5);
  assert.equal(lock.LOCKOUT_MS, 15 * 60 * 1000);
  const spec = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'openapi.yaml'), 'utf8');
  assert.match(spec, /after 5 unknown codes in 15 minutes, pairing is locked for 15\s+minutes/);
});

test('verify6-3: POST /api/workspaces refuses a name or slug that is not text, like PATCH', async () => {
  const a = await register();
  for (const [body, field] of [[{ name: { a: 1 } }, 'name'], [{ name: ['x', 'y'] }, 'name'], [{ name: 'Ok', slug: ['ok'] }, 'slug'], [{ name: 'Ok', slug: { a: 1 } }, 'slug']]) {
    const r = await call(a.token, 'POST', '/api/workspaces', body);
    assert.equal(r.status, 400, JSON.stringify(body) + ' ' + JSON.stringify(r.body));
    assert.equal(r.body.field, field);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM workspaces WHERE name IN ('[object Object]', 'x,y')").get().n, 0);
  const p = await call(a.token, 'PATCH', `/api/workspaces/${a.wsId}`, { slug: ['ok'] });
  assert.equal(p.status, 400);
  assert.equal(p.body.field, 'slug');
  assert.equal((await call(a.token, 'POST', '/api/workspaces', { name: 'Second', slug: 'second' })).status, 201, 'text still works');
});

test('verify6-4: every wrong-typed name 400 names the field', async () => {
  const a = await register();
  const pl = ok(await call(a.token, 'POST', '/api/playlists', { name: 'P' }), 'playlist');
  const dev = addDevice(a.wsId, a.userId, 'D');
  const routes = [
    ['/api/automation', { kind: 'emergency' }],
    ['/api/cap-feeds', { url: 'https://example.com/cap.xml' }],
    ['/api/site-caches', {}],
    ['/api/alert-channels', { kind: 'webhook', config: { url: 'https://example.com/h' } }],
    ['/api/triggers', { kind: 'normal', device_id: dev, playlist_id: pl.id }],
    ['/api/device-endpoints', { device_id: dev, url: 'http://192.168.1.5/x' }],
    ['/api/experiments', {}],
    ['/api/social/connections', { kind: 'instagram' }],
    ['/api/social/feeds', { kind: 'rss' }],
    ['/api/bi-connections', { kind: 'grafana' }],
    ['/api/playlists', {}],
    ['/api/widgets', { widget_type: 'text', config: {} }],
    ['/api/folders', {}],
  ];
  const wrong = [];
  for (const [p, rest] of routes) {
    for (const name of [{ a: 1 }, ['x', 'y']]) {
      const r = await call(a.token, 'POST', p, { ...rest, name });
      if (r.status !== 400 || r.body.field !== 'name' || r.body.error !== 'name must be text') wrong.push(`${p} ${JSON.stringify(name)} -> ${r.status} ${JSON.stringify(r.body)}`);
    }
  }
  assert.deepEqual(wrong, []);
  // The helper names a field only from its own message shape.
  const { errorBody } = require('../lib/api-errors');
  assert.deepEqual(errorBody('title must be text'), { error: 'title must be text', field: 'title' });
  assert.deepEqual(errorBody('name required'), { error: 'name required' });
  assert.deepEqual(errorBody('bad', 'url'), { error: 'bad', field: 'url' });
});

test('verify6-7: only a source that had credentials is exported as needing them again', async () => {
  const { scrubJson } = require('../lib/mesh/replication');
  // The scrub keeps the auth setting and still drops every secret.
  assert.deepEqual(JSON.parse(scrubJson(JSON.stringify({ url: 'u', auth_type: 'none' }))), { url: 'u', auth_type: 'none' });
  assert.equal(scrubJson('{"url":"u","auth_type":"none","auth_token":""}'), '{"url":"u","auth_type":"none","auth_token":""}', 'nothing to remove: unchanged');
  assert.deepEqual(JSON.parse(scrubJson(JSON.stringify({ auth_type: 'bearer', auth_token: 'T0KEN', password: 'pw', api_key: 'k', client_secret: 's', nested: { token: 1 } }))), { auth_type: 'bearer', nested: {} });
  assert.deepEqual(JSON.parse(scrubJson(JSON.stringify({ auth_type: 'enc:v1:abc' }))), {}, 'an encrypted value under any name');
  assert.deepEqual(JSON.parse(scrubJson(JSON.stringify({ auth_type: 'Bearer abc.def+ghi/jkl==' }))), {}, 'auth_type is kept only as a plain word');

  const a = await register();
  const H = { 'X-Workspace-Id': a.wsId };
  ok(await call(a.token, 'POST', '/api/data-sources', { name: 'Open', slug: 'open', type: 'rest',
    config: { url: 'https://example.com/o.json', auth_type: 'none', json_path: 'data.items' } }, H), 'no-auth source');
  ok(await call(a.token, 'POST', '/api/data-sources', { name: 'Locked', slug: 'locked', type: 'rest',
    config: { url: 'https://example.com/l.json', auth_type: 'bearer', auth_token: 'TOPSECRET-777' } }, H), 'bearer source');
  const ex = await call(a.token, 'GET', '/api/status/export?scope=workspace', undefined, { 'X-Forwarded-For': xff() });
  assert.equal(ex.status, 200);
  assert.equal(JSON.stringify(ex.body).includes('TOPSECRET-777'), false);
  assert.equal(JSON.stringify(ex.body).includes('enc:v1:'), false);
  const open = ex.body.data_sources.find((d) => d.slug === 'open');
  const locked = ex.body.data_sources.find((d) => d.slug === 'locked');
  assert.equal(open.credentials_removed, undefined, 'a source with no credentials has none removed');
  assert.equal(JSON.parse(open.config).auth_type, 'none');
  assert.equal(locked.credentials_removed, true);
  assert.equal(JSON.parse(locked.config).auth_type, 'bearer');
  assert.equal('auth_token' in JSON.parse(locked.config), false);

  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', ex.body, { 'X-Forwarded-For': xff() });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.equal(im.body.stats.data_sources_need_credentials, 1, JSON.stringify(im.body.stats));
  const openHere = db.prepare("SELECT * FROM data_sources WHERE workspace_id = ? AND slug = 'open'").get(b.wsId);
  const lockedHere = db.prepare("SELECT * FROM data_sources WHERE workspace_id = ? AND slug = 'locked'").get(b.wsId);
  assert.notEqual(openHere.last_status, 'error', JSON.stringify(openHere));
  assert.equal(lockedHere.last_status, 'error');
  assert.match(lockedHere.last_error, /enter the credentials again/);
});

test('verify6-5: Reload their version redraws the deck name in the header', () => {
  const src = fs.readFileSync(path.join(FE, 'views', 'slides.js'), 'utf8');
  const paint = src.slice(src.indexOf('function paintAll(container)'), src.indexOf('function paintAll(container)') + 300);
  assert.ok(paint.includes('renderHeaderName(container)'), 'paintAll repaints the header name');
  const start = src.indexOf('function renderHeaderName(container)');
  assert.ok(start > 0);
  let depth = 0, end = src.indexOf('{', start);
  for (let i = end; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { end = i + 1; break; } }
  // Run it against a stand-in header.
  const state = { deck: { name: 'Menu' } };
  const input = { value: 'Menu B1' };
  const container = { querySelector: (sel) => (sel === '#deckNameHeaderInput' ? input : null) };
  // eslint-disable-next-line no-new-func
  const fn = new Function('state', 't', `${src.slice(start, end)}; return renderHeaderName;`)(state, () => 'Untitled');
  fn(container);
  assert.equal(input.value, 'Menu', 'the reloaded name replaces the discarded one');
  input.value = 'Menu ';   // a name being typed, trailing space and all, is left alone
  fn(container);
  assert.equal(input.value, 'Menu ');
  // The reload branch goes through paintAll.
  const reload = src.slice(src.indexOf("if (choice === 'reload')"), src.indexOf("if (choice === 'reload')") + 400);
  assert.ok(reload.includes('paintAll(container)'));
});

test('verify6-6: the playlist Sort button re-reads a stale list like the arrows and drag', () => {
  const src = fs.readFileSync(path.join(FE, 'views', 'playlists.js'), 'utf8');
  const at = src.indexOf('api.reorderPlaylistItems(currentPlaylistId, order)');
  assert.ok(at > 0);
  const handler = src.slice(at, at + 700);
  assert.ok(handler.includes('await reorderFailed(err)'), 'the sort handler uses reorderFailed');
  assert.equal(handler.includes("showToast(err.message, 'error')"), false);
});
