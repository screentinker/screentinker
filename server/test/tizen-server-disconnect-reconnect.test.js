'use strict';

/*
 * The Tizen app reconnects after the SERVER closed its socket ('io server disconnect'). socket.io
 * does not do that on its own, and nothing else in app.js watched a closed socket (the watchdog
 * needs a connected one), so a TV that a replica asked to wait for its primary (device:throttled +
 * close, release review M-1) or any throttle stayed offline until it was relaunched. It now waits
 * the hold the server asked for (at least 3 s) and connects again. Harness of
 * qa7-devices-tizen-app.test.js (the real app.js in a vm).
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
    log, files, store, timeouts, sockets,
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

test('a server-closed socket after device:throttled reconnects after the asked hold, keeping the pairing', () => {
  const h = bootApp(PAIRED);
  h.connect();
  const before = h.sockets.length;
  h.socket.handlers['device:throttled']({ retry_after_ms: 30000, reason: 'primary_unreachable' });
  h.socket.connected = false;
  h.socket.handlers.disconnect('io server disconnect');
  const due = h.timeouts.filter((t) => t.fn && t.ms >= 29000 && t.ms <= 30000);
  assert.equal(due.length, 1, 'one reconnect timer, for the hold the server asked for: ' + JSON.stringify(h.timeouts.filter((t) => t.fn).map((t) => t.ms)));
  due[0].fn(); due[0].fn = null;
  assert.equal(h.sockets.length, before + 1, 'a fresh socket was opened');
  assert.equal(h.store.get('st_device_id'), 'dev1', 'the pairing is kept');
  assert.equal(h.store.get('st_device_token'), 'tok1');
});

test('a plain server close reconnects after 3 s; a transport drop is left to socket.io', () => {
  const h = bootApp(PAIRED);
  h.connect();
  h.socket.connected = false;
  h.socket.handlers.disconnect('io server disconnect');
  assert.equal(h.timeouts.filter((t) => t.fn && t.ms >= 2400 && t.ms <= 3600).length, 1, 'about 3 s (+-20% jitter)');
  const h2 = bootApp(PAIRED);
  h2.connect();
  const n = h2.timeouts.filter((t) => t.fn).length;
  h2.socket.connected = false;
  h2.socket.handlers.disconnect('transport close');
  assert.equal(h2.timeouts.filter((t) => t.fn).length, n, 'socket.io reconnects a dropped transport itself');
});

test('M-5: connected but not registered yet, a play is not sent live; it goes up whole once registered', () => {
  const h = bootApp(PAIRED);
  const s = h.socket;
  s.connected = true;
  s.handlers.connect();                                   // socket up, register not answered yet
  s.emitted.length = 0;
  h.player.onPlayEvent({ device_id: 'dev1', event: 'play_start', content_id: 'c1', widget_id: null, content_name: 'a.png', duration_sec: 10 });
  assert.deepEqual(s.emitted.filter((e) => e[0] === 'device:play-event'), [], 'nothing live before device:registered (it would be refused and lost)');
  s.handlers['device:registered']({ device_id: 'dev1', device_token: 'tok1', status: 'online' });
  h.player.onPlayEvent({ device_id: 'dev1', event: 'play_end', content_id: 'c1', widget_id: null, content_name: 'a.png', completed: true });
  const sent = s.emitted.filter((e) => e[0] === 'device:play-event').map((e) => e[1]);
  assert.deepEqual(sent.map((p) => p.event), ['play_offline'], 'queued whole and flushed, no bare play_end');
  assert.equal(sent[0].plays[0].content_id, 'c1');
});

/*
 * N-1 (verifier on 067cdcb6): after a DEFINITE refusal (a blocked device, a refused identity) the
 * server closes the socket, and the reconnect above made the TV knock every 3 s for ever. ed8bb4a0
 * stayed offline there; so does this. Any other server close backs off exponentially to 5 minutes.
 */
test('N-1: a definite refusal ("Device blocked") is not followed by an automatic reconnect', () => {
  const h = bootApp(PAIRED);
  h.connect();
  const before = h.sockets.length;
  h.socket.handlers['device:auth-error']({ error: 'Device blocked' });
  h.socket.connected = false;
  h.socket.handlers.disconnect('io server disconnect');
  for (let round = 0; round < 3; round++) for (const t of h.timeouts.filter((x) => x.fn)) { const fn = t.fn; t.fn = null; fn(); }
  assert.equal(h.sockets.length, before, 'no new socket: the refused TV stays off the server until someone acts');
});

test('N-1: repeated server closes back off 3 s, 6 s, 12 s ... to at most 5 minutes; a registration resets it', () => {
  const h = bootApp(PAIRED);
  h.connect();
  const delays = [];
  for (let i = 0; i < 9; i++) {
    h.socket.connected = false;
    h.socket.handlers.disconnect('io server disconnect');
    const t = h.timeouts.filter((x) => x.fn && x.ms >= 2000).pop();
    delays.push(t.ms);
    const fn = t.fn; t.fn = null; fn();               // reconnect: a fresh socket, never registered
    h.socket.connected = true; h.socket.handlers.connect();
  }
  const base = [3000, 6000, 12000, 24000, 48000, 96000, 192000, 300000, 300000];
  delays.forEach((d, i) => {
    assert.ok(d >= Math.min(300000, base[i] * 0.8) && d <= Math.min(300000, base[i] * 1.2), `close ${i + 1}: ${d} ms, want about ${base[i]}`);
  });
  h.socket.handlers['device:registered']({ device_id: 'dev1', device_token: 'tok1', status: 'online' });
  h.socket.connected = false;
  h.socket.handlers.disconnect('io server disconnect');
  const after = h.timeouts.filter((x) => x.fn && x.ms >= 2000).pop();
  assert.ok(after.ms >= 2400 && after.ms <= 3600, 'back to about 3 s after a good registration: ' + after.ms);
});
