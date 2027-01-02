'use strict';
/*
 * A video wall played as one TV, in real Chrome against a real server: ten screens and a mirror. Every
 * screen must draw its own part of one slide, place its motion on the SERVER's clock (this machine's own clock,
 * so the error can be read directly), cut together, and go back to the ordinary way when told to.
 */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { SKIP, sleep, waitFor, startServer, launch, playerPage, player } = require('./helpers/web-player-e2e');
const N = Number(process.env.WALL_SCREENS) || 10;
const SHOTS = process.env.WALL_SHOTS;
let srv, browser;
before(async () => { if (SKIP) return; srv = await startServer('slidewall'); browser = await launch(['--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']); });
after(async () => { try { if (browser) await browser.close(); } catch { /* */ } if (srv) srv.stop(); });

const slide = (bg, word) => ({ dwell_sec: 6, template: { aspect: '53:3', background: bg, elements: [
  { slot: 'a', kind: 'text', box: { x: 2, y: 20, w: 90 }, style: { size_cqw: 2.5, color: '#ffffff' }, motion: { animation: 'slide-left', delay: 0, duration: 5 } },
  { slot: 'b', kind: 'text', box: { x: 45, y: 60, w: 50 }, style: { size_cqw: 2, color: '#ffffff' }, motion: { animation: 'rise', delay: 0.5, duration: 4 } }] },
  fields: { a: word.repeat(6), b: word } });

const wallFrame = async (page) => {
  for (const f of page.frames()) {
    const el = f === page.mainFrame() ? null : await f.frameElement().catch(() => null);
    if (el && await el.evaluate((e) => e.className === 'wall-slide' && e.style.opacity !== '0.001').catch(() => false)) return f;
  }
  return null;
};
// Server time minus this machine's: the same clock here, so "how wrong is the page" is now - Date.now(), both read fine.
const probe = async (page) => {
  const f = await wallFrame(page);
  if (!f) return null;
  return f.evaluate(() => { const p = JSON.parse(window.__stWallProbe()); p.err = p.now - (performance.timeOrigin + performance.now()); return p; }).catch(() => null);
};

describe('ten screens as one TV', { skip: SKIP }, () => {
  test('each its part, together on one clock, a mirror that shows it all, and back again', { timeout: 240000 }, async () => {
    const ds = [];
    for (let i = 0; i < N; i++) ds.push(await srv.webPlayerDisplay('S' + i));
    const deck = await srv.api('POST', '/slide-decks', { name: 'Wall', doc: { aspect: '53:3', slides: [slide('#102040', 'ONE '), slide('#402010', 'TWO ')] } });
    const pub = await srv.api('POST', `/slide-decks/${deck.id}/publish`);
    const pages = [];
    for (const d of ds) {
      const page = await playerPage(await browser.createBrowserContext());
      await page.setViewport({ width: 320, height: 180 });
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      pages.push(page);
    }
    for (const [i, p] of pages.entries()) assert.ok(await waitFor(() => player(p, 'socket && socket.connected && !!config.deviceId'), 40000), `screen ${i} connected`);
    await srv.api('POST', `/playlists/${pub.published.playlist_id}/assign`, { device_id: ds[3].id });

    // The link is opened BEFORE there is a wall.
    const mirror = await playerPage(await browser.createBrowserContext());
    await mirror.setViewport({ width: 1280, height: 720 });
    await mirror.goto(`${srv.base}/player?k=${encodeURIComponent(ds[3].key)}`, { waitUntil: 'domcontentloaded' });
    assert.ok(await waitFor(() => player(mirror, 'isPlaying === true && !wallConfig'), 40000), 'the mirror plays the one screen');

    const wall = await srv.api('POST', '/walls', { name: 'Ten', grid_cols: N, grid_rows: 1, playlist_id: pub.published.playlist_id });
    await srv.api('PUT', `/walls/${wall.id}/devices`, { devices: ds.map((d, i) => ({ device_id: d.id, grid_col: i, grid_row: 0, canvas_x: i * 320, canvas_y: 0, canvas_width: 320, canvas_height: 180 })) });
    await srv.api('PUT', `/walls/${wall.id}`, { slide_sync: true });
    for (const [i, p] of pages.entries()) assert.ok(await waitFor(() => probe(p), 30000), `screen ${i} shows its part`);
    assert.ok(await waitFor(() => probe(mirror), 20000), 'the open mirror went over to the wall by itself');
    await sleep(6000);

    const got = [];
    for (let k = 0; k < 20; k++) {
      got.push((await Promise.all([...pages, mirror].map(probe))));
      await sleep(430);
    }
    const errs = [], motions = [], spreads = [];
    for (const row of got) {
      const r = row.filter(Boolean);
      if (r.length < N + 1 || new Set(r.map((x) => x.t0)).size > 1) continue;   // read across a cut
      r.forEach((x) => { errs.push(x.err); motions.push(Math.abs(x.motion)); });
      spreads.push(Math.max(...r.map((x) => x.err)) - Math.min(...r.map((x) => x.err)));
    }
    spreads.sort((a, b) => a - b);
    // An answer's two legs cannot be told apart, so a clock can be wrong by half its quickest round trip and no more.
    const rtts = await Promise.all([...pages, mirror].map((p) => player(p, 'Math.min(...wallClock.samples.map((x) => x.rtt))')));
    console.log(`quickest clock answer per page, ms: ${rtts.map((x) => x.toFixed(1)).join(' ')}; worst error per page: ${[...pages, mirror].map((_, i) => Math.max(...got.map((r) => (r[i] ? Math.abs(r[i].err) : 0))).toFixed(1)).join(' ')}`);
    console.log(`wall of ${N} + mirror: ${spreads.length} readings; first-to-last median ${spreads[spreads.length >> 1].toFixed(2)} ms, worst ${spreads[spreads.length - 1].toFixed(2)} ms; motion off its clock by at most ${Math.max(...motions).toFixed(2)} ms`);
    assert.ok(spreads.length >= 10, `enough readings (${spreads.length})`);
    assert.ok(spreads[spreads.length >> 1] <= 3, 'first to last within 3 ms');
    assert.ok(Math.max(...motions) < 1.5, 'animations sit on the clock');
    const now = await Promise.all(pages.map(probe));
    now.forEach((p, i) => assert.ok(Math.abs(p.slice[0] - i / N) < 1e-4 && Math.abs(p.slice[2] - 1 / N) < 1e-4, `screen ${i} has its own part`));
    const m = await probe(mirror);
    assert.ok(Math.abs(m.slice[0]) < 1e-4 && Math.abs(m.slice[2] - 1) < 1e-4, 'the mirror has all of it');
    const box = await mirror.evaluate(() => { const r = document.querySelector('.wall-slide').getBoundingClientRect(); return [r.x, r.width, r.y, r.height]; });
    assert.ok(Math.abs(box[0]) < 2 && Math.abs(box[1] - 1280) < 3 && Math.abs(box[3] - 72) < 3 && Math.abs(box[2] - 324) < 3, 'whole and in shape: ' + box);
    if (SHOTS) { await mirror.screenshot({ path: path.join(SHOTS, 'mirror.png') }); for (const i of [0, 4, 5]) await pages[i].screenshot({ path: path.join(SHOTS, `s${i}.png`) }); }

    // A screen that restarts lands in step.
    await pages[7 % N].reload({ waitUntil: 'domcontentloaded' });
    const back = await waitFor(async () => { const p = await probe(pages[7 % N]); return p && Math.abs(p.err) < 3 ? p : null; }, 30000);
    assert.ok(back, 'a restarted screen is in step');

    await srv.api('PUT', `/walls/${wall.id}`, { slide_sync: false });
    assert.ok(await waitFor(async () => !(await wallFrame(pages[0])) && player(pages[0], 'wallConfig && !wallConfig.canvas_layout'), 15000), 'off: the wall plays the way it did');
    assert.ok(await waitFor(() => player(mirror, '!wallConfig && isPlaying'), 15000), 'and the mirror with it');
    for (const p of [...pages, mirror]) assert.deepEqual(p.errors, []);
  });

  test('screens placed anywhere: sizes, offsets, a gap, one on its side, and one moved while it plays', { timeout: 180000 }, async () => {
    const at = [
      { x: 0, y: 40, w: 640, h: 360 },                     // big, and lower than the rest
      { x: 700, y: 0, w: 320, h: 180 },                    // small, across a gap
      { x: 1020, y: 0, w: 180, h: 320, rotation: 90 },     // on its side
      { x: 700, y: 180, w: 320, h: 180 }];
    const ds = [], pages = [];
    for (let i = 0; i < at.length; i++) ds.push(await srv.webPlayerDisplay('M' + i));
    const marks = [[3, 20], [30, 60], [62, 15], [88, 70], [70, 70]].map(([x, y], i) => ({ slot: 'm' + i, kind: 'text', box: { x, y, w: 8 }, style: { size_cqw: 2, color: '#ffffff' } }));
    // Player window: a little inside the screens on the left, so that is honoured too.
    const win = { x: 100, y: 0, w: 1100, h: 400 };
    const deck = await srv.api('POST', '/slide-decks', { name: 'Odd', doc: { aspect: '11:4', slides: [{ dwell_sec: 30, template: { aspect: '11:4', background: '#203040', elements: marks }, fields: Object.fromEntries(marks.map((m) => [m.slot, 'X'])) }] } });
    const pub = await srv.api('POST', `/slide-decks/${deck.id}/publish`);
    for (const d of ds) {
      const page = await playerPage(await browser.createBrowserContext());
      await page.setViewport({ width: 640, height: 360 });
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      pages.push(page);
    }
    for (const p of pages) assert.ok(await waitFor(() => player(p, 'socket && socket.connected && !!config.deviceId'), 40000));
    const wall = await srv.api('POST', '/walls', { name: 'Odd', grid_cols: 4, grid_rows: 1, playlist_id: pub.published.playlist_id });
    const put = () => srv.api('PUT', `/walls/${wall.id}/devices`, { devices: ds.map((d, i) => ({ device_id: d.id, grid_col: i, grid_row: 0, rotation: at[i].rotation || 0, canvas_x: at[i].x, canvas_y: at[i].y, canvas_width: at[i].w, canvas_height: at[i].h })) });
    await put();
    await srv.api('PUT', `/walls/${wall.id}`, { player_x: win.x, player_y: win.y, player_width: win.w, player_height: win.h, slide_sync: true });

    // Where each mark is on the WALL, worked out from what one screen drew. Every screen must agree, and with the slide.
    const check = async (i) => {
      const f = await wallFrame(pages[i]);
      if (!f) return null;
      const got = await f.evaluate(() => ({ w: innerWidth, h: innerHeight, s: window.__stWall.slice, m: [...document.querySelectorAll('.stage .e')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top]; }) }));
      const box = await pages[i].evaluate(() => { const r = document.querySelector('.wall-slide').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
      const a = at[i], x1 = Math.max(win.x, a.x), y1 = Math.max(win.y, a.y), x2 = Math.min(win.x + win.w, a.x + a.w), y2 = Math.min(win.y + win.h, a.y + a.h);
      const want = [(x1 - win.x) / win.w, (y1 - win.y) / win.h, (x2 - x1) / win.w, (y2 - y1) / win.h];
      if (want.some((v, k) => Math.abs(v - got.s[k]) > 1e-4)) return null;
      return { got, box, want };
    };
    const verify = async (label) => {
      for (const i of at.keys()) {
        const r = await waitFor(() => check(i), 20000);
        assert.ok(r, `${label}: screen ${i} shows the part its place says`);
        r.got.m.forEach(([x, y], k) => {
          const wx = (r.want[0] + x / r.got.w * r.want[2]) * 100, wy = (r.want[1] + y / r.got.h * r.want[3]) * 100;
          assert.ok(Math.abs(wx - marks[k].box.x) < 0.25 && Math.abs(wy - marks[k].box.y) < 0.6, `${label}: screen ${i} mark ${k} at ${wx.toFixed(2)},${wy.toFixed(2)}`);
        });
        const fill = at[i].x >= win.x && at[i].x + at[i].w <= win.x + win.w && at[i].y >= win.y && at[i].y + at[i].h <= win.y + win.h;
        if (fill) assert.ok(Math.abs(r.box[0]) < 2 && Math.abs(r.box[1]) < 2 && Math.abs(r.box[2] - 640) < 3 && Math.abs(r.box[3] - 360) < 3, `${label}: screen ${i} is filled, turned or not: ${r.box}`);
        if (at[i].rotation) assert.ok(r.got.h > r.got.w, 'a screen on its side draws its part upright');
      }
    };
    await verify('as placed');
    at[3] = { x: 300, y: 20, w: 320, h: 180 };
    await put();
    await verify('after moving one');
    for (const p of pages) assert.deepEqual(p.errors, []);
  });
});
