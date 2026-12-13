'use strict';

/*
 * hands-3: onboarding's "Open the web player" opened /player in a new tab of the SAME browser, and the
 * next step then asked the person to read that tab's six-digit code and type it back. Now the guide
 * creates the display (POST /api/devices/web-player) and opens the tab on its ?k= link, so the player
 * pairs itself, and the guide goes straight on to the upload step. The code path stays for real TVs.
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, sleep, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser, page;
const errors = [];

before(async () => {
  if (SKIP) return;
  srv = await startServer('onboarding-browser-player');
  browser = await launch();
  page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((tok) => { localStorage.setItem('token', tok); localStorage.removeItem('rd_onboarded'); }, srv.token);
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

const devicesNow = async () => { const d = await srv.api('GET', '/devices'); return Array.isArray(d) ? d : d.devices || []; };

test('"Open the web player" pairs the player it opens and skips the code step', { skip: SKIP, timeout: 120000 }, async () => {
  await page.goto(`${srv.base}/app#/onboarding`, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.ok(await waitFor(() => page.evaluate(() => !!document.getElementById('nextBtn')), 20000), 'the guide opens');
  for (let i = 0; i < 6 && !(await page.evaluate(() => !!document.querySelector('[data-browser-player]'))); i++) {
    await page.evaluate(() => document.getElementById('nextBtn').click());
    await sleep(800);
  }
  assert.ok(await page.evaluate(() => !!document.querySelector('[data-browser-player]')), 'the player step');
  assert.equal((await devicesNow()).length, 0, 'no screen yet');

  const opened = new Promise((resolve) => browser.once('targetcreated', resolve));
  await page.click('[data-browser-player]');
  const target = await opened;
  const tab = await waitFor(async () => {
    const pages = await browser.pages();
    return pages.find((p) => /\/player\?k=/.test(p.url()));
  }, 15000);
  assert.ok(tab, `the new tab opens the player on its own link (target ${target.url()})`);

  // The guide moved past the code step by itself.
  assert.ok(await waitFor(() => page.evaluate(() => !!document.getElementById('onboardUseSample')), 15000), 'straight to the upload step');
  assert.equal(await page.evaluate(() => !!document.getElementById('onboardPairingCode')), false, 'no code to type');

  // And the player really is that display: it connects without a code.
  const online = await waitFor(async () => {
    const list = await devicesNow();
    return list.length === 1 && list[0].status === 'online' ? list[0] : null;
  }, 40000, 500);
  assert.ok(online, 'the opened player came online as the new screen');

  // Back to the pairing step: it says the player is connected and asks nothing.
  await page.evaluate(() => document.getElementById('prevBtn').click());
  assert.ok(await waitFor(() => page.evaluate(() => !!document.getElementById('onboardPairIntro')), 5000), 'the pairing step');
  const pairStep = await page.evaluate(() => ({
    codeShown: getComputedStyle(document.getElementById('onboardPairingCode').parentElement).display !== 'none',
    next: document.getElementById('nextBtn').textContent,
  }));
  assert.equal(pairStep.codeShown, false, 'the code box is put away');
  await page.evaluate(() => document.getElementById('nextBtn').click());
  assert.ok(await waitFor(() => page.evaluate(() => !!document.getElementById('onboardUseSample')), 5000), 'Next continues');
  assert.equal((await devicesNow()).length, 1, 'still one screen: nothing was created twice');
  assert.deepEqual(errors, [], 'nothing threw');
});
