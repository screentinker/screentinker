'use strict';

/*
 * qa-tv-1: a full-screen video that never starts (or stops moving) without raising a MediaError
 * froze the screen. On the webOS 4.0 emulator the second play of a clip sat at readyState 0,
 * networkState 1, currentTime 0, error null for ever: the solo path advanced only on 'ended' or
 * 'error', and neither came. A single-video playlist stayed black indefinitely.
 *
 * armVideoStallWatchdog watches for PROGRESS. These tests run the real helper on a fake clock
 * against a fake <video>, so "it skipped after N seconds" is a measurement, not a reading.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PLAYER = fs.readFileSync(path.join(ROOT, 'server/player/index.html'), 'utf8');
const LEGACY = fs.readFileSync(path.join(ROOT, 'server/player/legacy.html'), 'utf8');

function harness(opts = {}) {
  const src = PLAYER.slice(PLAYER.indexOf('let advanceTimer = null;'), PLAYER.indexOf('// Buffered widget swap'));
  let now = 1000000;
  let seq = 0;
  const timers = new Map();      // id -> { fn, at, every }
  const advances = [];
  const logs = [];
  const doc = { hidden: !!opts.hidden };
  const env = {
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + ms, every: 0 }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    setInterval: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + ms, every: ms }); return id; },
    clearInterval: (id) => { timers.delete(id); },
    nextItem: () => advances.push(now),
    console: { error: (m) => logs.push(['e', m]), warn: (m) => logs.push(['w', m]), log: (m) => logs.push(['i', m]) },
    Date: { now: () => now },
    document: doc,
  };
  const api = new Function(
    'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextItem', 'console', 'Date', 'document',
    `${src}; return { armVideoStallWatchdog, mediaFailureSkip, videoStallLimitMs };`,
  )(env.setTimeout, env.clearTimeout, env.setInterval, env.clearInterval, env.nextItem, env.console, env.Date, env.document);

  // Advance the fake clock in 1 s steps, running every timer that falls due. `each` runs first in
  // every step, so a test can move the fake video along as time passes.
  function run(ms, each) {
    const end = now + ms;
    while (now < end) {
      now += 1000;
      if (each) each(now);
      for (const [id, t] of [...timers]) {
        if (!timers.has(id) || t.at > now) continue;
        if (t.every) t.at += t.every; else timers.delete(id);
        t.fn();
      }
    }
  }
  return { ...api, advances, logs, doc, run, elapsed: () => now - 1000000, pending: () => timers.size };
}

// A fake <video>: just the fields the watchdog reads.
function fakeVideo(o = {}) {
  const v = {
    currentTime: 0, readyState: 0, networkState: 1, paused: false, ended: false, error: null,
    duration: NaN, bufEnd: 0,
    ...o,
  };
  v.buffered = { get length() { return v.bufEnd > 0 ? 1 : 0; }, end: () => v.bufEnd };
  return v;
}
const always = () => true;

test('THE BUG: a clip that never starts (readyState 0, no error) is skipped instead of freezing', () => {
  const h = harness();
  const v = fakeVideo();   // exactly the webOS 4.0 state: rs 0, ns 1, ct 0, error null
  h.armVideoStallWatchdog(v, { duration_sec: 12 }, 'qa.mp4', always);
  h.run(55000);
  assert.equal(h.advances.length, 0, 'a first load gets at least 60 s before it is given up on');
  h.run(15000);
  assert.equal(h.advances.length, 1, 'but it must be skipped, or a single-video playlist stays black for ever');
  const line = h.logs.find(([lv]) => lv === 'e');
  assert.ok(line, 'reported like an error, so the live debug log shows why it moved on');
  assert.match(line[1], /stalled/);
  assert.match(line[1], /never started/);
  assert.match(line[1], /readyState=0/);
  assert.match(line[1], /qa\.mp4/);
  assert.equal(v.__stFailed, true, 'marked failed, so an error event after it cannot skip a second item');
});

test('a clip that plays to its end is never touched, however long it is', () => {
  const h = harness();
  const v = fakeVideo({ readyState: 4, duration: 7200 });   // a 2-hour film
  h.armVideoStallWatchdog(v, {}, 'film.mp4', always);
  h.run(7200 * 1000, () => { v.currentTime += 1; });
  assert.equal(h.advances.length, 0, 'progress, not a deadline: a long legitimate video must play out');
});

test('a short clip that freezes mid-play is skipped after the 30 s floor', () => {
  const h = harness();
  const v = fakeVideo({ readyState: 4, duration: 12 });
  h.armVideoStallWatchdog(v, {}, 'clip.mp4', always);
  let frozenAt = null;
  h.run(60000, (t) => { if (v.currentTime < 5) v.currentTime += 1; else if (frozenAt == null) frozenAt = t; });
  assert.equal(h.advances.length, 1);
  const waited = h.advances[0] - frozenAt;
  assert.ok(waited >= 30000 && waited <= 36000, `skipped ${waited} ms after the freeze; expected ~30 s`);
  assert.match(h.logs.find(([lv]) => lv === 'e')[1], /after it started/);
});

test('a long clip gets the 2 minute cap, not the floor, before a mid-play stall is skipped', () => {
  const h = harness();
  const v = fakeVideo({ readyState: 4, duration: 3600 });
  h.armVideoStallWatchdog(v, {}, 'long.mp4', always);
  let frozenAt = null;
  h.run(300000, (t) => { if (v.currentTime < 10) v.currentTime += 1; else if (frozenAt == null) frozenAt = t; });
  assert.equal(h.advances.length, 1);
  const waited = h.advances[0] - frozenAt;
  assert.ok(waited >= 120000 && waited <= 126000, `waited ${waited} ms; expected the 120 s cap`);
});

test('the limit follows the clip length between the floor and the cap', () => {
  const h = harness();
  assert.equal(h.videoStallLimitMs({ duration: 12 }, {}, true), 30000);
  assert.equal(h.videoStallLimitMs({ duration: 75 }, {}, true), 75000);
  assert.equal(h.videoStallLimitMs({ duration: 9000 }, {}, true), 120000);
  assert.equal(h.videoStallLimitMs({ duration: NaN }, { duration_sec: 90 }, true), 90000, 'no metadata yet: the item duration');
  assert.equal(h.videoStallLimitMs({ duration: NaN }, {}, true), 30000);
  assert.equal(h.videoStallLimitMs({ duration: 12 }, {}, false), 60000, 'before the first frame: the startup floor');
  assert.equal(h.videoStallLimitMs({ duration: 100 }, {}, false), 100000);
});

test('a slow first load that keeps buffering is not cut off', () => {
  const h = harness();
  const v = fakeVideo();
  h.armVideoStallWatchdog(v, { duration_sec: 12 }, 'slow.mp4', always);
  // 40 s to metadata, then bytes trickle in for 3 minutes before the first frame moves.
  h.run(40000);
  v.readyState = 1; v.duration = 12;
  h.run(180000, () => { v.bufEnd += 0.05; });
  v.readyState = 4;
  h.run(12000, () => { v.currentTime += 1; });
  assert.equal(h.advances.length, 0, 'every readyState step and buffered byte is progress');
});

test('a deliberate hold is not a stall', () => {
  // A remote-key pause.
  let h = harness();
  let v = fakeVideo({ readyState: 4, duration: 12, currentTime: 3, paused: true, __stUserPaused: true });
  h.armVideoStallWatchdog(v, {}, 'clip.mp4', always);
  h.run(600000);
  assert.equal(h.advances.length, 0, 'an operator pause from the remote must hold');

  // A hidden page (the engine may pause or throttle media).
  h = harness({ hidden: true });
  v = fakeVideo({ readyState: 4, duration: 12, currentTime: 3 });
  h.armVideoStallWatchdog(v, {}, 'clip.mp4', always);
  h.run(600000);
  assert.equal(h.advances.length, 0);

  // ...but a paused element nobody paused on purpose (play() rejected twice) still moves on.
  h = harness();
  v = fakeVideo({ readyState: 4, duration: 12, currentTime: 0, paused: true });
  h.armVideoStallWatchdog(v, {}, 'clip.mp4', always);
  h.run(120000);
  assert.equal(h.advances.length, 1);
});

test('the watchdog stops once the element is no longer on screen', () => {
  const h = harness();
  const v = fakeVideo();
  let current = true;
  h.armVideoStallWatchdog(v, {}, 'clip.mp4', () => current);
  h.run(10000);
  current = false;   // torn down / superseded by the next item
  h.run(600000);
  assert.equal(h.advances.length, 0, 'a superseded clip must not skip the item that replaced it');
  assert.equal(h.pending(), 0, 'and its interval is cleared, not left polling');
});

test('a clip that errors first is skipped once, not again by the watchdog', () => {
  const h = harness();
  const v = fakeVideo({ error: { code: 3, message: '' } });
  h.armVideoStallWatchdog(v, {}, 'bad.mp4', always);
  h.mediaFailureSkip(v, 'video', 'bad.mp4');
  h.run(600000);
  assert.equal(h.advances.length, 1);
  assert.equal(h.pending(), 0);
});

test('wired into the solo video path for the element that drives the advance, and built into legacy.html', () => {
  const body = PLAYER.slice(PLAYER.indexOf('function wireSoloVideoPlayback'), PLAYER.indexOf('// ==================== IPTV / live HLS'));
  assert.match(body, /if \(o\.mayAdvance &&[^\n]*\{[\s\S]*armVideoStallWatchdog\(video, item, src,/,
    'only a solo screen or wall leader skips; a follower is moved on by its leader');
  assert.ok(LEGACY.includes('armVideoStallWatchdog'), 'webOS 4 / Tizen 4 / BrightSign run legacy.html; rebuild it');
});
