'use strict';

/*
 * Planned AI sign layouts: the model decides WHAT goes WHERE, this file decides the coordinates.
 *
 * ⚠️ WHY THE MODEL NO LONGER WRITES x/y/width/height. Asked for raw percentages in one shot, models
 * write one giant headline and cram everything else into a single line of text. A real request for
 * a basketball scoreboard came back as a huge "00-00" plus "HOME | Q1 10:00 | AWAY | F 0-0 | TO 0-0"
 * on one line: every value present, none of them usable. Signs that work are planned region by
 * region (top, middle, bottom, then left, middle, right), one piece of information per region.
 *
 * So generation is two model passes plus code:
 *
 *   1. PLAN  (planPrompt / normalizePlan): rows with height weights, each split into named regions
 *            with width weights and a purpose. No words yet.
 *   2. FILL  (fillPrompt / normalizeFill): per region, a few elements with a ROLE (headline, label,
 *            value, item, ...), a relative size, an alignment and the words. No coordinates.
 *   3. LAYOUT (computeLayout): this file turns grid + elements into boxes inside a safe area, with
 *            padding and gutters, every text fitted to its box (estimated from character widths,
 *            since there is no browser on the server and alpha has no Chromium), centred by
 *            construction and harmonised across a row so "home" and "away" get the same size.
 *   4. LINT  (lintLayout): deterministic checks for overflow, overlap, text too long for its box,
 *            fonts too small for the viewing distance and low contrast, fixing what it can.
 *   An optional model CRITIQUE (critiquePrompt / applyCritique) edits the FILL, never coordinates,
 *   and the layout is recomputed and linted again.
 *
 * Everything the model returns is untrusted: every string is flattened to text and bounded, every
 * number clamped, every colour checked against #RGB / #RRGGBB (the renderer's own allowlist), every
 * id and field name rebuilt from a safe alphabet, and every count capped. Pure functions, no I/O,
 * so the whole engine is unit tested without a model.
 *
 * Output targets: toDesign() gives the Designer's element schema (routes/ai.js normalizeDesign
 * still runs over it), toSlide() gives a slide config (lib/slide-render normalizeSlide still runs
 * over it). Neither needs any change in the editors or players.
 */

const legibility = require('./a11y/legibility');
const C = require('./a11y/contrast');
const { stripTags } = require('./strip-tags');

/* ------------------------------------------------------------------ limits */

const MAX_ROWS = 6;
const MAX_COLS = 6;
const MAX_REGIONS = 18;
const MAX_ITEMS_PER_REGION = 8;
/* Text and image elements. Decorative panels and accent bars are counted separately. */
const MAX_CONTENT = 20;
/* Panels count toward MAX_DESIGN_ELEMENTS too (settle enforces it), so this only stops a runaway
 * plan. It was 8: a real scoreboard needs 10 (names, quarter, scores, four stat boxes), and the
 * cap left the last two (the away side) bare. */
const MAX_PANELS = 12;
const MAX_ACCENTS = 6;
const MAX_CRITIQUE_FIXES = 40;
/*
 * The Designer's element budget on the planned path. The Designer draws text nowrap (designer.js),
 * so a wrapped text is one Designer element PER LINE, and normalizeDesign (routes/ai.js) slices at
 * this cap. settle() keeps every planned design within it by dropping whole lower-priority elements
 * before layout, so a cap never cuts a text in half or loses the last region's words.
 */
const MAX_DESIGN_ELEMENTS = 34;
/* What normalizeDesign keeps of the Designer's image elements, and their smallest size (%). */
const MAX_DESIGN_IMAGES = 2;
const MIN_IMAGE_PCT = 5;
/* Lowest first: what is dropped when a region is crowded or the Designer's budget is spent. */
const DROP_ORDER = Object.freeze(['caption', 'accent', 'body', 'image', 'subhead', 'item', 'label', 'headline', 'value']);

/* Safe area and spacing, in % of canvas WIDTH; the vertical equivalents are scaled by the aspect. */
const MARGIN = 3;
const GUTTER = 1.2;

const ROLES = Object.freeze(['headline', 'subhead', 'label', 'value', 'body', 'caption', 'item', 'accent', 'image']);
const TEXT_ROLES = new Set(['headline', 'subhead', 'label', 'value', 'body', 'caption', 'item']);
const SIZES = Object.freeze({ xl: 5, lg: 3, md: 2, sm: 1.3 });
const ROLE_DEFAULTS = Object.freeze({
  headline: { size: 'lg', bold: true, lines: 2 },
  subhead: { size: 'md', bold: false, lines: 2 },
  label: { size: 'sm', bold: true, lines: 2 },
  value: { size: 'xl', bold: true, lines: 1 },
  body: { size: 'md', bold: false, lines: 3 },
  caption: { size: 'sm', bold: false, lines: 2 },
  item: { size: 'md', bold: false, lines: 2 },
  accent: { size: 'sm', bold: false, lines: 1 },
  image: { size: 'xl', bold: false, lines: 1 },
});
const ALIGNS = ['left', 'center', 'right'];
const VALIGNS = ['top', 'middle', 'bottom'];

/* ------------------------------------------------------------------ small sanitisers */

const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const r2 = (n) => Math.round(n * 100) / 100;
/* #RGB or #RRGGBB only: the slide renderer drops anything else to its default, often black. */
const hex6 = (c, d = null) => {
  const s = typeof c === 'string' ? c.trim() : '';
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s) ? s.toUpperCase() : d;
};
/* Flattened to one line of plain text and bounded. Rendered as text everywhere it lands. */
const cleanText = (s, max = 120) => (typeof s === 'string' || typeof s === 'number'
  ? stripTags(String(s)).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
  : '');
const pick = (v, list, d) => (list.includes(v) ? v : d);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/*
 * A region id or a field name, rebuilt from a safe alphabet. Field names become slide SLOTS, which
 * are keys into a plain object, so anything an Object.prototype member answers to is renamed: a
 * field called "constructor" would otherwise read a function when its own value is missing.
 */
function safeName(v, max = 32) {
  if (typeof v !== 'string') return '';
  let s = v.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').replace(/_+/g, '_').slice(0, max);
  s = s.replace(/_+$/, '');
  if (!/^[a-z]/.test(s)) return '';
  if (s in Object.prototype || s === '__proto__') s = `${s}_v`;
  return s;
}

/* ------------------------------------------------------------------ context */

/**
 * The canvas and the room it is read in.
 * target: 'design' (the Designer: Arial, nowrap text, fontSize = 10 x cqw, 12-200) or
 *         'slide'  (slides: bundled sans, cqw sizes, wraps inside its box).
 */
function layoutContext({ width, height, viewingDistanceM, screenDiagonalIn, target = 'slide', imagesAvailable = false } = {}) {
  const W = Math.round(num(width, 256, 8192, 1920));
  const H = Math.round(num(height, 256, 8192, 1080));
  const distance = r2(num(viewingDistanceM, 0.3, 100, legibility.DEFAULT_DISTANCE_M));
  const diagonal = Math.round(num(screenDiagonalIn, 7, 400, legibility.DEFAULT_DIAGONAL_IN));
  const aspect = W / H;
  const screen = legibility.screenSize(diagonal, W, H);
  const design = target === 'design';
  // The smallest font (as % of canvas width) whose capitals reach the ISO 9241-303 minimum angle.
  const minEm = (legibility.minFontMm(distance) / screen.widthMm) * 100;
  return {
    target: design ? 'design' : 'slide',
    width: W, height: H, aspect,
    orientation: W > H * 1.05 ? 'landscape' : H > W * 1.05 ? 'portrait' : 'square',
    viewingDistanceM: distance, screenDiagonalIn: diagonal, screenWidthMm: screen.widthMm,
    minEm,
    // Line box height per em, as each renderer draws it (Designer: browser default; slides: .t).
    lineHeight: design ? 1.15 : 1.08,
    // Estimate inflation: Arial is what the width table models; the bundled slide sans runs wider.
    safety: design ? 1.05 : 1.12,
    // What each target's own sanitiser will clamp to (normalizeDesign 12-200 /10, normalizeSlideSpec 30).
    maxEm: design ? 20 : 30,
    hardMinEm: design ? 1.2 : 0.6,
    imagesAvailable: !!(design && imagesAvailable),
  };
}

/* ------------------------------------------------------------------ text metrics */

/* Approximate advance widths in em, Arial-like. Good enough to fit and centre; never exact. */
function charEm(ch) {
  const c = ch.codePointAt(0);
  if (c >= 0x2e80) return 1.0; // CJK and other full-width scripts
  if (ch === ' ') return 0.28;
  if (/[iIl.,:;'!|`]/.test(ch)) return 0.28;
  if (/[fjrt()[\]{}\-"/\\]/.test(ch)) return 0.36;
  if (/[mwMW@%&]/.test(ch)) return 0.86;
  // Digits measured in the slide renderer's own font (Inter, 2026-12-07): "0" is 0.63 em at 400 and
  // 0.69 at 800. At 0.56 a portrait scoreboard's "00" came out 4% too wide for its box and the
  // renderer (word-break: break-word) split it onto two lines. 0.66 x the bold factor covers 0.69.
  if (/[0-9]/.test(ch)) return 0.66;
  if (/[$#*+=<>?~^_]/.test(ch)) return 0.56;
  if (/[A-Z]/.test(ch)) return 0.68;
  if (/[a-z]/.test(ch)) return 0.53;
  return 0.6;
}

function textWidthEm(text, bold) {
  let w = 0;
  for (const ch of String(text || '')) w += charEm(ch);
  return w * (bold ? 1.06 : 1);
}

/* The most balanced split of `words` into n lines (smallest widest line). n is 1-3. */
function splitLines(text, n, bold) {
  const words = String(text).split(' ').filter(Boolean);
  if (n <= 1 || words.length < 2) return [words.join(' ')];
  const join = (a, b) => words.slice(a, b).join(' ');
  let best = null;
  if (n === 2 || words.length < 3) {
    for (let i = 1; i < words.length; i++) {
      const lines = [join(0, i), join(i, words.length)];
      const w = Math.max(...lines.map((l) => textWidthEm(l, bold)));
      if (!best || w < best.w) best = { w, lines };
    }
  } else {
    for (let i = 1; i < words.length - 1; i++) {
      for (let j = i + 1; j < words.length; j++) {
        const lines = [join(0, i), join(i, j), join(j, words.length)];
        const w = Math.max(...lines.map((l) => textWidthEm(l, bold)));
        if (!best || w < best.w) best = { w, lines };
      }
    }
  }
  return best.lines;
}

/**
 * The biggest font (em, % of canvas width) at which `text` fits a w x h box (% of width / height),
 * trying 1..maxLines lines. More lines are taken only when they buy a clearly bigger font.
 */
function fitText(text, bold, w, h, ctx, maxLines = 1) {
  const words = String(text).split(' ').filter(Boolean).length;
  let best = null;
  for (let n = 1; n <= Math.min(3, Math.max(1, maxLines), Math.max(1, words)); n++) {
    const lines = splitLines(text, n, bold);
    const widest = Math.max(0.3, ...lines.map((l) => textWidthEm(l, bold)));
    const em = Math.min(ctx.maxEm, w / (widest * ctx.safety), h / (lines.length * ctx.lineHeight * ctx.aspect));
    if (!best || em > best.em * 1.15) best = { em: Math.max(0, em), lines, widest };
  }
  return best;
}

/* Height (% of canvas height) of `lines` lines at `em`. */
const blockHeight = (lines, em, ctx) => lines * em * ctx.lineHeight * ctx.aspect;

/* ------------------------------------------------------------------ archetypes */

/*
 * Common sign types and a starter grid for each. Keyword scored and deterministic: a strong word
 * counts 2, a weak one 1, the highest score of at least 2 wins and ties go to the earlier entry.
 * Nothing recognised means no hint, and the model plans from scratch.
 */
const ARCHETYPES = Object.freeze([
  {
    id: 'scoreboard', label: 'sports scoreboard',
    strong: [/\bscore ?boards?\b/, /\bbasketball\b/, /\bfootball\b/, /\bsoccer\b/, /\bhockey\b/, /\bbaseball\b/, /\bvolleyball\b/, /\brugby\b/, /\bcricket\b/, /\blacrosse\b/, /\bhandball\b/, /\bgame clock\b/, /\bhome (?:vs\.?|v\.?|and|team) away\b/,
      // Leagues and broadcast words people use for the same thing ("NBA style", "a score bug").
      /\b(?:nba|wnba|nfl|nhl|mlb|mls|ncaa|euroleague|b\.? ?league|b[123] league)\b/, /\bscore ?bugs?\b/, /\bjumbotron\b/],
    weak: [/\bscores?\b/, /\bhome\b/, /\baway\b/, /\bperiod\b/, /\bquarter\b/, /\binnings?\b/, /\bfouls?\b/, /\btimeouts?\b/, /\bmatch\b/, /\bgame\b/],
    // A tall screen stacks the teams instead of squeezing three columns side by side (a real 9:16
    // run left each score in a thin column with empty space above and below).
    portrait: { rows: [
      { height: 2, regions: [{ id: 'home_name', width: 1, purpose: 'Home team name' }] },
      { height: 4, regions: [{ id: 'home_score', width: 1, purpose: 'Home score, the biggest thing on the sign' }] },
      { height: 1, regions: [{ id: 'home_fouls', width: 1, purpose: 'Home fouls: small label and value' }, { id: 'home_timeouts', width: 1, purpose: 'Home timeouts left: small label and value' }] },
      { height: 2, regions: [{ id: 'period', width: 1, purpose: 'Period or quarter label and number' }, { id: 'game_clock', width: 2, purpose: 'Game clock' }] },
      { height: 2, regions: [{ id: 'away_name', width: 1, purpose: 'Away team name' }] },
      { height: 4, regions: [{ id: 'away_score', width: 1, purpose: 'Away score, the biggest thing on the sign' }] },
      { height: 1, regions: [{ id: 'away_fouls', width: 1, purpose: 'Away fouls: small label and value' }, { id: 'away_timeouts', width: 1, purpose: 'Away timeouts left: small label and value' }] },
    ] },
    grid: { rows: [
      { height: 2, regions: [{ id: 'home_name', width: 3, purpose: 'Home team name' }, { id: 'period', width: 2, purpose: 'Period or quarter label and number' }, { id: 'away_name', width: 3, purpose: 'Away team name' }] },
      { height: 5, regions: [{ id: 'home_score', width: 3, purpose: 'Home score, the biggest thing on the sign' }, { id: 'game_clock', width: 2, purpose: 'Game clock' }, { id: 'away_score', width: 3, purpose: 'Away score, the biggest thing on the sign' }] },
      { height: 2, regions: [{ id: 'home_fouls', width: 1, purpose: 'Home fouls: small label and value' }, { id: 'home_timeouts', width: 1, purpose: 'Home timeouts left: small label and value' }, { id: 'away_timeouts', width: 1, purpose: 'Away timeouts left: small label and value' }, { id: 'away_fouls', width: 1, purpose: 'Away fouls: small label and value' }] },
    ] },
  },
  {
    id: 'menu', label: 'menu board',
    strong: [/\bmenu\b/, /\bmenu ?board\b/, /\bcaf(?:e|é)(?![a-z])/, /\bcoffee\b/, /\brestaurant\b/, /\bbakery\b/, /\bpizz(?:a|eria)\b/, /\bburgers?\b/, /\bdrinks? list\b/, /\bbrunch\b/],
    weak: [/\bprices?\b/, /\bbreakfast\b/, /\blunch\b/, /\bdinner\b/, /\bdrinks?\b/, /\bfood\b/, /\bdishes\b/, /\bspecials?\b/, /\bdesserts?\b/],
    portrait: { rows: [
      { height: 1, regions: [{ id: 'title', width: 1, purpose: 'Menu title' }] },
      { height: 8, regions: [{ id: 'items', width: 1, purpose: 'One column of items, each a name with its price' }] },
      { height: 1, regions: [{ id: 'footer', width: 1, purpose: 'Short note, e.g. dietary info or hours' }] },
    ] },
    grid: { rows: [
      { height: 1, regions: [{ id: 'title', width: 1, purpose: 'Menu title' }] },
      { height: 5, regions: [{ id: 'items_left', width: 1, purpose: 'First column of items, each a name with its price' }, { id: 'items_right', width: 1, purpose: 'Second column of items, each a name with its price' }] },
      { height: 1, regions: [{ id: 'footer', width: 1, purpose: 'Short note, e.g. dietary info or hours' }] },
    ] },
  },
  {
    id: 'schedule', label: 'schedule or timetable',
    strong: [/\bschedule\b/, /\btimetable\b/, /\bagenda\b/, /\bdepartures?\b/, /\barrivals?\b/, /\bitinerary\b/, /\bclass times\b/, /\bsession times\b/, /\bline-?up\b/],
    weak: [/\bprogram(?:me)?\b/, /\bsessions?\b/, /\bclasses\b/, /\bbus\b/, /\btrains?\b/, /\bflights?\b/, /\btimes\b/, /\bevents\b/],
    grid: { rows: [
      { height: 1, regions: [{ id: 'title', width: 3, purpose: 'Schedule title' }, { id: 'date', width: 1, purpose: 'Day or date' }] },
      { height: 6, regions: [{ id: 'entries', width: 1, purpose: 'Rows of entries, each an event name with its time' }] },
    ] },
  },
  {
    id: 'kpi', label: 'KPI or stats board',
    strong: [/\bkpis?\b/, /\bdashboard\b/, /\bmetrics\b/, /\bstats\b/, /\bstatistics\b/, /\bleaderboard\b/, /\bsales figures\b/, /\bscorecard\b/],
    weak: [/\brevenue\b/, /\btargets?\b/, /\bperformance\b/, /\bnumbers\b/, /\bsales\b/, /\bgoals?\b/, /\bcount\b/],
    portrait: { rows: [
      { height: 1, regions: [{ id: 'title', width: 1, purpose: 'Board title' }] },
      { height: 2, regions: [{ id: 'stat_1', width: 1, purpose: 'First figure: label and big value' }, { id: 'stat_2', width: 1, purpose: 'Second figure: label and big value' }] },
      { height: 2, regions: [{ id: 'stat_3', width: 1, purpose: 'Third figure: label and big value' }, { id: 'stat_4', width: 1, purpose: 'Fourth figure: label and big value' }] },
      { height: 2, regions: [{ id: 'stat_5', width: 1, purpose: 'Fifth figure: label and big value' }, { id: 'stat_6', width: 1, purpose: 'Sixth figure: label and big value' }] },
    ] },
    grid: { rows: [
      { height: 1, regions: [{ id: 'title', width: 1, purpose: 'Board title' }] },
      { height: 3, regions: [{ id: 'stat_1', width: 1, purpose: 'First figure: label and big value' }, { id: 'stat_2', width: 1, purpose: 'Second figure: label and big value' }, { id: 'stat_3', width: 1, purpose: 'Third figure: label and big value' }] },
      { height: 3, regions: [{ id: 'stat_4', width: 1, purpose: 'Fourth figure: label and big value' }, { id: 'stat_5', width: 1, purpose: 'Fifth figure: label and big value' }, { id: 'stat_6', width: 1, purpose: 'Sixth figure: label and big value' }] },
    ] },
  },
  {
    id: 'countdown', label: 'event countdown',
    strong: [/\bcount ?down\b/, /\bdays (?:until|to go|left)\b/, /\bopening in\b/, /\blaunch(?:es|ing)? in\b/, /\btime left\b/],
    weak: [/\blaunch\b/, /\bnew year\b/, /\buntil\b/, /\bdays\b/, /\bhours\b/],
    portrait: { rows: [
      { height: 2, regions: [{ id: 'event', width: 1, purpose: 'What is being counted down to' }] },
      { height: 3, regions: [{ id: 'days', width: 1, purpose: 'Days: big value with small label' }] },
      { height: 2, regions: [{ id: 'hours', width: 1, purpose: 'Hours: big value with small label' }, { id: 'minutes', width: 1, purpose: 'Minutes: big value with small label' }] },
      { height: 1, regions: [{ id: 'when', width: 1, purpose: 'The date and time of the event' }] },
    ] },
    grid: { rows: [
      { height: 2, regions: [{ id: 'event', width: 1, purpose: 'What is being counted down to' }] },
      { height: 4, regions: [{ id: 'days', width: 1, purpose: 'Days: big value with small label' }, { id: 'hours', width: 1, purpose: 'Hours: big value with small label' }, { id: 'minutes', width: 1, purpose: 'Minutes: big value with small label' }] },
      { height: 1, regions: [{ id: 'when', width: 1, purpose: 'The date and time of the event' }] },
    ] },
  },
  {
    id: 'promo', label: 'promotion or sale',
    strong: [/\bsale\b/, /\b\d{1,2} ?% ?off\b/, /\bdiscount\b/, /\bpromo(?:tion)?\b/, /\bclearance\b/, /\bcoupon\b/, /\bblack friday\b/, /\bbuy one\b/, /\bspecial offer\b/],
    weak: [/\boffer\b/, /\bdeals?\b/, /\bsave\b/, /\bfree\b/, /\blimited time\b/],
    portrait: { rows: [
      { height: 1, regions: [{ id: 'eyebrow', width: 1, purpose: 'Short kicker line' }] },
      { height: 4, regions: [{ id: 'offer', width: 1, purpose: 'The offer itself, very large' }] },
      { height: 3, regions: [{ id: 'price', width: 1, purpose: 'Price or discount figure' }] },
      { height: 1, regions: [{ id: 'details', width: 1, purpose: 'One line of detail' }] },
      { height: 1, regions: [{ id: 'dates', width: 1, purpose: 'When the offer runs' }] },
    ] },
    grid: { rows: [
      { height: 1, regions: [{ id: 'eyebrow', width: 1, purpose: 'Short kicker line' }] },
      { height: 4, regions: [{ id: 'offer', width: 3, purpose: 'The offer itself, very large' }, { id: 'price', width: 2, purpose: 'Price or discount figure' }] },
      { height: 2, regions: [{ id: 'details', width: 3, purpose: 'One line of detail' }, { id: 'dates', width: 2, purpose: 'When the offer runs' }] },
    ] },
  },
  {
    id: 'welcome', label: 'welcome or wayfinding sign',
    strong: [/\bwelcome\b/, /\bwayfinding\b/, /\bdirectory\b/, /\bdirections?\b/, /\breception\b/, /\blobby\b/, /\bthis way\b/],
    weak: [/\bvisitors?\b/, /\bfloors?\b/, /\brooms?\b/, /\bguests?\b/, /\bentrance\b/],
    grid: { rows: [
      { height: 3, regions: [{ id: 'greeting', width: 1, purpose: 'Welcome headline' }] },
      { height: 3, regions: [{ id: 'places', width: 1, purpose: 'Destinations, each a name with a floor, room or arrow' }] },
      { height: 1, regions: [{ id: 'note', width: 1, purpose: 'Short note, e.g. Wi-Fi or reception hours' }] },
    ] },
  },
]);

/**
 * The archetype a prompt describes, or null. With a canvas that is portrait, its grid is the
 * portrait one (when it has one), so the plan hint and the starter-grid fallback both stack.
 */
function detectArchetype(prompt, ctx) {
  const p = String(prompt || '').toLowerCase().slice(0, 500);
  if (!p) return null;
  let best = null;
  for (const a of ARCHETYPES) {
    let score = 0;
    for (const re of a.strong) if (re.test(p)) score += 2;
    for (const re of a.weak) if (re.test(p)) score += 1;
    if (score >= 2 && (!best || score > best.score)) best = { score, a };
  }
  if (!best) return null;
  const tall = ctx && ctx.orientation === 'portrait' && best.a.portrait;
  return { id: best.a.id, label: best.a.label, grid: tall ? best.a.portrait : best.a.grid };
}

/* ------------------------------------------------------------------ prompts */

/** One sentence of canvas and room context, shared by every generator prompt. */
function canvasLine(ctx) {
  const minPx = Math.ceil((ctx.minEm / 100) * ctx.width * 0.7);
  return `The canvas is ${ctx.width}x${ctx.height} pixels (${ctx.orientation}). It is read from about ${ctx.viewingDistanceM} m away on a ${ctx.screenDiagonalIn}-inch screen, so even the smallest text needs capital letters at least ${minPx} px tall; prefer fewer, bigger words.`;
}

/** Pass 1: the grid, no words. */
function planPrompt(ctx, archetype) {
  const hint = archetype
    ? `\nThis looks like a ${archetype.label}. A starting grid that works for this kind of sign (adapt it to the request: add, remove or rename regions as needed):\n${JSON.stringify(archetype.grid)}`
    : '';
  return `You plan the LAYOUT of a digital sign before anything is written on it. Do not write the sign's words yet.
${canvasLine(ctx)}
Split the canvas into ROWS from top to bottom, then split each row into REGIONS from left to right. Every separate piece of information gets its OWN region; never plan two values for one region. For example a scoreboard has separate regions for each team name, each score, the clock, the period, and each team's fouls and timeouts.
Respond with ONLY a JSON object (no prose, no markdown fences) shaped exactly:
{"rows":[{"height":N,"regions":[{"id":"snake_case_id","width":N,"purpose":"what goes here"}]}]}
height and width are relative weights (1, 2, 3...): a row of height 2 is twice as tall as a row of height 1, and the regions of a row share its width by their weights. Use 1-${MAX_ROWS} rows, 1-${MAX_COLS} regions per row and at most ${MAX_REGIONS} regions in all. Give the most important information the biggest region. ${ctx.orientation === 'portrait' ? 'The canvas is tall and narrow: prefer more rows and fewer regions per row. ' : ''}Region ids are unique, lowercase letters, digits and underscores.${hint}
Output JSON only.`;
}

/** Pass 2: the words and roles, per region, no coordinates. */
function fillPrompt(ctx, plan) {
  const regions = [];
  plan.rows.forEach((row, ri) => row.regions.forEach((g) => {
    regions.push(`- ${g.id} (row ${ri + 1}${row.regions.length > 1 ? `, ${row.regions.length} side by side` : ''}): ${g.purpose || 'content'}`);
  }));
  const slide = ctx.target === 'slide';
  const roles = ['headline', 'subhead', 'label', 'value', 'body', 'caption', 'item', 'accent', ...(ctx.imagesAvailable ? ['image'] : [])];
  const imgShape = ctx.imagesAvailable ? ',"image_prompt":"for role image only: a picture with NO words"' : '';
  const bg = ctx.imagesAvailable ? '"background_prompt":"DESCRIPTION or omit",' : '';
  const imgRules = ctx.imagesAvailable
    ? '\n- Prefer a "background_prompt": a vivid full-bleed scene behind everything. Use role "image" only when a specific object must appear as its own picture. Pictures contain NO words or letters; all wording goes in text elements.'
    : '';
  const fieldRule = slide
    ? '\n- Content that will change (scores, clocks, prices, times, counts, temperatures, names of the current item) gets a "field": a short snake_case name such as "home_score" or "latte_price", so it can be updated live later. Every field name is unique.'
    : '';
  return `You fill in a digital sign whose layout is already planned.
${canvasLine(ctx)}
The regions, by id, and what each one is for:
${regions.join('\n')}
Respond with ONLY a JSON object (no prose, no markdown fences) shaped exactly:
{"background":"#RRGGBB",${bg}"regions":{"REGION_ID":{"fill":"#RRGGBB or null","valign":"top|middle|bottom","elements":[ELEMENT,...]}}}
ELEMENT is {"role":"${roles.join('|')}","text":"WORDS","value":"for role item only: the price, time or number shown on the right"${slide ? ',"field":"snake_case or omit"' : ''},"size":"xl|lg|md|sm","align":"left|center|right","color":"#RRGGBB","bold":true|false${imgShape}}
Rules:
- Never give coordinates, pixel sizes or font sizes. A layout engine places and sizes everything from the region, role, size and alignment.
- One element per piece of information. Never join several values into one string with separators like "|", "/" or " - ": a score, a clock, a price, a time and a name are each their own element, in their own region.
- A region usually holds 1-3 elements, for example a small "label" above a big "value". Use role "item" for list rows (a dish and its price, an event and its time): "text" is the name, "value" the price or time. "accent" is a short coloured bar (no text).${fieldRule}
- At most ${MAX_CONTENT} elements in all. Keep words short: signs are read from a distance.
- "fill" paints the region as a coloured panel to group or highlight it; null lets the background show. Pick a tasteful, high-contrast palette that fits the request, and make every text colour contrast strongly with what is behind it.${imgRules}
Output JSON only.`;
}

/** Optional pass 3: the model reviews the computed layout and may change words, sizes and colours. */
function critiquePrompt() {
  return `You review a computed digital-sign layout for problems a viewer would notice: text that is too long for its box, text too small to read from the viewing distance, poor contrast, an unclear hierarchy (the most important value should be the biggest), or several values crammed into one element.
You are given the canvas, every element with an "id", its region, role, text, box (percent of the canvas), font size (percent of canvas width), colour and the colour behind it, and the problems an automatic check already found.
You cannot move anything: positions are computed. You can only change an element's words, size, colour or alignment, or remove it.
Respond with ONLY a JSON object: {"fixes":[{"id":N,"text":"shorter words","size":"xl|lg|md|sm","color":"#RRGGBB","align":"left|center|right","remove":true}]}
Include only the keys you change. An empty list means the layout is fine. Output JSON only.`;
}

/* ------------------------------------------------------------------ normalising model output */

/** Pass 1 answer -> { rows: [{ weight, regions: [{ id, weight, purpose }] }] }, or null for junk. */
function normalizePlan(raw) {
  const src = raw && typeof raw === 'object'
    ? (Array.isArray(raw.rows) ? raw : (raw.plan && Array.isArray(raw.plan.rows) ? raw.plan
      : (raw.grid && Array.isArray(raw.grid.rows) ? raw.grid : null)))
    : null;
  if (!src) return null;
  const used = new Set();
  const rows = [];
  let total = 0;
  src.rows.slice(0, MAX_ROWS).forEach((r, ri) => {
    if (!r || typeof r !== 'object' || !Array.isArray(r.regions)) return;
    const regions = [];
    r.regions.slice(0, MAX_COLS).forEach((g, ci) => {
      if (total >= MAX_REGIONS || !g || typeof g !== 'object') return;
      let id = safeName(g.id, 24) || `r${ri + 1}_${ci + 1}`;
      if (used.has(id)) { let k = 2; while (used.has(`${id}_${k}`)) k++; id = `${id}_${k}`; }
      used.add(id);
      regions.push({ id, weight: num(g.width != null ? g.width : g.w, 0.2, 20, 1), purpose: cleanText(g.purpose, 120) });
      total++;
    });
    if (regions.length) rows.push({ weight: num(r.height != null ? r.height : r.h, 0.2, 20, 1), regions });
  });
  return rows.length ? { rows } : null;
}

/**
 * Pass 2 answer -> { background, background_prompt?, regions: { id: { fill, valign, elements } } },
 * or null when nothing usable came back. Each element gets a numeric `id` (the critique refers to it).
 */
function normalizeFill(raw, plan, ctx) {
  if (!raw || typeof raw !== 'object' || !plan) return null;
  let map = raw.regions;
  if (Array.isArray(map)) {
    const m = {};
    for (const r of map.slice(0, MAX_REGIONS * 2)) if (r && typeof r === 'object' && typeof r.id === 'string') m[safeName(r.id, 24)] = r;
    map = m;
  }
  if (!map || typeof map !== 'object') return null;
  const out = { background: hex6(raw.background, '#111827'), regions: {} };
  const bgPrompt = ctx.imagesAvailable ? cleanText(raw.background_prompt, 300) : '';
  if (bgPrompt) out.background_prompt = bgPrompt;

  const fieldsUsed = new Set();
  let id = 0;
  let content = 0;
  let accents = 0;
  let images = 0;
  for (const row of plan.rows) {
    for (const g of row.regions) {
      const src = own(map, g.id) && map[g.id] && typeof map[g.id] === 'object' ? map[g.id] : null;
      const region = { fill: src ? hex6(src.fill, null) : null, valign: pick(src && src.valign, VALIGNS, 'middle'), elements: [] };
      const els = src && Array.isArray(src.elements) ? src.elements.slice(0, MAX_ITEMS_PER_REGION) : [];
      for (const e of els) {
        if (!e || typeof e !== 'object') continue;
        let role = pick(e.role, ROLES, 'body');
        if (role === 'image' && !ctx.imagesAvailable) continue;
        const def = ROLE_DEFAULTS[role];
        const el = {
          id: id++, role,
          size: pick(e.size, Object.keys(SIZES), def.size),
          align: pick(e.align, ALIGNS, role === 'item' ? 'left' : 'center'),
          color: hex6(e.color, null),
          bold: typeof e.bold === 'boolean' ? e.bold : def.bold,
        };
        if (role === 'accent') {
          if (accents >= MAX_ACCENTS) continue;
          accents++;
        } else if (role === 'image') {
          el.image_prompt = cleanText(e.image_prompt || e.prompt || e.text, 300);
          // normalizeDesign keeps two images; a third would be laid out and then silently dropped.
          if (!el.image_prompt || content >= MAX_CONTENT || images >= MAX_DESIGN_IMAGES) continue;
          content++;
          images++;
        } else {
          el.text = cleanText(e.text, 120);
          if (role === 'item') el.value = cleanText(e.value, 40);
          if (!el.text) {
            // A bare value with no name is still information: show it as a value.
            if (role === 'item' && el.value) { el.role = role = 'value'; el.text = el.value; delete el.value; } else continue;
          }
          const cost = role === 'item' && el.value ? 2 : 1;
          if (content + cost > MAX_CONTENT) continue;
          content += cost;
          if (ctx.target === 'slide') {
            const f = safeName(e.field, 32);
            if (f && !fieldsUsed.has(f)) { el.field = f; fieldsUsed.add(f); }
          }
        }
        region.elements.push(el);
      }
      out.regions[g.id] = region;
    }
  }
  if (!content) return null;
  return out;
}

/*
 * A finished one-shot answer for THIS route's schema: models that ignore the plan step send these.
 *
 * ⚠️ COORDINATES, NOT JUST AN `elements` ARRAY. A flat fill answer ({"elements":[{"role":"value",
 * "text":"42"}]}) also has elements, and taken as a one-shot design it has no type (the Designer
 * drops every one and answers "empty design") or no box (slides stack them all at the bottom).
 * Design elements need a known type and numeric x and y; slide elements need a box with numeric x
 * and y. The route still runs its own normalizer and treats an answer with nothing left as junk.
 */
function looksOneShot(raw, target) {
  if (!raw || typeof raw !== 'object' || raw.rows || raw.regions || !Array.isArray(raw.elements) || !raw.elements.length) return false;
  const finite = (v) => v !== null && v !== '' && Number.isFinite(Number(v));
  return raw.elements.some((e) => {
    if (!e || typeof e !== 'object') return false;
    if (target === 'design') return ['text', 'shape', 'image'].includes(e.type) && finite(e.x) && finite(e.y);
    return !!(e.box && typeof e.box === 'object' && finite(e.box.x) && finite(e.box.y));
  });
}

/* ------------------------------------------------------------------ layout */

function safeArea(ctx) {
  const mx = MARGIN;
  const my = Math.min(8, Math.max(1.5, MARGIN * ctx.aspect));
  const gx = GUTTER;
  const gy = Math.min(4, Math.max(0.8, GUTTER * ctx.aspect));
  return { mx, my, gx, gy };
}

/** Region rectangles (% of canvas) from the plan's weights. Disjoint and inside the safe area by construction. */
function regionRects(plan, ctx) {
  const { mx, my, gx, gy } = safeArea(ctx);
  const rows = plan.rows;
  const availH = 100 - 2 * my - gy * (rows.length - 1);
  const sumH = rows.reduce((s, r) => s + r.weight, 0);
  const rects = [];
  let y = my;
  rows.forEach((row, ri) => {
    const h = availH * row.weight / sumH;
    const availW = 100 - 2 * mx - gx * (row.regions.length - 1);
    const sumW = row.regions.reduce((s, g) => s + g.weight, 0);
    let x = mx;
    row.regions.forEach((g, ci) => {
      const w = availW * g.weight / sumW;
      rects.push({ id: g.id, purpose: g.purpose, row: ri, col: ci, x: r2(x), y: r2(y), w: r2(w), h: r2(h) });
      x += w + gx;
    });
    y += h + gy;
  });
  return rects;
}

function innerBox(rect, ctx) {
  const px = Math.min(rect.w * 0.12, Math.max(0.6, Math.min(2.5, rect.w * 0.06)));
  const py = Math.min(rect.h * 0.12, px * ctx.aspect);
  return { x: rect.x + px, y: rect.y + py, w: Math.max(0.5, rect.w - 2 * px), h: Math.max(0.5, rect.h - 2 * py) };
}

function effectiveBg(fill, background) {
  return fill || background;
}

/* Where a line `lineW` wide starts inside [x, x+w] for an alignment. */
function alignX(x, w, lineW, align) {
  if (align === 'left') return x;
  if (align === 'right') return x + w - lineW;
  return x + (w - lineW) / 2;
}

/**
 * Grid + elements -> boxes. Every text item carries its allotted box (x, y, w, h) and the estimate of
 * the text inside it, which is what the lint and the converters read.
 */
function computeLayout(plan, fill, ctx) {
  const rects = regionRects(plan, ctx);
  const bgImage = !!fill.background_prompt;
  const layout = {
    background: fill.background,
    background_prompt: fill.background_prompt || null,
    bgImage,
    regions: rects,
    panels: [],
    accents: [],
    images: [],
    texts: [],
  };
  const pending = [];

  for (const rect of rects) {
    const region = fill.regions[rect.id] || { fill: null, valign: 'middle', elements: [] };
    const inner = innerBox(rect, ctx);
    rect.inner = inner;
    if (region.fill && layout.panels.length < MAX_PANELS) {
      layout.panels.push({ regionId: rect.id, x: rect.x, y: rect.y, w: rect.w, h: rect.h, color: region.fill, opacity: 1 });
    }
    const bg = region.fill && layout.panels.some((p) => p.regionId === rect.id) ? region.fill : layout.background;
    const bgKnown = !!(region.fill && layout.panels.some((p) => p.regionId === rect.id)) || !bgImage;
    const els = region.elements;
    if (!els.length) continue;

    // Vertical shares: accents get a thin fixed strip, everything else shares by size weight.
    const gap = Math.min(inner.h * 0.05, 1.5 * ctx.aspect);
    const accentH = Math.max(0.4, Math.min(inner.h * 0.05, 0.8 * ctx.aspect));
    const nAccent = els.filter((e) => e.role === 'accent').length;
    const avail = Math.max(0.5, inner.h - gap * (els.length - 1) - accentH * nAccent);
    const sumW = els.filter((e) => e.role !== 'accent').reduce((s, e) => s + SIZES[e.size], 0) || 1;
    const blocks = els.map((e) => {
      if (e.role === 'accent') return { e, kind: 'accent', share: accentH };
      const share = avail * SIZES[e.size] / sumW;
      if (e.role === 'image') return { e, kind: 'image', share };
      const maxLines = ROLE_DEFAULTS[e.role].lines;
      if (e.role === 'item' && e.value) {
        const nameW = inner.w * 0.62;
        const valW = inner.w * 0.34;
        const a = fitText(e.text, e.bold, nameW, share, ctx, maxLines);
        const b = fitText(e.value, true, valW, share, ctx, 1);
        return { e, kind: 'item', share, em: Math.min(a.em, b.em), name: a, val: b, nameW, valW };
      }
      const f = fitText(e.text, e.bold, inner.w, share, ctx, maxLines);
      return { e, kind: 'text', share, em: f.em, fit: f };
    });
    pending.push({ rect, region, inner, bg, bgKnown, gap, blocks });
  }

  /*
   * Harmonise: the same role and size in same-width regions of the same row get the same font, so
   * "home" and "away" match. Width is part of the key: a narrow clock between two wide scores must
   * not drag the scores down to its size.
   */
  const groupKey = (p, b) => `${p.rect.row}|${Math.round(p.rect.w)}|${b.e.role}|${b.e.size}`;
  const groups = new Map();
  for (const p of pending) {
    for (const b of p.blocks) {
      if (b.em == null) continue;
      const k = groupKey(p, b);
      groups.set(k, Math.min(groups.has(k) ? groups.get(k) : Infinity, b.em));
    }
  }
  for (const p of pending) {
    // Never below what the target can draw: the stack below is built with the real heights, so a
    // crowded region shows up as overflow (and settle() drops something) instead of as overlap.
    for (const b of p.blocks) if (b.em != null) b.em = Math.max(ctx.hardMinEm, groups.get(groupKey(p, b)));
  }

  // Position: real heights, then the stack placed by the region's vertical alignment.
  for (const p of pending) {
    const { rect, region, inner, bg, bgKnown, gap, blocks } = p;
    for (const b of blocks) {
      if (b.kind === 'accent' || b.kind === 'image') b.h = b.share;
      else if (b.kind === 'item') b.h = blockHeight(Math.max(b.name.lines.length, 1), b.em, ctx);
      else {
        // Raised to the drawable minimum, a wrapped text may no longer fit its share: use fewer,
        // longer lines (the lint then cuts what is too wide) rather than spill into the next region.
        const fitLines = Math.max(1, Math.floor((b.share + 1e-6) / blockHeight(1, b.em, ctx)));
        if (b.fit.lines.length > fitLines) b.fit = { ...b.fit, lines: splitLines(b.e.text, fitLines, b.e.bold) };
        b.h = blockHeight(b.fit.lines.length, b.em, ctx);
      }
    }
    const total = blocks.reduce((s, b) => s + b.h, 0) + gap * (blocks.length - 1);
    let y = region.valign === 'top' ? inner.y : region.valign === 'bottom' ? inner.y + inner.h - total : inner.y + (inner.h - total) / 2;
    y = Math.max(inner.y, y);
    for (const b of blocks) {
      const e = b.e;
      if (b.kind === 'accent') {
        const w = Math.min(inner.w, Math.max(inner.w * 0.3, 2));
        if (layout.accents.length < MAX_ACCENTS) {
          layout.accents.push({ regionId: rect.id, id: e.id, x: r2(alignX(inner.x, inner.w, w, e.align)), y: r2(y), w: r2(w), h: r2(b.h), color: e.color || C.bestInk(bg) });
        }
      } else if (b.kind === 'image') {
        layout.images.push({ regionId: rect.id, id: e.id, x: r2(inner.x), y: r2(y), w: r2(inner.w), h: r2(b.h), image_prompt: e.image_prompt });
      } else if (b.kind === 'item') {
        const base = { regionId: rect.id, row: rect.row, id: e.id, role: 'item', bold: e.bold, bg, bgKnown, em: b.em, boxH: b.share };
        layout.texts.push({ ...base, part: 'name', text: e.text, lines: b.name.lines, align: 'left', x: inner.x, y, w: b.nameW, h: b.h, color: e.color });
        layout.texts.push({ ...base, part: 'value', text: e.value, lines: b.val.lines, align: 'right', bold: true, x: inner.x + inner.w - b.valW, y, w: b.valW, h: b.h, color: e.color, field: e.field });
      } else {
        layout.texts.push({ regionId: rect.id, row: rect.row, id: e.id, role: e.role, text: e.text, lines: b.fit.lines, align: e.align, bold: e.bold, x: inner.x, y, w: inner.w, h: b.h, boxH: b.share, em: b.em, color: e.color, bg, bgKnown, field: e.field });
      }
      y += b.h + gap;
    }
  }
  for (const t of layout.texts) {
    if (!t.color) t.color = C.bestInk(t.bg);
    t.x = r2(t.x); t.y = r2(t.y); t.w = r2(t.w); t.h = r2(t.h);
  }
  return layout;
}

/* ------------------------------------------------------------------ lint */

/* The estimated rectangle the glyphs of a text item cover (% of canvas). */
function textRect(t, ctx) {
  const widest = Math.max(...t.lines.map((l) => textWidthEm(l, t.bold)));
  const tw = widest * t.em * ctx.safety;
  const th = blockHeight(t.lines.length, t.em, ctx);
  return { x: alignX(t.x, t.w, Math.min(tw, t.w), t.align), y: t.y, w: tw, h: th };
}

const intersects = (a, b) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

/* Shrink a text item until it fits its own box; it keeps its top edge, so it can only move away from neighbours. */
function refit(t, ctx) {
  const widest = Math.max(0.3, ...t.lines.map((l) => textWidthEm(l, t.bold)));
  const maxH = Math.max(t.h, t.boxH || 0);
  t.em = Math.min(t.em, t.w / (widest * ctx.safety), maxH / (t.lines.length * ctx.lineHeight * ctx.aspect));
  if (t.em < ctx.hardMinEm) { t.em = ctx.hardMinEm; truncateToFit(t, ctx, ctx.hardMinEm); }
  t.h = r2(blockHeight(t.lines.length, t.em, ctx));
}

/* Cut text (with an ellipsis) until it fits `w` at `em` on one line per existing line count. */
function truncateToFit(t, ctx, em) {
  const limit = t.w / (em * ctx.safety);
  const joined = t.lines.join(' ');
  if (textWidthEm(joined, t.bold) <= limit * t.lines.length) return false;
  let s = joined;
  while (s.length > 1 && textWidthEm(s + '…', t.bold) > limit * t.lines.length) s = s.slice(0, -1);
  t.text = s.trim() + '…';
  t.lines = splitLines(t.text, t.lines.length, t.bold);
  return true;
}

/**
 * Deterministic review of a computed layout. Mutates `layout`, returns { issues, fixed }.
 * issues: [{ code, id, detail }] for what is still wrong after fixing; fixed: how many fixes applied.
 */
function lintLayout(layout, ctx) {
  const issues = [];
  let fixed = 0;
  const { mx, my } = safeArea(ctx);

  for (const t of layout.texts) {
    // Too small to render at all for this target: cut the words rather than draw them unreadably small.
    if (t.em <= ctx.hardMinEm + 1e-9) {
      // Only reported when words were actually cut.
      if (truncateToFit(t, ctx, ctx.hardMinEm)) { fixed++; issues.push({ code: 'text_cut', id: t.id, detail: t.text }); }
      t.em = Math.max(t.em, ctx.hardMinEm);
      t.h = r2(blockHeight(t.lines.length, t.em, ctx));
    }
    // Text too long for its box.
    const tr = textRect(t, ctx);
    if (tr.w > t.w + 0.01 || tr.h > Math.max(t.h, t.boxH || 0) + 0.01) { refit(t, ctx); fixed++; }
    // Out of the safe area: shift back in (the box is inside by construction; this guards edits).
    const r = textRect(t, ctx);
    if (r.x < mx - 0.01) { t.x = r2(t.x + (mx - r.x)); fixed++; }
    if (r.x + r.w > 100 - mx + 0.01) { t.x = r2(t.x - (r.x + r.w - (100 - mx))); fixed++; }
    if (t.y < my - 0.01) { t.y = r2(my); fixed++; }
    if (t.y + t.h > 100 - my + 0.01) { t.y = r2(Math.max(my, 100 - my - t.h)); fixed++; }
  }

  // Overlaps between text items: shrink both (top edges stay put) until clear.
  for (let pass = 0; pass < 8; pass++) {
    let any = false;
    for (let i = 0; i < layout.texts.length; i++) {
      for (let j = i + 1; j < layout.texts.length; j++) {
        const a = layout.texts[i], b = layout.texts[j];
        if (a.id === b.id && a.part && b.part && a.part !== b.part && a.y === b.y) {
          // An item's name and value share a row by design; only flag if their glyphs collide.
          const ra = textRect(a, ctx), rb = textRect(b, ctx);
          if (!intersects(ra, rb)) continue;
        } else if (!intersects(textRect(a, ctx), textRect(b, ctx))) continue;
        any = true;
        for (const t of [a, b]) {
          if (t.em * 0.88 >= ctx.hardMinEm) { t.em *= 0.88; t.h = r2(blockHeight(t.lines.length, t.em, ctx)); }
        }
        fixed++;
      }
    }
    if (!any) break;
    if (pass === 7) issues.push({ code: 'overlap', id: null, detail: 'text still overlaps after shrinking' });
  }

  for (const t of layout.texts) {
    // Readable from the viewing distance? Reported, since only shorter words could fix it.
    if (t.em < ctx.minEm * 0.999) issues.push({ code: 'too_small', id: t.id, detail: t.text });
    // Contrast against what is behind it. Over a generated photo the colour behind is unknown: a
    // shadow is added, and the check still runs against the background colour the photo falls back to.
    if (!t.bgKnown) t.shadow = true;
    const fontMm = (t.em / 100) * ctx.screenWidthMm;
    const large = C.isLarge(legibility.fontDegrees(fontMm, ctx.viewingDistanceM), t.bold ? 700 : 400);
    const need = C.required(large);
    const ratio = C.contrast(t.color, t.bg);
    if (ratio == null || ratio < need) {
      t.color = (C.suggest(t.color, t.bg, need) || C.bestInk(t.bg)).toUpperCase();
      fixed++;
    }
  }
  for (const t of layout.texts) t.em = Math.round(t.em * 1000) / 1000;
  return { issues, fixed };
}

/* ------------------------------------------------------------------ settle: layout that fits */

/* How many Designer elements a layout becomes (one per text LINE: the Designer cannot wrap). */
function designElementCount(layout) {
  return layout.panels.length + layout.accents.length + layout.images.length
    + layout.texts.reduce((n, t) => n + t.lines.length, 0);
}

/* The lowest-priority element of `els` (later wins a tie: earlier is usually the more important). */
function lowestPriority(els) {
  let best = null;
  els.forEach((e, i) => {
    const rank = DROP_ORDER.indexOf(e.role);
    if (!best || rank < best.rank || (rank === best.rank && i >= best.i)) best = { e, rank, i };
  });
  return best ? best.e : null;
}

/* The element to drop next, or null when the layout fits. */
function pickVictim(layout, fill, ctx) {
  const regionEls = (rid) => (fill.regions[rid] ? fill.regions[rid].elements : []);
  const textCount = () => Object.values(fill.regions).reduce((n, r) => n + r.elements.filter((e) => TEXT_ROLES.has(e.role)).length, 0);
  // An image smaller than normalizeDesign's minimum would be enlarged over its neighbours.
  for (const im of layout.images) {
    if (im.w < MIN_IMAGE_PCT || im.h < MIN_IMAGE_PCT) return { id: im.id, why: 'image_too_small' };
  }
  // A crowded region: its texts collide or run out of the region at the smallest drawable size.
  for (const rect of layout.regions) {
    const els = regionEls(rect.id);
    if (els.length < 2) continue;
    const rects = layout.texts.filter((t) => t.regionId === rect.id).map((t) => textRect(t, ctx));
    const bottom = Math.max(0, ...rects.map((r) => r.y + r.h), ...layout.accents.filter((a) => a.regionId === rect.id).map((a) => a.y + a.h),
      ...layout.images.filter((a) => a.regionId === rect.id).map((a) => a.y + a.h));
    let crowded = bottom > rect.y + rect.h + 0.05;
    for (let i = 0; !crowded && i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) if (intersects(rects[i], rects[j])) { crowded = true; break; }
    }
    if (crowded) {
      const v = lowestPriority(els);
      if (v && !(TEXT_ROLES.has(v.role) && textCount() <= 1)) return { id: v.id, why: 'crowded' };
    }
  }
  // The Designer's element budget: drop whole elements, globally lowest priority first.
  if (ctx.target === 'design' && designElementCount(layout) > MAX_DESIGN_ELEMENTS) {
    const all = Object.values(fill.regions).flatMap((r) => r.elements);
    const v = lowestPriority(all);
    if (v && !(TEXT_ROLES.has(v.role) && textCount() <= 1)) return { id: v.id, why: 'budget' };
  }
  return null;
}

/**
 * computeLayout + lintLayout until the layout fits: no crowded region, no image below the
 * Designer's minimum, and (Designer) no more elements than normalizeDesign keeps. What does not fit
 * is dropped as WHOLE elements, lowest priority first, and listed in `dropped`, never cut mid-text.
 * Returns { layout, lint, fill, dropped }. The fill passed in is not modified.
 */
/*
 * A row should be symmetric where the layout is: a model often puts the home side's regions on
 * panels and leaves the mirrored away side bare (a real run: home fouls and timeouts on navy panels,
 * away fouls and timeouts on the background). So a bare region takes the panel of its MIRROR in the
 * row (first and last, second and second-to-last, ...). The middle region of an odd row has no
 * mirror and is never touched, so a deliberately bare centre (a clock floating between two score
 * panels) and a region with its own colour (an orange "quarter") stay as the model made them. The
 * contrast check in lintLayout runs after, so text on a new panel is still made readable.
 */
function evenRowFills(plan, f) {
  // A panel the colour of the background is invisible: it is no panel (and frees a slot).
  const bg = String(f.background || '').toUpperCase();
  for (const r of Object.values(f.regions || {})) if (r && r.fill && String(r.fill).toUpperCase() === bg) r.fill = null;
  for (const row of plan.rows || []) {
    const regs = row.regions.map((g) => f.regions[g.id]);
    for (let i = 0, j = regs.length - 1; i < j; i++, j--) {
      const a = regs[i], b = regs[j];
      if (!a || !b || !a.elements || !a.elements.length || !b.elements || !b.elements.length) continue;
      if (a.fill && !b.fill) b.fill = a.fill;
      else if (b.fill && !a.fill) a.fill = b.fill;
    }
  }
}

function settle(plan, fill, ctx) {
  let f = JSON.parse(JSON.stringify(fill));
  evenRowFills(plan, f);
  const dropped = [];
  for (let guard = 0; guard < 80; guard++) {
    const layout = computeLayout(plan, f, ctx);
    const lint = lintLayout(layout, ctx);
    const v = pickVictim(layout, f, ctx);
    if (!v) return { layout, lint, fill: f, dropped };
    for (const r of Object.values(f.regions)) {
      const e = r.elements.find((x) => x.id === v.id);
      if (!e) continue;
      dropped.push({ id: e.id, role: e.role, why: v.why, text: e.text || e.image_prompt || '' });
      r.elements = r.elements.filter((x) => x.id !== v.id);
      // A panel left with nothing on it is an empty coloured box: it goes with its last element
      // (and frees a Designer element for the budget).
      if (!r.elements.length) r.fill = null;
    }
  }
  // Unreachable in practice (each round removes one of at most ~40 elements); fail safe.
  const layout = computeLayout(plan, f, ctx);
  return { layout, lint: lintLayout(layout, ctx), fill: f, dropped };
}

/* ------------------------------------------------------------------ critique */

/** What the critique model sees: compact, numbers rounded, no coordinates it can change. */
function critiqueView(layout, lint, ctx) {
  return {
    canvas: { width: ctx.width, height: ctx.height, orientation: ctx.orientation, viewing_distance_m: ctx.viewingDistanceM, min_readable_font_pct: r2(ctx.minEm) },
    background: layout.background,
    elements: layout.texts.map((t) => ({
      id: t.id, region: t.regionId, role: t.role, text: t.text,
      box: { x: r2(t.x), y: r2(t.y), w: r2(t.w), h: r2(t.h) },
      font_pct: r2(t.em), color: t.color, behind: t.bgKnown ? t.bg : 'photo',
    })),
    problems: lint.issues.slice(0, 30),
  };
}

/** Apply a critique answer to the FILL (never to coordinates). Returns { fill, applied }. */
function applyCritique(fill, raw) {
  const fixes = raw && typeof raw === 'object' && Array.isArray(raw.fixes) ? raw.fixes.slice(0, MAX_CRITIQUE_FIXES) : [];
  const next = JSON.parse(JSON.stringify(fill));
  const byId = new Map();
  for (const rid of Object.keys(next.regions)) for (const e of next.regions[rid].elements) byId.set(e.id, { e, rid });
  let applied = 0;
  for (const f of fixes) {
    if (!f || typeof f !== 'object' || !Number.isInteger(f.id) || !byId.has(f.id)) continue;
    const { e, rid } = byId.get(f.id);
    if (f.remove === true) {
      next.regions[rid].elements = next.regions[rid].elements.filter((x) => x.id !== e.id);
      applied++;
      continue;
    }
    if (typeof f.text === 'string' && TEXT_ROLES.has(e.role)) {
      const t = cleanText(f.text, 120);
      if (t) { e.text = t; applied++; }
    }
    if (own(SIZES, f.size) && typeof f.size === 'string') { e.size = f.size; applied++; }
    const c = hex6(f.color, null);
    if (c) { e.color = c; applied++; }
    if (ALIGNS.includes(f.align) && e.role !== 'item') { e.align = f.align; applied++; }
  }
  // Removing everything is not a fix.
  const left = Object.values(next.regions).reduce((n, r) => n + r.elements.filter((e) => TEXT_ROLES.has(e.role) || e.role === 'image').length, 0);
  if (!left) return { fill, applied: 0 };
  return { fill: next, applied };
}

/* ------------------------------------------------------------------ converters */

/** Designer schema: {background, background_prompt?, elements:[shape|image|text]}. Text is one element per line. */
function toDesign(layout, ctx) {
  const elements = [];
  for (const p of layout.panels) {
    elements.push({ type: 'shape', x: r2(p.x), y: r2(p.y), width: r2(p.w), height: r2(p.h), color: p.color, opacity: p.opacity });
  }
  for (const a of layout.accents) {
    elements.push({ type: 'shape', x: a.x, y: a.y, width: a.w, height: a.h, color: a.color, opacity: 1 });
  }
  for (const im of layout.images) {
    elements.push({ type: 'image', image_prompt: im.image_prompt, x: im.x, y: im.y, width: im.w, height: im.h });
  }
  for (const t of layout.texts) {
    const lineH = t.em * ctx.lineHeight * ctx.aspect;
    t.lines.forEach((line, i) => {
      const lw = textWidthEm(line, t.bold) * t.em;
      elements.push({
        type: 'text', text: line,
        x: r2(Math.max(0, alignX(t.x, t.w, lw, t.align))), y: r2(t.y + i * lineH),
        fontSize: Math.round(t.em * 100) / 10, color: t.color, bold: !!t.bold, shadow: !!t.shadow,
      });
    });
  }
  const out = { background: layout.background, elements };
  if (layout.background_prompt) out.background_prompt = layout.background_prompt;
  return out;
}

const KIND_OF_ROLE = { headline: 'head', value: 'stat' };
const WEIGHT_OF_ROLE = { headline: 800, value: 800, label: 600, subhead: 500 };

/** Slide config: {template:{background, elements}, fields}. Value-like text carries its named field as the slot. */
function toSlide(layout) {
  const elements = [];
  const regionOf = [];
  const fields = {};
  const usedSlots = new Set();
  const slotFor = (want, fallback) => {
    let s = want && !usedSlots.has(want) ? want : fallback;
    let k = 2;
    while (usedSlots.has(s)) s = `${fallback}_${k++}`;
    usedSlots.add(s);
    return s;
  };
  layout.panels.forEach((p, i) => {
    regionOf.push(p.regionId);
    elements.push({ slot: slotFor(null, `panel_${i + 1}`), kind: 'box', box: { x: r2(p.x), y: r2(p.y), w: r2(p.w), h: r2(p.h) }, style: { color: p.color, opacity: p.opacity, radius_cqw: 0.6 }, motion: null });
  });
  layout.accents.forEach((a, i) => {
    regionOf.push(a.regionId);
    elements.push({ slot: slotFor(null, `accent_${i + 1}`), kind: 'rule', box: { x: a.x, y: a.y, w: a.w, h: a.h }, style: { color: a.color, opacity: 1 }, motion: null });
  });
  layout.texts.forEach((t, i) => {
    const kind = t.part === 'value' ? 'stat' : (KIND_OF_ROLE[t.role] || 'body');
    const slot = slotFor(t.field, `t${i + 1}_${t.role}${t.part ? `_${t.part}` : ''}`);
    regionOf.push(t.regionId);
    elements.push({
      slot, kind,
      box: { x: r2(t.x), y: r2(t.y), w: r2(t.w) },
      style: { color: t.color, size_cqw: Math.round(t.em * 100) / 100, weight: t.bold ? Math.max(700, WEIGHT_OF_ROLE[t.role] || 700) : (WEIGHT_OF_ROLE[t.role] || 400), align: t.align, opacity: 1 },
      motion: null,
    });
    // Line breaks are ours (the fit chose them); .t renders them with white-space: pre-wrap.
    fields[slot] = t.lines.join('\n');
  });
  // Group each region's pieces (its panel, accent, label and value) so the editor moves them as one.
  // A region with a single piece is left ungrouped.
  const count = new Map();
  for (const r of regionOf) if (r) count.set(r, (count.get(r) || 0) + 1);
  elements.forEach((e, i) => {
    const r = regionOf[i];
    if (r && count.get(r) > 1) e.group = `g_${String(r).replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 40);
  });
  return { template: { background: layout.background, elements }, fields };
}

module.exports = {
  evenRowFills,
  MAX_ROWS, MAX_COLS, MAX_REGIONS, MAX_CONTENT, MAX_PANELS, MAX_ACCENTS, MAX_DESIGN_ELEMENTS, MIN_IMAGE_PCT,
  ROLES, SIZES, ARCHETYPES,
  layoutContext, detectArchetype, canvasLine, planPrompt, fillPrompt, critiquePrompt,
  normalizePlan, normalizeFill, looksOneShot, computeLayout, lintLayout, settle, designElementCount,
  critiqueView, applyCritique,
  toDesign, toSlide,
  // exposed for tests
  textWidthEm, fitText, splitLines, regionRects, textRect, safeName,
};
