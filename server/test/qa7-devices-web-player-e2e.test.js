'use strict';

/*
 * QA pass 7 devices agent, the web player and the server, END TO END in headless Chrome against a
 * real server (skips cleanly without Chrome / puppeteer-core):
 *
 *  - devices-p7-3: a one-item zone in a campaign layout step logs one closed row per loop, as a
 *    classic layout zone does. The campaign's zone logger dropped zoneLogShow's `rotates` argument,
 *    so the zone logged one row per step (30 s) instead of one per 10 s loop.
 *  - devices-p7-6 (server half): a widget render answers a cross-origin no-cors fetch. Helmet's
 *    Cross-Origin-Resource-Policy: same-origin made Chromium 73+ reject it ("Failed to fetch"), and
 *    the Tizen 7 kiosk's reachability probe is such a fetch: every interactive slide was dropped.
 *    Desktop Chrome enforces CORP like Tizen 7's Chromium 94, so this reproduces it.
 *  - alert naming: an emergency alert's play row is named from the alert's headline.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SKIP, waitFor, startServer, launch, playerPage, player } = require('./helpers/web-player-e2e');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');

let srv, browser;
before(async () => {
  if (SKIP) return;
  srv = await startServer('qa7-devices');
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

async function image(name) {
  const f = path.join(os.tmpdir(), `st-qa7dev-${process.pid}-${name}`);
  fs.writeFileSync(f, PNG);
  try { return await srv.upload(f, 'image/png'); } finally { try { fs.unlinkSync(f); } catch { /* */ } }
}
function rowsOf(deviceId) {
  const Database = require('better-sqlite3');
  const ro = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'), { readonly: true });
  try {
    return ro.prepare('SELECT id, trigger_type, layout_id, zone_id, content_id, content_name, started_at, ended_at, duration_sec FROM play_logs WHERE device_id = ? ORDER BY id').all(deviceId);
  } finally { ro.close(); }
}

describe('QA pass 7 devices: web player + server', { skip: SKIP }, () => {
  test('devices-p7-3: a one-item zone in a campaign layout step logs one closed row per loop', async () => {
    const d = await srv.webPlayerDisplay('Campaign one-item zone');
    const [a, b, side] = [await image('a.png'), await image('b.png'), await image('side.png')];
    const L = await srv.api('POST', '/layouts', { name: 'Two zone', zones: [
      { name: 'Left', x_percent: 0, y_percent: 0, width_percent: 60, height_percent: 100 },
      { name: 'Right', x_percent: 60, y_percent: 0, width_percent: 40, height_percent: 100 }] });
    const zid = (n) => L.zones.find((z) => z.name === n).id;
    const pl = await srv.api('POST', '/playlists', { name: 'One-item zone campaign' });
    // One layout step of 12 s: Left rotates two 3 s images, Right holds ONE 3 s image.
    await srv.api('POST', `/playlists/${pl.id}/items`, { layout_ref_id: L.id, duration_sec: 12 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: a.id, zone_id: zid('Left'), duration_sec: 3 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: b.id, zone_id: zid('Left'), duration_sec: 3 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: side.id, zone_id: zid('Right'), duration_sec: 3 });
    await srv.api('POST', `/playlists/${pl.id}/publish`);
    await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });

    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      assert.ok(await waitFor(() => player(page, 'campaignActive()'), 30000), 'the player adopted the campaign');
      const rightRows = () => rowsOf(d.id).filter((r) => r.zone_id === zid('Right'));
      const firstLayout = () => rowsOf(d.id).find((r) => r.trigger_type === 'layout');
      // Inside the FIRST layout step (12 s), the Right zone loops its one image four times.
      assert.ok(await waitFor(() => {
        const l = firstLayout();
        return l && rightRows().filter((r) => r.ended_at && r.started_at < l.started_at + 12).length >= 2;
      }, 30000, 300), 'the one-item zone logged a closed row per loop: ' + JSON.stringify(rightRows()));
      const l = firstLayout();
      const inStep = rightRows().filter((r) => r.started_at < l.started_at + 12);
      for (const r of inStep.filter((x) => x.ended_at)) {
        assert.ok(r.duration_sec >= 2 && r.duration_sec <= 5, 'each loop row lasts one slot (3 s), not the step: ' + JSON.stringify(r));
        assert.equal(r.layout_id, L.id, 'and carries the layout');
      }
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally { await ctx.close(); }
  });

  test('devices-p7-6: a widget render answers a cross-origin no-cors fetch (Chromium enforces CORP)', async () => {
    const url = `${srv.base}/api/widgets/st-paused-card/render`;
    const res = await fetch(url);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
    const kiosk = await fetch(`${srv.base}/api/kiosk/nope/render`);
    assert.equal(kiosk.headers.get('cross-origin-resource-policy'), 'cross-origin', 'the kiosk render too');
    const api = await fetch(`${srv.base}/api/status`);
    assert.equal(api.headers.get('cross-origin-resource-policy'), 'same-origin', 'everything else keeps same-origin');

    // The Tizen kiosk probe, from a page of ANOTHER origin (localhost vs 127.0.0.1: cross-site, and
    // both loopback, so Private Network Access stays out of it and only CORP decides).
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    try {
      // A page of that origin without the dashboard's connect-src limit: the player (CSP-exempt).
      await page.goto(srv.base.replace('127.0.0.1', 'localhost') + '/player?qa7probe=1', { waitUntil: 'domcontentloaded' });
      const probe = (u) => page.evaluate((x) => fetch(x, { mode: 'no-cors', credentials: 'omit', redirect: 'follow' }).then(() => 'ok', (e) => 'rejected: ' + e.message), u);
      assert.equal(await probe(url), 'ok', 'the render passes the probe');
      assert.match(await probe(`${srv.base}/api/status`), /^rejected/, 'control: a same-origin CORP response is refused, which is what dropped the slide');
    } finally { await ctx.close(); }
  });

  test('an emergency alert play row is named from the alert headline, else the hook name', async () => {
    const d = await srv.webPlayerDisplay('Alert naming');
    const img = await image('plain.png');
    const pl = await srv.api('POST', '/playlists', { name: 'Plain' });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: img.id, duration_sec: 10 });
    await srv.api('POST', `/playlists/${pl.id}/publish`);
    await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      assert.ok(await waitFor(() => rowsOf(d.id).some((r) => r.content_id === img.id), 30000, 300), 'the playlist plays');
      await srv.api('POST', '/automation/emergency/raise', { headline: 'Fire drill in progress', message: 'Leave by the north stairs' });
      assert.ok(await waitFor(() => rowsOf(d.id).some((r) => r.content_name === 'Emergency alert: Fire drill in progress'), 30000, 300),
        'named from the headline: ' + JSON.stringify(rowsOf(d.id).map((r) => r.content_name)));
      await srv.api('POST', '/automation/emergency/end', {});
      assert.ok(await waitFor(() => rowsOf(d.id).filter((r) => r.content_id === img.id).length >= 2, 30000, 300), 'back to the playlist');
      // No headline: the hook's name, as before.
      await srv.api('POST', '/automation/emergency/raise', { message: 'Shelter in place' });
      assert.ok(await waitFor(() => rowsOf(d.id).some((r) => r.content_name === 'Emergency alert: Emergency alert (dashboard)'), 30000, 300),
        'no headline: the hook name: ' + JSON.stringify(rowsOf(d.id).map((r) => r.content_name)));
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally {
      try { await srv.api('POST', '/automation/emergency/end', {}); } catch { /* */ }
      await ctx.close();
    }
  });
});
