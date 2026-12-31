'use strict';

/*
 * QA core-signage findings, on a real server (qa-content-3 to qa-content-7):
 *   - deleting a playlist a schedule plays is refused 409 SCHEDULE_IN_USE, naming the schedules
 *   - PUT /schedules/:id: enabled true/false is stored as 1/0; any other enabled, or a non-integer
 *     priority, is a field-specific 400
 *   - item duration_sec must be whole seconds up to a day; day-part blocks need real dates in order
 *   - reorder takes exactly the playlist's item ids (400 otherwise, 409 STALE_ITEM_IDS for ids that
 *     are not this playlist's now), keeps sort orders unique, and an unchanged order is no draft
 *   - DELETE /content/:id lists each affected screen once
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const DATA_DIR = path.join(os.tmpdir(), 'st-qacontent-' + crypto.randomBytes(4).toString('hex'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let proc, BASE, owner, db;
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
  owner = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'qa-content@test.local', password: 'QaContent1!', name: 'Q' }),
  }).then((r) => r.json());
  db = new Database(DBPATH);
  db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, client_type, device_token)
    VALUES ('d-qa', ?, ?, 'Lobby', '950001', 'offline', 'web', 'tok-d-qa')`).run(owner.user.id, owner.current_workspace_id);
  for (const c of ['a', 'b', 'c']) {
    S['c' + c] = crypto.randomUUID();
    db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size)
      VALUES (?, ?, ?, ?, ?, 'image/png', 10)`).run(S['c' + c], owner.user.id, owner.current_workspace_id, `${c}.png`, `${c}.png`);
  }
});

after(async () => {
  try { db && db.close(); } catch { /* closed */ }
  if (proc) proc.kill('SIGKILL');
  await sleep(200);
});

const as = (method, url, body) => fetch(BASE + url, {
  method,
  headers: { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/json', 'X-Workspace-Id': owner.current_workspace_id },
  ...(body ? { body: JSON.stringify(body) } : {}),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

test('setup: a playlist with three items', async () => {
  const p = await as('POST', '/api/playlists', { name: 'QA' });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  S.pl = p.body.id;
  S.items = [];
  for (const k of ['ca', 'cb', 'cc']) {
    const it = await as('POST', `/api/playlists/${S.pl}/items`, { content_id: S[k], duration_sec: 10 });
    assert.equal(it.status, 201, JSON.stringify(it.body));
    S.items.push(it.body.id);
  }
  assert.equal((await as('POST', `/api/playlists/${S.pl}/publish`)).status, 200);
});

test('qa-content-3: a playlist a schedule plays cannot be deleted; the schedules are named', async () => {
  const sched = await as('POST', '/api/schedules', { device_id: 'd-qa', playlist_id: S.pl, title: 'Mornings', start_time: '2026-07-28T09:00', end_time: '2026-07-28T10:00' });
  assert.equal(sched.status, 201, JSON.stringify(sched.body));
  S.sched = sched.body.id;
  const del = await as('DELETE', `/api/playlists/${S.pl}`);
  assert.equal(del.status, 409, JSON.stringify(del.body));
  assert.equal(del.body.code, 'SCHEDULE_IN_USE');
  assert.match(del.body.error, /Mornings/);
  assert.deepEqual(del.body.used_by.map((u) => [u.schedule_id, u.target_type, u.target_id, u.name]), [[S.sched, 'device', 'd-qa', 'Lobby']]);
  assert.ok(db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(S.pl), 'not deleted');
});

test('qa-content-4: enabled takes booleans or 0/1; other values and a non-integer priority are a 400', async () => {
  const put = (body) => as('PUT', `/api/schedules/${S.sched}`, body);
  let r = await put({ enabled: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.enabled, 0);
  r = await put({ enabled: true });
  assert.equal(r.body.enabled, 1);
  r = await put({ enabled: 0 });
  assert.equal(r.body.enabled, 0);
  for (const bad of [5, 'no', null]) {
    r = await put({ enabled: bad });
    assert.equal(r.status, 400, `enabled ${JSON.stringify(bad)}`);
    assert.equal(r.body.field, 'enabled');
  }
  for (const bad of [1.5, 'high', true]) {
    r = await put({ priority: bad });
    assert.equal(r.status, 400, `priority ${JSON.stringify(bad)}`);
    assert.equal(r.body.field, 'priority');
  }
  r = await put({ priority: 7 });
  assert.equal(r.body.priority, 7);
  assert.equal(db.prepare('SELECT enabled FROM schedules WHERE id = ?').pluck().get(S.sched), 0, 'nothing bad was stored');
  const post = await as('POST', '/api/schedules', { device_id: 'd-qa', playlist_id: S.pl, priority: 'x', start_time: '2026-07-28T09:00', end_time: '2026-07-28T10:00' });
  assert.equal(post.status, 400);
});

test('qa-content-5: item durations are whole seconds up to a day; blocks need real dates in order', async () => {
  const put = (body) => as('PUT', `/api/playlists/${S.pl}/items/${S.items[0]}`, body);
  assert.equal((await put({ duration_sec: 2.5 })).status, 400);
  assert.equal((await put({ duration_sec: 1e9 })).status, 400);
  assert.equal((await put({ duration_sec: 86400 })).status, 200);
  assert.equal((await put({ duration_sec: 12 })).status, 200);
  const bulk = await as('POST', `/api/playlists/${S.pl}/items/selection`, { action: 'duration', ids: [S.items[0]], duration_sec: 2.5 });
  assert.equal(bulk.status, 400);
  const add = await as('POST', `/api/playlists/${S.pl}/items`, { content_id: S.ca, duration_sec: 1e9 });
  assert.equal(add.status, 400);
  // POST follows the same whole-seconds rule as PUT (it used to store 2.5 as 2), with one message.
  for (const bad of [2.5, '10', -1]) {
    const r = await as('POST', `/api/playlists/${S.pl}/items`, { content_id: S.ca, duration_sec: bad });
    assert.equal(r.status, 400, `POST duration ${JSON.stringify(bad)}`);
    assert.match(r.body.error, /whole number of seconds/);
  }

  const blocks = (b) => as('PUT', `/api/playlists/${S.pl}/items/${S.items[0]}/schedules`, { blocks: [{ days: [1], start: '09:00', end: '10:00', ...b }] });
  let r = await blocks({ start_date: '2027-02-01', end_date: '2027-01-01' });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.match(r.body.error, /end_date/);
  r = await blocks({ start_date: '2027-13-45' });
  assert.equal(r.status, 400);
  r = await blocks({ start_date: '2027-02-30' });
  assert.equal(r.status, 400, 'February has no 30th');
  r = await blocks({ start_date: '2027-01-01', end_date: '2027-01-01' });
  assert.equal(r.status, 200, 'a one-day block is fine');
  assert.equal((await as('PUT', `/api/playlists/${S.pl}/items/${S.items[0]}/schedules`, { blocks: [] })).status, 200);
});

test('qa-content-6: reorder takes exactly the playlist\'s ids; sort orders stay unique', async () => {
  // Start from a published, clean playlist.
  assert.equal((await as('POST', `/api/playlists/${S.pl}/publish`)).status, 200);
  const reorder = (order) => as('POST', `/api/playlists/${S.pl}/items/reorder`, { order });
  const status = () => db.prepare('SELECT status FROM playlists WHERE id = ?').pluck().get(S.pl);

  let r = await reorder([999999, 'x']);
  assert.equal(r.status, 400, 'a non-integer id');
  r = await reorder([999999]);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, 'STALE_ITEM_IDS');
  assert.deepEqual(r.body.unknown_ids, [999999]);
  r = await reorder([S.items[2]]);
  assert.equal(r.status, 409, 'a partial list is a stale list (fresh-7)');
  assert.equal(r.body.code, 'STALE_ITEM_IDS');
  assert.match(r.body.error, /changed since you opened it/);
  assert.deepEqual(r.body.missing_ids.sort(), [S.items[0], S.items[1]].sort());
  r = await reorder([S.items[0], S.items[0], S.items[1]]);
  assert.equal(r.status, 400, 'an id twice');
  assert.equal(status(), 'published', 'refused reorders change nothing');

  r = await reorder([...S.items]);
  assert.equal(r.status, 200);
  assert.equal(status(), 'published', 'the same order is not a draft');

  r = await reorder([S.items[2], S.items[0], String(S.items[1])]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.map((it) => it.id), [S.items[2], S.items[0], S.items[1]]);
  const orders = db.prepare('SELECT sort_order FROM playlist_items WHERE playlist_id = ? ORDER BY sort_order').pluck().all(S.pl);
  assert.deepEqual(orders, [0, 1, 2]);
  assert.equal(status(), 'draft');

  // Discard rebuilds the rows under new ids: a client still holding the old ones gets a 409.
  assert.equal((await as('POST', `/api/playlists/${S.pl}/discard`)).status, 200);
  r = await reorder([...S.items]);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'STALE_ITEM_IDS');
  assert.equal(r.body.current_ids.length, 3);
  S.items = r.body.current_ids;
});

test('qa-content-7: deleting content lists each affected screen once', async () => {
  assert.equal((await as('DELETE', `/api/schedules/${S.sched}`)).status, 200);
  db.prepare("UPDATE devices SET playlist_id = ?, playlist_source = 'device' WHERE id = 'd-qa'").run(S.pl);
  const r = await as('DELETE', `/api/content/${S.cb}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.affectedDevices, ['d-qa']);
});

test('a YouTube link that is no text is a 400, not a server error', async () => {
  for (const url of [{}, ['x'], 5, true]) {
    const r = await fetch(BASE + '/api/content/youtube', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` }, body: JSON.stringify({ url }),
    });
    assert.equal(r.status, 400, JSON.stringify(url)); assert.equal((await r.json()).error, 'Invalid YouTube URL');
  }
});
