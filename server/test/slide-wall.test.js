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
