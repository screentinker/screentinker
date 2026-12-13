'use strict';

/*
 * QA fresh-4: a web player on a classic multi-zone layout records proof of play for EACH zone, and
 * an emergency alert's play row is closed when the alert clears. END TO END in headless Chrome.
 *
 * Before: zone items were logged only for 3.0 campaign layout steps (div.__stOnShow), so a two-zone
 * screen that played images and a clock all day had no rows in Reports. The emergency alert's row
 * stayed open because the item was replaced at once and never reached nextItem's play_end.
 *
 * Skips cleanly without Chrome / puppeteer-core.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { SKIP, waitFor, startServer, launch, playerPage } = require('./helpers/web-player-e2e');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-zone-pop-'));

function png(r, g, b) {
  const crc = (buf) => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => {
    const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(8).fill([r, g, b]).flat())]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(8).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

let srv, browser;
before(async () => {
  if (SKIP) return;
  srv = await startServer('zone-pop');
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
});

async function pic(name, rgb) {
  const f = path.join(TMP, `${name}.png`);
  fs.writeFileSync(f, png(...rgb));
  return srv.upload(f, 'image/png');
}

describe('web player: proof of play on a multi-zone layout (QA fresh-4)', { skip: SKIP }, () => {
  test('each zone logs its own plays, and the emergency row closes when the alert clears', async () => {
    const L = await srv.api('POST', '/layouts', { name: 'Counter split', zones: [
      { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 70, height_percent: 100 },
      { name: 'Side', x_percent: 70, y_percent: 0, width_percent: 30, height_percent: 100 },
    ] });
    const zid = (n) => L.zones.find((z) => z.name === n).id;
    const [a, b] = await Promise.all([pic('red', [255, 0, 0]), pic('green', [0, 255, 0])]);
    const clock = await srv.api('POST', '/widgets', { widget_type: 'clock', name: 'Side clock', config: {} });
    const d = await srv.webPlayerDisplay('Shop counter');
    const pl = await srv.api('POST', '/playlists', { name: 'Zoned' });
    await srv.api('PUT', `/playlists/${pl.id}`, { layout_id: L.id });
    const add = (body) => srv.api('POST', `/playlists/${pl.id}/items`, body);
    await add({ content_id: a.id, zone_id: zid('Main'), duration_sec: 3 });
    await add({ content_id: b.id, zone_id: zid('Main'), duration_sec: 3 });
    await add({ widget_id: clock.id, zone_id: zid('Side'), duration_sec: 10 });
    await srv.api('POST', `/playlists/${pl.id}/publish`);
    await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });

    const plays = async () => {
      const r = await srv.api('GET', `/reports/plays?device_id=${d.id}&limit=500`);
      return Array.isArray(r) ? r : (r.plays || r.rows || []);
    };
    const ctx = await browser.createBrowserContext();
    try {
      const page = await playerPage(ctx);
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });

      // Main rotates every 3 s: after ~10 s it has started at least three items, Side its clock.
      const ok = await waitFor(async () => {
        const rows = await plays();
        return rows.filter((p) => p.zone_id === zid('Main')).length >= 3 && rows.some((p) => p.zone_id === zid('Side'));
      }, 30000, 500);
      const rows = await plays();
      assert.ok(ok, `both zones recorded plays: ${JSON.stringify(rows.map((p) => [p.zone_id, p.content_name, p.ended_at]))}`);
      const main = rows.filter((p) => p.zone_id === zid('Main'));
      assert.ok(main.some((p) => p.content_id === a.id) && main.some((p) => p.content_id === b.id), 'both Main images are credited');
      assert.ok(main.filter((p) => p.ended_at).length >= 2, 'a Main item is closed when the next one shows');
      assert.ok(rows.find((p) => p.zone_id === zid('Side')).widget_id === clock.id, 'the Side clock is credited to its widget');
      assert.ok(!rows.some((p) => !p.zone_id), 'no whole-screen row for a zoned screen');

      // Raise an emergency alert, then end it: its row must be closed.
      await srv.api('POST', '/automation/emergency/raise', { headline: 'Drill', message: 'Leave now' });
      const alertRow = await waitFor(async () => (await plays()).find((p) => !p.zone_id && /emergency/i.test(p.content_name || '')), 20000, 500);
      assert.ok(alertRow, 'the alert was recorded: ' + JSON.stringify((await plays()).slice(0, 6).map((p) => [p.zone_id, p.content_name, p.widget_id])) + JSON.stringify(page.logs.filter((l) => /mergency|alert/i.test(l)).slice(-5)));
      await new Promise((r) => setTimeout(r, 2500));
      await srv.api('POST', '/automation/emergency/end', {});
      const closed = await waitFor(async () => {
        const r = (await plays()).find((p) => p.id === alertRow.id);
        return r && r.ended_at ? r : null;
      }, 20000, 500);
      assert.ok(closed, 'the emergency row is closed when the alert clears: ' + JSON.stringify((await plays()).slice(0, 8).map((p) => [p.id, p.zone_id, p.content_name, p.started_at, p.ended_at])) + JSON.stringify(alertRow) + JSON.stringify(page.logs.slice(-15)));
      assert.ok(closed.duration_sec >= 2, `it is credited with the time it was up (${closed.duration_sec})`);
      // And the zones record again afterwards.
      const after = await waitFor(async () => (await plays()).some((p) => p.zone_id === zid('Main') && p.started_at >= closed.ended_at), 20000, 500);
      assert.ok(after, 'the zones record again after the alert');
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally { await ctx.close(); }
  });

  // QA pass 7 verify7-3: when the alert clears back into a CAMPAIGN, startCampaign takes the stage
  // without reaching playCurrentItem or renderZones, so the alert's row stayed open until the next
  // fullscreen row (or the 1 h stranded sweep). The layout step is long here, so only the player's
  // own play_end can close the row within the wait below.
  test('an alert that cuts into a campaign closes its row with the time it was up', async () => {
    const L = await srv.api('POST', '/layouts', { name: 'Parents evening', zones: [
      { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 70, height_percent: 100 },
      { name: 'Side', x_percent: 70, y_percent: 0, width_percent: 30, height_percent: 100 },
    ] });
    const zid = (n) => L.zones.find((z) => z.name === n).id;
    const [main, side, welcome] = await Promise.all([pic('blue', [0, 0, 200]), pic('grey', [50, 50, 50]), pic('olive', [90, 90, 0])]);
    const d = await srv.webPlayerDisplay('Room 101');
    const camp = await srv.api('POST', '/playlists', { name: 'Campaign' });
    const add = (body) => srv.api('POST', `/playlists/${camp.id}/items`, body);
    await add({ layout_ref_id: L.id, duration_sec: 60 });
    await add({ content_id: main.id, zone_id: zid('Main'), duration_sec: 60 });
    await add({ content_id: side.id, zone_id: zid('Side'), duration_sec: 60 });
    await add({ content_id: welcome.id, duration_sec: 4 });
    await srv.api('POST', `/playlists/${camp.id}/publish`);
    await srv.api('POST', `/playlists/${camp.id}/assign`, { device_id: d.id });

    const plays = async () => {
      const r = await srv.api('GET', `/reports/plays?device_id=${d.id}&limit=500`);
      return Array.isArray(r) ? r : (r.plays || r.rows || []);
    };
    const ctx = await browser.createBrowserContext();
    try {
      const page = await playerPage(ctx);
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      const playing = await waitFor(async () => (await plays()).some((p) => p.zone_id === zid('Main')), 30000, 500);
      assert.ok(playing, 'the campaign layout step plays: ' + JSON.stringify((await plays()).map((p) => [p.zone_id, p.content_name])));

      await srv.api('POST', '/automation/emergency/raise', { headline: 'Drill', message: 'Leave now' });
      const alertRow = await waitFor(async () => (await plays()).find((p) => !p.zone_id && /emergency/i.test(p.content_name || '')), 20000, 500);
      assert.ok(alertRow, 'the alert was recorded');
      await new Promise((r) => setTimeout(r, 3000));
      await srv.api('POST', '/automation/emergency/end', {});
      const ended = Math.floor(Date.now() / 1000);
      const closed = await waitFor(async () => {
        const r = (await plays()).find((p) => p.id === alertRow.id);
        return r && r.ended_at ? r : null;
      }, 8000, 250);
      assert.ok(closed, 'the alert row is closed as soon as the campaign takes the stage again: ' + JSON.stringify((await plays()).slice(0, 8).map((p) => [p.zone_id, p.content_name, p.started_at, p.ended_at])));
      assert.ok(closed.ended_at <= ended + 6, `closed by the player, not by a later row (${closed.ended_at - ended} s after the end)`);
      assert.ok(closed.duration_sec >= 2 && closed.duration_sec <= 9, `credited with the time it was up (${closed.duration_sec} s)`);
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally { await ctx.close(); }
  });
});
