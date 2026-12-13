'use strict';

/*
 * QA devices-1: two interactive slides in two layout zones, and one OK on the remote opened a page
 * in BOTH zones, because the web player (and the Tizen app) posted every key to every slide frame
 * on screen. Android acts only on the focused zone.
 *
 * Now the player keeps KEY FOCUS on one slide (the main zone's, preferring one with tap targets),
 * sends the keys only there, and moves key focus to the slide in an arrow's direction when the
 * focused slide has nothing more that way (st:key-edge from lib/slide-tap.js).
 *
 * END TO END: a real server and the real web player in headless Chrome. Skips without Chrome.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, waitFor, startServer, launch, playerPage } = require('./helpers/web-player-e2e');

let srv, browser;
before(async () => {
  if (SKIP) return;
  srv = await startServer('slide-key-focus');
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

const el = (slot, x, tap) => ({ slot, kind: 'head', box: { x, y: 10, w: 40 }, ...(tap ? { tap } : {}) });
const slide = (fields, elements, extra = {}) => ({ template: { background: '#000', elements, ...extra }, fields });

describe('remote keys and two interactive slides in two zones', { skip: SKIP }, () => {
  test('one OK opens one target; arrows move key focus between the zones', async () => {
    const mk = async (name, config) => (await srv.api('POST', '/widgets', { widget_type: 'slide', name, config })).id;
    const back = slide({ a: 'Back' }, [el('a', 5, { action: 'back' })]);
    const s2 = await mk('Page two', back);
    const s3 = await mk('Page three', back);
    const t2 = await mk('Zone B page 2', back);
    const homeA = await mk('Home A', slide({ a: 'Two', b: 'Three' },
      [el('a', 5, { action: 'slide', slide: 's2' }), el('b', 55, { action: 'slide', slide: 's3' })],
      { interactive: { idle_sec: 300 }, links: { s2, s3 } }));
    const homeB = await mk('Home B', slide({ a: 'Go' }, [el('a', 5, { action: 'slide', slide: 't2' })],
      { interactive: { idle_sec: 300 }, links: { t2 } }));

    const L = await srv.api('POST', '/layouts', { name: 'Two kiosks', zones: [
      { name: 'Left', x_percent: 0, y_percent: 0, width_percent: 60, height_percent: 100 },
      { name: 'Right', x_percent: 60, y_percent: 0, width_percent: 40, height_percent: 100 },
    ] });
    const zid = (n) => L.zones.find((z) => z.name === n).id;
    const d = await srv.webPlayerDisplay('Kiosk pair');
    const pl = await srv.api('POST', '/playlists', { name: 'Kiosks' });
    await srv.api('POST', `/playlists/${pl.id}/items`, { widget_id: homeA, zone_id: zid('Left'), duration_sec: 300 });
    await srv.api('POST', `/playlists/${pl.id}/items`, { widget_id: homeB, zone_id: zid('Right'), duration_sec: 300 });
    await srv.api('POST', `/playlists/${pl.id}/publish`);
    await srv.api('PUT', `/devices/${d.id}`, { layout_id: L.id });
    await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });

    const ctx = await browser.createBrowserContext();
    try {
      const page = await playerPage(ctx);
      await page.setViewport({ width: 1280, height: 720 });
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      // Which widget each zone's slide frame shows, read from the frames themselves (they navigate).
      const zones = () => page.evaluate(() => {
        const out = {};
        document.querySelectorAll('#playerContainer .zone').forEach((z) => {
          const f = z.querySelector('iframe');
          const left = Math.round(z.getBoundingClientRect().left);
          out[left === 0 ? 'left' : 'right'] = f ? f.getAttribute('src') : null;
        });
        return out;
      }).catch(() => ({}));
      const frameOf = (id) => page.frames().find((fr) => fr.url().includes(`/api/widgets/${id}/render`));
      const at = (id) => !!frameOf(id);
      const ready = await waitFor(async () => {
        const z = await zones();
        return z.left && z.left.includes(homeA) && z.right && z.right.includes(homeB) && at(homeA) && at(homeB);
      }, 40000);
      assert.ok(ready, `both zones show their home slide: ${JSON.stringify(await zones())}`);
      await new Promise((r) => setTimeout(r, 800));   // the frames' load, and their st:tap-ready
      const focusedIn = (id) => { const fr = frameOf(id); return fr ? fr.evaluate(() => { const a = document.activeElement; const t = a && a.getAttribute('data-st-tap') ? a : document.querySelector('[data-st-tap].st-kf'); return t ? t.textContent.trim() : null; }).catch(() => null) : null; };

      // One OK with nothing focused: ONE zone (the main one, here the larger Left) opens its first target.
      await page.keyboard.press('Enter');
      assert.ok(await waitFor(() => at(s2), 10000), 'the left zone opened page two');
      await new Promise((r) => setTimeout(r, 1500));
      assert.ok(at(homeB) && !at(t2), 'the right zone did not move');

      // OK again on page two: back home in the left zone, still only there.
      await page.keyboard.press('Enter');
      assert.ok(await waitFor(() => at(homeA) && !at(s2), 10000), 'back to home A');
      await new Promise((r) => setTimeout(r, 800));
      assert.ok(at(homeB) && !at(t2));

      // Arrows: Right focuses in the left slide, then moves within it, then runs off its edge into
      // the right zone; OK then opens the right zone's target and leaves the left zone alone.
      // Wait for each move instead of a fixed pause: CI runners are slower than a laptop, and a
      // read taken before the frame handled the key saw no focus at all.
      await page.keyboard.press('ArrowRight');
      const okR = await waitFor(async () => ['Two', 'Three'].includes(await focusedIn(homeA)), 5000);
      // On failure, say what every frame looks like: a CI-only failure here could not be reproduced
      // locally, even with the CPU slowed 6x.
      const diag = okR ? '' : JSON.stringify(await Promise.all(page.frames().slice(1).map(async (f) => ({
        url: f.url().replace(/^.*\/api\/widgets\//, '').slice(0, 50),
        state: await f.evaluate(() => { const a = document.activeElement; const fr = window.frameElement; const r = fr && fr.getBoundingClientRect(); return { focused: a && a.getAttribute('data-st-tap') ? a.textContent.trim() : (a ? a.tagName : null), keys: document.body.className, taps: document.querySelectorAll('[data-st-tap]').length, hasFocus: document.hasFocus(), rect: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null }; }).catch((e) => 'ERR ' + e.message),
      }))));
      assert.ok(okR, 'Right focuses a target in the left slide: ' + diag);
      if ((await focusedIn(homeA)) === 'Two') {
        await page.keyboard.press('ArrowRight');
        assert.ok(await waitFor(async () => (await focusedIn(homeA)) === 'Three', 5000), 'Right moves to the next target');
      }
      assert.equal(await focusedIn(homeA), 'Three');
      await page.keyboard.press('ArrowRight');
      assert.ok(await waitFor(async () => (await focusedIn(homeB)) === 'Go', 5000), 'key focus moved to the right zone');
      assert.ok(await waitFor(async () => (await frameOf(homeA).evaluate(() => document.body.className.indexOf('st-keys') >= 0)) === false, 3000), 'the left zone dropped its ring');   // st:key-blur arrives after the move
      await page.keyboard.press('Enter');
      assert.ok(await waitFor(() => at(t2), 10000), 'the right zone opened its page');
      await new Promise((r) => setTimeout(r, 1000));
      assert.ok(at(homeA) && !at(s2) && !at(s3), 'the left zone stayed home');

      // Left from the right zone's page (one target, nothing to its left) comes back to the left zone.
      await page.keyboard.press('ArrowLeft');
      assert.ok(await waitFor(async () => (await focusedIn(t2)) !== null, 5000), 'Left focuses the target on the right zone\'s page');
      await page.keyboard.press('ArrowLeft');
      assert.ok(await waitFor(() => frameOf(homeA).evaluate(() => document.body.className.indexOf('st-keys') >= 0), 5000), 'key focus back in the left zone, its ring showing');
      assert.deepEqual(page.errors, [], 'the player never threw');
    } finally {
      await ctx.close();
    }
  });
});
