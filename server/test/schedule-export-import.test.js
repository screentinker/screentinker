'use strict';

/*
 * QA pass 2 regression-7: a workspace export/import lost a schedule's pin (timezone_explicit: the
 * export listed columns without it) and imported every schedule with no workspace_id, so the rows
 * were invisible in the dashboard and the API. Group schedules were also dropped: schedules were
 * imported before the groups they target. Round trip: pinned device schedule + group schedule.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DATA_DIR = path.join(os.tmpdir(), 'st-schedexp-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';
let proc, BASE, db;

const call = async (token, method, p, body, extra = {}) => {
  const res = await fetch(BASE + p, { method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, body: json };
};
async function register() {
  // A fresh client address each time: the register rate limit (5 a minute per address) is not under test.
  const xff = `198.18.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}`;
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
    body: JSON.stringify({ email: 'x' + crypto.randomBytes(4).toString('hex') + '@example.com', password: 'Passw0rd123', name: 'X' }) })).json();
  return { token: reg.token, userId: reg.user.id, wsId: reg.current_workspace_id };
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

test('export carries the pin; import lands in the importer\'s workspace, pinned, group schedules included', async () => {
  const a = await register();
  const dev = crypto.randomUUID(), grp = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, created_at)
              VALUES (?, 'S', 'offline', ?, ?, ?, 'apk', strftime('%s','now'))`).run(dev, a.wsId, a.userId, crypto.randomBytes(32).toString('hex'));
  db.prepare('INSERT INTO device_groups (id, name, user_id, workspace_id) VALUES (?, ?, ?, ?)').run(grp, 'G', a.userId, a.wsId);
  db.prepare('INSERT INTO device_group_members (group_id, device_id) VALUES (?, ?)').run(grp, dev);

  const pinned = await call(a.token, 'POST', '/api/schedules', { device_id: dev, title: 'TOKYO', timezone: 'Asia/Tokyo',
    start_time: '2027-01-04T09:00', end_time: '2027-01-04T17:00', recurrence: 'FREQ=DAILY' });
  assert.equal(pinned.status, 201, JSON.stringify(pinned.body));
  assert.equal(pinned.body.timezone_explicit, 1);
  const g = await call(a.token, 'POST', '/api/schedules', { group_id: grp, title: 'GROUP', start_time: '2027-01-04T12:00', end_time: '2027-01-04T13:00' });
  assert.equal(g.status, 201, JSON.stringify(g.body));

  const ex = await call(a.token, 'GET', '/api/status/export');
  assert.equal(ex.status, 200);
  const exTokyo = ex.body.schedules.find((s) => s.title === 'TOKYO');
  assert.equal(exTokyo.timezone_explicit, 1, 'the export carries the pin');
  assert.equal(exTokyo.timezone, 'Asia/Tokyo');

  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', ex.body, { 'X-Forwarded-For': '198.51.100.77' });
  assert.equal(im.status, 200, JSON.stringify(im.body));

  const list = await call(b.token, 'GET', '/api/schedules');
  assert.equal(list.status, 200);
  const byTitle = Object.fromEntries(list.body.map((s) => [s.title, s]));
  assert.ok(byTitle.TOKYO, 'the imported schedule is visible to the importer: ' + JSON.stringify(list.body));
  assert.equal(byTitle.TOKYO.timezone, 'Asia/Tokyo');
  assert.equal(byTitle.TOKYO.timezone_explicit, 1, 'and still pinned');
  assert.equal(byTitle.TOKYO.workspace_id, b.wsId);
  assert.ok(byTitle.GROUP && byTitle.GROUP.group_id, 'the group schedule is imported onto the imported group');
  assert.notEqual(byTitle.GROUP.group_id, grp);
  assert.equal(byTitle.GROUP.timezone_explicit, 0);
});

// QA pass 2 follow-up: walls were imported with no workspace_id, so an imported wall (and the
// schedules aimed at it) never showed in the importer's dashboard or GET /api/walls.
test('an imported video wall lands in the importer\'s workspace with its panel', async () => {
  const a = await register();
  const dev = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, created_at)
              VALUES (?, 'P', 'offline', ?, ?, ?, 'apk', strftime('%s','now'))`).run(dev, a.wsId, a.userId, crypto.randomBytes(32).toString('hex'));
  const w = await call(a.token, 'POST', '/api/walls', { name: 'LOBBY WALL', grid_cols: 2, grid_rows: 1 });
  assert.ok(w.status === 200 || w.status === 201, JSON.stringify(w.body));
  const wallId = w.body.id;
  const put = await call(a.token, 'PUT', `/api/walls/${wallId}/devices`, { devices: [{ device_id: dev, grid_col: 0, grid_row: 0 }] });
  assert.ok(put.status < 300, JSON.stringify(put.body));

  const ex = await call(a.token, 'GET', '/api/status/export');
  assert.equal(ex.status, 200);
  assert.ok((ex.body.video_walls || []).some((x) => x.name === 'LOBBY WALL'), 'the export carries the wall');

  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', ex.body, { 'X-Forwarded-For': '198.51.100.78' });
  assert.equal(im.status, 200, JSON.stringify(im.body));

  const walls = await call(b.token, 'GET', '/api/walls');
  assert.equal(walls.status, 200);
  const imported = (walls.body.walls || walls.body).find((x) => x.name === 'LOBBY WALL');
  assert.ok(imported, 'the imported wall is listed for the importer: ' + JSON.stringify(walls.body));
  assert.notEqual(imported.id, wallId);
  const row = db.prepare('SELECT workspace_id FROM video_walls WHERE id = ?').get(imported.id);
  assert.equal(row.workspace_id, b.wsId);
  const panels = db.prepare('SELECT COUNT(*) n FROM video_wall_devices WHERE wall_id = ?').get(imported.id).n;
  assert.equal(panels, 1, 'with its panel');
});

// QA regression-p3-2: the import kept the wall and its panels but dropped what it plays and how it
// is laid out: playlist, leader, layout, player rect and each panel's free-form canvas rect.
test('an imported video wall keeps its playlist, leader, layout, player rect and panel canvas', async () => {
  const a = await register();
  const devA = crypto.randomUUID(), devB = crypto.randomUUID();
  for (const [id, n] of [[devA, 'PA'], [devB, 'PB']]) {
    db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, created_at)
                VALUES (?, ?, 'offline', ?, ?, ?, 'apk', strftime('%s','now'))`).run(id, n, a.wsId, a.userId, crypto.randomBytes(32).toString('hex'));
  }
  const pl = await call(a.token, 'POST', '/api/playlists', { name: 'WALL PLAYLIST' });
  assert.ok(pl.status < 300, JSON.stringify(pl.body));
  const layoutId = crypto.randomUUID();
  db.prepare("INSERT INTO layouts (id, user_id, workspace_id, name) VALUES (?, ?, ?, 'WALL LAYOUT')").run(layoutId, a.userId, a.wsId);
  const w = await call(a.token, 'POST', '/api/walls', { name: 'CANVAS WALL', grid_cols: 2, grid_rows: 1 });
  assert.ok(w.status < 300, JSON.stringify(w.body));
  const put = await call(a.token, 'PUT', `/api/walls/${w.body.id}/devices`, { devices: [
    { device_id: devA, grid_col: 0, grid_row: 0, canvas_x: 0, canvas_y: 0, canvas_width: 300, canvas_height: 170 },
    { device_id: devB, grid_col: 1, grid_row: 0, rotation: 90, canvas_x: 310, canvas_y: 40, canvas_width: 170, canvas_height: 300 },
  ] });
  assert.ok(put.status < 300, JSON.stringify(put.body));
  const upd = await call(a.token, 'PUT', `/api/walls/${w.body.id}`, { playlist_id: pl.body.id, leader_device_id: devB, layout_id: layoutId,
    player_x: 5, player_y: 6, player_width: 470, player_height: 330 });
  assert.ok(upd.status < 300, JSON.stringify(upd.body));

  const ex = await call(a.token, 'GET', '/api/status/export');
  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', ex.body, { 'X-Forwarded-For': '198.51.100.79' });
  assert.equal(im.status, 200, JSON.stringify(im.body));

  const wall = db.prepare("SELECT * FROM video_walls WHERE name = 'CANVAS WALL' AND workspace_id = ?").get(b.wsId);
  assert.ok(wall, 'the wall is imported');
  const newPl = db.prepare("SELECT id FROM playlists WHERE name = 'WALL PLAYLIST' AND workspace_id = ?").get(b.wsId);
  const newLayout = db.prepare("SELECT id FROM layouts WHERE name = 'WALL LAYOUT' AND workspace_id = ?").get(b.wsId);
  assert.ok(newPl && newLayout);
  assert.equal(wall.playlist_id, newPl.id, 'its playlist, mapped');
  assert.equal(wall.layout_id, newLayout.id, 'its layout, mapped');
  assert.deepEqual([wall.player_x, wall.player_y, wall.player_width, wall.player_height], [5, 6, 470, 330]);
  const panels = db.prepare('SELECT v.*, d.name, d.wall_id AS dev_wall FROM video_wall_devices v JOIN devices d ON d.id = v.device_id WHERE v.wall_id = ? ORDER BY d.name').all(wall.id);
  assert.equal(panels.length, 2);
  assert.deepEqual(panels.map((p) => [p.name, p.canvas_x, p.canvas_y, p.canvas_width, p.canvas_height, p.rotation]),
    [['PA', 0, 0, 300, 170, 0], ['PB', 310, 40, 170, 300, 90]]);
  assert.ok(panels.every((p) => p.dev_wall === wall.id), 'each panel is assigned to the wall');
  assert.equal(wall.leader_device_id, panels.find((p) => p.name === 'PB').device_id, 'its leader, mapped');
});

// QA regression-p3-3: imported schedules were written unchecked. They go through the same rules as
// POST now: the space form is written with the T, an impossible stamp, an unknown repeat or an end
// before the start is skipped and reported, and an unknown pinned zone imports unpinned.
test('imported schedules are checked like POST: space stamps normalised, bad rows skipped and reported', async () => {
  const a = await register();
  const dev = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, created_at)
              VALUES (?, 'S2', 'offline', ?, ?, ?, 'apk', strftime('%s','now'))`).run(dev, a.wsId, a.userId, crypto.randomBytes(32).toString('hex'));
  const base = await call(a.token, 'POST', '/api/schedules', { device_id: dev, title: 'BASE', start_time: '2027-04-05T09:00', end_time: '2027-04-05T17:00' });
  assert.equal(base.status, 201, JSON.stringify(base.body));
  const ex = await call(a.token, 'GET', '/api/status/export');
  const row = ex.body.schedules.find((s) => s.title === 'BASE');
  const file = { ...ex.body, schedules: [
    { ...row, id: 'r1', title: 'SPACE', start_time: '2027-04-05 09:00', end_time: '2027-04-05 17:00' },
    { ...row, id: 'r2', title: 'LATER', end_time: 'later' },
    { ...row, id: 'r3', title: 'MARS', timezone: 'Mars/Olympus', timezone_explicit: 1 },
    { ...row, id: 'r4', title: 'BOGUS', recurrence: 'FREQ=BOGUS' },
    { ...row, id: 'r5', title: 'BACKWARDS', start_time: '2027-04-06T09:00', end_time: '2027-04-05T17:00', recurrence: null },
    { ...row, id: 'r6', title: 'COUNTED', recurrence: 'FREQ=DAILY;COUNT=2' },
  ] };
  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', file, { 'X-Forwarded-For': '198.51.100.80' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.equal(im.body.schedules_skipped, 4, JSON.stringify(im.body));
  const note = im.body.notes.find((n) => /schedule\(s\) were not imported/.test(n));
  assert.ok(note, JSON.stringify(im.body.notes));
  assert.match(note, /"LATER": end_time is not/);
  assert.match(note, /"BOGUS": recurrence is not/);
  assert.match(note, /"COUNTED": recurrence is not/);
  assert.match(note, /"BACKWARDS": end_time is before start_time/);
  assert.ok(im.body.notes.some((n) => /1 schedule\(s\) named a timezone this server does not know/.test(n)));
  const rows = Object.fromEntries(db.prepare('SELECT * FROM schedules WHERE workspace_id = ?').all(b.wsId).map((r) => [r.title, r]));
  assert.deepEqual(Object.keys(rows).sort(), ['MARS', 'SPACE']);
  assert.equal(rows.SPACE.start_time, '2027-04-05T09:00', 'written with the T, so the engine runs it');
  assert.equal(rows.SPACE.end_time, '2027-04-05T17:00');
  assert.equal(rows.MARS.timezone_explicit, 0, 'an unknown zone is not pinned');
  assert.equal(rows.MARS.timezone, 'UTC');
});

test('POST and PUT refuse a recurrence outside FREQ=DAILY|WEEKLY|MONTHLY', async () => {
  const a = await register();
  const dev = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, created_at)
              VALUES (?, 'S3', 'offline', ?, ?, ?, 'apk', strftime('%s','now'))`).run(dev, a.wsId, a.userId, crypto.randomBytes(32).toString('hex'));
  const body = { device_id: dev, start_time: '2027-04-05T09:00', end_time: '2027-04-05T17:00' };
  // verify-3: COUNT, UNTIL and WKST are honoured nowhere (engine, calendar, offline plan), so they
  // are refused like any other key instead of running a "COUNT=2" series every day forever.
  for (const recurrence of ['FREQ=BOGUS', 'weekly', 'FREQ=WEEKLY;BYDAY=XX', 'FREQ=DAILY;INTERVAL=0',
    'FREQ=DAILY;COUNT=2', 'FREQ=DAILY;COUNT=abc', 'FREQ=DAILY;UNTIL=20270406T235959Z',
    'FREQ=DAILY;UNTIL=garbage', 'FREQ=WEEKLY;WKST=MO', 'FREQ=WEEKLY;WKST=XX']) {
    const r = await call(a.token, 'POST', '/api/schedules', { ...body, recurrence });
    assert.equal(r.status, 400, recurrence + ' ' + JSON.stringify(r.body));
    assert.equal(r.body.field, 'recurrence');
  }
  for (const recurrence of ['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO,TU', 'FREQ=MONTHLY;INTERVAL=2', null]) {
    const r = await call(a.token, 'POST', '/api/schedules', { ...body, recurrence });
    assert.equal(r.status, 201, String(recurrence) + ' ' + JSON.stringify(r.body));
  }
  const s = await call(a.token, 'POST', '/api/schedules', body);
  const bad = await call(a.token, 'PUT', `/api/schedules/${s.body.id}`, { recurrence: 'FREQ=HOURLY' });
  assert.equal(bad.status, 400, JSON.stringify(bad.body));
});
