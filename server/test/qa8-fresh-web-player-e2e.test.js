'use strict';

/*
 * QA pass 8 fresh8-1, the web player and the server END TO END in headless Chrome (skips cleanly
 * without Chrome / puppeteer-core).
 *
 * A campaign whose layout step lasts exactly as long as its one-item zones (the normal setup: a
 * 20 s step with 20 s posters). The zone's loop timer and the step's timer have the same length, so
 * the zone timer fired first, opened a new row, and the step's end closed it a moment later: a
 * phantom 0 s play for every one-item zone at every step boundary. Each poster counted twice.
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
  srv = await startServer('qa8-fresh');
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

async function image(name) {
  const f = path.join(os.tmpdir(), `st-qa8f-${process.pid}-${name}`);
  fs.writeFileSync(f, PNG);
  try { return await srv.upload(f, 'image/png'); } finally { try { fs.unlinkSync(f); } catch { /* */ } }
}
function rowsOf(deviceId) {
  const Database = require('better-sqlite3');
  const ro = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'), { readonly: true });
  try {
    return ro.prepare('SELECT id, trigger_type, layout_id, zone_id, content_id, started_at, ended_at, duration_sec FROM play_logs WHERE device_id = ? ORDER BY id').all(deviceId);
  } finally { ro.close(); }
}

describe('QA pass 8 fresh8-1: campaign step boundary', { skip: SKIP }, () => {
  test('one-item zones as long as the step: one row per loop, no 0 s rows at the boundary', async () => {
    const d = await srv.webPlayerDisplay('Waiting room');
    const [a, b, full] = [await image('a.png'), await image('b.png'), await image('full.png')];
    const L = await srv.api('POST', '/layouts', { name: 'Poster pair', zones: [
      { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 50, height_percent: 100 },
      { name: 'Side', x_percent: 50, y_percent: 0, width_percent: 50, height_percent: 100 }] });
    const zid = (n) => L.zones.find((z) => z.name === n).id;
    const pl = await srv.api('POST', '/playlists', { name: 'Flu campaign' });
    // Layout step 5 s, each zone holds ONE 5 s poster, then a 3 s full-screen step.
    await srv.api('POST', `/playlists/${pl.id}/items`, { layout_ref_id: L.id, duration_sec: 5 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: a.id, zone_id: zid('Main'), duration_sec: 5 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: b.id, zone_id: zid('Side'), duration_sec: 5 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: full.id, duration_sec: 3 });
    await srv.api('POST', `/playlists/${pl.id}/publish`);
    await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });

    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      assert.ok(await waitFor(() => player(page, 'campaignActive()'), 30000), 'the player adopted the campaign');
      // Three full loops (8 s each) after the first layout row.
      const layouts = () => rowsOf(d.id).filter((r) => r.trigger_type === 'layout');
      assert.ok(await waitFor(() => layouts().length >= 4, 60000, 300), 'four layout steps ran: ' + JSON.stringify(layouts()));
      await sleep(1500);   // the 4th step's fade and any late play_end
      const rows = rowsOf(d.id);
      const zoneRows = rows.filter((r) => r.zone_id === zid('Main') || r.zone_id === zid('Side'));
      const closed = zoneRows.filter((r) => r.ended_at);
      const zero = closed.filter((r) => !(r.duration_sec >= 1));
      assert.deepEqual(zero, [], 'no phantom 0 s rows at a step boundary: ' + JSON.stringify(zoneRows));
      for (const r of closed) assert.ok(r.duration_sec >= 4 && r.duration_sec <= 6, 'each row is one 5 s loop: ' + JSON.stringify(r));
      // One row per zone per completed layout step (the last step may still be open).
      const done = layouts().filter((r) => r.ended_at).length;
      for (const z of ['Main', 'Side']) {
        const n = closed.filter((r) => r.zone_id === zid(z)).length;
        assert.ok(n >= done && n <= done + 1, `${z}: ${n} closed rows for ${done} finished steps: ` + JSON.stringify(zoneRows));
      }
      const fullRows = rows.filter((r) => r.content_id === full.id && r.ended_at);
      assert.ok(fullRows.length >= 3, 'the full-screen step logs too');
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally { await ctx.close(); }
  });

  test('a one-item zone shorter than the step still logs one row per loop inside it', async () => {
    const d = await srv.webPlayerDisplay('Lobby');
    const [a, full] = [await image('c.png'), await image('d.png')];
    const L = await srv.api('POST', '/layouts', { name: 'Solo', zones: [
      { name: 'Only', x_percent: 0, y_percent: 0, width_percent: 100, height_percent: 100 }] });
    const pl = await srv.api('POST', '/playlists', { name: 'Loops in a step' });
    await srv.api('POST', `/playlists/${pl.id}/items`, { layout_ref_id: L.id, duration_sec: 9 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: a.id, zone_id: L.zones[0].id, duration_sec: 3 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: full.id, duration_sec: 2 });
    await srv.api('POST', `/playlists/${pl.id}/publish`);
    await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      const layouts = () => rowsOf(d.id).filter((r) => r.trigger_type === 'layout');
      assert.ok(await waitFor(() => layouts().filter((r) => r.ended_at).length >= 2, 60000, 300), 'two layout steps finished');
      await sleep(1000);
      const zr = rowsOf(d.id).filter((r) => r.zone_id === L.zones[0].id && r.ended_at);
      assert.deepEqual(zr.filter((r) => !(r.duration_sec >= 1)), [], 'no 0 s rows: ' + JSON.stringify(zr));
      assert.ok(zr.length >= 6, 'three loops per 9 s step: ' + JSON.stringify(zr));
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally { await ctx.close(); }
  });
});
