'use strict';
// A wall played as one TV (lib/slide-wall.js): who gets it, and that nobody else's payload changes.
const os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-slidewallp-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true'; process.env.NODE_ENV = 'test';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Server } = require('socket.io');
const { db } = require('../db/database');
const setupDeviceSocket = require('../ws/deviceSocket');
const NEW = JSON.stringify(['playback.video', 'playback.wall_zones', 'playback.wall_slides']);
const OLD = JSON.stringify(['playback.video', 'playback.wall_zones']);
let httpServer, io, build;
const ids = Array.from({ length: 10 }, (_, i) => 'p' + i);
const caps = (id, c) => db.prepare('UPDATE devices SET capabilities = ? WHERE id = ?').run(c, id);
const sync = (on) => db.prepare("UPDATE video_walls SET slide_sync = ? WHERE id = 'w'").run(on);
const all = () => ids.map((id) => JSON.stringify(build(id)).replace(/"(server_time|server_ms|now|generated_at)":\d+/g, ''));

before(async () => {
  httpServer = http.createServer(); io = new Server(httpServer); setupDeviceSocket(io);
  build = setupDeviceSocket.buildPlaylistPayload;
  await new Promise((r) => httpServer.listen(0, r));
  db.pragma('foreign_keys = OFF');
  db.prepare(`INSERT INTO video_walls (id, user_id, name, grid_cols, grid_rows, bezel_h_mm, bezel_v_mm, leader_device_id) VALUES ('w','u','w',10,1,0,0,'p0')`).run();
  ids.forEach((id, i) => {
    db.prepare(`INSERT INTO devices (id, status, wall_id, orientation, capabilities) VALUES (?, 'online', 'w', 'landscape', ?)`).run(id, NEW);
    db.prepare(`INSERT INTO video_wall_devices (wall_id, device_id, grid_col, grid_row, rotation, canvas_x, canvas_y, canvas_width, canvas_height) VALUES ('w', ?, ?, 0, 0, ?, 0, 1920, 1080)`).run(id, i, i * 1920);
  });
  db.prepare(`INSERT INTO devices (id, status, mirror_of, capabilities) VALUES ('mir', 'online', 'p3', ?)`).run(NEW);
  db.pragma('foreign_keys = ON');
});
beforeEach(() => { ids.forEach((id) => caps(id, NEW)); caps('mir', NEW); sync(0); });
after(() => { try { io.close(); } catch { /* */ } try { httpServer.close(); } catch { /* */ } });

test('an existing wall is untouched: the switch is off and nothing of it is in the payload', () => {
  for (const s of all()) assert.ok(!/slide_sync|wall-canvas|canvas_layout/.test(s));
});

test('ONE old player: all ten screens get exactly what they got before the switch existed', () => {
  const was = all();
  sync(1);
  for (const old of [OLD, null, '[]']) { caps('p7', old); assert.deepEqual(all(), was); }
});

test('all ten can: one canvas, each its own part, sound on one', () => {
  sync(1);
  db.prepare("UPDATE video_wall_devices SET sync_trim_ms = -12.5 WHERE device_id = 'p4'").run();
  const p = ids.map((id) => build(id));
  p.forEach((x, i) => {
    assert.equal(x.wall_config.slide_sync, 1);
    assert.deepEqual(x.layout.zones.map((z) => z.id), ['wall-canvas']);
    assert.equal(x.wall_config.screen_rect.x, i * 1920);
    assert.equal(x.wall_config.player_rect.w, 19200);
    assert.equal(x.wall_config.sync_trim_ms, i === 4 ? -12.5 : undefined);
  });
  assert.equal(p.filter((x) => x.wall_config.audio_zones.length).length, 1);
});

test('a mirror of one screen shows the whole wall; an old mirror, and a mirror of any other wall, get what they got', () => {
  const plain = JSON.stringify(build('mir'));
  assert.equal(build('mir').wall_config, null);
  sync(1);
  const m = build('mir').wall_config;
  assert.equal(m.mirror, 1);
  assert.deepEqual(m.screen_rect, m.player_rect);
  assert.equal(m.is_leader, false);
  caps('mir', OLD);
  assert.equal(JSON.stringify(build('mir')), plain);
});

test('the local tick: only on a wall that plays as one TV, and only a private address', () => {
  const ip = (v) => db.prepare("INSERT INTO device_telemetry (device_id, local_ip, reported_at) VALUES ('p0', ?, strftime('%s','now') + (SELECT COUNT(*) FROM device_telemetry))").run(v);
  ip('192.168.1.117');
  assert.ok(!/lan_clock/.test(all().join('')), 'switch off: nothing');
  sync(1);
  const got = ids.map((id) => build(id).wall_config.lan_clock);
  assert.equal(got[0].host, '192.168.1.117');
  assert.match(got[0].key, /^[0-9a-f]{32}$/);
  got.forEach((g) => assert.deepEqual(g, got[0]));
  assert.ok(!JSON.stringify(build('mir')).includes('lan_clock'), 'a mirror may be anywhere');
  for (const bad of ['8.8.8.8', 'fe80::1', '192.168.1.1; x', '10.0.0.999']) { ip(bad); assert.equal(build('p1').wall_config.lan_clock, undefined, bad); }
  caps('p7', OLD); ip('10.1.2.3');
  assert.ok(!/lan_clock/.test(all().join('')), 'one old player: nothing');
});
