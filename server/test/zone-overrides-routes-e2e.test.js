'use strict';

/*
 * #1094 zone overrides over the REST API, on a real server: GET / PUT / DELETE on a screen and on a
 * group, the checks (another workspace's zone or playlist answers 404, a playlist of playlists 400),
 * API-token scopes (read lists, write sets), read-only members, and that deleting a playlist a zone
 * plays is refused with the screens and groups named.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const DATA_DIR = path.join(os.tmpdir(), 'st-zoapi-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proc, BASE, owner, viewerJwt, otherOwner, db;
const S = {};

before(async () => {
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', GO2RTC_URL: '' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) break; } catch { /* booting */ }
    await sleep(150);
  }
  const register = (email, ip) => fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email, password: 'ZoneOverride1!', name: 'Z' }),
  }).then((r) => r.json());
  owner = await register('zo-owner@test.local', '203.0.113.41');
  otherOwner = await register('zo-other@test.local', '203.0.113.42');
  const viewer = await register('zo-viewer@test.local', '203.0.113.43');
  viewerJwt = viewer.token;
  db = new Database(DBPATH);
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_viewer')").run(owner.current_workspace_id, viewer.user.id);
  db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, client_type, device_token)
    VALUES ('d-zo', ?, ?, 'Store 12', '940001', 'offline', 'web', 'tok-d-zo')`).run(owner.user.id, owner.current_workspace_id);
  db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, client_type, device_token, wall_id)
    VALUES ('d-wall', ?, ?, 'Wall screen', '940002', 'offline', 'web', 'tok-d-wall', 'wall-x')`).run(owner.user.id, owner.current_workspace_id);
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
});

const call = (method, url, body, token, ws) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(ws ? { 'X-Workspace-Id': ws } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const as = (method, url, body) => call(method, url, body, owner.token, owner.current_workspace_id);

test('setup: a layout with an Offers zone, a shared playlist and a region playlist', async () => {
  const L = await as('POST', '/api/layouts', { name: 'Corporate', zones: [
    { name: 'Video', x_percent: 0, y_percent: 0, width_percent: 70, height_percent: 100 },
    { name: 'Offers', x_percent: 70, y_percent: 0, width_percent: 30, height_percent: 100 }] });
  assert.equal(L.status, 201, JSON.stringify(L.body));
  S.offers = L.body.zones.find((z) => z.name === 'Offers').id;
  S.region = (await as('POST', '/api/playlists', { name: 'Offers North' })).body.id;
  S.group = (await as('POST', '/api/groups', { name: 'North' })).body.id;
  assert.ok(S.offers && S.region && S.group);
});

test("a screen's zone: set, list, clear", async () => {
  const put = await as('PUT', `/api/devices/d-zo/zone-overrides/${S.offers}`, { playlist_id: S.region });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.overrides.length, 1);
  assert.equal(put.body.overrides[0].zone_name, 'Offers');
  assert.equal(put.body.overrides[0].playlist_name, 'Offers North');
  const got = await as('GET', '/api/devices/d-zo/zone-overrides');
  assert.equal(got.status, 200);
  assert.equal(got.body.overrides[0].playlist_id, S.region);
  assert.deepEqual(got.body.from_groups, []);
  // Setting it again changes the playlist in place: one row per zone.
  const again = await as('PUT', `/api/devices/d-zo/zone-overrides/${S.offers}`, { playlist_id: S.region });
  assert.equal(again.body.overrides.length, 1);
  const del = await as('DELETE', `/api/devices/d-zo/zone-overrides/${S.offers}`);
  assert.equal(del.status, 200);
  assert.deepEqual(del.body.overrides, []);
  assert.equal((await as('DELETE', `/api/devices/d-zo/zone-overrides/${S.offers}`)).status, 404, 'nothing left to clear');
});

test("a group's zone, and the screen sees where its zone comes from", async () => {
  db.prepare('INSERT INTO device_group_members (device_id, group_id) VALUES (?, ?)').run('d-zo', S.group);
  const put = await as('PUT', `/api/groups/${S.group}/zone-overrides/${S.offers}`, { playlist_id: S.region });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal((await as('GET', `/api/groups/${S.group}/zone-overrides`)).body.overrides.length, 1);
  const seen = await as('GET', '/api/devices/d-zo/zone-overrides');
  assert.equal(seen.body.from_groups.length, 1);
  assert.equal(seen.body.from_groups[0].group_name, 'North');
  assert.equal(seen.body.from_groups[0].shadowed, false);
});

test('deleting a playlist a zone plays is refused, naming the screens and groups', async () => {
  const r = await as('DELETE', `/api/playlists/${S.region}`);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'ZONE_OVERRIDE_IN_USE');
  assert.match(r.body.error, /North/);
  assert.ok(db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(S.region), 'still there');
});

test('the checks: a wall, a playlist of playlists, another workspace, a read-only member', async () => {
  const wall = await as('PUT', `/api/devices/d-wall/zone-overrides/${S.offers}`, { playlist_id: S.region });
  assert.equal(wall.status, 400);
  assert.match(wall.body.error, /video wall/);

  const parent = (await as('POST', '/api/playlists', { name: 'Parent' })).body.id;
  db.prepare('INSERT INTO playlist_items (playlist_id, child_playlist_id, sort_order) VALUES (?, ?, 1)').run(parent, S.region);
  assert.equal((await as('PUT', `/api/devices/d-zo/zone-overrides/${S.offers}`, { playlist_id: parent })).status, 400);

  // Another workspace's zone and playlist are refused and nothing is saved. (The owner here is the
  // first account on a self-hosted install, so a platform admin who can see that workspace: 403
  // "not in this workspace". For anyone else it is 404, checked just below.)
  const theirs = (await call('POST', '/api/playlists', { name: 'Theirs' }, otherOwner.token, otherOwner.current_workspace_id)).body.id;
  assert.ok([403, 404].includes((await as('PUT', `/api/devices/d-zo/zone-overrides/${S.offers}`, { playlist_id: theirs })).status));
  const theirLayout = (await call('POST', '/api/layouts', { name: 'Theirs', zones: [{ name: 'Z', x_percent: 0, y_percent: 0, width_percent: 100, height_percent: 100 }] },
    otherOwner.token, otherOwner.current_workspace_id)).body;
  assert.equal((await as('PUT', `/api/devices/d-zo/zone-overrides/${theirLayout.zones[0].id}`, { playlist_id: S.region })).status, 404,
    "a zone outside the screen's workspace answers 404");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM zone_overrides WHERE target_id = 'd-zo'").get().n, 0, 'nothing was saved');
  // An ordinary user of another workspace cannot reach this screen at all: 404, like no screen.
  assert.equal((await call('PUT', `/api/devices/d-zo/zone-overrides/${S.offers}`, { playlist_id: theirs }, otherOwner.token, otherOwner.current_workspace_id)).status, 404);

  const ro = await call('PUT', `/api/devices/d-zo/zone-overrides/${S.offers}`, { playlist_id: S.region }, viewerJwt, owner.current_workspace_id);
  assert.equal(ro.status, 403, 'a read-only member cannot change it');
  assert.equal((await call('GET', '/api/devices/d-zo/zone-overrides', null, viewerJwt, owner.current_workspace_id)).status, 200, 'but can read it');
});

test('API tokens: read lists, write sets', async () => {
  const mint = async (scope) => (await as('POST', '/api/tokens', { name: 'zo ' + scope, scope })).body.token;
  const read = await mint('read');
  const write = await mint('write');
  assert.equal((await call('GET', '/api/devices/d-zo/zone-overrides', null, read)).status, 200);
  assert.equal((await call('PUT', `/api/devices/d-zo/zone-overrides/${S.offers}`, { playlist_id: S.region }, read)).status, 403);
  const w = await call('PUT', `/api/devices/d-zo/zone-overrides/${S.offers}`, { playlist_id: S.region }, write);
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.equal((await call('DELETE', `/api/groups/${S.group}/zone-overrides/${S.offers}`, null, write)).status, 200);
});
