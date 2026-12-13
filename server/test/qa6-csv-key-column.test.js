'use strict';

/*
 * QA pass 6 fresh6-2: a CSV whose configured key column is renamed or missing is a failed sync that
 * names the column, and the last good data stays (stale on error), instead of an 'ok' sync that
 * blanked every {{ds:menu.main_value}} on the menu board. The check lives in tabular.flattenTable,
 * so Sheets, REST tables, table and POS sources get it too.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa6csv-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-qa6csv';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const types = require('../lib/data-sources/builtin-types');
const csv = require('../lib/data-sources/csv-resolver');
const tab = require('../lib/data-sources/tabular');

let BODY = '';
types.getBuiltinType('csv').resolve = (cfg, ctx) => csv.resolveCsv(cfg, {
  ...ctx,
  fetcher: async () => ({ text: BODY, contentType: 'text/csv', status: 200 }),
});
const svc = require('../lib/data-sources/service');

before(() => {
  const org = 'org-' + crypto.randomBytes(3).toString('hex');
  const owner = 'u-' + crypto.randomBytes(3).toString('hex');
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'qa6csv@t.local', 'x', 'user')").run(owner);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, 'O', owner);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES ('ws-qa6csv', ?, 'W')").run(org);
  db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES ('ds-menu', 'ws-qa6csv', 'menu', 'Menu', 'csv', ?)")
    .run(JSON.stringify({ url: 'https://example.com/menu.csv', key_column: 'item' }));
});

test('fresh6-2: a missing key column fails the sync, names the column and keeps the last good menu', async () => {
  BODY = 'item,value\nmain,Chicken tacos\nside,Rice\n';
  const good = await svc.syncDataSource('ds-menu', true);
  assert.equal(good.last_status, 'ok');
  assert.equal(good.data.main_value, 'Chicken tacos');

  BODY = 'Item Name,Price\nTacos,3.75\n';
  const bad = await svc.syncDataSource('ds-menu', true);
  assert.equal(bad.last_status, 'error');
  assert.match(bad.last_error, /key column "item" is not in the data/);
  assert.match(bad.last_error, /Item Name, Price/);
  const row = db.prepare("SELECT last_status, last_error, cached_data FROM data_sources WHERE id = 'ds-menu'").get();
  assert.equal(row.last_status, 'error');
  assert.equal(JSON.parse(row.cached_data).main_value, 'Chicken tacos', 'the last good data stays on screen');

  // The column back (header case differs): the sync is good again.
  BODY = 'Item,Value\nmain,Soup\n';
  const back = await svc.syncDataSource('ds-menu', true);
  assert.equal(back.last_status, 'ok');
  assert.equal(back.data.main_value, 'Soup');
});

test('fresh6-2: flattenTable refuses a key column the table does not have, for every tabular source', () => {
  const t = tab.rowsToTable([['Name', 'Price'], ['Latte', '3.50']], { headerRow: true });
  assert.throws(() => tab.flattenTable(t, { keyColumn: 'Item' }), (e) => e.name === 'UserFacingError' && e.code === 'key-column-missing');
  assert.equal(tab.flattenTable(t, { keyColumn: 'name' }).latte, '3.50', 'a key column matches its header case ignored');
  assert.equal(tab.flattenTable(t, {}).row_count, 1, 'no key column, no check');
  // An empty REST list has no columns at all: left to its resolver, as before.
  assert.equal(tab.flattenTable(tab.recordsToTable([]), { keyColumn: 'room' }).row_count, 0);
});
