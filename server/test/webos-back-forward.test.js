'use strict';
/*
 * webOS: with keyboard focus inside the player frame, the shell's document sees no keys, so the
 * remote's Back key could not open the shell's setup screen (3.3.0 emulator pass, pre-existing). The
 * player now hands Back to the shell as host:back, and the shell runs the same Back handling.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');
const PLAYER = fs.readFileSync(path.join(ROOT, 'server', 'player', 'index.html'), 'utf8');
const LEGACY = fs.readFileSync(path.join(ROOT, 'server', 'player', 'legacy.html'), 'utf8');
const SHELL = fs.readFileSync(path.join(ROOT, 'webos', 'js', 'app.js'), 'utf8');

test('the player hands the webOS Back key to the shell, only on webOS', () => {
  for (const [name, src] of [['index.html', PLAYER], ['legacy.html', LEGACY]]) {
    assert.match(src, /e\.keyCode === 461 \|\| e\.key === ['"]GoBack['"]\) && HOST && HOST\.platform === ['"]webos['"]/, name);
    assert.match(src, /HOST\.send\(\{ type: ['"]host:back['"] \}\)/, name);
    assert.match(src, /if \(pinPromptOpen\) \{\s*closePinPrompt\(\);\s*return;\s*\}\s*HOST\.send/, `${name}: Back closes the PIN prompt first`);
  }
});

test('the shell runs its Back handling for host:back from its own player frame only', () => {
  assert.match(SHELL, /else if \(d\.type === 'host:back'\) onBack\(\);/);
  // The message listener already drops anything that is not from our own frame.
  const listener = SHELL.slice(SHELL.indexOf("window.addEventListener('message'"), SHELL.indexOf("else if (d.type === 'host:back')"));
  assert.match(listener, /ev\.source !== frame\.contentWindow\) return;/);
  assert.match(SHELL, /ev\.keyCode === BACK_KEY \|\| ev\.key === 'GoBack'\) \{\s*ev\.preventDefault\(\);\s*onBack\(\);/);
});

test('onBack toggles the setup screen exactly as the shell\'s own Back key did', () => {
  const fnSrc = SHELL.slice(SHELL.indexOf('function onBack()'), SHELL.indexOf("document.addEventListener('keydown'"));
  let hidden = true; let shown = 0;
  const cls = { contains: () => hidden, add: () => { hidden = true; } };
  const ctx = { $: () => ({ classList: cls }), showSetup: () => { shown++; hidden = false; }, serverUrl: 'http://x' };
  vm.createContext(ctx);
  vm.runInContext(fnSrc + '; this.onBack = onBack;', ctx);
  ctx.onBack();
  assert.equal(shown, 1, 'Back opens setup');
  ctx.onBack();
  assert.equal(hidden, true, 'Back again closes it');
});
