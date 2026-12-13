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
  assert.match(html, /body\.st-keys \[data-st-tap\]:focus, body\.st-keys \[data-st-tap\]\.st-kf \{ outline:/, 'a focus ring, only once the keys are in use, also where real focus was refused');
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

test('browser: when the engine refuses focus in the frame, arrows still move the target, show the ring and OK opens it', { skip: SKIP, timeout: 60000 }, async () => {
  // Newer Chrome ignores el.focus() inside a cross-origin sandboxed frame the user has not touched: the
  // arrows lit the ring but nothing moved and OK had no target (seen in CI). Simulated here by making
  // focus() a no-op inside the slide, so it fails on any Chrome without the st-kf tracking.
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    await page.setContent('<!doctype html><html><body style="margin:0"><iframe id="f" style="border:0;width:1280px;height:720px"></iframe></body></html>');
    await page.evaluate((h) => new Promise((res) => { const f = document.getElementById('f'); f.onload = res; f.srcdoc = h; }), html);
    const frame = page.frames().find((fr) => fr !== page.mainFrame());
    await frame.evaluate(() => { HTMLElement.prototype.focus = function () {}; });
    const target = () => frame.evaluate(() => { const t = document.querySelector('[data-st-tap].st-kf'); return t ? t.textContent.trim() : null; });
    const send = (kc) => page.evaluate((k) => document.getElementById('f').contentWindow.postMessage({ type: 'st:key', keyCode: k }, '*'), kc);
    const tick = () => new Promise((r) => setTimeout(r, 100));

    await send(39); await tick();
    assert.equal(await target(), 'Menu', 'the first arrow picks the first target');
    assert.equal(await frame.evaluate(() => document.activeElement.tagName), 'BODY', 'real focus did not move (as on newer Chrome)');
    assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector('.st-kf')).outlineStyle), 'solid', 'the ring shows on the target');
    await send(39); await tick();
    assert.equal(await target(), 'Home', 'right moves the target');
    assert.equal(await frame.evaluate(() => document.querySelectorAll('.st-kf').length), 1, 'only one target is marked');
    await send(37); await tick();
    await send(40); await tick();
    assert.equal(await target(), 'Map', 'down from Menu');
    await send(13); await tick();
    assert.equal(await frame.evaluate(() => !!document.querySelector('iframe[src="https://example.net/"]')), true, 'OK opens the marked target');
  } finally {
    await browser.close();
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
    const focused = () => frame.evaluate(() => { const a = document.activeElement; const t = a && a.getAttribute('data-st-tap') ? a : document.querySelector('[data-st-tap].st-kf'); return t ? t.textContent.trim() : null; });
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

/*
 * QA tv3-4: OK did nothing until an arrow had been pressed, on a fresh slide and again on every
 * page a tap opened, because nothing is focused when a slide loads. Now OK with nothing focused
 * opens the first target, and a page opened from the remote focuses its first target.
 */
test('browser: OK works on a fresh slide and again on the page it opened, with no arrow', { skip: SKIP, timeout: 60000 }, async () => {
  const http = require('node:http');
  const s1 = render.renderSlideHtml({
    template: {
      background: '#000', interactive: { idle_sec: 30 }, links: { s2: 'w-two', s3: 'w-three' },
      elements: [
        { slot: 'a', kind: 'head', box: { x: 5, y: 5, w: 40 }, tap: { action: 'slide', slide: 's2' } },
        { slot: 'b', kind: 'head', box: { x: 55, y: 5, w: 40 }, tap: { action: 'slide', slide: 's3' } },
      ],
    },
    fields: { a: 'Two', b: 'Three' },
  });
  const back = (label) => render.renderSlideHtml({
    template: { background: '#000', interactive: { idle_sec: 30 }, elements: [{ slot: 'a', kind: 'head', box: { x: 5, y: 5, w: 40 }, tap: { action: 'back' } }] },
    fields: { a: label },
  });
  const pages = { 'w-one': s1, 'w-two': back('Back from two'), 'w-three': back('Back from three') };
  const server = http.createServer((req, res) => {
    const m = /^\/api\/widgets\/([^/?]+)\/render/.exec(req.url);
    if (m && pages[m[1]]) { res.writeHead(200, { 'content-type': 'text/html' }); res.end(pages[m[1]]); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><html><body style="margin:0"><iframe id="f" style="border:0;width:1280px;height:720px" src="/api/widgets/w-one/render?device=d1"></iframe></body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
    const frame = () => page.frames().find((fr) => fr !== page.mainFrame());
    const send = (kc) => page.evaluate((k) => document.getElementById('f').contentWindow.postMessage({ type: 'st:key', keyCode: k }, '*'), kc);
    const loaded = (id) => page.waitForFunction((w) => {
      const f = document.getElementById('f');
      try { return f.contentWindow.location.pathname === `/api/widgets/${w}/render` && f.contentDocument.readyState === 'complete'; } catch (e) { return false; }
    }, { timeout: 10000 }, id);
    const focused = () => frame().evaluate(() => { const a = document.activeElement; const t = a && a.getAttribute('data-st-tap') ? a : document.querySelector('[data-st-tap].st-kf'); return t ? t.textContent.trim() : null; });
    const settle = () => new Promise((r) => setTimeout(r, 200));

    await loaded('w-one'); await settle();
    assert.equal(await focused(), null, 'nothing is focused when the slide opens');
    await send(13);
    await loaded('w-two'); await settle();
    assert.equal(await focused(), 'Back from two', 'the page OK opened has its target focused');
    await send(13);
    await loaded('w-one'); await settle();
    assert.equal(await focused(), 'Two', 'and so does the page Back returned to');
    await send(39); await settle();
    assert.equal(await focused(), 'Three');
    await send(13);
    await loaded('w-three'); await settle();
    assert.equal(await focused(), 'Back from three');
  } finally {
    await browser.close();
    server.close();
  }
});

test('a slide opened by touch does not take focus (the mark is from the remote only)', () => {
  const { TAP_SCRIPT } = require('../lib/slide-tap');
  assert.match(TAP_SCRIPT, /if\(a==='url'\) openUrl\(to\);/);
  assert.match(TAP_SCRIPT, /activate\(el\);\n  \}/, 'onTap activates without the key mark');
  assert.match(TAP_SCRIPT, /activate\(t, true\)/);
});
