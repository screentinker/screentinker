'use strict';

/*
 * QA devices-p6-3: a zone that holds ONE item logged one play when it first showed, and nothing
 * after. The server's stale-play sweep then closed that row at the item's length + 60 s (completed=0)
 * while the zone kept playing, so Reports credited a zone that looped all day with about a minute.
 * Now a one-item zone ends its play and starts a new one once per slot: one closed row per loop.
 * END TO END in headless Chrome. Skips cleanly without Chrome / puppeteer-core.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { SKIP, waitFor, startServer, launch, playerPage } = require('./helpers/web-player-e2e');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-zone-loop-'));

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
  srv = await startServer('zone-loop');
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

describe('web player: a one-item zone keeps its proof of play alive (QA devices-p6-3)', { skip: SKIP }, () => {
  test('the one-item zone logs a closed row per loop; the rotating zone is unchanged', async () => {
    const L = await srv.api('POST', '/layouts', { name: 'Loop split', zones: [
      { name: 'Solo', x_percent: 0, y_percent: 0, width_percent: 60, height_percent: 100 },
      { name: 'Pair', x_percent: 60, y_percent: 0, width_percent: 40, height_percent: 100 },
    ] });
    const zid = (n) => L.zones.find((z) => z.name === n).id;
    const [a, b, c] = await Promise.all([pic('red', [255, 0, 0]), pic('green', [0, 255, 0]), pic('blue', [0, 0, 255])]);
    const d = await srv.webPlayerDisplay('Loop counter');
    const pl = await srv.api('POST', '/playlists', { name: 'Looped' });
    await srv.api('PUT', `/playlists/${pl.id}`, { layout_id: L.id });
    const add = (body) => srv.api('POST', `/playlists/${pl.id}/items`, body);
    await add({ content_id: a.id, zone_id: zid('Solo'), duration_sec: 3 });
    await add({ content_id: b.id, zone_id: zid('Pair'), duration_sec: 3 });
    await add({ content_id: c.id, zone_id: zid('Pair'), duration_sec: 3 });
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
      const ok = await waitFor(async () => (await plays()).filter((p) => p.zone_id === zid('Solo')).length >= 3, 30000, 500);
      const rows = await plays();
      const solo = rows.filter((p) => p.zone_id === zid('Solo'));
      assert.ok(ok, `the one-item zone logged each loop (was: one row, then nothing): ${JSON.stringify(solo.map((p) => [p.started_at, p.ended_at, p.completed]))}`);
      assert.ok(solo.every((p) => p.content_id === a.id), 'all credited to its one image');
      const closed = solo.filter((p) => p.ended_at);
      assert.ok(closed.length >= 2, 'the earlier loops are closed');
      assert.ok(closed.every((p) => p.completed === 1 || p.completed === true), 'as completed plays, not swept ones');
      assert.ok(solo.filter((p) => !p.ended_at).length <= 1, 'never more than one open row for the zone');
      const pair = rows.filter((p) => p.zone_id === zid('Pair'));
      assert.ok(pair.some((p) => p.content_id === b.id) && pair.some((p) => p.content_id === c.id), 'the rotating zone still logs both items');
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally { await ctx.close(); }
  });
});
