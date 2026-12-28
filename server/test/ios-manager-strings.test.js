'use strict';

// The iPhone/iPad Manager (ios-manager/) says what the Android Manager says, in the same eleven
// languages: its Localizable.strings are generated from android-admin's strings.xml by
// ios-manager/scripts/strings-from-android.py. These checks run without a Mac:
//   - every language has exactly the same keys as English;
//   - every L("key") the Swift code uses exists;
//   - placeholders survived the conversion (no Android %1$s / %1$d left, the same set per language).
// CI's macOS job also runs the generator with --check, so a change to strings.xml without a
// regenerate fails there.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const RES = path.join(ROOT, 'ios-manager', 'Shared', 'Resources');
const LANGS = ['en', 'ar', 'de', 'es', 'fr', 'hi', 'it', 'ja', 'nl', 'pt', 'zh-Hans'];

function parseStrings(file) {
  const out = new Map();
  const re = /^"((?:[^"\\]|\\.)*)"\s*=\s*"((?:[^"\\]|\\.)*)";\s*$/;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = re.exec(line);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

function placeholders(s) {
  return (s.match(/%\d+\$(@|ld)/g) || []).sort().join(',');
}

const tables = Object.fromEntries(LANGS.map((l) => [l, parseStrings(path.join(RES, `${l}.lproj`, 'Localizable.strings'))]));

test('every language has the same keys as English', () => {
  const en = [...tables.en.keys()].sort();
  assert.ok(en.length > 60, `English has ${en.length} keys`);
  for (const l of LANGS) assert.deepEqual([...tables[l].keys()].sort(), en, l);
});

test('every L("key") in the Swift code exists', () => {
  const used = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.swift')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/\bL\("([a-z0-9_]+)"/g)) used.add(m[1]);
    }
  };
  walk(path.join(ROOT, 'ios-manager'));
  assert.ok(used.size > 40);
  for (const k of used) assert.ok(tables.en.has(k), `missing key ${k}`);
});

test('placeholders are converted and the same in every language', () => {
  for (const [k, v] of tables.en) {
    for (const l of LANGS) {
      const s = tables[l].get(k);
      assert.doesNotMatch(s, /%\d+\$[sd]/, `${l} ${k} still has an Android placeholder`);
      assert.equal(placeholders(s), placeholders(v), `${l} ${k}`);
    }
  }
});
