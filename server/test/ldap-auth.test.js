'use strict';

/*
 * #993: Active Directory / LDAP sign-in, the parts that need no real directory (lib/ldap-auth.js,
 * lib/ldap-lockout.js). test/ldap-sso.test.js covers the HTTP side and the secret; the run against a
 * real directory is test/ldap-real-directory.test.js (skipped unless one is configured).
 *
 *   - search filters: every RFC 4515 special is escaped, so input cannot add a clause or a wildcard
 *   - an EMPTY password is refused before any connection is opened (AD calls it an anonymous bind)
 *   - TLS is required: ldap:// without StartTLS cannot be configured, a server that refuses StartTLS
 *     gets no bind at all, and an untrusted certificate stops the attempt
 *   - the lockout's sliding window never lets more than `max` failures through in any window
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const tls = require('node:tls');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// The fake directories below listen on 127.0.0.1, which the outbound guard refuses by default.
process.env.OUTBOUND_ALLOW_HOSTS = '127.0.0.1,localhost';
const ldapAuth = require('../lib/ldap-auth');
const lockout = require('../lib/ldap-lockout');

/* ───────────── escaping ───────────── */

test('filter values: the RFC 4515 specials and control characters are escaped', () => {
  assert.equal(ldapAuth.escapeFilterValue('a*b'), 'a\\2ab');
  assert.equal(ldapAuth.escapeFilterValue('(x)'), '\\28x\\29');
  assert.equal(ldapAuth.escapeFilterValue('back\\slash'), 'back\\5cslash');
  assert.equal(ldapAuth.escapeFilterValue('nul\u0000'), 'nul\\00');
  assert.equal(ldapAuth.escapeFilterValue('tab\there'), 'tab\\09here');
  assert.equal(ldapAuth.escapeFilterValue('plain.user@acme.test'), 'plain.user@acme.test');
  assert.equal(ldapAuth.escapeFilterValue('ünïcode'), 'ünïcode', 'UTF-8 is valid in a filter value');
});

test('an injection attempt stays one equality match', () => {
  const evil = '*)(uid=*))(|(uid=*@acme.test';
  const f = ldapAuth.buildFilter('(&(objectClass=person)(mail={{email}}))', evil);
  assert.equal(f, '(&(objectClass=person)(mail=\\2a\\29\\28uid=\\2a\\29\\29\\28|\\28uid=\\2a@acme.test))');
  // Outside escapes, the only parentheses left are the template's own four.
  assert.equal(f.replace(/\\[0-9a-f]{2}/g, '').replace(/[^()]/g, ''), '(()())');
  assert.ok(!/[^\\]\*/.test(f.replace(/\\[0-9a-f]{2}/g, '')), 'no live wildcard survives');
});

test('{{username}} is the part before the last @, escaped too', () => {
  assert.equal(ldapAuth.buildFilter('(sAMAccountName={{username}})', 'j*doe@acme.test'), '(sAMAccountName=j\\2adoe)');
  assert.equal(ldapAuth.buildFilter('(|(mail={{email}})(uid={{username}}))', 'pat@acme.test'), '(|(mail=pat@acme.test)(uid=pat))');
});

test('filter templates are checked before they are stored', () => {
  assert.equal(ldapAuth.filterTemplateError('(mail={{email}})'), null);
  assert.equal(ldapAuth.filterTemplateError('(&(objectClass=user)(sAMAccountName={{username}}))'), null);
  assert.match(ldapAuth.filterTemplateError('mail={{email}}'), /parentheses/);
  assert.match(ldapAuth.filterTemplateError('(mail=fixed@acme.test)'), /must contain/);
  assert.match(ldapAuth.filterTemplateError('(&(mail={{email}})(x={{password}}))'), /only/);
  assert.match(ldapAuth.filterTemplateError('(mail={{password}})'), /must contain/);
  assert.match(ldapAuth.filterTemplateError('(&(mail={{email}})'), /unbalanced|parentheses/);
  assert.match(ldapAuth.filterTemplateError('(mail={{email}}))(x=1)'), /unbalanced/);
});

test('DN values are escaped per RFC 4514', () => {
  assert.equal(ldapAuth.escapeDnValue('Doe, John'), 'Doe\\, John');
  assert.equal(ldapAuth.escapeDnValue('a+b=c;d<e>"f\\'), 'a\\+b\\=c\\;d\\<e\\>\\"f\\\\');
  assert.equal(ldapAuth.escapeDnValue(' lead'), '\\ lead');
  assert.equal(ldapAuth.escapeDnValue('#hash'), '\\#hash');
  assert.equal(ldapAuth.escapeDnValue('trail '), 'trail\\ ');
  assert.equal(ldapAuth.escapeDnValue('nul\u0000'), 'nul\\00');
});

/* ───────────── configuration: TLS is required ───────────── */

const base = {
  bind_dn: 'cn=svc,dc=acme,dc=test', search_base: 'ou=people,dc=acme,dc=test',
};

test('plain ldap:// is refused unless StartTLS is on', () => {
  assert.match(ldapAuth.validateConfig({ ...base, url: 'ldap://dc1.acme.test' }).error, /clear text/);
  const ok = ldapAuth.validateConfig({ ...base, url: 'ldap://dc1.acme.test', starttls: true });
  assert.ok(ok.config, JSON.stringify(ok));
  assert.equal(ok.config.url, 'ldap://dc1.acme.test:389');
  assert.equal(ok.config.starttls, true);
  const ldaps = ldapAuth.validateConfig({ ...base, url: 'ldaps://dc1.acme.test' });
  assert.equal(ldaps.config.url, 'ldaps://dc1.acme.test:636');
  assert.match(ldapAuth.validateConfig({ ...base, url: 'ldaps://dc1.acme.test', starttls: true }).error, /StartTLS/);
});

test('the URL is only scheme, host and port; anything else is refused', () => {
  for (const url of ['https://dc1.acme.test', 'ldaps://svc:pw@dc1.acme.test', 'ldaps://dc1.acme.test/dc=acme', 'ldaps://dc1.acme.test?x', 'not a url', '']) {
    assert.ok(ldapAuth.validateConfig({ ...base, url }).error, url);
  }
});

test('a literal internal address is refused at save time unless the operator opened it', () => {
  assert.match(ldapAuth.validateConfig({ ...base, url: 'ldaps://169.254.169.254' }).error, /not allowed/);
  assert.match(ldapAuth.validateConfig({ ...base, url: 'ldaps://10.1.2.3' }).error, /not allowed/);
  // 127.0.0.1 is on OUTBOUND_ALLOW_HOSTS for this file.
  assert.ok(ldapAuth.validateConfig({ ...base, url: 'ldaps://127.0.0.1:1636' }).config);
});

test('the rest of the configuration is validated', () => {
  const url = 'ldaps://dc1.acme.test';
  assert.match(ldapAuth.validateConfig({ url, search_base: 'dc=x' }).error, /bind DN/);
  assert.match(ldapAuth.validateConfig({ url, bind_dn: 'cn=x' }).error, /search base/);
  assert.match(ldapAuth.validateConfig({ ...base, url, email_attribute: 'mail)(x' }).error, /Attribute/);
  assert.match(ldapAuth.validateConfig({ ...base, url, ca_cert: 'not a cert' }).error, /CA certificate/);
  assert.match(ldapAuth.validateConfig({ ...base, url, max_attempts: 0 }).error, /1 to 20/);
  assert.match(ldapAuth.validateConfig({ ...base, url, max_attempts: 2.5 }).error, /1 to 20/);
  assert.match(ldapAuth.validateConfig({ ...base, url, window_minutes: 2 }).error, /5 to 1440/);
  const d = ldapAuth.validateConfig({ ...base, url }).config;
  assert.equal(d.search_filter, '(mail={{email}})');
  assert.equal(d.max_attempts, 3);
  assert.equal(d.window_minutes, 30);
});

/* ───────────── fake directories ───────────── */

let TMP;
const servers = [];
before(() => { TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ldap-auth-')); });
after(() => {
  for (const s of servers) { try { s.close(); } catch { /* */ } }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
});

/** A TCP listener that records every connection and every byte, and answers with `onData`. */
function fakeServer(onData = () => {}) {
  const seen = { connections: 0, chunks: [] };
  const srv = net.createServer((sock) => {
    seen.connections += 1;
    sock.on('data', (d) => { seen.chunks.push(d); onData(sock, d); });
    sock.on('error', () => {});
  });
  servers.push(srv);
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, seen })));
}

const provider = (url, extra = {}) => ({
  ldapConfig: { ...ldapAuth.DEFAULTS, ...base, url, ...extra },
  bindPassword: 'service-pw',
});

test('an empty password is refused BEFORE any connection is opened', async () => {
  const { port, seen } = await fakeServer();
  const p = provider(`ldap://127.0.0.1:${port}`, { starttls: true });
  for (const password of ['', undefined, null]) {
    const r = await ldapAuth.authenticate(p, { email: 'pat@acme.test', password });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'empty_password');
  }
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(seen.connections, 0, 'the directory never heard about it');
});

/** An LDAP ExtendedResponse with this result code, answering message `id`. */
function extendedResponse(id, resultCode) {
  return Buffer.from([0x30, 0x0c, 0x02, 0x01, id, 0x78, 0x07, 0x0a, 0x01, resultCode, 0x04, 0x00, 0x04, 0x00]);
}

test('a server that refuses StartTLS gets no bind, in clear text or otherwise', async () => {
  const { port, seen } = await fakeServer((sock, d) => {
    // The first request is the StartTLS extended operation (APPLICATION 23); refuse it.
    if (d[0] === 0x30 && d.includes(0x77)) sock.write(extendedResponse(d[4], 2));
  });
  const r = await ldapAuth.authenticate(provider(`ldap://127.0.0.1:${port}`, { starttls: true }), { email: 'pat@acme.test', password: 'pw' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'unavailable');
  assert.equal(r.detail, 'starttls_refused');
  const all = Buffer.concat(seen.chunks);
  assert.ok(all.includes(Buffer.from('1.3.6.1.4.1.1466.20037')), 'StartTLS was asked for first');
  assert.ok(!all.includes(Buffer.from('service-pw')), 'the service password was never sent');
  assert.ok(!all.includes(Buffer.from('cn=svc')), 'no bind request was sent at all');
});

test('an untrusted certificate stops the attempt before any bind', async () => {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-keyout', path.join(TMP, 'k.pem'), '-out', path.join(TMP, 'c.pem'), '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  const seen = { secure: 0, bytes: 0 };
  const srv = tls.createServer({ key: fs.readFileSync(path.join(TMP, 'k.pem')), cert: fs.readFileSync(path.join(TMP, 'c.pem')) }, (s) => {
    seen.secure += 1;
    s.on('data', (d) => { seen.bytes += d.length; });
    s.on('error', () => {});
  });
  srv.on('tlsClientError', () => {});
  servers.push(srv);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const r = await ldapAuth.authenticate(provider(`ldaps://127.0.0.1:${port}`), { email: 'pat@acme.test', password: 'pw' });
  assert.equal(r.reason, 'unavailable');
  assert.equal(r.detail, 'tls_failed');
  assert.equal(seen.bytes, 0, 'nothing was sent over a connection we did not trust');

  // The same server, with its certificate given as the CA: the handshake now succeeds, and the
  // bind travels inside TLS (the fake answers nothing, so it ends in a timeout, not a TLS failure).
  const t = await ldapAuth.testConnection(provider(`ldaps://127.0.0.1:${port}`, { ca_cert: fs.readFileSync(path.join(TMP, 'c.pem'), 'utf8') }));
  assert.equal(seen.secure >= 1, true, 'the TLS handshake completed with the pinned CA');
  assert.ok(seen.bytes > 0, 'the bind was sent, encrypted');
  assert.equal(t.ok, false);
});

test('a host that is not allowed is never connected to', async () => {
  const saved = process.env.OUTBOUND_ALLOW_HOSTS;
  process.env.OUTBOUND_ALLOW_HOSTS = '';
  try {
    const { port, seen } = await fakeServer();
    const r = await ldapAuth.authenticate(provider(`ldaps://127.0.0.1:${port}`), { email: 'pat@acme.test', password: 'pw' });
    assert.equal(r.reason, 'unavailable');
    assert.equal(r.detail, 'blocked_address');
    assert.equal(seen.connections, 0);
  } finally { process.env.OUTBOUND_ALLOW_HOSTS = saved; }
});

test('a server that never answers is given up on (connect and operation timeouts)', async () => {
  assert.ok(ldapAuth.CONNECT_TIMEOUT_MS <= 10000 && ldapAuth.OPERATION_TIMEOUT_MS <= 10000 && ldapAuth.DEADLINE_MS <= 30000);
  const { port } = await fakeServer();   // accepts, never answers
  const t0 = Date.now();
  const r = await ldapAuth.authenticate(provider(`ldap://127.0.0.1:${port}`, { starttls: true }), { email: 'pat@acme.test', password: 'pw' });
  assert.equal(r.reason, 'unavailable');
  assert.ok(Date.now() - t0 < ldapAuth.DEADLINE_MS + 2000, 'bounded');
});

test('a malformed address or an over-long password never reaches the directory', async () => {
  const { port, seen } = await fakeServer();
  const p = provider(`ldap://127.0.0.1:${port}`, { starttls: true });
  assert.equal((await ldapAuth.authenticate(p, { email: 'not-an-address', password: 'pw' })).reason, 'invalid');
  assert.equal((await ldapAuth.authenticate(p, { email: 'a b@acme.test', password: 'pw' })).reason, 'invalid');
  assert.equal((await ldapAuth.authenticate(p, { email: 'pat@acme.test', password: 'x'.repeat(2000) })).reason, 'invalid');
  assert.equal((await ldapAuth.authenticate(p, { email: 'pat@acme.test', password: 'a\u0000b' })).reason, 'invalid');
  assert.equal(seen.connections, 0);
});

test('directory errors are reported as our codes, never the upstream text', () => {
  assert.equal(ldapAuth.classify(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })), 'connect_failed');
  assert.equal(ldapAuth.classify(Object.assign(new Error('x'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })), 'tls_failed');
  assert.equal(ldapAuth.classify(Object.assign(new Error('x'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' })), 'tls_failed');
  assert.equal(ldapAuth.classify(Object.assign(new Error('secret internal detail'), { name: 'InvalidCredentialsError' })), 'invalid_credentials');
  assert.equal(ldapAuth.classify(new Error('internal-host.corp said something')), 'directory_error');
});

/* ───────────── lockout ───────────── */

test('the lockout trips at max failures inside the window', () => {
  const pol = lockout.policyFor({ max_attempts: 3, window_minutes: 30 });
  const k = lockout.keys.account('p1', 'Pat@Acme.test');
  assert.equal(k, lockout.keys.account('p1', ' pat@acme.test '), 'case and spaces do not make a new key');
  let now = 1_000_000;
  for (let i = 0; i < 3; i++) { assert.equal(lockout.isLocked(k, pol, now), false); lockout.recordFailure(k, pol, now); now += 60_000; }
  assert.equal(lockout.isLocked(k, pol, now), true);
  assert.equal(lockout.isLocked(k, pol, now + 25 * 60_000), true, 'still inside the window');
  lockout.reset(k);
  assert.equal(lockout.isLocked(k, pol, now), false, 'a success clears it');
});

test('the window slides: never more than max failures reach the directory in any window', () => {
  // Simulate an attacker trying every minute for six hours against max=3 / 30 minutes, and check
  // every 30-minute span of the attempts that were let through. A fixed lock that expires would let
  // a second batch land inside the same directory window; a sliding one cannot.
  const pol = lockout.policyFor({ max_attempts: 3, window_minutes: 30 });
  const k = lockout.keys.dn('p2', 'CN=Pat, OU=Staff, DC=acme, DC=test');
  assert.equal(k, lockout.keys.dn('p2', 'cn=pat,ou=staff,dc=acme,dc=test'), 'one DN, one key');
  const passed = [];
  for (let t = 0; t < 6 * 60; t++) {
    const now = 5_000_000_000 + t * 60_000;
    if (lockout.isLocked(k, pol, now)) continue;
    passed.push(now);
    lockout.recordFailure(k, pol, now);
  }
  assert.ok(passed.length > 3, 'it does let people try again later');
  for (const startT of passed) {
    const inWindow = passed.filter((x) => x >= startT && x < startT + pol.windowMs).length;
    assert.ok(inWindow <= 3, `at most 3 in a window, saw ${inWindow}`);
  }
});

test('the per-IP failure limit spans every address', () => {
  const ip = lockout.keys.ip('203.0.113.9');
  let now = 9_000_000_000;
  for (let i = 0; i < lockout.IP_MAX; i++) lockout.recordFailure(ip, lockout.IP_POLICY, now++);
  assert.equal(lockout.isLocked(ip, lockout.IP_POLICY, now), true);
  assert.equal(lockout.isLocked(ip, lockout.IP_POLICY, now + lockout.IP_WINDOW_MS + 1), false);
});

test('the key space is bounded however many addresses are tried', () => {
  const pol = lockout.policyFor({});
  const now = Date.now();
  for (let i = 0; i < lockout.MAX_KEYS + 500; i++) lockout.recordFailure(`bulk:${i}`, pol, now);
  assert.ok(lockout._size() <= lockout.MAX_KEYS);
});

/* ───────────── review fixes ───────────── */

const { fakeLdap, SERVICE_DN, SERVICE_PW } = require('./helpers/fake-ldap');
const tlsPair = () => ({ key: fs.readFileSync(path.join(TMP, 'k.pem')), cert: fs.readFileSync(path.join(TMP, 'c.pem')) });
const fakeProvider = (url, extra = {}) => ({
  ldapConfig: { ...ldapAuth.DEFAULTS, url, bind_dn: SERVICE_DN, search_base: 'ou=people,dc=acme,dc=test',
    ca_cert: fs.readFileSync(path.join(TMP, 'c.pem'), 'utf8'), ...extra },
  bindPassword: SERVICE_PW,
});

test('the fake directory signs pat in over LDAPS and over StartTLS (sanity for the tests below)', async () => {
  const a = await fakeLdap({ ...tlsPair(), mode: 'ldaps' });
  const b = await fakeLdap({ ...tlsPair(), mode: 'starttls' });
  try {
    for (const p of [fakeProvider(`ldaps://127.0.0.1:${a.port}`), fakeProvider(`ldap://127.0.0.1:${b.port}`, { starttls: true })]) {
      const r = await ldapAuth.authenticate(p, { email: 'pat@acme.test', password: 'Pat-Directory-Pw-77' });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.claims.email, 'pat@acme.test');
    }
  } finally { a.close(); b.close(); }
});

// The server drops the connection (as a directory or a middlebox does with an idle one), and the
// test waits until ldapts has seen it.
async function dropAndWait(d, client) {
  d.drop();
  for (let i = 0; i < 200 && client.isConnected; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(client.isConnected, false, 'ldapts saw the drop');
}

// What ldapts' own socket-close handler records when the connection goes away. A real drop is not
// used for StartTLS: ldapts 9.3.6 watches the PLAIN socket for the close but compares it with
// the TLS socket it replaced it with, so it never notices (9.3.11 compares ids and does). Writing the same state
// its close handler writes (and clearing the finished connect promise, which 9.3.11 keeps) puts
// every version on the path a noticed drop takes.
function recordDrop(client) {
  client.connected = false;
  client.bound = false;
  client.startTLSUpgraded = false;
  client.connecting = undefined;
  delete client.socket;
}

test('a dropped StartTLS connection is never re-opened in clear text', async () => {
  // After a drop, the next operation goes through ldapts' _ensureConnected. On an ldap:// URL a
  // reconnect would be a PLAIN socket that StartTLS is never repeated on. Our one-connection guard
  // (createConnection) refuses it, and from ldapts 9.3.11 ldapts itself refuses to send on a client
  // that called startTLS() until it is called again. Either way: reconnect_refused, one connection,
  // nothing sent.
  const d = await fakeLdap({ ...tlsPair(), mode: 'starttls' });
  try {
    const p = fakeProvider(`ldap://127.0.0.1:${d.port}`, { starttls: true });
    const err = await ldapAuth._withClient(p.ldapConfig, async (client) => {
      await client.bind(SERVICE_DN, SERVICE_PW);
      recordDrop(client);
      assert.equal(client.isConnected, false);
      return client.search('ou=people,dc=acme,dc=test', { filter: '(mail=pat@acme.test)' }).then(() => null, (e) => e);
    });
    assert.ok(err, 'the search did not go out');
    assert.equal(ldapAuth.classify(err), 'reconnect_refused');
    assert.equal(d.connections, 1, 'no second (plain) connection was made');
    assert.equal(d.searches, 0);
  } finally { d.close(); }
});

test("ldapts' own refusal to send without StartTLS reads as a refused reconnect, not a TLS failure", () => {
  const e = new Error('This client requires TLS because startTLS() was called. Call startTLS() again before sending other requests');
  assert.equal(ldapAuth.classify(e), 'reconnect_refused');
  assert.equal(ldapAuth.classify(new Error('unable to verify the first certificate')), 'tls_failed', 'other TLS errors are unchanged');
});

test('a dropped LDAPS connection is not silently re-opened either (one connection per client)', async () => {
  // ldapts would reconnect an ldaps:// client transparently (over TLS, but outside the attempt we
  // vetted and timed). Our createSecureConnection guard refuses the second connect.
  const d = await fakeLdap({ ...tlsPair(), mode: 'ldaps' });
  try {
    const p = fakeProvider(`ldaps://127.0.0.1:${d.port}`);
    const err = await ldapAuth._withClient(p.ldapConfig, async (client) => {
      await client.bind(SERVICE_DN, SERVICE_PW);
      await dropAndWait(d, client);
      return client.search('ou=people,dc=acme,dc=test', { filter: '(mail=pat@acme.test)' }).then(() => null, (e) => e);
    });
    assert.ok(err, 'the search did not go out');
    assert.equal(ldapAuth.classify(err), 'reconnect_refused');
    assert.equal(d.connections, 1, 'no second connection was made');
    assert.equal(d.searches, 0);
  } finally { d.close(); }
});

test('an address that is not found still costs one (dummy) bind, so it answers in similar time', async () => {
  const d = await fakeLdap({ ...tlsPair(), mode: 'ldaps' });
  try {
    const r = await ldapAuth.authenticate(fakeProvider(`ldaps://127.0.0.1:${d.port}`, { search_base: 'ou=nobody,dc=acme,dc=test' }),
      { email: 'ghost@acme.test', password: 'typed-password' });
    assert.equal(r.reason, 'not_found');
    assert.equal(d.userBinds.length, 1);
    assert.match(d.userBinds[0].dn, /^cn=st-no-such-entry-[0-9a-f]{16},ou=nobody,dc=acme,dc=test$/);
    assert.notEqual(d.userBinds[0].password, 'typed-password', 'never the typed password');
  } finally { d.close(); }
});

test('reservations: counted before the round trip, refundable, one in flight per key', () => {
  const pol = lockout.policyFor({ max_attempts: 2, window_minutes: 30 });
  const k = lockout.keys.account('p9', 'res@acme.test');
  const now = 7_000_000_000;
  const t1 = lockout.tryReserve(k, pol, now);
  const t2 = lockout.tryReserve(k, pol, now + 1);
  assert.ok(t1 && t2);
  assert.equal(lockout.tryReserve(k, pol, now + 2), null, 'the third is refused before anything is asked');
  lockout.refund(t2);
  assert.ok(lockout.tryReserve(k, pol, now + 3), 'a refunded attempt frees a slot');
  assert.equal(lockout.claim('x'), true);
  assert.equal(lockout.claim('x'), false, 'a second concurrent attempt is refused');
  lockout.release('x');
  assert.equal(lockout.claim('x'), true);
  lockout.release('x');
});

/* ───────────── CI fixes ───────────── */

test('the CA certificate parse is linear: a pathological input finishes fast', () => {
  const BEGIN = '-----BEGIN CERTIFICATE-----';
  for (const evil of [
    BEGIN.repeat(2000),                                  // the backtracking shape for a lazy [\s\S]+?
    `${BEGIN}${'A'.repeat(60000)}`,                      // no END marker
    `${BEGIN}\n${'AAAA\n'.repeat(12000)}`,               // near the cap, no END
    `${BEGIN}${'-'.repeat(60000)}-----END CERTIFICATE-----`,
  ]) {
    const t0 = process.hrtime.bigint();
    const r = ldapAuth.normaliseCa(evil);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(r.error, 'refused');
    assert.ok(ms < 100, `took ${ms.toFixed(1)} ms`);
  }
  assert.ok(ldapAuth.normaliseCa('x'.repeat(70 * 1024)).error, 'over the size cap');
  // A real certificate (made earlier in this file) still parses, and so do two of them.
  const pem = fs.readFileSync(path.join(TMP, 'c.pem'), 'utf8');
  assert.equal(ldapAuth.normaliseCa(pem).pem.trim(), pem.trim());
  assert.equal(ldapAuth.normaliseCa(`${pem}\n${pem}`).pem.split('BEGIN CERTIFICATE').length, 3);
  assert.ok(ldapAuth.normaliseCa(`${pem}\n`.repeat(5)).error, 'at most four');
});

test('a name that resolves to an address nobody serves is retried on its next vetted address', async () => {
  // As on a host where "localhost" (or a directory name) resolves to ::1 first but the server only
  // listens on IPv4. dns.lookup is replaced for this test only, so it does not depend on the machine.
  const dnsp = require('node:dns').promises;
  const real = dnsp.lookup;
  const savedAllow = process.env.OUTBOUND_ALLOW_HOSTS;
  process.env.OUTBOUND_ALLOW_HOSTS = '127.0.0.1,localhost,::1';
  const d = await fakeLdap({ ...tlsPair(), mode: 'ldaps' });
  try {
    dnsp.lookup = async () => [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }];
    const r = await ldapAuth.authenticate(fakeProvider(`ldaps://localhost:${d.port}`), { email: 'pat@acme.test', password: 'Pat-Directory-Pw-77' });
    assert.equal(r.ok, true, JSON.stringify({ reason: r.reason, detail: r.detail }));
    // One resolved address that is NOT allowed refuses the whole name, as before: no fallback past
    // it. (A name that is not itself on OUTBOUND_ALLOW_HOSTS, so only the addresses decide.)
    dnsp.lookup = async () => [{ address: '10.9.9.9', family: 4 }, { address: '127.0.0.1', family: 4 }];
    const blocked = await ldapAuth.authenticate(fakeProvider(`ldaps://dir.acme.test:${d.port}`), { email: 'pat@acme.test', password: 'Pat-Directory-Pw-77' });
    assert.equal(blocked.detail, 'blocked_address');
  } finally {
    dnsp.lookup = real;
    process.env.OUTBOUND_ALLOW_HOSTS = savedAllow;
    d.close();
  }
});
