'use strict';

// #1167 lib/apk-ota-failure.js: reading the failure from a log line and from ota-status, and when
// a stored failure is still current.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const f = require('../lib/apk-ota-failure');

test('failureFromLog: only the ota tag and the signature line', () => {
  const line = 'Force update: 3.3.2 not installed — APK is signed by a different key than the installed app (downloaded 30061367 bytes)';
  assert.deepEqual(f.failureFromLog('ota', line), { code: 'signature_mismatch', version: '3.3.2' });
  assert.equal(f.failureFromLog('other', line), null);
  assert.equal(f.failureFromLog('ota', 'Force update: 3.3.2 not installed — server returned HTTP 404 for the APK'), null);
  assert.deepEqual(f.failureFromLog('ota', 'APK is signed by a different key than the installed app'), { code: 'signature_mismatch', version: null });
  assert.equal(f.failureFromLog('ota', null), null);
});

test('failureFromStatus: absent says nothing, null clears, unknown codes and bad versions are dropped', () => {
  assert.equal(f.failureFromStatus({ ota_status: 'none' }), undefined);
  assert.equal(f.failureFromStatus(null), undefined);
  assert.equal(f.failureFromStatus({ ota_failure: null }), null);
  assert.equal(f.failureFromStatus({ ota_failure: 'rm -rf' }), undefined);
  assert.deepEqual(f.failureFromStatus({ ota_failure: 'signature_mismatch', ota_failure_version: '3.3.2' }), { code: 'signature_mismatch', version: '3.3.2' });
  assert.deepEqual(f.failureFromStatus({ ota_failure: 'signature_mismatch', ota_failure_version: '<b>' }), { code: 'signature_mismatch', version: null });
});

test('currentFailure: shown while the screen runs an older app', () => {
  const row = { ota_failure: 'signature_mismatch', ota_failure_version: '3.3.2', ota_failure_at: 100 };
  assert.deepEqual(f.currentFailure({ ...row, app_version: '3.3.1' }), { code: 'signature_mismatch', version: '3.3.2', at: 100 });
  assert.equal(f.currentFailure({ ...row, app_version: '3.3.2' }), null);
  assert.equal(f.currentFailure({ ...row, app_version: 'v3.4.0' }), null);
  assert.ok(f.currentFailure({ ...row, app_version: 'debug-build' }), 'an unreadable version still shows it');
  assert.ok(f.currentFailure({ ...row, ota_failure_version: null, app_version: '9.9.9' }), 'no version: always current');
  assert.equal(f.currentFailure({ ota_failure: 'other' }), null);
  assert.equal(f.currentFailure(null), null);
});
