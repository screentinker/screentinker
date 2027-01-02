'use strict';

/*
 * A slide across a video wall, as if the wall were one TV.
 *
 * The player asks for the slide with ?wall=1 and says in the fragment (never sent to a server) which
 * part of the canvas it shows and when the slide began on the clock the whole wall shares:
 *
 *   st-sl=x,y,w,h   this screen's part of the canvas, as fractions of it (default: all of it)
 *   st-t0=<ms>      when the slide begins, on the shared clock. May be ahead: the page then waits at
 *                   the first frame, so a player can build the next slide under the current one
 *   st-co=<ms>      shared clock minus this machine's Date.now(), decimals allowed
 *   st-end=<ms>     when the slide is replaced, on the shared clock (exits are timed from it)
 *
 * Every screen lays out the WHOLE slide at its own resolution and shows only its part, so things cross
 * from one screen to the next, and a 10 screen wall costs each player what a 2 screen one does: the
 * browser skips everything outside the window. All motion is placed on the shared clock, not
 * started when the page happened to load, so no screen leads and a screen that joins late lands in step.
 *
 * ⚠️ THE ORDINARY SLIDE SCRIPTS RUN UNCHANGED. WALL_START is the hold of HOLD_SCRIPT with a go of its
 * own: everything that times itself registers through __stOnGo, and WALL_GO runs it with Date.now()
 * answering "the moment the slide began". Without ?wall=1 none of this is in the page.
 */

// In the head, in place of HOLD_SCRIPT. Date.now() is the shared clock from here on, for this page only.
const WALL_START = `<script>
(function () {
  function arg(name) {
    var p = (location.hash || '').slice(1).split('&');
    for (var i = 0; i < p.length; i++) {
      if (p[i].indexOf(name + '=') === 0) { var v = p[i].slice(name.length + 1); return /^[-0-9.,]{1,80}$/.test(v) ? v : ''; }
    }
    return '';
  }
  var real = Date.now, perf = window.performance && performance.now ? performance : null;
  var wall = window.__stWall = { t0: 0, end: arg('st-end'), frozen: null, known: [], slice: [0, 0, 1, 1] };
  /* The moment Date.now() turns over, read against the fine clock: whole milliseconds are too coarse here.
     A busy machine can stop the page between the two reads. That only ever makes the answer too small, so a
     reading with a pause in it is taken again and the largest one is right. */
  function fine() {
    if (!perf) return real();
    var best = -Infinity;
    for (var i = 0; i < 4; i++) {
      var a = real(), b = a, p = perf.now(), was = p, stop = p + 3;
      while (b === a && p < stop) { was = p; b = real(); p = perf.now(); }
      best = Math.max(best, b - p);
      if (b !== a && p - was < 0.25) break;
    }
    return best;
  }
  var base = fine() + (Number(arg('st-co')) || 0);
  wall.now = function () { return wall.frozen !== null ? wall.frozen : perf ? base + perf.now() : base; };
  Date.now = function () { return Math.floor(wall.now()); };
  wall.t0 = Number(arg('st-t0')) || wall.now();
  var s = arg('st-sl').split(',').map(Number);
  if (s.length === 4 && s[2] > 0 && s[3] > 0 && isFinite(s[0] + s[1] + s[2] + s[3])) wall.slice = s;
  /* The player's clock improves while the slide is up. A page that is out by less than a third of a
     millisecond is left alone. */
  var zero = -Infinity, calls = 0;
  function settle(next) {
    if (Math.abs(next - base) < 0.3) return;
    base = next;
    if (wall.place) wall.place(wall.known);
  }
  window.__stWallClock = function (offset) {
    if (perf && isFinite(offset) && calls < 4) settle(fine() + Number(offset));
  };
  /* On Windows a browser's Date.now() wanders by up to 3 ms, but its performance.now() and the player's own
     timer are one counter with different zeros. The player calls this often with its timer and how far the
     shared clock is ahead of it. A call can only arrive late, so the largest difference seen is the right one. */
  window.__stWallTick = function (timer, offset) {
    if (!perf || !isFinite(timer) || !isFinite(offset)) return;
    zero = Math.max(zero, timer - perf.now());
    if (++calls >= 4) settle(zero + offset);
  };
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (ev.source !== window.parent || ev.source === window || !d) return;
    if (d.type === 'st-wall-clock') window.__stWallClock(d.offset);
    if (d.type === 'st-wall-tick') window.__stWallTick(d.timer, d.offset);
  });
  var go = [];
  window.__stHold = true;
  window.__stOnGo = function (fn) { go.push(fn); };
  wall.go = function () {
    window.__stHold = false;
    wall.frozen = wall.t0;
    for (var i = 0; i < go.length; i++) { try { go[i](wall.end); } catch (e) { /* this one stays still */ } }
    wall.frozen = null;
  };
})();
</script>`;

/*
 * In place of FIT_SCRIPT: the same sizing, against the canvas instead of this screen, then moved so this
 * screen's part is what shows. A canvas within 3% of the slide's shape is filled: shapes are whole
 * numbers and a wall with bezels never is one exactly.
 */
const WALL_FIT = `<script>
(function () {
  var AW = __AW__, AH = __AH__, FILL = __FILL__, slice = window.__stWall.slice;
  var stage = document.querySelector('.stage');
  if (!stage) return;
  var sized = [], all = document.querySelectorAll('.stage [style]');
  for (var i = 0; i < all.length; i++) {
    var raw = all[i].getAttribute('style') || '';
    var f = /font-size:\\s*([0-9.]+)cqw/.exec(raw), r = /border-radius:\\s*([0-9.]+)cqw/.exec(raw);
    if (f || r) sized.push([all[i], f ? parseFloat(f[1]) : 0, r ? parseFloat(r[1]) : 0]);
  }
  function fit() {
    var d = document.documentElement;
    var bw = (d.clientWidth || window.innerWidth || 0) / slice[2], bh = (d.clientHeight || window.innerHeight || 0) / slice[3];
    if (!bw || !bh) return;
    var w = Math.min(bw, bh * AW / AH), h = w * AH / AW;
    var whole = FILL || (w > bw * 0.97 && h > bh * 0.97), sw = whole ? bw : w, sh = whole ? bh : h;
    var st = stage.style;
    st.position = 'absolute';
    st.width = sw + 'px'; st.height = sh + 'px';
    st.setProperty('--st-vw', sw / 100 + 'px'); st.setProperty('--st-vh', sh / 100 + 'px');
    st.left = ((bw - sw) / 2 - slice[0] * bw) + 'px'; st.top = ((bh - sh) / 2 - slice[1] * bh) + 'px';
    for (var j = 0; j < sized.length; j++) {
      if (sized[j][1] > 0) sized[j][0].style.fontSize = (sized[j][1] / 100 * w) + 'px';
      if (sized[j][2] > 0) sized[j][0].style.borderRadius = (sized[j][2] / 100 * w) + 'px';
    }
  }
  fit();
  window.addEventListener('resize', fit);
})();
</script>`;

/*
 * Last in the body. Releases the hold, then puts every animation and clip on the shared clock. An
 * element that a condition shows later starts its entrance when it is shown, as on a single screen.
 */
const WALL_GO = `<script>
(function () {
  var wall = window.__stWall;
  wall.place = function (list) {
    if (!document.timeline || document.timeline.currentTime === null && !window.performance) return;
    var start = performance.now() + wall.t0 - wall.now();
    for (var i = 0; i < list.length; i++) {
      try { if (list[i].playState !== 'paused') list[i].startTime = start; } catch (e) { /* a finished one without a start */ }
    }
  };
  wall.go();
  if (document.getAnimations) { wall.known = document.getAnimations(); wall.place(wall.known); }
  /* Clips: near enough by seeking once, then eased in by speed, so they never stutter. */
  var clips = document.getElementsByTagName('video');
  function follow() {
    for (var i = 0; i < clips.length; i++) {
      var v = clips[i], d = v.duration, at = (wall.now() - wall.t0) / 1000;
      if (!(d > 0) || !isFinite(d)) continue;
      if (at < 0) { if (!v.paused) v.pause(); if (v.currentTime > 0.02) v.currentTime = 0; continue; }
      if (v.paused && v.autoplay && v.offsetWidth) { var p = v.play(); if (p && p.then) p.then(null, function () {}); }
      if (v.seeking || v.readyState < 2) continue;
      var off = v.currentTime - at % d;
      if (off > d / 2) off -= d; else if (off < -d / 2) off += d;
      if (Math.abs(off) > 0.35 && at - (v.__stSought || -9) > 2) { v.__stSought = at; v.currentTime = at % d; v.playbackRate = 1; }
      else v.playbackRate = Math.abs(off) < 0.012 ? 1 : 1 - Math.max(-0.08, Math.min(0.08, off));
    }
  }
  if (clips.length) { follow(); setInterval(follow, 100); }
  /* For measuring: how far the picture is from where the shared clock says it should be, in ms. */
  window.__stWallProbe = function () {
    var a = wall.known[0], t = document.timeline ? document.timeline.currentTime : null;
    return JSON.stringify({ now: wall.now(), t0: wall.t0, motion: a && a.startTime !== null && t !== null ? performance.now() - a.startTime - (wall.now() - wall.t0) : null, animations: wall.known.length, slice: wall.slice });
  };
})();
</script>`;

// Which part of a zone (the whole canvas, for a wall without zones) a screen shows, as fractions of it.
function sliceOf(zone, screen) {
  const x1 = Math.max(zone.x, screen.x), y1 = Math.max(zone.y, screen.y);
  const x2 = Math.min(zone.x + zone.w, screen.x + screen.w), y2 = Math.min(zone.y + zone.h, screen.y + screen.h);
  if (!(x2 > x1) || !(y2 > y1)) return null;
  return { x: (x1 - zone.x) / zone.w, y: (y1 - zone.y) / zone.h, w: (x2 - x1) / zone.w, h: (y2 - y1) / zone.h };
}

const CAPABILITY = 'playback.wall_slides';

/* The one zone a wall without a layout plays in when it is synced. */
const CANVAS_ZONE = Object.freeze({
  id: 'wall-canvas', name: 'Wall', x_percent: 0, y_percent: 0, width_percent: 100, height_percent: 100,
  z_index: 0, fit_mode: 'fill', background_color: '#000000',
});

/** The members whose player cannot play synced slides, as { device_id, name }. */
function lacking(db, wallId) {
  const caps = require('./player-capabilities');
  return db.prepare(`SELECT d.* FROM video_wall_devices v JOIN devices d ON d.id = v.device_id WHERE v.wall_id = ?`).all(wallId)
    .filter((d) => !caps.supports(d, CAPABILITY)).map((d) => ({ device_id: d.id, name: d.name }));
}

/*
 * ⚠️ ALL OR NOTHING. A screen on the leader relay next to one on the shared clock would show two
 * different things, so one member without the capability keeps the WHOLE wall on the way it played before.
 */
function isSynced(db, wall) {
  return !!(wall && wall.slide_sync) && lacking(db, wall.id).length === 0;
}

/*
 * A tick on the local network. Through the server each screen's clock is out by part of a 20 to 100 ms round trip; the
 * screens reach each other in one or two. So the leader answers "what time is it on the wall" over UDP and the others
 * follow it (native/net/wall_lan.py, player/WallLan.kt). Only ever a refinement: no answer, a player without it, a
 * web player, a leader on another network, and each stays on the server's clock as before.
 * The address is the leader's own report, so only a private one is passed on. The key keeps other traffic out.
 */
const LAN_PORT = 47615;
function lanClock(db, wall) {
  if (!wall.leader_device_id) return null;
  const ip = db.prepare('SELECT local_ip FROM (SELECT local_ip FROM device_telemetry WHERE device_id = ? ORDER BY reported_at DESC LIMIT 5) WHERE local_ip IS NOT NULL LIMIT 1').get(wall.leader_device_id)?.local_ip;
  if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip || '') || require('net').isIP(ip) !== 4) return null;
  const key = require('crypto').createHmac('sha256', String(require('../config').jwtSecret || 'st')).update('wall-lan-clock:' + wall.id).digest('hex').slice(0, 32);
  return { host: ip, port: LAN_PORT, key };
}

module.exports = { lanClock, WALL_START, WALL_FIT, WALL_GO, CAPABILITY, CANVAS_ZONE, sliceOf, lacking, isSynced };
