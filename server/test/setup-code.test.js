'use strict';

/*
 * The one-time setup code (lib/setup-code.js). The first account on a fresh self-hosted server
 * becomes its platform admin, so it must give the code printed in the server log (or preset with
 * ST_SETUP_CODE). Hosted servers and servers that already have users are unchanged.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const PW = 'Passw0rd123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];

async function boot(name, env) {
  const port = await freePort();
  const DATA_DIR = path.join(os.tmpdir(), `st-setupcode-${name}-` + crypto.randomBytes(4).toString('hex'));
  const LOG = DATA_DIR + '.log';
  const base = { ...process.env };
  delete base.ST_SETUP_CODE; delete base.SELF_HOSTED; delete base.HOSTED_INSTANCE;
  const logFd = fs.openSync(LOG, 'w');   // one descriptor: two would write over each other
  const proc = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'),
    env: { ...base, DATA_DIR, PORT: String(port), ST_SKIP_DEP_PREFLIGHT: '1', ...env }, stdio: ['ignore', logFd, logFd] });
  procs.push(proc);
  const BASE = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/api/status')).ok) break; } catch { /* */ } await sleep(250); }
  await sleep(300); // the listen callback prints the code just after the port opens
  const call = async (method, p, body, headers = {}) => {
    const res = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await res.json(); } catch { /* */ }
    return { status: res.status, body: json, headers: res.headers };
  };
  const db = () => new Database(path.join(DATA_DIR, 'db', 'remote_display.db'), { readonly: true });
  return { BASE, call, LOG, db, log: () => fs.readFileSync(LOG, 'utf8') };
}
after(() => { for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* */ } } });

const ip = () => ({ 'X-Forwarded-For': `10.${crypto.randomInt(256)}.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}` });
const reg = (s, extra = {}) => s.call('POST', '/api/auth/register', { email: `a${crypto.randomBytes(4).toString('hex')}@x.test`, password: PW, ...extra }, ip());

let preset, random, hosted;
const PRESET = 'BOOT-STRAP-CODE-42';
before(async () => {
  [preset, random, hosted] = await Promise.all([
    boot('preset', { SELF_HOSTED: 'true', NODE_ENV: 'test', ST_SETUP_CODE: PRESET, VIEW_TRUSTED_PROXIES: 'loopback' }),
    boot('random', { SELF_HOSTED: 'true', NODE_ENV: 'production' }),
    boot('hosted', { NODE_ENV: 'test', ST_SETUP_CODE: PRESET }),
  ]);
});

test('the first account without the code, or with a wrong one, is refused', async () => {
  const cfg = await preset.call('GET', '/api/auth/config');
  assert.equal(cfg.body.needsSetup, true);
  assert.equal(cfg.body.setup_code_required, true);
  const none = await reg(preset);
  assert.equal(none.status, 403, JSON.stringify(none.body));
  assert.equal(none.body.code, 'setup_code_required');
  const wrong = await reg(preset, { setup_code: 'AAAA-BBBB-CCCC' });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.body.code, 'setup_code_invalid');
  const d = preset.db();
  try { assert.equal(d.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0); } finally { d.close(); }
});

test('single sign-on setup: the code is checked first and a signed cookie carries it', async () => {
  const bad = await preset.call('POST', '/api/auth/setup/verify', { setup_code: 'nope' }, ip());
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('set-cookie'), null);
  const ok = await preset.call('POST', '/api/auth/setup/verify', { setup_code: PRESET.toLowerCase() }, ip());
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.match(ok.headers.get('set-cookie') || '', /st_setup_proof=[^;]+;.*HttpOnly/i);
  // The account creation at the end of an SSO sign-in refuses a first account without that proof.
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'auth.js'), 'utf8');
  const upsert = src.slice(src.indexOf('function upsertFederatedUser('), src.indexOf('function upsertFederatedUser(') + 1500);
  assert.match(upsert, /isFirst && req && setupCode\.checkProof\(readCookie\(req, setupCode\.PROOF_COOKIE\)\)\) return \{ error: 'setup_code_required' \}/);
  assert.match(upsert, /if \(isFirst\) setupCode\.consume\(\)/);
});

test('the preset code (any case, any separators) creates the platform admin, and is then gone', async () => {
  const ok = await reg(preset, { setup_code: PRESET.toLowerCase().replace(/-/g, ' ') });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.user.role, 'platform_admin');
  const d = preset.db();
  try { assert.equal(d.prepare("SELECT 1 FROM app_settings WHERE key = 'setup_code_hash'").get(), undefined, 'code deleted'); } finally { d.close(); }
  const cfg = await preset.call('GET', '/api/auth/config');
  assert.equal(cfg.body.needsSetup, false);
  assert.equal(cfg.body.setup_code_required, false);
  const second = await reg(preset);
  assert.equal(second.status, 201, 'later accounts need no code');
  assert.equal(second.body.user.role, 'user');
  assert.ok(!preset.log().includes(PRESET), 'the preset code is never logged');
});

test('without a preset, a random code is printed and only its hash is stored', async () => {
  const m = random.log().match(/FIRST-RUN SETUP CODE:\s+([A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4})/);
  assert.ok(m, 'code printed:\n' + random.log().slice(-1500));
  assert.doesNotMatch(m[1], /[ILO01]/, 'no look-alike characters');
  const d = random.db();
  try {
    const row = d.prepare("SELECT value FROM app_settings WHERE key = 'setup_code_hash'").get();
    assert.ok(row && /^[0-9a-f]{64}$/.test(row.value), 'a hash is stored');
    assert.ok(!row.value.includes(m[1]));
  } finally { d.close(); }
  assert.equal((await reg(random)).status, 403);
  const ok = await reg(random, { setup_code: m[1] });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.user.role, 'platform_admin');
});

test('wrong codes lock out the address that sent them, not the owner, and the log says so', async () => {
  const s = await boot('lock', { SELF_HOSTED: 'true', NODE_ENV: 'test', ST_SETUP_CODE: PRESET, VIEW_TRUSTED_PROXIES: 'loopback' });
  const stranger = { 'X-Forwarded-For': '10.66.66.66' };
  const wrong = (i) => (i % 2
    ? s.call('POST', '/api/auth/setup/verify', { setup_code: 'WRONG-' + i }, stranger)
    : s.call('POST', '/api/auth/register', { email: `w${i}@x.test`, password: PW, setup_code: 'WRONG-' + i }, stranger));
  let last;
  for (let i = 0; i < 10; i++) last = await wrong(i);
  assert.equal(last.status, 403, 'the tenth wrong code is still a plain refusal: ' + JSON.stringify(last.body));
  // (The 429 that address now gets is pinned in setup-code-lockout.test.js: over HTTP the per-route
  // rate limits answer 429 first.)
  await sleep(100);
  const log = s.log();
  assert.match(log, /\[setup\] wrong setup code from 10\.66\.66\.66 \(1 of 10/, 'each wrong code is logged with its address');
  assert.match(log, /\[setup\] LOCKED: 10 wrong setup codes from 10\.66\.66\.66/, 'and so is the lock');
  assert.ok(!log.includes('WRONG-') && !log.includes(PRESET), 'never the code itself');
  const owner = await reg(s, { setup_code: PRESET });
  assert.equal(owner.status, 201, 'the owner, from another address, still sets up: ' + JSON.stringify(owner.body));
});

test('many addresses together still hit a ceiling for the whole server', async () => {
  const s = await boot('ceiling', { SELF_HOSTED: 'true', NODE_ENV: 'test', ST_SETUP_CODE: PRESET, VIEW_TRUSTED_PROXIES: 'loopback' });
  let last;
  for (let i = 0; i < 200 && (!last || last.status !== 429); i++) last = await reg(s, { setup_code: 'WRONG-' + i });
  assert.notEqual(last.status, 429, 'not before 200 wrong codes');
  await sleep(100);
  assert.match(s.log(), /LOCKED for every address that sent a wrong code/);
  // A fresh address gets one try: wrong is recorded, and then that address waits as well.
  const probe = { 'X-Forwarded-For': '10.200.0.1' };
  const once = await s.call('POST', '/api/auth/setup/verify', { setup_code: 'WRONG-X' }, probe);
  assert.equal(once.status, 403, JSON.stringify(once.body));
  const twice = await s.call('POST', '/api/auth/setup/verify', { setup_code: PRESET }, probe);
  assert.equal(twice.status, 429, 'an address that guessed waits: ' + JSON.stringify(twice.body));
  // regression-p3-5: the owner, from an address that sent no wrong code, still sets up.
  const owner = await reg(s, { setup_code: PRESET });
  assert.equal(owner.status, 201, 'the ceiling does not lock out an address with no failures: ' + JSON.stringify(owner.body));
});

test('regression-p3-5: without a trusted proxy, a rotating X-Forwarded-For cannot dodge the per-address lock or trip the ceiling', async () => {
  const s = await boot('spoof', { SELF_HOSTED: 'true', NODE_ENV: 'test', ST_SETUP_CODE: PRESET });
  let last;
  for (let i = 0; i < 205; i++) {
    last = await s.call('POST', '/api/auth/setup/verify', { setup_code: 'WRONG-' + i }, { 'X-Forwarded-For': `10.0.${i >> 8}.${(i & 255) + 1}` });
    if (last.status === 429) break;
  }
  assert.equal(last.status, 429, 'the one real address is locked after its tenth wrong code');
  await sleep(100);
  const log = s.log();
  assert.match(log, /LOCKED: 10 wrong setup codes from (::ffff:)?127\.0\.0\.1/);
  assert.doesNotMatch(log, /from 10\.0\./, 'the invented addresses are never believed');
  assert.doesNotMatch(log, /LOCKED for every address/);
  // The owner on another address (127.0.0.2 is loopback too) sets up with the right code.
  const owner = await new Promise((resolve, reject) => {
    const u = new URL(s.BASE + '/api/auth/register');
    const body = JSON.stringify({ email: 'owner@x.test', password: PW, setup_code: PRESET });
    const r = http.request({ host: '127.0.0.1', port: u.port, path: u.pathname, method: 'POST', localAddress: '127.0.0.2',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, body: t }));
    });
    r.on('error', reject); r.end(body);
  });
  assert.equal(owner.status, 201, owner.body);
});

test('an unrecognised SELF_HOSTED is warned about at boot; 1 / True / yes / on mean self-hosted', async () => {
  const { warnModeFlags } = require('../lib/setup-code');
  const out = [];
  assert.equal(warnModeFlags({ env: { SELF_HOSTED: 'ture' }, log: (l) => out.push(l) }).length, 2);
  assert.match(out[0], /SELF_HOSTED="ture" is not understood/);
  assert.match(out[1], /NOT in self-hosted mode/);
  // regression-p3-9: neither flag set at all is hosted mode by accident far more often than on
  // purpose, so it is said loudly; the hosted cloud sets HOSTED_INSTANCE=true and stays quiet.
  const unset = [];
  assert.equal(warnModeFlags({ env: {}, log: (l) => unset.push(l) }).length, 2);
  assert.match(unset[0], /neither SELF_HOSTED nor HOSTED_INSTANCE is set, so this server runs in HOSTED mode/);
  assert.match(unset[1], /NOT in self-hosted mode: the first account needs no setup code and becomes the platform administrator/);
  assert.deepEqual(warnModeFlags({ env: { HOSTED_INSTANCE: 'true' }, log: () => {} }), [], 'hosted cloud');
  assert.deepEqual(warnModeFlags({ env: { HOSTED_INSTANCE: 'false' }, log: () => {} }), [], 'explicitly not hosted, SELF_HOSTED unset');
  for (const v of ['1', 'True', 'YES', 'on', ' true ', 'false', '0', '']) {
    assert.deepEqual(warnModeFlags({ env: { SELF_HOSTED: v }, log: () => {} }), [], v);
  }
  const s = await boot('flag-1', { SELF_HOSTED: '1', NODE_ENV: 'production' });
  const cfg = await s.call('GET', '/api/auth/config');
  assert.equal(cfg.body.setup_code_required, true, 'SELF_HOSTED=1 is self-hosted: the setup code is asked for');
  assert.match(s.log(), /FIRST-RUN SETUP CODE/);
  const bad = await boot('flag-bad', { SELF_HOSTED: 'ture', NODE_ENV: 'production' });
  assert.match(bad.log(), /SELF_HOSTED="ture" is not understood/);
});

test('a hosted server is unchanged: no code, even with ST_SETUP_CODE set', async () => {
  const cfg = await hosted.call('GET', '/api/auth/config');
  assert.equal(cfg.body.setup_code_required, false);
  const r = await reg(hosted);
  assert.ok(r.status === 201, JSON.stringify(r.body));
  // Neither flag set (this boot sets none): the boot log says so loudly.
  assert.match(hosted.log(), /neither SELF_HOSTED nor HOSTED_INSTANCE is set/);
  assert.match(hosted.log(), /first account needs no setup code and becomes the platform administrator/);
});
