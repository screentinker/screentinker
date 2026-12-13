'use strict';

/*
 * QA pass 5, the dashboard in a real browser:
 *
 *   journey f3  a new account starts in Simple view, which has no sidebar and so no language button
 *               there: Simple's own top bar, and the bar it shows on any other page, carry the same
 *               button and dialog, and the choice is saved on the account
 *   verify5-4   Activity lists an emergency raise once, in the UI language
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, sleep, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser;

before(async () => {
  if (SKIP) return;
  srv = await startServer('ui-qa5');
  await srv.api('PUT', '/auth/me', { ui_mode: 'simple', name: 'Ada Admin', language: 'en' });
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
  await page.setViewport({ width: 1280, height: 860 });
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
const visible = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && e.offsetParent !== null; }, sel);
const dialogs = (page) => page.evaluate(() => document.querySelectorAll('.lib-dialog-backdrop').length);

async function pickLanguage(page, btn, lang) {
  await page.click(btn);
  assert.ok(await waitFor(() => has(page, '#langMenuSelect'), 5000), 'the language dialog opens');
  await page.evaluate((l) => { document.getElementById('langMenuSelect').value = l; document.querySelector('[data-lang-apply]').click(); }, lang);
  assert.ok(await waitFor(() => page.evaluate((l) => document.documentElement.lang === l, lang), 5000), `${lang} applied`);
  assert.equal(await dialogs(page), 0, 'and the dialog closed');
}

test('journey f3: Simple view keeps a language button on its home and on other pages', { skip: SKIP, timeout: 120000 }, async () => {
  const page = await open('#/');
  try {
    assert.ok(await waitFor(() => has(page, '.simple-topbar'), 20000), 'Simple home is shown');
    assert.equal(await visible(page, '#langMenuBtn'), false, 'the sidebar button is not on screen in Simple');
    assert.ok(await visible(page, '#simpleLangBtn'), 'the Simple top bar has the language button');

    await pickLanguage(page, '#simpleLangBtn', 'de');
    assert.ok(await waitFor(async () => (await srv.api('GET', '/auth/me')).language === 'de', 5000), 'saved on the account');
    assert.ok(await waitFor(() => page.evaluate(() => document.activeElement && document.activeElement.id === 'simpleLangBtn'), 5000),
      'focus goes back to the language button');
    assert.ok(await waitFor(() => page.evaluate(() => /Erweitert/.test(document.querySelector('.simple-topbar').textContent)), 5000),
      'the top bar is drawn in German');

    // Another page in Simple view: the slim bar carries the button too, and follows the language.
    await page.evaluate(() => { location.hash = '#/settings'; });
    assert.ok(await waitFor(() => visible(page, '#simpleBackLangBtn'), 15000), 'the back bar has the language button');
    await pickLanguage(page, '#simpleBackLangBtn', 'en');
    assert.ok(await waitFor(() => page.evaluate(() => /Advanced/.test(document.getElementById('simpleBackBar').textContent)), 5000),
      'the back bar is drawn again in English');
    assert.equal(await page.evaluate(() => document.querySelectorAll('#simpleBackBar').length), 1, 'one bar, not two');
    assert.ok(await waitFor(async () => (await srv.api('GET', '/auth/me')).language === 'en', 5000));
    assert.deepEqual(page.errors, []);
  } finally {
    await srv.api('PUT', '/auth/me', { language: 'en' });
    await page.browserContext().close();
  }
});

test('verify5-4: Activity lists an emergency raise and end once, translated', { skip: SKIP, timeout: 120000 }, async () => {
  await srv.webPlayerDisplay('Lobby');
  await srv.api('POST', '/automation/emergency/raise', { headline: 'Fire drill', message: 'Use the stairs' });
  await srv.api('POST', '/automation/emergency/end', {});
  await srv.api('PUT', '/auth/me', { ui_mode: 'advanced' });
  const page = await open('#/activity', { lang: 'de' });
  try {
    await srv.api('PUT', '/auth/me', { language: 'de' });
    assert.ok(await waitFor(() => page.evaluate(() => /Fire drill/.test(document.body.textContent)), 20000), 'the raise is listed');
    await sleep(500);
    const text = await page.evaluate(() => document.body.textContent);
    const de = (await import('../../frontend/js/i18n/de.js')).default;
    assert.equal(text.split(de['activity.action_raised_emergency']).length - 1, 1, 'the raise is listed once, in German');
    assert.equal(text.split(de['activity.action_ended_emergency']).length - 1, 1, 'and the end once');
    assert.doesNotMatch(text, /emergency raised|beendet emergency/, 'no raw event words');
    assert.deepEqual(page.errors, []);
  } finally {
    await srv.api('PUT', '/auth/me', { language: 'en', ui_mode: 'simple' });
    await page.browserContext().close();
  }
});
