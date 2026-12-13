'use strict';

/*
 * Video wall membership and geometry over HTTP (QA round 1):
 *   - a panel placed on a second wall leaves the first (no ghost row there: not in its canvas, not sent
 *     its commands), and the first wall's leader is re-picked;
 *   - a repeated device, two panels on one cell or a panel without grid_col is a 400, not a 500;
 *   - grid_cols / grid_rows / sync_mode and the numeric geometry are checked on create and update.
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
for (const id of ['wm-a', 'wm-b', 'wm-c']) {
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
