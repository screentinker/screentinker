'use strict';

/*
 * Video wall membership and geometry over HTTP (QA round 1):
 *   - a panel placed on a second wall leaves the first (no ghost row there: not in its canvas, not sent
 *     its commands), and the first wall's leader is re-picked;
 *   - a repeated device, two panels on one cell or a panel without grid_col is a 400, not a 500;
 *   - grid_cols / grid_rows / sync_mode and the numeric geometry are checked on create and update;
 *   - a wall panel plays the wall's playlist even when it has one of its own (kept for when it leaves),
 *     and assigning a playlist or adding content to a panel alone is 409 WALL_PANEL (qa-content-1).
 */

process.env.DATA_DIR = require('path').join(require('os').tmpdir(), 'st-wall-members-' + process.pid + '-' + Date.now());
process.env.JWT_SECRET = 'test-secret-wall-members';
process.env.NODE_ENV = 'test';
process.env.SELF_HOSTED = 'true';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');

const O = 'org-wm', WS = 'ws-wm', U = 'u-wm';
db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user',?)").run(U, 'wm@wall.local', 'wm');
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', U);
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Shop');
db.prepare('INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,?)').run(WS, U, 'workspace_admin');
for (const id of ['wm-a', 'wm-b', 'wm-c', 'wm-p', 'wm-q']) {
  db.prepare('INSERT OR IGNORE INTO devices (id,user_id,workspace_id,name) VALUES (?,?,?,?)').run(id, U, WS, id);
}

const emitted = [];
const nsp = {
  adapter: { rooms: new Map() }, sockets: new Map(),
  to: (room) => ({ emit: (ev, data) => emitted.push({ room, ev, data }) }),
  emit: () => {}, in: () => ({ fetchSockets: async () => [] }),
};
const app = express();
app.use(express.json());
app.set('io', { of: () => nsp });
app.use('/api/walls', requireAuth, resolveTenancy, require('../routes/video-walls'));
app.use('/api/playlists', requireAuth, resolveTenancy, require('../routes/playlists'));
app.use('/api/assignments', requireAuth, resolveTenancy, require('../routes/assignments'));
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

async function call(method, p, body) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const user = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(U);
  const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(user, WS)}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, json };
}

test('a panel placed on a second wall leaves the first one', async () => {
  const A = (await call('POST', '/api/walls', { name: 'A' })).json.id;
  const B = (await call('POST', '/api/walls', { name: 'B' })).json.id;
  assert.equal((await call('PUT', `/api/walls/${A}/devices`, { devices: [
    { device_id: 'wm-b', grid_col: 0, grid_row: 0 }, { device_id: 'wm-a', grid_col: 1, grid_row: 0 },
  ] })).status, 200);
  assert.equal((await call('GET', `/api/walls/${A}`)).json.leader_device_id, 'wm-b');

  assert.equal((await call('PUT', `/api/walls/${B}/devices`, { devices: [{ device_id: 'wm-b', grid_col: 0, grid_row: 0 }] })).status, 200);
  const a = (await call('GET', `/api/walls/${A}`)).json;
  assert.deepEqual(a.devices.map((d) => d.device_id), ['wm-a'], 'b is no longer on wall A');
  assert.equal(a.leader_device_id, 'wm-a', 'wall A re-picked its leader');
  assert.equal(db.prepare('SELECT wall_id FROM devices WHERE id = ?').get('wm-b').wall_id, B);

  const cmd = (await call('POST', `/api/walls/${A}/command`, { type: 'refresh' })).json;
  assert.deepEqual(cmd.results.map((r) => r.device_id), ['wm-a'], 'wall A commands reach only its own panels');
});

test('bad panel lists are a 400, not a 500', async () => {
  const W = (await call('POST', '/api/walls', { name: 'C' })).json.id;
  const dup = await call('PUT', `/api/walls/${W}/devices`, { devices: [
    { device_id: 'wm-c', grid_col: 0, grid_row: 0 }, { device_id: 'wm-c', grid_col: 1, grid_row: 0 }] });
  assert.equal(dup.status, 400); assert.match(dup.json.error, /more than once/);
  const cell = await call('PUT', `/api/walls/${W}/devices`, { devices: [
    { device_id: 'wm-c', grid_col: 0, grid_row: 0 }, { device_id: 'wm-a', grid_col: 0, grid_row: 0 }] });
  assert.equal(cell.status, 400); assert.match(cell.json.error, /grid cell/);
  const bad = await call('PUT', `/api/walls/${W}/devices`, { devices: [{ device_id: 'wm-c', grid_col: 'x', grid_row: 0 }] });
  assert.equal(bad.status, 400);
  // A free-form panel with only its canvas rect gets a synthetic cell.
  const free = await call('PUT', `/api/walls/${W}/devices`, { devices: [
    { device_id: 'wm-c', canvas_x: 0, canvas_y: 0, canvas_width: 100, canvas_height: 100 }] });
  assert.equal(free.status, 200);
  assert.equal(free.json.devices[0].grid_col, 0);
  assert.equal(free.json.devices[0].grid_row, 0);
  // A defaulted panel never takes a cell another panel named explicitly: it gets a free one.
  const mixed = await call('PUT', `/api/walls/${W}/devices`, { devices: [
    { device_id: 'wm-c', canvas_x: 0, canvas_y: 0, canvas_width: 100, canvas_height: 100 },
    { device_id: 'wm-a', grid_col: 0, grid_row: 0, canvas_x: 100, canvas_y: 0, canvas_width: 100, canvas_height: 100 },
    { device_id: 'wm-b', grid_col: 1, grid_row: 0, canvas_x: 200, canvas_y: 0, canvas_width: 100, canvas_height: 100 }] });
  assert.equal(mixed.status, 200, JSON.stringify(mixed.json));
  const cells = Object.fromEntries(mixed.json.devices.map((d) => [d.device_id, d.grid_col + ',' + d.grid_row]));
  assert.equal(cells['wm-a'], '0,0');
  assert.equal(cells['wm-b'], '1,0');
  assert.equal(cells['wm-c'], '2,0');
});

test('wall geometry and sync_mode are checked on create and update', async () => {
  const W = (await call('POST', '/api/walls', { name: 'D' })).json.id;
  for (const body of [{ grid_cols: 0 }, { grid_rows: 'abc' }, { sync_mode: 'bogus' }, { bezel_h_mm: -1 }, { player_x: 'x' }, { screen_w_mm: 0 }]) {
    const r = await call('PUT', `/api/walls/${W}`, body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  const w = (await call('GET', `/api/walls/${W}`)).json;
  assert.equal(w.grid_cols, 2); assert.equal(w.grid_rows, 1); assert.equal(w.sync_mode, 'leader');
  const ok = await call('PUT', `/api/walls/${W}`, { grid_cols: 3, grid_rows: 2, sync_mode: 'leader', bezel_h_mm: 4, player_x: null });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.grid_cols, 3);
  assert.equal((await call('POST', '/api/walls', { name: 'E', grid_rows: 'abc' })).status, 400);
});

test('a wall panel plays the wall, not a playlist of its own (kept for when it leaves)', async () => {
  const pl = (id, name) => db.prepare("INSERT OR IGNORE INTO playlists (id,user_id,workspace_id,name,status) VALUES (?,?,?,?,'published')").run(id, U, WS, name);
  pl('pl-own', 'Own'); pl('pl-wall', 'Wall loop');
  const resolved = (id) => db.prepare('SELECT playlist_id, source FROM device_resolved_playlist WHERE device_id = ?').get(id);
  // Its own playlist first, then it joins a wall.
  assert.equal((await call('POST', '/api/playlists/pl-own/assign', { device_id: 'wm-p' })).status, 200);
  assert.deepEqual({ ...resolved('wm-p') }, { playlist_id: 'pl-own', source: 'device' });
  const W = (await call('POST', '/api/walls', { name: 'Seam', playlist_id: 'pl-wall' })).json.id;
  assert.equal((await call('PUT', `/api/walls/${W}/devices`, { devices: [
    { device_id: 'wm-p', grid_col: 0, grid_row: 0 }, { device_id: 'wm-q', grid_col: 1, grid_row: 0 }] })).status, 200);
  assert.deepEqual({ ...resolved('wm-p') }, { playlist_id: 'pl-wall', source: 'wall' }, 'the panel with its own playlist plays the wall');
  assert.deepEqual({ ...resolved('wm-q') }, { playlist_id: 'pl-wall', source: 'wall' });
  // Assigning to a panel, or adding content to it alone, says what to do instead.
  const a = await call('POST', '/api/playlists/pl-own/assign', { device_id: 'wm-q' });
  assert.equal(a.status, 409); assert.equal(a.json.code, 'WALL_PANEL'); assert.equal(a.json.wall_id, W);
  db.prepare("INSERT OR IGNORE INTO widgets (id, workspace_id, widget_type, name, config) VALUES ('wm-w', ?, 'clock', 'Clock', '{}')").run(WS);
  const add = await call('POST', '/api/assignments/device/wm-q', { widget_id: 'wm-w' });
  assert.equal(add.status, 409); assert.equal(add.json.code, 'WALL_PANEL');
  // Leaving the wall gives the panel its own choice back.
  assert.equal((await call('PUT', `/api/walls/${W}/devices`, { devices: [{ device_id: 'wm-q', grid_col: 1, grid_row: 0 }] })).status, 200);
  assert.deepEqual({ ...resolved('wm-p') }, { playlist_id: 'pl-own', source: 'device' });
});

test('the boot verifier lets exactly the wall-panel change through', () => {
  const sql = require('../lib/playlist-resolver-sql');
  // The definition before the change: the device override and the raw id ignore wall_id.
  const prevResolved = sql.RESOLVED_VIEW
    .replace("CASE WHEN d.playlist_source = 'device' AND d.wall_id IS NULL THEN d.playlist_id END", "CASE WHEN d.playlist_source = 'device' THEN d.playlist_id END")
    .replace('CASE WHEN d.wall_id IS NULL THEN d.playlist_id END\n         ) END', 'd.playlist_id\n         ) END')
    .replace("AND d.playlist_id IS NOT NULL AND d.wall_id IS NULL THEN 'device'", "AND d.playlist_id IS NOT NULL THEN 'device'")
    .replace("WHEN d.playlist_id IS NOT NULL AND d.wall_id IS NULL THEN 'device'", "WHEN d.playlist_id IS NOT NULL THEN 'device'");
  assert.notEqual(prevResolved, sql.RESOLVED_VIEW);
  // A wall panel with its own playlist: the old view says 'device', the new 'wall'.
  db.prepare("UPDATE devices SET playlist_id = 'pl-own', playlist_source = 'device' WHERE id = 'wm-q'").run();
  assert.ok(db.prepare('SELECT wall_id FROM devices WHERE id = ?').get('wm-q').wall_id, 'wm-q is still on the wall');
  const r = sql.applyResolverViews(db, { verify: true, previousSql: { inherited: sql.INHERITED_VIEW, resolved: prevResolved } });
  assert.equal(r.status, 'verified', JSON.stringify(r.changed));
  assert.equal(db.prepare('SELECT source FROM device_resolved_playlist WHERE device_id = ?').get('wm-q').source, 'wall');
});

test('placing a screen says which groups it left', async () => {
  const wall = (await call('POST', '/api/walls', { name: 'Groups' })).json.id;
  db.prepare("INSERT INTO device_groups (id, user_id, workspace_id, name) VALUES ('wm-g', ?, ?, 'Lobby screens')").run(U, WS);
  db.prepare("INSERT INTO device_group_members (group_id, device_id) VALUES ('wm-g', 'wm-c')").run();
  const put = () => call('PUT', `/api/walls/${wall}/devices`, { devices: [{ device_id: 'wm-c', grid_col: 0, grid_row: 0 }] });
  assert.deepEqual((await put()).json.left_groups, ['Lobby screens']);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM device_group_members WHERE device_id = 'wm-c'").get().n, 0);
  assert.deepEqual((await put()).json.left_groups, [], 'saving again has nothing to say');
});
