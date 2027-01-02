'use strict';

/*
 * Slide widgets: a template joined to a record, at render time.
 *
 * ⚠️ THE ONE THING THIS FILE EXISTS TO DO: keep the changeable text OUT of the layout.
 *
 * Every other widget in this codebase bakes its content into `config.html` and re-emits the whole
 * document on every edit. That is fine for a clock. It is fatal for a slide somebody comes back to
 * three months later to change a number, because there is no route back to the form — the HTML IS
 * the record, and it has already lost which parts were fields.
 *
 * Fifteen signage products were surveyed before this was written and not one of them makes the
 * changeable text part of the template. Scala has template variables bound to a CMS record;
 * Appspace pairs `schema.json` with `model.json`; Xibo deliberately keeps widget HTML and widget
 * data in SEPARATE files so a data change never rebuilds the layout. The single vendor that does
 * what ScreenTinker does today is the one where editing later genuinely breaks.
 *
 * So: `config.template` is a VIEW — geometry, style, motion, and a `slot` name per element.
 * `config.fields` is a RECORD — `{ slot: value }`. They meet here and nowhere else. Editing a
 * headline writes one string into `fields` and bumps the widget's rev; the template is untouched,
 * which is what makes the round trip possible at all.
 *
 * ⚠️ EVERYTHING IS BOUNDED, because all of it lands in an HTML document. Values are clamped to
 * ranges and allowlists rather than sanitised in place: an out-of-range number becomes the nearest
 * legal one, an unknown enum becomes the default, and unknown keys are dropped entirely. A slide is
 * authored by a workspace editor and rendered into a sandboxed iframe, but "it is only staff" is
 * not a security model, and a 40,000-character headline is a layout attack whoever typed it.
 */

/*
 * #1277: the element and text field bounds come from lib/slide-limits.js, with the media bound
 * (lib/slide-media.js), so the three move together. These are the CEILING (the largest preset),
 * not the instance's SLIDE_MAX_ELEMENTS: the instance limit is enforced when a slide is written,
 * and normalizing to the ceiling means lowering it never cuts a slide that is already saved or
 * published.
 */
const SLIDE_LIMITS = require('./slide-limits');
const MAX_ELEMENTS = SLIDE_LIMITS.CEILING.elements;
// Video decoders a slide may ask for, the background video included (see the 'video' render branch).
const MAX_SLIDE_VIDEOS = 2;
const MAX_FIELD_CHARS = 2000;
const MAX_FIELDS = SLIDE_LIMITS.CEILING.fields;
// A value a visibility condition reads is compared, never shown: a date, a number, a status word.
const MAX_VIS_VALUE = 500;

/*
 * The entrance vocabulary, as CSS keyframe names.
 *
 * ⚠️ CSS ONLY, AND THAT IS A PLATFORM DECISION RATHER THAN A STYLISTIC ONE. BrightSign's
 * `nodejs_enabled` breaks CommonJS-first UMD modules silently — it has already cost this project
 * transitions, dayparting, mute and video-wall geometry. A JavaScript motion library is exactly
 * that shape of dependency, and its failure mode is a BLANK slide. A keyframe that a player does
 * not understand leaves the element simply present, correctly laid out, which is the only
 * acceptable way for motion to fail on a wall.
 */
const motionFx = require('./slide-motion');
const trendLib = require('./slide-trend');
const ANIMATIONS = Object.freeze({
  fade:   'st-fade',
  slideL: 'st-slide-l',
  slideR: 'st-slide-r',
  slideU: 'st-slide-u',
  slideD: 'st-slide-d',
  zoom:   'st-zoom',
  wipe:   'st-wipe',
  ...motionFx.ENTRANCES,
});

/*
 * The exits, one per entrance and named after it: an element that slid in from the left slides
 * out to the left. Their own keyframes rather than the entrance's played in reverse — reversing
 * also reverses the easing, so "accelerate" would visibly decelerate.
 */
const EXIT_ANIMATIONS = Object.freeze({
  fade:   'st-fade-out',
  slideL: 'st-slide-l-out',
  slideR: 'st-slide-r-out',
  slideU: 'st-slide-u-out',
  slideD: 'st-slide-d-out',
  zoom:   'st-zoom-out',
  wipe:   'st-wipe-out',
  ...motionFx.EXITS,
});

const EASINGS = Object.freeze({
  'ease-out': 'ease-out',
  'ease-in': 'ease-in',
  'ease-in-out': 'ease-in-out',
  'linear': 'linear',
  'soft': 'cubic-bezier(.2,.8,.2,1)',
  ...motionFx.EASINGS,
});

/*
 * ⚠️ FONTS ARE BUNDLED NOW, so this is no longer a request and a hope.
 *
 * It used to be: four generic stacks, each ending in a keyword, because there was no font pipeline
 * anywhere in the product and the named face was whatever the panel happened to have. Five SIL OFL
 * families now ship with the server (lib/slide-fonts.js) and are served from /fonts, so a slide
 * renders the same on Android, Tizen, BrightSign and a browser.
 *
 * The generic names still resolve — see ALIASES there. Slides authored before this exist on real
 * screens and must not silently reset.
 */
const slideFonts = require('./slide-fonts');
const { FIX_HOUR_CYCLE_JS } = require('./hour-cycle');
const { SCREEN_LOCALE_JS } = require('./screen-locale');
const slideVis = require('./slide-visibility');
const slideTap = require('./slide-tap');

/*
 * ⚠️ FOUR FLAGS, AND `text` AND `glyphs` ARE NOT THE SAME QUESTION.
 *
 *   text   — reads `fields[slot]`, so the kind takes part in the template/record split.
 *   glyphs — puts characters on screen, so an @font-face must be emitted for its family.
 *   live   — the ticking behaviour LIVE_SCRIPT implements for it, or null if it is static.
 *   config — needs setup beyond geometry (a QR payload, a countdown target).
 *
 * `text` and `glyphs` used to be ONE flag, and that was correct only while every kind that showed
 * words also got them from a field. A clock shows words and reads no field; a QR reads a field and
 * shows no words. Collapsing them again drops the font for a clock — which renders it in whatever
 * face the panel happens to have, the exact "different on every screen" failure the bundled font
 * set exists to end — or emits a face for a QR that has nothing to set in it.
 *
 * `config` is what keeps these kinds out of the vocabulary offered to the AI slide generator
 * (routes/ai.js): it can invent a headline, but it cannot invent a URL to encode or a date to count
 * down to, and a kind it cannot fill would come back configured with defaults nobody asked for.
 */
const KINDS = Object.freeze({
  head:      { text: true,  glyphs: true,  live: null,        config: false },
  body:      { text: true,  glyphs: true,  live: null,        config: false },
  stat:      { text: true,  glyphs: true,  live: null,        config: false },
  image:     { text: false, glyphs: false, live: null,        config: false },
  // A muted, looping clip placed like a photo. `config: true` keeps it away from the AI generator:
  // it cannot pick a video any more than it can pick a URL (routes/ai.js already drops 'image').
  video:     { text: false, glyphs: false, live: null,        config: true  },
  rule:      { text: false, glyphs: false, live: null,        config: false },
  box:       { text: false, glyphs: false, live: null,        config: false },
  // The payload is a FIELD, so the URL behind a QR can be changed later without rebuilding the
  // layout — the same reason a headline is a field. It draws no glyphs of its own.
  qr:        { text: true,  glyphs: false, live: null,        config: true  },
  clock:     { text: false, glyphs: true,  live: 'clock',     config: true  },
  date:      { text: false, glyphs: true,  live: 'date',      config: true  },
  // The field is the message shown once the target passes ("Doors open", "We are closed").
  countdown: { text: true,  glyphs: true,  live: 'countdown', config: true  },
  /*
   * ⚠️ A PICTURE OF WORDS, AND THE WORDS ARE STILL A FIELD.
   *
   * Lettering is generated artwork — brush script, painted type, the things no bundled font can do
   * — so what lands on the slide is an image. The obvious implementation stops there, and it
   * quietly breaks the one promise this file opens by making: that the changeable text stays OUT of
   * the layout, so somebody can come back in three months and change a number.
   *
   * So the words this artwork DEPICTS stay in `fields[slot]`, exactly as a headline's do. They are
   * the record: the editor shows them, a regenerate reads them, and they are emitted as the image's
   * alt text — which means a slide whose headline is a picture is still readable to anything that
   * cannot see it. What is lost is only that editing the words needs the artwork remade, and the
   * editor can say so, rather than the words simply ceasing to exist.
   *
   * glyphs is false: it draws no text of its own, so it needs no @font-face.
   */
  lettering: { text: true,  glyphs: false, live: null,        config: true  },
  // A line through the numbers in its field (lib/slide-trend.js). It shows no characters.
  trend:     { text: true,  glyphs: false, live: null,        config: true  },
});

const clamp = (v, lo, hi, dflt) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
};

/*
 * ⚠️ A COLOUR IS SIX OR THREE HEX DIGITS OR IT IS THE DEFAULT.
 *
 * Not a CSS colour parser. This value is interpolated into a style attribute, and the set of
 * strings CSS accepts there is far larger than the set that is safe to concatenate — `url(...)`,
 * `expression(...)` and anything carrying a `;` or a `}` all live in it. An allowlist of hex is
 * everything a slide editor needs to emit and nothing it does not.
 */
function color(v, dflt) {
  // Tested and returned as the SAME value, so the allowlist visibly covers what is emitted.
  const s = typeof v === 'string' ? v.trim() : '';
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s) ? s : dflt;
}

/*
 * A panel's fill can run between two colours, as a rectangle can in most signage editors: a band
 * that fades out over a video, a vignette, a lit edge.
 *
 * Stored as `style.gradient = { type, color, angle, start_opacity, end_opacity }` next to the
 * panel's own `style.color`, which stays the START colour — so a deck saved before this existed,
 * or one that turns the gradient off again, is simply a solid panel in that colour.
 *
 * ⚠️ THE OUTPUT IS RESTRICTED TO CSS EVERY PLAYER'S ENGINE HAS. Slides are drawn by whatever web
 * engine the panel has — Android System WebView back to Android 7, Fire OS, Tizen 4 (Chromium 56),
 * webOS, Vega, BrightSign, QtWebEngine, and the headless Chromium that rasters for Roku. So:
 *   - unprefixed `linear-gradient(<n>deg, …)` / `radial-gradient(…)`: Chromium 26 and later;
 *   - alpha as `rgba()`, NEVER `#RRGGBBAA`, which Chromium only reads from 62 — on a Tizen 4 panel
 *     the whole declaration would be dropped;
 *   - no `conic-gradient` (69), no `in oklab` interpolation (111), no colour-stop positions;
 *   - a fade to "nothing" is the same colour at alpha 0, not `transparent`, so no engine can
 *     interpolate through grey;
 *   - and a plain `background:rgba(…)` BEFORE it, the mix at the midpoint. An engine that rejects
 *     the gradient keeps that declaration, so the worst case is a solid panel, never a missing one.
 */
const GRADIENT_TYPES = Object.freeze(['linear', 'radial']);

function gradient(g) {
  if (!g || typeof g !== 'object' || !GRADIENT_TYPES.includes(g.type)) return null;
  return {
    type: g.type,
    color: color(g.color, '#000000'),
    // CSS degrees: 0 runs to the top, 90 to the right, 180 (the CSS default) to the bottom.
    angle: Math.round(clamp(g.angle, 0, 359, 180)),
    from: clamp(g.start_opacity, 0, 1, 1),
    to: clamp(g.end_opacity, 0, 1, 1),
  };
}

function hexRgb(hex) {
  let h = String(hex).slice(1);
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

/*
 * The paint at position `t` (0 = start, 1 = end) of a gradient from `start` to `g.color`, as
 * { rgb, a }. Premultiplied, which is how CSS interpolates: a fade from red to transparent green
 * stays red as it thins out, it does not pass through brown.
 */
function gradientMix(start, g, t) {
  const c1 = hexRgb(start), c2 = hexRgb(g.color);
  const k = Math.min(1, Math.max(0, t));
  const a = g.from + (g.to - g.from) * k;
  if (a <= 0) return { rgb: c1, a: 0 };
  const rgb = c1.map((v, i) => Math.round((v * g.from * (1 - k) + c2[i] * g.to * k) / a));
  return { rgb, a };
}

/*
 * The paint of a gradient panel `w` x `h` at offset (dx, dy) from its centre, in any units that
 * keep the panel's real proportions. The accessibility check uses it to read the colour actually
 * behind a line of text, which on a gradient is not the panel's `color`.
 *
 * Linear follows the CSS gradient line: through the centre at `angle`, long enough that its ends
 * touch the corners. Radial is CSS's default shape, `ellipse farthest-corner at center`.
 */
function gradientPaint(start, g, w, h, dx, dy) {
  let t;
  if (g.type === 'radial') {
    const rx = (w / 2) * Math.SQRT2, ry = (h / 2) * Math.SQRT2;
    t = rx > 0 && ry > 0 ? Math.hypot(dx / rx, dy / ry) : 0;
  } else {
    const r = (g.angle * Math.PI) / 180;
    const sx = Math.sin(r), sy = -Math.cos(r);
    const len = Math.abs(w * sx) + Math.abs(h * sy);
    t = len > 0 ? (dx * sx + dy * sy) / len + 0.5 : 0.5;
  }
  return gradientMix(start, g, t);
}

const rgba = (p) => `rgba(${p.rgb.join(',')},${Math.round(p.a * 1000) / 1000})`;

/* The CSS declarations for a panel's fill. `g` is the normalized gradient, or null for solid. */
function fillCss(start, g) {
  if (!g) return [`background:${start}`];
  const from = rgba({ rgb: hexRgb(start), a: g.from });
  const to = rgba({ rgb: hexRgb(g.color), a: g.to });
  return [
    `background:${rgba(gradientMix(start, g, 0.5))}`,
    g.type === 'radial'
      ? `background:radial-gradient(${from},${to})`
      : `background:linear-gradient(${g.angle}deg,${from},${to})`,
  ];
}

/*
 * A URL, made safe to sit inside a CSS `url(...)`.
 *
 * ⚠️ escapeHtml IS NOT ENOUGH HERE, and a mutation run proved it. That function escapes the five
 * HTML characters; none of `; ( ) '` are among them. So a value containing `);…` closes the url(),
 * ends the declaration and appends declarations of its own — this rendered as
 * `url(https://x/a.jpg);position:fixed;width:300vw;height:300vh)` on a real call.
 *
 * That value is REACHABLE: resolveImage returns content.remote_url for remote content, and a remote
 * URL is typed by an operator. The damage is bounded — a style attribute is a declaration list, not
 * a rule block, so `}` buys nothing and the slide is a sandboxed iframe either way — but it is
 * somebody else's element being restyled by a string, which is not a thing to leave working.
 *
 * Percent-encoding is used rather than quoting because it is valid inside a URL, so a legitimate
 * address survives it unchanged while the characters that matter to CSS cannot appear at all.
 */
function cssUrl(url) {
  return String(url == null ? '' : url).replace(/[()'"\\;\s]/g, (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'));
}

/*
 * Right-to-left text (Arabic, Hebrew, Persian, Urdu) on a screen. The element keeps its own
 * text-align; dir="auto" only lets the browser order the characters, so a sentence ending in "!"
 * or a number reads correctly instead of having its punctuation jump to the wrong end. Added only
 * when the text has right-to-left letters (or a live element is set to such a locale), so every
 * slide without them renders byte-for-byte as before. Returns a fixed literal, never input.
 */
const RTL_CHARS = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const RTL_LOCALE = /^(ar|he|iw|fa|ur|ps|sd|ug|yi|ckb|dv)(-|_|$)/i;
function rtlDirAttr(text, locale) {
  if ((typeof text === 'string' && RTL_CHARS.test(text)) || (typeof locale === 'string' && RTL_LOCALE.test(locale))) return ' dir="auto"';
  return '';
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// #940: the kinds whose picture may come from a data source field (lib/data-sources/images.js).
const IMAGE_DS_KINDS = new Set(['image', 'lettering']);
const dsImages = require('./data-sources/images');

/** A slot name — the join key between template and record. */
const SLOT_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
/* An element group id (editor only): short, and safe anywhere it is echoed. */
const GROUP_RE = /^[A-Za-z0-9_-]{1,40}$/;
/* `W:H`, both small positive integers. Matched rather than checked against slide-deck's ASPECTS
 * list so this module keeps no dependency on the deck editor's menu: a shape the editor stops
 * offering must still render on the panels that already have it. */
const ASPECT_RE = /^\d{1,2}:\d{1,2}$/;

/* ============ per-kind configuration: clock, date, countdown, qr ============ */

/*
 * ⚠️ ALLOWLISTS, NOT FORMAT STRINGS.
 *
 * The obvious design is to let an operator type a strftime-ish pattern and hand it to the player.
 * That makes the pattern operator-controlled data flowing into a formatter, which is a much larger
 * surface than this feature needs — and it is unnecessary, because the set of ways a signage screen
 * should show a time is small and known. A fixed vocabulary means the renderer interpolates a value
 * it chose itself, and the script in the page switches on it rather than interpreting it.
 */
const CLOCK_FORMATS = Object.freeze({ '24': 1, '24s': 1, '12': 1, '12s': 1 });
const DATE_FORMATS = Object.freeze({ long: 1, short: 1, numeric: 1, weekday: 1 });
const QR_EC = Object.freeze({ L: 1, M: 1, Q: 1, H: 1 });

/*
 * How a photo sits in its box.
 *
 * ⚠️ `contain` EXISTS FOR CUT-OUTS, and without it they are unusable. `cover` fills the box and
 * crops whatever does not fit, which is right for a photograph used as a panel — and wrong for an
 * object with transparency around it, because the crop slices the object itself. Measured: a
 * generated pumpkin laid into a 34x62 box lost its bottom third, and it looks like a bad
 * photograph rather than a setting anybody would think to change.
 */
const IMAGE_FITS = Object.freeze({ cover: 1, contain: 1 });

/*
 * An IANA zone name, structurally. Deliberately NOT a list of the ~600 real ones: that list moves
 * (zones are added and renamed by the tzdb), and a stale copy here would refuse a zone the panel
 * actually supports. Structure is checked so nothing strange reaches an attribute; whether the zone
 * EXISTS is answered by the platform, where Intl throws and the script falls back to local time.
 */
const TZ_RE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/;
/** A BCP-47 tag, structurally, for the same reason. */
const LOCALE_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;

const pick = (table, v, dflt) =>
  (typeof v === 'string' && Object.prototype.hasOwnProperty.call(table, v)) ? v : dflt;
const matchOr = (re, v, max, dflt) =>
  (typeof v === 'string' && v.length <= max && re.test(v)) ? v : dflt;

/**
 * A countdown target, as epoch milliseconds.
 *
 * ⚠️ MILLISECONDS, AND NEVER SECONDS. Accepting both means guessing which one a bare number is, and
 * the guess is wrong for every target before 1970-01-01 in one direction and every target after
 * 1970-01-21 in the other. An ISO string is accepted because that is what a date input emits, and
 * it carries its own offset so there is nothing to infer.
 */
const MAX_INSTANT = Date.UTC(2200, 0, 1);
function instant(v) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' ? Date.parse(v) : NaN);
  if (!Number.isFinite(n) || n < 0 || n > MAX_INSTANT) return null;
  return Math.round(n);
}

/**
 * Everything a kind needs beyond geometry, or null for the kinds that need nothing.
 *
 * Total like the rest of normalize: an unrecognised format becomes the default, a malformed zone
 * becomes absent, an unparseable target becomes null. Nothing here can fail to produce a value the
 * renderer may interpolate.
 */
function kindConfig(kind, src) {
  switch (kind) {
    case 'clock':
      return {
        format: pick(CLOCK_FORMATS, src.clock_format, '24'),
        tz: matchOr(TZ_RE, src.tz, 64, ''),
        locale: matchOr(LOCALE_RE, src.locale, 32, ''),
      };
    case 'date':
      return {
        format: pick(DATE_FORMATS, src.date_format, 'long'),
        tz: matchOr(TZ_RE, src.tz, 64, ''),
        locale: matchOr(LOCALE_RE, src.locale, 32, ''),
      };
    case 'countdown':
      /*
       * ⚠️ `locale` IS THREE-STATE HERE, AND THE THIRD STATE IS WHAT KEEPS STORED SLIDES UNCHANGED.
       *   absent  → null: the countdown predates translated units and keeps saying "3d 4h 5m"
       *             exactly as it always has, on every panel;
       *   ''      → the panel's own language (navigator.language), like a clock with no locale —
       *             what a template's `"locale": "{{param:locale}}"` gives when left on auto;
       *   a tag   → that language's units, falling back to English for one we do not have.
       * A malformed tag is treated as '' (the screen's language), never passed through.
       */
      return {
        target: instant(src.target),
        locale: src.locale === undefined || src.locale === null ? null : matchOr(LOCALE_RE, src.locale, 32, ''),
      };
    case 'trend':
      return { wave: src.wave === true };
    case 'image':
      // Not marked `config` in KINDS: it has a sensible default, so the AI generator can still be
      // offered image elements without having to reason about it.
      return { fit: pick(IMAGE_FITS, src.fit, 'cover') };
    case 'video':
      // Same fit vocabulary as a photo. Always muted and looping: see the render branch.
      return { fit: pick(IMAGE_FITS, src.fit, 'cover') };
    case 'lettering':
      // ⚠️ Always contained, and not settable. Cropping a word is not a styling choice: it removes
      // letters, and "20% OF" on a wall is worse than no slide at all.
      return { fit: 'contain' };
    case 'qr':
      /*
       * ⚠️ THE MODULES ARE BLACK ON WHITE BY DEFAULT, AND THEY DO NOT INHERIT style.color.
       *
       * The obvious wiring is to draw the modules in the element's colour, the way every text kind
       * does. It produces a QR THAT CANNOT BE READ: style.color defaults to #FFFFFF because slides
       * are usually light text on a dark background, so a QR added with no styling is white modules
       * on the white panel below — a solid white square. It renders without error, the path data is
       * all there, and it looks like a blank box on the wall. Found by putting one on a screen; no
       * amount of reading the code showed it.
       *
       * ⚠️ AND THE LIGHT PANEL IS NOT DECORATION EITHER. A camera reads a code by thresholding
       * contrast, so dark modules straight over a photo are frequently unscannable — and the author
       * cannot tell, because it still LOOKS like a QR. The quiet zone in qrSvg is the same point.
       */
      return {
        ec: pick(QR_EC, src.qr_ec, 'M'),
        fg: color(src.qr_fg, '#000000'),
        bg: color(src.qr_bg, '#FFFFFF'),
      };
    default:
      return null;
  }
}

/**
 * Validate and clamp a stored slide config into exactly the shape the renderer expects.
 *
 * ⚠️ TOTAL, NOT PARTIAL. It never throws and never returns null: a malformed slide still renders,
 * because the alternative on a wall is a blank screen. What it does is refuse to carry anything it
 * did not recognise, so the renderer below can interpolate every value it is handed without
 * re-checking. The two halves are only safe as a pair.
 */
function normalizeSlide(raw) {
  const cfg = (raw && typeof raw === 'object') ? raw : {};
  const tplIn = (cfg.template && typeof cfg.template === 'object') ? cfg.template : {};
  const fieldsIn = (cfg.fields && typeof cfg.fields === 'object' && !Array.isArray(cfg.fields)) ? cfg.fields : {};

  const fields = {};
  let n = 0;
  for (const [k, v] of Object.entries(fieldsIn)) {
    if (n++ >= MAX_FIELDS) break;
    if (!SLOT_RE.test(k)) continue;
    // Coerced rather than skipped: a number typed into a field is a perfectly reasonable value and
    // arrives from JSON as a number. Objects and arrays are not values and are dropped.
    if (v == null) { fields[k] = ''; continue; }
    if (typeof v === 'object') continue;
    fields[k] = String(v).slice(0, MAX_FIELD_CHARS);
  }

  const audioIn = (tplIn.audio && typeof tplIn.audio === 'object' && !Array.isArray(tplIn.audio)) ? tplIn.audio : {};

  const elsIn = Array.isArray(tplIn.elements) ? tplIn.elements.slice(0, MAX_ELEMENTS) : [];
  const elements = elsIn.map((e, i) => {
    const src = (e && typeof e === 'object') ? e : {};
    const kind = Object.prototype.hasOwnProperty.call(KINDS, src.kind) ? src.kind : 'body';
    const box = (src.box && typeof src.box === 'object') ? src.box : {};
    const style = (src.style && typeof src.style === 'object') ? src.style : {};
    const m = (src.motion && typeof src.motion === 'object') ? src.motion : null;
    const x = (src.exit && typeof src.exit === 'object') ? src.exit : null;

    const slot = (typeof src.slot === 'string' && SLOT_RE.test(src.slot)) ? src.slot : `slot_${i}`;

    return {
      slot,
      kind,
      // ⚠️ Percentages, and allowed slightly outside 0-100 on purpose: sliding a strapline off the
      // edge is a legitimate design, and clamping it to the frame would silently move somebody's
      // layout rather than render what they built.
      x: clamp(box.x, -50, 150, 0),
      y: clamp(box.y, -50, 150, 0),
      w: clamp(box.w, 0.5, 200, 40),
      h: box.h == null ? null : clamp(box.h, 0.1, 200, 10),
      contentId: typeof src.content_id === 'string' && src.content_id.length <= 64 ? src.content_id : null,
      /*
       * #940: a photo or lettering artwork bound to a data source field (`{{ds:slug.field}}`, one tag
       * and nothing else). The server downloads the image the field points at into the library
       * (lib/data-sources/images.js) and the binding is resolved to that item's content_id BEFORE the
       * renderer runs, so the renderer itself never sees a URL. Present only when set, so a slide
       * without one normalizes to exactly the object it always did.
       */
      ...(IMAGE_DS_KINDS.has(kind) && dsImages.normalizeBinding(src.content_ds) ? { contentDs: dsImages.normalizeBinding(src.content_ds) } : {}),
      /*
       * "Show this element when ...": a data field, a time or a weekday (lib/slide-visibility.js).
       * Present only when set, so a slide without one normalizes to exactly the object it always
       * did and its page stays byte for byte the same (screens cache it by widget_rev).
       */
      ...(slideVis.normalize(src.visible_when) ? { visibleWhen: slideVis.normalize(src.visible_when) } : {}),
      /*
       * Element groups (editor only): elements sharing a `group` id select and move together in
       * the slide editor. The renderer draws nothing for it. Present only when set, so a slide
       * without groups normalizes to exactly the object it always did.
       */
      ...(typeof src.group === 'string' && GROUP_RE.test(src.group) ? { group: src.group } : {}),
      /*
       * Interactive slides (lib/slide-tap.js): what a tap on this element does. Present only when
       * set, so a slide without one normalizes to exactly the object it always did.
       */
      ...(slideTap.normalizeTap(src.tap) ? { tap: slideTap.normalizeTap(src.tap) } : {}),
      style: {
        color: color(style.color, '#FFFFFF'),
        /*
         * Total by construction: an unknown id resolves to the default rather than being dropped,
         * which is what lets the renderer interpolate it without re-checking.
         *
         * ⚠️ A `u:<id>` reference is KEPT AS IS. Whether that upload still exists is not a question
         * normalize can answer — it has no database — and collapsing it to the default here would
         * silently rewrite an operator's font choice on every save, including saves that happen for
         * unrelated reasons. The renderer resolves it, and falls back only at render time.
         */
        font: slideFonts.isCustom(style.font)
          ? String(style.font).slice(0, 80)
          : slideFonts.resolveFamily(style.font),
        // Container units, NEVER px. A slide is authored once and lands on panels from 720p to 4K,
        // and px is how the designer ended up with a regex that divides by 108 to rescue old
        // widgets. cqw against a sized container is the same number on every screen.
        size: clamp(style.size_cqw, 0.2, 40, 3),
        weight: Math.round(clamp(style.weight, 100, 900, 400) / 100) * 100,
        align: ['left', 'center', 'right'].includes(style.align) ? style.align : 'left',
        radius: clamp(style.radius_cqw, 0, 20, 0),
        opacity: clamp(style.opacity, 0, 1, 1),
        // Panels only: on a rule, a hairline, a gradient is not something anybody could see.
        gradient: kind === 'box' ? gradient(style.gradient) : null,
      },
      /*
       * Per-kind setup, normalized here so the renderer never re-checks it — the same pairing the
       * header describes. Null for every kind that needs none, so its absence is not ambiguous.
       */
      cfg: kindConfig(kind, src),
      motion: (m && Object.prototype.hasOwnProperty.call(ANIMATIONS, m.animation)) ? {
        animation: m.animation,
        // Bounded well below anything sane: a 40-second delay on a 10-second slide is not a slow
        // entrance, it is an element that never appears, and the editor should have refused it.
        delay: clamp(m.delay, 0, 30, 0),
        duration: clamp(m.duration, 0.05, 10, 0.5),
        easing: Object.prototype.hasOwnProperty.call(EASINGS, m.easing) ? m.easing : 'ease-out',
      } : null,
      /*
       * ⚠️ AN EXIT IS TIMED FROM THE END, NOT FROM THE START. `lead` is how long before the slide is
       * replaced the element must be gone. The slide's length is not the slide's to decide — a
       * playlist item can override the deck's dwell, and the same widget can sit in two playlists
       * at two lengths — so an exit authored as "at 8s" would be wrong the moment anybody changed
       * the item. Anchored to the end it follows every override. The player says when the end is
       * (EXIT_SCRIPT); with no end given, the exit simply never runs.
       */
      exit: (x && Object.prototype.hasOwnProperty.call(EXIT_ANIMATIONS, x.animation)) ? {
        animation: x.animation,
        // An empty field (null, '') is "not set", not 0: Number(null) is 0, and a 0.05s exit would
        // look like a cut.
        duration: clamp(x.duration === null || x.duration === '' ? undefined : x.duration, 0.05, 10, 0.5),
        lead: clamp(x.lead === null || x.lead === '' ? undefined : x.lead, 0, 30, 0),
        easing: Object.prototype.hasOwnProperty.call(EASINGS, x.easing) ? x.easing : 'ease-in',
      } : null,
      // Only when set, so an element without them is stored and rendered as before (lib/slide-motion.js).
      ...(motionFx.normalizeTextFx(src.text_fx, kind) ? { textFx: motionFx.normalizeTextFx(src.text_fx, kind) } : {}),
      ...((kind === 'image' || kind === 'video') && motionFx.normalizeDrift(src.drift) ? { drift: src.drift } : {}),
    };
  });

  return {
    background: color(tplIn.background, '#000000'),
    /*
     * ⚠️ THE SHAPE THE SLIDE WAS AUTHORED IN, AND WHY THE DOCUMENT HAS TO KNOW IT.
     *
     * Every element on a slide is positioned in % and sized in cqw AGAINST THE STAGE, so the stage
     * is the only thing that decides what the composition looks like. Given the panel's own box it
     * takes the panel's aspect — and a deck laid out at 16:9 on a 2560x1800 screen is then a
     * DIFFERENT composition: a `cover` background is cropped ~20% off each side, headlines run past
     * the edges, and the eyebrow sits off-screen entirely. Found on an Android panel, where the
     * whole slide is one background image and a fifth of it was simply missing.
     *
     * Defaulting to 16:9: a deck published before this existed carries no aspect, and 16:9 is both
     * the editor's default and what those decks were laid out in.
     *
     * ⚠️ CARRIED, NOT YET USED BY THE CSS BELOW. The letterbox this exists for needs container
     * query units, and Android WebView 91 — common on signage hardware — has none, where every
     * version of that CSS painted one slide and then blanked the panel. The full account, including
     * what to build instead, is in test/slide-render.test.js.
     */
    aspect: ASPECT_RE.test(tplIn.aspect) ? String(tplIn.aspect) : '16:9',
    /*
     * "Transparent background": the slide draws no colour of its own, so whatever is behind it
     * shows (a zone underneath, the playlist or screen colour). Only the boolean `true` counts, the
     * one value lib/slide-deck.js stores, and the key is present only when it is on, so a slide
     * without it normalizes to exactly the object it always did. lib/backgrounds.js reads the same
     * stored key to tell players the item is see-through.
     */
    ...(tplIn.transparent_bg === true ? { transparent: true } : {}),
    /*
     * Interactive slides (lib/slide-tap.js): the slide waits while someone uses it, and the slide ids
     * its taps go to, mapped to their widgets by publish. Present only when set.
     */
    ...(slideTap.normalizeInteractive(tplIn.interactive) ? { interactive: slideTap.normalizeInteractive(tplIn.interactive) } : {}),
    ...(slideTap.normalizeLinks(tplIn.links) ? { links: slideTap.normalizeLinks(tplIn.links) } : {}),
    /*
     * ⚠️ A PHOTO BEHIND THE WORDS, AND A SCRIM IN FRONT OF IT.
     *
     * A background image without a way to darken it is a trap on a signage product: the photo an
     * operator picks is whatever they had, its contrast varies across the frame, and white text
     * over a bright sky is unreadable from the far side of a lobby. `background_dim` overlays black
     * at that opacity BETWEEN the photo and the elements, so the text stays legible without anybody
     * having to edit the image.
     *
     * The colour stays as well, and is not redundant: it is what shows while the photo is still
     * downloading, and what shows for good if it never arrives.
     */
    backgroundContentId: typeof tplIn.background_content_id === 'string'
      && tplIn.background_content_id.length <= 64 ? tplIn.background_content_id : null,
    /*
     * ⚠️ MOTION BEHIND THE WORDS, AND THE STILL IS STILL THE FALLBACK.
     *
     * A video background does not replace background_content_id — it sits in front of it as the
     * `poster`. A slide document is fetched fresh by every player on every play, and a video is
     * megabytes: for the seconds before the first frame decodes, and for good on a panel that
     * cannot decode it at all, what shows is the still. Making the video the only background would
     * turn every one of those cases into a black rectangle behind white text.
     */
    backgroundVideoContentId: typeof tplIn.background_video_content_id === 'string'
      && tplIn.background_video_content_id.length <= 64 ? tplIn.background_video_content_id : null,
    // #940: the background photo from a data source field, as contentDs above. Only when set.
    ...(dsImages.normalizeBinding(tplIn.background_ds) ? { backgroundDs: dsImages.normalizeBinding(tplIn.background_ds) } : {}),
    backgroundDim: clamp(tplIn.background_dim, 0, 1, 0),
    ...(motionFx.normalizeDrift(tplIn.background_drift) ? { backgroundDrift: tplIn.background_drift } : {}),
    /*
     * ⚠️ CARRIED, NEVER PLAYED HERE. NEITHER TRACK IS RENDERED INTO THE SLIDE DOCUMENT.
     *
     * The obvious implementation puts the voiceover in an <audio> tag next to the elements, and it
     * is wrong for the same reason the background video above is unconditionally muted: the player
     * decides which ZONE owns the audio, and a widget that makes its own noise fights that decision
     * from inside an iframe it cannot see out of. It would also sit outside lib/media-mute — the
     * wall-follower rule, the operator's remote mute, the per-item flag and the autoplay gesture
     * would all stop applying to it, which is precisely the four-way drift that file exists to end.
     *
     * The bed has a second, independent reason. A deck publishes as one widget per slide plus a
     * playlist, so every advance destroys the iframe; a looping element inside it would restart on
     * each slide, which is the one thing a bed must not do.
     *
     * So both are metadata here and nothing more. They ride to the player in widget_config, and the
     * player owns the elements: the voiceover for as long as its item is up, the bed across items
     * that name the same track. The difference between the two is not a different mechanism — it is
     * whether the id changed.
     *
     * Volumes are separate because the common case is a bed under a voice, and a bed at full volume
     * buries it. The music default sits well below the voice.
     */
    audio: {
      vo: typeof audioIn.vo === 'string' && audioIn.vo.length <= 64 ? audioIn.vo : null,
      voVolume: clamp(audioIn.vo_volume, 0, 1, 1),
      music: typeof audioIn.music === 'string' && audioIn.music.length <= 64 ? audioIn.music : null,
      musicVolume: clamp(audioIn.music_volume, 0, 1, 0.4),
    },
    elements,
    fields,
  };
}

/**
 * How long after the slide appears the last element finishes arriving, in seconds.
 *
 * ⚠️ THE NUMBER THE EDITOR HAS TO SHOW. A slide's motion must finish inside the playlist item's
 * duration, and nothing in the authoring path currently knows that those two things are related.
 * An animation that outlives its dwell is not a subtle defect: the text is still moving when the
 * slide is replaced, so on the wall it reads as content that never arrives — and it looks exactly
 * like a broken player rather than a slide someone mis-timed.
 */
function settleTime(slide) {
  return (slide.elements || []).reduce(
    (max, e) => Math.max(max, motionFx.entranceEnd(e)), 0);
}

/**
 * The shortest stay on screen at which every entrance AND every exit plays in full, in seconds.
 * Per element: its entrance has to have landed before its exit starts, and its exit has to be over
 * `lead` before the end. 0 when the slide has no exits (settleTime is then the whole story).
 *
 * ⚠️ A DWELL BELOW THIS DOES NOT BREAK THE SLIDE. EXIT_SCRIPT skips an exit that does not fit, so
 * the element simply stays until the cut, as it did before exits existed. The number is for the
 * editor and the playlist to say so.
 */
function exitFitTime(slide) {
  return (slide.elements || []).reduce((max, e) => {
    if (!e.exit) return max;
    return Math.max(max, motionFx.entranceEnd(e) + e.exit.duration + e.exit.lead);
  }, 0);
}

/*
 * HOLD: a slide built ahead, out of sight (docs/player-preload.md). ES5, like every script here.
 *
 * A player that prepares the NEXT slide while the current one plays loads it with `st-hold` in the
 * render URL's fragment (never sent to a server, so the page and its media are found in every cache
 * exactly as before). The page then lays itself out, shows each clip's poster frame and keeps the
 * clock running, but holds everything that would otherwise be over or under way by the time it is
 * shown: entrances and exits are paused at their first frame, and no clip plays.
 *
 *   st-hold          clips do not even load (the "images only" stage: memory and bandwidth stay
 *                    with the slide on screen). Each <video> loses its src until shown.
 *   st-hold=media    clips load and stop at their first frame (the "images and videos" stage).
 *
 * The player shows the page and calls window.__stGo(end), end being the epoch ms it will replace the
 * slide at (0 or absent: no exit), exactly what `st-end` carries on a normal load. A fragment change
 * would reload the page (EXIT_SCRIPT), so the player never changes it here.
 *
 * Without `st-hold` this does nothing, so every player that does not ask behaves as before; a player
 * that asks of a page from before this existed simply gets a slide that already started.
 */
const HOLD_SCRIPT = `<script>
(function () {
  var m = /(?:^|[#&])st-hold(?:=(media))?(?:&|$)/.exec(location.hash || '');
  if (!m) return;
  var keepMedia = m[1] === 'media', root = document.documentElement, onGo = [];
  window.__stHold = true;
  window.__stOnGo = function (fn) { onGo.push(fn); };
  root.className += ' st-hold';
  function stop(ev) {
    var v = ev.target;
    if (window.__stHold && v && v.tagName === 'VIDEO') { try { v.pause(); } catch (e) {} }
  }
  try { document.addEventListener('play', stop, true); } catch (e) {}
  var obs = null;
  function strip(v) {
    if (keepMedia || v.__stSrc !== undefined) return;
    v.__stSrc = v.getAttribute('src');
    v.__stAuto = v.autoplay;
    v.autoplay = false;
    v.setAttribute('preload', 'none');
    if (v.__stSrc !== null) v.removeAttribute('src');
  }
  if (!keepMedia && window.MutationObserver) {
    obs = new MutationObserver(function (list) {
      for (var i = 0; i < list.length; i++) {
        var added = list[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var n = added[j];
          if (n.nodeType !== 1) continue;
          if (n.tagName === 'VIDEO') strip(n);
          else if (n.getElementsByTagName) { var vs = n.getElementsByTagName('video'); for (var k = 0; k < vs.length; k++) strip(vs[k]); }
        }
      }
    });
    obs.observe(root, { childList: true, subtree: true });
  }
  function hidden(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentNode) if ((' ' + n.className + ' ').indexOf(' vh ') >= 0) return true;
    return false;
  }
  window.__stGo = function (end) {
    if (!window.__stHold) return;
    window.__stHold = false;
    if (obs) { try { obs.disconnect(); } catch (e) {} }
    try { document.removeEventListener('play', stop, true); } catch (e) {}
    root.className = (' ' + root.className + ' ').replace(' st-hold ', ' ').replace(/^\\s+|\\s+$/g, '');
    var vs = document.getElementsByTagName('video');
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i];
      try {
        if (v.__stSrc !== undefined) {
          v.setAttribute('preload', 'auto');
          // security-ok(url-sink): __stSrc is this clip's own src attribute, taken off it on hold and put back unchanged
          if (v.__stSrc !== null) v.setAttribute('src', v.__stSrc);
          // A clip an element condition hides (class vh) does not autoplay on load: the condition
          // script plays it once it is shown, so it never runs out of sight until the next tick.
          v.autoplay = v.__stAuto !== false && !hidden(v);
          delete v.__stSrc;
          if (v.load) v.load();
        }
        // Not a clip an element condition hides (class vh): it stays paused until shown.
        if (v.autoplay && !hidden(v)) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      } catch (e) { /* this clip stays on its poster */ }
    }
    var e = Number(end) > 0 ? String(Math.round(Number(end))) : '';
    for (var j = 0; j < onGo.length; j++) { try { onGo[j](e); } catch (x) {} }
  };
})();
</script>
<style>html.st-hold *, html.st-hold *::before, html.st-hold *::after { animation-play-state:paused !important; }</style>`;

/*
 * ⚠️ EXITS, ARMED FROM THE END THE PLAYER NAMES. ES5, like every script in this document.
 *
 * The player appends `st-end=<epoch ms>` to the render URL's FRAGMENT: the moment it will replace
 * this slide. A fragment never reaches a server, so it is not part of any cache key — the page,
 * fonts and media held offline (Android SlidePageCache, the HTTP cache, the web player's worker) are
 * found exactly as before, and the cached page reads the end from its own address.
 *
 * An absolute moment rather than a length, on purpose: the page takes a while to load after the
 * player started its timer, and a length counted from here would end the exit late — after the
 * cut, i.e. never seen. Both clocks are the same device's.
 *
 * Fails to "no exit": no fragment (a held one-item playlist, a wall, a synced group, an old
 * player), an end already past, or an exit that cannot fit after the entrance — the element then
 * stays until the cut, which is how every slide behaved before exits existed.
 *
 * `hashchange`: Android shows a slide in one WebView, and showing the SAME slide again changes
 * only the fragment — a same-document navigation that does not reload. Elements that already
 * left would stay gone, so a new end reloads the page and the slide plays from the top.
 */
const EXIT_SCRIPT = `<script>
(function () {
  function endOf() {
    var m = /(?:^|[#&])st-end=(\\d{10,16})(?:&|$)/.exec(location.hash || '');
    return m ? m[1] : '';
  }
  var end = endOf();
  try {
    window.addEventListener('hashchange', function () { if (endOf() !== end) location.reload(); });
  } catch (e) { /* no reload on re-show: the slide still played once */ }
  // Built ahead (HOLD_SCRIPT): the end is named when the slide is shown, and counted from then.
  if (window.__stHold && window.__stOnGo) { window.__stOnGo(arm); return; }
  arm(end);
  function arm(end) {
  if (!end) return;
  var left = (Number(end) - Date.now()) / 1000;
  if (!(left > 0) || left > 86400) return;
  var els = document.querySelectorAll('[data-st-x]');
  for (var i = 0; i < els.length; i++) {
    try {
      var el = els[i], s = el.style;
      var dur = Number(el.getAttribute('data-st-xd'));
      var lead = Number(el.getAttribute('data-st-xl'));
      var inEnd = Number(el.getAttribute('data-st-xi')) || 0;
      // All of it has to fit — entrance landed, exit played, gone "lead" before the end — or the
      // exit is skipped (exitFitTime, the editor's warning). Starting it early instead would take
      // an element away before anybody saw it: at 0s on a short item with no entrance.
      if (inEnd + dur + lead > left + 0.05) continue;
      var start = left - lead - dur;
      if (start < inEnd) start = inEnd;
      var name = el.getAttribute('data-st-x');
      var ease = el.getAttribute('data-st-xe');
      var has = s.animationName && s.animationName !== 'none';
      // Appended to the entrance, never replacing it: the entrance's own longhands stay first in
      // every list, so it keeps running exactly as authored. No backwards fill on the exit, so it
      // has no effect at all until it starts; forwards keeps the element gone until the cut.
      s.animationName = has ? s.animationName + ', ' + name : name;
      s.animationDuration = has ? s.animationDuration + ', ' + dur + 's' : dur + 's';
      s.animationDelay = has ? s.animationDelay + ', ' + start.toFixed(3) + 's' : start.toFixed(3) + 's';
      s.animationTimingFunction = has ? s.animationTimingFunction + ', ' + ease : ease;
      s.animationFillMode = has ? s.animationFillMode + ', forwards' : 'forwards';
    } catch (e) { /* this element keeps its entrance only */ }
  }
  }
})();
</script>`;

/* ============ QR: drawn server-side, as an SVG, with no script at all ============ */

/*
 * ⚠️ LAZY AND CACHED. `qrcode` is already a dependency (routes/auth.js draws the MFA enrolment code
 * with it), but it is a large module and the overwhelming majority of slides have no QR on them.
 * Requiring it at module load makes every slide render pay for it.
 */
let _qrcode;
function qrLib() {
  if (_qrcode === undefined) {
    try { _qrcode = require('qrcode'); } catch (e) { _qrcode = null; }
  }
  return _qrcode;
}

/**
 * A QR code as an inline SVG, or null if the payload cannot be encoded.
 *
 * ⚠️ SERVER-SIDE AND SYNCHRONOUS, VIA `create()`. The library's `toString`/`toDataURL` are async and
 * renderSlideHtml is not — making the renderer async to draw a QR would ripple into every caller
 * (routes/widgets.js, routes/ai.js, the deck publisher) for no gain. `create()` returns the module
 * matrix synchronously and the SVG below is arithmetic on it.
 *
 * ⚠️ AND NOT VIA A THIRD-PARTY IMAGE URL. The obvious shortcut is an <img> pointed at one of the
 * public QR-rendering services. That puts a signage screen's content on someone else's uptime, and
 * leaks whatever the code encodes to them on every render — for a thing this module can compute.
 */
function qrSvg(text, ec, darkIn, lightIn) {
  const lib = qrLib();
  const payload = String(text == null ? '' : text);
  if (!lib || !payload) return null;
  /*
   * ⚠️ THE COLOURS AND THE LEVEL ARE RE-VALIDATED HERE, not trusted from the caller.
   *
   * On the render path they arrive from a normalized element and are already hex. This function is
   * ALSO reachable from the deck editor's QR preview route, where they arrive from a QUERY STRING —
   * and an unvalidated value lands inside `fill="…"`, which is an attribute breakout. Validating in
   * the caller would mean every future caller has to remember; validating here means the function
   * cannot emit anything but a colour whoever calls it and however they got there.
   */
  const dark = color(darkIn, '#000000');
  const light = color(lightIn, '#FFFFFF');
  const level = Object.prototype.hasOwnProperty.call(QR_EC, ec) ? ec : 'M';
  let qr;
  try {
    qr = lib.create(payload, { errorCorrectionLevel: level });
  } catch (e) {
    /*
     * Reachable without anybody doing anything wrong: MAX_FIELD_CHARS is 2000 and the largest QR
     * holds less than that at error-correction levels above L, so a long payload throws here. The
     * caller draws the same placeholder a missing photo gets — a slide with a hole in it is better
     * than a slide that failed to render.
     */
    return null;
  }
  const size = qr.modules.size;
  const data = qr.modules.data;

  /*
   * ⚠️ THE QUIET ZONE IS PART OF THE CODE, NOT PADDING. The spec requires four clear modules on
   * every side, and a reader that cannot find them frequently will not decode at all. Dropping it
   * makes the code look tidier in the editor and fail against real phones.
   */
  const QUIET = 4;
  const dim = size + QUIET * 2;

  // Horizontal runs rather than a rect per module: the same picture in roughly half the bytes, and
  // a slide document is fetched fresh by every player on every play.
  let d = '';
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!data[y * size + x]) { x++; continue; }
      let run = 1;
      while (x + run < size && data[y * size + x + run]) run++;
      d += `M${x + QUIET} ${y + QUIET}h${run}v1h-${run}z`;
      x += run;
    }
  }

  /*
   * Every value interpolated below is generated here or already hex-validated by `color()`:
   * `dim` and `d` are arithmetic on the matrix, `dark`/`light` are #RGB or #RRGGBB or the default.
   * There is no path for operator text to reach the markup — the payload only ever becomes module
   * coordinates.
   */
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" `
    + `preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges" `
    + `style="width:100%;height:100%;display:block">`
    + `<rect width="${dim}" height="${dim}" fill="${light}"/>`
    + `<path d="${d}" fill="${dark}"/></svg>`;
}

/* ============ the live elements: clock, date, countdown ============ */

/*
 * ⚠️ ONE CONSTANT SCRIPT, AND EVERY PARAMETER ARRIVES THROUGH THE DOM.
 *
 * This is the whole security design of the feature, and it is worth stating plainly because the
 * obvious implementation is the dangerous one. `frontend/js/views/designer.js` builds a script per
 * element by interpolating the element's configuration into JavaScript source — `setInterval` with
 * a date pasted in, `fetch` with a URL pasted in. That makes operator input part of a program, and
 * the only thing standing between a slide and arbitrary script in the frame is whether every one of
 * those interpolations was escaped for a JS string context. Some of them are not.
 *
 * Here the script below is a CONSTANT: byte-for-byte identical in every document this module emits,
 * containing no interpolation of any kind. Configuration reaches it as `data-` attributes, which
 * pass through escapeHtml on the way in, and it reads them with getAttribute — a string API that
 * cannot execute anything. It writes with `textContent` and never `innerHTML`, so even a value that
 * somehow arrived carrying markup lands on the screen as the characters the operator typed rather
 * than as elements. There is no path from a slide's configuration to executed code.
 *
 * ⚠️ A LIVE ELEMENT WITH NO WORKING SCRIPT RENDERS EMPTY, DELIBERATELY. The tempting fallback is to
 * bake the time at render into the element so something shows if the script never runs. But a slide
 * document is fetched once and can sit on a panel for the length of a playlist loop, so that
 * fallback is a clock displaying a time that is quietly, plausibly wrong — which on a wall is worse
 * than an empty box, because nobody can tell by looking.
 */
/*
 * ⚠️ THE SLIDE IS SIZED BY SCRIPT, AND EVERY WORD OF THAT IS DELIBERATE.
 *
 * A slide is laid out in % (positions) and cqw (type) against the stage, so THE STAGE'S ASPECT IS
 * THE COMPOSITION. Given the panel's whole box it takes the panel's aspect, and a 16:9 deck on a
 * 2560x1800 screen becomes a different slide: `cover` backgrounds cropped a fifth off each side,
 * headlines past the edges, the eyebrow off-screen entirely. This fits the stage to the shape the
 * deck was authored in and centres it, so the slide is the same composition on every panel.
 *
 * ⚠️ AND IT CONVERTS cqw TO px, which is the half that cannot be done in CSS.
 *
 * Container queries shipped in Chrome 105. Android WebView 91 is still what a lot of signage
 * hardware runs — every `font-size:6.2cqw` on it is an INVALID declaration that the engine drops,
 * so those panels have never rendered a slide at the authored size; the oversized, clipped text
 * that started this was the browser's default size being font-boosted, not a layout bug.
 *
 * The conversion reads the cqw number out of the element's own style ATTRIBUTE rather than the
 * CSSOM, for exactly that reason: on an engine that rejected the declaration the CSSOM has nothing
 * to read, while the attribute is still the literal text the server wrote. 1cqw is 1% of the
 * stage's width by definition, so the arithmetic is the whole conversion.
 *
 * ⚠️ NOTHING HERE CHANGES THE DOM. Three CSS-only attempts at this letterbox — a flex wrapper, an
 * absolutely-positioned wrapper, and containment moved onto the body — each made WebView 91 paint
 * the FIRST slide of a deck and then go black for every one after it. The stage stays body's only
 * child, keeps `position:relative`, and only its box metrics and font sizes are written. If this
 * script never runs, the CSS below is the old full-box stage and the slide renders as it did
 * before — degraded, never blank.
 */
/*
 * OFFLINE MEDIA: a slide's photos and clips from the player's own cache.
 *
 * A slide is mounted in an iframe sandboxed to allow-scripts, an opaque origin, and Chrome neither
 * lets the web player's service worker answer that frame's requests nor lets the frame load a blob:
 * URL the player made (both driven in Chrome; see test/slide-media-offline.test.js). What does work
 * is the player handing the frame the bytes over postMessage and the frame making its OWN blob URL.
 *
 * So each cacheable reference carries data-st-cid, and this asks the parent for those ids once. The
 * player (player/index.html answerSlideMedia) replies only with what its cache already holds, and
 * only a reference that has not loaded from the network yet is swapped: online nothing changes (a
 * loaded photo is left alone), offline the cached copy fills in. Top-level (Android, the native
 * player: they serve the same URLs from their own caches) and on a host that never answers, the
 * page behaves exactly as before. ES5 throughout: old Android WebViews render slides too.
 */
function cidAttr(url, contentId) {
  return url && contentId && String(url).indexOf('/uploads/content/') === 0 ? ` data-st-cid="${escapeHtml(contentId)}"` : '';
}
const MEDIA_SCRIPT = `<script>
(function () {
  if (window.parent === window || !window.postMessage) return;
  /* The key the dashboard gave this load (frontend frame-asset-bridge.js, #1106): in the URL fragment
     for a src frame, in a meta for a srcdoc frame. A player ignores it. */
  function stBridgeKey() {
    try {
      var m = /(?:^|[#&])st-bridge=([0-9a-f]{32})(?:&|$)/.exec(location.hash || '');
      if (m) return m[1];
      var e = document.querySelector ? document.querySelector('meta[name="st-bridge"]') : null;
      return (e && e.getAttribute('content')) || '';
    } catch (err) { return ''; }
  }
  var els = document.querySelectorAll('[data-st-cid]'); if (!els.length) return;
  function loaded(el) {
    if (el.tagName === 'IMG') return el.complete && el.naturalWidth > 0;
    if (el.tagName === 'VIDEO') return el.readyState >= 2;
    var m = /url\\(["']?([^"')]+)/.exec(el.style.backgroundImage || ''); if (!m) return false;
    var probe = new Image(); probe.src = m[1]; return probe.complete && probe.naturalWidth > 0;
  }
  function hiddenByCondition(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentNode) {
      if ((' ' + n.className + ' ').indexOf(' vh ') >= 0) return true;
    }
    return false;
  }
  /* A clip's first-frame still (poster=, lib/video-poster.js) is held by the player too, asked for as
     "poster:<id>" while the clip has no frame of its own yet, and set once. */
  function wantsPoster(el) {
    /* Only the clip's own still (stp_*): an operator's background photo used as the poster is a photo. */
    return el.tagName === 'VIDEO' && (el.getAttribute('poster') || '').indexOf('/stp_') >= 0 && !el.__stPoster && !loaded(el);
  }
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.type !== 'st-slide-media-reply' || ev.source !== window.parent || !d.files) return;
    for (var j = 0; j < els.length; j++) {
      var el = els[j], b = d.files[el.getAttribute('data-st-cid')];
      var pb = d.files['poster:' + el.getAttribute('data-st-cid')];
      if (pb && wantsPoster(el)) { try { el.poster = URL.createObjectURL(pb); el.__stPoster = 1; } catch (e) {} }
      if (!b || loaded(el)) continue;
      var u; try { u = URL.createObjectURL(b); } catch (e) { continue; }
      if (el.tagName === 'IMG' || el.tagName === 'VIDEO') {
        el.src = u;
        // Not a video an element condition hides (class vh): it stays paused until shown.
        if (el.tagName === 'VIDEO' && el.play && !hiddenByCondition(el)) { try { var p = el.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
      } else el.style.backgroundImage = 'url("' + u + '")';
    }
  });
  /* Asked again for anything still missing: offline, the player may not have its cache index or its
     worker ready when this frame first loads. Stops once everything is up. */
  /* What FAILED (not merely still loading), as the path the frame asked for. The player fetches these
     itself only in its dashboard preview, where a login proxy in front of the host turns away this
     opaque frame's cookie-less requests (player/index.html answerSlideMediaFromNetwork). Each path
     is reported once. A background is judged failed from the second look on. */
  var origin = '', reported = {};
  try { origin = location.protocol + '//' + location.host; } catch (e) {}
  function pathOf(el) {
    var u = el.tagName === 'IMG' || el.tagName === 'VIDEO' ? String(el.src || '')
      : ((/url\\(["']?([^"')]+)/.exec(el.style.backgroundImage || '') || [])[1] || '');
    if (origin && u.indexOf(origin + '/') === 0) u = u.substring(origin.length);
    return u.indexOf('/uploads/content/') === 0 ? u : null;
  }
  function failed(el) {
    if (el.tagName === 'IMG') return el.complete && el.naturalWidth === 0;
    if (el.tagName === 'VIDEO') return !!el.error || el.networkState === 3;
    return tries > 0;
  }
  var tries = 0;
  (function ask() {
    var missing = [], urls = null;
    for (var k = 0; k < els.length; k++) {
      if (loaded(els[k])) continue;
      var id = els[k].getAttribute('data-st-cid'); if (missing.indexOf(id) < 0) missing.push(id);
      var p = failed(els[k]) ? pathOf(els[k]) : null;
      if (p && !reported[p]) { reported[p] = 1; urls = urls || {}; urls[id] = p; }
      if (wantsPoster(els[k]) && missing.indexOf('poster:' + id) < 0) missing.push('poster:' + id);
    }
    if (!missing.length) return;
    var msg = { type: 'st-slide-media', ids: missing }; if (urls) msg.urls = urls;
    var key = stBridgeKey(); if (key) msg.key = key;
    try { window.parent.postMessage(msg, '*'); } catch (e) {}
    if (++tries < 4) setTimeout(ask, tries * 1500);
  })();
})();
</script>`;

/*
 * OFFLINE FONTS: the slide's faces from the player, the same way as its media (#972).
 *
 * The /fonts files are immutable, and still a framed slide fetched them on every load and had none
 * offline: Chrome keys its HTTP cache by the requesting frame's origin too, and an opaque origin is
 * a new one on every load, so nothing the frame fetches is ever reused (measured with the server
 * gone: the page came back from the cache, its 'Inter' faces were status "error"). The player page
 * IS a stable origin: it fetches the same paths through its service worker, which keeps them
 * (sw.js FONT_CACHE), and hands back the bytes; the frame adds them as FontFace objects.
 *
 * The frame says which fonts it uses (warming the player's cache while online) and which of those
 * failed (`need`); only those come back. Faces it never used are not asked for. Top-level (Android,
 * the native player: they hold the fonts themselves) and without FontFace, nothing happens. ES5.
 */
const FONT_SCRIPT = `<script>
(function () {
  if (window.parent === window || !window.postMessage || !document.fonts || typeof FontFace !== 'function') return;
  /* The key the dashboard gave this load (frontend frame-asset-bridge.js, #1106): in the URL fragment
     for a src frame, in a meta for a srcdoc frame. A player ignores it. */
  function stBridgeKey() {
    try {
      var m = /(?:^|[#&])st-bridge=([0-9a-f]{32})(?:&|$)/.exec(location.hash || '');
      if (m) return m[1];
      var e = document.querySelector ? document.querySelector('meta[name="st-bridge"]') : null;
      return (e && e.getAttribute('content')) || '';
    } catch (err) { return ''; }
  }
  var origin = location.protocol + '//' + location.host;
  function unq(s) { return String(s || '').replace(/^\\s*["']|["']\\s*$/g, ''); }
  function pathOf(src) {
    var m = /url\\(\\s*["']?([^"')]+)/.exec(src || ''); if (!m) return null;
    var u = m[1]; if (u.indexOf(origin + '/fonts/') === 0) u = u.substring(origin.length);
    return u.indexOf('/fonts/') === 0 && u.indexOf('..') < 0 ? u : null;
  }
  var faces = [];
  try {
    for (var i = 0; i < document.styleSheets.length; i++) {
      var rules = document.styleSheets[i].cssRules || [];
      for (var j = 0; j < rules.length; j++) {
        var r = rules[j]; if (r.type !== 5) continue;
        var p = pathOf(r.style.getPropertyValue('src')); if (!p) continue;
        faces.push({ path: p, family: unq(r.style.getPropertyValue('font-family')), d: {
          style: r.style.getPropertyValue('font-style') || 'normal',
          weight: r.style.getPropertyValue('font-weight') || 'normal',
          unicodeRange: r.style.getPropertyValue('unicode-range') || 'U+0-10FFFF', display: 'swap' } });
      }
    }
  } catch (e) { return; }
  if (!faces.length) return;
  var added = {}, tries = 0;
  function ask() {
    var used = {}, failed = {};
    document.fonts.forEach(function (f) {
      var fam = unq(f.family);
      if (f.status === 'error') { failed[fam] = 1; used[fam] = 1; } else if (f.status !== 'unloaded') used[fam] = 1;
    });
    var paths = [], need = [];
    for (var k = 0; k < faces.length; k++) {
      var fc = faces[k]; if (!used[fc.family]) continue;
      if (paths.indexOf(fc.path) < 0) paths.push(fc.path);
      if (failed[fc.family] && !added[fc.path] && need.indexOf(fc.path) < 0) need.push(fc.path);
    }
    var fmsg = { type: 'st-slide-fonts', paths: paths, need: need }, fkey = stBridgeKey(); if (fkey) fmsg.key = fkey;
    if (paths.length) { try { window.parent.postMessage(fmsg, '*'); } catch (e) {} }
    /* Asked again while something is still missing: offline, the player may not be ready yet. */
    if (need.length && ++tries < 4) setTimeout(ask, tries * 1500);
  }
  function bytes(b, cb) {
    if (b && b.arrayBuffer) { b.arrayBuffer().then(cb, function () {}); return; }
    try { var fr = new FileReader(); fr.onload = function () { cb(fr.result); }; fr.readAsArrayBuffer(b); } catch (e) {}
  }
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.type !== 'st-slide-fonts-reply' || ev.source !== window.parent || !d.files) return;
    for (var k = 0; k < faces.length; k++) (function (fc) {
      var b = d.files[fc.path]; if (!b || added[fc.path + '|' + fc.d.unicodeRange + '|' + fc.family]) return;
      added[fc.path + '|' + fc.d.unicodeRange + '|' + fc.family] = 1; added[fc.path] = 1;
      bytes(b, function (buf) { try { var ff = new FontFace(fc.family, buf, fc.d); document.fonts.add(ff); } catch (e) {} });
    })(faces[k]);
  });
  var asked = false;
  function go() { if (!asked) { asked = true; ask(); } }
  try { document.fonts.ready.then(go, go); } catch (e) {}
  setTimeout(go, 3000);
})();
</script>`;

const FIT_SCRIPT = `<script>
(function () {
  var AW = __AW__, AH = __AH__, FILL = __FILL__;
  var stage = document.querySelector('.stage');
  if (!stage) return;
  // Read once: the attribute text is fixed, only the pixel result changes with the panel.
  var sized = [];
  var all = document.querySelectorAll('.stage [style]');
  for (var i = 0; i < all.length; i++) {
    var raw = all[i].getAttribute('style') || '';
    var f = /font-size:\\s*([0-9.]+)cqw/.exec(raw);
    var r = /border-radius:\\s*([0-9.]+)cqw/.exec(raw);
    if (f || r) sized.push([all[i], f ? parseFloat(f[1]) : 0, r ? parseFloat(r[1]) : 0]);
  }
  function fit() {
    var d = document.documentElement;
    var bw = d.clientWidth || window.innerWidth || 0;
    var bh = d.clientHeight || window.innerHeight || 0;
    if (!bw || !bh) return;
    // The largest box of the authored shape that fits, then centred: margin:auto horizontally,
    // a computed margin vertically. No position change, no wrapper — see the note above.
    var w = Math.min(bw, bh * AW / AH);
    var h = w * AH / AW;
    // FILL ("Fill the zone", a widget setting): the stage takes the whole box, so there are no bars,
    // but type and corners stay sized for the authored shape (w above), so text never outgrows the
    // box or runs off it. Only positions and backgrounds stretch. Off by default: a photo deck given
    // the whole box has its cover background cropped, which is why the default letterboxes.
    var sw = FILL ? bw : w, sh = FILL ? bh : h;
    stage.style.width = sw + 'px';
    stage.style.height = sh + 'px';
    stage.style.marginLeft = 'auto';
    stage.style.marginRight = 'auto';
    stage.style.marginTop = Math.round((bh - sh) / 2) + 'px';
    for (var j = 0; j < sized.length; j++) {
      var e = sized[j];
      if (e[1] > 0) e[0].style.fontSize = (e[1] / 100 * w) + 'px';
      if (e[2] > 0) e[0].style.borderRadius = (e[2] / 100 * w) + 'px';
    }
  }
  fit();
  // A panel that rotates, and a zone that is re-laid out, both arrive as a resize.
  window.addEventListener('resize', fit);
})();
</script>`;

// security-ok(server-html-interp): FIX_HOUR_CYCLE_JS and SCREEN_LOCALE_JS are this repository's own functions' source (lib/hour-cycle.js, lib/screen-locale.js), fixed at load, no request data
const LIVE_SCRIPT = `<script>
${FIX_HOUR_CYCLE_JS}
${SCREEN_LOCALE_JS}
(function () {
  var els = document.querySelectorAll('.live');
  if (!els.length) return;
  // The screen's zone for a clock or date that names none of its own: data-st-ctz on the stage, its
  // own attribute (not the conditions' data-st-tz, which also carries the unknown 'UTC' default).
  var stageTz = '';
  try { var stageEl = document.querySelector('.stage'); stageTz = (stageEl && stageEl.getAttribute('data-st-ctz')) || ''; } catch (e) { /* no zone: the panel's own */ }
  function at(el, n, d) { var v = el.getAttribute(n); return v === null || v === '' ? d : v; }
  function opts(el, kind) {
    var o;
    if (kind === 'clock') {
      var f = at(el, 'data-fmt', '24');
      o = { hour: '2-digit', minute: '2-digit', hour12: f.charAt(0) === '1' };
      if (f.indexOf('s') >= 0) o.second = '2-digit';
    } else {
      var g = at(el, 'data-fmt', 'long');
      o = g === 'weekday' ? { weekday: 'long', month: 'long', day: 'numeric' }
        : g === 'numeric' ? { year: 'numeric', month: '2-digit', day: '2-digit' }
        : g === 'short' ? { year: 'numeric', month: 'short', day: 'numeric' }
        : { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    }
    return o;
  }
  // Countdown units by language: day, hour, minute, second. No data-loc = English, as before.
  // Kept equal to COUNTDOWN_UNITS in frontend/js/views/slides.js (test/slide-live-kinds.test.js).
  var UNITS = {
    en: ['d', 'h', 'm', 's'],
    de: ['\u00a0Tg.', '\u00a0Std.', '\u00a0Min.', '\u00a0Sek.'],
    es: ['d', 'h', 'min', 's'],
    fr: ['j', 'h', 'min', 's'],
    hi: ['\u00a0\u0926\u093f\u0928', '\u00a0\u0918\u0902\u0970', '\u00a0\u092e\u093f\u0970', '\u00a0\u0938\u0947\u0970'],
    it: ['g', 'h', 'min', 's'],
    ja: ['\u65e5', '\u6642\u9593', '\u5206', '\u79d2'],
    nl: ['d', 'u', 'm', 's'],
    pt: ['d', 'h', 'min', 's'],
    zh: ['\u5929', '\u5c0f\u65f6', '\u5206', '\u79d2']
  };
  function units(el) {
    var l = at(el, 'data-loc', '');
    if (!l) return UNITS.en;
    if (l === 'auto') { try { l = navigator.language || 'en'; } catch (e) { l = 'en'; } }
    var p = String(l).toLowerCase().split('-')[0];
    return Object.prototype.hasOwnProperty.call(UNITS, p) ? UNITS[p] : UNITS.en;
  }
  function span(el, now) {
    var t = parseInt(at(el, 'data-to', ''), 10);
    if (!isFinite(t)) return '';
    var ms = t - now;
    if (ms <= 0) return at(el, 'data-done', '');
    var s = Math.floor(ms / 1000);
    var d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60), ss = s % 60;
    var u = units(el);
    return d > 0 ? d + u[0] + ' ' + h + u[1] + ' ' + m + u[2]
      : h > 0 ? h + u[1] + ' ' + m + u[2] + ' ' + ss + u[3]
      : m + u[2] + ' ' + ss + u[3];
  }
  var screenLocCache = null;
  function screenLoc() { return screenLocCache || (screenLocCache = screenLocale()); }
  function text(el, kind, now) {
    if (kind === 'countdown') return span(el, now);
    // No locale: the screen's language, not the engine default (lib/screen-locale.js, qa-tv-2).
    var loc = at(el, 'data-loc', '') || screenLoc();
    var tz = at(el, 'data-tz', '') || stageTz;
    var o = opts(el, kind);
    if (kind === 'clock') o = fixHourCycle(loc, o);   // lib/hour-cycle.js: 12-hour never shows 00:38
    var when = new Date(now);
    // A 24-hour clock is zero-padded ('05:04'). Chrome 53 (Android 7 WebView) ignores hour:'2-digit'
    // when hour12 is false and shows '5:04', so the hour is padded here rather than trusted to Intl.
    // Only a leading single ASCII digit followed by a separator is touched (QA pass 3, players-6).
    var pad = kind === 'clock' && at(el, 'data-fmt', '24').charAt(0) !== '1';
    function fmt(x) {
      var s = new Intl.DateTimeFormat(loc, x).format(when);
      return pad ? s.replace(/^([^0-9]*)([0-9])(?=[^0-9])/, function (m, lead, h) { return lead + '0' + h; }) : s;
    }
    if (tz) {
      o.timeZone = tz;
      try { return fmt(o); } catch (e) { delete o.timeZone; }
    }
    try { return fmt(o); } catch (e) {}
    try { return kind === 'clock' ? when.toLocaleTimeString(loc) : when.toLocaleDateString(loc); } catch (e) {}
    try { return kind === 'clock' ? when.toLocaleTimeString() : when.toLocaleDateString(); } catch (e) {}
    return '';
  }
  function tick() {
    var now = Date.now();
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var v = text(el, el.getAttribute('data-live'), now);
      if (el.textContent !== v) el.textContent = v;
    }
  }
  tick();
  setInterval(tick, 1000);
})();
</script>`;

// #790 live field patch agent, injected into a slide only when the org flag is on AND the slide
// has at least one marked ds field. The player postMessages {type:'st-ds-patch', id, fields} when a
// data source changes; we set textContent (never HTML) on the matching [data-ds] nodes and ack what
// we applied, so the player knows it does not need to reload the slide. Any other message is ignored.
// This is just another inline script in the page, exactly like FIT_SCRIPT/LIVE_SCRIPT above.
const PATCH_SCRIPT = `<script>
(function(){
  function sel(k){ try { return (window.CSS && CSS.escape) ? CSS.escape(k) : k; } catch(e){ return k; } }
  function apply(f){
    var out=[];
    for (var k in f){ if(!Object.prototype.hasOwnProperty.call(f,k)) continue;
      var n=document.querySelectorAll('[data-ds="'+sel(k)+'"]');
      if(!n.length) continue;
      for(var i=0;i<n.length;i++){ var v=f[k]==null?'':String(f[k]); var fb=n[i].getAttribute('data-ds-fallback'); n[i].textContent=String(v===''&&fb?fb:v); }
      out.push(k);
    }
    return out;
  }
  window.addEventListener('message',function(ev){
    var d=ev.data;
    if(!d||d.type!=='st-ds-patch'||!d.fields||typeof d.fields!=='object') return;
    var applied=apply(d.fields);
    try{ (ev.source||window.parent).postMessage({type:'st-ds-patch-ack',id:d.id,applied:applied},'*'); }catch(e){}
  });
})();
</script>`;

/*
 * "Show this element when ..." on the screen itself (lib/slide-visibility.js).
 *
 * ⚠️ THE PAGE RE-EVALUATES; THE SERVER ONLY PAINTS THE FIRST FRAME. A slide page is cached for a
 * year by its rev and re-rendered only when its data changes, so a condition like "now between
 * start and end" decided once on the server would never flip at 14:00. The server marks hidden
 * elements `vh` so the first paint is right (and stays right on an engine whose script never
 * runs); this script then runs the same evaluator every second, in the screen's zone, and again
 * when a data patch (#790) brings new values. No player change: everything is in the page.
 *
 * The evaluator's own source is inlined, so the screen runs exactly the code the tests cover.
 * Values travel as JSON in an escaped attribute and are only ever compared, never inserted.
 */
const VIS_SOURCE = require('node:fs').readFileSync(require.resolve('./slide-visibility'), 'utf8');
// security-ok(server-html-interp): VIS_SOURCE is this repository's own lib/slide-visibility.js read at load, no request data; the tests pin it free of any closing-tag sequence
const VIS_SCRIPT = `<script>
${VIS_SOURCE}
(function(){
  var V=window.STSlideVis, stage=document.querySelector('.stage');
  if(!V||!stage) return;
  var vals={}, tz=stage.getAttribute('data-st-tz')||'';
  try{ vals=JSON.parse(stage.getAttribute('data-st-vv')||'{}')||{}; }catch(e){ vals={}; }
  var els=document.querySelectorAll('[data-st-vc]'), conds=[];
  for(var i=0;i<els.length;i++){ var c=null; try{ c=JSON.parse(els[i].getAttribute('data-st-vc')); }catch(e){} conds.push(c); }
  var was=[];
  // A hidden video is paused so it gives its hardware decoder back; it plays again once shown.
  function media(el,show){
    var vs=el.getElementsByTagName('video');
    for(var j=0;j<vs.length;j++){
      try{
        if(!show) vs[j].pause();
        else if(vs[j].paused){ var pr=vs[j].play(); if(pr&&typeof pr.then==='function') pr.then(null,function(){}); }
      }catch(e){}
    }
  }
  function run(){
    var now=new Date().getTime();
    for(var i=0;i<els.length;i++){
      var show=conds[i]?V.evaluate(conds[i],vals,now,tz):true, cls=' '+els[i].className+' ';
      var hidden=cls.indexOf(' vh ')>=0;
      if(show&&hidden) els[i].className=cls.replace(' vh ',' ').replace(/^\\s+|\\s+$/g,'');
      else if(!show&&!hidden) els[i].className+=' vh';
      // Hidden: paused again every tick (a no-op once paused), so nothing that starts it meanwhile
      // (the offline media swap, an autoplay retry) keeps it running out of sight.
      if(was[i]!==show){ was[i]=show; media(els[i],show); }
      else if(!show) media(els[i],false);
    }
  }
  run();
  setInterval(run,1000);
  window.addEventListener('message',function(ev){
    var d=ev.data;
    if(!d||d.type!=='st-ds-patch'||!d.fields||typeof d.fields!=='object') return;
    var hit=false;
    for(var k in d.fields){ if(Object.prototype.hasOwnProperty.call(d.fields,k)&&Object.prototype.hasOwnProperty.call(vals,k)){ vals[k]=d.fields[k]; hit=true; } }
    if(hit) run();
  });
})();
</script>`;

/*
 * #790: like interpolateDataSources but returns the PIECES, so the renderer can wrap each
 * {{ds:slug.key}} value in its own <span data-ds="slug.key"> for live patching. Each piece is
 * escaped on its own at the call site, so the output is identical in text to the plain path, just
 * segmented. Returns null when the text has no ds tag (the caller keeps the plain-string path).
 */
/*
 * QA pass 9: `{{ds:slug.key|text}}` shows `text` while the field is empty (a timetable feed that
 * returned an empty list showed "B12:  at  B14: "). Up to 100 characters, no braces or line breaks.
 * The plain `{{ds:slug.key}}` form is unchanged.
 */
// A fresh global regex each call (a shared /g one carries lastIndex between callers).
const dsFallbackTag = () => /\{\{ds:([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_]+)(?:\|([^{}\r\n]{0,100}))?\}\}/g;

function interpolateSegments(text, resolveData) {
  if (typeof text !== 'string' || !text.includes('{{ds:')) return null;
  const re = dsFallbackTag();
  const segs = [];
  let last = 0; let m; let any = false;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) segs.push({ text: text.slice(last, m.index) });
    let val = '';
    if (typeof resolveData === 'function') {
      const v = resolveData(m[1], m[2]);
      if (v !== undefined && v !== null) {
        if (typeof v === 'object') { try { val = JSON.stringify(v); } catch (_) { val = ''; } }
        else val = String(v);
      }
    }
    const fallback = m[3] !== undefined ? m[3].trim() : null;
    if (val === '' && fallback) val = fallback;
    segs.push({ slug: m[1], key: m[2], value: val.slice(0, MAX_FIELD_CHARS), ...(fallback ? { fallback } : {}) });
    any = true;
    last = m.index + m[0].length;
  }
  if (!any) return null;
  if (last < text.length) segs.push({ text: text.slice(last) });
  return segs;
}

function interpolateDataSources(text, resolveData) {
  // ⚠️ CALL-SITE INVARIANT: this may ONLY be used to interpolate into field VALUES (never into
  // raw HTML/template markup). The output is inserted via `escapeHtml(fields[slot])` at every
  // point that touches the DOM, so a data-source value carrying markup is neutralised there.
  // If you need to bring a value into markup in a new place, keep escaping it on the way out —
  // do not use this function to build HTML.
  if (typeof text !== 'string' || !text.includes('{{ds:')) return text;
  return text.replace(dsFallbackTag(), (match, slug, key, fb) => {
    const fallback = fb !== undefined ? fb.trim().slice(0, MAX_FIELD_CHARS) : '';
    if (typeof resolveData === 'function') {
      const val = resolveData(slug, key);
      if (val !== undefined && val !== null) {
        let out;
        if (typeof val === 'object') {
          try { out = JSON.stringify(val).slice(0, MAX_FIELD_CHARS); }
          catch (_) { out = ''; }
        } else out = String(val).slice(0, MAX_FIELD_CHARS);
        return out === '' ? fallback : out;
      }
    }
    return fallback;
  });
}

/*
 * #1093: one deck, a layout per screen shape. A shape is { aspect, elements: { <slot>: { x, y, w,
 * h, hidden } } }, the box overrides lib/slide-deck.js keeps per extra shape. This applies them to a
 * STORED slide config (template.elements[].box) and stamps the shape's aspect, so normalizeSlide
 * then clamps the numbers like any other box. Content, style, motion and taps are untouched: only
 * the boxes move, and a `hidden` element is left out of this shape. An element with no override
 * keeps its main layout box. Elements are matched by slot, the identifier the stored document
 * already has (the editor keeps slots unique within a slide).
 *
 * Pure and total: anything unusable returns the config as given.
 */
function applyShapeLayout(rawConfig, shape) {
  const cfg = (rawConfig && typeof rawConfig === 'object') ? rawConfig : {};
  if (!shape || typeof shape !== 'object' || !ASPECT_RE.test(String(shape.aspect || ''))) return cfg;
  const tpl = (cfg.template && typeof cfg.template === 'object') ? cfg.template : {};
  const over = (shape.elements && typeof shape.elements === 'object' && !Array.isArray(shape.elements)) ? shape.elements : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(over, k);
  const els = Array.isArray(tpl.elements) ? tpl.elements : [];
  const out = [];
  for (const e of els) {
    const slot = e && typeof e === 'object' && typeof e.slot === 'string' ? e.slot : null;
    const o = slot && has(slot) && over[slot] && typeof over[slot] === 'object' ? over[slot] : null;
    if (!o) { out.push(e); continue; }
    if (o.hidden === true) continue;
    const box = { ...((e.box && typeof e.box === 'object') ? e.box : {}) };
    for (const k of ['x', 'y', 'w', 'h']) if (typeof o[k] === 'number' && Number.isFinite(o[k])) box[k] = o[k];
    out.push({ ...e, box });
  }
  return { ...cfg, template: { ...tpl, aspect: String(shape.aspect), elements: out } };
}

/**
 * Join the template to the record and emit a standalone document.
 *
 * `resolveImage(contentId)` returns a URL or null; injected rather than imported so this module
 * stays a pure function of its inputs and can be tested without a database.
 */
function renderSlideHtml(rawConfig, opts = {}) {
  // #1093: `opts.shape` renders one of the deck's extra layouts. Absent, the config is untouched.
  const slide = normalizeSlide(opts.shape ? applyShapeLayout(rawConfig, opts.shape) : rawConfig);
  const resolveImage = typeof opts.resolveImage === 'function' ? opts.resolveImage : () => null;
  /*
   * `resolvePoster(contentId)`: the URL of a video's first-frame still (lib/video-poster.js), or null.
   * Shown by <video poster> until the clip has its first frame decoded, so the box is the clip's own
   * picture instead of black, and the clip starts on that same picture. Optional, like resolveImage:
   * without it (a preview, a test, a renderer that does not pass it) the page is what it was.
   */
  const resolvePoster = typeof opts.resolvePoster === 'function' ? opts.resolvePoster : () => null;

  let resolveData = typeof opts.resolveData === 'function' ? opts.resolveData : null;
  if (!resolveData && opts.dataSources && typeof opts.dataSources === 'object') {
    resolveData = (slug, key) => {
      const s = opts.dataSources[slug] || opts.dataSources[slug.toLowerCase()];
      if (s && typeof s === 'object') {
        const val = s[key] !== undefined ? s[key] : (s.data && s.data[key]);
        return val;
      }
      return opts.dataSources[`${slug}.${key}`];
    };
  }

  const fields = { ...slide.fields };
  // #790: when the org flag is on, also record the ds segments of each field so the renderer can
  // mark them for live patching. Off = exactly the old path, no markers, no agent.
  const fieldMarkers = opts.fieldMarkers === true;
  const fieldSegments = {};
  if (resolveData) {
    for (const [k, v] of Object.entries(fields)) {
      if (typeof v === 'string') {
        if (fieldMarkers) {
          const segs = interpolateSegments(v, resolveData);
          if (segs) fieldSegments[k] = segs;
        }
        // Re-capped AFTER interpolation. Each token is capped on its own, but ninety tokens in a
        // 2000-char field expanded to ~180KB, ~10MB a slide, served immutable to every player.
        // MAX_FIELD_CHARS is the bound the renderer promises; it holds for the assembled value.
        fields[k] = interpolateDataSources(v, resolveData).slice(0, MAX_FIELD_CHARS);
      }
    }
  }
  /*
   * ⚠️ INJECTED, LIKE resolveImage, AND FOR THE SAME REASON. An uploaded font is a row scoped to a
   * workspace, and the lookup that enforces that belongs with the route that knows the workspace —
   * not in a pure renderer. Absent (tests, previews) every `u:` reference simply falls back.
   */
  const resolveCustomFont = typeof opts.resolveFont === 'function' ? opts.resolveFont : () => null;

  // Resolved once: the same font may be referenced by several elements, and a lookup per element
  // would hit the database once per line of text on the slide.
  const customs = new Map();
  for (const e of slide.elements) {
    const id = e.style && e.style.font;
    if (!slideFonts.isCustom(id) || customs.has(id)) continue;
    customs.set(id, resolveCustomFont(slideFonts.customId(id)) || null);
  }

  /*
   * ⚠️ A `u:` reference whose upload is gone falls back to the DEFAULT family, not to nothing.
   * The alternative — emitting the missing family name anyway — gives the browser a face it cannot
   * load and no fallback, so the text renders in whatever the platform picks, differently on every
   * panel. That is the exact failure the bundled set was built to end.
   */
  const fontFamilyFor = (id) => {
    if (!slideFonts.isCustom(id)) return slideFonts.fontStack(id);
    const f = customs.get(id);
    if (!f) return slideFonts.fontStack(slideFonts.DEFAULT_FAMILY);
    const generic = f.format === 'otf' || f.format === 'ttf' ? 'sans-serif' : 'sans-serif';
    return `'${f.css_family}', ${generic}`;
  };

  /*
   * "Show this element when ..." (lib/slide-visibility.js). The values the conditions read, raw,
   * keyed 'slug.key' like the #790 field patch, with null for a field that has no value yet so a
   * later patch can still fill it. Only computed when an element has a condition: every other
   * slide renders byte for byte as before.
   */
  const visConds = slide.elements.map((e) => e.visibleWhen || null);
  const hasVis = visConds.some(Boolean);
  // Interactive slides: the tap script only on a slide with a tap action or that waits for people.
  // QA devices-2: a page opened from an interactive slide (the /render route's st_home + st_idle,
  // slideTap.homeIdle) keeps the home slide's idle time when it has none of its own, so it still
  // goes home, and gets the tap script for that even with no taps of its own.
  const carriedIdle = Number.isInteger(opts.homeIdle) && opts.homeIdle > 0 ? opts.homeIdle : 0;
  const interactive = slide.interactive || (carriedIdle ? { idle_sec: carriedIdle } : null);
  const hasTap = !!interactive || slide.elements.some((e) => e.tap);
  const screenTz = typeof opts.timezone === 'string' && opts.timezone.length <= 64 && TZ_RE.test(opts.timezone)
    ? opts.timezone : '';
  const visTz = hasVis ? screenTz : '';
  /*
   * A clock or date with no zone of its own shows the SCREEN's zone (the one schedules and the
   * conditions above use), not the panel's OS clock zone, which on signage is often UTC or whatever
   * the installer left (3.3.0 emulator pass). It rides the stage as data-st-ctz, separate from the
   * conditions' data-st-tz, because only a KNOWN zone may move a clock (see clockTimezone below).
   */
  // opts.clockTimezone (the /render route) is the screen's zone only when it is KNOWN: a device left
  // on the default 'UTC' that never reported its OS zone would otherwise turn a correct local clock
  // into UTC. Callers that pass only `timezone` (tests, previews with a zone) use that.
  const clockZone = opts.clockTimezone !== undefined ? opts.clockTimezone : opts.timezone;
  const clockTz = typeof clockZone === 'string' && clockZone.length <= 64 && TZ_RE.test(clockZone) ? clockZone : '';
  const liveTz = clockTz && slide.elements.some((e) => (e.kind === 'clock' || e.kind === 'date') && !(e.cfg && e.cfg.tz))
    ? clockTz : '';

  const visNow = Number.isFinite(opts.now) ? opts.now : Date.now();
  const visValues = {};
  for (const c of visConds) {
    for (const tag of slideVis.refs(c)) {
      const k = slideVis.tagKey(tag);
      if (!k || Object.prototype.hasOwnProperty.call(visValues, k)) continue;
      const m = /^\{\{ds:([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_]+)\}\}$/.exec(tag);
      let v;
      try { v = resolveData && m ? resolveData(m[1], m[2]) : undefined; } catch (_) { v = undefined; }
      if (typeof v === 'string') v = v.slice(0, MAX_VIS_VALUE);
      else if (typeof v !== 'number' && typeof v !== 'boolean') v = null;
      visValues[k] = v;
    }
  }

  // Decoders left for element videos once a background video has taken its one.
  let videoBudget = MAX_SLIDE_VIDEOS - (slide.backgroundVideoContentId ? 1 : 0);
  // Lettering elements with no artwork, set in type instead (#1072): they need their face emitted.
  const typedLettering = new Set();
  const body = slide.elements.map((e) => {
    const s = e.style;
    const css = [
      `left:${e.x}%`, `top:${e.y}%`, `width:${e.w}%`,
      e.h == null ? '' : `height:${e.h}%`,
      // --st-o is where the entrance keyframes END. They used to end at opacity:1 with fill-mode
      // both, which overrode this very declaration: a 9%-opaque box with a slide-in rendered
      // fully opaque. On an engine without custom properties the keyframe value is dropped and
      // the plain opacity below still applies.
      s.opacity === 1 ? '' : `opacity:${s.opacity};--st-o:${s.opacity}`,
      e.motion && motionFx.isAcross(e.motion.animation) ? `--st-x:${Number(e.x) || 0}` : '',
      s.radius ? `border-radius:${s.radius}cqw` : '',
    ];

    if (e.motion) {
      const m = e.motion;
      css.push(
        `animation-name:${ANIMATIONS[m.animation]}`,
        `animation-duration:${m.duration}s`,
        `animation-delay:${m.delay}s`,
        `animation-timing-function:${EASINGS[m.easing]}`,
        // ⚠️ `both`, so the element holds its FROM state through the delay. Without it every
        // element is painted in place on frame one and then jumps to its entrance when its delay
        // elapses — the slide flashes its finished layout before animating into it.
        'animation-fill-mode:both',
      );
    }

    if (e.kind === 'rule' || e.kind === 'box') {
      css.push(...fillCss(s.color, s.gradient));
      return `<div class="e" style="${css.filter(Boolean).join(';')}"></div>`;
    }

    if (e.kind === 'image') {
      const url = resolveImage(e.contentId);
      css.push('overflow:hidden');
      // Only the non-default is emitted, so every slide authored before this renders byte for byte
      // as it did — a layout change nobody asked for is a worse bug than a missing option.
      const fitCls = e.cfg.fit === 'contain' ? ' class="fit"' : '';
      const drift = e.drift ? ` style="${motionFx.driftCss(e.drift)}"` : '';
      const inner = url
        ? `<img${fitCls}${drift}${cidAttr(url, e.contentId)} src="${escapeHtml(url)}" alt="">`
        // A slide whose photo is missing says so, quietly, rather than leaving a hole an operator
        // has to guess at. It is deliberately unobtrusive: on a wall this is better than a red box.
        : `<div class="ph"></div>`;
      return `<div class="e" style="${css.filter(Boolean).join(';')}">${inner}</div>`;
    }

    if (e.kind === 'video') {
      css.push('overflow:hidden');
      /*
       * ⚠️ MUTED, LOOPING, AND AT MOST MAX_SLIDE_VIDEOS PER SLIDE (the background video counts).
       *
       * Muted because a muted clip is the only kind every engine autoplays without a gesture: zone
       * iframes carry no allow="autoplay", and Tizen's widget iframe neither. Capped because each
       * <video> is a hardware decoder on a Pi or an Android stick, and a slide that asks for four
       * gets some of them black, differently on every model. Past the cap the element is the same
       * quiet placeholder a missing photo gets, so the layout still reads.
       *
       * hwz="off" for the reason the background video has it (see bgLayers below): BrightSign draws
       * a hardware video on a plane BEHIND the page, and a clip with a caption on top of it would
       * lose the caption. Every other engine ignores the attribute.
       */
      const url = videoBudget > 0 ? resolveImage(e.contentId) : null;
      if (url) videoBudget -= 1;
      const fitCls = e.cfg.fit === 'contain' ? ' class="fit"' : '';
      const drift = e.drift ? ` style="${motionFx.driftCss(e.drift)}"` : '';
      const posterUrl = url ? resolvePoster(e.contentId) : null;
      const inner = url
        ? `<video${fitCls}${drift}${cidAttr(url, e.contentId)} autoplay muted loop playsinline hwz="off"`
          + `${posterUrl ? ` poster="${escapeHtml(posterUrl)}"` : ''} src="${escapeHtml(url)}"></video>`
        : `<div class="ph"></div>`;
      return `<div class="e" style="${css.filter(Boolean).join(';')}">${inner}</div>`;
    }

    if (e.kind === 'lettering') {
      const url = resolveImage(e.contentId);
      css.push('overflow:hidden');
      /*
       * ⚠️ THE ALT TEXT IS THE ACTUAL WORDS, from the field. A headline that is a picture is
       * invisible to a screen reader, to a search, and to anybody reading this document as text —
       * and the one thing we reliably know about the picture is what it was asked to say.
       */
      const words = escapeHtml(fields[e.slot] || '');
      /*
       * #1072: NO ARTWORK, SO SET THE WORDS IN TYPE. A lettering element without its picture (added
       * from the palette before generating, or whose upload is gone) used to be the quiet empty box a
       * missing photo gets, and the words, the one thing we know it should say, never reached the
       * screen. Centred in the element's own colour, size and font, the same fallback the layered
       * generator takes when lettering cannot be generated. Empty words keep the placeholder.
       */
      if (!url && words) {
        typedLettering.add(e);
        css.push(
          `color:${s.color}`,
          `font-family:${fontFamilyFor(s.font)}`,
          `font-size:${s.size}cqw`,
          `font-weight:${s.weight}`,
          'text-align:center',
          // The -webkit- forms first, for the older TV engines (Tizen 2.x/3.x, webOS 3) this also plays on.
          'display:-webkit-flex', 'display:flex', '-webkit-align-items:center', 'align-items:center',
          '-webkit-justify-content:center', 'justify-content:center',
        );
        // security-ok(server-html-interp): css holds the same normalizeSlide values the plain text branch below emits (validated colour, allowlisted font stack, clamped numbers) plus fixed literals; words is escapeHtml'd above
        return `<div class="e t"${rtlDirAttr(words)} style="${css.filter(Boolean).join(';')}">${words}</div>`;
      }
      const inner = url
        ? `<img class="fit"${cidAttr(url, e.contentId)} src="${escapeHtml(url)}" alt="${words}">`
        : `<div class="ph"></div>`;
      return `<div class="e" style="${css.filter(Boolean).join(';')}">${inner}</div>`;
    }

    if (e.kind === 'trend') {
      const [aw, ah] = String(slide.aspect || '16:9').split(':').map(Number);
      const svg = trendLib.trendSvg(fields[e.slot], e.w, (e.h == null ? 10 : e.h) * (ah > 0 && aw > 0 ? ah / aw : 9 / 16), s.color, e.cfg.wave);
      if (e.h == null) css.push('height:10%');
      // security-ok(server-html-interp): css holds normalizeSlide values (clamped numbers, validated colour); svg is trendSvg's own markup, built from parsed numbers and an escaped colour
      return `<div class="e" style="${css.filter(Boolean).join(';')}">${svg || '<div class="ph"></div>'}</div>`;
    }

    if (e.kind === 'qr') {
      // cfg.fg, NOT s.color — see kindConfig for the white-on-white failure that caused.
      const svg = qrSvg(fields[e.slot] || '', e.cfg.ec, e.cfg.fg, e.cfg.bg);
      css.push('overflow:hidden');
      // The same quiet placeholder a missing photo gets, for the same reason: an empty payload or
      // one too long to encode should leave a gap somebody notices, not break the slide.
      return `<div class="e" style="${css.filter(Boolean).join(';')}">${svg || '<div class="ph"></div>'}</div>`;
    }

    css.push(
      `color:${s.color}`,
      `font-family:${fontFamilyFor(s.font)}`,
      `font-size:${s.size}cqw`,
      `font-weight:${s.weight}`,
      `text-align:${s.align}`,
    );
    const live = KINDS[e.kind].live;
    if (live) {
      /*
       * ⚠️ EVERY ONE OF THESE VALUES IS ESCAPED ON THE WAY INTO THE ATTRIBUTE, even though
       * normalizeSlide already restricted each to an allowlist, a structural regex or a number.
       * That is the pairing the header describes and it is not redundancy for its own sake: the day
       * somebody adds a format or widens a regex, this line is what decides whether that becomes a
       * markup bug. `data-done` in particular carries operator text straight from a field.
       */
      const attrs = [`data-live="${escapeHtml(live)}"`];
      if (live === 'countdown') {
        if (e.cfg.target != null) attrs.push(`data-to="${e.cfg.target}"`);
        attrs.push(`data-done="${escapeHtml(fields[e.slot] || '')}"`);
        // Only when the element says something about language: a stored countdown without a
        // locale key renders byte-for-byte as before. '' (the screen's own) travels as "auto".
        if (e.cfg.locale != null) attrs.push(`data-loc="${escapeHtml(e.cfg.locale || 'auto')}"`);
      } else {
        attrs.push(`data-fmt="${escapeHtml(e.cfg.format)}"`);
        if (e.cfg.tz) attrs.push(`data-tz="${escapeHtml(e.cfg.tz)}"`);
        if (e.cfg.locale) attrs.push(`data-loc="${escapeHtml(e.cfg.locale)}"`);
      }
      // security-ok(server-html-interp): css holds normalizeSlide values (clamped numbers, validated colour, allowlisted font stack and align); every attrs value is escapeHtml'd or a number above; rtlDirAttr returns a fixed literal
      return `<div class="e t live"${rtlDirAttr(fields[e.slot], e.cfg.locale)} ${attrs.join(' ')} style="${css.filter(Boolean).join(';')}"></div>`;
    }

    if (fieldMarkers && fieldSegments[e.slot]) {
      // #790: each ds value in its own [data-ds] span, every piece escaped exactly as the plain
      // path would escape the whole string, so the only difference is the wrapping spans.
      const marked = fieldSegments[e.slot].map((seg) => (seg.slug
        // Slug lowercased so the marker matches the field-patch push, which only knows the source's
        // canonical slug (slugs are matched case-insensitively, as showsChange in data-sources does).
        // The key stays exact: Temp and temp are different fields.
        ? `<span data-ds="${escapeHtml(seg.slug.toLowerCase())}.${escapeHtml(seg.key)}"${seg.fallback ? ` data-ds-fallback="${escapeHtml(seg.fallback)}"` : ''}>${escapeHtml(seg.value)}</span>`
        : escapeHtml(seg.text))).join('');
      // security-ok(server-html-interp): css holds normalizeSlide values (clamped numbers, validated colour, allowlisted font stack and align); every piece of marked is escapeHtml'd above; rtlDirAttr returns a fixed literal
      return `<div class="e t"${rtlDirAttr(marked)} style="${css.filter(Boolean).join(';')}">${marked}</div>`;
    }
    // security-ok(server-html-interp): css holds normalizeSlide values (clamped numbers, validated colour, allowlisted font stack and align); rtlDirAttr returns a fixed literal
    return `<div class="e t"${rtlDirAttr(fields[e.slot])} style="${css.filter(Boolean).join(';')}">${escapeHtml(fields[e.slot] || '')}</div>`;
  }).map((html, i) => {
    // A condition rides as data on the element; `vh` hides it until (or while) it does not hold.
    const cond = visConds[i];
    if (cond) {
      const shown = slideVis.evaluate(cond, visValues, visNow, visTz);
      /*
       * ⚠️ A FUNCTION, NOT A STRING, HERE AND FOR THE TWO BELOW. In a replacement string "$&", "$`" and
       * "$'" are read as the match and the text around it, so an escaped value holding one put
       * unescaped markup back into the page. What a function returns is inserted as it is.
       */
      // security-ok(server-html-interp): the condition is normalizeSlide's output (allowlisted ops, tags matched by a strict regex, a 200-char value) and is escapeHtml'd as a whole
      html = html.replace(/^<div class="e/, () => `<div data-st-vc="${escapeHtml(JSON.stringify(cond))}" class="e${shown ? '' : ' vh'}`);
    }
    /*
     * An exit is carried as data and armed by EXIT_SCRIPT, never written into the style above: when
     * it starts depends on how long THIS mount of the slide stays up, which only the player knows
     * (see EXIT_SCRIPT). Every element's markup starts with `<div class="e`, so the attribute goes
     * in front of the class without touching what each kind built.
     */
    /*
     * A tap action rides as data, like a condition: TAP_SCRIPT acts on it. A 'slide' tap names the
     * other slide's WIDGET (publish's links); one whose slide is gone or never published does nothing.
     */
    const tap = slide.elements[i].tap;
    if (tap) {
      const to = tap.action === 'url' ? tap.url : tap.action === 'slide' ? ((slide.links || {})[tap.slide] || '') : '';
      if (tap.action !== 'slide' || to) {
        // security-ok(server-html-interp): the action is one of three words and the target an http(s) URL checked by slide-tap.webUrl or a widget id matched by a strict regex, both escapeHtml'd
        // tabindex + role (QA tv2-6): a TV remote reaches it too; TAP_SCRIPT moves focus with the arrows.
        html = html.replace(/^<div /, () => `<div data-st-tap="${escapeHtml(tap.action)}"${to ? ` data-st-to="${escapeHtml(to)}"` : ''} tabindex="0" role="button" `);
      }
    }
    const fx = slide.elements[i].textFx;
    if (fx) {
      // security-ok(server-html-interp): one of slide-motion.TEXT_FX's fixed words and a clamped number
      html = html.replace(/^<div /, () => `<div data-st-fx="${fx.type}" data-st-fs="${fx.spread}" `);
    }
    const x = slide.elements[i].exit;
    if (!x) return html;
    const attr = `data-st-x="${EXIT_ANIMATIONS[x.animation]}" data-st-xd="${x.duration}" data-st-xl="${x.lead}"`
      + ` data-st-xe="${escapeHtml(EASINGS[x.easing])}" data-st-xi="${motionFx.entranceEnd(slide.elements[i])}"`;
    // security-ok(server-html-interp): attr is built from normalizeSlide's output only: a name from the fixed EXIT_ANIMATIONS map, clamped numbers, and an escapeHtml'd easing
    return html.replace(/^<div /, () => `<div ${attr} `);
  }).join('\n    ');

  /*
   * ⚠️ @font-face FOR EXACTLY THE FAMILIES THIS SLIDE USES, emitted into the document itself.
   *
   * It cannot be a stylesheet link: the player mounts this in an iframe sandboxed to allow-scripts
   * with NO allow-same-origin, so the frame is an opaque origin and every subresource fetch from it
   * is cross-origin. A font fetch in that position is CORS-restricted in a way an image is not —
   * which is why the /fonts mount sets Access-Control-Allow-Origin, and why fonts do NOT ride
   * /uploads/content (hardenUploadResponse forces octet-stream + attachment on anything outside the
   * inline-safe set, and a font served that way is refused under nosniff).
   */
  const customFaces = [...customs.values()].filter(Boolean)
    .map((f) => slideFonts.customFace(f)).join('\n  ');

  const faces = require('./slide-fonts').fontFaceCss(
    /*
     * ⚠️ FILTERED ON KIND, NOT ON size. The obvious filter is `e.style.size` — and it is wrong,
     * because normalizeSlide CLAMPS size to a default of 3 for every element including rules and
     * panels. So every slide, even one that is nothing but a coloured bar, asked for a font it
     * could not possibly show. A test caught it; reading the code did not.
     */
    /*
     * ⚠️ Bundled families only — a `u:` id is not one, and handing it to fontFaceCss would quietly
     * emit the DEFAULT family's face under a custom name.
     *
     * ⚠️ PLUS the default, when a `u:` reference could not be resolved. fontFamilyFor falls back to
     * the default family for a missing upload — and without declaring its face, that fallback is
     * INERT: the browser is asked for 'Inter', has no rule for it, and lands on the platform's own
     * sans. Which is the exact "different on every panel" failure the bundled set exists to end.
     * Caught by looking at the emitted HTML, not by reading this function.
     */
    slide.elements
      .filter((e) => (KINDS[e.kind] && KINDS[e.kind].glyphs) || typedLettering.has(e))
      .map((e) => (slideFonts.isCustom(e.style.font)
        ? (customs.get(e.style.font) ? null : slideFonts.DEFAULT_FAMILY)
        : e.style.font))
      .filter(Boolean));

  /*
   * ⚠️ THE PHOTO IS A LAYER UNDER THE ELEMENTS, NOT A body background.
   *
   * `background-image` on body cannot carry a scrim without a second element anyway, and the
   * elements are absolutely positioned inside .stage — putting the photo on body would leave it
   * outside the container that `container-type:size` establishes, so it would not track the stage
   * on a zoned layout.
   */
  const bgUrl = slide.backgroundContentId ? resolveImage(slide.backgroundContentId) : null;
  const bgVideoUrl = slide.backgroundVideoContentId ? resolveImage(slide.backgroundVideoContentId) : null;
  // The operator's own background photo stays the poster when there is one; otherwise the clip's
  // first frame (lib/video-poster.js), so a video background without a photo is no longer black
  // until it decodes.
  const bgPosterUrl = bgUrl || (bgVideoUrl ? resolvePoster(slide.backgroundVideoContentId) : null);

  /*
   * ⚠️ ALWAYS MUTED, AND THAT IS NOT A DEFAULT — IT IS THE ONLY OPTION.
   *
   * Three separate reasons, any one of which is sufficient. Autoplay without a gesture is only
   * permitted for muted media, so an unmuted background would simply never start. A slide is one
   * item among many on a wall, and the player already decides which ZONE owns the audio
   * (showZoneItem mutes every zone but the first) — a widget that made its own noise would fight
   * that decision from inside an iframe it cannot see out of. And a background is scenery; scenery
   * that talks over the video in the next zone is a support call.
   *
   * ⚠️ hwz="off" IS FOR BRIGHTSIGN AND IS THE WHOLE REASON THIS RENDERS AT ALL THERE.
   *
   * With hardware z-order the video decodes onto a plane the DOM sits BEHIND, so a background
   * video would play OVER the headline and the cut-outs — the exact inverse of a background. The
   * codebase already documents this for transitions and PiP (brightsign/st-bridge.js, and
   * suppressMedia in the player, which pauses video rather than covering it because covering it
   * does not work). `hwz="off"` asks that element to decode into the graphics plane instead, where
   * it composites normally.
   *
   * It is per-element and reversible, deliberately unlike roVideoMode.SetGraphicsZOrder("front") —
   * which st-bridge.js:482 says was left alone because changing z-order globally risks hiding video
   * entirely on players that currently work. Every other platform ignores an unknown attribute.
   */
  const bgDrift = motionFx.driftCss(slide.backgroundDrift);
  const bgLayers = (bgVideoUrl
    ? `<video class="bg"${bgDrift ? ` style="${escapeHtml(bgDrift)}"` : ''}${cidAttr(bgVideoUrl, slide.backgroundVideoContentId)} autoplay muted loop playsinline hwz="off"`
      + `${bgPosterUrl ? ` poster="${escapeHtml(bgPosterUrl)}"` : ''}`
      + ` src="${escapeHtml(bgVideoUrl)}"></video>`
    : bgUrl ? `<div class="bg"${cidAttr(bgUrl, slide.backgroundContentId)} style="background-image:url(${escapeHtml(cssUrl(bgUrl))})${bgDrift ? `;${escapeHtml(bgDrift)}` : ''}"></div>` : '')
    + ((bgUrl || bgVideoUrl) && slide.backgroundDim > 0
      ? `<div class="scrim" style="background:rgba(0,0,0,${slide.backgroundDim})"></div>` : '');

  /*
   * The shape, as two numbers for the fitter. ASPECT_RE guarantees two small integers; a zero would
   * divide the stage out of existence, so it falls back to the editor's default rather than trusting
   * arithmetic it cannot do.
   */
  const [aw, ah] = String(slide.aspect || '16:9').split(':').map((n) => parseInt(n, 10));
  const wall = opts.wall === true ? require('./slide-wall') : null;   // one canvas over several screens
  const fitScript = (wall ? wall.WALL_FIT : FIT_SCRIPT)
    .replace('__AW__', String(aw > 0 ? aw : 16))
    .replace('__AH__', String(ah > 0 ? ah : 9))
    .replace('__FILL__', opts.fill === true ? '1' : '0');

  /*
   * A see-through slide (slide.transparent) clears both the stage colour and the black letterbox
   * on html/body, exactly what lib/backgrounds.js TRANSPARENT_CSS forces for a ticked item, so a
   * banner slide over a zone shows that zone in its bars too, and a player that ignores the item
   * flag still shows it see-through. The CSS comment below stays as it is: a slide without the
   * setting must render byte-for-byte as before, since screens cache its page by widget_rev.
   */
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  ${faces}${customFaces ? `\n  ${customFaces}` : ''}
  /* Black, not the slide's colour: this is what shows in the letterbox bars beside a slide whose
     shape is not the panel's, and a bar painted in the slide's own background reads as a broken
     layout rather than as the edge of the slide. */
  html,body { margin:0; height:100%; overflow:hidden; background:${slide.transparent ? 'transparent' : '#000'}; }
  /* ⚠️ container-type:size is what makes every cqw above mean anything on an engine that HAS
     container queries. Without it the units resolve against the viewport and a slide inside a ZONE
     renders at full-screen sizes. FIT_SCRIPT overwrites those sizes in px, so this is the path a
     slide takes only until the script runs — and the whole path on an engine where it cannot.
     The width/height are the old full-box stage, and stay that way if the script never runs.
     overflow:hidden clips to the stage rather than to the page, so nothing spills into the bars. */
  .stage { position:relative; width:100%; height:100%; overflow:hidden;
           background:${slide.transparent ? 'transparent' : slide.background}; container-type:size; }
  .e { position:absolute; }${hasTap ? `
  [data-st-tap] { cursor:pointer; -webkit-tap-highlight-color:transparent; user-select:none; -webkit-user-select:none; outline:none; }
  /* Remote control (QA tv2-6): a ring on the focused element, only once the arrows are in use. */
  body.st-keys [data-st-tap]:focus, body.st-keys [data-st-tap].st-kf { outline:0.6vmin solid #3b82f6; outline-offset:0.4vmin; }` : ''}${hasVis ? `
  /* An element whose "show when" does not hold right now (lib/slide-visibility.js). Each one
     with a condition sits on its own layer: Android 7's WebView (Chrome 53) left a black band
     where an element on the stage's layer was taken away, because it did not repaint what was
     under it. On its own layer there is nothing to repaint; the layer is simply dropped. */
  [data-st-vc] { will-change:transform; backface-visibility:hidden; -webkit-backface-visibility:hidden; }
  .e.vh { display:none !important; }` : ''}
  /* Both fill the stage and sit beneath every element, in source order: photo, then scrim. */
  /* no-repeat matters: background-size:cover cannot compute a cover scale for an image with no
     intrinsic size (an SVG logo/wordmark, or an image whose dimensions have not loaded yet), and
     the CSS default of repeat then tiles it down the stage. A branded background dropped in as a
     logo therefore showed a column of repeated marks until (and only until) the intrinsic size
     resolved. Cover never wants tiling, so pin it off. */
  .bg { position:absolute; top:0; right:0; bottom:0; left:0; background-size:cover; background-position:center; background-repeat:no-repeat; }
  /* A video background fills the frame the way the still does, and is never letterboxed. */
  video.bg { width:100%; height:100%; object-fit:cover; display:block; }
  .scrim { position:absolute; top:0; right:0; bottom:0; left:0; }
  .t { line-height:1.08; white-space:pre-wrap; word-break:break-word; }
  /* A live element (clock/date/countdown) rewrites its own textContent every second. On some older
     Android System WebViews / cheap GPU drivers, an in-place text update is composited OVER the
     previous frame without clearing it, so the changing glyphs smear into a repeated ghost column
     (a room-sign clock's minutes "repeating down the edge"). Pinning each live element onto its own
     backing layer makes the compositor re-rasterise and clear it every frame. translateZ(0) is an
     identity transform (nothing moves); it only forces the layer. Harmless on a healthy WebView.
     NOTE: could not be reproduced on a modern WebView (150) in-house — this is a defensive fix for
     old-WebView field panels; if a report persists, the real remedy is updating the panel's WebView. */
  .live { transform:translateZ(0); backface-visibility:hidden; -webkit-backface-visibility:hidden; }
  .e img { width:100%; height:100%; object-fit:cover; display:block; }
  /* A cut-out must fit inside its box, not be cropped to fill it. See IMAGE_FITS. */
  .e img.fit { object-fit:contain; }
  .e video { width:100%; height:100%; object-fit:cover; display:block; }
  .e video.fit { object-fit:contain; }
  .ph { width:100%; height:100%; background:rgba(255,255,255,.06);
        border:1px dashed rgba(255,255,255,.18); box-sizing:border-box; }
  @keyframes st-fade    { from { opacity:0 } to { opacity:var(--st-o,1) } }
  @keyframes st-slide-l { from { opacity:0; transform:translateX(-14%) } to { opacity:var(--st-o,1); transform:none } }
  @keyframes st-slide-r { from { opacity:0; transform:translateX(14%) }  to { opacity:var(--st-o,1); transform:none } }
  @keyframes st-slide-u { from { opacity:0; transform:translateY(26%) }  to { opacity:var(--st-o,1); transform:none } }
  @keyframes st-slide-d { from { opacity:0; transform:translateY(-26%) } to { opacity:var(--st-o,1); transform:none } }
  @keyframes st-zoom    { from { opacity:0; transform:scale(.86) }       to { opacity:var(--st-o,1); transform:none } }
  @keyframes st-wipe    { from { clip-path:inset(0 100% 0 0) }           to { clip-path:inset(0 0 0 0) } }${
  slide.elements.some((e) => e.exit) ? `
  @keyframes st-fade-out    { from { opacity:var(--st-o,1) } to { opacity:0 } }
  @keyframes st-slide-l-out { from { opacity:var(--st-o,1); transform:none } to { opacity:0; transform:translateX(-14%) } }
  @keyframes st-slide-r-out { from { opacity:var(--st-o,1); transform:none } to { opacity:0; transform:translateX(14%) } }
  @keyframes st-slide-u-out { from { opacity:var(--st-o,1); transform:none } to { opacity:0; transform:translateY(-26%) } }
  @keyframes st-slide-d-out { from { opacity:var(--st-o,1); transform:none } to { opacity:0; transform:translateY(26%) } }
  @keyframes st-zoom-out    { from { opacity:var(--st-o,1); transform:none } to { opacity:0; transform:scale(.86) } }
  @keyframes st-wipe-out    { from { clip-path:inset(0 0 0 0) }            to { clip-path:inset(0 0 0 100%) } }` : ''}${motionFx.keyframesCss(slide, !!wall)}
</style>${wall ? wall.WALL_START : ''}${
  // Only a slide with something to hold: an entrance, an exit or a clip, and still in the head, so
  // it sees every clip the parser adds. Every other slide renders byte for byte as before.
  !wall && (bgVideoUrl || slide.backgroundDrift || slide.elements.some((e) => e.motion || e.exit || e.textFx || e.drift || e.kind === 'video' || e.kind === 'trend')) ? HOLD_SCRIPT : ''}</head>
<body${hasTap && interactive
    // security-ok(server-html-interp): a whole number of seconds from slide-tap.normalizeInteractive
    ? ` data-st-idle="${Number(interactive.idle_sec) || 0}"` : ''}${hasTap && opts.language
    // security-ok(server-html-interp): one of slide-tap.BACK_LABELS' fixed words, escapeHtml'd
    ? ` data-st-back="${escapeHtml(slideTap.backLabel(opts.language))}"` : ''}${hasTap && opts.keysOpened === true
    ? ' data-st-keys="1"' : ''}${hasTap && typeof opts.pageAddr === 'string' && opts.pageAddr
    // security-ok(server-html-interp): slide-tap.pageAddr, a fixed path plus encodeURIComponent'd query, escapeHtml'd
    ? ` data-st-addr="${escapeHtml(opts.pageAddr)}"` : ''}><div class="stage"${hasVis
    // security-ok(server-html-interp): a zone matched by TZ_RE and a JSON object of data values, both escapeHtml'd into attributes; the page only compares them
    ? ` data-st-tz="${escapeHtml(visTz)}" data-st-vv="${escapeHtml(JSON.stringify(visValues))}"` : ''}${liveTz
    // security-ok(server-html-interp): a zone matched by TZ_RE, escapeHtml'd into an attribute; the live script only formats with it
    ? ` data-st-ctz="${escapeHtml(liveTz)}"` : ''}>
    ${bgLayers}
    ${body}
</div>${fitScript}${slide.elements.some((e) => KINDS[e.kind].live) ? LIVE_SCRIPT : ''}${
  /data-st-cid=/.test(body) || /data-st-cid=/.test(bgLayers) ? MEDIA_SCRIPT : ''}${
  slide.elements.some((e) => e.textFx) ? motionFx.FX_SCRIPT : ''}${
  slide.elements.some((e) => e.kind === 'trend' && e.cfg.wave) ? trendLib.WAVE_SCRIPT : ''}${
  slide.elements.some((e) => e.exit) ? EXIT_SCRIPT : ''}${
  faces || customFaces ? FONT_SCRIPT : ''}${
  fieldMarkers && Object.keys(fieldSegments).length ? PATCH_SCRIPT : ''}${
  hasVis ? VIS_SCRIPT : ''}${hasTap ? slideTap.TAP_SCRIPT : ''}${wall ? wall.WALL_GO : ''}</body></html>`;
}

module.exports = {
  ANIMATIONS, EASINGS, KINDS, TZ_RE,
  CLOCK_FORMATS, DATE_FORMATS, QR_EC, IMAGE_FITS,
  MAX_ELEMENTS, MAX_FIELD_CHARS, MAX_FIELDS, MAX_SLIDE_VIDEOS,
  normalizeSlide, settleTime, exitFitTime, renderSlideHtml, interpolateDataSources, applyShapeLayout, ASPECT_RE,
  EXIT_ANIMATIONS, EXIT_SCRIPT, HOLD_SCRIPT, MEDIA_SCRIPT, FIT_SCRIPT, PATCH_SCRIPT,
  GRADIENT_TYPES, fillCss, gradientPaint,
  // Exported for tests: the QR matrix and the constant script are the two pieces whose properties
  // have to be asserted directly rather than inferred from a rendered document.
  qrSvg, LIVE_SCRIPT, FONT_SCRIPT, VIS_SCRIPT,
};
