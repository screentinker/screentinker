'use strict';

/*
 * #1094 zone overrides (lib/zone-overrides.js): a screen or a group plays its own playlist in ONE
 * zone of the layout, the other zones keep the shared playlist.
 *
 * The issue's own case: a corporate layout whose Video and Logo zones are the same everywhere and
 * whose Offers zone plays a playlist per region. Payload-level, against the real builder: plain
 * layouts, campaigns, precedence (screen > group, group priority), the edges (never published, empty,
 * a layout without the zone, a wall, a synced group) and the fan-out helpers.
 */

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-zoneovr-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Server } = require('socket.io');
const { db } = require('../db/database');
const setupDeviceSocket = require('../ws/deviceSocket');
const playlists = require('../routes/playlists');
const zo = require('../lib/zone-overrides');

let io, srv;
const W = {};
const uid = (p) => `${p}-${crypto.randomUUID()}`;
const CAPS = JSON.stringify(['playback.video', 'playback.image', 'playback.widget', 'playback.zones', 'layout.campaign']);

function content(name) {
  const id = uid('c');
  db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type) VALUES (?, ?, ?, ?, ?, 'image/jpeg')")
    .run(id, W.user, W.ws, name, `/uploads/${id}.jpg`);
  return id;
}
function layout(name, zones) {
  const id = uid('L');
  db.prepare('INSERT INTO layouts (id, user_id, workspace_id, name, width, height) VALUES (?, ?, ?, ?, 1920, 1080)').run(id, W.user, W.ws, name);
  const z = {};
  zones.forEach(([n, x, y, w, h], i) => {
    const zid = uid('z');
    db.prepare('INSERT INTO layout_zones (id, layout_id, name, x_percent, y_percent, width_percent, height_percent, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(zid, id, n, x, y, w, h, i);
    z[n] = zid;
  });
  return { id, zones: z };
}
function playlist(name, layoutId = null) {
  const id = uid('pl');
  db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name, status, layout_id) VALUES (?, ?, ?, ?, 'draft', ?)").run(id, W.user, W.ws, name, layoutId);
  return id;
}
let order = 0;
function item(pl, cols) {
  const r = db.prepare('INSERT INTO playlist_items (playlist_id, content_id, zone_id, sort_order, duration_sec, layout_ref_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(pl, cols.content || null, cols.zone || null, ++order, cols.dur || 10, cols.layout || null);
  for (const [zid, pid] of Object.entries(cols.sources || {})) db.prepare('INSERT INTO playlist_item_zone_sources (item_id, zone_id, playlist_id) VALUES (?, ?, ?)').run(r.lastInsertRowid, zid, pid);
  return r.lastInsertRowid;
}
function device(name, cols = {}) {
  const id = uid('d');
  db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, playlist_id, playlist_source, capabilities, wall_id, reported_timezone)
              VALUES (?, ?, ?, ?, ?, 'online', ?, ?, ?, ?, 'UTC')`)
    .run(id, W.user, W.ws, name, crypto.randomBytes(3).toString('hex'), cols.playlist || null, cols.playlist ? 'device' : null,
      cols.caps === undefined ? CAPS : cols.caps, cols.wall || null);
  return id;
}
function group(name, priority = 0, members = []) {
  const id = uid('g');
  db.prepare('INSERT INTO device_groups (id, user_id, workspace_id, name, priority) VALUES (?, ?, ?, ?, ?)').run(id, W.user, W.ws, name, priority);
  for (const d of members) db.prepare('INSERT INTO device_group_members (device_id, group_id) VALUES (?, ?)').run(d, id);
  return id;
}
const setO = (targetType, targetId, zoneId, playlistId) => zo.set(db, { targetType, targetId, workspaceId: W.ws, zoneId, playlistId });
const payload = (id) => setupDeviceSocket.buildPlaylistPayloadUnchecked(id);
const zoneContent = (p, zoneId) => p.assignments.filter((a) => a.zone_id === zoneId).map((a) => a.content_id);

before(() => {
  W.user = uid('u');
  db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(W.user, `${W.user}@x.test`, 'Z', 'x');
  W.org = uid('o');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(W.org, 'Org', W.user);
  W.ws = uid('ws');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(W.ws, W.org, 'A');
  srv = http.createServer(); io = new Server(srv); setupDeviceSocket(io);

  // The corporate layout: Video and Logo shared, Offers per region.
  W.L = layout('Corporate', [['Video', 0, 0, 70, 80], ['Logo', 70, 0, 30, 80], ['Offers', 0, 80, 100, 20]]);
  W.video = content('video.jpg'); W.logo = content('logo.jpg'); W.offerAll = content('offer-all.jpg');
  W.offerNorth = content('offer-north.jpg'); W.offerSouth = content('offer-south.jpg'); W.offerStore = content('offer-store.jpg');
  W.P = playlist('Corporate', W.L.id);
  item(W.P, { content: W.video, zone: W.L.zones.Video });
  item(W.P, { content: W.logo, zone: W.L.zones.Logo });
  item(W.P, { content: W.offerAll, zone: W.L.zones.Offers });
  playlists.publishPlaylist(W.P, null);
  W.North = playlist('Offers North'); item(W.North, { content: W.offerNorth }); playlists.publishPlaylist(W.North, null);
  W.South = playlist('Offers South'); item(W.South, { content: W.offerSouth }); playlists.publishPlaylist(W.South, null);
  W.Store = playlist('Offers Store 12'); item(W.Store, { content: W.offerStore }); playlists.publishPlaylist(W.Store, null);
});
after(() => { try { io.close(); } catch { /* */ } });

test('no override: every zone plays the shared playlist, exactly as before', () => {
  const d = device('plain', { playlist: W.P });
  const p = payload(d);
  assert.deepEqual(zoneContent(p, W.L.zones.Video), [W.video]);
  assert.deepEqual(zoneContent(p, W.L.zones.Offers), [W.offerAll]);
});

test("the issue's case: a group's Offers zone plays its region's playlist, the other zones stay shared", () => {
  const d1 = device('north-1', { playlist: W.P });
  const d2 = device('south-1', { playlist: W.P });
  const north = group('North', 0, [d1]);
  const south = group('South', 0, [d2]);
  setO('group', north, W.L.zones.Offers, W.North);
  setO('group', south, W.L.zones.Offers, W.South);
  for (const [d, want] of [[d1, W.offerNorth], [d2, W.offerSouth]]) {
    const p = payload(d);
    assert.deepEqual(zoneContent(p, W.L.zones.Offers), [want], 'the region plays in the Offers zone');
    assert.deepEqual(zoneContent(p, W.L.zones.Video), [W.video], 'Video stays shared');
    assert.deepEqual(zoneContent(p, W.L.zones.Logo), [W.logo], 'Logo stays shared');
    assert.equal(p.assignments.some((a) => a.content_id === W.offerAll), false, "the shared offer is gone from that zone");
  }
});

test("precedence: the screen's own row beats its group's, and of two groups the resolver's order wins", () => {
  const d = device('store-12', { playlist: W.P });
  const low = group('Low', 0, [d]);
  const high = group('High', 5, [d]);
  setO('group', low, W.L.zones.Offers, W.North);
  setO('group', high, W.L.zones.Offers, W.South);
  assert.deepEqual(zoneContent(payload(d), W.L.zones.Offers), [W.offerSouth], 'the higher-priority group');
  setO('device', d, W.L.zones.Offers, W.Store);
  assert.deepEqual(zoneContent(payload(d), W.L.zones.Offers), [W.offerStore], "the screen's own");
  assert.equal(zo.clear(db, { targetType: 'device', targetId: d, zoneId: W.L.zones.Offers }), 1);
  assert.deepEqual(zoneContent(payload(d), W.L.zones.Offers), [W.offerSouth], 'cleared: back to the group');
});

test("a synced group: only the group's row applies, so every member plays the same zone", () => {
  const d1 = device('sync-1', { playlist: W.P });
  const d2 = device('sync-2', { playlist: W.P });
  const g = group('Synced wall', 0, [d1, d2]);
  db.prepare('UPDATE device_groups SET sync_enabled = 1, playlist_id = ? WHERE id = ?').run(W.P, g);
  setO('group', g, W.L.zones.Offers, W.North);
  setO('device', d1, W.L.zones.Offers, W.Store);   // one member's own row
  const p1 = payload(d1), p2 = payload(d2);
  assert.ok(p1.group_sync && p2.group_sync, 'both members are group-synced (the rule below is not vacuous)');
  assert.equal(p1.group_sync.group_id, g);
  assert.deepEqual(zoneContent(p1, W.L.zones.Offers), [W.offerNorth], "the member's own row is ignored while synced");
  assert.deepEqual(zoneContent(p2, W.L.zones.Offers), [W.offerNorth]);
  assert.deepEqual(zoneContent(p1, W.L.zones.Video), zoneContent(p2, W.L.zones.Video), 'the members stay alike');
  // Sync off: the screen's own row wins again, as everywhere else.
  db.prepare('UPDATE device_groups SET sync_enabled = 0 WHERE id = ?').run(g);
  const p3 = payload(d1);
  assert.equal(p3.group_sync, null);
  assert.deepEqual(zoneContent(p3, W.L.zones.Offers), [W.offerStore]);
});

test('a never-published override leaves the zone as it was; a published empty one empties it', () => {
  const d = device('edge', { playlist: W.P });
  const draft = playlist('Never published'); item(draft, { content: W.offerNorth });
  setO('device', d, W.L.zones.Offers, draft);
  assert.deepEqual(zoneContent(payload(d), W.L.zones.Offers), [W.offerAll], 'never published: the shared items');
  const empty = playlist('Empty'); playlists.publishPlaylist(empty, null);
  setO('device', d, W.L.zones.Offers, empty);
  assert.deepEqual(zoneContent(payload(d), W.L.zones.Offers), [], 'published empty: the zone is empty, as chosen');
});

test("a row for a zone the screen's layout does not have waits; a wall is never overridden", () => {
  const other = layout('Other', [['X', 0, 0, 50, 100], ['Y', 50, 0, 50, 100]]);
  const d = device('other-layout', { playlist: W.P });
  setO('device', d, other.zones.X, W.North);
  const p = payload(d);
  assert.deepEqual(zoneContent(p, W.L.zones.Offers), [W.offerAll]);
  assert.equal(p.assignments.some((a) => a.zone_id === other.zones.X), false, 'nothing leaks into a zone the layout lacks');
  // The API refuses a screen on a wall (one layout across all its screens).
  const wallRow = { id: 'w', workspace_id: W.ws, wall_id: 'wall-1' };
  const bad = zo.refusal(db, { targetType: 'device', target: wallRow, zoneId: W.L.zones.Offers, playlistId: W.North, req: {} });
  assert.equal(bad.status, 400);
  assert.match(bad.error, /video wall/);
});

test('the checks: zone and playlist in the workspace, a plain list only', () => {
  const t = { id: 'd', workspace_id: W.ws };
  assert.equal(zo.refusal(db, { targetType: 'device', target: t, zoneId: 'nope', playlistId: W.North, req: {} }).status, 404);
  assert.equal(zo.refusal(db, { targetType: 'device', target: t, zoneId: W.L.zones.Offers, playlistId: 'nope', req: {} }).status, 404);
  assert.equal(zo.refusal(db, { targetType: 'device', target: { ...t, workspace_id: 'other-ws' }, zoneId: W.L.zones.Offers, playlistId: W.North, req: {} }).status, 404,
    "another workspace's zone answers like one that does not exist");
  const nested = playlist('Has a child'); item(nested, { content: W.offerNorth });
  db.prepare('INSERT INTO playlist_items (playlist_id, child_playlist_id, sort_order) VALUES (?, ?, 99)').run(nested, W.South);
  const r = zo.refusal(db, { targetType: 'group', target: t, zoneId: W.L.zones.Offers, playlistId: nested, req: {} });
  assert.equal(r.status, 400, 'a playlist holding other playlists cannot play in a zone');
  assert.equal(zo.refusal(db, { targetType: 'device', target: t, zoneId: W.L.zones.Offers, playlistId: W.North, req: {} }), null);
});

test('a campaign: every layout step with the zone plays the override there', () => {
  const C = playlist('Campaign');
  item(C, { layout: W.L.id, dur: 30 });
  item(C, { content: W.video, zone: W.L.zones.Video });
  item(C, { content: W.offerAll, zone: W.L.zones.Offers });
  playlists.publishPlaylist(C, null);
  const d = device('campaign-screen', { playlist: C });
  setO('device', d, W.L.zones.Offers, W.North);
  const p = payload(d);
  assert.ok(p.campaign, 'the screen gets the campaign');
  const step = p.campaign.steps.find((s) => s.type === 'layout');
  assert.deepEqual(step.zones[W.L.zones.Offers].map((x) => x.content_id), [W.offerNorth]);
  assert.deepEqual(step.zones[W.L.zones.Video].map((x) => x.content_id), [W.video], 'the other zone is untouched');
  // A player without campaigns: the fallback, untouched by a zone the fallback does not draw.
  const old = device('old-player', { playlist: C, caps: JSON.stringify(['playback.image', 'playback.zones']) });
  setO('device', old, W.L.zones.Offers, W.North);
  assert.equal(payload(old).campaign, undefined);
});

test('fan-out: a publish of the override playlist reaches its screens, direct and through groups', () => {
  const d1 = device('fan-1', { playlist: W.P });
  const d2 = device('fan-2', { playlist: W.P });
  const g = group('Fan', 0, [d2]);
  const P2 = playlist('Fan offers'); item(P2, { content: W.offerNorth }); playlists.publishPlaylist(P2, null);
  setO('device', d1, W.L.zones.Offers, P2);
  setO('group', g, W.L.zones.Offers, P2);
  assert.deepEqual(new Set(zo.devicesUsingPlaylist(db, P2)), new Set([d1, d2]));
  // A file inside it reaches them too (lib/devices-playing.js).
  const { devicesPlayingContent } = require('../lib/devices-playing');
  const reached = new Set(devicesPlayingContent(W.offerNorth));
  assert.ok(reached.has(d1) && reached.has(d2), 'a change to a file in the override playlist pushes its screens');
  assert.deepEqual(zo.usersOfPlaylist(db, P2).map((u) => u.target_type).sort(), ['device', 'group']);
});

test('clean-up: a deleted zone, screen or group takes its rows with it', () => {
  const L2 = layout('Temp', [['A', 0, 0, 50, 100], ['B', 50, 0, 50, 100]]);
  const d = device('temp');
  const g = group('Temp', 0, []);
  setO('device', d, L2.zones.A, W.North);
  setO('group', g, L2.zones.A, W.North);
  setO('device', d, W.L.zones.Logo, W.North);
  db.prepare('DELETE FROM layout_zones WHERE id = ?').run(L2.zones.A);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM zone_overrides WHERE zone_id = ?').get(L2.zones.A).n, 0);
  db.prepare('DELETE FROM devices WHERE id = ?').run(d);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM zone_overrides WHERE target_type = 'device' AND target_id = ?").get(d).n, 0);
  setO('group', g, W.L.zones.Logo, W.North);
  db.prepare('DELETE FROM device_groups WHERE id = ?').run(g);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM zone_overrides WHERE target_type = 'group' AND target_id = ?").get(g).n, 0);
});
