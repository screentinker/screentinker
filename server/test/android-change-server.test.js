'use strict';

/*
 * #963: changing the server URL from the Android player's own Settings menu.
 *
 * The dialog cleared the credentials and opened the pairing screen, but never saved the new URL.
 * ProvisioningActivity starts WebSocketService at once, and its connect() reads config.serverUrl,
 * so the app reconnected to the OLD server. That server recognised the fingerprint, re-paired the
 * device and sent it back to the playlist: the PIN flashed up and was gone. The dashboard path
 * (set_server_url) saved the URL first, which is why it always worked.
 *
 * This pins the order in the Kotlin source: save the URL, then hand off.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ANDROID = path.join(__dirname, '..', '..', 'android', 'app', 'src', 'main', 'java', 'com', 'remotedisplay', 'player');
const read = (rel) => fs.readFileSync(path.join(ANDROID, rel), 'utf8');

function body(src, signature) {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, `${signature} exists`);
  // The function runs until the next top-level `private fun` / `fun` of the class.
  const next = src.slice(start + signature.length).search(/\n    (private |internal |override )?fun /);
  return next < 0 ? src.slice(start) : src.slice(start, start + signature.length + next);
}

test('⚠️ the on-device change saves the new URL before it opens the pairing screen', () => {
  const fn = body(read('MainActivity.kt'), 'private fun showChangeServerDialog(');
  const save = fn.indexOf('config.serverUrl = url');
  const clear = fn.indexOf('config.clearDeviceCredentials()');
  const handOff = fn.indexOf('navigateToProvisioning(url)');
  assert.ok(clear >= 0, 'credentials are still cleared');
  assert.ok(save >= 0, 'the new URL is saved to config.serverUrl');
  assert.ok(handOff >= 0, 'it still hands off to provisioning');
  assert.ok(save < handOff, 'saved BEFORE the hand-off, or the service reconnects to the old server');
});

test('the dashboard path still saves before it reconnects (the reference behaviour)', () => {
  const svc = read('service/WebSocketService.kt');
  const save = svc.indexOf('config.serverUrl = newUrl');
  assert.ok(save >= 0, 'set_server_url saves the new URL');
  assert.ok(svc.indexOf('connect(newUrl)', save) > save, 'and connects to it after saving');
});
