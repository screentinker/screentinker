'use strict';

/*
 * #1240: video to video changes on the web player, END TO END in headless Chrome, measured on the
 * frames the screen actually showed (a CDP screencast), not on the player's state.
 *
 *   1. With a Transition, the clip coming in stood still on its first frame for the whole wipe and
 *      only then started ("the player pauses, runs the transition, then starts the next video").
 *      It now plays through the wipe (runGlWipe `live`).
 *   2. The wipe canvas is opaque, so a letterbox (a clip that does not match the screen, fit
 *      "contain") came out black for the length of the wipe, while the screen's background colour
 *      shows there before and after it. It is now that colour throughout.
 *   3. "Preload the next item: Images and videos" warmed the next clip and then revoked its own
 *      blob: URL (a second load() fired 'emptied'), so every cached clip warmed this way failed and
 *      was skipped. And the warmed element was taken out of the page at the change, which pauses a
 *      media element. The next clip now plays, at once.
 *
 * Two 4:3 clips (a red and a blue field, each with a white bar moving left to right) on a 16:9
 * screen with a non-black background colour. Skips cleanly without Chrome, puppeteer-core or ffmpeg.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { SKIP, sleep, waitFor, startServer, launch, playerPage } = require('./helpers/web-player-e2e');

const FFMPEG = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
let PNG = null;
try { PNG = require('pngjs').PNG; } catch { /* skip below */ }
const SKIP_ALL = SKIP || (!FFMPEG && 'ffmpeg not installed') || (!PNG && 'pngjs not installed');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-1240-'));
const BG = [32, 64, 128];            // #204080
const W = 1280, H = 720;              // the screen; a 4:3 clip fitted "contain" spans x 160..1120

function clip(name, colour) {
  const out = path.join(TMP, name + '.webm');
  const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=${colour}:s=640x480:r=30:d=3`,
    '-f', 'lavfi', '-i', 'color=c=white:s=40x480:r=30:d=3',
    '-filter_complex', "[0][1]overlay=x='mod(t*200\\,600)':y=0",
    '-c:v', 'libvpx', '-b:v', '1M', '-pix_fmt', 'yuv420p', out]);
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + String(r.stderr));
  return out;
}

function classify([r, g, b]) {
  if (r > 200 && g > 200 && b > 200) return 'white';
  if (r > 150 && g < 80 && b < 80) return 'red';
  if (b > 150 && r < 80 && g < 80) return 'blue';
  if (r < 20 && g < 20 && b < 20) return 'black';
  if (Math.abs(r - BG[0]) < 20 && Math.abs(g - BG[1]) < 20 && Math.abs(b - BG[2]) < 20) return 'bg';
  return 'other';
}

/** Per screencast frame: the dominant colour of the clip, where its bright bars are, the letterbox colour. */
function analyse(frames) {
  return frames.map((f) => {
    const png = PNG.sync.read(Buffer.from(f.data, 'base64'));
    const s = png.width / W;
    const px = (x, y) => { const i = (Math.round(y * s) * png.width + Math.round(x * s)) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2]]; };
    const counts = {}; const runs = []; let start = -1;
    for (let x = 162; x < 1118; x += 2) {
      const p = px(x, 540);
      const c = classify(p);
      counts[c] = (counts[c] || 0) + 1;
      const bright = p[1] > 90;
      if (bright && start < 0) start = x;
      if ((!bright || x + 2 >= 1118) && start >= 0) { runs.push(Math.round((start + x) / 2)); start = -1; }
    }
    const colour = Object.keys(counts).filter((k) => k !== 'white').sort((a, b) => counts[b] - counts[a])[0];
    return { t: f.t, colour, runs, letterbox: classify(px(40, 360)) };
  });
}

// First red -> blue change: the last frame the red clip moved, the first frame the blue clip's bar is
// moving (inside the wipe too), and every letterbox / centre colour in between.
function change(rows) {
  const moved = (a, b) => a && b && b.runs.some((r) => !a.runs.some((q) => Math.abs(q - r) <= 4));
  let lastRed = -1;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].colour === 'red' && rows[i - 1].colour === 'red' && moved(rows[i - 1], rows[i])) lastRed = i;
    else if (lastRed >= 0 && rows[i].colour !== 'red') break;
  }
  if (lastRed < 0) return null;
  let firstIn = -1;
  for (let k = lastRed + 1; k + 4 < rows.length; k++) {
    if (rows[k].colour !== 'red' && moved(rows[k], rows[k + 2]) && moved(rows[k + 2], rows[k + 4])) { firstIn = k; break; }
  }
  const between = rows.slice(lastRed + 1, firstIn < 0 ? rows.length : firstIn);
  return {
    stillMs: firstIn < 0 ? null : Math.round((rows[firstIn].t - rows[lastRed].t) * 1000),
    letterbox: [...new Set(between.map((r) => r.letterbox))],
    centre: [...new Set(between.map((r) => r.colour))],
    blueSeen: rows.slice(lastRed).some((r) => r.colour === 'blue'),
  };
}

let srv, browser, red, blue, fade;
before(async () => {
  if (SKIP_ALL) return;
  srv = await startServer('vid-tx');
  browser = await launch(['--autoplay-policy=no-user-gesture-required']);
  red = await srv.upload(clip('red', 'red'), 'video/webm');
  blue = await srv.upload(clip('blue', 'blue'), 'video/webm');
  fade = await srv.api('POST', '/widgets', {
    widget_type: 'transition', name: 'Crossfade',
    config: { shaders: ['Crossfade'], durationMs: 1500, scope: 'all' },
  });
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
});

async function record({ transition, preload }) {
  const d = await srv.webPlayerDisplay('Lobby ' + Math.random().toString(36).slice(2, 6));
  const pl = await srv.api('POST', '/playlists', { name: 'Clips' });
  if (transition) await srv.api('POST', `/playlists/${pl.id}/items`, { widget_id: fade.id });
  for (const c of [red, blue]) await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: c.id, fit_mode: 'contain' });
  await srv.api('POST', `/playlists/${pl.id}/publish`);
  await srv.api('PUT', `/devices/${d.id}`, { background_color: '#204080', preload_mode: preload || null });
  await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });
  const ctx = await browser.createBrowserContext();
  try {
    const page = await playerPage(ctx);
    await page.setViewport({ width: W, height: H });
    await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
    // Playing, after the one reload the player does when it pairs; then one full loop so the
    // worker holds both clips (the cached path is the one "Images and videos" warms from).
    assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('#playerContainer video')).catch(() => false), 30000), 'a clip is playing');
    await sleep(7000);
    // 8 s of two 3 s clips holds at least one red -> blue change, wherever it starts.
    const cdp = await page.createCDPSession();
    const frames = [];
    cdp.on('Page.screencastFrame', (f) => {
      frames.push({ t: f.metadata.timestamp, data: f.data });
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 640, maxHeight: 360, everyNthFrame: 1 });
    await sleep(8000);
    await cdp.send('Page.stopScreencast');
    return { rows: analyse(frames), page };
  } finally { await ctx.close(); }
}

describe('web player: video to video changes (#1240)', { skip: SKIP_ALL }, () => {
  test('with a Crossfade the next clip plays through the wipe, and the letterbox keeps the background colour', async () => {
    const { rows, page } = await record({ transition: true });
    const c = change(rows);
    assert.ok(c, `a red -> blue change was recorded (${rows.length} frames)`);
    assert.ok(c.stillMs !== null, 'the blue clip was seen moving');
    // The wipe lasts 1.5 s. A clip held on its first frame through it stands still for all of that.
    assert.ok(c.stillMs < 900, `the next clip moves during the wipe, still for ${c.stillMs} ms`);
    assert.deepEqual(c.letterbox, ['bg'], `the letterbox is the background colour throughout (${c.letterbox})`);
    assert.ok(!c.centre.includes('black'), `no black frame in the picture (${c.centre})`);
    assert.deepEqual(page.errors, [], 'the player never threw');
  });

  test('"Images and videos" plays the warmed clip at once instead of skipping it', async () => {
    const { rows, page } = await record({ transition: false, preload: 'all' });
    const c = change(rows);
    assert.ok(c && c.blueSeen, 'the warmed blue clip is shown (it used to fail with "Format error" and be skipped)');
    assert.ok(c.stillMs !== null && c.stillMs < 400, `the change is quick (${c && c.stillMs} ms)`);
    assert.ok(!c.letterbox.includes('black'), `no black letterbox (${c.letterbox})`);
    assert.ok(!page.logs.some((l) => /video\(buffered\) failed/.test(l)), 'no warmed clip failed to load');
    assert.deepEqual(page.errors, [], 'the player never threw');
  });
});
