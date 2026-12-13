'use strict';

/*
 * QA pass 6 fresh6-1: a screen group's default playlist (and its other settings) survive a workspace
 * export and import, so a classroom screen outside its lessons plays the group loop on the new
 * server. Also: a layout's main zone, a playlist's background colour, and the import's note for a
 * screen that played head office's playlist.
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
const DATA_DIR = path.join(os.tmpdir(), 'st-qa6grp-' + crypto.randomBytes(4).toString('hex'));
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


test('fresh6-1: a screen group keeps its default playlist and settings through export and import', async () => {
  const a = await register();
  const H = { 'X-Workspace-Id': a.wsId };
  const txt = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'text', name: 'Welcome text', config: { html: '<p>WELCOME</p>' } }, H), 'widget');
  const pl = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Welcome' }, H), 'playlist');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: txt.id, duration_sec: 8 }, H), 'item');
  ok(await call(a.token, 'PUT', `/api/playlists/${pl.id}`, { background_color: '#112233' }, H), 'background');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/publish`, {}, H), 'publish');
  const room = addDevice(a.wsId, a.userId, 'Room 101');
  const g = ok(await call(a.token, 'POST', '/api/groups', { name: 'Classrooms' }, H), 'group');
  ok(await call(a.token, 'POST', `/api/groups/${g.id}/devices`, { device_id: room }, H), 'member');
  ok(await call(a.token, 'POST', `/api/groups/${g.id}/assign-playlist`, { playlist_id: pl.id }, H), 'group playlist');
  ok(await call(a.token, 'PUT', `/api/groups/${g.id}`, { reboot_schedule: '03:30', sync_enabled: true, leader_device_id: room, sync_backend: 'screentinker' }, H), 'group settings');
  db.prepare('UPDATE device_groups SET priority = 7 WHERE id = ?').run(g.id);

  const exw = await call(a.token, 'GET', '/api/status/export?scope=workspace');
  assert.equal(exw.status, 200);
  const exG = exw.body.device_groups.find((x) => x.id === g.id);
  assert.equal(exG.playlist_id, pl.id, 'the group default playlist is exported');
  assert.equal(exG.reboot_schedule, '03:30');
  assert.equal(exw.body.playlists.find((p) => p.id === pl.id).background_color, '#112233');

  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', exw.body, { 'X-Forwarded-For': '198.51.100.81' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  const newG = db.prepare("SELECT * FROM device_groups WHERE workspace_id = ? AND name = 'Classrooms'").get(b.wsId);
  const newPl = db.prepare("SELECT * FROM playlists WHERE workspace_id = ? AND name = 'Welcome'").get(b.wsId);
  assert.ok(newG && newPl);
  assert.equal(newG.playlist_id, newPl.id, 'the default playlist maps to the imported playlist');
  assert.equal(newG.reboot_schedule, '03:30');
  assert.equal(newG.priority, 7);
  assert.equal(newG.sync_enabled, 1);
  assert.equal(newG.sync_backend, 'screentinker');
  const place = im.body.device_pairings.find((d) => d.name === 'Room 101').device_id;
  assert.equal(newG.leader_device_id, place, 'the leader is the imported member');
  assert.equal(newPl.published_background_color, '#112233', 'the playlist background colour is published again');

  // A simulated player pairs into the waiting screen, outside any schedule: it plays the group loop.
  const code = String(crypto.randomInt(100000, 1000000));
  const player = startPlayer(code);
  try {
    assert.ok(await until(() => player.got.registered), 'the player registers');
    const pr = await call(b.token, 'POST', '/api/provision/pair', { pairing_code: code, replaces_device_id: place });
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.ok(await until(() => player.got.updates.some((u) => (u.assignments || []).length)), 'the player gets the group playlist');
    const u = [...player.got.updates].reverse().find((x) => (x.assignments || []).length);
    assert.ok(u.assignments.some((it) => it.widget_type === 'text' || it.widget_id), JSON.stringify(u.assignments).slice(0, 300));
  } finally { player.sock.close(); }
});

test('fresh6-1: an export without group settings imports as before, and a foreign playlist id is ignored', async () => {
  const b = await register();
  const v3 = { format: 'screentinker-export-v3',
    device_groups: [{ id: 'g1', name: 'Old group', color: '#3B82F6' }, { id: 'g2', name: 'Sneaky', playlist_id: crypto.randomUUID(), sync_backend: 'nonsense', reboot_schedule: '99:99', os_update_policy: 'all' }] };
  const im = await call(b.token, 'POST', '/api/status/import', v3, { 'X-Forwarded-For': '198.51.100.82' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  const rows = Object.fromEntries(db.prepare('SELECT * FROM device_groups WHERE workspace_id = ?').all(b.wsId).map((r) => [r.name, r]));
  assert.equal(rows['Old group'].playlist_id, null);
  assert.equal(rows.Sneaky.playlist_id, null, 'an id the import did not create is never stored');
  assert.equal(rows.Sneaky.sync_backend, 'auto');
  assert.equal(rows.Sneaky.reboot_schedule, null);
  assert.equal(rows.Sneaky.os_update_policy, 'all', 'the workspace admin importing may carry automatic installs');
});

test('fresh6-1: a layout keeps its main zone', async () => {
  const b = await register();
  const v3 = { format: 'screentinker-export-v3',
    layouts: [{ id: 'l1', name: 'Split', width: 1920, height: 1080 }],
    layout_zones: [{ id: 'z1', layout_id: 'l1', name: 'Side', x_percent: 0, y_percent: 0, width_percent: 30, height_percent: 100, is_main: 0 },
      { id: 'z2', layout_id: 'l1', name: 'Big', x_percent: 30, y_percent: 0, width_percent: 70, height_percent: 100, is_main: 1 }] };
  const im = await call(b.token, 'POST', '/api/status/import', v3, { 'X-Forwarded-For': '198.51.100.83' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  const L = db.prepare("SELECT id FROM layouts WHERE workspace_id = ? AND name = 'Split'").get(b.wsId);
  const main = db.prepare('SELECT name FROM layout_zones WHERE layout_id = ? AND is_main = 1').all(L.id).map((r) => r.name);
  assert.deepEqual(main, ['Big']);
});

test('QA pass 6: the import names a screen that played head office\'s playlist and what it shows now; the screen language list flags it', async () => {
  const a = await register();
  const org = db.prepare('SELECT organization_id FROM workspaces WHERE id = ?').get(a.wsId).organization_id;
  const hq = crypto.randomUUID();
  db.prepare('INSERT INTO workspaces (id, organization_id, name, slug) VALUES (?, ?, ?, ?)').run(hq, org, 'Head office', 'hq-' + hq.slice(0, 6));
  db.prepare('UPDATE organizations SET corporate_enabled = 1 WHERE id = ?').run(org);
  const corp = crypto.randomUUID();
  db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name, corporate, status) VALUES (?, ?, ?, 'School news', 1, 'published')").run(corp, a.userId, hq);
  const hall = addDevice(a.wsId, a.userId, 'Hallway');
  db.prepare("INSERT INTO corporate_mandates (id, organization_id, playlist_id, target_kind, target_id) VALUES (?, ?, ?, 'device', ?)").run(crypto.randomUUID(), org, corp, hall);
  // The screen language list says the setting does not apply while head office's playlist plays.
  const other = addDevice(a.wsId, a.userId, 'Library');
  const sl = await call(a.token, 'GET', '/api/ai/private/screens', undefined, { 'X-Workspace-Id': a.wsId });
  assert.equal(sl.status, 200, JSON.stringify(sl.body));
  assert.equal(sl.body.screens.find((x) => x.id === hall).head_office, true);
  assert.equal(sl.body.screens.find((x) => x.id === other).head_office, undefined);
  const exw = await call(a.token, 'GET', '/api/status/export?scope=workspace');
  assert.equal(exw.status, 200);
  assert.equal(exw.body.devices.find((d) => d.id === hall).head_office_playlist, 'School news');
  assert.equal(exw.body.devices.find((d) => d.id === other).head_office_playlist, undefined);
  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', exw.body, { 'X-Forwarded-For': '198.51.100.84' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.equal(im.body.stats.head_office_screens, 1);
  assert.ok(im.body.notes.some((n) => /"Hallway" played head office's playlist "School news".*nothing until you assign/.test(n)), JSON.stringify(im.body.notes));
});
