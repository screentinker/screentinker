/*
 * The slide editor's preview of the bigger moves (server/lib/slide-motion.js): keyframes, text that
 * arrives in pieces, numbers that count, and the camera drift. What plays here has to be what a
 * screen plays, so a change to one file is a change to both (server/test/slide-motion.test.js
 * compares them).
 *
 * The one difference is the unit. On a screen the slide is the whole viewport; here it is a stage
 * inside a page, so distances are cqw/cqh against the stage.
 */
const MOVES = {
  flyL: ['st-fly-l', 'opacity:0; transform:translateX(-75cqw) skewX(14deg)'],
  flyR: ['st-fly-r', 'opacity:0; transform:translateX(75cqw) skewX(-14deg)'],
  flyU: ['st-fly-u', 'opacity:0; transform:translateY(75cqh)'],
  flyD: ['st-fly-d', 'opacity:0; transform:translateY(-75cqh)'],
  spin: ['st-spin', 'opacity:0; transform:scale(2.6) rotate(-28deg)'],
  flip: ['st-flip', 'opacity:0; transform:perspective(90cqw) rotateX(-100deg)'],
  pop: ['st-pop', 'opacity:0; transform:scale(.2)'],
  iris: ['st-iris', 'clip-path:circle(0 at 50% 50%)', 'clip-path:circle(75% at 50% 50%)'],
  sweep: ['st-sweep', 'clip-path:circle(0 at 100% 0)', 'clip-path:circle(150% at 100% 0)'],
};
// Right across the slide, in at one side and out at the other (--st-x: the element's left edge, in percent).
const ACROSS = {
  crossR: ['st-cross-r', 'transform:translateX(calc(-100% - var(--st-x,0) * 1cqw))', 'transform:translateX(calc((100 - var(--st-x,0)) * 1cqw))'],
  crossL: ['st-cross-l', 'transform:translateX(calc((100 - var(--st-x,0)) * 1cqw))', 'transform:translateX(calc(-100% - var(--st-x,0) * 1cqw))'],
};
const EXIT_HIDDEN = {
  flyU: 'opacity:0; transform:translateY(-75cqh)',
  flyD: 'opacity:0; transform:translateY(75cqh)',
  flip: 'opacity:0; transform:perspective(90cqw) rotateX(100deg)',
};
const DRIFTS = {
  in: ['st-drift-in', 'transform:scale(1)', 'transform:scale(1.25)'],
  out: ['st-drift-out', 'transform:scale(1.25)', 'transform:scale(1)'],
  left: ['st-drift-l', 'transform:scale(1.16) translateX(5%)', 'transform:scale(1.16) translateX(-5%)'],
  right: ['st-drift-r', 'transform:scale(1.16) translateX(-5%)', 'transform:scale(1.16) translateX(5%)'],
};
const REST = 'opacity:1; transform:none';

export const EASING_CSS = {
  'ease-out': 'ease-out', 'ease-in': 'ease-in', 'ease-in-out': 'ease-in-out', linear: 'linear',
  soft: 'cubic-bezier(.2,.8,.2,1)', swoosh: 'cubic-bezier(.16,1,.3,1)', overshoot: 'cubic-bezier(.34,1.56,.64,1)',
};

export function motionCss() {
  const moves = Object.entries(MOVES).map(([k, [name, hidden, rest = REST]]) => `
    #stage.playing > div[data-anim="${k}"] { --kf:${name} }
    #stage.exiting > div[data-exit="${k}"] { --xkf:${name}-out }
    @keyframes ${name} { from { ${hidden} } to { ${rest} } }
    @keyframes ${name}-out { from { ${rest} } to { ${EXIT_HIDDEN[k] || hidden} } }`);
  const drifts = Object.entries(DRIFTS).map(([k, [name, from, to]]) => `
    #stage.playing [data-drift="${k}"] { animation:${name} 24s linear infinite alternate }
    @keyframes ${name} { from { ${from} } to { ${to} } }`);
  const across = Object.entries(ACROSS).map(([k, [name, from, to]]) => `
    #stage.playing > div[data-anim="${k}"] { --kf:${name} }
    @keyframes ${name} { from { ${from} } to { ${to} } }`);
  return moves.join('') + drifts.join('') + across.join('');
}

/* The trend line, as lib/slide-trend.js draws it. w and h are in hundredths of the slide's width. */
export const TREND_STROKE = 0.35;
export function trendPath(text, w, h, wave) {
  const v = (String(text ?? '').match(/-?\d+(?:\.\d+)?/g) || []).slice(0, 60).map(Number).filter(Number.isFinite);
  if (v.length < 2) return null;
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo;
  const pad = TREND_STROKE + (wave ? h * 0.14 : 0), tall = Math.max(0, h - pad * 2);
  const at = (i) => v[Math.min(v.length - 1, Math.max(0, i))];
  let d = '';
  for (let s = 0; s <= 48; s++) {
    const p = (s / 48) * (v.length - 1), i = Math.min(v.length - 2, Math.floor(p)), t = p - i;
    const a = at(i - 1), b = at(i), c = at(i + 1), e = at(i + 2);
    const raw = 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - e) * t * t + (3 * b - a - 3 * c + e) * t * t * t);
    const y = span ? (hi - Math.min(hi, Math.max(lo, raw))) / span : 0.5;
    d += `${s ? 'L' : 'M'}${(TREND_STROKE + (s / 48) * (w - TREND_STROKE * 2)).toFixed(2)} ${(pad + y * tall).toFixed(2)}`;
  }
  return d;
}

/* Seconds after the slide appears that an element has fully arrived: entranceEnd on the server. */
export function entranceEnd(e) {
  const m = e && e.motion && e.motion.animation !== 'none' ? e.motion : null;
  const end = m ? m.delay + m.duration : 0;
  const fx = e && e.text_fx;
  if (!fx) return end;
  if (fx.type === 'count' || fx.type === 'wheel') return Math.max(end, (m ? m.delay : 0) + fx.spread);
  return m ? end + fx.spread : 0;
}

// Scripts whose letters join or carry marks move by word, as on a screen.
const JOINED = /[\u0300-\u036f\u0590-\u0dff\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff\u200d\ufb1d-\ufdff\ufe00-\ufeff]/;

function pieceOf(text) {
  const s = document.createElement('span');
  s.style.cssText = 'display:inline-block;white-space:pre';
  if (text) s.textContent = text;
  return s;
}

function splitInto(node, byLetter) {
  const all = node.textContent;
  if (all.split(/\s+/).length > 80) return [];
  const letters = byLetter && !JOINED.test(all) && all.length <= 160;
  const pieces = [], frag = document.createDocumentFragment();
  for (const part of all.split(/(\s+)/)) {
    if (!part) continue;
    if (/^\s+$/.test(part)) { frag.append(part); continue; }
    const word = pieceOf(letters ? '' : part);
    if (letters) for (const ch of Array.from(part)) { const c = pieceOf(ch); word.append(c); pieces.push(c); }
    else pieces.push(word);
    frag.append(word);
  }
  node.replaceChildren(frag);
  return pieces;
}

const countAt = (text, p) => text.replace(/\d+(?:[.,\u00a0\u202f]\d+)*/g, (n) => {
  if (/^0\d/.test(n)) return n;
  const groups = n.split(/[.,\u00a0\u202f]/), tail = /[.,](\d+)$/.exec(n);
  const thousands = groups.length > 1 && groups.slice(1).every((g) => g.length === 3);
  const dec = tail && !thousands ? tail[1].length : 0;
  const whole = dec ? n.slice(0, -dec - 1) : n, sep = (/[^\d]/.exec(whole) || [''])[0];
  const v = Number(whole.replace(/[^\d]/g, '') + (dec ? `.${tail[1]}` : '')) * p;
  const s = (dec ? v.toFixed(dec) : String(Math.floor(v))).split('.');
  if (sep) s[0] = s[0].replace(/\B(?=(\d{3})+$)/g, sep);
  return s[0] + (dec ? n.charAt(n.length - dec - 1) + s[1] : '');
});

/* The scrolling list: the same keyframes FX_SCRIPT builds on a screen (wheel in lib/slide-motion.js). */
function wheel(node, seconds, delay, id) {
  const lines = node.textContent.split('\n').filter((l) => l.trim()), n = lines.length;
  if (n < 2 || n > 30) return null;
  const at = (j, k) => {
    const d = Math.max(-5, Math.min(5, j - k)), far = Math.abs(d), turn = (d * 17 * Math.PI) / 180;
    const x = lean * 4.3 * (Math.cos(turn) - 1), y = lean ? 4.3 * Math.sin(turn) : d * 1.25;
    return `{transform:translate(${x.toFixed(2)}em,${y.toFixed(2)}em) rotate(${lean * d * 17}deg) scale(${far ? 0.66 : 1});opacity:${[1, 0.5, 0.24, 0.08][far] || 0};animation-timing-function:cubic-bezier(.5,0,.25,1.3)}`;
  };
  const side = getComputedStyle(node).textAlign, lean = side === 'center' ? 0 : side === 'right' ? -1 : 1, origin = side === 'center' ? '50%' : side === 'right' ? '100%' : '0';
  const size = document.createElement('div');
  size.style.visibility = 'hidden';
  size.textContent = '\u00a0';
  let css = '';
  const kids = lines.map((text, j) => {
    const name = `st-wheel-${id}-${j}`;
    let kf = `0%${at(j, 0)}`;
    for (let k = 1; k < n; k++) kf += `${((100 * k) / n).toFixed(3)}%${at(j, k - 1)}${((100 * (k + 0.6)) / n).toFixed(3)}%${at(j, k)}`;
    css += `@keyframes ${name}{${kf}100%${at(j, n - 1)}}`;
    const line = document.createElement('div');
    line.textContent = text;
    line.style.cssText = `position:absolute;left:0;right:0;top:0;white-space:nowrap;transform-origin:${origin} 50%;animation:${name} ${seconds}s linear ${delay}s both`;
    return line;
  });
  const st = document.createElement('style');
  st.textContent = css;
  document.head.append(st);
  node.replaceChildren(size, ...kids);
  return st;
}

/*
 * Plays the text effects on the painted stage, then puts every element's own nodes back, so the
 * canvas is plain editable text again. Call the returned function to stop early (a repaint or a
 * second Play while one runs).
 */
export function playTextFx(stage, elements) {
  const undo = [], timers = [];
  let stopped = false;
  const stop = () => { if (stopped) return; stopped = true; timers.forEach(clearTimeout); undo.forEach((f) => f()); };
  let last = 0;
  // Trend lines that ripple do so for a few seconds, then rest on their real shape.
  const waves = [...stage.querySelectorAll('path[data-st-wave]')].map((el, i) => {
    const d = el.getAttribute('d'), n = d.match(/-?[\d.]+/g).map(Number), box = el.parentNode.viewBox.baseVal;
    return { el, d, n, w: box.width, amp: box.height * 0.13, at: i * 2 };
  });
  if (waves.length) {
    last = 4;
    const from = performance.now();
    undo.push(() => waves.forEach((l) => l.el.setAttribute('d', l.d)));
    const tick = () => {
      if (stopped) return;
      const t = (performance.now() - from) / 1000, grow = Math.min(1, t, Math.max(0, 4 - t));
      waves.forEach((l) => {
        let d = '';
        for (let j = 0; j < l.n.length; j += 2) d += `${j ? 'L' : 'M'}${l.n[j].toFixed(2)} ${(l.n[j + 1] + l.amp * grow * Math.sin((l.n[j] / l.w) * 9 + l.at - t * 2.2)).toFixed(2)}`;
        l.el.setAttribute('d', d);
      });
      requestAnimationFrame(tick);
    };
    tick();
  }
  elements.forEach((e, i) => {
    const fx = e.text_fx, node = fx && stage.querySelector(`[data-ei="${i}"]`);
    if (!node) return;
    const own = [...node.childNodes], m = e.motion && e.motion.animation !== 'none' ? e.motion : null;
    const delay = m ? m.delay : 0;
    last = Math.max(last, entranceEnd(e));
    if (fx.type === 'count') {
      const full = node.textContent, from = performance.now() + delay * 1000;
      undo.push(() => node.replaceChildren(...own));
      const tick = () => {
        if (stopped) return;
        const p = Math.min(1, Math.max(0, (performance.now() - from) / (fx.spread * 1000)));
        node.textContent = p >= 1 ? full : countAt(full, 1 - (1 - p) ** 4);
        if (p < 1) requestAnimationFrame(tick);
      };
      tick();
      return;
    }
    if (fx.type === 'wheel') {
      const st = wheel(node, fx.spread, delay, i);
      if (st) undo.push(() => { st.remove(); node.replaceChildren(...own); });
      return;
    }
    if (!m) return;
    const pieces = splitInto(node, fx.type === 'letters');
    if (!pieces.length) return;
    const kf = getComputedStyle(node).animationName;
    pieces.forEach((p, k) => {
      const at = delay + (pieces.length > 1 ? (fx.spread * k) / (pieces.length - 1) : 0);
      p.style.animation = `${kf} ${m.duration}s ${EASING_CSS[m.easing] || 'ease-out'} ${at.toFixed(3)}s both`;
    });
    node.style.animationName = 'none';
    undo.push(() => { node.replaceChildren(...own); });
  });
  if (undo.length) timers.push(setTimeout(stop, (last + 0.3) * 1000));
  return stop;
}
