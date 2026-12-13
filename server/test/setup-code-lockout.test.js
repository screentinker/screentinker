'use strict';

/*
 * The setup-code lockout is per client address with a ceiling for the whole server
 * (lib/setup-code.js). It used to be one counter for every source, so one stranger sending ten
 * wrong codes locked the owner out of first-run setup. In process, so the per-route rate limits
 * (which also answer 429) do not hide which control refused.
 */
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-setup-lock-'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
process.env.ST_SETUP_CODE = 'LOCK-TEST-CODE-77';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const setup = require('../lib/setup-code');

const RIGHT = 'LOCK-TEST-CODE-77';
setup.prepare({ log: () => {} });

test('ten wrong codes lock that address only; another address still gets in', () => {
  setup.resetLockout();
  const logged = [];
  const log = (l) => logged.push(l);
  for (let i = 0; i < setup.IP_MAX_FAILS; i++) {
    assert.equal(setup.check('WRONG-' + i, { ip: '203.0.113.5', log }).status, 403);
  }
  const locked = setup.check(RIGHT, { ip: '203.0.113.5', log });
  assert.equal(locked.status, 429, 'the address that guessed waits, even with the right code');
  assert.equal(locked.body.code, 'setup_code_locked');
  assert.equal(setup.check(RIGHT, { ip: '198.51.100.9', log }), null, 'the owner elsewhere is not locked out');
  assert.equal(logged.filter((l) => l.startsWith('[setup] wrong setup code from 203.0.113.5')).length, setup.IP_MAX_FAILS);
  assert.equal(logged.filter((l) => l.startsWith('[setup] LOCKED: 10 wrong setup codes from 203.0.113.5')).length, 1);
  assert.ok(!logged.some((l) => l.includes('WRONG-') || l.includes(RIGHT)), 'the code is never logged');
});

test('the lock ends after 15 minutes', () => {
  setup.resetLockout();
  const t0 = Date.now();
  for (let i = 0; i < setup.IP_MAX_FAILS; i++) setup.check('x', { ip: '203.0.113.6', now: t0, log: () => {} });
  assert.equal(setup.check(RIGHT, { ip: '203.0.113.6', now: t0 + 60_000, log: () => {} }).status, 429);
  assert.equal(setup.check(RIGHT, { ip: '203.0.113.6', now: t0 + 15 * 60_000 + 1, log: () => {} }), null);
});

test('wrong codes from many addresses hit the server-wide ceiling', () => {
  setup.resetLockout();
  const logged = [];
  const t0 = Date.now();
  for (let i = 0; i < setup.GLOBAL_MAX_FAILS; i++) {
    setup.check('x', { ip: `10.0.${i >> 8}.${i & 255}`, now: t0, log: (l) => logged.push(l) });
  }
  assert.equal(setup.check(RIGHT, { ip: '198.51.100.10', now: t0, log: () => {} }).status, 429, 'brute force from many addresses is still stopped');
  assert.equal(logged.filter((l) => l.includes('LOCKED for every address')).length, 1);
  setup.resetLockout();
});
