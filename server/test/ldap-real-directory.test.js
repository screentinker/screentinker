'use strict';

/*
 * #993: sign in against a REAL LDAP directory, end to end.
 *
 * Skipped unless a directory is configured, so CI stays green without one. To run it locally:
 *
 *   eval "$(test/helpers/ldap-directory.sh up)"     # a throwaway OpenLDAP in Docker (127.0.0.1 only)
 *   node --test test/ldap-real-directory.test.js
 *   test/helpers/ldap-directory.sh down
 *
 * The helper documents the fixture (pat is in the admission group, sam is not).
 *
 * What has to hold, with a real bind and a real certificate check:
 *   - Test connection binds as the service account over LDAPS with the pinned CA, and finds the
 *     sample user and their group membership
 *   - the right password signs pat in through the same claim cookie as OIDC/SAML; the account is
 *     created on the provider with the directory's stable id, with the directory's name, as a member
 *     of the organization
 *   - a person outside the admission group, an unknown address and a filter injection all answer the
 *     identical 401
 *   - StartTLS on 389 works; a CA that did not issue the certificate is refused
 *   - after max_attempts failures the account is locked: even the right password is refused, with
 *     the same 401 (the sliding window itself is proved in test/ldap-auth.test.js)
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort } = require('./helpers/free-port');

const URL_LDAPS = process.env.LDAP_TEST_URL;
const SKIP = !URL_LDAPS || !process.env.LDAP_TEST_CA_FILE || !process.env.LDAP_TEST_BIND_PASSWORD
  ? 'no LDAP directory configured (see test/helpers/ldap-directory.sh)' : false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAT = { email: 'pat@acme.test', password: 'Pat-Directory-Pw-77' };
const SAM = { email: 'sam@acme.test', password: 'Sam-Directory-Pw-77' };
const INVALID = { error: 'Invalid email or password', code: 'invalid_credentials' };
let proc, BASE, DATA_DIR, LOG, ADMIN, ORG, PROVIDER;

const dbh = () => new (require('better-sqlite3'))(path.join(DATA_DIR, 'db', 'remote_display.db'));
const q1 = (sql, ...a) => { const r = dbh(); try { return r.prepare(sql).get(...a); } finally { r.close(); } };
const run = (sql, ...a) => { const r = dbh(); try { return r.prepare(sql).run(...a); } finally { r.close(); } };

async function api(p, opts = {}) {
  const r = await fetch(BASE + p, { redirect: 'manual', ...opts });
  const text = await r.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body, text, headers: r.headers };
}
const auth = (body, method = 'POST') => ({
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN.token}` },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const login = (who) => api('/api/auth/ldap/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(who) });

before(async () => {
  if (SKIP) return;
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ldap-real-'));
  LOG = path.join(DATA_DIR, 'server.log');
  const logFd = fs.openSync(LOG, 'a');
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', APP_URL: BASE, OUTBOUND_ALLOW_HOSTS: 'localhost,127.0.0.1,::1' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot: ' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  const reg = await api('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@example.test', password: 'Passw0rd123', name: 'Owner' }) });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  ADMIN = { token: reg.body.token, id: reg.body.user.id, ws: reg.body.current_workspace_id };
  run('UPDATE users SET email_verified = 1 WHERE id = ?', ADMIN.id);
  ORG = q1('SELECT organization_id FROM workspaces WHERE id = ?', ADMIN.ws).organization_id;
});

after(() => {
  if (proc) proc.kill('SIGKILL');
  if (DATA_DIR) try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

test('an LDAPS provider with a pinned CA passes Test connection', { skip: SKIP }, async () => {
  const r = await api(`/api/organizations/${ORG}/sso`, auth({
    kind: 'ldap', name: 'Acme LDAP', email_domains: 'acme.test',
    url: URL_LDAPS, ca_cert: fs.readFileSync(process.env.LDAP_TEST_CA_FILE, 'utf8'),
    bind_dn: 'cn=admin,dc=acme,dc=test', bind_password: process.env.LDAP_TEST_BIND_PASSWORD,
    search_base: 'ou=people,dc=acme,dc=test', search_filter: '(mail={{email}})',
    group_dn: 'cn=signage,ou=groups,dc=acme,dc=test', max_attempts: 3, window_minutes: 30,
  }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  PROVIDER = r.body;
  run('UPDATE org_sso_domains SET verified_at = ? WHERE provider_id = ?', Math.floor(Date.now() / 1000), PROVIDER.id);

  const t = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}/test`, auth({ sample_email: PAT.email }));
  assert.equal(t.status, 200);
  assert.equal(t.body.ok, true, JSON.stringify(t.body));
  const byName = Object.fromEntries(t.body.checks.map((c) => [c.name, c]));
  assert.equal(byName.ldap_connect.code, 'ldaps_ok');
  assert.equal(byName.ldap_sample_user.value, 'uid=pat,ou=people,dc=acme,dc=test');
  assert.equal(byName.ldap_group.code, 'member');
  const sam = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}/test`, auth({ sample_email: SAM.email }));
  assert.equal(sam.body.checks.find((c) => c.name === 'ldap_group').code, 'not_member');
});

test('the right directory password signs pat in and joins the organization', { skip: SKIP }, async () => {
  const r = await login(PAT);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true, claim: true });
  const claim = /st_sso_claim=([^;]+)/.exec(r.headers.get('set-cookie') || '');
  assert.ok(claim, 'the one-shot claim cookie, as after an OIDC or SAML redirect');
  const c = await api('/api/auth/sso/claim', { method: 'POST', headers: { Cookie: `st_sso_claim=${claim[1]}` } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.user.email, PAT.email);
  const u = q1('SELECT id, name, auth_provider, provider_id, password_hash FROM users WHERE email = ?', PAT.email);
  assert.equal(u.auth_provider, PROVIDER.slug);
  assert.match(u.provider_id, /^uuid:[0-9a-f-]{36}$/, 'keyed on entryUUID, not the address');
  assert.equal(u.name, 'Pat Example');
  assert.equal(u.password_hash, null, 'no password is stored here');
  assert.ok(q1('SELECT 1 AS x FROM organization_members WHERE organization_id = ? AND user_id = ?', ORG, u.id));
  assert.ok(q1("SELECT 1 AS x FROM activity_log WHERE action = 'auth:login_success' AND user_id = ?", u.id), 'audited');
});

test('outside the group, unknown, and an injected filter all answer the same 401', { skip: SKIP }, async () => {
  const sam = await login(SAM);
  assert.equal(sam.status, 401);
  assert.deepEqual(sam.body, INVALID);
  const nobody = await login({ email: 'nobody@acme.test', password: 'whatever' });
  assert.equal(nobody.status, 401);
  assert.deepEqual(nobody.body, INVALID);
  // Unescaped, this filter would be (mail=pat)(mail=*@acme.test): a wildcard that matches pat.
  const inj = await login({ email: 'pat)(mail=*@acme.test', password: PAT.password });
  assert.equal(inj.status, 401);
  assert.deepEqual(inj.body, INVALID);
  const fails = q1("SELECT GROUP_CONCAT(details, '\n') AS d FROM activity_log WHERE action = 'auth:login_failed'").d;
  assert.match(fails, /not_in_group/);
  assert.match(fails, /not_found/);
});

test('StartTLS on 389 works, and a CA that did not sign the certificate is refused', { skip: SKIP || (!process.env.LDAP_TEST_STARTTLS_URL && 'no StartTLS URL') }, async () => {
  const u = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}`, auth({ url: process.env.LDAP_TEST_STARTTLS_URL, starttls: true, bind_password: process.env.LDAP_TEST_BIND_PASSWORD }, 'PUT'));
  assert.equal(u.status, 200, JSON.stringify(u.body));
  const t = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}/test`, auth({}));
  assert.equal(t.body.ok, true, JSON.stringify(t.body));
  assert.equal(t.body.checks[0].code, 'starttls_ok');
  const r = await login(PAT);
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ldap-otherca-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', path.join(dir, 'k'), '-out', path.join(dir, 'c'), '-subj', '/CN=other'], { stdio: 'ignore' });
  await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}`, auth({ ca_cert: fs.readFileSync(path.join(dir, 'c'), 'utf8'), bind_password: process.env.LDAP_TEST_BIND_PASSWORD }, 'PUT'));
  fs.rmSync(dir, { recursive: true, force: true });
  const bad = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}/test`, auth({}));
  assert.equal(bad.body.ok, false);
  assert.equal(bad.body.checks[0].code, 'tls_failed');
  // Put the real CA and LDAPS back for the lockout test.
  const back = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}`, auth({ url: URL_LDAPS, starttls: false, ca_cert: fs.readFileSync(process.env.LDAP_TEST_CA_FILE, 'utf8'), bind_password: process.env.LDAP_TEST_BIND_PASSWORD }, 'PUT'));
  assert.equal(back.status, 200, JSON.stringify(back.body));
});

test('after max_attempts failures even the right password is refused, identically', { skip: SKIP }, async () => {
  for (let i = 0; i < 3; i++) {
    const r = await login({ email: PAT.email, password: `wrong-${i}` });
    assert.equal(r.status, 401);
    assert.deepEqual(r.body, INVALID);
  }
  const locked = await login(PAT);
  assert.equal(locked.status, 401, 'locked: the directory is not asked again');
  assert.deepEqual(locked.body, INVALID, 'and the answer is the same as a wrong password');
  assert.ok(q1("SELECT 1 AS x FROM activity_log WHERE action = 'auth:login_locked'"), 'the lock is audited');
  const log = fs.readFileSync(LOG, 'utf8');
  assert.ok(!log.includes(process.env.LDAP_TEST_BIND_PASSWORD) && !log.includes(PAT.password), 'no password in the server log');
});
