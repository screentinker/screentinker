'use strict';

/*
 * Account-security checks on the auth router (routes/auth.js) and the billing token gate
 * (middleware/apiToken.js), against the real schema and the real router, in process.
 *
 *  - Turning on TOTP asks for presence (the password, or a recent sign-in), like adding a passkey.
 *  - The re-auth code on TOTP disable and recovery-code regeneration counts toward the lockout.
 *  - Unlinking single sign-on (which sets a password) asks for a recent sign-in and ends the
 *    account's other sessions.
 *  - An unknown address at sign-in costs a bcrypt compare, like a real one.
 *  - A platform role change is written to activity_log, and a demoted owner's billing:read
 *    tokens stop working.
 */

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-authhard-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-auth-hardening';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const bcrypt = require('bcryptjs');
const otplib = require('otplib');

const { db } = require('../db/database');
const { generateToken } = require('../middleware/auth');
const { apiTokenAuth, requireBillingRead, hashToken } = require('../middleware/apiToken');
const totp = require('../lib/totp');
const loginLockout = require('../lib/login-lockout');
const totpLockout = require('../lib/totp-lockout');

const PHONE_LIMITS = otplib.createGuardrails({ MIN_SECRET_BYTES: 10 });
const codeFor = (secret) => otplib.generateSync({ secret, guardrails: PHONE_LIMITS });
const PASSWORD = 'correct horse battery';
const HASH = bcrypt.hashSync(PASSWORD, 10);
const now = () => Math.floor(Date.now() / 1000);

let server, BASE;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../routes/auth'));
  app.get('/probe/billing', apiTokenAuth, requireBillingRead, (req, res) => res.json({ ok: true }));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  BASE = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server && server.close(); });
beforeEach(() => {
  loginLockout._resetForTests && loginLockout._resetForTests();
  totpLockout._resetForTests && totpLockout._resetForTests();
});

async function call(method, p, token, body) {
  const res = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, body: json };
}

let seq = 0;
function user({ role = 'user', provider = 'local', password = true, totpSecret = null } = {}) {
  const id = `u${++seq}-${crypto.randomBytes(3).toString('hex')}`;
  db.prepare(`INSERT INTO users (id, email, name, password_hash, auth_provider, role, totp_secret_enc, totp_enabled)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, `${id}@t.test`, `Person ${seq}`, password ? HASH : null, provider, role,
      totpSecret ? totp.encryptSecret(totpSecret) : null, totpSecret ? 1 : 0);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}
function workspaceOf(u) {
  const org = `org-${u.id}`, ws = `ws-${u.id}`;
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, 'Org', u.id);
  db.prepare('INSERT INTO workspaces (id, organization_id, name, created_by) VALUES (?, ?, ?, ?)').run(ws, org, 'Default', u.id);
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(ws, u.id);
  return ws;
}
function billingToken(u) {
  const raw = 'st_' + crypto.randomBytes(24).toString('base64url');
  db.prepare("INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope) VALUES (?, ?, ?, 'bill', ?, ?, 'billing:read')")
    .run(crypto.randomUUID(), hashToken(raw), raw.slice(0, 11), u.id, workspaceOf(u));
  return raw;
}
const session = (u, { signedInAgo = 30 } = {}) => generateToken(u, null, { authTime: now() - signedInAgo });
const wrongCode = (secret) => (codeFor(secret) === '000000' ? '111111' : '000000');

// ── auth-2: TOTP enrolment needs presence ─────────────────────────────────────────────────────

test('TOTP setup refuses a session alone, and accepts it with the password', async () => {
  const u = user();
  const tok = session(u, { signedInAgo: 3 * 86400 });
  const bare = await call('POST', '/api/auth/totp/setup', tok, {});
  assert.equal(bare.status, 403, JSON.stringify(bare.body));
  assert.equal(bare.body.code, 'reauth_failed');
  assert.equal(db.prepare('SELECT totp_secret_enc FROM users WHERE id = ?').get(u.id).totp_secret_enc, null, 'no pending secret was minted');
  // and therefore nothing to enable
  assert.equal((await call('POST', '/api/auth/totp/enable', tok, { code: '123456' })).status, 400);

  const wrong = await call('POST', '/api/auth/totp/setup', tok, { password: 'not it' });
  assert.equal(wrong.status, 403);

  const ok = await call('POST', '/api/auth/totp/setup', tok, { password: PASSWORD });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const en = await call('POST', '/api/auth/totp/enable', tok, { code: codeFor(ok.body.secret) });
  assert.equal(en.status, 200, JSON.stringify(en.body));
  assert.equal(en.body.recovery_codes.length, 10);
});

test('TOTP setup: wrong passwords count toward the sign-in lockout', async () => {
  const u = user();
  const tok = session(u);
  let last;
  for (let i = 0; i < 12 && (!last || last.status !== 429); i++) last = await call('POST', '/api/auth/totp/setup', tok, { password: 'nope' + i });
  assert.equal(last.status, 429);
});

// A directory (LDAP) account has no password here: a fresh sign-in is its proof (ldap-totp.test.js).

// ── auth-3: lockout on disable / regenerate ───────────────────────────────────────────────────

test('TOTP disable locks out after repeated wrong codes, even before a right one', async () => {
  const secret = totp.generateSecret();
  const u = user({ totpSecret: secret });
  const tok = session(u);
  let last;
  for (let i = 0; i < 12 && (!last || last.status !== 429); i++) last = await call('POST', '/api/auth/totp/disable', tok, { code: wrongCode(secret) });
  assert.equal(last.status, 429, 'locked out');
  const right = await call('POST', '/api/auth/totp/disable', tok, { code: codeFor(secret) });
  assert.equal(right.status, 429, 'the right code is refused while locked');
  assert.equal(db.prepare('SELECT totp_enabled FROM users WHERE id = ?').get(u.id).totp_enabled, 1);
});

test('recovery-code regeneration locks out after repeated wrong codes', async () => {
  const secret = totp.generateSecret();
  const u = user({ totpSecret: secret });
  const tok = session(u);
  let last;
  for (let i = 0; i < 12 && (!last || last.status !== 429); i++) last = await call('POST', '/api/auth/totp/recovery-codes/regenerate', tok, { code: wrongCode(secret) });
  assert.equal(last.status, 429);
});

test('TOTP disable still works with the right code', async () => {
  const secret = totp.generateSecret();
  const u = user({ totpSecret: secret });
  const r = await call('POST', '/api/auth/totp/disable', session(u), { code: codeFor(secret) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
});

// ── auth-4: SSO unlink ────────────────────────────────────────────────────────────────────────

test('SSO unlink with an old sign-in is refused and sets no password', async () => {
  const u = user({ provider: 'google', password: false });
  const r = await call('POST', '/api/auth/oidc/unlink', session(u, { signedInAgo: 3 * 86400 }), { password: 'attacker-chosen-1' });
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.code, 'reauth_recent_sign_in_required');
  const row = db.prepare('SELECT auth_provider, password_hash FROM users WHERE id = ?').get(u.id);
  assert.equal(row.auth_provider, 'google');
  assert.equal(row.password_hash, null);
});

test('SSO unlink after a recent sign-in works, ends other sessions, keeps this one', async () => {
  const u = user({ provider: 'google', password: false });
  const other = session(u, { signedInAgo: 120 });
  const tok = session(u);
  const r = await call('POST', '/api/auth/oidc/unlink', tok, { password: 'their-new-password' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.auth_provider, 'local');
  assert.ok(r.body.token, 'a fresh token for this session');
  assert.equal((await call('GET', '/api/auth/totp/status', other)).status, 401, 'other sessions ended');
  assert.equal((await call('GET', '/api/auth/totp/status', r.body.token)).status, 200);
});

// ── auth-5: login timing ──────────────────────────────────────────────────────────────────────

test('login with an unknown address takes about as long as a wrong password', async () => {
  const u = user();
  const time = async (email) => { const t0 = process.hrtime.bigint(); await call('POST', '/api/auth/login', null, { email, password: 'wrong-password' }); return Number(process.hrtime.bigint() - t0) / 1e6; };
  await time('warmup-' + crypto.randomBytes(3).toString('hex') + '@nowhere.test'); // first use mints the dummy hash
  const known = [], unknown = [];
  for (let i = 0; i < 3; i++) {
    known.push(await time(u.email));
    unknown.push(await time('nobody-' + crypto.randomBytes(3).toString('hex') + '@nowhere.test'));
    loginLockout._resetForTests && loginLockout._resetForTests();
  }
  const med = (a) => a.sort((x, y) => x - y)[1];
  assert.ok(med(unknown) > med(known) * 0.4, `unknown ${med(unknown).toFixed(1)}ms vs known ${med(known).toFixed(1)}ms`);
});

// ── integrity-4 + access-5: platform role change ──────────────────────────────────────────────

test('a platform role change is in activity_log and ends the demoted owner\'s billing:read tokens', async () => {
  const boss = user({ role: 'platform_admin' });
  const target = user({ role: 'platform_admin' });
  const raw = billingToken(target);
  assert.equal((await call('GET', '/probe/billing', raw)).status, 200, 'works while the owner is a platform admin');

  const r = await call('PUT', `/api/auth/users/${target.id}/role`, session(boss), { role: 'user' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const log = db.prepare("SELECT user_id, details FROM activity_log WHERE action = 'platform_role_changed' ORDER BY rowid DESC LIMIT 1").get();
  assert.ok(log, 'audit row written');
  assert.equal(log.user_id, boss.id);
  assert.match(log.details, /from platform_admin to user/);
  assert.notEqual((await call('GET', '/probe/billing', raw)).status, 200, 'token no longer reads billing');
  assert.ok(db.prepare('SELECT revoked_at FROM api_tokens WHERE token_hash = ?').get(hashToken(raw)).revoked_at, 'and it is revoked');
});

test('a billing:read token whose owner lost the role some other way is refused at use', async () => {
  const owner = user({ role: 'platform_admin' });
  const raw = billingToken(owner);
  db.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(owner.id);
  assert.equal((await call('GET', '/probe/billing', raw)).status, 403);
});
