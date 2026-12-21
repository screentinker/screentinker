'use strict';

/*
 * QA pass 6 friction, the dashboard side (static checks; the server halves are in
 * qa6-group-export.test.js and pair-lockout-keys.test.js):
 *   - an imported video wall's waiting panels get "Pair a player" on the wall card,
 *   - the emergency banner counts an organization-wide drill's screens in every workspace,
 *   - a screen whose language a head office playlist overrides gets a hint on the Translate page,
 *   - every new string is in all locale files.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FE = path.join(__dirname, '..', '..', 'frontend', 'js');
const read = (p) => fs.readFileSync(path.join(FE, p), 'utf8');

test('the wall card offers Pair a player for each waiting panel', () => {
  const src = read('views/dashboard.js');
  const card = src.slice(src.indexOf('function renderWallCard('), src.indexOf('function wallWaitingStrip('));
  assert.match(card, /\$\{wallWaitingStrip\(members\)\}/, 'the wall card renders the strip');
  const strip = src.slice(src.indexOf('function wallWaitingStrip('), src.indexOf('function getGroupPlaylistLabel('));
  assert.match(strip, /waitingScreens\.some\(\(w\) => w\.id === m\.device_id\)/);
  assert.match(strip, /data-pair-waiting="\$\{esc\(m\.device_id\)\}"/, 'wired by the same handler as a screen card');
  assert.match(strip, /\$\{esc\(m\.device_name\)\}/, 'the panel name is escaped');
});

test('the emergency banner and card count an organization-wide drill across its workspaces', () => {
  const em = read('components/emergency-now.js');
  assert.match(em, /export function liveCountText\(st\)/);
  assert.match(em, /org\.workspaces > 1\) return tn\('emergency_now\.live_org', org\.screens \|\| 0, \{ workspaces: org\.workspaces \}\)/);
  assert.match(em, /strong\.textContent = liveCountText\(st\)/);
  assert.match(read('views/alerts.js'), /\[liveCountText\(st\), liveSummary\(live\)\]/);
});

test('the Translate page hints when head office overrides a screen language', () => {
  assert.match(read('views/translate.js'), /s\.head_office \? `<p[^`]*data-head-office-hint[^`]*\$\{esc\(t\('translate\.screen_head_office'\)\)\}/);
});

test('the new strings are in every locale', () => {
  const dir = path.join(FE, 'i18n');
  const files = fs.readdirSync(dir).filter((f) => /^[a-z]{2}\.js$/.test(f));
  assert.equal(files.length, require('../lib/account-prefs').LANGUAGES.length);
  for (const f of files) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const k of ['emergency_now.live_org_one', 'emergency_now.live_org_other', 'translate.screen_head_office']) {
      assert.ok(s.includes(`'${k}':`), `${f} has ${k}`);
    }
    assert.ok(/'emergency_now\.live_org_other': "[^"]*\{n\}[^"]*\{workspaces\}|'emergency_now\.live_org_other': "[^"]*\{workspaces\}[^"]*\{n\}/.test(s), `${f} keeps both placeholders`);
  }
});
