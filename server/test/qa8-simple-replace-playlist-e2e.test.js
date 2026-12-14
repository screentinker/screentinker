'use strict';

/*
 * QA pass 8 verify8-1, in a real browser: when "Pair a player" on an imported screen hands the new
 * player that screen's playlist, the Simple view guide's last step says so ("What should this screen
 * play?" preselects the moved playlist, not "Nothing yet") and the upload step, which would offer to
 * fill a screen that is already filled, is skipped. A replaced screen that played nothing still gets
 * the upload step.
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const ioClient = require('socket.io-client');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser;

before(async () => {
  if (SKIP) return;
  srv = await startServer('qa8-simple');
  await srv.api('PUT', '/auth/me', { ui_mode: 'simple', name: 'Ada Admin', language: 'en' });
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

async function open(hash) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e.stack || e.message).split('\n').slice(0, 6).join(' | ')));
  await page.setViewport({ width: 1280, height: 860 });
  await page.evaluateOnNewDocument((tk) => {
    try {
      if (window.top !== window) return;
      localStorage.setItem('token', tk);
      localStorage.setItem('rd_onboarded', '1');
      localStorage.setItem('rd_lang', 'en');
    } catch { /* */ }
  }, srv.token);
  await page.goto(`${srv.base}/app${hash}`, { waitUntil: 'domcontentloaded' });
  return page;
}

/* A player showing a pairing code, as a real one does before it is paired. */
async function waitingPlayer() {
  const code = String(crypto.randomInt(100000, 1000000));
  const sock = ioClient(`${srv.base}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
  let registered = null;
  sock.on('connect', () => sock.emit('device:register', { pairing_code: code, device_info: { app_version: 'test' } }));
  sock.on('device:registered', (d) => { registered = d; });
  assert.ok(await waitFor(() => registered, 10000), 'the player registers');
  return { sock, code, id: registered.device_id };
}

test('verify8-1: a player that takes a screen\'s place keeps its playlist, and the guide says so', { skip: SKIP, timeout: 180000 }, async () => {
  const im = await srv.api('POST', '/status/import', { format: 'screentinker-export-v3',
    devices: [{ id: 'old-k', name: 'Kiosk' }, { id: 'old-s', name: 'Spare' }] });
  const kiosk = im.device_pairings.find((d) => d.name === 'Kiosk').device_id;
  const spare = im.device_pairings.find((d) => d.name === 'Spare').device_id;
  const pl = await srv.api('POST', '/playlists', { name: 'Welcome loop' });
  assert.ok(pl && pl.id, JSON.stringify(pl));
  await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: kiosk });
  assert.equal((await srv.api('GET', '/devices')).find((d) => d.id === kiosk).playlist_id, pl.id, 'Kiosk plays Welcome loop');

  const page = await open('#/');
  const player = await waitingPlayer();
  const player2 = await waitingPlayer();
  try {
    assert.ok(await waitFor(() => page.evaluate((id) => !!document.querySelector(`[data-pair-waiting="${id}"]`), kiosk), 20000), 'Kiosk offers Pair a player');
    await page.click(`[data-pair-waiting="${kiosk}"]`);
    assert.ok(await waitFor(() => page.evaluate((id) => document.getElementById('onboardReplaces')?.value === id, kiosk), 15000), 'Kiosk is picked');
    await page.type('#onboardPairingCode', player.code);
    await page.click('#nextBtn');

    // Straight to the last step, with the playlist Kiosk handed over selected.
    assert.ok(await waitFor(() => page.evaluate(() => {
      const s = document.getElementById('onboardPlaylistPick');
      return !!s && s.options.length > 1 && document.getElementById('onboardAssignBlock').style.display !== 'none';
    }), 15000), 'the last step shows the playlist picker');
    const step = await page.evaluate(() => {
      const s = document.getElementById('onboardPlaylistPick');
      return { value: s.value, label: s.options[s.selectedIndex].textContent, upload: !!document.getElementById('onboardUploadArea') };
    });
    assert.equal(step.value, pl.id, 'the moved playlist is preselected, not Nothing yet: ' + JSON.stringify(step));
    assert.match(step.label, /^Welcome loop/);
    assert.equal(step.upload, false, 'the upload step was skipped');
    const me = (await srv.api('GET', '/devices')).find((d) => d.id === player.id);
    assert.equal(me && me.name, 'Kiosk', 'the player took Kiosk\'s place');
    assert.equal(me.playlist_id, pl.id);

    // Finish leaves the playlist where it is.
    await page.click('#nextBtn');
    assert.ok(await waitFor(() => page.evaluate(() => !document.getElementById('onboardPlaylistPick')), 15000), 'the guide finished');
    assert.equal((await srv.api('GET', '/devices')).find((d) => d.id === player.id).playlist_id, pl.id, 'still Welcome loop');

    // A replaced screen with nothing to play still goes on to "Choose what it shows".
    await page.evaluate(() => { location.hash = '#/'; });
    assert.ok(await waitFor(() => page.evaluate((id) => !!document.querySelector(`[data-pair-waiting="${id}"]`), spare), 20000), 'Spare offers Pair a player');
    await page.click(`[data-pair-waiting="${spare}"]`);
    assert.ok(await waitFor(() => page.evaluate((id) => document.getElementById('onboardReplaces')?.value === id, spare), 15000), 'Spare is picked');
    await page.type('#onboardPairingCode', player2.code);
    await page.click('#nextBtn');
    assert.ok(await waitFor(() => page.evaluate(() => !!document.getElementById('onboardUploadArea')), 15000), 'the upload step follows');
    assert.deepEqual(page.errors, []);
  } finally {
    player.sock.close();
    player2.sock.close();
    await page.browserContext().close();
  }
});
