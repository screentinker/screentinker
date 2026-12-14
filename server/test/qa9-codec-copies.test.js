'use strict';

/*
 * QA pass 9 fresh9-1 and the MPEG-2 friction item, without a browser (the browser half is
 * qa9-fresh-video-codec-e2e.test.js):
 *   - ProRes, DNxHD, CineForm and MPEG-1/2 get an H.264 copy for EVERY screen (no screen plays them),
 *     queued at upload, swapped into every screen's payload once ready; nobody has to report them;
 *   - an MPEG program stream (.mpg) is accepted and lands on .mpg; a video format that is still
 *     refused says which video formats are accepted and to convert to H.264 MP4;
 *   - playback_error is an accepted device event;
 *   - the library's "Converted for screens" list matches the server's.
 */

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa9cc-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
delete process.env.VIDEO_VARIANTS_ENABLED;

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const vv = require('../lib/video-variants');
const sniff = require('../lib/upload-sniff');
const { isAllowedEventType } = require('../lib/incident-classify');

const WS = 'ws-qa9cc';
vv._resetForTest({});
db.prepare("INSERT INTO users (id, email) VALUES ('u-qa9cc', 'qa9cc@example.test')").run();
db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('org-qa9cc', 'Northfield', 'u-qa9cc')").run();
db.prepare("INSERT OR IGNORE INTO workspaces (id, organization_id, name) VALUES (?, 'org-qa9cc', 'Comms')").run(WS);
function content(id, codec, ext = '.mov', mime = 'video/quicktime') {
  db.prepare(`INSERT INTO content (id, workspace_id, filename, mime_type, file_size, filepath, width, height, video_codec, video_codec_file, duration_sec)
              VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, WS, id + ext, mime, 1, id + ext, 1920, 1080, codec, codec ? id + ext : null, 3);
  return db.prepare('SELECT * FROM content WHERE id = ?').get(id);
}
const h264Row = (id) => db.prepare("SELECT status FROM content_video_variants WHERE content_id = ? AND kind = 'h264'").get(id);

test('the codecs no screen plays: a copy for everyone, never part of a player report', () => {
  assert.deepEqual([...vv.ALWAYS_H264_CODECS].sort(), ['cfhd', 'dnxhd', 'mpeg1video', 'mpeg2video', 'prores']);
  const pro = content('pro1', 'prores');
  const hevc = content('hevc1', 'hevc', '.mp4', 'video/mp4');
  assert.equal(vv.isH264Candidate(pro), true);
  assert.equal(vv.needsCopyEverywhere(pro), true);
  assert.equal(vv.needsCopyEverywhere(hevc), false, 'HEVC: only for screens that lack it');
  // A player cannot report these (nobody has to): the stored list stays the fixed three.
  assert.deepEqual(vv.parseMissingCodecs(['prores', 'hevc']), ['hevc']);
  // A workspace "lacks" them with no screen at all.
  assert.equal(vv.workspaceLacksCodec(WS, 'prores'), true);
  assert.equal(vv.workspaceLacksCodec(WS, 'hevc'), false, 'no screen here lacks HEVC');
});

test('at upload a ProRes or MPEG-2 video is queued for its H.264 copy; the details dialog says why', () => {
  const pro = content('pro2', 'prores');
  const mpg = content('mpg2', 'mpeg2video', '.mpg', 'video/mpeg');
  const hevc = content('hevc2', 'hevc', '.mp4', 'video/mp4');
  for (const c of [pro, mpg, hevc]) vv.onContentIngested(c);
  assert.equal(h264Row('pro2').status, 'queued');
  assert.equal(h264Row('mpg2').status, 'queued');
  assert.equal(h264Row('hevc2'), undefined, 'HEVC waits for a screen that lacks it');
  const d = vv.describe(pro);
  assert.equal(d.everywhere, true);
  assert.equal(d.codec, 'prores');
  assert.equal(vv.describe(hevc).everywhere, false);
});

test('every screen, whatever it declares, plays the ready copy; an H.264 or unread clip is untouched', () => {
  const pro = content('pro3', 'prores');
  const file = `stv_pro3_h264_${crypto.randomBytes(4).toString('hex')}.mp4`;
  db.prepare(`INSERT INTO content_video_variants (content_id, kind, workspace_id, source_file, status, filepath, file_size, created_at, updated_at)
              VALUES ('pro3', 'h264', ?, 'pro3.mov', 'ready', ?, 42, 1, 7777)`).run(WS, file);
  content('h2643', 'h264', '.mp4', 'video/mp4');
  content('unread3', null, '.mp4', 'video/mp4');
  const plain = { id: 'd-plain', platform: 'Android 12', client_type: 'apk', capabilities: null, h264_copies: 0, missing_video_codecs: null, workspace_id: WS };
  const web = { id: 'd-web', platform: 'web', capabilities: JSON.stringify(['playback.video']), h264_copies: 0, missing_video_codecs: '[]', workspace_id: WS };
  for (const dev of [plain, web]) {
    const items = [
      { content_id: 'pro3', mime_type: 'video/quicktime', filepath: 'pro3.mov', content_rev: 1 },
      { content_id: 'h2643', mime_type: 'video/mp4', filepath: 'h2643.mp4', content_rev: 1 },
      { content_id: 'unread3', mime_type: 'video/mp4', filepath: 'unread3.mp4', content_rev: 1 },
    ];
    vv.stampH264(items, dev, { lazy: false });
    assert.equal(items[0].filepath, file, `${dev.id}: the ProRes item names the copy`);
    assert.equal(items[0].content_rev, 7777);
    assert.equal(items[0].mime_type, 'video/mp4');
    assert.deepEqual(items[1], { content_id: 'h2643', mime_type: 'video/mp4', filepath: 'h2643.mp4', content_rev: 1 });
    assert.deepEqual(items[2], { content_id: 'unread3', mime_type: 'video/mp4', filepath: 'unread3.mp4', content_rev: 1 });
  }
  assert.equal(vv.h264FileForRev(pro, '7777'), file, 'the file route serves the copy for its revision');
});

test('upload: an MPEG program stream is a video on .mpg; a refused video format says what to do', () => {
  const ps = Buffer.concat([Buffer.from([0x00, 0x00, 0x01, 0xba, 0x44, 0x00]), Buffer.alloc(64)]);
  assert.equal(sniff.sniffMime(ps), 'video/mpeg');
  assert.equal(sniff.MIME_TO_EXT['video/mpeg'], '.mpg');
  assert.ok(sniff.INLINE_SAFE_EXTS.has('.mpg'));
  const wmv = sniff.unsupportedMessage('lecture.wmv', 'video/x-ms-wmv');
  assert.match(wmv, /Unsupported video format \(lecture\.wmv\)/);
  assert.match(wmv, /MP4, WebM, MOV, MKV, AVI or MPEG/);
  assert.match(wmv, /H\.264 MP4/);
  assert.match(sniff.unsupportedMessage('notes.docx', 'application/octet-stream'), /^Unsupported file type \(notes\.docx\)\. Only image, video and audio files are accepted\.$/);
  for (const m of [wmv, sniff.unsupportedMessage('x.bin')]) assert.ok(!/\u2014/.test(m), 'no em dash');
  // finalizeUpload refuses with the same message (resumable uploads, agency uploads).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-qa9cc-up-'));
  const f = path.join(dir, 'abc.part');
  fs.writeFileSync(f, Buffer.from('FLV\x01\x05\x00\x00\x00\x09' + 'x'.repeat(64), 'latin1'));
  assert.throws(() => sniff.finalizeUpload({ path: f, originalname: 'promo.flv', mimetype: 'video/x-flv' }, dir), /Unsupported video format \(promo\.flv\)/);
  const g = path.join(dir, 'def.part');
  fs.writeFileSync(g, ps);
  const out = sniff.finalizeUpload({ path: g, originalname: 'av-team.mpg', mimetype: 'video/mpeg' }, dir);
  assert.equal(out.mime, 'video/mpeg');
  assert.match(out.filepath, /\.mpg$/);
});

test('playback_error is a device event the screen page lists', () => {
  assert.equal(isAllowedEventType('playback_error'), true);
});

test('the library\'s "Converted for screens" codecs are the server\'s, and only for the file the codec was read from', () => {
  const ROOT = path.join(__dirname, '..', '..', 'frontend', 'js');
  const src = fs.readFileSync(path.join(ROOT, 'components/library/content-meta.js'), 'utf8')
    .replace(/^import .*?;\r?\n/gm, '')
    .replace(/^export (const|function|async function|let) /gm, '$1 ');
  const box = { module: {}, console, t: (k, v) => `${k}:${JSON.stringify(v || {})}`, tn: () => '' };
  vm.runInNewContext(`${src}\nmodule.exports = { CONVERTED_CODECS, convertedCodec, convertedCodecHint };`, box);
  const m = box.module.exports;
  assert.deepEqual(Object.keys(m.CONVERTED_CODECS).sort(), [...vv.ALWAYS_H264_CODECS].sort());
  assert.equal(m.convertedCodec({ video_codec: 'prores', filepath: 'a.mov', video_codec_file: 'a.mov' }), 'ProRes');
  assert.equal(m.convertedCodec({ video_codec: 'prores', filepath: 'b.mov', video_codec_file: 'a.mov' }), null, 'read from an older file');
  assert.equal(m.convertedCodec({ video_codec: 'h264', filepath: 'a.mp4', video_codec_file: 'a.mp4' }), null);
  assert.equal(m.convertedCodecHint({ video_codec: 'mpeg2video', filepath: 'a.mpg', video_codec_file: 'a.mpg' }), 'library.codec.hint:{"codec":"MPEG-2"}');
  const en = fs.readFileSync(path.join(ROOT, 'i18n/en.js'), 'utf8');
  for (const k of ['library.codec.badge', 'library.codec.hint', 'device.event.playback_error', 'device.event.no_picture']) assert.ok(en.includes(`'${k}'`), k);
});
