/*
 * QA tv2-4: a video wall panel on Tizen 7 played the WHOLE video frame in its half of the screen,
 * while images on the same panel (and video on Tizen 4) were cropped to its slice correctly.
 *
 * Why: WallController.styleStage makes #stage the wall's player rect in vw/vh (200vw wide on a 2x1
 * wall, shifted so only this panel's slice is in view) and every item fills it. An <img> is drawn
 * by the compositor, so the viewport clips it. Tizen 4 still textures <video> the same way. Tizen 7
 * puts <video> on the hardware video plane, addressed by the element's on-screen rectangle clamped
 * to the viewport, with the whole source frame scaled into it: no crop.
 *
 * Fix: on those panels the video goes through AVPlay, which can crop at the source. setDisplayRect
 * places the picture where this panel's slice is visible, and setVideoRoi (Samsung B2B/LFD, Tizen
 * 6.0+) picks the part of the frame that belongs there. This file is the math, kept pure so it is
 * unit tested (server/test/tizen-wall-video-crop.test.js); js/player.js does the AVPlay calls.
 *
 * ⚠️ NOT VERIFIED ON A REAL PANEL. The Tizen 7 emulator's inspector is locked and its video plane is
 * not the panel's. It needs a check on a real 2022+ signage panel before it is relied on.
 *
 * Dependency-free UMD, ES5: Node (the test) + Tizen (window.StWallVideoCrop).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.StWallVideoCrop = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The first Tizen seen to put a wall panel's video on the uncropped plane. Tizen 4 crops in CSS
  // and keeps the HTML5 path. Tizen 5 and 6 are untested: they stay on the HTML5 path too.
  var MIN_MAJOR = 7;
  // AVPlay's setDisplayRect is in a 1920x1080 space whatever the app resolution.
  var BASE_W = 1920, BASE_H = 1080;
  var EPS = 0.001;

  function major(v) { var m = /^(\d+)/.exec(String(v == null ? '' : v)); return m ? Number(m[1]) : 0; }
  function num(v) { var n = Number(v); return isFinite(n) ? n : NaN; }

  /*
   * The slice of the video this panel shows, for a rotation-0 wall, in the same geometry as
   * styleStage: the stage covers [L, L+W] x [T, T+H] of the viewport (fractions), and the video fills
   * the stage (object-fit: fill in wall mode). Returns
   *   { dest: {x,y,w,h} viewport fractions where the picture is visible,
   *     roi:  {x,y,w,h} fractions of the video frame that land there }
   * or null when there is nothing to crop (no slice in view, bad config, or the slice is the whole
   * frame, which the plain <video> path already shows right).
   */
  function crop(config) {
    if (!config) return null;
    var s = config.screen_rect, p = config.player_rect;
    if (!s || !p) return null;
    var sw = num(s.w), sh = num(s.h), pw = num(p.w), ph = num(p.h);
    if (!(sw > 0) || !(sh > 0) || !(pw > 0) || !(ph > 0)) return null;
    if (Number(config.rotation || 0) !== 0) return null;
    var L = (num(p.x) - num(s.x)) / sw, T = (num(p.y) - num(s.y)) / sh;
    var W = pw / sw, H = ph / sh;
    if (!isFinite(L) || !isFinite(T)) return null;
    var x0 = Math.max(0, L), x1 = Math.min(1, L + W);
    var y0 = Math.max(0, T), y1 = Math.min(1, T + H);
    if (x1 - x0 <= EPS || y1 - y0 <= EPS) return null;   // this panel shows none of the picture
    var roi = { x: (x0 - L) / W, y: (y0 - T) / H, w: (x1 - x0) / W, h: (y1 - y0) / H };
    if (roi.x < EPS && roi.y < EPS && roi.w > 1 - EPS && roi.h > 1 - EPS) return null;   // whole frame
    return { dest: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, roi: roi };
  }

  /* dest in AVPlay's 1920x1080 display space, whole pixels, inside the screen. */
  function displayRect(dest) {
    var x = Math.max(0, Math.round(dest.x * BASE_W)), y = Math.max(0, Math.round(dest.y * BASE_H));
    var w = Math.min(BASE_W - x, Math.round(dest.w * BASE_W)), h = Math.min(BASE_H - y, Math.round(dest.h * BASE_H));
    return { x: x, y: y, w: Math.max(1, w), h: Math.max(1, h) };
  }

  /*
   * Whether this panel's video should take the AVPlay crop path. env = { platformVersion, avplay,
   * mode ('wall' | 'group'), zones, orientation }. The plain <video> stays everywhere else.
   */
  function applies(config, env) {
    env = env || {};
    if (!config || config.mode === 'group' || env.zones) return false;
    if (env.orientation && env.orientation !== 'landscape') return false;
    if (major(env.platformVersion) < MIN_MAJOR) return false;
    var av = env.avplay;
    if (!av || typeof av.setVideoRoi !== 'function' || typeof av.setDisplayRect !== 'function') return false;
    return !!crop(config);
  }

  return { crop: crop, displayRect: displayRect, applies: applies, major: major, MIN_MAJOR: MIN_MAJOR, BASE_W: BASE_W, BASE_H: BASE_H };
});
