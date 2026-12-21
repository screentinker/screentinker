'use strict';

/*
 * QA pass 7 devices agent on Tizen, the REAL tizen/js/app.js booted in a vm with the real offline
 * play queue (js/offline-play-queue.js); the renderers are recording fakes. Harness of
 * tizen-campaign.test.js ("app.js wiring").
 *
 *  - devices-p7-4: a play that started offline and ends after the socket is back is queued WHOLE
 *    and flushed. It used to send a bare play_end that closed nothing (the server never saw the
 *    start), so the item on screen at every reconnect had no row.
 *  - devices-p7-5: Reset and Change server drop the old pairing's offline backlog, so it is never
 *    replayed under another device identity.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const TIZEN = path.join(__dirname, '..', '..', 'tizen', 'js');
const read = (f) => fs.readFileSync(path.join(TIZEN, f), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
// The stored backlog is the queue's compact v2 format (#1252): count it through the queue itself.
const storedPlays = (text) => { const Q = require('../lib/offline-play-queue'); const q = new Q(); q.restore(text || ''); return q.entries; };

function rec(name, log, over) {
  const props = {};
  return new Proxy({}, {
    get(_, k) {
      if (over && k in over) return over[k];
      if (k in props) return props[k];
      if (typeof k === 'symbol' || k === 'then') return undefined;
      return (...a) => { log.push([name, k, a]); };
    },
    set(_, k, v) { props[k] = v; return true; },
  });
}
function appEl(id) {
  const cls = new Set(['hidden']);
  return {
    id, style: {}, value: '', textContent: '', className: '', innerHTML: '', children: [],
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
    _h: {}, addEventListener(t, f) { (this._h[t] = this._h[t] || []).push(f); }, removeEventListener() {},
    click() { (this._h.click || []).forEach((f) => f({})); }, focus() {}, appendChild(c) { this.children.push(c); return c; },
    setAttribute() {}, getAttribute() { return null; }, querySelectorAll() { return []; },
  };
}
function bootApp(storage) {
  const store = new Map(Object.entries(storage || {}));
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const log = [];
  const timeouts = [];
  const sockets = [];
  const files = {};
  const els = {};
  const document = {
    getElementById: (id) => (id === 'screenOffOverlay' || id === 'infoOverlay' ? null : (els[id] = els[id] || appEl(id))),
    createElement: (t) => appEl(t), addEventListener() {}, querySelectorAll: () => [],
    body: appEl('body'), visibilityState: 'visible', hidden: false,
  };
  const players = [];
  function PlaylistPlayer() { const p = rec('player', log, { park: () => false }); players.push(p); return p; }
  function ZoneRenderer() { return rec('zones', log, { active: () => false }); }
  function WallZoneRenderer() { return rec('wallzones', log); }
  WallZoneRenderer.wanted = () => false;
  function WallController() { return rec('wall', log, { active: () => false }); }
  function GroupSyncController() { return rec('group', log); }
  function PipOverlay() { return rec('pip', log); }
  function io() {
    const handlers = {};
    const s = { connected: false, handlers, emitted: [], on(e, f) { handlers[e] = f; }, onAny() {}, io: { on() {} }, emit(e, d) { s.emitted.push([e, d]); }, disconnect() { s.connected = false; } };
    sockets.push(s);
    return s;
  }
  const sandbox = {
    console: { log() {}, warn() {}, error() {} }, Date, JSON, Math, Promise, Object, Array, String, Number, Error, Uint8Array, Intl,
    setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
    clearTimeout: (t) => { if (timeouts[t - 1]) timeouts[t - 1].fn = null; },
    setInterval: () => 0, clearInterval() {},
    localStorage, document, navigator: { onLine: true, language: 'en' }, location: { reload() {} },
    PlaylistPlayer, ZoneRenderer, WallZoneRenderer, WallController, GroupSyncController, PipOverlay, io,
    XMLHttpRequest: function () {},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = () => {};
  vm.createContext(sandbox);
  for (const f of ['schedule-eval.js', 'video-plan.js', 'media-cache.js', 'offline-plan.js', 'offline-plan-tizen.js', 'offline-play-queue.js', 'campaign.js', 'capabilities.js', 'app.js']) {
    if (f === 'app.js') {
      sandbox.MediaCache.create = () => new sandbox.MediaCache({
        available: () => true,
        loadIndex: () => { try { return JSON.parse(localStorage.getItem('st_media_index') || '{}'); } catch (e) { return {}; } },
        saveIndex: (i) => localStorage.setItem('st_media_index', JSON.stringify(i)),
        httpRange: () => ({ status: 200, total: 3, body: [1, 2, 3], validator: '"e"' }),
        appendPart: (id, body) => { files[id] = body.length; return body.length; },
        promotePart: (id) => ({ path: id, uri: 'file://' + id }),
        remove: (id) => { delete files[id]; },
      });
    }
    vm.runInContext(read(f), sandbox, { filename: f });
  }
  const h = {
    log, files, store, timeouts,
    els, sandbox,
    get player() { return players[0]; },
    get socket() { return sockets[sockets.length - 1]; },
    connect(payload) {
      const s = h.socket;
      s.connected = true;
      s.handlers.connect();
      s.handlers['device:registered']({ device_id: 'dev1', device_token: 'tok1', status: 'online' });
      if (payload) s.handlers['device:playlist-update'](payload);
    },
    live(payload) { h.socket.handlers['device:playlist-update'](payload); },
    calls(name, k) { return log.filter((e) => e[0] === name && e[1] === k).map((e) => e[2]); },
    declared() { const reg = h.socket.emitted.filter((e) => e[0] === 'device:register').pop(); return reg && reg[1].capabilities; },
    plays() { return h.socket.emitted.filter((e) => e[0] === 'device:play-event').map((e) => e[1]); },
    async sweep() {
      for (let round = 0; round < 3; round++) {
        for (const t of timeouts.filter((x) => x.fn && x.ms === 2000)) { const fn = t.fn; t.fn = null; fn(); }
        for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      }
    },
    fire(ms) { const due = timeouts.filter((t) => t.fn && t.ms === ms); assert.ok(due.length, `a ${ms} ms timer is pending`); for (const t of due) { const fn = t.fn; t.fn = null; fn(); } },
  };
  return h;
}
const PAIRED = { st_server_url: 'https://cms.example', st_device_id: 'dev1', st_device_token: 'tok1' };
const START = { device_id: 'dev1', event: 'play_start', content_id: 'c1', widget_id: null, content_name: 'imgB.png', duration_sec: 10 };
const END = { device_id: 'dev1', event: 'play_end', content_id: 'c1', widget_id: null, content_name: 'imgB.png', completed: true };
const emittedPlays = (h) => h.socket.emitted.filter((e) => e[0] === 'device:play-event').map((e) => plain(e[1]));

test('devices-p7-4: started offline, ended online: queued whole and flushed, no bare play_end', () => {
  const h = bootApp(PAIRED);
  assert.equal(typeof h.player.onPlayEvent, 'function', 'app.js installed the proof-of-play hook');
  h.player.onPlayEvent(Object.assign({}, START));   // the socket is not connected yet: an offline start
  h.connect();
  h.socket.emitted.length = 0;
  h.player.onPlayEvent(Object.assign({}, END));     // ends after the reconnect
  const sent = emittedPlays(h);
  assert.deepEqual(sent.map((p) => p.event), ['play_offline'], 'one backfill, no bare play_end: ' + JSON.stringify(sent));
  assert.equal(sent[0].plays.length, 1);
  const p = sent[0].plays[0];
  assert.equal(p.content_id, 'c1');
  assert.equal(p.content_name, 'imgB.png');
  assert.ok(p.started_at > 0 && p.ended_at >= p.started_at, 'its real start and end');
  assert.equal(p.completed, true);
});

test('devices-p7-4: a start online drops a stale offline start; an online play is sent live as before', () => {
  const h = bootApp(PAIRED);
  h.player.onPlayEvent(Object.assign({}, START, { content_id: 'old' }));   // offline
  h.connect();
  h.socket.emitted.length = 0;
  h.player.onPlayEvent(Object.assign({}, START));
  h.player.onPlayEvent(Object.assign({}, END));
  assert.deepEqual(emittedPlays(h).map((p) => [p.event, p.content_id]), [['play_start', 'c1'], ['play_end', 'c1']]);
});

test('devices-p7-4: an end that does not match the offline start, or a skipped bundle, is sent live', () => {
  const h = bootApp(PAIRED);
  h.player.onPlayEvent(Object.assign({}, START));
  h.connect();
  h.socket.emitted.length = 0;
  h.player.onPlayEvent(Object.assign({}, END, { completed: false, skipped: true }));
  assert.deepEqual(emittedPlays(h).map((p) => [p.event, p.skipped]), [['play_end', true]], 'a skip is never queued as a play');
});

function queueOfflinePlay(h) {
  h.player.onPlayEvent(Object.assign({}, START));
  h.player.onPlayEvent(Object.assign({}, END));
  assert.ok(h.store.get('st_offline_plays') && storedPlays(h.store.get('st_offline_plays')).length === 1, 'one offline play persisted');
}

test('devices-p7-5: Reset drops the offline backlog; the next registration replays nothing', () => {
  const h = bootApp(PAIRED);
  queueOfflinePlay(h);
  h.els.resetBtn.click();
  const left = h.store.get('st_offline_plays');
  assert.ok(!left || storedPlays(left).length === 0, 'the persisted backlog is gone');
  h.els.serverUrl.value = 'https://other.example';
  h.els.connectBtn.click();
  h.connect();
  assert.equal(emittedPlays(h).filter((p) => p.event === 'play_offline').length, 0, 'nothing replayed under the new identity');
});

test('devices-p7-5: Change server to another URL drops the backlog; the same server keeps it', () => {
  const keep = bootApp(PAIRED);
  queueOfflinePlay(keep);
  keep.els.serverUrl.value = 'https://cms.example';
  keep.els.connectBtn.click();
  keep.connect();
  assert.equal(emittedPlays(keep).filter((p) => p.event === 'play_offline').length, 1, 'same server, same pairing: replayed');

  const h = bootApp(PAIRED);
  queueOfflinePlay(h);
  h.els.serverUrl.value = 'https://other.example:4661';
  h.els.connectBtn.click();
  const left = h.store.get('st_offline_plays');
  assert.ok(!left || storedPlays(left).length === 0, 'the persisted backlog is gone');
  h.connect();
  assert.equal(emittedPlays(h).filter((p) => p.event === 'play_offline').length, 0, 'another server never gets the old plays');
});

test('devices-p7-5: losing the identity (unpaired) drops the backlog too', () => {
  const h = bootApp(PAIRED);
  h.connect();
  h.socket.connected = false;
  queueOfflinePlay(h);
  h.socket.handlers['device:unpaired']({ reason: 'not_found' });
  const left = h.store.get('st_offline_plays');
  assert.ok(!left || storedPlays(left).length === 0);
});
