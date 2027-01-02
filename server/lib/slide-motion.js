'use strict';
/*
 * The bigger moves a slide can make: entrances and exits that cross the whole screen, text that
 * arrives by letter or word, numbers that count up, and a slow camera drift on photos and clips.
 * lib/slide-render.js owns the slide; this file owns these effects, so the two stay readable.
 *
 * ⚠️ NOTHING HERE REACHES A SLIDE THAT DOES NOT USE IT. Screens cache a slide's page by its
 * widget_rev, so a slide without these effects must render byte for byte as it did before. Keyframes
 * are emitted per effect in use (keyframesCss), the script only with a text effect (FX_SCRIPT).
 *
 * ⚠️ vw/vh, NOT cqw, IN THE KEYFRAMES. An element that flies in starts outside the SLIDE, so a
 * percentage of its own box will not do. cqw needs Chrome 105 and FIT_SCRIPT, which rewrites cqw
 * for older engines, cannot reach into a keyframe. A slide is always the whole of its own frame, so
 * the viewport is the slide (give or take its letterbox bars).
 *
 * Only transform, opacity and clip-path move: those are what a TV's GPU composites without layout.
 */

// key: [css name, hidden state]. The entrance runs hidden -> at rest, the exit at rest -> hidden.
const MOVES = Object.freeze({
  flyL:  ['st-fly-l', 'opacity:0; transform:translateX(-75vw) skewX(14deg)'],
  flyR:  ['st-fly-r', 'opacity:0; transform:translateX(75vw) skewX(-14deg)'],
  flyU:  ['st-fly-u', 'opacity:0; transform:translateY(75vh)'],
  flyD:  ['st-fly-d', 'opacity:0; transform:translateY(-75vh)'],
  spin:  ['st-spin',  'opacity:0; transform:scale(2.6) rotate(-28deg)'],
  flip:  ['st-flip',  'opacity:0; transform:perspective(90vw) rotateX(-100deg)'],
  pop:   ['st-pop',   'opacity:0; transform:scale(.2)'],
  iris:  ['st-iris',  'clip-path:circle(0 at 50% 50%)', 'clip-path:circle(75% at 50% 50%)'],
  sweep: ['st-sweep', 'clip-path:circle(0 at 100% 0)', 'clip-path:circle(150% at 100% 0)'],
});
/*
 * Right across: in at one side of the slide and out at the other, at whatever height the element sits. An entrance
 * only, that ends out of sight. Made for a wall played as one TV (lib/slide-wall.js), where it passes over every
 * screen. --st-x is the element's own left edge, in percent of the slide.
 */
const ACROSS = Object.freeze({
  crossR: ['st-cross-r', 'transform:translateX(calc(-100% - var(--st-x,0) * 1vw))', 'transform:translateX(calc((100 - var(--st-x,0)) * 1vw))'],
  crossL: ['st-cross-l', 'transform:translateX(calc((100 - var(--st-x,0)) * 1vw))', 'transform:translateX(calc(-100% - var(--st-x,0) * 1vw))'],
});
const isAcross = (k) => has(ACROSS, k);
// An exit that leaves the way it is named: in from the bottom ("Fly up") goes on out at the top.
const EXIT_HIDDEN = Object.freeze({
  flyU: 'opacity:0; transform:translateY(-75vh)',
  flyD: 'opacity:0; transform:translateY(75vh)',
  flip: 'opacity:0; transform:perspective(90vw) rotateX(100deg)',
});
const names = (suffix) => Object.freeze(Object.fromEntries(
  Object.entries(MOVES).map(([k, [name]]) => [k, name + suffix])));
const ENTRANCES = Object.freeze({ ...names(''), crossR: ACROSS.crossR[0], crossL: ACROSS.crossL[0] });
const EXITS = names('-out');

const EASINGS = Object.freeze({
  swoosh: 'cubic-bezier(.16,1,.3,1)',
  overshoot: 'cubic-bezier(.34,1.56,.64,1)',
});

// --st-o is the element's own opacity (see slide-render.js), which every move has to land on.
const REST = 'opacity:var(--st-o,1); transform:none';

const DRIFTS = Object.freeze({
  in:    ['st-drift-in',  'transform:scale(1)', 'transform:scale(1.25)'],
  out:   ['st-drift-out', 'transform:scale(1.25)', 'transform:scale(1)'],
  left:  ['st-drift-l',   'transform:scale(1.16) translateX(5%)', 'transform:scale(1.16) translateX(-5%)'],
  right: ['st-drift-r',   'transform:scale(1.16) translateX(-5%)', 'transform:scale(1.16) translateX(5%)'],
});
const DRIFT_SECONDS = 24;

function has(o, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k); }

function normalizeDrift(v) { return has(DRIFTS, v) ? v : null; }
/* The declaration for the picture itself. A fixed speed, so a long slide drifts back and forth. */
function driftCss(drift) {
  return has(DRIFTS, drift) ? `animation:${DRIFTS[drift][0]} ${DRIFT_SECONDS}s linear infinite alternate` : '';
}

/*
 * text_fx: { type, spread }. `spread` is seconds: for letters and words, from the first piece
 * starting to the last piece starting; for count, how long the count runs; for wheel, how long the
 * list takes to pass, each line getting an equal share. Fixed in time rather
 * than per letter, so the timing the editor shows does not depend on what a data source sends.
 */
const TEXT_FX = Object.freeze(['letters', 'words', 'count', 'wheel']);
const TEXT_KINDS = Object.freeze(['head', 'body', 'stat']);
const MIN_SPREAD = 0.1, MAX_SPREAD = 10;
function normalizeTextFx(raw, kind) {
  if (!raw || typeof raw !== 'object' || !TEXT_FX.includes(raw.type) || !TEXT_KINDS.includes(kind)) return null;
  const n = raw.spread === null || raw.spread === '' ? NaN : Number(raw.spread);
  const dflt = { count: 1.2, wheel: 5 }[raw.type] || 0.5;
  return { type: raw.type, spread: Number.isFinite(n) ? Math.min(MAX_SPREAD, Math.max(MIN_SPREAD, n)) : dflt };
}

/** Seconds after the slide appears that this element has fully arrived. */
function entranceEnd(e) {
  const m = e.motion, fx = e.textFx;
  const end = m ? m.delay + m.duration : 0;
  if (!fx) return end;
  if (fx.type === 'count' || fx.type === 'wheel') return Math.max(end, (m ? m.delay : 0) + fx.spread);
  return m ? end + fx.spread : 0;   // letters and words borrow the entrance: without one, nothing moves
}

/** The keyframes this slide uses, and no others. */
function keyframesCss(slide, wall) {
  const out = new Set();
  for (const e of slide.elements) {
    if (e.motion && has(ACROSS, e.motion.animation)) {
      const [name, from, to] = ACROSS[e.motion.animation];
      out.add(`@keyframes ${name} { from { ${from} } to { ${to} } }`);
    }
    if (e.motion && has(MOVES, e.motion.animation)) {
      const [name, hidden, rest] = MOVES[e.motion.animation];
      out.add(`@keyframes ${name} { from { ${hidden} } to { ${rest || REST} } }`);
    }
    if (e.exit && has(MOVES, e.exit.animation)) {
      const [name, hidden, rest] = MOVES[e.exit.animation];
      out.add(`@keyframes ${name}-out { from { ${rest || REST} } to { ${EXIT_HIDDEN[e.exit.animation] || hidden} } }`);
    }
  }
  for (const d of [slide.backgroundDrift, ...slide.elements.map((e) => e.drift)]) {
    if (has(DRIFTS, d)) out.add(`@keyframes ${DRIFTS[d][0]} { from { ${DRIFTS[d][1]} } to { ${DRIFTS[d][2]} } }`);
  }
  const css = [...out].map((k) => `\n  ${k}`).join('');
  // On a wall the page is one screen and the slide is all of them: WALL_FIT says how big the slide is.
  return wall ? css.replace(/(-?[\d.]+)v([wh])\b/g, 'calc(var(--st-v$2) * $1)') : css;
}

/*
 * Splits text into moving pieces, and counts numbers up. A constant: everything it needs rides in
 * data-st-fx / data-st-fs, which hold an allowlisted word and a clamped number.
 *
 * ⚠️ WITHOUT IT THE SLIDE IS STILL RIGHT. The server writes the finished text and the plain
 * entrance; this moves the entrance onto the pieces. An engine that stops here shows the element
 * arriving whole.
 *
 * ⚠️ JOINED SCRIPTS ARE SPLIT BY WORD. Arabic letters take their shape from their neighbours and
 * Indic and Thai marks sit on theirs, so one box per letter would misspell the sign.
 *
 * ⚠️ RUNS BEFORE EXIT_SCRIPT, which appends to whatever animation the element has: by then it has
 * none of its own, and the exit takes the whole element away.
 *
 * Text nodes are walked rather than the element's text replaced, so a live field keeps its
 * [data-ds] span and a later value still lands in it (PATCH_SCRIPT). A value that lands during a
 * count wins: the count sees its text gone and stops.
 *
 * wheel: a list whose lines scroll past one at a time, the current one large and bright where the
 * element's first line sits and the others fanned around a wheel (stacked straight when centred). Keyframes, not a timer, so a TV's compositor runs it and st-hold pauses
 * it. The lines are rebuilt from the text, so a live value shows from the slide's next play.
 */
const FX_SCRIPT = `<script>
(function () {
  var JOINED = /[\\u0300-\\u036f\\u0590-\\u0dff\\u0e00-\\u0fff\\u1000-\\u109f\\u1780-\\u17ff\\u200d\\ufb1d-\\ufdff\\ufe00-\\ufeff]/;
  var PROPS = ['animationName', 'animationDuration', 'animationTimingFunction', 'animationFillMode'];
  function texts(el) {
    var out = [], w = document.createTreeWalker(el, 4, null, false);
    while (w.nextNode()) out.push(w.currentNode);
    return out;
  }
  function chars(word) { return word.match(/[\\ud800-\\udbff][\\udc00-\\udfff]|[\\s\\S]/g) || []; }
  function box(text) {
    var s = document.createElement('span');
    s.style.display = 'inline-block';
    s.style.whiteSpace = 'pre';
    if (text) s.textContent = text;
    return s;
  }
  function split(el, byLetter, spread) {
    var st = el.style, name = st.animationName;
    if (!name || name === 'none') return;
    var all = el.textContent, pieces = [];
    if (JOINED.test(all) || all.length > 160) byLetter = false;
    if (all.split(/\\s+/).length > 80) return;
    var nodes = texts(el);
    for (var i = 0; i < nodes.length; i++) {
      var parts = nodes[i].data.split(/(\\s+)/), frag = document.createDocumentFragment();
      for (var j = 0; j < parts.length; j++) {
        if (!parts[j]) continue;
        if (/^\\s+$/.test(parts[j])) { frag.appendChild(document.createTextNode(parts[j])); continue; }
        var word = box(byLetter ? '' : parts[j]);
        if (byLetter) {
          var cs = chars(parts[j]);
          for (var k = 0; k < cs.length; k++) { var c = box(cs[k]); word.appendChild(c); pieces.push(c); }
        } else pieces.push(word);
        frag.appendChild(word);
      }
      nodes[i].parentNode.replaceChild(frag, nodes[i]);
    }
    var base = parseFloat(st.animationDelay) || 0;
    for (var p = 0; p < pieces.length; p++) {
      var ps = pieces[p].style;
      for (var q = 0; q < PROPS.length; q++) ps[PROPS[q]] = st[PROPS[q]];
      ps.animationDelay = (base + (pieces.length > 1 ? spread * p / (pieces.length - 1) : 0)).toFixed(3) + 's';
      if (ps.setProperty) ps.setProperty('--st-o', '1');
    }
    st.animationName = 'none';
  }
  function countAt(text, p) {
    return text.replace(/\\d+(?:[.,\\u00a0\\u202f]\\d+)*/g, function (n) {
      if (/^0\\d/.test(n)) return n;
      var tail = /[.,](\\d+)$/.exec(n), groups = n.split(/[.,\\u00a0\\u202f]/), thousands = groups.length > 1;
      for (var i = 1; i < groups.length; i++) if (groups[i].length !== 3) thousands = false;
      var dec = tail && !thousands ? tail[1].length : 0;
      var whole = dec ? n.slice(0, -dec - 1) : n, sep = (/[^\\d]/.exec(whole) || [''])[0];
      var v = Number(whole.replace(/[^\\d]/g, '') + (dec ? '.' + tail[1] : '')) * p;
      var s = (dec ? v.toFixed(dec) : String(Math.floor(v))).split('.');
      if (sep) s[0] = s[0].replace(/\\B(?=(\\d{3})+$)/g, sep);
      return s[0] + (dec ? n.charAt(n.length - dec - 1) + s[1] : '');
    });
  }
  function count(el, seconds) {
    if (!window.requestAnimationFrame) return;
    var items = [], nodes = texts(el), delay = (parseFloat(el.style.animationDelay) || 0) * 1000;
    for (var i = 0; i < nodes.length; i++) {
      if (!/\\d/.test(nodes[i].data)) continue;
      var it = { node: nodes[i], full: nodes[i].data, shown: countAt(nodes[i].data, 0) };
      it.node.nodeValue = it.shown;
      items.push(it);
    }
    if (!items.length) return;
    el.style.fontVariantNumeric = 'tabular-nums';
    function run() {
      var from = Date.now() + delay;
      function tick() {
        var p = Math.min(1, Math.max(0, (Date.now() - from) / (seconds * 1000))), busy = false;
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          if (it.over || it.node.nodeValue !== it.shown || !el.contains(it.node)) { it.over = true; continue; }
          it.shown = p >= 1 ? it.full : countAt(it.full, 1 - Math.pow(1 - p, 4));
          if (it.node.nodeValue !== it.shown) it.node.nodeValue = it.shown;
          busy = true;
        }
        if (p < 1 && busy) window.requestAnimationFrame(tick);
      }
      tick();
    }
    if (window.__stHold && window.__stOnGo) window.__stOnGo(run); else run();
  }
  function wheel(el, seconds, id) {
    var lines = el.textContent.split('\\n').filter(function (l) { return l.trim(); }), n = lines.length;
    if (n < 2 || n > 30) return;
    var delay = parseFloat(el.style.animationDelay) || 0, side = el.style.textAlign || 'left', css = '';
    function at(j, k) {
      var d = Math.max(-5, Math.min(5, j - k)), far = Math.abs(d), turn = d * 17 * Math.PI / 180;
      var lean = side === 'center' ? 0 : side === 'right' ? -1 : 1;
      return '{transform:translate(' + (lean * 4.3 * (Math.cos(turn) - 1)).toFixed(2) + 'em,' + (lean ? 4.3 * Math.sin(turn) : d * 1.25).toFixed(2)
        + 'em) rotate(' + (lean * d * 17) + 'deg) scale(' + (far ? 0.66 : 1) + ');opacity:'
        + (far === 0 ? 1 : far === 1 ? 0.5 : far === 2 ? 0.24 : far === 3 ? 0.08 : 0) + ';animation-timing-function:cubic-bezier(.5,0,.25,1.3)}';
    }
    var frag = document.createDocumentFragment(), size = document.createElement('div');
    size.style.visibility = 'hidden';
    size.textContent = '\\u00a0';
    frag.appendChild(size);
    for (var j = 0; j < n; j++) {
      var name = 'st-wheel-' + id + '-' + j, kf = '0%' + at(j, 0);
      for (var k = 1; k < n; k++) {
        kf += (100 * k / n).toFixed(3) + '%' + at(j, k - 1) + (100 * (k + 0.6) / n).toFixed(3) + '%' + at(j, k);
      }
      css += '@keyframes ' + name + '{' + kf + '100%' + at(j, n - 1) + '}';
      var line = document.createElement('div'), s = line.style;
      line.textContent = lines[j];
      s.position = 'absolute'; s.left = '0'; s.right = '0'; s.top = '0'; s.whiteSpace = 'nowrap';
      s.transformOrigin = (side === 'center' ? '50%' : side === 'right' ? '100%' : '0') + ' 50%';
      s.animationName = name; s.animationDuration = seconds + 's'; s.animationDelay = delay + 's';
      s.animationTimingFunction = 'linear'; s.animationFillMode = 'both';
      frag.appendChild(line);
    }
    var st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
    while (el.firstChild) el.removeChild(el.firstChild);
    el.appendChild(frag);
  }
  var els = document.querySelectorAll('[data-st-fx]');
  for (var i = 0; i < els.length; i++) {
    try {
      var type = els[i].getAttribute('data-st-fx'), secs = Number(els[i].getAttribute('data-st-fs')) || 0.5;
      if (type === 'count') count(els[i], secs); else if (type === 'wheel') wheel(els[i], secs, i); else split(els[i], type === 'letters', secs);
    } catch (e) { /* this element arrives whole */ }
  }
})();
</script>`;

module.exports = {
  isAcross,
  ENTRANCES, EXITS, EASINGS, DRIFTS, TEXT_FX, TEXT_KINDS, FX_SCRIPT,
  normalizeDrift, normalizeTextFx, driftCss, entranceEnd, keyframesCss,
};
