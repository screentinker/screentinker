'use strict';

/*
 * #950: the generic "Sign in with single sign-on" button, and /sso/start's miss budget.
 *
 *  - GET /api/auth/config carries `org_sso`: true only when some ENABLED provider has a VERIFIED
 *    domain. It is one bit about the instance and never names a provider, a slug or a domain.
 *  - /sso/start answered "is this domain on SSO?" at 120/min while /sso/discover holds the same
 *    question to 10/min. Misses now count per IP; after SSO_START_MISS_MAX of them every start from
 *    that IP is refused until the window clears, hits included (refusing only misses would make the
 *    429 itself the oracle). Hits alone never trip it, so an office behind one IP still signs in.
 */
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-sso-generic-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-sso-generic';
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');

db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES ('u-sg', 'owner@acme.test', 'x', 'user')").run();
db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('org-sg', 'Acme Secret Customer', 'u-sg')").run();
db.prepare(`INSERT INTO org_sso_providers (id, organization_id, slug, name, issuer, client_id, enabled, kind)
            VALUES ('p-sg', 'org-sg', 'acme-secret-slug', 'Acme Okta', 'https://idp.acme.test', 'cid', 1, 'oidc')`).run();
db.prepare("INSERT INTO org_sso_domains (id, organization_id, provider_id, domain, token) VALUES ('d-sg', 'org-sg', 'p-sg', 'acme.test', 'tok')").run();
const setVerified = (v) => db.prepare('UPDATE org_sso_domains SET verified_at = ? WHERE id = ?').run(v ? Math.floor(Date.now() / 1000) : null, 'd-sg');
const setEnabled = (v) => db.prepare('UPDATE org_sso_providers SET enabled = ? WHERE id = ?').run(v ? 1 : 0, 'p-sg');

const app = express();
app.set('trust proxy', true);
app.use(express.json());
app.use('/api/auth', require('../routes/auth'));
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

let ipSeq = 0;
const freshIp = () => `198.51.100.${++ipSeq}`;
async function call(method, p, { ip = '198.51.100.250', body } = {}) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, {
    method, headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Forwarded-For': ip },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, text };
}
const start = (email, ip) => call('POST', '/api/auth/sso/start', { ip, body: { email } });

beforeEach(() => { setVerified(true); setEnabled(true); });

test('config: org_sso is true only for an enabled provider with a verified domain', async () => {
  assert.equal((await call('GET', '/api/auth/config')).json.org_sso, true);
  setVerified(false);
  assert.equal((await call('GET', '/api/auth/config')).json.org_sso, false, 'an unverified claim routes nobody');
  setVerified(true); setEnabled(false);
  assert.equal((await call('GET', '/api/auth/config')).json.org_sso, false, 'a disabled provider routes nobody');
});

test('config never names the customer, the provider, its slug or its domain', async () => {
  const r = await call('GET', '/api/auth/config');
  for (const secret of ['Acme Secret Customer', 'Acme Okta', 'acme-secret-slug', 'acme.test', 'idp.acme.test', 'org-sg', 'p-sg']) {
    assert.ok(!r.text.includes(secret), `config leaks ${secret}`);
  }
});

test('start: a hit still answers with the start URL', async () => {
  const r = await start('someone@acme.test', freshIp());
  assert.equal(r.status, 200);
  assert.match(r.json.start_url, /^\/api\/auth\/oidc\/acme-secret-slug\/start$/);
});

test('start: hits alone never trip the miss budget (an office behind one IP signs in)', async () => {
  const ip = freshIp();
  for (let i = 0; i < 30; i++) assert.equal((await start(`user${i}@acme.test`, ip)).status, 200);
});

test('start: after ten misses an IP is refused for EVERY domain, so a 429 says nothing about the domain', async () => {
  const ip = freshIp();
  for (let i = 0; i < 10; i++) {
    const r = await start(`x@guess${i}.test`, ip);
    assert.equal(r.status, 404, `miss ${i}`);
    assert.equal(r.json.code, 'unknown_provider');
  }
  const miss = await start('x@guess-next.test', ip);
  const hit = await start('someone@acme.test', ip);
  assert.equal(miss.status, 429);
  assert.equal(hit.status, 429, 'a hit is refused too: otherwise the 429 itself would be the oracle');
  assert.deepEqual(hit.json, miss.json, 'and refused identically');
  assert.ok(Number(hit.status) && hit.json.error);
  // Another address is unaffected.
  assert.equal((await start('someone@acme.test', freshIp())).status, 200);
});

test('start: misses age out of the window', async () => {
  const ip = freshIp();
  const realNow = Date.now;
  try {
    for (let i = 0; i < 10; i++) await start(`x@old${i}.test`, ip);
    assert.equal((await start('someone@acme.test', ip)).status, 429);
    const t0 = realNow();
    Date.now = () => t0 + 61000;
    assert.equal((await start('someone@acme.test', ip)).status, 200, 'a minute later the IP may sign in again');
  } finally { Date.now = realNow; }
});

test('discover keeps answering a bare boolean', async () => {
  const yes = await call('GET', '/api/auth/sso/discover?email=a%40acme.test', { ip: freshIp() });
  assert.deepEqual(Object.keys(yes.json).sort(), ['required', 'sso']);
  assert.equal(yes.json.sso, true);
  const no = await call('GET', '/api/auth/sso/discover?email=a%40nowhere.test', { ip: freshIp() });
  assert.equal(no.json.sso, false);
});
