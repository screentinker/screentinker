'use strict';

/*
 * An over-limit web player showed "Nothing scheduled right now" instead of "Device Limit Reached".
 * Found filming the troubleshooting guide: the café moved to Free (2 screens) with 3 screens, all
 * three reloaded, and the third went dark with the wrong message.
 *
 * The server's suspended payload was right. The player put the card up, but a reload had already
 * started the cached playlist, and the suspended branch only emptied `playlist`: the item's advance
 * timer stayed armed, fired a few seconds later, found nothing to play and ran showNothingScheduled(),
 * which replaced the card (and then re-armed itself every 30 s).
 *
 * The real handlePlaylistUpdate, showNothingScheduled and showStatus run here against a fake DOM and
 * a fake clock; only the media teardown is a stand-in.
 *
 * Later (Android logged 48k plays in a week on suspended screens): the card must also SURVIVE
 * everything that can start playback (advance, campaign, trigger, PiP, kiosk resume), log no plays,
 * come back on a reboot (persisted flag, cached playlist kept but not played), and go away only when
 * a non-suspended payload arrives. message/detail are server strings, rendered as text only.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLAYER = fs.readFileSync(path.join(__dirname, '..', 'player', 'index.html'), 'utf8');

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

// A tiny fake element: enough of the DOM for the card (built with createElement + textContent).
function el() {
  return {
    style: {}, textContent: '', children: [], _html: '',
    set innerHTML(v) { this._html = v; this.children = []; }, get innerHTML() { return this._html; },
    appendChild(c) { this.children.push(c); return c; },
  };
}
function allText(n) { return (n.textContent || '') + n._html + n.children.map(allText).join(' '); }

function harness({ storage = {} } = {}) {
  // A fake clock: timers run only when the test says so.
  const timers = new Map(); let nextId = 1;
  const setT = (fn) => { const id = nextId++; timers.set(id, fn); return id; };
  const clearT = (id) => { timers.delete(id); };
  const runAll = () => { for (let n = 0; n < 10 && timers.size; n++) { const fns = [...timers.values()]; timers.clear(); fns.forEach((f) => f()); } };

  const overlay = el(); overlay.style.display = 'none';
  const container = el(); container.style.display = 'block';
  const statusText = () => overlay.children.find((c) => c.id === 'statusText') || null;
  const document = {
    getElementById: (id) => { if (id === 'pipContainer') pipLookups++; return id === 'playerContainer' ? container : id === 'statusOverlay' ? overlay : id === 'statusText' ? statusText() : null; },
    createElement: () => el(),
  };
  let pipLookups = 0;
  const localStorage = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; },
  };
  const src = ['handlePlaylistUpdate', 'showNothingScheduled', 'showStatus', 'hideStatus', 'showSuspendedCard',
    'clearLookahead', 'saveSuspension', 'loadSuspension', 'startPlaybackAt', 'playCurrentItem', 'nextItem',
    'renderContent', 'startCampaign', 'triggerFire', 'pipShow'].map(extract).join('\n');
  const api = new Function('document', 'setTimeout', 'clearTimeout', 'localStorage', '_t', `
    const SUSPENDED_KEY = 'rd_suspended';
    let accountSuspension = null;
    let playlist = [{ content_id: 'menu', filepath: 'menu.png', mime_type: 'image/png' }];
    let currentIndex = 0, isPlaying = true, advanceTimer = null, scheduleRetryTimer = null;
    let lookaheadFrom = null, lookaheadIdx = -1, deferredRotation = false, deferredRotationDeadline = null;
    let campaign = null, campaignStopped = 0, slideStops = 0, triggerStops = 0, pipClears = 0, plays = 0;
    let triggerHeld = [{ trigger: { id: 't' } }], offlinePlayOpen = { content_id: 'menu' };
    function stopCampaign() { campaignStopped++; campaign = null; }
    function stopSlideVo() { slideStops++; } function stopSlideBed() { slideStops++; }
    function triggerStop() { triggerStops++; } function pipClear() { pipClears++; }
    function renderDefaultContent() { return false; }
    function nextActiveIndex() { return playlist.length ? 0 : -1; }
    function commitNextIndex(from) { return nextActiveIndex(from); }
    function scheduleAllows() { return true; }
    // Stand-in for the real teardown: the part that matters here is that it cancels the item's advance.
    function teardownCurrentMedia() { if (advanceTimer) { clearTimeout(advanceTimer); advanceTimer = null; } }
    ${src}
    // Every playback entry point's next step after the suspension guard is the campaign check (or,
    // for triggers and PiP, the pipContainer lookup): reaching it means the guard let playback through.
    function campaignActive() { plays++; return true; }
    let cacheWrites = 0;
    function savePlaylistCache() { cacheWrites++; } function requestOfflineCache() { cacheWrites++; }
    function saveLayoutCache() { cacheWrites++; } function saveCampaignCache() { cacheWrites++; }
    // The cached item is on screen with its advance armed, as after a reload.
    advanceTimer = setTimeout(nextItem, 10000);
    return {
      handlePlaylistUpdate, showStatus, hideStatus, startPlaybackAt, playCurrentItem, nextItem, renderContent, startCampaign, triggerFire, pipShow,
      loadSuspension,
      armIdleRecheck() { scheduleRetryTimer = setTimeout(() => showNothingScheduled(), 30000); },
      startCampaignState() { campaign = { steps: [1] }; },
      setPlaylist(p) { playlist = p; },
      state: () => ({ isPlaying, playlist, campaignStopped, slideStops, triggerStops, pipClears, triggerHeld, offlinePlayOpen, accountSuspension, plays, cacheWrites }),
    };`)(document, setT, clearT, localStorage, (k) => (k === 'nothing_scheduled' ? 'Nothing scheduled right now' : k));
  return { api, overlay, container, runAll, timers, storage, card: () => allText(overlay), statusText, pipLookups: () => pipLookups };
}

const LIMIT = { assignments: [], suspended: true, reason: 'device_limit', message: 'Device Limit Reached', detail: 'Upgrade your plan to activate this display.' };

test('the limit card stays up after the interrupted item\'s advance timer would have fired', () => {
  const h = harness();
  h.api.handlePlaylistUpdate(LIMIT);
  assert.match(h.card(), /Device Limit Reached/);
  assert.match(h.card(), /Upgrade your plan to activate this display\./);
  assert.equal(h.container.style.display, 'none');
  h.runAll();
  assert.match(h.card(), /Device Limit Reached/, 'nothing painted "Nothing scheduled right now" over the card');
  assert.doesNotMatch(h.card(), /Nothing scheduled/);
  assert.equal(h.statusText(), null, 'showStatus never replaced the card');
  assert.equal(h.timers.size, 0, 'and nothing is left re-arming itself');
  assert.equal(h.api.state().isPlaying, false);
});

test('...also when the screen was on the 30 s idle re-check, or playing a campaign', () => {
  const h = harness();
  h.api.armIdleRecheck();
  h.api.startCampaignState();
  h.api.handlePlaylistUpdate({ ...LIMIT, reason: 'trial_expired', message: 'Trial Expired' });
  h.runAll();
  assert.match(h.card(), /Trial Expired/);
  assert.equal(h.api.state().campaignStopped, 1, 'the campaign engine let go of the stage');
  assert.equal(h.api.state().slideStops, 2, 'slide voiceover and music bed stopped');
  assert.equal(h.api.state().triggerStops, 1, 'a triggered overlay is stopped');
  assert.deepEqual(h.api.state().triggerHeld, [], 'and nothing held comes back later');
  assert.equal(h.api.state().pipClears, 1, 'a pushed PiP is cleared');
  assert.equal(h.api.state().offlinePlayOpen, null, 'an open offline play is dropped, not queued as proof-of-play');
});

test('message and detail are rendered as text, never parsed as HTML', () => {
  const h = harness();
  h.api.handlePlaylistUpdate({ ...LIMIT, message: '<img src=x onerror=alert(1)>', detail: '<b>x</b>' });
  assert.equal(h.overlay.innerHTML, '', 'the card is built from elements, no markup string');
  assert.match(h.card(), /<img src=x onerror=alert\(1\)>/, 'the string is shown literally');
});

test('nothing starts playback (or logs a play) under the card until a normal payload', () => {
  const h = harness();
  h.api.handlePlaylistUpdate(LIMIT);
  h.api.setPlaylist([{ content_id: 'menu' }]);   // e.g. a wall:sync / group tick / kiosk resume reaching in
  h.api.startPlaybackAt(0);
  h.api.playCurrentItem();
  h.api.nextItem();
  h.api.renderContent({ content_id: 'menu' });
  h.api.startCampaign({ steps: [1] });
  assert.equal(h.api.triggerFire({ id: 't' }, 'udp'), false, 'a trigger does not fire');
  h.api.pipShow({ pip_id: 'p', uri: 'x' });
  h.api.hideStatus();
  h.api.showStatus('Connecting...');
  h.runAll();
  assert.equal(h.api.state().plays, 0, 'no item rendered, no play_start');
  assert.equal(h.pipLookups(), 0, 'no trigger or PiP reached the overlay layer');
  assert.equal(h.api.state().campaignStopped, 0, 'startCampaign did not even begin');
  assert.equal(h.api.state().isPlaying, false);
  assert.equal(h.overlay.style.display, 'flex', 'hideStatus left the card up');
  assert.match(h.card(), /Device Limit Reached/, '"Connecting" did not replace the card');
});

test('the suspension is persisted, and a normal payload clears it and lets playback run', () => {
  const storage = {};
  const h = harness({ storage });
  h.api.handlePlaylistUpdate(LIMIT);
  assert.equal(JSON.parse(storage.rd_suspended).reason, 'device_limit', 'persisted for a reboot');
  // The normal path past the lift is the whole renderer; stop right after the lift with a sentinel.
  const resumed = { suspended: false, get assignments() { throw new Error('past-lift'); } };
  assert.throws(() => h.api.handlePlaylistUpdate(resumed), /past-lift/);
  assert.equal(h.api.state().accountSuspension, null);
  assert.equal(storage.rd_suspended, undefined, 'the flag is cleared on disk');
  assert.notEqual(h.container.style.display, 'none', 'the stage is visible again');
  h.api.hideStatus();
  assert.equal(h.overlay.style.display, 'none', 'and the card can come down');
});

test('a reboot while suspended comes back on the card, not the cached playlist (which is kept)', () => {
  // The real cold-start block, from the cached-playlist read to the tap overlay.
  const from = PLAYER.indexOf('const cachedPlaylist = loadPlaylistCache();');
  const to = PLAYER.indexOf('// Always show the tap overlay on cold load.');
  assert.ok(from > 0 && to > from, 'cold-start block found');
  const block = PLAYER.slice(from, to);
  const run = (storage) => {
    const calls = [];
    const statusOverlay = el();
    const document = { getElementById: (id) => (id === 'statusOverlay' ? statusOverlay : el()), createElement: () => el() };
    const localStorage = { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); }, removeItem: (k) => { delete storage[k]; } };
    new Function('document', 'localStorage', 'calls', `
      const SUSPENDED_KEY = 'rd_suspended', LAYOUT_CACHE_KEY = 'layout', LINK_SUFFIX = '';
      let accountSuspension = null, playlist = [], layout = null, isPlaying = false;
      const console = { log() {}, warn() {}, error() {} };
      ${['saveSuspension', 'loadSuspension', 'showSuspendedCard'].map(extract).join('\n')}
      function loadPlaylistCache() { return JSON.parse(localStorage.getItem('rd_playlist_cache') || '[]'); }
      function loadLayoutCache() { return null; }
      function savePlaylistCache(v) { calls.push('savePlaylistCache:' + JSON.stringify(v)); }
      function indexSlideMedia() {} function campaignSupported() { return true; }
      function loadCampaignCache() { return { steps: [1] }; }
      function startCampaign() { calls.push('startCampaign'); } function stopCampaign() {}
      function applyWallMode() { calls.push('applyWallMode'); } function applyGroupSync() { calls.push('applyGroupSync'); }
      function startPlaybackAt() { calls.push('startPlaybackAt'); }
      ${block}
    `)(document, localStorage, calls);
    return { calls, card: allText(statusOverlay) };
  };
  const cache = JSON.stringify([{ content_id: 'menu' }]);
  const normal = run({ rd_playlist_cache: cache, layout: 'null' });
  assert.ok(normal.calls.includes('startPlaybackAt'), 'control: an unsuspended reboot plays the cache');
  const storage = { rd_playlist_cache: cache, layout: 'null', rd_suspended: JSON.stringify({ reason: 'trial_expired', message: 'Trial Expired', detail: 'Upgrade.' }) };
  const susp = run(storage);
  assert.deepEqual(susp.calls, [], 'no cached playlist, campaign, wall or group playback');
  assert.match(susp.card, /Trial Expired/);
  assert.equal(storage.rd_playlist_cache, cache, 'the cached playlist is kept for an instant resume');
});

test('a suspended payload that carries the server\'s paused item: assignments ignored, no cache write', () => {
  // player.suspend_hold players get { suspended: true, assignments: [the paused widget] }. The item
  // is for players that do NOT honour the flag; here it must neither render nor touch the caches
  // (overwriting the offline playlist with it would make an upgrade resume to the paused page).
  const h = harness();
  const paused = { widget_id: 'st-paused-card', widget_type: 'paused', duration_sec: 3600 };
  h.api.handlePlaylistUpdate({ ...LIMIT, assignments: [paused] });
  h.runAll();
  assert.deepEqual(h.api.state().playlist, [], 'the paused item is not adopted');
  assert.equal(h.api.state().plays, 0, 'nor rendered beside the card');
  assert.equal(h.api.state().cacheWrites, 0, 'no playlist/layout/campaign/offline cache write or prune');
  assert.match(h.card(), /Device Limit Reached/);
});

test('the web player declares player.suspend_hold', () => {
  assert.match(extract('declaredCapabilities'), /'player\.suspend_hold'/);
});
