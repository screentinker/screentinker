'use strict';

/*
 * "Show this element when ..." on the web player, end to end: a real server (spawned), the real web
 * player in headless Chrome, a slide widget whose elements carry conditions over a table data source.
 *
 *   1. The render URL carries ?device=, so the page gets the SCREEN's zone (set here to
 *      Pacific/Kiritimati, UTC+14, so a wrong zone shows up as a wrong weekday half the day).
 *   2. Field conditions: equal / not equal, filled with a missing field (hide and show), a weekday
 *      field, the weekday boxes in the screen's zone.
 *   3. "Now between start and end": shown, then hidden when the end passes, in the SAME frame, by the
 *      page's own clock (no reload, no new render).
 *   4. A data change flips the field conditions on the screen.
 *
 * Skips cleanly without Chrome / puppeteer-core, like the other browser suites.
 */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, waitFor, startServer, launch, playerPage } = require('./helpers/web-player-e2e');
const V = require('../lib/slide-visibility');

const ZONE = 'Pacific/Kiritimati';
const F = (k) => `{{ds:raum.${k}}}`;
const el = (slot, visible_when, y) => ({ kind: 'head', slot, box: { x: 2, y, w: 90 }, style: { size_cqw: 3 }, visible_when });

let srv, browser;
before(async () => {
  if (SKIP) return;
  srv = await startServer('slide-vis');
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

function slideFrame(page, widgetId) {
  const fs = page.frames().filter((f) => f.url().includes(`/api/widgets/${widgetId}/render`));
  return fs.length ? fs[fs.length - 1] : null;
}

/** Which slots are showing, and the zone the page was given. */
function state(frame) {
  return frame.evaluate(() => {
    const out = {};
    document.querySelectorAll('[data-st-vc]').forEach((e) => { out[e.textContent] = getComputedStyle(e).display !== 'none'; });
    const st = document.querySelector('.stage');
    return { shown: out, tz: st && st.getAttribute('data-st-tz') };
  }).catch(() => null);
}

describe('slide element conditions (web player)', { skip: SKIP }, () => {
  test('field, weekday and time conditions decide on the screen, in its zone, and follow the clock and the data', async () => {
    const d = await srv.webPlayerDisplay('Room sign');
    await srv.api('PUT', `/devices/${d.id}`, { timezone: ZONE });

    const now = Date.now();
    const endsAt = new Date(now + 30000).toISOString();          // "läuft" ends 30 s from now
    const rows = (status) => [['status', status], ['start', new Date(now - 600000).toISOString()], ['ende', endsAt], ['tage', 'Mo-So']];
    const ds = await srv.api('POST', '/data-sources', { name: 'Raum', slug: 'raum', type: 'table',
      config: { columns: ['key', 'value'], rows: rows('frei'), key_column: 'key' } });
    await srv.api('POST', `/data-sources/${ds.id}/refresh`);

    const today = V.parts(now, ZONE).dow;
    const others = [1, 2, 3, 4, 5, 6, 7].filter((x) => x !== today);
    const config = {
      template: { background: '#000000', elements: [
        el('frei', { kind: 'value', field: F('status'), op: 'eq', value: 'FREI' }, 2),
        el('besetzt', { kind: 'value', field: F('status'), op: 'eq', value: 'besetzt' }, 10),
        el('laeuft', { kind: 'time', op: 'between', from: { field: F('start') }, to: { field: F('ende') } }, 18),
        el('fehlt_show', { kind: 'value', field: F('fehlt'), op: 'filled', missing: 'show' }, 26),
        el('fehlt_hide', { kind: 'value', field: F('fehlt'), op: 'filled' }, 34),
        el('tage', { kind: 'weekday', field: F('tage') }, 42),
        el('heute', { kind: 'days', days: [today] }, 50),
        el('nicht_heute', { kind: 'days', days: others }, 58),
      ] },
      fields: { frei: 'FREI', besetzt: 'BESETZT', laeuft: 'LAEUFT', fehlt_show: 'FEHLT_SHOW', fehlt_hide: 'FEHLT_HIDE',
        tage: 'TAGE', heute: 'HEUTE', nicht_heute: 'NICHT_HEUTE' },
    };
    const w = await srv.api('POST', '/widgets', { widget_type: 'slide', name: 'Room', config });
    const pl = await srv.api('POST', '/playlists', { name: 'Room sign' });
    await srv.api('POST', `/playlists/${pl.id}/items`, { widget_id: w.id, duration_sec: 60 });
    await srv.api('POST', `/playlists/${pl.id}/publish`);
    await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });

    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      const first = await waitFor(async () => {
        const f = slideFrame(page, w.id); if (!f) return null;
        const s = await state(f); return s && Object.keys(s.shown).length === 8 ? { f, s } : null;
      }, 40000);
      assert.ok(first, `no slide frame; frames: ${page.frames().map((f) => f.url()).join(', ')}\nlog:\n${page.logs.slice(-15).join('\n')}`);
      assert.match(first.f.url(), /[?&]device=/);
      assert.equal(first.s.tz, ZONE, 'the page evaluates in the screen\'s zone');
      assert.deepEqual(first.s.shown, {
        FREI: true, BESETZT: false, LAEUFT: true, FEHLT_SHOW: true, FEHLT_HIDE: false, TAGE: true, HEUTE: true, NICHT_HEUTE: false,
      });

      // The end passes: the same frame hides "läuft" on its own clock.
      const frameUrl = first.f.url();
      const flipped = await waitFor(async () => {
        const f = slideFrame(page, w.id); if (!f || f.url() !== frameUrl) return null;
        const s = await state(f); return s && s.shown.LAEUFT === false ? s : null;
      }, Math.max(5000, Date.parse(endsAt) - Date.now() + 8000));
      assert.ok(flipped, '"läuft" must disappear when the end passes, without a new render');
      assert.equal(flipped.shown.FREI, true);

      // The data changes: the screen follows (a re-render or a field patch, either is right).
      await srv.api('PUT', `/data-sources/${ds.id}`, { config: { columns: ['key', 'value'], rows: rows('besetzt'), key_column: 'key' } });
      await srv.api('POST', `/data-sources/${ds.id}/refresh`);
      const after = await waitFor(async () => {
        const f = slideFrame(page, w.id); if (!f) return null;
        const s = await state(f); return s && s.shown.BESETZT === true && s.shown.FREI === false ? s : null;
      }, 40000);
      assert.ok(after, `the data change must flip FREI/BESETZT\nlog:\n${page.logs.slice(-15).join('\n')}`);
      assert.deepEqual(page.errors, []);
    } finally {
      await ctx.close();
    }
  });

  test('a slide without conditions carries none of it', async () => {
    const w = await srv.api('POST', '/widgets', { widget_type: 'slide', name: 'Plain',
      config: { template: { elements: [{ kind: 'head', slot: 'h', box: { x: 0, y: 0, w: 50 } }] }, fields: { h: 'Hi' } } });
    const html = await (await fetch(`${srv.base}/api/widgets/${w.id}/render?rev=1`)).text();
    assert.match(html, /Hi<\/div>/);
    assert.doesNotMatch(html, /data-st-vc|STSlideVis/);
  });
});

