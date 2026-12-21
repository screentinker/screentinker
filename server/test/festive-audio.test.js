'use strict';

/*
 * One Christmas soundtrack on the app and native players (lib/festive-audio.js): the server gives
 * each item of a fullscreen HolidayTinker/TimeTinker run the same music bed, which Android, Tizen
 * and the native players already play continuously; the widget page stays silent there. The web
 * player keeps its own mechanism and gets nothing extra.
 */

process.env.DATA_DIR = require('path').join(require('os').tmpdir(), 'st-festive-audio-' + process.pid + '-' + Date.now());
process.env.JWT_SECRET = 'test-secret-festive-audio';
process.env.NODE_ENV = 'test';
process.env.SELF_HOSTED = 'true';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { db } = require('../db/database');
const registry = require('../lib/plugins/registry');
const festive = require('../lib/festive-audio');

const HT = require(path.join(__dirname, '..', '..', 'plugins', 'holidaytinker', 'lib', 'render'));
const MERRY = 'https://stream.halloweenradio.net/listen/merry_christmas_radio/mp3';
const HAPPY = 'https://stream.halloweenradio.net/listen/happy_christmas_radio/mp3';
const id = () => crypto.randomUUID();
const WS = id(), WS2 = id(), USER = id();
const DEV = { apk: id(), oldApk: id(), web: id(), pi: id(), roku: id() };
const W = {};
let SONG, FOREIGN;

function widget(type, config, ws = WS) {
  const wid = id();
  db.prepare('INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, ?, ?, ?, ?, ?)')
    .run(wid, USER, ws, type, type, JSON.stringify(config));
  return wid;
}
const item = (wid, extra = {}) => {
  const w = db.prepare('SELECT widget_type FROM widgets WHERE id = ?').get(wid);
  return { widget_id: wid, widget_type: w.widget_type, ...extra };
};

before(() => {
  try { db.pragma('foreign_keys = OFF'); } catch (_) { /* driver without pragma helper */ }
  for (const t of HT.WIDGETS) {
    try { registry.registerWidget('holidaytinker', { type: t.type, render: () => '', fields: t.fields, playlistAudio: (c) => HT.playlistAudio(t.type, c) }); } catch (_) { /* already */ }
  }
  for (const t of ['timetinker-reveal', 'timetinker-countdown']) {
    try { registry.registerWidget('timetinker', { type: t, render: () => '' }); } catch (_) { /* already */ }
  }
  const dev = db.prepare('INSERT INTO devices (id, name, workspace_id, client_type, platform) VALUES (?, ?, ?, ?, ?)');
  dev.run(DEV.apk, 'Tablet', WS, 'apk', 'Android 15');
  // The Android app declares what it can do (PlayerCapabilities.kt), the bed included; an older
  // build without it falls back to the Android baseline, which has no bed.
  db.prepare('UPDATE devices SET capabilities = ? WHERE id = ?').run(JSON.stringify(['playback.video', 'playback.widget', 'playback.slide_audio', 'audio.mute', 'audio.volume']), DEV.apk);
  dev.run(DEV.oldApk, 'Old tablet', WS, 'apk', 'Android 9');
  dev.run(DEV.web, 'Browser', WS, 'player', 'Chrome 147');
  dev.run(DEV.pi, 'Basement Pi', WS, 'pi', 'Linux/Debian 13 (Raspberry Pi 5 Model B Rev 1.1)');
  dev.run(DEV.roku, 'Roku', WS, 'roku', 'roku');
  const content = db.prepare('INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size) VALUES (?, ?, ?, ?, ?, ?, ?)');
  SONG = id(); FOREIGN = id();
  content.run(SONG, USER, WS, 'carols.mp3', 'carols-123.mp3', 'audio/mpeg', 1000);
  content.run(FOREIGN, USER, WS2, 'theirs.mp3', 'theirs-456.mp3', 'audio/mpeg', 1000);
  W.fireMerry = widget('holidaytinker-fireplace', { radio: 'merry', volume: 30 });
  W.countdown = widget('holidaytinker-countdown', {});
  W.reveal = widget('timetinker-reveal', {});
  W.treeHappy = widget('holidaytinker-tree', { radio: 'happy', volume: 50 });
  W.fireMuted = widget('holidaytinker-fireplace', { radio: 'merry', volume: 30, mute: true });
  W.fireZero = widget('holidaytinker-fireplace', { audio_content_id: SONG, volume: 0 });
  W.fireSong = widget('holidaytinker-fireplace', { audio_content_id: SONG, volume: 60 });
  W.fireForeign = widget('holidaytinker-fireplace', { audio_content_id: FOREIGN, volume: 60 });
  W.clock = widget('clock', {});
});

test('one bed across a fullscreen Christmas run on Android: cabin, countdown, TimeTinker, then a new station', () => {
  const list = [item(W.fireMerry), item(W.countdown), item(W.reveal), item(W.treeHappy), item(W.reveal)];
  festive.attachFestiveAudio(list, DEV.apk);
  for (const it of list.slice(0, 3)) assert.deepEqual(it.audio, { music_id: 'festive:radio:merry', music_url: MERRY, music_volume: 0.3, festive: 1 });
  for (const it of list.slice(3)) assert.deepEqual(it.audio, { music_id: 'festive:radio:happy', music_url: HAPPY, music_volume: 0.5, festive: 1 });
});

test('the native Raspberry Pi player gets the same bed', () => {
  const list = [item(W.fireMerry), item(W.reveal)];
  festive.attachFestiveAudio(list, DEV.pi);
  assert.equal(list[1].audio.music_id, 'festive:radio:merry');
});

test('the web player keeps its own mechanism; picture players and apps without the bed get nothing', () => {
  for (const dev of [DEV.web, DEV.roku, DEV.oldApk, null, id()]) {
    const list = [item(W.fireMerry), item(W.countdown)];
    festive.attachFestiveAudio(list, dev);
    assert.equal(list[0].audio, undefined, String(dev));
    assert.equal(list[1].audio, undefined, String(dev));
  }
});

test('any other item ends the run; a run starting on TimeTinker waits for a source', () => {
  const list = [item(W.fireMerry), item(W.clock), item(W.countdown), item(W.reveal), item(W.fireMerry), item(W.reveal)];
  festive.attachFestiveAudio(list, DEV.apk);
  assert.ok(list[0].audio);
  assert.equal(list[1].audio, undefined);
  assert.equal(list[2].audio, undefined, 'no source in this run yet');
  assert.equal(list[3].audio, undefined);
  assert.ok(list[4].audio && list[5].audio);
});

test('a muted widget or volume 0 ends the soundtrack', () => {
  for (const stop of [W.fireMuted, W.fireZero]) {
    const list = [item(W.fireMerry), item(stop), item(W.reveal)];
    festive.attachFestiveAudio(list, DEV.apk);
    assert.ok(list[0].audio);
    assert.equal(list[1].audio, undefined);
    assert.equal(list[2].audio, undefined, 'inherits nothing after a stop');
  }
});

test('library audio: the widget\'s own workspace only', () => {
  const own = [item(W.fireSong), item(W.reveal)];
  festive.attachFestiveAudio(own, DEV.apk);
  assert.deepEqual(own[1].audio, { music_id: `festive:content:${SONG}`, music_url: '/uploads/content/carols-123.mp3', music_volume: 0.6, festive: 1 });
  const foreign = [item(W.fireForeign), item(W.reveal)];
  festive.attachFestiveAudio(foreign, DEV.apk);
  assert.equal(foreign[0].audio, undefined, 'another workspace\'s item plays nothing');
  assert.equal(foreign[1].audio, undefined);
});

test('zone items and items that already carry slide audio are left exactly as they were', () => {
  const slideAudio = { music_id: 'm1', music_url: '/uploads/content/x.mp3', music_volume: 0.4 };
  const list = [item(W.fireMerry, { zone_id: 'z1' }), item(W.fireMerry), item(W.countdown, { audio: slideAudio })];
  festive.attachFestiveAudio(list, DEV.apk);
  assert.equal(list[0].audio, undefined);
  assert.ok(list[1].audio);
  assert.equal(list[2].audio, slideAudio);
});

test('the widget page leaves the audio to players that take the bed', () => {
  assert.equal(festive.playerOwnsAudio(DEV.apk, 'holidaytinker-fireplace'), true);
  assert.equal(festive.playerOwnsAudio(DEV.pi, 'holidaytinker-tree'), true);
  assert.equal(festive.playerOwnsAudio(DEV.web, 'holidaytinker-fireplace'), false);
  assert.equal(festive.playerOwnsAudio(DEV.oldApk, 'holidaytinker-fireplace'), false, 'an app without the bed keeps the page audio');
  assert.equal(festive.playerOwnsAudio(DEV.apk, 'timetinker-reveal'), false);
  assert.equal(festive.playerOwnsAudio(null, 'holidaytinker-fireplace'), false);
});

test('HolidayTinker reports the same source as its page, and stays silent when the player plays it', () => {
  assert.deepEqual(HT.playlistAudio('holidaytinker-fireplace', { radio: 'merry', volume: 30 }), { id: 'radio:merry', url: MERRY, volume: 0.3 });
  assert.deepEqual(HT.playlistAudio('holidaytinker-fireplace', { audio_content_id: SONG }), { content_id: SONG, volume: 0.4 });
  assert.equal(HT.playlistAudio('holidaytinker-countdown', { audio_content_id: SONG }), null, 'library audio only on the fireplace and whole experience');
  assert.deepEqual(HT.playlistAudio('holidaytinker-tree', { radio: 'merry', mute: 'true' }), { stop: true });
  assert.equal(HT.playlistAudio('holidaytinker-dashboard', {}), null);
  assert.equal(HT.playlistAudio('holidaytinker-tree', { radio: 'elsewhere' }), null, 'only the preset stations');
});
