'use strict';

/*
 * QA pass 4, verify-j1 and verify-j2 (dashboard).
 *
 *   verify-j1  Video wall "Add to wall" (and a drop from the sidebar) placed the new panel without
 *              growing the player window, so on a new wall the second panel sat outside it and
 *              showed nothing once saved. The window now follows the panels unless it was shaped
 *              by hand, and Save layout warns about any panel it does not cover.
 *   verify-j2  The screen's Playlist picker said "Evening Promo - 1 items": the count keys had no
 *              _one/_other pair. They are pluralised with tn(), as are the copy toast, the group
 *              screen count and the wall card summary.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FE = path.join(__dirname, '..', '..', 'frontend', 'js');
const load = (p) => import(pathToFileURL(path.join(FE, p)).href);
const read = (p) => fs.readFileSync(path.join(FE, p), 'utf8');

test('verify-j1: a never-customised player window follows the panels as they are added', async () => {
  const { boundsOf, refitPlayerAfterAdd, panelsOutsidePlayer } = await load('lib/wall-player-fit.js');
  // A new wall: no panels, the default 320x180 window.
  const player = { x: 0, y: 0, w: 320, h: 180 };
  const screens = [];
  screens.push({ device_name: 'Left TV', x: 0, y: 0, w: 320, h: 180 });
  assert.equal(refitPlayerAfterAdd(player, null, screens), true);
  let before = boundsOf(screens);
  screens.push({ device_name: 'Right TV', x: 320, y: 0, w: 320, h: 180 });
  assert.equal(refitPlayerAfterAdd(player, before, screens), true);
  assert.deepEqual(player, { x: 0, y: 0, w: 640, h: 180 }, 'covers both panels, as Fit player to screens does');
  assert.deepEqual(panelsOutsidePlayer(player, screens), [], 'nothing to warn about');

  // An existing 1-panel wall whose window equals that panel: a panel added under it is covered too.
  const p2 = { x: 0, y: 0, w: 320, h: 180 };
  const s2 = [{ x: 0, y: 0, w: 320, h: 180 }];
  before = boundsOf(s2);
  s2.push({ device_name: 'Kiosk', x: 0, y: 180, w: 320, h: 180 });
  refitPlayerAfterAdd(p2, before, s2);
  assert.deepEqual(p2, { x: 0, y: 0, w: 320, h: 360 });
});

test('verify-j1: a window shaped by hand is left alone, and the save warning names what it misses', async () => {
  const { boundsOf, refitPlayerAfterAdd, panelsOutsidePlayer } = await load('lib/wall-player-fit.js');
  const player = { x: 10, y: 10, w: 200, h: 100 };   // deliberately not the panels' bounds
  const screens = [{ device_name: 'A', x: 0, y: 0, w: 320, h: 180 }];
  const before = boundsOf(screens);
  screens.push({ device_name: 'B', x: 320, y: 0, w: 320, h: 180 });
  assert.equal(refitPlayerAfterAdd(player, before, screens), false);
  assert.deepEqual(player, { x: 10, y: 10, w: 200, h: 100 });
  assert.deepEqual(panelsOutsidePlayer(player, screens).map((s) => s.device_name), ['A', 'B']);
  // Sub-pixel drift from a drag does not count as uncovered (the saved layout is rounded).
  assert.deepEqual(panelsOutsidePlayer({ x: 0.2, y: 0, w: 639.6, h: 180 }, screens), []);
});

test('verify-j1: the wall editor refits on Add to wall and on a drop, and warns before saving', () => {
  const src = read('views/video-wall.js');
  assert.equal((src.match(/refitPlayerAfterAdd\(player, before, screens\)/g) || []).length, 2, 'both add paths');
  assert.match(src, /panelsOutsidePlayer\(player, screens\)[\s\S]{0,400}wall\.player_uncovered_confirm/);
  assert.doesNotMatch(src, /^function boundsOf/m, 'one boundsOf, shared with the helper');
});

const PLURAL_KEYS = ['device.playlist_picker.with_count', 'device.playlist_picker.with_auto',
  'device.copy.toast', 'schedule.group_devices_count', 'wall.grid_summary'];
const LOCALES = ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'da', 'ja', 'zh', 'hi', 'pl', 'ru'];

test('verify-j2: the picker reads "1 item", and every locale has both plural forms', async () => {
  const store = new Map([['rd_lang', 'en']]);
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  if (!globalThis.navigator) globalThis.navigator = { language: 'en-US', languages: ['en-US'] };
  globalThis.window = globalThis.window || { localStorage: globalThis.localStorage, navigator: globalThis.navigator };
  const { tn } = await load('i18n.js');
  assert.equal(tn('device.playlist_picker.with_count', 1, { name: 'Evening Promo' }), 'Evening Promo (1 item)');
  assert.equal(tn('device.playlist_picker.with_count', 3, { name: 'Evening Promo' }), 'Evening Promo (3 items)');
  assert.equal(tn('device.playlist_picker.with_auto', 1, { name: 'Lobby' }), 'Lobby (auto, 1 item)');
  assert.equal(tn('device.copy.toast', 1, { device: 'Lobby' }), 'Copied 1 item to Lobby');
  assert.equal(tn('wall.grid_summary', 1, { cols: 2, rows: 1 }), '2x1 grid • 1 device');
  for (const l of LOCALES) {
    const d = (await load(`i18n/${l}.js`)).default;
    for (const k of PLURAL_KEYS) {
      assert.ok(`${k}_one` in d && `${k}_other` in d, `${l}: ${k} has _one and _other`);
      assert.ok(!(k in d) || l !== 'en', `${l}: the old unpluralised ${k} is gone`);
    }
  }
});

test('verify-j2: the call sites use tn(), not t() with a count', () => {
  const dd = read('views/device-detail.js');
  for (const k of ['device.playlist_picker.with_count', 'device.playlist_picker.with_auto', 'device.copy.toast']) {
    assert.ok(dd.includes(`tn('${k}'`), k);
    assert.ok(!dd.includes(`t('${k}'`), k);
  }
  assert.ok(read('views/schedule.js').includes("tn('schedule.group_devices_count'"));
  assert.ok(read('views/video-wall.js').includes("tn('wall.grid_summary'"));
});
