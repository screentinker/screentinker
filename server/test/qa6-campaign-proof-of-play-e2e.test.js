'use strict';

/*
 * QA pass 6 fresh6-3: a campaign on the web player ENDS its plays. A layout step (two zones) and a
 * full-screen step: every row the campaign opened (the layout row, each zone item, the full-screen
 * item) gets ended_at and a duration when its step leaves the screen, and when the campaign ends.
 * Before, all of them stayed open with no duration until a reconnect's stranded-play sweep, so the
 * campaign counted 0 seconds in Reports. END TO END in headless Chrome against a real server.
 *
 * Skips cleanly without Chrome / puppeteer-core.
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
  srv = await startServer('qa6-camp-pop');
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

async function image(name) {
  const f = path.join(os.tmpdir(), `st-qa6camp-${process.pid}-${name}`);
  fs.writeFileSync(f, PNG);
  try { return await srv.upload(f, 'image/png'); } finally { try { fs.unlinkSync(f); } catch { /* */ } }
}

describe('web player: a campaign ends its plays (QA pass 6 fresh6-3)', { skip: SKIP }, () => {
  test('layout step + full-screen step: every row is closed on step change and when the campaign ends', async () => {
    const d = await srv.webPlayerDisplay('Room 101');
    const [parents, qr, welcome, plain] = [await image('parents.png'), await image('qr.png'), await image('welcome.png'), await image('plain.png')];
    const A = await srv.api('POST', '/layouts', { name: 'Parent evening', zones: [
      { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 70, height_percent: 100 },
      { name: 'Side', x_percent: 70, y_percent: 0, width_percent: 30, height_percent: 100 }] });
    const zid = (n) => A.zones.find((z) => z.name === n).id;
    const pl = await srv.api('POST', '/playlists', { name: 'Parent evening campaign' });
    await srv.api('POST', `/playlists/${pl.id}/items`, { layout_ref_id: A.id, duration_sec: 4 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: parents.id, zone_id: zid('Main'), duration_sec: 10 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: qr.id, zone_id: zid('Side'), duration_sec: 10 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: welcome.id, duration_sec: 3 });
    await srv.api('POST', `/playlists/${pl.id}/publish`);
    await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });

    const Database = require('better-sqlite3');
    const rows = () => {
      const ro = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'), { readonly: true });
      try {
        return ro.prepare('SELECT id, trigger_type, layout_id, zone_id, content_id, started_at, ended_at, duration_sec FROM play_logs WHERE device_id = ? ORDER BY id').all(d.id);
      } finally { ro.close(); }
    };
    const campaignRows = () => rows().filter((r) => r.trigger_type === 'layout' || r.layout_id || r.content_id === welcome.id);
    const show = (rs) => JSON.stringify(rs.map((r) => [r.trigger_type, r.zone_id && r.zone_id.slice(0, 6), r.content_id && r.content_id.slice(0, 6), r.started_at, r.ended_at, r.duration_sec]));

    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      assert.ok(await waitFor(() => player(page, 'campaignActive()'), 30000), 'the player adopted the campaign');
      // Two loops (about 7 s each): at least two layout rows and two full-screen rows.
      assert.ok(await waitFor(() => {
        const rs = campaignRows();
        return rs.filter((r) => r.trigger_type === 'layout').length >= 2 && rs.filter((r) => r.content_id === welcome.id).length >= 2;
      }, 40000, 500), 'two loops were recorded: ' + show(campaignRows()));
      await sleep(1500);

      // Every row of a step that has left the screen is closed, with a duration. At most the rows of
      // the step on screen now (a layout row and its two zones, or the full-screen item) are open.
      const rs = campaignRows();
      const open = rs.filter((r) => !r.ended_at);
      assert.ok(open.length <= 3, 'only the current step is open: ' + show(rs));
      const layouts = rs.filter((r) => r.trigger_type === 'layout');
      assert.ok(layouts.filter((r) => r.ended_at).length >= 1, 'a layout row is closed: ' + show(rs));
      for (const r of layouts.filter((x) => x.ended_at)) assert.ok(r.duration_sec >= 3 && r.duration_sec <= 6, 'the layout row has the step duration: ' + show([r]));
      const zones = rs.filter((r) => r.trigger_type !== 'layout' && r.layout_id);
      assert.ok(zones.some((r) => r.zone_id === zid('Main') && r.ended_at) && zones.some((r) => r.zone_id === zid('Side') && r.ended_at), 'both zone rows are closed: ' + show(rs));
      const full = rs.filter((r) => r.content_id === welcome.id);
      assert.ok(full.filter((r) => r.ended_at).length >= 1, 'a full-screen step row is closed: ' + show(rs));
      for (const r of full.filter((x) => x.ended_at)) assert.ok(r.duration_sec >= 2 && r.duration_sec <= 5, 'the full-screen row has its duration: ' + show([r]));

      // The campaign ends (the playlist becomes an ordinary one): every campaign row closes.
      const items = await srv.api('GET', `/playlists/${pl.id}/items`);
      for (const it of items) await srv.api('DELETE', `/playlists/${pl.id}/items/${it.id}`);
      await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: plain.id, duration_sec: 10 });
      await srv.api('POST', `/playlists/${pl.id}/publish`);
      assert.ok(await waitFor(() => player(page, '!campaignActive()'), 15000), 'the campaign stopped');
      assert.ok(await waitFor(() => campaignRows().every((r) => r.ended_at), 10000, 300), 'every campaign row is closed when it ends: ' + show(campaignRows()));
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally { await ctx.close(); }
  });
});
