'use strict';

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const dataDir = path.join(os.tmpdir(), `st-image-as-video-${crypto.randomBytes(4).toString('hex')}`);
process.env.DATA_DIR = dataDir;
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const config = require('../config');
const imageAsVideoVariants = require('../lib/image-as-video-variants');
const videoVariants = require('../lib/video-variants');
const appSettings = require('../lib/app-settings');

const CONTENT_ID = 'image-as-video-test';
const SOURCE_FILE = 'large-image.jpg';

before(() => {
  fs.mkdirSync(config.contentDir, { recursive: true });
  fs.writeFileSync(path.join(config.contentDir, SOURCE_FILE), 'image source');
  db.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run('iav-user', 'image-as-video@example.test');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run('iav-org', 'Image as video test', 'iav-user');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run('iav-ws', 'iav-org', 'Image as video test');
  db.prepare(`INSERT INTO content
      (id, workspace_id, filename, filepath, mime_type, file_size, width, height, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1000, 1000)`)
    .run(CONTENT_ID, 'iav-ws', SOURCE_FILE, SOURCE_FILE, 'image/jpeg', 11, 3840, 2160);
});

after(() => {
  imageAsVideoVariants._resetForTest();
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) { /* test cleanup */ }
});

beforeEach(() => {
  db.prepare('DELETE FROM video_variant_usage').run();
  db.prepare("DELETE FROM app_settings WHERE key = 'video_variants_org_monthly_minutes'").run();
  appSettings.__reload();
});

function content() {
  return db.prepare('SELECT * FROM content WHERE id = ?').get(CONTENT_ID);
}

function device(overrides = {}) {
  return {
    client_type: 'apk',
    native_video: 1,
    orientation: 'landscape',
    screen_width: 3840,
    screen_height: 2160,
    capabilities: JSON.stringify(['playback.video', imageAsVideoVariants.CAPABILITY]),
    ...overrides,
  };
}

test('only eligible, opted-in Android full-screen images are queued', () => {
  assert.equal(imageAsVideoVariants.isEligibleImage(content()), true);
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), width: 1920, height: 1080 }), false);
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), width: 2560, height: 1440 }), true);
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), width: 3000, height: 2000 }), true);
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), remote_url: 'https://example.test/image.jpg' }), false);
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), mime_type: 'video/mp4' }), false);
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), width: 9000 }), false);
  // Within 8192 per axis but past what the conversion's decoder accepts (#904 review): a JPEG over
  // ~35.8 MP (jpeg-js's 512 MB budget), any other format over ~52 MP (readImage's limit).
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), width: 7300, height: 4890 }), true);
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), width: 7500, height: 5000 }), false);
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), mime_type: 'image/png', width: 7500, height: 5000 }), true);
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), mime_type: 'image/png', width: 7240, height: 7240 }), true);
  assert.equal(imageAsVideoVariants.isEligibleImage({ ...content(), mime_type: 'image/png', width: 8192, height: 8192 }), false);

  const assignment = () => ({ content_id: CONTENT_ID, mime_type: 'image/jpeg' });
  for (const ineligible of [
    device({ native_video: 0 }),
    device({ capabilities: JSON.stringify(['playback.video']) }),
    device({ wall_id: 'wall-1' }),
    device({ orientation: 'portrait' }),
    device({ client_type: 'web' }),
  ]) {
    imageAsVideoVariants.stampItems([assignment()], ineligible);
  }
  imageAsVideoVariants.stampItems([assignment()], device(), { lazy: false });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content_image_as_video_variants').get().n, 0);

  const item = assignment();
  imageAsVideoVariants.stampItems([item], device());
  assert.equal(item.image_as_video_state, 'preparing');
  assert.equal(db.prepare('SELECT status FROM content_image_as_video_variants WHERE content_id = ?').get(CONTENT_ID).status, 'queued');

  const transitioned = { ...assignment(), transition: 'fade' };
  imageAsVideoVariants.stampItems([transitioned], device());
  assert.equal(transitioned.image_as_video_state, undefined);
  const zoned = { ...assignment(), zone_id: 'zone-1' };
  imageAsVideoVariants.stampItems([zoned], device());
  assert.equal(zoned.image_as_video_state, undefined);
});

test('skips variants when the known UI render surface can display the source at native size', () => {
  imageAsVideoVariants.removeFor(CONTENT_ID);
  const assignment = () => ({ content_id: CONTENT_ID, mime_type: 'image/jpeg' });

  const fullResolution = assignment();
  imageAsVideoVariants.stampItems(
    [fullResolution],
    device({ render_width: 3840, render_height: 2160 })
  );
  assert.equal(fullResolution.image_as_video_state, undefined);
  assert.equal(
    db.prepare('SELECT 1 FROM content_image_as_video_variants WHERE content_id = ?').get(CONTENT_ID),
    undefined
  );

  const lowerResolution = assignment();
  imageAsVideoVariants.stampItems(
    [lowerResolution],
    device({ render_width: 2560, render_height: 1440 })
  );
  assert.equal(lowerResolution.image_as_video_state, 'preparing');
  assert.equal(
    db.prepare('SELECT status FROM content_image_as_video_variants WHERE content_id = ?').get(CONTENT_ID).status,
    'queued'
  );
  imageAsVideoVariants.removeFor(CONTENT_ID);
});

test('describes image-variant status without queueing work', () => {
  imageAsVideoVariants.removeFor(CONTENT_ID);
  assert.deepEqual(imageAsVideoVariants.describe(content()), { eligible: true, status: 'not_generated' });
  assert.deepEqual(
    imageAsVideoVariants.describe({ ...content(), width: 1920, height: 1080 }),
    { eligible: false, status: 'ineligible' }
  );
  imageAsVideoVariants.ensure(content());
  assert.deepEqual(imageAsVideoVariants.describe(content()), { eligible: true, status: 'preparing' });
  imageAsVideoVariants.removeFor(CONTENT_ID);
});

test('content status endpoint uses the normal content-read access check', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'content.js'), 'utf8');
  const route = source.slice(source.indexOf("router.get('/:id/image-as-video-status'"));
  const body = route.slice(0, route.indexOf('\n});'));
  assert.match(body, /checkContentRead\(req, res\)/);
  assert.match(body, /image-as-video-variants'\)\.describe\(content\)/);
  assert.doesNotMatch(body, /\.ensure\(/, 'status reads do not queue encodes');
});

test('encoding revisions invalidate older cached variants without changing the source image', () => {
  const source = content();
  const previousRevision = Number(source.updated_at);
  imageAsVideoVariants.ensure(source);
  db.prepare('UPDATE content_image_as_video_variants SET status = ?, source_revision = ? WHERE content_id = ?')
    .run('ready', previousRevision, CONTENT_ID);

  assert.equal(imageAsVideoVariants.ensure(source), 'queued');
  assert.notEqual(
    db.prepare('SELECT source_revision FROM content_image_as_video_variants WHERE content_id = ?').get(CONTENT_ID).source_revision,
    previousRevision
  );
});

test('worker creates a revision-bound video and exposes it only when ready', async () => {
  imageAsVideoVariants._resetForTest({
    encode: async ({ src, out }) => {
      assert.equal(src, path.join(config.contentDir, SOURCE_FILE));
      fs.writeFileSync(out, 'encoded video');
    },
  });
  imageAsVideoVariants.ensure(content());
  await imageAsVideoVariants._tick();
  await imageAsVideoVariants._drain();

  const row = db.prepare('SELECT * FROM content_image_as_video_variants WHERE content_id = ?').get(CONTENT_ID);
  assert.equal(row.status, 'ready');
  assert.equal(db.prepare('SELECT seconds FROM video_variant_usage WHERE organization_id = ?').get('iav-org').seconds, 1);
  assert.match(row.filepath, imageAsVideoVariants.FILE_RE);
  assert.equal(fs.readFileSync(path.join(config.contentDir, row.filepath), 'utf8'), 'encoded video');
  assert.equal(imageAsVideoVariants.servePath(content()), path.join(config.contentDir, row.filepath));
  assert.equal(imageAsVideoVariants.servePath(content(), row.updated_at), path.join(config.contentDir, row.filepath));
  assert.equal(imageAsVideoVariants.servePath(content(), row.updated_at - 1), null);
  assert.equal(imageAsVideoVariants.describe(content()).status, 'ready');

  const item = { content_id: CONTENT_ID, mime_type: 'image/jpeg' };
  imageAsVideoVariants.stampItems([item], device());
  assert.equal(item.image_as_video_state, 'ready');
  assert.equal(item.image_as_video_revision, row.updated_at);
  // #1166: screen verification asks the same rules whether this screen shows the still as a clip.
  assert.equal(imageAsVideoVariants.playsAsVideo(device(), content()), true);
  assert.equal(imageAsVideoVariants.playsAsVideo(device({ native_video: 0 }), content()), false);
  assert.equal(imageAsVideoVariants.playsAsVideo(device({ orientation: 'portrait' }), content()), false);
  assert.equal(imageAsVideoVariants.playsAsVideo(device({ render_width: 3840, render_height: 2160 }), content()), false, 'the UI can show it at full size');
  assert.equal(imageAsVideoVariants.playsAsVideo(device({ capabilities: JSON.stringify(['playback.video']) }), content()), false);

  db.prepare('UPDATE content SET updated_at = 1001 WHERE id = ?').run(CONTENT_ID);
  assert.equal(imageAsVideoVariants.servePath(content()), null, 'a stale image-as-video variant is never served after the image changes');
  imageAsVideoVariants.removeFor(CONTENT_ID);
  assert.equal(db.prepare('SELECT 1 FROM content_image_as_video_variants WHERE content_id = ?').get(CONTENT_ID), undefined);
  assert.equal(fs.existsSync(path.join(config.contentDir, row.filepath)), false);
});

test('image variants share the monthly video-variant allowance and retry next month', async () => {
  const now = new Date();
  videoVariants.saveSettings({ org_monthly_minutes: 1 });
  db.prepare('INSERT INTO video_variant_usage (organization_id, month, seconds) VALUES (?, ?, 60)')
    .run('iav-org', videoVariants.monthKey(now));
  let encoded = 0;
  imageAsVideoVariants._resetForTest({
    encode: async () => { encoded++; },
  });

  imageAsVideoVariants.ensure(content());
  await imageAsVideoVariants._tick();
  const row = db.prepare('SELECT status, error FROM content_image_as_video_variants WHERE content_id = ?').get(CONTENT_ID);
  assert.equal(row.status, 'failed');
  assert.equal(row.error, 'monthly allowance reached');
  assert.equal(encoded, 0, 'denied work is not encoded');
  assert.equal(imageAsVideoVariants.ensure(content(), { now }), 'failed', 'does not repeatedly queue within the same month');

  const previousMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  db.prepare('UPDATE content_image_as_video_variants SET updated_at = ? WHERE content_id = ?')
    .run(Math.floor(previousMonth.getTime() / 1000), CONTENT_ID);
  assert.equal(imageAsVideoVariants.ensure(content(), { now }), 'queued');
});

test('the clip is fitted to 3840x2160 and encoded by lib/still-video, not ffmpeg', () => {
  assert.deepEqual(imageAsVideoVariants.MAX_OUTPUT, { width: 3840, height: 2160 });
  assert.ok(imageAsVideoVariants.CLIP_SECONDS >= 1);
  const source = require('fs').readFileSync(require.resolve('../lib/image-as-video-variants'), 'utf8');
  assert.doesNotMatch(source, /libx264|spawn\(/, 'encoding goes through lib/still-video, which runs it in its own process');
});

test('the operator switch and time window for video copies hold image encodes too', async () => {
  imageAsVideoVariants.removeFor(CONTENT_ID);
  let encodes = 0;
  imageAsVideoVariants._resetForTest({ encode: async ({ out }) => { encodes++; fs.writeFileSync(out, 'v'); } });
  const status = () => db.prepare('SELECT status FROM content_image_as_video_variants WHERE content_id = ?').get(CONTENT_ID).status;
  try {
    appSettings.setBool('video_variants_enabled', false);
    imageAsVideoVariants.ensure(content());
    await imageAsVideoVariants._tick();
    await imageAsVideoVariants._drain();
    assert.equal(encodes, 0, 'switched off: nothing encoded');
    assert.equal(status(), 'queued', 'and the job waits');

    appSettings.setBool('video_variants_enabled', true);
    const h = new Date().getHours();
    appSettings.set('video_variants_window', `${(h + 2) % 24}-${(h + 3) % 24}`);   // a window that is not now
    await imageAsVideoVariants._tick();
    await imageAsVideoVariants._drain();
    assert.equal(encodes, 0, 'outside the window: nothing encoded');

    appSettings.set('video_variants_window', '');
    await imageAsVideoVariants._tick();
    await imageAsVideoVariants._drain();
    assert.equal(encodes, 1, 'allowed again: encoded');
    assert.equal(status(), 'ready');
  } finally {
    appSettings.setBool('video_variants_enabled', true);
    appSettings.set('video_variants_window', '');
    imageAsVideoVariants.removeFor(CONTENT_ID);
    imageAsVideoVariants._resetForTest();
  }
});

test('a conversion interrupted twice by a restart is failed, not run again at every start', async () => {
  const hang = () => new Promise(() => {});   // the server "stops" while this conversion runs
  const row = () => db.prepare('SELECT status, attempts, error FROM content_image_as_video_variants WHERE content_id = ?').get(CONTENT_ID);
  imageAsVideoVariants._resetForTest({ encode: hang });
  try {
    imageAsVideoVariants.ensure(content());
    await imageAsVideoVariants._tick();
    assert.deepEqual([row().status, row().attempts], ['running', 1]);

    // First restart: probably an ordinary restart or update, so the conversion runs again.
    imageAsVideoVariants._resetForTest({ encode: hang });
    imageAsVideoVariants.start();
    assert.equal(row().status, 'queued');
    imageAsVideoVariants._resetForTest({ encode: hang });
    await imageAsVideoVariants._tick();
    assert.deepEqual([row().status, row().attempts], ['running', 2]);

    // Second restart in the middle of the same conversion: it may be what takes the server down
    // (out of memory), so it is not run again and the display keeps the original image.
    imageAsVideoVariants._resetForTest({ encode: hang });
    imageAsVideoVariants.start();
    assert.equal(row().status, 'failed');
    assert.match(row().error, /interrupted twice/);
    assert.equal(imageAsVideoVariants.describe(content()).status, 'unavailable');
  } finally {
    imageAsVideoVariants._resetForTest();
    imageAsVideoVariants.removeFor(CONTENT_ID);
  }
});

test('Try again and Retry all queue failed conversions afresh, and only failed ones', () => {
  const row = () => db.prepare('SELECT status, attempts, error FROM content_image_as_video_variants WHERE content_id = ?').get(CONTENT_ID);
  const fail = () => db.prepare("UPDATE content_image_as_video_variants SET status = 'failed', attempts = 2, error = 'interrupted twice' WHERE content_id = ?").run(CONTENT_ID);
  imageAsVideoVariants._resetForTest();
  try {
    imageAsVideoVariants.ensure(content());
    assert.equal(imageAsVideoVariants.retry(CONTENT_ID), 0, 'a queued job is left alone');
    assert.equal(imageAsVideoVariants.retryFailed(), 0);

    fail();
    assert.equal(imageAsVideoVariants.failedCount(), 1);
    assert.equal(imageAsVideoVariants.describe(content()).error, 'interrupted twice');
    assert.equal(imageAsVideoVariants.retry(CONTENT_ID), 1);
    assert.deepEqual({ ...row() }, { status: 'queued', attempts: 0, error: null });
    assert.equal(imageAsVideoVariants.describe(content()).status, 'preparing');
    assert.equal(imageAsVideoVariants.failedCount(), 0);

    fail();
    assert.equal(imageAsVideoVariants.retryFailed(), 1);
    assert.deepEqual({ ...row() }, { status: 'queued', attempts: 0, error: null });

    // A failure from an older encoder revision is not shown or counted: the next request replaces it.
    fail();
    db.prepare('UPDATE content_image_as_video_variants SET source_revision = source_revision - 1 WHERE content_id = ?').run(CONTENT_ID);
    assert.equal(imageAsVideoVariants.describe(content()).status, 'not_generated');
    assert.equal(imageAsVideoVariants.failedCount(), 0);
    assert.equal(imageAsVideoVariants.retryFailed(), 0);
    assert.equal(row().status, 'failed');
  } finally {
    imageAsVideoVariants.removeFor(CONTENT_ID);
  }
});

test('the retry routes check write access and platform admin', () => {
  const content = fs.readFileSync(path.join(__dirname, '..', 'routes', 'content.js'), 'utf8');
  const one = content.slice(content.indexOf("router.post('/:id/image-as-video/retry'"));
  assert.match(one.slice(0, one.indexOf('\n});')), /checkContentWrite\(req, res\)/);
  const admin = fs.readFileSync(path.join(__dirname, '..', 'routes', 'admin.js'), 'utf8');
  assert.match(admin, /router\.get\('\/image-as-video', requirePlatformAdmin,/);
  assert.match(admin, /router\.post\('\/image-as-video\/retry', requirePlatformAdmin,/);
});
