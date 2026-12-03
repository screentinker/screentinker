'use strict';

/*
 * #1068: every picker that lists "the library" pages through all of it.
 *
 * GET /content returns 100 rows by default and at most 500 per request, newest first. #417 gave the
 * playlist picker api.getAllContent(); three places still loaded one page:
 *   - the slide editor's Photo, Video, Voiceover and Music fields (newest 500 per kind),
 *   - the widget image picker (newest 500 images),
 *   - the Servers page "Send content" and batch pick (newest 100 files).
 * Older files were missing, search could not find them, and in the slide editor a field holding an
 * older file read "none" (touching it lost the file).
 *
 * Source checks for the three places and the class, then the slide editor in a real headless
 * Chrome with more than 500 images (skips cleanly without Chrome or puppeteer-core).
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

const FE = path.join(__dirname, '..', '..', 'frontend', 'js');
const read = (rel) => fs.readFileSync(path.join(FE, rel), 'utf8');

// A single-page request for the library: a bare `/content`, or `/content?...` with a fixed limit.
const SINGLE_PAGE = /(?:api\.get|API|request)\(\s*[`'"]\/content(?:\?[^`'"]*)?[`'"]/;

test('the slide editor pages each kind through getAllContent', () => {
  const src = read('views/slides.js');
  for (const kind of ['image', 'video', 'audio']) {
    assert.match(src, new RegExp(`api\\.getAllContent\\(\\{ type: '${kind}' \\}\\)`), `${kind} is paged`);
  }
  assert.doesNotMatch(src, SINGLE_PAGE, 'no single-page /content request is left in the slide editor');
  assert.match(src, /library_truncated/, 'a cut list says so');
  assert.match(src, /api\.getContentItem\(id\)/, 'ids the open deck uses but the list lacks are fetched one by one');
});

test('the widget image picker pages through getAllContent and says when the list was cut', () => {
  const src = read('views/widgets.js');
  assert.match(src, /api\.getAllContent\(\{ type: 'image' \}\)/);
  assert.doesNotMatch(src, SINGLE_PAGE, 'no single-page /content request is left in the widget picker');
  assert.match(src, /cpTruncated[\s\S]*library_truncated/, 'a cut list says so, on a line an upload does not clear');
});

test('the Servers page pages through getAllContent in both pickers', () => {
  const src = read('views/servers.js');
  assert.equal((src.match(/api\.getAllContent\(\)/g) || []).length, 2, 'Send content and the batch pick');
  assert.doesNotMatch(src, SINGLE_PAGE, 'no bare /content request is left on the Servers page');
  assert.match(src, /library_truncated/);
});

test('no view lists the library with a single /content request', () => {
  // The class guard, next to the api.getContent() one in playlist-picker-paging.test.js. api.js is
  // where the paging lives, so it is the one file allowed to build /content requests itself.
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.js')) continue;
      const rel = path.relative(FE, full).split(path.sep).join('/');
      if (rel === 'api.js') continue;
      if (SINGLE_PAGE.test(fs.readFileSync(full, 'utf8'))) offenders.push(rel);
    }
  };
  walk(FE);
  assert.deepEqual(offenders, [], 'these list the library one page at a time: use api.getAllContent()');
});

describe('Slides editor with more than 500 images (#1068)', { skip: SKIP }, () => {
  const TOTAL = 520;
  let srv, browser, page, oldestId, oldestName, workspaceId, deckId;
  const errors = [];

  before(async () => {
    srv = await startServer('pickers-paging');
    const me = await srv.api('GET', '/auth/me');
    workspaceId = me.current_workspace_id;
    assert.ok(workspaceId, 'setup: a workspace');
    // Inserted directly: this is about the listing, not about upload. Oldest first, so a single
    // newest-first page of 500 drops the first 20.
    const Database = require('better-sqlite3');
    const raw = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'));
    const ins = raw.prepare(`INSERT INTO content (id, workspace_id, filename, filepath, mime_type, file_size, created_at, is_active)
                             VALUES (?, ?, ?, ?, 'image/png', 1024, ?, 1)`);
    raw.transaction(() => {
      for (let i = 0; i < TOTAL; i++) {
        const id = crypto.randomUUID();
        const name = `photo-${String(i).padStart(3, '0')}.png`;
        if (i === 0) { oldestId = id; oldestName = name; }
        ins.run(id, workspaceId, name, `${crypto.randomUUID()}.png`, 1700000000 + i);
      }
    })();
    raw.close();

    browser = await launch();
    page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 1200 });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
    await page.evaluate((tok) => {
      localStorage.setItem('token', tok);
      localStorage.setItem('rd_onboarded', '1');
    }, srv.token);
  });
  after(async () => {
    try { if (browser) await browser.close(); } catch { /* */ }
    if (srv) srv.stop();
  });

  test('a slide using the oldest image shows it, and the Photo list offers every image', async () => {
    const one = await srv.api('GET', '/content?type=image&limit=500');
    assert.equal(one.length, 500, 'setup: one page is cut at 500');
    assert.ok(!one.some((c) => c.id === oldestId), 'setup: the oldest image is not on that page');

    const deck = await srv.api('POST', '/slide-decks', { name: 'Paging deck', doc: { aspect: '16:9', slides: [{
      name: 'Old photo', dwell_sec: 10,
      template: { background: '#000000', background_content_id: oldestId, elements: [] }, fields: {},
    }] } });

    await page.goto(`${srv.base}/app#/slides`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    assert.ok(await waitFor(() => page.evaluate((id) => {
      const b = [...document.querySelectorAll('[data-open]')].find((x) => x.dataset.open === id);
      if (b) { b.click(); return true; }
      return false;
    }, deck.id), 15000, 150), 'the deck opened');
    assert.ok(await waitFor(() => page.evaluate(() => {
      const b = document.querySelector('#tabs [data-tab="slide"]');
      if (b) { b.click(); return !!document.querySelector('#sBgImg'); }
      return false;
    }), 15000, 150), 'the Slide tab shows the Photo field');

    const picked = await page.evaluate(() => {
      const sel = document.querySelector('#sBgImg');
      return { value: sel.value, text: sel.options[sel.selectedIndex].textContent, count: sel.options.length - 1 };
    });
    assert.equal(picked.value, oldestId, 'the field shows the file the slide uses, not "none"');
    assert.equal(picked.text, oldestName);
    assert.equal(picked.count, TOTAL, 'every image is offered');
    assert.deepEqual(errors, [], 'no page errors');
    deckId = deck.id;
  });

  test('past the 5,000 ceiling the field still shows the file the slide uses, and the editor says the list was cut', async () => {
    assert.ok(deckId, 'setup: the first test made the deck');
    // 4,500 newer images: 5,020 in all, so the paged list stops at 5,000 and the oldest is not in it.
    const Database = require('better-sqlite3');
    const raw = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'));
    const ins = raw.prepare(`INSERT INTO content (id, workspace_id, filename, filepath, mime_type, file_size, created_at, is_active)
                             VALUES (?, ?, ?, ?, 'image/png', 1024, ?, 1)`);
    raw.transaction(() => {
      for (let i = 0; i < 4500; i++) {
        ins.run(crypto.randomUUID(), workspaceId, `newer-${String(i).padStart(4, '0')}.png`, `${crypto.randomUUID()}.png`, 1800000000 + i);
      }
    })();
    raw.close();

    await page.goto(`${srv.base}/app#/slides`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    assert.ok(await waitFor(() => page.evaluate((id) => {
      const b = [...document.querySelectorAll('[data-open]')].find((x) => x.dataset.open === id);
      if (b) { b.click(); return true; }
      return false;
    }, deckId), 30000, 150), 'the deck opened');
    assert.ok(await waitFor(() => page.evaluate(() => {
      const b = document.querySelector('#tabs [data-tab="slide"]');
      if (b) { b.click(); return !!document.querySelector('#sBgImg'); }
      return false;
    }), 15000, 150), 'the Slide tab shows the Photo field');

    const picked = await page.evaluate(() => {
      const sel = document.querySelector('#sBgImg');
      return { value: sel.value, text: sel.options[sel.selectedIndex].textContent, count: sel.options.length - 1 };
    });
    assert.equal(picked.value, oldestId, 'the oldest file was fetched on its own and the field shows it');
    assert.equal(picked.text, oldestName);
    assert.equal(picked.count, 5001, 'the 5,000 listed plus the one the deck uses');
    const said = await page.evaluate(() => document.body.textContent.includes('not all of it is listed here'));
    assert.ok(said, 'the editor says the list was cut');
    assert.deepEqual(errors, [], 'no page errors');
  });
});
