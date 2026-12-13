'use strict';

/*
 * QA pass 3 (players-2): a screen whose multi-zone layout was set BEFORE it had a playlist kept the
 * "Waiting for content..." card over its zones once a playlist arrived. The layout-only push carries
 * an empty playlist, so the player shows the idle card; the next push (the playlist) goes to the #725
 * multi-zone branch of handlePlaylistUpdate, which rendered the zones but never took the card down.
 * The zones played underneath, unseen, until some other push. Same bug in the generated legacy
 * player (legacy.html is built from index.html), so both are driven here.
 *
 * Skips cleanly without Chrome / puppeteer-core.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { SKIP, sleep, waitFor, startServer, launch, playerPage, player } = require('./helpers/web-player-e2e');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-layout-first-'));
// 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

let srv, browser;
before(async () => {
  if (SKIP) return;
  srv = await startServer('layout-first');
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
});

async function picture(name) {
  const f = path.join(TMP, `${name}-${crypto.randomBytes(3).toString('hex')}.png`);
  fs.writeFileSync(f, PNG);
  return srv.upload(f, 'image/png');
}

const state = (page) => player(page, `(() => {
  const o = document.getElementById('statusOverlay');
  return JSON.stringify({
    overlay: o ? getComputedStyle(o).display : 'gone',
    text: (document.getElementById('statusText') || {}).textContent || '',
    zones: document.querySelectorAll('#playerContainer > .zone').length,
    zoneImgs: document.querySelectorAll('#playerContainer > .zone img').length,
  });
})()`).then((s) => (s ? JSON.parse(s) : null));

for (const variant of [{ name: 'index.html', path: '/player' }, { name: 'legacy.html', path: '/player/legacy.html' }]) {
  describe(`web player (${variant.name}): layout set before the playlist`, { skip: SKIP }, () => {
    test('the waiting card comes down once the zones play', { timeout: 120000 }, async () => {
      const L = await srv.api('POST', '/layouts', { name: `Two zones ${variant.name}`, zones: [
        { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 65, height_percent: 100 },
        { name: 'Side', x_percent: 65, y_percent: 0, width_percent: 35, height_percent: 100 },
      ] });
      const zid = (n) => L.zones.find((z) => z.name === n).id;
      const a = await picture('main');
      const b = await picture('side');
      const d = await srv.webPlayerDisplay(`Layout first ${variant.name}`);
      const pl = await srv.api('POST', '/playlists', { name: `Zoned ${variant.name}` });
      await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: a.id, zone_id: zid('Main'), duration_sec: 60 });
      await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: b.id, zone_id: zid('Side'), duration_sec: 60 });
      await srv.api('POST', `/playlists/${pl.id}/publish`);

      const ctx = await browser.createBrowserContext();
      try {
        const page = await playerPage(ctx);
        await page.goto(`${srv.base}${variant.path}?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
        assert.ok(await waitFor(async () => {
          const s = await state(page);
          return s && s.overlay !== 'none' && /Waiting for content/.test(s.text);
        }, 40000), `the paired player idles first (got ${JSON.stringify(await state(page))})`);

        // Layout first, as the dashboard does when the layout is picked before any playlist.
        await srv.api('PUT', `/layouts/device/${d.id}`, { layout_id: L.id });
        await sleep(2500);
        await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });

        const shown = await waitFor(async () => {
          const s = await state(page);
          return s && s.zones === 2 && s.zoneImgs >= 2 && s.overlay === 'none' ? s : null;
        }, 30000);
        assert.ok(shown, `both zones play with the waiting card gone (got ${JSON.stringify(await state(page))})`);
        // A remote screenshot in this state encodes (a tainted canvas would throw in toDataURL).
        const shot = await player(page, `(() => {
          try { const u = renderCaptureCanvas().toDataURL('image/jpeg', 0.4); return 'ok ' + u.length; }
          catch (e) { return 'threw ' + (e && e.name) + ': ' + (e && e.message); }
        })()`);
        assert.match(String(shot), /^ok \d+/, `the screenshot encodes (got ${shot})`);
        assert.deepEqual(page.errors, [], 'nothing threw');
      } finally {
        await ctx.close();
      }
    });
  });
}
