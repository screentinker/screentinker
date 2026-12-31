'use strict';

/*
 * The Android player's name on the device, pinned in its source (the label needs a build to see).
 *
 * #1374 renamed the app to ScreenTinker in strings.xml (app_name, in every locale), but the manifest
 * still hardcoded android:label="RemoteDisplay" and nothing read app_name. So 3.6.1 still showed
 * RemoteDisplay in the launcher, in Settings > Apps and in Settings > Accessibility (the accessibility
 * service has no label of its own and inherits the application's), while the docs and the dashboard's
 * power note told people to look for ScreenTinker.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RES = path.join(__dirname, '..', '..', 'android', 'app', 'src', 'main', 'res');
const manifest = fs.readFileSync(path.join(__dirname, '..', '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');

test('the application label is app_name, not a hardcoded name', () => {
  const app = manifest.match(/<application\b[^>]*>/);
  assert.ok(app, 'the <application> tag is found');
  assert.match(app[0], /android:label="@string\/app_name"/);
});

test('no component sets a label other than app_name (it would show instead)', () => {
  const labels = [...manifest.matchAll(/android:label\s*=\s*["']([^"']*)["']/g)].map((m) => m[1]);
  assert.deepEqual(labels.filter((l) => l !== '@string/app_name'), []);
});

test('the accessibility service inherits that label', () => {
  const service = manifest.match(/<service\b[^>]*PowerAccessibilityService[\s\S]*?<\/service>/);
  assert.ok(service, 'the accessibility service is declared');
  assert.doesNotMatch(service[0], /android:label=/);
});

test('app_name is ScreenTinker in every locale that sets it', () => {
  const dirs = fs.readdirSync(RES).filter((d) => d === 'values' || d.startsWith('values-'));
  const seen = [];
  for (const d of dirs) {
    const file = path.join(RES, d, 'strings.xml');
    if (!fs.existsSync(file)) continue;
    const m = fs.readFileSync(file, 'utf8').match(/<string\s+name="app_name"[^>]*>([^<]*)<\/string>/);
    if (!m) continue;
    seen.push(d);
    assert.equal(m[1], 'ScreenTinker', `${d}/strings.xml`);
  }
  assert.ok(seen.includes('values'), 'the default values/strings.xml sets app_name');
});
