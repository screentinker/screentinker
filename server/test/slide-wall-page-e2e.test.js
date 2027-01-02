'use strict';
/*
 * "One big TV" on the wall page, clicked through in real Chrome against a real server: a screen that cannot is named and
 * the switch goes back, two that can are switched, and "New slide deck for this wall" opens the editor on a canvas of
 * the wall's own shape with the screens drawn on it. Set WALL_SHOTS to a folder for pictures.
 */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { SKIP, waitFor, startServer, launch, playerPage, player } = require('./helpers/web-player-e2e');
let srv, browser, page;
const errors = [], SHOTS = process.env.WALL_SHOTS;
before(async () => {
  if (SKIP) return;
  srv = await startServer('slidewallpage'); browser = await launch(); page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1500 });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((tok) => { localStorage.setItem('token', tok); localStorage.setItem('rd_onboarded', '1'); }, srv.token);
});
after(async () => { try { if (browser) await browser.close(); } catch { /* */ } if (srv) srv.stop(); });
const openWall = async (id) => { await page.goto(`${srv.base}/app#/wall/${id}`, { waitUntil: 'domcontentloaded' }); await page.reload({ waitUntil: 'networkidle2' }); return waitFor(() => page.$('#wallOneTv'), 15000); };
const state = () => page.evaluate(() => ({ on: document.getElementById('wallOneTv').checked, warn: document.getElementById('wallOneTvWarn').textContent }));
const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, n + '.png') }); };

describe('the wall page: one big TV', { skip: SKIP }, () => {
  test('an unsupported screen is named, supported ones switch, and the deck has the wall for a canvas', { timeout: 150000 }, async () => {
    const a = await srv.webPlayerDisplay('Left'), b = await srv.webPlayerDisplay('Right'), old = await srv.webPlayerDisplay('Old player');   // paired, never connected: declares nothing
    for (const d of [a, b]) {
      const p = await playerPage(await browser.createBrowserContext());
      await p.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      assert.ok(await waitFor(() => player(p, 'socket && socket.connected && !!config.deviceId'), 30000));
    }
    const wall = await srv.api('POST', '/walls', { name: 'Lobby wall', grid_cols: 2, grid_rows: 1 });
    const put = (ds) => srv.api('PUT', `/walls/${wall.id}/devices`, { devices: ds.map((d, i) => ({ device_id: d.id, grid_col: i, grid_row: 0, canvas_x: i * 960, canvas_y: 0, canvas_width: 960, canvas_height: 540 })) });
    const sync = async () => (await srv.api('GET', '/walls')).find((w) => w.id === wall.id).slide_sync;

    await put([a, old]);
    assert.ok(await openWall(wall.id), 'the wall page');
    assert.ok(await waitFor(async () => /Old player/.test((await state()).warn), 15000), 'names the screen that cannot');
    assert.ok(!/Left/.test((await state()).warn));
    await page.click('#wallOneTv');
    assert.ok(await waitFor(async () => !(await state()).on, 10000), 'the switch goes back');
    assert.equal(Number(await sync()), 0);
    await shot('page-unsupported');

    await put([a, b]);
    await openWall(wall.id);
    assert.equal((await state()).warn.trim(), '');
    await page.click('#wallOneTv');
    assert.ok(await waitFor(async () => Number(await sync()) === 1, 10000), 'saved');
    assert.ok((await state()).on);
    await shot('page-on');

    await page.evaluate(() => document.getElementById('wallDeckBtn').click());
    assert.ok(await waitFor(() => page.evaluate(() => /#\/slides/.test(location.hash) && !!document.querySelector('#stage')), 15000), 'the editor opened');
    assert.ok(await waitFor(() => page.evaluate(() => document.querySelectorAll('.sl-wall-screen').length === 2), 10000), 'both screens are drawn on the canvas');
    const r = await page.evaluate(() => { const s = document.querySelector('#stage').getBoundingClientRect(), e = [...document.querySelectorAll('.sl-wall-screen')].map((x) => x.getBoundingClientRect()); return { shape: s.width / s.height, seam: (e[1].left - s.left) / s.width, over: e[1].right - s.right }; });
    assert.ok(Math.abs(r.shape - 32 / 9) < 0.05, `canvas shape ${r.shape}`);
    assert.ok(Math.abs(r.seam - 0.5) < 0.01, `seam ${r.seam}`);
    await shot('editor');
    assert.deepEqual(errors, []);
  });
});
