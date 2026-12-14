'use strict';

// #1253: the Tizen AVPlay <object> (#170) must take its layout from css/style.css, not a style
// attribute.
//
// On the Tizen 7 emulator the markup's style="position:fixed;...;display:none" was never applied to
// this plugin element: getAttribute('style') returned it, style.cssText was empty, and the computed
// box was the <object> default, display inline, position static, 300x150 at the top left of the
// page. That box shows the plugin's grey placeholder dot (the one in the report), and on a real
// panel an offline start showed the cached video pushed down below it. With the rule in the
// stylesheet the object computed to display none, position fixed, and a script-set
// style.display = 'block' / 'none' (the AVPlay paths in js/player.js) still toggled it.
//
// Desktop Chromium applies the style attribute, so a browser test cannot reproduce this. These
// checks pin the shape that worked on the emulator.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const TIZEN = path.join(__dirname, '..', '..', 'tizen');
const html = fs.readFileSync(path.join(TIZEN, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(TIZEN, 'css', 'style.css'), 'utf8');

function objectTags(src) {
  return src.replace(/<!--[\s\S]*?-->/g, '').match(/<(object|embed)\b[^>]*>/gi) || [];
}

test('the AVPlay object carries no style attribute', () => {
  const tags = objectTags(html);
  const av = tags.find((t) => /id\s*=\s*["']avPlayer["']/.test(t));
  assert.ok(av, 'tizen/index.html still declares <object id="avPlayer">');
  assert.match(av, /type\s*=\s*["']application\/avplayer["']/);
  assert.doesNotMatch(av, /\sstyle\s*=/i, 'Tizen 7 ignores it: put the layout in css/style.css');
});

test('no plugin object or embed in the Tizen page relies on a style attribute', () => {
  for (const t of objectTags(html)) assert.doesNotMatch(t, /\sstyle\s*=/i, t);
});

test('the stylesheet hides the AVPlay object and takes it out of the flow', () => {
  const m = css.match(/#avPlayer\s*\{([^}]*)\}/);
  assert.ok(m, 'css/style.css has a #avPlayer rule');
  const decl = {};
  for (const part of m[1].split(';')) {
    const i = part.indexOf(':');
    if (i > 0) decl[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  assert.equal(decl.display, 'none', 'hidden until an AVPlay path shows it');
  assert.equal(decl.position, 'fixed', 'never in normal flow, where it pushes the page down');
  assert.equal(decl.top, '0');
  assert.equal(decl.left, '0');
  assert.equal(decl.width, '100%');
  assert.equal(decl.height, '100%');
  assert.equal(decl['z-index'], '5', 'same plane order as #flatVideo, below #pip');
  assert.equal(decl.inset, undefined, 'Tizen 4 is Chromium 56, which has no inset');
});

test('the AVPlay paths still show and hide the object from script', () => {
  const player = fs.readFileSync(path.join(TIZEN, 'js', 'player.js'), 'utf8');
  assert.ok((player.match(/obj\.style\.display = 'block'/g) || []).length >= 2, 'renderVideoAv and renderVideoWallCrop show it');
  assert.match(player, /obj\.style\.display = 'none'/, 'avStop hides it');
});
