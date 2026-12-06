'use strict';

/*
 * lib/video-poster.js: a video's first frame as a still, for a slide's <video poster>.
 * Queue, extraction (a fake writer, and real ffmpeg when the host has it), the workspace rule, the
 * cleanup on replace and delete, the orphan sweep, and what slides and the player payload get.
 */
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const dataDir = path.join(os.tmpdir(), `st-video-poster-${crypto.randomBytes(4).toString('hex')}`);
process.env.DATA_DIR = dataDir;
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const config = require('../config');
const poster = require('../lib/video-poster');
const slideMedia = require('../lib/slide-media');
const { renderSlideHtml } = require('../lib/slide-render');

const WS = 'vp-ws';
// A slide config as the editor stores it (lib/slide-render.js normalizeSlide).
const vid = (id) => ({ kind: 'video', slot: 'v_' + id, content_id: id, box: { x: 0, y: 0, w: 40, h: 30 } });
const slideOf = (template) => ({ template: { background: '#000000', elements: [], ...template }, fields: {} });
const OTHER_WS = 'vp-ws-other';
const VIDEO = 'vp-video';
const VIDEO_FILE = 'clip-a.mp4';

// A stand-in for ffmpeg: writes a few bytes where the still belongs.
const fakeExtract = async ({ out }) => { fs.writeFileSync(out, 'jpeg bytes'); };

function addVideo(id, file, ws = WS, extra = {}) {
  fs.writeFileSync(path.join(config.contentDir, file), 'video bytes');
  db.prepare(`INSERT INTO content (id, workspace_id, filename, filepath, mime_type, file_size, remote_url, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, 11, ?, 1000, 1000)`)
    .run(id, ws, file, file, extra.mime || 'video/mp4', extra.remote_url || null);
  return db.prepare('SELECT * FROM content WHERE id = ?').get(id);
}

// A slide widget in `ws` that shows these videos (the backfill and the upload hook only take those).
function addSlide(id, contentIds, ws = WS) {
  db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config) VALUES (?, ?, 'slide', ?, ?)")
    .run(id, ws, id, JSON.stringify(slideOf({ elements: contentIds.map(vid) })));
}

async function makeReady(content) {
  assert.equal(poster.ensure(content), 'queued');
  await poster._tick();
  await poster._drain();
  return db.prepare('SELECT * FROM content_video_posters WHERE content_id = ?').get(content.id);
}

before(() => {
  fs.mkdirSync(config.contentDir, { recursive: true });
  db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run('vp-user', 'video-poster@example.test');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run('vp-org', 'Poster test', 'vp-user');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(WS, 'vp-org', 'Poster test');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(OTHER_WS, 'vp-org', 'Other');
});

beforeEach(() => {
  poster._resetForTest({ extract: fakeExtract });
  db.prepare('DELETE FROM content_video_posters').run();
  db.prepare('DELETE FROM widgets').run();
  db.prepare('DELETE FROM content').run();
  for (const n of fs.readdirSync(config.contentDir)) fs.rmSync(path.join(config.contentDir, n), { force: true, recursive: true });
});

after(() => {
  poster._resetForTest();
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) { /* test cleanup */ }
});

test('only local uploaded videos get a poster', () => {
  const v = addVideo(VIDEO, VIDEO_FILE);
  assert.equal(poster.isEligible(v), true);
  assert.equal(poster.isEligible({ ...v, mime_type: 'image/jpeg' }), false);
  assert.equal(poster.isEligible({ ...v, mime_type: 'audio/mpeg' }), false);
  assert.equal(poster.isEligible({ ...v, remote_url: 'https://example.test/clip.mp4' }), false);
  assert.equal(poster.isEligible({ ...v, filepath: '' }), false);
  assert.equal(poster.ensure({ ...v, mime_type: 'image/png' }), null);
});

test('scale-out: a replica never extracts for a workspace copied from its primary', async () => {
  // ARCHITECTURE.md, test_replica_never_runs_primary_sweeps. The copied workspace is the primary's:
  // no row, no file, no ffmpeg here, whether the video arrives by payload, backfill or an old row.
  const COPIED = 'vp-ws-copied';
  db.prepare("INSERT OR IGNORE INTO workspaces (id, organization_id, name, origin_node_id) VALUES (?, 'vp-org', 'Copied', 'some-primary')").run(COPIED);
  let extracted = 0;
  poster._resetForTest({ extract: async ({ out }) => { extracted++; fs.writeFileSync(out, 'jpeg bytes'); } });
  const copy = addVideo('vp-copy', 'clip-copy.mp4', COPIED);
  const local = addVideo('vp-local', 'clip-local.mp4', WS);
  addSlide('vp-slide-copy', [copy.id], COPIED);
  addSlide('vp-slide-local', [local.id], WS);
  assert.equal(poster.isEligible(copy), false);
  assert.equal(poster.ensure(copy), null);
  poster.ensureForMedia([{ content_id: copy.id, mime_type: 'video/mp4' }]);
  poster.backfill();
  const rows = () => db.prepare('SELECT content_id FROM content_video_posters ORDER BY content_id').all().map((r) => r.content_id);
  assert.deepEqual(rows(), [local.id], 'the backfill queues the local video only');
  // A row left from before (queued, or failed with attempts left) is dropped, never run.
  db.prepare(`INSERT INTO content_video_posters (content_id, workspace_id, source_file, source_revision, status, attempts, created_at, updated_at)
              VALUES (?, ?, 'clip-copy.mp4', 1, 'failed', 1, 0, 0)`).run(copy.id, COPIED);
  poster.backfill();
  assert.equal(db.prepare('SELECT status FROM content_video_posters WHERE content_id = ?').get(copy.id).status, 'failed', 'a copied failure is not re-queued');
  db.prepare("UPDATE content_video_posters SET status = 'queued', created_at = -1 WHERE content_id = ?").run(copy.id);
  await poster._tick(); await poster._drain();
  assert.equal(db.prepare('SELECT 1 FROM content_video_posters WHERE content_id = ?').get(copy.id), undefined, 'a queued copied row is dropped');
  for (let i = 0; i < 3; i++) { await poster._tick(); await poster._drain(); }
  assert.equal(extracted, 1, 'ffmpeg ran for the local video only');
  assert.equal(db.prepare('SELECT status FROM content_video_posters WHERE content_id = ?').get(local.id).status, 'ready');
});

test('a queued video becomes a ready still, served only for its revision', async () => {
  const v = addVideo(VIDEO, VIDEO_FILE);
  const row = await makeReady(v);
  assert.equal(row.status, 'ready');
  assert.match(row.filepath, poster.FILE_RE);
  assert.ok(fs.existsSync(path.join(config.contentDir, row.filepath)));
  // No temporary file is left behind.
  assert.deepEqual(fs.readdirSync(config.contentDir).filter((n) => n.includes('.part.')), []);

  const p = poster.posterFor(VIDEO, WS);
  assert.deepEqual(p, { filepath: row.filepath, rev: Number(row.updated_at) });
  assert.equal(poster.posterUrlFor(VIDEO, WS), `/uploads/content/${row.filepath}`);
  assert.equal(poster.servePath(v, p.rev), path.resolve(config.contentDir, row.filepath));
  assert.equal(poster.servePath(v, p.rev + 1), null);
  assert.equal(poster.servePath(v), path.resolve(config.contentDir, row.filepath));
  // A second ensure is a no-op.
  assert.equal(poster.ensure(v), 'ready');
});

test('a still is only resolved for the workspace that owns the video', async () => {
  const v = addVideo(VIDEO, VIDEO_FILE);
  await makeReady(v);
  assert.ok(poster.posterFor(VIDEO, WS));
  assert.equal(poster.posterFor(VIDEO, OTHER_WS), null);
  assert.equal(poster.posterFor(VIDEO, null), null);
  assert.equal(poster.posterUrlFor('no-such-id', WS), null);
});

test('replacing the video drops the old still and queues a new one', async () => {
  const v = addVideo(VIDEO, VIDEO_FILE);
  addSlide('vp-slide', [VIDEO]);
  const first = await makeReady(v);
  // What content-replace does: new bytes under a new name, a newer revision.
  fs.writeFileSync(path.join(config.contentDir, 'clip-b.mp4'), 'new video bytes');
  db.prepare("UPDATE content SET filepath = 'clip-b.mp4', updated_at = 2000 WHERE id = ?").run(VIDEO);
  const replaced = db.prepare('SELECT * FROM content WHERE id = ?').get(VIDEO);
  // The old still is never served for the new bytes, even before anything else runs.
  assert.equal(poster.posterFor(VIDEO, WS), null);

  poster.removeFor(VIDEO);
  assert.equal(fs.existsSync(path.join(config.contentDir, first.filepath)), false);
  poster.onContentIngested(replaced);
  await poster._tick();
  await poster._drain();
  const second = db.prepare('SELECT * FROM content_video_posters WHERE content_id = ?').get(VIDEO);
  assert.equal(second.status, 'ready');
  assert.equal(second.source_file, 'clip-b.mp4');
  assert.notEqual(second.filepath, first.filepath);
});

test('ensure alone also replaces a still made from old bytes', async () => {
  const v = addVideo(VIDEO, VIDEO_FILE);
  const first = await makeReady(v);
  db.prepare("UPDATE content SET updated_at = 3000 WHERE id = ?").run(VIDEO);
  assert.equal(poster.ensure(db.prepare('SELECT * FROM content WHERE id = ?').get(VIDEO)), 'queued');
  assert.equal(fs.existsSync(path.join(config.contentDir, first.filepath)), false);
});

test('a still whose file vanished is taken again', async () => {
  const v = addVideo(VIDEO, VIDEO_FILE);
  const row = await makeReady(v);
  assert.ok(poster.posterFor(VIDEO, WS), 'a render sees the file');
  fs.unlinkSync(path.join(config.contentDir, row.filepath));
  // A file seen on disk is trusted for a minute (no stat per render); after that it is missed.
  assert.ok(poster.posterFor(VIDEO, WS), 'still trusted within the minute');
  poster._resetForTest({ extract: fakeExtract });
  assert.equal(poster.posterFor(VIDEO, WS), null);
  assert.equal(poster.ensure(v), 'queued');
});

test('deleting the video removes the still: removeFor, the trigger, and the orphan sweep', async () => {
  const v = addVideo(VIDEO, VIDEO_FILE);
  const row = await makeReady(v);
  poster.removeFor(VIDEO);
  assert.equal(fs.existsSync(path.join(config.contentDir, row.filepath)), false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content_video_posters').get().n, 0);

  // A door that deletes only the content row (a workspace cascade). The delete trigger takes the
  // poster row on a database that has it (a table rebuild on the very first boot drops triggers
  // until the next boot recreates them), and the sweep takes the row either way, then the file.
  const v2 = addVideo('vp-video-2', 'clip-c.mp4');
  const row2 = await makeReady(v2);
  db.prepare('DELETE FROM content WHERE id = ?').run('vp-video-2');
  assert.equal(fs.existsSync(path.join(config.contentDir, row2.filepath)), true);
  assert.equal(poster.sweepOrphans(), 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content_video_posters').get().n, 0);
  assert.equal(fs.existsSync(path.join(config.contentDir, row2.filepath)), false);
});

test('the orphan sweep keeps stills that rows still name and touches nothing else', async () => {
  const v = addVideo(VIDEO, VIDEO_FILE);
  const row = await makeReady(v);
  fs.writeFileSync(path.join(config.contentDir, 'stp_0123456789abcdef0123_0123456789ab.jpg'), 'orphan');
  fs.writeFileSync(path.join(config.contentDir, 'thumb_clip-a.jpg'), 'a thumbnail');
  assert.equal(poster.sweepOrphans(), 1);
  assert.ok(fs.existsSync(path.join(config.contentDir, row.filepath)));
  assert.ok(fs.existsSync(path.join(config.contentDir, 'thumb_clip-a.jpg')));
  assert.ok(fs.existsSync(path.join(config.contentDir, VIDEO_FILE)));
});

test('removeUnreferencedContent takes the still; after a tenant cascade the orphan sweep does', async () => {
  const files = require('../lib/content-files');
  const v = addVideo(VIDEO, VIDEO_FILE);
  const row = await makeReady(v);
  files.removeUnreferencedContent(VIDEO);
  assert.equal(fs.existsSync(path.join(config.contentDir, row.filepath)), false);

  // The cascade cleanup does not scan the directory (a delete must not stall on it); the next
  // periodic sweep removes the still.
  const v2 = addVideo('vp-video-3', 'clip-d.mp4');
  const row2 = await makeReady(v2);
  const gone = db.prepare('SELECT * FROM content WHERE id = ?').get('vp-video-3');
  db.prepare('DELETE FROM content WHERE id = ?').run('vp-video-3');
  files.removeDeletedContentFiles([gone]);
  assert.equal(poster.sweepOrphans(), 1);
  assert.equal(fs.existsSync(path.join(config.contentDir, row2.filepath)), false);
});

test('a failed extraction is marked failed, leaves no file, and is retried by the backfill', async () => {
  poster._resetForTest({ extract: async ({ out }) => { fs.writeFileSync(out, ''); throw new Error('decoder broke'); } });
  const v = addVideo(VIDEO, VIDEO_FILE);
  const row = await makeReady(v);
  assert.equal(row.status, 'failed');
  assert.match(row.error, /decoder broke/);
  assert.deepEqual(fs.readdirSync(config.contentDir).filter((n) => n.startsWith('stp_')), []);
  poster.backfill();
  assert.equal(db.prepare('SELECT status FROM content_video_posters WHERE content_id = ?').get(VIDEO).status, 'queued');
  // After MAX_ATTEMPTS the backfill leaves it alone.
  db.prepare("UPDATE content_video_posters SET status = 'failed', attempts = ? WHERE content_id = ?").run(poster.MAX_ATTEMPTS, VIDEO);
  poster.backfill();
  assert.equal(db.prepare('SELECT status FROM content_video_posters WHERE content_id = ?').get(VIDEO).status, 'failed');
});

test('the backfill queues only videos a slide of their workspace shows', () => {
  addVideo(VIDEO, VIDEO_FILE);
  addVideo('vp-unused', 'unused.mp4');
  addVideo('vp-foreign', 'foreign.mp4');
  addVideo('vp-remote', 'remote.mp4', WS, { remote_url: 'https://example.test/r.mp4' });
  addVideo('vp-image', 'pic.jpg', WS, { mime: 'image/jpeg' });
  addSlide('vp-slide', [VIDEO, 'vp-remote', 'vp-image']);
  // A slide of another workspace naming this one's video does not count (and shows nothing).
  addSlide('vp-slide-other', ['vp-foreign'], OTHER_WS);
  db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config) VALUES ('vp-text', ?, 'text', 't', ?)")
    .run(WS, JSON.stringify({ html: '"vp-unused"' }));
  assert.equal(poster.backfill(), 1);
  const rows = db.prepare('SELECT content_id FROM content_video_posters').all().map((r) => r.content_id);
  assert.deepEqual(rows, [VIDEO]);
});

test('the backfill still finds a video when a slide of another workspace names its id first', () => {
  addVideo(VIDEO, VIDEO_FILE);
  // Iterated first: another workspace's slide naming the same id must not hide the video's own slide.
  addSlide('vp-slide-other', [VIDEO], OTHER_WS);
  addSlide('vp-slide', [VIDEO]);
  assert.equal(poster.backfill(), 1);
  const rows = db.prepare('SELECT content_id FROM content_video_posters').all().map((r) => r.content_id);
  assert.deepEqual(rows, [VIDEO]);
});

test('the upload hook queues a video only once a slide shows it', () => {
  const v = addVideo(VIDEO, VIDEO_FILE);
  poster.onContentIngested(v);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content_video_posters').get().n, 0, 'a new upload no slide shows gets no still');
  addSlide('vp-slide', [VIDEO]);
  poster.onContentIngested(v);
  assert.equal(db.prepare('SELECT status FROM content_video_posters WHERE content_id = ?').get(VIDEO).status, 'queued');
});

test('ffmpeg takes frame 0 at the display size up to 1920, reads only local video files', () => {
  const args = poster.ffmpegArgs('/in/clip.mp4', '/out/stp.part.jpg');
  assert.ok(!args.includes('-ss'), 'no seek: the first frame, not second 2 like the thumbnail');
  assert.deepEqual(args.slice(args.indexOf('-frames:v'), args.indexOf('-frames:v') + 2), ['-frames:v', '1']);
  assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'file,pipe');
  // Only container demuxers: an upload is never read as an HLS or concat list naming other files.
  const formats = args[args.indexOf('-format_whitelist') + 1].split(',');
  for (const f of ['mp4', 'matroska', 'webm']) assert.ok(formats.includes(f), f);
  for (const f of ['hls', 'concat', 'image2', 'lavfi']) assert.ok(!formats.includes(f), f);
  assert.ok(args.indexOf('-format_whitelist') < args.indexOf('-i'), 'applies to the input');
  const vf = args[args.indexOf('-vf') + 1];
  // Square pixels at the video's own size, the long side capped at 1920.
  assert.match(vf, /iw\*sar/);
  assert.match(vf, /1920\/max\(iw\*sar,ih\)/);
  assert.equal(poster.POSTER_MAX_SIDE, 1920);
  assert.equal(args[args.length - 1], '/out/stp.part.jpg');
});

test('widget_media names a ready still and the page revision moves with it', async () => {
  const v = addVideo(VIDEO, VIDEO_FILE);
  const slide = slideOf({ elements: [vid(VIDEO)] });
  let media = slideMedia.slideMediaFor(db, slide, WS);
  assert.equal(media.length, 1);
  assert.equal(media[0].poster, undefined, 'no still yet: no field');
  const saltBefore = slideMedia.mediaRevSalt(media);

  // The payload builder queues the missing still.
  poster.ensureForMedia(media);
  assert.equal(db.prepare('SELECT status FROM content_video_posters WHERE content_id = ?').get(VIDEO).status, 'queued');
  await poster._tick();
  await poster._drain();

  media = slideMedia.slideMediaFor(db, slide, WS);
  const p = poster.posterFor(VIDEO, WS);
  assert.deepEqual(media[0].poster, { filepath: p.filepath, rev: p.rev });
  assert.ok(slideMedia.mediaRevSalt(media) > saltBefore);
  assert.equal(slideMedia.mediaRevSalt(media), Math.max(1000, p.rev));
  // A slide of another workspace naming this video gets no media (and so no still).
  assert.deepEqual(slideMedia.slideMediaFor(db, slide, OTHER_WS), []);
  assert.equal(v.id, VIDEO);
});

test('slides put the still on video elements and on a background video without a photo', () => {
  const resolveImage = (id) => `/uploads/content/${id}.bin`;
  const resolvePoster = (id) => `/uploads/content/stp_${id}.jpg`;
  const element = renderSlideHtml(slideOf({ elements: [vid('v1')] }), { resolveImage, resolvePoster });
  assert.match(element, /<video[^>]*poster="\/uploads\/content\/stp_v1\.jpg"[^>]*src="\/uploads\/content\/v1\.bin"/);

  const bgOnly = renderSlideHtml(slideOf({ background_video_content_id: 'bg1' }), { resolveImage, resolvePoster });
  assert.match(bgOnly, /<video class="bg"[^>]*poster="\/uploads\/content\/stp_bg1\.jpg"/);

  // The operator's own background photo stays the poster.
  const withPhoto = renderSlideHtml(slideOf({ background_video_content_id: 'bg1', background_content_id: 'ph1' }), { resolveImage, resolvePoster });
  assert.match(withPhoto, /<video class="bg"[^>]*poster="\/uploads\/content\/ph1\.bin"/);
  assert.doesNotMatch(withPhoto, /stp_bg1/);

  // Without a resolver (previews, other renderers) the page is what it was.
  const plain = renderSlideHtml(slideOf({ elements: [vid('v1')] }), { resolveImage });
  assert.doesNotMatch(plain, /<video[^>]*poster=/);
});

function hasFfmpeg() {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch (_) { return false; }
}

test('real ffmpeg: the still is the first frame at the video\'s own size', { skip: !hasFfmpeg() && 'ffmpeg not installed' }, async () => {
  poster._resetForTest();
  const file = 'real-clip.mp4';
  // Two seconds: red first, then blue. A still from second 2 would be blue.
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=640x360:d=1', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:d=1',
    '-filter_complex', '[0][1]concat=n=2:v=1', '-pix_fmt', 'yuv420p', path.join(config.contentDir, file)]);
  db.prepare(`INSERT INTO content (id, workspace_id, filename, filepath, mime_type, file_size, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'video/mp4', 1, 1000, 1000)`).run('vp-real', WS, file, file);
  poster._start();
  const row = await makeReady(db.prepare('SELECT * FROM content WHERE id = ?').get('vp-real'));
  assert.equal(row.status, 'ready', row.error || '');
  const out = path.join(config.contentDir, row.filepath);
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_streams', out]).toString());
  assert.equal(probe.streams[0].width, 640);
  assert.equal(probe.streams[0].height, 360);
  // The centre pixel is red.
  const rgb = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', out, '-vf', 'crop=16:16:312:172,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.ok(rgb[0] > 200 && rgb[2] < 60, `expected red, got ${[...rgb]}`);

  // A 4K clip gives a still of 1920 on the long side, same shape.
  const big = 'real-4k.mp4';
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=3840x2160:d=0.2',
    '-pix_fmt', 'yuv420p', path.join(config.contentDir, big)]);
  db.prepare(`INSERT INTO content (id, workspace_id, filename, filepath, mime_type, file_size, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'video/mp4', 1, 1000, 1000)`).run('vp-real-4k', WS, big, big);
  const bigRow = await makeReady(db.prepare('SELECT * FROM content WHERE id = ?').get('vp-real-4k'));
  assert.equal(bigRow.status, 'ready', bigRow.error || '');
  const bigProbe = JSON.parse(execFileSync('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_streams', path.join(config.contentDir, bigRow.filepath)]).toString());
  assert.deepEqual([bigProbe.streams[0].width, bigProbe.streams[0].height], [1920, 1080]);
});

test('web player pins each still and answers it to the slide as poster:<id>', () => {
  const player = fs.readFileSync(path.join(__dirname, '..', 'player', 'index.html'), 'utf8');
  const legacy = fs.readFileSync(path.join(__dirname, '..', 'player', 'legacy.html'), 'utf8');
  for (const src of [player, legacy]) {
    assert.match(src, /next\.set\(['"]poster:['"] \+ m\.content_id, pm\)/);
    assert.match(src, /out\.push\(pm\)/);
  }
  // The slide page asks for it only while the clip has no frame, and only for a stp_ still.
  const html = renderSlideHtml(slideOf({ elements: [vid('v1')] }), {
    resolveImage: (id) => `/uploads/content/${id}.mp4`, resolvePoster: (id) => `/uploads/content/stp_${id}.jpg`,
  });
  assert.match(html, /missing\.push\('poster:' \+ id\)/);
  assert.match(html, /indexOf\('\/stp_'\) >= 0/);
  // ES5: the inline script parses as a plain function body, with no arrows or let/const.
  const script = html.match(/<script>\n\(function \(\) \{\n  if \(window\.parent === window[\s\S]*?<\/script>/)[0].replace(/<\/?script>/g, '');
  assert.doesNotThrow(() => new Function(script));
  assert.doesNotMatch(script, /=>|\blet\b|\bconst\b|`/);
});

test('⚠️ the render epoch moved, so screens holding the old slide page fetch the one with poster=', () => {
  assert.ok(require('../lib/widget-render-epoch') >= 8, 'a rev-pinned slide page is cached immutable for a year');
});
