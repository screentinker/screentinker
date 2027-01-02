'use strict';
/*
 * Slides editor, Motion tab, in a real headless Chrome against a real server: choosing a move and a
 * text effect previews it on the canvas, leaves the canvas as plain editable text, and is saved.
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser, page;
const errors = [];
before(async () => {
  if (SKIP) return;
  srv = await startServer('slides-motion');
  browser = await launch();
  page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1200 });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((tok) => { localStorage.setItem('token', tok); localStorage.setItem('rd_onboarded', '1'); }, srv.token);
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

test('moves and text effects are chosen, previewed and saved', { skip: SKIP }, async () => {
  const deck = await srv.api('POST', '/slide-decks', { name: 'Motion', doc: { aspect: '16:9', slides: [{
    name: 'S1', dwell_sec: 10,
    template: { background: '#000000', elements: [{ slot: 'a', kind: 'head', box: { x: 5, y: 20, w: 90 }, style: { color: '#ffffff', size_cqw: 8 } }] },
    fields: { a: 'Big news' },
  }] } });
  await page.goto(`${srv.base}/app#/slides`, { waitUntil: 'networkidle2' });
  await page.reload({ waitUntil: 'networkidle2' });
  const click = (sel) => waitFor(() => page.evaluate((s) => { const n = document.querySelector(s); if (n) n.click(); return !!n; }, sel), 15000, 100);
  assert.ok(await click(`[data-open="${deck.id}"]`), 'the deck opened');
  assert.ok(await waitFor(() => page.$('#stage > [data-ei="0"]'), 10000, 100));
  // A late font or panel can move the canvas between measuring and clicking: pick the element again until it is selected.
  assert.ok(await waitFor(async () => {
    const r = await page.evaluate(() => { const b = document.querySelector('#stage > [data-ei="0"]').getBoundingClientRect(); return { x: b.left + 5, y: b.top + 5 }; });
    await page.mouse.click(r.x, r.y);
    await page.evaluate(() => document.querySelector('[data-tab="motion"]')?.click());
    return page.$('#mAnim');
  }, 20000, 250), 'the element is selected and its Motion tab open');
  await page.select('#mAnim', 'flyL');
  await page.select('#mEase', 'overshoot');
  await page.select('#mText', 'letters');
  const mid = await page.evaluate(() => { const n = document.querySelector('#stage > [data-ei="0"]');
    return { text: n.textContent, moving: [...n.querySelectorAll('span')].filter((s) => s.style.animationName === 'st-fly-l').length }; });
  assert.deepEqual(mid, { text: 'Big news', moving: 7 });
  assert.ok(await waitFor(() => page.evaluate(() => !document.querySelector('#stage > [data-ei="0"] span')), 6000, 100), 'plain text again after the preview');
  await page.select('#mText', 'count');
  await page.select('#mText', 'wheel');
  await page.select('#mText', 'words');
  await page.select('#xAnim', 'spin');
  await page.click('#saveBtn');
  const saved = await waitFor(async () => {
    const e = (await srv.api('GET', `/slide-decks/${deck.id}`)).doc.slides[0].template.elements[0];
    return e.text_fx ? e : null;
  }, 10000, 150);
  assert.equal(saved.motion.animation, 'flyL');
  assert.equal(saved.motion.easing, 'overshoot');
  assert.deepEqual(saved.text_fx, { type: 'words', spread: 0.5 });
  assert.equal(saved.exit.animation, 'spin');
  assert.deepEqual(errors, []);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});
