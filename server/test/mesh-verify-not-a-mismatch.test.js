'use strict';

/*
 * M-1 (release review 2026-12-18, mesh soak S4): a replica asks the primary, once per socket,
 * whether a screen's token is good (verify-device). It used to read ANY failed answer as "no": a
 * mesh read that timed out because the primary was stalled (a long transaction, a busy database)
 * made the replica forget its remembered verdict and send "Invalid device token", and every player
 * then forgot its pairing. In the two-process soak a 30 s database lock on the primary turned a
 * paired screen into a new, unclaimed one and its offline plays were discarded.
 *
 * Now only a definite "no" is a mismatch. A timeout, an error on the primary or no connection is
 * "unreachable" (a remembered verdict serves the screen); any other refusal makes the screen wait
 * and keep its pairing.
 */

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-m1-'));
process.env.DATA_DIR = path.join(TMP, 'unit');
process.env.SELF_HOSTED = 'true'; process.env.NODE_ENV = 'test';
const { db } = require('../db/database');
const pt = require('../lib/mesh/player-termination');
const nodeData = require('../lib/mesh/node-data');

/* ------------------------------ the classification ------------------------------ */

test('verifyWithPrimary: only a definite "no" is a mismatch; timeout, error and offline are unreachable; a refusal is not a mismatch', async () => {
  const ask = (res) => pt.verifyWithPrimary(async () => res, { peer_node_id: 'p' }, 'd', 'a'.repeat(64));
  assert.deepEqual(await ask({ ok: true, verified: true, workspace_id: 'w', paired: true, name: 'n' }), { verified: true, workspace_id: 'w', paired: true, name: 'n' });
  assert.deepEqual(await ask({ ok: true, verified: false }), { verified: false });
  assert.equal((await ask({ ok: false, timeout: true, reason: 'That server did not answer in time.' })).unreachable, true, 'a timeout is not a "no"');
  assert.equal((await ask({ ok: false, error: true, reason: 'Could not read that.' })).unreachable, true, 'an error on the primary is not a "no"');
  assert.equal((await ask({ ok: false, offline: true })).unreachable, true);
  assert.equal((await ask(null)).unreachable, true);
  const refused = await ask({ ok: false, reason: 'no player-events grant' });
  assert.equal(refused.refused, true);
  assert.notEqual(refused.verified, false, 'a refusal is never reported as a token mismatch');
  const thrown = await pt.verifyWithPrimary(async () => { throw new Error('boom'); }, { peer_node_id: 'p' }, 'd', 'a'.repeat(64));
  assert.equal(thrown.unreachable, true);
});

test('primary: a database error while verifying answers "error", never "no"', () => {
  const u = crypto.randomUUID(), o = crypto.randomUUID(), ws = crypto.randomUUID(), dev = crypto.randomUUID();
  db.prepare("INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, 'o', 'h', 'platform_admin')").run(u, `o-${u.slice(0, 6)}@x.local`);
  db.prepare("INSERT INTO organizations (id, name, owner_user_id, plan_id) VALUES (?, 'A', ?, 'free')").run(o, u);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, 'w')").run(ws, o);
  db.prepare("INSERT INTO devices (id, user_id, name, workspace_id, device_token, status) VALUES (?, ?, 'S', ?, 'tok', 'offline')").run(dev, u, ws);
  const edge = { id: 'e', peer_node_id: 'replica', grant_categories: JSON.stringify(['workspace-replication']), write_grant: JSON.stringify(['player-events']),
    write_scope: JSON.stringify([ws]), shared_workspaces: JSON.stringify([ws]), role_capabilities: JSON.stringify(['serves-dashboard', 'terminates-players']) };
  const req = { path: `/api/mesh/verify-device?device_id=${dev}&token_hash=${pt.tokenHash('tok')}`, method: 'GET' };
  const good = nodeData.answerRead(db, edge, req);
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.equal(good.verified, true, 'control: the right token verifies');
  const broken = new Proxy(db, { get(t, k) {
    if (k === 'prepare') return (sql) => (/SELECT id, device_token/.test(sql) ? { get() { throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }); } } : t.prepare(sql));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  const r = nodeData.answerRead(broken, edge, req);
  assert.notEqual(r.ok === true && r.verified === false, true, `a locked database must not answer "no": ${JSON.stringify(r)}`);
  assert.equal(r.error, true);
});

/* ------------------------------ two real processes ------------------------------ */

const { freePort } = require('./helpers/free-port');
const { io: ioClient } = require('socket.io-client');
const PW = 'Passw0rd123';
const JWT = 'm1-' + crypto.randomBytes(16).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const auth = (t, method = 'GET', o, extra = {}) => ({ method, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...extra }, body: o ? JSON.stringify(o) : undefined });
const procs = [];
async function boot(name, extraEnv, port) {
  port = port || await freePort();
  const dataDir = path.join(TMP, name);
  const fd = fs.openSync(path.join(TMP, `${name}.log`), 'a');
  const env = { ...process.env, DATA_DIR: dataDir, PORT: String(port), NODE_ENV: 'test', JWT_SECRET: JWT, SELF_HOSTED: 'true', ...extraEnv };
  for (const k of ['MESH_ACCEPT_ENROLLMENT', 'MESH_ALLOW_UPLINK', 'PRIMARY_URL', 'PRIMARY_REDIRECT']) if (!(k in extraEnv)) delete env[k];
  const proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', fd, fd] });
  procs.push(proc);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160; i++) { try { if ((await fetch(base + '/api/status')).ok) break; } catch { /* */ } await sleep(250); }
  return { proc, base, port };
}
function register(base, payload, ms = 25000) {
  return new Promise((resolve) => {
    const sock = ioClient(`${base}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
    const done = (r) => { try { sock.close(); } catch { /* */ } resolve(r); };
    sock.on('connect', () => sock.emit('device:register', payload));
    for (const ev of ['device:registered', 'device:auth-error', 'device:throttled']) sock.on(ev, (d) => done({ event: ev.slice(7), d }));
    setTimeout(() => done({ event: 'timeout' }), ms);
  });
}
let primary, replica, deviceId, deviceToken;
before(async () => {
  [primary, replica] = await Promise.all([boot('primary', { MESH_ALLOW_UPLINK: 'true' }), boot('replica', { MESH_ACCEPT_ENROLLMENT: 'true' })]);
  const reg = async (s, email) => (await (await fetch(s.base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW }) })).json()).token;
  const pAdmin = await reg(primary, 'admin@primary.local');
  const rAdmin = await reg(replica, 'admin@replica.local');
  replica.proc.kill('SIGKILL'); await sleep(400);
  replica = await boot('replica', { MESH_ACCEPT_ENROLLMENT: 'true', PRIMARY_URL: primary.base }, replica.port);
  const ws = (await (await fetch(primary.base + '/api/auth/me', auth(pAdmin))).json()).current_workspace_id;
  const code = await (await fetch(replica.base + '/api/mesh/pair/code', auth(rAdmin, 'POST', { capabilities: ['serves-dashboard', 'terminates-players'], grant: ['workspace-replication'] }))).json();
  const link = await (await fetch(primary.base + '/api/mesh/uplink', auth(pAdmin, 'POST', { parentUrl: replica.base, code: code.code, workspaceIds: [ws], tlsVerify: false }))).json();
  assert.ok(!link.error, JSON.stringify(link));
  for (let i = 0; i < 120; i++) {
    const st = await (await fetch(replica.base + '/api/status')).json();
    const r = st.scale_out && st.scale_out.replica_of && st.scale_out.replica_of[0];
    if (r && r.workspaces > 0 && r.lag_s != null) break;
    await sleep(500);
  }
  const ups = await (await fetch(primary.base + '/api/mesh/uplink', auth(pAdmin))).json();
  const g = await fetch(primary.base + `/api/mesh/uplink/${ups.uplinks[0].edgeId}/write-grant`, auth(pAdmin, 'PUT', { categories: ['player-events'], workspaces: [ws] }));
  assert.equal(g.status, 200);
  const prov = await register(replica.base, { pairing_code: '515151', device_info: { app_version: 'm1' } });
  assert.equal(prov.event, 'registered', JSON.stringify(prov));
  deviceId = prov.d.device_id; deviceToken = prov.d.device_token;
  const claim = await fetch(primary.base + '/api/provision/pair', auth(pAdmin, 'POST', { pairing_code: '515151', name: 'M1 screen' }, { 'x-workspace-id': ws }));
  assert.equal(claim.status, 200, await claim.text());
  // A verified reconnect while the primary is healthy: the replica remembers the verdict.
  const again = await register(replica.base, { device_id: deviceId, device_token: deviceToken });
  assert.equal(again.event, 'registered', JSON.stringify(again));
});
after(() => { for (const p of procs) { try { process.kill(p.pid, 'SIGCONT'); } catch { /* */ } try { p.kill('SIGKILL'); } catch { /* */ } } });

test('THE BUG: a stalled primary (no answer within the read timeout) does not make the replica refuse a paired screen', async () => {
  process.kill(primary.proc.pid, 'SIGSTOP');   // connected, but answers nothing: a stalled event loop
  let r;
  try {
    r = await register(replica.base, { device_id: deviceId, device_token: deviceToken }, 25000);
  } finally { process.kill(primary.proc.pid, 'SIGCONT'); }
  assert.notEqual(r.event, 'auth-error', `the screen was told to drop its credentials: ${JSON.stringify(r)}`);
  assert.equal(r.event, 'registered', 'served on the remembered verdict while the primary could not answer');
  assert.equal(r.d.device_id, deviceId);
  const log = fs.readFileSync(path.join(TMP, 'replica.log'), 'utf8');
  assert.doesNotMatch(log, /Invalid device token/);
  // And the primary is fine afterwards: the next reconnect verifies normally.
  await sleep(1000);
  const later = await register(replica.base, { device_id: deviceId, device_token: deviceToken });
  assert.equal(later.event, 'registered');
  const wrong = await register(replica.base, { device_id: deviceId, device_token: 'not-the-token' });
  assert.equal(wrong.event, 'auth-error', 'control: a real mismatch, answered by a healthy primary, is still refused');
  assert.equal(wrong.d.error, 'Invalid device token');
});
