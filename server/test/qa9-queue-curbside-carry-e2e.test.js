'use strict';

/*
 * QA pass 9 (verify9-2, verify9-3): "Now serving" queues and curbside locations on import.
 *   verify9-2: a member for whom Now serving is hidden and Curbside pickup view-only imports a
 *              workspace export: the queue and location are not created, and each widget that showed
 *              one gets ONE note saying so, never also "not in this file" (they are in the file).
 *   verify9-3: a complete organization export restored as a new organization carries them the same
 *              way as the workspace export (lib/queue-curbside-carry.js, shared): created again from
 *              their settings with new links, no tickets or old links, the widgets pointed at the new
 *              ones, and the reconnect checklist names each one. Checked on a simulated player paired
 *              into the restored screen.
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
const DATA_DIR = path.join(os.tmpdir(), 'st-qa9q-' + crypto.randomBytes(4).toString('hex'));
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
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', GO2RTC_URL: '', JWT_SECRET: 'qa9-carry-e2e' },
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


async function clinic(name = 'Clinic') {
  const a = await register(name);
  const H = { 'X-Workspace-Id': a.wsId };
  const q = ok(await call(a.token, 'POST', '/api/queues', { name: 'Clinic check-in', timezone: 'America/Chicago', max_per_day: 120 }, H), 'queue');
  ok(await call(a.token, 'POST', `/api/queues/${q.id}/sound`, { on: false }, H), 'sound off');
  await takeTicket(q.id);
  const loc = ok(await call(a.token, 'POST', '/api/curbside', { name: 'Pharmacy pickup', spots: ['A', 'B'] }, H), 'curbside location');
  const qw = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'queue', name: 'Now serving board', config: { queue_id: q.id } }, H), 'queue widget');
  const cw = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'curbside', name: 'Pickup board', config: { location_id: loc.id } }, H), 'curbside widget');
  const pl = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Waiting room loop' }, H), 'playlist');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: qw.id, duration_sec: 20 }, H), 'queue item');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: cw.id, duration_sec: 20 }, H), 'curbside item');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/publish`, {}, H), 'publish');
  const screen = addDevice(a.wsId, a.userId, 'Clinic waiting room');
  ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/assign`, { device_id: screen }, H), 'assign');
  return { a, H, q, loc, qw, cw };
}

test('verify9-2: a member who cannot write Now serving / Curbside gets one note per widget, not "not in this file"', async () => {
  const { a } = await clinic('Clinic 92');
  const ex = await call(a.token, 'GET', '/api/status/export?scope=workspace', undefined, xff());
  assert.equal(ex.status, 200);
  assert.equal(ex.body.queues.length, 1);

  const owner = await register('Other clinic');
  const ed = await joinAs(owner, 'workspace_editor');
  ok(await call(owner.token, 'POST', '/api/member-groups', { name: 'Front desk', hidden_pages: ['queue'], readonly_pages: ['curbside'], member_ids: [ed.userId] }, { 'X-Workspace-Id': owner.wsId }), 'group');
  const im = await call(ed.token, 'POST', '/api/status/import', ex.body, xff());
  assert.equal(im.status, 200, JSON.stringify(im.body));
  const notes = im.body.notes;
  const joined = notes.join('\n');
  assert.match(joined, /Not created: 1 "Now serving" queue\(s\) \("Clinic check-in"\), because Now serving is view-only or hidden for you/);
  assert.match(joined, /Not created: 1 curbside location\(s\) \("Pharmacy pickup"\), because Curbside pickup is view-only or hidden for you/);
  assert.doesNotMatch(joined, /not in this file/, 'the queue and the location ARE in the file');
  const about = (w) => notes.filter((n) => n.includes(`"${w}"`));
  assert.equal(about('Now serving board').length, 1, 'one note for the queue widget: ' + JSON.stringify(notes));
  assert.match(about('Now serving board')[0], /"Now serving" widget "Now serving board" shows nothing: its queue "Clinic check-in" was not created because Now serving is view-only or hidden for you/);
  assert.equal(about('Pickup board').length, 1, 'one note for the curbside widget');
  assert.match(about('Pickup board')[0], /curbside widget "Pickup board" shows nothing: its location "Pharmacy pickup" was not created because Curbside pickup is view-only or hidden for you/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM queues WHERE workspace_id = ?').get(owner.wsId).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM curbside_locations WHERE workspace_id = ?').get(owner.wsId).n, 0);
  const cfg = Object.fromEntries(db.prepare('SELECT name, config FROM widgets WHERE workspace_id = ?').all(owner.wsId).map((w) => [w.name, JSON.parse(w.config)]));
  assert.equal(cfg['Now serving board'].queue_id, undefined, 'the old id is cleared');
  assert.equal(cfg['Pickup board'].location_id, undefined);
});

async function orgExport(token) {
  const r = await call(token, 'POST', '/api/trust/exports', { kind: 'org' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  let job = null;
  assert.ok(await until(async () => {
    const l = await call(token, 'GET', '/api/trust/exports');
    job = [...(l.body.organization || []), ...(l.body.personal || [])].find((x) => x.id === r.body.id);
    return job && /ready|failed|error/.test(job.status);
  }, 60000), 'the export finishes');
  assert.equal(job.status, 'ready', JSON.stringify(job));
  const ln = ok(await call(token, 'POST', `/api/trust/exports/${r.body.id}/link`, {}), 'link');
  return Buffer.from(await (await fetch(BASE + ln.url)).arrayBuffer());
}
async function orgRestore(token, buf) {
  const cj = await call(token, 'POST', '/api/org-import/jobs', { source: 'upload', file_name: 'org.zip', bytes: buf.length });
  assert.equal(cj.status, 201, JSON.stringify(cj.body));
  const id = cj.body.id;
  for (let off = 0; off < buf.length;) {
    const u = await fetch(`${BASE}/api/org-import/jobs/${id}/upload`, { method: 'PATCH',
      headers: { Authorization: 'Bearer ' + token, 'Upload-Offset': String(off), 'Content-Type': 'application/octet-stream' }, body: buf.subarray(off, off + 4194304) });
    assert.equal(u.status, 200, await u.clone().text());
    off = (await u.json()).offset;
  }
  const job = async () => (await call(token, 'GET', `/api/org-import/jobs/${id}`)).body;
  let scanned;
  assert.ok(await until(async () => { scanned = await job(); return /scanned|failed|refused/.test(scanned.status); }, 60000), 'the scan finishes');
  assert.equal(scanned.status, 'scanned', JSON.stringify(scanned));
  const r = await call(token, 'POST', `/api/org-import/jobs/${id}/restore`, { target: { mode: 'new' }, options: {} });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  let done;
  assert.ok(await until(async () => { done = await job(); return /done|failed|partial/.test(done.status); }, 90000), 'the restore finishes');
  assert.equal(done.status, 'done', JSON.stringify(done));
  return { scanned, done };
}

test('verify9-3: an organization export restored elsewhere carries queues and curbside locations like the workspace export', async () => {
  const { a, q, loc } = await clinic('Clinic 93');
  const oldQ = db.prepare('SELECT * FROM queues WHERE id = ?').get(q.id);
  const oldL = db.prepare('SELECT * FROM curbside_locations WHERE id = ?').get(loc.id);
  const buf = await orgExport(a.token);
  assert.ok(!buf.includes(Buffer.from(oldQ.public_token)) && !buf.includes(Buffer.from(oldQ.staff_token)), 'the queue links never leave the server');

  const b = await register('New hospital');
  const { scanned, done } = await orgRestore(b.token, buf);
  const s = scanned.scan || {};
  const nr = (s.not_restored || []).map((n) => n.table);
  assert.ok(!nr.includes('queues') && !nr.includes('curbside_locations'), 'no longer listed as not restored: ' + nr.join(','));
  assert.ok((s.integrations || []).some((i) => i.kind === 'queue' && i.name === 'Clinic check-in'), 'the checklist names the queue whose QR code to print again');
  assert.ok((s.integrations || []).some((i) => i.kind === 'curbside' && i.name === 'Pharmacy pickup'), 'and the curbside location');

  const ws = db.prepare("SELECT id FROM workspaces WHERE organization_id = ? AND id IN (SELECT new_id FROM org_import_ids WHERE job_id = ? AND tbl = 'workspaces')").get(done.organization_id, done.id).id;
  const newQ = db.prepare('SELECT * FROM queues WHERE workspace_id = ?').all(ws);
  assert.equal(newQ.length, 1);
  assert.equal(newQ[0].name, 'Clinic check-in');
  assert.equal(newQ[0].timezone, 'America/Chicago');
  assert.equal(newQ[0].max_per_day, 120);
  assert.equal(newQ[0].sound_on, 0);
  assert.equal(newQ[0].last_issued, 0, 'no tickets travel: numbers start again');
  assert.notEqual(newQ[0].id, q.id);
  assert.notEqual(newQ[0].public_token, oldQ.public_token, 'new customer link');
  assert.notEqual(newQ[0].staff_token, oldQ.staff_token, 'new staff link');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM queue_tickets WHERE queue_id = ?').get(newQ[0].id).n, 0);
  const newL = db.prepare('SELECT * FROM curbside_locations WHERE workspace_id = ?').all(ws);
  assert.equal(newL.length, 1);
  assert.equal(newL[0].name, 'Pharmacy pickup');
  assert.deepEqual(JSON.parse(newL[0].spots), ['A', 'B']);
  assert.notEqual(newL[0].public_token, oldL.public_token);
  const cfg = Object.fromEntries(db.prepare('SELECT name, config FROM widgets WHERE workspace_id = ?').all(ws).map((w) => [w.name, JSON.parse(w.config)]));
  assert.equal(cfg['Now serving board'].queue_id, newQ[0].id, 'the queue widget shows the new queue');
  assert.equal(cfg['Pickup board'].location_id, newL[0].id, 'the curbside widget shows the new location');

  // A player claims the restored screen; the queue widget polls the new queue and shows its number.
  const place = db.prepare("SELECT id FROM devices WHERE workspace_id = ? AND name = 'Clinic waiting room'").get(ws).id;
  const sw = await call(b.token, 'POST', '/api/auth/switch-workspace', { workspace_id: ws });
  assert.equal(sw.status, 200, JSON.stringify(sw.body));
  const tokB = sw.body.token || b.token;
  const payload = await pairInto(tokB, place);
  const newWidget = db.prepare("SELECT id FROM widgets WHERE workspace_id = ? AND name = 'Now serving board'").get(ws).id;
  assert.ok(JSON.stringify(payload).includes(newWidget), 'the payload carries the restored queue widget');
  await takeTicket(newQ[0].id);
  ok(await call(tokB, 'POST', `/api/queues/${newQ[0].id}/next`, {}, { 'X-Workspace-Id': ws }), 'staff press Next on the new organization');
  const poll = await (await fetch(`${BASE}/api/widgets/${newWidget}/queue.json`)).json();
  assert.equal(poll.now_serving, 1, 'the screen shows Now serving 1, not a dash: ' + JSON.stringify(poll));
  const cpoll = await fetch(`${BASE}/api/widgets/${db.prepare("SELECT id FROM widgets WHERE workspace_id = ? AND name = 'Pickup board'").get(ws).id}/curbside.json`);
  assert.equal(cpoll.status, 200, 'the curbside widget reads its new location');
});
