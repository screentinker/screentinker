'use strict';

/*
 * "Which screens?" in Upload, Make a sign and News headlines starts with nothing ticked (one screen
 * excepted), and the button says when it will only save. Every screen used to start ticked, so a sign
 * meant for one screen went to all of them.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const JS = path.join(__dirname, '..', '..', 'frontend', 'js');
const view = (f) => fs.readFileSync(path.join(JS, 'views', f), 'utf8');

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} }; // i18n.js reads the language from it

class Box { constructor(checked) { this.checked = checked; this.on = []; } addEventListener(_, f) { this.on.push(f); } tick(v) { this.checked = v; this.on.forEach((f) => f()); } }

test('nothing starts ticked, unless there is only one screen; the button follows the ticks', async () => {
  const m = await import(pathToFileURL(path.join(JS, 'components', 'screen-checks.js')).href);
  assert.equal(m.startsTicked([{ id: 'a' }, { id: 'b' }]), '');
  assert.equal(m.startsTicked([{ id: 'a' }]).trim(), 'checked');

  const boxes = [new Box(false), new Box(false)];
  const button = { textContent: 'Show it' };
  const container = { querySelector: () => button, querySelectorAll: () => boxes };
  m.wireScreenChecks(container, 'Show it');
  const saveOnly = button.textContent;
  assert.notEqual(saveOnly, 'Show it', 'no screen ticked: the button must not promise to show it');
  boxes[1].tick(true);
  assert.equal(button.textContent, 'Show it');
  boxes[1].tick(false);
  assert.equal(button.textContent, saveOnly);

  // News headlines with no screens at all has no boxes and keeps its own button.
  const none = { textContent: 'Show it' };
  m.wireScreenChecks({ querySelector: () => none, querySelectorAll: () => [] }, 'Show it');
  assert.equal(none.textContent, 'Show it');
});

for (const f of ['simple-home.js', 'make-sign.js', 'simple-news.js']) {
  test(`${f} uses it`, () => {
    const src = view(f);
    assert.match(src, /value="\$\{esc\(d\.id\)\}"\$\{startsTicked\(devices\)\}>/);
    assert.match(src, /wireScreenChecks\(container, t\('/);
    assert.doesNotMatch(src, /value="\$\{esc\(d\.id\)\}" checked>/);
  });
}
