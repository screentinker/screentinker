'use strict';

/*
 * Three small editor fixes, in a real headless Chrome against a real server:
 *
 *   #1128  a text element bound to a field with no value is drawn on the editor canvas as a dimmed
 *          {field} placeholder (on a screen it still shows nothing), so it can be found and placed;
 *          a field that has a value shows the value
 *   #1093  the deck list's Duplicate button makes an unpublished copy and lists it
 *   #1126  the widget preview has a Landscape / Portrait toggle that reshapes the frame, and the
 *          frame stays sandboxed to scripts only
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser, page;
const errors = [];

before(async () => {
  if (SKIP) return;
  srv = await startServer('slides-widgets-small');
  browser = await launch();
  page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  page.on('pageerror', (e) => errors.push(e.message));
  // A "leave without saving?" prompt from the editor must not stall the next test.
  page.on('dialog', (d) => d.accept());
  await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((tok) => {
    localStorage.setItem('token', tok);
    localStorage.setItem('rd_onboarded', '1');
    localStorage.setItem('rd_lang', 'en');
  }, srv.token);
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

describe('Slides editor and widget preview', { skip: SKIP }, () => {
  test('#1128: an unresolved field is a dimmed placeholder on the canvas, a resolved one shows its value', async () => {
    const ds = await srv.api('POST', '/data-sources', { name: 'Menu', slug: 'menu', type: 'table',
      config: { columns: ['key', 'value'], rows: [['soup', 'Tomato']], key_column: 'key' } });
    await srv.api('POST', `/data-sources/${ds.id}/refresh`);
    const deck = await srv.api('POST', '/slide-decks', { name: 'Menu board', doc: { aspect: '16:9', slides: [{
      name: 'S1', dwell_sec: 10,
      template: { background: '#000000', elements: [
        { slot: 'a', kind: 'head', box: { x: 5, y: 10, w: 60 } },
        { slot: 'b', kind: 'head', box: { x: 5, y: 50, w: 60 } },
      ] },
      fields: { a: 'Soup: {{ds:menu.soup}}', b: 'Price: {{ds:menu.price}}' },
    }] } });

    await page.goto(`${srv.base}/app#/slides`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    assert.ok(await waitFor(() => page.evaluate((id) => {
      const b = [...document.querySelectorAll('[data-open]')].find((x) => x.dataset.open === id);
      if (b) { b.click(); return true; }
      return false;
    }, deck.id), 15000, 150), 'the deck opened');

    const canvas = await waitFor(() => page.evaluate(() => {
      const a = document.querySelector('#stage [data-ei="0"]');
      const b = document.querySelector('#stage [data-ei="1"]');
      if (!a || !b) return null;
      const ph = b.querySelector('.sl-unbound');
      return { a: a.textContent, b: b.textContent, ph: ph && ph.textContent, title: ph && ph.title, aPh: !!a.querySelector('.sl-unbound') };
    }), 15000, 150);
    assert.ok(canvas, 'the canvas painted');
    assert.equal(canvas.a, 'Soup: Tomato');
    assert.equal(canvas.aPh, false);
    assert.equal(canvas.b, 'Price: {price}');
    assert.equal(canvas.ph, '{price}');
    assert.match(canvas.title, /menu\.price/);

    // In-place editing shows the stored words, tag and all, not the placeholder.
    await page.evaluate(() => {
      const n = document.querySelector('#stage [data-ei="1"]');
      const r = n.getBoundingClientRect();
      n.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
    });
    assert.ok(await waitFor(() => page.evaluate(() => {
      const n = document.querySelector('#stage [data-ei="1"]');
      return n.dataset.editing === '1' && n.textContent === 'Price: {{ds:menu.price}}' && !n.querySelector('.sl-unbound');
    }), 5000, 100), 'editing shows the raw tag');
    await page.keyboard.press('Escape');
  });

  test('a text edit already open stays open when the visibility rules finish loading', async () => {
    const deck = await srv.api('POST', '/slide-decks', { name: 'Slow load', doc: { aspect: '16:9', slides: [{
      name: 'S1', dwell_sec: 10,
      template: { background: '#000000', elements: [{ slot: 'a', kind: 'head', box: { x: 5, y: 10, w: 60 } }] },
      fields: { a: 'Hello' },
    }] } });
    // Its own page, so the rules are not loaded yet; they are held back until the edit is open.
    const p2 = await browser.newPage();
    try {
      await p2.setViewport({ width: 1440, height: 1000 });
      p2.on('dialog', (d) => d.accept());
      let held = null;
      await p2.setRequestInterception(true);
      p2.on('request', (r) => { if (/slide-vis/.test(r.url()) && !held) held = r; else r.continue(); });
      await p2.goto(`${srv.base}/app#/slides`, { waitUntil: 'domcontentloaded' });
      assert.ok(await waitFor(() => p2.evaluate((id) => {
        const b = [...document.querySelectorAll('[data-open]')].find((x) => x.dataset.open === id);
        if (b) { b.click(); return true; }
        return false;
      }, deck.id), 15000, 150), 'the deck opened');
      assert.ok(await waitFor(() => p2.evaluate(() => !!document.querySelector('#stage [data-ei="0"]')), 15000, 100), 'the canvas painted');
      assert.ok(await waitFor(() => !!held, 5000, 50), 'the rules were asked for');
      const editing = () => p2.evaluate(() => document.querySelector('#stage [data-ei="0"]').dataset.editing === '1');
      await p2.evaluate(() => {
        const n = document.querySelector('#stage [data-ei="0"]');
        const r = n.getBoundingClientRect();
        n.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
      });
      assert.equal(await editing(), true, 'the edit opened');
      const loaded = p2.waitForResponse((r) => /slide-vis/.test(r.url()));
      await held.continue(); await loaded;
      await new Promise((r) => { setTimeout(r, 500); });
      assert.equal(await editing(), true, 'the edit is still open after the rules loaded');
      await p2.keyboard.press('Escape');
    } finally { await p2.close(); }
  });

  test('#1093: Duplicate on the deck list makes and lists an unpublished copy', async () => {
    const deck = await srv.api('POST', '/slide-decks', { name: 'Lobby', doc: { slides: [{ name: 'S1', dwell_sec: 5,
      template: { elements: [] }, fields: {} }] } });
    // Leave the editor the way a person does (the view keeps an open deck across navigation).
    if (await page.$('#backBtn')) await page.click('#backBtn');
    assert.ok(await waitFor(() => page.evaluate((id) => {
      const b = [...document.querySelectorAll('[data-dup]')].find((x) => x.dataset.dup === id);
      if (b && !b.hidden) { b.click(); return true; }
      return false;
    }, deck.id), 15000, 150), 'the Duplicate button is there');
    assert.ok(await waitFor(() => page.evaluate(() =>
      [...document.querySelectorAll('[data-deck-name]')].some((n) => n.textContent === 'Lobby (copy)')), 10000, 150),
    'the copy is listed');
    const decks = await srv.api('GET', '/slide-decks');
    const copy = decks.find((d) => d.name === 'Lobby (copy)');
    assert.ok(copy && copy.id !== deck.id);
    assert.equal(copy.playlist_id, null);
  });

  test('#1126: the widget preview switches between a landscape and a portrait frame', async () => {
    await page.goto(`${srv.base}/app#/widgets`, { waitUntil: 'networkidle2' });
    await page.waitForSelector('#newWidgetBtn');
    await page.click('#newWidgetBtn');
    assert.ok(await waitFor(() => page.evaluate(() => {
      const c = document.querySelector('[data-create-type="clock"]');
      if (c && c.offsetParent) { c.click(); return true; }
      return false;
    }), 10000, 100), 'a clock widget is being created');
    await page.waitForSelector('#previewWidgetBtn', { visible: true });
    await page.click('#previewWidgetBtn');
    await page.waitForSelector('#pvStage');

    const shape = () => page.evaluate(() => {
      const r = document.querySelector('#pvStage').getBoundingClientRect();
      const f = document.querySelector('#pvIframe');
      return { ratio: r.width / r.height, sandbox: f.getAttribute('sandbox'), fills: Math.abs(f.getBoundingClientRect().height - r.height) < 2 };
    });
    const land = await shape();
    assert.ok(Math.abs(land.ratio - 16 / 9) < 0.02, `landscape is 16:9 (got ${land.ratio})`);
    assert.equal(land.sandbox, 'allow-scripts');
    assert.ok(land.fills, 'the frame fills the stage');

    await page.click('#pvPortrait');
    const port = await shape();
    assert.ok(Math.abs(port.ratio - 9 / 16) < 0.02, `portrait is 9:16 (got ${port.ratio})`);
    assert.equal(port.sandbox, 'allow-scripts');

    await page.click('#pvLandscape');
    assert.ok(Math.abs((await shape()).ratio - 16 / 9) < 0.02);
    await page.click('#pvClose');
    assert.deepEqual(errors, []);
  });
});
