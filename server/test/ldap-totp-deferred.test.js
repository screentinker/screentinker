'use strict';

/*
 * #993 re-check: when a directory sign-in has to stop for TOTP, the directory password alone must
 * WRITE nothing: no organization membership, no account adopted or re-pointed. Those happen only
 * once /totp/verify has the code.
 *
 * The case that reaches it: a person with a LOCAL account and TOTP, at a domain whose organization
 * requires single sign-on through its directory. Their first directory sign-in adopts the account
 * (clears the password, re-points it at the provider) and joins them to the organization.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const otplib = require('otplib');
const { startLdapServer } = require('./helpers/ldap-server-fixture');
const { USER_PW } = require('./helpers/fake-ldap');

const LIMITS = otplib.createGuardrails({ MIN_SECRET_BYTES: 10 });
let F, LOCAL, RECOVERY;

before(async () => { F = await startLdapServer({ prefix: 'ldap-totp-def-' }); });
after(() => { if (F) F.stop(); });

test('a local account with TOTP exists before the organization requires its directory', async () => {
  // Registered while acme.test is not yet routed to the directory, as happens in real life.
  F.run('UPDATE org_sso_domains SET verified_at = NULL WHERE provider_id = ?', F.provider.id);
  const reg = await F.api('/api/auth/register', F.json({ email: 'pat@acme.test', password: 'Local-Passw0rd-1', name: 'Pat' }));
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  LOCAL = { id: reg.body.user.id, token: reg.body.token };
  const setup = await F.api('/api/auth/totp/setup', F.json({ password: 'Local-Passw0rd-1' }, LOCAL.token));
  assert.equal(setup.status, 200, JSON.stringify(setup.body));
  const en = await F.api('/api/auth/totp/enable', F.json({ code: otplib.generateSync({ secret: setup.body.secret, guardrails: LIMITS }) }, LOCAL.token));
  assert.equal(en.status, 200, JSON.stringify(en.body));
  RECOVERY = en.body.recovery_codes;
  F.run('UPDATE org_sso_domains SET verified_at = ? WHERE provider_id = ?', Math.floor(Date.now() / 1000), F.provider.id);
  F.run('UPDATE organizations SET sso_only = 1 WHERE id = ?', F.org);
});

test('the right directory password alone writes nothing: no membership, no adoption', async () => {
  const before = F.q1('SELECT auth_provider, provider_id, password_hash FROM users WHERE id = ?', LOCAL.id);
  const r = await F.login('pat@acme.test', USER_PW);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.mfa_required, true);
  assert.equal(r.body.passkey, false, 'a passkey cannot finish a deferred directory sign-in');
  assert.equal(F.q1('SELECT 1 AS x FROM organization_members WHERE organization_id = ? AND user_id = ?', F.org, LOCAL.id), undefined,
    'no membership row from the password alone');
  assert.deepEqual(F.q1('SELECT auth_provider, provider_id, password_hash FROM users WHERE id = ?', LOCAL.id), before,
    'the account was not adopted or re-pointed');
  assert.equal(F.q1("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'org_sso_joined'").n, 0);

  // A wrong code changes nothing either.
  const bad = await F.api('/api/auth/totp/verify', F.json({ mfa_token: r.body.mfa_token, code: '000000' }));
  assert.equal(bad.status, 401);
  assert.equal(F.q1('SELECT 1 AS x FROM organization_members WHERE organization_id = ? AND user_id = ?', F.org, LOCAL.id), undefined);

  // The passkey second step refuses this token rather than skip the deferred writes.
  const pk = await F.api('/api/auth/passkeys/mfa/options', F.json({ mfa_token: r.body.mfa_token }));
  assert.equal(pk.status, 401);

  // With the code, the sign-in finishes: adopted, joined, and a session.
  const ok = await F.api('/api/auth/totp/verify', F.json({ mfa_token: r.body.mfa_token, code: RECOVERY[0] }));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.ok(ok.body.token);
  const after = F.q1('SELECT auth_provider, provider_id, password_hash FROM users WHERE id = ?', LOCAL.id);
  assert.equal(after.auth_provider, F.provider.slug);
  assert.ok(after.provider_id);
  assert.equal(after.password_hash, null, 'adopted (the organization requires its directory)');
  assert.ok(F.q1('SELECT 1 AS x FROM organization_members WHERE organization_id = ? AND user_id = ?', F.org, LOCAL.id), 'joined after the code');
});

test('a token whose provider has gone is refused at the second step', async () => {
  const r = await F.login('pat@acme.test', USER_PW);
  assert.equal(r.body.mfa_required, true);
  F.run('UPDATE org_sso_providers SET enabled = 0 WHERE id = ?', F.provider.id);
  const v = await F.api('/api/auth/totp/verify', F.json({ mfa_token: r.body.mfa_token, code: RECOVERY[1] }));
  assert.equal(v.status, 401);
  assert.ok(!v.body.token);
});
