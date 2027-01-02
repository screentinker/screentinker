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
  return moves.join('') + drifts.join('');
}

/* Seconds after the slide appears that an element has fully arrived: entranceEnd on the server. */
export function entranceEnd(e) {
  const m = e && e.motion && e.motion.animation !== 'none' ? e.motion : null;
  const end = m ? m.delay + m.duration : 0;
  const fx = e && e.text_fx;
  if (!fx) return end;
  if (fx.type === 'count') return Math.max(end, (m ? m.delay : 0) + fx.spread);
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
