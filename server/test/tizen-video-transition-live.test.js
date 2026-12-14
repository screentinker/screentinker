'use strict';

/*
 * #1240 on the Tizen player (tizen/js/player.js), the same two defects the web player had:
 *   1. a wipe into a clip held the clip on its first frame for the whole wipe and only started it
 *      once the wipe ended ("the player pauses between videos");
 *   2. whatever a frame leaves uncovered (a contain letterbox) came out BLACK for the length of the
 *      wipe, because the wipe canvas is opaque, while the screen shows its background colour there
 *      before and after.
 * And one the emulators showed (Tizen 4.0 and 7.0): <video> is composited on a hardware plane, so
 * drawImage(video) gives no picture (transparent on 4.0, opaque black on 7.0). A video change then
 * went black for about 800 ms (the warm-up watchdog, or a wipe of empty frames) and the clip came
 * in half a second late. Such a runtime now takes the plain path: the clip cuts in as soon as it can.
 *
 * Loads the REAL player.js in a vm with a small DOM / canvas / WebGL shim and drives the wipe by hand.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PLAYER = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', 'player.js'), 'utf8');

function makeCtx(canvas) {
  return {
    ops: [],
    set fillStyle(v) { this.ops.push(['fillStyle', v]); },
    fillRect(...a) { this.ops.push(['fillRect', ...a]); },
    clearRect(...a) { this.ops.push(['clearRect', ...a]); },
    drawImage(src) { this.ops.push(['drawImage', src && src.tag]); if (src && src.onDraw) src.onDraw(); },
    getImageData() { return { data: canvas.probeData() }; },
  };
}

function makeEl(env, tag) {
  const el = {
    tag, style: {}, className: '', attrs: {}, children: [], parentNode: null, listeners: {},
    readyState: 0, videoWidth: 0, duration: NaN, currentTime: 0, paused: true, pauses: 0, plays: 0,
    clientWidth: 1920, clientHeight: 1080,
    appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); this.children.push(c); c.parentNode = this; return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
    querySelector(sel) { return this.children.find((c) => c.tag === sel) || null; },
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    removeEventListener() {},
    fire(type) { const l = this.listeners[type] || []; this.listeners[type] = []; l.forEach((fn) => fn()); },
    classList: { add() {}, remove() {}, contains() { return false; } },
    load() {},
    pause() { this.paused = true; this.pauses++; },
    play() { this.paused = false; this.plays++; return { then(ok) { ok(); return { catch() {} }; }, catch() {} }; },
  };
  Object.defineProperty(el, 'innerHTML', { get() { return ''; }, set(v) { if (v === '') { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; } } });
  if (tag === 'canvas') {
    el.width = 0; el.height = 0;
    el.probeData = () => env.probe();
    el.ctx = makeCtx(el);
    el.getContext = () => el.ctx;
    env.canvases.push(el);
  }
  return el;
}

function load({ background = 'rgb(32, 64, 128)', probe = 'picture' } = {}) {
  const timers = {}; let seq = 0;
  const rafs = {}; let rseq = 0;
  const env = { canvases: [], probeKind: probe, clock: 0 };
  env.probe = () => {
    const d = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < d.length; i += 4) {
      if (env.probeKind === 'picture') { d[i] = 200; d[i + 3] = 255; }
      else if (env.probeKind === 'black') { d[i + 3] = 255; }
    }
    return d;
  };
  const renderer = { lost: false, setTo: [], setFrom: [], renders: [], resize() {}, setShader() {},
    render(p) { this.renders.push(p); return true; } };
  renderer.setToFn = function (c) { renderer.setTo.push(c); };
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Math,
    Date: { now: () => env.clock },
    setTimeout: (fn, ms) => { const id = ++seq; timers[id] = { fn, ms }; return id; },
    clearTimeout: (id) => { delete timers[id]; },
    setInterval: () => 0, clearInterval: () => {},
    requestAnimationFrame: (fn) => { const id = ++rseq; rafs[id] = fn; return id; },
    cancelAnimationFrame: (id) => { delete rafs[id]; },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: 'en', userAgent: 'test' },
    getComputedStyle: (el) => ({ backgroundColor: el && el.isStage ? background : 'rgba(0, 0, 0, 0)' }),
    TransitionParams: {},
    __TRANSITION_SHADERS: { Crossfade: 'void main(){}' },
    TransitionRenderer: {
      createRenderer() {
        return { get lost() { return renderer.lost; }, resize() {}, setShader() {}, setFrom(c) { renderer.setFrom.push(c); },
          setTo(c) { renderer.setToFn(c); }, render(p) { return renderer.render(p); } };
      },
    },
  };
  sandbox.document = { createElement: (tag) => { const e = makeEl(env, tag); if (tag === 'video') env.lastVideo = e; return e; }, body: makeEl(env, 'body') };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(PLAYER, sandbox, { filename: 'player.js' });
  const stage = makeEl(env, 'div'); stage.isStage = true;
  const player = new sandbox.PlaylistPlayer(stage, () => 'http://server');
  const runRaf = (ts) => { const ids = Object.keys(rafs); ids.forEach((id) => { const fn = rafs[id]; delete rafs[id]; fn(ts); }); };
  const runTimers = (pred) => { for (const id of Object.keys(timers)) { const t = timers[id]; if (t && pred(t)) { delete timers[id]; t.fn(); } } };
  return { sandbox, env, stage, player, renderer, timers, rafs, runRaf, runTimers, get lastVideo() { return env.lastVideo; } };
}

const fade = { effects: [{ shader: 'Crossfade', params: {} }], durationMs: 800 };

function playingClip(ctx, over = {}) {
  const v = makeEl(ctx.env, 'video');
  Object.assign(v, { readyState: 4, videoWidth: 640, videoHeight: 480, duration: 30, currentTime: 0.1, paused: false }, over);
  return v;
}

test('the clip coming in keeps playing through the wipe, which draws its current frame every time', () => {
  const ctx = load();
  const from = makeEl(ctx.env, 'img'); from.naturalWidth = 640; from.naturalHeight = 480;
  const to = makeEl(ctx.env, 'canvas'); to.width = 1920; to.height = 1080;
  const live = playingClip(ctx);
  let mounted = 0;
  ctx.player._runGlWipe(from, to, fade, { fit_mode: 'contain' }, 1000, () => {}, () => { mounted++; }, () => assert.fail('hard cut'), live);
  const before = ctx.renderer.setTo.length;
  for (let ts = 16; ts <= 816; ts += 100) ctx.runRaf(ts);
  assert.ok(ctx.renderer.setTo.length - before >= 8, 'the `to` texture is replaced on every wipe frame');
  assert.equal(live.pauses, 0, 'the clip is never paused');
  assert.equal(live.paused, false);
  assert.equal(mounted, 1, 'and it mounts once the wipe lands');
  const liveCanvases = new Set(ctx.renderer.setTo.slice(before));
  assert.equal(liveCanvases.size, 1, 'one canvas is drawn into again, not a new one per frame');
});

test('a device too slow to copy a frame (over 30 ms) pauses the clip and holds that frame for the rest of the wipe', () => {
  const ctx = load();
  const from = makeEl(ctx.env, 'img'); from.naturalWidth = 640; from.naturalHeight = 480;
  const to = makeEl(ctx.env, 'canvas');
  const live = playingClip(ctx, { onDraw() { ctx.env.clock += 45; } });
  ctx.player._runGlWipe(from, to, fade, { fit_mode: 'cover' }, 1000, () => {}, () => {}, () => {}, live);
  const before = ctx.renderer.setTo.length;
  ctx.runRaf(16); ctx.runRaf(116); ctx.runRaf(216);
  assert.equal(ctx.renderer.setTo.length - before, 1, 'one slow copy, then no more');
  assert.equal(live.pauses, 1, 'the clip waits on the frame the wipe shows');
});

test('the wipe frames are drawn over the screen background colour, not left black', () => {
  const ctx = load({ background: 'rgb(32, 64, 128)' });
  const img = makeEl(ctx.env, 'img'); img.naturalWidth = 640; img.naturalHeight = 480;
  const to = makeEl(ctx.env, 'img'); to.naturalWidth = 640; to.naturalHeight = 480;
  ctx.player._runGlWipe(img, to, fade, { fit_mode: 'contain' }, 5000, () => {}, () => {}, () => assert.fail('hard cut'));
  const drawn = ctx.env.canvases.filter((c) => c.ctx.ops.some((o) => o[0] === 'drawImage'));
  assert.ok(drawn.length >= 2, 'the from and to frames');
  for (const c of drawn) {
    const ops = c.ctx.ops.map((o) => o[0]);
    assert.deepEqual(ops.slice(0, 3), ['fillStyle', 'fillRect', 'drawImage'], 'background first, then the frame');
    assert.equal(c.ctx.ops[0][1], 'rgb(32, 64, 128)');
  }
});

test('with no background colour set the stage stylesheet black is used (body and stage transparent)', () => {
  const ctx = load({ background: 'rgba(0, 0, 0, 0)' });
  assert.equal(ctx.player._wipeBackdrop(), '#000');
});

test('the warmed clip is not paused for the wipe; a clip that ends before the wipe does is', () => {
  for (const [duration, expectPlaying] of [[30, true], [1, false], [Infinity, true]]) {
    const ctx = load();
    const out = makeEl(ctx.env, 'img'); out.complete = true; out.naturalWidth = 640; out.naturalHeight = 480;
    ctx.stage.appendChild(out);
    const item = { content_id: 'v1', mime_type: 'video/mp4', sort_order: 0, content_duration: duration, transition: fade };
    ctx.player.items = [item]; ctx.player.index = 0;
    let liveArg = 'unset';
    const real = ctx.player._runGlWipe;
    ctx.player._runGlWipe = function () { liveArg = arguments[8]; return real.apply(this, arguments); };
    ctx.player.renderVideoBuffered(item, false);
    const warm = ctx.lastVideo;   // the only <video> the player made: the clip warming off the page
    Object.assign(warm, { readyState: 4, videoWidth: 640, videoHeight: 480, duration, currentTime: 0.05 });
    warm.fire('loadeddata');
    ctx.runTimers((t) => t.ms === 150 || t.ms === 300);   // first-frame timer (no requestVideoFrameCallback here)
    assert.notEqual(liveArg, 'unset', `duration ${duration}: the wipe ran`);
    if (expectPlaying) {
      assert.equal(liveArg, warm, `duration ${duration}: the wipe gets the playing clip`);
      assert.equal(warm.paused, false);
    } else {
      assert.equal(liveArg, null, `duration ${duration}: held on its first frame`);
      assert.equal(warm.paused, true);
    }
  }
});

test('requestVideoFrameCallback that never fires (a clip off the page on Tizen 7) is backed by a 300 ms timer', () => {
  const ctx = load();
  const out = makeEl(ctx.env, 'img'); out.complete = true; out.naturalWidth = 640; out.naturalHeight = 480;
  ctx.stage.appendChild(out);
  const item = { content_id: 'v1', mime_type: 'video/mp4', sort_order: 0, content_duration: 30, transition: fade };
  ctx.player.items = [item]; ctx.player.index = 0;
  let wiped = 0;
  ctx.player._runGlWipe = function () { wiped++; };
  ctx.player.renderVideoBuffered(item, false);
  const warm = ctx.lastVideo;
  warm.requestVideoFrameCallback = () => {};                 // registered, never called
  Object.assign(warm, { readyState: 4, videoWidth: 640, videoHeight: 480, duration: 30 });
  warm.fire('loadeddata');
  const delays = Object.values(ctx.timers).map((t) => t.ms).sort((a, b) => a - b);
  assert.ok(delays.includes(300), 'a 300 ms back-up is armed: ' + delays.join(','));
  ctx.runTimers((t) => t.ms === 300);
  assert.equal(wiped, 1, 'the wipe starts without waiting for the 800 ms watchdog');
});

test('the readable-picture probe: colour is kept, transparent is kept as unreadable, black asks again', () => {
  for (const [kind, expect, kept] of [['picture', true, true], ['none', false, true], ['black', false, false]]) {
    const ctx = load({ probe: kind });
    const v = playingClip(ctx);
    assert.equal(ctx.player._videoFramesReadable(v), expect, kind);
    assert.equal(ctx.player._videoReadable === true || ctx.player._videoReadable === false, kept, `${kind}: kept`);
  }
  const ctx = load({ probe: 'black' });
  const v = playingClip(ctx);
  assert.equal(ctx.player._videoFramesReadable(v), false);
  ctx.env.probeKind = 'picture';
  assert.equal(ctx.player._videoFramesReadable(v), true, 'a clip that was black at that instant does not turn the wipe off for good');
  ctx.env.probeKind = 'black';
  assert.equal(ctx.player._videoFramesReadable(v), true, 'once a picture was read the runtime is readable');
});

test('a video change from a clip with no readable picture takes the plain path (no warm-up, no wipe)', () => {
  for (const kind of ['none', 'black']) {
    const ctx = load({ probe: kind });
    const out = playingClip(ctx);
    ctx.stage.appendChild(out);
    const item = { content_id: 'v2', mime_type: 'video/mp4', transition: fade };
    assert.equal(ctx.player._videoWillComposite(item), false, `${kind}: no composite`);
    assert.equal(ctx.player._texturableStageFrame(), null, `${kind}: nothing to wipe from (a video to image change cuts too)`);
  }
  const ctx = load({ probe: 'picture' });
  ctx.stage.appendChild(playingClip(ctx));
  assert.equal(ctx.player._videoWillComposite({ content_id: 'v2', mime_type: 'video/mp4', transition: fade }), true, 'a readable clip still wipes');
});

test('an image change still wipes on a runtime whose video has no readable picture', () => {
  const ctx = load({ probe: 'none' });
  const img = makeEl(ctx.env, 'img'); img.complete = true; img.naturalWidth = 640; img.naturalHeight = 480;
  ctx.stage.appendChild(img);
  assert.equal(ctx.player._texturableStageFrame(), img);
  assert.equal(ctx.player._videoWillComposite({ content_id: 'v2', mime_type: 'video/mp4', transition: fade }), true, 'image to video keeps its warm-up');
});

/*
 * QA pass 9 (tizen-mute-1): the incoming clip warms MUTED (autoplay), and the plain path then gives
 * it the item's mute once it plays. The transition path never did: a clip that came in through a
 * wipe, a held frame, a cut or the watchdog kept its warm-up mute. And a clip still playing from the
 * live wipe fires no 'play' when it mounts, so app.js's volume listener never set the screen's
 * volume on it either. Every mount now takes both (PlaylistPlayer._applyClipAudio).
 */
function warmAndMount(ctx, item, { duration = 30, path: how = 'wipe' } = {}) {
  ctx.player.items = [item]; ctx.player.index = 0;
  if (how !== 'cut') {
    const out = makeEl(ctx.env, 'img'); out.complete = true; out.naturalWidth = 640; out.naturalHeight = 480;
    ctx.stage.appendChild(out);
  }
  ctx.player.renderVideoBuffered(item, false);
  const warm = ctx.lastVideo;
  assert.equal(warm.muted, true, 'the clip warms muted (autoplay)');
  if (how === 'watchdog') {
    ctx.runTimers((t) => t.ms === 800);                    // never reached loadeddata in time: hard cut
    return warm;
  }
  Object.assign(warm, { readyState: 4, videoWidth: 640, videoHeight: 480, duration, currentTime: 0.05 });
  warm.fire('loadeddata');
  ctx.runTimers((t) => t.ms === 150 || t.ms === 300);     // first frame
  ctx.runRaf(16); ctx.runRaf(2000);                       // the wipe runs and lands
  return warm;
}

test('a clip that comes in through a transition takes the item\'s mute and the screen\'s volume on every path', () => {
  for (const how of ['wipe', 'held', 'cut', 'watchdog']) {
    for (const muted of [false, true]) {
      const ctx = load();
      ctx.sandbox.__stChimeMediaVolume = () => 0.35;
      const item = { content_id: 'v1', mime_type: 'video/mp4', sort_order: 0, content_duration: how === 'held' ? 1 : 30, muted, transition: fade };
      const v = warmAndMount(ctx, item, { duration: how === 'held' ? 1 : 30, path: how });
      assert.equal(v.parentNode, ctx.stage, `${how}: mounted`);
      if (how === 'watchdog') { assert.equal(v.muted, true, 'not playing yet: still muted'); v.fire('playing'); }
      assert.equal(v.muted, muted, `${how}, muted ${muted}: the item's mute`);
      assert.equal(v.volume, 0.35, `${how}: the screen's volume`);
    }
  }
});

test('the live wipe: the clip is still playing when it lands and is unmuted then, not left muted', () => {
  const ctx = load();
  const item = { content_id: 'v1', mime_type: 'video/mp4', sort_order: 0, content_duration: 30, muted: false, transition: fade };
  let live = 'unset';
  const real = ctx.player._runGlWipe;
  ctx.player._runGlWipe = function () { live = arguments[8]; return real.apply(this, arguments); };
  const v = warmAndMount(ctx, item);
  assert.equal(live, v, 'the wipe ran with the playing clip');
  assert.equal(v.paused, false);
  assert.equal(v.muted, false);
  assert.equal(v.volume, undefined, 'no media volume set (or the TV took it): the element is left alone');
});

test('a wall follower stays silent through a transition', () => {
  const ctx = load();
  ctx.player.wallFollower = true;
  const v = warmAndMount(ctx, { content_id: 'v1', mime_type: 'video/mp4', sort_order: 0, content_duration: 30, muted: false, transition: fade });
  assert.equal(v.muted, true);
});
