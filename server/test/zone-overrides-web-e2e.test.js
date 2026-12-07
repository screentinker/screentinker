'use strict';

/*
 * #1094 zone overrides in a real headless Chrome: the web player draws the override in its zone
 * while the other zone keeps the shared playlist, and the dashboard's Zones card on the screen page
 * sets and clears it (the player follows each change without a reload).
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SKIP, sleep, waitFor, startServer, launch, playerPage, player } = require('./helpers/web-player-e2e');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');

let srv, browser;
before(async () => {
  if (SKIP) return;
  srv = await startServer('zoneovr');
  browser = await launch([]);
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

async function image(name) {
  const f = path.join(os.tmpdir(), `st-zo-${process.pid}-${name}`);
  fs.writeFileSync(f, PNG);
  try { return await srv.upload(f, 'image/png'); } finally { try { fs.unlinkSync(f); } catch { /* */ } }
}
// The plain layout renderer draws one .zone per layout zone, in the layout's order (no id on it).
const ZONE_INDEX = { Video: 0, Offers: 1 };
const zoneImg = (page, name) => player(page, `(() => {
  const z = document.querySelectorAll('#playerContainer > .zone')[${ZONE_INDEX[name]}];
  const i = z && z.querySelector('img');
  return i ? i.src : null;
})()`);

describe('zone overrides in the browser', { skip: SKIP }, () => {
  test('the player draws the override in its zone; the dashboard Zones card sets and clears it', async () => {
    const d = await srv.webPlayerDisplay('Store 12');
    const [shared, offers, region] = [await image('shared.png'), await image('offers.png'), await image('region.png')];
    const L = await srv.api('POST', '/layouts', { name: 'Corporate', zones: [
      { name: 'Video', x_percent: 0, y_percent: 0, width_percent: 70, height_percent: 100 },
      { name: 'Offers', x_percent: 70, y_percent: 0, width_percent: 30, height_percent: 100 }] });
    const zid = (n) => L.zones.find((z) => z.name === n).id;
    const P = await srv.api('POST', '/playlists', { name: 'Corporate' });
    await srv.api('POST', `/playlists/${P.id}/items`, { content_id: shared.id, zone_id: zid('Video'), duration_sec: 30 });
    await srv.api('POST', `/playlists/${P.id}/items`, { content_id: offers.id, zone_id: zid('Offers'), duration_sec: 30 });
    await srv.api('POST', `/playlists/${P.id}/publish`);
    const R = await srv.api('POST', '/playlists', { name: 'Offers North' });
    await srv.api('POST', `/playlists/${R.id}/items`, { content_id: region.id, duration_sec: 30 });
    await srv.api('POST', `/playlists/${R.id}/publish`);
    await srv.api('PUT', `/layouts/device/${d.id}`, { layout_id: L.id });
    await srv.api('POST', `/playlists/${P.id}/assign`, { device_id: d.id });

    const ctx = await browser.createBrowserContext();
    const screen = await playerPage(ctx);
    const dash = await playerPage(ctx);
    try {
      await screen.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      assert.ok(await waitFor(async () => (await zoneImg(screen, 'Offers') || '').includes(offers.filepath), 30000), 'the shared offer first');

      // The dashboard: the screen page's Zones card.
      await dash.goto(`${srv.base}/app`, { waitUntil: 'domcontentloaded' });
      await dash.evaluate((tok) => localStorage.setItem('token', tok), srv.token);
      await dash.goto(`${srv.base}/app#/device/${d.id}`, { waitUntil: 'networkidle2' });
      const sel = `#zoneOverridesCard select[data-zone-id="${zid('Offers')}"]`;
      assert.ok(await waitFor(() => dash.evaluate((s) => {
        const e = document.querySelector(s);
        return !!(e && [...e.options].some((o) => o.textContent === 'Offers North'));
      }, sel), 20000), 'the Zones card lists the zone with the playlists');
      assert.equal(await dash.evaluate(() => document.querySelectorAll('#zoneOverridesCard select').length), 2, 'one row per zone');
      await dash.select(sel, R.id);

      assert.ok(await waitFor(async () => (await zoneImg(screen, 'Offers') || '').includes(region.filepath), 20000), 'the player switched that zone to the region playlist');
      assert.ok((await zoneImg(screen, 'Video') || '').includes(shared.filepath), 'the other zone still plays the shared playlist');
      const rows = await srv.api('GET', `/devices/${d.id}/zone-overrides`);
      assert.equal(rows.overrides[0].playlist_id, R.id);

      // Back to the shared playlist from the same select.
      await dash.select(sel, '');
      assert.ok(await waitFor(async () => (await zoneImg(screen, 'Offers') || '').includes(offers.filepath), 20000), 'cleared: the shared offer again');
      assert.deepEqual((await srv.api('GET', `/devices/${d.id}/zone-overrides`)).overrides, []);
      assert.deepEqual(screen.errors, [], 'the player threw');
      assert.deepEqual(dash.errors, [], 'the dashboard threw');
    } finally { await ctx.close(); }
  });
});
