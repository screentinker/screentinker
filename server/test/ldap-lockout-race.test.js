'use strict';

/*
 * #993 review: the lockout must not be check-then-act.
 *
 * Ten parallel wrong passwords for one address used to all see "0 failures", and all ten binds
 * reached the customer's directory, which then locked the real account. Now an attempt is counted
 * before the directory is asked and only one may be in flight per account, so no burst, however
 * parallel, gets more than max_attempts binds through. Counted at the (fake) directory itself.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startLdapServer } = require('./helpers/ldap-server-fixture');
const { USER_DN } = require('./helpers/fake-ldap');

const INVALID = { error: 'Invalid email or password', code: 'invalid_credentials' };
let F;

before(async () => {
  // Each wrong bind takes 300 ms at the directory, so the parallel requests really overlap.
  F = await startLdapServer({ prefix: 'ldap-race-', bindDelayMs: 300, provider: { max_attempts: 3, window_minutes: 30 } });
});
after(() => { if (F) F.stop(); });

test('parallel wrong passwords: at most max_attempts binds ever reach the directory', async () => {
  const burst = await Promise.all(Array.from({ length: 6 }, (_, i) => F.login('pat@acme.test', `wrong-${i}`)));
  for (const r of burst) {
    assert.equal(r.status, 401);
    assert.deepEqual(r.body, INVALID, 'every refusal looks the same, including the ones never sent');
  }
  const userBinds = () => F.dir.userBinds.filter((b) => b.dn === USER_DN).length;
  assert.ok(userBinds() <= 1, `one in flight at a time: ${userBinds()} binds from a burst of 6`);

  // And sequentially, until the limit: the directory never sees more than 3 for this account.
  for (let i = 0; i < 4; i++) {
    const r = await F.login('pat@acme.test', `wrong-again-${i}`);
    assert.deepEqual(r.body, INVALID);
  }
  assert.ok(userBinds() <= 3, `${userBinds()} binds reached the directory, the limit is 3`);
  assert.equal(userBinds(), 3, 'and the limit is actually reached, not undercounted');
  assert.ok(F.q1("SELECT 1 AS x FROM activity_log WHERE action = 'auth:login_locked'"), 'the lock is audited');
});
