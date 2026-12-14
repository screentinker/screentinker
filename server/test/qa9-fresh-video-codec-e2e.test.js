'use strict';

/*
 * QA pass 9 fresh9-1, the web player and the server END TO END in headless Chrome (skips cleanly
 * without Chrome, puppeteer-core or an ffmpeg with libx264, libx265 and prores_ks).
 *
 * A video whose picture the browser cannot decode (ProRes everywhere, HEVC in a Chrome without an
 * HEVC decoder) played as an empty screen with its sound, readyState 4 and videoWidth 0, with no
 * MediaError and nothing in the library, on the screen page or in the player's log. Now:
 *   - the player skips it as a decode failure, logs it and reports a playback_error device event;
 *   - the player reports which of AV1/VP9/HEVC it cannot decode, so the server plays an HEVC clip
 *     to it from an H.264 copy, with a picture;
 *   - a ProRes upload gets the H.264 copy for every screen and plays with a picture.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { SKIP: SKIP_BROWSER, waitFor, startServer, launch, playerPage, player } = require('./helpers/web-player-e2e');

let encoders = '';
try { encoders = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { stdio: 'pipe' }).toString(); } catch (_) { encoders = ''; }
const SKIP = SKIP_BROWSER || ((!/libx264/.test(encoders) || !/libx265/.test(encoders) || !/prores_ks/.test(encoders)) && 'no ffmpeg with libx264, libx265 and prores_ks');

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'st-qa9-codec-'));
function clip(name, colour, vargs, seconds = 3) {
  const f = path.join(WORK, name);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=${colour}:size=320x240:rate=25`, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', String(seconds), ...vargs, '-c:a', 'aac', '-shortest', f], { stdio: 'pipe' });
  return f;
}
const H264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'];
const HEVC = ['-c:v', 'libx265', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', '-x265-params', 'log-level=error'];
const PRORES = ['-c:v', 'prores_ks', '-profile:v', '0'];

function db(srv) {
  const Database = require('better-sqlite3');
  return new Database(path.join(srv.dataDir, 'db', 'remote_display.db'), { readonly: true });
}
function q(srv, sql, ...args) { const d = db(srv); try { return d.prepare(sql).all(...args); } finally { d.close(); } }

async function playlistOn(srv, deviceId, items) {
  const pl = await srv.api('POST', '/playlists', { name: 'Promo ' + Date.now() });
  for (const it of items) await srv.api('POST', `/playlists/${pl.id}/items`, it);
  await srv.api('POST', `/playlists/${pl.id}/publish`);
  await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: deviceId });
  return pl;
}
// What the screen's <video> elements are doing right now.
const videos = (page) => player(page, `Array.from(document.querySelectorAll('video')).map((v) => ({ src: v.currentSrc || v.src, w: v.videoWidth, rs: v.readyState, paused: v.paused, t: v.currentTime }))`);

after(() => { try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* */ } });

describe('QA pass 9 fresh9-1: a clip the screen cannot decode', { skip: SKIP }, () => {
  let srv, browser;
  before(async () => {
    // Copies off: this part is about what the player does with a clip it cannot decode.
    srv = await startServer('qa9-codec-off', { VIDEO_VARIANTS_ENABLED: 'false' });
    browser = await launch(['--autoplay-policy=no-user-gesture-required']);
  });
  after(async () => {
    try { if (browser) await browser.close(); } catch { /* */ }
    if (srv) srv.stop();
  });

  test('ProRes plays no picture in Chrome: skipped, logged and reported; the H.264 clip plays on; the player reports HEVC missing', async () => {
    const red = await srv.upload(clip('promo_red.mp4', 'red', H264, 2), 'video/mp4');
    const pro = await srv.upload(clip('prores_clip.mov', 'green', PRORES, 3), 'video/quicktime');
    assert.equal(pro.video_codec, 'prores', 'the upload read the codec');
    const d = await srv.webPlayerDisplay('Promo screen');
    await playlistOn(srv, d.id, [{ content_id: red.id, duration_sec: 2 }, { content_id: pro.id, duration_sec: 3 }]);
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      const skipped = await waitFor(() => page.logs.find((l) => l.includes('[media] video has no picture') && l.includes(pro.filepath)), 45000, 200);
      assert.ok(skipped, 'the player logged the clip as having no picture: ' + page.logs.filter((l) => /media|Playing/.test(l)).join(' | '));
      // Nothing keeps playing sound over an empty screen.
      const vs = await videos(page);
      assert.ok(!vs.some((v) => v.src.includes(pro.filepath) && !v.paused), 'the ProRes element is paused: ' + JSON.stringify(vs));
      // Reported to the server, where the screen page lists it under Recent incidents.
      const ev = await waitFor(() => q(srv, "SELECT type, reason, detail FROM device_events WHERE device_id = ? AND type = 'playback_error'", d.id)[0], 10000);
      assert.deepEqual(ev, { type: 'playback_error', reason: 'no_picture', detail: pro.filename });
      const detail = await srv.api('GET', `/devices/${d.id}`);
      assert.ok((detail.deviceEvents || []).some((e) => e.type === 'playback_error' && e.reason === 'no_picture'), 'GET /devices/:id carries the event for Recent incidents');
      // The playlist goes on: the H.264 clip plays again, with a picture.
      const back = await waitFor(async () => (await videos(page) || []).find((v) => v.w > 0 && !v.paused), 20000, 200);
      assert.ok(back, 'the H.264 clip plays after the skip: ' + JSON.stringify(await videos(page)) + ' ' + page.logs.filter((l) => /media|Playing|video/.test(l)).slice(-15).join(' | '));
      // The second pass skips it again, without a second report inside 10 minutes.
      await waitFor(() => page.logs.filter((l) => l.includes('[media] video has no picture')).length >= 2, 20000, 200);
      assert.equal(q(srv, "SELECT COUNT(*) AS n FROM device_events WHERE device_id = ? AND type = 'playback_error'", d.id)[0].n, 1, 'one report per clip per 10 minutes');
      // This Chrome has no HEVC decoder: the player says so, which is what makes the server copy HEVC for it.
      const row = q(srv, 'SELECT capabilities, missing_video_codecs FROM devices WHERE id = ?', d.id)[0];
      const hevc = await page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"'));
      if (!hevc) {
        assert.ok(JSON.parse(row.missing_video_codecs).includes('hevc'), 'missing_video_codecs names hevc: ' + row.missing_video_codecs);
        assert.ok(JSON.parse(row.capabilities).includes('playback.missing_video_codecs'), 'and the capability is declared');
      }
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally { await ctx.close(); }
  });
});

describe('QA pass 9 fresh9-1: the server copies what the screen cannot decode', { skip: SKIP }, () => {
  let srv, browser;
  before(async () => {
    srv = await startServer('qa9-codec-on', { VIDEO_VARIANTS_ENABLED: 'true', VIDEO_VARIANTS_MAX_CPU: '100' });
    browser = await launch(['--autoplay-policy=no-user-gesture-required']);
  });
  after(async () => {
    try { if (browser) await browser.close(); } catch { /* */ }
    if (srv) srv.stop();
  });

  test('a ProRes upload is copied for every screen, and an HEVC clip for the web player that lacks HEVC: both play with a picture', async () => {
    const pro = await srv.upload(clip('prores_clip.mov', 'green', PRORES, 3), 'video/quicktime');
    const hevc = await srv.upload(clip('hevc_clip.mp4', 'blue', HEVC, 3), 'video/mp4');
    assert.equal(hevc.video_codec, 'hevc');
    // ProRes: queued at upload, whatever the screens are (no screen plays it).
    const st = await srv.api('GET', `/content/${pro.id}/tv-copies`);
    assert.equal(st.everywhere, true, 'the details dialog says no screen plays it as it is');
    assert.ok(st.h264, 'a copy is queued at upload: ' + JSON.stringify(st));
    const d = await srv.webPlayerDisplay('Lecture hall');
    await playlistOn(srv, d.id, [{ content_id: pro.id, duration_sec: 3 }, { content_id: hevc.id, duration_sec: 3 }]);
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      const canHevc = await page.evaluate(() => !!document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"'));
      const ready = await waitFor(() => {
        const rows = q(srv, "SELECT content_id, status FROM content_video_variants WHERE kind = 'h264'");
        const ok = (id) => rows.some((r) => r.content_id === id && r.status === 'ready');
        return ok(pro.id) && (canHevc || ok(hevc.id));
      }, 240000, 500);
      assert.ok(ready, 'the H.264 copies were made: ' + JSON.stringify(q(srv, 'SELECT content_id, kind, status, error FROM content_video_variants')));
      // Both clips now play with a picture, from the copies (stv_<id>_h264_*.mp4).
      const seen = new Set();
      const now = () => player(page, `(() => { const it = playlist[currentIndex]; const v = currentVideoEl; return { id: it && it.content_id, fp: it && it.filepath, w: v ? v.videoWidth : 0, t: v ? v.currentTime : 0 }; })()`);
      const both = await waitFor(async () => {
        const n = await now();
        if (n && n.w > 0 && n.t > 0.3 && /_h264_/.test(String(n.fp))) seen.add(n.id === pro.id ? 'pro' : n.id === hevc.id ? 'hevc' : 'other');
        return seen.has('pro') && (canHevc || seen.has('hevc'));
      }, 60000, 150);
      assert.ok(both, 'the copies play with a picture: ' + [...seen].join(',') + ' ' + JSON.stringify(await now()));
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally { await ctx.close(); }
  });
});
