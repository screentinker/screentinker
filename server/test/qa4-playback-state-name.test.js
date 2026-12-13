'use strict';

/*
 * QA hands4-1: the native player's Screens card read "unknown". The native player now names what
 * it plays (native/tests/test_display_name.py); here, the server relays that name to the dashboard,
 * bounded and stamped, and the dashboard card reads it from device:playback-state as well as from
 * the play_start.
 */

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'st-qa4pbs-'));

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { __playbackStateFor: stateFor } = require('../ws/deviceSocket');

test('hands4-1: playback-state keeps a readable content_name and stamps the authenticated id', () => {
  const out = stateFor('dev-1', { device_id: 'someone-else', current_content_id: '', content_name: '  L-Bar  ', position_sec: 0 });
  assert.deepEqual(out, { device_id: 'dev-1', current_content_id: '', content_name: 'L-Bar', position_sec: 0 });
});

test('hands4-1: content_name is bounded, and anything but a non-empty string is dropped', () => {
  assert.equal(stateFor('d', { content_name: 'x'.repeat(5000) }).content_name.length, 200);
  for (const bad of [{ a: 1 }, 42, '', '   ', null]) {
    assert.ok(!('content_name' in stateFor('d', { content_name: bad })), JSON.stringify(bad));
  }
  assert.deepEqual(stateFor('d', null), { device_id: 'd' });
  assert.deepEqual(stateFor('d', { position_sec: 3 }), { position_sec: 3, device_id: 'd' }, 'older players unchanged');
});

test('hands4-1: the Screens card labels itself from playback-state, as text', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'dashboard.js'), 'utf8');
  assert.match(src, /on\('playback-state', playbackStateHandler\)/);
  assert.match(src, /off\('playback-state', playbackStateHandler\)/);
  assert.match(src, /nameEl\.textContent = name/, 'written with textContent, never innerHTML');
});
