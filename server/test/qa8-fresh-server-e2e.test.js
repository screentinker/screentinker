'use strict';

/*
 * QA pass 8 (hospital scenario) fresh8 findings that need a real server:
 *   fresh8-2: a workspace export carries its "Now serving" queues and curbside locations (settings
 *             only, never their links or today's tickets); the import creates them again with new
 *             links and points the widgets at them, and names every widget it could not relink.
 *             Checked on a simulated player paired into the imported screen.
 *   fresh8-3: in a workspace that requires approval, a member group that hides Reviews still lets
 *             its editors submit (and withdraw) what they may edit; approving stays Reviews.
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
const DATA_DIR = path.join(os.tmpdir(), 'st-qa8f-' + crypto.randomBytes(4).toString('hex'));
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
async function register(name = 'X') {
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', ...xff() },
    body: JSON.stringify({ email: 'x' + crypto.randomBytes(4).toString('hex') + '@example.com', password: 'Passw0rd123', name }) })).json();
  assert.ok(reg.token, JSON.stringify(reg));
  return { token: reg.token, userId: reg.user.id, wsId: reg.current_workspace_id };
}
async function until(fn, ms = 8000) {
  for (let t = 0; t < ms; t += 50) { if (await fn()) return true; await sleep(50); }
  return false;
}
function addDevice(ws, userId, name) {
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, created_at)
              VALUES (?, ?, 'offline', ?, ?, ?, 'apk', strftime('%s','now'))`).run(id, name, ws, userId, crypto.randomBytes(32).toString('hex'));
  return id;
}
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
    assert.ok(await until(() => got.updates.some((u) => (u.assignments || []).length || u.layout)), 'the player gets a playlist');
    await sleep(300);
    return [...got.updates].reverse().find((u) => (u.assignments || []).length || u.layout);
  } finally { sock.close(); }
}
async function takeTicket(queueId) {
  const tok = db.prepare('SELECT public_token FROM queues WHERE id = ?').get(queueId).public_token;
  const r = await fetch(`${BASE}/api/public/queue/c/${tok}/ticket`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...xff() }, body: JSON.stringify({ client_id: crypto.randomUUID() }) });
  assert.equal(r.status, 201, 'a patient takes a number');
}
async function joinAs(owner, role) {
  const u = await register(role);
  db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(owner.wsId, u.userId, role);
  const sw = await call(u.token, 'POST', '/api/auth/switch-workspace', { workspace_id: owner.wsId });
  assert.equal(sw.status, 200, JSON.stringify(sw.body));
  u.token = sw.body.token || u.token;
  return u;
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', GO2RTC_URL: '', JWT_SECRET: 'qa8-fresh-e2e' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
});
after(() => {
  try { db.close(); } catch { /* */ }
  try { proc.kill('SIGKILL'); } catch { /* */ }
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

test('fresh8-2: queues and curbside locations travel with a workspace export; widgets follow them', async () => {
  const a = await register('Clinic');
  const H = { 'X-Workspace-Id': a.wsId };
  const q = ok(await call(a.token, 'POST', '/api/queues', { name: 'Clinic check-in', timezone: 'America/New_York', max_per_day: 250 }, H), 'queue');
  ok(await call(a.token, 'POST', `/api/queues/${q.id}/sound`, { on: false }, H), 'sound off');
  await takeTicket(q.id);
  ok(await call(a.token, 'POST', `/api/queues/${q.id}/next`, {}, H), 'a ticket is called on the old server');
  const loc = ok(await call(a.token, 'POST', '/api/curbside', { name: 'Pharmacy pickup', spots: ['A', 'B', 'C'] }, H), 'curbside location');
  const qw = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'queue', name: 'Now serving board', config: { queue_id: q.id } }, H), 'queue widget');
  ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'curbside', name: 'Pickup board', config: { location_id: loc.id } }, H), 'curbside widget');
  // A widget that names a queue the file cannot carry (written before validation, or hand-edited).
  const orphan = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'queue', name: 'Old lobby board', config: {} }, H), 'orphan widget');
  db.prepare('UPDATE widgets SET config = ? WHERE id = ?').run(JSON.stringify({ queue_id: 'gone-queue' }), orphan.id);
  const clock = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'clock', name: 'Clock', config: {} }, H), 'clock');
  const L = ok(await call(a.token, 'POST', '/api/layouts', { name: 'Waiting room', zones: [
    { name: 'Queue', x_percent: 0, y_percent: 0, width_percent: 70, height_percent: 100 },
    { name: 'Clock', x_percent: 70, y_percent: 0, width_percent: 30, height_percent: 100 }] }, H), 'layout');
  const zid = (n) => L.zones.find((z) => z.name === n).id;
  const pl = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Waiting room loop' }, H), 'playlist');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { layout_ref_id: L.id, duration_sec: 30 }, H), 'layout step');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: qw.id, zone_id: zid('Queue'), duration_sec: 30 }, H), 'queue item');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: clock.id, zone_id: zid('Clock'), duration_sec: 30 }, H), 'clock item');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/publish`, {}, H), 'publish');
  const screen = addDevice(a.wsId, a.userId, 'Clinic waiting room');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/assign`, { device_id: screen }, H), 'assign');

  const exw = await call(a.token, 'GET', '/api/status/export?scope=workspace', undefined, xff());
  assert.equal(exw.status, 200);
  assert.equal(exw.body.queues.length, 1);
  const eq = exw.body.queues[0];
  assert.deepEqual({ name: eq.name, timezone: eq.timezone, max_per_day: eq.max_per_day, sound_on: eq.sound_on },
    { name: 'Clinic check-in', timezone: 'America/New_York', max_per_day: 250, sound_on: 0 });
  const text = JSON.stringify(exw.body);
  const oldQ = db.prepare('SELECT public_token, staff_token FROM queues WHERE id = ?').get(q.id);
  assert.ok(!text.includes(oldQ.public_token) && !text.includes(oldQ.staff_token), 'the queue links never leave the server');
  assert.ok(!('now_serving' in eq) && !('last_issued' in eq), "not today's tickets");
  assert.deepEqual(exw.body.curbside_locations.map((l) => [l.name, l.spots]), [['Pharmacy pickup', ['A', 'B', 'C']]]);

  const b = await register('New server');
  const HB = { 'X-Workspace-Id': b.wsId };
  const im = await call(b.token, 'POST', '/api/status/import', exw.body, xff());
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.equal(im.body.stats.queues, 1);
  assert.equal(im.body.stats.curbside_locations, 1);
  const notes = im.body.notes.join('\n');
  assert.match(notes, /"Now serving" queue\(s\) created again with new links \("Clinic check-in"\)/);
  assert.match(notes, /curbside location\(s\) created again with new links \("Pharmacy pickup"\)/);
  assert.match(notes, /"Now serving" widget "Old lobby board" showed a queue that is not in this file/, 'a widget that cannot be relinked is named');

  const newQ = db.prepare('SELECT * FROM queues WHERE workspace_id = ?').all(b.wsId);
  assert.equal(newQ.length, 1);
  assert.equal(newQ[0].name, 'Clinic check-in');
  assert.equal(newQ[0].timezone, 'America/New_York');
  assert.equal(newQ[0].max_per_day, 250);
  assert.equal(newQ[0].sound_on, 0);
  assert.equal(newQ[0].now_serving, 0, 'numbers start again');
  assert.notEqual(newQ[0].public_token, oldQ.public_token, 'new links');
  const ws = Object.fromEntries(db.prepare('SELECT name, config FROM widgets WHERE workspace_id = ?').all(b.wsId).map((w) => [w.name, JSON.parse(w.config)]));
  assert.equal(ws['Now serving board'].queue_id, newQ[0].id, 'the widget shows the new queue');
  const newLoc = db.prepare('SELECT id, spots FROM curbside_locations WHERE workspace_id = ?').get(b.wsId);
  assert.equal(ws['Pickup board'].location_id, newLoc.id);
  assert.deepEqual(JSON.parse(newLoc.spots), ['A', 'B', 'C']);
  assert.equal(ws['Old lobby board'].queue_id, undefined, 'the foreign id is cleared, not kept');

  // A player paired into the imported screen plays the layout; the queue zone polls the new queue.
  const place = im.body.device_pairings.find((d) => d.name === 'Clinic waiting room').device_id;
  const payload = await pairInto(b.token, place);
  assert.ok(payload, 'the player gets the playlist');
  const newWidget = db.prepare("SELECT id FROM widgets WHERE workspace_id = ? AND name = 'Now serving board'").get(b.wsId).id;
  assert.ok(JSON.stringify(payload).includes(newWidget), 'the payload carries the imported queue widget');
  await takeTicket(newQ[0].id);
  ok(await call(b.token, 'POST', `/api/queues/${newQ[0].id}/next`, {}, HB), 'staff press Next on the new server');
  const poll = await (await fetch(`${BASE}/api/widgets/${newWidget}/queue.json`)).json();
  assert.equal(poll.now_serving, 1, 'the screen shows Now serving 1, not a dash: ' + JSON.stringify(poll));
});

test('fresh8-2: a personal export carries no queues', async () => {
  const a = await register('Solo');
  ok(await call(a.token, 'POST', '/api/queues', { name: 'Desk' }, { 'X-Workspace-Id': a.wsId }), 'queue');
  const ex = await call(a.token, 'GET', '/api/status/export', undefined, xff());
  assert.equal(ex.status, 200);
  assert.equal(ex.body.queues, undefined);
});

test('fresh8-3: a group hiding Reviews may still submit and withdraw what it edits; approving stays Reviews', async () => {
  const owner = await register('Main campus');
  const H = { 'X-Workspace-Id': owner.wsId };
  const cal = await joinAs(owner, 'workspace_editor');
  const rita = await joinAs(owner, 'workspace_editor');
  ok(await call(owner.token, 'PUT', '/api/approvals/settings', { reviewers: [owner.userId, rita.userId] }, H), 'reviewers');
  ok(await call(owner.token, 'PUT', '/api/approvals/settings', { require_approval: true }, H), 'approval on');
  // The cafeteria group: Content and Playlists only (Reviews hidden), and Rita in it too.
  const CORE = require('../lib/page-access').CORE_PAGES;
  const hidden = Object.keys(CORE).filter((p) => !['dashboard', 'content', 'playlists'].includes(p));
  ok(await call(owner.token, 'POST', '/api/member-groups', { name: 'Cafeteria', hidden_pages: hidden, member_ids: [cal.userId, rita.userId] }, H), 'group');

  const CH = { 'X-Workspace-Id': owner.wsId };
  const pl = ok(await call(cal.token, 'POST', '/api/playlists', { name: 'Cafeteria menu' }, CH), 'cal creates a playlist');
  const sub = await call(cal.token, 'POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: pl.id, note: 'Monday menu' }, CH);
  assert.equal(sub.status, 201, 'Submit for review is a write to Playlists: ' + JSON.stringify(sub.body));
  const wd = await call(cal.token, 'POST', `/api/approvals/${sub.body.id}/withdraw`, {}, CH);
  assert.equal(wd.status, 200, 'and so is Withdraw: ' + JSON.stringify(wd.body));
  const sub2 = ok(await call(cal.token, 'POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: pl.id }, CH), 'submit again');
  // Rita is a reviewer, but her group hides Reviews: deciding stays a Reviews write.
  const rv = await call(rita.token, 'POST', `/api/approvals/${sub2.id}/approve`, {}, CH);
  assert.equal(rv.status, 403);
  assert.deepEqual([rv.body.code, rv.body.area], ['area_read_only', 'reviews']);
  // A type the area map does not know stays Reviews (the route answers it otherwise).
  const pa = require('../lib/page-access');
  assert.equal(pa.approvalsWriteArea(db, { method: 'POST', path: '/submit', body: { resource_type: 'nope' } }), 'reviews');
  assert.equal(pa.approvalsWriteArea(db, { method: 'POST', path: '/submit', body: { resource_type: 'slide_deck' } }), 'slides');
  assert.equal(pa.approvalsWriteArea(db, { method: 'POST', path: `/${sub2.id}/publish` }), 'playlists');
  assert.equal(pa.approvalsWriteArea(db, { method: 'POST', path: `/${sub2.id}/approve` }), 'reviews');
  // With Playlists made view only for the group, the submit is refused, naming Playlists.
  const g = db.prepare("SELECT id FROM member_groups WHERE workspace_id = ? AND name = 'Cafeteria'").get(owner.wsId);
  ok(await call(owner.token, 'PUT', `/api/member-groups/${g.id}`, { readonly_pages: ['playlists'] }, H), 'playlists view only');
  const ro = await call(cal.token, 'POST', '/api/approvals/submit', { resource_type: 'playlist', resource_id: pl.id }, CH);
  assert.equal(ro.status, 403);
  assert.deepEqual([ro.body.code, ro.body.area], ['area_read_only', 'playlists']);
});

test('friction: the proof-of-play CSV has Layout and Zone columns, prints 0 s as 0, and filters by content', async () => {
  const a = await register('Sponsor');
  const H = { 'X-Workspace-Id': a.wsId };
  const screen = addDevice(a.wsId, a.userId, 'Outpatient waiting room');
  const L = ok(await call(a.token, 'POST', '/api/layouts', { name: 'Flu layout', zones: [
    { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 50, height_percent: 100 },
    { name: 'Side', x_percent: 50, y_percent: 0, width_percent: 50, height_percent: 100 }] }, H), 'layout');
  const main = L.zones.find((z) => z.name === 'Main').id;
  const ins = db.prepare(`INSERT INTO play_logs (device_id, content_id, zone_id, content_name, started_at, ended_at, duration_sec, completed, trigger_type, workspace_id, layout_id)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const t0 = Math.floor(Date.now() / 1000) - 100;
  ins.run(screen, null, main, 'Flu poster', t0, t0 + 20, 20, 1, 'playlist', a.wsId, L.id);
  ins.run(screen, null, main, 'Flu poster', t0 + 20, t0 + 20, 0, 1, 'playlist', a.wsId, L.id);
  ins.run(screen, null, null, 'Lobby video', t0 + 30, null, null, 0, 'playlist', a.wsId, null);
  const res = await fetch(`${BASE}/api/reports/export`, { headers: { Authorization: 'Bearer ' + a.token, ...H } });
  assert.equal(res.status, 200);
  const lines = (await res.text()).split('\n');
  assert.equal(lines[0], 'Device,Content,Started,Ended,Duration (sec),Completed,Layout,Zone,Source,Overlay,Overlay ref', 'new columns after the old ones');
  assert.match(lines[1], /,20,Yes,"Flu layout","Main","playlist","",""$/);
  assert.match(lines[2], /,0,Yes,"Flu layout","Main","playlist","",""$/, 'a 0 s row prints 0, not an empty cell');
  assert.match(lines[3], /"",,No,"","","playlist","",""$/, 'an open play has an empty duration');
  // content_id narrows the file (a sponsor's poster only).
  const c = crypto.randomUUID();
  db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size, remote_url, created_at)
              VALUES (?, ?, ?, 'p.png', '', 'image/png', 0, 'https://example.com/p.png', strftime('%s','now'))`).run(c, a.userId, a.wsId);
  ins.run(screen, c, main, 'Sponsor poster', t0 + 40, t0 + 60, 20, 1, 'playlist', a.wsId, L.id);
  const one = await (await fetch(`${BASE}/api/reports/export?content_id=${c}`, { headers: { Authorization: 'Bearer ' + a.token, ...H } })).text();
  assert.equal(one.split('\n').length, 2);
  assert.match(one, /"Sponsor poster"/);
});

test('friction: uptime starts at the screen\'s pairing when that is later than the range start', async () => {
  const a = await register('Ward');
  const H = { 'X-Workspace-Id': a.wsId };
  const screen = addDevice(a.wsId, a.userId, 'Isolation ward 4B');
  const now = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE devices SET created_at = ? WHERE id = ?').run(now - 600, screen);   // paired 10 minutes ago
  const hb = db.prepare('INSERT INTO device_telemetry (device_id, reported_at) VALUES (?, ?)');
  for (let i = 0; i < 35; i++) hb.run(screen, now - 600 + i * 15);   // 35 heartbeats: 525 s of the 600
  const r = ok(await call(a.token, 'GET', '/api/reports/uptime', undefined, H), 'uptime');
  const row = r.find((x) => x.device_id === screen);
  assert.ok(row, JSON.stringify(r));
  assert.equal(row.period_start, now - 600);
  assert.ok(row.estimated_uptime_pct > 80 && row.estimated_uptime_pct <= 100, 'not ~0% over 30 days: ' + row.estimated_uptime_pct);
  // A screen older than the range is judged over the whole range, as before.
  const old = addDevice(a.wsId, a.userId, 'Main lobby');
  db.prepare('UPDATE devices SET created_at = ? WHERE id = ?').run(now - 90 * 86400, old);
  hb.run(old, now - 100);
  const r2 = ok(await call(a.token, 'GET', `/api/reports/uptime?device_id=${old}`, undefined, H), 'uptime old');
  assert.ok(Math.abs(r2[0].period_start - (now - 30 * 86400)) < 5);
  assert.equal(r2[0].estimated_uptime_pct, 0);
});
