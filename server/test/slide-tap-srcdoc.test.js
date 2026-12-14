'use strict';

/*
 * QA devices-p9-1: on Tizen 5+ the slide cache mounts a held slide as a sandboxed iframe srcdoc
 * (tizen/js/slide-cache.js compose, tizen/js/player.js stMountHeld). Its address is about:srcdoc,
 * and the tap script took the slide's id and query from location, so a page opened from it got an
 * empty st_home and lost its device: on that page Back did nothing and the idle return never ran.
 *
 * Now the /render route writes the page's own address into it (data-st-addr, lib/slide-tap.js
 * pageAddr) and the script falls back to that when location is not a render address. Driven in
 * headless Chrome both ways, the slide loaded by URL and the same page mounted as the slide cache
 * mounts it: tap to another slide, Back home, tap again, and the idle time takes it home.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Database = require('better-sqlite3');
const { SKIP, launch, waitFor } = require('./helpers/web-player-e2e');

process.env.JWT_SECRET = 'test-secret-tap-srcdoc';

const db = new Database(':memory:');
db.exec('CREATE TABLE widgets (id TEXT PRIMARY KEY, widget_type TEXT, config TEXT, workspace_id TEXT);');
const dbModulePath = require.resolve('../db/database');
require.cache[dbModulePath] = { id: dbModulePath, filename: dbModulePath, loaded: true, exports: { db } };

const tap = require('../lib/slide-tap');
const render = require('../lib/slide-render');
const SlideCache = require(path.join(__dirname, '..', '..', 'tizen', 'js', 'slide-cache.js'));
const express = require('express');

const HOME = 'w-home-0009';
const TWO = 'w-two-0009';
const HOME_URL = `/api/widgets/${HOME}/render?device=d1&rev=5`;

const app = express();
app.use('/api/widgets', require('../routes/widgets'));
// A layout zone loaded by URL, sandboxed as every player frames a slide.
app.get('/zone-url', (req, res) => res.send(`<!doctype html><html><body style="margin:0"><iframe id="f" sandbox="allow-scripts" style="border:0;width:640px;height:360px" src="${HOME_URL}"></iframe></body></html>`));
// The same zone as the Tizen slide cache mounts it: the held page, composed, as a sandboxed srcdoc.
app.get('/zone-srcdoc', async (req, res) => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const held = await (await fetch(origin + HOME_URL)).text();
  const doc = SlideCache.compose(held, { base: origin, fonts: {}, strip: {}, end: null });
  res.send('<!doctype html><html><body style="margin:0"><iframe id="f" style="border:0;width:640px;height:360px"></iframe><script>'
    + 'var f=document.getElementById("f");f.setAttribute("sandbox","allow-scripts");f.srcdoc='
    + JSON.stringify(doc).replace(/</g, '\\u003c') + ';</script></body></html>');
});
const server = app.listen(0);
let base;
test.before(async () => { await new Promise((r) => (server.listening ? r() : server.once('listening', r))); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server.close(); db.close(); });

const seed = (id, config) => db.prepare('INSERT INTO widgets (id, widget_type, config, workspace_id) VALUES (?,?,?,?)').run(id, 'slide', JSON.stringify(config), 'ws1');
seed(HOME, {
  template: {
    background: '#000', interactive: { idle_sec: 15 }, links: { s2: TWO },
    elements: [{ slot: 'a', kind: 'head', box: { x: 5, y: 40, w: 40 }, tap: { action: 'slide', slide: 's2' } }],
  },
  fields: { a: 'Open page two' },
});
// Page two: a Back target and no Interactive setting of its own (it keeps home's idle time).
seed(TWO, {
  template: { background: '#000', elements: [{ slot: 'a', kind: 'head', box: { x: 5, y: 40, w: 80 }, tap: { action: 'back' } }] },
  fields: { a: 'Back home' },
});

test('pageAddr: the render path and the string query values, nothing else', () => {
  assert.equal(tap.pageAddr(HOME, { device: 'd1', rev: '5' }), `/api/widgets/${HOME}/render?device=d1&rev=5`);
  assert.equal(tap.pageAddr(HOME, {}), `/api/widgets/${HOME}/render`);
  assert.equal(tap.pageAddr(HOME, { device: ['a', 'b'], x: '"><script>' }), `/api/widgets/${HOME}/render?x=%22%3E%3Cscript%3E`);
  assert.equal(tap.pageAddr('bad id!', { device: 'd1' }), null);
  assert.equal(tap.pageAddr(null, {}), null);
});

test('renderSlideHtml: data-st-addr only on a page with the tap script', () => {
  const cfg = { template: { background: '#000', elements: [{ slot: 'a', kind: 'head', box: { x: 5, y: 5, w: 60 } }] }, fields: { a: 'x' } };
  assert.doesNotMatch(render.renderSlideHtml(cfg, { pageAddr: '/api/widgets/x/render' }), /data-st-addr/, 'a plain slide renders as before');
  const html = render.renderSlideHtml({ ...cfg, template: { ...cfg.template, interactive: { idle_sec: 30 } } }, { pageAddr: '/api/widgets/x/render?a=1&b="' });
  assert.match(html, / data-st-addr="\/api\/widgets\/x\/render\?a=1&amp;b=&quot;"/);
});

test('the /render route writes the address it was asked for', async () => {
  const html = await (await fetch(base + HOME_URL)).text();
  assert.match(html, new RegExp(` data-st-addr="/api/widgets/${HOME}/render\\?device=d1&amp;rev=5"`));
});

test('the tap script never writes an empty st_home', () => {
  assert.match(tap.TAP_SCRIPT, /if\(id===home\|\|!home\)\{ delete p\.st_home; delete p\.st_idle; \}/);
  assert.match(tap.TAP_SCRIPT, /b\.getAttribute\('data-st-addr'\)/);
});

for (const mode of ['url', 'srcdoc']) {
  test(`browser (${mode}): tap to page two, Back goes home, and the idle time goes home`, { skip: SKIP, timeout: 90000 }, async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 640, height: 360 });
      await page.goto(`${base}/zone-${mode}`, { waitUntil: 'load' });
      const frame = () => page.frames().find((f) => f.parentFrame() === page.mainFrame());
      const where = () => { const f = frame(); return f ? f.url() : ''; };
      const ready = async () => { try { return await frame().evaluate(() => document.readyState === 'complete' && !!document.querySelector('[data-st-tap]')); } catch (e) { return false; } };
      const onHome = async () => (mode === 'srcdoc' && where() === 'about:srcdoc' || where().includes(`/api/widgets/${HOME}/render`)) && ready();
      const onTwo = async () => where().includes(`/api/widgets/${TWO}/render`) && ready();
      const tapTarget = async () => {
        const r = await frame().evaluate(() => { const b = document.querySelector('[data-st-tap]').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
        await page.mouse.click(r[0], r[1]);
      };

      assert.ok(await waitFor(onHome, 10000), `home is up: ${where()}`);
      if (mode === 'srcdoc') assert.equal(where(), 'about:srcdoc', 'mounted as the slide cache mounts it');
      await tapTarget();
      assert.ok(await waitFor(onTwo, 10000), `the tap opened page two: ${where()}`);
      assert.match(where(), new RegExp(`st_home=${HOME}`), 'page two knows home');
      assert.match(where(), /device=d1/, 'and keeps the device');
      assert.match(where(), /st_idle=15/, 'and home\'s idle time');

      await tapTarget();
      assert.ok(await waitFor(async () => where().includes(`/api/widgets/${HOME}/render`) && ready(), 10000), `Back went home: ${where()}`);
      assert.doesNotMatch(where(), /st_home|st_idle/, 'home is its own page again');
      assert.match(where(), /device=d1/);

      await tapTarget();
      assert.ok(await waitFor(onTwo, 10000), `page two again: ${where()}`);
      const opened = Date.now();
      assert.ok(await waitFor(async () => where().includes(`/api/widgets/${HOME}/render`) && ready(), 25000), `the idle time went home: ${where()}`);
      assert.ok(Date.now() - opened >= 14000, 'after the idle time, not at once');
    } finally {
      await browser.close();
    }
  });
}
