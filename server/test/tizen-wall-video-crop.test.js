'use strict';

/*
 * QA tv2-4: on Tizen 7 a video wall panel played the whole video frame in its half instead of its
 * slice (images were cropped; Tizen 4 crops video too). The hardware video plane does not crop to
 * the oversized wall stage, so on Tizen 7+ a panel's video goes through AVPlay with setDisplayRect
 * (where the slice is visible) and setVideoRoi (which part of the frame). tizen/js/wall-video-crop.js
 * is the math; this checks it against the real styleStage geometry and the gating.
 *
 * ⚠️ The AVPlay calls themselves cannot run here or on the emulator: a real panel has to confirm it.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../tizen/js/wall-video-crop');

const PLAYER = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', 'player.js'), 'utf8');
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

// The QA wall: 2x1, each panel 1920x1080, the player rect the whole wall.
const P = { x: 0, y: 0, w: 3840, h: 1080 };
const left = { screen_rect: { x: 0, y: 0, w: 1920, h: 1080 }, player_rect: P, rotation: 0 };
const right = { screen_rect: { x: 1920, y: 0, w: 1920, h: 1080 }, player_rect: P, rotation: 0 };

test('a 2x1 wall: each panel shows its half of the frame, full screen', () => {
  const l = C.crop(left), r = C.crop(right);
  assert.deepEqual(l, { dest: { x: 0, y: 0, w: 1, h: 1 }, roi: { x: 0, y: 0, w: 0.5, h: 1 } });
  assert.deepEqual(r, { dest: { x: 0, y: 0, w: 1, h: 1 }, roi: { x: 0.5, y: 0, w: 0.5, h: 1 } });
  assert.deepEqual(C.displayRect(r.dest), { x: 0, y: 0, w: 1920, h: 1080 });
});

test('a 2x2 wall and a player rect that does not cover the wall', () => {
  const q = C.crop({ screen_rect: { x: 1920, y: 1080, w: 1920, h: 1080 }, player_rect: { x: 0, y: 0, w: 3840, h: 2160 } });
  assert.deepEqual(q.roi, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  // Player rect inset by 480 px on the left of a 2x1 wall: the left panel shows it from x=0.25 on.
  const inset = C.crop({ screen_rect: { x: 0, y: 0, w: 1920, h: 1080 }, player_rect: { x: 480, y: 0, w: 3360, h: 1080 } });
  near(inset.dest.x, 0.25, 'dest x'); near(inset.dest.w, 0.75, 'dest w');
  near(inset.roi.x, 0, 'roi x'); near(inset.roi.w, 1440 / 3360, 'roi w');
  assert.deepEqual(C.displayRect(inset.dest), { x: 480, y: 0, w: 1440, h: 1080 });
});

test('the crop matches the stage styleStage lays out (same geometry, so the seam lines up)', () => {
  const m = /WallController\.prototype\.styleStage = function \(config\) \{[\s\S]*?\n\};/.exec(PLAYER);
  assert.ok(m, 'styleStage found');
  const WallController = { prototype: {} };
  new Function('WallController', m[0])(WallController);
  const cases = [left, right,
    { screen_rect: { x: 960, y: 0, w: 960, h: 540 }, player_rect: { x: 100, y: 50, w: 2700, h: 1000 }, rotation: 0 }];
  for (const cfg of cases) {
    const ctx = { stage: { classList: { add() {}, remove() {} }, style: {} } };
    WallController.prototype.styleStage.call(ctx, cfg);
    const L = parseFloat(ctx.stage.style.left) / 100, W = parseFloat(ctx.stage.style.width) / 100;
    const T = parseFloat(ctx.stage.style.top) / 100, H = parseFloat(ctx.stage.style.height) / 100;
    const c = C.crop(cfg);
    // A frame x in [0,1] lands at viewport L + x*W: the ROI's edges must land on the dest edges.
    near(L + c.roi.x * W, c.dest.x, 'left edge');
    near(L + (c.roi.x + c.roi.w) * W, c.dest.x + c.dest.w, 'right edge');
    near(T + c.roi.y * H, c.dest.y, 'top edge');
    near(T + (c.roi.y + c.roi.h) * H, c.dest.y + c.dest.h, 'bottom edge');
  }
});

test('nothing to crop: whole frame, no slice in view, rotated panel, bad config', () => {
  assert.equal(C.crop({ screen_rect: { x: 0, y: 0, w: 1920, h: 1080 }, player_rect: { x: 0, y: 0, w: 1920, h: 1080 } }), null);
  assert.equal(C.crop({ screen_rect: { x: 4000, y: 0, w: 1920, h: 1080 }, player_rect: P }), null);
  assert.equal(C.crop({ ...right, rotation: 90 }), null);
  assert.equal(C.crop({ screen_rect: { x: 0, y: 0, w: 0, h: 1080 }, player_rect: P }), null);
  assert.equal(C.crop(null), null);
});

test('only Tizen 7+ wall panels with setVideoRoi take the AVPlay path; Tizen 4 keeps <video>', () => {
  const av = { setVideoRoi() {}, setDisplayRect() {} };
  assert.equal(C.applies(right, { platformVersion: '7.0', avplay: av, orientation: 'landscape' }), true);
  assert.equal(C.applies(right, { platformVersion: '8.0.1', avplay: av }), true);
  assert.equal(C.applies(right, { platformVersion: '4.0', avplay: av }), false, 'Tizen 4 crops in CSS');
  assert.equal(C.applies(right, { platformVersion: '6.5', avplay: av }), false, 'untested: keeps <video>');
  assert.equal(C.applies(right, { platformVersion: '7.0', avplay: { setDisplayRect() {} } }), false, 'no ROI (not a B2B panel)');
  assert.equal(C.applies(right, { platformVersion: '7.0', avplay: null }), false);
  assert.equal(C.applies({ ...right, mode: 'group' }, { platformVersion: '7.0', avplay: av }), false);
  assert.equal(C.applies(right, { platformVersion: '7.0', avplay: av, zones: true }), false, 'wall zones keep HTML5');
  assert.equal(C.applies(right, { platformVersion: '7.0', avplay: av, orientation: 'portrait' }), false);
  assert.equal(C.applies({ ...right, rotation: 180 }, { platformVersion: '7.0', avplay: av }), false);
});

test('the player wires it: renderVideo routes a cropped wall panel to AVPlay, ROI after prepare, <video> on failure', () => {
  assert.match(PLAYER, /if \(this\.wallCrop && !this\._wallCropOff[^\n]*\)\s*\{\s*return this\.renderVideoWallCrop\(item, single\);/);
  const fn = /PlaylistPlayer\.prototype\.renderVideoWallCrop = function[\s\S]*?\n\};/.exec(PLAYER)[0];
  const prep = fn.indexOf('av.prepareAsync('), roiAt = fn.indexOf('av.setVideoRoi(');
  assert.ok(prep > 0 && roiAt > prep, 'setVideoRoi is called in the prepare callback (allowed from READY)');
  assert.match(fn, /self\._wallCropOff = true;[\s\S]*self\.renderVideo\(item, single\)/, 'a failure falls back to <video>');
  assert.match(PLAYER, /this\.styleStage\(config\); this\.updateVideoCrop\(config\);/);
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'index.html'), 'utf8');
  assert.ok(html.indexOf('js/wall-video-crop.js') > 0 && html.indexOf('js/wall-video-crop.js') < html.indexOf('js/player.js'), 'loaded before player.js');
});
