'use strict';

/*
 * #790: "the slide reloads on every sync, even when the API returns the same data".
 *
 * A slide bound to a data source reloads when its widget revision (widgets.updated_at) moves, and
 * that moves only when a sync CHANGES the cached data. These tests run the real sync path (only the
 * network is stubbed) and pin both halves:
 *   - an identical response, synced again and again, never moves the revision (REST stamps an
 *     `updated` time on every fetch; that alone must not count as a change);
 *   - a response that does change reports WHICH variables changed, so an operator can see the
 *     timestamp or request id that makes a "mostly the same" API reload the slide every sync.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-ds-change-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-ds-change';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const types = require('../lib/data-sources/builtin-types');
const rest = require('../lib/data-sources/rest-resolver');

let BODY = '{}';
types.getBuiltinType('rest').resolve = (cfg, ctx) => rest.resolveRest(cfg, {
  ...ctx,
  fetcher: async () => ({ text: BODY, contentType: 'application/json', status: 200 }),
});
const svc = require('../lib/data-sources/service');

const rev = (id) => db.prepare('SELECT updated_at FROM widgets WHERE id = ?').get(id).updated_at;

before(() => {
  const org = 'org-' + crypto.randomBytes(3).toString('hex');
  const owner = 'u-' + crypto.randomBytes(3).toString('hex');
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'ds790@t.local', 'x', 'user')").run(owner);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, 'O', owner);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES ('ws-790', ?, 'W')").run(org);
  for (const [id, shape] of [['ds-obj', 'auto'], ['ds-tbl', 'table']]) {
    db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES (?, 'ws-790', ?, ?, 'rest', ?)")
      .run(id, id, id, JSON.stringify({ url: 'https://example.com/feed.json', shape }));
    db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES (?, 'ws-790', 'slide', 'S', ?, 100)")
      .run('w-' + id, JSON.stringify({ text: `{{ds:${id}.status}}` }));
  }
  // #1002: a calendar widget and a template, both bound to the whole of one source.
  db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES ('ds-cal', 'ws-790', 'ds-cal', 'C', 'rest', ?)")
    .run(JSON.stringify({ url: 'https://example.com/cal.json', shape: 'auto' }));
  const calCfg = require('../lib/calendar-widget').normalizeConfig({ sources: [{ slug: 'ds-cal' }] });
  db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES ('w-cal', 'ws-790', 'calendar', 'Cal', ?, 100)").run(JSON.stringify(calCfg));
  db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES ('w-cal-tpl', 'ws-790', 'template', 'T', ?, 100)")
    .run(JSON.stringify({ ds_refs: [{ slug: 'ds-cal' }] }));
});

for (const id of ['ds-obj', 'ds-tbl']) {
  test(`${id}: the same response synced repeatedly never moves the slide's revision`, async () => {
    BODY = JSON.stringify(id === 'ds-tbl' ? [{ room: 'A', status: 'open' }] : { status: 'open', temp: 21 });
    const first = await svc.syncDataSource(id, true);
    assert.equal(first.changed, true, 'the first sync fills an empty cache');
    const r0 = rev('w-' + id);
    // A later wall-clock second, so a fresh `updated` stamp WOULD differ if it were kept.
    await new Promise((r) => setTimeout(r, 1100));
    for (let i = 0; i < 2; i++) {
      const again = await svc.syncDataSource(id, true);
      assert.equal(again.changed, false);
      assert.deepEqual(again.changed_keys, []);
    }
    assert.equal(rev('w-' + id), r0, 'no new revision, so no player reload');
  });
}

test('a changed response names the variables that changed; a field the slide shows moves the revision', async () => {
  BODY = JSON.stringify({ status: 'open', temp: 21 });
  await svc.syncDataSource('ds-obj', true);
  const r0 = rev('w-ds-obj');
  await new Promise((r) => setTimeout(r, 1100));
  BODY = JSON.stringify({ status: 'closed', temp: 21 });
  const out = await svc.syncDataSource('ds-obj', true);
  assert.equal(out.changed, true);
  assert.ok(out.changed_keys.includes('status'), out.changed_keys.join(','));
  assert.equal(out.slides_updated, 1);
  assert.ok(rev('w-ds-obj') > r0, 'a real change reaches the screen');
});

test('#790: a field no slide shows (a per-call timestamp) changes the data but reloads nothing', async () => {
  BODY = JSON.stringify({ status: 'open', temp: 21, state_as_of: 'T1' });
  await svc.syncDataSource('ds-obj', true);
  const r0 = rev('w-ds-obj');
  await new Promise((r) => setTimeout(r, 1100));
  for (const stamp of ['T2', 'T3']) {
    BODY = JSON.stringify({ status: 'open', temp: 21, state_as_of: stamp });
    const out = await svc.syncDataSource('ds-obj', true);
    assert.equal(out.changed, true, 'the cache still takes the new data');
    assert.ok(out.changed_keys.includes('state_as_of'), 'and Sync now still names the field');
    assert.ok(!out.changed_keys.includes('status'));
    assert.equal(out.slides_updated, 0);
  }
  assert.equal(rev('w-ds-obj'), r0, 'the slide only shows status, so it keeps its revision');
  const cached = JSON.parse(db.prepare("SELECT cached_data FROM data_sources WHERE id = 'ds-obj'").get().cached_data);
  assert.equal(cached.state_as_of, 'T3');
});

test('showsChange: tag keys, whole-source bindings and the fall-backs', () => {
  const cfg = (o) => JSON.stringify(o);
  const tags = cfg({ fields: { a: '{{ds:menu.price}} and {{ds:menu.Name}}', b: '{{ds:menu-b.stamp}}' } });
  assert.equal(svc.showsChange(tags, 'menu', ['stamp']), false, 'menu-b.stamp is another source');
  assert.equal(svc.showsChange(tags, 'menu', ['price']), true);
  assert.equal(svc.showsChange(tags, 'menu', ['name']), false, 'keys are case-sensitive, like the resolver');
  assert.equal(svc.showsChange(tags, 'menu', ['Name']), true);
  assert.equal(svc.showsChange(cfg({ t: '{{DS:MENU.price}}' }), 'menu', ['price']), true, 'slug matched case-insensitively');
  assert.equal(svc.showsChange(tags, 'other', ['price']), false, 'not bound at all');
  // Everything we cannot read field by field moves on any change.
  assert.equal(svc.showsChange(tags, 'menu', null), true, 'first fill / delete / rename');
  const capped = Array.from({ length: 10 }, (_, i) => 'k' + i);
  assert.equal(svc.showsChange(tags, 'menu', capped), true, 'the changed list was cut short');
  assert.equal(svc.showsChange(cfg({ ds_refs: [{ slug: 'menu' }] }), 'menu', ['stamp']), true, 'whole-source binding');
  assert.equal(svc.showsChange(cfg({ t: '{{ds:menu.{{param:x}}}}' }), 'menu', ['stamp']), true, 'a tag we cannot parse');
});

test('#1002: an iCal source\'s status and next-event fields move at every event start, the calendar widget only on its events', async () => {
  // The keys the iCal resolver changes when an event starts (status, is_busy, current_*, next_*):
  // more than MAX_CHANGED_KEYS, so the capped list alone could not tell.
  const timeKeys = (busy) => Object.fromEntries(['status', 'status_detail', 'is_busy', 'current_title', 'current_time', 'current_start_iso',
    'current_end_iso', 'next_title', 'next_time', 'next_date', 'next_start_iso', 'next_end_iso'].map((k) => [k, busy ? `${k}-busy` : `${k}-free`]));
  const events = (title) => ({ event_count: 1, event_0_title: title, event_0_all_day: 'false', event_0_start_iso: '2026-12-02T14:00:00.000Z', event_0_end_iso: '2026-12-02T15:00:00.000Z', event_0_date: 'Today' });
  BODY = JSON.stringify({ ...timeKeys(false), ...events('Dentist') });
  await svc.syncDataSource('ds-cal', true);
  const c0 = rev('w-cal');
  const t0 = rev('w-cal-tpl');
  await new Promise((r) => setTimeout(r, 1100));
  BODY = JSON.stringify({ ...timeKeys(true), ...events('Dentist') });
  const out = await svc.syncDataSource('ds-cal', true);
  assert.equal(out.changed, true);
  assert.equal(out.changed_keys.length, 10, 'the capped list the toast shows');
  assert.equal(rev('w-cal'), c0, 'the calendar shows none of those fields: no reload');
  assert.ok(rev('w-cal-tpl') > t0, 'a template bound to the whole source still moves, as before');
  await new Promise((r) => setTimeout(r, 1100));
  BODY = JSON.stringify({ ...timeKeys(true), ...events('Dentist (moved)') });
  await svc.syncDataSource('ds-cal', true);
  assert.ok(rev('w-cal') > c0, 'an event change moves the calendar');
});

test('#1002 showsChange for a calendar: only its event keys; null, or a capped list with nothing more, still moves it', () => {
  const cal = JSON.stringify(require('../lib/calendar-widget').normalizeConfig({ sources: [{ slug: 'fam' }] }));
  const status = ['status', 'is_busy', 'next_title', 'current_title'];
  assert.equal(svc.showsChange(cal, 'fam', status, { widgetType: 'calendar' }), false);
  assert.equal(svc.showsChange(cal, 'fam', ['status', 'event_2_start_iso'], { widgetType: 'calendar' }), true);
  assert.equal(svc.showsChange(cal, 'fam', ['event_count'], { widgetType: 'calendar' }), true);
  assert.equal(svc.showsChange(cal, 'fam', ['event_0_date', 'event_0_time'], { widgetType: 'calendar' }), false, 'display strings the page does not read');
  assert.equal(svc.showsChange(cal, 'fam', null, { widgetType: 'calendar' }), true, 'first fill, delete, rename');
  const capped = Array.from({ length: 10 }, (_, i) => 'next_' + i);
  assert.equal(svc.showsChange(cal, 'fam', capped, { widgetType: 'calendar' }), true, 'cut short and no full list: maybe');
  assert.equal(svc.showsChange(cal, 'fam', capped, { widgetType: 'calendar', allChanged: [...capped, 'status'] }), false);
  assert.equal(svc.showsChange(cal, 'fam', capped, { widgetType: 'calendar', allChanged: [...capped, 'event_9_title'] }), true);
  assert.equal(svc.showsChange(cal, 'fam', status), true, 'any other widget with a whole-source binding: as before');
  assert.equal(svc.showsChange(cal, 'other', ['event_0_title'], { widgetType: 'calendar' }), false, 'not bound');
});

test('#790 scalarFieldDeltas: lowercased slug + exact key, scalars only, null when nothing patchable', () => {
  // The shape the live field-patch push sends and the slide data-ds markers match on.
  assert.deepEqual(svc.scalarFieldDeltas('Menu', ['price', 'Name'], { price: 9.5, Name: 'Soup' }),
    { 'menu.price': '9.5', 'menu.Name': 'Soup' }, 'slug lowercased, key exact, values stringified');
  assert.equal(svc.scalarFieldDeltas('menu', ['items'], { items: [1, 2] }), null, 'arrays are list bindings, not patchable');
  assert.equal(svc.scalarFieldDeltas('menu', ['obj'], { obj: { a: 1 } }), null, 'objects are whole-source, not patchable');
  // All or nothing: the player adopts the new rev on any ack, so a partial patch would leave the
  // unpatched keys stale — anything unpatchable means a full reload instead.
  assert.equal(svc.scalarFieldDeltas('menu', ['a', 'b', 'c'], { a: 'x', b: null, c: undefined }),
    null, 'a key that became null/removed forces the reload, not a partial patch');
  assert.equal(svc.scalarFieldDeltas('menu', ['temp', 'forecast'], { temp: 21, forecast: [1, 2] }),
    null, 'a scalar changing beside a list must not patch the scalar and strand the list');
  assert.equal(svc.scalarFieldDeltas('menu', ['v'], { v: 'x'.repeat(5000) })['menu.v'].length, 2000,
    'patched values are capped like rendered fields');
  assert.equal(svc.scalarFieldDeltas('menu', [], {}), null, 'no keys -> null');
  assert.equal(svc.scalarFieldDeltas('menu', ['k'], null), null, 'no data -> null');
  assert.deepEqual(svc.scalarFieldDeltas('menu', ['on'], { on: false }), { 'menu.on': 'false' }, 'false is a value, not absence');
});

test('changedKeys: added, removed and modified keys; capped; tolerant of a bad cache', () => {
  assert.deepEqual(svc.changedKeys(JSON.stringify({ a: 1, b: 2, c: 3 }), { a: 1, b: 9, d: 4 }), ['b', 'd', 'c']);
  assert.deepEqual(svc.changedKeys(null, { a: 1 }), ['a']);
  assert.deepEqual(svc.changedKeys('not json', { a: 1 }), ['a']);
  const big = {};
  for (let i = 0; i < 50; i++) big['k' + i] = i;
  assert.equal(svc.changedKeys('{}', big).length, 10);
});
