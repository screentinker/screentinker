'use strict';

/*
 * HolidayTinker's dashboard page (public/admin.html + admin.js) in a real browser (headless Chrome
 * via puppeteer-core, the helper the player e2e tests use; skipped where no Chrome is installed).
 *
 * A harness server serves the page's own files, the real plugin page SDK, and answers
 * /api/plugins/holidaytinker/* with the plugin's real dashboard router over a real service (own
 * temporary storage). It checks, by what the browser actually does:
 *   B1  "Printable cards" opens a window holding the cards. window.open(..., 'noopener') returns
 *       null by specification, so the page used to open an empty tab and report "Allow pop-ups to
 *       print" every time. Every phrase reaches the window as text, never as markup.
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { SKIP, launch, sleep } = require('./helpers/web-player-e2e');

const PLUG = path.join(__dirname, '..', '..', 'plugins', 'holidaytinker');
const PUBLIC = path.join(PLUG, 'public');
const SDK = path.join(__dirname, '..', 'lib', 'plugins', 'browser', 'page-sdk.js');
const { loadPacks } = require(path.join(PLUG, 'lib', 'pack-loader'));
const codesLib = require(path.join(PLUG, 'lib', 'codes'));
const { createStore } = require(path.join(PLUG, 'lib', 'storage'));
const { createService, emptyState, normalise } = require(path.join(PLUG, 'lib', 'service'));
const { dashboardRoutes } = require(path.join(PLUG, 'lib', 'routes'));

const PACKS = loadPacks(path.join(PLUG, 'packs'));
const WS = 'ws-admin-browser';
const API = '/api/plugins/holidaytinker';
const HOSTILE = '<img src=x onerror="window.__pwned=1">Tinsel';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' };

let srv, base, browser, store, svc, router;

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-admin-browser-'));
  store = createStore(() => dir, { emptyState, normalise, flushDelayMs: 5 });
  const codes = codesLib.createCodes(Buffer.alloc(32, 11));
  svc = createService({ store, packs: PACKS, codes, now: () => Date.now() });
  svc.createExperience(WS, {});
  // 24 phrases, so every card carries every one of them.
  store.mutate(WS, (s) => { s.experiences[0].bingo.phrases = Array.from({ length: 24 }, (_, i) => `${HOSTILE} ${i}`); });
  const yes = () => true;
  router = dashboardRoutes({ svc, packs: PACKS, codes, access: { canRead: yes, canWrite: yes, canAdmin: yes }, log: () => {}, escapeHtml: esc });
}

// The plugin router expects Express's req.path / req.query / req.body and res.status / res.json.
function api(req, res, u) {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
    const r = { method: req.method, path: u.pathname.slice(API.length) || '/', query: Object.fromEntries(u.searchParams), body, headers: req.headers, workspaceId: WS };
    res.status = (n) => { res.statusCode = n; return res; };
    res.json = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); return res; };
    router(r, res, () => { res.statusCode = 404; res.end('{"error":"Not found"}'); });
  });
}

function handler(req, res) {
  const u = new URL(req.url, base);
  if (u.pathname.startsWith(API + '/')) return api(req, res, u);
  let file = null;
  if (u.pathname === '/plugins/_sdk.js') file = SDK;
  else if (/^\/plugins\/holidaytinker\/[a-z]+\.(html|js|css)$/.test(u.pathname)) file = path.join(PUBLIC, path.basename(u.pathname));
  if (file && fs.existsSync(file)) {
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] });
    return res.end(fs.readFileSync(file));
  }
  res.writeHead(404); res.end('');
}

async function clickByText(page, selector, text) {
  const ok = await page.evaluate((sel, txt) => {
    const el = Array.prototype.find.call(document.querySelectorAll(sel), (b) => b.textContent.trim().indexOf(txt) === 0);
    if (!el) return false;
    el.scrollIntoView();
    return true;
  }, selector, text);
  assert.ok(ok, `a "${text}" ${selector}`);
  const handles = await page.$$(selector);
  for (const h of handles) {
    if ((await h.evaluate((b) => b.textContent.trim())).indexOf(text) === 0) { await h.click(); return; }
  }
}

describe('HolidayTinker dashboard page in a browser', { skip: SKIP }, () => {
  before(async () => {
    srv = http.createServer(handler);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.address().port}`;
    browser = await launch();
  });
  after(async () => { if (browser) await browser.close(); if (srv) srv.close(); });

  test('B1: "Printable cards" opens a window with the cards, phrases as text', async () => {
    world();
    await store.flush();
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/plugins/holidaytinker/admin.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.tabs button'), { timeout: 15000 });
    await clickByText(page, '.tabs button', 'Activities');
    await page.waitForFunction(() => Array.prototype.some.call(document.querySelectorAll('button'), (b) => b.textContent.trim() === 'Printable cards'), { timeout: 10000 });

    const before = new Set(browser.targets());
    await clickByText(page, 'button', 'Printable cards');
    const target = await browser.waitForTarget((t) => t.type() === 'page' && !before.has(t), { timeout: 10000 }).catch(() => null);
    assert.ok(target, 'a window opened');
    const popup = await target.page();
    let doc = null;
    for (let i = 0; i < 100 && !(doc && doc.cards); i++) {
      doc = await popup.evaluate(() => ({ title: document.title, cards: document.querySelectorAll('section table').length, cells: document.querySelectorAll('td').length,
        imgs: document.querySelectorAll('img').length, text: document.body ? document.body.textContent : '', pwned: !!window.__pwned, opener: window.opener === null })).catch(() => null);
      await sleep(100);
    }
    const toast = await page.evaluate(() => { const t = document.getElementById('toast'); return t ? t.textContent : ''; });
    assert.notEqual(toast, 'Allow pop-ups to print', 'no false pop-up warning');
    assert.ok(doc, 'the window is readable');
    assert.equal(doc.title, 'Bingo cards');
    assert.equal(doc.cards, 8, 'eight cards');
    assert.equal(doc.cells, 8 * 25);
    assert.equal(doc.opener, true, 'the cards window has no handle back to the dashboard');
    assert.equal(doc.imgs, 0, 'a phrase is never markup');
    assert.equal(doc.pwned, false);
    assert.ok(doc.text.indexOf('<img src=x onerror="window.__pwned=1">Tinsel 23') >= 0, 'the phrase is shown literally');
    assert.deepEqual(errors, []);
    await popup.close();
    await page.close();
  });
});
