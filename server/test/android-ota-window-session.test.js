'use strict';

/*
 * #1376, pinned in the Android player's source (UpdateChecker needs a device to run; the window's own
 * logic is unit-tested in OtaInstallWindowTest.kt).
 *
 * tryPackageInstaller abandons our leftover sessions before it creates the new one, and each abandoned
 * session answers INSTALL_FAILED_ABORTED. The receiver closed the accessibility auto-confirm window on
 * ANY final result, so that answer closed the window the new session had just opened, and its install
 * dialog was never confirmed. Only the result of the session the window belongs to may close it.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = (p) => fs.readFileSync(path.join(__dirname, '..', '..', 'android/app/src/main/java/com/remotedisplay/player', p), 'utf8');
const checker = src('service/UpdateChecker.kt');

test('#1376: the new session is bound to the window after the leftovers are abandoned and before commit', () => {
  const body = checker.slice(checker.indexOf('private fun tryPackageInstaller('), checker.indexOf('private fun apkVersionName('));
  const abandon = body.indexOf('installer.abandonSession(s.sessionId)');
  const create = body.indexOf('sessionId = installer.createSession(params)');
  const bind = body.indexOf('OtaInstallWindow.bindSession(sessionId)');
  const commit = body.indexOf('session.commit(');
  assert.ok(abandon > 0 && create > abandon, 'leftovers are abandoned before the new session is created');
  assert.ok(bind > create, 'the window is bound to the session just created');
  assert.ok(commit > bind, 'and bound before commit, so its result is recognised');
});

test('#1376: a final result closes the window only for its own session', () => {
  const receiver = checker.slice(checker.indexOf('private fun ensureInstallReceiver()'), checker.indexOf('fun startPeriodicCheck()'));
  assert.doesNotMatch(receiver, /OtaInstallWindow\.disarm\(\)/, 'no result closes the window whatever session it is for');
  assert.match(receiver, /STATUS_SUCCESS -> \{ closeWindowFor\(intent\)/);
  assert.match(receiver, /else -> \{ closeWindowFor\(intent\)/);
  assert.match(receiver, /getIntExtra\(android\.content\.pm\.PackageInstaller\.EXTRA_SESSION_ID, OtaInstallWindow\.NO_SESSION\)/);
  assert.match(receiver, /OtaInstallWindow\.disarmFor\(sid\)/);
});

test('a pushed APK still closes the window before it installs (GHSA-rvxj 3.2)', () => {
  assert.match(checker, /if \(ownOta\) OtaInstallWindow\.arm\(\) else OtaInstallWindow\.disarm\(\)/);
});
