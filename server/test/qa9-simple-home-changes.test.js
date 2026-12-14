'use strict';

/*
 * QA pass 9 (verify9-4): THE SIMPLE HOME SAYS WHAT A REVIEWER SENT BACK.
 *
 * Pass 8 put "A reviewer asked for changes" on the Advanced home. A Simple-mode editor's Upload
 * photos and Change what a screen shows also go to review in a workspace that requires approval, and
 * Simple has no Reviews page, so the Simple home said nothing about a submission sent back. It now
 * mounts the same card (components/changes-requested-home.js, same i18n keys), each item opening
 * Change for the screen whose list it is, and "and N more" as text (there is no Reviews page there).
 * The card is mounted against a small DOM stand-in, so what the person sees is checked, not only
 * the source.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'js');
const href = (p) => pathToFileURL(path.join(FRONT, p)).href;

class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.style = {}; this._text = ''; this.href = undefined; this.className = ''; }
  appendChild(c) { this.children.push(c); return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  all(tag) { const out = []; for (const c of this.children) { if (c.tagName === tag) out.push(c); out.push(...c.all(tag)); } return out; }
}

function stubBrowser(body) {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.window = { location: { hash: '', reload() {} }, dispatchEvent: () => true, addEventListener() {} };
  globalThis.document = { createElement: (tag) => new El(tag), contains: () => true, documentElement: new El('html') };
  globalThis.fetch = async () => ({ ok: true, status: 200, statusText: 'OK', json: async () => body, text: async () => JSON.stringify(body) });
}

const sent = (i, extra = {}) => ({ status: 'changes_requested', resource_type: 'playlist', resource_id: `p${i}`, resource_name: `Item ${i}`, reviewer_name: 'Rob', comment: 'Fix <b>Monday</b>', ...extra });

test('the shared card takes where an item opens and how "more" reads, and keeps its Advanced defaults', async () => {
  stubBrowser([sent(1), { status: 'submitted', resource_type: 'playlist', resource_id: 'x' }, ...Array.from({ length: 6 }, (_, i) => sent(i + 2))]);
  const m = await import(`${href('components/changes-requested-home.js')}?t=${Math.random()}`);

  const adv = new El('div');
  assert.equal(await m.mountChangesRequested(adv), 7);
  const advLinks = adv.all('A');
  assert.equal(advLinks[0].href, '#/playlists/p1', 'Advanced: the playlist');
  assert.equal(advLinks.at(-1).href, '#/reviews', 'Advanced: "more" opens Reviews');
  assert.equal(advLinks.length, 6, 'five items and the "more" link');

  const simple = new El('div');
  const n = await m.mountChangesRequested(simple, { hrefFor: (s) => `#/simple/change?device=d-${s.resource_id}`, moreHref: null, max: 3 });
  assert.equal(n, 7);
  const links = simple.all('A');
  assert.deepEqual(links.map((a) => a.href), ['#/simple/change?device=d-p1', '#/simple/change?device=d-p2', '#/simple/change?device=d-p3']);
  assert.match(simple.textContent, /Fix <b>Monday<\/b>/, 'the comment is text, never markup');
  const card = simple.children[0];
  const more = card.children.at(-1);
  assert.equal(more.tagName, 'DIV', '"more" is plain text where there is no Reviews page');
  assert.equal(more.href, undefined);
  assert.match(more.textContent, /4/, 'and it says how many more: ' + more.textContent);
});

test('the Simple home mounts the card for editors and links each item to its screen', async () => {
  stubBrowser([]);
  const src = fs.readFileSync(path.join(FRONT, 'views', 'simple-home.js'), 'utf8');
  assert.match(src, /import \{ mountChangesRequested \} from '\.\.\/components\/changes-requested-home\.js';/);
  assert.match(src, /<div id="simpleChangesRequested"><\/div>/);
  assert.match(src, /if \(canChange\) simpleChangesRequested\(document\.getElementById\('simpleChangesRequested'\)\);/);
  assert.match(src, /mountChangesRequested\(host, \{ hrefFor: \(s\) => simpleItemHref\(s, devices\), moreHref: null/);
  // simpleItemHref, as the view defines it (the view module itself needs a whole browser to load).
  const body = src.slice(src.indexOf('export function simpleItemHref'));
  const fn = body.slice(0, body.indexOf('\n}\n') + 2).replace('export function', 'function');
  const simpleItemHref = new Function(`${fn}; return simpleItemHref;`)();
  const devices = [{ id: 'dev 1', playlist_id: 'pl-a' }, { id: 'dev-2', playlist_id: null }];
  assert.equal(simpleItemHref({ resource_type: 'playlist', resource_id: 'pl-a' }, devices), '#/simple/change?device=dev%201');
  assert.equal(simpleItemHref({ resource_type: 'playlist', resource_id: 'zone-list' }, devices), '#/simple/change', 'a zone list or a list no screen plays: pick the screen');
  assert.equal(simpleItemHref({ resource_type: 'slide_deck', resource_id: 's' }, devices), '#/simple/sign');
  assert.equal(simpleItemHref({ resource_type: 'content', resource_id: 'c' }), '#/simple/change');
});
