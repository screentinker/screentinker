'use strict';

/*
 * One rule for how long an item plays in a rotating layout zone, on every player that rotates zones
 * itself: max(1, duration_sec || 10) seconds (the server accepts 1 s). Android used to hold an item for
 * at least 3 s, and so did the native (Pi, Windows, macOS) player, so a 1-2 s item ran long there
 * and nowhere else.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('web player: a zone item plays max(1, duration || 10) s', () => {
  assert.ok(read('server/player/index.html').includes('if (multi) timers[zone.id] = setTimeout(advance, Math.max(1, Number(a.duration_sec) || 10) * 1000);'));
});

test('Android: the same rule, through WallZones.slotMs, with no 3 s floor', () => {
  const zm = read('android/app/src/main/java/com/remotedisplay/player/player/ZoneManager.kt');
  assert.match(zm, /val durationMs = WallZones\.slotMs\(a\.optInt\("duration_sec", 10\)\)/);
  assert.doesNotMatch(zm, /coerceAtLeast\(3\)/);
  assert.match(read('android/app/src/main/java/com/remotedisplay/player/player/WallZones.kt'),
    /fun slotMs\(durationSec: Int\): Long = \(if \(durationSec > 0\) durationSec else 10\)\.toLong\(\)\.coerceAtLeast\(1L\) \* 1000L/);
});

test('native player: the same rule, through slot_ms, with no 3 s floor', () => {
  const engine = read('native/screentinker_native/player/engine.py');
  assert.doesNotMatch(engine, /ZONE_MIN_SEC/);
  assert.match(engine, /self\.timer\.start\(int\(slot_ms\(it\)\)\)/);
  assert.match(read('native/screentinker_native/player/items.py'), /return \(item\.duration_sec if item\.duration_sec > 0 else 10\) \* 1000/);
});
