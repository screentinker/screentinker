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
  assert.match(refused.json.error, /never been published/);
  // A path without that check (approvals publish, system work) still ships none of its items.
  const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: p });
  assert.equal((await call('POST', `/api/approvals/${sub.json.id}/approve`, 'bob')).status, 200);
  releases.releasePlaylist(db, p, null, { actor: { userId: users.alice, kind: 'user' } });
  assert.deepEqual(liveIds(p), ['c-parent']);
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
