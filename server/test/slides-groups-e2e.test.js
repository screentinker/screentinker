'use strict';

/*
 * Slides editor: element groups, in a real headless Chrome against a real server.
 *
 *   - select two elements, Ctrl+G: they are saved with one shared `group`
 *   - a click on one member selects the whole group, and a drag moves both (not the third)
 *   - Alt+click picks one member alone; the layer list marks grouped elements
 *   - Ctrl+D on a group makes a NEW group (the copies never move with the originals)
 *   - Ctrl+Shift+G takes the group apart, and the save drops the key
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser, page;
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (SKIP) return;
  srv = await startServer('slides-groups');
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

const center = (i) => page.evaluate((k) => {
  const n = document.querySelector(`#stage > [data-ei="${k}"]`);
  const r = n.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}, i);
const selected = () => page.evaluate(() => [...document.querySelectorAll('#stage > [data-ei]')]
  .map((n, k) => (/solid|dashed/.test(n.style.outline || '') ? k : -1)).filter((k) => k >= 0));
/* Near the top-left corner: a duplicate lands 2% down and right ON TOP of its original, so the
 * centre of the original is covered by the copy and only this corner is still the original. */
const corner = (i) => page.evaluate((k) => {
  const r = document.querySelector(`#stage > [data-ei="${k}"]`).getBoundingClientRect();
  return { x: r.left + 4, y: r.top + 4 };
}, i);
async function click(i, mods = []) {
  const pt = await corner(i);
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.click(pt.x, pt.y);
  for (const m of mods) await page.keyboard.up(m);
  await sleep(150);
}
async function keys(combo) {
  for (const k of combo) await page.keyboard.down(k);
  for (const k of [...combo].reverse()) await page.keyboard.up(k);
  await sleep(150);
}
async function save(deckId, until) {
  await page.click('#saveBtn');
  const got = await waitFor(async () => {
    const d = await srv.api('GET', `/slide-decks/${deckId}`);
    const els = d.doc.slides[0].template.elements;
    return until(els) ? els : null;
  }, 10000, 150);
  assert.ok(got, 'the save reached the server');
  await sleep(400);
  return got;
}

describe('Slides editor: element groups', { skip: SKIP }, () => {
  test('group, select as one, drag as one, Alt+click one, duplicate, ungroup', async () => {
    const box = (x, y, color) => ({ kind: 'box', box: { x, y, w: 14, h: 14 }, style: { color } });
    const deck = await srv.api('POST', '/slide-decks', { name: 'Groups', doc: { aspect: '16:9', slides: [{
      name: 'S1', dwell_sec: 10,
      template: { background: '#000000', elements: [
        { slot: 'a', ...box(5, 5, '#ff0000') }, { slot: 'b', ...box(30, 5, '#00ff00') }, { slot: 'c', ...box(60, 55, '#0000ff') },
      ] },
      fields: {},
    }] } });

    await page.goto(`${srv.base}/app#/slides`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    assert.ok(await waitFor(() => page.evaluate((id) => {
      const b = [...document.querySelectorAll('[data-open]')].find((x) => x.dataset.open === id);
      if (b) { b.click(); return true; }
      return false;
    }, deck.id), 15000, 150), 'the deck opened');
    assert.ok(await waitFor(() => page.evaluate(() => document.querySelectorAll('#stage > [data-ei]').length === 3), 15000, 150));

    // Group A and B.
    await click(0);
    await click(1, ['Shift']);
    assert.deepEqual(await selected(), [0, 1]);
    await keys(['Control', 'g']);
    let els = await save(deck.id, (e) => e[0].group && e[1].group);
    assert.equal(els[0].group, els[1].group, 'one shared group id');
    assert.ok(!els[2].group, 'the third is not in it');
    assert.equal(await page.evaluate(() => (document.querySelector('#layers').textContent.match(/⧉/g) || []).length), 2,
      'the layer list marks both members');

    // A click on one member selects the group.
    await keys(['Escape']);
    assert.deepEqual(await selected(), []);
    await click(1);
    assert.deepEqual(await selected(), [0, 1], 'a click on B selects A and B');

    // A drag moves both, not C.
    const before = els.map((e) => ({ ...e.box }));
    const pt = await center(0);
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.down();
    for (let s = 1; s <= 8; s++) { await page.mouse.move(pt.x + (60 * s) / 8, pt.y + (40 * s) / 8); await sleep(15); }
    await sleep(100);
    await page.mouse.up();
    await sleep(150);
    els = await save(deck.id, (e) => e[0].box.x !== before[0].x);
    assert.ok(els[0].box.x > before[0].x && els[1].box.x > before[1].x, 'A and B moved right');
    assert.ok(Math.abs((els[0].box.x - before[0].x) - (els[1].box.x - before[1].x)) < 0.05, 'by the same amount');
    assert.deepEqual(els[2].box, before[2], 'C did not move');

    // Alt+click picks one member alone.
    await keys(['Escape']);
    await click(1, ['Alt']);
    assert.deepEqual(await selected(), [1], 'Alt+click selects only B');

    // Duplicate the group: the copies form a new group of their own.
    await keys(['Escape']);
    await click(0);
    await keys(['Control', 'd']);
    els = await save(deck.id, (e) => e.length === 5);
    assert.ok(els[3].group && els[3].group === els[4].group, 'the copies share a group');
    assert.notEqual(els[3].group, els[0].group, 'a new group, not the original one');

    // Ungroup the original.
    await keys(['Escape']);
    await click(0);
    await keys(['Control', 'Shift', 'G']);
    els = await save(deck.id, (e) => !e[0].group && !e[1].group);
    assert.ok(!('group' in els[0]) && !('group' in els[1]), 'the key is gone from the saved deck');
    assert.ok(els[3].group, 'the copies keep their own group');
    await keys(['Escape']);
    await click(0);
    assert.deepEqual(await selected(), [0], 'after ungroup a click selects one element');

    assert.deepEqual(errors, [], 'no page errors');
  });
});
