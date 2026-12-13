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

/*
 * QA tv3-1: the same card printed its time with a bare toLocaleTimeString(), the engine default,
 * which is Korean on LG webOS 4 even with navigator.language en-US. It now uses the screen language.
 */
for (const f of ['index.html', 'legacy.html']) {
  test(`${f}: the preview card's time is in the screen language, not the engine default`, () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'player', f), 'utf8');
    const at = src.indexOf('function previewLocale() {');
    assert.ok(at > 0, 'previewLocale found');
    let i = src.indexOf('{', at), depth = 0;
    for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break; }
    const fn = src.slice(at, i + 1);
    const run = (nav) => new Function('navigator', `${fn}; return previewLocale();`)(nav);
    assert.equal(run({ language: 'en-US' }), 'en-US');
    assert.equal(run({ language: 'de-DE', languages: ['de-DE'] }), 'de-DE');
    assert.equal(run({}), 'en', 'no screen language: English, never the engine default');
    assert.equal(run({ language: 'zz-invalid-%%' }), 'en');
    assert.equal(run({ language: 'xx-unknown', languages: ['fr-FR'] }), 'fr-FR');
    // The card line itself.
    assert.match(src, /Web Player[^\n]*toLocaleTimeString\(previewLocale\(\)\)/);
    assert.doesNotMatch(src, /Web Player[^\n]*toLocaleTimeString\(\)/);
  });
}
