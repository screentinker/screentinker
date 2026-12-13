'use strict';

/*
 * QA devices-p5-3, Tizen 4.0: during a server outage a video item played black for its length plus
 * the 5 s safety net instead of being skipped. A 4.0 panel has no offline media cache (by design,
 * tizen/js/media-cache.js), and an unreachable src raises no media error there, so only the net
 * moved the playlist on.
 *
 * Now a <video> the player mounts is watched for progress (as the web player's armVideoStallWatchdog,
 * #1210, does), and while the app is offline (isOffline, from the socket in app.js) a clip with no
 * progress for VIDEO_OFFLINE_STALL_MS is skipped like any unplayable item. Online, and for a clip
 * that plays, nothing changes. Drives the REAL tizen/js/player.js in a vm with a fake clock.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const TIZEN = path.join(__dirname, '..', '..', 'tizen', 'js');

function makeEl(tag) {
  const el = {
    tag, style: {}, className: '', attrs: {}, children: [], parentNode: null, _src: '',
    currentTime: 0, readyState: 0, networkState: 2, ended: false, paused: false, muted: false, loop: false,
    buffered: { length: 0, end() { return 0; } },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    querySelector(sel) { return this.children.find((c) => c.tag === sel) || null; },
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'src') this._src = String(v); },
    getAttribute(k) { return k === 'src' ? (this._src || null) : (k in this.attrs ? this.attrs[k] : null); },
    removeAttribute(k) { delete this.attrs[k]; if (k === 'src') this._src = ''; },
    addEventListener() {}, removeEventListener() {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    load() {}, pause() { this.paused = true; }, play() { return { catch() {} }; },
  };
  Object.defineProperty(el, 'innerHTML', { get() { return ''; }, set(v) { if (v === '') { for (const c of this.children) c.parentNode = null; this.children = []; } } });
  Object.defineProperty(el, 'src', { get() { return this._src; }, set(v) { this._src = String(v); } });
  Object.defineProperty(el, 'complete', { get() { return !!this._src; } });
  Object.defineProperty(el, 'naturalWidth', { get() { return this._src ? 1 : 0; } });
  return el;
}

function setup() {
  let now = 1000000;
  const timeouts = new Map(), intervals = new Map();
  let seq = 0;
  const FakeDate = function () { return new Date(now); };
  FakeDate.now = () => now;
  const errors = [];
  const sandbox = {
    console: { log() {}, warn() {}, info() {}, error: (m) => errors.push(String(m)) },
    Date: FakeDate,
    setTimeout: (fn, ms) => { const id = ++seq; timeouts.set(id, { fn, at: now + (Number(ms) || 0) }); return id; },
    clearTimeout: (id) => { timeouts.delete(id); },
    setInterval: (fn, ms) => { const id = ++seq; intervals.set(id, { fn, ms }); return id; },
    clearInterval: (id) => { intervals.delete(id); },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: 'en' },
  };
  sandbox.document = { hidden: false, createElement: (tag) => makeEl(tag) };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(TIZEN, 'player.js'), 'utf8'), sandbox, { filename: 'player.js' });
  // Advance the clock in 1 s steps, running due intervals, then due timeouts.
  const run = (ms) => {
    for (let t = 0; t < ms; t += 1000) {
      now += 1000;
      for (const [, iv] of [...intervals]) iv.fn();
      for (const [id, to] of [...timeouts]) if (to.at <= now && timeouts.has(id)) { timeouts.delete(id); to.fn(); }
    }
  };
  return { sandbox, run, errors, intervals, timeouts };
}

const items = [
  { content_id: 'img-a', mime_type: 'image/png', sort_order: 0, duration_sec: 10 },
  { content_id: 'vid-1', mime_type: 'video/mp4', sort_order: 1, duration_sec: 12, content_duration: 12 },
  { content_id: 'img-b', mime_type: 'image/png', sort_order: 2, duration_sec: 10 },
];

function toVideo(offline) {
  const ctx = setup();
  const stage = makeEl('div');
  const player = new ctx.sandbox.PlaylistPlayer(stage, () => 'http://10.0.2.2:4460');
  player.isOffline = () => offline.value;
  player.load(items.map((i) => ({ ...i })));
  assert.equal(player.getIndex(), 0);
  player.advance();
  assert.equal(player.getIndex(), 1, 'the video is the current item');
  const v = stage.querySelector('video');
  assert.ok(v, 'the clip is mounted');
  return { ...ctx, player, stage, v };
}

test('offline, a clip that never loads is skipped within a few seconds, not after its length + 5 s', () => {
  const offline = { value: true };
  const { player, run, errors } = toVideo(offline);
  run(4000);
  assert.equal(player.getIndex(), 1, 'a few seconds of grace first');
  run(4000);   // 5 s of no progress, then skipSoon's 2 s beat
  assert.equal(player.getIndex(), 2, 'skipped to the next item at about 7 s, well before the 17 s net');
  assert.ok(errors.some((m) => /video stalled offline/.test(m)), 'reported like a media error');
});

test('online, the same stuck clip keeps its usual safety net (a slow first load is not cut)', () => {
  const offline = { value: false };
  const { player, run } = toVideo(offline);
  run(15000);
  assert.equal(player.getIndex(), 1, 'still on the clip before its net');
  run(3000);
  assert.equal(player.getIndex(), 2, 'the length + 5 s net moves it on as before');
});

test('offline, a clip that plays (a held copy, or bytes still arriving) is never cut', () => {
  const offline = { value: true };
  const { player, run, v } = toVideo(offline);
  for (let i = 0; i < 11; i++) { v.readyState = 4; v.currentTime += 1; run(1000); }
  assert.equal(player.getIndex(), 1, 'moving currentTime counts as progress');
  v.ended = true;
  run(10000);
  assert.equal(player.getIndex(), 2, 'and the net still applies after it');
});

test('the guard stops when the clip leaves, and is wired in both <video> paths and in app.js', () => {
  const offline = { value: true };
  const { player, run, intervals } = toVideo(offline);
  player.advance();
  run(1000);
  assert.equal(intervals.size, 0, 'no watcher left once the clip is off screen');
  const PLAYER = fs.readFileSync(path.join(TIZEN, 'player.js'), 'utf8');
  assert.equal((PLAYER.match(/_armVideoStallGuard\(v, item\)/g) || []).length, 2, 'renderVideo and renderVideoBuffered');
  const APP = fs.readFileSync(path.join(TIZEN, 'app.js'), 'utf8');
  assert.match(APP, /player\.isOffline = function \(\) \{ return !\(socket && socket\.connected\); \};/);
});

/*
 * The same watcher in a layout zone (ZoneRenderer). A rotating zone whose clip makes no progress
 * while offline moves on after about 7 s (5 s quiet, then the 2 s beat an erroring clip gets); the
 * other zones keep their own timers. Online, for a clip that plays, while the app is suspended, and
 * in a one-item zone (nothing to skip to), nothing changes.
 */
function zoneSetup({ offline, held, list }) {
  const ctx = setup();
  const stage = makeEl('div');
  const zr = new ctx.sandbox.ZoneRenderer(stage, () => 'http://10.0.2.2:4460', () => 'dev1');
  zr.isOffline = () => offline.value;
  zr.isHeld = () => !!(held && held.value);
  const z = (id, x, sort) => ({ id, x_percent: x, y_percent: 0, width_percent: 50, height_percent: 100, z_index: 0, sort_order: sort });
  const layout = { id: 'L', zones: [z('za', 0, 0), z('zb', 50, 1)] };
  const assignments = (list || [
    { zone_id: 'za', content_id: 'vid-z', mime_type: 'video/mp4', sort_order: 0, duration_sec: 12, content_duration: 12 },
    { zone_id: 'za', content_id: 'img-za', mime_type: 'image/png', sort_order: 1, duration_sec: 10 },
  ]).concat([
    { zone_id: 'zb', content_id: 'img-b1', mime_type: 'image/png', sort_order: 0, duration_sec: 10 },
    { zone_id: 'zb', content_id: 'img-b2', mime_type: 'image/png', sort_order: 1, duration_sec: 10 },
  ]);
  zr.render(layout, assignments);
  const zoneEl = (id) => zr.zones.find((x) => x.id === id).el;
  const shown = (id) => { const c = zoneEl(id).children[0]; return c ? (c.tag + ':' + c.src) : ''; };
  const v = zoneEl('za').children[0];
  assert.equal(v.tag, 'video', 'zone A starts on its clip');
  return { ...ctx, zr, stage, v, shown };
}

test('zone: offline, a clip that never loads moves its zone on in a few seconds; the other zone is untouched', () => {
  const offline = { value: true };
  const { run, shown, errors } = zoneSetup({ offline });
  run(4000);
  assert.match(shown('za'), /^video:/, 'a few seconds of grace first');
  run(4000);
  assert.match(shown('za'), /^img:.*img-za/, 'skipped to the zone\'s next item at about 7 s, not after 17 s');
  assert.match(shown('zb'), /img-b1/, 'the other zone keeps its own timer');
  assert.ok(errors.some((m) => /video stalled offline/.test(m)));
});

test('zone: online, the stuck clip keeps its length + 5 s net', () => {
  const offline = { value: false };
  const { run, shown } = zoneSetup({ offline });
  run(15000);
  assert.match(shown('za'), /^video:/);
  run(3000);
  assert.match(shown('za'), /^img:.*img-za/, 'the net moves it on as before');
});

test('zone: offline, a clip that plays is never cut, and a suspended app never counts as a stall', () => {
  const offline = { value: true };
  const a = zoneSetup({ offline });
  for (let i = 0; i < 11; i++) { a.v.readyState = 4; a.v.currentTime += 1; a.run(1000); }
  assert.match(a.shown('za'), /^video:/, 'moving currentTime counts as progress');

  const held = { value: true };
  const b = zoneSetup({ offline, held });
  b.run(10000);
  assert.match(b.shown('za'), /^video:/, 'suspended: the clips were paused on purpose');
  assert.ok(b.v.src, 'and its src is kept');
});

test('zone: a one-item zone is not watched (nothing to skip to, and it must not go black for good)', () => {
  const offline = { value: true };
  const { run, v, shown } = zoneSetup({ offline, list: [{ zone_id: 'za', content_id: 'vid-solo', mime_type: 'video/mp4', sort_order: 0, duration_sec: 12 }] });
  run(10000);
  assert.match(shown('za'), /^video:.*vid-solo/);
  assert.ok(v.src, 'its src is kept, so it can play once the server is back');
});

test('zone: the watcher stops when the zone moves on or the layout is cleared, and app.js wires it', () => {
  const offline = { value: false };
  const { run, zr, intervals } = zoneSetup({ offline });
  assert.equal(intervals.size, 1, 'one watcher, for zone A\'s clip');
  run(18000);   // the net moves zone A on to its image
  assert.equal(intervals.size, 0, 'none once the clip is off screen');
  zr.clear();
  assert.equal(intervals.size, 0);
  const PLAYER = fs.readFileSync(path.join(TIZEN, 'player.js'), 'utf8');
  assert.match(PLAYER, /this\._armZoneVideoStallGuard\(zone, v, a, /, 'armed in the zone <video> path');
  assert.equal((PLAYER.match(/stWatchVideoOffline\(v, item, \{/g) || []).length, 2, 'one helper for full screen and zones');
  const APP = fs.readFileSync(path.join(TIZEN, 'app.js'), 'utf8');
  assert.match(APP, /zoneRenderer\.isOffline = function \(\) \{ return !\(socket && socket\.connected\); \};/);
  assert.match(APP, /zoneRenderer\.isHeld = function \(\) \{ return !!player\._suspended; \};/);
});
