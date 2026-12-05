'use strict';

// Slide video as WebM for a slide engine without H.264 (lib/video-variants.js, kind 'webm').
//
// The native Windows player shows slides in the QtWebEngine of the PySide6 wheels, built without
// proprietary codecs: a slide's H.264 clip never plays there, and nothing says so. Such a player
// declares playback.slide_video_webm; for that screen only, each uploaded non-WebM clip in a slide
// gets a VP9 copy through the TV-safe copy queue, and its widget_media entry and its page name the
// copy once it is ready. Pinned here: the CHECK migration, which clips qualify, the payload (lazy
// queueing, the swap, the rev, and nothing at all for any other screen), the page, the route, and a
// real encode when ffmpeg is installed.

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-vvw-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
delete process.env.VIDEO_VARIANTS_ENABLED;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const express = require('express');
// The driver the server itself runs on (better-sqlite3, or node:sqlite under ST_SQLITE_DRIVER=node), so
// the migration case covers both.
const { Database } = require('../db/sqlite-driver');
const { Server } = require('socket.io');
const config = require('../config');
const dbm = require('../db/database');
const { db } = dbm;
const setupDeviceSocket = require('../ws/deviceSocket');
const vv = require('../lib/video-variants');

let buildPlaylistPayload;
let server;
let base;
const WS = 'ws-vvw';
const PL = 'pl-vvw';
const SLIDE = 'w-slide';
const CLIP = 'c-clip';       // H.264 MP4: gets a copy
const WEBM = 'c-webm';       // already WebM: never
const PHOTO = 'c-photo';
const WIN_CAPS = JSON.stringify(['playback.video', 'playback.widget', 'playback.slide_video_webm']);
const PI_CAPS = JSON.stringify(['playback.video', 'playback.widget']);

function addDevice(id, caps, ws = WS) {
  db.prepare('INSERT INTO devices (id, name, playlist_id, workspace_id, capabilities, platform, client_type) VALUES (?,?,?,?,?,?,?)')
    .run(id, id, PL, ws, caps, 'windows', 'native');
}
const slideItem = (dev, opts) => (opts ? setupDeviceSocket.buildPlaylistPayloadUnchecked(dev, opts) : buildPlaylistPayload(dev))
  .assignments.find((a) => a.widget_id === SLIDE);
const rows = () => db.prepare('SELECT content_id, kind, status FROM content_video_variants ORDER BY content_id, kind').all().map((r) => ({ ...r }));
const clearRows = () => db.prepare('DELETE FROM content_video_variants').run();

before(async () => {
  const httpServer = http.createServer(); const io = new Server(httpServer); setupDeviceSocket(io);
  buildPlaylistPayload = setupDeviceSocket.buildPlaylistPayload;
  vv._resetForTest({});

  db.prepare('INSERT INTO users (id, email) VALUES (?,?)').run('u', 'vvw@example.test');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?,?,?)').run('org-vvw', 'Org', 'u');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?,?,?)').run(WS, 'org-vvw', 'WS');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?,?,?)').run('ws-other', 'org-vvw', 'Other');
  const add = db.prepare('INSERT INTO content (id, workspace_id, filename, mime_type, file_size, filepath, width, height, duration_sec, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  add.run(CLIP, WS, 'clip.mp4', 'video/mp4', 100, 'clip.mp4', 1920, 1080, 10, 1000, 1000);
  add.run(WEBM, WS, 'loop.webm', 'video/webm', 100, 'loop.webm', 1920, 1080, 10, 1000, 1000);
  add.run(PHOTO, WS, 'p.jpg', 'image/jpeg', 100, 'p.jpg', 800, 600, null, 1000, 1000);
  const cfg = { template: {
    background: '#203080', background_video_content_id: WEBM,
    elements: [
      { kind: 'video', slot: 'v', content_id: CLIP, box: { x: 10, y: 10, w: 50, h: 50 } },
      { kind: 'image', slot: 'p', content_id: PHOTO, box: { x: 60, y: 10, w: 30, h: 30 } },
    ],
  }, fields: {} };
  db.prepare('INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(SLIDE, 'u', WS, 'slide', 'Slide', JSON.stringify(cfg), 1000, 1000);
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?,?,?,?)').run(PL, 'u', WS, 'vvw');
  db.prepare('INSERT INTO playlist_items (playlist_id, widget_id, sort_order, duration_sec) VALUES (?,?,?,?)').run(PL, SLIDE, 0, 10);
  db.prepare('UPDATE playlists SET published_snapshot = ? WHERE id = ?')
    .run(JSON.stringify([{ widget_id: SLIDE, widget_type: 'slide', duration_sec: 10 }]), PL);
  addDevice('d-win', WIN_CAPS);
  addDevice('d-pi', PI_CAPS);
  addDevice('d-win-other', WIN_CAPS, 'ws-other');

  const app = express();
  app.use('/api/widgets', require('../routes/widgets'));
  server = app.listen(0);
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { if (server) server.close(); });

test('schema: an older table (kind CHECK without webm) is rebuilt with it, rows and trigger kept, once', () => {
  const old = new Database(':memory:');
  old.exec(`CREATE TABLE content (id TEXT PRIMARY KEY);
    CREATE TABLE content_video_variants (
     content_id TEXT NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('rot_cw','rot_ccw','fit')),
     workspace_id TEXT, source_file TEXT NOT NULL,
     status TEXT NOT NULL CHECK (status IN ('queued','running','ready','failed','denied')),
     filepath TEXT, file_size INTEGER, width INTEGER, height INTEGER, encoder TEXT, encode_ms INTEGER, error TEXT,
     attempts INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')), updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
     PRIMARY KEY (content_id, kind));
    CREATE INDEX idx_content_video_variants_status ON content_video_variants(status, created_at);
    CREATE TRIGGER trg_content_video_variants_content_del AFTER DELETE ON content
     BEGIN DELETE FROM content_video_variants WHERE content_id = OLD.id; END;
    INSERT INTO content VALUES ('a');
    INSERT INTO content_video_variants (content_id, kind, source_file, status) VALUES ('a', 'fit', 'a.mp4', 'ready');`);
  assert.throws(() => old.prepare("INSERT INTO content_video_variants (content_id, kind, source_file, status) VALUES ('a','webm','a.mp4','queued')").run());
  dbm._migrateVideoVariantKinds(old);
  old.prepare("INSERT INTO content_video_variants (content_id, kind, source_file, status) VALUES ('a','webm','a.mp4','queued')").run();
  assert.equal(old.prepare('SELECT COUNT(*) AS n FROM content_video_variants').get().n, 2, 'the old row survived');
  const objs = old.prepare("SELECT name FROM sqlite_master WHERE type IN ('index','trigger') AND name LIKE '%content_video_variants%' ORDER BY name").all().map((r) => r.name);
  assert.deepEqual(objs.filter((n) => !n.startsWith('sqlite_autoindex')), ['idx_content_video_variants_status', 'trg_content_video_variants_content_del']);
  const sql = old.prepare("SELECT sql FROM sqlite_master WHERE name = 'content_video_variants'").get().sql;
  dbm._migrateVideoVariantKinds(old);
  assert.equal(old.prepare("SELECT sql FROM sqlite_master WHERE name = 'content_video_variants'").get().sql, sql, 'a second run changes nothing');
  old.prepare("DELETE FROM content WHERE id = 'a'").run();
  assert.equal(old.prepare('SELECT COUNT(*) AS n FROM content_video_variants').get().n, 0, 'the delete trigger still works');
  // And this server's own table (fresh install) already allows it.
  assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'content_video_variants'").get().sql, /'webm'/);
});

test('which clips qualify: an uploaded non-WebM video of any shape; never WebM, remote, live or a photo', () => {
  const c = (o) => ({ filepath: 'x.mp4', mime_type: 'video/mp4', ...o });
  assert.equal(vv.isWebmCandidate(c({})), true);
  assert.equal(vv.isWebmCandidate(c({ mime_type: 'video/quicktime', filepath: 'x.mov' })), true);
  assert.equal(vv.isWebmCandidate(c({ width: 1080, height: 1920 })), true, 'tall too');
  assert.equal(vv.isWebmCandidate(c({ mime_type: 'video/webm', filepath: 'x.webm' })), false);
  assert.equal(vv.isWebmCandidate(c({ mime_type: 'video/mp4', filepath: 'x.webm' })), false, 'judged by the bytes too');
  assert.equal(vv.isWebmCandidate(c({ remote_url: 'https://cdn.example/x.mp4' })), false);
  assert.equal(vv.isWebmCandidate(c({ mime_type: 'video/hls' })), false);
  assert.equal(vv.isWebmCandidate(c({ mime_type: 'image/jpeg', filepath: 'x.jpg' })), false);
  assert.equal(vv.isWebmCandidate(c({ filepath: null })), false);
  // ensure() refuses a kind the row cannot have, and queues the one it can.
  assert.equal(vv.ensure({ id: WEBM, filepath: 'loop.webm', mime_type: 'video/webm', workspace_id: WS }, 'webm'), null);
  assert.equal(vv.ensure({ id: CLIP, filepath: 'clip.mp4', mime_type: 'video/mp4', width: 1920, height: 1080, workspace_id: WS }, 'fit'), null, 'a wide clip has no TV-safe copy');
  clearRows();
});

test('copy file names: webm copies end in .webm, the TV-safe ones stay .mp4, nothing else matches', () => {
  assert.ok(vv.FILE_RE.test('stv_c-clip_webm_0a1b2c3d.webm'));
  assert.ok(vv.FILE_RE.test('stv_c-clip_fit_0a1b2c3d.mp4'));
  assert.ok(!vv.FILE_RE.test('stv_c-clip_webm_0a1b2c3d.mp4'));
  assert.ok(!vv.FILE_RE.test('stv_c-clip_fit_0a1b2c3d.webm'));
  assert.ok(!vv.FILE_RE.test('stv_c-clip_webm_0a1b2c3d.webm.exe'));
});

test('ffmpeg: the webm copy is VP9 + Opus at real-time speed, upright, never enlarged, no hardware H.264 encoder', () => {
  const a = vv.ffmpegArgs({ src: 'in.mp4', out: 'out.webm', kind: 'webm' });
  const at = (k) => a[a.indexOf(k) + 1];
  assert.equal(at('-c:v'), 'libvpx-vp9');
  assert.equal(at('-c:a'), 'libopus');
  assert.equal(at('-deadline'), 'realtime');
  assert.match(at('-vf'), /min\(1920,iw\).*min\(1920,ih\).*force_original_aspect_ratio=decrease/);
  assert.ok(!a.includes('-movflags'), 'no MP4 flags in a WebM');
  assert.ok(!a.some((x) => /h264|nvenc|vaapi|qsv/.test(String(x))));
  assert.equal(a[a.length - 1], 'out.webm');
  // The H.264 copies are unchanged.
  assert.equal(vv.ffmpegArgs({ src: 'in.mp4', out: 'o.mp4', kind: 'fit' }).includes('libx264'), true);
});

test('payload: a screen without the capability gets the slide exactly as before and costs nothing', () => {
  clearRows();
  const a = slideItem('d-pi');
  const clip = a.widget_media.find((m) => m.content_id === CLIP);
  assert.deepEqual(clip, { content_id: CLIP, filepath: 'clip.mp4', content_rev: 1000, mime_type: 'video/mp4' });
  assert.deepEqual(rows(), [], 'no copy queued');
});

test('payload: the forecast preview never queues; the real send queues the H.264 clip only', () => {
  clearRows();
  slideItem('d-win', { forecast: true });
  assert.deepEqual(rows(), [], 'forecast: nothing');
  const a = slideItem('d-win');
  assert.deepEqual(rows(), [{ content_id: CLIP, kind: 'webm', status: 'queued' }], 'not the WebM background, not the photo');
  const clip = a.widget_media.find((m) => m.content_id === CLIP);
  assert.equal(clip.filepath, 'clip.mp4', 'until the copy is ready, the original (as today)');
  assert.equal(clip.variant, undefined);
});

test('payload: a ready copy replaces the entry (file, type, its own rev, variant) and moves widget_rev', () => {
  const before = slideItem('d-win');
  const pi = slideItem('d-pi');
  assert.equal(before.widget_rev, pi.widget_rev, 'same rev while no copy is ready');
  db.prepare("UPDATE content_video_variants SET status = 'ready', filepath = 'stv_c-clip_webm_0a1b2c3d.webm', updated_at = 5000 WHERE content_id = ? AND kind = 'webm'").run(CLIP);
  const a = slideItem('d-win');
  const clip = a.widget_media.find((m) => m.content_id === CLIP);
  assert.deepEqual(clip, { content_id: CLIP, filepath: 'stv_c-clip_webm_0a1b2c3d.webm', content_rev: 5000, mime_type: 'video/webm', variant: 'webm' });
  assert.deepEqual(a.widget_media.find((m) => m.content_id === WEBM), { content_id: WEBM, filepath: 'loop.webm', content_rev: 1000, mime_type: 'video/webm' }, 'the WebM background untouched');
  assert.notEqual(a.widget_rev, before.widget_rev, 'the cached page (keyed by rev) is fetched again');
  assert.equal(slideItem('d-pi').widget_rev, pi.widget_rev, 'other screens keep their rev');
});

test('payload: a copy made from bytes the row no longer has is not used', () => {
  db.prepare("UPDATE content_video_variants SET source_file = 'older.mp4' WHERE content_id = ? AND kind = 'webm'").run(CLIP);
  const clip = slideItem('d-win', { forecast: true }).widget_media.find((m) => m.content_id === CLIP);
  assert.equal(clip.filepath, 'clip.mp4');
  db.prepare("UPDATE content_video_variants SET source_file = 'clip.mp4' WHERE content_id = ? AND kind = 'webm'").run(CLIP);
});

test('page: the slide render names the copy for that screen only (?device=), the original for anyone else', async () => {
  const page = async (q) => (await fetch(`${base}/api/widgets/${SLIDE}/render${q}`)).text();
  const win = await page('?device=d-win&rev=1');
  assert.match(win, /src="\/uploads\/content\/stv_c-clip_webm_0a1b2c3d\.webm"/);
  assert.match(win, /src="\/uploads\/content\/loop\.webm"/, 'the WebM background as it is');
  assert.doesNotMatch(win, /clip\.mp4/);
  assert.match(await page('?device=d-pi&rev=1'), /src="\/uploads\/content\/clip\.mp4"/);
  assert.match(await page('?rev=1'), /src="\/uploads\/content\/clip\.mp4"/, 'no device: original');
  assert.match(await page('?device=nope&rev=1'), /src="\/uploads\/content\/clip\.mp4"/);
});

test('page and payload agree for a slide shown in another workspace (corporate mandate, feed): both name the copy', async () => {
  // d-win-other is in ws-other and plays WS's slide. The slide is still WS's, so its own clip's copy is
  // the right file, and the payload (widget_media) already names it.
  const store = setupDeviceSocket.buildPlaylistPayloadUnchecked('d-win-other', { forecast: true }).assignments.find((a) => a.widget_id === SLIDE);
  assert.ok(store, 'the store screen gets the slide');
  assert.equal(store.widget_media.find((m) => m.content_id === CLIP).filepath, 'stv_c-clip_webm_0a1b2c3d.webm');
  const html = await (await fetch(`${base}/api/widgets/${SLIDE}/render?device=d-win-other&rev=1`)).text();
  assert.match(html, /src="\/uploads\/content\/stv_c-clip_webm_0a1b2c3d\.webm"/);
  assert.doesNotMatch(html, /clip\.mp4/);
});

test("page: the content is held to the slide's workspace (platform template: platform content only), never the screen's", async () => {
  const add = db.prepare('INSERT INTO content (id, workspace_id, filename, mime_type, file_size, filepath, width, height, duration_sec, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  add.run('c-plat', null, 'plat.mp4', 'video/mp4', 100, 'plat.mp4', 1280, 720, 5, 1000, 1000);
  db.prepare("INSERT INTO content_video_variants (content_id, kind, workspace_id, source_file, status, filepath, updated_at) VALUES ('c-plat','webm',NULL,'plat.mp4','ready','stv_c-plat_webm_11223344.webm',6000)").run();
  const cfg = { template: { background: '#000', elements: [
    { kind: 'video', slot: 'v', content_id: 'c-plat', box: { x: 0, y: 0, w: 50, h: 50 } },
    { kind: 'video', slot: 'w', content_id: CLIP, box: { x: 50, y: 0, w: 50, h: 50 } },
  ] }, fields: {} };
  db.prepare('INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run('w-plat', 'u', null, 'slide', 'Platform slide', JSON.stringify(cfg), 1000, 1000);
  const html = await (await fetch(`${base}/api/widgets/w-plat/render?device=d-win&rev=1`)).text();
  assert.match(html, /src="\/uploads\/content\/stv_c-plat_webm_11223344\.webm"/, "a platform template on a workspace screen: its platform clip's copy");
  assert.doesNotMatch(html, /c-clip|clip\.mp4/, 'a workspace clip in a platform template: neither the original nor the copy');

  const dev = db.prepare('SELECT * FROM devices WHERE id = ?').get('d-win');
  assert.equal(vv.slideVideoUrlFor('c-plat', dev, WS), null, 'platform content in a workspace slide: no copy (imageResolverFor gives none either)');
  assert.equal(vv.slideVideoUrlFor(CLIP, dev, 'ws-other'), null, "another workspace's clip: no copy");
  assert.equal(vv.slideVideoUrlFor(CLIP, dev, WS), '/uploads/content/stv_c-clip_webm_0a1b2c3d.webm');
  assert.equal(vv.slideVideoUrlFor('c-plat', dev, null), '/uploads/content/stv_c-plat_webm_11223344.webm');
  assert.equal(vv.slideVideoUrlFor(CLIP, db.prepare('SELECT * FROM devices WHERE id = ?').get('d-pi'), WS), null, 'no capability: no copy');
});

test('route: /api/content/:id/variant/webm serves the copy (with the original\'s gate)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const route = src.slice(src.indexOf("app.get('/api/content/:id/variant/:kind'"), src.indexOf("app.get('/api/content/:id/image-as-video'"));
  assert.match(route, /vv\.KINDS\.includes\(req\.params\.kind\)/);
  assert.match(route, /contentServable\(db, content, req\)/);
  assert.ok(vv.KINDS.includes('webm'));
});

test('dialog: the WebM copy is its own line, never counted in the Samsung status', () => {
  const d = vv.describe({ id: CLIP, filepath: 'clip.mp4', mime_type: 'video/mp4', width: 1920, height: 1080, workspace_id: WS });
  assert.equal(d.tall, false);
  assert.deepEqual(d.copies, []);
  assert.equal(d.slide_webm.kind, 'webm');
  assert.equal(d.slide_webm.status, 'ready');
});

test('the capability is registered (and in no baseline): only a player that probed its engine declares it', () => {
  const pc = require('../lib/player-capabilities');
  assert.equal(pc.supports({ capabilities: WIN_CAPS }, 'playback.slide_video_webm'), true);
  assert.equal(pc.supports({ capabilities: PI_CAPS }, 'playback.slide_video_webm'), false);
  assert.equal(pc.supports({ platform: 'windows', client_type: 'native' }, 'playback.slide_video_webm'), false, 'no declaration: baseline, which lacks it');
});

let hasFfmpeg = false;
try { execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { stdio: 'pipe' }).toString().includes('libvpx-vp9') && (hasFfmpeg = true); } catch (_) { hasFfmpeg = false; }

test('a real encode: H.264 in, VP9 WebM out (the args above, run by ffmpeg)', { skip: !hasFfmpeg && 'ffmpeg with libvpx-vp9 not installed' }, async () => {
  fs.mkdirSync(config.contentDir, { recursive: true });
  const src = path.join(config.contentDir, 'real.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', src]);
  const out = path.join(config.contentDir, 'stv_c-real_webm_00000000.webm');
  const r = await vv.encodeWithFfmpeg({ src, out, kind: 'webm', durationSec: 2 });
  assert.equal(r.encoder, 'libvpx-vp9');
  assert.equal(r.width, 640, 'never enlarged');
  const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name:format=format_name', '-of', 'default=nw=1', out]).toString();
  assert.match(probe, /codec_name=vp9/);
  assert.match(probe, /format_name=matroska,webm/);
});
