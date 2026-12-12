'use strict';

/*
 * Playlist per zone (a layout item whose zones each play their own playlist, lib/campaign.js) on
 * players that cannot run campaigns, and the main zone the Simple view (the Manager app) replaces.
 *
 *   - A campaign that is ONE layout and nothing else reaches an older player as what it is: a plain
 *     layout with every zone's items (singleLayoutStep), not the main zone full screen. A player that
 *     declares nothing, or declares a list without layout.campaign, gets it; one without zones, a wall,
 *     a synced group, a screen with a layout of its own, and a gated step keep the flat fallback.
 *   - Nothing internal leaks to an older player: no layout marker, only playable items.
 *   - A per-screen zone override reaches the older player's main zone, the other zones unchanged.
 *   - The dashboard says so: the editor banner and "What will this screen show?".
 *   - mainZoneForDevice: the zone the Simple view's Replace changes, and when it must not.
 */

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-ppz-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Server } = require('socket.io');
const { db } = require('../db/database');
const setupDeviceSocket = require('../ws/deviceSocket');
const playlists = require('../routes/playlists');
const camp = require('../lib/campaign');
const zo = require('../lib/zone-overrides');
const sim = require('../lib/device-simulate');

let io, srv;
const W = {};
const uid = (p) => `${p}-${crypto.randomUUID()}`;
const CAMPAIGN = JSON.stringify(['playback.video', 'playback.image', 'playback.widget', 'playback.zones', 'layout.campaign']);
const ZONES_ONLY = JSON.stringify(['playback.video', 'playback.image', 'playback.widget', 'playback.zones']);
const NO_ZONES = JSON.stringify(['playback.video', 'playback.image']);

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
  if (cols.days) db.prepare("INSERT INTO playlist_item_schedules (id, playlist_item_id, active_days, start_time, end_time) VALUES (?, ?, ?, '00:00', '23:59')").run(uid('s'), r.lastInsertRowid, cols.days);
  return r.lastInsertRowid;
}
function device(name, cols = {}) {
  const id = uid('d');
  db.prepare(`INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, playlist_id, playlist_source, capabilities, wall_id, reported_timezone)
              VALUES (?, ?, ?, ?, ?, 'online', ?, 'device', ?, ?, 'UTC')`)
    .run(id, W.user, W.ws, name, crypto.randomBytes(3).toString('hex'), cols.playlist, cols.caps === undefined ? CAMPAIGN : cols.caps, cols.wall || null);
  if (cols.layout) db.prepare('UPDATE devices SET layout_id = ? WHERE id = ?').run(cols.layout, id);
  return id;
}
const payload = (id) => setupDeviceSocket.buildPlaylistPayloadUnchecked(id);
const zoneOf = (p, zoneId) => p.assignments.filter((a) => a.zone_id === zoneId).map((a) => a.content_id);
const MARK = camp.MARK;
const leaks = (list) => JSON.stringify(list).includes(`"${MARK}"`);

before(() => {
  W.user = uid('u');
  db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(W.user, `${W.user}@x.test`, 'P', 'x');
  W.org = uid('o');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(W.org, 'Org', W.user);
  W.ws = uid('ws');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(W.ws, W.org, 'A');
  srv = http.createServer(); io = new Server(srv); setupDeviceSocket(io);

  // Store screens: a big Main zone with this week's offers, and a Side zone with the logo.
  W.L = layout('Store', [['Main', 0, 0, 75, 100], ['Side', 75, 0, 25, 100]]);
  W.offer1 = content('offer1.jpg'); W.offer2 = content('offer2.jpg'); W.logo = content('logo.jpg');
  W.store = content('store12.jpg'); W.other = content('other.jpg');
  W.Offers = playlist('Offers'); item(W.Offers, { content: W.offer1 }); item(W.Offers, { content: W.offer2 }); playlists.publishPlaylist(W.Offers, null);
  // The campaign: ONE layout item, Main from the Offers playlist, Side from its own zone item.
  W.P = playlist('Store layout');
  item(W.P, { layout: W.L.id, dur: 30, sources: { [W.L.zones.Main]: W.Offers } });
  item(W.P, { content: W.logo, zone: W.L.zones.Side });
  playlists.publishPlaylist(W.P, null);
  W.Store12 = playlist('Store 12 offers'); item(W.Store12, { content: W.store }); playlists.publishPlaylist(W.Store12, null);
});
after(() => { try { io.close(); } catch { /* */ } });

test('singleLayoutStep: one ungated layout step only', () => {
  const step = { type: 'layout', layout_id: 'L', zones: { z: [] } };
  assert.deepEqual(camp.singleLayoutStep({ v: 1, steps: [step] }), { layout_id: 'L', zones: { z: [] } });
  assert.equal(camp.singleLayoutStep({ v: 1, steps: [step, step] }), null);
  assert.equal(camp.singleLayoutStep({ v: 1, steps: [step, { type: 'item', item: {} }] }), null);
  assert.equal(camp.singleLayoutStep({ v: 1, steps: [{ type: 'item', item: {} }] }), null);
  for (const gate of [{ play_from: '2026-01-01T00:00' }, { play_until: '2026-01-01T00:00' }, { schedules: [{}] }, { play_when: { k: 1 } }]) {
    assert.equal(camp.singleLayoutStep({ v: 1, steps: [{ ...step, ...gate }] }), null, JSON.stringify(gate));
  }
  assert.equal(camp.singleLayoutStep(null), null);
});

test('an older player gets the layout with every zone, not the main zone full screen', () => {
  for (const caps of [null, ZONES_ONLY]) {
    const d = device(`old-${caps ? 'declared' : 'undeclared'}`, { playlist: W.P, caps });
    const p = payload(d);
    assert.equal('campaign' in p, false, 'no structure it cannot read');
    assert.equal(p.layout && p.layout.id, W.L.id, 'the layout, as a plain layout playlist');
    assert.deepEqual(zoneOf(p, W.L.zones.Main), [W.offer1, W.offer2], 'Main plays the Offers playlist');
    assert.deepEqual(zoneOf(p, W.L.zones.Side), [W.logo], 'Side plays its own item');
    assert.equal(leaks(p), false, 'no layout marker anywhere');
    assert.ok(p.assignments.every((a) => a.content_id || a.widget_id), 'only playable items');
    assert.ok(p.assignments.every((a) => a.content_rev !== undefined), 'through the payload pipeline');
  }
});

test('a capable player still gets the campaign, with the flat fallback beside it', () => {
  const p = payload(device('new', { playlist: W.P }));
  assert.deepEqual(p.campaign.steps.map((s) => s.type), ['layout']);
  assert.equal(p.layout, null);
  assert.deepEqual(p.assignments.map((a) => a.content_id), [W.offer1, W.offer2], 'assignments stay THE FALLBACK');
});

test('where the zone list cannot apply, the flat fallback stays exactly as before', () => {
  const flat = [W.offer1, W.offer2];
  // A player with no zones at all.
  const noZones = payload(device('no-zones', { playlist: W.P, caps: NO_ZONES }));
  assert.equal(noZones.layout, null);
  assert.deepEqual(noZones.assignments.map((a) => a.content_id), flat);
  // A screen with a layout of its own: its layout wins, the items are the fallback.
  const L2 = layout('Own', [['A', 0, 0, 50, 100], ['B', 50, 0, 50, 100]]);
  const own = payload(device('own-layout', { playlist: W.P, caps: null, layout: L2.id }));
  assert.equal(own.layout && own.layout.id, L2.id);
  // A wall member.
  const wall = uid('w');
  db.prepare('INSERT INTO video_walls (id, user_id, workspace_id, name, playlist_id) VALUES (?, ?, ?, ?, ?)').run(wall, W.user, W.ws, 'Wall', W.P);
  const wm = device('wall-member', { playlist: W.P, caps: null, wall });
  db.prepare('INSERT INTO video_wall_devices (wall_id, device_id, grid_col, grid_row) VALUES (?, ?, 0, 0)').run(wall, wm);
  const pw = payload(wm);
  assert.notEqual(pw.layout && pw.layout.id, W.L.id, 'a wall never gets the zone list');
  assert.equal(leaks(pw), false);
  // A synced group: one shared item clock.
  const a = device('sync-a', { playlist: W.P, caps: null }), b = device('sync-b', { playlist: W.P, caps: null });
  const g = uid('g');
  db.prepare('INSERT INTO device_groups (id, user_id, workspace_id, name, sync_enabled, playlist_id) VALUES (?, ?, ?, ?, 1, ?)').run(g, W.user, W.ws, 'Synced', W.P);
  db.prepare('INSERT INTO device_group_members (device_id, group_id) VALUES (?, ?), (?, ?)').run(a, g, b, g);
  const ps = payload(a);
  assert.ok(ps.group_sync, 'synced (the check is not vacuous)');
  assert.equal(ps.layout, null);
  assert.deepEqual(ps.assignments.map((x) => x.content_id), flat);
  // A layout step with a schedule of its own: a plain playlist cannot express it.
  const gated = playlist('Gated');
  item(gated, { layout: W.L.id, dur: 30, sources: { [W.L.zones.Main]: W.Offers }, days: '0,1,2,3,4,5,6' });
  playlists.publishPlaylist(gated, null);
  assert.equal(payload(device('gated', { playlist: gated, caps: null })).layout, null);
  // Two steps: a sequence, which a plain zone list cannot be.
  const two = playlist('Two steps');
  item(two, { layout: W.L.id, dur: 30, sources: { [W.L.zones.Main]: W.Offers } });
  item(two, { content: W.other, dur: 10 });
  playlists.publishPlaylist(two, null);
  const p2 = payload(device('two', { playlist: two, caps: null }));
  assert.equal(p2.layout, null);
  assert.equal(leaks(p2), false);
});

test("a screen's own zone override reaches the older player's main zone; the other zones stay", () => {
  const d = device('store-12-old', { playlist: W.P, caps: null });
  zo.set(db, { targetType: 'device', targetId: d, workspaceId: W.ws, zoneId: W.L.zones.Main, playlistId: W.Store12 });
  const p = payload(d);
  assert.deepEqual(zoneOf(p, W.L.zones.Main), [W.store]);
  assert.deepEqual(zoneOf(p, W.L.zones.Side), [W.logo]);
  const n = device('store-12-new', { playlist: W.P });
  zo.set(db, { targetType: 'device', targetId: n, workspaceId: W.ws, zoneId: W.L.zones.Main, playlistId: W.Store12 });
  assert.deepEqual(payload(n).campaign.steps[0].zones[W.L.zones.Main].map((x) => x.content_id), [W.store], 'and the campaign player the same');
});

test('the dashboard says so: the editor banner and the forecast', () => {
  const old = device('banner-old', { playlist: W.P, caps: null });
  const noZones = device('banner-nozones', { playlist: W.P, caps: NO_ZONES });
  const ed = playlists.editorPlaylistPayload(db.prepare('SELECT * FROM playlists WHERE id = ?').get(W.P));
  const byId = new Map(ed.campaign_screens.map((s) => [s.id, s.full]));
  assert.equal(byId.get(old), true, 'an older player with zones plays the whole layout');
  assert.equal(byId.get(noZones), false, 'one without zones plays the simplified version');
  const at = Date.parse('2026-03-09T12:00:00Z');
  assert.deepEqual(sim.simulate(old, at).campaign, { fallback: false, zone_list: true, steps: [] });
  assert.equal(sim.simulate(noZones, at).campaign.fallback, true);
});

test('mainZoneForDevice: the zone Replace changes, and when there is none', () => {
  // The campaign that is one layout, on a capable and on an older player.
  for (const caps of [undefined, null]) {
    const d = device('mz', { playlist: W.P, caps });
    const mz = zo.mainZoneForDevice(db, d);
    assert.equal(mz.layout_id, W.L.id);
    assert.equal(mz.zone.id, W.L.zones.Main, 'the largest zone');
    assert.deepEqual(mz.current.map((x) => x.content_id), [W.offer1, W.offer2], 'what the zone plays now');
    assert.equal(mz.override, null);
    assert.match(mz.own_name, / · Main$/);
  }
  // A plain layout playlist, with a zone marked main.
  const Lm = layout('Marked', [['Big', 0, 0, 80, 100], ['Ticker', 80, 0, 20, 100]]);
  db.prepare('UPDATE layout_zones SET is_main = 1 WHERE id = ?').run(Lm.zones.Ticker);
  const plain = playlist('Plain layout', Lm.id);
  item(plain, { content: W.offer1, zone: Lm.zones.Big }); item(plain, { content: W.logo, zone: Lm.zones.Ticker });
  playlists.publishPlaylist(plain, null);
  const dp = device('plain', { playlist: plain });
  assert.equal(zo.mainZoneForDevice(db, dp).zone.id, Lm.zones.Ticker, 'the zone marked main wins');
  // Own zone playlist: only one made for this screen and zone, used by nothing else.
  const dev = db.prepare('SELECT * FROM devices WHERE id = ?').get(dp);
  const own = playlist(zo.ownZonePlaylistName(dev.name, 'Ticker'));
  zo.set(db, { targetType: 'device', targetId: dp, workspaceId: W.ws, zoneId: Lm.zones.Ticker, playlistId: own });
  assert.equal(zo.mainZoneForDevice(db, dp).override.own, true);
  const other = device('uses-it', { playlist: own });
  assert.equal(zo.mainZoneForDevice(db, dp).override.own, false, 'another screen plays it: never edited');
  db.prepare('DELETE FROM devices WHERE id = ?').run(other);
  const handMade = playlist('Hand-made ticker');
  zo.set(db, { targetType: 'device', targetId: dp, workspaceId: W.ws, zoneId: Lm.zones.Ticker, playlistId: handMade });
  assert.equal(zo.mainZoneForDevice(db, dp).override.own, false, 'a playlist someone chose in the dashboard: never edited');
  // No zone to change.
  const one = layout('One zone', [['Only', 0, 0, 100, 100]]);
  const onePl = playlist('One zone', one.id); item(onePl, { content: W.offer1, zone: one.zones.Only }); playlists.publishPlaylist(onePl, null);
  assert.equal(zo.mainZoneForDevice(db, device('one', { playlist: onePl })).reason, 'one_zone');
  const flat = playlist('Flat'); item(flat, { content: W.offer1 }); playlists.publishPlaylist(flat, null);
  assert.equal(zo.mainZoneForDevice(db, device('flat', { playlist: flat })).reason, 'no_layout');
  const wall = uid('w');
  db.prepare('INSERT INTO video_walls (id, user_id, workspace_id, name, playlist_id) VALUES (?, ?, ?, ?, ?)').run(wall, W.user, W.ws, 'Wall 2', plain);
  assert.equal(zo.mainZoneForDevice(db, device('wall', { playlist: plain, wall })).reason, 'wall');
  assert.equal(zo.mainZoneForDevice(db, 'no-such-device'), null);
});
