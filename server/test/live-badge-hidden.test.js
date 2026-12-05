'use strict';

/*
 * The LIVE badge on the device page's Now Playing tile (frontend/css/main.css).
 *
 * The viewer hides the badge with the `hidden` attribute and reveals it only once a live stream
 * plays (frontend/js/views/device-detail.js). `.screenshot-container .live-badge` sets
 * `display: inline-flex`, which outranks the browser's own `[hidden] { display: none }`, so the
 * badge said LIVE over every screenshot, including the "preview is switched off" notice. The
 * hidden state needs its own rule, at least as specific as the one that shows the badge.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'css', 'main.css'), 'utf8');
const VIEW = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'device-detail.js'), 'utf8');

test('the badge rule that sets a display has a matching [hidden] rule', () => {
  assert.match(CSS, /\.screenshot-container \.live-badge \{[^}]*display:\s*inline-flex/,
    'the rule this test exists for is still there; if it changed, look at this test again');
  assert.match(CSS, /\.screenshot-container \.live-badge\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
});

test('the badge starts hidden and is revealed only by the live viewer', () => {
  assert.match(VIEW, /<span id="liveBadge" class="live-badge" hidden>/);
  assert.match(VIEW, /onConnected: \(\) => \{ video\.hidden = false; if \(badge\) badge\.hidden = false; \}/);
});
