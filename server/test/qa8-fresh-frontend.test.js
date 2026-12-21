'use strict';

/*
 * QA pass 8 (hospital scenario), the dashboard halves:
 *   fresh8-3: a 403 area_read_only names the area (its sidebar name) in the viewer's language, and
 *             the toast shows that sentence.
 *   friction: an inbound hook call reads as an outside system, with who set the hook up, not as if
 *             its creator had raised the alert; the home page lists the person's own items a
 *             reviewer sent back.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'js');
const href = (p) => pathToFileURL(path.join(FRONT, p)).href;

function stubBrowser(response, events) {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.window = { location: { hash: '', reload() {} }, dispatchEvent: (e) => { events.push(e); return true; }, addEventListener() {} };
  globalThis.fetch = async () => ({
    ok: response.status < 400, status: response.status, statusText: 'x',
    json: async () => response.body, text: async () => JSON.stringify(response.body),
  });
}

test('fresh8-3: a read-only refusal names the area, and the toast shows that sentence', async () => {
  const events = [];
  stubBrowser({ status: 403, body: { error: 'This area is view-only for you.', code: 'area_read_only', area: 'reviews' } }, events);
  const m = await import(`${href('api.js')}?t=${Math.random()}`);
  const dict = { 'nav.reviews': 'Prüfungen', 'api.err.area_read_only_named': '{area}: nur ansehen.' };
  m.setErrorTranslator((key, vars) => (dict[key] ? dict[key].replace('{area}', vars && vars.area) : key));
  await assert.rejects(m.api.post('/approvals/x/approve', {}), (e) => e.message === 'Prüfungen: nur ansehen.' && e.code === 'area_read_only');
  assert.equal(events[0].detail.area, 'reviews');
  assert.equal(events[0].detail.message, 'Prüfungen: nur ansehen.');
  // The Screens home's sidebar name is nav.displays.
  stubBrowser({ status: 403, body: { code: 'area_read_only', area: 'dashboard' } }, events);
  const m2 = await import(`${href('api.js')}?t=${Math.random()}`);
  m2.setErrorTranslator((key, vars) => (key === 'nav.displays' ? 'Screens' : key === 'api.err.area_read_only_named' ? `${vars.area} is view-only` : key));
  await assert.rejects(m2.api.post('/devices/x/command', {}), (e) => e.message === 'Screens is view-only');
  // An area with no sidebar name: the plain sentence.
  stubBrowser({ status: 403, body: { code: 'area_read_only', area: 'nope' } }, events);
  const m3 = await import(`${href('api.js')}?t=${Math.random()}`);
  m3.setErrorTranslator((key) => (key === 'api.err.area_read_only' ? 'Nur ansehen.' : key));
  await assert.rejects(m3.api.post('/x', {}), (e) => e.message === 'Nur ansehen.');
  const banner = fs.readFileSync(path.join(FRONT, 'components', 'readonly-banner.js'), 'utf8');
  assert.match(banner, /e\.detail\.message/, 'the toast uses the named sentence');
});

test('friction: an inbound hook call is shown as an outside system, with who set it up', async () => {
  const { rowActor } = await import(href('components/activity-format.js'));
  const tr = (k, v) => ({ 'activity.actor_outside_system': 'Outside system', 'activity.hook_set_up_by': `Hook set up by ${v && v.name}`, 'activity.system': 'System' }[k] || k);
  assert.deepEqual(rowActor({ action: 'automation:hook_called', user_name: 'Ivy IT' }, tr), { actor: 'Outside system', note: 'Hook set up by Ivy IT' });
  assert.deepEqual(rowActor({ action: 'automation:hook_called' }, tr), { actor: 'Outside system', note: null });
  assert.deepEqual(rowActor({ action: 'POST /api/playlists', user_name: 'Ivy IT' }, tr), { actor: 'Ivy IT', note: null });
  assert.deepEqual(rowActor({ action: 'POST /api/device/exit' }, tr), { actor: 'System', note: null });
  const view = fs.readFileSync(path.join(FRONT, 'views', 'activity.js'), 'utf8');
  assert.match(view, /esc\(who\.actor\)/);
  assert.match(view, /esc\(who\.note\)/);
});

test('friction: the home page lists the person\'s own items a reviewer sent back', async () => {
  stubBrowser({ status: 200, body: [] }, []);
  const m = await import(href('components/changes-requested-home.js'));
  const list = [
    { status: 'submitted', resource_type: 'playlist', resource_id: 'p0' },
    { status: 'changes_requested', resource_type: 'playlist', resource_id: 'p 1', resource_name: 'Cafeteria menu', comment: 'Fix Monday' },
    { status: 'approved', resource_type: 'layout', resource_id: 'l1' },
    { status: 'changes_requested', resource_type: 'layout', resource_id: 'l2' },
  ];
  assert.deepEqual(m.changesRequested(list).map((s) => s.resource_id), ['p 1', 'l2']);
  assert.equal(m.itemHref(list[1]), '#/playlists/p%201');
  assert.equal(m.itemHref(list[3]), '#/layout/l2');
  assert.equal(m.itemHref({ resource_type: 'slide_deck' }), '#/slides');
  assert.equal(m.itemHref({ resource_type: 'other' }), '#/reviews');
  assert.equal(await m.mountChangesRequested(null), 0);
  const src = fs.readFileSync(path.join(FRONT, 'components', 'changes-requested-home.js'), 'utf8');
  assert.doesNotMatch(src, /innerHTML/, 'server text reaches the page as text');
  assert.match(src, /api\.get\('\/approvals\/mine'\)/);
  const dash = fs.readFileSync(path.join(FRONT, 'views', 'dashboard.js'), 'utf8');
  assert.match(dash, /<div id="changesRequestedHome"><\/div>/);
  assert.match(dash, /mountChangesRequested\(container\.querySelector\('#changesRequestedHome'\)\)/);
});

test('every new string is in all locales', async () => {
  const dir = path.join(FRONT, 'i18n');
  const keys = ['api.err.area_read_only_named', 'activity.actor_outside_system', 'activity.hook_set_up_by',
    'changes_home.title', 'changes_home.by', 'changes_home.untitled', 'changes_home.more'];
  const langs = fs.readdirSync(dir).filter((f) => /^[a-z]{2}\.js$/.test(f));
  assert.equal(langs.length, require('../lib/account-prefs').LANGUAGES.length);
  const en = (await import(pathToFileURL(path.join(dir, 'en.js')).href)).default;
  for (const f of langs) {
    const d = (await import(pathToFileURL(path.join(dir, f)).href)).default;
    for (const k of keys) {
      assert.equal(typeof d[k], 'string', `${f} ${k}`);
      const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort().join(',');
      assert.equal(ph(d[k]), ph(en[k]), `${f} ${k} keeps the placeholders`);
      if (f !== 'en.js') assert.notEqual(d[k], en[k], `${f} ${k} is translated`);
    }
  }
});
