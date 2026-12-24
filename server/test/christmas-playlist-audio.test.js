'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const page = require('node:fs').readFileSync(require('node:path').join(__dirname, '../player/index.html'), 'utf8');
const audio = page.slice(page.indexOf('let voEl = null;'), page.indexOf('function applyMute(item)'));
const station = 'https://stream.halloweenradio.net/listen/merry_christmas_radio/mp3';
const local = '/uploads/content/a-test.mp3';
function setup() {
  const playlist = ['holidaytinker-fireplace', 'holidaytinker-countdown', 'timetinker-reveal', 'clock']
    .map((widget_type, i) => ({ widget_type, widget_id: String(i), widget_rev: 1 }));
  const listeners = [];
  const ctx = {
    playlist, currentIndex: 0, layout: null, wallConfig: null, accountSuspension: null,
    baseAudioSuppressed: false, mediaVolume: 0.5, screenIsOff: false, PREVIEW_MODE: false,
    config: { serverUrl: 'https://example.org' }, URL, setTimeout: () => 1, clearTimeout() {},
    applyMuteWanted: item => ctx.baseAudioSuppressed || !!item.muted,
    window: { addEventListener: (name, cb) => { if (name === 'message') listeners.push(cb); } },
    document: {
      getElementById: () => null, body: { appendChild() {} },
      createElement: () => ({
        plays: 0, play() { this.plays++; return Promise.resolve(); }, pause() { this.paused = true; },
        load() {}, remove() {}, removeAttribute(k) { delete this[k]; }
      })
    }
  };
  vm.runInNewContext(audio + `
    this.current = () => bedEl;
    this.move = i => {
      currentIndex = i;
      const item = playlist[i];
      applySlideAudio(item);
      const frame = { parentNode: {}, contentWindow: {} };
      if (/^holidaytinker-/.test(item.widget_type)) festiveFrame = {frame, ready:true, id:item.widget_id, rev:item.widget_rev};
      return frame.contentWindow;
    };`, ctx);
  ctx.send = (source, opts = {}) => listeners[0]({source, data: {
    type: 'st-holiday-audio-v1', mode: 'play', volume: 0.4, radio: station, ...opts
  }});
  return ctx;
}

test('one stream through cabin, countdown, TimeTinker and loop, released on exit', () => {
  const c = setup(), first = c.move(0);
  c.send(first);
  const el = c.current();
  assert.equal(el.src, station);
  assert.equal(el.volume, 0.2);
  const second = c.move(1);
  c.send(first, {mode:'stop'});
  c.send(second);
  c.playlist[2].muted = true;
  c.move(2);
  assert.equal(el.muted, true);
  c.send(c.move(0));
  assert.equal(c.current(), el);
  assert.equal(el.muted, false);
  assert.equal(el.plays, 1);
  c.move(3);
  assert.equal(c.current(), null);
  assert.equal(el.src, undefined);
  assert.equal(el.paused, true);
});

test('stale frames and arbitrary URLs ignored, library fallback survives and mute releases it', () => {
  const c = setup(), src = c.move(0);
  c.send({});
  c.send(src, {radio:'https://example.org/other', local:'/uploads/content/../private'});
  assert.equal(c.current(), null);
  c.send(src, {local});
  const el = c.current();
  el.onerror();
  assert.equal(el.src, 'https://example.org' + local);
  assert.equal(el.loop, true);
  c.send(c.move(1), {mode:'inherit'});
  c.move(2);
  assert.equal(c.current(), el);
  c.send(c.move(0), {mode:'stop'});
  assert.equal(c.current(), null);
});

test('removing source, replacing revision or leaving fullscreen retires the bed', () => {
  for (const change of [c => c.playlist[0].widget_rev++, c => { c.playlist[0] = null; },
    c => { c.layout = {zones:[{},{}]}; }, c => { c.wallConfig = {}; }]) {
    const c = setup();
    c.send(c.move(0));
    change(c);
    c.move(2);
    assert.equal(c.current(), null);
  }
});

test('only the current observatory can open the fixed external site, independently of audio', () => {
  const c = setup();
  c.playlist[0].widget_type = 'holidaytinker-northpole';
  const parent = { appendChild(panel) { this.panel = panel; } };
  c.document.createElement = () => ({
    setAttribute(k,v) { this[k] = v; },
    appendChild(child) { this.child = child; },
    remove() { this.removed = true; }
  });
  const widget = c.move(0);
  vm.runInNewContext('festiveFrame.frame.parentNode = testParent', Object.assign(c, {testParent:parent}));
  const msg = {type:'st-holiday-tracker-v1', show:true, src:'https://example.org/'};
  c.send({}, msg);
  assert.equal(parent.panel, undefined);
  // The home page opens the map once per session only, so December 24 and 25 open the map by itself.
  const on = (month, day) => { c.Date = function () { return { getMonth: () => month, getDate: () => day }; }; };
  for (const [month, day, url] of [[11, 24, 'assets/map/embed.html'], [11, 25, 'assets/map/embed.html'], [11, 23, '?embed=true'], [0, 24, '?embed=true']]) {
    on(month, day);
    c.send(widget, msg);
    assert.equal(parent.panel.child.src, 'https://www.noradsanta.org/' + url, `${month + 1}/${day}`);
    c.send(widget, {...msg, show:false});
  }
  c.send(widget, msg);
  const panel = parent.panel;
  assert.equal(panel.child.sandbox, 'allow-scripts allow-same-origin');
  c.send(widget, {...msg, show:false});
  assert.equal(panel.removed,true);
  c.send(widget,msg);
  c.move(2);
  assert.equal(parent.panel.removed,true);
});
