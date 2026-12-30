'use strict';

/*
 * What a slide's "show this element when" condition, tap target and exit may put into the page:
 * data, never markup.
 *
 * The renderer adds those attributes to finished element markup with String.replace, and a
 * replacement STRING has a small language of its own: "$&" is the match, "$`" and "$'" are the text
 * before and after it. Text an author typed into a condition was escaped for HTML and then read as
 * that language, which put unescaped markup back. So the page is parsed here and compared with what
 * was typed, character for character.
 */
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-condmarkup-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { renderSlideHtml, normalizeSlide } = require('../lib/slide-render');
const { normalizeDeck } = require('../lib/slide-deck');
const { SKIP, startServer, launch, waitFor, playerPage, player } = require('./helpers/web-player-e2e');

// Inert text: nothing here is a script. Each is something a person could type into the field.
const VALUES = [
  'open', 'Tom & Jerry', '"quoted" and \'single\'', '<b data-planted="1">bold</b>', 'a > b < c',
  '$&', '$$', "$'", '$`', '$1 $2 $<name>', 'US$5', 'costs $$20 & more', '$& <i data-planted="1"> $\' " $`',
  "x$'\"><u data-planted=\"1\">y</u>", '営業中 (本日)', 'Größe: 5€ ✓ 🙂', '{{not a field}}', '\\u003cb\\u003e',
];
const slideWith = (value, extra = {}) => ({
  template: { elements: [
    { slot: 'a', kind: 'head', box: { x: 5, y: 5, w: 50 }, style: { size_cqw: 3 }, visible_when: { kind: 'value', field: '{{ds:raum.status}}', op: 'eq', value }, ...extra },
    { slot: 'b', kind: 'head', box: { x: 5, y: 40, w: 50 }, style: { size_cqw: 3 } },
  ] },
  fields: { a: 'FIRST', b: 'SECOND' },
});
const render = (value, status, extra) => renderSlideHtml(slideWith(value, extra), { resolveData: (slug, key) => (slug === 'raum' && key === 'status' ? status : undefined) });

const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
/** The condition attribute as a browser reads it: up to the first unescaped quote. */
function conditionIn(html) {
  const m = /<div data-st-vc="([^"]*)" class="e/.exec(html);
  assert.ok(m, 'the condition attribute is missing or broken');
  return JSON.parse(unescape(m[1]));
}

describe('condition text is data', () => {
  for (const value of VALUES) {
    test(JSON.stringify(value), () => {
      const html = render(value, 'something else');
      assert.equal(conditionIn(html).value, value, 'the condition does not hold what was typed');
      assert.ok(!html.includes('data-planted="1"'), 'typed text became an attribute');
      assert.ok(!/<(b|i|u) data-planted/.test(html), 'typed text became an element');
      // One wrapper per element, as many as the slide has.
      assert.equal(html.match(/<div [^>]*class="e[ "]/g).length, 2);
    });
  }

  test('the text survives a save: a new slide, an edited one and its reload are the same', () => {
    for (const value of VALUES) {
      const saved = normalizeDeck({ slides: [{ name: 'S', dwell_sec: 10, ...slideWith(value) }] });
      const reloaded = normalizeDeck(JSON.parse(JSON.stringify(saved)));
      for (const d of [saved, reloaded]) assert.equal(d.slides[0].template.elements[0].visible_when.value, value);
      assert.equal(conditionIn(renderSlideHtml(reloaded.slides[0], {})).value, value);
    }
  });

  test('the condition still decides: equal shows, different hides', () => {
    for (const value of VALUES.filter((v) => !v.includes('{{'))) {
      const hidden = (html) => /<div data-st-vc="[^"]*" class="e vh/.test(html);
      assert.equal(hidden(render(value, value)), false, `${value}: equal must show`);
      assert.equal(hidden(render(value, 'something else')), true, `${value}: different must hide`);
    }
  });
});

test('a tap address with $ in it reaches the page as typed', () => {
  for (const url of ["https://example.com/a?price=$&x=1", "https://example.com/$'/$`", 'https://example.com/$$/$1']) {
    const slide = slideWith('open', { tap: { action: 'url', url } });
    const kept = normalizeSlide(slide).elements[0].tap;
    if (!kept) continue;   // refused when saved: nothing reaches the page
    const m = /data-st-to="([^"]*)"/.exec(renderSlideHtml(slide, {}));
    assert.ok(m, url);
    assert.equal(unescape(m[1]), kept.url);
  }
});

/*
 * The header that keeps a slide opened on its own away from the dashboard, on every way to a slide's
 * page: its own address, and (the 2017 Samsung player) a web page item that links to it.
 */
test('every response that is a slide carries the sandbox; other widgets are as they were', async () => {
  const srv = await startServer('slidecsp');
  try {
    const mk = (widget_type, config) => srv.api('POST', '/widgets', { widget_type, name: widget_type, config });
    const slide = await mk('slide', slideWith('open')), text = await mk('text', { html: '<p>hi</p>' }), clock = await mk('clock', {});
    const link = async (w) => mk('webpage', { url: `${srv.base}/api/widgets/${w.id}/render?rev=1` });
    const csp = async (w, q = '') => { const r = await fetch(`${srv.base}/api/widgets/${w.id}/render${q}`); assert.equal(r.status, 200); return { csp: r.headers.get('content-security-policy'), html: await r.text() }; };
    const SANDBOX = 'sandbox allow-scripts';
    for (const q of ['', '?rev=5', '?device=d1&rev=5', '?compat=sssp1228']) assert.equal((await csp(slide, q)).csp, SANDBOX, 'slide ' + q);
    const linked = await csp(await link(slide), '?compat=sssp1228');
    assert.match(linked.html, /FIRST/, 'the linked page is the slide itself');
    assert.equal(linked.csp, SANDBOX, 'linked slide');
    assert.equal((await csp(await link(text), '?compat=sssp1228')).csp, SANDBOX, 'linked text');
    assert.notEqual((await csp(await link(clock), '?compat=sssp1228')).csp, SANDBOX, 'a linked clock is not changed');
    assert.notEqual((await csp(clock)).csp, SANDBOX);
  } finally { await srv.stop(); }
});

/*
 * What the sandbox must not cost: the real web player, a real server. A slide with a tap opens the next
 * slide by touch and by the remote's OK, Back returns, and with the server gone the player still shows it from
 * its cache. Each page the frame loads is checked for the header, so this is about the sandboxed page.
 */
test('on the web player a sandboxed slide is still navigated, by touch and by remote, and plays from the cache', { skip: SKIP, timeout: 120000 }, async () => {
  const srv = await startServer('slideplay');
  const browser = await launch();
  try {
    const box = { x: 10, y: 30, w: 60, h: 20 }, style = { size_cqw: 6 };
    const slide = (id, words, tap) => ({ id, name: id, dwell_sec: 60, template: { background: '#102030', interactive: { idle_sec: 120 }, elements: [{ kind: 'head', slot: 'h', box, style, tap }] }, fields: { h: words } });
    const deck = await srv.api('POST', '/slide-decks', { name: 'Menu', doc: { slides: [slide('s1', 'Page one', { action: 'slide', slide: 's2' }), slide('s2', 'Page two', { action: 'back' })] } });
    const pub = await srv.api('POST', `/slide-decks/${deck.id}/publish`, {});
    const d = await srv.webPlayerDisplay('Lobby');
    await srv.api('POST', `/playlists/${pub.published.playlist_id}/assign`, { device_id: d.id });

    const page = await playerPage(browser);
    const headers = [];
    page.on('response', (r) => { if (/\/api\/widgets\/[^/]+\/render/.test(r.url()) && r.request().isNavigationRequest()) headers.push(r.headers()['content-security-policy']); });
    const open = `${srv.base}/player?k=${encodeURIComponent(d.key)}`;
    await page.goto(open, { waitUntil: 'domcontentloaded' });
    assert.ok(await waitFor(() => player(page, '!!(navigator.serviceWorker && navigator.serviceWorker.controller)'), 30000), 'the worker took control');
    await page.reload({ waitUntil: 'domcontentloaded' });
    const shown = async () => {
      for (const f of page.frames()) {
        if (!/\/api\/widgets\/[^/]+\/render/.test(f.url())) continue;
        const got = await f.evaluate(() => ({ text: document.body.innerText.trim(), origin: self.origin, ready: document.readyState })).catch(() => null);
        if (got && got.ready === 'complete') return { ...got, f };
      }
      return null;
    };
    const shows = async (words, why) => { const s = await waitFor(async () => { const x = await shown(); return x && x.text.includes(words) ? x : null; }, 30000, 100); assert.ok(s, `${why}; log:\n${page.logs.slice(-12).join('\n')}`); assert.equal(s.origin, 'null', why); return s.f; };

    let f = await shows('Page one', 'the first slide plays');
    await f.click('[data-st-tap="slide"]');
    f = await shows('Page two', 'a touch opens the next slide');
    await f.click('[data-st-tap="back"]');
    await shows('Page one', 'and Back returns');
    const key = (k) => page.evaluate((kc) => { document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: kc, which: kc, key: 'Enter', bubbles: true, cancelable: true })); }, k);
    await new Promise((r) => setTimeout(r, 300));
    await key(13);
    await shows('Page two', 'the remote\'s OK opens it as well');
    await new Promise((r) => setTimeout(r, 300));
    await key(13);
    await shows('Page one', 'and OK on Back returns');
    assert.ok(headers.length >= 5 && headers.every((h) => h === 'sandbox allow-scripts'), `every page the frame loaded was sandboxed: ${JSON.stringify(headers)}`);

    srv.stop();
    await new Promise((r) => setTimeout(r, 500));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await shows('Page one', 'the server is gone, and the slide plays from the cache');
    assert.deepEqual(page.errors, []);
  } finally { await browser.close(); srv.stop(); }
});

test('screens that hold an older slide page ask for the new one', () => {
  assert.ok(require('../lib/widget-render-epoch') >= 13, 'the page is cached for a year by its revision');
});

describe('in a real browser', { skip: SKIP }, () => {
  let srv, browser, page;
  before(async () => { srv = await startServer('cond-markup'); browser = await launch(); page = await browser.newPage(); });
  after(async () => { try { if (browser) await browser.close(); } catch { /* */ } if (srv) srv.stop(); });

  const inspect = () => page.evaluate(() => {
    let storage = 'readable';
    try { window.localStorage.getItem('token'); } catch (e) { storage = 'blocked'; }
    return {
      planted: document.querySelectorAll('[data-planted]').length,
      elements: [...document.querySelectorAll('.e')].map((e) => ({ text: e.textContent, attrs: [...e.attributes].map((a) => a.name).sort() })),
      conditions: [...document.querySelectorAll('[data-st-vc]')].map((e) => JSON.parse(e.getAttribute('data-st-vc')).value),
      origin: self.origin, storage,
    };
  });
  const EXPECT = [{ text: 'FIRST', attrs: ['class', 'data-st-vc', 'style'] }, { text: 'SECOND', attrs: ['class', 'style'] }];

  test('the published slide, opened on its own, holds exactly its elements and cannot reach the dashboard\'s storage', async () => {
    for (const value of VALUES) {
      const w = await srv.api('POST', '/widgets', { widget_type: 'slide', name: 'S', config: slideWith(value) });
      await page.goto(`${srv.base}/api/widgets/${w.id}/render`, { waitUntil: 'load' });
      const got = await inspect();
      assert.equal(got.planted, 0, value);
      assert.deepEqual(got.elements, EXPECT, value);
      assert.deepEqual(got.conditions, [value]);
      assert.equal(got.origin, 'null', 'a slide opened on its own runs as the dashboard\'s origin');
      assert.equal(got.storage, 'blocked');
    }
  });

  test('the dashboard\'s slide editor opens a deck with such text and draws only its elements', async () => {
    const value = '$& "one" $\' <b data-planted="1">';
    const slides = VALUES.map((v, i) => ({ name: 'S' + i, dwell_sec: 10, ...slideWith(v) }));
    const deck = await srv.api('POST', '/slide-decks', { name: 'Editor deck', doc: { slides: [{ name: 'S', dwell_sec: 10, ...slideWith(value) }, ...slides] } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
    await page.evaluate((tok) => { localStorage.setItem('token', tok); localStorage.setItem('rd_onboarded', '1'); localStorage.setItem('rd_lang', 'en'); }, srv.token);
    await page.goto(`${srv.base}/app#/slides`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    assert.ok(await waitFor(() => page.evaluate((id) => {
      const b = [...document.querySelectorAll('[data-open]')].find((x) => x.dataset.open === id);
      if (b) b.click();
      return !!b;
    }, deck.id), 15000, 150), 'the deck opened');
    assert.ok(await waitFor(() => page.evaluate(() => !!document.querySelector('#stage [data-ei="0"]')), 15000, 150));
    await page.click('#layers [data-el="0"]');
    await page.click('.tabBtn[data-tab="when"]');
    assert.ok(await waitFor(() => page.evaluate((v) => [...document.querySelectorAll('input')].some((i) => i.value === v), value), 5000, 100),
      'the condition field holds what was typed');
    assert.equal(await page.evaluate(() => document.querySelectorAll('[data-planted]').length), 0);
    assert.deepEqual(errors, []);
  });

  test('an existing deck, published, edited and published again, shows what was typed', async () => {
    const [first, second] = ['$& "one" <b data-planted="1">', "営業中 $' & <i data-planted=\"1\">"];
    const doc = (v) => ({ slides: [{ name: 'S', dwell_sec: 10, ...slideWith(v) }] });
    const deck = await srv.api('POST', '/slide-decks', { name: 'Deck', doc: doc(first) });
    for (const v of [first, second]) {
      if (v === second) await srv.api('PUT', `/slide-decks/${deck.id}`, { name: 'Deck', doc: doc(second) });
      const again = await srv.api('GET', `/slide-decks/${deck.id}`);
      const stored = typeof again.doc === 'string' ? JSON.parse(again.doc) : again.doc;
      assert.equal(stored.slides[0].template.elements[0].visible_when.value, v);
      const pub = await srv.api('POST', `/slide-decks/${deck.id}/publish`, {});
      const items = await srv.api('GET', `/playlists/${pub.published.playlist_id}`);
      const wid = items.items.map((i) => i.widget_id).filter(Boolean)[0];
      await page.goto(`${srv.base}/api/widgets/${wid}/render`, { waitUntil: 'load' });
      const got = await inspect();
      assert.equal(got.planted, 0);
      assert.deepEqual(got.conditions, [v]);
    }
  });
});
