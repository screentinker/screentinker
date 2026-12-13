'use strict';

/*
 * QA tv2-6: interactive slides answered only click and touchstart, and their tap targets could not
 * take focus, so on a TV remote OK and the arrows did nothing. Now:
 *   - a tappable element is focusable (tabindex 0, role button), with a ring once the keys are used;
 *   - the arrows move focus to the nearest tappable element that way, OK opens the focused one;
 *   - the same keys arrive from the player as {type:'st:key', keyCode} messages (Tizen and the web
 *     player keep focus for their own keys and forward arrows and OK to the slide frame).
 * The playlist HOLD (the interactive webpage mode, #473) still starts on a touch: see the docs.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const render = require('../lib/slide-render');
const { SKIP, launch } = require('./helpers/web-player-e2e');

const cfg = {
  template: {
    background: '#000', interactive: { idle_sec: 30 },
    elements: [
      { slot: 'a', kind: 'head', box: { x: 5, y: 5, w: 40 }, tap: { action: 'url', url: 'https://example.org/' } },
      { slot: 'b', kind: 'body', box: { x: 55, y: 5, w: 40 }, tap: { action: 'back' } },
      { slot: 'c', kind: 'body', box: { x: 5, y: 60, w: 40 }, tap: { action: 'url', url: 'https://example.net/' } },
    ],
  },
  fields: { a: 'Menu', b: 'Home', c: 'Map' },
};
const html = render.renderSlideHtml(cfg);

test('tappable elements can take focus and say they are buttons', () => {
  const tags = html.match(/<div data-st-tap="[^"]+"[^>]*>/g) || [];
  assert.equal(tags.length, 3);
  for (const t of tags) { assert.match(t, /tabindex="0"/); assert.match(t, /role="button"/); }
  assert.match(html, /body\.st-keys \[data-st-tap\]:focus \{ outline:/, 'a focus ring, only once the keys are in use');
});

test('both players forward the arrows and OK to a slide frame', () => {
  const tz = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', 'app.js'), 'utf8');
  assert.match(tz, /forwardKeyToSlides\(e\.keyCode\)/);
  assert.match(tz, /postMessage\(\{ type: 'st:key', keyCode: keyCode \}, '\*'\)/);
  for (const f of ['index.html', 'legacy.html']) {
    const web = fs.readFileSync(path.join(__dirname, '..', 'player', f), 'utf8');
    assert.ok(/type: ['"]st:key['"], keyCode(: keyCode)? \}/.test(web), `${f} forwards keys`);
    assert.ok(/stForwardKeyToSlides\(d\.keyCode \| 0\)/.test(web), `${f}: the webOS shell's host:key reaches the slide too`);
  }
});

test('browser: arrows move focus to the nearest target, OK opens it, and player messages do the same', { skip: SKIP, timeout: 60000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    // As a player frames it: the slide in an iframe, the parent keeping focus.
    await page.setContent('<!doctype html><html><body style="margin:0"><iframe id="f" style="border:0;width:1280px;height:720px"></iframe></body></html>');
    await page.evaluate((h) => new Promise((res) => { const f = document.getElementById('f'); f.onload = res; f.srcdoc = h; }), html);
    const frame = page.frames().find((fr) => fr !== page.mainFrame());
    const focused = () => frame.evaluate(() => { const a = document.activeElement; return a && a.getAttribute('data-st-tap') ? a.textContent.trim() : null; });
    const send = (kc) => page.evaluate((k) => document.getElementById('f').contentWindow.postMessage({ type: 'st:key', keyCode: k }, '*'), kc);
    const tick = () => new Promise((r) => setTimeout(r, 100));

    await send(39); await tick();
    assert.equal(await focused(), 'Menu', 'the first arrow focuses the first target');
    assert.equal(await frame.evaluate(() => document.body.className), 'st-keys');
    await send(39); await tick();
    assert.equal(await focused(), 'Home', 'right goes to the element on the right');
    await send(37); await tick();
    assert.equal(await focused(), 'Menu', 'left comes back');
    await send(40); await tick();
    assert.equal(await focused(), 'Map', 'down goes to the element below');
    await send(13); await tick();
    assert.equal(await frame.evaluate(() => !!document.querySelector('iframe[src="https://example.net/"]')), true, 'OK opens the focused target');
    await send(13); await tick();
    assert.equal(await frame.evaluate(() => !!document.querySelector('iframe[src^="https://example."]')), false, 'OK on the open page goes back');

    // Keys straight into the slide (a player that gives it focus) work the same way.
    await frame.focus('[data-st-tap="back"]');
    await page.keyboard.press('ArrowLeft'); await tick();
    assert.equal(await focused(), 'Menu');
    await page.keyboard.press('Enter'); await tick();
    assert.equal(await frame.evaluate(() => !!document.querySelector('iframe[src="https://example.org/"]')), true);

    // A message from anything but the parent is ignored.
    const ignored = await frame.evaluate(() => new Promise((res) => {
      const before = document.activeElement;
      window.postMessage({ type: 'st:key', keyCode: 40 }, '*');
      setTimeout(() => res(document.activeElement === before), 100);
    }));
    assert.equal(ignored, true);
  } finally {
    await browser.close();
  }
});
