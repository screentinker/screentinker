'use strict';

// Dashboard language and theme saved on the account (lib/account-prefs.js, users.language/theme).
// The server's lists must match what the dashboard can actually show: a language the server accepts
// but the dashboard lacks would be applied as a no-op forever, and one the dashboard has but the
// server refuses could never be saved.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const prefs = require('../lib/account-prefs');

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'js');

test('server language list matches the dashboard i18n registry', () => {
  const src = fs.readFileSync(path.join(FRONT, 'i18n.js'), 'utf8');
  const m = src.match(/const registry = \{([^}]+)\}/);
  assert.ok(m, 'registry literal found');
  const codes = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  assert.deepEqual([...codes].sort(), [...prefs.LANGUAGES].sort());
});

test('server theme list matches the dashboard themes', () => {
  const src = fs.readFileSync(path.join(FRONT, 'lib', 'themes.js'), 'utf8');
  const ids = [...src.matchAll(/\{ id: '([a-z-]+)'/g)].map((x) => x[1]);
  assert.deepEqual([...ids].sort(), [...prefs.THEMES].sort());
});

test('pick: absent leaves alone, empty/null clears, unknown or non-string is ignored', () => {
  assert.deepEqual(prefs.pickLanguage(undefined), { set: false });
  assert.deepEqual(prefs.pickLanguage(null), { set: true, value: null });
  assert.deepEqual(prefs.pickLanguage(''), { set: true, value: null });
  assert.deepEqual(prefs.pickLanguage('DA'), { set: true, value: 'da' });
  assert.deepEqual(prefs.pickLanguage('klingon'), { set: false });
  assert.deepEqual(prefs.pickLanguage(['da']), { set: false });
  assert.deepEqual(prefs.pickTheme('light'), { set: true, value: 'light' });
  assert.deepEqual(prefs.pickTheme('<script>'), { set: false });
});

test('readPrefs: an unknown stored value reads as not chosen', () => {
  assert.deepEqual(prefs.readPrefs({ language: 'da', theme: 'light' }), { language: 'da', theme: 'light' });
  assert.deepEqual(prefs.readPrefs({ language: 'xx', theme: 'neon' }), { language: null, theme: null });
  assert.deepEqual(prefs.readPrefs(null), { language: null, theme: null });
});

test('dashboard wiring: applied from /me, saved from the language select and theme picker', () => {
  const app = fs.readFileSync(path.join(FRONT, 'app.js'), 'utf8');
  assert.match(app, /localStorage\.setItem\('user', JSON\.stringify\(fresh\)\);\s*\/\/[^\n]*\n\s*applyAccountPrefs\(fresh\);/);
  // QA pass 4 (ui4-5): Settings and the language button share one picker (components/language-menu.js).
  assert.match(fs.readFileSync(path.join(FRONT, 'views', 'settings.js'), 'utf8'), /bindLanguagePicker\(langSelect, \(lang\) => \{[^}]*applyLanguage\(lang\);/);
  assert.match(fs.readFileSync(path.join(FRONT, 'components', 'language-menu.js'), 'utf8'), /setLanguage\(lang\);\s*saveAccountPref\('language', getLanguage\(\)\);/);
  assert.match(fs.readFileSync(path.join(FRONT, 'components', 'theme-picker.js'), 'utf8'), /saveAccountPref\('theme', setTheme\(b\.dataset\.themeId\)\)/);
  const lib = fs.readFileSync(path.join(FRONT, 'lib', 'account-prefs.js'), 'utf8');
  assert.match(lib, /if \(!token\) return;/, 'signed out, nothing is sent');
});

test('two quick choices that arrive in the wrong order: the account ends with the newest', async () => {
  // The real module, with its three imports replaced.
  let src = fs.readFileSync(path.join(FRONT, 'lib', 'account-prefs.js'), 'utf8');
  src = src.replace(/^import .*$/gm, '') + '\nexport const _state = localChoice;';
  const sent = [];
  const account = {};
  globalThis.__prefs = {
    api: { saveMyPrefs: (d) => new Promise((ok) => sent.push({ d, land: () => { Object.assign(account, d); ok({}); } })) },
    lang: 'en',
  };
  globalThis.localStorage = { getItem: (k) => (k === 'token' ? 't' : null), setItem() {} };
  try {
    const head = 'const { api } = globalThis.__prefs; const getLanguage = () => globalThis.__prefs.lang; const setLanguage = (l) => { globalThis.__prefs.lang = l; }; const currentTheme = () => "x"; const setTheme = () => {};\n';
    const m = await import('data:text/javascript,' + encodeURIComponent(head + src));
    const tick = () => new Promise((r) => setImmediate(r));

    // One choice is sent once.
    m.saveAccountPref('language', 'fr');
    assert.equal(sent.length, 1);
    sent[0].land(); await tick();
    assert.equal(sent.length, 1);
    assert.equal(m._state.language.pending, false);

    // Two at once; the first arrives last.
    m.saveAccountPref('language', 'de'); m.saveAccountPref('language', 'en');
    assert.deepEqual(sent.slice(1).map((x) => x.d.language), ['de', 'en'], 'both are sent at once');
    globalThis.__prefs.lang = 'en';
    sent[2].land(); await tick();
    assert.equal(m._state.language.pending, true, 'not settled while one is under way');
    sent[1].land(); await tick();
    assert.equal(account.language, 'de', 'the wrong order');
    m.applyAccountPrefs({ language: 'de' });
    assert.equal(globalThis.__prefs.lang, 'en', 'a late /me does not switch the page back');
    assert.equal(sent.length, 4, 'the newest is sent once more');
    sent[3].land(); await tick();
    assert.equal(account.language, 'en');
    assert.equal(sent.length, 4, 'and that is the end of it');
    assert.equal(m._state.language.pending, false);
  } finally { delete globalThis.__prefs; delete globalThis.localStorage; }
});
