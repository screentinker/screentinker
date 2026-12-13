'use strict';

/*
 * QA tv2-7: the dashboard preview of a web player screen during an emergency alert read
 * "Playing: null": the screenshot fallback card printed item.filename, and the synthesized alert
 * card (lib/cap/feeds.js cardItem) has none. Runs the real previewItemName from the player.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cardItem } = require('../lib/cap/feeds');

for (const f of ['index.html', 'legacy.html']) {
  test(`${f}: the preview card names an alert, a widget and a file, never null`, () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'player', f), 'utf8');
    const m = /function previewItemName\(item\) \{[\s\S]*?\n\s*\}\n/.exec(src);
    assert.ok(m, 'previewItemName found');
    const name = new Function(`${m[0]}; return previewItemName;`)();
    assert.equal(name(cardItem({ widget_id: 'w', name: 'Zapier: emergency alerts' })), 'Emergency alert: Zapier: emergency alerts');
    assert.equal(name({ widget_type: 'cap_alert', filename: null }), 'Emergency alert');
    assert.equal(name({ filename: 'lobby.mp4' }), 'lobby.mp4');
    assert.equal(name({ widget_name: 'QA clock', filename: null }), 'QA clock');
    assert.equal(name({ mime_type: 'video/hls', remote_url: 'https://cam.example/live.m3u8?token=s' }), 'video/hls', 'a stream address (it may hold a token) is not printed');
    assert.equal(name({}), 'content');
    assert.match(src, /Playing: ['"]?\.concat\(previewItemName\(item\)\)|Playing: \$\{previewItemName\(item\)\}/);
    assert.doesNotMatch(src, /Playing: \$\{item\.filename\}/);
  });
}
