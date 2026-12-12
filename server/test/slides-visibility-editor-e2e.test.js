'use strict';

/*
 * Slides editor: the Condition tab, in a real headless Chrome against a real server, in German.
 *
 *   - the canvas fades an element whose condition does not hold right now (it stays selectable),
 *     and the layer list marks every element that has a condition
 *   - the tab is translated (the dashboard runs in German here) and previews the verdict
 *   - choosing a condition in the tab and saving stores it on the element, cleaned by the server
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
  srv = await startServer('slides-visibility-editor');
  browser = await launch();
  page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1200 });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((tok) => {
    localStorage.setItem('token', tok);
    localStorage.setItem('rd_onboarded', '1');
    localStorage.setItem('rd_lang', 'de');
  }, srv.token);
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

describe('Slides editor: Condition tab', { skip: SKIP }, () => {
  test('the canvas previews conditions, the tab is translated, and a chosen condition is saved', async () => {
    const ds = await srv.api('POST', '/data-sources', { name: 'Raum', slug: 'raum', type: 'table',
      config: { columns: ['key', 'value'], rows: [['status', 'frei']], key_column: 'key' } });
    await srv.api('POST', `/data-sources/${ds.id}/refresh`);
    const deck = await srv.api('POST', '/slide-decks', { name: 'Raumschild', doc: { aspect: '16:9', slides: [{
      name: 'S1', dwell_sec: 10,
      template: { background: '#000000', elements: [
        { slot: 'besetzt', kind: 'head', box: { x: 5, y: 10, w: 60 },
          visible_when: { kind: 'value', field: '{{ds:raum.status}}', op: 'eq', value: 'besetzt' } },
        { slot: 'card', kind: 'box', box: { x: 50, y: 50, w: 30, h: 30 }, style: { color: '#3366ff' } },
      ] },
      fields: { besetzt: 'BESETZT' },
    }] } });

    await page.goto(`${srv.base}/app#/slides`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    assert.ok(await waitFor(() => page.evaluate((id) => {
      const b = [...document.querySelectorAll('[data-open]')].find((x) => x.dataset.open === id);
      if (b) { b.click(); return true; }
      return false;
    }, deck.id), 15000, 150), 'the deck opened');

    // The canvas: "BESETZT" does not hold (status is "frei"), so it is faded, not removed.
    assert.ok(await waitFor(() => page.evaluate(() => {
      const n = document.querySelector('#stage [data-ei="0"]');
      return n && n.dataset.visHidden === '1' && n.style.filter.includes('opacity');
    }), 15000, 150), 'the element whose condition does not hold is faded on the canvas');
    assert.equal(await page.evaluate(() => document.querySelector('#stage [data-ei="1"]').dataset.visHidden), '0');
    assert.equal(await page.evaluate(() => document.querySelectorAll('#layers [title]').length), 1, 'one layer is marked');

    // The tab, in German (from de.js, so a translation change is a test change too). #1183 renamed it
    // "Condition and tap" in English when the tab gained tap actions.
    const tabLabel = await page.evaluate(() => document.querySelector('.tabBtn[data-tab="when"]').textContent.trim());
    assert.equal(tabLabel, 'Bedingung und Tippen');
    await page.click('.tabBtn[data-tab="when"]');
    assert.ok(await waitFor(() => page.evaluate(() => /ausgeblendet/.test((document.querySelector('#wStatus') || {}).textContent || '')), 5000, 100),
      'the preview says the element is hidden right now');
    const preview = await page.evaluate(() => document.querySelector('#wValues').textContent);
    assert.match(preview, /raum\.status = frei/);

    // Give the panel a condition: the second element, "only on these days" (starts on Mon-Fri).
    await page.click('#layers [data-el="1"]');
    await page.waitForSelector('#wKind');
    await page.select('#wKind', 'days');
    assert.ok(await waitFor(() => page.evaluate(() => document.querySelectorAll('#wDays [data-day]:checked').length === 5), 3000, 50));
    // Untick Monday, then save.
    await page.click('#wDays [data-day="1"]');
    await page.click('#saveBtn');
    const saved = await waitFor(async () => {
      const d = await srv.api('GET', `/slide-decks/${deck.id}`);
      const e = d.doc.slides[0].template.elements[1];
      return e && e.visible_when && e.visible_when.days && e.visible_when.days.length === 4 ? e.visible_when : null;
    }, 10000, 200);
    assert.deepEqual(saved, { kind: 'days', days: [2, 3, 4, 5], missing: 'hide' });
    assert.deepEqual(errors, []);
  });
});
