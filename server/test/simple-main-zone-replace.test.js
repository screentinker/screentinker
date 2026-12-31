'use strict';

/*
 * Simple view (and the Manager app): Replace / Add on a screen that plays a LAYOUT changes the
 * layout's MAIN zone only, through the screen's own zone playlist and a zone override
 * (lib/zone-overrides.js mainZoneForDevice, views/simple-home.js showInMainZone). The shared
 * playlist, its other zones and the other screens on it stay exactly as they were, and a second
 * Replace reuses the screen's zone playlist instead of making another.
 *
 * The real showOnScreen() from frontend/js/views/simple-home.js is run (imports stripped) against a
 * spawned server, with an `api` that makes the same requests as frontend/js/api.js.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc, BASE, DATA_DIR, jwt, workspaceId, contentA, contentB, contentC, contentSide;

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'simple-home.js'), 'utf8');

const J = (t, b, m = 'POST') => ({
  method: m,
  headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
  ...(b === undefined ? {} : { body: JSON.stringify(b) }),
});
const raw = async (p, ...a) => { const r = await fetch(BASE + p, ...a); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const dbh = () => new (require('better-sqlite3'))(path.join(DATA_DIR, 'db', 'remote_display.db'));
const q = (sql, ...args) => { const d = dbh(); const v = d.prepare(sql).all(...args); d.close(); return v; };

// frontend/js/api.js request(): JSON in, JSON out, throws on an error status.
async function request(p, opts = {}) {
  const r = await fetch(`${BASE}/api${p}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error || String(r.status)), { status: r.status });
  return body;
}
const api = {
  getAssignments: (deviceId) => request(`/assignments/device/${deviceId}`),
  addAssignment: (deviceId, data) => request(`/assignments/device/${deviceId}`, { method: 'POST', body: JSON.stringify(data) }),
  deleteAssignment: (id, deviceId) => request(`/assignments/${id}${deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ''}`, { method: 'DELETE' }),
  assignPlaylistToDevice: (playlistId, device_id) => request(`/playlists/${playlistId}/assign`, { method: 'POST', body: JSON.stringify({ device_id }) }),
  clearDevicePlaylist: (device_id) => request(`/devices/${device_id}/playlist`, { method: 'DELETE' }),
  // The main-zone path (frontend/js/api.js): the same requests.
  getDeviceMainZone: (deviceId) => request(`/devices/${encodeURIComponent(deviceId)}/main-zone`),
  createPlaylist: (name, description) => request('/playlists', { method: 'POST', body: JSON.stringify({ name, description }) }),
  getPlaylistItems: (id) => request(`/playlists/${id}/items`),
  getPlaylist: (id) => request(`/playlists/${id}`),   // without it the "what is waiting" question was never reached here
  addPlaylistItem: (id, data) => request(`/playlists/${id}/items`, { method: 'POST', body: JSON.stringify(data) }),
  deletePlaylistItem: (id, itemId) => request(`/playlists/${id}/items/${itemId}`, { method: 'DELETE' }),
  setDeviceZoneOverride: (deviceId, zoneId, playlist_id) => request(`/devices/${encodeURIComponent(deviceId)}/zone-overrides/${encodeURIComponent(zoneId)}`, { method: 'PUT', body: JSON.stringify({ playlist_id }) }),
};
const publishOrSubmit = async (id) => { await request(`/playlists/${id}/publish`, { method: 'POST' }); return 'live'; };

function loadShowOnScreen() {
  const src = SRC
    .replace(/^import [\s\S]*?from '[^']+';\n/gm, '')
    .replace(/^export (const|function|async function|let) /gm, '$1 ')
    .replace(/^export \{[^}]*\};?$/gm, '');
  const box = { module: {}, URL, console, api, publishOrSubmit, window: {}, document: {}, t: (k, v) => `${k} ${JSON.stringify(v || {})}` };
  vm.runInNewContext(`${src}\nmodule.exports = { showOnScreen };`, box);
  return box.module.exports.showOnScreen;
}

// What the Simple view does: fetch devices + playlists, then showOnScreen on the chosen screen.
async function simple(deviceId, ids, how) {
  const [devices, playlists] = await Promise.all([request('/devices'), request('/playlists')]);
  const device = devices.find((d) => d.id === deviceId);
  return loadShowOnScreen()(device, ids, how, { devices, playlists });
}

const resolved = (id) => q('SELECT playlist_id, source FROM device_resolved_playlist WHERE device_id = ?', id)[0];
const draftOf = (pl) => q('SELECT content_id FROM playlist_items WHERE playlist_id = ? ORDER BY sort_order, id', pl).map((r) => r.content_id);
const playedBy = (pl) => JSON.parse(q('SELECT published_snapshot FROM playlists WHERE id = ?', pl)[0].published_snapshot || '[]').map((i) => i.content_id);

const mkContent = (name) => {
  const d = dbh(); const id = crypto.randomUUID();
  const u = d.prepare('SELECT id FROM users LIMIT 1').get();
  d.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, duration_sec)
             VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, u.id, workspaceId, name, `uploads/${name}`, 'image/jpeg', 10);
  d.close(); return id;
};
const mkDevice = (name) => {
  const d = dbh(); const id = crypto.randomUUID();
  const u = d.prepare('SELECT id FROM users LIMIT 1').get();
  d.prepare('INSERT INTO devices (id, user_id, workspace_id, name, pairing_code) VALUES (?, ?, ?, ?, ?)')
    .run(id, u.id, workspaceId, name, crypto.randomUUID().slice(0, 6));
  d.close(); return id;
};

before(async () => {
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'simple-main-zone-'));
  const logFd = fs.openSync(path.join(DATA_DIR, 'server.log'), 'a');
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot');
  const reg = await (await fetch(BASE + '/api/auth/register', J(null, {
    email: `simple${Date.now()}@example.com`, password: 'Passw0rd123', name: 'Simple',
  }))).json();
  jwt = reg.token; workspaceId = reg.current_workspace_id;
  contentA = mkContent('offer.jpg'); contentB = mkContent('new.jpg'); contentC = mkContent('later.jpg'); contentSide = mkContent('logo.jpg');
});
after(() => { try { proc.kill('SIGKILL'); } catch { /* */ } });


const mkLayout = () => {
  const d = dbh(); const id = crypto.randomUUID();
  const u = d.prepare('SELECT id FROM users LIMIT 1').get();
  d.prepare('INSERT INTO layouts (id, user_id, workspace_id, name, width, height) VALUES (?, ?, ?, ?, 1920, 1080)').run(id, u.id, workspaceId, 'Store');
  const main = crypto.randomUUID(), side = crypto.randomUUID();
  d.prepare('INSERT INTO layout_zones (id, layout_id, name, x_percent, y_percent, width_percent, height_percent, sort_order) VALUES (?, ?, ?, 0, 0, 75, 100, 0), (?, ?, ?, 75, 0, 25, 100, 1)')
    .run(main, id, 'Main', side, id, 'Side');
  d.close(); return { id, main, side };
};
const zoneRows = (deviceId) => q('SELECT zone_id, playlist_id FROM zone_overrides WHERE target_type = ? AND target_id = ?', 'device', deviceId);
const sharedItems = (pl) => q('SELECT content_id, zone_id FROM playlist_items WHERE playlist_id = ? ORDER BY sort_order, id', pl);
const playlistCount = () => q('SELECT COUNT(*) AS n FROM playlists')[0].n;

let L, shared, mine, other;
test('setup: two screens share a layout playlist with a Main and a Side zone', async () => {
  L = mkLayout();
  shared = (await raw('/api/playlists', J(jwt, { name: 'Store layout' }))).body;
  const d = dbh(); d.prepare('UPDATE playlists SET layout_id = ? WHERE id = ?').run(L.id, shared.id); d.close();
  await raw(`/api/playlists/${shared.id}/items`, J(jwt, { content_id: contentA, duration_sec: 10, zone_id: L.main }));
  await raw(`/api/playlists/${shared.id}/items`, J(jwt, { content_id: contentSide, duration_sec: 10, zone_id: L.side }));
  assert.equal((await raw(`/api/playlists/${shared.id}/publish`, J(jwt, {}))).status, 200);
  mine = mkDevice('Store 12'); other = mkDevice('Store 14');
  await raw(`/api/playlists/${shared.id}/assign`, J(jwt, { device_id: mine }));
  await raw(`/api/playlists/${shared.id}/assign`, J(jwt, { device_id: other }));
  const mz = await request(`/devices/${mine}/main-zone`);
  assert.equal(mz.zone.id, L.main);
  assert.deepEqual(mz.current.map((x) => x.content_id), [contentA]);
});

test('⚠️ Replace changes the main zone of THIS screen only; the shared playlist and the other screen stay', async () => {
  const before = sharedItems(shared.id);
  const r = await simple(mine, [contentB], 'replace');
  assert.equal(r.zone, 'Main');
  assert.deepEqual(sharedItems(shared.id), before, 'the shared playlist is not edited');
  assert.deepEqual(playedBy(shared.id).sort(), [contentA, contentSide].sort());
  assert.equal(resolved(mine).playlist_id, shared.id, 'the screen still plays the shared layout (no fork)');
  assert.equal(resolved(other).playlist_id, shared.id);
  const rows = zoneRows(mine);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].zone_id, L.main);
  assert.deepEqual(playedBy(rows[0].playlist_id), [contentB], 'the zone plays only the new picture');
  assert.equal(q('SELECT name FROM playlists WHERE id = ?', rows[0].playlist_id)[0].name, 'Store 12 \u00b7 Main');
  const mz = await request(`/devices/${mine}/main-zone`);
  assert.deepEqual(mz.current.map((x) => x.content_id), [contentB]);
  assert.equal(mz.override.own, true);
  const theirs = await request(`/devices/${other}/main-zone`);
  assert.deepEqual(theirs.current.map((x) => x.content_id), [contentA], 'the other screen still shows the shared offer');
  assert.equal(theirs.override, null);
});

test('a second Replace reuses the screen\'s zone playlist', async () => {
  const own = zoneRows(mine)[0].playlist_id;
  const n = playlistCount();
  await simple(mine, [contentC], 'replace');
  assert.equal(zoneRows(mine)[0].playlist_id, own);
  assert.equal(playlistCount(), n, 'no new playlist');
  assert.deepEqual(playedBy(own), [contentC]);
  assert.deepEqual(draftOf(own), [contentC]);
});

test('Add on a layout screen starts from what the main zone shows and appends', async () => {
  await simple(other, [contentC], 'add');
  const rows = zoneRows(other);
  assert.equal(rows.length, 1);
  assert.deepEqual(playedBy(rows[0].playlist_id), [contentA, contentC], 'nothing dropped, the new one added');
  assert.deepEqual(playedBy(shared.id).sort(), [contentA, contentSide].sort(), 'still not edited');
});

test('a playlist someone chose for the zone in the dashboard is never emptied', async () => {
  const chosen = (await raw('/api/playlists', J(jwt, { name: 'Hand-made offers' }))).body;
  await raw(`/api/playlists/${chosen.id}/items`, J(jwt, { content_id: contentA, duration_sec: 10 }));
  await raw(`/api/playlists/${chosen.id}/publish`, J(jwt, {}));
  await raw(`/api/devices/${mine}/zone-overrides/${L.main}`, J(jwt, { playlist_id: chosen.id }, 'PUT'));
  await simple(mine, [contentB], 'replace');
  assert.deepEqual(draftOf(chosen.id), [contentA], 'the chosen playlist keeps its items');
  assert.notEqual(zoneRows(mine)[0].playlist_id, chosen.id, 'the screen got its own zone playlist instead');
  assert.deepEqual(playedBy(zoneRows(mine)[0].playlist_id), [contentB]);
});
