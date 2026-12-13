'use strict';

/*
 * QA tv3-2: the Tizen dashboard preview during an emergency alert read "Live preview unavailable
 * for video / YouTube on Tizen" and never named the alert (tv2-7 fixed only the web player). Runs
 * the real captureAndSend from tizen/js/app.js against a fake canvas and a player holding the
 * synthesized alert card (lib/cap/feeds.js cardItem).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cardItem } = require('../lib/cap/feeds');

const APP = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', 'app.js'), 'utf8');

function slice(from, to) {
  const a = APP.indexOf(from), b = APP.indexOf(to, a);
  assert.ok(a > 0 && b > a, 'found: ' + from);
  return APP.slice(a, b);
}

function card(current) {
  const src = slice('  function previewItemName(item)', '  function startStreaming()');
  const texts = [];
  const ctx = { fillRect() {}, drawImage() {}, fillText(t) { texts.push(t); } };
  const doc = { createElement: () => ({ getContext: () => ctx, toDataURL: () => 'data:image/jpeg;base64,' + 'A'.repeat(200) }) };
  const emitted = [];
  const socket = { connected: true, emit: (ev, d) => emitted.push([ev, d]) };
  const player = { kioskSessionActive: () => false, getCurrentItem: () => current };
  const elStage = { querySelector: () => null };   // an alert card is not an <img>
  const run = new Function('document', 'socket', 'deviceId', 'authenticated', 'player', 'elStage', 'window',
    `${src}; return captureAndSend;`)(doc, socket, 'dev1', true, player, elStage, {});
  run();
  assert.equal(emitted.length, 1, 'a frame is sent');
  assert.equal(emitted[0][0], 'device:screenshot');
  return texts;
}

test('THE BUG: an alert on a Tizen screen is named on the preview card', () => {
  const t = card(cardItem({ widget_id: 'w', name: 'Zapier: emergency alerts' }));
  assert.ok(t.includes('Playing: Emergency alert: Zapier: emergency alerts'), t.join(' / '));
  assert.ok(t.includes('Live preview unavailable for this item on Tizen'));
  assert.ok(!t.some((x) => /video \/ YouTube/.test(x)), 'it does not claim to be playing video');
});

test('a video, a slide and an empty playlist', () => {
  assert.ok(card({ filename: 'lobby.mp4', mime_type: 'video/mp4' }).includes('Playing: lobby.mp4'));
  assert.ok(card({ widget_name: 'QA clock', filename: null }).includes('Playing: QA clock'));
  assert.ok(card({ mime_type: 'video/hls', remote_url: 'https://cam.example/live.m3u8?token=s' }).includes('Playing: video/hls'), 'a stream address is never printed');
  assert.ok(card(null).includes('No content'));
});

test('the preview card time is in the screen language, not the engine default (tv3-1 on Tizen)', () => {
  assert.ok(!/toLocaleTimeString\(\)/.test(APP), 'no bare toLocaleTimeString() left in tizen/js/app.js');
  assert.match(APP, /toLocaleTimeString\(lang\)/);
});
