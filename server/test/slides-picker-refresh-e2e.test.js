'use strict';

/*
 * Slides editor: a file uploaded after the Slides view was first opened is in its pickers when the
 * operator comes back to it, without a browser refresh (#1148). Real headless Chrome, real server.
 *
 * The editor used to load its media list once per page load (only while it was still null), so
 * Slides, then Content and an upload, then Slides again, showed every image except the new one.
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

// 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let browser, srv;
const errors = [];
before(async () => { if (SKIP) return; browser = await launch(); srv = await startServer('slides-picker-refresh'); });
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

async function uploadPng(name) {
  const f = path.join(os.tmpdir(), `${process.pid}-${name}`);
  fs.writeFileSync(f, PNG);
  try { return await srv.upload(f, 'image/png'); } finally { fs.unlinkSync(f); }
}

test('slide editor: an image uploaded after Slides was opened is in the picker on the next visit', { skip: SKIP }, async () => {
  const first = await uploadPng('first-logo.png');
  const motion = { animation: 'none', delay: 0, duration: 0.6 };
  const deck = await srv.api('POST', '/slide-decks', { name: 'Logo deck', doc: {
    aspect: '16:9',
    slides: [{
      name: 'One', dwell_sec: 10,
      template: {
        background: '#102030',
        elements: [{ slot: 'pic', kind: 'image', content_id: first.id, fit: 'contain', box: { x: 10, y: 10, w: 30, h: 30 }, style: {}, motion }],
      },
      fields: {},
    }],
  } });

  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const pickerIds = () => page.$$eval('#pImg option', (os) => os.map((o) => o.value));
  const openDeck = async () => {
    assert.ok(await waitFor(() => page.evaluate((id) => {
      const b = [...document.querySelectorAll('[data-open]')].find((x) => x.dataset.open === id);
      if (b) { b.click(); return true; }
      return false;
    }, deck.id), 15000, 150), 'the deck opened');
    await waitFor(() => page.$('#layers [data-el="0"]').then(Boolean), 15000, 100);
    await page.click('#layers [data-el="0"]');
    await page.click('.tabBtn[data-tab="content"]');
    assert.ok(await waitFor(() => page.$('#pImg').then(Boolean), 10000, 100), 'the photo picker is shown');
  };
  try {
    await page.setViewport({ width: 1440, height: 1200 });
    await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
    await page.evaluate((tok) => { localStorage.setItem('token', tok); localStorage.setItem('rd_onboarded', '1'); localStorage.setItem('rd_lang', 'en'); }, srv.token);
    await page.goto(`${srv.base}/app#/slides`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });

    // First visit: the editor has loaded its list, and the new file does not exist yet.
    await openDeck();
    assert.ok((await pickerIds()).includes(first.id), 'the first image is listed');
    await page.click('#backBtn');

    // Off to Content, an upload there, and back to Slides in the same page (no reload).
    await page.evaluate(() => { window.location.hash = '#/content'; });
    await waitFor(() => page.evaluate(() => !document.querySelector('#deckArea')), 10000, 100);
    const later = await uploadPng('later-logo.png');
    await page.evaluate(() => { window.location.hash = '#/slides'; });

    await openDeck();
    assert.ok(await waitFor(() => pickerIds().then((ids) => ids.includes(later.id)).catch(() => false), 10000, 100),
      'the image uploaded after Slides was first opened is in the picker');
    assert.ok((await pickerIds()).includes(first.id), 'and the earlier one still is');
    assert.equal(await page.$eval('#pImg', (s) => s.value), first.id, 'the element keeps its own photo');
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    await page.close();
  }
});
