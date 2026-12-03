'use strict';

/*
 * Slides editor: the photo, video and audio pickers list the WHOLE library, not its newest page
 * (#1068), in a real headless Chrome against a real server.
 *
 * The editor used to ask `/content?type=image&limit=500`, one page at the server's maximum: a photo
 * older than the newest 500 could not be picked, and a slide that used one showed "none" in the
 * editor while its screens played it. What is pinned:
 *
 *   - the list pages past 500 (api.getAllContent, as the playlist picker does since #417);
 *   - past getAllContent's ceiling (5,000) the editor SAYS the list was cut;
 *   - a file the deck uses that is beyond the ceiling is still named in its picker, fetched by id.
 *
 * The library is inserted straight into the database (as playlist-picker-paging.test.js does):
 * this is about the listing, not about upload.
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

// 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const OLD = 5100;   // beyond getAllContent's ceiling of 5,000, and far beyond one page of 500

let browser, srv;
const errors = [];
before(async () => { if (SKIP) return; browser = await launch(); srv = await startServer('slides-paging'); });
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

test('slide editor: photo pickers page the whole library and name a used file beyond the list', { skip: SKIP }, async () => {
  // One real upload, the newest file, which also tells us the workspace.
  const f = path.join(os.tmpdir(), 'fresh-upload.png');
  fs.writeFileSync(f, PNG);
  let fresh;
  try { fresh = await srv.upload(f, 'image/png'); } finally { fs.unlinkSync(f); }

  const Database = require('better-sqlite3');
  const raw = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'));
  const ids = [];
  try {
    const ws = raw.prepare('SELECT workspace_id FROM content WHERE id = ?').get(fresh.id).workspace_id;
    const ins = raw.prepare(`INSERT INTO content (id, workspace_id, filename, filepath, mime_type, file_size, created_at, is_active)
                             VALUES (?, ?, ?, ?, 'image/png', 68, ?, 1)`);
    // Oldest first: img-0000 is the oldest, so a newest-first list drops the low numbers.
    raw.transaction(() => {
      for (let i = 0; i < OLD; i++) {
        const id = crypto.randomUUID();
        ids.push(id);
        ins.run(id, ws, `img-${String(i).padStart(4, '0')}.png`, `${id}.png`, 1700000000 + i);
      }
    })();
  } finally { raw.close(); }
  const oldest = ids[0];        // beyond the 5,000 newest: not in any list
  const deep = ids[150];        // in the list only if it was paged past 500

  const motion = { animation: 'none', delay: 0, duration: 0.6 };
  const deck = await srv.api('POST', '/slide-decks', { name: 'Big library', doc: {
    aspect: '16:9',
    slides: [{
      name: 'One', dwell_sec: 10,
      template: {
        background: '#102030', background_content_id: oldest, background_dim: 0.35,
        elements: [{ slot: 'pic', kind: 'image', content_id: deep, fit: 'cover', box: { x: 50, y: 40, w: 40, h: 40 }, style: {}, motion }],
      },
      fields: {},
    }],
  } });

  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.setViewport({ width: 1440, height: 1200 });
    await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
    await page.evaluate((tok) => { localStorage.setItem('token', tok); localStorage.setItem('rd_onboarded', '1'); localStorage.setItem('rd_lang', 'en'); }, srv.token);
    await page.goto(`${srv.base}/app#/slides`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });

    // Past the ceiling the editor says so.
    assert.ok(await waitFor(() => page.evaluate(() => document.body.innerText.includes('only the newest 5000 files are listed')), 30000, 150),
      'the editor says the list was cut');

    assert.ok(await waitFor(() => page.evaluate((id) => {
      const b = [...document.querySelectorAll('[data-open]')].find((x) => x.dataset.open === id);
      if (b) { b.click(); return true; }
      return false;
    }, deck.id), 15000, 150), 'the deck opened');

    // Content tab, the photo element: a file 150 deep in a 5,101-item library, so past one page.
    await waitFor(() => page.$('#layers [data-el="0"]').then(Boolean), 15000, 100);
    await page.click('#layers [data-el="0"]');
    await page.click('.tabBtn[data-tab="content"]');
    assert.ok(await waitFor(() => page.$eval('#pImg', (s) => s.value).then((v) => v === deep).catch(() => false), 10000, 100),
      'the element photo is selected, although it is older than the newest 500');
    assert.equal(await page.$eval('#pImg', (s) => s.selectedOptions[0].textContent), 'img-0150.png');
    const count = await page.$eval('#pImg', (s) => s.options.length);
    assert.ok(count > 500, `more than one page is listed: ${count} options`);

    // Slide tab: the background photo is beyond the ceiling, and still named (fetched by id).
    await page.click('.tabBtn[data-tab="slide"]');
    assert.ok(await waitFor(() => page.$eval('#sBgImg', (s) => s.value).then((v) => v === oldest).catch(() => false), 10000, 100),
      'the background photo the deck uses is selected');
    assert.equal(await page.$eval('#sBgImg', (s) => s.selectedOptions[0].textContent), 'img-0000.png');

    // Saving keeps both.
    await page.$eval('#sName', (el) => { el.value = 'One saved'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click('#saveBtn');
    const saved = await waitFor(async () => {
      const d = await srv.api('GET', `/slide-decks/${deck.id}`);
      return d.doc.slides[0].name === 'One saved' ? d : null;
    }, 10000, 150);
    assert.ok(saved, 'saved');
    assert.equal(saved.doc.slides[0].template.background_content_id, oldest);
    assert.equal(saved.doc.slides[0].template.elements[0].content_id, deep);
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    await page.close();
  }
});
