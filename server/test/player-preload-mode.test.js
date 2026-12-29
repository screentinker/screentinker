'use strict';

/*
 * The web player's side of "Preload the next item" (devices.preload_mode, lib/preload-mode.js,
 * docs/player-preload.md). The REAL preloadStage / preloadNextImage / warmNextVideo /
 * releaseVideoWarm / takeVideoWarm out of player/index.html, run against fakes.
 *
 *   Standard (absent) and 'images'  the next image is decoded ahead, as before the setting
 *   'off'                           nothing is prepared, and the next draw is not even committed
 *   'all'                           also the next clip, in a hidden <video> the boundary mounts
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLAYER = fs.readFileSync(path.join(__dirname, '..', 'player', 'index.html'), 'utf8');
const LEGACY = fs.readFileSync(path.join(__dirname, '..', 'player', 'legacy.html'), 'utf8');

function extract(name) {
  const at = PLAYER.indexOf(`function ${name}(`);
  assert.ok(at > 0, `${name} not found`);
  let i = PLAYER.indexOf('{', at), depth = 0, end = i;
  for (; end < PLAYER.length; end++) {
    if (PLAYER[end] === '{') depth++;
    else if (PLAYER[end] === '}' && --depth === 0) { end++; break; }
  }
  return PLAYER.slice(at, end);
}

function harness({ mode = null, items, wall = null, group = null, vega = false, native = false } = {}) {
  const calls = { commits: 0, images: [], appended: [], released: 0 };
  const el = () => {
    const v = { style: {}, src: '', loads: 0, load() { v.loads++; }, pause() {}, removeAttribute(k) { if (k === 'src') { v.src = ''; calls.released++; } }, remove() { v.removed = true; } };
    return v;
  };
  const env = {
    playlist: items,
    currentIndex: 0,
    commitNextIndex: () => { calls.commits++; return 1; },
    imgPreloadCache: {},
    imgSrcFor: (it) => 'img:' + it.id,
    proxySrcFor: () => null,
    loadImageCors: (src) => { calls.images.push(src); },
    cacheImg: () => {},
    wallConfig: wall,
    groupSync: group,
    onVega: () => vega,
    window: native ? { __STNative: { ready: true } } : {},
    BS: null,
    mediaUrl: (it) => 'vid:' + it.id,
    resolveVideoSrc: (it) => Promise.resolve({ url: 'vid:' + it.id, blob: false }),
    newVideoElement: el,
    revokeBlobOnEmptied: () => {},
    URL: { revokeObjectURL() {} },
    document: { body: { appendChild: (v) => calls.appended.push(v) } },
  };
  const names = Object.keys(env);
  const body = `let preloadMode = ${JSON.stringify(mode)}; let videoWarm = null;` +
    ['preloadStage', 'preloadEffective', 'videoWarmBlocked', 'preloadNextImage', 'warmNextVideo', 'releaseVideoWarm', 'takeVideoWarm'].map(extract).join(';') +
    '; return { preloadStage, preloadEffective, preloadNextImage, takeVideoWarm, releaseVideoWarm, warm: () => videoWarm };';
  const api = new Function(...names, body)(...names.map((k) => env[k]));
  return { api, calls };
}

const IMG = { id: 'a', mime_type: 'image/png' };
const NEXT_IMG = { id: 'b', mime_type: 'image/jpeg' };
const NEXT_VID = { id: 'v', mime_type: 'video/mp4' };
const tick = () => new Promise((r) => setImmediate(r));

test('Standard (no preload_mode in the payload) is this player\'s old behaviour: images ahead, no video', async () => {
  const { api, calls } = harness({ mode: null, items: [IMG, NEXT_IMG] });
  assert.equal(api.preloadStage(), 'images');
  api.preloadNextImage();
  assert.deepEqual(calls.images, ['img:b']);
  const v = harness({ mode: null, items: [IMG, NEXT_VID] });
  v.api.preloadNextImage(); await tick();
  assert.equal(v.calls.appended.length, 0, 'no hidden <video> on Standard');
});

test('\'images\' decodes the next image and leaves the next video alone', async () => {
  const { api, calls } = harness({ mode: 'images', items: [IMG, NEXT_IMG] });
  api.preloadNextImage();
  assert.deepEqual(calls.images, ['img:b']);
  const v = harness({ mode: 'images', items: [IMG, NEXT_VID] });
  v.api.preloadNextImage(); await tick();
  assert.equal(v.calls.appended.length, 0);
});

test('\'off\' prepares nothing and does not commit the next draw', async () => {
  for (const items of [[IMG, NEXT_IMG], [IMG, NEXT_VID]]) {
    const { api, calls } = harness({ mode: 'off', items });
    api.preloadNextImage(); await tick();
    assert.equal(calls.commits, 0);
    assert.deepEqual(calls.images, []);
    assert.equal(calls.appended.length, 0);
  }
});

test('\'all\' warms the next clip in a hidden element, and the boundary takes exactly that one', async () => {
  const { api, calls } = harness({ mode: 'all', items: [IMG, NEXT_VID] });
  api.preloadNextImage(); await tick();
  assert.equal(calls.appended.length, 1);
  const v = calls.appended[0];
  assert.equal(v.src, 'vid:v');
  assert.equal(v.muted, true);
  assert.equal(v.preload, 'auto');
  assert.match(v.style.cssText, /opacity:0/);
  api.preloadNextImage(); await tick();
  assert.equal(calls.appended.length, 1, 'the same next clip is not warmed twice');
  // #1240: setting src starts the load. A second load() fires 'emptied', which revoked the blob:
  // URL of a cached clip (revokeBlobOnEmptied) before the element read it: every warmed clip failed.
  assert.equal(v.loads, 0, 'no load() after the src: it would revoke the blob the clip reads');
  const taken = api.takeVideoWarm('vid:v');
  assert.equal(taken.el, v);
  // #1240: a media element taken out of its document is paused by the browser, so the warm-play
  // never ran. It stays hidden in the page until the boundary mounts (moves) or abandons it.
  assert.notEqual(v.removed, true, 'still in the page: removing it would pause it');
  assert.equal(api.warm(), null);
  assert.equal(calls.released, 0, 'its src is kept: no reload at the boundary');
});

test('\'all\': a different clip at the boundary drops the warmed one and frees its src', async () => {
  const { api, calls } = harness({ mode: 'all', items: [IMG, NEXT_VID] });
  api.preloadNextImage(); await tick();
  assert.equal(api.takeVideoWarm('vid:other'), null);
  assert.equal(calls.released, 1);
  assert.equal(calls.appended[0].removed, true);
});

test('\'all\' does not warm on a wall, in group sync, on Vega, or where video plays natively', async () => {
  for (const opts of [{ wall: { is_leader: true } }, { group: { id: 'g' } }, { vega: true }, { native: true }]) {
    const { api, calls } = harness({ mode: 'all', items: [IMG, NEXT_VID], ...opts });
    api.preloadNextImage(); await tick();
    assert.equal(calls.appended.length, 0, JSON.stringify(opts));
  }
  for (const mime of ['video/youtube', 'video/hls']) {
    const { api, calls } = harness({ mode: 'all', items: [IMG, { id: 'y', mime_type: mime }] });
    api.preloadNextImage(); await tick();
    assert.equal(calls.appended.length, 0, mime);
  }
});

test('the payload: absent or unknown is Standard, never "off"; leaving \'all\' drops a warmed clip', () => {
  assert.match(PLAYER, /preloadMode = \(data\.preload_mode === 'off' \|\| data\.preload_mode === 'images' \|\| data\.preload_mode === 'all'\) \? data\.preload_mode : null;\r?\n\s*if \(preloadStage\(\) !== 'all' && !videoLookaheadAllowed\(\)\) releaseVideoWarm\(\);[^\n]*/);
  assert.match(PLAYER, /imgPreloadCache = \{\};[^\n]*\n\s*releaseVideoWarm\(\);/, 'a playlist change drops it too');
});

test('renderVideoBuffered mounts the warmed element without resetting its src, and skips one that failed while warming', () => {
  const r = extract('renderVideoBuffered');
  assert.match(r, /const warmed = takeVideoWarm\(src\);\s*const video = warmed \? warmed\.el : newVideoElement\(\);/);
  assert.match(r, /if \(warmed\) \{[\s\S]*?if \(video\.error\) \{ done = true; mediaFailureSkip\(video, 'video\(buffered\)', src\); abandon\(\); return; \}[\s\S]*?if \(video\.readyState >= 2\) video\.play\(\)\.then\(armFrame\)\.catch\(armFrame\);\s*\} else if \(blobVideoEligible\(item\)\)/);
  assert.match(r, /if \(preloadStage\(\) === 'all'\) preloadNextImage\(\);/, '\'all\' also looks ahead from a video');
});

test('the generated legacy player carries the same logic', () => {
  for (const name of ['preloadStage', 'warmNextVideo', 'releaseVideoWarm', 'takeVideoWarm']) {
    assert.ok(LEGACY.includes(`function ${name}(`), `legacy.html: ${name}`);
  }
});

test('it reports what it does: "all" reads as "images" wherever it never warms a second clip', () => {
  assert.equal(harness({ mode: null, items: [IMG] }).api.preloadEffective(), 'images', 'Standard is images ahead');
  for (const m of ['off', 'images', 'all']) assert.equal(harness({ mode: m, items: [IMG] }).api.preloadEffective(), m);
  for (const env of [{ wall: {} }, { group: {} }, { vega: true }, { native: true }]) {
    assert.equal(harness({ mode: 'all', items: [IMG], ...env }).api.preloadEffective(), 'images', JSON.stringify(env));
    assert.equal(harness({ mode: 'off', items: [IMG], ...env }).api.preloadEffective(), 'off');
  }
});

test('device_info carries it, and a change is re-sent once the payload is applied', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'player', 'index.html'), 'utf8');
  const info = src.slice(src.indexOf('function buildDeviceInfo()'), src.indexOf('function buildDeviceInfo()') + 1500);
  assert.match(info, /try \{ info\.preload_effective = preloadEffective\(\); reportedPreload = info\.preload_effective; \} catch \(e\) \{\}/,
    'carried, and never a reason for device_info to throw');
  assert.match(src, /if \(preloadStage\(\) !== 'all' && !videoLookaheadAllowed\(\)\) releaseVideoWarm\(\);[^\n]*\s*setTimeout\(maybeReportPreload, 0\);/);
  assert.ok(src.indexOf('let reportedPreload') < src.indexOf('function buildDeviceInfo()'), 'declared before its first use (boot TDZ)');
});

/*
 * #1240: on Standard, a change that wipes into a clip used to load that clip only at the change, so
 * the outgoing clip's last frame stood still for the load before the wipe. The next clip now loads
 * near the end of the current one, for that change only, where the browser says it has the memory.
 */
function lookahead({ mode = null, memory = 8, next = { id: 'v', mime_type: 'video/mp4', transition: { effects: [{ shader: 'Crossfade' }] } }, wall = null } = {}) {
  const h = { appended: [], listeners: {} };
  const video = {
    loop: false, duration: 10, currentTime: 0,
    addEventListener(t, f) { (h.listeners[t] = h.listeners[t] || []).push(f); },
    removeEventListener(t, f) { h.listeners[t] = (h.listeners[t] || []).filter((x) => x !== f); },
  };
  const env = {
    playlist: [{ id: 'a', mime_type: 'video/mp4' }, next],
    currentIndex: 0,
    commitNextIndex: () => 1,
    wallConfig: wall, groupSync: null, onVega: () => false, window: {}, BS: null,
    navigator: memory === 'absent' ? {} : { deviceMemory: memory },
    transitionRuntimeReady: () => true,
    warmNextVideo: (it) => h.appended.push(it.id),
  };
  const names = Object.keys(env);
  const body = `let preloadMode = ${JSON.stringify(mode)}; let currentVideoEl = arguments[arguments.length - 1];` +
    ['videoWarmBlocked', 'nearEndWarmS', 'videoLookaheadAllowed', 'itemWantsWipe', 'isPlainVideoItem', 'onNearVideoEnd', 'armNearEndVideoWarm'].map(extract).join(';') +
    '; return { videoLookaheadAllowed, armNearEndVideoWarm };';
  const api = new Function(...names, 'cur', body)(...names.map((k) => env[k]), video);
  const play = (t) => { video.currentTime = t; (h.listeners.timeupdate || []).slice().forEach((f) => f()); };
  return { api, h, video, play };
}

test('#1240 Standard: the clip a wipe goes into loads in the last seconds of the one before, once', () => {
  const { api, h, video, play } = lookahead();
  api.armNearEndVideoWarm(video);
  play(2); play(6.9);
  assert.deepEqual(h.appended, [], 'not early: one decoder until the last seconds');
  play(7.1); play(8); play(9.5);
  assert.deepEqual(h.appended, ['v'], 'warmed once, near the end');
});

test('#1240 Standard: not without a transition, not into an image, not on a small or silent device, not on a wall', () => {
  const cases = [
    { next: { id: 'v', mime_type: 'video/mp4' } },
    { next: { id: 'i', mime_type: 'image/png', transition: { effects: [{}] } } },
    { next: { id: 'h', mime_type: 'video/hls', transition: { effects: [{}] } } },
    { memory: 2 },
    { memory: 'absent' },
    { mode: 'images' },
    { mode: 'off' },
    { wall: { is_leader: true } },
  ];
  for (const c of cases) {
    const { api, h, video, play } = lookahead(c);
    api.armNearEndVideoWarm(video);
    play(9);
    assert.deepEqual(h.appended, [], JSON.stringify(c));
  }
  const all = lookahead({ mode: 'all', memory: 1 });
  assert.equal(all.api.videoLookaheadAllowed(), true, '"Images and videos" was chosen: memory is not asked');
});
