'use strict';

/*
 * The Christmas cabin in a real browser (headless Chrome via puppeteer-core; skipped where no Chrome
 * is installed). A harness server renders widget pages with lib/render.js and answers the screen's
 * feed from a real HolidayTinker service. It checks, by what the engine and the canvas show:
 *   the artwork decodes from the page itself and draws, fire moving inside the hearth;
 *   0 to 16 stockings, names, initials, blank, long and non-Latin names, personal greetings off;
 *   reduced motion and Static paint one picture and stop; the loop is capped for the cabin;
 *   damaged artwork falls back to the drawn fireplace; it renders with no network at all;
 *   repeated scene changes reuse one engine and keep timers, listeners and audio bounded;
 *   music: one element, looping, stopped and detached on a scene change, nothing requested when
 *   muted, and a refused autoplay waits for a gesture without piling up listeners.
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { SKIP, launch, sleep } = require('./helpers/web-player-e2e');

const PLUG = path.join(__dirname, '..', '..', 'plugins', 'holidaytinker');
const { loadPacks } = require(path.join(PLUG, 'lib', 'pack-loader'));
const F = require(path.join(PLUG, 'lib', 'feed'));
const codesLib = require(path.join(PLUG, 'lib', 'codes'));
const { createStore } = require(path.join(PLUG, 'lib', 'storage'));
const { createService, emptyState, normalise } = require(path.join(PLUG, 'lib', 'service'));
const render = require(path.join(PLUG, 'lib', 'render'));

const PACKS = loadPacks(path.join(PLUG, 'packs'));
const WS = 'ws-cabin';
const AUDIO_ID = 'aaaaaaaa-1111-2222-3333-444444444444';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// One second of silence, 8 kHz mono WAV: a real audio file for the music tests.
function silentWav() {
  const n = 8000, b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
  b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44);
  return b;
}
const WAV = silentWav();

let srv, base, browser, store, svc, codes, expId;
const requests = [];
let feedDown = false;

function world(names, enabled = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-cabin-browser-'));
  store = createStore(() => dir, { emptyState, normalise, flushDelayMs: 5 });
  codes = codesLib.createCodes(Buffer.alloc(32, 7));
  svc = createService({ store, packs: PACKS, codes, now: () => Date.now() });
  expId = svc.createExperience(WS, {});
  svc.updateExperience(WS, expId, { base_url: base, enabled: true, personalization: { enabled, names: names || [] } });
}
const displayCode = () => svc.codesFor(store.load(WS).experiences.find((e) => e.id === expId)).display_code;

function pageHtml(type, cfg, scene) {
  return render.renderPage({ type, config: { display_code: displayCode(), ...cfg }, svc, codes, packs: PACKS,
    ctx: { escapeHtml: esc, workspaceId: WS, now: new Date(), interpolate: (x) => x, resolveImage: (id) => `${base}/uploads/content/${id}.wav` },
    opts: { pollMs: 200, livePollMs: 200, scene } });
}

function handler(req, res) {
  const u = new URL(req.url, base);
  requests.push(u.pathname);
  if (u.pathname === '/w') {
    const html = pageHtml(u.searchParams.get('type'), JSON.parse(u.searchParams.get('cfg') || '{}'), u.searchParams.get('scene') || undefined);
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(html);
  }
  if (u.pathname === '/api/plugin-kiosk/holidaytinker/display') {
    if (feedDown) { res.writeHead(503); return res.end(); }
    const s = store.load(WS);
    const e = s.experiences.find((x) => x.id === expId);
    const body = F.display(s, e, PACKS.get(e.pack), Date.now(), svc.codesFor, {});
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(body));
  }
  if (u.pathname === '/player-frame') {
    // How the web player mounts a widget: an opaque-origin frame (index.html widgetSandboxAttr).
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`<!DOCTYPE html><html><body style="margin:0"><iframe id="w" sandbox="allow-scripts" allow="autoplay" style="border:0;width:100vw;height:100vh" src="/w?${u.searchParams.get('q')}"></iframe></body></html>`);
  }
  if (u.pathname.startsWith('/uploads/content/')) {
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': WAV.length });
    return res.end(WAV);
  }
  res.writeHead(404); res.end('{}');
}

async function open(type, cfg = {}, { w = 1280, h = 720, scene, b = browser } = {}) {
  const page = await b.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: w, height: h });
  const q = new URLSearchParams({ type, cfg: JSON.stringify(cfg) });
  if (scene) q.set('scene', scene);
  await page.goto(`${base}/w?${q}`, { waitUntil: 'load' });
  page.errors = errors;
  return page;
}
async function cabinReady(page, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ok = await page.evaluate(() => !!(window.__HT && window.__HT.CABIN.engine && /\bhearth\b/.test(document.body.className)));
    if (ok) {
      // and the engine has painted its surface at least once since the stockings were drawn
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150)))));
      return true;
    }
    await sleep(50);
  }
  return false;
}
// Waits until the stockings show what the feed says (the page starts with no names: the cached page
// carries none; they arrive with the first feed answer), then for one painted frame.
async function namesArrived(page, names, ms = 6000) {
  const want = JSON.stringify(names);
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const k = await page.evaluate(() => window.__HT.CABIN.names || '');
    if (k.endsWith('|' + want)) { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 120)))); return k; }
    await sleep(40);
  }
  return null;
}
// A short fingerprint of a region of the cabin's surface (artwork coordinates scaled to it); with
// `still`, of the engine's unlit layer (the artwork and stockings, no glow or motion).
const surfaceHash = (page, x, y, w, h, still) => page.evaluate((r) => {
  const s = r[4] ? window.__HT.CABIN.engine.layer : window.__HT.CABIN.surface, k = s.width / 1672;
  const d = s.getContext('2d').getImageData(Math.round(r[0] * k), Math.round(r[1] * k), Math.round(r[2] * k), Math.round(r[3] * k)).data;
  let a = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { a = (a + d[i] + d[i + 1] * 3 + d[i + 2] * 7) % 1000003; b = (b * 31 + d[i + 1]) % 1000003; }
  return a + ':' + b;
}, [x, y, w, h, still]);
const MANTEL = [1160, 240, 512, 220];   // where stockings hang
const HEARTH = [1254, 470, 318, 180];   // the fire opening

describe('HolidayTinker Christmas cabin in a browser', { skip: SKIP }, () => {
  before(async () => {
    srv = http.createServer(handler);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.address().port}`;
    browser = await launch(['--autoplay-policy=no-user-gesture-required']);
  });
  after(async () => { if (browser) await browser.close(); if (srv) srv.close(); });

  test('winter scenes render offline, change orientation and release their animation loop', async () => {
    world([]);
    for (const name of ['tree','northpole']) {
      const page = await open('holidaytinker-' + name, { quality: 'static', norad: true });
      try {
        await page.waitForFunction(() => {
          const c = document.getElementById('bgs');
          return window.__HT.BG.current.ready() && !window.__HT.BG.failed && c.getContext('2d').getImageData(20,20,1,1).data[3] > 0;
        }, { timeout: 5000 });
        await page.setViewport({ width: 540, height: 960 });
        await sleep(450);
        assert.equal(await page.evaluate(() => window.__HT.BG.failed), false);
        assert.equal(await page.evaluate(() => !!window.__HT.R.audio || !!document.querySelector('iframe')), false);
        if (name === 'northpole') {
          assert.match(await page.evaluate(() => document.body.innerText), /simulation/i);
          assert.ok(await page.evaluate(() => document.querySelector('.polar-code').getBoundingClientRect().bottom <= innerHeight));
        }
        assert.deepEqual(page.errors, []);
      } finally { await page.close(); }
    }
  });

  // The page's clock, frozen to a day for the parts that ask which day it is.
  const pageDate = (page, month, day) => page.evaluateOnNewDocument((m, d) => {
    Date.prototype.getMonth = () => m; Date.prototype.getDate = () => d;
  }, month, day);

  test('Christmas panel toggles the tracker on an open observatory, QR stays off', async () => {
    world([]);
    const page = await browser.newPage();
    try {
      await pageDate(page, 11, 24);
      const urls = [];
      await page.setRequestInterception(true);
      page.on('request', (r) => {
        if (!r.url().startsWith('https:')) return r.continue();
        urls.push(r.url());
        return r.respond({ status: 200, contentType: 'text/html', body: '<p>Tracker fixture</p>' });
      });
      await page.goto(base + '/blank');
      await page.setContent(pageHtml('holidaytinker-northpole', {}), { waitUntil: 'load' });
      await page.waitForSelector('.observatory');
      assert.equal(urls.length, 0);
      assert.throws(() => svc.updateExperience(WS, expId, { northpole: { norad_embed: 'yes' } }));
      svc.updateExperience(WS, expId, { northpole: { norad_embed: true } });
      await page.waitForSelector('.official-map', { timeout: 5000 });
      assert.equal(await page.$('.polar-code'), null);
      svc.updateExperience(WS, expId, { northpole: { norad_embed: false } });
      await page.waitForSelector('.official-map', { hidden: true, timeout: 5000 });
      assert.deepEqual(urls, ['https://www.noradsanta.org/assets/map/embed.html']);
    } finally { await page.close(); }
  });

  test('the optional NORAD website is separate, stopped on disconnect and removed on swap', async () => {
    world([]);
    const page = await browser.newPage();
    try {
      await pageDate(page, 11, 24);
      const urls = [];
      await page.setRequestInterception(true);
      page.on('request', (r) => {
        if (r.url().startsWith('https:')) { urls.push(r.url()); return r.respond({ status: 200, contentType: 'text/html', body: '<p>Fixture</p>' }); }
        return r.continue();
      });
      await page.goto(base + '/blank');
      await page.setContent(pageHtml('holidaytinker-northpole', { norad_embed: true }), { waitUntil: 'load' });
      assert.deepEqual(urls, ['https://www.noradsanta.org/assets/map/embed.html']);
      assert.equal(await page.$('.polar-code'), null);
      assert.equal(await page.evaluate(() => document.querySelector('iframe').getAttribute('sandbox')), 'allow-scripts allow-same-origin');
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      assert.equal(await page.$('iframe'), null);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForSelector('iframe', { timeout: 3000 });
      await page.evaluate(() => window.__HT.swap('tree'));
      assert.equal(await page.$('iframe'), null);
    } finally { await page.close(); }
  });

  test('⚠️ the NORAD website can use its own storage: it reads localStorage as it starts, or draws nothing', async () => {
    world([]);
    const page = await browser.newPage();
    try {
      await page.setRequestInterception(true);
      page.on('request', (r) => r.url().startsWith('https:')
        ? r.respond({ status: 200, contentType: 'text/html', body: '<p>dark</p><script>localStorage.getItem("i18nextLng");document.querySelector("p").textContent="map";</script>' })
        : r.continue());
      await page.goto(base + '/blank');
      await page.setContent(pageHtml('holidaytinker-northpole', { norad_embed: true }), { waitUntil: 'load' });
      const frame = await (await page.waitForSelector('.official-map', { timeout: 5000 })).contentFrame();
      await frame.waitForSelector('p', { timeout: 5000 });
      assert.equal(await frame.$eval('p', (p) => p.textContent), 'map');
    } finally { await page.close(); }
    assert.ok(require('../lib/widget-render-epoch') >= 11, 'screens cached the page with the dark panel as immutable');
  });

  test('the NORAD frame opens the map on December 24 and 25 and the home page otherwise', async () => {
    world([]);
    for (const [month, day, url] of [[11, 25, 'assets/map/embed.html'], [11, 23, '?embed=true']]) {
      const page = await browser.newPage();
      try {
        await pageDate(page, month, day);
        await page.setRequestInterception(true);
        page.on('request', (r) => r.url().startsWith('https:') ? r.respond({ status: 200, contentType: 'text/html', body: '' }) : r.continue());
        await page.goto(base + '/blank');
        await page.setContent(pageHtml('holidaytinker-northpole', { norad_embed: true }), { waitUntil: 'load' });
        await page.waitForSelector('.official-map', { timeout: 5000 });
        assert.equal(await page.$eval('.official-map', (f) => f.src), 'https://www.noradsanta.org/' + url);
        const [frame, slot, layout] = await page.$eval('.official-map', (f) => {
          const a = f.getBoundingClientRect(), b = f.parentNode.getBoundingClientRect();
          return [[a.width, a.height].map(Math.round), [b.width, b.height].map(Math.round), f.offsetWidth];
        });
        assert.deepEqual(frame, slot, 'the frame fills its panel, shrunk or not');
        if (month === 11 && day === 25) assert.ok(layout >= 899, 'the map is laid out wide: ' + layout);
      } finally { await page.close(); }
    }
  });

  test('radio survives scene swaps, falls back to a local track and stops at teardown', async () => {
    world([]);
    const page = await browser.newPage();
    try {
      await page.goto(base + '/blank');
      await page.evaluate(() => {
        window.instances = [];
        window.Audio = function () {
          window.instances.push(this);
          this.play = () => Promise.resolve();
          this.pause = () => { this.paused = true; };
          this.removeAttribute = () => { this.src = ''; };
          this.load = () => {};
        };
      });
      await page.setContent(pageHtml('holidaytinker-experience', { radio: 'happy', volume: 25, audio_content_id: AUDIO_ID }));
      const state = await page.evaluate(() => {
        const first = window.__HT.R.audio;
        window.__HT.swap('tree');
        const kept = first === window.__HT.R.audio;
        first.onerror();
        const local = window.__HT.R.audio;
        const src = local.src;
        window.__HT.teardown();
        return [kept, first.volume, first.loop, first.paused, src, local.loop, local.paused, window.instances.length];
      });
      assert.deepEqual(state, [true, 0.25, false, true, base + '/uploads/content/' + AUDIO_ID + '.wav', true, true, 2]);
    } finally { await page.close(); }
  });

  test('the artwork decodes from the page and draws; the fire moves inside the hearth; the loop is capped', async () => {
    world(['Holly', 'Pip']);
    const page = await open('holidaytinker-fireplace', { quality: 'high', caption: false });
    assert.ok(await cabinReady(page), 'the cabin is showing');
    const a = await surfaceHash(page, ...HEARTH);
    await sleep(300);
    const b = await surfaceHash(page, ...HEARTH);
    assert.notEqual(a, b, 'the fire animates');
    const fps = await page.evaluate(() => window.__HT.loopFps());
    assert.ok(fps > 0 && fps <= 30, `the loop runs at the cabin's rate, not 60: ${fps}`);
    const draws = await page.evaluate(() => new Promise((r) => {
      const bg = window.__HT.BG.current, d = bg.draw; let n = 0;
      bg.draw = function () { n++; return d.apply(this, arguments); };
      setTimeout(() => { bg.draw = d; r(n); }, 2000);
    }));
    assert.ok(draws <= 64, `at most about 30 frames a second: ${draws} in 2 s`);
    const art = await page.evaluate(() => [window.__HT.CABIN.room.naturalWidth, window.__HT.CABIN.wool.naturalWidth]);
    assert.deepEqual(art, [1672, 400], 'the supplied artwork at its own size');
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('inside the web player\'s sandboxed (opaque-origin) frame the artwork still decodes, reads back and animates', async () => {
    world(['Holly', 'Pip']);
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewport({ width: 1280, height: 720 });
    const q = new URLSearchParams({ type: 'holidaytinker-fireplace', cfg: JSON.stringify({ caption: false }) });
    await page.goto(`${base}/player-frame?q=${encodeURIComponent(q.toString())}`, { waitUntil: 'load' });
    let frame = null, ok = false;
    for (let i = 0; i < 160 && !ok; i++) {
      frame = page.frames().find((f) => f.url().includes('/w?'));
      if (frame) ok = await frame.evaluate(() => !!(window.__HT && window.__HT.CABIN.engine && /\bhearth\b/.test(document.body.className))).catch(() => false);
      if (!ok) await sleep(50);
    }
    assert.ok(ok, 'the cabin is showing inside the sandboxed frame');
    const origin = await frame.evaluate(() => String(window.origin));
    assert.equal(origin, 'null', 'opaque origin, as on the web player');
    const fire = () => frame.evaluate(() => { const s = window.__HT.CABIN.surface; const d = s.getContext('2d').getImageData(1254, 470, 318, 180).data; let a = 0; for (let i = 0; i < d.length; i += 4) a = (a + d[i] * 3 + d[i + 1]) % 1000003; return a; });
    const a = await fire();
    await sleep(300);
    assert.notEqual(await fire(), a, 'animating (getImageData on the data: artwork is allowed: not tainted)');
    assert.deepEqual(errors, []);
    await page.close();
  });

  test('stockings: 0, 1, 2, 3, 4, 6, 8, 9, 12 and 16, each a different mantel; blank follows the names', async () => {
    const names = Array.from({ length: 16 }, (_, i) => `Kid${i}`);
    world(names);
    const seen = new Map();
    for (const n of [0, 1, 2, 3, 4, 6, 8, 9, 12, 16]) {
      const page = await open('holidaytinker-fireplace', { quality: 'static', caption: false, sock_count: n });
      assert.ok(await cabinReady(page), `count ${n}`);
      const key = await namesArrived(page, names);
      assert.ok(key, `the names arrived (count ${n})`);
      assert.ok(key.startsWith(n + '|'), `drew ${n}: ${key.slice(0, 20)}`);
      seen.set(n, await surfaceHash(page, ...MANTEL, true));
      assert.deepEqual(page.errors, [], `count ${n}`);
      await page.close();
    }
    assert.equal(new Set(seen.values()).size, seen.size, 'every count draws a different mantel');
    const page = await open('holidaytinker-fireplace', { quality: 'static', caption: false });
    assert.ok(await cabinReady(page));
    const k16 = (await namesArrived(page, names)) || '';
    assert.ok(k16.startsWith('16|'), `blank count: one per name: ${k16.slice(0, 40)}`);
    await page.close();
  });

  test('stockings off, and personal greetings off: no stockings, or three plain ones', async () => {
    world(['Holly', 'Pip', 'Juniper', 'Bram']);
    let page = await open('holidaytinker-fireplace', { quality: 'static', stockings: false });
    assert.ok(await cabinReady(page));
    assert.ok((await page.evaluate(() => window.__HT.CABIN.names)).startsWith('0|'));
    await page.close();
    world(['Holly', 'Pip', 'Juniper', 'Bram'], false);
    page = await open('holidaytinker-fireplace', { quality: 'static' });
    assert.ok(await cabinReady(page));
    await sleep(900);   // several feed answers: none may bring names
    const key = await page.evaluate(() => window.__HT.CABIN.names);
    assert.ok(key.startsWith('3|'), `three plain stockings: ${key}`);
    assert.ok(key.endsWith('|[]'), 'no names reach the screen when personal greetings are off');
    await page.close();
  });

  test('embroidery: names, initials, automatic and blank; long and non-Latin names draw without errors', async () => {
    const hard = ['Bartholomew-Maximilian', 'Zoë', '李小龍', 'Søren 🎅', 'سارة', 'Ölafur Ægirsson-Þórdísarson', '🎄', 'Al'];
    world(hard);
    const hashes = {};
    for (const stitch of ['name', 'initial', 'auto', 'blank']) {
      const page = await open('holidaytinker-fireplace', { quality: 'static', caption: false, stitch });
      assert.ok(await cabinReady(page), stitch);
      assert.ok(await namesArrived(page, hard), `names arrived (${stitch})`);
      hashes[stitch] = await surfaceHash(page, ...MANTEL, true);
      assert.deepEqual(page.errors, [], stitch);
      await page.close();
    }
    world([]);
    const page = await open('holidaytinker-fireplace', { quality: 'static', caption: false, sock_count: 8 });
    assert.ok(await cabinReady(page));
    const plain = await surfaceHash(page, ...MANTEL, true);
    await page.close();
    world(hard);
    const blank8 = await open('holidaytinker-fireplace', { quality: 'static', caption: false, sock_count: 8, stitch: 'blank' });
    assert.ok(await cabinReady(blank8));
    assert.ok(await namesArrived(blank8, hard));
    assert.equal(await surfaceHash(blank8, ...MANTEL, true), plain, 'blank embroidery draws no letters');
    await blank8.close();
    assert.notEqual(hashes.name, hashes.initial, 'names and initials differ');
    assert.notEqual(hashes.name, hashes.blank);
  });

  test('a name too long to read is embroidered as its initial, not left blank', async () => {
    const long = 'Bartholomew-Maximilian';
    const hashOf = async (names, stitch) => {
      world(names);
      const page = await open('holidaytinker-fireplace', { quality: 'static', caption: false, sock_count: 1, stitch });
      assert.ok(await cabinReady(page));
      assert.ok(await namesArrived(page, names));
      const h = await surfaceHash(page, ...MANTEL, true);
      await page.close();
      return h;
    };
    const asName = await hashOf([long], 'name');
    assert.equal(asName, await hashOf(['B'], 'name'), 'drawn as "B"');
    assert.notEqual(asName, await hashOf([long], 'blank'), 'not blank');
  });

  test('a theme chosen in the dashboard reaches a fireplace already on screen, and the cabin keeps drawing', async () => {
    world(['Holly']);
    const page = await open('holidaytinker-fireplace', { quality: 'static' });
    assert.ok(await cabinReady(page));
    assert.match(await page.evaluate(() => document.body.className), /\br-classic\b/);
    svc.updateExperience(WS, expId, { theme: 'winter' });
    await store.flush();
    let cls = '';
    for (let i = 0; i < 60 && !/\br-winter\b/.test(cls); i++) { await sleep(50); cls = await page.evaluate(() => document.body.className); }
    assert.match(cls, /\br-winter\b/, 'the new theme is applied without a reload');
    assert.ok(await cabinReady(page), 'the cabin is still showing');
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('an open messages screen follows joining, rotation and disabling without a page reload', async () => {
    world([]);
    const page = await open('holidaytinker-messages');
    try {
      const selector = '.qr img';
      assert.equal(await page.$(selector), null);
      svc.updateExperience(WS, expId, { guests: { enabled: true, messages: true } });
      await page.waitForSelector(selector, { timeout: 6000 });
      const first = await page.$eval(selector, (el) => el.src);
      svc.rotateCodes(WS, expId, 'join');
      await page.waitForFunction((url) => Array.from(document.querySelectorAll('.qr img')).some((el) => el.src !== url),
        { timeout: 6000 }, first);
      svc.updateExperience(WS, expId, { guests: { enabled: false } });
      await page.waitForFunction(() => !document.querySelector('.qr img'), { timeout: 6000 });
    } finally { await page.close(); }
  });

  test('a saved mantel updates a running cabin while an independent widget keeps its own settings', async () => {
    world(['Holly', 'Pip']);
    const pages = [];
    try {
      for (const follow of [true, false]) {
        const page = await open('holidaytinker-fireplace', { quality: 'static', sock_count: 2, use_mantel: follow });
        pages.push(page);
        assert.ok(await cabinReady(page));
      }
      const mantel = { count: 5, stitch: 'initial', intensity: 1, caption: false };
      svc.updateExperience(WS, expId, { mantel });
      await store.flush();
      // pages[0] is a background tab: animation frames do not run there, so poll on a timer.
      await pages[0].waitForFunction(() => window.__HT.CABIN.names.startsWith('5|'), { polling: 100, timeout: 6500 });
      assert.ok(await pages[1].evaluate(() => window.__HT.CABIN.names.startsWith('2|')));
      assert.throws(() => svc.updateExperience(WS, expId, { mantel: { ...mantel, count: 17 } }));
    } finally { for (const page of pages) await page.close(); }
  });

  test('a name change in the dashboard reaches the stockings at the next poll', async () => {
    world(['Holly']);
    const page = await open('holidaytinker-fireplace', { quality: 'static', caption: false });
    assert.ok(await cabinReady(page));
    // Do not confuse the first poll (blank cached mantel -> Holly) with the edit below.
    assert.ok(await namesArrived(page, ['Holly']));
    const before = await surfaceHash(page, ...MANTEL, true);
    svc.updateExperience(WS, expId, { personalization: { enabled: true, names: ['Holly', 'Pip', 'Juniper'] } });
    await store.flush();
    let now = before;
    for (let i = 0; i < 60 && now === before; i++) { await sleep(50); now = await surfaceHash(page, ...MANTEL, true); }
    assert.notEqual(now, before);
    assert.ok((await page.evaluate(() => window.__HT.CABIN.names)).startsWith('3|'));
    await page.close();
  });

  for (const [label, cfg] of [['reduced motion', { reduced_motion: true }], ['Static quality', { quality: 'static' }]]) {
    test(`${label}: one painted cabin, then the loop stops`, async () => {
      world(['Holly']);
      const page = await open('holidaytinker-fireplace', cfg);
      assert.ok(await cabinReady(page));
      await sleep(600);
      const s = await page.evaluate(() => ({ raf: window.__HT.R.raf, fps: window.__HT.loopFps(), still: /\bstill\b|q-static/.test(document.body.className) }));
      assert.equal(s.fps, 0);
      assert.ok(s.still);
      const a = await surfaceHash(page, ...HEARTH);
      await sleep(500);
      assert.equal(await surfaceHash(page, ...HEARTH), a, 'nothing moves');
      const lit = await page.evaluate(() => { const c = document.getElementById('bg'); const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < x.length; i += 64) if (x[i] > 0) n++; return n; });
      assert.ok(lit > 100, `the picture is on screen: ${lit}`);
      await page.close();
    });
  }

  test('the countdown over the cabin: dim overlay, a real date, readable numbers', async () => {
    world([]);
    const page = await open('holidaytinker-countdown', {}, { w: 1920, h: 1080 });
    assert.ok(await cabinReady(page));
    const t = await page.evaluate(() => ({ text: document.getElementById('stage').innerText, hearth: !!document.querySelector('.hearth .s-countdown') }));
    assert.ok(t.hearth);
    assert.equal(/NaN|undefined|Invalid/.test(t.text), false, t.text);
    assert.match(t.text, /\d/);
    await page.close();
  });

  test('the fallback recovers from two transient decode failures without a reload', async () => {
    world(['Holly']);
    const page = await browser.newPage();
    try {
      await page.goto(base + '/blank');
      const html = pageHtml('holidaytinker-fireplace', { quality: 'static' }).replace(
        /var HT_ART=\[[^\]]*\]/, (art) => art + `;
          var goodArt = HT_ART;
          HT_ART = ['data:image/jpeg;base64,AAAA','data:image/jpeg;base64,AAAA'];
          var delay = window.setTimeout.bind(window);
          window.setTimeout = function (fn, ms) {
            if (ms === 30000 && window.__HT && window.__HT.CABIN.state === 3) {
              window.recoveredArt = true;
              HT_ART = goodArt;
              return delay(fn, 50);
            }
            return delay(fn, ms);
          }`);
      await page.setContent(html, { waitUntil: 'load' });
      assert.ok(await cabinReady(page));
      assert.equal(await page.evaluate(() => window.recoveredArt), true);
    } finally { await page.close(); }
  });

  test('damaged artwork: the drawn fireplace instead, no errors', async () => {
    world(['Holly']);
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewport({ width: 1280, height: 720 });
    const html = pageHtml('holidaytinker-fireplace', {}).replace(/var HT_ART=\[[^\]]*\]/, 'var HT_ART=["data:image/jpeg;base64,AAAA","data:image/jpeg;base64,AAAA"]');
    await page.goto(`${base}/blank`);
    const logged = [];
    page.on('console', (m) => { if (m.type() === 'error' && /cabin artwork/.test(m.text())) logged.push(m.text()); });
    await page.setContent(html, { waitUntil: 'load' });
    await sleep(4500);   // the first failure, a 3 s pause, the retry's failure
    const s = await page.evaluate(() => ({ state: window.__HT.CABIN.state, hearth: /\bhearth\b/.test(document.body.className), fallback: !!window.__HT.BG.current }));
    assert.equal(s.state, 3, 'the artwork failed to decode, twice');
    assert.equal(logged.length, 2, `each failure is logged as an error: ${JSON.stringify(logged)}`);
    assert.match(logged[0], /attempt 1/);
    assert.match(logged[1], /attempt 2/);
    assert.equal(s.hearth, false);
    assert.ok(s.fallback);
    const lit = await page.evaluate(() => { const c = document.getElementById('bg'); const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < x.length; i += 64) if (x[i] > 0) n++; return n; });
    assert.ok(lit > 50, `the procedural fireplace draws: ${lit}`);
    assert.deepEqual(errors, []);
    await page.close();
  });

  test('artwork that fails to decode once is tried again, and the cabin appears', async () => {
    world(['Holly']);
    const good = pageHtml('holidaytinker-fireplace', {});
    const art = /var HT_ART=(\[[^\]]*\])/.exec(good)[1];
    const html = good.replace(/var HT_ART=\[[^\]]*\]/, 'var HT_ART=["data:image/jpeg;base64,AAAA","data:image/jpeg;base64,AAAA"]');
    const page = await browser.newPage();
    const errors = [], logged = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') logged.push(m.text()); });
    await page.setViewport({ width: 1280, height: 720 });
    await page.goto(`${base}/blank`);
    await page.setContent(html, { waitUntil: 'load' });
    await sleep(600);
    assert.equal(await page.evaluate(() => window.__HT.CABIN.state), 1, 'waiting to retry');
    await page.evaluate((a) => { window.HT_ART = JSON.parse(a); }, art);   // the second attempt gets good artwork
    assert.ok(await cabinReady(page, 8000), 'the cabin appears after the retry');
    assert.ok(logged.some((l) => /cabin artwork failed to decode .*attempt 1/.test(l)), JSON.stringify(logged));
    assert.ok(logged.some((l) => /decoded on attempt 2/.test(l)), JSON.stringify(logged));
    assert.deepEqual(errors, []);
    await page.close();
  });

  test('the cabin overlay keeps its own type in every theme', async () => {
    world(['Holly']);
    svc.updateExperience(WS, expId, { theme: 'northpole' });
    const page = await open('holidaytinker-countdown', { quality: 'static' });
    assert.ok(await cabinReady(page));
    const f = await page.evaluate(() => ({ body: document.body.className, label: getComputedStyle(document.querySelector('.s-countdown')).fontFamily, head: getComputedStyle(document.querySelector('.s-countdown .hd-title')).color }));
    assert.match(f.body, /r-northpole/);
    assert.match(f.label, /Georgia/);
    assert.equal(f.head, 'rgb(232, 196, 106)');
    await page.close();
  });

  test('offline: the cabin decodes and draws with no network, and keeps going when the server goes away', async () => {
    world(['Holly']);
    const html = pageHtml('holidaytinker-fireplace', {});
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/blank`);
    // No network at all: every request the page makes is refused (the feed, anything else).
    const asked = [];
    await page.setRequestInterception(true);
    page.on('request', (r) => { asked.push(r.url()); r.abort(); });
    await page.setContent(html, { waitUntil: 'load' });
    assert.ok(await cabinReady(page), 'drawn from the page alone');
    const a = await surfaceHash(page, ...HEARTH);
    await sleep(400);
    assert.notEqual(await surfaceHash(page, ...HEARTH), a, 'still animating offline');
    assert.deepEqual(errors, []);
    assert.ok(asked.every((u) => !/\.(jpe?g|png|webp)(\?|$)/.test(u)), `no artwork fetched: ${asked.join(', ')}`);
    await page.close();

    const live = await open('holidaytinker-fireplace', {});
    assert.ok(await cabinReady(live));
    feedDown = true;
    await sleep(1500);
    const b = await surfaceHash(live, ...HEARTH);
    await sleep(300);
    assert.notEqual(await surfaceHash(live, ...HEARTH), b, 'the server is down and the fire still burns');
    feedDown = false;
    assert.deepEqual(live.errors, []);
    await live.close();
  });

  test('repeated scene changes reuse one engine; timers, listeners, canvases and audio stay bounded', async () => {
    world(['Holly', 'Pip']);
    const page = await open('holidaytinker-experience', { audio_content_id: AUDIO_ID, volume: 30 }, { scene: 'fireplace' });
    assert.ok(await cabinReady(page));
    await page.evaluate(() => { window.__HT.CABIN.engine.__mark = 1; window.__HT.CABIN.room.__mark = 1; });
    const counts = () => page.evaluate(() => ({ t: window.__HT.R.timers.length, i: window.__HT.R.intervals.length, l: window.__HT.R.listeners.length,
      canvases: document.getElementsByTagName('canvas').length, audio: window.__HT.R.audio ? 1 : 0, kids: document.getElementById('stage').childNodes.length,
      same: !!(window.__HT.CABIN.engine && window.__HT.CABIN.engine.__mark && window.__HT.CABIN.room.__mark) }));
    const samples = [];
    for (let round = 0; round < 6; round++) {
      for (const s of ['countdown', 'tree', 'fireplace', 'northpole', 'countdown', 'fireplace', 'memories', 'fireplace']) { await page.evaluate((x) => window.__HT.swap(x), s); await sleep(140); }
      await sleep(1600);   // the last scene's fade-out finishes
      samples.push(await counts());
    }
    const last = samples[samples.length - 1];
    assert.ok(last.same, 'the same decoded artwork and engine throughout');
    assert.equal(last.kids, 1);
    assert.equal(last.canvases, samples[0].canvases);
    assert.ok(last.audio <= 1);
    assert.ok(last.i <= samples[0].i + 1 && last.l <= samples[0].l + 1 && last.t <= samples[0].t + 4, `bounded: ${JSON.stringify(samples)}`);
    const heap = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0));
    assert.deepEqual(page.errors, []);
    await page.close();
    assert.ok(heap === 0 || heap < 120 * 1024 * 1024, `JS heap after 48 scene changes: ${heap}`);
  });

  test('music: one looping element at the chosen volume; a scene change stops and detaches it', async () => {
    world([]);
    requests.length = 0;
    const page = await open('holidaytinker-fireplace', { audio_content_id: AUDIO_ID, volume: 35 });
    let a = null;
    for (let i = 0; i < 40 && !(a && a.playing); i++) {
      await sleep(100);
      a = await page.evaluate(() => { const x = window.__HT.R.audio; return x ? { loop: x.loop, vol: x.volume, src: x.currentSrc || x.src, playing: !x.paused } : null; });
    }
    assert.ok(a && a.playing, `playing: ${JSON.stringify(a)}`);
    assert.equal(a.loop, true);
    assert.ok(Math.abs(a.vol - 0.35) < 0.001);
    assert.match(a.src, new RegExp(`/uploads/content/${AUDIO_ID}\\.wav$`));
    await page.evaluate(() => { window.__old = window.__HT.R.audio; window.__HT.swap('tree'); });
    await sleep(600);
    const after = await page.evaluate(() => ({ cur: !!window.__HT.R.audio, paused: window.__old.paused, src: window.__old.getAttribute('src') }));
    assert.deepEqual(after, { cur: false, paused: true, src: null });
    const before = requests.filter((p) => p === '/w').length;
    await page.evaluate(() => window.__HT.swap('fireplace'));
    await sleep(600);
    assert.equal(await page.evaluate(() => (window.__HT.R.audio ? 1 : 0)), 1, 'back on the fireplace: exactly one');
    assert.equal(requests.filter((p) => p === '/w').length, before, 'detaching did not request the page again');
    await page.close();
  });

  test('muted or at volume 0: no audio element and no audio request', async () => {
    world([]);
    for (const cfg of [{ mute: true }, { volume: 0 }, {}]) {
      requests.length = 0;
      const page = await open('holidaytinker-fireplace', { ...(Object.keys(cfg).length ? { audio_content_id: AUDIO_ID } : {}), ...cfg });
      assert.ok(await cabinReady(page));
      await sleep(400);
      assert.equal(await page.evaluate(() => !!window.__HT.R.audio), false, JSON.stringify(cfg));
      assert.equal(requests.filter((p) => p.startsWith('/uploads/')).length, 0, JSON.stringify(cfg));
      await page.close();
    }
  });

  test('autoplay refused: silent, waits for a tap, and the waiting listeners leave with the scene', async () => {
    world([]);
    const strict = await launch(['--autoplay-policy=document-user-activation-required']);
    try {
      const page = await open('holidaytinker-fireplace', { audio_content_id: AUDIO_ID, volume: 40 }, { b: strict });
      let waiting = false;
      for (let i = 0; i < 40 && !waiting; i++) { await sleep(100); waiting = await page.evaluate(() => !!window.__HT.R.audioRetry); }
      assert.ok(waiting, 'refused, waiting for a gesture');
      const l1 = await page.evaluate(() => window.__HT.R.listeners.length);
      await page.evaluate(() => window.__HT.swap('tree'));
      await sleep(300);
      const l2 = await page.evaluate(() => window.__HT.R.listeners.length);
      assert.equal(l1 - l2, 3, 'the three gesture listeners are removed');
      assert.equal(await page.evaluate(() => window.__HT.R.audioRetry), null);
      assert.deepEqual(page.errors, []);
      await page.close();
    } finally { await strict.close(); }
  });

  test('sizes: 800x480, portrait, ultrawide, 4K and a small zone all draw the cabin without errors', async () => {
    world(['Holly', 'Pip', 'Juniper']);
    for (const [w, h] of [[800, 480], [1080, 1920], [3440, 1440], [3840, 2160], [320, 180]]) {
      const page = await open('holidaytinker-fireplace', { quality: 'static' }, { w, h });
      assert.ok(await cabinReady(page), `${w}x${h}`);
      const c = await page.evaluate(() => { const x = document.getElementById('bg'); return [x.width, x.height]; });
      assert.ok(c[0] <= 3840, `backing store capped: ${c}`);
      assert.deepEqual(page.errors, [], `${w}x${h}`);
      await page.close();
    }
  });
});
