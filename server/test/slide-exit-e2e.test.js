'use strict';

/*
 * A slide element's EXIT plays before the item ends on the web player, end to end: a real server
 * (spawned), the real web player in headless Chrome.
 *
 *   1. Two slides, each with a box that fades out (0.5s) and is gone 1.5s before the end, in a
 *      playlist of 5s items. The player times the items, so it knows when each one ends.
 *   2. The slide frame is loaded with #st-end=<epoch ms> in its URL fragment (never sent, so no
 *      cache key changes), and the page's exit script appends the exit to the box's animations.
 *   3. The box is up before the exit starts and gone before the cut, on the player's own clock.
 *   4. A playlist with ONE item is never cut by the timer (the same page stays up), so it gets no
 *      end and the box never leaves.
 *
 * Skips cleanly without Chrome / puppeteer-core, like the other browser suites.
 */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, sleep, waitFor, startServer, launch, playerPage, player } = require('./helpers/web-player-e2e');

const slide = (color) => ({ template: {
  background: '#000000',
  elements: [{ kind: 'box', slot: 'b', box: { x: 20, y: 20, w: 60, h: 60 }, style: { color },
    exit: { animation: 'fade', duration: 0.5, lead: 1.5 } }],
} });

let srv, browser;
before(async () => {
  if (SKIP) return;
  srv = await startServer('slide-exit');
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

/** The newest slide frame (the buffered player can hold two for a moment) and its st-end. */
function slideFrame(page) {
  let best = null;
  for (const f of page.frames()) {
    if (!/\/api\/widgets\/[^/]+\/render/.test(f.url())) continue;
    const m = /[#&]st-end=(\d+)/.exec(f.url());
    const end = m ? Number(m[1]) : 0;
    if (!best || end > best.end) best = { frame: f, end, url: f.url() };
  }
  return best;
}

function boxState(frame) {
  return frame.evaluate(() => {
    const e = document.querySelector('[data-st-x]');
    return e ? { opacity: Number(getComputedStyle(e).opacity), anim: e.style.animationName || '' } : null;
  }).catch(() => null);
}

async function playlistOn(names, durationSec) {
  const d = await srv.webPlayerDisplay('Screen ' + names.join(''));
  const pl = await srv.api('POST', '/playlists', { name: 'Exits ' + names.join('') });
  for (const [i, n] of names.entries()) {
    const w = await srv.api('POST', '/widgets', { widget_type: 'slide', name: n, config: slide(i % 2 ? '#FF0000' : '#FFFFFF') });
    await srv.api('POST', `/playlists/${pl.id}/items`, { widget_id: w.id, duration_sec: durationSec });
  }
  await srv.api('POST', `/playlists/${pl.id}/publish`);
  await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });
  return d;
}

describe('slide exits (web player)', { skip: SKIP }, () => {
  test('a rotating slide gets its end in the fragment, and its box leaves before the cut', async () => {
    const d = await playlistOn(['A', 'B'], 5);
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      // Two full items, each checked on its own end: up before the exit, gone before the cut.
      let checked = 0, lastEnd = 0;
      for (let round = 0; round < 2; round++) {
        const s = await waitFor(() => { const f = slideFrame(page); return f && f.end > lastEnd ? f : null; }, 30000);
        assert.ok(s, `no slide frame with st-end; frames: ${page.frames().map((f) => f.url()).join(', ')}\nlog:\n${page.logs.slice(-15).join('\n')}`);
        lastEnd = s.end;
        const left = s.end - Date.now();
        assert.ok(left > 0 && left <= 5500, `st-end is the item's end (5s from its start), got ${left}ms ahead`);
        assert.doesNotMatch(s.url, /[?&]st-end=/, 'st-end rides in the fragment, never the query (cache keys)');

        const st0 = await waitFor(() => boxState(s.frame), 5000);
        assert.ok(st0, 'the slide page has the exiting box');
        assert.match(st0.anim, /st-fade-out/, 'the exit was appended to the box\'s animations');
        // Up before the exit starts (it starts end - 1.5 - 0.5 = end - 2s).
        if (s.end - Date.now() > 2600) {
          await sleep(Math.max(0, s.end - 2600 - Date.now()));
          const up = await boxState(s.frame);
          assert.ok(up && up.opacity > 0.95, `the box is up before its exit: ${JSON.stringify(up)}`);
        }
        // Gone before the cut (done at end - 1.5s).
        await sleep(Math.max(0, s.end - 1200 - Date.now()));
        const gone = await boxState(s.frame);
        assert.ok(gone && gone.opacity < 0.05, `the box left before the cut: ${JSON.stringify(gone)}`);
        checked++;
      }
      assert.equal(checked, 2);
      assert.deepEqual(page.errors, [], 'the player threw');
    } finally { await ctx.close(); }
  });

  test('a single held slide gets no end, and its box stays', async () => {
    const d = await playlistOn(['Solo'], 4);
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      const s = await waitFor(() => slideFrame(page), 30000);
      assert.ok(s, 'the slide frame is up');
      assert.equal(s.end, 0, `a held item has no end: ${s.url}`);
      await sleep(5000);                                    // past where a 4s item would have ended
      const st = await boxState(slideFrame(page).frame);
      assert.ok(st && st.opacity > 0.95 && !/st-fade-out/.test(st.anim), `the box stays: ${JSON.stringify(st)}`);
      assert.deepEqual(page.errors, [], 'the player threw');
    } finally { await ctx.close(); }
  });
});
