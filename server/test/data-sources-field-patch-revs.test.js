'use strict';

/*
 * #790 follow-up: the live field patch must tell a player each widget's updated_at BEFORE and AFTER
 * the bump (`revs`), not only the new updated_at (`rev`).
 *
 * A player's widget_rev is the payload rev, which is updated_at PLUS the render epoch and media /
 * location salts (ws/deviceSocket.js). With only `rev`, the player set its item to the bare
 * updated_at, the playlist-update right behind the patch carried updated_at + salts, the two never
 * matched, and the player re-rendered the slide after every patch: a black flash on a video wall.
 * With `revs` the player shifts the rev it holds by (after - before), which lands exactly on the
 * next payload rev (test/player-field-patch.test.js runs that half).
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-ds-revs-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-ds-revs';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const svc = require('../lib/data-sources/service');

const emitted = [];
const fakeNs = {
  adapter: { rooms: new Map([['dev-1', new Set(['socket-1'])]]) },
  to: (room) => ({ emit: (event, payload) => emitted.push({ room, event, payload }) }),
};

before(() => {
  // The device fan-out and the playlist-update queue are not what this test is about.
  require('../lib/devices-playing').devicesPlayingWidget = () => ['dev-1'];
  require('../lib/command-queue').queueOrEmitPlaylistUpdate = () => {};
  svc.startDataSourcesPoller({ of: () => fakeNs }, 24 * 3600 * 1000);

  const org = 'org-' + crypto.randomBytes(3).toString('hex');
  const owner = 'u-' + crypto.randomBytes(3).toString('hex');
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'revs@t.local', 'x', 'user')").run(owner);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id, live_field_patch) VALUES (?, ?, ?, 1)').run(org, 'O', owner);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES ('ws-revs', ?, 'W')").run(org);
  db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES ('w-a', 'ws-revs', 'slide', 'A', ?, 100)")
    .run(JSON.stringify({ fields: { t: '{{ds:noc.row1_orders}}' } }));
  db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES ('w-b', 'ws-revs', 'slide', 'B', ?, 5000000000)")
    .run(JSON.stringify({ fields: { t: '{{ds:noc.row1_orders}}' } }));
});

after(() => svc.stopDataSourcesPoller());

test('a table change that moves many derived keys is still patched (the complete change list, not the 10-key cap)', async () => {
  const cfg = (row) => JSON.stringify({ columns: ['uptime', 'orders', 'latency', 'tickets'], rows: [row] });
  db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES ('ds-noc', 'ws-revs', 'noc', 'N', 'table', ?)")
    .run(cfg(['99.98%', '1,284', '184 ms', '7']));
  await svc.syncDataSource('ds-noc', true);                        // first fill: no patch, just the reload
  db.prepare("UPDATE data_sources SET config = ? WHERE id = 'ds-noc'").run(cfg(['99.97%', '1,203', '204 ms', '9']));
  emitted.length = 0;
  const out = await svc.syncDataSource('ds-noc', true);
  assert.ok(out.changed);
  const patch = emitted.find((e) => e.event === 'device:field-patch');
  assert.ok(patch, 'three moving numbers (well over 10 changed keys with sum/avg/min/max) still get a live patch');
  for (const [k, v] of Object.entries({ 'noc.row1_uptime': '99.97%', 'noc.row1_orders': '1,203', 'noc.row1_latency': '204 ms', 'noc.row1_tickets': '9' })) {
    assert.equal(patch.payload.fields[k], v, k);
  }
  assert.ok(Object.keys(patch.payload.fields).length > 10, 'the whole change, derived keys included');
});

test('scalarFieldDeltas: a complete list beyond the old 10-key cap patches; past MAX_PATCH_FIELDS it reloads', () => {
  const keys = Array.from({ length: 12 }, (_, i) => 'k' + i);
  const data = Object.fromEntries(keys.map((k, i) => [k, i]));
  assert.equal(Object.keys(svc.scalarFieldDeltas('s', keys, data)).length, 12);
  const many = Array.from({ length: 65 }, (_, i) => 'k' + i);
  assert.equal(svc.scalarFieldDeltas('s', many, Object.fromEntries(many.map((k) => [k, 1]))), null);
});

test('the patch carries each widget\'s updated_at before and after the bump', () => {
  emitted.length = 0;
  const now = 1797480000;
  db.prepare("UPDATE widgets SET updated_at = 100 WHERE id = 'w-a'").run();
  db.prepare("UPDATE widgets SET updated_at = 200 WHERE id = 'w-b'").run();
  svc.bumpDependentWidgets({ slug: 'noc', workspace_id: 'ws-revs' }, now, ['row1_orders'], { 'noc.row1_orders': '1,203' });
  const patch = emitted.find((e) => e.event === 'device:field-patch');
  assert.ok(patch, 'an online device with live field patch on gets the patch');
  assert.equal(patch.room, 'dev-1');
  assert.deepEqual(patch.payload.revs, { 'w-a': [100, now], 'w-b': [200, now] }, 'before and after, per widget');
  assert.equal(patch.payload.rev, now, '`rev` stays for older players');
  assert.deepEqual(patch.payload.fields, { 'noc.row1_orders': '1,203' });
});

test('strictlyAfter: each widget\'s own new value, which can differ from nowSec', () => {
  emitted.length = 0;
  const now = 1797480100;
  db.prepare("UPDATE widgets SET updated_at = 100 WHERE id = 'w-a'").run();
  db.prepare("UPDATE widgets SET updated_at = ? WHERE id = 'w-b'").run(now + 5);   // already ahead of now
  svc.bumpDependentWidgets({ slug: 'noc', workspace_id: 'ws-revs' }, now, ['row1_orders'], { 'noc.row1_orders': '1,250' }, { strictlyAfter: true });
  const patch = emitted.find((e) => e.event === 'device:field-patch');
  assert.deepEqual(patch.payload.revs['w-a'], [100, now]);
  assert.deepEqual(patch.payload.revs['w-b'], [now + 5, now + 6], 'MAX(now, before + 1): not nowSec, so `rev` alone would be wrong');
});
