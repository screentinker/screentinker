'use strict';

/*
 * A widget of a workspace the caller cannot reach answers exactly like an id that does not exist
 * (routes/widgets.js checkWidgetRead / checkWidgetWrite). It used to answer 403 "Access denied",
 * which told any account holder which widget ids exist in other tenants (found reviewing #1022).
 *
 *   - another org, another workspace of the same org, and an "X-Workspace-Id" naming the victim's
 *     workspace: same status, same body, same content type as an unknown id, on every verb
 *   - nothing is changed by those requests
 *   - 403 stays where the caller CAN see the widget and their role cannot change it: a read-only
 *     member, and a platform template for a non-platform user
 *   - the owner still reads, edits, duplicates and deletes
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-wx404-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-wx404';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');

const OA = 'o-wx-a', OB = 'o-wx-b';
const WSA = 'ws-wx-a', WSA2 = 'ws-wx-a2', WSB = 'ws-wx-b';
const OWNER = 'u-wx-owner', VIEWER = 'u-wx-viewer', SIBLING = 'u-wx-sibling', OTHER = 'u-wx-other';
const W = 'w-wx-menu', TPL = 'w-wx-platform', UNKNOWN = 'w-wx-does-not-exist';
const MENU = { title: 'Lunch', sections: [{ id: 's1', name: 'Mains', items: [{ id: 'fish', name: 'Fish', prices: ['12'] }] }] };

let server, base;
const homeWs = { [OWNER]: WSA, [VIEWER]: WSA, [SIBLING]: WSA2, [OTHER]: WSB };
const tokenOf = (u) => generateToken(db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(u), homeWs[u]);

async function call(who, method, p, body, headers = {}) {
  const r = await fetch(`${base}/api/widgets${p}`, {
    method,
    headers: { Authorization: `Bearer ${tokenOf(who)}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json, type: r.headers.get('content-type') };
}

// Every verb that names one widget by id and goes through checkWidgetRead / checkWidgetWrite.
const VERBS = [
  ['GET', (id) => `/${id}`, undefined],
  ['PUT', (id) => `/${id}`, { name: 'Pwned', config: MENU }],
  ['DELETE', (id) => `/${id}`, undefined],
  ['POST', (id) => `/${id}/duplicate`, { name: 'Copy' }],
  ['PATCH', (id) => `/${id}/menu-items/fish`, { sold_out: true }],
];

const row = (id) => db.prepare('SELECT * FROM widgets WHERE id = ?').get(id);
const count = () => db.prepare('SELECT COUNT(*) AS n FROM widgets').get().n;

before(async () => {
  db.prepare(`INSERT INTO users (id, email, password_hash, role) VALUES
    (?, 'wxo@t.local', 'x', 'user'), (?, 'wxv@t.local', 'x', 'user'), (?, 'wxs@t.local', 'x', 'user'), (?, 'wxb@t.local', 'x', 'user')`)
    .run(OWNER, VIEWER, SIBLING, OTHER);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?), (?, ?, ?)').run(OA, 'Org A', OWNER, OB, 'Org B', OTHER);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)')
    .run(WSA, OA, 'A', WSA2, OA, 'A2', WSB, OB, 'B');
  db.prepare(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES
    (?, ?, 'workspace_admin'), (?, ?, 'workspace_viewer'), (?, ?, 'workspace_editor'), (?, ?, 'workspace_admin')`)
    .run(WSA, OWNER, WSA, VIEWER, WSA2, SIBLING, WSB, OTHER);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner'), (?, ?, 'org_owner')")
    .run(OA, OWNER, OB, OTHER);
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, ?, ?, 'menu-board', 'Lunch', ?)")
    .run(W, OWNER, WSA, JSON.stringify(MENU));
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, NULL, NULL, 'clock', 'Shared clock', '{}')")
    .run(TPL);
  const app = express();
  app.use(express.json());
  app.set('io', null);
  app.use('/api/widgets', requireAuth, resolveTenancy, require('../routes/widgets'));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  try { server.close(); } catch { /* */ }
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

test('another tenant gets the unknown-id answer on every verb, byte for byte, and changes nothing', async () => {
  const before = row(W);
  const n = count();
  const callers = [
    ['another org', OTHER, {}],
    ['another org naming the victim workspace', OTHER, { 'X-Workspace-Id': WSA }],
    ['another workspace of the same org', SIBLING, {}],
    ['another workspace of the same org naming the victim workspace', SIBLING, { 'X-Workspace-Id': WSA }],
  ];
  for (const [method, p, body] of VERBS) {
    for (const [label, who, headers] of callers) {
      const unknown = await call(who, method, p(UNKNOWN), body, headers);
      const foreign = await call(who, method, p(W), body, headers);
      assert.equal(unknown.status, 404, `${method} ${label}: unknown id`);
      assert.equal(foreign.status, unknown.status, `${method} ${label}: status leaks existence (${foreign.text})`);
      assert.equal(foreign.text, unknown.text, `${method} ${label}: body leaks existence`);
      assert.equal(foreign.type, unknown.type, `${method} ${label}: content type differs`);
      assert.deepEqual(foreign.json, { error: 'Widget not found' });
    }
  }
  assert.deepEqual(row(W), before, 'the widget was not changed');
  assert.equal(count(), n, 'nothing was duplicated or deleted');
});

test('a read-only member of the widget\'s own workspace still gets 403 on writes, and can read', async () => {
  const g = await call(VIEWER, 'GET', `/${W}`);
  assert.equal(g.status, 200);
  assert.equal(g.json.id, W);
  for (const [method, p, body] of VERBS.filter(([m]) => m !== 'GET')) {
    const r = await call(VIEWER, method, p(W), body);
    assert.equal(r.status, 403, `${method}: ${r.text}`);
    assert.deepEqual(r.json, { error: 'Read-only access' });
  }
  assert.equal(row(W).name, 'Lunch');
});

test('a platform template stays readable by everyone and 403 to change for a non-platform user', async () => {
  assert.equal((await call(OTHER, 'GET', `/${TPL}`)).status, 200);
  const r = await call(OTHER, 'PUT', `/${TPL}`, { name: 'Mine now' });
  assert.equal(r.status, 403);
  assert.deepEqual(r.json, { error: 'Platform admin required to modify shared widgets' });
  assert.equal((await call(OTHER, 'DELETE', `/${TPL}`)).status, 403);
  assert.ok(row(TPL), 'the template is still there');
});

test('an org owner still reaches a widget of another workspace in their org', async () => {
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES ('w-wx-a2', ?, ?, 'clock', 'A2 clock', '{}')")
    .run(SIBLING, WSA2);
  const r = await call(OWNER, 'GET', '/w-wx-a2', undefined, { 'X-Workspace-Id': WSA2 });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.id, 'w-wx-a2');
});

test('the owner still reads, edits, flips an item, duplicates and deletes', async () => {
  assert.equal((await call(OWNER, 'GET', `/${W}`)).status, 200);
  const put = await call(OWNER, 'PUT', `/${W}`, { name: 'Dinner', config: MENU });
  assert.equal(put.status, 200, put.text);
  assert.equal(row(W).name, 'Dinner');
  const flip = await call(OWNER, 'PATCH', `/${W}/menu-items/fish`, { sold_out: true });
  assert.equal(flip.status, 200, flip.text);
  const dup = await call(OWNER, 'POST', `/${W}/duplicate`, { name: 'Dinner 2' });
  assert.equal(dup.status, 201, dup.text);
  assert.equal(row(dup.json.id).workspace_id, WSA);
  const del = await call(OWNER, 'DELETE', `/${W}`);
  assert.equal(del.status, 200, del.text);
  assert.equal(row(W), undefined);
  // Gone is gone, the same answer the other tenant got.
  assert.deepEqual((await call(OWNER, 'GET', `/${W}`)).json, { error: 'Widget not found' });
});
