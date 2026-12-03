'use strict';

/*
 * Follow-up to #1040 and #1041: a kiosk page's render URL is public and its id is visible in any
 * widget that frames it, so any tenant could save a webpage widget pointing at another workspace's
 * page. The page routes then treated that stranger's widget as one of the page's own:
 *   - the owner could not delete the page (409 naming the stranger's playlists),
 *   - once the stranger unlisted it, the owner's delete deleted the stranger's widget,
 *   - the owner's save bumped and pushed to the stranger's widget and screens,
 *   - the owner's save ran the corporate guard against the stranger's widget.
 * A workspace page now counts only widgets of its own workspace. A platform template (no workspace)
 * still counts widgets everywhere, and only a platform admin can save or delete one.
 *
 * Also (#1034, #1040 style): another tenant's page id answers exactly like an unknown id (404, same
 * body), while a read-only member of the page's workspace keeps its 403.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-kiosk-tenant-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-kiosk-tenant';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const devicesPlaying = require('../lib/devices-playing');
const commandQueue = require('../lib/command-queue');
const corpGuard = require('../lib/corporate/guard');

const OA = 'o-kt-a', OB = 'o-kt-b';
const WSA = 'ws-kt-a', WSA2 = 'ws-kt-a2', WSB = 'ws-kt-b';
const OWNER = 'u-kt-owner', VIEWER = 'u-kt-viewer', SIBLING = 'u-kt-sibling', ATTACKER = 'u-kt-attacker', PADMIN = 'u-kt-padmin';
const homeWs = { [OWNER]: WSA, [VIEWER]: WSA, [SIBLING]: WSA2, [ATTACKER]: WSB, [PADMIN]: WSA };

// What a save asked and pushed, and which widgets the corporate guard was asked about.
const asked = [];
const pushed = [];
const guarded = [];
devicesPlaying.devicesPlayingWidget = (id) => { asked.push(id); return [`dev-of-${id}`]; };
commandQueue.queueOrEmitPlaylistUpdate = (_ns, deviceId) => { pushed.push(deviceId); };
const realAssert = corpGuard.assertMediaWritable;
corpGuard.assertMediaWritable = (who, type, id) => { guarded.push(id); return realAssert(who, type, id); };
const resetSpies = () => { asked.length = 0; pushed.length = 0; guarded.length = 0; };

let server, base;
const tokenOf = (u) => generateToken(db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(u), homeWs[u]);
async function call(who, method, p, body, headers = {}) {
  const r = await fetch(`${base}${p}`, {
    method,
    headers: { Authorization: `Bearer ${tokenOf(who)}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json, type: r.headers.get('content-type') };
}

const U = () => crypto.randomUUID();
function page(ws, name = 'Lobby') {
  const id = U();
  db.prepare('INSERT INTO kiosk_pages (id, user_id, workspace_id, name, config) VALUES (?, ?, ?, ?, ?)')
    .run(id, ws ? OWNER : PADMIN, ws, name, JSON.stringify({ title: 'Old' }));
  return id;
}
function frame(ws, user, pageId, { absolute = false } = {}) {
  const id = U();
  const url = `${absolute ? 'https://signage.example' : ''}/api/kiosk/${pageId}/render`;
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config, updated_at) VALUES (?, ?, ?, 'webpage', 'Kiosk', ?, 1000)")
    .run(id, user, ws, JSON.stringify({ url }));
  return id;
}
function playlistWith(ws, user, name, widgetId) {
  const id = U();
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(id, user, ws, name);
  db.prepare('INSERT INTO playlist_items (playlist_id, widget_id, sort_order, duration_sec) VALUES (?, ?, 0, 10)').run(id, widgetId);
  return id;
}
const widgetRow = (id) => db.prepare('SELECT * FROM widgets WHERE id = ?').get(id);
const pageRow = (id) => db.prepare('SELECT * FROM kiosk_pages WHERE id = ?').get(id);

before(async () => {
  db.prepare(`INSERT INTO users (id, email, password_hash, role) VALUES
    (?, 'kto@t.local', 'x', 'user'), (?, 'ktv@t.local', 'x', 'user'), (?, 'kts@t.local', 'x', 'user'),
    (?, 'kta@t.local', 'x', 'user'), (?, 'ktp@t.local', 'x', 'platform_admin')`)
    .run(OWNER, VIEWER, SIBLING, ATTACKER, PADMIN);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?), (?, ?, ?)').run(OA, 'Org A', OWNER, OB, 'Org B', ATTACKER);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)')
    .run(WSA, OA, 'A', WSA2, OA, 'A2', WSB, OB, 'B');
  db.prepare(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES
    (?, ?, 'workspace_admin'), (?, ?, 'workspace_viewer'), (?, ?, 'workspace_editor'), (?, ?, 'workspace_admin'), (?, ?, 'workspace_admin')`)
    .run(WSA, OWNER, WSA, VIEWER, WSA2, SIBLING, WSB, ATTACKER, WSA, PADMIN);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner'), (?, ?, 'org_owner')")
    .run(OA, OWNER, OB, ATTACKER);

  const app = express();
  app.use(express.json());
  app.set('io', { of: () => ({}) });
  app.use('/api/kiosk', requireAuth, resolveTenancy, require('../routes/kiosk'));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  try { server.close(); } catch { /* */ }
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

test('a widget in another workspace framing the page: the save neither pushes to it nor checks it', async () => {
  const pid = page(WSA);
  const mine = frame(WSA, OWNER, pid);
  const theirs = frame(WSB, ATTACKER, pid, { absolute: true });
  playlistWith(WSB, ATTACKER, 'Attacker playlist', theirs);
  resetSpies();
  const r = await call(OWNER, 'PUT', `/api/kiosk/${pid}`, { config: { title: 'New' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(JSON.parse(pageRow(pid).config).title, 'New');
  assert.ok(widgetRow(mine).updated_at > 1000, 'the page\'s own widget is re-revved');
  assert.equal(widgetRow(theirs).updated_at, 1000, 'the other workspace\'s widget is untouched');
  assert.deepEqual(asked, [mine], 'only the own widget\'s screens are looked up');
  assert.deepEqual(pushed, [`dev-of-${mine}`]);
  assert.deepEqual(guarded, [mine], 'the corporate guard is asked about the own widget only');
});

test('matching follows the PAGE\'s workspace, not the caller\'s: an org owner working in a sibling workspace still pushes', async () => {
  const pid = page(WSA);
  const relative = frame(WSA, OWNER, pid);
  const absolute = frame(WSA, OWNER, pid, { absolute: true });
  const sibling = frame(WSA2, SIBLING, pid);
  resetSpies();
  const r = await call(OWNER, 'PUT', `/api/kiosk/${pid}`, { config: { title: 'From A2' } }, { 'X-Workspace-Id': WSA2 });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(asked.sort(), [relative, absolute].sort(), 'both URL forms of the page\'s own widgets, nothing in the caller\'s workspace');
  assert.equal(widgetRow(sibling).updated_at, 1000);
});

test('a widget in another workspace framing the page: the owner deletes it, and the stranger\'s widget stays', async () => {
  const pid = page(WSA);
  const listed = frame(WSB, ATTACKER, pid);
  playlistWith(WSB, ATTACKER, 'Attacker playlist', listed);
  const dev = U();
  db.prepare("INSERT INTO devices (id, user_id, workspace_id, name) VALUES (?, ?, ?, 'Attacker screen')").run(dev, ATTACKER, WSB);
  db.prepare("INSERT INTO schedules (id, user_id, workspace_id, device_id, widget_id, title, start_time, end_time) VALUES (?, ?, ?, ?, ?, 'Attacker schedule', '2026-01-01T00:00', '2026-01-01T01:00')")
    .run(U(), ATTACKER, WSB, dev, listed);
  const unlisted = frame(WSB, ATTACKER, pid);
  const r = await call(OWNER, 'DELETE', `/api/kiosk/${pid}`);
  assert.equal(r.status, 200, r.text);
  assert.doesNotMatch(r.text, /Attacker/, 'no foreign playlist or schedule is named');
  assert.equal(r.json.removed_widgets, 0);
  assert.equal(pageRow(pid), undefined, 'the page is gone');
  assert.ok(widgetRow(listed), 'the stranger\'s listed widget is not deleted');
  assert.ok(widgetRow(unlisted), 'the stranger\'s unlisted widget is not deleted');
});

test('a stranger\'s widget in no playlist is not deleted along with the owner\'s page', async () => {
  // Before this fix the owner's delete removed every webpage widget framing the page, in any workspace.
  const pid = page(WSA);
  const theirs = frame(WSB, ATTACKER, pid);
  const r = await call(OWNER, 'DELETE', `/api/kiosk/${pid}`);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.removed_widgets, 0);
  assert.ok(widgetRow(theirs), 'the other workspace\'s widget survives');
});

test('the same workspace: a page still in a playlist is refused with 409, and an unused one takes its widget along', async () => {
  const pid = page(WSA);
  const mine = frame(WSA, OWNER, pid);
  const pl = playlistWith(WSA, OWNER, 'Front desk', mine);
  const theirs = frame(WSB, ATTACKER, pid);
  playlistWith(WSB, ATTACKER, 'Attacker playlist', theirs);
  const r = await call(OWNER, 'DELETE', `/api/kiosk/${pid}`);
  assert.equal(r.status, 409, r.text);
  assert.equal(r.json.code, 'KIOSK_PAGE_IN_USE');
  assert.deepEqual(r.json.used_by, ['Front desk']);
  assert.ok(pageRow(pid));

  db.prepare('DELETE FROM playlist_items WHERE playlist_id = ?').run(pl);
  const ok = await call(OWNER, 'DELETE', `/api/kiosk/${pid}`);
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.removed_widgets, 1);
  assert.equal(widgetRow(mine), undefined, 'the page\'s own widget goes with it');
  assert.ok(widgetRow(theirs), 'the stranger\'s widget stays');
});

test('a platform template still counts widgets in every workspace, and only a platform admin may change it', async () => {
  const pid = page(null, 'Template');
  const a = frame(WSA, OWNER, pid);
  const b = frame(WSB, ATTACKER, pid);
  const pl = playlistWith(WSB, ATTACKER, 'Store B loop', b);

  for (const who of [OWNER, ATTACKER]) {
    const put = await call(who, 'PUT', `/api/kiosk/${pid}`, { config: { title: 'Pwned' } });
    assert.equal(put.status, 403);
    assert.equal(put.json.error, 'Platform admin required to modify shared kiosk pages');
    const del = await call(who, 'DELETE', `/api/kiosk/${pid}`);
    assert.equal(del.status, 403);
  }
  assert.equal(JSON.parse(pageRow(pid).config).title, 'Old');
  assert.ok(widgetRow(a) && widgetRow(b));
  // Every tenant can still read a template.
  assert.equal((await call(ATTACKER, 'GET', `/api/kiosk/${pid}`)).status, 200);

  resetSpies();
  const save = await call(PADMIN, 'PUT', `/api/kiosk/${pid}`, { config: { title: 'Fresh' } });
  assert.equal(save.status, 200, save.text);
  assert.ok(widgetRow(a).updated_at > 1000 && widgetRow(b).updated_at > 1000, 'both workspaces\' widgets are re-revved');
  assert.deepEqual(asked.sort(), [a, b].sort());

  const busy = await call(PADMIN, 'DELETE', `/api/kiosk/${pid}`);
  assert.equal(busy.status, 409);
  assert.deepEqual(busy.json.used_by, ['Store B loop']);
  db.prepare('DELETE FROM playlist_items WHERE playlist_id = ?').run(pl);
  const gone = await call(PADMIN, 'DELETE', `/api/kiosk/${pid}`);
  assert.equal(gone.status, 200, gone.text);
  assert.equal(gone.json.removed_widgets, 2);
  assert.equal(widgetRow(a), undefined);
  assert.equal(widgetRow(b), undefined);
});

test('another tenant\'s page id answers exactly like an unknown id, and changes nothing', async () => {
  const pid = page(WSA, 'Secret lobby');
  const mine = frame(WSA, OWNER, pid);
  const unknown = U();
  const callers = [
    ['another org', ATTACKER, {}],
    ['another org naming the victim workspace', ATTACKER, { 'X-Workspace-Id': WSA }],
    ['another workspace of the same org', SIBLING, {}],
    ['another workspace of the same org naming the victim workspace', SIBLING, { 'X-Workspace-Id': WSA }],
  ];
  const routes = [
    ['GET', undefined],
    ['PUT', { name: 'Pwned', config: { title: 'Pwned' } }],
    ['DELETE', undefined],
  ];
  const before = JSON.stringify([pageRow(pid), widgetRow(mine)]);
  for (const [label, who, headers] of callers) {
    for (const [method, body] of routes) {
      const u = await call(who, method, `/api/kiosk/${unknown}`, body, headers);
      const f = await call(who, method, `/api/kiosk/${pid}`, body, headers);
      assert.equal(u.status, 404, `${method}, ${label}: unknown id`);
      assert.equal(f.status, u.status, `${method}, ${label}: status leaks existence (${f.text})`);
      assert.equal(f.text, u.text, `${method}, ${label}: body leaks existence`);
      assert.equal(f.type, u.type, `${method}, ${label}: content type differs`);
      assert.deepEqual(f.json, { error: 'Page not found' });
    }
  }
  assert.equal(JSON.stringify([pageRow(pid), widgetRow(mine)]), before, 'nothing was changed');
});

test('a read-only member of the page\'s workspace keeps the role 403, and the owner still reads and saves', async () => {
  const pid = page(WSA);
  const r = await call(VIEWER, 'PUT', `/api/kiosk/${pid}`, { config: { title: 'Viewer' } });
  assert.equal(r.status, 403);
  assert.equal(r.json.error, 'Read-only access');
  assert.equal((await call(VIEWER, 'DELETE', `/api/kiosk/${pid}`)).status, 403);
  assert.equal((await call(VIEWER, 'GET', `/api/kiosk/${pid}`)).status, 200);
  assert.equal((await call(OWNER, 'GET', `/api/kiosk/${pid}`)).status, 200);
  assert.equal(JSON.parse(pageRow(pid).config).title, 'Old');
});
