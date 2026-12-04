'use strict';

/*
 * Slides editor: the media pickers (photo, video, voiceover, music) browse the Content library by
 * folder (components/folder-select.js), in a real headless Chrome against a real server.
 *
 * What is pinned:
 *
 *   - an existing deck, saved before the pickers existed, opens unchanged: each field shows the file
 *     it names, with its folder;
 *   - a saved id that is not in the list (a deleted file) shows "File not available" and is KEPT
 *     through a save, so the slide goes on playing what it played;
 *   - folders, nested folders and "No folder" are offered, and what is picked is what is saved;
 *   - Delete pressed inside a picker does not delete the selected slide element;
 *   - leaving the view takes the pickers' document listeners with it.
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SKIP, sleep, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

// 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let browser, srv, uploadDir;
const errors = [];
// A directory of this suite's own: other suites upload files with the same names (snow-banner.png),
// and a shared temp folder lets one suite delete the other's file while both run in parallel.
before(async () => {
  if (SKIP) return;
  uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slides-media-pickers-'));
  browser = await launch(); srv = await startServer('slides-media-pickers');
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
  if (uploadDir) fs.rmSync(uploadDir, { recursive: true, force: true });
});

async function uploadPng(name) {
  const f = path.join(uploadDir, name);
  fs.writeFileSync(f, PNG);
  try { return await srv.upload(f, 'image/png'); } finally { fs.unlinkSync(f); }
}

const field = (selectId) => `#${selectId} + .fsel`;

test('slide media pickers: folders, old decks unchanged, missing files kept', { skip: SKIP }, async () => {
  // Content: Campaigns › Winter (nested) holds snow-banner.png; loose-file.png is unfiled; a third
  // photo is used by the deck and then deleted.
  const fCamp = await srv.api('POST', '/folders', { name: 'Campaigns' });
  const fWinter = await srv.api('POST', '/folders', { name: 'Winter', parent_id: fCamp.id });
  const snow = await uploadPng('snow-banner.png');
  const loose = await uploadPng('loose-file.png');
  const gone = await uploadPng('gone-photo.png');
  await srv.api('PUT', `/content/${snow.id}`, { folder_id: fWinter.id });

  // A deck in the format every existing deck has: ids only, no folders.
  const motion = { animation: 'none', delay: 0, duration: 0.6 };
  const deck = await srv.api('POST', '/slide-decks', { name: 'Old deck', doc: {
    aspect: '16:9', music: 'missing-music-id', music_volume: 0.4,
    slides: [{
      name: 'Lobby', dwell_sec: 10,
      template: {
        background: '#102030', background_content_id: snow.id, background_dim: 0.35,
        background_video_content_id: 'missing-video-id',
        audio: { vo: 'missing-voice-id', vo_volume: 1 },
        elements: [
          { slot: 'head', kind: 'head', box: { x: 8, y: 10, w: 60 }, style: { color: '#ffffff', size_cqw: 5, weight: 700 }, motion },
          { slot: 'pic', kind: 'image', content_id: gone.id, fit: 'cover', box: { x: 50, y: 40, w: 40, h: 40 }, style: {}, motion },
        ],
      },
      fields: { head: 'Welcome' },
    }],
  } });
  await srv.api('DELETE', `/content/${gone.id}`);

  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.setViewport({ width: 1440, height: 1300 });
    // Count the live `mousedown` listeners on document (added minus removed).
    await page.evaluateOnNewDocument(() => {
      window.__docDown = 0;
      const add = Document.prototype.addEventListener;
      const rem = Document.prototype.removeEventListener;
      Document.prototype.addEventListener = function (type, ...rest) { if (this === document && type === 'mousedown') window.__docDown += 1; return add.call(this, type, ...rest); };
      Document.prototype.removeEventListener = function (type, ...rest) { if (this === document && type === 'mousedown') window.__docDown -= 1; return rem.call(this, type, ...rest); };
    });
    await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
    await page.evaluate((tok) => { localStorage.setItem('token', tok); localStorage.setItem('rd_onboarded', '1'); localStorage.setItem('rd_lang', 'en'); }, srv.token);
    await page.goto(`${srv.base}/app#/slides`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    assert.ok(await waitFor(() => page.evaluate((id) => {
      const b = [...document.querySelectorAll('[data-open]')].find((x) => x.dataset.open === id);
      if (b) { b.click(); return true; }
      return false;
    }, deck.id), 15000, 150), 'the deck opened');

    const valueOf = (selectId) => page.$eval(`${field(selectId)} .fsel-value`, (el) => el.textContent);
    const placeOf = (selectId) => page.$eval(`${field(selectId)} .fsel-place`, (el) => el.textContent);
    const chips = (selectId) => page.$$eval(`${field(selectId)} .fsel-chip`, (cs) => cs.map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
    const rows = (selectId) => page.$$eval(`${field(selectId)} .fsel-row .fsel-label`, (rs) => rs.map((r) => r.textContent));
    const clickChip = (selectId, label) => page.$$eval(`${field(selectId)} .fsel-chip`, (cs, l) => {
      const c = cs.find((x) => x.textContent.trim().startsWith(l)); if (!c) throw new Error('no chip ' + l); c.click();
    }, label);
    const clickRow = (selectId, label) => page.$$eval(`${field(selectId)} .fsel-row`, (rs, l) => {
      const r = rs.find((x) => x.querySelector('.fsel-label').textContent === l); if (!r) throw new Error('no row ' + l); r.click();
    }, label);

    // --- the deck bar: the music bed names a file that is not there
    assert.ok(await waitFor(() => page.$(field('deckMusic')).then(Boolean), 15000, 100), 'the music field is browsable');
    assert.equal(await valueOf('deckMusic'), 'File not available');
    assert.equal(await page.$eval('#deckMusic', (s) => s.value), 'missing-music-id', 'the id stays in the select');
    // The visible button carries the field's name, not only its value (aria-labelledby: label, then itself).
    const nameOf = (selectId) => page.$eval(`${field(selectId)} .fsel-trigger`, (b) => (b.getAttribute('aria-labelledby') || '')
      .split(/\s+/).filter(Boolean).map((i) => document.getElementById(i).textContent.replace(/\s+/g, ' ').trim()).join(', '));
    assert.match(await nameOf('deckMusic'), /^Music, .*File not available/);

    // --- Slide tab: background photo, background video, voiceover
    await page.click('.tabBtn[data-tab="slide"]');
    assert.ok(await waitFor(() => page.$(field('sBgImg')).then(Boolean), 5000, 50), 'the photo field is browsable');
    assert.equal(await valueOf('sBgImg'), 'snow-banner.png', 'an old deck shows its photo');
    assert.match(await placeOf('sBgImg'), /Winter/, 'with its folder');
    assert.equal(await valueOf('sBgVid'), 'File not available');
    assert.equal(await valueOf('sVo'), 'File not available');
    const voLabel = await page.$eval('label[for="sVo"]', (l) => l.textContent.trim());
    assert.ok((await nameOf('sVo')).startsWith(voLabel + ', '), 'the voiceover button is named by its row label');
    assert.equal(await page.$eval('#sBgImg', (s) => s.hidden), true, 'the plain select is hidden');

    await page.$eval(`${field('sBgImg')} .fsel-trigger`, (b) => b.click());
    const c0 = await chips('sBgImg');
    assert.ok(c0.some((c) => /^All 2$/.test(c)), `All (2 photos; the deleted one is not offered): ${c0}`);
    assert.ok(c0.some((c) => /^Campaigns 1$/.test(c)), 'a parent folder counts its subtree');
    assert.ok(c0.some((c) => /^No folder 1$/.test(c)));
    await clickChip('sBgImg', 'Campaigns');
    assert.deepEqual(await rows('sBgImg'), ['snow-banner.png']);
    await clickChip('sBgImg', 'All');
    await clickChip('sBgImg', 'No folder');
    await clickRow('sBgImg', 'loose-file.png');
    // Picking repaints the panel, so the field is a new one.
    assert.ok(await waitFor(() => valueOf('sBgImg').then((v) => v === 'loose-file.png').catch(() => false), 5000, 50), 'the pick is shown');
    assert.equal(await page.$eval('#sBgImg', (s) => s.value), loose.id);

    // --- Content tab: the photo element names the deleted file
    await page.click('#layers [data-el="1"]');
    await page.click('.tabBtn[data-tab="content"]');
    assert.ok(await waitFor(() => page.$(field('pImg')).then(Boolean), 5000, 50), 'the element photo field is browsable');
    assert.equal(await valueOf('pImg'), 'File not available');
    assert.equal(await page.$eval('#pImg', (s) => s.value), gone.id);

    // Delete inside the picker moves through the list; it must not delete the selected element.
    await page.$eval(`${field('pImg')} .fsel-trigger`, (b) => b.click());
    await page.focus(`${field('pImg')} .fsel-row`);
    await page.keyboard.press('Delete');
    await page.keyboard.press('Escape');
    await sleep(200);
    assert.equal(await page.$$eval('#layers [data-el]', (b) => b.length), 2, 'both elements are still there');

    // --- save: the pick is stored, every id that could not be shown is kept
    await page.click('#saveBtn');
    const saved = await waitFor(async () => {
      const d = await srv.api('GET', `/slide-decks/${deck.id}`);
      return d.doc.slides[0].template.background_content_id === loose.id ? d : null;
    }, 10000, 150);
    assert.ok(saved, 'Save stored the picked photo');
    const tpl = saved.doc.slides[0].template;
    assert.equal(tpl.background_video_content_id, 'missing-video-id');
    assert.equal(tpl.audio.vo, 'missing-voice-id');
    assert.equal(tpl.elements.length, 2);
    assert.equal(tpl.elements[1].content_id, gone.id, 'the element keeps the deleted file id');
    assert.equal(saved.doc.music, 'missing-music-id');

    // --- leaving the view removes the pickers' document listeners; coming back does not add to them.
    const visit = async () => {
      await page.evaluate(() => { location.hash = '#/'; });
      await waitFor(() => page.$('#deckMusic').then((m) => !m), 20000);
      await page.evaluate(() => { location.hash = '#/slides'; });
      assert.ok(await waitFor(() => page.$(field('deckMusic')).then(Boolean), 20000), 'slides editor back');
      await sleep(200);
      return page.evaluate(() => window.__docDown);
    };
    const first = await visit();
    const third = (await visit(), await visit());
    assert.equal(third, first, `document mousedown listeners: ${first} after one return, ${third} after three`);
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    await page.close();
  }
});
