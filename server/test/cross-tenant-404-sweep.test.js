'use strict';

/*
 * Follow-up to #1034 (widgets): every other by-id surface in content, playlists, assignments and
 * slide decks answers an id of a workspace the caller cannot reach exactly like an id that does not
 * exist. They used to answer 403 ("Access denied", "Widget is not in this playlist's workspace",
 * "Not your content", ...), which told any account holder which ids exist in other tenants.
 *
 *   - by-id routes (content, playlist, deck, device, playlist item): another org, another workspace
 *     of the same org, and both with "X-Workspace-Id" naming the victim's workspace get the same
 *     status, body and content type as an unknown id, and nothing changes
 *   - ids named in a BODY (content_id, widget_id, child_playlist_id, device_id, folder_id, batch ids)
 *     from a workspace the caller cannot reach: the same answer as an unknown id
 *   - 403 stays where the caller can see the resource and their role cannot change it: a read-only
 *     member, a platform template, and an org owner referencing their other workspace's content
 *   - the owner and the org owner still succeed
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-xt404-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-xt404';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');

const U = () => crypto.randomUUID();
const OA = 'o-xt-a', OB = 'o-xt-b';
const WSA = 'ws-xt-a', WSA2 = 'ws-xt-a2', WSB = 'ws-xt-b';
const OWNER = 'u-xt-owner', VIEWER = 'u-xt-viewer', SIBLING = 'u-xt-sibling', OTHER = 'u-xt-other';
const homeWs = { [OWNER]: WSA, [VIEWER]: WSA, [SIBLING]: WSA2, [OTHER]: WSB };

// Victim (WSA) resources.
const C = U(), TPL_C = U(), W = 'w-xt-a', P = 'pl-xt-a', CH = 'pl-xt-a-child', D = 'd-xt-a', K = 'deck-xt-a', F = 'f-xt-a';
const L = 'lay-xt-a', TPL_L = 'lay-xt-template', TPL_Z = 'zone-xt-template', LEGACY_P = 'pl-xt-legacy';
let I; // an item of P
// The callers' own resources, to name a foreign id in a body.
const own = {
  [OTHER]: { ws: WSB, c: U(), p: 'pl-xt-b', d: 'd-xt-b', item: null },
  [SIBLING]: { ws: WSA2, c: U(), p: 'pl-xt-a2', d: 'd-xt-a2', item: null },
};
const UNKNOWN_UUID = U();
const UNKNOWN = 'xt-does-not-exist';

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

// Everything a refused request could have changed.
const TABLES = ['content', 'content_folders', 'playlists', 'playlist_items', 'playlist_item_zone_sources', 'devices', 'slide_decks', 'widgets', 'layouts'];
const snapshot = () => JSON.stringify(TABLES.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));

const CALLERS = [
  ['another org', OTHER, {}],
  ['another org naming the victim workspace', OTHER, { 'X-Workspace-Id': WSA }],
  ['another workspace of the same org', SIBLING, {}],
  ['another workspace of the same org naming the victim workspace', SIBLING, { 'X-Workspace-Id': WSA }],
];

// A batch error names the id it stopped on ("Content not found: <id>"); that echo of the caller's
// own input is masked so the comparison is about everything else.
const mask = (text, id) => text.split(String(id)).join('<id>');

async function assertSameAsUnknown(label, who, headers, method, foreignPath, unknownPath, foreignBody, unknownBody, expect, ids) {
  const unknown = await call(who, method, unknownPath, unknownBody, headers);
  const foreign = await call(who, method, foreignPath, foreignBody, headers);
  assert.equal(unknown.status, expect.status, `${label}: unknown id (${unknown.text})`);
  assert.equal(foreign.status, unknown.status, `${label}: status leaks existence (${foreign.text})`);
  assert.equal(mask(foreign.text, ids[0]), mask(unknown.text, ids[1]), `${label}: body leaks existence`);
  assert.equal(foreign.type, unknown.type, `${label}: content type differs`);
  if (expect.body) assert.deepEqual(foreign.json, expect.body, label);
}

before(async () => {
  fs.mkdirSync(require('../config').contentDir, { recursive: true });
  db.prepare(`INSERT INTO users (id, email, password_hash, role) VALUES
    (?, 'xto@t.local', 'x', 'user'), (?, 'xtv@t.local', 'x', 'user'), (?, 'xts@t.local', 'x', 'user'), (?, 'xtb@t.local', 'x', 'user')`)
    .run(OWNER, VIEWER, SIBLING, OTHER);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?), (?, ?, ?)').run(OA, 'Org A', OWNER, OB, 'Org B', OTHER);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)')
    .run(WSA, OA, 'A', WSA2, OA, 'A2', WSB, OB, 'B');
  db.prepare(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES
    (?, ?, 'workspace_admin'), (?, ?, 'workspace_viewer'), (?, ?, 'workspace_editor'), (?, ?, 'workspace_admin')`)
    .run(WSA, OWNER, WSA, VIEWER, WSA2, SIBLING, WSB, OTHER);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner'), (?, ?, 'org_owner')")
    .run(OA, OWNER, OB, OTHER);

  const content = db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, mime_type, filepath, duration_sec) VALUES (?, ?, ?, ?, 'image/png', '', 10)");
  content.run(C, OWNER, WSA, 'victim.png');
  content.run(TPL_C, null, null, 'template.png');
  db.prepare("INSERT INTO content_folders (id, name, user_id, workspace_id) VALUES (?, 'Victim folder', ?, ?)").run(F, OWNER, WSA);
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, ?, ?, 'clock', 'Clock', '{}')").run(W, OWNER, WSA);
  const pl = db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)");
  pl.run(P, OWNER, WSA, 'Victim playlist');
  pl.run(CH, OWNER, WSA, 'Victim child');
  const item = db.prepare('INSERT INTO playlist_items (playlist_id, content_id, sort_order, duration_sec) VALUES (?, ?, 0, 10)');
  I = item.run(P, C).lastInsertRowid;
  const dev = db.prepare("INSERT INTO devices (id, user_id, workspace_id, name, playlist_id) VALUES (?, ?, ?, ?, ?)");
  dev.run(D, OWNER, WSA, 'Victim screen', P);
  db.prepare("INSERT INTO slide_decks (id, workspace_id, user_id, name, doc, created_at, updated_at) VALUES (?, ?, ?, 'Victim deck', '{\"slides\":[]}', 0, 0)")
    .run(K, WSA, OWNER);
  // A layout of the victim workspace, a template layout every tenant may use, and a legacy playlist in
  // no workspace (reachable by nobody).
  const lay = db.prepare('INSERT INTO layouts (id, user_id, workspace_id, name, is_template) VALUES (?, ?, ?, ?, ?)');
  lay.run(L, OWNER, WSA, 'Victim layout', 0);
  lay.run(TPL_L, null, null, 'Template', 1);
  db.prepare("INSERT INTO layout_zones (id, layout_id, name) VALUES (?, ?, 'Main')").run(TPL_Z, TPL_L);
  pl.run(LEGACY_P, OWNER, null, 'Legacy');
  for (const [who, o] of Object.entries(own)) {
    content.run(o.c, who, o.ws, 'mine.png');
    pl.run(o.p, who, o.ws, 'Mine');
    o.item = item.run(o.p, o.c).lastInsertRowid;
    dev.run(o.d, who, o.ws, 'My screen', o.p);
  }

  const app = express();
  app.use(express.json());
  app.set('io', null);
  app.use('/api/content', requireAuth, resolveTenancy, require('../routes/content'));
  app.use('/api/playlists', requireAuth, resolveTenancy, require('../routes/playlists'));
  app.use('/api/assignments', requireAuth, resolveTenancy, require('../routes/assignments'));
  app.use('/api/slide-decks', requireAuth, resolveTenancy, require('../routes/slide-decks'));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  try { server.close(); } catch { /* */ }
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

// [label, method, path(id), body, unknown id, expected unknown answer]
const CONTENT_NF = { status: 404, body: { error: 'Content not found' } };
const PLAYLIST_NF = { status: 404, body: { error: 'playlist not found' } };
const DEVICE_NF = { status: 404, body: { error: 'Device not found' } };
const ITEM_NF = { status: 404, body: { error: 'Item not found' } };
const DECK_NF = { status: 404, body: { error: 'Deck not found' } };
const BY_ID = () => [
  ['GET content', 'GET', (id) => `/api/content/${id}`, undefined, C, UNKNOWN_UUID, CONTENT_NF],
  ['PUT content', 'PUT', (id) => `/api/content/${id}`, { filename: 'pwned.png' }, C, UNKNOWN_UUID, CONTENT_NF],
  ['DELETE content', 'DELETE', (id) => `/api/content/${id}`, undefined, C, UNKNOWN_UUID, CONTENT_NF],
  ['GET content usage', 'GET', (id) => `/api/content/${id}/usage`, undefined, C, UNKNOWN_UUID, CONTENT_NF],
  ['POST content bundle-preview', 'POST', (id) => `/api/content/${id}/bundle-preview`, {}, C, UNKNOWN_UUID, CONTENT_NF],
  ['batch delete', 'POST', () => '/api/content/batch/delete', null, C, UNKNOWN_UUID, { status: 404 }],
  ['batch move', 'POST', () => '/api/content/batch/move', null, C, UNKNOWN_UUID, { status: 404 }],
  ['batch tags', 'POST', () => '/api/content/batch/tags', null, C, UNKNOWN_UUID, { status: 404 }],
  ['GET playlist', 'GET', (id) => `/api/playlists/${id}`, undefined, P, UNKNOWN, PLAYLIST_NF],
  ['PUT playlist', 'PUT', (id) => `/api/playlists/${id}`, { name: 'Pwned' }, P, UNKNOWN, PLAYLIST_NF],
  ['DELETE playlist', 'DELETE', (id) => `/api/playlists/${id}`, undefined, P, UNKNOWN, PLAYLIST_NF],
  ['publish playlist', 'POST', (id) => `/api/playlists/${id}/publish`, {}, P, UNKNOWN, PLAYLIST_NF],
  ['GET playlist items', 'GET', (id) => `/api/playlists/${id}/items`, undefined, P, UNKNOWN, PLAYLIST_NF],
  ['add playlist item', 'POST', (id) => `/api/playlists/${id}/items`, null, P, UNKNOWN, PLAYLIST_NF],
  ['assign playlist', 'POST', (id) => `/api/playlists/${id}/assign`, null, P, UNKNOWN, PLAYLIST_NF],
  ['GET screen assignments', 'GET', (id) => `/api/assignments/device/${id}`, undefined, D, UNKNOWN, DEVICE_NF],
  ['add to screen', 'POST', (id) => `/api/assignments/device/${id}`, null, D, UNKNOWN, DEVICE_NF],
  ['reorder screen', 'POST', (id) => `/api/assignments/device/${id}/reorder`, { items: [] }, D, UNKNOWN, DEVICE_NF],
  ['copy to a screen', 'POST', null, {}, D, UNKNOWN, DEVICE_NF],
  ['PUT screen item', 'PUT', (id) => `/api/assignments/${id}`, { duration_sec: 99 }, () => I, 987654321, ITEM_NF],
  ['DELETE screen item', 'DELETE', (id) => `/api/assignments/${id}`, undefined, () => I, 987654321, ITEM_NF],
  ['GET deck', 'GET', (id) => `/api/slide-decks/${id}`, undefined, K, UNKNOWN, DECK_NF],
  ['PUT deck', 'PUT', (id) => `/api/slide-decks/${id}`, { name: 'Pwned', doc: { slides: [] } }, K, UNKNOWN, DECK_NF],
  ['publish deck', 'POST', (id) => `/api/slide-decks/${id}/publish`, {}, K, UNKNOWN, DECK_NF],
  ['DELETE deck', 'DELETE', (id) => `/api/slide-decks/${id}`, undefined, K, UNKNOWN, DECK_NF],
];

test('another tenant gets the unknown-id answer on every by-id route, byte for byte, and changes nothing', async () => {
  const before = snapshot();
  for (const [name, method, p, body, foreignId, unknownId, expect] of BY_ID()) {
    for (const [label, who, headers] of CALLERS) {
      const o = own[who];
      const fid = typeof foreignId === 'function' ? foreignId() : foreignId;
      // Routes whose id travels in the body, or that need the caller's own resource in the body.
      const bodyFor = (id) => {
        if (name.startsWith('batch')) return { ids: [id], add: ['x'], folder_id: null };
        if (name === 'add playlist item' || name === 'add to screen') return { content_id: o.c };
        if (name === 'assign playlist') return { device_id: o.d };
        return body;
      };
      const pathFor = (id) => (name === 'copy to a screen' ? `/api/assignments/device/${o.d}/copy-to/${id}` : p(id));
      await assertSameAsUnknown(`${name}, ${label}`, who, headers, method,
        pathFor(fid), pathFor(unknownId), bodyFor(fid), bodyFor(unknownId), expect, [fid, unknownId]);
    }
  }
  assert.equal(snapshot(), before, 'nothing was changed');
});

test('an id of another tenant named in a body answers like an unknown id, and changes nothing', async () => {
  const before = snapshot();
  for (const [label, who, headers] of CALLERS) {
    const o = own[who];
    const cases = [
      ['playlist add content', 'POST', `/api/playlists/${o.p}/items`, (id) => ({ content_id: id }), C, CONTENT_NF],
      ['playlist add widget', 'POST', `/api/playlists/${o.p}/items`, (id) => ({ widget_id: id }), W, { status: 404, body: { error: 'Widget not found' } }],
      ['playlist add child', 'POST', `/api/playlists/${o.p}/items`, (id) => ({ child_playlist_id: id }), CH, { status: 404, body: { error: 'Child playlist not found' } }],
      ['playlist replace content', 'PUT', `/api/playlists/${o.p}/items/${o.item}`, (id) => ({ content_id: id }), C, CONTENT_NF],
      ['playlist replace widget', 'PUT', `/api/playlists/${o.p}/items/${o.item}`, (id) => ({ widget_id: id }), W, { status: 404, body: { error: 'Widget not found' } }],
      ['playlist transition', 'POST', `/api/playlists/${o.p}/items/selection`, (id) => ({ action: 'transition', ids: [o.item], widget_id: id }), W, { status: 404, body: { error: 'Widget not found' } }],
      ['playlist assign device', 'POST', `/api/playlists/${o.p}/assign`, (id) => ({ device_id: id }), D, DEVICE_NF],
      ['playlist add layout item', 'POST', `/api/playlists/${o.p}/items`, (id) => ({ layout_ref_id: id }), L, { status: 404, body: { error: 'Layout not found' } }],
      ['playlist zone source', 'POST', `/api/playlists/${o.p}/items`, (id) => ({ layout_ref_id: TPL_L, zone_sources: { [TPL_Z]: id } }), P, { status: 404, body: { error: 'Zone playlist not found' } }],
      ['playlist layout zone map', 'GET', null, null, L, { status: 404, body: { error: 'Layout not found' } }],
      ['playlist set layout', 'PUT', `/api/playlists/${o.p}`, (id) => ({ layout_id: id }), L, { status: 400, body: { error: 'Layout not found' } }],
      ['screen add content', 'POST', `/api/assignments/device/${o.d}`, (id) => ({ content_id: id }), C, CONTENT_NF],
      ['screen add widget', 'POST', `/api/assignments/device/${o.d}`, (id) => ({ widget_id: id }), W, { status: 404, body: { error: 'Widget not found' } }],
      ['screen add child', 'POST', `/api/assignments/device/${o.d}`, (id) => ({ child_playlist_id: id }), CH, { status: 404, body: { error: 'Child playlist not found' } }],
      ['screen item edit on another screen', 'PUT', `/api/assignments/${o.item}`, (id) => ({ duration_sec: 99, device_id: id }), D, DEVICE_NF],
      ['content move to folder', 'PUT', `/api/content/${o.c}`, (id) => ({ folder_id: id }), F, { status: 400, body: { error: 'Invalid folder_id' } }],
      ['batch move to folder', 'POST', '/api/content/batch/move', (id) => ({ ids: [o.c], folder_id: id }), F, { status: 400, body: { error: 'Invalid folder_id' } }],
    ];
    for (const [name, method, p, body, foreignId, expect] of cases) {
      if (!p) { // the id travels in the query string
        const at = (id) => `/api/playlists/${o.p}/layout-zone-map?layout_id=${id}`;
        await assertSameAsUnknown(`${name}, ${label}`, who, headers, method, at(foreignId), at(UNKNOWN_UUID), undefined, undefined, expect, [foreignId, UNKNOWN_UUID]);
        continue;
      }
      await assertSameAsUnknown(`${name}, ${label}`, who, headers, method, p, p, body(foreignId), body(UNKNOWN_UUID), expect, [foreignId, UNKNOWN_UUID]);
    }
    // Bulk add reports per-id skips: another tenant's id is skipped for the same reason as a missing one.
    const bulk = await call(who, 'POST', `/api/playlists/${o.p}/items/bulk`, { content_ids: [C, UNKNOWN_UUID] }, headers);
    assert.ok(bulk.json && Array.isArray(bulk.json.skipped), `bulk add, ${label}: ${bulk.text}`);
    const reasons = Object.fromEntries((bulk.json.skipped || []).map((s) => [s.content_id, s.reason]));
    assert.equal(reasons[C], reasons[UNKNOWN_UUID], `bulk add, ${label}: skip reason leaks existence`);
    assert.equal(reasons[C], 'not found');
  }
  assert.equal(snapshot(), before, 'nothing was changed');
});

test('a read-only member of the victim workspace still gets 403 on writes, and can read', async () => {
  for (const p of [`/api/content/${C}`, `/api/playlists/${P}`, `/api/assignments/device/${D}`, `/api/slide-decks/${K}`]) {
    assert.equal((await call(VIEWER, 'GET', p)).status, 200, p);
  }
  const writes = [
    ['PUT', `/api/content/${C}`, { filename: 'x.png' }],
    ['DELETE', `/api/content/${C}`],
    ['PUT', `/api/playlists/${P}`, { name: 'x' }],
    ['POST', `/api/playlists/${P}/items`, { content_id: C }],
    ['DELETE', `/api/playlists/${P}`],
    ['POST', `/api/assignments/device/${D}`, { content_id: C }],
    ['PUT', `/api/assignments/${I}`, { duration_sec: 99 }],
    ['DELETE', `/api/assignments/${I}`],
    ['PUT', `/api/slide-decks/${K}`, { name: 'x' }],
    ['POST', `/api/slide-decks/${K}/publish`, {}],
    ['DELETE', `/api/slide-decks/${K}`],
  ];
  const before = snapshot();
  for (const [method, p, body] of writes) {
    const r = await call(VIEWER, method, p, body);
    assert.equal(r.status, 403, `${method} ${p}: ${r.text}`);
    assert.deepEqual(r.json, { error: 'Read-only access' }, `${method} ${p}`);
  }
  // Batch: the viewer can see the row, so the answer is still the 403.
  const b = await call(VIEWER, 'POST', '/api/content/batch/delete', { ids: [C] });
  assert.equal(b.status, 403);
  assert.deepEqual(b.json, { error: `Access denied for content: ${C}` });
  assert.equal(snapshot(), before);
});

test('a platform template stays visible to everyone: readable, and still 403 to change', async () => {
  assert.equal((await call(OTHER, 'GET', `/api/content/${TPL_C}`)).status, 200);
  const r = await call(OTHER, 'PUT', `/api/content/${TPL_C}`, { filename: 'mine.png' });
  assert.equal(r.status, 403);
  assert.deepEqual(r.json, { error: 'Platform admin required to modify shared content' });
  const b = await call(OTHER, 'POST', '/api/content/batch/delete', { ids: [TPL_C] });
  assert.equal(b.status, 403);
  assert.deepEqual(b.json, { error: `Access denied for content: ${TPL_C}` });
});

test('a playlist in no workspace is not found by id, nor as a child or a zone source', async () => {
  const before = snapshot();
  assert.deepEqual((await call(OWNER, 'GET', `/api/playlists/${LEGACY_P}`)).json, { error: 'playlist not found' });
  const child = await call(OWNER, 'POST', `/api/playlists/${P}/items`, { child_playlist_id: LEGACY_P });
  assert.equal(child.status, 404, child.text);
  assert.deepEqual(child.json, { error: 'Child playlist not found' });
  const screen = await call(OWNER, 'POST', `/api/assignments/device/${D}`, { child_playlist_id: LEGACY_P });
  assert.equal(screen.status, 404, screen.text);
  assert.deepEqual(screen.json, { error: 'Child playlist not found' });
  const zone = await call(OWNER, 'POST', `/api/playlists/${P}/items`, { layout_ref_id: TPL_L, zone_sources: { [TPL_Z]: LEGACY_P } });
  assert.equal(zone.status, 404, zone.text);
  assert.deepEqual(zone.json, { error: 'Zone playlist not found' });
  assert.equal(snapshot(), before);
});

test('an org owner still reaches a sibling workspace, and still gets the specific 403 across their own workspaces', async () => {
  const o = own[SIBLING];
  const hdr = { 'X-Workspace-Id': WSA2 };
  for (const p of [`/api/content/${o.c}`, `/api/playlists/${o.p}`, `/api/assignments/device/${o.d}`]) {
    const r = await call(OWNER, 'GET', p, undefined, hdr);
    assert.equal(r.status, 200, `${p}: ${r.text}`);
  }
  // The org owner can see WSA2's content, so naming it in a WSA playlist keeps the specific refusal.
  const add = await call(OWNER, 'POST', `/api/playlists/${P}/items`, { content_id: o.c });
  assert.equal(add.status, 403, add.text);
  assert.deepEqual(add.json, { error: 'Content is not in this playlist\'s workspace' });
  const screen = await call(OWNER, 'POST', `/api/assignments/device/${D}`, { content_id: o.c });
  assert.equal(screen.status, 403, screen.text);
  assert.deepEqual(screen.json, { error: 'Content is not in this device\'s workspace' });
  const child = await call(OWNER, 'POST', `/api/playlists/${P}/items`, { child_playlist_id: o.p });
  assert.equal(child.status, 403, child.text);
  assert.deepEqual(child.json, { error: 'Child playlist is not in this playlist\'s workspace' });
  const assign = await call(OWNER, 'POST', `/api/playlists/${P}/assign`, { device_id: o.d });
  assert.equal(assign.status, 403, assign.text);
  assert.deepEqual(assign.json, { error: 'Device is not in this playlist\'s workspace' });
});

test('the owner still reads, edits, adds, assigns and deletes', async () => {
  assert.equal((await call(OWNER, 'GET', `/api/content/${C}`)).status, 200);
  const put = await call(OWNER, 'PUT', `/api/content/${C}`, { folder_id: F });
  assert.equal(put.status, 200, put.text);
  assert.equal(db.prepare('SELECT folder_id FROM content WHERE id = ?').get(C).folder_id, F);
  assert.equal((await call(OWNER, 'GET', `/api/playlists/${P}`)).status, 200);
  const addW = await call(OWNER, 'POST', `/api/playlists/${P}/items`, { widget_id: W });
  assert.equal(addW.status, 201, addW.text);
  const addCh = await call(OWNER, 'POST', `/api/playlists/${P}/items`, { child_playlist_id: CH });
  assert.equal(addCh.status, 201, addCh.text);
  const assign = await call(OWNER, 'POST', `/api/playlists/${P}/assign`, { device_id: D });
  assert.equal(assign.status, 200, assign.text);
  const screen = await call(OWNER, 'POST', `/api/assignments/device/${D}`, { content_id: C });
  assert.equal(screen.status, 201, screen.text);
  const edit = await call(OWNER, 'PUT', `/api/assignments/${I}`, { duration_sec: 15 });
  assert.equal(edit.status, 200, edit.text);
  assert.equal((await call(OWNER, 'GET', `/api/slide-decks/${K}`)).status, 200);
  const del = await call(OWNER, 'DELETE', `/api/slide-decks/${K}`);
  assert.equal(del.status, 200, del.text);
  // Gone is gone: the same answer the other tenant got.
  assert.deepEqual((await call(OWNER, 'GET', `/api/slide-decks/${K}`)).json, { error: 'Deck not found' });
  const delC = await call(OWNER, 'DELETE', `/api/content/${C}`);
  assert.equal(delC.status, 200, delC.text);
  assert.deepEqual((await call(OWNER, 'GET', `/api/content/${C}`)).json, { error: 'Content not found' });
});
