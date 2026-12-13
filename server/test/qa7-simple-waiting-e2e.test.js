'use strict';

/*
 * QA pass 7 verify7-4, in a real browser: Simple view (where new accounts start) shows an imported
 * screen waiting for a player as "Waiting for a player" with "Pair a player", not as Offline, and
 * its Add screen guide offers "Takes the place of" so the new player takes the imported screen's
 * place instead of becoming another empty screen.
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
  srv = await startServer('qa7-simple');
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

test('verify7-4: Simple view pairs a player into an imported screen waiting for one', { skip: SKIP, timeout: 180000 }, async () => {
  const im = await srv.api('POST', '/status/import', { format: 'screentinker-export-v3',
    devices: [{ id: 'old-l', name: 'Wall L' }, { id: 'old-r', name: 'Wall R' }] });
  const wallL = im.device_pairings.find((d) => d.name === 'Wall L').device_id;
  const wallR = im.device_pairings.find((d) => d.name === 'Wall R').device_id;

  const page = await open('#/');
  const player = await waitingPlayer();
  try {
    assert.ok(await waitFor(() => page.evaluate(() => document.querySelectorAll('.simple-screen-wrap').length === 2), 20000), 'Simple home lists both screens');
    const cards = await page.evaluate(() => [...document.querySelectorAll('.simple-screen-wrap')].map((w) => ({
      name: w.querySelector('.simple-screen-name').textContent,
      status: w.querySelector('.simple-screen-status').textContent,
      pair: (w.querySelector('[data-pair-waiting]') || {}).textContent || null,
    })));
    for (const c of cards) {
      assert.equal(c.status, 'Waiting for a player', JSON.stringify(c));
      assert.equal(c.pair, 'Pair a player', JSON.stringify(c));
    }

    // Pair a player on Wall L: the guide opens on its pairing step with Wall L picked.
    await page.click(`[data-pair-waiting="${wallL}"]`);
    assert.ok(await waitFor(() => page.evaluate(() => {
      const w = document.getElementById('onboardReplacesWrap');
      return !!w && w.style.display !== 'none' && document.getElementById('onboardReplaces').options.length === 3;
    }), 15000), 'the pairing step offers "Takes the place of"');
    assert.equal(await page.evaluate(() => document.getElementById('onboardReplaces').value), wallL, 'Wall L is picked');
    assert.ok(await page.evaluate(() => !!document.getElementById('onboardPairingCode')), 'it is the pairing step');
    await page.type('#onboardPairingCode', player.code);
    await page.click('#nextBtn');

    const moved = await waitFor(async () => {
      const list = await srv.api('GET', '/devices');
      const me = list.find((d) => d.id === player.id);
      return me && me.name === 'Wall L' && !list.some((d) => d.id === wallL) ? list : null;
    }, 15000);
    assert.ok(moved, 'the player took Wall L\'s place: ' + JSON.stringify((await srv.api('GET', '/devices')).map((d) => [d.id, d.name, d.waiting_for_player])));
    assert.ok(moved.find((d) => d.id === wallR).waiting_for_player, 'Wall R still waits');

    // The plain Add screen guide offers the screen still waiting, with nothing picked.
    await page.evaluate(() => { location.hash = '#/'; });
    await page.evaluate(() => { location.hash = '#/add-screen'; });
    await page.waitForFunction(() => !!document.getElementById('nextBtn'), { timeout: 15000 });
    await page.click('#nextBtn');
    assert.ok(await waitFor(() => page.evaluate(() => {
      const w = document.getElementById('onboardReplacesWrap');
      return !!w && w.style.display !== 'none';
    }), 15000), 'Add screen offers the waiting screen');
    const opts = await page.evaluate(() => [...document.getElementById('onboardReplaces').options].map((o) => [o.value, o.textContent]));
    assert.deepEqual(opts.map((o) => o[0]), ['', wallR]);
    assert.equal(opts[1][1], 'Wall R');
    assert.equal(await page.evaluate(() => document.getElementById('onboardReplaces').value), '', 'nothing picked by default');
    assert.deepEqual(page.errors, []);
  } finally {
    player.sock.close();
    await page.browserContext().close();
  }
});
