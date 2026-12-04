'use strict';

/*
 * Tizen: a one-item playlist that grows must start rotating (3.3.0 emulator pass, pre-existing in
 * 3.2.6). A sole item is rendered "single" (no dwell timer, a looping clip, no advance on end); when
 * the new playlist still contains it, load() keeps it on screen and returned, so nothing ever
 * advanced until a refresh. The web player releases the hold (#632 releaseSingleItemHold).
 * Loads the REAL tizen/js/player.js in a vm with the same shim as tizen-widget-edit.test.js.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// --- minimal DOM element shim: only what PlaylistPlayer.renderImage + PipOverlay use ---
function makeEl() {
  const el = {
    tag: '', style: {}, className: '', attrs: {}, children: [], _html: '', _src: '', _text: '',
    appendChild(c) { this.children.push(c); this._html = '<children>'; return c; },
    querySelector(sel) { return this.children.find(c => c.tag === sel) || null; },
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    load() {}, pause() {}, play() { return { catch() {} }; },
  };
  Object.defineProperty(el, 'innerHTML', { get() { return this._html; }, set(v) { this._html = v; if (v === '') this.children = []; } });
  Object.defineProperty(el, 'src', { get() { return this._src; }, set(v) { this._src = v; } });
  // #187: renderImage is now decode-gated (swap-after-decode, never clear-then-load). This shim has
  // no HTMLImageElement.decode() and doesn't fire onload, so mark a src'd <img> already-decoded
  // (complete + naturalWidth>0) — renderImage then takes its synchronous complete-fallback branch and
  // mounts, exactly as the old clear-then-load path did. The decode()/onload timing itself is proven
  // in tizen-image-blackflash.test.js; here we only need the image to land in #stage.
  Object.defineProperty(el, 'complete', { get() { return !!this._src; } });
  Object.defineProperty(el, 'naturalWidth', { get() { return this._src ? 1 : 0; } });
  Object.defineProperty(el, 'textContent', { get() { return this._text; }, set(v) { this._text = v; } });
  return el;
}

function loadPlayerContext() {
  // Controllable timer so the duration teardown is deterministic (no wall-clock waits).
  const timers = {};
  let seq = 0;
  const sandbox = {
    console,
    Date,
    setTimeout: (fn) => { const id = ++seq; timers[id] = fn; return id; },
    clearTimeout: (id) => { delete timers[id]; },
    setInterval: () => 0,
    clearInterval: () => {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: 'en' },
  };
  sandbox.document = { createElement: (tag) => { const e = makeEl(); e.tag = tag; return e; } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', p), 'utf8');
  vm.runInContext(read('player.js'), sandbox, { filename: 'player.js' });
  return { sandbox, timers };
}



const img = (id, secs) => ({ content_id: id, mime_type: 'image/png', sort_order: 0, duration_sec: secs });

test('a one-item playlist that grows around its on-screen image starts rotating', () => {
  const { sandbox, timers } = loadPlayerContext();
  const stage = makeEl();
  const player = new sandbox.PlaylistPlayer(stage, () => 'http://server');
  player.load([img('c1', 10)]);
  assert.equal(Object.keys(timers).length, 0, 'a sole item has no dwell timer');
  player.load([{ ...img('c1', 10), sort_order: 0 }, { ...img('c2', 10), sort_order: 1 }]);
  assert.equal(player.getIndex(), 0, 'the on-screen image stays (no restart)');
  const ids = Object.keys(timers);
  assert.equal(ids.length, 1, 'a dwell is armed for it now');
  timers[ids[0]]();
  assert.equal(player.getIndex(), 1, 'and the playlist rotates on to the new item');
});

test('a looping solo clip stops looping and advances at its end once items are added', () => {
  const { sandbox, timers } = loadPlayerContext();
  const player = new sandbox.PlaylistPlayer(makeEl(), () => 'http://server');
  const fake = { loop: true, onended: null, duration: 30, currentTime: 12 };
  player.currentVideoEl = fake;
  player._releaseSoloHold({ content_id: 'v1', mime_type: 'video/mp4', sort_order: 0 });
  assert.equal(fake.loop, false, 'the clip finishes this pass');
  assert.equal(typeof fake.onended, 'function', 'and its end advances');
  const ms = Object.values(timers).length;
  assert.equal(ms, 1, 'with a safety net in case ended never fires');
});

test('live HLS keeps its channel rule: dwell 0 stays (no timer, never schedule(Infinity)), dwell > 0 rotates after it', () => {
  const run = (dwell) => {
    const { sandbox } = loadPlayerContext();
    const player = new sandbox.PlaylistPlayer(makeEl(), () => 'http://server');
    const scheduled = [];
    player.schedule = (ms) => scheduled.push(ms);
    const live = { loop: true, onended: null, duration: Infinity, currentTime: 50 };
    player.currentVideoEl = live;
    player._releaseSoloHold({ content_id: 'h1', mime_type: 'video/hls', duration_sec: dwell });
    return { scheduled, live };
  };
  let r = run(0);
  assert.deepEqual(r.scheduled, [], 'dwell 0: stay on the channel');
  assert.equal(r.live.loop, false);
  r = run(20);
  assert.deepEqual(r.scheduled, [20000], 'dwell 20 s: rotate after it');
  assert.ok(r.scheduled.every((ms) => Number.isFinite(ms)));
});

test('AVPlay (portrait): completion advances instead of looping, with a net from the time left', () => {
  const { sandbox } = loadPlayerContext();
  sandbox.webapis = { avplay: { getDuration: () => 60000, getCurrentTime: () => 45000 } };
  const player = new sandbox.PlaylistPlayer(makeEl(), () => 'http://server');
  const scheduled = [];
  player.schedule = (ms) => scheduled.push(ms);
  player.currentVideoEl = null;
  player._releaseSoloHold({ content_id: 'v2', mime_type: 'video/mp4', duration_sec: 60 });
  assert.equal(player._soloReleased, true, 'onstreamcompleted reads this and advances');
  assert.deepEqual(scheduled, [20000], '15 s left plus the 5 s net');
  const PLAYER = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', 'player.js'), 'utf8');
  assert.match(PLAYER, /if \(single && !self\._soloReleased\) \{ try \{ webapis\.avplay\.seekTo\(0\)/);
});

test('a wall follower and a held kiosk page are left alone', () => {
  const { sandbox, timers } = loadPlayerContext();
  const player = new sandbox.PlaylistPlayer(makeEl(), () => 'http://server');
  player.wallFollower = true;
  player._releaseSoloHold(img('c1', 10));
  player.wallFollower = false; player.held = true;
  player._releaseSoloHold(img('c1', 10));
  assert.equal(Object.keys(timers).length, 0);
});

test('only a render that was single is released: a scheduled one-item playlist keeps its own timer', () => {
  const { sandbox, timers } = loadPlayerContext();
  const player = new sandbox.PlaylistPlayer(makeEl(), () => 'http://server');
  let released = 0;
  const real = player._releaseSoloHold;
  player._releaseSoloHold = function () { released++; return real.apply(this, arguments); };
  const sched = { ...img('c1', 10), play_from: '2000-01-01T00:00:00Z' };   // anyScheduled(): not single
  player.load([sched]);
  assert.equal(player._renderedSingle, false, 'a scheduled sole item is not rendered single');
  const before = Object.keys(timers).slice();
  assert.equal(before.length, 1, 'it has its own dwell timer');
  player.load([sched, { ...img('c2', 10), sort_order: 1 }]);
  assert.equal(released, 0, 'nothing to release');
  assert.deepEqual(Object.keys(timers), before, 'its timer is untouched (no lengthened dwell)');
});

test('a group-sync member is moved by the group clock, not released', () => {
  const { sandbox, timers } = loadPlayerContext();
  const player = new sandbox.PlaylistPlayer(makeEl(), () => 'http://server');
  player.setScheduleDriven(true);
  player._releaseSoloHold(img('c1', 10));
  assert.equal(Object.keys(timers).length, 0);
});

test('a solo clip still warming up when the playlist grows mounts, plays one pass and advances (fresh payload objects)', () => {
  // Every structural load() builds fresh item objects from the socket payload. The warm-up's stale()
  // compared objects, so the still-current clip was abandoned and nothing was armed (re-review).
  const { sandbox, timers } = loadPlayerContext();
  const stage = makeEl();
  const player = new sandbox.PlaylistPlayer(stage, () => 'http://server');
  const clip = () => ({ content_id: 'v9', mime_type: 'video/mp4', sort_order: 0, content_duration: 30 });
  const outgoing = makeEl(); outgoing.tag = 'img';
  stage.appendChild(outgoing);                                   // the previous item's frame stays up while it warms
  player.items = [clip()];
  player.index = 0;
  player._renderedSingle = true;
  player._soloReleased = false;
  player.renderVideoBuffered(player.items[0], true);           // warming: nothing mounted yet
  const watchdogId = Math.max(...Object.keys(timers).map(Number));
  assert.equal(player.currentVideoEl, null);
  player.load([clip(), { ...img('c2', 10), sort_order: 1 }]);   // fresh objects, the clip survives
  assert.equal(player._soloReleased, true, 'released during the warm-up');
  timers[watchdogId]();                                          // the 800 ms watchdog mounts it
  const v = stage.children.find((c) => c.tag === 'video');
  assert.ok(v, 'the still-current clip is mounted, not abandoned');
  assert.equal(player.currentVideoEl, v);
  assert.equal(v.loop, false, 'one pass');
  assert.equal(typeof v.onended, 'function');
  v.onended();
  assert.equal(player.getIndex(), 1, 'its end advances to the new item');
});

test('a superseded warm-up is still abandoned (a different item took over)', () => {
  const { sandbox, timers } = loadPlayerContext();
  const stage = makeEl();
  const player = new sandbox.PlaylistPlayer(stage, () => 'http://server');
  player.items = [{ content_id: 'v9', mime_type: 'video/mp4', sort_order: 0, content_duration: 30 }];
  player.index = 0;
  player.renderVideoBuffered(player.items[0], true);
  const watchdogId = Math.max(...Object.keys(timers).map(Number));
  player._playSeq++;                                             // a newer render took the stage
  timers[watchdogId]();
  assert.ok(!stage.children.find((c) => c.tag === 'video'), 'nothing mounted over the newer content');
});

test('a warm-up still in flight never mounts over the nothing-scheduled screen or idle', () => {
  for (const which of ['nothingScheduled', 'idle']) {
    const { sandbox, timers } = loadPlayerContext();
    const stage = makeEl();
    const player = new sandbox.PlaylistPlayer(stage, () => 'http://server');
    const outgoing = makeEl(); outgoing.tag = 'img'; stage.appendChild(outgoing);
    player.items = [{ content_id: 'v9', mime_type: 'video/mp4', sort_order: 0, content_duration: 30 }];
    player.index = 0;
    player.renderVideoBuffered(player.items[0], false);
    const watchdogId = Math.max(...Object.keys(timers).map(Number));
    player[which]();                     // playback moved off the item; the index stays where it was
    timers[watchdogId]();
    assert.ok(!stage.children.find((c) => c.tag === 'video'), `${which}: the stale clip is abandoned`);
  }
});

test('a released live HLS channel that mounts after its warm-up keeps the stay-on-channel rule', () => {
  const { sandbox, timers } = loadPlayerContext();
  const stage = makeEl();
  const player = new sandbox.PlaylistPlayer(stage, () => 'http://server');
  const outgoing = makeEl(); outgoing.tag = 'img'; stage.appendChild(outgoing);
  const hls = () => ({ content_id: 'h1', mime_type: 'video/hls', sort_order: 0, duration_sec: 0 });
  player.items = [hls()];
  player.index = 0;
  player._renderedSingle = true; player._soloReleased = false;
  player.renderVideoBuffered(player.items[0], true);
  const watchdogId = Math.max(...Object.keys(timers).map(Number));
  player.load([hls(), { ...img('c2', 10), sort_order: 1 }]);
  const scheduled = [];
  player.schedule = (ms) => scheduled.push(ms);
  timers[watchdogId]();
  assert.ok(stage.children.find((c) => c.tag === 'video'), 'it mounts');
  assert.deepEqual(scheduled, [], 'dwell 0: no timer, it stays on the channel');
});

test('an already multi-item playlist that changes does not release anything', () => {
  const { sandbox } = loadPlayerContext();
  const player = new sandbox.PlaylistPlayer(makeEl(), () => 'http://server');
  let released = 0;
  player._releaseSoloHold = () => { released++; };
  player.load([img('c1', 10), { ...img('c2', 10), sort_order: 1 }]);
  player.load([img('c1', 10), { ...img('c2', 10), sort_order: 1 }, { ...img('c3', 10), sort_order: 2 }]);
  assert.equal(player.getIndex(), 0);
  assert.equal(released, 0);
});
