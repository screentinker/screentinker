'use strict';

/*
 * A SCREEN SHARE NEVER SENDS MORE THAN 1080p (#1151).
 *
 * Reported: sharing a window from a Mac with a Retina display to a Sony BRAVIA (Android TV) stayed on
 * "Connecting". getDisplayMedia() had no size bound, so the window went out at its full backing size
 * (2880x1444), and the TV's hardware VP8 decoder stops at 1920x1088: it failed on the first frame and
 * nothing fell back. pickScreen() now asks for at most 1920x1080; the browser scales a bigger capture
 * down and leaves a smaller one alone.
 *
 * The browser test SKIPS cleanly when no Chrome/Chromium or puppeteer-core is available.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const MODULE = path.join(__dirname, '..', '..', 'frontend', 'js', 'lib', 'screen-share-client.js');
const load = () => import(MODULE);

test('pickScreen asks for at most 1920x1080, with max only (getDisplayMedia rejects min and exact)', async () => {
  const { pickScreen, SCREEN_MAX_WIDTH, SCREEN_MAX_HEIGHT } = await load();
  assert.equal(SCREEN_MAX_WIDTH, 1920);
  assert.equal(SCREEN_MAX_HEIGHT, 1080);
  const asked = [];
  const track = { contentHint: '' };
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, writable: true,
    value: { mediaDevices: { getDisplayMedia: async (c) => { asked.push(c); return { getVideoTracks: () => [track] }; } } },
  });
  try {
    for (const audio of [false, true]) await pickScreen({ audio });
  } finally {
    if (prev) Object.defineProperty(globalThis, 'navigator', prev); else delete globalThis.navigator;
  }
  assert.equal(asked.length, 2);
  for (const c of asked) {
    assert.deepEqual(c.video.width, { max: 1920 });
    assert.deepEqual(c.video.height, { max: 1080 });
    assert.deepEqual(c.video.frameRate, { ideal: 30, max: 30 }, 'the frame rate bound is unchanged');
  }
  assert.equal(asked[1].audio, true, 'sound is still asked for when wanted');
  assert.equal(track.contentHint, 'detail', 'text stays sharp');
});

function findChromium() {
  const candidates = [process.env.CHROMIUM_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
  for (const c of candidates) { try { if (fs.statSync(c).isFile()) return c; } catch { /* next */ } }
  return null;
}
function findPuppeteer() {
  try { return require(path.join(__dirname, '..', 'node_modules', 'puppeteer-core')); } catch { return null; }
}
const CHROME = process.env.SBX_NO_BROWSER ? null : findChromium();
const puppeteer = findPuppeteer();
const SKIP = !CHROME || !puppeteer ? (!puppeteer ? 'puppeteer-core not installed' : 'no chromium binary found') : false;

// The frame size Chrome sends when the whole screen is shared, without a bound and through pickScreen.
async function framesFrom(screen) {
  const src = fs.readFileSync(MODULE);
  const srv = http.createServer((req, res) => {
    if (req.url === '/screen-share-client.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(src); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><title>share</title>');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: [
      '--no-sandbox', '--disable-dev-shm-usage',
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--auto-select-desktop-capture-source=Entire screen', '--autoplay-policy=no-user-gesture-required',
      `--screen-info={${screen.width}x${screen.height}}`, `--window-size=${screen.width},${screen.height}`,
    ],
  });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${srv.address().port}/`, { waitUntil: 'domcontentloaded' });
    return await page.evaluate(async () => {
      const size = async (stream) => {
        const v = document.createElement('video');
        v.muted = true;
        v.srcObject = stream;
        document.body.append(v);
        await v.play();
        const t0 = Date.now();
        while (!v.videoWidth && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 50));
        const out = { width: v.videoWidth, height: v.videoHeight };
        for (const tr of stream.getTracks()) tr.stop();
        v.remove();
        return out;
      };
      const m = await import('/screen-share-client.js');
      const raw = await size(await navigator.mediaDevices.getDisplayMedia({ video: true }));
      const shared = await size(await m.pickScreen({ audio: false }));
      return { raw, shared };
    });
  } finally {
    await browser.close().catch(() => {});
    srv.close();
  }
}

// Chrome's fake capturer (no real screen in headless CI) sizes its frames from the screen and the
// constraints, so this proves what matters here: Chrome takes the bound without error, and a share
// that would have gone out above 1080p no longer does.
test('browser: a Retina-sized screen is shared at no more than 1920x1080', { skip: SKIP, timeout: 60000 }, async () => {
  const { raw, shared } = await framesFrom({ width: 2880, height: 1600 });
  assert.ok(raw.width > 1920 && raw.height > 1080, `without a bound the capture is bigger than 1080p (the bug): ${raw.width}x${raw.height}`);
  assert.ok(shared.width > 0 && shared.width <= 1920 && shared.height <= 1080, `shared at ${shared.width}x${shared.height}`);
});
