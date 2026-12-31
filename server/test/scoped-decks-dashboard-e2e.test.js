'use strict';
/*
 * #1192, slide decks in the real dashboard: an admin ticks a deck in the member group editor, and the
 * limited person then sees Slides with that deck only, no buttons the server refuses, and can edit and
 * publish it without an error message.
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Database = require('better-sqlite3');
const { SKIP, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser, ws, ed, mine, group;
const PW = 'ScopedDecksPassw0rd!';
const call = async (method, url, body, token) => {
  const r = await fetch(`${srv.base}/api${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || srv.token}` }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
// `email`: signed in like a person, with the account the sign-in answer carries. Without it the page
// starts knowing nothing about the account, as after a sign-in in another tab.
async function open(token, hash, email) {
  const user = email ? (await call('POST', '/auth/login', { email, password: PW })).body.user : null;
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1366, height: 900 });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((tok, u) => { localStorage.setItem('token', tok); if (u) localStorage.setItem('user', JSON.stringify(u)); localStorage.setItem('rd_onboarded', '1'); }, token, user);
  await page.goto(`${srv.base}/app#${hash}`, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  return page;
}
const shown = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.offsetParent !== null).length, sel);

before(async () => {
  if (SKIP) return;
  srv = await startServer('scoped-decks');
  ws = (await call('GET', '/auth/me')).body.current_workspace_id;
  const slide = (n) => ({ name: n, dwell_sec: 10, template: { elements: [{ kind: 'text', slot: 'title', x: 10, y: 10, w: 60, h: 20, text: n }] }, fields: { title: n } });
  mine = (await call('POST', '/slide-decks', { name: 'Lobby deck', doc: { slides: [slide('Hello')] } })).body;
  await call('POST', '/slide-decks', { name: 'Secret deck', doc: { slides: [slide('No')] } });
  const reg = await fetch(`${srv.base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'deck-editor@test.local', password: PW, name: 'Deck editor' }) }).then((r) => r.json());
  assert.ok(reg.token, JSON.stringify(reg));
  // No mail here, so no invitation to accept: the membership is written straight in.
  const db = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'));
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(ws, reg.user.id);
  db.close();
  const sw = await call('POST', '/auth/switch-workspace', { workspace_id: ws }, reg.token);
  assert.equal(sw.status, 200, JSON.stringify(sw.body));
  ed = { token: sw.body.token || reg.token, id: reg.user.id };
  for (const t of [srv.token, ed.token]) await call('PUT', '/auth/me', { ui_mode: 'advanced' }, t);
  const g = await call('POST', '/member-groups', { name: 'Info desk', member_ids: [ed.id], scope: { mode: 'limited', content_folders: [], playlists: [] } });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  group = g.body.id;
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

test('an admin ticks a deck; the limited person edits and publishes that deck and sees no other', { skip: SKIP, timeout: 120000 }, async () => {
  const admin = await open(srv.token, `/workspace/${ws}/members`);
  assert.ok(await waitFor(() => admin.evaluate(() => !!document.querySelector('[data-mg-edit]')), 20000), 'the group list');
  await admin.evaluate(() => document.querySelector('[data-mg-edit]').click());
  const box = `[data-mg-scope-deck="${mine.id}"]`;
  assert.ok(await waitFor(() => admin.evaluate((s) => !!document.querySelector(s), box), 10000), 'the deck is offered');
  await admin.evaluate((s) => { document.querySelector(s).click(); }, box);
  await admin.evaluate((s) => { [...document.querySelector(s).closest('.modal-overlay, [role=dialog], .modal').querySelectorAll('button')].filter((b) => b.classList.contains('btn-primary')).pop().click(); }, box);
  assert.ok(await waitFor(async () => (await call('GET', '/member-groups')).body.groups.find((g) => g.id === group).scope.slide_decks.length === 1, 10000), 'saved');

  const page = await open(ed.token, '/slides');
  assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('[data-deck-row]')), 20000), 'the deck list');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-deck-name]')].map((e) => e.textContent.trim())), ['Lobby deck']);
  assert.equal(await shown(page, '#newDeck, [data-dup], [data-del], .page-header a'), 0, 'nothing the server refuses is offered');
  assert.ok(await shown(page, '[data-view="slides"]'), 'Slides is in the menu');
  assert.equal(await shown(page, '[data-view="widgets"]'), 0);

  await page.evaluate(() => document.querySelector('[data-open]').click());
  assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('#saveBtn') && !!document.querySelector('#pubBtn')), 20000), 'the editor');
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(await shown(page, '#aiBar'), 0, 'no AI bar: the server refuses it');
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('style')].some((s) => /font-face[^}]*\/fonts\//.test(s.textContent))), 'the typefaces are loaded');
  await page.evaluate(() => document.querySelector('#pubBtn').click());
  assert.ok(await waitFor(async () => !!(await call('GET', `/slide-decks/${mine.id}`)).body.playlist_id, 20000), 'published');
  await new Promise((r) => setTimeout(r, 800));
  const errorToasts = await page.evaluate(() => [...document.querySelectorAll('.toast.error, .toast-error')].map((e) => e.textContent.trim()));
  assert.deepEqual(errorToasts, []);
  assert.deepEqual(page.errors, []);
});

test('a granted screen: the small Screens page, and choosing a playlist there', { skip: SKIP, timeout: 120000 }, async () => {
  const pl = (await call('POST', '/playlists', { name: 'Lobby loop' })).body;
  const secret = (await call('POST', '/playlists', { name: 'Secret loop' })).body;
  const screen = await srv.webPlayerDisplay('Lobby TV');
  await srv.webPlayerDisplay('Secret TV');
  assert.equal((await call('POST', `/playlists/${secret.id}/assign`, { device_id: screen.id })).status, 200);
  const g = await call('PUT', `/member-groups/${group}`, { scope: { mode: 'limited', content_folders: [], playlists: [pl.id], slide_decks: [mine.id], screens: [screen.id] } });
  assert.equal(g.status, 200, JSON.stringify(g.body));

  const page = await open(ed.token, '/');
  assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('[data-my-screen]')), 20000), 'the page');
  const text = await page.evaluate(() => document.querySelector('#myScreens').innerText);
  assert.match(text, /Lobby TV/);
  assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /Secret/, 'no other screen or playlist is named');
  assert.equal(await shown(page, '[data-view="dashboard"]'), 1, 'Screens is in the menu');
  if (process.env.ST_SHOTS) await page.screenshot({ path: process.env.ST_SHOTS + '/my-screens.png' });
  await page.select('[data-my-screen]', pl.id);
  assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('.lib-confirm-text')), 5000), 'asks first');
  await page.evaluate(() => [...document.querySelector('.lib-confirm-text').closest('.modal-overlay, [role=dialog], dialog, .modal').querySelectorAll('button')].filter((b) => /btn-primary|btn-danger/.test(b.className)).pop().click());
  assert.ok(await waitFor(async () => (await call('GET', `/devices/${screen.id}`)).body.playlist_id === pl.id, 10000), 'the screen has it');
  assert.ok(await waitFor(() => page.evaluate((id) => { const s = document.querySelector('[data-my-screen]'); return !!s && !s.disabled && s.value === id; }, pl.id), 10000), 'and the page says so');
  assert.deepEqual(page.errors, []);

  // The Simple view: a tile that opens the same page, and no list from the screens API.
  await call('PUT', '/auth/me', { ui_mode: 'simple' }, ed.token);
  const simple = await open(ed.token, '/', 'deck-editor@test.local');
  assert.ok(await waitFor(() => simple.evaluate(() => !!document.querySelector('.simple-task[href="#/screens"]')), 20000), 'the tile');
  if (process.env.ST_SHOTS) await simple.screenshot({ path: process.env.ST_SHOTS + '/my-screens-simple.png' });
  await simple.evaluate(() => document.querySelector('.simple-task[href="#/screens"]').click());
  assert.ok(await waitFor(() => simple.evaluate(() => !!document.querySelector('[data-my-screen]')), 20000), 'opens it');
  assert.deepEqual(simple.errors, []);
});
