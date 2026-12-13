'use strict';

/*
 * QA pass 2, schedules through the real API on a server running in America/Chicago:
 *
 * time-2  start_time / end_time the engine cannot compare ('2027-04-05 09:00', '2027-04-07t09:00',
 *         '2027-4-8T9:00', 'tomorrow', a 25th hour, 30 February) were saved with a 201 and never
 *         ran. Now a 400 naming the field; the space / lowercase t form of a real time is stored
 *         with the T the engine compares.
 * time-3  The week fetch left out an overnight occurrence that began the day before the range.
 * time-4  On a DST day the week fetch drew an occurrence by elapsed milliseconds in the SERVER's
 *         zone, not by its wall-clock end, and moved a start in the gap an hour late.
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
let proc, db, BASE, admin, deviceId;
const DATA_DIR = path.join(os.tmpdir(), 'st-schedtime-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';

const call = async (method, p, body) => {
  const res = await fetch(BASE + p, { method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + admin.token },
    body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, body: json };
};

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', TZ: 'America/Chicago' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'st' + crypto.randomBytes(4).toString('hex') + '@example.com', password: 'Passw0rd123', name: 'S' }) })).json();
  admin = { token: reg.token, userId: reg.user.id, wsId: reg.current_workspace_id };
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  deviceId = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, reported_timezone, created_at)
              VALUES (?, 'NY', 'offline', ?, ?, ?, 'apk', 'America/New_York', strftime('%s','now'))`)
    .run(deviceId, admin.wsId, admin.userId, crypto.randomBytes(32).toString('hex'));
});

after(() => { try { db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } });

const base = () => ({ device_id: deviceId, title: 't' });

test('time-2: POST refuses a time the engine cannot compare, naming the field', async () => {
  for (const [field, bad] of [
    ['start_time', 'tomorrow'], ['start_time', '2027-4-8T9:00'], ['start_time', '2027-04-08T24:00'],
    ['start_time', '2027-02-30T09:00'], ['end_time', 'later'], ['end_time', '2027-04-08T09:60'], ['end_time', 42],
  ]) {
    const body = { ...base(), start_time: '2027-04-08T09:00', end_time: '2027-04-08T17:00', [field]: bad };
    const r = await call('POST', '/api/schedules', body);
    assert.equal(r.status, 400, `${field}=${JSON.stringify(bad)} -> ${r.status} ${JSON.stringify(r.body)}`);
    assert.equal(r.body.field, field);
    assert.match(r.body.error, new RegExp(field));
  }
});

test('time-2: the space and lowercase t forms are stored with the T the engine compares', async () => {
  const a = await call('POST', '/api/schedules', { ...base(), start_time: '2027-04-05 09:00', end_time: '2027-04-05 17:00' });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(a.body.start_time, '2027-04-05T09:00');
  assert.equal(a.body.end_time, '2027-04-05T17:00');
  const b = await call('POST', '/api/schedules', { ...base(), start_time: '2027-04-07t09:00:00', end_time: '2027-04-07t17:00:00' });
  assert.equal(b.status, 201);
  assert.equal(b.body.start_time, '2027-04-07T09:00:00', 'a valid value keeps its seconds, as sent');
  // The canonical form is still stored exactly as sent.
  const c = await call('POST', '/api/schedules', { ...base(), start_time: '2027-04-09T09:00', end_time: '2027-04-09T17:00' });
  assert.equal(c.body.start_time, '2027-04-09T09:00');
});

test('time-2: PUT validates and normalises the same way, and leaves unsent times alone', async () => {
  const r = await call('POST', '/api/schedules', { ...base(), start_time: '2027-04-10T09:00', end_time: '2027-04-10T17:00' });
  const id = r.body.id;
  const bad = await call('PUT', `/api/schedules/${id}`, { end_time: '2027-04-10 25:00' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.field, 'end_time');
  const nul = await call('PUT', `/api/schedules/${id}`, { start_time: null });
  assert.equal(nul.status, 400);
  assert.equal(nul.body.field, 'start_time');
  const ok = await call('PUT', `/api/schedules/${id}`, { start_time: '2027-04-10 08:30' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const row = db.prepare('SELECT start_time, end_time FROM schedules WHERE id = ?').get(id);
  assert.deepEqual(row, { start_time: '2027-04-10T08:30', end_time: '2027-04-10T17:00' });
  const title = await call('PUT', `/api/schedules/${id}`, { title: 'renamed' });
  assert.equal(title.status, 200);
});

async function week(date) {
  const r = await call('GET', `/api/schedules/week?device_id=${deviceId}&date=${date}`);
  assert.equal(r.status, 200);
  return r.body;
}
const spans = (evs, title) => evs.filter((e) => e.title === title).map((e) => [e.instance_start, e.instance_end]);

test('time-3: the week includes the overnight occurrence that began the evening before it', async () => {
  const r = await call('POST', '/api/schedules', { ...base(), title: 'NIGHT', start_time: '2027-03-01T22:00', end_time: '2027-03-02T06:00', recurrence: 'FREQ=DAILY' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const evs = spans(await week('2027-03-21'), 'NIGHT');
  assert.deepEqual(evs[0], ['2027-03-20T22:00:00', '2027-03-21T06:00:00']);
  assert.equal(evs.length, 8, 'Saturday night before, then every night of the week');
});

test('time-4: on the 2027 US DST days the occurrence ends at its wall-clock end', async () => {
  const spring = spans(await week('2027-03-14'), 'NIGHT');
  assert.deepEqual(spring[0], ['2027-03-13T22:00:00', '2027-03-14T06:00:00'], 'not 07:00: spring forward');
  const fall = spans(await week('2027-11-07'), 'NIGHT');
  assert.deepEqual(fall[0], ['2027-11-06T22:00:00', '2027-11-07T06:00:00'], 'not 05:00: fall back');
});

test('time-4: a start in the spring-forward gap is drawn at its wall-clock time, not an hour late', async () => {
  const r = await call('POST', '/api/schedules', { ...base(), title: 'GAP', start_time: '2027-03-10T02:30', end_time: '2027-03-10T03:30', recurrence: 'FREQ=DAILY' });
  assert.equal(r.status, 201);
  const evs = spans(await week('2027-03-14'), 'GAP');
  assert.deepEqual(evs[0], ['2027-03-14T02:30:00', '2027-03-14T03:30:00']);
});
