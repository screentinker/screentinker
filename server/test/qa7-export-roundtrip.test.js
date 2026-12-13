'use strict';

/*
 * QA pass 7 verify7-1 and verify7-2: what decides what a screen plays survives a workspace export
 * and import.
 *   verify7-1: content expiry. An item that had expired stays inactive (and off the screen), a
 *              future expiry is kept, and an item whose expiry passed between export and import
 *              does not come back active.
 *   verify7-2: zone overrides (#1094) of groups and screens, mapped to the imported ids, and a
 *              screen's own override moves onto the player that takes the imported screen's place.
 * Each half is checked on a simulated player paired into the imported screen.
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
const DATA_DIR = path.join(os.tmpdir(), 'st-qa7rt-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';
let proc, BASE, db;

const xff = () => ({ 'X-Forwarded-For': `198.18.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}` });
const call = async (token, method, p, body, extra = {}) => {
  const res = await fetch(BASE + p, { method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, body: json };
};
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
async function register() {
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', ...xff() },
    body: JSON.stringify({ email: 'x' + crypto.randomBytes(4).toString('hex') + '@example.com', password: 'Passw0rd123', name: 'X' }) })).json();
  return { token: reg.token, userId: reg.user.id, wsId: reg.current_workspace_id };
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

/* A player pairs into the waiting imported screen; resolves with the first payload that has items. */
async function pairInto(token, placeId) {
  const code = String(crypto.randomInt(100000, 1000000));
  const sock = ioClient(`${BASE}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
  const got = { registered: null, updates: [] };
  sock.on('connect', () => sock.emit('device:register', { pairing_code: code,
    device_info: { app_version: 'test', screen_width: 1920, screen_height: 1080, capabilities: ['layout.campaign', 'playback.zones', 'layout.zones'] } }));
  sock.on('device:registered', (d) => { got.registered = d; });
  sock.on('device:playlist-update', (p) => { got.updates.push(p); });
  try {
    assert.ok(await until(() => got.registered), 'the player registers');
    const pr = await call(token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: placeId }, xff());
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.ok(await until(() => got.updates.some((u) => (u.assignments || []).length)), 'the player gets a playlist');
    await sleep(300);
    return { payload: [...got.updates].reverse().find((u) => (u.assignments || []).length), deviceId: got.registered.device_id };
  } finally { sock.close(); }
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

test('verify7-1: content expiry survives export and import; an expired item stays off the imported screen', async () => {
  const a = await register();
  const H = { 'X-Workspace-Id': a.wsId };
  const now = Math.floor(Date.now() / 1000);
  const mk = (name) => {
    const id = crypto.randomUUID();
    db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size, remote_url, created_at)
                VALUES (?, ?, ?, ?, '', 'image/png', 0, ?, strftime('%s','now'))`).run(id, a.userId, a.wsId, name + '.png', `https://example.com/${name}.png`);
    return id;
  };
  const ids = { red: mk('red'), promo: mk('promo'), later: mk('later'), stale: mk('stale') };
  const pl = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Shop' }, H), 'playlist');
  for (const k of ['red', 'promo', 'later', 'stale']) ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { content_id: ids[k], duration_sec: 5 }, H), 'item ' + k);
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/publish`, {}, H), 'publish');
  const till = addDevice(a.wsId, a.userId, 'Till');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/assign`, { device_id: till }, H), 'assign');
  // promo expired and the #157 sweep marked it; later expires next week; stale's expiry has passed
  // but the sweep has not run yet when the export is taken.
  db.prepare('UPDATE content SET expires_at = ?, is_active = 0 WHERE id = ?').run(now - 120, ids.promo);
  db.prepare('UPDATE content SET expires_at = ? WHERE id = ?').run(now + 7 * 86400, ids.later);
  db.prepare('UPDATE content SET expires_at = ? WHERE id = ?').run(now - 30, ids.stale);
  db.prepare('UPDATE content SET tags = ? WHERE id = ?').run(JSON.stringify(['lobby']), ids.red);

  const exw = await call(a.token, 'GET', '/api/status/export?scope=workspace', undefined, xff());
  assert.equal(exw.status, 200);
  const exC = Object.fromEntries(exw.body.content.map((c) => [c.filename, c]));
  assert.equal(exC['promo.png'].expires_at, now - 120);
  assert.equal(exC['promo.png'].is_active, 0);
  assert.equal(exC['later.png'].expires_at, now + 7 * 86400);
  assert.equal(exC['later.png'].is_active, 1);
  assert.equal(exC['red.png'].expires_at, null);
  assert.deepEqual(exC['red.png'].tags, ['lobby']);

  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', exw.body, xff());
  assert.equal(im.status, 200, JSON.stringify(im.body));
  const rows = Object.fromEntries(db.prepare('SELECT id, filename, expires_at, is_active, tags FROM content WHERE workspace_id = ?').all(b.wsId).map((r) => [r.filename, r]));
  assert.equal(rows['promo.png'].is_active, 0, 'an expired item stays inactive');
  assert.equal(rows['promo.png'].expires_at, now - 120);
  assert.equal(rows['later.png'].is_active, 1);
  assert.equal(rows['later.png'].expires_at, now + 7 * 86400, 'a future expiry is kept, so the sweep ends it on time');
  assert.equal(rows['stale.png'].is_active, 0, 'an expiry that passed before the import leaves the item inactive');
  assert.equal(rows['red.png'].expires_at, null);
  assert.equal(rows['red.png'].is_active, 1);
  assert.equal(rows['red.png'].tags, JSON.stringify(['lobby']));

  const name = Object.fromEntries(Object.values(rows).map((r) => [r.id, r.filename.replace(/\.png$/, '')]));
  const place = im.body.device_pairings.find((d) => d.name === 'Till').device_id;
  const { payload } = await pairInto(b.token, place);
  assert.deepEqual(payload.assignments.map((x) => name[x.content_id] || x.content_id), ['red', 'later']);
});

test('verify7-1: an older export without the keys imports active with no expiry; junk values are ignored', async () => {
  const b = await register();
  const v3 = { format: 'screentinker-export-v3', content: [
    { id: 'c1', filename: 'old.png', mime_type: 'image/png', remote_url: 'https://example.com/old.png' },
    { id: 'c2', filename: 'junk.png', mime_type: 'image/png', remote_url: 'https://example.com/junk.png', expires_at: 'soon', is_active: 'yes', tags: { a: 1 } },
  ] };
  const im = await call(b.token, 'POST', '/api/status/import', v3, xff());
  assert.equal(im.status, 200, JSON.stringify(im.body));
  const rows = Object.fromEntries(db.prepare('SELECT filename, expires_at, is_active, tags FROM content WHERE workspace_id = ?').all(b.wsId).map((r) => [r.filename, r]));
  assert.deepEqual({ ...rows['old.png'] }, { filename: 'old.png', expires_at: null, is_active: 1, tags: null });
  assert.deepEqual({ ...rows['junk.png'] }, { filename: 'junk.png', expires_at: null, is_active: 1, tags: null });
});

test('verify7-2: group and screen zone overrides survive export and import and reach the paired players', async () => {
  const a = await register();
  const H = { 'X-Workspace-Id': a.wsId };
  const widget = async (n) => ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'text', name: n, config: { html: `<p>${n}</p>` } }, H), 'widget ' + n).id;
  const w = { welcome: await widget('welcome'), side: await widget('side'), menu: await widget('menu'), lesson: await widget('lesson') };
  const L = ok(await call(a.token, 'POST', '/api/layouts', { name: 'Split', zones: [
    { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 70, height_percent: 100 },
    { name: 'Side', x_percent: 70, y_percent: 0, width_percent: 30, height_percent: 100 }] }, H), 'layout');
  const zones = ok(await call(a.token, 'GET', `/api/layouts/${L.id}`, undefined, H), 'layout get').zones;
  const zMain = zones.find((z) => z.name === 'Main').id;
  const zSide = zones.find((z) => z.name === 'Side').id;
  const plain = async (n, widgetId) => {
    const p = ok(await call(a.token, 'POST', '/api/playlists', { name: n }, H), 'playlist ' + n);
    ok(await call(a.token, 'POST', `/api/playlists/${p.id}/items`, { widget_id: widgetId, duration_sec: 8 }, H), 'item');
    ok(await call(a.token, 'POST', `/api/playlists/${p.id}/publish`, {}, H), 'publish ' + n);
    return p.id;
  };
  const wel = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Welcome' }, H), 'welcome');
  ok(await call(a.token, 'PUT', `/api/playlists/${wel.id}`, { layout_id: L.id }, H), 'welcome layout');
  ok(await call(a.token, 'POST', `/api/playlists/${wel.id}/items`, { widget_id: w.welcome, zone_id: zMain, duration_sec: 8 }, H), 'welcome item');
  ok(await call(a.token, 'POST', `/api/playlists/${wel.id}/items`, { widget_id: w.side, zone_id: zSide, duration_sec: 8 }, H), 'side item');
  ok(await call(a.token, 'POST', `/api/playlists/${wel.id}/publish`, {}, H), 'publish welcome');
  const menu = await plain('Menu', w.menu);
  const lesson = await plain('Lesson', w.lesson);
  const r101 = addDevice(a.wsId, a.userId, 'Room 101');
  const r102 = addDevice(a.wsId, a.userId, 'Room 102');
  const g = ok(await call(a.token, 'POST', '/api/groups', { name: 'Classrooms' }, H), 'group');
  for (const d of [r101, r102]) ok(await call(a.token, 'POST', `/api/groups/${g.id}/devices`, { device_id: d }, H), 'member');
  ok(await call(a.token, 'POST', `/api/groups/${g.id}/assign-playlist`, { playlist_id: wel.id }, H), 'group playlist');
  ok(await call(a.token, 'PUT', `/api/groups/${g.id}/zone-overrides/${zSide}`, { playlist_id: menu }, H), 'group override');
  ok(await call(a.token, 'PUT', `/api/devices/${r102}/zone-overrides/${zMain}`, { playlist_id: lesson }, H), 'screen override');

  const exw = await call(a.token, 'GET', '/api/status/export?scope=workspace', undefined, xff());
  assert.equal(exw.status, 200);
  assert.equal((exw.body.zone_overrides || []).length, 2, JSON.stringify(exw.body.zone_overrides));

  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', exw.body, xff());
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.equal(im.body.stats.zone_overrides, 2);
  const newG = db.prepare("SELECT id FROM device_groups WHERE workspace_id = ? AND name = 'Classrooms'").get(b.wsId);
  const newMenu = db.prepare("SELECT id FROM playlists WHERE workspace_id = ? AND name = 'Menu'").get(b.wsId);
  const groupRows = db.prepare("SELECT o.zone_id, o.playlist_id, o.workspace_id, z.name AS zone FROM zone_overrides o JOIN layout_zones z ON z.id = o.zone_id WHERE o.target_type = 'group' AND o.target_id = ?").all(newG.id);
  assert.deepEqual(groupRows.map((r) => [r.zone, r.playlist_id, r.workspace_id]), [['Side', newMenu.id, b.wsId]]);

  const wname = Object.fromEntries(db.prepare('SELECT id, name FROM widgets WHERE workspace_id = ?').all(b.wsId).map((r) => [r.id, r.name]));
  const names = (p) => p.assignments.map((x) => wname[x.widget_id] || x.widget_id).sort();
  const one = await pairInto(b.token, im.body.device_pairings.find((d) => d.name === 'Room 101').device_id);
  assert.deepEqual(names(one.payload), ['menu', 'welcome'], 'the side zone keeps the group override playlist');
  const two = await pairInto(b.token, im.body.device_pairings.find((d) => d.name === 'Room 102').device_id);
  assert.deepEqual(names(two.payload), ['lesson', 'menu'], 'the screen keeps its own main zone override');
  const own = db.prepare("SELECT COUNT(*) AS n FROM zone_overrides WHERE target_type = 'device' AND target_id = ?").get(two.deviceId).n;
  assert.equal(own, 1, 'the override moved onto the player that took the screen\'s place');
});

test('verify7-2: an override naming ids the file does not import is dropped', async () => {
  const b = await register();
  const v3 = { format: 'screentinker-export-v3',
    device_groups: [{ id: 'g1', name: 'G' }],
    zone_overrides: [{ target_type: 'group', target_id: 'g1', zone_id: crypto.randomUUID(), playlist_id: crypto.randomUUID() },
      { target_type: 'wall', target_id: 'g1', zone_id: 'z', playlist_id: 'p' }, 'junk'] };
  const im = await call(b.token, 'POST', '/api/status/import', v3, xff());
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.equal(im.body.stats.zone_overrides, undefined);
  assert.equal(im.body.stats.zone_overrides_skipped, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM zone_overrides WHERE workspace_id = ?').get(b.wsId).n, 0);
});

test('verify7-6: a key in a data source address is not in the workspace export, and the import asks for it', async () => {
  const a = await register();
  const H = { 'X-Workspace-Id': a.wsId };
  const mk = async (slug, url) => ok(await call(a.token, 'POST', '/api/data-sources', { name: slug, slug, type: 'rest', config: { url, auth_type: 'none' } }, H), 'source ' + slug);
  await mk('qs', 'https://example.com/o.json?api_key=SECRET_QS_000&city=London');
  await mk('frag', 'https://example.com/o.json#access_token=SECRET_FRAG_111');
  // The route refuses user:pass@ in an address; an older row (or another writer) can still hold one.
  db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config, created_at, updated_at) VALUES (?, ?, 'userinfo', 'userinfo', 'rest', ?, strftime('%s','now'), strftime('%s','now'))")
    .run('ds_' + crypto.randomUUID(), a.wsId, JSON.stringify({ url: 'https://feed:SECRET_PW_222@example.com/o.json', auth_type: 'none' }));
  await mk('weather', 'https://example.com/weather.json?city=London');
  const exw = await call(a.token, 'GET', '/api/status/export?scope=workspace', undefined, xff());
  assert.equal(exw.status, 200);
  assert.deepEqual(JSON.stringify(exw.body).match(/SECRET_[A-Z_0-9]+/g), null, 'no secret reaches the file');
  const bySlug = Object.fromEntries(exw.body.data_sources.map((d) => [d.slug, d]));
  for (const s of ['qs', 'frag', 'userinfo']) assert.equal(bySlug[s].credentials_removed, true, s);
  assert.equal(JSON.parse(bySlug.qs.config).url, 'https://example.com/o.json?api_key=&city=London');
  assert.equal(bySlug.weather.credentials_removed, undefined);
  assert.equal(JSON.parse(bySlug.weather.config).url, 'https://example.com/weather.json?city=London');

  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', exw.body, xff());
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.equal(im.body.stats.data_sources_need_credentials, 3);
  const rows = Object.fromEntries(db.prepare('SELECT slug, last_status, last_error FROM data_sources WHERE workspace_id = ?').all(b.wsId).map((r) => [r.slug, r]));
  for (const s of ['qs', 'frag', 'userinfo']) {
    assert.equal(rows[s].last_status, 'error', s);
    assert.match(rows[s].last_error, /enter the credentials again/);
  }
  assert.equal(rows.weather.last_status, 'pending');

  // A hand-made file that still carries a key in the address imports without it, asking for it.
  const c = await register();
  const hand = { format: 'screentinker-export-v3', data_sources: [{ slug: 'hand', name: 'hand', type: 'rest', config: { url: 'https://example.com/o.json?token=HANDMADE', auth_type: 'none' } }] };
  const im2 = await call(c.token, 'POST', '/api/status/import', hand, xff());
  assert.equal(im2.status, 200, JSON.stringify(im2.body));
  const h = db.prepare("SELECT config, last_status FROM data_sources WHERE workspace_id = ? AND slug = 'hand'").get(c.wsId);
  assert.equal(JSON.parse(h.config).url, 'https://example.com/o.json?token=');
  assert.equal(h.last_status, 'error');
});
