'use strict';

/*
 * The Activity page printed named audit events verbatim: "Ada Admin release:playlist" with details
 * '{"playlist_id":"d55c...","source":"dashboard","submission_id":null,"changed":true}', in every UI
 * language. frontend/js/components/activity-format.js turns the action into a translated phrase and
 * the details into "key: value" text; views/activity.js escapes what it gets back.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'js');
const I18N = path.join(FRONTEND, 'i18n');
const LOCALES = fs.readdirSync(I18N).filter((f) => /^[a-z]{2}\.js$/.test(f)).map((f) => f.slice(0, 2));

const load = (lang) => import(pathToFileURL(path.join(I18N, `${lang}.js`)).href).then((m) => m.default);
const fmt = () => import(pathToFileURL(path.join(FRONTEND, 'components', 'activity-format.js')).href);
const tFor = (dict, en) => (k) => dict[k] ?? en[k] ?? k;

const NEW_KEY = /^activity\.(ev_verb|area|ev)\./;

test('every locale has every activity event label English has', async () => {
  assert.equal(LOCALES.length, require('../lib/account-prefs').LANGUAGES.length);
  const en = await load('en');
  const keys = Object.keys(en).filter((k) => NEW_KEY.test(k));
  assert.ok(keys.length > 50, `en defines the event labels (${keys.length})`);
  for (const lang of LOCALES) {
    const d = await load(lang);
    const missing = keys.filter((k) => typeof d[k] !== 'string' || !d[k].trim());
    assert.deepEqual(missing, [], `${lang}.js is missing activity event labels`);
    if (lang !== 'en') {
      const same = keys.filter((k) => d[k] === en[k] && !/BI|SCIM|Wi-Fi|plugin|playlist|passkey|experiment|invitation|password|Experiment|Playlist|Passkey|Plugin/i.test(en[k]));
      assert.ok(same.length < keys.length / 4, `${lang}.js looks untranslated: ${same.slice(0, 5).join(', ')}`);
    }
  }
});

test('named events read as phrases, not ids, in English', async () => {
  const { formatEvent, isEventAction } = await fmt();
  const en = await load('en');
  const t = tFor(en, en);
  assert.equal(formatEvent('data_source.create', t), 'created data source');
  assert.equal(formatEvent('release:playlist', t), 'published playlist');
  assert.equal(formatEvent('release:slide_deck', t), 'published slide deck');
  assert.equal(formatEvent('member_group_created', t), 'created member group');
  assert.equal(formatEvent('workspace:invite_created', t), 'created invitation');
  assert.equal(formatEvent('curbside_staff_link_rotated', t), 'renewed curbside staff link');
  assert.equal(formatEvent('auth:login_success', t), 'signed in');
  // These two have a whole label now (verify5-4); the fallback rules are checked on names without one.
  assert.equal(formatEvent('org:renamed', t), 'renamed the organization');
  assert.equal(formatEvent('workspace_os_update_policy', t), 'changed the OS update policy');
  // 'org:renamed' before it had one: the namespace was the only thing left to name.
  assert.equal(formatEvent('org:renamed', (k) => (k === 'activity.ev.org_renamed' ? k : t(k))), 'renamed org');
  assert.equal(formatEvent('workspace:renamed', t), 'renamed workspace');
  // A verb-like word inside a name is not the verb.
  assert.equal(formatEvent('workspace_os_update_frob', t), 'workspace os update frob');
  // Never raw punctuation, whatever the name.
  for (const a of ['trust.import_done', 'corporate.fill.create', 'a:b.c_d', 'constructor', '__proto__.x']) {
    assert.doesNotMatch(formatEvent(a, t), /[.:_]/, a);
  }
  assert.equal(isEventAction('POST /api/playlists'), false);
  assert.equal(isEventAction('release:playlist'), true);
});

test('and in another language', async () => {
  const { formatEvent } = await fmt();
  const en = await load('en');
  const de = await load('de');
  const t = tFor(de, en);
  assert.equal(formatEvent('data_source.create', t), `${de['activity.verb_created']} ${de['activity.area.data_source']}`);
  assert.equal(formatEvent('release:playlist', t), `${de['activity.ev_verb.published']} ${de['activity.area.playlist']}`);
});

test('JSON details become key: value text; other details stay as written', async () => {
  const { formatDetails } = await fmt();
  assert.equal(formatDetails('{"playlist_id":"d55c","source":"dashboard","submission_id":null,"changed":true}'),
    'playlist id: d55c, source: dashboard, changed: true');
  assert.equal(formatDetails('{"id":"ds_1","type":"table","slug":"menu_prices"}'), 'id: ds_1, type: table, slug: menu_prices');
  assert.equal(formatDetails('type: shell, status: sent'), 'type: shell, status: sent');
  assert.equal(formatDetails('{not json'), '{not json');
  assert.equal(formatDetails(null), '');
  assert.ok(formatDetails(JSON.stringify({ note: 'x'.repeat(500) })).length < 140, 'a long value is cut');
  // Plain text out: escaping is the page's job, so markup survives as text for esc().
  assert.equal(formatDetails('{"name":"<img src=x onerror=alert(1)>"}'), 'name: <img src=x onerror=alert(1)>');
});

test('the Activity page escapes the formatted details and uses the event wording', () => {
  const src = fs.readFileSync(path.join(FRONTEND, 'views', 'activity.js'), 'utf8');
  assert.match(src, /\$\{esc\(formatDetails\(item\.details\)\)\}/);
  assert.doesNotMatch(src, /\$\{esc\(item\.details\)\}/, 'raw details are no longer printed');
  assert.match(src, /isEventAction\(action\) \? formatEvent\(action, t\) : null;/);
  assert.match(src, /\$\{esc\(eventLabel\(item\.action\) \|\| formatAction\(item\.action, failed\)\)\}/);
});
