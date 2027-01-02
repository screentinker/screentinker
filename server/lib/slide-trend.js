'use strict';
/*
 * The `trend` element: a smooth line through a list of numbers ("12, 15, 14, 18"). The numbers are
 * a FIELD like any text, so a data source can supply them. Drawn on the server, like the QR, so it
 * is right even where the page's scripts never run.
 *
 * `wave` makes the line ripple gently. It is decoration on top of the real shape: small against the
 * line's own height, and off unless chosen.
 *
 * ⚠️ THE VIEWBOX IS IN cqw (hundredths of the slide's width), so the stroke is the same thickness on
 * every element and every screen without a unit an older engine lacks.
 * frontend/js/slide-motion.js draws the editor's copy; server/test/slide-motion.test.js compares them.
 */
/* The colour is validated by normalizeSlide; escaped here as well because this builds markup. */
const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MAX_POINTS = 60, STEPS = 48, STROKE = 0.35;

function trendValues(text) {
  return (String(text == null ? '' : text).match(/-?\d+(?:\.\d+)?/g) || []).slice(0, MAX_POINTS).map(Number).filter(Number.isFinite);
}

/** The line as an SVG path in a w by h box, or null when there are not two numbers to join. */
function trendPath(text, w, h, wave) {
  const v = trendValues(text);
  if (v.length < 2) return null;
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo;
  const pad = STROKE + (wave ? h * 0.14 : 0), tall = Math.max(0, h - pad * 2);
  const at = (i) => v[Math.min(v.length - 1, Math.max(0, i))];
  let d = '';
  for (let s = 0; s <= STEPS; s++) {
    const p = (s / STEPS) * (v.length - 1), i = Math.min(v.length - 2, Math.floor(p)), t = p - i;
    const a = at(i - 1), b = at(i), c = at(i + 1), e = at(i + 2);
    // Catmull-Rom, held to the data's own range so a curve never claims a value that is not there.
    const raw = 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - e) * t * t + (3 * b - a - 3 * c + e) * t * t * t);
    const y = span ? (hi - Math.min(hi, Math.max(lo, raw))) / span : 0.5;
    d += `${s ? 'L' : 'M'}${(STROKE + (s / STEPS) * (w - STROKE * 2)).toFixed(2)} ${(pad + y * tall).toFixed(2)}`;
  }
  return d;
}

/* `stroke` is a colour normalizeSlide has already validated. */
function trendSvg(text, w, h, stroke, wave) {
  const d = trendPath(text, w, h, wave);
  if (!d) return null;
  return `<svg viewBox="0 0 ${+w.toFixed(3)} ${+h.toFixed(3)}" preserveAspectRatio="none" style="width:100%;height:100%;display:block;overflow:visible">`
    + `<path${wave ? ' data-st-wave="1"' : ''} d="${d}" fill="none" stroke="${escapeHtml(stroke)}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/* A constant. Ripples every marked path around the shape the server drew; 30 updates a second is
 * smooth for a slow wave and leaves a TV's processor time for everything else on the slide. */
const WAVE_SCRIPT = `<script>
(function () {
  if (!window.requestAnimationFrame) return;
  var paths = document.querySelectorAll('[data-st-wave]'), lines = [];
  for (var i = 0; i < paths.length; i++) {
    var nums = (paths[i].getAttribute('d') || '').match(/-?[\\d.]+/g) || [], pts = [];
    for (var j = 0; j + 1 < nums.length; j += 2) pts.push([Number(nums[j]), Number(nums[j + 1])]);
    var box = (paths[i].parentNode.getAttribute('viewBox') || '').split(' ');
    if (pts.length > 1) lines.push({ el: paths[i], pts: pts, w: Number(box[2]) || 1, amp: (Number(box[3]) || 0) * 0.13, at: i * 2 });
  }
  function run() {
    var from = Date.now(), last = 0;
    function tick() {
      window.requestAnimationFrame(tick);
      var now = Date.now();
      if (now - last < 30) return;
      last = now;
      var t = (now - from) / 1000, grow = Math.min(1, t);
      for (var i = 0; i < lines.length; i++) {
        var l = lines[i], d = '';
        for (var j = 0; j < l.pts.length; j++) {
          var p = l.pts[j], y = p[1] + l.amp * grow * Math.sin(p[0] / l.w * 9 + l.at - t * 2.2);
          d += (j ? 'L' : 'M') + p[0].toFixed(2) + ' ' + y.toFixed(2);
        }
        l.el.setAttribute('d', d);
      }
    }
    tick();
  }
  if (!lines.length) return;
  if (window.__stHold && window.__stOnGo) window.__stOnGo(run); else run();
})();
</script>`;

module.exports = { trendValues, trendPath, trendSvg, WAVE_SCRIPT, STROKE };
