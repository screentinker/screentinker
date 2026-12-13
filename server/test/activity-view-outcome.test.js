'use strict';

/*
 * THE ACTIVITY PAGE SAYS WHAT HAPPENED, NOT WHAT WAS ASKED.
 *
 * The activity log records every mutating request with the status it finished with
 * (activity_log.status_code). The page rendered each row from the request alone: "POST
 * /api/widgets" became "created widget" whether the server answered 201 or 400, and a pairing
 * attempt with a wrong code read "device paired". An administrator reading the trail saw things
 * created that do not exist.
 *
 * The invariant: a row whose request was refused or failed (status 400 and up) is worded as an
 * attempt, carries its status, and does not show the request's own summary as if it were a
 * result. Rows that succeeded, and rows from before the status was recorded, read as before.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', 'frontend', 'js');
const view = fs.readFileSync(path.join(ROOT, 'views', 'activity.js'), 'utf8');
const en = fs.readFileSync(path.join(ROOT, 'i18n', 'en.js'), 'utf8');

// The pure part of the view, lifted out and run: status -> did it complete, and the verb table.
// With `dict` (a locale's strings), t() answers with real text, as the page does.
function load(dict = null) {
  const m = /\/\/ <outcome>([\s\S]*?)\/\/ <\/outcome>/.exec(view);
  assert.ok(m, 'the view marks its outcome helpers');
  const keys = [];
  const t = (k, vars) => {
    keys.push(k);
    if (dict) { assert.ok(Object.prototype.hasOwnProperty.call(dict, k), `${k} has text`); return dict[k]; }
    return k + (vars ? JSON.stringify(vars) : '');
  };
  const api = new Function('t', m[1] + '\nreturn { notCompleted, formatAction };')(t);
  return { ...api, keys };
}

test('a status of 400 and up means the action did not complete; anything else reads as before', () => {
  const { notCompleted } = load();
  for (const code of [400, 401, 403, 404, 409, 413, 429, 500, 503]) assert.equal(notCompleted({ status_code: code }), true, String(code));
  for (const code of [200, 201, 204, 302, 304, null, undefined, 0, '']) assert.equal(notCompleted({ status_code: code }), false, String(code));
});

test('a refused create, update or delete is worded as an attempt', () => {
  const { formatAction } = load();
  assert.match(formatAction('POST /api/widgets/', false), /^activity\.verb_created /);
  assert.match(formatAction('POST /api/widgets/', true), /^activity\.verb_create_failed /);
  assert.match(formatAction('PUT /api/schedules/:id', true), /^activity\.verb_update_failed /);
  assert.match(formatAction('DELETE /api/content/:id', true), /^activity\.verb_delete_failed /);
});

test('a refused pairing does not read "paired"', () => {
  const { formatAction } = load();
  const refused = formatAction('POST /api/provision/pair', true);
  assert.doesNotMatch(refused, /paired/, 'no "paired" wording on a refused attempt');
  assert.match(refused, /^activity\.verb_create_failed /, 'it is an attempt');
  // (The row's own summary, "device paired", is the details line, which a failed row does not show.)
});

test('the row uses the outcome: wording, a visible status, and no request summary posing as a result', () => {
  assert.match(view, /const failed = notCompleted\(item\)/);
  assert.match(view, /formatAction\(item\.action, failed\)/);
  assert.match(view, /failed \? [\s\S]{0,200}activity\.not_completed/, 'a failed row shows its status');
  assert.match(view, /item\.details && !failed/, 'and not the request summary');
});

test('every new string has English text', () => {
  for (const k of ['activity.verb_create_failed', 'activity.verb_update_failed', 'activity.verb_delete_failed', 'activity.not_completed']) {
    assert.ok(en.includes(`'${k}':`), k);
  }
});

// The locale files are `export default { ... }`; evaluate the object literal.
// zh.js starts from `...en` (an import), so en is passed in.
function locale(lang) {
  const src = fs.readFileSync(path.join(ROOT, 'i18n', `${lang}.js`), 'utf8');
  const body = src.replace(/^import en from '\.\/en\.js';$/m, '').replace(/^[\s\S]*?export default/m, 'return');
  return new Function('en', body)(lang === 'en' ? null : locale('en'));
}

/*
 * QA pass 4 (ui4-3): the page showed 'created schedules/' and 'updated walls/:id/devices': the
 * verb replacement ate the slash every noun replacement looked for, so none ever matched. These are
 * the actions as the server logs them (`${method} ${baseUrl}${route.path}`), and what a person
 * reads for each.
 */
test('the raw request actions read as words, not route templates', () => {
  const { formatAction } = load(locale('en'));
  const want = {
    'POST /api/schedules/': 'created schedule',
    'DELETE /api/schedules/:id': 'deleted schedule',
    'PUT /api/schedules/:id': 'updated schedule',
    'POST /api/walls/': 'created video wall',
    'PUT /api/walls/:id': 'updated video wall',
    'PUT /api/walls/:id/devices': 'updated video wall',
    'DELETE /api/walls/:id': 'deleted video wall',
    'POST /api/playlists/': 'created playlist',
    'DELETE /api/playlists/:id': 'deleted playlist',
    'POST /api/playlists/:id/items': 'created playlist item',
    'POST /api/playlists/:id/assign': 'created playlist assignment',
    'POST /api/playlists/:id/publish': 'published a playlist',
    'POST /api/content/': 'created content',
    'POST /api/content/remote': 'added remote content',
    'PUT /api/devices/:id': 'updated device',
    'POST /api/layouts/': 'created layout',
    'POST /api/widgets/': 'created widget',
    'PUT /api/assignments/device/:deviceId': 'updated playlist assignment',
    'DELETE /api/assignments/:id': 'deleted assignment',
    'POST /api/member-groups/': 'created member group',
    'PUT /api/member-groups/:id': 'updated member group',
    'POST /api/data-sources/': 'created data source',
    'POST /api/slide-decks/': 'created slide deck',
    'POST /api/kiosk/': 'created kiosk page',
    'POST /api/workspaces/:id/invites': 'created invitation',
    'POST /api/provision/pair': 'paired a device',
    'POST /api/automation/emergency/raise': 'raised an emergency alert',
    'POST /api/automation/emergency/end': 'ended the emergency alerts',
    'PATCH /api/devices/:id': 'updated device',
  };
  want['alert:device_offline'] = locale('en')['activity.alert_device_offline'];
  for (const [action, label] of Object.entries(want)) assert.equal(formatAction(action, false), label, action);
  // Refused ones are attempts on the same thing.
  assert.equal(formatAction('POST /api/schedules/', true), 'tried to create schedule');
  assert.equal(formatAction('PUT /api/walls/:id/devices', true), 'tried to update video wall');
  assert.equal(formatAction('POST /api/provision/pair', true), 'tried to create device pairing');
  // A resource with no word of its own reads as its name, never as a template.
  assert.equal(formatAction('POST /api/some-new-thing/:id/sub', false), 'created some new thing');
});

test('no request action is left with a route template in any language', () => {
  const actions = ['POST /api/schedules/', 'PUT /api/walls/:id/devices', 'DELETE /api/walls/:id', 'POST /api/playlists/:id/assign',
    'POST /api/playlists/:id/items', 'POST /api/workspaces/:id/invites', 'POST /api/member-groups/', 'POST /api/provision/pair'];
  for (const lang of ['en', 'de', 'es', 'fr', 'it', 'nl', 'da', 'pt', 'pl', 'ru', 'ja', 'zh', 'hi']) {
    const { formatAction } = load(locale(lang));
    for (const a of actions) {
      for (const failed of [false, true]) {
        const s = formatAction(a, failed);
        assert.doesNotMatch(s, /\/|:id|\bapi\b|POST|PUT|DELETE/, `${lang} ${a} -> ${s}`);
      }
    }
  }
});
