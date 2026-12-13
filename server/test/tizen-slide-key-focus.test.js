'use strict';

/*
 * QA devices-1 on the Tizen app (tizen/js/app.js): the remote's OK went to every slide frame on the
 * stage, so two interactive slides in two layout zones both opened a page at once. Now the app
 * keeps key focus on one slide (the main zone's, else the largest, preferring one with tap
 * targets) and moves it between zones on st:key-edge, the same rule as the web player
 * (slide-key-focus-e2e.test.js) and Android's own focus.
 *
 * The app's key-focus code is run as it is, in headless Chrome, over two zones of real slides from
 * lib/slide-render.js, served at their /render addresses so their taps navigate.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const render = require('../lib/slide-render');
const { SKIP, launch, waitFor } = require('./helpers/web-player-e2e');

const APP = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', 'app.js'), 'utf8');
const START = APP.indexOf('  var keyFocusWin = null;');
const END = APP.indexOf('  // ---- boot ----');
const BLOCK = APP.slice(START, END);

test('tizen: the keys go to the slide with key focus, not every frame', () => {
  assert.ok(START > 0 && END > START, 'the key-focus block is where the test expects it');
  assert.match(APP, /forwardKeyToSlides\(e\.keyCode\)/);
  assert.match(BLOCK, /c\.w\.postMessage\(\{ type: 'st:key', keyCode: keyCode \}, '\*'\)/);
  assert.doesNotMatch(BLOCK, /for \(var i = 0; i < frames\.length; i\+\+\) \{[^}]*postMessage\(\{ type: 'st:key'/, 'no loop posting to every frame');
  // ES5: old Tizen engines run this file as it is.
  require('acorn').parse(BLOCK.replace(/^/, 'function f(){') + '}', { ecmaVersion: 5 });
  const player = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', 'player.js'), 'utf8');
  assert.match(player, /if \(zone\.main\) div\.setAttribute\('data-st-main', '1'\);/, 'a zone marked main is where key focus starts');
});

test('tizen browser: one OK opens one zone, and an arrow off the edge moves key focus', { skip: SKIP, timeout: 60000 }, async () => {
  const el = (slot, x, t) => ({ slot, kind: 'head', box: { x, y: 10, w: 40 }, tap: t });
  const back = render.renderSlideHtml({ template: { background: '#000', elements: [el('a', 5, { action: 'back' })] }, fields: { a: 'Back' } });
  const pages = {
    'w-home-a': render.renderSlideHtml({ template: { background: '#000', interactive: { idle_sec: 300 }, links: { s2: 'w-two', s3: 'w-three' },
      elements: [el('a', 5, { action: 'slide', slide: 's2' }), el('b', 55, { action: 'slide', slide: 's3' })] }, fields: { a: 'Two', b: 'Three' } }),
    'w-home-b': render.renderSlideHtml({ template: { background: '#000', interactive: { idle_sec: 300 }, links: { t2: 'w-b-two' },
      elements: [el('a', 5, { action: 'slide', slide: 't2' })] }, fields: { a: 'Go' } }),
    'w-two': back, 'w-three': back, 'w-b-two': back,
  };
  // The stage as js/player.js builds it: absolutely placed zone divs, one sandboxed slide frame each.
  const stage = `<!doctype html><html><body style="margin:0">
<div id="stage" style="position:relative;width:1280px;height:720px">
  <div style="position:absolute;left:0;top:0;width:60%;height:100%;overflow:hidden"><iframe id="a" sandbox="allow-scripts" style="border:0;width:100%;height:100%" src="/api/widgets/w-home-a/render"></iframe></div>
  <div style="position:absolute;left:60%;top:0;width:40%;height:100%;overflow:hidden"><iframe id="b" sandbox="allow-scripts" style="border:0;width:100%;height:100%" src="/api/widgets/w-home-b/render"></iframe></div>
</div>
<script>
(function () {
${BLOCK}
  document.addEventListener('keydown', function (e) {
    if ((e.keyCode === 13 || (e.keyCode >= 37 && e.keyCode <= 40)) && forwardKeyToSlides(e.keyCode)) e.preventDefault();
  }, true);
})();
</script></body></html>`;
  const server = http.createServer((req, res) => {
    const m = /^\/api\/widgets\/([^/?]+)\/render/.exec(req.url);
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(m && pages[m[1]] ? pages[m[1]] : stage);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
    await new Promise((r) => setTimeout(r, 500));
    const frameOf = (id) => page.frames().find((fr) => fr.url().includes(`/api/widgets/${id}/render`));
    const at = (id) => !!frameOf(id);
    const ring = (id) => frameOf(id).evaluate(() => document.body.className.indexOf('st-keys') >= 0);
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));

    await page.keyboard.press('Enter');
    assert.ok(await waitFor(() => at('w-two'), 5000), 'the main (larger, left) zone opened its first target');
    await pause(800);
    assert.ok(at('w-home-b') && !at('w-b-two'), 'the right zone did not move');

    await page.keyboard.press('Enter');
    assert.ok(await waitFor(() => at('w-home-a'), 5000), 'OK on page two went back');
    // Wait for each step instead of fixed pauses: on a CI runner the reloaded home slide could still
    // be loading, so keys sent on a timer were lost before its tap script was listening.
    const focusedIn = (id) => { const fr = frameOf(id); return fr ? fr.evaluate(() => { const a = document.activeElement; const t = a && a.getAttribute('data-st-tap') ? a : document.querySelector('[data-st-tap].st-kf'); return t ? t.textContent.trim() : null; }).catch(() => null) : null; };
    assert.ok(await waitFor(() => frameOf('w-home-a') && frameOf('w-home-a').evaluate(() => document.readyState === 'complete' && !!document.querySelector('[data-st-tap]')).catch(() => false), 5000), 'home A loaded again');
    await pause(300);   // its st:tap-ready reaches the player
    let last = null;
    for (let i = 0; i < 4 && !(await ring('w-home-b').catch(() => false)); i++) {
      await page.keyboard.press('ArrowRight');
      await waitFor(async () => { const f = await focusedIn('w-home-a'); const moved = f !== last || await ring('w-home-b').catch(() => false); if (moved) last = f; return moved; }, 3000);
    }
    assert.ok(await waitFor(() => ring('w-home-b'), 5000), 'Right off the left slide\'s edge moved key focus to the right zone');
    assert.ok(await waitFor(async () => (await ring('w-home-a')) === false, 3000), 'and the left slide dropped its ring');   // st:key-blur is delivered after the move
    await page.keyboard.press('Enter');
    assert.ok(await waitFor(() => at('w-b-two'), 5000), 'the right zone opened its page');
    await pause(800);
    assert.ok(at('w-home-a') && !at('w-two') && !at('w-three'), 'the left zone stayed home');
  } finally {
    await browser.close();
    server.close();
  }
});
