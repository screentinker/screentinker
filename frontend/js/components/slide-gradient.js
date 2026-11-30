/*
 * A slide panel's fill in the editor: solid, or a gradient between two colours.
 *
 * ⚠️ THE EDITOR'S HALF OF lib/slide-render.js fillCss — it must produce the same CSS, or the stage
 * shows a panel the screens never will. server/test/slide-gradient.test.js renders both from the
 * same inputs and compares them string for string. The reasons the CSS is shaped the way it is
 * (rgba not #RRGGBBAA, a solid fallback first, no newer gradient syntax) are written up there,
 * next to the renderer; they come from the oldest engines players run on, not from this editor.
 *
 * Works on the STORED shape: `style.color` is the start colour, `style.gradient` is
 * `{ type, color, angle, start_opacity, end_opacity }` or absent for a solid panel.
 */

export const GRADIENT_TYPES = ['linear', 'radial'];

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const clamp = (v, lo, hi, dflt) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
};

function hexRgb(hex) {
  let h = String(hex).slice(1);
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

/* The same bounds the renderer applies, so a value the editor holds is one it will render. */
export function normalizeGradient(g) {
  if (!g || typeof g !== 'object' || !GRADIENT_TYPES.includes(g.type)) return null;
  const c = typeof g.color === 'string' ? g.color.trim() : '';
  return {
    type: g.type,
    color: HEX.test(c) ? c : '#000000',
    angle: Math.round(clamp(g.angle, 0, 359, 180)),
    from: clamp(g.start_opacity, 0, 1, 1),
    to: clamp(g.end_opacity, 0, 1, 1),
  };
}

function mix(start, g, t) {
  const c1 = hexRgb(start), c2 = hexRgb(g.color);
  const a = g.from + (g.to - g.from) * t;
  if (a <= 0) return { rgb: c1, a: 0 };
  return { rgb: c1.map((v, i) => Math.round((v * g.from * (1 - t) + c2[i] * g.to * t) / a)), a };
}

const rgba = (p) => `rgba(${p.rgb.join(',')},${Math.round(p.a * 1000) / 1000})`;

/* CSS declarations (without the trailing `;`) for a panel whose stored style is `style`. */
export function fillCss(style) {
  const s = style || {};
  const g = normalizeGradient(s.gradient);
  if (!g || !HEX.test(String(s.color || '').trim())) return [`background:${s.color}`];
  const start = s.color.trim();
  const from = rgba({ rgb: hexRgb(start), a: g.from });
  const to = rgba({ rgb: hexRgb(g.color), a: g.to });
  return [
    `background:${rgba(mix(start, g, 0.5))}`,
    g.type === 'radial'
      ? `background:radial-gradient(${from},${to})`
      : `background:linear-gradient(${g.angle}deg,${from},${to})`,
  ];
}
