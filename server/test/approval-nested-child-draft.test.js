'use strict';

/*
 * In a workspace that requires approval, flattening a nested playlist into a parent's live copy
 * must use what that child last RELEASED, never its unreviewed draft.
 *
 * The hole: an editor adds an item to a published child (the child becomes a draft waiting for
 * review), then an unrelated change to the parent (its playback order) is approved and released.
 * The parent's publish flattened the child's CURRENT playlist_items, so the child's draft item went
 * onto screens through the parent without anyone reviewing it. The approval of the parent only
 * stamps the child by its published snapshot (release-policy depsOf), so the reviewer never saw it.
 *
 * Same shape for a smart child (draft rules, or content newly matching its rules), a campaign zone
 * that plays a child, and a zone two levels down. Workspaces without approval keep live editing.
 */
process.env.DATA_DIR = require('path').join(require('os').tmpdir(), 'st-nested-draft-' + process.pid + '-' + Date.now());
process.env.JWT_SECRET = 'test-secret-nested-draft';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const releases = require('../lib/releases');

const O = 'org-nd', WS = 'ws-nd', WS2 = 'ws-nd-open';
const users = { admin: 'u-nd-admin', alice: 'u-nd-alice', bob: 'u-nd-bob', carol: 'u-nd-carol', other: 'u-nd-other' };
for (const [k, id] of Object.entries(users)) {
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user',?)").run(id, `${k}@nd.local`, k);
}
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', users.admin);
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Gated WS');
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS2, O, 'Open WS');
const mem = db.prepare('INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,?)');
mem.run(WS, users.admin, 'workspace_admin'); mem.run(WS, users.alice, 'workspace_editor');
mem.run(WS, users.bob, 'workspace_editor'); mem.run(WS, users.carol, 'workspace_editor');
mem.run(WS2, users.other, 'workspace_admin');

const app = express();
app.use(express.json());
const nsp = { adapter: { rooms: new Map() }, to: () => ({ emit: () => {} }), emit: () => {} };
app.set('io', { of: () => nsp });
for (const p of ['playlists', 'approvals', 'revisions']) app.use(`/api/${p}`, requireAuth, resolveTenancy, require(`../routes/${p}`));
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

const userRow = (id) => db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id);
async function call(method, pathname, who, body, ws = WS) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const res = await fetch(`http://127.0.0.1:${server.address().port}${pathname}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(userRow(users[who]), ws)}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, json };
}

const contentRow = db.prepare("INSERT INTO content (id,user_id,workspace_id,filename,filepath,mime_type,file_size,tags,updated_at) VALUES (?,?,?,?,?,'image/png',10,?,100)");
const addContentRow = (id, ws = WS, tags = null) => contentRow.run(id, users.alice, ws, `${id}.png`, `${id}.png`, tags ? JSON.stringify(tags) : null);
const row = (id) => db.prepare('SELECT * FROM playlists WHERE id = ?').get(id);
const liveIds = (id) => {
  const r = row(id);
  return r && r.published_snapshot ? JSON.parse(r.published_snapshot).map((i) => i.content_id).filter(Boolean).sort() : null;
};
const newPlaylist = async (name, who = 'alice', ws = WS, extra = {}) => {
  const r = await call('POST', '/api/playlists', who, { name, ...extra }, ws);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.id;
};
const add = async (pl, body, who = 'alice', ws = WS) => {
  const r = await call('POST', `/api/playlists/${pl}/items`, who, body, ws);
  assert.ok(r.status === 200 || r.status === 201, `add item: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
};
const publishDirect = async (pl, who = 'alice', ws = WS) => {
  const r = await call('POST', `/api/playlists/${pl}/publish`, who, {}, ws);
  assert.equal(r.status, 200, JSON.stringify(r.json));
};
/** Submit by Alice, approve by Bob, publish by Alice through the playlist route. */
async function release(pl) {
  const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: pl });
  assert.equal(sub.status, 201, JSON.stringify(sub.json));
  const ap = await call('POST', `/api/approvals/${sub.json.id}/approve`, 'bob');
  assert.equal(ap.status, 200, JSON.stringify(ap.json));
  return call('POST', `/api/playlists/${pl}/publish`, 'alice');
}
const changeOrder = async (pl, order) => assert.equal((await call('PUT', `/api/playlists/${pl}`, 'alice', { playback_order: order })).status, 200);

// Fixture ids, filled in before().
const F = {};
before(async () => {
  for (const id of ['c-live', 'c-draft', 'c-parent', 'c-zone', 'c-zone-draft', 'c-grand', 'c-grand-draft', 'c-gone', 'c-n']) addContentRow(id);
  addContentRow('c-promo-1', WS, ['promo']);
  addContentRow('c-fresh-1', WS, ['fresh']);
  for (const id of ['o-live', 'o-draft', 'o-parent']) addContentRow(id, WS2);
  db.prepare("INSERT INTO layouts (id,user_id,workspace_id,name,width,height) VALUES ('l-nd',?,?,'Split',1920,1080)").run(users.alice, WS);
  db.prepare("INSERT INTO layout_zones (id,layout_id,name,x_percent,y_percent,width_percent,height_percent,sort_order) VALUES ('z-nd-1','l-nd','Main',0,0,100,100,0)").run();

  // Everything starts live, built while approval is still off.
  F.child = await newPlaylist('Child');
  const liveItem = await add(F.child, { content_id: 'c-live', duration_sec: 10 });
  // A schedule block on the released item: the released copy must carry it to the parent.
  const sch = await call('PUT', `/api/playlists/${F.child}/items/${liveItem.id}/schedules`, 'alice', { blocks: [{ days: [1, 2, 3], start: '08:00', end: '18:00' }] });
  assert.equal(sch.status, 200, JSON.stringify(sch.json));
  await publishDirect(F.child);
  F.parent = await newPlaylist('Parent');
  await add(F.parent, { content_id: 'c-parent', duration_sec: 10 });
  await add(F.parent, { child_playlist_id: F.child });
  await publishDirect(F.parent);

  F.smart = await newPlaylist('Smart child', 'alice', WS, { smart_rules: { rules: [{ field: 'tag', op: 'has', value: 'promo' }] } });
  await publishDirect(F.smart);
  F.smartParent = await newPlaylist('Smart parent');
  await add(F.smartParent, { content_id: 'c-parent', duration_sec: 10 });
  await add(F.smartParent, { child_playlist_id: F.smart });
  await publishDirect(F.smartParent);

  F.zoneSrc = await newPlaylist('Zone source');
  await add(F.zoneSrc, { content_id: 'c-zone', duration_sec: 10 });
  await publishDirect(F.zoneSrc);
  F.campaign = await newPlaylist('Campaign');
  await add(F.campaign, { content_id: 'c-parent', duration_sec: 10 });
  await add(F.campaign, { layout_ref_id: 'l-nd', duration_sec: 20, zone_sources: { 'z-nd-1': F.zoneSrc } });
  await publishDirect(F.campaign);

  // Two levels: a parent nests a child that holds a layout item whose zone plays a third playlist.
  F.grand = await newPlaylist('Grandchild');
  await add(F.grand, { content_id: 'c-grand', duration_sec: 10 });
  await publishDirect(F.grand);
  F.mid = await newPlaylist('Middle');
  await add(F.mid, { layout_ref_id: 'l-nd', duration_sec: 20, zone_sources: { 'z-nd-1': F.grand } });
  await publishDirect(F.mid);
  F.top = await newPlaylist('Top');
  await add(F.top, { content_id: 'c-parent', duration_sec: 10 });
  await add(F.top, { child_playlist_id: F.mid });
  await publishDirect(F.top);

  F.goneChild = await newPlaylist('Gone child');
  await add(F.goneChild, { content_id: 'c-live', duration_sec: 10 });
  await add(F.goneChild, { content_id: 'c-gone', duration_sec: 10 });
  await publishDirect(F.goneChild);
  F.goneParent = await newPlaylist('Gone parent');
  await add(F.goneParent, { content_id: 'c-parent', duration_sec: 10 });
  await add(F.goneParent, { child_playlist_id: F.goneChild });
  await publishDirect(F.goneParent);

  // The open workspace, same shape.
  F.oChild = await newPlaylist('Open child', 'other', WS2);
  await add(F.oChild, { content_id: 'o-live', duration_sec: 10 }, 'other', WS2);
  await publishDirect(F.oChild, 'other', WS2);
  F.oParent = await newPlaylist('Open parent', 'other', WS2);
  await add(F.oParent, { content_id: 'o-parent', duration_sec: 10 }, 'other', WS2);
  await add(F.oParent, { child_playlist_id: F.oChild }, 'other', WS2);
  await publishDirect(F.oParent, 'other', WS2);

  // ── Upgrade history (reviewer's H1): built while approval was OFF, the usual way. The children are
  // never published on their own, because publishing the parent flattened them.
  for (const id of ['h-n1', 'h-n2', 'h-x', 'h-a1', 'h-m', 'h-z1', 'h-solo', 'h-late']) addContentRow(id);
  F.hN = await newPlaylist('H never released child');
  await add(F.hN, { content_id: 'h-n1', duration_sec: 10 });
  await add(F.hN, { content_id: 'h-n2', duration_sec: 10 });
  F.hP = await newPlaylist('H lobby');
  await add(F.hP, { child_playlist_id: F.hN });
  await add(F.hP, { content_id: 'h-x', duration_sec: 10 });
  await publishDirect(F.hP);
  F.hA = await newPlaylist('H released sibling');
  await add(F.hA, { content_id: 'h-a1', duration_sec: 10 });
  await publishDirect(F.hA);
  F.hN2 = await newPlaylist('H never released child 2');
  await add(F.hN2, { content_id: 'h-m', duration_sec: 10 });
  F.hQ = await newPlaylist('H lobby 2');
  await add(F.hQ, { child_playlist_id: F.hN2 });
  await add(F.hQ, { child_playlist_id: F.hA });
  await publishDirect(F.hQ);
  F.hZ = await newPlaylist('H never released zone');
  await add(F.hZ, { content_id: 'h-z1', duration_sec: 10 });
  F.hC = await newPlaylist('H campaign');
  await add(F.hC, { content_id: 'c-parent', duration_sec: 10 });
  await add(F.hC, { layout_ref_id: 'l-nd', duration_sec: 20, zone_sources: { 'z-nd-1': F.hZ } });
  await publishDirect(F.hC);
  F.hN3 = await newPlaylist('H never released child 3');
  await add(F.hN3, { content_id: 'h-solo', duration_sec: 10 });

  // ── Re-review E: a never-released child next to a scheduled item of its parent.
  for (const id of ['e2-k1', 'e2-y', 'e2-x']) addContentRow(id);
  F.eN = await newPlaylist('E2 never released child');
  F.eK1 = await add(F.eN, { content_id: 'e2-k1', duration_sec: 10 });
  F.eP = await newPlaylist('E2 parent');
  await add(F.eP, { child_playlist_id: F.eN });
  const ey = await add(F.eP, { content_id: 'e2-y', duration_sec: 10 });
  assert.equal((await call('PUT', `/api/playlists/${F.eP}/items/${ey.id}/schedules`, 'alice', { blocks: [{ days: [1], start: '08:00', end: '09:00' }] })).status, 200);
  await add(F.eP, { content_id: 'e2-x', duration_sec: 10 });
  await publishDirect(F.eP);
  // ── Re-review F: a campaign whose side zone holds its own content (live only in published_campaign).
  db.prepare("INSERT INTO layouts (id,user_id,workspace_id,name,width,height) VALUES ('l-f2',?,?,'Two',1920,1080)").run(users.alice, WS);
  db.prepare("INSERT INTO layout_zones (id,layout_id,name,x_percent,y_percent,width_percent,height_percent,sort_order) VALUES ('zf-main','l-f2','Main',0,0,80,100,0)").run();
  db.prepare("INSERT INTO layout_zones (id,layout_id,name,x_percent,y_percent,width_percent,height_percent,sort_order) VALUES ('zf-side','l-f2','Side',80,0,20,100,1)").run();
  for (const id of ['f-main', 'f-side-exp', 'f-new']) addContentRow(id);
  F.fC = await newPlaylist('F campaign');
  await add(F.fC, { layout_ref_id: 'l-f2', duration_sec: 20 });
  await add(F.fC, { content_id: 'f-main', duration_sec: 10, zone_id: 'zf-main' });
  await add(F.fC, { content_id: 'f-side-exp', duration_sec: 10, zone_id: 'zf-side' });
  await publishDirect(F.fC);

  // ── Duplicate claim: a never-released child next to an identical item of the parent's own.
  for (const id of ['g-y', 'g-k', 'g-x', 'g-s']) addContentRow(id);
  F.gN = await newPlaylist('G never released child');
  await add(F.gN, { content_id: 'g-k', duration_sec: 10 });
  F.gP = await newPlaylist('G parent');
  await add(F.gP, { content_id: 'g-y', duration_sec: 10 });
  await add(F.gP, { child_playlist_id: F.gN });
  await add(F.gP, { content_id: 'g-x', duration_sec: 10 });
  await publishDirect(F.gP);
  // Two never-released children sharing one live remainder.
  F.gN1 = await newPlaylist('G shared 1'); await add(F.gN1, { content_id: 'g-s', duration_sec: 10 });
  F.gN2 = await newPlaylist('G shared 2'); await add(F.gN2, { content_id: 'g-s', duration_sec: 10 });
  F.gP2 = await newPlaylist('G parent 2');
  await add(F.gP2, { child_playlist_id: F.gN1 });
  await add(F.gP2, { child_playlist_id: F.gN2 });
  await add(F.gP2, { content_id: 'g-x', duration_sec: 10 });
  await publishDirect(F.gP2);
  // ── Two levels: a parent nests a never-released child whose layout zone plays a never-released playlist.
  for (const id of ['t-z1', 't-z2', 't-new', 't-x']) addContentRow(id);
  F.tZ = await newPlaylist('T never released zone');
  await add(F.tZ, { content_id: 't-z1', duration_sec: 10 });
  await add(F.tZ, { content_id: 't-z2', duration_sec: 10 });
  F.tC = await newPlaylist('T never released middle');
  await add(F.tC, { layout_ref_id: 'l-nd', duration_sec: 20, zone_sources: { 'z-nd-1': F.tZ } });
  F.tP = await newPlaylist('T parent');
  await add(F.tP, { content_id: 't-x', duration_sec: 10 });
  await add(F.tP, { child_playlist_id: F.tC });
  await publishDirect(F.tP);

  const on = await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob, users.carol], require_approval: true });
  assert.equal(on.status, 200, JSON.stringify(on.json));
});

test('⚠️ releasing a parent for an unrelated change does not ship the nested child\'s unreviewed draft', async () => {
  await add(F.child, { content_id: 'c-draft', duration_sec: 10 });
  assert.equal(row(F.child).status, 'draft', 'the child now waits for review');
  await changeOrder(F.parent, 'shuffle');
  const pub = await release(F.parent);
  assert.equal(pub.status, 200, JSON.stringify(pub.json));
  assert.equal(row(F.parent).published_playback_order, 'shuffle', 'the approved change went live');
  assert.deepEqual(liveIds(F.parent), ['c-live', 'c-parent'], 'the child\'s draft item stayed off screens');
  assert.deepEqual(liveIds(F.child), ['c-live']);
  // Built from the released copy, the item is the one the child plays: schedule blocks included.
  const inParent = JSON.parse(row(F.parent).published_snapshot).find((i) => i.content_id === 'c-live');
  const inChild = JSON.parse(row(F.child).published_snapshot).find((i) => i.content_id === 'c-live');
  assert.ok(inChild.schedules && inChild.schedules.length === 1);
  assert.deepEqual(inParent.schedules, inChild.schedules);
  assert.equal(inParent.filepath, inChild.filepath);
});

test('once the child\'s draft is approved and released, the parent picks it up by itself', async () => {
  const pub = await release(F.child);
  assert.equal(pub.status, 200, JSON.stringify(pub.json));
  assert.deepEqual(liveIds(F.child), ['c-draft', 'c-live']);
  assert.deepEqual(liveIds(F.parent), ['c-draft', 'c-live', 'c-parent'], 'the ancestor republish flattened the released child');
  assert.equal(row(F.parent).status, 'published');
});

test('a smart child plays its released matches: neither its draft rules nor newly matching content leak', async () => {
  assert.equal((await call('PUT', `/api/playlists/${F.smart}`, 'alice', { smart_rules: { rules: [{ field: 'tag', op: 'has', value: 'fresh' }] } })).status, 200);
  addContentRow('c-promo-new', WS, ['promo']);   // matches the RELEASED rules, never reviewed
  await changeOrder(F.smartParent, 'shuffle');
  const pub = await release(F.smartParent);
  assert.equal(pub.status, 200, JSON.stringify(pub.json));
  assert.deepEqual(liveIds(F.smartParent), ['c-parent', 'c-promo-1']);
  // Released: the parent follows the child's new rules.
  assert.equal((await release(F.smart)).status, 200);
  assert.deepEqual(liveIds(F.smartParent), ['c-fresh-1', 'c-parent']);
});

test('a campaign zone that plays a child uses the child\'s released items', async () => {
  await add(F.zoneSrc, { content_id: 'c-zone-draft', duration_sec: 10 });
  await changeOrder(F.campaign, 'shuffle');
  assert.equal((await release(F.campaign)).status, 200);
  const r = row(F.campaign);
  assert.ok(r.published_campaign && r.published_campaign.includes('c-zone'), 'the zone still plays the released item');
  assert.ok(!r.published_campaign.includes('c-zone-draft'), 'not the draft one (structure)');
  assert.ok(!r.published_snapshot.includes('c-zone-draft'), 'not the draft one (fallback)');
});

test('two levels down: a zone inside a nested child uses its released items too', async () => {
  await add(F.grand, { content_id: 'c-grand-draft', duration_sec: 10 });
  await changeOrder(F.top, 'shuffle');
  assert.equal((await release(F.top)).status, 200);
  const r = row(F.top);
  const live = `${r.published_snapshot} ${r.published_campaign || ''}`;
  assert.ok(live.includes('c-grand'), 'the released grandchild item is live');
  assert.ok(!live.includes('c-grand-draft'), 'the grandchild\'s draft is not');
});

test('content deleted since the child\'s release is not resurrected from the released copy', async () => {
  await add(F.goneChild, { content_id: 'c-draft', duration_sec: 10 });
  db.prepare("DELETE FROM content WHERE id = 'c-gone'").run();
  await changeOrder(F.goneParent, 'shuffle');
  assert.equal((await release(F.goneParent)).status, 200);
  const snap = JSON.parse(row(F.goneParent).published_snapshot);
  assert.deepEqual(snap.map((i) => i.content_id).sort(), ['c-live', 'c-parent']);
  assert.ok(snap.every((i) => i.filepath), 'no item without a file');
});

test('a child that was never released contributes nothing, and the publish says why', async () => {
  const n = await newPlaylist('Never released');
  await add(n, { content_id: 'c-n', duration_sec: 10 });
  const p = await newPlaylist('Holds unreleased');
  await add(p, { content_id: 'c-parent', duration_sec: 10 });
  await add(p, { child_playlist_id: n });
  const refused = await call('POST', `/api/playlists/${p}/publish`, 'alice');
  assert.equal(refused.status, 400);
  assert.equal(refused.json.code, 'child_unreleased');
  assert.match(refused.json.error, /never been published/);
  // M2: refused at submit, so no approval is spent on something that could never be released.
  const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: p });
  assert.equal(sub.status, 400); assert.equal(sub.json.code, 'child_unreleased');
  // A system republish of the never-released parent puts nothing live either.
  publishPlaylist(p, null);
  assert.equal(liveIds(p), null);
});

test('a workspace without approval keeps live editing: the parent flattens the child as it is now', async () => {
  await add(F.oChild, { content_id: 'o-draft', duration_sec: 10 }, 'other', WS2);
  assert.equal(row(F.oChild).status, 'draft');
  assert.equal((await call('PUT', `/api/playlists/${F.oParent}`, 'other', { playback_order: 'shuffle' }, WS2)).status, 200);
  await publishDirect(F.oParent, 'other', WS2);
  assert.deepEqual(liveIds(F.oParent), ['o-draft', 'o-live', 'o-parent']);
});

// ─── system republishes (not the playlist's own release) ────────────────────────────────────────
/*
 * A parent can be republished without anyone releasing it: its smart child's refresh, the expiry
 * sweep, a sibling's release. In an approval workspace that must rebuild the parent's own RELEASED
 * rows, never rows nobody reviewed (a folder sync inserts rows into a published playlist directly,
 * leaving it 'published'), while removals still go live.
 */
const smart = require('../lib/smart-playlist');
const { publishPlaylist } = require('../routes/playlists');
const rawInsert = (pl, cid) => db.prepare('INSERT INTO playlist_items (playlist_id, content_id, sort_order, duration_sec) VALUES (?, ?, 99, 10)').run(pl, cid);
const refresh = () => smart.refreshNow(db, (id, seen) => publishPlaylist(id, null, seen), WS);

test('⚠️ the expiry sweep republishes a parent from its release: the expired item leaves, an unreviewed synced row does not arrive', async () => {
  addContentRow('q1-keep', WS, ['q1']); addContentRow('q1-exp', WS, ['q1']); addContentRow('q1-sync');
  // Built and released before the unreviewed change (approval is on: through review).
  const child = await newPlaylist('Q1 smart', 'alice', WS, { smart_rules: { rules: [{ field: 'tag', op: 'has', value: 'q1' }] } });
  assert.equal((await release(child)).status, 200);
  const parent = await newPlaylist('Q1 parent');
  await add(parent, { content_id: 'c-parent', duration_sec: 10 });
  await add(parent, { child_playlist_id: child });
  assert.equal((await release(parent)).status, 200);
  assert.deepEqual(liveIds(parent), ['c-parent', 'q1-exp', 'q1-keep']);

  rawInsert(parent, 'q1-sync');   // a folder sync's new file, its release waiting for review
  assert.equal(row(parent).status, 'published', 'the raw insert leaves the parent looking released');
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 'q1-exp'").run();
  require('../services/content-expiry').sweepExpiredContent(null);

  assert.deepEqual(liveIds(child), ['q1-keep'], 'the removal went live on the child');
  assert.deepEqual(liveIds(parent), ['c-parent', 'q1-keep'], 'and on the parent, without the unreviewed row');
  // The released rows are still the released ones: the next release is what puts the sync live.
  assert.ok(!row(parent).published_structure.includes('q1-sync'));
  assert.equal((await release(parent)).status, 200);
  assert.deepEqual(liveIds(parent), ['c-parent', 'q1-keep', 'q1-sync']);
});

test('a smart child refresh that empties it republishes the parent without the parent\'s unreviewed row', async () => {
  addContentRow('r1-day', WS, ['r1']); addContentRow('r1-sync');
  const child = await newPlaylist('R1 smart', 'alice', WS, { smart_rules: { rules: [{ field: 'tag', op: 'has', value: 'r1' }] } });
  assert.equal((await release(child)).status, 200);
  const parent = await newPlaylist('R1 parent');
  await add(parent, { content_id: 'c-parent', duration_sec: 10 });
  await add(parent, { child_playlist_id: child });
  assert.equal((await release(parent)).status, 200);
  assert.deepEqual(liveIds(parent), ['c-parent', 'r1-day']);

  rawInsert(parent, 'r1-sync');
  db.prepare("UPDATE content SET tags = '[]' WHERE id = 'r1-day'").run();   // the day's match goes away
  refresh();
  assert.deepEqual(liveIds(child), [], 'removal-only: the child empties');
  assert.deepEqual(liveIds(parent), ['c-parent'], 'the parent drops the child\'s item and gains nothing');
});

test('a sibling\'s release republishes the parent from its release too', async () => {
  addContentRow('s-a'); addContentRow('s-b'); addContentRow('s-sync');
  const a = await newPlaylist('Sibling A'); await add(a, { content_id: 's-a', duration_sec: 10 }); assert.equal((await release(a)).status, 200);
  const parent = await newPlaylist('Sibling parent');
  await add(parent, { child_playlist_id: a });
  await add(parent, { content_id: 'c-parent', duration_sec: 10 });
  assert.equal((await release(parent)).status, 200);
  rawInsert(parent, 's-sync');
  await add(a, { content_id: 's-b', duration_sec: 10 });
  assert.equal((await release(a)).status, 200);
  assert.deepEqual(liveIds(parent), ['c-parent', 's-a', 's-b'], 'the released child arrives, the unreviewed row does not');
  assert.equal(row(parent).status, 'published');
});

test('a never-released playlist is not put live by a system republish', async () => {
  addContentRow('n-x');
  const p = await newPlaylist('Never live');
  await add(p, { content_id: 'n-x', duration_sec: 10 });
  const r = publishPlaylist(p, null);
  assert.equal(r.changed, false);
  assert.equal(row(p).published_snapshot, null);
  assert.equal(row(p).status, 'draft');
});

test('without approval a system republish is what it always was: current rows go live', async () => {
  addContentRow('o-sync', WS2);
  rawInsert(F.oParent, 'o-sync');
  publishPlaylist(F.oParent, null);
  assert.ok(liveIds(F.oParent).includes('o-sync'));
});


// ─── review fixes: upgrade history, queue publish, drafts, folder sync ──────────────────────────

test('H1 A: after approval is turned on, an expiry sweep keeps a never-released child\'s live items (and adds none)', async () => {
  assert.equal(row(F.hN).published_snapshot, null);
  assert.deepEqual(liveIds(F.hP), ['h-n1', 'h-n2', 'h-x']);
  await add(F.hN, { content_id: 'h-late', duration_sec: 10 });   // a draft addition nobody reviewed
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 'h-x'").run();
  require('../services/content-expiry').sweepExpiredContent(null);
  assert.deepEqual(liveIds(F.hP), ['h-n1', 'h-n2'], 'the expired item left; the child\'s live items stayed; its draft did not arrive');
  // And a never-released child's own expiry still goes.
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 'h-n2'").run();
  require('../services/content-expiry').sweepExpiredContent(null);
  assert.deepEqual(liveIds(F.hP), ['h-n1']);
});

test('H1 A2: a released sibling\'s ancestor republish keeps the never-released sibling on screens', async () => {
  assert.deepEqual(liveIds(F.hQ), ['h-a1', 'h-m']);
  addContentRow('h-a2');
  await add(F.hA, { content_id: 'h-a2', duration_sec: 10 });
  assert.equal((await release(F.hA)).status, 200);
  assert.deepEqual(liveIds(F.hQ), ['h-a1', 'h-a2', 'h-m']);
  // The parent's own release is not refused for it either: the child plays what is already live.
  await changeOrder(F.hQ, 'shuffle');
  assert.equal((await release(F.hQ)).status, 200);
  assert.deepEqual(liveIds(F.hQ), ['h-a1', 'h-a2', 'h-m']);
});

test('H1 zones: a campaign zone playing a never-released playlist keeps what it shows, and a new one is refused', async () => {
  assert.ok(row(F.hC).published_campaign.includes('h-z1'));
  publishPlaylist(F.hC, null);   // any system republish
  assert.ok(row(F.hC).published_campaign.includes('h-z1'), 'the zone still plays its live item');
  // A new campaign whose zone plays a never-released playlist: nothing of it is live, so refused.
  addContentRow('h-z2');
  const z = await newPlaylist('H new zone'); await add(z, { content_id: 'h-z2', duration_sec: 10 });
  const c = await newPlaylist('H new campaign');
  await add(c, { content_id: 'c-parent', duration_sec: 10 });
  await add(c, { layout_ref_id: 'l-nd', duration_sec: 20, zone_sources: { 'z-nd-1': z } });
  const r = await call('POST', `/api/playlists/${c}/publish`, 'alice');
  assert.equal(r.status, 400); assert.equal(r.json.code, 'child_unreleased');
});

test('M1 B: the approvals queue\'s publish refuses a parent whose child was never released', async () => {
  const solo = await newPlaylist('H only a child');
  await add(solo, { child_playlist_id: F.hN3 });
  // Submitted through the library (the route refuses it now), approved through the route.
  const sub = require('../lib/approvals').submit(db, { type: 'playlist', id: solo, workspaceId: WS, actor: { userId: users.alice, kind: 'user' } });
  assert.equal((await call('POST', `/api/approvals/${sub.id}/approve`, 'bob')).status, 200);
  const pub = await call('POST', `/api/approvals/${sub.id}/publish`, 'alice');
  assert.equal(pub.status, 400, JSON.stringify(pub.json)); assert.equal(pub.json.code, 'child_unreleased');
  assert.equal(row(solo).published_snapshot, null); assert.equal(row(solo).status, 'draft');
});

test('M3 C: a parent waiting for review loses expired content from its live copy, and stays a draft', async () => {
  addContentRow('d-exp'); addContentRow('d-keep'); addContentRow('d-new');
  const p = await newPlaylist('D draft parent');
  await add(p, { content_id: 'd-exp', duration_sec: 10 });
  await add(p, { content_id: 'd-keep', duration_sec: 10 });
  assert.equal((await release(p)).status, 200);
  await add(p, { content_id: 'd-new', duration_sec: 10 });   // pending review
  db.prepare("DELETE FROM playlist_items WHERE playlist_id = ? AND content_id = 'd-exp'").run(p);   // and the draft removed it
  assert.equal(row(p).status, 'draft');
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 'd-exp'").run();
  require('../services/content-expiry').sweepExpiredContent(null);
  assert.deepEqual(liveIds(p), ['d-keep'], 'expired item gone, draft item not live');
  assert.equal(row(p).status, 'draft', 'the draft still waits for review');
  assert.ok(row(p).published_structure.includes('d-exp'), 'the released rows are unchanged');
});

test('M3 C: a child\'s removal reaches a parent waiting for review', async () => {
  addContentRow('dc-a'); addContentRow('dc-b'); addContentRow('dc-new');
  const child = await newPlaylist('DC child');
  await add(child, { content_id: 'dc-a', duration_sec: 10 }); await add(child, { content_id: 'dc-b', duration_sec: 10 });
  assert.equal((await release(child)).status, 200);
  const p = await newPlaylist('DC parent'); await add(p, { child_playlist_id: child });
  assert.equal((await release(p)).status, 200);
  await add(p, { content_id: 'dc-new', duration_sec: 10 });
  assert.equal(row(p).status, 'draft');
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 'dc-a'").run();
  require('../services/content-expiry').sweepExpiredContent(null);
  assert.deepEqual(liveIds(p), ['dc-b']);
  assert.equal(row(p).status, 'draft');
});

test('M3 D: removal-only refresh is not held back by a parent\'s raw row; a smart child with pending rules loses expired items too', async () => {
  addContentRow('e-day', WS, ['e1']); addContentRow('e-keep', WS, ['e1']); addContentRow('e-sync');
  const s = await newPlaylist('E smart', 'alice', WS, { smart_rules: { rules: [{ field: 'tag', op: 'has', value: 'e1' }] } });
  assert.equal((await release(s)).status, 200);
  const p = await newPlaylist('E parent');
  await add(p, { content_id: 'c-parent', duration_sec: 10 });
  await add(p, { child_playlist_id: s });
  assert.equal((await release(p)).status, 200);
  assert.equal((await call('PUT', `/api/playlists/${s}`, 'alice', { smart_rules: { rules: [{ field: 'tag', op: 'has', value: 'zzz' }] } })).status, 200);
  assert.equal(row(s).status, 'draft');
  rawInsert(p, 'e-sync');
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 'e-day'").run();
  require('../services/content-expiry').sweepExpiredContent(null);
  assert.deepEqual(liveIds(s), ['e-keep'], 'the smart child\'s own screens lose the expired item, its draft rules stay unreleased');
  assert.equal(row(s).status, 'draft');
  assert.equal(row(s).published_smart_rules.includes('e1'), true);
  assert.deepEqual(liveIds(p), ['c-parent', 'e-keep'], 'the parent: no expired item, no raw row');
});

test('Low 4: a released child whose items all expired is refused with a release message, not "add an item"', async () => {
  addContentRow('l4-a');
  const child = await newPlaylist('L4 child'); await add(child, { content_id: 'l4-a', duration_sec: 10 });
  assert.equal((await release(child)).status, 200);
  const p = await newPlaylist('L4 parent'); await add(p, { content_id: 'c-parent', duration_sec: 10 }); await add(p, { child_playlist_id: child });
  db.prepare("UPDATE content SET is_active = 0 WHERE id = 'l4-a'").run();
  const r = await call('POST', `/api/playlists/${p}/publish`, 'alice');
  assert.equal(r.status, 400); assert.equal(r.json.code, 'child_release_empty');
  assert.match(r.json.error, /Publish a new version/);
});

test('Low 1: a mute toggle writes the released rows only in an approval workspace', async () => {
  const { emitMuteChanged } = require('../lib/mute-sync');
  const req = { app: { get: () => ({ of: () => nsp }) } };
  const structOf = (id) => row(id).published_structure;
  // Open workspace: the column is untouched (byte-identical to before this change).
  const openBefore = structOf(F.oChild);
  db.prepare("UPDATE playlist_items SET muted = 1 WHERE playlist_id = ? AND content_id = 'o-live'").run(F.oChild);
  emitMuteChanged(req, { playlist_id: F.oChild, content_id: 'o-live' }, true);
  assert.equal(structOf(F.oChild), openBefore);
  // Approval workspace: the released row follows the live toggle, so a rebuild keeps it.
  emitMuteChanged(req, { playlist_id: F.child, content_id: 'c-live' }, true);
  assert.equal(JSON.parse(structOf(F.child)).find((r) => r.content_id === 'c-live').muted, 1);
});


// ─── re-review: whole-item matching for never-released children, campaign side zones ────────────

test('E: a never-released child\'s draft cannot re-place live content or change its live items\' settings', async () => {
  const yRows = () => JSON.parse(row(F.eP).published_snapshot).filter((i) => i.content_id === 'e2-y').map((i) => ({ d: i.duration_sec, s: i.schedules || null }));
  const before = yRows();
  assert.equal(before.length, 1); assert.equal(before[0].d, 10); assert.ok(before[0].s && before[0].s.length === 1);
  // Unreviewed draft in the never-released child: the parent's scheduled item, unscheduled, an hour
  // long; its own live item made 99 s; and a second copy of that item.
  await add(F.eN, { content_id: 'e2-y', duration_sec: 3600 });
  assert.equal((await call('PUT', `/api/playlists/${F.eN}/items/${F.eK1.id}`, 'alice', { duration_sec: 99 })).status, 200);
  await add(F.eN, { content_id: 'e2-k1', duration_sec: 10 });
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 'e2-x'").run();
  require('../services/content-expiry').sweepExpiredContent(null);
  assert.deepEqual(yRows(), before, 'the scheduled item is live once, with its live settings');
  const k1 = JSON.parse(row(F.eP).published_snapshot).filter((i) => i.content_id === 'e2-k1');
  assert.equal(k1.length, 1, 'each live occurrence is used once');
  assert.equal(k1[0].duration_sec, 10, 'the live duration, not the draft one');
  assert.ok(!row(F.eP).published_snapshot.includes('e2-x'), 'the expired item left');
});

test('F: expired content in a draft campaign\'s side zone (live only in its published campaign) leaves screens', async () => {
  const r0 = row(F.fC);
  assert.ok(r0.published_campaign.includes('f-side-exp')); assert.ok(!r0.published_snapshot.includes('f-side-exp'), 'not in the fallback');
  await add(F.fC, { content_id: 'f-new', duration_sec: 10 });   // pending review
  assert.equal(row(F.fC).status, 'draft');
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 'f-side-exp'").run();
  require('../services/content-expiry').sweepExpiredContent(null);
  const r = row(F.fC);
  assert.ok(!r.published_campaign.includes('f-side-exp'), 'the expired side-zone item left');
  assert.ok(r.published_campaign.includes('f-main'));
  assert.ok(!r.published_campaign.includes('f-new') && !r.published_snapshot.includes('f-new'), 'the draft item did not go live');
  assert.equal(r.status, 'draft');
});

test('a released "On this day" child with no match today does not block its parent; another empty smart child does', async () => {
  const otd = await newPlaylist('OTD child', 'alice', WS, { smart_rules: { rules: [{ field: 'date', op: 'on_this_day' }] } });
  assert.equal((await release(otd)).status, 200);
  assert.deepEqual(liveIds(otd), []);
  const p = await newPlaylist('OTD parent');
  await add(p, { content_id: 'c-parent', duration_sec: 10 });
  await add(p, { child_playlist_id: otd });
  const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: p });
  assert.equal(sub.status, 201, JSON.stringify(sub.json));
  const none = await newPlaylist('Nothing matches', 'alice', WS, { smart_rules: { rules: [{ field: 'tag', op: 'has', value: 'no-such-tag' }] } });
  assert.equal((await release(none)).status, 200);
  const q = await newPlaylist('Empty-smart parent');
  await add(q, { content_id: 'c-parent', duration_sec: 10 });
  await add(q, { child_playlist_id: none });
  const sub2 = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: q });
  assert.equal(sub2.status, 400); assert.equal(sub2.json.code, 'child_release_empty');
});


// ─── re-review 3: the parent's own items are never claimable; a zone two levels down ────────────

const countOf = (pl, cid, col = 'published_snapshot') => (row(pl)[col] || '').split(`"content_id":"${cid}"`).length - 1;

test('a never-released child\'s draft cannot claim an identical item of the parent\'s own and play it again', async () => {
  assert.equal(countOf(F.gP, 'g-y'), 1);
  await add(F.gN, { content_id: 'g-y', duration_sec: 10 });   // identical to the parent's own g-y
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 'g-x'").run();
  require('../services/content-expiry').sweepExpiredContent(null);
  assert.ok(!row(F.gP).published_snapshot.includes('g-x'), 'the sweep republished it');
  assert.equal(countOf(F.gP, 'g-y'), 1, 'the parent\'s own approved item plays once, as approved');
  assert.equal(countOf(F.gP, 'g-k'), 1, 'the child keeps its live item');
});

test('never-released siblings share what came from them: no more occurrences than are live', async () => {
  assert.equal(countOf(F.gP2, 'g-s'), 2);
  await add(F.gN1, { content_id: 'g-s', duration_sec: 10 });   // a second copy in the first child's draft
  publishPlaylist(F.gP2, null);
  assert.equal(countOf(F.gP2, 'g-s'), 2, 'still two: the draft copy took nothing extra');
});

test('two levels down: a never-released zone inside a never-released child keeps what is live, nothing new, and logs when it empties', async () => {
  const live = () => `${row(F.tP).published_snapshot} ${row(F.tP).published_campaign || ''}`;
  assert.ok(live().includes('t-z1') && live().includes('t-z2'));
  await add(F.tZ, { content_id: 't-new', duration_sec: 10 });   // unreviewed draft in the zone's playlist
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 't-x'").run();
  require('../services/content-expiry').sweepExpiredContent(null);
  assert.ok(!live().includes('t-x'), 'the sweep republished it');
  assert.ok(live().includes('t-z1') && live().includes('t-z2'), 'the zone keeps its live items');
  assert.ok(!live().includes('t-new'), 'and gains nothing');
  // Everything the zone plays expires: it goes to none, loudly.
  const warned = [];
  const orig = console.warn;
  console.warn = (...a) => { warned.push(a.join(' ')); };
  try {
    db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id IN ('t-z1', 't-z2')").run();
    require('../services/content-expiry').sweepExpiredContent(null);
  } finally { console.warn = orig; }
  assert.ok(!live().includes('t-z1') && !live().includes('t-z2'));
  assert.ok(warned.some((w) => /zone z-nd-1/.test(w) && /NONE/.test(w)), warned.join('\n'));
});

// ─── final review: mute toggled before the deploy, and the "On this day" exemption ──────────────

test('H: turning approval on copies live mute flags into the released rows: no unmute, no double play', async () => {
  const WS3 = 'ws-nd-late';
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS3, O, 'Late WS');
  mem.run(WS3, users.other, 'workspace_admin'); mem.run(WS3, users.carol, 'workspace_editor');
  for (const id of ['m-h1', 'm-hx', 'm-hk']) addContentRow(id, WS3);
  const n = await newPlaylist('M child', 'other', WS3);
  await add(n, { content_id: 'm-hk', duration_sec: 10 }, 'other', WS3);
  const p = await newPlaylist('M parent', 'other', WS3);
  await add(p, { child_playlist_id: n }, 'other', WS3);
  await add(p, { content_id: 'm-h1', duration_sec: 10 }, 'other', WS3);
  await add(p, { content_id: 'm-hx', duration_sec: 10 }, 'other', WS3);
  await publishDirect(p, 'other', WS3);
  // What a mute did before this change (and still does without approval): the live copy only.
  const snap = JSON.parse(row(p).published_snapshot).map((i) => (i.content_id === 'm-h1' ? { ...i, muted: 1 } : i));
  db.prepare('UPDATE playlists SET published_snapshot = ? WHERE id = ?').run(JSON.stringify(snap), p);
  db.prepare("UPDATE playlist_items SET muted = 1 WHERE playlist_id = ? AND content_id = 'm-h1'").run(p);
  assert.equal(JSON.parse(row(p).published_structure).find((r) => r.content_id === 'm-h1').muted, 0);

  const on = await call('PUT', '/api/approvals/settings', 'other', { reviewers: [users.carol], require_approval: true }, WS3);
  assert.equal(on.status, 200, JSON.stringify(on.json));
  assert.equal(JSON.parse(row(p).published_structure).find((r) => r.content_id === 'm-h1').muted, 1, 'synced when approval went on');

  // The never-released child's draft copies the muted item; then a system republish.
  await add(n, { content_id: 'm-h1', duration_sec: 10 }, 'other', WS3);
  db.prepare("UPDATE playlist_items SET muted = 1 WHERE playlist_id = ? AND content_id = 'm-h1'").run(n);
  db.prepare("UPDATE content SET expires_at = strftime('%s','now') - 5 WHERE id = 'm-hx'").run();
  require('../services/content-expiry').sweepExpiredContent(null);
  assert.ok(!row(p).published_snapshot.includes('m-hx'), 'the sweep republished it');
  const h1 = JSON.parse(row(p).published_snapshot).filter((i) => i.content_id === 'm-h1').map((i) => (i.muted ? 1 : 0));
  assert.deepEqual(h1, [1], 'played once, still muted');
  assert.ok(row(p).published_snapshot.includes('m-hk'), 'the child keeps its live item');
});

test('H: the startup backfill syncs existing approval-workspace playlists once and is idempotent', async () => {
  const { syncReleasedMute } = require('../lib/released-mute');
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = 'released_mute_from_snapshot_v1'").get(), 'the one-shot ran at startup');
  addContentRow('m-b1');
  const p = await newPlaylist('M backfill');
  await add(p, { content_id: 'm-b1', duration_sec: 10 });
  assert.equal((await release(p)).status, 200);
  // A pre-deploy mute: live copy only.
  const snap = JSON.parse(row(p).published_snapshot).map((i) => ({ ...i, muted: 1 }));
  db.prepare('UPDATE playlists SET published_snapshot = ? WHERE id = ?').run(JSON.stringify(snap), p);
  assert.ok(syncReleasedMute(db) >= 1);
  assert.equal(JSON.parse(row(p).published_structure)[0].muted, 1);
  assert.equal(syncReleasedMute(db), 0, 'a second run changes nothing');
  // Rebuilt from its release by a system republish, it stays muted.
  publishPlaylist(p, null);
  assert.equal(JSON.parse(row(p).published_snapshot)[0].muted, 1);
});

test('I: an empty date child is exempt only when its rules are decided by the day and the parent plays something else', async () => {
  // A date rule OR'd with a tag that matches nothing: not decided by the day.
  const anyRules = await newPlaylist('I any', 'alice', WS, { smart_rules: { match: 'any', rules: [{ field: 'date', op: 'on_this_day' }, { field: 'tag', op: 'has', value: 'zz-none' }] } });
  assert.equal((await release(anyRules)).status, 200);
  const p1 = await newPlaylist('I parent any'); await add(p1, { child_playlist_id: anyRules });
  const s1 = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: p1 });
  assert.equal(s1.status, 400); assert.equal(s1.json.code, 'child_release_empty');
  // A daily child, but the parent has nothing else: it would go live empty.
  const daily = await newPlaylist('I daily', 'alice', WS, { smart_rules: { rules: [{ field: 'date', op: 'on_this_day' }] } });
  assert.equal((await release(daily)).status, 200);
  const p2 = await newPlaylist('I parent only'); await add(p2, { child_playlist_id: daily });
  const s2 = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: p2 });
  assert.equal(s2.status, 400); assert.equal(s2.json.code, 'child_release_empty');
  const r2 = await call('POST', `/api/playlists/${p2}/publish`, 'alice');
  assert.equal(r2.status, 400); assert.equal(r2.json.code, 'child_release_empty');
  assert.equal(row(p2).published_snapshot, null, 'not put live empty');
});

test('H: the startup backfill is recorded only when it succeeded, and retried at the next start', () => {
  const rm = require('../lib/released-mute');
  db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(rm.BACKFILL_ID);
  const real = rm.syncReleasedMute;
  const warned = [];
  const orig = console.warn;
  rm.syncReleasedMute = () => { throw new Error('disk on fire'); };
  console.warn = (...a) => { warned.push(a.join(' ')); };
  try {
    assert.deepEqual(rm.runBackfillOnce(db), { ran: true, ok: false });
  } finally { rm.syncReleasedMute = real; console.warn = orig; }
  assert.equal(db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(rm.BACKFILL_ID), undefined, 'a failed run is not recorded');
  assert.ok(warned.some((w) => /retry at the next start/.test(w)));
  const next = rm.runBackfillOnce(db);
  assert.equal(next.ok, true);
  assert.ok(db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(rm.BACKFILL_ID), 'the next run succeeds and is recorded');
  assert.deepEqual(rm.runBackfillOnce(db), { ran: false }, 'and is not run again');
});
