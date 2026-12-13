'use strict';

/*
 * lib/env-flag.js is the one reading of an on/off environment variable. SELF_HOSTED used to be
 * on only for the exact string "true", so SELF_HOSTED=1 quietly ran the hosted mode (no first-run
 * setup code). These pin the spellings, and that config.js reads its flags through it.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { envFlag, recognised, unrecognised } = require('../lib/env-flag');

test('on: 1 / true / yes / on in any case; off: everything else', () => {
  for (const v of ['1', 'true', 'TRUE', 'True', 'yes', 'Yes', 'on', 'ON', ' true ']) assert.equal(envFlag(v), true, v);
  for (const v of [undefined, null, '', '0', 'false', 'no', 'off', 'ture', '2', 'enabled']) assert.equal(envFlag(v), false, String(v));
});

test('recognised() tells a typo from an off value', () => {
  for (const v of [undefined, '', '0', 'false', 'No', 'OFF', '1', 'yes']) assert.equal(recognised(v), true, String(v));
  for (const v of ['ture', 'enabled', '2', 'y']) assert.equal(recognised(v), false, v);
  assert.deepEqual(unrecognised(['A', 'B', 'C'], { A: 'true', B: 'nope' }), ['B']);
});

test('config.js and the hosted-mode email gates read flags through it, not by exact string', () => {
  const root = path.join(__dirname, '..');
  const cfg = fs.readFileSync(path.join(root, 'config.js'), 'utf8');
  assert.match(cfg, /selfHosted: envFlag\(process\.env\.SELF_HOSTED\)/);
  assert.doesNotMatch(cfg, /process\.env\.SELF_HOSTED === 'true'/);
  for (const f of ['services/activationNudge.js', 'services/renewalReminder.js', 'services/dunning.js', 'services/trialExpiry.js', 'services/feedback-digest.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, f), 'utf8'), /HOSTED_INSTANCE === 'true'/, f);
  }
});
