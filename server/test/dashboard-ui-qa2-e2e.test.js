'use strict';

/*
 * Dashboard fixes from a UI QA pass, in a real browser:
 *
 *   - A workspace viewer was offered every playlist item control (duplicate, move, remove, the
 *     duration and date fields) and a screen's Rename / Move / Block / Remove, each answering 403.
 *   - Six older dialogs ignored Escape and stayed on top of the next page after Back or a hash link.
 *   - On a phone the layout editor squeezed its canvas to a thumbnail beside the zone list, and the
 *     playlist's sort/order row ran off the right edge.
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { SKIP, sleep, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser, viewerToken, playlistId, deviceId, layoutId;

async function signUp(base, email) {
  const r = await fetch(base + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'Passw0rd123' }),
  }).then((x) => x.json());
  if (!r.token) throw new Error('could not sign up: ' + JSON.stringify(r));
  return r.token;
}
async function call(base, token, method, p, body) {
  const r = await fetch(base + '/api' + p, {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { return text; }
}

before(async () => {
  if (SKIP) return;
  srv = await startServer('ui-qa2');
  const me = await srv.api('GET', '/auth/me');
  const ws = me.current_workspace_id;
  // Advanced view: the Add screen dialog (Simple view goes to a step-by-step page instead).
  await srv.api('PUT', '/auth/me', { ui_mode: 'advanced' });
  const pl = await srv.api('POST', '/playlists', { name: 'Main Loop' });
  playlistId = pl.id || (pl.playlist && pl.playlist.id);
  for (const n of ['Clock A', 'Clock B']) {
    const w = await srv.api('POST', '/widgets', { widget_type: 'clock', name: n, config: {} });
    await srv.api('POST', `/playlists/${playlistId}/items`, { widget_id: w.id, duration_sec: 10 });
  }
  deviceId = (await srv.webPlayerDisplay('Lobby')).id;
  const lay = await srv.api('POST', '/layouts', { name: 'L-Bar', width: 1920, height: 1080, zones: [
    { name: 'Main', x_percent: 0, y_percent: 0, width_percent: 75, height_percent: 100 },
    { name: 'Side', x_percent: 75, y_percent: 0, width_percent: 25, height_percent: 100 }] });
  layoutId = lay.id;

  const email = `viewer${crypto.randomBytes(3).toString('hex')}@x.test`;
  let tok = await signUp(srv.base, email);
  const inv = await srv.api('POST', `/workspaces/${ws}/invites`, { email, role: 'workspace_viewer' });
  await call(srv.base, tok, 'POST', `/auth/accept-invite/${inv.id}`);
  const sw = await call(srv.base, tok, 'POST', '/auth/switch-workspace', { workspace_id: ws });
  if (sw && sw.token) tok = sw.token;
  viewerToken = tok;
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

async function open(token, hash, { width = 1440, height = 900 } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.errors = [];
  // The stack, not just the message: a rare error seen once in CI ('Cannot set properties of null')
  // could not be reproduced locally, so a recurrence must name its line.
  page.on('pageerror', (e) => page.errors.push(String(e.stack || e.message).split('\n').slice(0, 6).join(' | ')));
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument((t) => {
    try { if (window.top !== window) return; localStorage.setItem('token', t); localStorage.setItem('rd_onboarded', '1'); } catch { /* */ }
  }, token);
  await page.goto(`${srv.base}/app${hash}`, { waitUntil: 'domcontentloaded' });
  return page;
}
const shown = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)]
  .filter((e) => e.getBoundingClientRect().width > 0 && !e.closest('[hidden]')).length, sel);

test('a workspace viewer gets the playlist rows without write controls', { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open(viewerToken, `#/playlists/${playlistId}`);
  assert.ok(await waitFor(() => page.evaluate(() => document.querySelectorAll('.playlist-item').length === 2), 20000), 'the rows render');
  for (const sel of ['.item-duplicate', '.item-move', '.item-remove', '.item-replace', '.item-schedule', '.item-select',
    '.playlist-item input:not([disabled])', '.playlist-item select:not([disabled])', '.playlist-item[draggable="true"]', '#playlistOrder']) {
    assert.equal(await shown(page, sel), 0, `${sel} is not offered to a viewer`);
  }
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('the playlist owner still gets them', { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open(srv.token, `#/playlists/${playlistId}`);
  assert.ok(await waitFor(() => page.evaluate(() => document.querySelectorAll('.playlist-item').length === 2), 20000));
  assert.equal(await shown(page, '.item-remove'), 2);
  assert.equal(await shown(page, '.item-duplicate'), 2);
  assert.equal(await shown(page, '.item-duration:not([disabled])'), 2);
  await page.browserContext().close();
});

test("a workspace viewer gets a screen's page without Rename, Move, Block or Remove", { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open(viewerToken, `#/device/${deviceId}`);
  assert.ok(await waitFor(() => page.evaluate(() => !!document.getElementById('devicePreviewBtn')), 20000), 'the page renders');
  for (const id of ['renameBtn', 'moveDeviceBtn', 'blockDeviceBtn', 'deleteDeviceBtn', 'configCopyBtn']) {
    assert.equal(await page.evaluate((i) => !!document.getElementById(i), id), false, `#${id} is not offered to a viewer`);
  }
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
  const own = await open(srv.token, `#/device/${deviceId}`);
  assert.ok(await waitFor(() => own.evaluate(() => !!document.getElementById('renameBtn') && !!document.getElementById('deleteDeviceBtn')), 20000), 'the owner keeps them');
  await own.browserContext().close();
});

const DIALOGS = [
  ['#/alerts', 'Add alert channel'],
  ['#/qr-codes', 'New tracked link'],
  ['#/playlists', '+ New Playlist'],
  ['#/emergency-feeds', 'Add emergency feed'],
  ['#/members', 'New group'],
  ['#/schedule', 'New schedule'],
  ['#/screens', 'Add screen'],
];
// The topmost full-screen overlay with a button in it, or null.
const overlay = (page) => page.evaluate(() => {
  const m = [...document.querySelectorAll('body *')].filter((x) => {
    const s = getComputedStyle(x);
    if (s.position !== 'fixed' || s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false;
    const r = x.getBoundingClientRect();
    return r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9 && x.id !== 'sidebarBackdrop' && x.querySelector('button');
  }).pop();
  return m ? ((m.querySelector('h2,h3') || {}).innerText || 'overlay') : null;
});
async function openDialog(page, route, label) {
  await page.evaluate((h) => { location.hash = h; }, route);
  return waitFor(() => page.evaluate((l) => {
    const el = [...document.querySelectorAll('.main-wrapper button')].find((x) => x.innerText.trim() === l && x.getBoundingClientRect().width);
    if (el) { el.click(); return true; }
    return false;
  }, label), 15000);
}

test('the older dialogs close on Escape and when the page changes', { skip: SKIP, timeout: 180000 }, async () => {
  const page = await open(srv.token, '#/');
  await sleep(1500);
  for (const [route, label] of DIALOGS) {
    assert.ok(await openDialog(page, route, label), `${label} opens on ${route}`);
    assert.ok(await waitFor(async () => !!(await overlay(page)), 5000), `${label} is showing`);
    await page.keyboard.press('Escape');
    assert.ok(await waitFor(async () => !(await overlay(page)), 3000), `${label} closes on Escape`);

    assert.ok(await openDialog(page, route, label), `${label} opens again`);
    assert.ok(await waitFor(async () => !!(await overlay(page)), 5000));
    await page.evaluate(() => { location.hash = '#/widgets'; });
    assert.ok(await waitFor(async () => !(await overlay(page)), 5000), `${label} does not stay over the next page`);
  }
  assert.deepEqual(page.errors, []);
  await page.browserContext().close();
});

test('on a phone the layout canvas keeps the width and the playlist order row stays on screen', { skip: SKIP, timeout: 90000 }, async () => {
  const page = await open(srv.token, `#/layout/${layoutId}`, { width: 390, height: 844 });
  assert.ok(await waitFor(() => page.evaluate(() => (document.getElementById('canvas') || {}).clientWidth > 0), 20000));
  const canvas = await page.evaluate(() => document.getElementById('canvas').getBoundingClientRect().width);
  assert.ok(canvas > 300, `the canvas is ${canvas}px wide on a 390px screen`);
  await page.evaluate((h) => { location.hash = h; }, `#/playlists/${playlistId}`);
  assert.ok(await waitFor(() => page.evaluate(() => { const o = document.getElementById('playlistOrder'); return !!o && o.getBoundingClientRect().width > 0; }), 20000));
  const right = await page.evaluate(() => document.getElementById('playlistOrder').getBoundingClientRect().right);
  assert.ok(right <= 390, `the Order dropdown ends at ${right}px`);
  await page.browserContext().close();
});
