'use strict';

/*
 * tizen-portrait-mute: a portrait (or flipped) Tizen screen plays video through AVPlay, which has no
 * mute of its own, and renderVideoAv never applied the item's mute (#129): a muted item played with
 * sound. The only mute that reaches the AVPlay plane is the TV's own (tizen.tvaudiocontrol), so the
 * player turns it on while a muted AVPlay clip plays and puts it back on every way out (next item,
 * stop/reset, error, app hidden, exit), never undoes a mute the viewer set, and undoes a mute a
 * crashed run left behind. Loads the REAL player.js in a vm with a fake avplay and tvaudiocontrol.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', '..', 'tizen', 'js');

function makeEl(tag) {
  const el = {
    tag, style: {}, className: '', attrs: {}, children: [], _html: '', _src: '', paused: true,
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); },
    querySelector(sel) { const tags = sel.split(',').map((s) => s.trim()); return this.children.find((c) => tags.includes(c.tag)) || null; },
    querySelectorAll(sel) { const tags = sel.split(',').map((s) => s.trim()); return this.children.filter((c) => tags.includes(c.tag)); },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    load() {}, pause() { this.paused = true; },
    play() { this.paused = false; return Promise.resolve(); },
  };
  Object.defineProperty(el, 'innerHTML', { get() { return this._html; }, set(v) { this._html = v; if (v === '') this.children = []; } });
  Object.defineProperty(el, 'src', { get() { return this._src; }, set(v) { this._src = v; } });
  return el;
}

// AVPlay: records calls and the listener; prepare succeeds unless told otherwise. `mutedAtPlay`
// is the TV's mute at the moment play() ran, which is what a viewer hears.
function fakeAvplay(tv, { prepareFails = false } = {}) {
  const av = {
    calls: [], listener: null, mutedAtPlay: [],
    open(u) { this.calls.push(['open', u]); }, close() { this.calls.push(['close']); }, stop() { this.calls.push(['stop']); },
    play() { this.calls.push(['play']); this.mutedAtPlay.push(tv.muted); }, pause() {}, seekTo() {},
    suspend() { this.calls.push(['suspend']); }, restore() { this.calls.push(['restore']); },
    setDisplayRect() {}, setDisplayMethod() {}, setDisplayRotation() {},
    setListener(l) { this.listener = l; },
    prepareAsync(ok, err) { if (prepareFails) err(new Error('PLAYER_ERROR_NOT_SUPPORTED_FILE')); else ok(); },
  };
  return av;
}

function fakeTv(muted = false) {
  return {
    muted, sets: [],
    setMute(m) { this.sets.push(!!m); this.muted = !!m; },
    isMute() { return this.muted; },
    setVolume() {}, getVolume() { return 20; },
  };
}

function load({ tv = fakeTv(), prepareFails = false, store = {} } = {}) {
  const avObj = makeEl('object');
  const sandbox = {
    console, Date,
    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; },
    },
    navigator: { language: 'en' },
    innerWidth: 1920, innerHeight: 1080,
  };
  sandbox.document = { body: makeEl('body'), createElement: (tag) => makeEl(tag), getElementById: (id) => (id === 'avPlayer' ? avObj : null) };
  sandbox.window = sandbox;
  const av = fakeAvplay(tv, { prepareFails });
  sandbox.webapis = { avplay: av };
  sandbox.tizen = { tvaudiocontrol: tv };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(DIR, 'video-plan.js'), 'utf8'), sandbox, { filename: 'video-plan.js' });
  vm.runInContext(fs.readFileSync(path.join(DIR, 'player.js'), 'utf8'), sandbox, { filename: 'player.js' });
  const stage = makeEl('div');
  const player = new sandbox.PlaylistPlayer(stage, () => 'http://server');
  player.setOrientation('portrait');
  return { sandbox, player, stage, av, tv, store };
}

const WIDE = { content_id: 'c1', content_rev: 1, mime_type: 'video/mp4', width: 1920, height: 1080, duration_sec: 10 };
const MUTED = { ...WIDE, muted: 1 };

test('a muted item on the portrait AVPlay path plays with the TV muted, from before the first frame', () => {
  const { player, av, tv } = load();
  player.renderVideo(MUTED, true);
  assert.ok(av.calls.some((c) => c[0] === 'open'), 'it took the AVPlay path');
  assert.deepEqual(av.mutedAtPlay, [true], 'the TV was muted when play() ran');
  assert.equal(tv.muted, true);
});

test('an unmuted item does not touch the TV mute', () => {
  const { player, av, tv } = load();
  player.renderVideo(WIDE, true);
  assert.deepEqual(av.mutedAtPlay, [false]);
  assert.deepEqual(tv.sets, [], 'setMute never called');
});

test('a muted clip, then an unmuted one: the TV is unmuted for the second (next-item path)', () => {
  const { player, av, tv } = load();
  player.items = [MUTED, { ...WIDE, content_id: 'c2' }];
  player.index = 0;
  player.renderVideo(player.items[0], false);
  assert.equal(tv.muted, true);
  av.listener.onstreamcompleted();   // the clip ends: advance -> playCurrent -> clearStage -> avStop
  assert.equal(player.index, 1);
  assert.deepEqual(av.mutedAtPlay, [true, false], 'the second clip plays with sound');
  assert.equal(tv.muted, false);
});

test('a wall follower on the AVPlay path stays silent, as on every other path', () => {
  const { player, tv } = load();
  player.wallFollower = true;
  player.renderVideo(WIDE, true);
  assert.equal(tv.muted, true);
  player.stop();
  assert.equal(tv.muted, false);
});

test('every way out of the muted clip gives the mute back', async (t) => {
  const exits = {
    'stop (reset, suspended account, mode change)': (p) => p.stop(),
    'clearStage (an alert or any new item)': (p) => p.clearStage(),
    'avStop (screen off, screen share)': (p) => p.avStop(),
    'AVPlay error': (p, av) => av.listener.onerror(),
  };
  for (const [name, exit] of Object.entries(exits)) {
    await t.test(name, () => {
      const { player, av, tv, store } = load();
      player.renderVideo(MUTED, true);
      assert.equal(tv.muted, true);
      exit(player, av);
      assert.equal(tv.muted, false, 'unmuted');
      assert.equal(store.st_av_tv_muted, undefined, 'the crash note is cleared');
    });
  }
});

test('a clip AVPlay refuses to prepare gives the mute back', () => {
  const { player, tv } = load({ prepareFails: true });
  player.renderVideo(MUTED, true);
  assert.equal(tv.muted, false);
  assert.ok(tv.sets.length === 0 || tv.sets[tv.sets.length - 1] === false);
});

test('a TV the viewer had muted stays muted, through the clip and after it', () => {
  const tv = fakeTv(true);
  const { player } = load({ tv });
  player.renderVideo(MUTED, true);
  assert.equal(tv.muted, true);
  player.stop();
  assert.equal(tv.muted, true, 'never unmuted by the player');
  assert.deepEqual(tv.sets, [], 'setMute never called: the mute was never ours');
  player.renderVideo(WIDE, true);
  player.stop();
  assert.equal(tv.muted, true, 'an unmuted clip does not undo the viewer\'s mute either');
});

test('hiding the app (another app, another input) gives the mute back; showing it mutes again', () => {
  const { player, tv } = load();
  player.renderVideo(MUTED, true);
  player.suspend();
  assert.equal(tv.muted, false, 'the TV is not left muted for whatever the viewer switched to');
  player.resume(() => {});
  assert.equal(tv.muted, true, 'the muted clip is muted again');
  player.stop();
  assert.equal(tv.muted, false);
});

test('a run that died with the mute on (crash, power cut) is undone on the next start', () => {
  const tv = fakeTv(true);
  const store = { st_av_tv_muted: '1' };
  load({ tv, store });
  assert.equal(tv.muted, false, 'the leftover mute is ours: undone');
  assert.equal(store.st_av_tv_muted, undefined);
  const tv2 = fakeTv(true);
  load({ tv: tv2, store: {} });
  assert.equal(tv2.muted, true, 'without the note a muted TV is the viewer\'s: left alone');
});

test('the live mute toggle reaches a portrait AVPlay clip, and app exit / unload give the mute back', () => {
  const app = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
  assert.match(app, /else if \(player\.avActive && !player\.isWallFollower\(\)\) player\._setAvMute\(!!data\.muted\)/);
  assert.match(app, /function exitApp[\s\S]{0,400}player\.avStop\(\)[\s\S]{0,200}getCurrentApplication\(\)\.exit\(\)/);
  assert.match(app, /addEventListener\('pagehide'[\s\S]{0,200}player\._restoreAvMute\(\)/);
  const { player, tv } = load();
  player.renderVideo(WIDE, true);
  player._setAvMute(true);
  assert.equal(tv.muted, true);
  player._setAvMute(false);
  assert.equal(tv.muted, false);
});

test('config.xml keeps the tv.audio privilege that tvaudiocontrol.setMute needs', () => {
  const xml = fs.readFileSync(path.join(DIR, '..', 'config.xml'), 'utf8');
  assert.match(xml, /<tizen:privilege name="http:\/\/tizen\.org\/privilege\/tv\.audio"\/>/);
});
