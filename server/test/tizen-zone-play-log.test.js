'use strict';

/*
 * QA pass 6 proof of play on Tizen, against the REAL tizen/js/player.js in a vm with a fake clock:
 *
 *  - devices-p6-1: an ordinary multi-zone layout recorded NO plays (ZoneRenderer.onItemShow is only
 *    set by a campaign). Each zone now records its own rows, keyed by zone_id, like the web player.
 *  - devices-p6-3: a one-item zone (and a one-item full-screen playlist) logs a closed row per slot,
 *    so the server's stale-play sweep never cuts a play that is still on screen.
 *  - devices-p6-2: the open full-screen play always ends before the next start, even for the same item.
 *  - devices-p6-4: an emergency alert card is named "Emergency alert: <name>", never "Unknown".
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


const z = (id, x, sort) => ({ id, x_percent: x, y_percent: 0, width_percent: 50, height_percent: 100, z_index: 0, sort_order: sort });
const layout = { id: 'lay-1', zones: [z('L', 0, 0), z('R', 50, 1)] };
const zoned = [
  { zone_id: 'L', content_id: 'vid', filename: 'qa.mp4', mime_type: 'video/mp4', sort_order: 0, duration_sec: 12 },
  { zone_id: 'R', content_id: 'imgA', filename: 'a.png', mime_type: 'image/png', sort_order: 0, duration_sec: 6 },
  { zone_id: 'R', content_id: 'imgB', filename: 'b.png', mime_type: 'image/png', sort_order: 1, duration_sec: 6 },
];

function zones() {
  const ctx = setup();
  const zr = new ctx.sandbox.ZoneRenderer(makeEl('div'), () => 'http://10.0.2.2:4460', () => 'dev1');
  const ev = [];
  zr.onPlayEvent = (p) => ev.push(p);
  return { ...ctx, zr, ev, fmt: () => ev.map((p) => `${p.event}:${p.zone_id}:${p.content_id || p.widget_id}`) };
}

test('p6-1: each zone of an ordinary layout records its own plays, tagged with zone_id', () => {
  const { zr, ev, run, fmt } = zones();
  zr.render(layout, zoned.map((a) => ({ ...a })));
  assert.deepEqual(fmt(), ['play_start:L:vid', 'play_start:R:imgA'], 'both zones start a row (was: none)');
  assert.equal(ev[0].device_id, 'dev1');
  assert.equal(ev[0].content_name, 'qa.mp4');
  run(6000);
  assert.deepEqual(fmt().slice(2), ['play_end:R:imgA', 'play_start:R:imgB'], 'the right zone ends its item before the next');
});

test('p6-3: a one-item zone ends and restarts its play once per slot, so the row is never left to the sweep', () => {
  const { zr, run, fmt } = zones();
  zr.render(layout, zoned.map((a) => ({ ...a })));
  run(36000);
  const left = fmt().filter((e) => e.indexOf(':L:') !== -1);
  assert.deepEqual(left, ['play_start:L:vid', 'play_end:L:vid', 'play_start:L:vid', 'play_end:L:vid', 'play_start:L:vid', 'play_end:L:vid', 'play_start:L:vid'],
    'one closed row per 12 s loop, and one open now');
});

test('clear() ends every open zone play once, and nothing is logged after it', () => {
  const { zr, run, fmt } = zones();
  zr.render(layout, zoned.map((a) => ({ ...a })));
  zr.clear();
  assert.deepEqual(fmt().slice(2).sort(), ['play_end:L:vid', 'play_end:R:imgA']);
  zr.clear();
  run(30000);
  assert.equal(fmt().length, 4, 'no loop or rotation logs after the stage is gone');
});

test('a campaign zone still logs through onItemShow only (no second row from the zone logger)', () => {
  const { zr, fmt } = zones();
  const shown = [];
  zr.onItemShow = (a, zone) => shown.push(zone.id + ':' + a.content_id);
  zr.render(layout, zoned.map((a) => ({ ...a })));
  assert.deepEqual(fmt(), []);
  assert.deepEqual(shown.sort(), ['L:vid', 'R:imgA']);
});

test('a hold and a log_play 0 item start nothing; the zone\'s previous play still ends', () => {
  const { zr, run, fmt } = zones();
  zr.render(layout, [
    { zone_id: 'R', content_id: 'imgA', filename: 'a.png', mime_type: 'image/png', sort_order: 0, duration_sec: 6 },
    { zone_id: 'R', content_id: 'hold', mime_type: 'application/x-st-hold', remote_url: 'hold://blank', sort_order: 1, duration_sec: 6 },
    { zone_id: 'R', content_id: 'q', mime_type: 'image/png', sort_order: 2, duration_sec: 6, log_play: 0 },
  ]);
  run(12000);
  assert.deepEqual(fmt(), ['play_start:R:imgA', 'play_end:R:imgA']);
});

function full(items) {
  const ctx = setup();
  const player = new ctx.sandbox.PlaylistPlayer(makeEl('div'), () => 'http://10.0.2.2:4460');
  player.getDeviceId = () => 'dev1';
  const ev = [];
  player.onPlayEvent = (p) => ev.push(p);
  player.load(items);
  return { ...ctx, player, ev, fmt: () => ev.map((p) => `${p.event}:${p.content_id}`) };
}

test('p6-3 full screen: a one-item playlist logs a closed row per loop', () => {
  const { run, fmt } = full([{ content_id: 'imgB', filename: 'b.png', mime_type: 'image/png', sort_order: 0, duration_sec: 10 }]);
  run(30000);
  assert.deepEqual(fmt(), ['play_start:imgB', 'play_end:imgB', 'play_start:imgB', 'play_end:imgB', 'play_start:imgB', 'play_end:imgB', 'play_start:imgB']);
});

test('p6-2: showing the same item again ends its open play before starting a new one', () => {
  const { player, fmt } = full([{ content_id: 'imgB', filename: 'b.png', mime_type: 'image/png', sort_order: 0, duration_sec: 10 }]);
  player.playCurrent();
  assert.deepEqual(fmt(), ['play_start:imgB', 'play_end:imgB', 'play_start:imgB']);
});

test('p6-4: an emergency alert card is named from widget_name, in a zone and full screen', () => {
  const card = { content_id: null, widget_id: 'w-card', filename: null, widget_name: 'Emergency alert: Fire drill', widget_type: 'cap_alert', mime_type: null, duration_sec: 60, interrupt: true };
  const { ev } = full([{ ...card }]);
  assert.equal(ev[0].content_name, 'Emergency alert: Fire drill', 'was "Unknown"');
  const ctx = setup();
  const name = ctx.sandbox.stPlayName;
  assert.equal(name({ widget_type: 'cap_alert', widget_name: 'Storm' }), 'Emergency alert: Storm');
  assert.equal(name({ interrupt: true }), 'Emergency alert');
  assert.equal(name({ widget_id: 'w', widget_name: 'Clock', widget_type: 'clock' }), 'Clock');
  assert.equal(name({ filename: 'rtsp://u:p@cam/1', mime_type: 'video/rtsp' }), 'video/rtsp', 'never a stream address');
  assert.equal(name({}), 'content');
});

test('QA pass 7: an alert card is named from the alert headline (alert_headline), else its widget_name', () => {
  const card = { content_id: null, widget_id: 'w-card', filename: null, widget_name: 'Emergency alert: Emergency alert (dashboard)', widget_type: 'cap_alert', mime_type: null, duration_sec: 60, interrupt: true, alert_headline: 'Fire drill in progress' };
  const { ev } = full([{ ...card }]);
  assert.equal(ev[0].content_name, 'Emergency alert: Fire drill in progress');
  const name = setup().sandbox.stPlayName;
  assert.equal(name({ ...card, alert_headline: '  ' }), 'Emergency alert: Emergency alert (dashboard)', 'a blank headline: the hook name');
  assert.equal(name({ ...card, alert_headline: null }), 'Emergency alert: Emergency alert (dashboard)');
  assert.equal(name({ widget_type: 'clock', widget_name: 'Clock', alert_headline: 'x' }), 'Clock', 'only an alert card reads it');
});

test('app.js wires the zone logger live only', () => {
  const APP = fs.readFileSync(path.join(TIZEN, 'app.js'), 'utf8');
  assert.match(APP, /zoneRenderer\.onPlayEvent = function \(payload\) \{\s*if \(socket && socket\.connected && deviceId && authenticated\) socket\.emit\('device:play-event', payload\);/);
});
