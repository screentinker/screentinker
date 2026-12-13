'use strict';

/*
 * QA pass 3, gaps-10: plugins whose widgets are on screens.
 *
 *   - disable / unpin of a plugin whose widget is in use answers 409 PLUGIN_IN_USE with the counts,
 *     and goes ahead only with confirm: true (the dashboard asks in a dialog)
 *   - a plugin nobody uses is disabled exactly as before
 *   - approving a replacement for a LOADED plugin says restart_required: true
 *   - a widget whose type is gone renders a quiet blank, not a full-screen English page
 */

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa3plug-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
process.env.PLUGINS_ENABLED = 'true';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { db } = require('../db/database');
const registry = require('../lib/plugins/registry');
const submissions = require('../lib/plugins/submissions');

const ADMIN = 'u-qa3plug';
let server, base;

before(async () => {
  db.prepare("INSERT INTO users (id, email, name, role) VALUES (?, 'p@t', 'P', 'platform_admin')").run(ADMIN);
  db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('o-qa3plug', 'O', ?)").run(ADMIN);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES ('w-qa3plug', 'o-qa3plug', 'W')").run();

  // A loaded plugin with one widget type, as load.js leaves it after a boot.
  registry.recordPlugin({ id: 'qatick', name: 'QA tick', version: '1.0.0', loaded: true, enabled: true, dir: null, widget: { type: 'qatick' } });
  registry.registerWidget('qatick', { type: 'qatick', render: () => '<p>VERSION-ONE</p>' });
  registry.recordPlugin({ id: 'idle', name: 'Idle', version: '1.0.0', loaded: true, enabled: true, dir: null });
  registry.registerWidget('idle', { type: 'idle', render: () => '<p>idle</p>' });

  // One qatick widget, in a published playlist, on one screen.
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES ('w-tick', ?, 'w-qa3plug', 'qatick', 'Tick', '{}')").run(ADMIN);
  db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name) VALUES ('p-tick', ?, 'w-qa3plug', 'L')").run(ADMIN);
  db.prepare("INSERT INTO playlist_items (playlist_id, widget_id, sort_order, duration_sec) VALUES ('p-tick', 'w-tick', 0, 10)").run();
  db.prepare("INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, playlist_id) VALUES ('d-tick', ?, 'w-qa3plug', 'S', '123456', 'p-tick')").run(ADMIN);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: ADMIN, role: 'platform_admin' }; next(); });
  app.use('/', require('../routes/admin-plugins'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

const post = async (p, body) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const enabledRow = (id) => db.prepare('SELECT enabled FROM plugin_state WHERE id = ?').get(id);

test('gaps-10: disabling a plugin whose widget is on a screen asks for confirmation, with the counts', async () => {
  const r = await post('/qatick/disable');
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, 'PLUGIN_IN_USE');
  assert.equal(r.body.widgets, 1);
  assert.equal(r.body.screens, 1);
  assert.equal(enabledRow('qatick'), undefined, 'nothing changed without the confirmation');

  const ok = await post('/qatick/disable', { confirm: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.restart_required, true);
  assert.equal(ok.body.widgets, 1);
  assert.equal(enabledRow('qatick').enabled, 0);
});

test('gaps-10: unpinning a plugin whose widget is on a screen asks for confirmation too', async () => {
  db.prepare("INSERT INTO plugin_allowlist (plugin_id, sha256, source, approved_by, approved_at) VALUES ('qatick', ?, 'pin', ?, strftime('%s','now'))").run('a'.repeat(64), ADMIN);
  const r = await post('/qatick/unpin');
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'PLUGIN_IN_USE');
  assert.ok(db.prepare("SELECT 1 FROM plugin_allowlist WHERE plugin_id = 'qatick'").get(), 'still pinned');
  const ok = await post('/qatick/unpin', { confirm: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(db.prepare("SELECT 1 FROM plugin_allowlist WHERE plugin_id = 'qatick'").get(), undefined);
});

test('gaps-10: a plugin nobody uses is disabled at once, as before', async () => {
  const r = await post('/idle/disable');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.widgets, 0);
});

test('gaps-10: approving a replacement for a loaded plugin reports restart_required: true', async (t) => {
  const real = submissions.approve;
  submissions.approve = async () => ({ id: 7, plugin_id: 'qatick', status: 'approved' });
  t.after(() => { submissions.approve = real; });
  const r = await post('/submissions/7/approve', { replace: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.restart_required, true, 'the old code keeps rendering until a restart');
  assert.equal(r.body.next, 'restart');

  submissions.approve = async () => ({ id: 8, plugin_id: 'brand-new', status: 'approved' });
  const fresh = await post('/submissions/8/approve', {});
  assert.equal(fresh.body.restart_required, false, 'a plugin that is not loaded yet is enabled next, as before');
});

test('gaps-10: a widget whose type is gone renders a quiet blank', async () => {
  const { renderWidgetHtml } = require('../routes/widgets');
  const html = await renderWidgetHtml('no-such-type-qa3', {}, {});
  assert.match(html, /name="st-widget" content="unknown"/);
  assert.doesNotMatch(html, /Unknown widget/);
});
