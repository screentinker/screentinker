'use strict';

/*
 * #993: Active Directory / LDAP org providers over HTTP, against a real server and a fake directory
 * that refuses StartTLS (so no real directory is needed; test/ldap-real-directory.test.js signs in
 * against a real one when it is available).
 *
 *   - TLS is required at configuration: ldap:// without StartTLS is refused
 *   - the bind password is stored encrypted and NEVER leaves the server: not in any API response
 *     (create, list, update, test), not in the activity log, not in the server log, not in an org
 *     export (blocklisted and secret-named), and a blank on update keeps it
 *   - the login page learns `ldap: true` for the domain, and /sso/start does not redirect
 *   - an empty password is refused before the directory is contacted
 *   - an unreachable or non-TLS directory is "unavailable", never "wrong password"
 *   - an address without a directory provider answers exactly like a wrong password
 *   - the OIDC start refuses an LDAP slug
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SECRET = 'S3rvice-Bind-Pw!only-here';
const USER_PW = 'Pat-Directory-Pw-77';
let proc, BASE, DATA_DIR, LOG, ADMIN, ORG, PROVIDER, FAKE;

const dbh = () => new (require('better-sqlite3'))(path.join(DATA_DIR, 'db', 'remote_display.db'));
const q1 = (sql, ...a) => { const r = dbh(); try { return r.prepare(sql).get(...a); } finally { r.close(); } };
const qa = (sql, ...a) => { const r = dbh(); try { return r.prepare(sql).all(...a); } finally { r.close(); } };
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
const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** A directory that accepts connections and refuses StartTLS, recording everything it is sent. */
function fakeDirectory() {
  const seen = { connections: 0, bytes: [] };
  const srv = net.createServer((sock) => {
    seen.connections += 1;
    sock.on('data', (d) => {
      seen.bytes.push(d);
      if (d[0] === 0x30 && d.includes(0x77)) sock.write(Buffer.from([0x30, 0x0c, 0x02, 0x01, d[4], 0x78, 0x07, 0x0a, 0x01, 0x02, 0x04, 0x00, 0x04, 0x00]));
    });
    sock.on('error', () => {});
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port, seen })));
}

before(async () => {
  FAKE = await fakeDirectory();
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ldap-sso-'));
  LOG = path.join(DATA_DIR, 'server.log');
  const logFd = fs.openSync(LOG, 'a');
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', APP_URL: BASE, OUTBOUND_ALLOW_HOSTS: '127.0.0.1' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot: ' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  const reg = await api('/api/auth/register', json({ email: 'owner@example.test', password: 'Passw0rd123', name: 'Owner' }));
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  ADMIN = { token: reg.body.token, id: reg.body.user.id, ws: reg.body.current_workspace_id };
  run('UPDATE users SET email_verified = 1 WHERE id = ?', ADMIN.id);
  ORG = q1('SELECT organization_id FROM workspaces WHERE id = ?', ADMIN.ws).organization_id;
});

after(() => {
  if (proc) proc.kill('SIGKILL');
  if (FAKE) FAKE.srv.close();
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

const ldapBody = (extra = {}) => ({
  kind: 'ldap', name: 'Acme AD', email_domains: 'acme.test',
  url: `ldap://127.0.0.1:${FAKE.port}`, starttls: true,
  bind_dn: 'CN=svc,OU=Service,DC=acme,DC=test', bind_password: SECRET,
  search_base: 'OU=Staff,DC=acme,DC=test', search_filter: '(userPrincipalName={{email}})',
  ...extra,
});

test('TLS is required: plain ldap:// without StartTLS is refused, and so is a missing bind password', async () => {
  const plain = await api(`/api/organizations/${ORG}/sso`, auth(ldapBody({ starttls: false })));
  assert.equal(plain.status, 400);
  assert.match(plain.body.error, /clear text/);
  const noPw = await api(`/api/organizations/${ORG}/sso`, auth(ldapBody({ bind_password: '' })));
  assert.equal(noPw.status, 400);
  assert.match(noPw.body.error, /bind password/i);
  assert.equal(q1("SELECT COUNT(*) AS n FROM org_sso_providers WHERE kind = 'ldap'").n, 0);
});

test('an LDAP provider is created; the bind password is stored encrypted and not returned', async () => {
  const r = await api(`/api/organizations/${ORG}/sso`, auth(ldapBody()));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  PROVIDER = r.body;
  assert.equal(PROVIDER.kind, 'ldap');
  assert.equal(PROVIDER.url, `ldap://127.0.0.1:${FAKE.port}`);
  assert.equal(PROVIDER.starttls, true);
  assert.equal(PROVIDER.has_bind_password, true);
  assert.equal(PROVIDER.search_filter, '(userPrincipalName={{email}})');
  assert.ok(!r.text.includes(SECRET), 'the create answer does not echo the password');
  assert.ok(!('bind_password' in PROVIDER) && !('ldap_bind_password_enc' in PROVIDER));

  const row = q1('SELECT * FROM org_sso_providers WHERE id = ?', PROVIDER.id);
  assert.ok(row.ldap_bind_password_enc, 'stored');
  assert.ok(!row.ldap_bind_password_enc.includes(SECRET), 'not in plain text');
  assert.ok(!String(row.ldap_config).includes(SECRET), 'not in the settings JSON');
  assert.equal(row.client_secret_enc, null);

  const list = await api(`/api/organizations/${ORG}/sso`, auth(undefined, 'GET'));
  assert.equal(list.status, 200);
  assert.ok(!list.text.includes(SECRET));
  assert.ok(!list.text.includes(row.ldap_bind_password_enc), 'nor the ciphertext');
});

test('an update without a bind password keeps the stored one; a new one replaces it', async () => {
  const before = q1('SELECT ldap_bind_password_enc AS e FROM org_sso_providers WHERE id = ?', PROVIDER.id).e;
  const r = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}`, auth({ name: 'Acme Directory', group_dn: 'CN=Signage,OU=Groups,DC=acme,DC=test', bind_password: '' }, 'PUT'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.group_dn, 'CN=Signage,OU=Groups,DC=acme,DC=test');
  assert.equal(q1('SELECT ldap_bind_password_enc AS e FROM org_sso_providers WHERE id = ?', PROVIDER.id).e, before, 'kept');
  const plain = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}`, auth({ starttls: false }, 'PUT'));
  assert.equal(plain.status, 400, 'turning StartTLS off on an ldap:// URL is refused');

  const r2 = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}`, auth({ bind_password: `${SECRET}-2` }, 'PUT'));
  assert.equal(r2.status, 200);
  assert.ok(!r2.text.includes(SECRET));
  assert.notEqual(q1('SELECT ldap_bind_password_enc AS e FROM org_sso_providers WHERE id = ?', PROVIDER.id).e, before, 'replaced');
  // Back to the first password, and the change log names fields, never values.
  await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}`, auth({ bind_password: SECRET }, 'PUT'));
  const upd = qa("SELECT details FROM activity_log WHERE action = 'org_sso_updated'").map((x) => x.details).join('\n');
  assert.match(upd, /changed=.*bind_password/);
  assert.match(upd, /changed=group_dn/);
});

test('the login page is told the domain uses a directory, and /sso/start does not redirect', async () => {
  const pre = await api('/api/auth/sso/discover?email=pat%40acme.test');
  assert.deepEqual(pre.body, { sso: false, required: false }, 'nothing until the domain is verified');
  run('UPDATE org_sso_domains SET verified_at = ? WHERE provider_id = ?', Math.floor(Date.now() / 1000), PROVIDER.id);
  const d = await api('/api/auth/sso/discover?email=pat%40acme.test');
  assert.deepEqual(d.body, { sso: true, required: false, ldap: true });
  const s = await api('/api/auth/sso/start', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ email: 'pat@acme.test' }) });
  assert.equal(s.status, 200);
  assert.deepEqual(s.body, { ldap: true });
  const o = await api(`/api/auth/oidc/${PROVIDER.slug}/start`);
  assert.equal(o.status, 302);
  assert.match(o.headers.get('location'), /sso_error=unknown_provider/);
});

test('an empty password is refused before the directory is contacted', async () => {
  const before = FAKE.seen.connections;
  const r = await api('/api/auth/ldap/login', json({ email: 'pat@acme.test', password: '' }));
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'missing_credentials');
  await sleep(200);
  assert.equal(FAKE.seen.connections, before, 'no connection');
});

test('a directory that will not do TLS is "unavailable", and no credential is sent to it', async () => {
  const before = FAKE.seen.connections;
  const r = await api('/api/auth/ldap/login', json({ email: 'pat@acme.test', password: USER_PW }));
  assert.equal(r.status, 503, JSON.stringify(r.body));
  assert.equal(r.body.code, 'provider_unavailable');
  assert.ok(FAKE.seen.connections > before, 'it did try');
  const sent = Buffer.concat(FAKE.seen.bytes);
  assert.ok(!sent.includes(Buffer.from(SECRET)), 'the service password never went over a plain connection');
  assert.ok(!sent.includes(Buffer.from(USER_PW)), 'nor the person\'s');
});

test('an address without a directory provider answers exactly like a wrong password', async () => {
  const r = await api('/api/auth/ldap/login', json({ email: 'pat@other.test', password: USER_PW }));
  assert.equal(r.status, 401);
  assert.deepEqual(r.body, { error: 'Invalid email or password', code: 'invalid_credentials' });
});

test('Test connection reports what failed in our words, and never the password', async () => {
  const r = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}/test`, auth({ sample_email: 'pat@acme.test' }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ok, false);
  assert.equal(r.body.note, 'ldap_test');
  assert.deepEqual(r.body.checks, [{ name: 'ldap_connect', ok: false, code: 'starttls_refused' }]);
  assert.ok(!r.text.includes(SECRET));
});

test('retargeting the stored bind password needs it typed again (no exfiltration by an org admin)', async () => {
  const put = (body) => api(`/api/organizations/${ORG}/sso/${PROVIDER.id}`, auth(body, 'PUT'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ldap-ca-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', path.join(dir, 'k'), '-out', path.join(dir, 'c'), '-subj', '/CN=attacker-ca'], { stdio: 'ignore' });
  const attackerCa = fs.readFileSync(path.join(dir, 'c'), 'utf8');
  fs.rmSync(dir, { recursive: true, force: true });
  const before = q1('SELECT ldap_config, ldap_bind_password_enc FROM org_sso_providers WHERE id = ?', PROVIDER.id);
  for (const body of [
    { url: 'ldaps://attacker.example:636', starttls: false },
    { url: 'ldaps://attacker.example:636', starttls: false, ca_cert: attackerCa },
    { bind_dn: 'CN=someone-else,DC=acme,DC=test' },
    { ca_cert: attackerCa },
    { url: 'ldap://attacker.example:389' },
    { url: 'ldaps://attacker.example:636', starttls: false, bind_password: '' },
  ]) {
    const r = await put(body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.code, 'bind_password_required', JSON.stringify(r.body));
  }
  assert.deepEqual(q1('SELECT ldap_config, ldap_bind_password_enc FROM org_sso_providers WHERE id = ?', PROVIDER.id), before, 'nothing changed');

  // Sending the settings back as they are (as the edit form does) is not a change.
  const same = await put({ url: `ldap://127.0.0.1:${FAKE.port}`, starttls: true, bind_dn: 'CN=svc,OU=Service,DC=acme,DC=test', name: 'Acme Directory' });
  assert.equal(same.status, 200, JSON.stringify(same.body));
  // With the password typed again, the change is allowed (here: a port, then back).
  const moved = await put({ url: `ldap://127.0.0.1:${FAKE.port + 1}`, bind_password: SECRET });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal((await put({ url: `ldap://127.0.0.1:${FAKE.port}`, bind_password: SECRET })).status, 200);

  // Test connection reads only the SAVED settings: a URL in the body is ignored.
  const t = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}/test`, auth({ url: 'ldaps://attacker.example:636', bind_dn: 'cn=x' }));
  assert.equal(t.status, 200);
  assert.deepEqual(t.body.checks, [{ name: 'ldap_connect', ok: false, code: 'starttls_refused' }], 'the saved (fake) directory was tested');
});

test('Test connection is rate limited per organization and per admin', async () => {
  let limited = null;
  for (let i = 0; i < 12 && !limited; i++) {
    const r = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}/test`, auth({}));
    if (r.status === 429) limited = r;
    else assert.equal(r.status, 200);
  }
  assert.ok(limited, 'a 429 within the limit of 10');
  assert.equal(limited.body.code, 'rate_limited');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

test('the bind password is in no log and leaves through no export path', async () => {
  const activity = qa('SELECT action, details FROM activity_log').map((x) => `${x.action} ${x.details}`).join('\n');
  assert.ok(!activity.includes(SECRET), 'activity log');
  assert.ok(!activity.includes(USER_PW), 'activity log (person)');
  assert.match(activity, /org_sso_created .*LDAP ldap:\/\/127\.0\.0\.1/);
  assert.match(activity, /org_sso_ldap_tested/);
  assert.match(activity, /auth:login_failed .*Directory sign-in failed: directory unavailable/);
  const log = fs.readFileSync(LOG, 'utf8');
  assert.ok(!log.includes(SECRET), 'server log');
  assert.ok(!log.includes(USER_PW), 'server log (person)');

  // Organization export and mesh replication drop it by name and by blocklist.
  const { isSecretName } = require('../lib/secret-names');
  const { BLOCKLIST } = require('../lib/mesh/replication');
  assert.equal(isSecretName('ldap_bind_password_enc'), true);
  assert.ok(BLOCKLIST.org_sso_providers.includes('ldap_bind_password_enc'));
  assert.ok(!isSecretName('ldap_config'), 'the settings are not secret, and do not carry it');
});

test('deleting the provider releases its domains', async () => {
  const r = await api(`/api/organizations/${ORG}/sso/${PROVIDER.id}`, auth(undefined, 'DELETE'));
  assert.equal(r.status, 200);
  assert.equal(q1('SELECT COUNT(*) AS n FROM org_sso_domains WHERE provider_id = ?', PROVIDER.id).n, 0);
  const d = await api('/api/auth/sso/discover?email=pat%40acme.test');
  assert.equal(d.body.sso, false);
});
