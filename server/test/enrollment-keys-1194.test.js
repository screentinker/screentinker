'use strict';

// #1194: zero-touch enrollment keys (lib/enrollment-keys.js, routes/enrollment-keys.js, routes/enroll.js).
//
// Runs the real server.js, so the mount order (limiters, bearerAuth, tenancy, scope, page gates) is
// the one production runs. Every enrollment sends its own X-Forwarded-For (loopback is a trusted
// proxy), so the per-network limits are exercised on purpose and never by accident.
//
// What is pinned:
//  - create / list / revoke, admin only, scope `full` for tokens; the key is shown once and only its
//    hash is stored; activity rows for each, and never the key;
//  - an enrollment creates a screen in the key's workspace with its defaults (group, playlist, name
//    pattern) and hands back credentials that register on the device socket like a paired player;
//  - expired, used-up, revoked, wrong and orphaned keys all get the SAME generic answer;
//  - max uses cannot be overrun; the device limit is honoured without spending a use;
//  - a key cannot enroll into another workspace, and another workspace's key cannot be revoked (404);
//  - wrong keys pause a network; the per-network request limit holds;
//  - no key in the server log or the activity log.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const ioClient = require('../node_modules/socket.io-client');

const { freePort } = require('./helpers/free-port');
let PORT, BASE, proc, db;
const DATA_DIR = path.join(os.tmpdir(), 'st-enroll-' + crypto.randomBytes(4).toString('hex'));
const LOG = path.join(os.tmpdir(), 'st-enroll-' + crypto.randomBytes(4).toString('hex') + '.log');
const PW = 'Passw0rd123';
const U = {};   // A: admin of wsA; B: admin of wsB; E: editor in wsA; T: tiny plan (none a platform admin)
const ISSUED = [];   // every key minted, to search the logs for afterwards

let netSeq = 0;
const freshNet = () => `198.51.${100 + Math.floor(netSeq / 250)}.${(netSeq++ % 250) + 1}`;

const jfetch = async (p, opts = {}) => {
  const res = await fetch(BASE + p, opts);
  let body = null; try { body = await res.json(); } catch { /* */ }
  return { status: res.status, body, headers: res.headers };
};
const req = (method, auth, obj, extra = {}) => ({
  method,
  headers: { ...(auth ? { Authorization: 'Bearer ' + auth } : {}), 'Content-Type': 'application/json', ...extra },
  ...(obj === undefined ? {} : { body: JSON.stringify(obj) }),
});

async function register() {
  const email = 'u' + crypto.randomBytes(5).toString('hex') + '@x.local';
  const reg = await jfetch('/api/auth/register', req('POST', null, { email, password: PW }));
  assert.ok(reg.body && reg.body.token, 'registered: ' + JSON.stringify(reg.body));
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  const ws = db.prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?').get(user.id).workspace_id;
  return { jwt: reg.body.token, userId: user.id, ws, email };
}

function mintToken(owner, scope = 'full') {
  const secret = 'st_' + crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope) VALUES (?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), crypto.createHash('sha256').update(secret).digest('hex'), secret.slice(0, 11), 'rollout', owner.userId, owner.ws, scope);
  return secret;
}

async function createKey(who, body, extraHeaders = {}) {
  const r = await jfetch('/api/enrollment-keys', req('POST', who.jwt, { name: 'Rollout', ...body }, { 'X-Workspace-Id': who.ws, ...extraHeaders }));
  if (r.body && r.body.key) ISSUED.push(r.body.key);
  return r;
}

const enroll = (key, extra = {}, net = freshNet()) =>
  jfetch('/api/enroll', req('POST', null, { enrollment_key: key, ...extra }, { 'X-Forwarded-For': net }));

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await new Promise(r => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  // The first account on a self-hosted server is its platform admin, who can act in every
  // workspace: register a throwaway first so A and B are ordinary workspace admins.
  await register();
  for (const k of ['A', 'B', 'E', 'T']) U[k] = await register();
  // E is an EDITOR in A's workspace (and admin of their own).
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(U.A.ws, U.E.userId);
});
after(() => { try { db && db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } });

test('create: the key is shown once, only its hash is stored, and the creation is audited without it', async () => {
  const r = await createKey(U.A, { name: 'Lobby rollout', max_uses: 5, expires_in_days: 7 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.key, /^ste_[A-Za-z0-9_-]{43}$/);
  assert.equal(r.body.prefix, r.body.key.slice(0, 12));
  assert.equal(r.body.max_uses, 5);
  assert.equal(r.body.use_count, 0);
  assert.equal(r.body.state, 'active');
  assert.ok(r.body.expires_at > Date.now() / 1000 + 6 * 86400);
  const row = db.prepare('SELECT * FROM enrollment_keys WHERE id = ?').get(r.body.id);
  assert.equal(row.key_hash, crypto.createHash('sha256').update(r.body.key).digest('hex'));
  assert.equal(row.workspace_id, U.A.ws);
  assert.equal(row.created_by, U.A.userId);
  assert.ok(!JSON.stringify(row).includes(r.body.key), 'the plaintext key is not in the row');
  const act = db.prepare("SELECT details, workspace_id FROM activity_log WHERE action = 'enrollment_key_created' ORDER BY id DESC").get();
  assert.equal(act.workspace_id, U.A.ws);
  assert.match(act.details, /Lobby rollout/);
  assert.ok(!act.details.includes(r.body.key));

  const list = await jfetch('/api/enrollment-keys', req('GET', U.A.jwt, undefined, { 'X-Workspace-Id': U.A.ws }));
  assert.equal(list.status, 200);
  const mine = list.body.find((k) => k.id === r.body.id);
  assert.ok(mine);
  assert.equal(mine.key, undefined, 'the list never carries the key');
  assert.equal(mine.key_hash, undefined, 'or its hash');
  assert.ok(!JSON.stringify(list.body).includes(r.body.key));
});

test('create: validation, and defaults must belong to the workspace (another workspace\'s ids answer 404)', async () => {
  assert.equal((await createKey(U.A, { name: '' })).status, 400);
  assert.equal((await createKey(U.A, { max_uses: 0 })).status, 400);
  assert.equal((await createKey(U.A, { max_uses: 1.5 })).status, 400);
  assert.equal((await createKey(U.A, { expires_in_days: 0 })).status, 400);
  assert.equal((await createKey(U.A, { expires_in_days: 9999 })).status, 400);
  const gB = crypto.randomUUID();
  db.prepare('INSERT INTO device_groups (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(gB, U.B.userId, U.B.ws, 'B group');
  const pB = crypto.randomUUID();
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(pB, U.B.userId, U.B.ws, 'B playlist');
  assert.equal((await createKey(U.A, { default_group_id: gB })).status, 404);
  assert.equal((await createKey(U.A, { default_playlist_id: pB })).status, 404);
  // A dynamic group fills itself from rules: refused.
  const gDyn = crypto.randomUUID();
  db.prepare('INSERT INTO device_groups (id, user_id, workspace_id, name, rules) VALUES (?, ?, ?, ?, ?)')
    .run(gDyn, U.A.userId, U.A.ws, 'Dynamic', JSON.stringify({ match: 'all', conditions: [{ field: 'tag', op: 'has', value: 'x' }] }));
  assert.equal((await createKey(U.A, { default_group_id: gDyn })).status, 409);
});

test('only a workspace admin manages keys: an editor is refused, and so are read/write tokens; a full token works', async () => {
  const ed = await jfetch('/api/enrollment-keys', req('POST', U.E.jwt, { name: 'x' }, { 'X-Workspace-Id': U.A.ws }));
  assert.equal(ed.status, 403, JSON.stringify(ed.body));
  const edList = await jfetch('/api/enrollment-keys', req('GET', U.E.jwt, undefined, { 'X-Workspace-Id': U.A.ws }));
  assert.equal(edList.status, 403);
  for (const scope of ['read', 'write', 'agency']) {
    const r = await jfetch('/api/enrollment-keys', req('POST', mintToken(U.A, scope), { name: 'x' }));
    assert.equal(r.status, 403, `${scope}: ${JSON.stringify(r.body)}`);
  }
  const tok = mintToken(U.A, 'full');
  const r = await jfetch('/api/enrollment-keys', req('POST', tok, { name: 'MDM' }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  ISSUED.push(r.body.key);
  assert.equal(db.prepare('SELECT workspace_id FROM enrollment_keys WHERE id = ?').get(r.body.id).workspace_id, U.A.ws);
  // A token cannot be steered into another workspace with the header.
  const steered = await jfetch('/api/enrollment-keys', req('POST', tok, { name: 'MDM2' }, { 'X-Workspace-Id': U.B.ws }));
  assert.equal(steered.status, 201);
  ISSUED.push(steered.body.key);
  assert.equal(steered.body.workspace_id, U.A.ws);
  const act = db.prepare("SELECT details FROM activity_log WHERE action = 'enrollment_key_created' ORDER BY id DESC").get();
  assert.match(act.details, /via_token/);
});

test('enroll: creates a screen in the key\'s workspace with its defaults, and the credentials register on the device socket', async () => {
  const g = crypto.randomUUID();
  db.prepare('INSERT INTO device_groups (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(g, U.A.userId, U.A.ws, 'Lobby');
  const p = crypto.randomUUID();
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(p, U.A.userId, U.A.ws, 'Welcome');
  const k = await createKey(U.A, { name: 'Lobby', default_group_id: g, default_playlist_id: p, name_prefix: 'Lobby screen' });
  assert.equal(k.status, 201, JSON.stringify(k.body));
  assert.equal(k.body.default_group_name, 'Lobby');
  assert.equal(k.body.default_playlist_name, 'Welcome');

  const r = await enroll(k.body.key);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.device_id && /^[0-9a-f]{64}$/.test(r.body.device_token));
  assert.equal(r.body.name, 'Lobby screen 1');
  assert.match(r.body.settings_pin, /^\d{6}$/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const dev = db.prepare('SELECT * FROM devices WHERE id = ?').get(r.body.device_id);
  assert.equal(dev.workspace_id, U.A.ws);
  assert.equal(dev.user_id, U.A.userId);
  assert.equal(dev.playlist_id, p);
  assert.equal(dev.playlist_source, 'device');
  assert.equal(dev.pairing_code, null);
  assert.ok(db.prepare('SELECT 1 FROM device_group_members WHERE device_id = ? AND group_id = ?').get(dev.id, g), 'joined the default group');
  assert.equal(db.prepare('SELECT use_count FROM enrollment_keys WHERE id = ?').get(k.body.id).use_count, 1);
  const act = db.prepare("SELECT * FROM activity_log WHERE action = 'device_enrolled' AND device_id = ?").get(dev.id);
  assert.ok(act, 'enrollment audited');
  assert.equal(act.workspace_id, U.A.ws);
  assert.match(act.details, new RegExp(k.body.prefix));
  assert.ok(!act.details.includes(k.body.key), 'the key is never in the activity log');

  // The second screen is number 2; a name the player suggests wins over the pattern.
  const r2 = await enroll(k.body.key, { name: 'Front desk\n<b>' });
  assert.equal(r2.status, 201);
  assert.match(r2.body.name, /^Front desk ?<b>$/, 'one line, kept as text (escaped where it is shown)');

  // The pair works on the device socket exactly like a paired player's.
  const s = ioClient(BASE + '/device', { transports: ['websocket'], reconnection: false });
  try {
    const got = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no device:registered')), 8000);
      s.on('device:registered', (d) => { clearTimeout(t); resolve(d); });
      s.on('device:auth-error', (d) => { clearTimeout(t); reject(new Error('auth-error ' + JSON.stringify(d))); });
      s.on('connect', () => s.emit('device:register', { device_id: r.body.device_id, device_token: r.body.device_token,
        device_info: { app_version: '1.0.0-web' }, fingerprint: 'fp-' + crypto.randomBytes(6).toString('hex') }));
    });
    assert.equal(got.device_id, r.body.device_id);
    assert.equal(got.status, 'online');
  } finally { s.close(); }
});

test('expired, used-up, revoked, wrong and orphaned keys all get the same generic answer, and refusals of known keys are audited', async () => {
  const expected = { error: 'This enrollment key is not valid.', code: 'ENROLL_REFUSED' };
  const answers = [];

  // Used up: max_uses 2, a third is refused and nothing is created.
  const used = await createKey(U.A, { name: 'Two only', max_uses: 2 });
  assert.equal((await enroll(used.body.key)).status, 201);
  assert.equal((await enroll(used.body.key)).status, 201);
  const before = db.prepare('SELECT COUNT(*) AS n FROM devices WHERE workspace_id = ?').get(U.A.ws).n;
  answers.push(await enroll(used.body.key));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM devices WHERE workspace_id = ?').get(U.A.ws).n, before, 'no screen for a used-up key');
  assert.equal(db.prepare('SELECT use_count FROM enrollment_keys WHERE id = ?').get(used.body.id).use_count, 2);

  // Expired.
  const exp = await createKey(U.A, { name: 'Old', expires_in_days: 1 });
  db.prepare('UPDATE enrollment_keys SET expires_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 5, exp.body.id);
  answers.push(await enroll(exp.body.key));

  // Revoked through the API.
  const rev = await createKey(U.A, { name: 'Leaked' });
  assert.equal((await enroll(rev.body.key)).status, 201);
  const del = await jfetch('/api/enrollment-keys/' + rev.body.id, req('DELETE', U.A.jwt, undefined, { 'X-Workspace-Id': U.A.ws }));
  assert.equal(del.status, 200);
  const revAct = db.prepare("SELECT details FROM activity_log WHERE action = 'enrollment_key_revoked' ORDER BY id DESC").get();
  assert.match(revAct.details, /Leaked/);
  answers.push(await enroll(rev.body.key));
  const listed = (await jfetch('/api/enrollment-keys', req('GET', U.A.jwt, undefined, { 'X-Workspace-Id': U.A.ws }))).body.find((x) => x.id === rev.body.id);
  assert.equal(listed.state, 'revoked');

  // Wrong: well-formed but unknown, and junk.
  answers.push(await enroll('ste_' + crypto.randomBytes(32).toString('base64url')));
  answers.push(await enroll('not a key'));
  answers.push(await enroll(12345));

  // Orphaned: the creator is no longer an admin of the workspace (demoted to viewer).
  const orphan = await createKey(U.E, { name: 'E own' }, { 'X-Workspace-Id': U.E.ws });
  assert.equal(orphan.status, 201, JSON.stringify(orphan.body));
  db.prepare("UPDATE workspace_members SET role = 'workspace_viewer' WHERE workspace_id = ? AND user_id = ?").run(U.E.ws, U.E.userId);
  answers.push(await enroll(orphan.body.key));
  db.prepare("UPDATE workspace_members SET role = 'workspace_admin' WHERE workspace_id = ? AND user_id = ?").run(U.E.ws, U.E.userId);

  for (const a of answers) {
    assert.equal(a.status, 403);
    assert.deepEqual(a.body, expected);
  }
  const reasons = db.prepare("SELECT details FROM activity_log WHERE action = 'enrollment_refused'").all().map((r) => JSON.parse(r.details).reason);
  for (const r of ['used_up', 'expired', 'revoked', 'creator_lost_access']) assert.ok(reasons.includes(r), `refusal reason ${r} audited (${reasons})`);
});

test('workspace isolation: a key enrolls only into its own workspace, whatever the player sends; another workspace\'s key is 404 to revoke', async () => {
  const kB = await createKey(U.B, { name: 'B rollout' });
  const r = await jfetch('/api/enroll', req('POST', null, { enrollment_key: kB.body.key, workspace_id: U.A.ws },
    { 'X-Forwarded-For': freshNet(), 'X-Workspace-Id': U.A.ws, Authorization: 'Bearer ' + U.A.jwt }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(db.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(r.body.device_id).workspace_id, U.B.ws);
  assert.equal(db.prepare("SELECT workspace_id FROM activity_log WHERE action = 'device_enrolled' AND device_id = ?").get(r.body.device_id).workspace_id, U.B.ws);
  // A cannot see or revoke B's key: 404 exactly like an unknown id, with a session or a full token.
  const asA = await jfetch('/api/enrollment-keys/' + kB.body.id, req('DELETE', U.A.jwt, undefined, { 'X-Workspace-Id': U.A.ws }));
  assert.equal(asA.status, 404);
  const asTok = await jfetch('/api/enrollment-keys/' + kB.body.id, req('DELETE', mintToken(U.A, 'full')));
  assert.equal(asTok.status, 404);
  const unknown = await jfetch('/api/enrollment-keys/' + crypto.randomUUID(), req('DELETE', U.A.jwt, undefined, { 'X-Workspace-Id': U.A.ws }));
  assert.deepEqual(asA.body, unknown.body);
  assert.equal(db.prepare('SELECT revoked_at FROM enrollment_keys WHERE id = ?').get(kB.body.id).revoked_at, null);
  const listA = (await jfetch('/api/enrollment-keys', req('GET', U.A.jwt, undefined, { 'X-Workspace-Id': U.A.ws }))).body;
  assert.ok(!listA.some((x) => x.id === kB.body.id), 'B\'s key is not in A\'s list');
});

test('the plan\'s device limit is honoured, and a refusal does not spend a use', async () => {
  db.prepare("INSERT OR IGNORE INTO plans (id, name, display_name, max_devices) VALUES ('enroll_tiny', 'enroll_tiny', 'Tiny', 0)").run();
  db.prepare("UPDATE users SET plan_id = 'enroll_tiny' WHERE id = ?").run(U.T.userId);
  try { db.prepare("UPDATE organizations SET plan_id = 'enroll_tiny' WHERE owner_user_id = ?").run(U.T.userId); } catch { /* single-tenant schema */ }
  const k = await createKey(U.T, { name: 'Full plan', max_uses: 3 });
  assert.equal(k.status, 201, JSON.stringify(k.body));
  const r = await enroll(k.body.key);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.code, 'DEVICE_LIMIT');
  assert.equal(r.body.limit, undefined, 'no plan detail to a key holder');
  assert.equal(db.prepare('SELECT use_count FROM enrollment_keys WHERE id = ?').get(k.body.id).use_count, 0);
});

test('max uses cannot be overrun by concurrent enrollments', async () => {
  const k = await createKey(U.A, { name: 'Race', max_uses: 3 });
  const results = await Promise.all(Array.from({ length: 10 }, () => enroll(k.body.key)));
  assert.equal(results.filter((r) => r.status === 201).length, 3);
  assert.equal(results.filter((r) => r.status === 403).length, 7);
  assert.equal(db.prepare('SELECT use_count FROM enrollment_keys WHERE id = ?').get(k.body.id).use_count, 3);
});

test('rate limits: wrong keys pause a network (20 in 15 minutes), the per-network request limit holds, and other networks are unaffected', async () => {
  const net = freshNet();
  const good = await createKey(U.A, { name: 'Rate' });
  for (let i = 0; i < 20; i++) {
    const r = await enroll('ste_' + crypto.randomBytes(32).toString('base64url'), {}, net);
    assert.equal(r.status, 403, `attempt ${i}`);
  }
  const paused = await enroll(good.body.key, {}, net);
  assert.equal(paused.status, 429, 'even a good key waits on a paused network');
  assert.equal(paused.body.code, 'ENROLL_RATE_LIMITED');
  assert.ok(Number(paused.headers.get('retry-after')) > 0);
  assert.equal((await enroll(good.body.key)).status, 201, 'another network still enrolls');

  // 60 requests per minute per network, then 429 from the front limiter.
  const net2 = freshNet();
  let limited = null;
  for (let i = 0; i < 70 && !limited; i++) {
    const r = await jfetch('/api/enroll', req('POST', null, { enrollment_key: 'junk' }, { 'X-Forwarded-For': net2 }));
    if (r.status === 429) limited = i;
  }
  assert.ok(limited !== null && limited <= 60, `limited at ${limited}`);
});

test('no enrollment key ever reaches the server log', () => {
  const text = fs.readFileSync(LOG, 'utf8');
  assert.ok(ISSUED.length >= 8);
  for (const k of ISSUED) assert.ok(!text.includes(k), 'key found in the server log');
  for (const k of ISSUED) assert.ok(!text.includes(k.slice(12)), 'secret part of a key found in the server log');
  const acts = db.prepare('SELECT details FROM activity_log WHERE details IS NOT NULL').all().map((r) => r.details).join('\n');
  for (const k of ISSUED) assert.ok(!acts.includes(k.slice(12)), 'secret part of a key in the activity log');
});
