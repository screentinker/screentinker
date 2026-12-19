/*
 * HolidayTinker screen engine, part 1 of 3: utilities, clock, feed, quality, the frame loop.
 *
 * ES5 ONLY. These three files are concatenated inside one function by lib/render.js and inlined
 * into every widget page, which old Tizen and webOS engines run: no const/let, arrow functions,
 * template literals, classes, Promise, fetch, or Intl. Globals provided by the page: HT_CFG (the
 * widget's baked configuration and a fallback snapshot) and HT_TIME (lib/timeline.js).
 *
 * Lifecycle rules (Phase 12): ONE animation loop, ONE feed timer, ONE second timer. Everything
 * the engine starts is registered in `R` and released by teardown() on pagehide/unload, so a
 * removed widget leaves nothing running. The loop stops while the page is hidden.
 *
 * The page is a sandboxed, opaque-origin frame on players: no localStorage, no cookies. The last
 * good feed is kept in memory; before the first answer the baked snapshot is used, so a screen
 * that boots while the server is down still shows its scene.
 */
var D = document, W = window, CFG = HT_CFG, TM = HT_TIME;
var R = { raf: 0, timers: [], intervals: [], listeners: [], audio: null, dead: false };
var S = CFG.s || {};

function el(tag, cls, text) {
  var e = D.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.appendChild(D.createTextNode(String(text)));
  return e;
}
function clear(n) { while (n && n.firstChild) n.removeChild(n.firstChild); }
function setText(n, v) { if (n && n.textContent !== String(v)) n.textContent = String(v); }
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function ease(t) { t = clamp(t, 0, 1); return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
function pad2(n) { return n < 10 ? '0' + n : String(n); }
function fmt(s, vars) {
  return String(s || '').replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? String(vars[k]) : m; });
}
function str(k, vars) { return fmt(S[k] !== undefined ? S[k] : k, vars); }
function num(n) {
  var s = String(Math.floor(Math.max(0, n))), out = '';
  while (s.length > 3) { out = ',' + s.slice(-3) + out; s = s.slice(0, -3); }
  return s + out;
}
/* A small seeded random, so a scene's layout is the same on every frame and every screen. */
function rng(seed) {
  var x = (seed | 0) || 1;
  return function () { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 100000) / 100000; };
}
function later(fn, ms) { var id = setTimeout(function () { removeFrom(R.timers, id); if (!R.dead) fn(); }, ms); R.timers.push(id); return id; }
function every(fn, ms) { var id = setInterval(function () { if (!R.dead) fn(); }, ms); R.intervals.push(id); return id; }
function cancel(id) { clearTimeout(id); clearInterval(id); removeFrom(R.timers, id); removeFrom(R.intervals, id); }
function removeFrom(a, v) { for (var i = a.length - 1; i >= 0; i--) if (a[i] === v) a.splice(i, 1); }
function on(t, ev, fn) { t.addEventListener(ev, fn, false); R.listeners.push([t, ev, fn]); }
function off(t, ev, fn) {
  t.removeEventListener(ev, fn, false);
  for (var i = R.listeners.length - 1; i >= 0; i--) if (R.listeners[i][0] === t && R.listeners[i][1] === ev && R.listeners[i][2] === fn) R.listeners.splice(i, 1);
}
function safe(fn, label) {
  try { return fn(); } catch (e) { if (W.console && console.warn) console.warn('[holidaytinker] ' + (label || '') + ': ' + (e && e.message)); return null; }
}

/* ---------------------------------------------------------------- feed and clock */

var FEED = CFG.snapshot || null;
var NET = { offset: 0, state: FEED ? 'snapshot' : 'init', fails: 0, revoked: false, everOk: false, lastOk: 0, seq: 0, applied: 0 };
var listeners = [];
function onFeed(fn) { listeners.push(fn); }

function now() { return new Date().getTime() + NET.offset; }
function offsetMin() { return FEED ? FEED.offset_min : (CFG.offset_min || 0); }
function localNow() { return TM.toLocal(now(), offsetMin()); }
/*
 * The server's address. A sandboxed frame has an opaque ORIGIN ("null"), but its location.href is
 * still the real render URL, so the scheme and host come from there; then the document's base URL;
 * then the address the experience was given for QR codes.
 */
function origin() {
  var cands = [], i, m;
  try { cands.push(String(location.href)); } catch (e) { /* */ }
  try { cands.push(String(D.baseURI || '')); } catch (e) { /* */ }
  if (CFG.origin) cands.push(CFG.origin);
  for (i = 0; i < cands.length; i++) { m = /^(https?:\/\/[^\/?#]+)/.exec(cands[i]); if (m) return m[1]; }
  return '';
}
function photoUrl(id, variant) {
  var o = origin();
  if (!o || !CFG.code || !/^[0-9a-f-]{36}$/.test(id)) return '';
  return o + '/api/plugin-kiosk/holidaytinker/photo/' + id + '?v=' + (variant || 'display') + '&k=' + encodeURIComponent(CFG.code);
}

function applyFeed(f, rtt) {
  FEED = f;
  if (f && f.server_now) NET.offset = f.server_now + Math.round((rtt || 0) / 2) - new Date().getTime();
  for (var i = 0; i < listeners.length; i++) safe(function () { listeners[i](f); }, 'feed');
}

/*
 * One request in flight at most. Every answer is classified:
 *   ok        200 with v:1        -> apply, schedule the next poll
 *   denied    401/403/404/410     -> the code was rotated or revoked, the plugin is off, or the
 *                                    screen is outside the LAN fence: drop live content at once
 *   transient anything else       -> keep what we have, back off (doubling, capped at 5 minutes)
 * A stale answer (an older request finishing after a newer one) is ignored.
 */
function poll() {
  if (R.dead || CFG.preview) return;
  var o = origin();
  if (!o || !CFG.code) { NET.state = 'offline'; return; }
  var my = ++NET.seq, t0 = new Date().getTime(), x;
  function done(kind, body) {
    if (my <= NET.applied) return;
    NET.applied = my;
    if (kind === 'ok') {
      NET.fails = 0; NET.everOk = true; NET.lastOk = new Date().getTime(); NET.state = 'ok'; NET.revoked = false;
      applyFeed(body, new Date().getTime() - t0);
    } else if (kind === 'denied') {
      NET.revoked = true; NET.state = 'revoked';
      applyFeed(null, 0);
    } else {
      NET.fails++; NET.state = 'offline';
    }
    later(poll, nextPollMs());
  }
  try {
    x = new XMLHttpRequest();
    x.open('GET', o + '/api/plugin-kiosk/holidaytinker/display?k=' + encodeURIComponent(CFG.code), true);
    x.timeout = 15000;
  } catch (e) { done('transient'); return; }
  x.onreadystatechange = function () {
    if (x.readyState !== 4) return;
    if (x.status === 200) {
      var b = null;
      try { b = JSON.parse(x.responseText); } catch (e) { b = null; }
      done(b && b.v === 1 ? 'ok' : 'transient', b);
    } else if (x.status === 401 || x.status === 403 || x.status === 404 || x.status === 410) done('denied');
    else done('transient');
  };
  try { x.send(); } catch (e) { done('transient'); }
}

function nextPollMs() {
  if (NET.fails) return Math.min(300000, (CFG.poll_ms || 20000) * Math.pow(2, Math.min(NET.fails, 4)));
  var f = FEED;
  // Faster while something live is happening (a demo, a game round); otherwise the normal pace.
  if (f && f.exp && (f.exp.demo.state !== 'stopped' || (f.trivia && f.trivia.state === 'question') || (f.exp.activity && f.exp.activity.kind !== 'none'))) return CFG.live_poll_ms || 4000;
  return CFG.poll_ms || 20000;
}

/* ---------------------------------------------------------------- quality */

/*
 * Quality decides particle counts, frame rate and canvas resolution:
 *   high      everything, up to 60 fps, device pixel ratio up to 2
 *   standard  about 60% of the particles, 30 fps
 *   low       about 30%, 20 fps, pixel ratio 1
 *   static    one frame, then the loop stops (a painting, not an animation)
 * "auto" starts at standard and steps down when frames are slow (measured every few seconds),
 * never up, so a struggling player settles instead of oscillating. Reduced motion is static
 * backgrounds and no moving text; content still changes, with plain cuts or short fades.
 */
var QUALITY = {
  high: { k: 1, fps: 60, dpr: 2 },
  standard: { k: 0.6, fps: 30, dpr: 1.5 },
  low: { k: 0.3, fps: 20, dpr: 1 },
  'static': { k: 0.25, fps: 0, dpr: 1 }
};
var Q = { name: 'standard', k: 0.6, fps: 30, dpr: 1, auto: false, still: false, slow: 0, frames: 0, sum: 0 };
function setQuality(name) {
  var q = QUALITY[name] || QUALITY.standard;
  Q.name = QUALITY[name] ? name : 'standard'; Q.k = q.k; Q.fps = q.fps;
  Q.dpr = Math.min(q.dpr, W.devicePixelRatio || 1);
  // A 4K screen at pixel ratio 2 is a 7680-wide canvas: cap the backing store.
  var wpx = (W.innerWidth || 1920) * Q.dpr;
  if (wpx > 3840) Q.dpr = 3840 / (W.innerWidth || 1920);
  D.body.className = D.body.className.replace(/\bq-\S+/g, '') + ' q-' + Q.name;
}
function chooseQuality(feedQ) {
  var want = CFG.quality && CFG.quality !== 'inherit' ? CFG.quality : (feedQ || 'auto');
  Q.still = !!(CFG.reduced_motion || (FEED && FEED.exp && FEED.exp.reduced_motion) || prefersReducedMotion());
  if (Q.still) { Q.auto = false; setQuality('static'); D.body.className += ' still'; return; }
  Q.auto = want === 'auto';
  setQuality(Q.auto ? 'standard' : want);
}
function prefersReducedMotion() {
  try { return !!(W.matchMedia && W.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
}
/*
 * Automatic quality watches the frame INTERVAL actually achieved, not the script's own time: on a
 * slow player the cost is the browser painting the canvases, which script timing never sees. Two
 * windows of 60 frames running at under two thirds of the target rate step quality down once.
 */
function measureFrame(interval) {
  if (!Q.auto || !interval) return;
  Q.frames++; Q.sum += interval;
  if (Q.frames < 60) return;
  var avg = Q.sum / Q.frames;
  Q.frames = 0; Q.sum = 0;
  var budget = 1000 / Math.max(Q.fps, 1);
  if (avg > budget * 1.5) Q.slow++; else Q.slow = 0;
  if (Q.slow >= 2) {
    Q.slow = 0;
    if (Q.name === 'high') setQuality('standard');
    else if (Q.name === 'standard') setQuality('low');
    else if (Q.name === 'low') { setQuality('static'); Q.auto = false; }
    resize();
  }
}

/* ---------------------------------------------------------------- canvas and the loop */

var CV = D.getElementById('bg'), CX = null, CVS = D.getElementById('bgs'), CXS = null, VW = 0, VH = 0;
try { CX = CV && CV.getContext ? CV.getContext('2d') : null; CXS = CVS && CVS.getContext ? CVS.getContext('2d') : null; } catch (e) { CX = null; CXS = null; }
if (!CX || !CXS) { CX = null; CXS = null; D.body.className += ' nocanvas'; }

function resize() {
  VW = W.innerWidth || D.documentElement.clientWidth || 1280;
  VH = W.innerHeight || D.documentElement.clientHeight || 720;
  if (!CX) return;
  var cvs = [[CV, CX], [CVS, CXS]];
  for (var i = 0; i < 2; i++) {
    cvs[i][0].width = Math.round(VW * Q.dpr); cvs[i][0].height = Math.round(VH * Q.dpr);
    cvs[i][0].style.width = VW + 'px'; cvs[i][0].style.height = VH + 'px';
    cvs[i][1].setTransform(Q.dpr, 0, 0, Q.dpr, 0, 0);
  }
  if (BG.current && BG.current.resize) safe(function () { BG.current.resize(VW, VH); }, 'resize');
  paintStill();
  BG.needsFrame = true;
}
/* The still layer: painted once per background, resize or explicit change. */
function paintStill() {
  if (!CXS) return;
  CXS.clearRect(0, 0, VW, VH);
  if (BG.current && BG.current.still && !BG.failed) {
    try { BG.current.still(CXS, VW, VH); }
    catch (e) { BG.failed = true; if (W.console) console.warn('[holidaytinker] background stopped: ' + e.message); D.body.className += ' nocanvas'; }
  }
}

var raf = W.requestAnimationFrame || W.webkitRequestAnimationFrame || function (cb) { return setTimeout(function () { cb(new Date().getTime()); }, 33); };
var caf = W.cancelAnimationFrame || W.webkitCancelAnimationFrame || clearTimeout;
var LOOP = { last: 0, lastDraw: 0, running: false, t0: new Date().getTime() };
var BG = { current: null, needsFrame: true, failed: false };
var TICKERS = [];   // per-frame DOM animations of the current scene (cleared on scene change)

function frame(ts) {
  R.raf = 0;
  if (R.dead) return;
  var t = new Date().getTime();
  var minGap = Q.fps ? 1000 / Q.fps : 0;
  if (Q.fps && t - LOOP.lastDraw < minGap - 2) { schedule(); return; }
  var interval = LOOP.lastDraw ? t - LOOP.lastDraw : 0;
  var dt = LOOP.lastDraw ? Math.min(100, interval) : 16;
  LOOP.lastDraw = t;
  if (CX && BG.current && !BG.failed) {
    CX.clearRect(0, 0, VW, VH);
    try { BG.current.draw(CX, VW, VH, (t - LOOP.t0) / 1000, dt / 1000); }
    catch (e) { BG.failed = true; if (W.console) console.warn('[holidaytinker] background stopped: ' + e.message); D.body.className += ' nocanvas'; }
  }
  for (var i = 0; i < TICKERS.length; i++) safe(function () { TICKERS[i]((t - LOOP.t0) / 1000, dt / 1000); }, 'tick');
  if (interval < 1000) measureFrame(interval);   // a long gap is a hidden tab or a stall, not slowness
  BG.needsFrame = false;
  schedule();
}
function schedule() {
  if (R.dead || R.raf || D.hidden) return;
  if (!Q.fps) {
    // Static: draw only when something asked for a frame (a scene change, a resize).
    if (!BG.needsFrame) return;
  }
  R.raf = raf(frame);
}
function requestFrame() { BG.needsFrame = true; schedule(); }
function setBackground(b) {
  if (BG.current === b) return;
  if (BG.current && BG.current.stop) safe(function () { BG.current.stop(); }, 'bg stop');
  BG.current = b; BG.failed = false;
  if (b && b.init) safe(function () { b.init(VW, VH); }, 'bg init');
  paintStill();
  requestFrame();
}

/* ---------------------------------------------------------------- teardown */

function teardown() {
  if (R.dead) return;
  R.dead = true;
  if (R.raf) { caf(R.raf); R.raf = 0; }
  var i;
  for (i = 0; i < R.timers.length; i++) clearTimeout(R.timers[i]);
  for (i = 0; i < R.intervals.length; i++) clearInterval(R.intervals[i]);
  R.timers = []; R.intervals = [];
  for (i = 0; i < R.listeners.length; i++) { try { R.listeners[i][0].removeEventListener(R.listeners[i][1], R.listeners[i][2], false); } catch (e) { /* */ } }
  R.listeners = [];
  if (R.audio) { try { R.audio.pause(); R.audio.src = ''; } catch (e) { /* */ } R.audio = null; }
  if (BG.current && BG.current.stop) safe(function () { BG.current.stop(); }, 'bg stop');
  BG.current = null; TICKERS = [];
}
on(W, 'pagehide', teardown);
on(W, 'unload', teardown);
on(W, 'resize', function () { resize(); });
on(D, 'visibilitychange', function () { if (!D.hidden) { LOOP.lastDraw = 0; requestFrame(); } });
