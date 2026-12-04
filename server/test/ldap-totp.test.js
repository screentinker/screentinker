'use strict';

/*
 * #993 review: a directory checks only a password, so directory accounts may enrol TOTP, and a
 * directory sign-in for an account with TOTP goes through the same second step as a password
 * sign-in (mfa_token, then /totp/verify). OIDC/SAML accounts are still refused TOTP: their identity
 * provider owns MFA.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const otplib = require('otplib');
const { startLdapServer } = require('./helpers/ldap-server-fixture');
const { USER_PW } = require('./helpers/fake-ldap');

const LIMITS = otplib.createGuardrails({ MIN_SECRET_BYTES: 10 });
let F, PAT, RECOVERY;

before(async () => { F = await startLdapServer({ prefix: 'ldap-totp-' }); });
after(() => { if (F) F.stop(); });

async function claimFrom(r) {
  const c = /st_sso_claim=([^;]+)/.exec(r.headers.get('set-cookie') || '');
  assert.ok(c, 'claim cookie');
  const s = await F.api('/api/auth/sso/claim', { method: 'POST', headers: { Cookie: `st_sso_claim=${c[1]}` } });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  return s.body;
}

test('a directory account can enrol TOTP', async () => {
  const r = await F.login('pat@acme.test', USER_PW);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  PAT = await claimFrom(r);
  const st = await F.api('/api/auth/totp/status', F.json(undefined, PAT.token, 'GET'));
  assert.equal(st.body.eligible, true);
  const setup = await F.api('/api/auth/totp/setup', F.json({}, PAT.token));
  assert.equal(setup.status, 200, JSON.stringify(setup.body));
  const code = otplib.generateSync({ secret: setup.body.secret, guardrails: LIMITS });
  const en = await F.api('/api/auth/totp/enable', F.json({ code }, PAT.token));
  assert.equal(en.status, 200, JSON.stringify(en.body));
  RECOVERY = en.body.recovery_codes;
  PAT.token = en.body.token;
});

test('a directory sign-in then requires the second step, and only it issues a session', async () => {
  const r = await F.login('pat@acme.test', USER_PW);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.mfa_required, true);
  assert.ok(r.body.mfa_token);
  assert.ok(!/st_sso_claim=/.test(r.headers.get('set-cookie') || ''), 'no session cookie before the code');
  assert.ok(!('token' in r.body));

  const bad = await F.api('/api/auth/totp/verify', F.json({ mfa_token: r.body.mfa_token, code: '000000' }));
  assert.equal(bad.status, 401);
  const ok = await F.api('/api/auth/totp/verify', F.json({ mfa_token: r.body.mfa_token, code: RECOVERY[0] }));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.ok(ok.body.token);
  assert.equal(ok.body.user.email, 'pat@acme.test');
  const u = F.q1('SELECT id FROM users WHERE email = ?', 'pat@acme.test');
  assert.ok(F.q1("SELECT 1 AS x FROM activity_log WHERE action = 'auth:login_success' AND user_id = ? ORDER BY id DESC", u.id));
});

test('an OIDC or SAML account is still refused TOTP', async () => {
  F.run("INSERT INTO org_sso_providers (id, organization_id, slug, name, issuer, client_id, kind) VALUES ('oidc-x', ?, 'orgaaaaaaaaaaaa', 'OIDC', 'https://idp.test', 'c', 'oidc')", F.org);
  F.run("UPDATE users SET auth_provider = 'orgaaaaaaaaaaaa', totp_enabled = 0 WHERE email = 'pat@acme.test'");
  const st = await F.api('/api/auth/totp/status', F.json(undefined, PAT.token, 'GET'));
  assert.equal(st.status, 200, JSON.stringify(st.body));
  assert.equal(st.body.eligible, false);
  const setup = await F.api('/api/auth/totp/setup', F.json({}, PAT.token));
  assert.equal(setup.status, 400);
});
