'use strict';

/*
 * QA pass 4, the dashboard in a real browser:
 *
 *   ui4-1  an in-page confirm, prompt or dialog closes when the user leaves the page (Back, a hash
 *          link), as a cancel: nothing is deleted or renamed on the page they left
 *   ui4-2  an emergency alert raised with a message and no headline says what is live
 *   ui4-3  the Activity page names what was done ("created video wall"), not the route template
 *   ui4-5  the language pickers apply on an explicit choice, not on every arrow key
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, sleep, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser, deviceId;

before(async () => {
  if (SKIP) return;
  srv = await startServer('ui-qa4');
  await srv.api('PUT', '/auth/me', { ui_mode: 'advanced', name: 'Alex Admin', language: 'en' });
  deviceId = (await srv.webPlayerDisplay('Lobby')).id;
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

async function open(hash, { lang = 'en' } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e.stack || e.message).split('\n').slice(0, 6).join(' | ')));
  await page.setViewport({ width: 1440, height: 900 });
  await page.evaluateOnNewDocument((t, l) => {
    try {
      if (window.top !== window) return;
      localStorage.setItem('token', t);
      localStorage.setItem('rd_onboarded', '1');
      if (l) localStorage.setItem('rd_lang', l);
    } catch { /* */ }
  }, srv.token, lang);
  await page.goto(`${srv.base}/app${hash}`, { waitUntil: 'domcontentloaded' });
  return page;
}
const has = (page, sel) => page.evaluate((s) => !!document.querySelector(s), sel);
const dialogs = (page) => page.evaluate(() => document.querySelectorAll('.lib-dialog-backdrop').length);
const inert = (page) => page.evaluate(() => [...document.body.children].filter((e) => e.inert).map((e) => e.id || e.className));
const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);
async function status(p) {
  const r = await fetch(srv.base + '/api' + p, { headers: { Authorization: 'Bearer ' + srv.token } });
  return r.status;
}

test('ui4-1: a delete confirm left open by Back closes as a cancel, and nothing is deleted', { skip: SKIP, timeout: 90000 }, async () => {
  const pl = await srv.api('POST', '/playlists', { name: 'Doomed 1' });
  const plId = pl.id || (pl.playlist && pl.playlist.id);
  const page = await open('#/screens');
  assert.ok(await waitFor(() => has(page, '.page-header'), 20000));
  await go(page, `#/playlists/${plId}`);
  assert.ok(await waitFor(() => has(page, '#deletePlaylistBtn'), 15000));
  await page.click('#deletePlaylistBtn');
  assert.ok(await waitFor(() => has(page, '.lib-dialog [data-yes]'), 5000), 'the confirm opens');
  await page.goBack();
  assert.ok(await waitFor(() => page.evaluate(() => location.hash === '#/screens'), 5000));
  assert.ok(await waitFor(async () => (await dialogs(page)) === 0, 5000), 'the confirm is gone');
  assert.deepEqual(await inert(page), [], 'the page behind it is usable again');
  await sleep(800);
  assert.equal(await status(`/playlists/${plId}`), 200, 'the playlist was not deleted');
  assert.equal(await page.evaluate(() => location.hash), '#/screens', 'and the browser was not sent back to it');

  // A hash link does the same.
  await go(page, `#/playlists/${plId}`);
  assert.ok(await waitFor(() => has(page, '#deletePlaylistBtn'), 15000));
  await page.click('#deletePlaylistBtn');
  assert.ok(await waitFor(() => has(page, '.lib-dialog [data-yes]'), 5000));
  await go(page, '#/content');
  assert.ok(await waitFor(async () => (await dialogs(page)) === 0, 5000));
  assert.equal(await status(`/playlists/${plId}`), 200);

  // A dialog opened for the page the router is about to draw stays (it is not the old page's).
  const kept = await page.evaluate(async () => {
    const m = await import('/js/components/library/dialog.js');
    location.hash = '#/screens';
    const p = m.alertDialog({ message: 'For the next page' });
    await new Promise((r) => setTimeout(r, 1500));
    const n = document.querySelectorAll('.lib-dialog-backdrop').length;
    document.querySelector('.lib-dialog [data-yes]')?.click();
    await p;
    return n;
  });
  assert.equal(kept, 1, 'a dialog opened just after a hash change is not closed by it');
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('ui4-1: a prompt and the emergency dialog close on a route change too, and resolve as cancelled', { skip: SKIP, timeout: 90000 }, async () => {
  const before0 = (await srv.api('GET', `/devices/${deviceId}`)).name;
  const page = await open(`#/device/${deviceId}`);
  assert.ok(await waitFor(() => has(page, '#renameBtn'), 20000));
  await page.click('#renameBtn');
  assert.ok(await waitFor(() => has(page, '.lib-dialog input'), 5000), 'the rename prompt opens');
  await page.type('.lib-dialog input', ' renamed');
  await go(page, '#/content');
  assert.ok(await waitFor(async () => (await dialogs(page)) === 0, 5000), 'the prompt is gone');
  await sleep(800);
  assert.equal((await srv.api('GET', `/devices/${deviceId}`)).name, before0, 'the screen was not renamed');

  // The promise itself: a confirm answers false and a prompt null.
  const answers = await page.evaluate(async () => {
    const m = await import('/js/components/library/dialog.js');
    const c = m.confirmDialog({ message: 'Delete it?' });
    const p = m.promptDialog({ label: 'Name', value: 'x' });
    await new Promise((r) => setTimeout(r, 100));
    location.hash = '#/screens';
    return [await c, await p];
  });
  assert.deepEqual(answers, [false, null]);

  await go(page, '#/alerts');
  assert.ok(await waitFor(() => has(page, '#emergencyNowCard [data-em-raise]'), 15000));
  await page.click('#emergencyNowCard [data-em-raise]');
  assert.ok(await waitFor(() => has(page, '#emNowHeadline'), 5000), 'the Raise dialog opens');
  await page.type('#emNowHeadline', 'Not sent');
  await go(page, '#/content');
  assert.ok(await waitFor(async () => (await dialogs(page)) === 0, 5000), 'the Raise dialog is gone');
  assert.deepEqual(await inert(page), []);
  assert.deepEqual((await srv.api('GET', '/automation/emergency')).live, [], 'nothing was raised');
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('ui4-2: an alert with a message and no headline shows the message on Screens and Alerts', { skip: SKIP, timeout: 90000 }, async () => {
  await srv.api('POST', '/automation/emergency/raise', { message: '  Evacuate via the north stairs  ' });
  const st = await srv.api('GET', '/automation/emergency');
  assert.equal(st.live.length, 1);
  assert.equal(st.live[0].headline, '');
  assert.equal(st.live[0].message, 'Evacuate via the north stairs', 'the live list carries the message');
  try {
    const page = await open('#/screens');
    assert.ok(await waitFor(() => page.evaluate(() => /Evacuate via the north stairs/.test((document.querySelector('.emergency-live-banner') || {}).innerText || '')), 20000), 'the banner says it');
    await go(page, '#/alerts');
    assert.ok(await waitFor(() => page.evaluate(() => /: Evacuate via the north stairs$/.test(((document.querySelector('[data-em-state]') || {}).textContent || '').trim())), 15000), 'the Alerts card says it');
    // A headline wins over the message.
    await srv.api('POST', '/automation/emergency/end', {});
    await srv.api('POST', '/automation/emergency/raise', { headline: 'Fire', message: 'Leave now' });
    await go(page, '#/screens');
    assert.ok(await waitFor(() => page.evaluate(() => ((document.querySelector('.emergency-live-banner') || {}).innerText || '').includes('Fire')), 20000));
    assert.equal(await page.evaluate(() => document.querySelector('.emergency-live-banner').innerText.includes('Leave now')), false);
    assert.deepEqual(page.errors, []);
    await page.browserContext().close();
  } finally {
    await srv.api('POST', '/automation/emergency/end', {});
  }
});

test('ui4-3: the Activity page names what was done, not the API route', { skip: SKIP, timeout: 90000 }, async () => {
  const w = await srv.api('POST', '/walls', { name: 'QA wall' });
  await srv.api('DELETE', `/walls/${w.id || (w.wall && w.wall.id)}`);
  const page = await open('#/activity');
  assert.ok(await waitFor(() => page.evaluate(() => /created video wall/.test(document.getElementById('app').innerText)), 20000), 'created video wall');
  const text = await page.evaluate(() => document.getElementById('app').innerText);
  assert.match(text, /deleted video wall/);
  assert.doesNotMatch(text, /walls\/|:id|playlists\//, 'no route templates');
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('ui4-5: the language dialog moves with the arrow keys and applies on Enter', { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open('#/content');
  try {
    assert.ok(await waitFor(() => has(page, '#langMenuBtn'), 20000));
    await page.focus('#langMenuBtn');
    await page.keyboard.press('Enter');
    assert.ok(await waitFor(() => page.evaluate(() => document.activeElement && document.activeElement.id === 'langMenuSelect'), 5000), 'focus is on the picker');
    const codes = await page.evaluate(() => [...document.querySelectorAll('#langMenuSelect option')].map((o) => o.value));
    for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowDown'); await sleep(200); }
    const st = await page.evaluate(() => ({ lang: document.documentElement.lang, dlg: document.querySelectorAll('.lib-dialog-backdrop').length, focus: document.activeElement.id, value: document.getElementById('langMenuSelect').value }));
    assert.deepEqual(st, { lang: 'en', dlg: 1, focus: 'langMenuSelect', value: codes[3] }, 'the arrows only move the selection');
    await page.keyboard.press('Enter');
    assert.ok(await waitFor(() => page.evaluate((c) => document.documentElement.lang === c, codes[3]), 5000), 'Enter applies it');
    assert.equal(await dialogs(page), 0, 'and closes the dialog');
    assert.ok(await waitFor(() => page.evaluate(() => document.activeElement && document.activeElement.id === 'langMenuBtn'), 5000), 'focus goes back to the language button');
    assert.ok(await waitFor(async () => (await srv.api('GET', '/auth/me')).language === codes[3], 5000), 'saved on the account');

    // Apply button, and Escape changes nothing.
    await page.click('#langMenuBtn');
    assert.ok(await waitFor(() => has(page, '#langMenuSelect'), 5000));
    await page.focus('#langMenuSelect');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    await sleep(300);
    assert.equal(await page.evaluate(() => document.documentElement.lang), codes[3], 'Escape keeps the language');
    await page.click('#langMenuBtn');
    assert.ok(await waitFor(() => has(page, '#langMenuSelect'), 5000));
    await page.evaluate(() => { document.getElementById('langMenuSelect').value = 'en'; document.querySelector('[data-lang-apply]').click(); });
    assert.ok(await waitFor(() => page.evaluate(() => document.documentElement.lang === 'en'), 5000), 'Apply applies it');
    assert.deepEqual(page.errors, []);
  } finally {
    await srv.api('PUT', '/auth/me', { language: 'en' });
    await page.browserContext().close();
  }
});

test('ui4-5: the Settings language select applies on Enter or on leaving it, and keeps focus', { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open('#/settings');
  try {
    assert.ok(await waitFor(() => has(page, '#langSelect'), 20000));
    await page.focus('#langSelect');
    const codes = await page.evaluate(() => [...document.querySelectorAll('#langSelect option')].map((o) => o.value));
    await page.keyboard.press('ArrowDown'); await sleep(300);
    await page.keyboard.press('ArrowDown'); await sleep(300);
    assert.deepEqual(await page.evaluate(() => ({ lang: document.documentElement.lang, focus: document.activeElement.id })), { lang: 'en', focus: 'langSelect' }, 'the arrows do not switch the dashboard');
    await page.evaluate(() => { window.__oldSelect = document.getElementById('langSelect'); });
    await page.keyboard.press('Enter');
    assert.ok(await waitFor(() => page.evaluate((c) => document.documentElement.lang === c, codes[2]), 5000), 'Enter applies it');
    assert.ok(await waitFor(() => page.evaluate(() => document.activeElement && document.activeElement.id === 'langSelect' && document.activeElement !== window.__oldSelect), 5000), 'focus is on the new select');
    await sleep(1000);   // the page is drawn more than once
    assert.equal(await page.evaluate(() => document.activeElement.id), 'langSelect', 'and stays there');
    // Leaving the select applies a keyboard choice too.
    await page.keyboard.press('ArrowUp'); await sleep(300);
    assert.equal(await page.evaluate(() => document.documentElement.lang), codes[2]);
    await page.evaluate(() => { window.__oldSelect = document.getElementById('langSelect'); });
    await page.keyboard.press('Tab');
    assert.ok(await waitFor(() => page.evaluate((c) => document.documentElement.lang === c, codes[1]), 5000), 'blur applies it');
    // A mouse-style pick (no keyboard) is one step.
    assert.ok(await waitFor(() => page.evaluate(() => { const s = document.getElementById('langSelect'); return s && s !== window.__oldSelect; }), 10000));
    await sleep(1000);
    await page.select('#langSelect', 'en');
    assert.ok(await waitFor(() => page.evaluate(() => document.documentElement.lang === 'en'), 5000), 'a pick applies at once');
    assert.ok(await waitFor(async () => (await srv.api('GET', '/auth/me')).language === 'en', 5000), 'saved on the account');
    assert.deepEqual(page.errors, []);
  } finally {
    await srv.api('PUT', '/auth/me', { language: 'en' });
    await page.browserContext().close();
  }
});
