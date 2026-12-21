'use strict';

/*
 * #1281: the native Windows player's web engine (the QtWebEngine of the PySide6 wheels) has no H.264,
 * so a YouTube live stream (H.264 only) in a YouTube item, web page or bundle stays black. The player
 * probes its engine at start (native ui/codec_probe.py) and declares playback.web_no_h264, a limit
 * rather than an ability; the device page shows a short note with a link to the workarounds.
 *
 *   - the server keeps the name (parseDeclared drops unknown names), and no baseline claims it
 *   - the native player declares exactly this string (the spelling test in
 *     player-parity-baselines skips names with digits, so it is pinned here)
 *   - the device page note: only for a declared list, fixed text, fixed link, escaped
 *   - the Windows guide has the section the note links to, and player-parity.md has the row
 *
 * The page helper is evaluated out of the real source, like device-wall-panel-notice.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const caps = require('../lib/player-capabilities');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SRC = read('frontend/js/views/device-detail.js');
const CAP = 'playback.web_no_h264';

function fnSource(name) {
  const i = SRC.indexOf(`function ${name}(`);
  assert.notEqual(i, -1, `device-detail.js no longer defines ${name}`);
  let depth = 0;
  for (let k = SRC.indexOf('{', i); k < SRC.length; k++) {
    if (SRC[k] === '{') depth++;
    else if (SRC[k] === '}' && --depth === 0) return SRC.slice(i, k + 1);
  }
  throw new Error('unterminated ' + name);
}

const EN = (() => {
  const src = read('frontend/js/i18n/en.js');
  const out = {};
  for (const m of src.matchAll(/^\s*'(device\.caps\.web_no_h264[a-z_]*)':\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'),?$/gm)) {
    out[m[1]] = m[2].startsWith('"') ? JSON.parse(m[2]) : m[2].slice(1, -1).replace(/\\'/g, "'");
  }
  return out;
})();

function note() {
  const sandbox = {
    esc: (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
    t: (k) => { assert.ok(EN[k], `en.js has ${k}`); return EN[k]; },
    Array,
  };
  vm.runInNewContext(fnSource('webNoH264Note') + '\nthis.note = webNoH264Note;', sandbox);
  return sandbox.note;
}

test('the server keeps the declaration, and no baseline claims it', () => {
  assert.ok(caps.CAP_SET.has(CAP));
  assert.deepEqual(caps.parseDeclared(JSON.stringify(['playback.youtube', CAP])), ['playback.youtube', CAP]);
  const win = { platform: 'windows', client_type: 'win', capabilities: JSON.stringify(['playback.youtube', CAP]) };
  assert.ok(caps.capabilitiesFor(win).includes(CAP));
  for (const [family, list] of Object.entries(caps.BASELINE)) {
    assert.equal(list.includes(CAP), false, `${family} baseline must not assume a missing decoder`);
  }
  // A limit gates nothing: no command needs it.
  for (const cmd of Object.keys(caps.COMMAND_CAPABILITY)) {
    assert.equal(caps.capabilitiesForCommand(cmd).includes(CAP), false, cmd);
  }
});

test('the native player declares exactly this name, on a no-H.264 probe only', () => {
  const probe = read('native/screentinker_native/ui/codec_probe.py');
  assert.match(probe, /NO_H264_CAPABILITY = "playback\.web_no_h264"/);
  assert.match(probe, /MediaSource\.isTypeSupported/);
  const app = read('native/screentinker_native/app.py');
  // Declared unless the opt-in WebView2 view is in use and plays H.264 (logic/web_engine.py).
  assert.match(app, /if WE\.declare_no_h264\(self\.web_h264, [^\n]*\):\n\s+caps\.append\(codec_probe\.NO_H264_CAPABILITY\)/);
  const we = read('native/screentinker_native/logic/web_engine.py');
  assert.match(we, /def declare_no_h264\(qt_h264, webview2_usable, webview2_h264\):/);
});

test('the device page shows the note only for a player that declared it', () => {
  const n = note();
  const html = n({ capabilities: ['playback.youtube', CAP] });
  assert.match(html, /This player&#39;s web engine cannot play H\.264 video \(YouTube live streams\)\. See #1281\./);
  assert.match(html, /<a href="\/guides\/windows-digital-signage\.html#youtube-live" target="_blank" rel="noopener">Workarounds<\/a>/);
  assert.equal(n({ capabilities: ['playback.youtube'] }), '');
  assert.equal(n({ capabilities: null }), '', 'no list: say nothing');
  assert.equal(n({ capabilities: 'playback.web_no_h264' }), '', 'not a list: say nothing');
  assert.equal(n(null), '');
  // It sits in the capabilities panel, once.
  assert.equal((SRC.match(/\$\{webNoH264Note\(device\)\}/g) || []).length, 1);
});

test('the guide section the note links to, and the parity row, exist', () => {
  const guide = read('frontend/guides/windows-digital-signage.html');
  assert.match(guide, /<h2 id="youtube-live">/);
  assert.match(guide, /MediaSource\.isTypeSupported\('video\/mp4; codecs="avc1\.42E01E"'\)/);
  const parity = read('docs/player-parity.md');
  assert.match(parity, /\| `playback\.web_no_h264` \(#1281/);
  assert.ok(fs.existsSync(path.join(ROOT, 'docs', 'windows-webview2.md')), 'the WebView2 assessment is written down');
});
