'use strict';

/*
 * #1240, the pause before a video to video transition on Standard, END TO END in headless Chrome.
 *
 * On "Preload the next item: Standard" the next clip used to load only when the clip on screen
 * ended, so its last frame stood still for that load before the Crossfade began. Measured on a
 * desktop with 5 MB 1080p clips: about 0.2 s full screen and 0.2 to 0.28 s in a zone; a TV stick
 * takes longer. The clip a transition goes into now loads in the last seconds of the one before
 * (armNearEndVideoWarm, armZoneNearEndWarm), where the browser reports at least 4 GB.
 *
 * Two clips of different shapes (4:3 red, 9:16 blue, each with a moving white bar), fit "contain",
 * on a screen with a non-black background colour, full screen and in a layout zone. Judged per
 * change, inside the page and on the frames the screen showed (a CDP screencast):
 *   - the clip coming in had loaded before the one going out ended (structural, no timing),
 *   - the transition began soon after the end (a loose bound, judged on the best change),
 *   - no frame of the change is black, and the letterbox keeps the background colour.
 * Where Chrome reports less than 4 GB the clip must NOT be loaded ahead, and only the frames are
 * judged. Skips cleanly without Chrome, puppeteer-core, ffmpeg or pngjs.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { SKIP, sleep, waitFor, startServer, launch, playerPage, WEBGL_ARGS, webglAvailable } = require('./helpers/web-player-e2e');

const FFMPEG = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
let PNG = null;
try { PNG = require('pngjs').PNG; } catch { /* skip below */ }
const SKIP_ALL = SKIP || (!FFMPEG && 'ffmpeg not installed') || (!PNG && 'pngjs not installed');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-1240-ahead-'));
const BG = [32, 64, 128];   // #204080
const W = 1280, H = 720;

function clip(name, colour, w, h) {
  const out = path.join(TMP, name + '.webm');
  const bar = Math.round(w / 16);
  const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=${colour}:s=${w}x${h}:r=30:d=4`,
    '-f', 'lavfi', '-i', `color=c=white:s=${bar}x${h}:r=30:d=4`,
    '-filter_complex', `[0][1]overlay=x='mod(t*${Math.round(w / 3)}\\,${w - bar})':y=0`,
    '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-pix_fmt', 'yuv420p', out]);
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + String(r.stderr));
  return out;
}

// In the page, before the player: each outgoing clip's end, whether the clip coming in had loaded by
// then, and per animation frame what is shown (the wipe canvas, or a zone layer's opacity).
function instrument() {
  const all = new Set();
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { if (this.tagName === 'VIDEO') all.add(this); return play.apply(this, arguments); };
  const videos = () => { document.querySelectorAll('video').forEach((v) => all.add(v)); return [...all].filter((v) => v.getAttribute('src')); };
  window.__m = { ends: [], s: [] };
  document.addEventListener('ended', (e) => {
    const out = e.target;
    if (!out || out.tagName !== 'VIDEO') return;
    const ready = videos().some((v) => v !== out && v.videoWidth && v.videoWidth !== out.videoWidth && v.readyState >= 2);
    window.__m.ends.push({ t: performance.now(), epoch: Date.now() / 1000, w: out.videoWidth, inReady: ready });
  }, true);
  const tick = () => {
    const tx = document.getElementById('txCanvas');
    const txOn = !!(tx && tx.style.display === 'block');
    const c = document.getElementById('playerContainer');
    const vids = videos().map((v) => {
      const layer = v.closest && v.closest('.zone-layer');
      const op = layer ? Number(getComputedStyle(layer).opacity) : 1;
      return { w: v.videoWidth, ct: v.currentTime, vis: !!(c && c.contains(v)) && v.style.width !== '1px' && op > 0.02 };
    });
    window.__m.s.push({ t: performance.now(), txOn, vids });
    if (window.__m.s.length > 4000) window.__m.s.shift();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function cls([r, g, b]) {
  if (r < 24 && g < 24 && b < 24) return 'black';
  if (Math.abs(r - BG[0]) < 24 && Math.abs(g - BG[1]) < 24 && Math.abs(b - BG[2]) < 24) return 'bg';
  return 'other';
}

let srv, browser, red, blue, fade;
before(async () => {
  if (SKIP_ALL) return;
  // Encoded before the server starts: ffmpeg blocks this process, and an upload after a long encode reused a
  // connection the server had already closed for being idle (write EPIPE, Node 22.14.0 on a busy machine).
  const redFile = clip('red', 'red', 640, 480);
  const blueFile = clip('blue', 'blue', 360, 640);
  srv = await startServer('vid-ahead');
  browser = await launch(['--autoplay-policy=no-user-gesture-required', ...WEBGL_ARGS]);
  assert.ok(await webglAvailable(browser), 'this Chrome has no WebGL, so no full-screen transition can run (environment, not the player)');
  red = await srv.upload(redFile, 'video/webm');
  blue = await srv.upload(blueFile, 'video/webm');
  fade = await srv.api('POST', '/widgets', {
    widget_type: 'transition', name: 'Crossfade',
    config: { shaders: ['Crossfade'], durationMs: 1000, scope: 'all' },
  });
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
});

/*
 * One screen on Standard, red and blue behind a Crossfade, full screen or in the left 60% zone.
 * `box`: where the picture is; `letterbox`: a point that is letterbox for both clips.
 */
async function record({ zone }) {
  const d = await srv.webPlayerDisplay('Ahead ' + Math.random().toString(36).slice(2, 6));
  const pl = await srv.api('POST', '/playlists', { name: 'Clips' });
  let zid = null, L = null;
  if (zone) {
    L = await srv.api('POST', '/layouts', { name: 'Left and right', zones: [
      { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 60, height_percent: 100 },
      { name: 'Side', x_percent: 60, y_percent: 0, width_percent: 40, height_percent: 100 },
    ] });
    zid = L.zones.find((z) => z.name === 'Main').id;
  }
  const inZone = zid ? { zone_id: zid } : {};
  await srv.api('POST', `/playlists/${pl.id}/items`, { widget_id: fade.id, ...inZone });
  for (const c of [red, blue]) await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: c.id, fit_mode: 'contain', ...inZone });
  await srv.api('POST', `/playlists/${pl.id}/publish`);
  await srv.api('PUT', `/devices/${d.id}`, { background_color: '#204080', ...(L ? { layout_id: L.id } : {}) });
  await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });
  const ctx = await browser.createBrowserContext();
  try {
    const page = await playerPage(ctx);
    await page.setViewport({ width: W, height: H });
    await page.evaluateOnNewDocument(instrument);
    await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
    assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('#playerContainer video')).catch(() => false), 30000), 'a clip is playing');
    await sleep(9000);   // past the pairing reload and one loop
    await page.evaluate(() => { window.__m.ends = []; window.__m.s = []; });
    const cdp = await page.createCDPSession();
    const frames = [];
    cdp.on('Page.screencastFrame', (f) => {
      frames.push({ t: f.metadata.timestamp, data: f.data });
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 640, maxHeight: 360, everyNthFrame: 1 });
    await sleep(14000);   // at least three changes of 4 s clips
    await cdp.send('Page.stopScreencast');
    const m = await page.evaluate(() => window.__m);
    const memory = await page.evaluate(() => Number(navigator.deviceMemory) || 0);

    // Per change: time from the end to the first frame showing the clip coming in, moving.
    const changes = m.ends.map((e) => {
      let prev = null, shownMs = null;
      for (const s of m.s) {
        if (s.t < e.t) continue;
        const inc = s.vids.find((v) => v.w && v.w !== e.w && v.ct > 0);
        if (inc && (inc.vis || s.txOn) && prev && inc.ct > prev.ct) { shownMs = Math.round(s.t - e.t); break; }
        if (inc) prev = inc;
      }
      return { epoch: e.epoch, inReady: e.inReady, shownMs };
    });

    // The frames of each change: from just before the end to the end of the crossfade.
    const box = zone ? { x0: 0, x1: Math.round(W * 0.6) } : { x0: 0, x1: W };
    const lb = zone ? [20, 20] : [40, 40];
    const frameRows = [];
    for (const f of frames) {
      if (!changes.some((c) => f.t >= c.epoch - 0.1 && f.t <= c.epoch + 1.6)) continue;
      const png = PNG.sync.read(Buffer.from(f.data, 'base64'));
      const s = png.width / W;
      const px = (x, y) => { const i = (Math.round(y * s) * png.width + Math.round(x * s)) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2]]; };
      let n = 0, k = 0;
      for (let y = 4; y < H; y += 12) for (let x = box.x0 + 4; x < box.x1; x += 12) { n++; if (cls(px(x, y)) === 'black') k++; }
      frameRows.push({ black: k / n, letterbox: cls(px(lb[0], lb[1])) });
    }
    return { changes, frameRows, memory, page };
  } finally { await ctx.close(); }
}

function judge(t, { changes, frameRows, memory, page }) {
  t.diagnostic(`deviceMemory ${memory}; changes ${JSON.stringify(changes.map((c) => ({ ready: c.inReady, ms: c.shownMs })))}; ${frameRows.length} frames in the changes`);
  assert.ok(changes.length >= 2, `at least two changes recorded (${changes.length})`);
  if (memory >= 4) {
    assert.ok(changes.every((c) => c.inReady), 'every clip coming in had loaded before the clip going out ended');
    const measured = changes.map((c) => c.shownMs).filter((x) => x !== null).sort((a, b) => a - b);
    assert.ok(measured.length, 'the clip coming in was seen moving');
    // Loaded ahead, the change starts within a few frames (under 0.1 s unloaded). A loaded machine
    // may add to that; the best of the changes stays well under a cold load plus a wipe.
    assert.ok(measured[0] < 400, `the transition starts soon after the end (best ${measured[0]} ms)`);
  } else {
    assert.ok(changes.every((c) => !c.inReady), 'under 4 GB the next clip still loads at the change, as before');
  }
  assert.ok(frameRows.length > 5, `frames of the changes were captured (${frameRows.length})`);
  const worst = Math.max(...frameRows.map((r) => r.black));
  assert.ok(worst < 0.05, `no black frame during a change (worst ${Math.round(worst * 100)}% black)`);
  const lbs = [...new Set(frameRows.map((r) => r.letterbox))];
  assert.deepEqual(lbs, ['bg'], `the letterbox keeps the background colour (${lbs})`);
  assert.deepEqual(page.errors, [], 'the player never threw');
}

describe('web player: the clip a transition goes into is loaded ahead on Standard (#1240)', { skip: SKIP_ALL }, () => {
  test('full screen, Crossfade, two clips of different shapes', async (t) => {
    judge(t, await record({ zone: false }));
  });
  test('in a layout zone, Crossfade, two clips of different shapes', async (t) => {
    judge(t, await record({ zone: true }));
  });
});
