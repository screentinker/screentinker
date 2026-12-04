'use strict';
// Samsung's URL Launcher / Custom App is not a browser: it fetches <url>/sssp_config.xml and installs
// a signed .wgt. Pointed at /player it fails ("unable to load the player" on an SBB, 2026-12). The
// docs and pages used to tell people to point URL Launcher at /player; this keeps that from coming back.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const FILES = [
  'README.md', 'tizen/README.md', 'docs/migrate.md', 'certified-hardware.json',
  'frontend/guides/samsung-tv-digital-signage.html', 'frontend/compare/magicinfo-alternative.html',
  'frontend/certified-hardware.html', 'server/server.js', 'server/lib/download-index.js',
  '.github/workflows/release.yml',
];
const BAD = [
  /point (?:the )?(?:TV's |panel(?:'|’)s )?URL Launcher (?:\(or [^)]*\) )?at/i,
  /URL Launcher at the web player/i,
  /Set the URL Launcher to the address/i,
  /Play Via<\/strong> and choose <strong>URL Launcher/i,
  /URL Launcher route works without per-panel signing/i,
];

test('no doc or page tells people to point URL Launcher at /player', () => {
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const re of BAD) assert.doesNotMatch(src, re, `${f} still says ${re}`);
  }
});

test('the Samsung guide explains that URL Launcher needs a signed app', () => {
  const src = fs.readFileSync(path.join(ROOT, 'frontend/guides/samsung-tv-digital-signage.html'), 'utf8');
  assert.match(src, /id="url-launcher"/);
  assert.match(src, /sssp_config\.xml/);
  assert.match(src, /partner/i);
});
