'use strict';

/*
 * Wall follower sync v2 (lock-and-coast). Runs the REAL control block from player/index.html in a
 * vm against a simulated <video> and a leader whose anchors arrive at 4 Hz, on a fake clock.
 *   - a follower that starts behind converges inside one frame and LOCKS;
 *   - once locked it changes playbackRate rarely (each change costs Chrome a frame) and gently;
 *   - a big gap seeks, but never twice inside the cooldown (seek -> slow decode -> seek loop);
 *   - a single-item clip that loops on the leader is followed across the wrap without a seek;
 *   - it stands aside for BrightSign native sync and for zone walls;
 *   - the leader stamps its anchor on the server-disciplined clock.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'player', 'index.html'), 'utf8');
const BLOCK = (() => {
  const a = SRC.indexOf('    var WALL_CTRL_MS');
  const b = SRC.indexOf('// #group-sync schedule engine', a);
  assert.ok(a > 0 && b > a, 'the wall control block must exist');
  return SRC.slice(a, b);
})();

function rig({ startOffsetSec = 0, native = null, zones = false, dur = 50, loop = true, leaderStart = 10 } = {}) {
  let T = 1_000_000;   // ms, shared by Date.now / performance.now (one machine)
  const v = { paused: false, readyState: 4, duration: dur, loop, seeking: false, playbackRate: 1, currentTime: leaderStart - startOffsetSec };
  const ctx = {
    Date: { now: () => T }, performance: { now: () => T }, window: {}, Math, isFinite, WeakMap,
    setInterval: () => 0, clearInterval: () => {},
    wallConfig: { wall_id: 'w', is_leader: false }, currentVideoEl: v, currentIndex: 0,
    nativeSync: native, clockOffsetMs: 0, clockRttMs: 20,
    wallZonesActive: () => zones, groupReport: () => {},
  };
  ctx.syncedNow = () => T + ctx.clockOffsetMs;
  vm.createContext(ctx);
  vm.runInContext(BLOCK, ctx);
  const leaderPos = () => { const p = leaderStart + (T - 1_000_000) / 1000; return loop ? p % dur : p; };
  let rateChanges = 0, seeks = 0, lastRate = 1;
  let ct = v.currentTime; Object.defineProperty(v, 'currentTime', { get: () => ct, set: (x) => { seeks++; ct = x; } });
  function run(ms) {
    const step = 66;
    for (let t = 0; t < ms; t += step) {
      T += step;
      ct += (step / 1000) * v.playbackRate;
      if (v.loop && ct >= dur) ct -= dur;
      if ((T / step) % 4 < 1) ctx.wallAnchor = { pos: leaderPos(), atSynced: ctx.syncedNow(), sentAt: T, index: 0 };
      if (!ctx.wallAnchor) ctx.wallAnchor = { pos: leaderPos(), atSynced: ctx.syncedNow(), sentAt: T, index: 0 };
      ctx.wallControl();
      if (v.playbackRate !== lastRate) { rateChanges++; lastRate = v.playbackRate; }
    }
  }
  const gapMs = () => { let g = leaderPos() - ct; if (Math.abs(g) > dur / 2) g -= Math.sign(g) * dur; return g * 1000; };
  return { ctx, v, run, gapMs, counts: () => ({ rateChanges, seeks }), reset: () => { rateChanges = 0; seeks = 0; } };
}

test('a follower 150 ms behind converges inside one frame and locks, without seeking', () => {
  const r = rig({ startOffsetSec: 0.15 });
  r.run(15000);
  assert.ok(Math.abs(r.gapMs()) < 16, `gap ${r.gapMs().toFixed(1)} ms`);
  assert.equal(r.ctx.wallCtrl.synced, true, 'locked');
  assert.equal(r.counts().seeks, 0, 'a sub-threshold gap is pulled in by rate, not a seek');
});

test('locked: rate changes are rare, small and in coarse steps', () => {
  const r = rig({ startOffsetSec: 0.05 });
  r.run(15000); r.reset();
  r.run(30000);
  const { rateChanges } = r.counts();
  assert.ok(rateChanges <= 30, `at most ~1 change per second when locked, got ${rateChanges} in 30 s`);
  assert.ok(Math.abs(r.v.playbackRate - 1) <= 0.02 + 1e-9, 'hold nudge within ±2%');
  assert.ok(Math.abs(r.gapMs()) < 16);
});

test('a big gap seeks once, and not again inside the cooldown even if still off', () => {
  const r = rig({ startOffsetSec: 2 });
  // Simulate a slow decode: the seek lands but the clip does not move for a while.
  r.run(70);
  assert.equal(r.counts().seeks, 1, 'first tick seeks');
  r.v.currentTime = r.v.currentTime - 1; r.reset();   // still 1 s off (seek "lost"); setter counted, so reset after
  r.run(1000);
  assert.equal(r.counts().seeks, 0, 'no second seek inside 1.5 s');
  r.run(1500);
  assert.ok(r.counts().seeks >= 1, 'retries after the cooldown');
});

test('follows a looping single-item clip across the wrap without seeking', () => {
  const r = rig({ startOffsetSec: 0.01, leaderStart: 40, dur: 20 });   // leader at 40 % 20 = 0 ... start mid-clip
  r.run(8000); r.reset();
  r.run(25000);   // crosses at least one wrap
  assert.equal(r.counts().seeks, 0, 'no seek at the loop point');
  assert.ok(Math.abs(r.gapMs()) < 16, `gap ${r.gapMs().toFixed(1)} ms`);
});

test('stands aside for BrightSign native sync and for zone walls', () => {
  for (const opts of [{ native: { attachVideo() {} } }, { zones: true }]) {
    const r = rig({ startOffsetSec: 1, ...opts });
    r.run(5000);
    assert.equal(r.counts().seeks, 0); assert.equal(r.v.playbackRate, 1);
  }
});

test('a stale anchor coasts at 1.0 instead of chasing an old position', () => {
  const r = rig({ startOffsetSec: 0.1 });
  r.ctx.wallAnchor = { pos: 10, atSynced: r.ctx.syncedNow() - 10000, sentAt: 0, index: 0 };
  r.ctx.wallControl();
  assert.equal(r.v.playbackRate, 1);
});

test('the leader stamps its anchor on the server clock and the follower no longer bang-bangs', () => {
  const emit = SRC.slice(SRC.indexOf('function emitWallSync()'), SRC.indexOf('var WALL_CTRL_MS'));
  assert.match(emit, /synced_at:\s*syncedNow\(\)/);
  assert.match(emit, /presentedPosition\(currentVideoEl\)/);
  assert.doesNotMatch(SRC, /playbackRate = drift > 0 \? 0\.97 : 1\.03; \} catch \(_\)/, 'the old relay-driven ±3% follower is gone');
});
