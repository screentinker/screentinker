'use strict';
/*
 * The pricing page's four-way comparison in a real browser (headless Chrome via puppeteer-core),
 * served by a real server whose plans table holds production-shaped rows.
 *
 * Checks what a unit test cannot: no horizontal overflow at 360, 768, 1280 and 1440 px and at 200%
 * zoom (a 1280 px window at 200% is 640 CSS px), four cards across on a desktop and 2 x 2 on narrow
 * screens, no console errors or CSP violations, no request leaving the site, and the controls
 * working from the keyboard. Set PRICING_SHOTS_DIR to keep screenshots of every width.
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { SKIP, sleep, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

const ROWS = [
  ['free', 'Free', 1, 500, 0, 0, 0, 0, 0], ['home', 'Home', 2, 2048, 9.99, 99, 0, 0, 1], ['starter', 'Starter', 8, 5120, 39, 389, 0, 0, 2],
  ['pro', 'Pro', 22, 20480, 99, 989, 1, 0, 3], ['business', 'Business', 50, 102400, 199, 1989, 1, 1, 4], ['enterprise', 'Custom', -1, -1, 0, 0, 1, 1, 5],
];
const VIEWS = [{ w: 360, scale: 1, name: '360' }, { w: 768, scale: 1, name: '768' }, { w: 1280, scale: 1, name: '1280' }, { w: 1440, scale: 1, name: '1440' }, { w: 640, scale: 2, name: '1280-at-200pct' }];
const SHOTS = process.env.PRICING_SHOTS_DIR || null;

let srv;
let browser;
before(async () => {
  if (SKIP) return;
  srv = await startServer('pricing-fourway', { PLAN_COPY_TTL_MS: '0', SELF_HOSTED: 'false' });
  const Database = require('better-sqlite3');
  const db = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'));
  for (const r of ROWS) {
    db.prepare(`INSERT INTO plans (id, name, display_name, max_devices, max_storage_mb, price_monthly, price_yearly, remote_control, remote_url, priority_support, sort_order, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 1)
      ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, max_devices = excluded.max_devices, max_storage_mb = excluded.max_storage_mb,
        price_monthly = excluded.price_monthly, price_yearly = excluded.price_yearly, remote_url = excluded.remote_url, priority_support = excluded.priority_support, sort_order = excluded.sort_order`)
      .run(r[0], r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]);
  }
  db.close();
  browser = await launch();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
}, { timeout: 90000 });
after(async () => { if (browser) await browser.close(); if (srv) srv.stop(); });

async function open(view) {
  const page = await browser.newPage();
  const problems = [];
  const outside = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(srv.base) && !/^(data|blob):/.test(u)) outside.push(u); });
  await page.setViewport({ width: view.w, height: 900, deviceScaleFactor: view.scale });
  await page.goto(srv.base + '/pricing', { waitUntil: 'networkidle0' });
  await waitFor(() => page.evaluate(() => !!(window.__stFourWay && document.querySelectorAll('#fw-results .fw-card').length === 4)), 10000);
  return { page, problems, outside };
}

for (const view of VIEWS) {
  test(`/pricing at ${view.name}: four cards, no overflow, no errors, nothing leaves the site`, { skip: SKIP, timeout: 60000 }, async () => {
    const { page, problems, outside } = await open(view);
    try {
      const m = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('#fw-results .fw-card')];
        const tops = new Set(cards.map((c) => Math.round(c.getBoundingClientRect().top)));
        const W = document.documentElement.clientWidth;
        // Anything wider than the window that is not inside a scrolling container.
        const wide = [...document.querySelectorAll('body *')].filter((el) => {
          const r = el.getBoundingClientRect();
          if (!r.width || getComputedStyle(el).position === 'fixed') return false;
          for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return false; }
          return r.right > W + 1;
        }).slice(0, 5).map((el) => `${el.tagName}.${el.className}`);
        return { n: cards.length, rows: tops.size, scrollW: document.documentElement.scrollWidth, W, wide,
          labels: cards.map((c) => c.getAttribute('aria-label')), firstAfterControls: document.querySelector('#fw-form').nextElementSibling.querySelector('.fw-card') !== null };
      });
      assert.equal(m.n, 4);
      assert.deepEqual(m.labels, ['Yodeck™', 'OptiSigns™', 'ScreenTinker™ Cloud', 'ScreenTinker™ Self-hosted']);
      assert.ok(m.firstAfterControls, 'the cards come straight after the controls');
      assert.equal(m.rows, view.w >= 1001 ? 1 : 2, view.w >= 1001 ? 'four across' : '2 x 2');
      assert.ok(m.scrollW <= m.W, `page scrolls sideways: ${m.scrollW} > ${m.W}`);
      assert.deepEqual(m.wide, []);
      assert.deepEqual(problems, [], 'no console errors or CSP violations');
      assert.deepEqual(outside, [], 'no request leaves the site');
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `pricing-${view.name}.png`), fullPage: true });
    } finally { await page.close(); }
  });
}

test('the controls work from the keyboard, and Reset returns to the defaults', { skip: SKIP, timeout: 60000 }, async () => {
  const { page, problems } = await open({ w: 1280, scale: 1 });
  const read = () => page.evaluate(() => ({
    screens: document.getElementById('fw-screens').value, slider: document.getElementById('fw-slider').value,
    sso: document.getElementById('fw-sso').checked, annual: document.getElementById('cycleAnnual').getAttribute('aria-pressed'),
    note: document.getElementById('fw-note').textContent, title: document.getElementById('fw-title').textContent,
    cloud: document.querySelector('#fw-results .fw-cloud .fw-plan').textContent,
    fit: (document.querySelector('#pricingGrid .price-card.fit h3') || {}).textContent || null,
    url: location.href,
  }));
  try {
    const start = await read();
    assert.deepEqual([start.screens, start.slider, start.sso, start.annual], ['22', '22', true, 'true']);
    assert.match(start.note, /^For 22 screens with SAML single sign-on, billed annually/);
    // + by keyboard
    await page.focus('#fw-plus');
    await page.keyboard.press('Enter');
    await waitFor(async () => (await read()).screens === '23', 3000);
    assert.match((await read()).note, /For 23 screens/);
    // Typed above the slider's range: kept, slider pinned at its maximum.
    await page.focus('#fw-screens');
    await page.evaluate(() => document.getElementById('fw-screens').select());
    await page.keyboard.type('150');
    await sleep(400);
    let s = await read();
    assert.equal(s.screens, '150');
    assert.equal(s.slider, '100');
    assert.match(s.cloud, /Custom|Quote/i);
    // The slider by keyboard.
    await page.focus('#fw-slider');
    await page.keyboard.press('Home');
    await sleep(200);
    assert.equal((await read()).screens, '1');
    // SSO switch by keyboard, and Monthly.
    await page.focus('#fw-sso');
    await page.keyboard.press('Space');
    await page.focus('#cycleMonthly');
    await page.keyboard.press('Enter');
    await sleep(300);
    s = await read();
    assert.equal(s.sso, false);
    assert.equal(s.title, 'Monthly recurring cost');
    assert.match(s.note, /^For 1 screen, billed monthly/);
    // A plan card's capacity.
    await page.click('#pricingGrid [data-try="50"]');
    await sleep(300);
    s = await read();
    assert.equal(s.screens, '50');
    assert.equal(s.fit, 'Business');
    // Reset.
    await page.click('#fw-more summary');
    await page.type('#fw-quote-yodeck', '123');
    await page.click('#fw-reset');
    await sleep(300);
    s = await read();
    assert.deepEqual([s.screens, s.slider, s.sso, s.annual], ['22', '22', true, 'true']);
    assert.equal(s.note, start.note);
    assert.equal(await page.evaluate(() => document.getElementById('fw-quote-yodeck').value), '');
    assert.equal(await page.evaluate(() => document.getElementById('fw-more').open), false);
    // Nothing typed reached the address bar or storage.
    assert.equal(s.url, srv.base + '/pricing');
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => !/^st_(touch|signup)/.test(k)).length), 0);
    assert.deepEqual(problems, []);
  } finally { await page.close(); }
});
