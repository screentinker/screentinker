'use strict';
/*
 * The sound of a wall played as one TV, in a browser that wants a click first: the link somebody opened offers it
 * and then plays the deck's song where the slides are. A screen of the wall that is not its leader stays silent.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { SKIP, sleep, waitFor, startServer, launch, playerPage, player } = require('./helpers/web-player-e2e');
let srv, browser;
before(async () => { if (SKIP) return; srv = await startServer('wallsound'); browser = await launch(); });
after(async () => { try { if (browser) await browser.close(); } catch { /* */ } if (srv) srv.stop(); });

function silentWav(sec) {
  const n = 8000 * sec, b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  const f = path.join(os.tmpdir(), `song-${process.pid}.wav`); fs.writeFileSync(f, b); return f;
}
const bed = (p) => player(p, '({ there: !!bedEl, paused: bedEl ? bedEl.paused : null, muted: bedEl ? bedEl.muted : null, at: bedEl ? bedEl.currentTime : null, want: bedEl && bedEl.__stBedAt ? bedEl.__stBedAt.at + (Date.now() - bedEl.__stBedAt.since) / 1000 : null, offer: !!document.getElementById("slideAudioUnmute") })');

test('the mirror of a wall can be heard after a click, in time; a follower never', { skip: SKIP, timeout: 120000 }, async () => {
  const a = await srv.webPlayerDisplay('A'), b = await srv.webPlayerDisplay('B');
  const song = await srv.upload(silentWav(24), 'audio/wav');
  const slide = (w) => ({ dwell_sec: 12, template: { aspect: '32:9', background: '#102040', elements: [{ slot: 'a', kind: 'text', box: { x: 5, y: 30, w: 80 }, style: { size_cqw: 4, color: '#ffffff' } }] }, fields: { a: w } });
  const deck = await srv.api('POST', '/slide-decks', { name: 'Song', doc: { aspect: '32:9', music: song.id, music_sync: true, slides: [slide('ONE'), slide('TWO')] } });
  const pub = await srv.api('POST', `/slide-decks/${deck.id}/publish`);
  const open = async (d) => { const p = await playerPage(await browser.createBrowserContext()); await p.setViewport({ width: 640, height: 360 }); await p.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' }); return p; };
  const pages = [await open(a), await open(b)];
  for (const p of pages) assert.ok(await waitFor(() => player(p, 'socket && socket.connected && !!config.deviceId'), 30000), 'connected');
  const wall = await srv.api('POST', '/walls', { name: 'W', grid_cols: 2, grid_rows: 1, playlist_id: pub.published.playlist_id });
  await srv.api('PUT', `/walls/${wall.id}/devices`, { devices: [a, b].map((d, i) => ({ device_id: d.id, grid_col: i, grid_row: 0, canvas_x: i * 640, canvas_y: 0, canvas_width: 640, canvas_height: 360 })) });
  await srv.api('PUT', `/walls/${wall.id}`, { slide_sync: true });
  const mirror = await open(b);
  assert.ok(await waitFor(() => player(mirror, '!!(wallConfig && wallConfig.mirror)'), 30000), 'the link shows the wall');
  const before = await waitFor(async () => { const x = await bed(mirror); return x.there && x.offer ? x : null; }, 15000);
  assert.ok(before, 'the mirror has the song and offers its sound: ' + JSON.stringify(await bed(mirror)));
  await sleep(2500);                                                 // some way into the slide
  await mirror.mouse.click(320, 180);
  assert.ok(await waitFor(async () => { const x = await bed(mirror); return x.paused === false && x.muted === false && !x.offer; }, 5000), 'a click plays it: ' + JSON.stringify(await bed(mirror)));
  await sleep(2000);
  const on = await bed(mirror), d = Math.abs(on.at - on.want % 24);
  assert.ok(Math.min(d, 24 - d) < 0.4, 'where the slides are: ' + JSON.stringify(on));

  assert.ok(await player(pages[1], 'wallConfig && !wallConfig.is_leader && !wallConfig.mirror'), 'B is a follower');
  await pages[1].mouse.click(320, 180); await sleep(1000);
  const f = await bed(pages[1]);
  assert.ok(!f.there || f.muted || f.paused, 'a follower stays silent: ' + JSON.stringify(f));
  for (const p of [...pages, mirror]) assert.deepEqual(p.errors, []);
});
