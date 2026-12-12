'use strict';

/*
 * lib/page-access.js on an in-memory database: page id shapes, how several groups combine, the
 * plugin-page rules (by name, by wildcard, by the group default, with exceptions, for plugins that
 * are not installed), the admin lockout guard, and that the dashboard's route table lists exactly
 * the pages a group may hide.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const pa = require('../lib/page-access');

function fixture() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE member_groups (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT,
      everyone INTEGER NOT NULL DEFAULT 0, hidden_pages TEXT NOT NULL DEFAULT '[]', plugin_pages_default TEXT NOT NULL DEFAULT 'show',
      plugin_pages_shown TEXT NOT NULL DEFAULT '[]', created_by TEXT, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE member_group_members (group_id TEXT NOT NULL, user_id TEXT NOT NULL, added_by TEXT, added_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (group_id, user_id));
  `);
  return db;
}
function group(db, id, ws, o = {}) {
  db.prepare('INSERT INTO member_groups (id, workspace_id, name, everyone, hidden_pages, plugin_pages_default, plugin_pages_shown) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, ws, id, o.everyone ? 1 : 0, JSON.stringify(o.hidden || []), o.def || 'show', JSON.stringify(o.shown || []));
  for (const u of o.members || []) db.prepare('INSERT INTO member_group_members (group_id, user_id) VALUES (?, ?)').run(id, u);
}

test('page ids: core nav ids and plugin:<id>/<page|*> by shape only', () => {
  for (const ok of ['dashboard', 'os-updates', 'settings', 'plugin:hello-page/hello', 'plugin:not-installed-yet/*', 'plugin:ab/x1']) {
    assert.equal(pa.validPageId(ok), true, ok);
  }
  for (const bad of ['platform-system', 'help', 'billing', 'Dashboard', 'plugin:hello', 'plugin:/x', 'plugin:Hello/x', 'plugin:a/x', 'plugin:ok-id/../x', 'plugin:ok-id/x/y', '', null, 3]) {
    assert.equal(pa.validPageId(bad), false, String(bad));
  }
});

test('cleanPages: rejects typos instead of hiding nothing, dedupes, and keeps shown to plugin pages', () => {
  assert.deepEqual(pa.cleanPages({ hidden_pages: ['walls', 'walls', 'plugin:x1/*'] }).value, { hidden_pages: ['walls', 'plugin:x1/*'] });
  assert.match(pa.cleanPages({ hidden_pages: ['wall'] }).error, /unknown page id/);
  assert.match(pa.cleanPages({ hidden_pages: 'walls' }).error, /list/);
  assert.match(pa.cleanPages({ plugin_pages_shown: ['walls'] }).error, /plugin page ids only/);
  assert.match(pa.cleanPages({ plugin_pages_default: 'maybe' }).error, /show/);
  assert.match(pa.cleanPages({ hidden_pages: Array.from({ length: 201 }, (_, i) => `plugin:p${i}x/*`) }).error, /at most/);
});

test('groups combine as a union, only in their own workspace, and only for their members or everyone', () => {
  const db = fixture();
  group(db, 'desk', 'w1', { members: ['ann'], hidden: ['dashboard', 'layouts'] });
  group(db, 'all', 'w1', { everyone: true, hidden: ['curbside'] });
  group(db, 'other-ws', 'w2', { everyone: true, hidden: ['content'] });
  const ann = pa.accessFor(db, { workspaceId: 'w1', userId: 'ann' });
  assert.deepEqual([...ann.core].sort(), ['curbside', 'dashboard', 'layouts']);
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w1', userId: 'bob' }).core], ['curbside'], 'bob is only in the everyone-group');
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w2', userId: 'ann' }).core], ['content']);
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w1', userId: 'ann', exempt: true }).core], [], 'platform staff are never limited');
});

test('no lockout: an admin keeps Members and Settings even when a group hides them', () => {
  const db = fixture();
  group(db, 'all', 'w1', { everyone: true, hidden: ['members', 'settings', 'walls'] });
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w1', userId: 'adm', isAdmin: true }).core], ['walls']);
  assert.deepEqual([...pa.accessFor(db, { workspaceId: 'w1', userId: 'ed' }).core].sort(), ['members', 'settings', 'walls']);
});

test('plugin pages: by name, by wildcard, by default with exceptions, and for plugins not installed yet', () => {
  const db = fixture();
  group(db, 'named', 'w1', { members: ['a'], hidden: ['plugin:reports-x/daily'] });
  group(db, 'wild', 'w1', { members: ['b'], hidden: ['plugin:reports-x/*'] });
  group(db, 'deny', 'w1', { members: ['c'], def: 'hide', shown: ['plugin:hello-page/hello', 'plugin:tools/*'] });
  group(db, 'future', 'w1', { members: ['d'], hidden: ['plugin:not-installed/thing'] });
  const a = pa.accessFor(db, { workspaceId: 'w1', userId: 'a' });
  assert.equal(a.pluginHidden('reports-x', 'daily'), true);
  assert.equal(a.pluginHidden('reports-x', 'weekly'), false);
  const b = pa.accessFor(db, { workspaceId: 'w1', userId: 'b' });
  assert.equal(b.pluginHidden('reports-x', 'weekly'), true, 'a wildcard covers pages added later');
  assert.equal(b.pluginHidden('hello-page', 'hello'), false);
  const c = pa.accessFor(db, { workspaceId: 'w1', userId: 'c' });
  assert.equal(c.pluginHidden('brand-new-plugin', 'page'), true, 'default hide covers plugins nobody listed');
  assert.equal(c.pluginHidden('hello-page', 'hello'), false, 'an exception by name');
  assert.equal(c.pluginHidden('tools', 'anything'), false, 'an exception by wildcard');
  assert.equal(c.pluginHidden('hello-page', 'other'), true);
  const d = pa.accessFor(db, { workspaceId: 'w1', userId: 'd' });
  assert.equal(d.pluginHidden('not-installed', 'thing'), true, 'the rule applies once the plugin appears');
  // Union: a show-exception in one group does not undo a hide in another.
  db.prepare("INSERT INTO member_group_members (group_id, user_id) VALUES ('named', 'c')").run();
  db.prepare("UPDATE member_groups SET plugin_pages_shown = '[\"plugin:reports-x/daily\"]' WHERE id = 'deny'").run();
  assert.equal(pa.accessFor(db, { workspaceId: 'w1', userId: 'c' }).pluginHidden('reports-x', 'daily'), true);
});

test('the API gate exists only for pages whose API is theirs alone', () => {
  assert.equal(typeof pa.mountGate('/api/os-updates'), 'function');
  assert.equal(typeof pa.mountGate('/api/stream-out'), 'function');
  assert.equal(pa.mountGate('/api/content'), null, 'content is read by many pages');
  assert.equal(pa.mountGate('/api/walls'), null, 'walls is read by the schedule and the layout editor');
  for (const [id, def] of Object.entries(pa.CORE_PAGES)) for (const p of def.api) assert.match(p, /^\/api\//, id);
});

test('the dashboard route table lists exactly the pages a group may hide', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'lib', 'hidden-pages.js'), 'utf8');
  const block = src.slice(src.indexOf('const ROUTES = {'), src.indexOf('};', src.indexOf('const ROUTES = {')));
  const ids = [...block.matchAll(/^\s+'?([a-z][a-z0-9-]*)'?:/gm)].map((m) => m[1]).sort();
  assert.deepEqual(ids, Object.keys(pa.CORE_PAGES).sort());
  // And every one of them is a real sidebar entry.
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'index.html'), 'utf8');
  for (const id of ids) assert.ok(html.includes(`data-view="${id}"`), `${id} is a nav id`);
});
