'use strict';

/*
 * QA pass 9 fresh9-2, in a real browser: Simple view "Change what a screen shows > Add to what it
 * shows now" published the screen's whole list, so an agency contractor's upload that was meant to
 * wait for an administrator went live with it (the page never mentioned it). Now the waiting rows
 * are named and the person chooses: only the new items (the others keep waiting), put them on too,
 * or cancel (nothing changes).
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

const PNG = (seed) => {
  // A tiny PNG, made distinct per name so the library dedupe never folds two together.
  const base = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');
  return Buffer.concat([base, Buffer.from(seed)]);
};

let srv, browser;
before(async () => {
  if (SKIP) return;
  srv = await startServer('qa9-simple-waiting');
  await srv.api('PUT', '/auth/me', { ui_mode: 'simple', name: 'Sue Officer', language: 'en' });
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

async function image(name) {
  const f = path.join(os.tmpdir(), `st-qa9sw-${process.pid}-${name}`);
  fs.writeFileSync(f, PNG(name));
  try { return await srv.upload(f, 'image/png'); } finally { try { fs.unlinkSync(f); } catch { /* */ } }
}

/* The contractor's draft row, through the agency API, exactly as the QA run did. */
async function contractorUpload(playlistId, name) {
  const tok = await srv.api('POST', '/tokens', { name: 'Gig posters contractor', scope: 'agency', target_playlist_ids: [playlistId] });
  const fd = new FormData();
  fd.append('file', new Blob([PNG(name)], { type: 'image/png' }), name);
  const up = await fetch(`${srv.base}/api/agency/content`, { method: 'POST', headers: { Authorization: 'Bearer ' + tok.token }, body: fd }).then(async (r) => ({ status: r.status, body: await r.json() }));
  assert.equal(up.status, 201, JSON.stringify(up.body));
  const add = await fetch(`${srv.base}/api/agency/playlists/${playlistId}/items`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + tok.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ content_id: up.body.id }),
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  assert.equal(add.status, 201, JSON.stringify(add.body));
  return up.body;
}

async function screenWithWaitingUpload(tag) {
  const sale = await image(`sale-${tag}.png`);
  const winter = await image(`winter-${tag}.png`);
  const d = (await srv.api('POST', '/devices/web-player', { name: `Union bar ${tag}` })).device;
  const pl = await srv.api('POST', '/playlists', { name: `Union bar ${tag}` });
  await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: sale.id, duration_sec: 10 });
  await srv.api('POST', `/playlists/${pl.id}/publish`);
  await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });
  const quiz = await contractorUpload(pl.id, `quiz-night-UNREVIEWED-${tag}.png`);
  const before = await srv.api('GET', `/playlists/${pl.id}`);
  assert.equal(before.status, 'draft', 'the contractor\'s row waits as a draft');
  return { d, pl, sale, winter, quiz };
}
const live = async (plId) => JSON.parse((await srv.api('GET', `/playlists/${plId}`)).published_snapshot || '[]').map((i) => i.content_id);

async function open(hash) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e.stack || e.message).split('\n').slice(0, 6).join(' | ')));
  await page.setViewport({ width: 1280, height: 900 });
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

/* Add `contentId` to the screen through the Simple change page, up to the waiting dialog. */
async function addFromLibrary(page, contentId) {
  assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('input[name="simpleHow"][value="add"]')), 20000), 'the change page shows');
  await page.click('input[name="simpleHow"][value="add"]');
  assert.ok(await waitFor(() => page.evaluate((id) => !!document.querySelector(`[data-lib-id="${id}"]`), contentId), 20000), 'the library lists the photo');
  await page.click(`[data-lib-id="${contentId}"]`);
  await page.click('[data-library-use]');
}
const dialogText = (page) => page.evaluate(() => document.querySelector('[data-waiting-list]')?.closest('.lib-dialog')?.innerText || null);
async function finishA11y(page) {
  // The accessibility check may ask "Publish anyway" (a photo with no description).
  for (let i = 0; i < 20; i++) {
    const done = await page.evaluate(() => {
      const go = document.querySelector('[data-a11y-go]');
      if (go) { go.click(); return 'clicked'; }
      return /live|showing|Sent for review|now shows/i.test(document.body.innerText) && !document.querySelector('[data-waiting]') ? 'done' : null;
    });
    if (done === 'done') return;
    await new Promise((r) => setTimeout(r, 250));
  }
}

test('fresh9-2: "Only mine" publishes the new photo and leaves the contractor\'s upload waiting', { skip: SKIP, timeout: 120000 }, async () => {
  const s = await screenWithWaitingUpload('a');
  const page = await open(`#/simple/change?device=${encodeURIComponent(s.d.id)}`);
  try {
    await addFromLibrary(page, s.winter.id);
    const text = await waitFor(() => dialogText(page), 15000);
    assert.ok(text && text.includes(s.quiz.filename), 'the dialog names the waiting upload: ' + text);
    await page.click('[data-waiting="mine"]');
    await finishA11y(page);
    assert.ok(await waitFor(async () => (await live(s.pl.id)).includes(s.winter.id), 15000), 'the new photo is live');
    const now = await live(s.pl.id);
    assert.deepEqual(now, [s.sale.id, s.winter.id], 'only the published list plus the new photo: ' + JSON.stringify(now));
    const pl = await srv.api('GET', `/playlists/${s.pl.id}`);
    const row = pl.items.find((i) => i.content_id === s.quiz.id);
    assert.ok(row, 'the contractor\'s row is still there');
    assert.equal(row.enabled, 1, 'switched back on, still waiting');
    assert.equal(pl.status, 'draft', 'and the list says it has a change waiting');
    assert.deepEqual(page.errors, []);
  } finally { await page.browserContext().close(); }
});

test('fresh9-2: "Put them on too" publishes both; Cancel changes nothing', { skip: SKIP, timeout: 120000 }, async () => {
  const s = await screenWithWaitingUpload('b');
  let page = await open(`#/simple/change?device=${encodeURIComponent(s.d.id)}`);
  try {
    await addFromLibrary(page, s.winter.id);
    assert.ok(await waitFor(() => dialogText(page), 15000), 'the dialog shows');
    await page.click('[data-waiting="cancel"]');
    assert.ok(await waitFor(() => page.evaluate(() => /Nothing was changed/.test(document.querySelector('[data-status]')?.textContent || '')), 10000), 'the status says nothing changed');
    const pl = await srv.api('GET', `/playlists/${s.pl.id}`);
    assert.ok(!pl.items.some((i) => i.content_id === s.winter.id), 'the photo was taken back off the list');
    assert.deepEqual(await live(s.pl.id), [s.sale.id], 'nothing went live');
  } finally { await page.browserContext().close(); }

  page = await open(`#/simple/change?device=${encodeURIComponent(s.d.id)}`);
  try {
    await addFromLibrary(page, s.winter.id);
    assert.ok(await waitFor(() => dialogText(page), 15000), 'the dialog shows');
    await page.click('[data-waiting="all"]');
    await finishA11y(page);
    assert.ok(await waitFor(async () => (await live(s.pl.id)).includes(s.winter.id), 15000), 'the new photo is live');
    const now = await live(s.pl.id);
    assert.ok(now.includes(s.quiz.id), 'and, as chosen, the waiting upload too: ' + JSON.stringify(now));
    assert.deepEqual(page.errors, []);
  } finally { await page.browserContext().close(); }
});

test('fresh9-2: with nothing waiting, no question is asked', { skip: SKIP, timeout: 120000 }, async () => {
  const sale = await image('sale-c.png');
  const winter = await image('winter-c.png');
  const d = (await srv.api('POST', '/devices/web-player', { name: 'Union foyer' })).device;
  const pl = await srv.api('POST', '/playlists', { name: 'Union foyer' });
  await srv.api('POST', `/playlists/${pl.id}/items`, { content_id: sale.id, duration_sec: 10 });
  await srv.api('POST', `/playlists/${pl.id}/publish`);
  await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });
  const page = await open(`#/simple/change?device=${encodeURIComponent(d.id)}`);
  try {
    await addFromLibrary(page, winter.id);
    await finishA11y(page);
    assert.ok(await waitFor(async () => (await live(pl.id)).includes(winter.id), 15000), 'the new photo is live');
    assert.equal(await dialogText(page), null, 'no waiting dialog');
    assert.deepEqual(page.errors, []);
  } finally { await page.browserContext().close(); }
});
