'use strict';

/*
 * HolidayTinker's screen engine in a real browser (headless Chrome via puppeteer-core, the helper
 * the player e2e tests use; skipped where no Chrome is installed).
 *
 * A harness server renders widget pages with lib/render.js and answers the screen's feed requests
 * from a real HolidayTinker service (own temporary storage). It checks, by what is actually on the
 * screen:
 *   P3  every memory of a 230-memory collection is shown, walking the feed's pages; the year strip
 *       (at most 12 years, following the memory on screen) lights every year of the collection;
 *   C2  a memory removed in the dashboard leaves the screen at the next poll, not after its turn;
 *   C1  a static (low power / reduced motion) fireplace still has its fire after the first feed
 *       (setting a canvas size clears it; the engine used not to repaint);
 *   C4  two scene changes in quick succession leave exactly one scene on the stage;
 *   and that timers, intervals and listeners stay bounded over repeated scene changes.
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
const WS = 'ws-browser';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let srv, base, browser, store, svc, codes, expId;
const feedRequests = [];
let refusal = null;   // [status, body]: what the screen's poll gets instead of the feed

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-browser-'));
  store = createStore(() => dir, { emptyState, normalise, flushDelayMs: 5 });
  codes = codesLib.createCodes(Buffer.alloc(32, 9));
  svc = createService({ store, packs: PACKS, codes, now: () => Date.now() });
  expId = svc.createExperience(WS, {});
  svc.updateExperience(WS, expId, { base_url: base, enabled: true });
}
const displayCode = () => svc.codesFor(store.load(WS).experiences.find((e) => e.id === expId)).display_code;

function handler(req, res) {
  const u = new URL(req.url, base);
  if (u.pathname === '/w') {
    const html = render.renderPage({ type: u.searchParams.get('type'), config: JSON.parse(u.searchParams.get('cfg') || '{}'), svc, codes, packs: PACKS,
      ctx: { escapeHtml: esc, workspaceId: WS, now: new Date(), interpolate: (x) => x, resolveImage: () => '' },
      opts: { pollMs: 200, livePollMs: 200, rotMs: Number(u.searchParams.get('rot')) || 0, scene: u.searchParams.get('scene') || undefined } });
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(html);
  }
  if (u.pathname === '/api/plugin-kiosk/holidaytinker/display') {
    feedRequests.push(u.searchParams.get('mem_after'));
    if (refusal) { res.writeHead(refusal[0], { 'Content-Type': 'application/json' }); return res.end(refusal[1]); }
    const s = store.load(WS);
    const e = s.experiences.find((x) => x.id === expId);
    const body = F.display(s, e, PACKS.get(e.pack), Date.now(), svc.codesFor, { memAfter: u.searchParams.get('mem_after') });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(body));
  }
  res.writeHead(404); res.end('{}');
}

async function open(type, cfg = {}, { rot = 0, w = 1920, h = 1080, scene } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h });
  const q = new URLSearchParams({ type, cfg: JSON.stringify({ display_code: displayCode(), ...cfg }), rot: String(rot) });
  if (scene) q.set('scene', scene);
  await page.goto(`${base}/w?${q}`, { waitUntil: 'load' });
  return page;
}
const memText = (page) => page.evaluate(() => { const c = document.querySelectorAll('.card.mem .msg-t'); return c.length ? c[c.length - 1].textContent : null; });

describe('HolidayTinker screen engine in a browser', { skip: SKIP }, () => {
  before(async () => {
    srv = http.createServer(handler);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.address().port}`;
    browser = await launch();
  });
  after(async () => { if (browser) await browser.close(); if (srv) srv.close(); });

  test('P3: all 230 memories reach the screen, page by page, with every year in the strip', async () => {
    world();
    store.mutate(WS, (s) => { const e = s.experiences[0]; for (let i = 0; i < 230; i++) svc.addMemory(s, e, { year: 2000 + (i % 23), text: `MEMORY-${String(i).padStart(3, '0')}`, source: 'admin', created_at: Date.now() + i }); });
    await store.flush();
    feedRequests.length = 0;
    const page = await open('holidaytinker-memories', { quality: 'static' }, { rot: 40 });
    const seen = new Set(), lit = new Set();
    let widest = 0;
    const deadline = Date.now() + 60000;
    while (seen.size < 230 && Date.now() < deadline) {
      const t = await memText(page);
      if (t) seen.add(t);
      const y = await page.evaluate(() => { const on = document.querySelector('.mem-yr.on'); return [on ? on.textContent : null, document.querySelectorAll('.mem-yr').length]; });
      if (y[0]) lit.add(y[0]);
      widest = Math.max(widest, y[1]);
      await sleep(10);
    }
    await page.close();
    assert.equal(seen.size, 230, `memories seen: ${seen.size}`);
    assert.equal(lit.size, 23, `every year of the whole collection is lit in turn, not just the first page's: ${lit.size}`);
    assert.ok(widest <= 12, `the year strip stays bounded on small screens: ${widest}`);
    assert.ok(feedRequests.some((c) => c), 'the screen asked for later pages');
  });

  test('C2: a memory removed in the dashboard leaves the screen at the next poll', async () => {
    world();
    store.mutate(WS, (s) => { const e = s.experiences[0]; for (let i = 0; i < 5; i++) svc.addMemory(s, e, { year: 2020, text: `KEEP-${i}`, source: 'admin', created_at: Date.now() + i }); });
    await store.flush();
    const page = await open('holidaytinker-memories', { quality: 'static' }, { rot: 600000 });
    let shown = null;
    for (let i = 0; i < 100 && !shown; i++) { shown = await memText(page); await sleep(20); }
    assert.ok(shown, 'a memory is on screen');
    const m = store.load(WS).experiences[0].memories.find((x) => x.text === shown);
    svc.memoryDelete(WS, expId, m.id);
    await store.flush();
    const t0 = Date.now();
    let now = shown;
    while (now === shown && Date.now() - t0 < 5000) { await sleep(25); now = await memText(page); }
    await page.close();
    assert.notEqual(now, shown, 'the removed memory is gone');
    assert.ok(Date.now() - t0 < 2000, `gone within a poll or two (${Date.now() - t0} ms), not after its 10-minute turn`);
  });

  test('C1: a static fireplace keeps its fire after the first feed', async () => {
    world();
    const page = await open('holidaytinker-fireplace', { quality: 'static' });
    await sleep(1500);   // several feed answers: the first one used to clear the moving layer for good
    const lit = await page.evaluate(() => {
      const c = document.getElementById('bg');
      const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < x.length; i += 4 * 16) if (x[i] > 0) n++;
      return n;
    });
    await page.close();
    assert.ok(lit > 50, `the moving layer (flames, logs glow, sparks) has paint: ${lit} sampled pixels`);
  });

  test('#1319: a refused network says so on the screen; every other refusal keeps the plain text; both recover', async () => {
    world();
    const page = await open('holidaytinker-experience', {}, { scene: 'countdown' });
    const text = () => page.evaluate(() => document.getElementById('stage').innerText);
    // Settled: the wanted text alone. While one scene fades into the next, both are on the stage.
    const until = async (re, not, why) => {
      let t = '';
      for (let i = 0; i < 160; i++) { t = await text(); if (re.test(t) && !not.test(t)) return t; await sleep(50); }
      assert.fail(`${why}: ${t.slice(0, 200)}`);
    };
    const NETWORK = /Trusted networks/, PLAIN = /This display is not available right now/;
    try {
      refusal = [403, JSON.stringify({ error: 'x', code: 'network_not_allowed' })];
      const t = await until(NETWORK, PLAIN, 'network refused');
      assert.match(t, /VIEW_TRUSTED_PROXIES/, 'and hints at the reverse proxy');
      // The same scene, another reason: the text has to change without a reload, both ways.
      for (const other of [[401, '{"error":"Unauthorized"}'], [403, '{"error":"no"}'], [403, 'not json'], [404, '{"code":"network_not_allowed"}']]) {
        refusal = other;
        await until(PLAIN, NETWORK, String(other));
        refusal = [403, JSON.stringify({ code: 'network_not_allowed' })];
        await until(NETWORK, PLAIN, 'refused again');
      }
      refusal = null;
      for (let i = 0; i < 160 && (NETWORK.test(await text()) || PLAIN.test(await text())); i++) await sleep(50);
      assert.equal(NETWORK.test(await text()) || PLAIN.test(await text()), false, 'back to the scene once the network is trusted');
    } finally { refusal = null; await page.close(); }
  });

  test('C4 and stability: quick scene changes leave one scene; timers and listeners stay bounded', async () => {
    world();
    const page = await open('holidaytinker-experience', {}, { scene: 'countdown' });
    await sleep(500);
    const counts = () => page.evaluate(() => ({ t: window.__HT.R.timers.length, i: window.__HT.R.intervals.length, l: window.__HT.R.listeners.length, kids: document.getElementById('stage').childNodes.length, nodes: document.getElementsByTagName('*').length }));
    await page.evaluate(() => { window.__HT.swap('tree'); setTimeout(() => window.__HT.swap('fireplace'), 60); });
    await sleep(1600);
    assert.equal((await counts()).kids, 1, 'exactly one scene on the stage');
    const scenes = ['countdown', 'tree', 'fireplace', 'photos', 'messages', 'memories', 'northpole', 'dashboard', 'greeting', 'dinner', 'trivia', 'activities', 'morning'];
    const samples = [];
    for (let round = 0; round < 3; round++) {
      for (const s of scenes) { await page.evaluate((x) => window.__HT.swap(x), s); await sleep(120); }
      await sleep(900);
      samples.push(await counts());
    }
    await page.close();
    const last = samples[samples.length - 1];
    assert.equal(last.kids, 1);
    assert.ok(last.i <= samples[0].i + 1 && last.l <= samples[0].l + 1 && last.t <= samples[0].t + 4, `bounded: ${JSON.stringify(samples)}`);
    assert.ok(last.nodes <= samples[0].nodes * 1.5 + 50, `DOM stays bounded: ${JSON.stringify(samples.map((x) => x.nodes))}`);
  });
});
