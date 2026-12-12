'use strict';

// #1174: H.264 copies of AV1/VP9/HEVC videos for screens that cannot decode them
// (lib/video-variants.js kind 'h264', docs/tv-safe-video.md).
//
// Pins: the copy is queued only for an av1/vp9/hevc source and only for a screen that needs it (its
// setting, or the capability plus a reported list); the payload names the copy once it is ready and
// the original otherwise; a screen without the setting or capability gets a byte-identical payload;
// the reported list is validated; the migration widens an older table; and the file route serves the
// copy only for the copy's revision.

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-vvh-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
delete process.env.VIDEO_VARIANTS_ENABLED;

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Server } = require('socket.io');
const { Database } = require('../db/sqlite-driver');
const config = require('../config');
const dbm = require('../db/database');
const { db } = dbm;
const setupDeviceSocket = require('../ws/deviceSocket');
const vv = require('../lib/video-variants');

const WS = 'ws-h264';
const PL = 'pl-h264';
const AV1 = 'c-av1';          // a wide 1080p YouTube download
const VP9 = 'c-vp9';
const HEVC = 'c-hevc';
const H264 = 'c-h264';        // already H.264: never copied
const TALL = 'c-tall-av1';    // a tall AV1 clip
const UNK = 'c-unknown';      // uploaded before the codec column: read lazily
const ALL = [AV1, VP9, HEVC, H264, TALL, UNK];
const MISSING_CAPS = JSON.stringify(['playback.video', 'playback.missing_video_codecs']);
const TV_CAPS = JSON.stringify(['playback.video', 'playback.video_variants']);

let build;
const payload = (id) => build(id);
const items = (id) => {
  const out = {};
  for (const a of payload(id).assignments) out[a.content_id] = a;
  return out;
};
const queued = () => db.prepare("SELECT content_id, kind FROM content_video_variants WHERE kind = 'h264' ORDER BY content_id").all().map((r) => r.content_id);
const clearRows = () => db.prepare('DELETE FROM content_video_variants').run();

function addDevice(id, { caps = null, h264 = 0, missing = null, platform = 'Android 9', orientation = 'landscape' } = {}) {
  db.prepare('INSERT INTO devices (id, name, playlist_id, workspace_id, orientation, capabilities, platform, client_type, h264_copies, missing_video_codecs) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, id, PL, WS, orientation, caps, platform, platform === 'tizen' ? null : 'apk', h264, missing);
}
function makeReady(contentId, rev) {
  const row = db.prepare('SELECT filepath FROM content WHERE id = ?').get(contentId);
  const file = `stv_${contentId}_h264_${crypto.randomBytes(4).toString('hex')}.mp4`;
  fs.mkdirSync(config.contentDir, { recursive: true });
  fs.writeFileSync(path.join(config.contentDir, file), 'h264 bytes');
  db.prepare(`INSERT INTO content_video_variants (content_id, kind, workspace_id, source_file, status, filepath, file_size, updated_at)
              VALUES (?, 'h264', ?, ?, 'ready', ?, 10, ?)
              ON CONFLICT(content_id, kind) DO UPDATE SET status = 'ready', filepath = excluded.filepath, file_size = 10, updated_at = excluded.updated_at, source_file = excluded.source_file`)
    .run(contentId, WS, row.filepath, file, rev);
  return file;
}

let plainBefore, tvBefore;

before(() => {
  const httpServer = http.createServer(); const io = new Server(httpServer); setupDeviceSocket(io);
  build = setupDeviceSocket.buildPlaylistPayload;
  vv._resetForTest({});
  vv._setProbeCodec(async () => 'vp9');

  db.prepare('INSERT INTO users (id, email) VALUES (?,?)').run('u-h', 'h264@example.test');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?,?,?)').run('org-h', 'Org', 'u-h');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?,?,?)').run(WS, 'org-h', 'WS');
  const add = db.prepare(`INSERT INTO content (id, workspace_id, filename, mime_type, file_size, filepath, width, height, video_codec, video_codec_file, created_at, updated_at)
                          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  add.run(AV1, WS, 'yt.mp4', 'video/mp4', 100, 'av1.mp4', 1920, 1080, 'av1', 'av1.mp4', 1000, 1000);
  add.run(VP9, WS, 'yt.webm', 'video/webm', 100, 'vp9.webm', 1920, 1080, 'vp9', 'vp9.webm', 1000, 1000);
  add.run(HEVC, WS, 'phone.mov', 'video/quicktime', 100, 'hevc.mov', 1920, 1080, 'hevc', 'hevc.mov', 1000, 1000);
  add.run(H264, WS, 'plain.mp4', 'video/mp4', 100, 'h264.mp4', 1920, 1080, 'h264', 'h264.mp4', 1000, 1000);
  add.run(TALL, WS, 'tall.mp4', 'video/mp4', 100, 'tall.mp4', 1080, 1920, 'av1', 'tall.mp4', 1000, 1000);
  add.run(UNK, WS, 'old.webm', 'video/webm', 100, 'unk.webm', 1920, 1080, null, null, 1000, 1000);
  fs.mkdirSync(config.contentDir, { recursive: true });
  for (const f of ['av1.mp4', 'vp9.webm', 'hevc.mov', 'h264.mp4', 'tall.mp4', 'unk.webm']) fs.writeFileSync(path.join(config.contentDir, f), 'x');
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?,?,?,?)').run(PL, 'u-h', WS, 'h');
  const snap = [];
  ALL.forEach((id, i) => {
    db.prepare('INSERT INTO playlist_items (playlist_id, content_id, sort_order, duration_sec) VALUES (?,?,?,?)').run(PL, id, i, 10);
    snap.push({ content_id: id, filename: id, mime_type: 'video/mp4', filepath: id, duration_sec: 10 });
  });
  db.prepare('UPDATE playlists SET published_snapshot = ? WHERE id = ?').run(JSON.stringify(snap), PL);

  // Screens that do NOT need copies: their payloads are captured now, before any copy exists, and
  // compared byte for byte at the end.
  addDevice('plain');
  addDevice('listed-undeclared', { caps: JSON.stringify(['playback.video']), missing: '["av1","vp9","hevc"]' });
  addDevice('declared-none', { caps: MISSING_CAPS, missing: '[]' });
  addDevice('tv', { caps: TV_CAPS, platform: 'tizen' });
  plainBefore = ['plain', 'listed-undeclared', 'declared-none'].map((d) => JSON.stringify(payload(d)));
  tvBefore = JSON.stringify(payload('tv'));
  assert.deepEqual(queued(), [], 'no screen needs a copy yet');
});

// ------------------------------------------------------------------ schema

test('migration: the columns exist with their defaults, and the kind CHECK allows h264', () => {
  const ccols = db.prepare('PRAGMA table_info(content)').all().map((c) => c.name);
  assert.ok(ccols.includes('video_codec') && ccols.includes('video_codec_file'));
  const dcols = db.prepare('PRAGMA table_info(devices)').all();
  const h = dcols.find((c) => c.name === 'h264_copies');
  assert.ok(h, 'devices.h264_copies');
  assert.equal(String(h.dflt_value), '0', 'off by default');
  assert.ok(dcols.some((c) => c.name === 'missing_video_codecs'));
  assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'content_video_variants'").get().sql, /'h264'/);
});

for (const [label, check] of [['3.0 table (three kinds)', "'rot_cw','rot_ccw','fit'"], ['table with webm', "'rot_cw','rot_ccw','fit','webm'"]]) {
  test(`migration: an older ${label} is rebuilt to allow h264, rows and trigger kept, once`, () => {
    const old = new Database(':memory:');
    old.exec(`CREATE TABLE content (id TEXT PRIMARY KEY);
      CREATE TABLE content_video_variants (
       content_id TEXT NOT NULL,
       kind TEXT NOT NULL CHECK (kind IN (${check})),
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
    assert.throws(() => old.prepare("INSERT INTO content_video_variants (content_id, kind, source_file, status) VALUES ('a','h264','a.mp4','queued')").run());
    dbm._migrateVideoVariantKinds(old);
    old.prepare("INSERT INTO content_video_variants (content_id, kind, source_file, status) VALUES ('a','h264','a.mp4','queued')").run();
    old.prepare("INSERT INTO content_video_variants (content_id, kind, source_file, status) VALUES ('a','webm','a.mp4','queued')").run();
    assert.equal(old.prepare('SELECT COUNT(*) AS n FROM content_video_variants').get().n, 3, 'the old row survived');
    const sql = old.prepare("SELECT sql FROM sqlite_master WHERE name = 'content_video_variants'").get().sql;
    dbm._migrateVideoVariantKinds(old);
    assert.equal(old.prepare("SELECT sql FROM sqlite_master WHERE name = 'content_video_variants'").get().sql, sql, 'a second run changes nothing');
    old.prepare("DELETE FROM content WHERE id = 'a'").run();
    assert.equal(old.prepare('SELECT COUNT(*) AS n FROM content_video_variants').get().n, 0, 'the delete trigger still works');
  });
}

test('the new devices columns are classified for config copy (never copied)', () => {
  const { NEVER_COPY } = require('../lib/device-config-copy');
  assert.equal(NEVER_COPY.h264_copies, 'panel');
  assert.equal(NEVER_COPY.missing_video_codecs, 'hardware');
});

// ------------------------------------------------------------------ validation and need

test('the reported list: only av1/vp9/hevc, deduplicated and ordered; absent or malformed is null', () => {
  const p = vv.parseMissingCodecs;
  assert.deepEqual(p(['hevc', 'av1', 'AV1', ' vp9 ']), ['av1', 'vp9', 'hevc']);
  assert.deepEqual(p('["av1"]'), ['av1']);
  assert.deepEqual(p([]), [], 'an empty list is a statement');
  assert.deepEqual(p(['h264', 'mpeg2', 'av2', '<script>', 7, null, { a: 1 }]), [], 'nothing outside the fixed set');
  assert.deepEqual(p(['av1', 'h265']), ['av1'], 'only the fixed names, no aliases');
  for (const bad of [undefined, null, '', 'av1', '{"av1":1}', 42, { 0: 'av1' }, '[not json', new Array(17).fill('av1'), 'x'.repeat(300)]) {
    assert.equal(p(bad), null, `malformed: ${JSON.stringify(bad)}`);
  }
});

test('which screens lack what: the setting means all three; otherwise the capability AND the list', () => {
  const m = (d) => [...vv.missingCodecsFor(d)].sort();
  assert.deepEqual(m({ h264_copies: 1 }), ['av1', 'hevc', 'vp9']);
  assert.deepEqual(m({ h264_copies: 0, capabilities: MISSING_CAPS, missing_video_codecs: '["av1"]' }), ['av1']);
  assert.deepEqual(m({ h264_copies: 0, capabilities: JSON.stringify(['playback.video']), missing_video_codecs: '["av1"]' }), [], 'a list without the capability counts for nothing');
  assert.deepEqual(m({ h264_copies: 0, capabilities: MISSING_CAPS, missing_video_codecs: null }), [], 'the capability without a list neither');
  assert.deepEqual(m({ client_type: 'apk', platform: 'Android 9' }), [], 'a legacy player: baseline, nothing');
  assert.deepEqual(m(null), []);
  const pc = require('../lib/player-capabilities');
  assert.equal(pc.supports({ capabilities: MISSING_CAPS }, 'playback.missing_video_codecs'), true, 'registered');
  for (const p of ['Android 9', 'tizen', 'webos', 'Web/Chrome']) {
    assert.equal(pc.supports({ platform: p, client_type: p.startsWith('Android') ? 'apk' : null }, 'playback.missing_video_codecs'), false, `in no baseline (${p})`);
  }
});

test('the codec counts only for the file it was read from; only av1/vp9/hevc uploads qualify', () => {
  const c = (o) => ({ filepath: 'a.mp4', mime_type: 'video/mp4', video_codec: 'av1', video_codec_file: 'a.mp4', ...o });
  assert.equal(vv.codecOf(c({})), 'av1');
  assert.equal(vv.codecOf(c({ video_codec_file: 'older.mp4' })), null, 'replaced bytes: unknown until read again');
  assert.equal(vv.isH264Candidate(c({})), true);
  assert.equal(vv.isH264Candidate(c({ video_codec: 'vp9' })), true);
  assert.equal(vv.isH264Candidate(c({ video_codec: 'hevc' })), true);
  assert.equal(vv.isH264Candidate(c({ video_codec: 'h264' })), false);
  assert.equal(vv.isH264Candidate(c({ video_codec: 'unknown' })), false);
  assert.equal(vv.isH264Candidate(c({ remote_url: 'https://cdn.example/a.mp4' })), false);
  assert.equal(vv.isH264Candidate(c({ mime_type: 'video/hls' })), false);
  assert.equal(vv.isH264Candidate(c({ mime_type: 'image/avif' })), false);
  assert.equal(vv.normalizeCodec('HEVC'), 'hevc');
  assert.equal(vv.normalizeCodec('h265'), 'hevc');
  assert.equal(vv.normalizeCodec('a b'), null);
  assert.equal(vv.ensure({ id: H264, filepath: 'h264.mp4', mime_type: 'video/mp4', video_codec: 'h264', video_codec_file: 'h264.mp4', workspace_id: WS }, 'h264'), null, 'ensure refuses an H.264 source');
});

// ------------------------------------------------------------------ queue and payload

test('a screen that does not need copies never queues one, nor reads a codec', async () => {
  let probes = 0;
  vv._setProbeCodec(async () => { probes++; return 'vp9'; });
  for (const d of ['plain', 'listed-undeclared', 'declared-none', 'tv']) payload(d);
  await vv._drain();
  assert.deepEqual(queued(), []);
  assert.equal(probes, 0);
  assert.equal(db.prepare('SELECT video_codec FROM content WHERE id = ?').get(UNK).video_codec, null);
  vv._setProbeCodec(async () => 'vp9');
});

test('a screen that reports only av1 queues only the AV1 videos; an unknown codec is read first', async () => {
  addDevice('declared-av1', { caps: MISSING_CAPS, missing: '["av1"]' });
  const it = items('declared-av1');
  assert.deepEqual(queued(), [AV1, TALL].sort());
  assert.equal(it[AV1].filepath, 'av1.mp4', 'the original until the copy is ready');
  assert.equal(it[AV1].mime_type, 'video/mp4');
  for (const id of ALL) assert.equal(it[id].video_variant_state, undefined, 'no new payload field while preparing');
  // The older row's codec is read in the background (the test seam says vp9) and stored with its file.
  await vv._drain();
  const row = db.prepare('SELECT video_codec, video_codec_file FROM content WHERE id = ?').get(UNK);
  assert.deepEqual({ ...row }, { video_codec: 'vp9', video_codec_file: 'unk.webm' });
  items('declared-av1');
  assert.deepEqual(queued(), [AV1, TALL].sort(), 'VP9 is decodable here: still nothing for it');
  clearRows();
});

test('the forecast preview reads but never queues', () => {
  addDevice('setting-on', { h264: 1 });
  setupDeviceSocket.buildPlaylistPayloadUnchecked('setting-on', { forecast: true });
  assert.deepEqual(queued(), []);
});

test('with the setting on: AV1, VP9 and HEVC are queued, never the H.264 one', () => {
  items('setting-on');
  assert.deepEqual(queued(), [AV1, HEVC, TALL, UNK, VP9].sort());
});

test('once ready, the item names the copy (file, revision, size, mime) and drops a storage URL', () => {
  const file = makeReady(VP9, 5555);
  const it = items('setting-on');
  assert.equal(it[VP9].filepath, file);
  assert.equal(it[VP9].content_rev, 5555);
  assert.equal(it[VP9].file_size, 10);
  assert.equal(it[VP9].mime_type, 'video/mp4');
  assert.equal(it[VP9].file_url, undefined);
  assert.equal(it[H264].filepath, 'h264.mp4', 'the H.264 original is untouched');
  assert.equal(it[AV1].filepath, 'av1.mp4', 'a copy that is not ready yet: the original');
});

test('setting off again: the original, exactly as a screen that never had it', () => {
  db.prepare('UPDATE devices SET h264_copies = 0 WHERE id = ?').run('setting-on');
  const off = payload('setting-on');
  const plain = payload('plain');
  assert.deepEqual(off.assignments, plain.assignments);
  db.prepare('UPDATE devices SET h264_copies = 1 WHERE id = ?').run('setting-on');
});

test('the declared list decides per codec: an av1-only screen gets the AV1 copy, not the VP9 one', () => {
  makeReady(AV1, 6666);
  const it = items('declared-av1');
  assert.equal(it[AV1].content_rev, 6666);
  assert.equal(it[VP9].filepath, 'vp9.webm', 'it can decode VP9: the original');
  assert.equal(it[VP9].mime_type, 'video/webm');
});

test('a trigger playlist and a kiosk attract list get the H.264 copy too', () => {
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name, published_snapshot) VALUES (?,?,?,?,?)')
    .run('pl-trig', 'u-h', WS, 'trig', JSON.stringify([{ content_id: AV1, filename: 'yt', mime_type: 'video/mp4', filepath: 'av1.mp4', duration_sec: 10 }]));
  db.prepare("INSERT INTO triggers (id, workspace_id, name, match_token, target_kind, target_ref) VALUES ('t-h264', ?, 'Door', 'door', 'playlist', 'pl-trig')").run(WS);
  db.prepare("INSERT INTO trigger_assignments (trigger_id, target_type, target_id) VALUES ('t-h264', 'device', 'declared-av1')").run();
  try {
    const t = (payload('declared-av1').triggers || []).find((x) => x.id === 't-h264');
    assert.ok(t, 'the trigger is in the payload');
    assert.equal(t.items[0].content_rev, 6666, 'the trigger item names the copy');
    assert.ok(vv.isH264CopyFile(t.items[0].filepath));
    // The attract half is the same call on each list (ws/deviceSocket.js): pinned directly.
    const list = [{ content_id: AV1, mime_type: 'video/mp4', filepath: 'av1.mp4' }];
    vv.stampH264(list, db.prepare("SELECT * FROM devices WHERE id = 'declared-av1'").get(), { lazy: false });
    assert.equal(list[0].content_rev, 6666);
  } finally {
    db.prepare("DELETE FROM trigger_assignments WHERE trigger_id = 't-h264'").run();
    db.prepare("DELETE FROM triggers WHERE id = 't-h264'").run();
  }
});

test('site cache: an item swapped to its H.264 copy gets no LAN digest, so the player fetches the copy here', () => {
  const origin = require('../lib/site-cache/origin');
  const sha = (id) => crypto.createHash('sha256').update(id).digest('hex');
  for (const id of ALL) db.prepare('UPDATE content SET byte_digest = ? WHERE id = ?').run(sha(id), id);
  db.prepare("UPDATE devices SET capabilities = ? WHERE id = 'declared-av1'")
    .run(JSON.stringify(['playback.video', 'playback.missing_video_codecs', 'net.site_cache']));
  const cache = origin.createCache(db, { workspaceId: WS, name: 'LAN', lanUrl: 'http://10.0.0.5:8088', userId: 'u-h' }).row;
  try {
    assert.equal(origin.setAssignments(db, cache, { device_ids: ['declared-av1'] }).error, undefined);
    const p = payload('declared-av1');
    assert.ok(p.site_cache, 'the screen is on the cache');
    assert.equal(p.site_cache.files[AV1], undefined, 'the swapped AV1 item: no entry naming the original bytes');
    assert.deepEqual(p.site_cache.files[VP9], { sha256: sha(VP9), size: 100 }, 'an item left as the original keeps its entry');
    const m = origin.manifestFor(db, cache, { fresh: true });
    assert.ok(!m.manifest.devices['declared-av1'].includes(sha(AV1)), 'nor in the LAN box manifest');
    assert.equal(origin.contentIdsInPayload({ assignments: [{ content_id: 'x', filepath: 'stv_x_h264_0123abcd.mp4' }] }).size, 0);
    assert.equal(origin.contentIdsInPayload({ assignments: [{ content_id: 'x', filepath: 'stv_x_fit_0123abcd.mp4' }] }).size, 1);
  } finally {
    db.prepare('DELETE FROM site_cache_assignments WHERE site_cache_id = ?').run(cache.id);
    db.prepare('DELETE FROM site_caches WHERE id = ?').run(cache.id);
    origin.forget(cache.id);
    db.prepare("UPDATE devices SET capabilities = ? WHERE id = 'declared-av1'").run(MISSING_CAPS);
    db.prepare('UPDATE content SET byte_digest = NULL').run();
  }
});

test('codec probes: queued one at a time, and a failure that may pass is not stored as unknown', async () => {
  const add = db.prepare(`INSERT INTO content (id, workspace_id, filename, mime_type, file_size, filepath, width, height, created_at, updated_at)
                          VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const ids = ['p1', 'p2', 'p3', 'p4'];
  for (const id of ids) {
    add.run(id, WS, id, 'video/mp4', 1, id + '.mp4', 1920, 1080, 1000, 1000);
    fs.writeFileSync(path.join(config.contentDir, id + '.mp4'), 'x');
  }
  let live = 0, peak = 0, fail = true;
  const fake = async (file) => {
    live++; peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 5));
    live--;
    if (fail && /p1\.mp4$/.test(file)) throw new Error('timeout');
    if (/p2\.mp4$/.test(file)) return null;   // ffprobe ran: no video stream
    return 'av1';
  };
  vv._setProbeCodec(fake);
  const row = (id) => db.prepare('SELECT video_codec, video_codec_file FROM content WHERE id = ?').get(id);
  for (const id of ids) vv.learnCodec(db.prepare('SELECT * FROM content WHERE id = ?').get(id));
  await vv._drain();
  assert.equal(peak, 1, 'never more than one probe at a time');
  assert.equal(row('p1').video_codec, null, 'a transient failure leaves the row unread');
  assert.equal(row('p2').video_codec, 'unknown', 'no video stream: unknown, for this file');
  assert.equal(row('p3').video_codec, 'av1');
  assert.equal(vv.learnCodec(db.prepare("SELECT * FROM content WHERE id = 'p1'").get()), null, 'not retried at once');
  vv._resetForTest({});
  vv._setProbeCodec(fake);
  fail = false;
  vv.learnCodec(db.prepare("SELECT * FROM content WHERE id = 'p1'").get());
  await vv._drain();
  assert.equal(row('p1').video_codec, 'av1', 'read on a later try');
  for (const id of ids) db.prepare('DELETE FROM content WHERE id = ?').run(id);
  vv._setProbeCodec(async () => 'vp9');
});

test('a tall video on a screen that plays TV-safe copies is left to those (they are H.264 already)', () => {
  addDevice('tv-on', { caps: TV_CAPS, platform: 'tizen', h264: 1 });
  makeReady(TALL, 7777);
  const it = items('tv-on');
  assert.equal(it[TALL].filepath, 'tall.mp4');
  assert.equal(it[AV1].content_rev, 6666, 'a wide AV1 video still gets its H.264 copy');
});

test('BYTE-IDENTICAL: screens without the setting or the capability get exactly the payload they got before', () => {
  const after = ['plain', 'listed-undeclared', 'declared-none'].map((d) => JSON.stringify(payload(d)));
  assert.deepEqual(after, plainBefore);
  assert.equal(JSON.stringify(payload('tv')), tvBefore, 'nor does a Tizen TV see the h264 kind in video_variants');
});

test('at upload: queued only when a screen of the workspace lacks that codec', () => {
  clearRows();
  const up = (id, codec, ws) => {
    db.prepare(`INSERT INTO content (id, workspace_id, filename, mime_type, file_size, filepath, width, height, video_codec, video_codec_file)
                VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, ws, id, 'video/mp4', 1, id + '.mp4', 1920, 1080, codec, id + '.mp4');
    vv.onContentIngested(db.prepare('SELECT * FROM content WHERE id = ?').get(id));
  };
  up('up-av1', 'av1', WS);
  up('up-h264', 'h264', WS);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?,?,?)').run('ws-none', 'org-h', 'none');
  up('up-other', 'av1', 'ws-none');
  assert.deepEqual(queued(), ['up-av1']);
  assert.equal(vv.workspaceLacksCodec(WS, 'vp9'), true);
  assert.equal(vv.workspaceLacksCodec('ws-none', 'av1'), false);
  clearRows();
});

test('register: the reported list is stored validated; absent or malformed leaves it alone', () => {
  const apply = setupDeviceSocket.__applyCapabilities;
  addDevice('reg');
  const stored = () => db.prepare('SELECT missing_video_codecs AS m, capabilities AS c FROM devices WHERE id = ?').get('reg');
  apply('reg', { capabilities: ['playback.video', 'playback.missing_video_codecs'], missing_video_codecs: ['av1', 'bogus', 'AV1'] });
  assert.equal(stored().m, '["av1"]');
  assert.match(stored().c, /playback\.missing_video_codecs/);
  apply('reg', { capabilities: ['playback.video'] });
  assert.equal(stored().m, '["av1"]', 'absent: unchanged');
  apply('reg', { missing_video_codecs: 'av1' });
  assert.equal(stored().m, '["av1"]', 'malformed: unchanged');
  apply('reg', { device_info: { missing_video_codecs: ['hevc'] } });
  assert.equal(stored().m, '["hevc"]', 'accepted inside device_info too');
  apply('reg', { missing_video_codecs: [] });
  assert.equal(stored().m, '[]', 'an empty list is stored');
});

// ------------------------------------------------------------------ file route, dialog, ffmpeg

test('file route half: the copy only for the copy revision of the current bytes', () => {
  const c = db.prepare('SELECT * FROM content WHERE id = ?').get(AV1);
  const file = makeReady(AV1, 8888);
  assert.equal(vv.h264FileForRev(c, '8888'), file);
  assert.equal(vv.h264FileForRev(c, 8888), file);
  assert.equal(vv.h264FileForRev(c, '1000'), null, 'the original revision: the original');
  for (const bad of [undefined, null, '', 'abc', '-1', '0', '8888.5', '1e99', ['8888'], { rev: 8888 }]) assert.equal(vv.h264FileForRev(c, bad), null, String(bad));
  db.prepare('UPDATE content SET filepath = ? WHERE id = ?').run('replaced.mp4', AV1);
  assert.equal(vv.h264FileForRev(db.prepare('SELECT * FROM content WHERE id = ?').get(AV1), '8888'), null, 'a copy of old bytes is never served');
  db.prepare('UPDATE content SET filepath = ? WHERE id = ?').run('av1.mp4', AV1);
});

test('the routes: /file serves the copy under the original gate; /variant/h264 is allow-listed', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const route = src.slice(src.indexOf("app.get('/api/content/:id/file'"), src.indexOf("app.get('/api/content/:id/sssp3-fit/"));
  const gate = route.indexOf('contentServable(db, content, req)');
  const copy = route.indexOf('h264FileForRev(content, req.query.rev)');
  assert.ok(gate > 0 && copy > gate, 'the copy is decided after the same gate as the original');
  assert.ok(vv.KINDS.includes('h264'));
  assert.ok(vv.FILE_RE.test('stv_c-av1_h264_0a1b2c3d.mp4'));
  assert.ok(!vv.FILE_RE.test('stv_c-av1_h264_0a1b2c3d.webm'));
});

test('dialog: the H.264 copy is its own line, never counted in the Samsung status', () => {
  const d = vv.describe(db.prepare('SELECT * FROM content WHERE id = ?').get(AV1));
  assert.equal(d.codec, 'av1');
  assert.equal(d.h264.status, 'ready');
  assert.deepEqual(d.copies, []);
});

test('ffmpeg: the h264 copy is H.264 + AAC, upright, fit inside 1920x1080 only when larger', () => {
  const a = vv.ffmpegArgs({ src: 'in.webm', out: 'out.mp4', kind: 'h264' });
  const at = (k) => a[a.indexOf(k) + 1];
  assert.equal(at('-c:v'), 'libx264');
  assert.equal(at('-c:a'), 'aac');
  assert.match(at('-vf'), /^scale=w='min\(1920,iw\)':h='min\(1080,ih\)':force_original_aspect_ratio=decrease/);
  assert.doesNotMatch(at('-vf'), /transpose/);
  assert.deepEqual(a, vv.ffmpegArgs({ src: 'in.webm', out: 'out.mp4', kind: 'fit' }), 'the same settings as the fit copy');
});

// ------------------------------------------------------------------ real ffmpeg

const { execFileSync } = require('node:child_process');
let hasVp9 = false;
try { hasVp9 = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { stdio: 'pipe' }).toString().includes('libvpx-vp9'); } catch (_) { hasVp9 = false; }

test('real ffmpeg: the upload reads the codec, and the h264 copy of a VP9 clip is H.264', { skip: !hasVp9 && 'no ffmpeg with libvpx-vp9' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-vvh-ff-'));
  const src = path.join(dir, 'in.webm');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10', '-t', '1',
    '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', src]);
  const meta = await require('../lib/content-ingest').deriveMediaMetadata(src, 'in.webm', 'video/webm');
  assert.equal(meta.videoCodec, 'vp9');
  const out = path.join(dir, 'out.mp4');
  const r = await vv.encodeWithFfmpeg({ src, out, kind: 'h264', durationSec: 1 });
  assert.equal(r.width, 320, 'smaller than 1920x1080: never enlarged');
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-select_streams', 'v:0', out]).toString());
  assert.equal(probe.streams[0].codec_name, 'h264');
  fs.rmSync(dir, { recursive: true, force: true });
});
