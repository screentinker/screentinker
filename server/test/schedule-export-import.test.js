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
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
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
