'use strict';

/*
 * QA devices-2: a page opened from an interactive slide never went home when the player does not
 * hold the slide (a layout zone, or any player without the interactive webpage mode). The idle
 * time lived only on the home slide (data-st-idle), and a linked page with no Interactive setting
 * of its own rendered without one, so nothing ever took the visitor back.
 *
 * Now moving between slides carries st_idle next to st_home, the /render route renders the linked
 * page with that idle time (lib/slide-tap.js homeIdle), and the tap script falls back to it.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { SKIP, launch } = require('./helpers/web-player-e2e');

process.env.JWT_SECRET = 'test-secret-idle-carry';

const db = new Database(':memory:');
db.exec('CREATE TABLE widgets (id TEXT PRIMARY KEY, widget_type TEXT, config TEXT, workspace_id TEXT);');
const dbModulePath = require.resolve('../db/database');
require.cache[dbModulePath] = { id: dbModulePath, filename: dbModulePath, loaded: true, exports: { db } };

const tap = require('../lib/slide-tap');
const render = require('../lib/slide-render');
const express = require('express');
const app = express();
app.use('/api/widgets', require('../routes/widgets'));
// A layout zone, as the web player frames one: the slide in an iframe, the parent keeping focus.
app.get('/zone', (req, res) => res.send('<!doctype html><html><body style="margin:0"><iframe id="f" style="border:0;width:640px;height:360px" src="/api/widgets/w-home-0001/render?device=d1"></iframe></body></html>'));
const server = app.listen(0);
let base;
test.before(async () => { await new Promise((r) => (server.listening ? r() : server.once('listening', r))); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server.close(); db.close(); });

const seed = (id, config) => db.prepare('INSERT INTO widgets (id, widget_type, config, workspace_id) VALUES (?,?,?,?)').run(id, 'slide', JSON.stringify(config), 'ws1');
seed('w-home-0001', {
  template: {
    background: '#000', interactive: { idle_sec: 15 }, links: { s2: 'w-two-0001' },
    elements: [{ slot: 'a', kind: 'head', box: { x: 5, y: 5, w: 40 }, tap: { action: 'slide', slide: 's2' } }],
  },
  fields: { a: 'Open page two' },
});
// Page two: not interactive and nothing to tap, the case that stayed forever.
seed('w-two-0001', { template: { background: '#000', elements: [{ slot: 'a', kind: 'head', box: { x: 5, y: 5, w: 60 } }] }, fields: { a: 'Page two' } });

test('homeIdle: only with a home and a whole number, clamped like the Interactive setting', () => {
  assert.equal(tap.homeIdle({ st_home: 'w-home-0001', st_idle: '30' }), 30);
  assert.equal(tap.homeIdle({ st_home: 'w-home-0001', st_idle: '2' }), tap.IDLE_MIN);
  assert.equal(tap.homeIdle({ st_home: 'w-home-0001', st_idle: '999999' }), tap.IDLE_MAX);
  assert.equal(tap.homeIdle({ st_idle: '30' }), null, 'no home, nothing to return to');
  assert.equal(tap.homeIdle({ st_home: 'w-home-0001' }), null);
  assert.equal(tap.homeIdle({ st_home: 'w-home-0001', st_idle: '30"><script>' }), null);
  assert.equal(tap.homeIdle({ st_home: 'bad id!', st_idle: '30' }), null);
  assert.equal(tap.homeIdle({ st_home: 'w-home-0001', st_idle: ['30', '40'] }), null);
});

test('renderSlideHtml: a linked page without its own idle time gets the carried one and the tap script', () => {
  const cfg = { template: { background: '#000', elements: [{ slot: 'a', kind: 'head', box: { x: 5, y: 5, w: 60 } }] }, fields: { a: 'x' } };
  assert.doesNotMatch(render.renderSlideHtml(cfg), /data-st-idle|st:key/, 'a plain slide renders as before');
  const html = render.renderSlideHtml(cfg, { homeIdle: 20 });
  assert.match(html, /<body data-st-idle="20">/);
  assert.match(html, /st:key/, 'the tap script is there to run the idle return');
  const own = render.renderSlideHtml({ ...cfg, template: { ...cfg.template, interactive: { idle_sec: 45 } } }, { homeIdle: 20 });
  assert.match(own, /<body data-st-idle="45">/, 'a page with its own idle time keeps it');
});

test('the /render route renders a linked page with the home slide\'s idle time', async () => {
  const plain = await (await fetch(`${base}/api/widgets/w-two-0001/render?st_home=w-home-0001`)).text();
  assert.doesNotMatch(plain, /data-st-idle/, 'no st_idle: as before');
  const carried = await (await fetch(`${base}/api/widgets/w-two-0001/render?device=d1&st_home=w-home-0001&st_idle=15`)).text();
  assert.match(carried, /<body data-st-idle="15"[ >]/);
});

test('the tap script carries st_idle to the pages it opens and drops it on the way home', () => {
  assert.match(tap.TAP_SCRIPT, /p\.st_home=home; if\(homeIdle>0\) p\.st_idle=String\(homeIdle\)/);
  assert.match(tap.TAP_SCRIPT, /if\(id===home\|\|!home\)\{ delete p\.st_home; delete p\.st_idle; \}/);
});

test('browser: in a zone, a page opened from the home slide goes home after the idle time', { skip: SKIP, timeout: 60000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 640, height: 360 });
    await page.goto(`${base}/zone`, { waitUntil: 'load' });
    // Read from the browser, not from the page around the frame: a slide is a null origin
    // (Content-Security-Policy: sandbox), so that page may not look into it.
    const frame = () => page.mainFrame().childFrames()[0];
    const where = () => { const u = new URL(frame().url()); return u.pathname + u.search; };
    const loaded = async (id, timeout) => {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        try {
          if (new URL(frame().url()).pathname === `/api/widgets/${id}/render` && await frame().evaluate(() => document.readyState) === 'complete') return;
        } catch { /* between two pages */ }
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error(`${id} was not shown within ${timeout} ms; the frame shows ${frame() && frame().url()}`);
    };
    await loaded('w-home-0001', 10000);
    await page.evaluate(() => document.getElementById('f').contentWindow.postMessage({ type: 'st:key', keyCode: 13 }, '*'));
    await loaded('w-two-0001', 10000);
    assert.match(where(), /st_home=w-home-0001/);
    assert.match(where(), /st_idle=15/);
    const opened = Date.now();
    await loaded('w-home-0001', 25000);
    const took = Date.now() - opened;
    assert.ok(took >= 14000, `went home after the idle time, not at once (${took} ms)`);
    assert.doesNotMatch(where(), /st_home|st_idle/, 'home is its own page again');
  } finally {
    await browser.close();
  }
});
