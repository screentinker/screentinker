'use strict';

/*
 * The optional part of a "What's new" entry (type badge, title, intro, highlights, availability),
 * as frontend/js/components/whats-new.js renders it.
 *
 *   - absent fields render nothing: a plain entry looks exactly as it did before they existed
 *   - text from the file stays text: built by createElement + textContent, never markup
 *   - malformed fields are skipped rather than shown raw: unknown type, bad link, junk highlights
 *   - render() and renderHistory() both use it, and the notes list is still rendered after it
 *
 * There is no DOM harness in this project, so the block is built against a small fake document that
 * refuses innerHTML outright (same approach as ai-provider-guide.test.js). whats-new.js imports
 * i18n.js, which reads localStorage and navigator as it loads, so both are stubbed first.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FE = path.join(__dirname, '..', '..', 'frontend', 'js');
const SRC = fs.readFileSync(path.join(FE, 'components', 'whats-new.js'), 'utf8');
const EN = fs.readFileSync(path.join(FE, 'i18n', 'en.js'), 'utf8');

class FakeEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.text = '';
    this.style = { cssText: '' };
  }
  set textContent(v) { this.text = String(v); this.children = []; }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
  set innerHTML(_) { throw new Error(`innerHTML set on <${this.tagName}>`); }
  set outerHTML(_) { throw new Error('outerHTML set'); }
  insertAdjacentHTML() { throw new Error('insertAdjacentHTML'); }
  setAttribute() { throw new Error('setAttribute: properties only'); }
  appendChild(c) { assert.ok(c instanceof FakeEl, 'only elements are appended'); this.children.push(c); return c; }
  *walk() { yield this; for (const c of this.children) yield* c.walk(); }
  findAll(pred) { return [...this.walk()].filter(pred); }
}
const doc = { createElement: (tag) => new FakeEl(tag) };
const HOSTILE = '<img src=x onerror=alert(1)>';
const tr = (key) => `[${key}]`;

let mod;
const prior = {};
before(async () => {
  prior.localStorage = globalThis.localStorage;
  prior.window = globalThis.window;
  prior.navigator = globalThis.navigator;
  const store = new Map([['rd_lang', 'en']]);
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  if (!prior.navigator) globalThis.navigator = { language: 'en-US', languages: ['en-US'] };
  globalThis.window = { localStorage: globalThis.localStorage };
  mod = await import(pathToFileURL(path.join(FE, 'components', 'whats-new.js')).href);
});
after(() => {
  for (const k of ['localStorage', 'window']) { if (prior[k] === undefined) delete globalThis[k]; else globalThis[k] = prior[k]; }
  if (!prior.navigator) delete globalThis.navigator;
});

const build = (entry, opts = {}) => mod.buildSpecial(entry, { doc, tr, ...opts });
const plain = { version: '3.4.0', date: '2026-12-15', notes: ['One.', 'Two.'] };

test('an entry with none of the optional fields renders no extra block', () => {
  assert.equal(build(plain), null);
  assert.equal(build({ ...plain, type: 'standard' }), null, 'standard is the same as no type: no badge');
  assert.equal(build({ ...plain, type: 'something-new' }), null, 'an unknown type is ignored, not shown raw');
  assert.equal(build({ ...plain, title: '  ', intro: 7, highlights: 'x', availability: null }), null);
  assert.equal(build(null), null);
});

test('every field renders as text, in order: badge, title, intro, highlights, availability', () => {
  const box = build({
    ...plain,
    type: 'community-gift',
    title: `Title ${HOSTILE}`,
    intro: `Intro ${HOSTILE}`,
    highlights: [
      { name: `Name ${HOSTILE}`, description: `Desc ${HOSTILE}`, link: 'https://example.com/x' },
      { name: 'Local', description: 'A path.', link: '/docs/plugins.md' },
    ],
    availability: `Self-hosted only ${HOSTILE}`,
  });
  assert.ok(box);
  const text = box.textContent;
  const order = ['[whatsnew.type_community_gift]', 'Title ', 'Intro ', 'Name ', 'Desc ', '[whatsnew.learn_more]', '[whatsnew.availability]', 'Self-hosted only', '[whatsnew.also_new]'];
  let at = -1;
  for (const piece of order) {
    const i = text.indexOf(piece, at + 1);
    assert.ok(i > at, `"${piece}" appears after the previous piece in: ${text}`);
    at = i;
  }
  // The hostile string is present, verbatim, as text: it was never parsed (the fake throws on markup).
  assert.equal(text.split(HOSTILE).length - 1, 5);

  const links = box.findAll((e) => e.tagName === 'A');
  assert.equal(links.length, 2);
  assert.equal(links[0].href, 'https://example.com/x');
  assert.equal(links[0].target, '_blank');
  assert.equal(links[0].rel, 'noopener noreferrer');
  assert.equal(links[1].href, '/docs/plugins.md');
  assert.equal(links[1].target, undefined, 'a link on this server opens in place');
});

test('the security badge, and each field alone', () => {
  assert.match(build({ ...plain, type: 'security' }).textContent, /^\[whatsnew\.type_security\]$/);
  assert.equal(build({ ...plain, title: 'Only a title' }).textContent, 'Only a title');
  assert.equal(build({ ...plain, intro: 'Only an intro' }).textContent, 'Only an intro');
  assert.equal(build({ ...plain, availability: 'Cloud too' }).textContent, '[whatsnew.availability]Cloud too');
  // No "Also in this release" heading without highlights: the notes are the whole story then.
  assert.ok(!build({ ...plain, title: 'x' }).textContent.includes('also_new'));
});

test('malformed highlights and unsafe links are skipped, not shown', () => {
  const box = build({
    ...plain,
    highlights: [
      null, 'a string', { description: 'no name' }, { name: '   ' },
      { name: 'Kept', description: 'ok', link: 'javascript:alert(1)' },
      { name: 'Also kept', link: '//evil.example' },
      { name: 'Backslash', link: '/\\evil.example' },
      { name: 'Http', link: 'http://example.com' },
    ],
  });
  const text = box.textContent;
  assert.ok(text.includes('Kept') && text.includes('Also kept'));
  assert.ok(!text.includes('no name'), 'a highlight without a name is dropped');
  assert.equal(box.findAll((e) => e.tagName === 'A').length, 0, 'none of those links is rendered');
  // At most four, whatever the file says.
  const many = build({ ...plain, highlights: Array.from({ length: 9 }, (_, i) => ({ name: `h${i}` })) });
  assert.equal(many.findAll((e) => e.tagName === 'LI').length, 4);
});

test('the block is built without markup, and both views use it before the notes', () => {
  const body = SRC.slice(SRC.indexOf('export function buildSpecial'), SRC.indexOf('export function neverRanOlder'));
  assert.ok(body.length > 0);
  assert.doesNotMatch(body, /innerHTML|insertAdjacentHTML|outerHTML|setAttribute\(\s*['"]on/, 'buildSpecial uses textContent only');

  const render = SRC.slice(SRC.indexOf('export function render('), SRC.indexOf('export function renderHistory'));
  assert.ok(render.indexOf('buildSpecial(data.current)') > 0 && render.indexOf('buildSpecial(data.current)') < render.indexOf('data.current.notes'),
    'the panel renders the special block, then the notes');
  assert.match(render, /<div id="wnSpecial"><\/div>\s*<ul id="wnList"/, 'the slot sits above the notes list');
  const history = SRC.slice(SRC.indexOf('export function renderHistory'));
  assert.ok(history.indexOf('buildSpecial(rel') > 0 && history.indexOf('buildSpecial(rel') < history.indexOf('rel.notes'),
    'Settings > About renders it too, above each version\'s notes');
});

test('every key the block asks for exists in English', () => {
  const keys = [...SRC.matchAll(/'(whatsnew\.[a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(keys.includes('whatsnew.type_security') && keys.includes('whatsnew.type_community_gift'));
  for (const k of keys) assert.match(EN, new RegExp(`'${k.replace('.', '\\.')}':`), `${k} in en.js`);
});
