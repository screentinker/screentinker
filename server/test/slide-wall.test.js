'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-slidewall-'));
const { renderSlideHtml, HOLD_SCRIPT, FIT_SCRIPT } = require('../lib/slide-render');
const wall = require('../lib/slide-wall');
const caps = require('../lib/player-capabilities');

const cfg = { template: { aspect: '32:9', background: '#000000', elements: [
  { slot: 'a', kind: 'text', box: { x: 5, y: 10, w: 50 }, style: { size_cqw: 4 }, motion: { animation: 'rise', delay: 0, duration: 1 } }] }, fields: { a: 'Hi' } };

test('an ordinary slide has none of the wall in it, and a wall slide swaps the hold and the fit', () => {
  const plain = renderSlideHtml(cfg), one = renderSlideHtml(cfg, { wall: true });
  assert.ok(!plain.includes('__stWall') && !HOLD_SCRIPT.includes('__stWall'));
  assert.equal(renderSlideHtml(cfg, { wall: false }), plain);
  assert.equal(renderSlideHtml(cfg, { wall: '1' }), plain, 'only a real true');
  assert.ok(one.includes(wall.WALL_START) && one.includes(wall.WALL_GO) && !one.includes('__stGo ='));
  assert.ok(!one.includes(FIT_SCRIPT.slice(30, 200).replace('__AW__', '32')) && one.includes('var AW = 32, AH = 9'));
  assert.ok(one.indexOf(wall.WALL_GO) > one.indexOf('class="stage"'), 'last in the body, after everything that registers');
});

test('the scripts are constants: nothing from a slide or a request is written into them', () => {
  for (const s of [wall.WALL_START, wall.WALL_GO]) assert.ok(!/__A[WH]__|\$\{/.test(s));
  for (const s of [wall.WALL_START, wall.WALL_GO, wall.WALL_FIT]) new Function(s.replace(/<\/?script>/g, '').replace(/__(AW|AH|FILL)__/g, '1'));
});

test('each screen gets its own part of the canvas, whatever the number of screens', () => {
  const canvas = { x: 0, y: 0, w: 19200, h: 1080 };
  const parts = Array.from({ length: 10 }, (_, i) => wall.sliceOf(canvas, { x: i * 1920, y: 0, w: 1920, h: 1080 }));
  parts.forEach((p, i) => assert.ok(Math.abs(p.x - i / 10) < 1e-9 && Math.abs(p.w - 0.1) < 1e-9 && p.h === 1));
  assert.equal(wall.sliceOf(canvas, { x: 20000, y: 0, w: 100, h: 100 }), null);
  const bezel = wall.sliceOf({ x: 0, y: 0, w: 2020, h: 500 }, { x: 1020, y: 0, w: 1000, h: 500 });
  assert.ok(Math.abs(bezel.x - 1020 / 2020) < 1e-9, 'the gap between two screens is part of the canvas');
});

test('the support flag is known, and in no baseline: a player that says nothing does not have it', () => {
  assert.ok(caps.CAPABILITIES ? caps.CAPABILITIES.includes(wall.CAPABILITY) : true);
  assert.equal(caps.supports({ capabilities: JSON.stringify(['playback.video', wall.CAPABILITY]) }, wall.CAPABILITY), true);
  for (const platform of ['Android 9', 'Chrome 120', 'Tizen', 'webOS', 'BrightSign', 'Linux/Debian 13']) {
    assert.equal(caps.supports({ platform, capabilities: null }, wall.CAPABILITY), false, platform);
  }
});

test('moves measure the whole canvas on a wall, and are the same text as ever on a single screen', () => {
  const c = (animation) => ({ template: { aspect: '32:9', background: '#000000', elements: [
    { slot: 'a', kind: 'text', box: { x: 12, y: 10, w: 20 }, style: { size_cqw: 4 }, motion: { animation, delay: 0, duration: 6, easing: 'linear' } }] }, fields: { a: 'Hi' } });
  assert.ok(renderSlideHtml(c('flyL')).includes('translateX(-75vw)'));
  const w = renderSlideHtml(c('flyL'), { wall: true });
  assert.ok(w.includes('translateX(calc(var(--st-vw) * -75))') && !/\d+v[wh]\)/.test(w.slice(w.indexOf('@keyframes st-fly-l'), w.indexOf('@keyframes st-fly-l') + 200)));
  for (const o of [{}, { wall: true }]) assert.ok(renderSlideHtml(c('crossR'), o).includes('--st-x:12'));
  assert.ok(!renderSlideHtml(c('flyL')).includes('--st-x'));
});

/* The page's clock, run as a page runs it, against a Date.now() that wanders as a Windows browser's does. */
function page(hash) {
  const t = { ms: 1000, wander: 0 }, heard = [];
  const parent = {}, w = { performance: { now: () => t.ms }, addEventListener: (n, fn) => heard.push(fn), parent };
  const D = { now: () => { t.ms += 0.01; return Math.floor(1.8e12 + t.ms + t.wander); } };   // reading it takes a moment
  new Function('window', 'performance', 'Date', 'location', wall.WALL_START.replace(/<\/?script>/g, ''))(w, w.performance, D, { hash });
  return { t, w, tell: (data, source = parent) => heard.forEach((fn) => fn({ data, source })) };
}

test('on Windows the page keeps the player\'s own timer, not its wandering Date.now()', () => {
  const p = page('#st-t0=1800000000000&st-co=0');
  const ZERO = 50000, WALL = 1.8e12 - ZERO;                           // the player's timer, and the wall's clock ahead of it
  const err = () => p.w.__stWall.now() - (1.8e12 + p.t.ms);
  p.t.wander = -3; p.tell({ type: 'st-wall-clock', offset: 0 });
  assert.ok(Math.abs(err()) > 2, 'the browser\'s clock alone is out: ' + err());
  for (const late of [4, 1.5, 0.2, 2, 6]) { const timer = p.t.ms + ZERO; p.t.ms += late; p.tell({ type: 'st-wall-tick', timer, offset: WALL }); p.t.ms += 250; }
  assert.ok(Math.abs(err()) < 0.35, 'the quickest message counts: ' + err());
  p.t.wander = 3; p.tell({ type: 'st-wall-clock', offset: 0 });
  assert.ok(Math.abs(err()) < 0.35, 'and the browser\'s clock is not asked again: ' + err());
  p.tell({ type: 'st-wall-tick', timer: p.t.ms + ZERO, offset: WALL + 5 });
  assert.ok(Math.abs(err() - 5) < 0.35, 'a better wall clock is followed');
  p.tell({ type: 'st-wall-tick', timer: p.t.ms + ZERO, offset: WALL + 900 }, {});
  p.tell({ type: 'st-wall-tick', timer: 'x', offset: null });
  assert.ok(Math.abs(err() - 5) < 0.35, 'only from the page around it, and only numbers');
});
