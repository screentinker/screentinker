import { api } from '../api.js';
import { wallShapeOf } from '../wall-shape.js';
import { EASING_CSS, TREND_STROKE, motionCss, entranceEnd, playTextFx, trendPath } from '../slide-motion.js';
import { createLiveStage, pollJob, progressText, trackJob, cancelJobWithToken } from '../components/ai-live-build.js';
import { esc, canWrite } from '../utils.js';
import { isPageReadonlyNow } from '../lib/hidden-pages.js';
import { isScopeLimitedNow } from '../lib/scope-limits.js';
import { showToast } from '../components/toast.js';
import { openDeckPreview } from '../components/deck-preview.js';
import { mountResourceLibrary } from '../components/library/resource-library.js';
import { enhanceFolderSelect } from '../components/folder-select.js';
import { t, tn } from '../i18n.js';
import { confirmDialog, promptDialog, openDialog } from '../components/library/dialog.js';
import { renderApprovalBar } from '../components/approval-actions.js';
import { mountHostedPicker } from '../components/ai-hosted-picker.js';
import { confirmAccessibility } from '../components/accessibility.js';
import { snapMove, snapResize } from '../components/snap.js';
import { isPrivateHost, urlHost } from '../components/private-host.js';
import {
  resizeRect, fitBoxToAspect, boxMatchesAspect,
  boundsOf, alignRects, distributeRects, reorder, repairSlots,
  copyElements, pasteElements, duplicateSlide, createHistory,
  expandToGroups, canGroup, canUngroup, groupElements, ungroupElements, pruneGroups,
} from '../components/slide-arrange.js';
import { fillCss, normalizeGradient } from '../components/slide-gradient.js';
import { renderWhenPanel, previewVisibility, hasCondition, loadSlideVis } from '../components/slide-visibility-panel.js';

/*
 * The slide deck editor.
 *
 * ⚠️ THE DOCUMENT IS THE STATE, AND THE STAGE IS A VIEW OF IT. Every control writes into `deck.doc`
 * and re-renders from it. That sounds obvious and is the thing the old Content Designer got wrong:
 * it published baked HTML and kept no source, so 0 of 49 widgets in a real database can be reopened
 * for editing. Here the document is what is saved, and what plays is derived from it by publishing.
 *
 * ⚠️ SAVE AND PUBLISH ARE DIFFERENT ACTS. Saving stores the document; publishing pushes slides to
 * screens. Somebody part-way through a deck has every right to a slide that does not add up yet, and
 * nothing should reach a wall until they say so.
 */

// Entrance effects and easings, each with the i18n key of its label (translated when drawn).
const ANIMS = {
  none: 'slides.motion.anim_none', fade: 'slides.motion.anim_fade', slideL: 'slides.motion.anim_slide_l',
  slideR: 'slides.motion.anim_slide_r', slideU: 'slides.motion.anim_rise', slideD: 'slides.motion.anim_drop',
  zoom: 'slides.motion.anim_zoom', wipe: 'slides.motion.anim_wipe',
  flyL: 'slides.motion.fly_l', flyR: 'slides.motion.fly_r', flyU: 'slides.motion.fly_u', flyD: 'slides.motion.fly_d',
  spin: 'slides.motion.spin', flip: 'slides.motion.flip', pop: 'slides.motion.pop',
  iris: 'slides.motion.iris', sweep: 'slides.motion.sweep',
  crossR: 'slides.motion.cross_r', crossL: 'slides.motion.cross_l',
};
// Exits: the same keys as the entrances (lib/slide-render.js EXIT_ANIMATIONS), labelled as exits.
const EXITS = {
  none: 'slides.motion.anim_none', fade: 'slides.motion.exit_fade', slideL: 'slides.motion.exit_slide_l',
  slideR: 'slides.motion.exit_slide_r', slideU: 'slides.motion.exit_rise', slideD: 'slides.motion.exit_drop',
  zoom: 'slides.motion.exit_zoom', wipe: 'slides.motion.exit_wipe',
  flyL: 'slides.motion.fly_l', flyR: 'slides.motion.fly_r', flyU: 'slides.motion.fly_u', flyD: 'slides.motion.fly_d',
  spin: 'slides.motion.spin', flip: 'slides.motion.flip', pop: 'slides.motion.pop',
  iris: 'slides.motion.iris', sweep: 'slides.motion.sweep',
};
const EASES = {
  'ease-out': 'slides.motion.ease_out', soft: 'slides.motion.ease_soft',
  linear: 'slides.motion.ease_linear', 'ease-in': 'slides.motion.ease_in',
  swoosh: 'slides.motion.ease_swoosh', overshoot: 'slides.motion.ease_overshoot',
};
// How text arrives, and the slow camera move on a photo or clip (server lib/slide-motion.js).
const TEXT_FX = {
  none: 'slides.motion.text_whole', letters: 'slides.motion.text_letters',
  words: 'slides.motion.text_words', count: 'slides.motion.text_count',
  wheel: 'slides.motion.text_wheel',
};
const DRIFTS = {
  none: 'slides.motion.anim_none', in: 'slides.motion.drift_in', out: 'slides.motion.drift_out',
  left: 'slides.motion.drift_left', right: 'slides.motion.drift_right',
};
const FX_KINDS = ['head', 'body', 'stat'];
/*
 * ⚠️ FETCHED, NOT DUPLICATED. The bundled families live in server/lib/slide-fonts.js next to the
 * files themselves, and the editor asks for the list. A hardcoded copy here would drift the moment
 * a family is added or dropped, and the editor would then preview something the renderer does not
 * have — which makes the tool a liar about the one thing it exists to show.
 */
let FONT_CATALOGUE = [];
let DATA_SOURCES_LIST = [];
const KINDS = {
  head: { icon: 'H', label: 'Headline', size: 7, weight: 700 },
  body: { icon: 'T', label: 'Text', size: 3, weight: 400 },
  stat: { icon: '#', label: 'Big number', size: 14, weight: 700 },
  image: { icon: '▣', label: 'Photo', size: 0, weight: 400 },
  video: { icon: '▶', label: 'Video', size: 0, weight: 400 },
  rule: { icon: '▬', label: 'Rule', size: 0, weight: 400 },
  box: { icon: '◻', label: 'Panel', size: 0, weight: 400 },
  clock: { icon: '◷', label: 'Clock', size: 9, weight: 700 },
  date: { icon: '▤', label: 'Date', size: 4, weight: 400 },
  countdown: { icon: '◔', label: 'Countdown', size: 9, weight: 700 },
  qr: { icon: '▦', label: 'QR code', size: 0, weight: 400 },
  lettering: { icon: '✒', label: 'Lettering', size: 0, weight: 400 },
  trend: { icon: '∿', label: 'Trend line', size: 0, weight: 400 },
};
// The label each kind shows, as a literal i18n key per kind (KINDS keeps the English name).
const KIND_LABEL_KEYS = {
  head: 'slides.kind.head', body: 'slides.kind.body', stat: 'slides.kind.stat', image: 'slides.kind.image',
  video: 'slides.kind.video', rule: 'slides.kind.rule', box: 'slides.kind.box', clock: 'slides.kind.clock',
  date: 'slides.kind.date', countdown: 'slides.kind.countdown', qr: 'slides.kind.qr', lettering: 'slides.kind.lettering',
  trend: 'slides.kind.trend',
};
const kindLabel = (kind) => (KIND_LABEL_KEYS[kind] ? t(KIND_LABEL_KEYS[kind]) : (KINDS[kind] ? KINDS[kind].label : kind));

/*
 * ⚠️ THE SAME TWO-FLAG SPLIT THE RENDERER MAKES, and it has to stay in step with it.
 *
 * TEXT_KINDS = reads `fields[slot]`, so the Content tab offers an input for it. A QR's payload and
 * a countdown's expiry message are fields for the same reason a headline is: changing the URL
 * behind a poster should not mean rebuilding the layout.
 *
 * GLYPH_KINDS = puts characters on screen, so it gets the font and size controls. A clock shows
 * characters and reads no field; a QR reads a field and shows none. Driving both from one list is
 * the bug the renderer's KINDS comment describes, and it looks correct in this editor either way —
 * the machine authoring the slide has the fonts installed.
 */
const TEXT_KINDS = ['head', 'body', 'stat', 'countdown', 'qr', 'lettering', 'trend'];
const GLYPH_KINDS = ['head', 'body', 'stat', 'clock', 'date', 'countdown'];
const LIVE_KINDS = ['clock', 'date', 'countdown'];

/* The allowlists the server validates against; an option not in these is silently dropped there. */
const CLOCK_FORMATS = [['24', '13:45'], ['24s', '13:45:09'], ['12', '1:45 PM'], ['12s', '1:45:09 PM']];
const DATE_FORMATS = [['long', 'Monday, 5 January 2026'], ['weekday', 'Monday, 5 January'],
  ['short', '5 Jan 2026'], ['numeric', '05/01/2026']];
// [level, i18n key of its label]; the label is translated when the inspector is drawn.
const QR_LEVELS = [['L', 'slides.props.qr_level_l'], ['M', 'slides.props.qr_level_m'], ['Q', 'slides.props.qr_level_q'], ['H', 'slides.props.qr_level_h']];

const state = {
  decks: [], deck: null, si: 0, ei: 0, tab: 'content',
  dirty: false, saving: false, contentIndex: null,
  // The Content library's folders (content_folders), for browsing the media pickers by folder.
  contentFolders: [],
  // The multi-selection, as element indices. `ei` is its primary member (the one the inspector
  // shows and the handles sit on); a `sel` that does not contain `ei` is stale and means [ei].
  sel: [],
  snap: true,
  // #1093: the extra screen shape whose layout the canvas is editing, or null for the main layout.
  shape: null,
};

/*
 * #1277: how many elements a slide may hold on THIS server (SLIDE_MAX_ELEMENTS, lib/slide-limits.js),
 * read from the deck the server sent (`limits` on GET /api/slide-decks/:id, save and publish), never
 * a copy kept here. 40 when an older server sends none. The server checks again on save and
 * refuses an over-limit slide with SLIDE_TOO_LARGE; this keeps the editor from building one.
 * Past `soft_elements` (40) the editor warns: big slides can stutter on low-power players.
 */
const DEFAULT_MAX_ELEMENTS = 40;
function deckLimit(key) {
  const n = Number(state.deck && state.deck.limits && state.deck.limits[key]);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_ELEMENTS;
}
const maxElements = () => deckLimit('elements');
const softElements = () => deckLimit('soft_elements');

/* Said once, when an add or paste takes a slide past the soft line (only where the limit allows it). */
function warnIfLarge(before, after) {
  const soft = softElements();
  if (before <= soft && after > soft) showToast(t('slides.edit.large_slide', { soft }), 'info', 7000);
}

/* A save refused because a slide is over this server's limit, in the user's language. */
function oversizedMessage(e) {
  const b = (e && e.body) || {};
  if (!e || e.code !== 'SLIDE_TOO_LARGE' || !Number.isInteger(b.count) || !Number.isInteger(b.max)) return null;
  const what = ['elements', 'fields', 'media'].includes(b.what) ? b.what : 'elements';
  return t(`slides.edit.over_limit_${what}`, {
    slide: Number.isInteger(b.slide_index) ? b.slide_index + 1 : 1, count: b.count, max: b.max,
  });
}

/*
 * Undo/redo: bounded snapshots of the whole document, taken by touch()/touchValue() — the two
 * places every edit already goes through — so no individual control has to remember to record.
 * A deck is small (40 elements a slide by default, SLIDE_MAX_ELEMENTS at most), and a string
 * snapshot can never be mutated after the fact, which is the bug a history of live objects always grows.
 */
const undoHistory = createHistory(100);
const snapshot = () => (state.deck ? JSON.stringify(state.deck.doc) : null);

const slide = () => state.deck && state.deck.doc.slides[state.si];

/* The document stores template.elements; this is just a shorthand so the code below reads. */
function elementsOf(s) { return (s.template && Array.isArray(s.template.elements)) ? s.template.elements : []; }

/*
 * #1093: a layout per screen shape. The deck keeps ONE set of content; each extra shape keeps only
 * where elements sit, in doc.shapes[aspect].slides[slide id].elements[slot] (server/lib/slide-deck.js).
 * state.shape is the extra shape being edited (null = the main layout). Every box READ goes
 * through boxOf (the override merged over the main box) and every box WRITE through editBox (which
 * makes the override on first use), so in an extra shape a drag or a resize changes only that
 * shape, and words, pictures and settings stay shared. The overrides live in the document, so
 * undo, save and publish need nothing new.
 */
const MAX_EXTRA_SHAPES = 4;
function shapesOf() {
  const d = state.deck && state.deck.doc;
  return d && d.shapes && typeof d.shapes === 'object' && !Array.isArray(d.shapes) ? d.shapes : {};
}
function activeShape() { return state.shape && shapesOf()[state.shape] ? state.shape : null; }
function slideOfEl(e) {
  const slides = (state.deck && state.deck.doc && state.deck.doc.slides) || [];
  const cur = slide();
  if (cur && elementsOf(cur).includes(e)) return cur;
  return slides.find((sl) => elementsOf(sl).includes(e)) || null;
}
function shapeOverride(e, create) {
  const a = activeShape();
  if (!a || !e || !e.slot || !e.box) return null;
  const sh = shapesOf()[a];
  const sl = slideOfEl(e);
  if (!sl) return null;
  if (!sh.slides || typeof sh.slides !== 'object') { if (!create) return null; sh.slides = {}; }
  let rec = sh.slides[sl.id];
  if (!rec || typeof rec !== 'object') { if (!create) return null; rec = sh.slides[sl.id] = { elements: {} }; }
  if (!rec.elements || typeof rec.elements !== 'object') rec.elements = {};
  let o = rec.elements[e.slot];
  if (!o && create) {
    o = rec.elements[e.slot] = { x: e.box.x, y: e.box.y, w: e.box.w, ...(e.box.h != null ? { h: e.box.h } : {}) };
  }
  return o || null;
}
function boxOf(e) {
  const o = shapeOverride(e, false);
  if (!o) return e.box;
  const b = { ...e.box };
  for (const k of ['x', 'y', 'w', 'h']) if (typeof o[k] === 'number') b[k] = o[k];
  return b;
}
function editBox(e) { return shapeOverride(e, true) || e.box; }
function resetShapeBox(e) {
  const a = activeShape();
  const sl = slideOfEl(e);
  const rec = a && sl && shapesOf()[a].slides && shapesOf()[a].slides[sl.id];
  if (rec && rec.elements) delete rec.elements[e.slot];
}

/* A field's value as the editor knows it (last sync), formatted for text, or undefined when the tag
 * does not resolve: unknown source or key, a source not synced yet, an empty cell. */
// QA pass 9: `{{ds:slug.key|text}}` shows `text` while the field is empty (server lib/slide-render.js).
const DS_TAG_RE = /\{\{ds:([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_]+)(?:\|([^{}\r\n]{0,100}))?\}\}/g;
function dsTextValue(slug, key) {
  const formatVal = (val) => {
    if (typeof val === 'object') {
      try { return JSON.stringify(val).slice(0, 2000); } catch (_) { return ''; }
    }
    return String(val).slice(0, 2000);
  };
  const ds = DATA_SOURCES_LIST.find((x) => x.slug === slug || x.slug === slug.toLowerCase());
  if (!ds) return undefined;
  if (ds.data && ds.data[key] !== undefined && ds.data[key] !== null) return formatVal(ds.data[key]);
  if (ds.cached_data) {
    try {
      const parsed = typeof ds.cached_data === 'string' ? JSON.parse(ds.cached_data) : ds.cached_data;
      if (parsed && parsed[key] !== undefined && parsed[key] !== null) return formatVal(parsed[key]);
    } catch (_) {}
  }
  return undefined;
}

/* The text as a screen will show it: a tag that does not resolve shows nothing (the renderer's rule). */
function resolveInterpolatedText(str) {
  if (typeof str !== 'string' || !str.includes('{{ds:')) return str;
  return str.replace(DS_TAG_RE, (match, slug, key, fb) => {
    const v = dsTextValue(slug, key);
    return v === undefined || v === '' ? (fb || '').trim() : v;
  });
}

/*
 * #1128: the editor canvas paints a text element the way the screen will, EXCEPT that a tag with no
 * value yet is drawn as a dimmed {field} placeholder. On a screen it shows nothing, which is right
 * there; in the editor it left an invisible box nobody could find or place ("we can't see the
 * position unless previewed"). Built from text nodes, never markup: the words and the field names
 * come from the document and from a synced sheet.
 */
function paintBoundText(d, str) {
  if (typeof str !== 'string' || !str.includes('{{ds:')) { d.textContent = str || ''; return; }
  const parts = [];
  let last = 0;
  for (const m of str.matchAll(DS_TAG_RE)) {
    if (m.index > last) parts.push(document.createTextNode(str.slice(last, m.index)));
    const v = dsTextValue(m[1], m[2]);
    if (v !== undefined && v !== '') parts.push(document.createTextNode(v));
    else if (m[3] && m[3].trim()) parts.push(document.createTextNode(m[3].trim()));
    else {
      const ph = document.createElement('span');
      ph.className = 'sl-unbound';
      ph.textContent = `{${m[2]}}`;
      ph.title = t('slides.field_no_value', { field: `${m[1]}.${m[2]}` });
      ph.style.cssText = 'opacity:.45;text-decoration:underline dashed;text-underline-offset:.15em';
      parts.push(ph);
    }
    last = m.index + m[0].length;
  }
  if (last < str.length) parts.push(document.createTextNode(str.slice(last)));
  d.replaceChildren(...parts);
}

/* #1128: "From a data source" takes a field holding an IMAGE address; text goes through the text
 * box's insert list. People reached for the first while placing text, so both say so. */
const dsTextHint = () => t('slides.ds_image.text_hint', { insert: t('slides.insert_var').replace(/^[^\p{L}\p{N}]+|[\s.…。]+$/gu, '') });

/*
 * The keys a data source can fill, from its last sync — what the Data Sources page lists. Only the
 * keys a {{ds:slug.key}} tag can name (the renderer's pattern), capped so a 500-row sheet does not
 * become a 1000-option dropdown.
 */
function dataSourceKeys(ds, cap = 150) {
  let data = ds && ds.data;
  if (!data && ds && ds.cached_data) {
    try { data = typeof ds.cached_data === 'string' ? JSON.parse(ds.cached_data) : ds.cached_data; } catch (_) { data = null; }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  return Object.keys(data).filter((k) => /^[a-zA-Z0-9_]+$/.test(k)).slice(0, cap);
}

/* A field's current value as the editor knows it (last sync), raw, for the visibility preview. */
function dsRawValue(tag) {
  const m = /^\{\{ds:([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_]+)\}\}$/.exec(tag || '');
  if (!m) return undefined;
  const ds = DATA_SOURCES_LIST.find((x) => x.slug === m[1] || x.slug === m[1].toLowerCase());
  if (!ds) return undefined;
  let data = ds.data;
  if (!data && ds.cached_data) {
    try { data = typeof ds.cached_data === 'string' ? JSON.parse(ds.cached_data) : ds.cached_data; } catch (_) { data = null; }
  }
  return data && typeof data === 'object' ? data[m[2]] : undefined;
}

/* The first field of any synced source: a condition's starting field. */
function firstAnyDsTag() {
  for (const ds of DATA_SOURCES_LIST || []) {
    const k = dataSourceKeys(ds)[0];
    if (k) return `{{ds:${ds.slug}.${k}}}`;
  }
  return null;
}

const uid = (p) => `${p}_${Math.random().toString(36).slice(2, 9)}`;

/* The same aliases the server keeps, so a slide authored before the fonts shipped previews right. */
const FONT_ALIASES = { sans: 'inter', serif: 'bitter', mono: 'jetbrains-mono', condensed: 'oswald' };
const isUploadedFont = (id) => typeof id === 'string' && id.startsWith('u:');
const resolveFont = (id) => {
  if (FONT_CATALOGUE.some((f) => f.id === id)) return id;
  if (FONT_ALIASES[id]) return FONT_ALIASES[id];
  return FONT_CATALOGUE.length ? FONT_CATALOGUE[0].id : 'inter';
};
function fontStack(id) {
  const f = FONT_CATALOGUE.find((x) => x.id === resolveFont(id));
  // Both halves come from the server's own catalogue — no guessing a generic from the name.
  return f ? `'${f.css}', ${f.stack}` : 'system-ui, sans-serif';
}

/*
 * ⚠️ The editor loads the SAME files a screen will, from the same /fonts mount — so what you see
 * while authoring is what plays. Injected once; the dashboard's own CSP allows font-src 'self',
 * which this is.
 */
/*
 * ⚠️ A REAL STYLESHEET, because some of this cannot be done inline. A native <input type="color">
 * renders as a plain white block until its ::-webkit-color-swatch pseudo-elements are styled, and a
 * pseudo-element has no inline form. It looked like a broken text field in a 290px panel.
 */
function ensureEditorStyles() {
  if (document.getElementById('stSlideEditor')) return;
  const st = document.createElement('style');
  st.id = 'stSlideEditor';
  st.textContent = `
    .sl-group { border-top:1px solid var(--border); margin-top:4px; padding-top:9px; }
    .sl-group:first-child { border-top:0; margin-top:0; padding-top:0; }
    .sl-legend { font-size:10.5px; letter-spacing:.08em; text-transform:uppercase;
                 color:var(--text-muted); margin:0 0 7px; font-weight:600; }
    /* --sl-label and --sl-gap: anything lined up with the label column (a picker panel opened
       under its control) reads them instead of repeating the numbers. */
    .sl-row { --sl-label:78px; --sl-gap:8px; display:grid; grid-template-columns:var(--sl-label) minmax(0,1fr);
              align-items:center; gap:var(--sl-gap); margin-bottom:7px; }
    .sl-row > label { font-size:12px; color:var(--text-muted); min-width:0; overflow-wrap:anywhere; line-height:1.25; }
    .sl-slide { display:flex; align-items:center; gap:7px; min-width:0; }
    .sl-slide input[type=range] { flex:1; min-width:0; accent-color:var(--primary); }
    .sl-num { width:56px; flex:0 0 auto; padding:3px 5px; text-align:end;
              font-variant-numeric:tabular-nums; font-size:11.5px;
              background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:3px; }
    .sl-num::-webkit-outer-spin-button, .sl-num::-webkit-inner-spin-button { -webkit-appearance:none; margin:0; }
    .sl-num { -moz-appearance:textfield; }
    .sl-colour { width:100%; height:26px; padding:0; border:1px solid var(--border);
                 border-radius:3px; background:none; cursor:pointer; }
    .sl-colour::-webkit-color-swatch-wrapper { padding:2px; }
    .sl-colour::-webkit-color-swatch { border:0; border-radius:2px; }
    .sl-colour::-moz-color-swatch { border:0; border-radius:2px; }
    .sl-note { font-size:11px; color:var(--text-muted); margin:2px 0 8px; line-height:1.35; }
    /* Media pickers (components/folder-select.js). In an inspector row the open browser also takes the
       label column, which leaves its rows some room in a 290px panel. In the deck bar it floats. */
    .sl-row > .fsel { grid-column:2; min-width:0; }
    .sl-row > .fsel .fsel-panel { margin-inline-start:calc(-1 * (var(--sl-label, 56px) + var(--sl-gap, 8px))); }
    .sl-row:has(> .fsel) > label { align-self:start; margin-top:10px; }
    #deckMusicField { position:relative; }
    #deckMusicField .fsel { width:190px; }
    #deckMusicField .fsel-trigger { min-height:0; padding:3px 6px; font-size:12px; }
    #deckMusicField .fsel-panel { position:absolute; top:100%; left:0; width:320px; z-index:40;
      box-shadow:0 8px 24px rgba(0,0,0,.25); color:var(--text-primary); }
    .sl-link { background:none; border:0; padding:0; font-size:11.5px; color:var(--primary);
               cursor:pointer; text-decoration:underline; }
    .sl-seg { display:flex; }
    .sl-seg button { flex:1; padding:4px 0; font-size:11.5px; cursor:pointer;
                     background:var(--surface); color:var(--text); border:1px solid var(--border); }
    .sl-seg button:first-child { border-radius:3px 0 0 3px; }
    .sl-seg button:last-child { border-radius:0 3px 3px 0; }
    .sl-seg button + button { border-inline-start:0; }
    .sl-seg button[aria-pressed="true"] { background:var(--primary); border-color:var(--primary); color:#fff; }
    /* 3.0: the canvas selection — handles, guides, marquee, arrange bar and context menu. */
    #stage > [data-ei] { touch-action:none; user-select:none; -webkit-user-select:none; }
    #stage > [data-ei][data-editing] { user-select:text; -webkit-user-select:text; cursor:text; }
    .sl-overlay { position:absolute; inset:0; pointer-events:none; z-index:5; }
    .sl-handle { position:absolute; width:10px; height:10px; margin:-5px 0 0 -5px; box-sizing:border-box;
      background:#fff; border:1.5px solid var(--primary); border-radius:2px; pointer-events:auto; touch-action:none; }
    @media (pointer:coarse) { .sl-handle { width:20px; height:20px; margin:-10px 0 0 -10px; border-radius:50%; } }
    .sl-groupbox { position:absolute; border:1px dashed var(--primary); }
    .sl-guide { position:absolute; }
    .sl-marquee { position:absolute; border:1px dashed var(--primary); background:rgba(59,130,246,.12); }
    .sl-arrange { display:flex; flex-wrap:wrap; align-items:center; gap:2px; margin-bottom:8px; }
    .sl-tool { display:grid; place-items:center; width:28px; height:26px; padding:0; border:1px solid transparent;
      border-radius:5px; background:none; color:var(--text-primary, inherit); cursor:pointer; }
    .sl-tool:hover:not(:disabled) { background:var(--bg-hover, rgba(127,127,127,.12)); }
    .sl-tool:disabled { opacity:.35; cursor:default; }
    .sl-tool.on { border-color:var(--primary); color:var(--primary); }
    .sl-tool-sep { width:1px; height:18px; background:var(--border); margin:0 4px; }
    @media (pointer:coarse) { .sl-tool { width:38px; height:36px; } }
    .sl-ctx { position:fixed; z-index:2000; min-width:200px; padding:4px; font-size:13px; background:var(--bg-card);
      border:1px solid var(--border); border-radius:var(--radius, 8px); box-shadow:var(--shadow, 0 8px 24px rgba(0,0,0,.25)); }
    .sl-ctx button { display:flex; justify-content:space-between; gap:18px; width:100%; padding:6px 10px; border:0;
      border-radius:5px; background:none; color:var(--text-primary, inherit); font:inherit; text-align:start; cursor:pointer; }
    .sl-ctx button:hover:not(:disabled), .sl-ctx button:focus-visible { background:var(--bg-card-hover, rgba(127,127,127,.12)); }
    .sl-ctx button:disabled { opacity:.4; cursor:default; }
    .sl-ctx kbd { font:inherit; font-size:11px; color:var(--text-muted); }
    .sl-ctx hr { border:0; border-top:1px solid var(--border); margin:4px 2px; }`;
  document.head.appendChild(st);
}

function ensureFontFaces() {
  if (document.getElementById('stSlideFonts') || !FONT_CATALOGUE.length) return;
  const st = document.createElement('style');
  st.id = 'stSlideFonts';
  st.textContent = FONT_CATALOGUE.flatMap((f) => (f.file
    // Bundled: two script subsets, one variable file each.
    ? ['', '-ext'].map((sfx) =>
        `@font-face{font-family:'${f.css}';font-style:normal;font-weight:${f.weights[0]} ${f.weights[1]};`
        + `font-display:swap;src:url(/fonts/${f.file}${sfx}.woff2) format('woff2')}`)
    // Uploaded: one file, one weight, no unicode-range — see slide-fonts.customFace for why.
    : [`@font-face{font-family:'${f.css}';font-style:normal;font-weight:normal;`
       + `font-display:swap;src:url(/fonts/u/${encodeURIComponent(f.filepath || '')})}`])).join('');
  document.head.appendChild(st);
}

/*
 * ⚠️ THE VIDEO PICKER OFFERS ONLY VIDEO. The renderer cannot tell a clip from a photo — it resolves
 * a content id to a URL and emits it — so a JPEG chosen here becomes a <video> that will never
 * decode. It would not even look broken: the poster still shows, so the operator gets a still and
 * no explanation for why it does not move.
 */
const VIDEO_EXT = /\.(mp4|webm|ogv|mov|mkv|m4v)$/i;
function videoContent() {
  // `mime_type`, not `type`: the API field is mime_type and the old `c.type` read was always
  // undefined, so this silently fell back to guessing from the filename.
  return (state.contentIndex || []).filter((c) => String(c.mime_type || '').startsWith('video/')
    || VIDEO_EXT.test(c.filename || ''));
}

/*
 * Audio the operator can choose for a voiceover or a bed.
 *
 * Same shape as videoContent above, and the same reason for the extension fallback: `type` is the
 * stored mime and is empty for anything uploaded before it was recorded, so a library that predates
 * it would offer nothing at all.
 */
const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|weba)$/i;
/*
 * The index holds three kinds now, so the image picker has to say so. It used to take the whole
 * index unfiltered, which was correct only while the index happened to be images alone.
 */
function imageContent() {
  return (state.contentIndex || []).filter((c) => String(c.mime_type || '').startsWith('image/')
    || (!c.mime_type && !VIDEO_EXT.test(c.filename || '') && !AUDIO_EXT.test(c.filename || '')));
}
function audioContent() {
  return (state.contentIndex || []).filter((c) => String(c.mime_type || '').startsWith('audio/')
    || AUDIO_EXT.test(c.filename || ''));
}

/*
 * The media pickers: photo, video and audio (voiceover, music bed), on the Slide and Content tabs
 * and in the deck bar. Each is a plain <select> marked data-media-pick="image|video|audio", which
 * syncMediaPicks() turns into a folder browser (components/folder-select.js, the same field the
 * schedule dialog uses), with the Content library's folders and search.
 *
 * ⚠️ THE <select> STAYS THE SOURCE OF TRUTH. A deck stores content ids only (background_content_id,
 * content_id, audio.vo, music), never a folder, so old decks open unchanged and moving a file to
 * another folder changes nothing on a screen. The existing onchange handlers keep writing the id.
 *
 * ⚠️ A SAVED ID THAT IS NOT IN THE LIST KEEPS ITS OPTION. The file was deleted, or is not in this
 * workspace (a file the deck uses beyond the list is fetched by id, loadDeckContent). Without an
 * option for it, the field would show "none" while the slide still names the file; with one, it
 * says "not available" and the id is kept until the operator picks something else.
 */
function mediaOptions(list, cur) {
  const known = !cur || list.some((c) => c.id === cur);
  return `<option value="">${esc(t('slides.none_option'))}</option>`
    + (known ? '' : `<option value="${esc(cur)}" selected>${esc(t('slides.media_missing'))}</option>`)
    + list.map((c) => `<option value="${esc(c.id)}"${c.id === cur ? ' selected' : ''}>${esc(c.filename)}</option>`).join('');
}

function mediaPickItems(kind) {
  const list = kind === 'video' ? videoContent() : kind === 'audio' ? audioContent() : imageContent();
  return list.map((c) => ({
    id: c.id,
    label: c.filename,
    folderIds: c.folder_id ? [c.folder_id] : [],
    // Audio has no picture; a photo or video without a stored thumbnail gets an empty box.
    thumb: kind === 'audio' ? undefined
      : (c.thumbnail_path ? `/api/content/${encodeURIComponent(c.id)}/thumbnail` : null),
  }));
}

// select element -> its folder-select instance.
const mediaPicks = new Map();

/*
 * Mounts a picker on every marked <select> under `root` that has none, refreshes the data of those
 * that have one, and destroys the pickers whose <select> is gone. The inspector rewrites its
 * innerHTML on every repaint, so each repaint leaves pickers behind; each holds a document listener
 * (and through it every item and the detached DOM) until destroy() takes it off.
 */
function syncMediaPicks(root) {
  for (const [sel, pick] of mediaPicks) {
    if (!sel.isConnected) { pick.destroy(); mediaPicks.delete(sel); }
  }
  if (!root) return;
  for (const sel of root.querySelectorAll('select[data-media-pick]')) {
    const data = { folders: state.contentFolders, items: mediaPickItems(sel.dataset.mediaPick) };
    const have = mediaPicks.get(sel);
    if (have) { have.setData(data); continue; }
    mediaPicks.set(sel, enhanceFolderSelect(sel, { ...data, noneLabel: t('slides.none_option') }));
  }
}

function destroyMediaPicks() {
  for (const pick of mediaPicks.values()) pick.destroy();
  mediaPicks.clear();
}

/** Called by the router when the view is left (app.js route()). */
export function cleanup() {
  destroyMediaPicks();
}

function newElement(kind) {
  const k = KINDS[kind];
  return {
    slot: uid('f'), kind,
    box: {
      x: 10, y: 40, w: kind === 'qr' ? 18 : 50,
      ...(kind === 'rule' ? { h: 0.7 } : {}),
      // A QR must stay square or it does not scan; the renderer letterboxes the SVG inside the box,
      // so an equal-ish w/h is what makes the code as large as the space allows.
      ...(kind === 'qr' ? { h: 32 } : {}),
      ...(kind === 'trend' ? { h: 20 } : {}),
      ...(kind === 'image' || kind === 'video' || kind === 'box' ? { h: 30 } : {}),
    },
    style: { color: '#FFFFFF', font: 'sans', size_cqw: k.size || 3, weight: k.weight, align: 'left', opacity: 1, radius_cqw: 0 },
    motion: kind === 'trend' ? { animation: 'wipe', delay: 0.2, duration: 1.2, easing: 'ease-out' }
      : { animation: 'slideU', delay: 0.2, duration: 0.55, easing: 'ease-out' },
    content_id: null,
    ...(kind === 'trend' ? { wave: true } : {}),
    ...(kind === 'clock' ? { clock_format: '24', tz: '', locale: '' } : {}),
    ...(kind === 'date' ? { date_format: 'long', tz: '', locale: '' } : {}),
    // Default target a week out: a countdown to "now" reads as expired the moment it is added, and
    // the operator cannot tell whether it works.
    // locale '' = the panel's own language for the units ("3 Tg." on a German screen). A countdown
    // saved before that existed has no locale key at all and keeps its English "3d 4h 5m".
    ...(kind === 'countdown' ? { target: Date.now() + 7 * 86400000, locale: '' } : {}),
    // ⚠️ Black modules, NOT style.color — a QR that inherits the usual white text colour is a
    // white square on a white panel. See kindConfig in lib/slide-render.js.
    ...(kind === 'qr' ? { qr_ec: 'M', qr_fg: '#000000', qr_bg: '#FFFFFF' } : {}),
  };
}

/** The first slide of a new deck, as "New deck" makes it (the wall page makes one too). */
export const firstSlide = () => newSlide(t('slides.editor.slide_n', { n: 1 }));
function newSlide(name = t('slides.editor.untitled_slide')) {
  const e = newElement('head');
  return {
    id: uid('s'), name, dwell_sec: 10, widget_id: null,
    template: { background: '#1B2029', elements: [e] },
    fields: { [e.slot]: t('slides.editor.new_slide_text') },
  };
}

function buildRoomSignSlide(slug = null) {
  const head = {
    id: uid('el'), kind: 'head', slot: 'room_name',
    box: { x: 5, y: 8, w: 60, h: null },
    style: { color: '#FFFFFF', font: 'sans', size_cqw: 5, weight: 700, align: 'left', opacity: 1, radius_cqw: 0 },
    motion: { animation: 'none', delay: 0, duration: 0, easing: 'linear' },
  };
  const clock = {
    id: uid('el'), kind: 'clock', slot: 'clock', clock_format: '24', tz: '', locale: '',
    box: { x: 70, y: 8, w: 25, h: null },
    style: { color: '#94A3B8', font: 'sans', size_cqw: 4.5, weight: 600, align: 'right', opacity: 1, radius_cqw: 0 },
    motion: { animation: 'none', delay: 0, duration: 0, easing: 'linear' },
  };
  const rule = {
    id: uid('el'), kind: 'rule', slot: 'rule_top',
    box: { x: 5, y: 22, w: 90, h: 0.5 },
    style: { color: '#334155', font: 'sans', size_cqw: 0, weight: 400, align: 'left', opacity: 1, radius_cqw: 0 },
    motion: { animation: 'none', delay: 0, duration: 0, easing: 'linear' },
  };
  const stat = {
    id: uid('el'), kind: 'stat', slot: 'status_badge',
    box: { x: 5, y: 28, w: 90, h: null },
    style: { color: '#38BDF8', font: 'sans', size_cqw: 9, weight: 700, align: 'left', opacity: 1, radius_cqw: 0 },
    motion: { animation: 'none', delay: 0, duration: 0, easing: 'linear' },
  };
  const detail = {
    id: uid('el'), kind: 'body', slot: 'status_detail',
    box: { x: 5, y: 48, w: 90, h: null },
    style: { color: '#F8FAFC', font: 'sans', size_cqw: 3.5, weight: 500, align: 'left', opacity: 1, radius_cqw: 0 },
    motion: { animation: 'none', delay: 0, duration: 0, easing: 'linear' },
  };
  const nextMeet = {
    id: uid('el'), kind: 'body', slot: 'next_meeting',
    box: { x: 5, y: 68, w: 90, h: null },
    style: { color: '#94A3B8', font: 'sans', size_cqw: 3, weight: 400, align: 'left', opacity: 1, radius_cqw: 0 },
    motion: { animation: 'none', delay: 0, duration: 0, easing: 'linear' },
  };

  return {
    id: uid('s'), name: t('slides.tpl_room.slide_name'), dwell_sec: 30, widget_id: null,
    template: {
      background: '#0F172A',
      aspect: '5:3', // 800:480 for e-paper / Sticky
      elements: [head, clock, rule, stat, detail, nextMeet],
    },
    fields: {
      room_name: t('slides.tpl_room.room_name'),
      // No calendar connected: sample words in the dashboard's language, never a tag pointing at a
      // source that does not exist (it would render as empty text on the screen).
      status_badge: slug ? `{{ds:${slug}.status}}` : t('slides.tpl_room.sample_status'),
      status_detail: slug ? `{{ds:${slug}.status_detail}}` : t('slides.tpl_room.sample_detail'),
      next_meeting: t('slides.tpl_room.next_meeting', slug
        ? { title: `{{ds:${slug}.next_title}}`, time: `{{ds:${slug}.next_time}}` }
        : { title: t('slides.tpl_room.sample_title'), time: t('slides.tpl_room.sample_time') }),
    }
  };
}

function buildWasteCalendarSlide(slug = null) {
  const head = {
    id: uid('el'), kind: 'head', slot: 'headline',
    box: { x: 6, y: 10, w: 88, h: null },
    style: { color: '#FFFFFF', font: 'sans', size_cqw: 4.5, weight: 700, align: 'left', opacity: 1, radius_cqw: 0 },
    motion: { animation: 'none', delay: 0, duration: 0, easing: 'linear' },
  };
  const stat = {
    id: uid('el'), kind: 'stat', slot: 'waste_type',
    box: { x: 6, y: 28, w: 88, h: null },
    style: { color: '#FACC15', font: 'sans', size_cqw: 8, weight: 700, align: 'left', opacity: 1, radius_cqw: 0 },
    motion: { animation: 'none', delay: 0, duration: 0, easing: 'linear' },
  };
  const date = {
    id: uid('el'), kind: 'body', slot: 'waste_date',
    box: { x: 6, y: 50, w: 88, h: null },
    style: { color: '#F8FAFC', font: 'sans', size_cqw: 4, weight: 600, align: 'left', opacity: 1, radius_cqw: 0 },
    motion: { animation: 'none', delay: 0, duration: 0, easing: 'linear' },
  };
  const sub = {
    id: uid('el'), kind: 'body', slot: 'waste_note',
    box: { x: 6, y: 72, w: 88, h: null },
    style: { color: '#94A3B8', font: 'sans', size_cqw: 2.8, weight: 400, align: 'left', opacity: 1, radius_cqw: 0 },
    motion: { animation: 'none', delay: 0, duration: 0, easing: 'linear' },
  };

  return {
    id: uid('s'), name: t('slides.tpl_waste.slide_name'), dwell_sec: 30, widget_id: null,
    template: {
      background: '#0F172A',
      aspect: '5:3',
      elements: [head, stat, date, sub],
    },
    fields: {
      headline: t('slides.tpl_waste.headline'),
      waste_type: slug ? `{{ds:${slug}.next_title}}` : t('slides.tpl_waste.sample_type'),
      waste_date: t('slides.tpl_waste.date', { time: slug ? `{{ds:${slug}.next_time}}` : t('slides.tpl_waste.sample_time') }),
      waste_note: t('slides.tpl_waste.note'),
    }
  };
}

async function openNewDeckModal(container) {
  if (!DATA_SOURCES_LIST || !DATA_SOURCES_LIST.length) {
    try { DATA_SOURCES_LIST = await api.getDataSources(); } catch (_) { DATA_SOURCES_LIST = []; }
  }

  // Both templates read calendar keys (status, next_title, next_time), so only a calendar source
  // will do; with none, the templates fill sample text instead of tags for a made-up slug.
  const calendars = (DATA_SOURCES_LIST || []).filter((x) => x.type === 'ical' || (x.data && 'next_title' in x.data));
  const defaultRoomSlug = calendars[0]?.slug || null;
  const defaultWasteSlug = calendars.find((x) => /abfall|waste|trash|bin|garbage|recycl/i.test(x.slug))?.slug || defaultRoomSlug;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:1000;padding:16px';

  overlay.innerHTML = `
    <div class="modal" style="background:var(--bg-card,#1e293b);border-radius:12px;border:1px solid var(--border,#334155);width:100%;max-width:540px;box-shadow:0 25px 50px -12px rgba(0,0,0,0.5)">
      <div class="modal-header" style="padding:18px 24px;border-bottom:1px solid var(--border,#334155);display:flex;justify-content:space-between;align-items:center">
        <h2 style="margin:0;font-size:18px;font-weight:600;color:var(--text-primary,#f8fafc)">${esc(t('slides.template_modal_title'))}</h2>
        <button id="closeNewDeckModal" style="background:none;border:none;color:var(--text-muted,#94a3b8);font-size:20px;cursor:pointer">&times;</button>
      </div>
      <div class="modal-body" style="padding:24px;display:flex;flex-direction:column;gap:16px">
        <div>
          <label style="display:block;font-size:13px;font-weight:600;margin-bottom:6px">${esc(t('slides.deck_name_label'))}</label>
          <input type="text" id="deckNameInput" class="input" style="width:100%" placeholder="${esc(t('slides.deck_name_placeholder'))}" value="${esc(t('slides.editor.new_deck_name'))}">
        </div>
        <p style="margin:0;font-size:13px;color:var(--text-muted)">${esc(t('signs.slides_modal_hint'))} <a href="#/signs?from=slides" data-sign-link>${esc(t('signs.new_from_template'))} &rarr;</a></p>
        <div>
          <label style="display:block;font-size:13px;font-weight:600;margin-bottom:6px">${esc(t('slides.choose_template'))}</label>
          <div style="display:flex;flex-direction:column;gap:8px">
            <label style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:6px;border:1px solid var(--border);cursor:pointer;background:var(--bg-input)">
              <input type="radio" name="deckTpl" value="blank" checked style="margin-top:3px">
              <div>
                <strong style="display:block;font-size:13px">${esc(t('slides.tpl_blank_title'))}</strong>
                <span style="font-size:11px;color:var(--text-muted)">${esc(t('slides.tpl_blank_desc'))}</span>
              </div>
            </label>
            <label style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:6px;border:1px solid var(--border);cursor:pointer;background:var(--bg-input)">
              <input type="radio" name="deckTpl" value="room" style="margin-top:3px">
              <div>
                <strong style="display:block;font-size:13px">${esc(t('slides.tpl_room_title'))}</strong>
                <span style="font-size:11px;color:var(--text-muted)">${esc(t('slides.tpl_room_desc'))}</span>
              </div>
            </label>
            <label style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:6px;border:1px solid var(--border);cursor:pointer;background:var(--bg-input)">
              <input type="radio" name="deckTpl" value="waste" style="margin-top:3px">
              <div>
                <strong style="display:block;font-size:13px">${esc(t('slides.tpl_waste_title'))}</strong>
                <span style="font-size:11px;color:var(--text-muted)">${esc(t('slides.tpl_waste_desc'))}</span>
              </div>
            </label>
          </div>
        </div>
      </div>
      <div class="modal-footer" style="padding:16px 24px;border-top:1px solid var(--border,#334155);display:flex;justify-content:flex-end;gap:10px">
        <button type="button" id="cancelNewDeckBtn" class="btn btn-secondary">${esc(t('common.cancel'))}</button>
        <button type="button" id="submitNewDeckBtn" class="btn btn-primary">${esc(t('slides.create_deck_btn'))}</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('#closeNewDeckModal').onclick = close;
  overlay.querySelector('#cancelNewDeckBtn').onclick = close;
  overlay.querySelector('[data-sign-link]').addEventListener('click', close);

  overlay.querySelector('#submitNewDeckBtn').onclick = async () => {
    const name = overlay.querySelector('#deckNameInput').value.trim() || t('slides.editor.new_deck_name');
    const tpl = overlay.querySelector('input[name="deckTpl"]:checked').value;

    let initialSlide;
    let initialAspect = '16:9';
    if (tpl === 'room') {
      initialSlide = buildRoomSignSlide(defaultRoomSlug);
      initialAspect = '5:3';
    } else if (tpl === 'waste') {
      initialSlide = buildWasteCalendarSlide(defaultWasteSlug);
      initialAspect = '5:3';
    } else {
      initialSlide = firstSlide();
    }

    try {
      const d = await api.post('/slide-decks', {
        name,
        doc: { aspect: initialAspect, slides: [initialSlide] }
      });
      state.decks.unshift({ id: d.id, name: d.name, slide_count: d.doc.slides.length, created_at: d.created_at, updated_at: d.updated_at });
      if (deckLibrary) await deckLibrary.fileNew(d.id);   // into the open folder, where it was made
      close();
      await openDeck(container, d.id);
    } catch (e) {
      showToast(e.message || t('slides.editor.create_failed'), 'error');
    }
  };
}

/* ============================================================ render */

/*
 * render() awaits content, fonts and the deck list after painting the page. If the page is left, or
 * rendered again, meanwhile, the earlier call must not resume and draw into an #deckArea that is gone
 * ("Cannot set properties of null (setting 'innerHTML')") or over the view now showing.
 */
let renderSeq = 0;
// The deck list's library frame (mountDeckLibrary), or null before the list was first drawn.
let deckLibrary = null;

export async function render(container) {
  const seq = ++renderSeq;
  const stale = () => seq !== renderSeq || !container.querySelector('#deckArea');
  container.innerHTML = `<div class="page-header"><div><h1>${esc(t('nav.slides'))}</h1>
    <div class="subtitle">${esc(t('slides.editor.subtitle'))}</div></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <!-- 3.0 Make a sign: the built-in sign templates, which come back here as an ordinary deck. -->
      <a class="btn btn-secondary" href="#/signs?from=slides">${esc(t('signs.new_from_template'))}</a>
      <!-- 3.0 Private AI: a starter set from one sentence, and translations of any deck. -->
      <a class="btn btn-secondary" href="#/ai-setup">${esc(t('ai_setup.short'))}</a>
      <a class="btn btn-secondary" href="#/translate">${esc(t('translate.title'))}</a>
      <button class="btn btn-primary" id="newDeck" ${canWrite() ? '' : 'hidden'}>${esc(t('slides.new_deck'))}</button></div></div>
    <div id="deckArea"><p style="color:var(--text-muted)">${esc(t('common.loading'))}</p></div>`;

  container.querySelector('#newDeck').addEventListener('click', () => openNewDeckModal(container));

  // Loaded alongside the decks so the photo picker has something in it. Failure is not fatal:
  // a deck without its image list is still perfectly editable, and every other control works.
  /*
   * ⚠️ ON EVERY VISIT, NOT ONCE PER PAGE LOAD (#1148). This used to load only while the index was
   * still null, and nothing ever cleared it: open Slides, go to Content and upload a logo, come back,
   * and the logo was missing from every picker until a browser refresh. Other images were there, so
   * it looked like something was wrong with that one file.
   */
  const firstLoad = state.contentIndex === null;
  await loadContent();
  // #1068: a kind with more files than getAllContent lists says so, once, instead of looking complete.
  if (firstLoad && state.contentTruncated && state.contentTruncated.length) {
    showToast(t('content.list_truncated', { n: Math.min(...state.contentTruncated) }), 'info');
  }
  if (!FONT_CATALOGUE.length) await loadFonts();
  if (stale()) return;

  try {
    state.decks = await api.get('/slide-decks');
  } catch (e) {
    if (stale()) return;
    container.querySelector('#deckArea').innerHTML =
      `<p style="color:var(--danger)">${esc(t('slides.editor.load_failed', { error: e.message || '' }))}</p>`;
    return;
  }
  if (stale()) return;
  const params = new URLSearchParams(window.location.hash.split('?')[1]);
  const want = params.get('deck');
  const target = params.get('slide');
  if (want && state.decks.some((d) => d.id === want)) {
    if (!state.deck || !state.dirty) return openDeck(container, want, target);
    if (state.deck.id === want) {
      if (target) selectLinkedSlide(target);
    } else {
      const discard = await confirmDialog({ message: t('slides.editor.leave_confirm'), danger: true });
      if (stale()) return;
      if (discard) return openDeck(container, want, target);
      history.replaceState(null, '', '#/slides');
    }
  }
  if (state.deck) {
    renderEditor(container);
    if (target) revealLinkedSlide(container);
    // The refresh above replaced the index, which drops the files this deck uses beyond the list (#1068).
    loadDeckContent(container).catch(() => {});
    return;
  }
  renderList(container);
}

/*
 * The deck list, in the same library frame as Widgets, Playlists and Schedules
 * (components/library/resource-library.js): All · Recently added, a folder tree, search, a status
 * filter, sorting, and Move to a folder (or drag a row onto a folder).
 *
 * ⚠️ Folders are organisational only. Where a deck is filed lives in library_folder_items
 * (server lib/library-folders.js, kind 'slide_deck'), never in the deck: moving one changes neither
 * the document nor the playlist it published, so no screen notices.
 *
 * The frame is mounted into #deckArea, which the editor replaces with its own markup; coming back
 * from the editor mounts it again (its view state, the open folder included, is kept per library).
 */
function mountDeckLibrary(container, host) {
  if (deckLibrary) deckLibrary.destroy();
  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
  deckLibrary = mountResourceLibrary(host, {
    kind: 'slide_deck',
    idPrefix: 'dlib',
    allLabel: t('slides.lib.all'),
    searchLabel: t('slides.lib.search_label'),
    searchPlaceholder: t('slides.lib.search_placeholder'),
    views: [
      { id: 'recent', icon: 'recent', label: t('library.nav.recent'), test: (d, c) => Number(d.created_at || 0) * 1000 >= c.now - c.recentDays * 86400000 },
    ],
    viewNote: (c) => t('slides.lib.views_note', { days: c.recentDays }),
    filters: [
      { id: 'status', label: t('slides.lib.filter_status'), allText: t('slides.lib.status_all'),
        options: [['published', t('slides.lib.status_published')], ['draft', t('slides.lib.status_unpublished')]],
        test: (d, v) => (v === 'published' ? !!d.playlist_id : !d.playlist_id) },
    ],
    sorts: [
      ['modified', t('rlib.sort.modified'), (a, b) => (b.updated_at || 0) - (a.updated_at || 0)],
      ['name', t('content.sort_name'), byName],
      ['name_desc', t('library.sort.name_desc'), (a, b) => byName(b, a)],
      ['date_desc', t('content.sort_newest'), (a, b) => (b.created_at || 0) - (a.created_at || 0)],
      ['date_asc', t('content.sort_oldest'), (a, b) => (a.created_at || 0) - (b.created_at || 0)],
      ['slides', t('slides.lib.sort_slides'), (a, b) => (Number(b.slide_count) || 0) - (Number(a.slide_count) || 0)],
    ],
    // Most recently changed first, as the list always was.
    defaultSort: 'modified',
    emptyHtml: () => `<div class="settings-section" style="text-align:center;padding:38px 20px">
      <p style="margin:0 0 6px;font-weight:600">${esc(t('slides.editor.empty_title'))}</p>
      <p style="margin:0;color:var(--text-muted);font-size:13px">${esc(t('slides.editor.empty_body'))}</p></div>`,
    renderItems: (box, list, h) => drawDeckRows(container, box, list, h),
  });
}

function renderList(container) {
  const host = container.querySelector('#deckArea');
  if (!host) return;
  // Back from the editor: its media pickers are gone with its markup.
  syncMediaPicks(null);
  if (!deckLibrary || !host.querySelector('.lib.rl[data-kind="slide_deck"]')) mountDeckLibrary(container, host);
  deckLibrary.setItems(state.decks);
  deckLibrary.reloadFolders();
}

function drawDeckRows(container, box, list, h) {
  // security-ok(dom-html-sink): every deck value is esc()'d or a number, and h.* are the library frame's helpers, which esc() what they emit
  box.innerHTML = `<div class="settings-section rl-list" style="padding:0">
    ${list.map((d) => `
      <div class="rl-item${h.isSelected(d) ? ' is-selected' : ''}" ${h.dragAttrs(d)} data-deck-row="${esc(d.id)}" style="display:flex;align-items:center;gap:12px;padding:11px 14px;border-bottom:1px solid var(--border)">
        ${h.selectBox(d)}
        <div style="flex:1;min-width:0">
          <div style="font-weight:600" data-deck-name>${esc(d.name)}</div>
          <div style="font-size:12px;color:var(--text-muted)">
            ${esc(tn('slides.editor.deck_meta', Number(d.slide_count) || 0, { sec: d.total_sec || 0 }))}
            · ${esc(d.playlist_id ? t('slides.editor.published') : t('slides.lib.status_unpublished'))}</div>
          ${h.folderLine(d) ? `<div style="margin-top:4px">${h.folderLine(d)}</div>` : ''}
        </div>
        <button class="btn btn-secondary btn-sm" data-open="${esc(d.id)}">${esc(t('common.edit'))}</button>
        <button class="btn btn-secondary btn-sm" ${canWrite() ? '' : 'hidden'} data-dup="${esc(d.id)}">${esc(t('slides.edit.duplicate'))}</button>
        <button class="btn btn-secondary btn-sm" ${canWrite() ? '' : 'hidden'} data-del="${esc(d.id)}">${esc(t('common.delete'))}</button>
      </div>`).join('')}
  </div>`;
  box.querySelectorAll('[data-open]').forEach((b) =>
    b.addEventListener('click', () => openDeck(container, b.dataset.open)));
  // #1093: a copy to rework for another screen shape. Made on the server, which clears every
  // slide's published widget so the copy's first publish cannot overwrite the original's screens.
  box.querySelectorAll('[data-dup]').forEach((b) => b.addEventListener('click', async () => {
    const d = state.decks.find((x) => x.id === b.dataset.dup);
    b.disabled = true;
    try {
      const name = d ? d.name : '';
      await api.post(`/slide-decks/${b.dataset.dup}/duplicate`, { name: t('slides.slide.copy_name', { name }) });
      state.decks = await api.get('/slide-decks');
      renderList(container);
    } catch (e) {
      b.disabled = false;
      showToast(e.message || t('slides.editor.duplicate_failed'), 'error');
    }
  }));
  box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const d = state.decks.find((x) => x.id === b.dataset.del);
    // ⚠️ Spelled out, because the honest answer is surprising: deleting the document does NOT take
    // the published slides off the screens showing them.
    const msg = d && d.playlist_id
      ? t('slides.editor.delete_published_confirm', { name: d.name })
      : t('slides.editor.delete_confirm', { name: d && d.name });
    if (!(await confirmDialog({ message: msg, danger: true }))) return;
    try {
      await api.delete(`/slide-decks/${b.dataset.del}`);
      state.decks = state.decks.filter((x) => x.id !== b.dataset.del);
      renderList(container);
    } catch (e) { showToast(e.message || t('slides.editor.delete_failed'), 'error'); }
  }));
}

function selectLinkedSlide(id) {
  const index = state.deck.doc.slides.findIndex((s) => s.id === id);
  if (index < 0) return showToast(t('slides.source_missing'), 'error');
  state.si = index;
  state.ei = 0;
  state.sel = [];
}

function revealLinkedSlide(container) {
  container.querySelector('#strip [aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function openDeck(container, id, target = null) {
  const seq = ++renderSeq;
  try {
    const deck = await api.get(`/slide-decks/${id}`);
    const sources = await api.getDataSources().catch(() => []);
    if (seq !== renderSeq || !container.querySelector('#deckArea')) return;
    state.deck = deck;
    DATA_SOURCES_LIST = sources;
    state.si = 0; state.ei = 0; state.sel = []; state.dirty = false; state.shape = null;
    if (target) selectLinkedSlide(target);
    /*
     * Two elements sharing a slot share their words, so editing one rewrote the other. Decks
     * from before pasted copies were given their own slot are repaired here, additively — the
     * twin gets a new slot and a copy of the words — and the repair is an unsaved change like any
     * other edit, kept by the next save.
     */
    const repaired = state.deck.doc.slides.reduce((n, sl) => n + repairSlots(sl), 0);
    if (repaired) state.dirty = true;
    undoHistory.reset(snapshot());
    renderEditor(container);
    if (target) revealLinkedSlide(container);
    loadDeckContent(container).catch(() => {});
  } catch (e) { showToast(e.message || t('slides.editor.open_failed'), 'error'); }
}

function renderEditor(container) {
  const d = state.deck;
  const tabLabels = {
    content: t('slides.tab_content'),
    style: t('slides.tab_style'),
    motion: t('slides.tab_motion'),
    when: t('slides.tab_when'),
    slide: t('slides.tab_slide'),
  };

  container.innerHTML = `
    <div class="page-header" style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap">
      <div>
        <div style="display:flex;align-items:center;gap:6px">
          <input type="text" id="deckNameHeaderInput" class="input" style="font-size:22px;font-weight:700;padding:2px 8px;border:1px solid transparent;background:transparent;color:var(--text-primary);border-radius:6px;max-width:380px" value="${esc(d.name)}" title="${esc(t('slides.deck_name_label'))}">
          <span id="deckNameEditIcon" style="font-size:14px;color:var(--text-muted);cursor:pointer">✏️</span>
        </div>
        <div class="subtitle" id="deckStatus"></div>
      </div>
      <div style="display:flex;gap:8px">
        <button class="btn btn-secondary" id="backBtn">← ${esc(t('slides.all_decks'))}</button>
        <button class="btn btn-secondary" id="saveBtn" ${canWrite() ? '' : 'hidden'}>${esc(t('common.save'))}</button>
        <!--
          Preview opens the real player in preview mode against this deck's playlist, so what plays
          is the payload a screen would get — same renderer, same transitions, same audio.
        -->
        <button class="btn btn-secondary" id="previewBtn">▶ ${esc(t('common.preview'))}</button>
        <button class="btn btn-primary" id="pubBtn" ${canWrite() ? '' : 'hidden'}>${esc(t('common.publish'))}</button>
      </div>
    </div>
    <div id="warnBox"></div>
    <div id="deckApprovalBar" style="margin:0 0 10px"></div>
    <div class="settings-section" style="padding:10px 12px;margin-bottom:12px">
      <div id="strip" style="display:flex;gap:8px;overflow-x:auto"></div>
    </div>
    <!--
      ⚠️ FULL WIDTH, BETWEEN THE STRIP AND THE EDITOR — and still nowhere near the inspector.
      It used to sit under the stage, inside the middle column, where nobody found it: the eye goes
      strip -> canvas, and a control tucked beneath the canvas is below the fold on a laptop the
      moment the stage is 16:9. A feature people cannot see is a feature that does not exist.
      The original placement rule still holds and is the reason it is NOT in the panel on the right:
      the inspector edits the SELECTED ELEMENT, while this replaces the WHOLE slide, and putting a
      whole-slide action among per-element controls is how somebody loses a layout while thinking
      they were restyling one heading. Above the editor it reads as what it is — an action on the
      slide you are about to work on.
    -->
    <div class="settings-section" style="padding:10px 12px;margin-bottom:12px" id="aiBar">
      <!-- QA pass 3 (journey-f11): with no AI set up, say so here instead of letting someone type a
           prompt and press Generate to find out. -->
      <div id="aiOffNote" hidden style="gap:8px;align-items:center;flex-wrap:wrap;font-size:13px;color:var(--text-secondary)">
        <span>${esc(t('slides.ai.not_set_up'))}</span>
        <button type="button" class="btn btn-secondary btn-sm" id="aiSetupBtn">${esc(t('ai_settings.set_up_in_settings'))}</button>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap" id="aiBarControls">
        <input id="aiPrompt" class="input" style="flex:1;min-width:220px;margin:0"
               placeholder="${esc(t('slides.ai.placeholder'))}" maxlength="500">
        <button class="btn btn-secondary btn-sm" id="aiGenBtn">${esc(t('slides.ai.generate'))}</button>
        <button class="btn btn-secondary btn-sm" id="aiChangeBtn" type="button" title="${esc(t('slides.ai.change_title'))}">${esc(t('slides.ai.change'))}</button>
        <button class="btn btn-secondary btn-sm" id="aiBgBtn" ${mayMakePictures() ? '' : 'hidden'} title="${esc(t('slides.editor.ai_bg_title'))}">${esc(t('slides.editor.ai_bg'))}</button>
        <button class="btn btn-secondary btn-sm" id="aiLayerBtn" ${mayMakePictures() ? '' : 'hidden'}
          title="${esc(t('slides.editor.ai_layers_title'))}">${esc(t('slides.editor.ai_layers'))}</button>
        <button class="btn-icon" id="aiCfgBtn" title="${esc(t('slides.ai.settings'))}" aria-label="${esc(t('slides.ai.settings'))}" style="padding:4px 8px">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
        </button>
        <span id="aiStatus" style="font-size:12px;color:var(--text-muted);margin-inline-start:4px"></span>
        <button class="btn btn-secondary btn-sm" id="aiUndoBtn" type="button" hidden>${esc(t('slides.ai.change_undo'))}</button>
        <button class="btn btn-secondary btn-sm" id="aiCancelBtn" type="button" hidden>${esc(t('ai.job.cancel'))}</button>
        <span data-private-ai-badge></span>
      </div>
      <!-- Hosted AI (ScreenTinker credits). Stays hidden unless the server has a platform image
           provider configured; then "Generate background" follows whichever path is picked here. -->
      <div id="aiHostedRow" style="display:none;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px"></div>
    </div>
    <div class="sd-editor-grid" style="display:grid;grid-template-columns:42px minmax(0,1fr) 290px;gap:12px;align-items:start">
      <div class="settings-section" id="tools" style="padding:7px;display:flex;flex-direction:column;gap:5px"></div>
      <div class="settings-section" style="padding:12px">
        <!-- aspect-ratio here is only the pre-load default: it is re-set from the deck on every
             paint, because this markup is built before the deck has arrived -->
        <div style="display:flex;gap:9px;align-items:center;margin-bottom:10px;flex-wrap:wrap">
          <button class="btn btn-secondary btn-sm" id="playBtn">${esc(t('slides.play_entrance'))}</button>
          <!--
            The canvas shape. Editor-only: the renderer fills whatever container a screen gives it,
            so this changes what you DESIGN against, not what ships. A portrait screen laid out on a
            16:9 stage looks right here and wrong on the wall, which is the whole reason it exists.
          -->
          <!--
            The music bed. A DECK property, deliberately, not a slide one: it plays continuously
            under the whole deck, and the only way that can work is for every slide to name the
            same track. Setting it per slide would let two slides disagree and the music would
            restart in the middle.
          -->
          <div id="deckMusicField" style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-muted)">
            <span id="deckMusicLabel">${esc(t('slides.deck_music'))}</span>
            <select id="deckMusic" class="input" data-media-pick="audio" aria-labelledby="deckMusicLabel" style="margin:0;padding:3px 6px;font-size:12px;max-width:170px">
              <option value="">${esc(t('slides.none_option'))}</option>
            </select>
          </div>
          <label id="deckMusicVolWrap" style="display:none;align-items:center;gap:6px;font-size:12px;color:var(--text-muted)">
            ${esc(t('slides.deck_music_level'))}
            <input type="range" id="deckMusicVol" min="0" max="1" step="0.05" style="width:80px">
          </label>
          <label id="deckMusicSyncWrap" style="display:none;align-items:center;gap:6px;font-size:12px;color:var(--text-muted)">
            <input type="checkbox" id="deckMusicSync">
            ${esc(t('slides.deck_music_sync'))}
          </label>
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-muted)">
            ${esc(t('slides.editor.shape'))}
            <select id="aspectSel" class="input" style="margin:0;padding:3px 6px;font-size:12px">
              ${ASPECT_CHOICES.map(([v, label]) => `<option value="${esc(v)}">${esc(t(label, { ratio: v }))}</option>`).join('')}
              <option value="custom">${esc(t('slides.edit.aspect_custom'))}</option>
              <optgroup id="aspectWalls" label="${esc(t('slides.edit.aspect_wall'))}" hidden></optgroup>
            </select>
          </label>
          <span id="aspectCustomWrap" style="display:none;align-items:center;gap:3px;font-size:12px;color:var(--text-muted)">
            <input type="number" id="aspectW" min="1" max="99" step="1" class="input" aria-label="${esc(t('slides.edit.aspect_w'))}" style="width:52px;margin:0;padding:3px 4px;font-size:12px">
            :
            <input type="number" id="aspectH" min="1" max="99" step="1" class="input" aria-label="${esc(t('slides.edit.aspect_h'))}" style="width:52px;margin:0;padding:3px 4px;font-size:12px">
          </span>
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-muted)" title="${esc(t('slides.edit.led_grid_hint'))}">
            <input type="checkbox" id="ledGridOn" style="margin:0"> ${esc(t('slides.edit.led_grid'))}
          </label>
          <span id="ledGridWrap" style="display:none;align-items:center;gap:3px;font-size:12px;color:var(--text-muted)">
            <input type="number" id="ledCols" min="1" max="512" step="1" class="input" aria-label="${esc(t('slides.edit.led_cols'))}" title="${esc(t('slides.edit.led_cols'))}" style="width:60px;margin:0;padding:3px 4px;font-size:12px">
            ×
            <input type="number" id="ledRows" min="1" max="512" step="1" class="input" aria-label="${esc(t('slides.edit.led_rows'))}" title="${esc(t('slides.edit.led_rows'))}" style="width:60px;margin:0;padding:3px 4px;font-size:12px">
            <select id="ledMatch" class="input" style="margin:0;padding:3px 6px;font-size:12px;max-width:170px" aria-label="${esc(t('slides.edit.led_match'))}">
              <option value="">${esc(t('slides.edit.led_match_pick'))}</option>
            </select>
          </span>
          <span style="margin-inline-start:auto;font-size:12px;color:var(--text-muted)" id="settleLabel"></span>
        </div>
        <!-- 3.0: arrange, align and undo for the canvas selection (PowerPoint's Arrange group). -->
        <div id="arrangeBar" class="sl-arrange" role="toolbar" aria-label="${esc(t('slides.edit.toolbar'))}">${arrangeBarHtml()}</div>
        <!-- #1093: a layout per screen shape, sharing the deck's content. Painted by paintShapeBar. -->
        <div id="shapeBar" role="group" aria-label="${esc(t('slides.shapes.layout_for'))}" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0;font-size:12px;color:var(--text-muted)"></div>
        <div id="stage" aria-label="${esc(t('slides.edit.canvas'))}" style="position:relative;direction:ltr;aspect-ratio:16/9;border-radius:4px;overflow:hidden;container-type:size"></div>

      </div>
      <div class="settings-section" style="padding:0">
        <div style="display:flex;border-bottom:1px solid var(--border)" id="tabs">
          ${['content', 'style', 'motion', 'when', 'slide'].map((tab) => `
            <button class="tabBtn" data-tab="${tab}" style="flex:1;padding:8px 2px;border:0;background:none;
              cursor:pointer;font-size:12px;font-weight:600;border-bottom:2px solid transparent">
              ${esc(tabLabels[tab] || (tab[0].toUpperCase() + tab.slice(1)))}</button>`).join('')}
        </div>
        <div id="layers" style="max-height:170px;overflow-y:auto;border-bottom:1px solid var(--border)"></div>
        <div id="props" style="padding:11px 12px 14px;display:grid;gap:9px"></div>
      </div>
    </div>`;

  container.querySelector('#deckNameEditIcon').addEventListener('click', () => {
    const i = document.getElementById('deckNameHeaderInput'); i.focus(); i.select();
  });
  container.querySelector('#deckNameHeaderInput').addEventListener('input', (e) => {
    state.deck.name = e.target.value.trim() || t('slides.editor.untitled_deck');
    state.dirty = true;
    container.querySelector('#deckStatus').textContent = t('library.inspector.unsaved');
  });

  container.querySelector('#backBtn').addEventListener('click', async () => {
    if (state.dirty && !(await confirmDialog({ message: t('slides.editor.leave_confirm'), danger: true }))) return;
    state.deck = null;
    // Opened from a #/slides?deck= link: drop the parameter, or render would reopen the same deck.
    if (window.location.hash.startsWith('#/slides?')) history.replaceState(null, '', '#/slides');
    await render(container);
  });
  container.querySelector('#saveBtn').addEventListener('click', () => save(container));

  /*
   * Preview the deck as it is on this canvas (#1344): nothing is saved, published or sent to a screen. The server builds what a
   * screen would get from the document sent here and forgets it after a while (server/lib/slide-preview.js).
   */
  container.querySelector('#previewBtn').addEventListener('click', async (ev) => {
    const d = state.deck, btn = ev.currentTarget;
    if (!d) return;
    btn.disabled = true;
    try {
      const shape = activeShape();
      const p = await api.post(`/slide-decks/${d.id}/preview-session`, { doc: d.doc, aspect: shape || undefined });
      openDeckPreview({ id: p.id, name: d.name, aspect: shape || deckAspect() });
    } catch (e) { showToast(e.message, 'error'); } finally { btn.disabled = false; }
  });
  container.querySelector('#pubBtn').addEventListener('click', () => publish(container));
  renderApprovalBar(container.querySelector('#deckApprovalBar'), {
    type: 'slide_deck', id: state.deck.id, name: state.deck.name,
    onChanged: async () => { try { state.deck = await api.get(`/slide-decks/${state.deck.id}`); state.dirty = false; undoHistory.reset(snapshot()); paintAll(container); } catch {} },
  });
  container.querySelector('#playBtn').addEventListener('click', play);
  editorContainer = container;
  const stageEl = container.querySelector('#stage');
  stageEl.addEventListener('pointerdown', (ev) => onStagePointerDown(ev, container));
  stageEl.addEventListener('dblclick', (ev) => onStageDblClick(ev, container));
  stageEl.addEventListener('contextmenu', (ev) => onStageContextMenu(ev, container));
  container.querySelector('#arrangeBar').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (b && !b.disabled) runAction(container, b.dataset.act);
  });
  bindEditorKeys();
  bindShapeBar(container);
  loadWallShapes(container);
  container.querySelector('#aspectSel').addEventListener('change', (e) => {
    const onWall = (state.walls || []).find((w) => 'wall:' + w.id === e.target.value);
    if (onWall) {
      // A video wall: its shape, and where its screens sit, so things can be placed on one or sent across.
      const sh = wallShapeOf(onWall);
      state.deck.doc.aspect = sh.aspect;
      state.deck.doc.wall_screens = sh.wall_screens;
      state.customAspect = isCustomAspect();
      dropShapeMatchingMain();
      if (ledGrid()) state.deck.doc.led_grid = suggestedLedGrid();
      touch(container);
      paintAll(container);
      return;
    }
    delete state.deck.doc.wall_screens;
    // Custom starts from the shape the deck already has, so switching to it changes nothing yet.
    state.deck.doc.aspect = e.target.value === 'custom' ? deckAspect() : e.target.value;
    state.customAspect = e.target.value === 'custom';
    dropShapeMatchingMain();
    // A grid laid out for the old shape would stretch over the new one: start it again for this one.
    if (ledGrid()) state.deck.doc.led_grid = suggestedLedGrid();
    touch(container);
    paintAll(container);
  });
  const onCustomAspect = () => {
    const w = Number(container.querySelector('#aspectW').value);
    const h = Number(container.querySelector('#aspectH').value);
    const a = `${w}:${h}`;
    if (!CUSTOM_ASPECT_RE.test(a)) return;   // half-typed or out of range: wait for a real value
    state.deck.doc.aspect = a;
    state.customAspect = true;
    dropShapeMatchingMain();
    if (ledGrid()) state.deck.doc.led_grid = suggestedLedGrid();
    touch(container);
    paintAll(container);
  };
  container.querySelector('#aspectW').addEventListener('change', onCustomAspect);
  container.querySelector('#aspectH').addEventListener('change', onCustomAspect);
  container.querySelector('#ledGridOn').addEventListener('change', (e) => {
    state.deck.doc.led_grid = e.target.checked ? (ledGrid() || suggestedLedGrid()) : null;
    touch(container);
    paintAll(container);
    if (e.target.checked) loadLedScreens().then(() => refreshLedMatch(container));
  });
  const onLedSize = () => {
    const cols = Number(container.querySelector('#ledCols').value);
    const rows = Number(container.querySelector('#ledRows').value);
    if (!validLedGrid(cols, rows)) return;
    state.deck.doc.led_grid = { cols, rows };
    touch(container);
    paintAll(container);
  };
  container.querySelector('#ledCols').addEventListener('change', onLedSize);
  container.querySelector('#ledRows').addEventListener('change', onLedSize);
  container.querySelector('#ledMatch').addEventListener('change', (e) => {
    const scr = (state.ledScreens || []).find((x) => x.id === e.target.value);
    e.target.value = '';
    if (!scr) return;
    // A screen's LEDs decide both the grid and the shape, so the canvas is that panel exactly.
    state.deck.doc.led_grid = { cols: scr.cols, rows: scr.rows };
    const { aspect, exact } = aspectForGrid(scr.cols, scr.rows);
    state.deck.doc.aspect = aspect;
    dropShapeMatchingMain();
    state.customAspect = isCustomAspect();
    if (!exact) showToast(t('slides.edit.led_approx', { size: `${scr.cols}×${scr.rows}`, aspect }), 'info');
    touch(container);
    paintAll(container);
  });
  container.querySelector('#deckMusic').addEventListener('change', (e) => {
    state.deck.doc.music = e.target.value || null;
    // A bed nobody set a level for should not arrive at full volume under a voice.
    if (!e.target.value) { state.deck.doc.music_volume = undefined; state.deck.doc.music_sync = undefined; }
    else if (state.deck.doc.music_volume == null) state.deck.doc.music_volume = 0.4;
    touch(container);
    paintAll(container);
  });
  container.querySelector('#deckMusicVol').addEventListener('input', (e) => {
    state.deck.doc.music_volume = Number(e.target.value);
    touch(container);
  });
  container.querySelector('#deckMusicSync').addEventListener('change', (e) => {
    state.deck.doc.music_sync = e.target.checked || undefined;
    touch(container);
  });
  container.querySelector('#aiGenBtn').addEventListener('click', () => aiGenerate(container));
  container.querySelector('#aiChangeBtn').addEventListener('click', () => aiChange(container));
  container.querySelector('#aiUndoBtn').addEventListener('click', () => {
    if (aiChanged && aiChanged.after === snapshot()) { aiTurns.list.pop(); undoRedo(container, false); container.querySelector('#aiStatus').textContent = ''; }
    showAiUndo(container);
  });
  container.querySelector('#aiBgBtn').addEventListener('click', () => aiGenerateBackground(container));
  container.querySelector('#aiLayerBtn').addEventListener('click', () => aiGenerateLayered(container));
  container.querySelector('#aiPrompt').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); aiGenerate(container); }
  });
  hostedCtl = null;
  mountHostedPicker(container.querySelector('#aiHostedRow')).then((ctl) => { hostedCtl = ctl; }).catch(() => {});
  container.querySelector('#aiCfgBtn').addEventListener('click', () => {
    // Settings > AI, in a new tab so the work open here is not lost. Synchronous, inside the click,
    // so the browser treats it as the person's own action. Non-admins are told there who can set it up.
    window.open('#/settings?section=ai', '_blank', 'noopener');
  });
  import('../components/private-ai.js').then((m) => m.decoratePrivateBadges(container)).catch(() => {});
  container.querySelector('#aiSetupBtn')?.addEventListener('click', () => window.open('#/settings?section=ai', '_blank', 'noopener'));
  // Neither a text model (Generate) nor any image path (Generate background, layers): AI is off here.
  Promise.all([api.aiGetSettings().catch(() => null), api.aiCapabilities().catch(() => null)]).then(([st, caps]) => {
    if (!st || !caps || !container.isConnected) return;   // unknown: keep the bar as it always was
    const off = !st.configured && !caps.image_own && !caps.image_hosted;
    const note = container.querySelector('#aiOffNote'), controls = container.querySelector('#aiBarControls');
    if (note) { note.hidden = !off; note.style.display = off ? 'flex' : 'none'; }
    if (controls) controls.style.display = off ? 'none' : 'flex';
  });
  container.querySelectorAll('.tabBtn').forEach((b) => b.addEventListener('click', () => {
    state.tab = b.dataset.tab; paintTabs(container); renderProps(container);
  }));
  paintTools(container);
  // #1072: Lettering needs the workspace's own image endpoint (its artwork comes from Generate
  // layers; hosted credits alone cannot make it). Until this answers, or if it cannot (an older
  // linked server), the button stays as it always was.
  letteringAiAvailable = null;
  api.aiCapabilities().then((caps) => {
    letteringAiAvailable = !!(caps && caps.lettering);
    if (container.isConnected) paintTools(container);
  }).catch(() => {});
  container.querySelector('#tools').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-add]'); if (!b) return;
    // A tool that needs something this workspace does not have says why instead of adding an
    // element that could never be finished.
    if (b.getAttribute('aria-disabled') === 'true') { showToast(t('slides.tool.lettering_needs_ai'), 'info'); return; }
    const s = slide(); if (!s) return;
    // The same cap paste keeps: this server's limit (#1277). The server refuses a save past it, so
    // an element added here would only make the deck unsaveable.
    const before = elementsOf(s).length;
    if (before >= maxElements()) { showToast(t('slides.edit.too_many', { max: maxElements() }), 'error'); return; }
    const e = newElement(b.dataset.add);
    s.template.elements.push(e);
    warnIfLarge(before, before + 1);
    if (TEXT_KINDS.includes(e.kind)) {
      s.fields[e.slot] = e.kind === 'qr' ? 'https://screentinker.com'
        : e.kind === 'trend' ? '12, 15, 14, 18, 17, 21, 24'
        : e.kind === 'countdown' ? t('slides.editor.countdown_default')
        : kindLabel(e.kind);
    }
    state.ei = s.template.elements.length - 1; state.sel = []; state.tab = 'content';
    // Adding an element no longer auto-plays the entrance (it dropped you into a mid-animation element
    // you were trying to place). It lands settled and grabbable; "Play entrance" previews motion.
    touch(container);
  });

  paintTabs(container);
  paintAll(container);
  // The screens' visibility evaluator, for the canvas preview and the Condition tab.
  loadSlideVis().then((V) => {
    if (!V || !container.isConnected) return;
    // Not over a text being edited in place: a repaint would drop the typing. Ending the edit repaints.
    if (!editingText) renderStage(container);
    renderLayers(container);
  });
}

/*
 * Whether this workspace can make lettering artwork (GET /api/ai/capabilities `lettering`: its own
 * image endpoint, configured and allowed by the private-AI policy, which Generate layers needs).
 * Hosted credits alone do not count: they only pay for single backgrounds. null = not known yet,
 * which keeps every tool enabled exactly as before.
 */
let letteringAiAvailable = null;

/** Tools whose whole content comes from AI image generation. Every other kind works without AI. */
const NEEDS_IMAGE_AI = ['lettering'];

/*
 * The element palette. Built with DOM calls, not innerHTML.
 *
 * #1072: a tool that needs image AI the workspace does not have stays visible but is marked
 * aria-disabled (not `disabled`, so its tooltip still shows on hover and it stays focusable), and
 * its label says what it needs and where to set it up. Clicking it explains instead of adding.
 */
function paintTools(container) {
  const host = container.querySelector('#tools');
  if (!host) return;
  host.replaceChildren(...Object.entries(KINDS).map(([k, v]) => {
    const b = document.createElement('button');
    b.className = 'btn btn-secondary';
    b.dataset.add = k;
    b.style.cssText = 'padding:0;aspect-ratio:1;display:grid;place-items:center';
    b.textContent = v.icon;
    if (NEEDS_IMAGE_AI.includes(k) && letteringAiAvailable === false) {
      const why = t('slides.tool.lettering_needs_ai');
      b.title = why;
      b.setAttribute('aria-label', why);
      b.setAttribute('aria-disabled', 'true');
      b.style.opacity = '0.45';
      b.style.cursor = 'not-allowed';
    } else {
      b.title = t('slides.editor.add_kind', { kind: kindLabel(k) });
    }
    return b;
  }));
}

function paintTabs(container) {
  container.querySelectorAll('.tabBtn').forEach((b) => {
    const on = b.dataset.tab === state.tab;
    b.style.color = on ? 'var(--text)' : 'var(--text-muted)';
    b.style.borderBottomColor = on ? 'var(--primary)' : 'transparent';
  });
}

/*
 * #1093: "Layout for: 16:9 (main) | 9:16 | + Add shape | Remove". Built with DOM calls and
 * textContent (the aspects are whitelisted anyway). Events are delegated once, in bindShapeBar.
 */
function paintShapeBar(container) {
  const bar = container.querySelector('#shapeBar');
  if (!bar || !state.deck) return;
  if (state.shape && !shapesOf()[state.shape]) state.shape = null;
  const cur = activeShape();
  const main = deckAspect();
  bar.textContent = '';
  const label = document.createElement('span');
  label.textContent = t('slides.shapes.layout_for');
  bar.appendChild(label);
  const chip = (aspect, text) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn btn-sm ${(aspect || null) === cur ? 'btn-primary' : 'btn-secondary'}`;
    b.dataset.shape = aspect || '';
    b.textContent = text;
    b.setAttribute('aria-pressed', (aspect || null) === cur ? 'true' : 'false');
    bar.appendChild(b);
  };
  chip('', t('slides.shapes.main', { ratio: main }));
  const extras = Object.keys(shapesOf());
  for (const a of extras) chip(a, a);
  if (extras.length < MAX_EXTRA_SHAPES) {
    const add = document.createElement('select');
    add.className = 'input';
    add.id = 'shapeAdd';
    add.style.cssText = 'margin:0;padding:3px 6px;font-size:12px;width:auto';
    add.setAttribute('aria-label', t('slides.shapes.add'));
    const first = document.createElement('option');
    first.value = ''; first.textContent = t('slides.shapes.add');
    add.appendChild(first);
    for (const [v, lbl] of ASPECT_CHOICES) {
      if (v === main || extras.includes(v)) continue;
      const o = document.createElement('option');
      o.value = v; o.textContent = t(lbl, { ratio: v });
      add.appendChild(o);
    }
    bar.appendChild(add);
  }
  if (cur) {
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'btn btn-secondary btn-sm';
    rm.id = 'shapeRemove';
    rm.textContent = t('slides.shapes.remove', { ratio: cur });
    bar.appendChild(rm);
    const hint = document.createElement('span');
    hint.textContent = t('slides.shapes.hint');
    bar.appendChild(hint);
  }
}

/* An extra layout in the deck's new main shape would be the main layout twice: drop it (the server would). */
function dropShapeMatchingMain() {
  const sh = state.deck && state.deck.doc && state.deck.doc.shapes;
  if (!sh || !sh[deckAspect()]) return;
  delete sh[deckAspect()];
  if (!Object.keys(sh).length) delete state.deck.doc.shapes;
  if (state.shape === deckAspect()) state.shape = null;
}

function bindShapeBar(container) {
  const bar = container.querySelector('#shapeBar');
  if (!bar) return;
  bar.addEventListener('click', async (ev) => {
    const chipEl = ev.target.closest('[data-shape]');
    if (chipEl) { state.shape = chipEl.dataset.shape || null; paintAll(container); return; }
    if (ev.target.closest('#shapeRemove')) {
      const a = activeShape();
      if (!a || !(await confirmDialog({ message: t('slides.shapes.remove_confirm', { ratio: a }), danger: true }))) return;
      if (!state.deck || !state.deck.doc.shapes) return;
      delete state.deck.doc.shapes[a];
      if (!Object.keys(state.deck.doc.shapes).length) delete state.deck.doc.shapes;
      state.shape = null;
      touch(container);
    }
  });
  bar.addEventListener('change', (ev) => {
    if (ev.target.id !== 'shapeAdd' || !ev.target.value) return;
    const a = ev.target.value;
    const doc = state.deck.doc;
    if (!doc.shapes || typeof doc.shapes !== 'object') doc.shapes = {};
    if (Object.keys(doc.shapes).length >= MAX_EXTRA_SHAPES || a === deckAspect()) return;
    if (!doc.shapes[a]) doc.shapes[a] = { slides: {} };
    state.shape = a;
    touch(container);
  });
}

function paintAll(container) {
  paintShapeBar(container);
  renderStage(container); renderStrip(container); renderLayers(container);
  renderProps(container); renderStatus(container); renderHeaderName(container);
}

/*
 * The header's deck name, drawn once by renderEditor, follows state.deck.name whenever the deck is
 * replaced (QA verify6-5: "Reload their version" left the discarded name in the field). Left alone
 * when it already says that name, so a trailing space someone is typing is not taken away.
 */
function renderHeaderName(container) {
  const input = container.querySelector('#deckNameHeaderInput');
  if (!input || !state.deck) return;
  if ((input.value.trim() || t('slides.editor.untitled_deck')) !== state.deck.name) input.value = state.deck.name || '';
}

/*
 * A STRUCTURAL change — an element added, deleted, reordered, a slide added. Repaints everything,
 * including the inspector, because the list of things to inspect just changed.
 */
function touch(container, coalesce = null) {
  state.dirty = true;
  undoHistory.record(snapshot(), { coalesce });
  paintAll(container);
  showAiUndo(container);
  updateArrangeBar(container);   // Undo and Redo follow every edit, not only a new selection
}

/*
 * ⚠️ A VALUE change, and it must NOT rebuild the inspector.
 *
 * Every slider used to call touch(), which repaints the props panel — replacing the innerHTML of
 * the very control being dragged. The slider you were holding was destroyed on the first input
 * event, so it moved one step and stopped, and the colour picker closed the moment you picked a
 * colour. The panel looked fine and was unusable.
 *
 * This updates what the value affects — the stage, the thumbnail, the header — and leaves the DOM
 * the pointer is interacting with alone.
 */
function touchValue(container) {
  state.dirty = true;
  // One step per control: a slider dragged across fifty values undoes in one go.
  undoHistory.record(snapshot(), { coalesce: `value:${document.activeElement && document.activeElement.id}` });
  renderStage(container);
  renderStrip(container);
  renderStatus(container);
  renderLayers(container);
  updateArrangeBar(container);
}

/* ============================================================ stage */

/*
 * ⚠️ THE RESULT IS A STRING THAT REACHES AN ATTRIBUTE, SO EVERY CALLER MUST ESCAPE IT.
 *
 * It interpolates stored values (colour, font, numbers) straight into CSS declarations. Assigned to
 * `.style.cssText` that is safe — the CSS parser cannot produce markup. Interpolated into an
 * innerHTML `style="…"` it is NOT: a colour containing a double quote closes the attribute and the
 * rest becomes markup, which is stored XSS in the dashboard origin. Server-side sanitising in
 * lib/slide-deck.js now means a stored colour is always hex, and the escape here is the second lock
 * on the same door — decks saved before that fix still exist.
 */
/* The line as the renderer draws it (server lib/slide-trend.js). Built with DOM calls: the numbers are user data. */
function paintTrend(d, e, text) {
  const [aw, ah] = aspectParts(), bx = boxOf(e), h = ((bx.h == null ? 10 : bx.h) * ah) / aw;
  const path = trendPath(resolveInterpolatedText(text), bx.w, h, e.wave === true);
  if (bx.h == null) d.style.height = '10%';
  if (!path) { d.style.outline = '1px dashed rgba(255,255,255,.22)'; return; }
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  const set = (n, o) => Object.entries(o).forEach(([k, v]) => n.setAttribute(k, v));
  set(svg, { viewBox: `0 0 ${bx.w} ${h}`, preserveAspectRatio: 'none', style: 'width:100%;height:100%;display:block;overflow:visible' });
  set(p, { d: path, fill: 'none', stroke: (e.style && e.style.color) || '#FFFFFF', 'stroke-width': TREND_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  if (e.wave === true) p.setAttribute('data-st-wave', '1');
  svg.append(p);
  d.replaceChildren(svg);
}

function styleFor(e) {
  const s = e.style || {};
  const bx = boxOf(e);
  const out = [`left:${bx.x}%`, `top:${bx.y}%`, `width:${bx.w}%`];
  if (bx.h != null) out.push(`height:${bx.h}%`);
  if (s.opacity != null && s.opacity !== 1) out.push(`opacity:${s.opacity}`);
  if (s.radius_cqw) out.push(`border-radius:${s.radius_cqw}cqw`);
  if (e.kind === 'box') out.push(...fillCss(s));
  else if (e.kind === 'rule') out.push(`background:${s.color}`);
  else out.push(`color:${s.color}`);
  if (GLYPH_KINDS.includes(e.kind)) {
    out.push(`font-family:${fontStack(s.font)}`, `font-size:${s.size_cqw}cqw`, `font-weight:${s.weight}`,
      `text-align:${s.align}`, 'line-height:1.08', 'white-space:pre-wrap');
  }
  return out.join(';');
}

/* ============ previewing the kinds that are not just text ============ */

/*
 * ⚠️ THE CANVAS HAS TO SHOW THE REAL CODE, so it asks the server to draw it with the SAME function
 * the renderer uses (lib/slide-render.qrSvg, via GET /api/slide-decks/qr-preview). A second QR
 * encoder in the browser would be a second thing to keep in step, and its failure mode — a preview
 * that scans and a slide that does not, or the reverse — is invisible on the machine that authored
 * the slide.
 *
 * ⚠️ AND IT ARRIVES AS AN <img>, NEVER AS innerHTML. The bytes are ours and carry no operator text,
 * but fetched markup injected into the dashboard's own origin is a habit worth not having: an
 * <img> cannot execute anything whatever the response turns out to be. The route hands back JSON
 * for the same reason — nothing serves an SVG document from this origin.
 */
const qrCache = new Map();
// Tracked QR links for the QR element's picker, loaded once per page (null = not asked yet).
let qrLinksCache = null;
const qrShortUrl = (l) => `${location.origin}${l.path}`;
const qrKey = (text, ec, fg, bg) => `${ec}|${fg}|${bg}|${text}`;

async function qrDataUrl(text, ec, fg, bg) {
  if (!text) return null;
  const key = qrKey(text, ec, fg, bg);
  if (qrCache.has(key)) return qrCache.get(key);
  const q = new URLSearchParams({ text, ec, fg, bg });
  let url = null;
  try {
    const { svg } = await api.get(`/slide-decks/qr-preview?${q}`);
    // A data: URL rather than a blob: one — nothing has to remember to revoke it, and the stage
    // repaints on every drag.
    if (svg) url = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
  } catch (err) { url = null; }
  // Cached either way: a payload too long to encode should not be re-asked on every repaint.
  qrCache.set(key, url);
  if (qrCache.size > 60) qrCache.delete(qrCache.keys().next().value);
  return url;
}

function paintQr(host, e, text) {
  const gap = () => {
    host.innerHTML = `<div style="width:100%;height:100%;display:grid;place-items:center;
      background:rgba(255,255,255,.07);border:1px dashed rgba(255,255,255,.22);
      color:rgba(255,255,255,.45);font-size:2.2cqw">QR</div>`;
  };
  gap();
  qrDataUrl(text, e.qr_ec || 'M', e.qr_fg || '#000000', e.qr_bg || '#FFFFFF')
    .then((url) => {
      // The stage may have been rebuilt while the request was in flight; painting into a detached
      // node is harmless but pointless, and painting a STALE code would be worse.
      if (!url || !host.isConnected) return;
      host.innerHTML = '';
      const img = document.createElement('img');
      img.alt = '';
      img.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block';
      img.src = url;
      host.appendChild(img);
    })
    .catch(() => {});
}

/*
 * ⚠️ THE FORMAT VOCABULARY IS DUPLICATED FROM lib/slide-render.js, AND A TEST HOLDS THE TWO
 * TOGETHER (test/slide-live-kinds.test.js). There is no module shared between a server lib and a
 * browser view here, so the choice was a duplicate with a guard or an editor that offers options
 * the server silently drops — which is the worse failure, because the operator sees their choice
 * accepted and the wall ignores it.
 */
// Countdown units by language (day, hour, minute, second) — the UNITS table of LIVE_SCRIPT.
const COUNTDOWN_UNITS = {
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
function countdownUnits(locale) {
  // undefined/null: a countdown from before translated units — English, as it always was.
  if (locale === undefined || locale === null) return COUNTDOWN_UNITS.en;
  const l = String(locale || (typeof navigator !== 'undefined' && navigator.language) || 'en').toLowerCase().split('-')[0];
  return Object.prototype.hasOwnProperty.call(COUNTDOWN_UNITS, l) ? COUNTDOWN_UNITS[l] : COUNTDOWN_UNITS.en;
}

function liveText(e, now) {
  if (e.kind === 'countdown') {
    const t = Number(e.target);
    if (!Number.isFinite(t)) return '';
    const ms = t - now;
    if (ms <= 0) return '';
    const sec = Math.floor(ms / 1000);
    const d = Math.floor(sec / 86400); const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60); const ss = sec % 60;
    const u = countdownUnits(e.locale);
    return d > 0 ? `${d}${u[0]} ${h}${u[1]} ${m}${u[2]}` : h > 0 ? `${h}${u[1]} ${m}${u[2]} ${ss}${u[3]}` : `${m}${u[2]} ${ss}${u[3]}`;
  }
  let o;
  if (e.kind === 'clock') {
    const f = e.clock_format || '24';
    o = { hour: '2-digit', minute: '2-digit', hour12: f.charAt(0) === '1' };
    if (f.includes('s')) o.second = '2-digit';
  } else {
    const g = e.date_format || 'long';
    o = g === 'weekday' ? { weekday: 'long', month: 'long', day: 'numeric' }
      : g === 'numeric' ? { year: 'numeric', month: '2-digit', day: '2-digit' }
      : g === 'short' ? { year: 'numeric', month: 'short', day: 'numeric' }
      : { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
  }
  const loc = e.locale || undefined;
  if (e.kind === 'clock') fixHourCycle(loc, o);
  if (e.tz) {
    try { return new Intl.DateTimeFormat(loc, { ...o, timeZone: e.tz }).format(new Date(now)); } catch (err) { /* fall through */ }
  }
  try { return new Intl.DateTimeFormat(loc, o).format(new Date(now)); } catch (err) { return ''; }
}

/*
 * hour12: true resolves to hourCycle 'h11' (0-11, "00:38 pm") in a locale whose default clock is
 * 24-hour. Same rule as server/lib/hour-cycle.js, which the rendered slide uses; kept equal to it.
 */
function fixHourCycle(loc, o) {
  if (typeof o.hour12 !== 'boolean') return o;
  try {
    const hc = new Intl.DateTimeFormat(loc, o).resolvedOptions().hourCycle;
    if (hc === 'h11' || hc === 'h24') { const want = o.hour12 ? 'h12' : 'h23'; delete o.hour12; o.hourCycle = want; }
  } catch (err) { /* hour12 as given */ }
  return o;
}

function paintLive(host, e) {
  // A countdown whose target has passed shows its expiry message, exactly as the renderer does.
  const v = liveText(e, Date.now());
  host.textContent = (e.kind === 'countdown' && !v)
    ? ((slide() && slide().fields[e.slot]) || '')
    : v;
}

/*
 * ⚠️ ONE TIMER FOR THE WHOLE CANVAS, started once. A timer per element would be started on every
 * repaint — and the stage repaints on every drag — so they would accumulate silently until the
 * editor was spending its frame budget formatting dates.
 */
let liveTimer = null;
/*
 * An element whose "show when" does not hold right now stays on the canvas, so it can still be
 * selected and edited, but faded and outlined: what a screen would hide (Condition tab).
 */
function paintVisibility(node, e) {
  const v = previewVisibility(e, dsRawValue);
  const hidden = !!(v && !v.shown);
  if (node.dataset.visHidden === (hidden ? '1' : '0')) return;
  node.dataset.visHidden = hidden ? '1' : '0';
  // A filter, not opacity: the element's own opacity (Style tab) is on the same node.
  node.style.filter = hidden ? 'opacity(0.25)' : '';
  node.style.outline = hidden ? '1px dashed var(--text-muted)' : '';
  node.title = hidden ? t('slides.when.hidden_now') : '';
}

function ensureLiveTick() {
  if (liveTimer) return;
  liveTimer = setInterval(() => {
    const s = slide(); if (!s) return;
    const stage = document.getElementById('stage');
    if (!stage || !stage.isConnected) return;
    const els = elementsOf(s);
    // A time condition flips on the clock, so the canvas follows it like the live kinds do.
    stage.querySelectorAll('[data-ei]').forEach((node) => { const e = els[+node.dataset.ei]; if (e) paintVisibility(node, e); });
    stage.querySelectorAll('[data-live]').forEach((node, idx) => {
      // Index within the live subset, matched back to the element it was drawn from.
      const live = els.filter((x) => LIVE_KINDS.includes(x.kind));
      if (live[idx]) paintLive(node, live[idx]);
    });
  }, 1000);
}

function renderStage(container) {
  const s = slide(); const stage = container.querySelector('#stage');
  editingText = null;   // the node being edited is about to be replaced
  if (!s) { stage.innerHTML = ''; return; }
  // ⚠️ RENDER AT REST. The entrance animations play ONLY when the operator clicks "Play entrance"
  // (which adds `.playing`). Leaving `.playing` on across a repaint meant every slide switch, and
  // every value edit, re-fired the entrance — so on any slide but the one you opened on, elements
  // were mid-flight (opacity 0, offset) and could not be grabbed until the animation settled. Like
  // PowerPoint's editor: the canvas shows the settled slide and only previews motion on request.
  stopTextFx();
  stage.classList.remove('playing');
  stage.style.aspectRatio = aspectCss();      // the shape this deck is authored for
  /*
   * ⚠️ A TALL SHAPE IS CAPPED BY HEIGHT, NOT LEFT TO THE COLUMN'S WIDTH. The stage is as wide as
   * its column, so a 1:16 tower would be fourteen thousand pixels tall and the editor unusable (1:4
   * already ran off the screen). Narrower instead, so the whole slide stays in view.
   */
  const [aw, ah] = aspectParts();
  stage.style.width = `min(100%, calc(72vh * ${aw} / ${ah}))`;
  stage.style.marginLeft = 'auto';
  stage.style.marginRight = 'auto';
  const custom = isCustomAspect() || !!state.customAspect;
  const sel = container.querySelector('#aspectSel');
  const selValue = custom ? 'custom' : deckAspect();
  if (sel && sel.value !== selValue) sel.value = selValue;
  const customWrap = container.querySelector('#aspectCustomWrap');
  if (customWrap) {
    customWrap.style.display = custom ? 'inline-flex' : 'none';
    const wEl = container.querySelector('#aspectW'); const hEl = container.querySelector('#aspectH');
    const [mw, mh] = deckAspect().split(':').map(Number);
    if (wEl && document.activeElement !== wEl) wEl.value = String(mw);
    if (hEl && document.activeElement !== hEl) hEl.value = String(mh);
  }
  const grid = ledGrid();
  const gridOn = container.querySelector('#ledGridOn');
  if (gridOn) gridOn.checked = !!grid;
  const gridWrap = container.querySelector('#ledGridWrap');
  if (gridWrap) {
    gridWrap.style.display = grid ? 'inline-flex' : 'none';
    const cEl = container.querySelector('#ledCols'); const rEl = container.querySelector('#ledRows');
    if (grid && cEl && document.activeElement !== cEl) cEl.value = String(grid.cols);
    if (grid && rEl && document.activeElement !== rEl) rEl.value = String(grid.rows);
    refreshLedMatch(container);
    if (grid && !state.ledScreens) loadLedScreens().then(() => refreshLedMatch(container));
  }

  const musicSel = container.querySelector('#deckMusic');
  if (musicSel) {
    const cur = (state.deck && state.deck.doc && state.deck.doc.music) || '';
    // Rebuilt rather than patched: the content library is fetched after this markup exists, so the
    // options are empty on the first paint and complete on the next.
    const next = mediaOptions(audioContent(), cur);
    if (musicSel.innerHTML !== next) musicSel.innerHTML = next;
    musicSel.value = cur;
    const volWrap = container.querySelector('#deckMusicVolWrap');
    const vol = container.querySelector('#deckMusicVol');
    if (volWrap) volWrap.style.display = cur ? 'flex' : 'none';
    if (vol) vol.value = state.deck.doc.music_volume == null ? 0.4 : state.deck.doc.music_volume;
    const syncWrap = container.querySelector('#deckMusicSyncWrap');
    const sync = container.querySelector('#deckMusicSync');
    if (syncWrap) syncWrap.style.display = cur ? 'flex' : 'none';
    if (sync) sync.checked = state.deck.doc.music_sync === true;
  }
  stage.style.background = slideBackdrop(s);
  stage.innerHTML = '';
  /*
   * ⚠️ Built the same way the renderer builds it — photo, then scrim, then elements, all inside the
   * stage. Previewing a background any other way (on the stage's own background-image, say) would
   * look right here and composite differently on a screen.
   */
  const bgUrl = backgroundImageUrl(s);
  const bgVidUrl = contentUrl(s.template.background_video_content_id);
  if (bgUrl || bgVidUrl) {
    let bg;
    if (bgVidUrl) {
      /*
       * ⚠️ Built the same way the renderer builds it, muted and looping, so what the editor shows
       * is what a panel shows. A preview that played sound here and not there — or that showed a
       * still where the wall shows motion — would make the canvas a liar about the one thing this
       * setting changes.
       */
      bg = document.createElement('video');
      bg.autoplay = true; bg.muted = true; bg.loop = true; bg.playsInline = true;
      if (bgUrl) bg.poster = bgUrl;
      bg.src = bgVidUrl;
      bg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block';
    } else {
      bg = document.createElement('div');
      bg.style.cssText = `position:absolute;inset:0;background-size:cover;background-position:center;background-image:url(${esc(bgUrl)})`;
    }
    if (s.template.background_drift) bg.dataset.drift = s.template.background_drift;
    stage.appendChild(bg);
    const d = s.template.background_dim == null ? 0 : s.template.background_dim;
    if (d > 0) {
      const scrim = document.createElement('div');
      scrim.style.cssText = `position:absolute;inset:0;background:rgba(0,0,0,${d})`;
      stage.appendChild(scrim);
    }
  }
  elementsOf(s).forEach((e, i) => {
    const d = document.createElement('div');
    d.style.cssText = `position:absolute;cursor:grab;${styleFor(e)}`;
    // Which element this node draws. The stage also holds the background photo and its scrim, so a
    // node's position among the stage's children is NOT its element index — see the canvas section below.
    d.dataset.ei = String(i);
    if (e.motion && e.motion.animation !== 'none') {
      d.dataset.anim = e.motion.animation;
      d.style.setProperty('--st-x', String(Number(boxOf(e).x) || 0));   // where a move right across starts from
      d.style.setProperty('--dur', `${e.motion.duration}s`);
      d.style.setProperty('--delay', `${e.motion.delay}s`);
      d.style.setProperty('--ease', EASING_CSS[e.motion.easing] || 'ease-out');
    }
    if (hasExit(e)) {
      d.dataset.exit = e.exit.animation;
      d.style.setProperty('--xdur', `${e.exit.duration}s`);
      d.style.setProperty('--xease', EASING_CSS[e.exit.easing] || 'ease-in');
    }
    if (e.kind === 'image') {
      const url = elementImageUrl(e);
      d.style.overflow = 'hidden';
      d.innerHTML = url
        ? `<img src="${esc(url)}" alt="" style="width:100%;height:100%;object-fit:${
            e.fit === 'contain' ? 'contain' : 'cover'};display:block">`
        : `<div style="width:100%;height:100%;display:grid;place-items:center;background:rgba(255,255,255,.07);
             border:1px dashed rgba(255,255,255,.22);color:rgba(255,255,255,.45);font-size:2.2cqw">${esc(t('slides.editor.ph_photo'))}</div>`;
      if (url && pendingAutoFit.has(e)) watchPendingAutoFit(container, e, d.querySelector('img'));
    } else if (e.kind === 'video') {
      // Muted and looping, as the renderer emits it (lib/slide-render.js), so the editor shows what
      // a panel shows. Past the per-slide video cap a panel shows the placeholder instead.
      const url = contentUrl(e.content_id);
      d.style.overflow = 'hidden';
      d.innerHTML = url
        ? `<video src="${esc(url)}" autoplay muted loop playsinline style="width:100%;height:100%;object-fit:${
            e.fit === 'contain' ? 'contain' : 'cover'};display:block;pointer-events:none"></video>`
        : `<div style="width:100%;height:100%;display:grid;place-items:center;background:rgba(255,255,255,.07);
             border:1px dashed rgba(255,255,255,.22);color:rgba(255,255,255,.45);font-size:2.2cqw">${esc(t('slides.editor.ph_video'))}</div>`;
      if (url && pendingAutoFit.has(e)) watchPendingAutoFit(container, e, d.querySelector('video'));
    } else if (e.kind === 'lettering') {
      const url = contentUrl(e.content_id);
      d.style.overflow = 'hidden';
      if (url) {
        d.innerHTML = `<img src="${esc(url)}" alt="${esc(s.fields[e.slot] || '')}"
          style="width:100%;height:100%;object-fit:contain;display:block">`;
      } else {
        /*
         * No artwork yet: show the words, so the element is placeable before it is generated.
         * #1072: AS THE SCREEN SHOWS THEM. lib/slide-render.js sets the words in type (centred, the
         * element's own colour, size, weight and font) when there is no artwork, so the canvas does
         * the same instead of a muted placeholder the wall never shows. The dashed outline is an
         * editing cue only. Built with DOM calls: the words are user data.
         */
        const st = e.style || {};
        const ph = document.createElement('div');
        ph.style.cssText = 'width:100%;height:100%;box-sizing:border-box;display:flex;align-items:center;'
          + 'justify-content:center;text-align:center;line-height:1.08;white-space:pre-wrap;word-break:break-word;'
          + 'outline:1px dashed rgba(255,255,255,.22);outline-offset:-1px';
        ph.style.fontFamily = fontStack(st.font);
        ph.style.fontSize = `${Number(st.size_cqw) || 3}cqw`;
        if (st.weight) ph.style.fontWeight = String(st.weight);
        const words = s.fields[e.slot] || '';
        // No words either: the renderer shows its empty placeholder, so the label is only a hint here.
        if (!words) { ph.style.opacity = '0.45'; ph.textContent = kindLabel('lettering'); } else ph.textContent = words;
        d.replaceChildren(ph);
      }
    } else if (e.kind === 'trend') {
      paintTrend(d, e, s.fields[e.slot] || '');
    } else if (e.kind === 'qr') {
      d.style.overflow = 'hidden';
      paintQr(d, e, s.fields[e.slot] || '');
    } else if (LIVE_KINDS.includes(e.kind)) {
      // Painted now and again on the shared tick below, so the canvas shows the same thing the
      // wall will — a clock frozen at whatever second the panel was last repainted reads as broken.
      d.dataset.live = e.kind;
      paintLive(d, e);
    } else if (TEXT_KINDS.includes(e.kind)) {
      paintBoundText(d, s.fields[e.slot] || '');
    }
    if (e.drift) { const pic = d.querySelector('img, video'); if (pic) pic.dataset.drift = e.drift; }
    paintVisibility(d, e);
    stage.appendChild(d);
  });
  paintWallScreens(stage);
  paintLedGrid(stage);
  // A generation in progress keeps building on top (only on its own slide): the repaint above emptied the stage.
  if (liveLayer) liveLayer.attach();
  // Selection chrome goes on last, above every element; the nodes themselves stay listener-free.
  paintOutlines(container);
  paintOverlay(container);
  ensureKeyframes();
  ensureEditorStyles();
  ensureLiveTick();
  const settle = settleOf(s);
  container.querySelector('#settleLabel').textContent =
    settle > s.dwell_sec
      ? t('slides.editor.settle_late', { settle: settle.toFixed(2), dwell: s.dwell_sec })
      : t('slides.editor.settle_ok', { settle: settle.toFixed(2), dwell: s.dwell_sec });
  container.querySelector('#settleLabel').style.color =
    settle > s.dwell_sec ? 'var(--danger)' : 'var(--text-muted)';
}

/* ============================================================ canvas: select, move, resize */

/*
 * PowerPoint-style editing on the stage: click selects and shows handles, Shift/Ctrl-click adds
 * and removes, a drag on empty canvas draws a marquee, handles resize, arrows nudge, and the
 * clipboard, layer order, align/distribute and undo all act on the selection.
 *
 * ⚠️ ONE SET OF LISTENERS ON THE STAGE, bound once per editor by renderEditor — never one per
 * element per repaint. The stage repaints on every edit, and listeners bound to its nodes are the
 * shape of the bug where an old handler moved a different element than the one selected.
 *
 * ⚠️ AN ELEMENT'S NODE IS FOUND BY ITS `data-ei`, NEVER BY ITS POSITION AMONG THE STAGE'S
 * CHILDREN. The stage also holds the background photo, its scrim and the selection overlay, so the
 * n-th child is not the n-th element — which is exactly how a drag once moved the wrong thing.
 *
 * Rotation is deliberately absent: the renderer's entrance animations are `transform` keyframes on
 * the element itself, so a rotated element would snap upright as it animated in, and the
 * independent `rotate` property is missing from the Android WebView builds still common on
 * signage panels. Doing it properly means a wrapper element in every renderer.
 */

const GRAB_PX = 3;            // pointer travel below this is a click, not a drag
const SNAP_PX = 6;            // how close an edge has to come before it snaps
const HANDLE_DIRS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
/*
 * Elements waiting for an <img> or <video> to load because the library row has no stored
 * width/height (for example an SVG or a data-source image).
 */
const pendingAutoFit = new WeakMap();

function mediaDims(id) {
  const c = id && (state.contentIndex || []).find((x) => x.id === id);
  return c && c.width > 0 && c.height > 0 ? { width: c.width, height: c.height } : null;
}

function snapBoxToDims(e, width, height) {
  const cur = boxOf(e);
  if (!cur || cur.h == null) return false;
  const [aw, ah] = aspectParts();
  const fitted = fitBoxToAspect(cur, width, height, aw, ah);
  const b = editBox(e);
  b.x = clampPos(fitted.x);
  b.y = clampPos(fitted.y);
  b.w = round2(Math.max(1, Math.min(200, fitted.w)));
  b.h = round2(Math.max(0.5, Math.min(200, fitted.h)));
  return true;
}

function shouldAutoFit(e, prevId) {
  const cur = boxOf(e);
  if (!cur || cur.h == null) return false;
  if (!prevId && cur.w === 50 && cur.h === 30) return true;
  const prev = mediaDims(prevId);
  const [aw, ah] = aspectParts();
  return !!(prev && boxMatchesAspect(cur, prev.width, prev.height, aw, ah));
}

function queueAutoFit(e) {
  const cur = boxOf(e);
  if (!cur || cur.h == null) return;
  pendingAutoFit.set(e, { id: e.content_id || null, ds: e.content_ds || null, shape: activeShape(), size: `${cur.w}x${cur.h}` });
}

function watchPendingAutoFit(container, e, mediaEl) {
  const pending = pendingAutoFit.get(e);
  if (!pending || !mediaEl) return;
  const isVid = mediaEl.tagName === 'VIDEO';
  const apply = () => {
    const cur = pendingAutoFit.get(e);
    const bx = boxOf(e);
    if (!cur || !bx || cur.id !== (e.content_id || null) || cur.ds !== (e.content_ds || null)
      || cur.shape !== activeShape() || cur.size !== `${bx.w}x${bx.h}`) return;
    const nw = isVid ? mediaEl.videoWidth : mediaEl.naturalWidth;
    const nh = isVid ? mediaEl.videoHeight : mediaEl.naturalHeight;
    if (!(nw > 0 && nh > 0)) return;
    pendingAutoFit.delete(e);
    if (!elementsOf(slide()).includes(e)) return;
    snapBoxToDims(e, nw, nh);
    undoHistory.rebase(snapshot());
    renderStage(container); renderStrip(container); renderStatus(container); syncBoxInputs(container);
  };
  const ready = isVid ? (mediaEl.videoWidth > 0 && mediaEl.videoHeight > 0) : (mediaEl.complete && mediaEl.naturalWidth > 0);
  if (ready) queueMicrotask(apply);
  else mediaEl.addEventListener(isVid ? 'loadedmetadata' : 'load', apply, { once: true });
}

function matchSelectedAspect(container, e) {
  let dims = !e.content_ds ? mediaDims(e.content_id) : null;
  if (!dims) {
    const node = stageNode(container, state.ei);
    const media = node && node.querySelector('img, video');
    const nw = media && (media.tagName === 'VIDEO' ? media.videoWidth : media.naturalWidth);
    const nh = media && (media.tagName === 'VIDEO' ? media.videoHeight : media.naturalHeight);
    if (nw > 0 && nh > 0) dims = { width: nw, height: nh };
  }
  if (dims && snapBoxToDims(e, dims.width, dims.height)) {
    pendingAutoFit.delete(e);
    touch(container);
  }
}

/* Pictures keep their shape by default, as in PowerPoint; Shift frees them (and locks the rest). */
const KEEP_ASPECT_KINDS = ['image', 'video', 'lettering'];
/* Kinds whose words are typed straight onto the canvas with a double-click. */
const INLINE_TEXT_KINDS = ['head', 'body', 'stat'];

let gesture = null;           // the drag, resize or marquee in progress
let editingText = null;       // { i, node, before } while a text element is edited in place
let clip = null;              // the editor's clipboard: copies of elements with their words
let pasteCount = 0;           // each paste lands a little further down-right than the last
let editorContainer = null;   // the mounted editor, for the document-level keyboard handler

const round2 = (v) => Math.round(v * 100) / 100;
const clampPos = (v) => round2(Math.max(-20, Math.min(110, v)));

/* The selected element indices, ascending. Empty when nothing is selected. */
function selection() {
  const n = elementsOf(slide()).length;
  if (!(state.ei >= 0 && state.ei < n)) return [];
  const sel = (state.sel || []).filter((i) => i >= 0 && i < n);
  return sel.includes(state.ei) ? sel : [state.ei];
}

function select(indices, primary) {
  const uniq = [...new Set(indices)].filter((i) => i >= 0).sort((a, b) => a - b);
  state.sel = uniq;
  state.ei = uniq.length ? (uniq.includes(primary) ? primary : uniq[uniq.length - 1]) : -1;
}

function stageNode(container, i) {
  return container.querySelector(`#stage > [data-ei="${i}"]`);
}

/*
 * Every element's box as drawn, in stage percent. x, y and w are the document's own; an
 * auto-height text box has no stored height, so that one is measured from what the canvas drew.
 */
function drawnRects(container) {
  const stage = container.querySelector('#stage');
  const r = stage ? stage.getBoundingClientRect() : { width: 0, height: 0 };
  return elementsOf(slide()).map((e, i) => {
    const bx = boxOf(e);
    let h = bx.h;
    if (h == null) {
      const n = stageNode(container, i);
      h = n && r.height ? (n.getBoundingClientRect().height / r.height) * 100 : 5;
    }
    return { x: Number(bx.x) || 0, y: Number(bx.y) || 0, w: Number(bx.w) || 0, h };
  });
}

/*
 * Snap in PIXELS, through the same helper the wall and layout editors use: a 6px threshold means
 * the same thing on both axes, where a percentage threshold would be twice as sticky across the
 * width of a 16:9 stage as down it. The slide's edges and centre lines are targets too.
 */
function snapRect(stageRect, rect, targets, mode, dir) {
  const sx = stageRect.width / 100; const sy = stageRect.height / 100;
  if (!sx || !sy) return { ...rect, guides: [] };
  const px = (q) => ({ x: q.x * sx, y: q.y * sy, w: q.w * sx, h: q.h * sy });
  const opts = { threshold: SNAP_PX, bounds: { x: 0, y: 0, w: stageRect.width, h: stageRect.height } };
  const out = mode === 'move'
    ? snapMove(px(rect), targets.map(px), opts)
    : snapResize(px(rect), dir, targets.map(px), { ...opts, minW: 1, minH: 1 });
  return {
    x: out.x / sx, y: out.y / sy, w: out.w / sx, h: out.h / sy,
    guides: out.guides.map((g) => ({ axis: g.axis, at: g.at / (g.axis === 'x' ? sx : sy) })),
  };
}

/* Outlines on the selected nodes: solid on the primary, dashed on the rest of a multi-selection. */
function paintOutlines(container) {
  const sel = selection();
  container.querySelectorAll('#stage > [data-ei]').forEach((n) => {
    const i = Number(n.dataset.ei);
    n.style.outline = !sel.includes(i) ? ''
      : i === state.ei ? '1.5px solid var(--primary)' : '1.5px dashed var(--primary)';
  });
}

/*
 * The layer over the elements: resize handles on a single selection, a dashed box around a
 * multi-selection, smart-guide lines while snapping, and the marquee. Pointer events pass through
 * it everywhere except the handles.
 */
function paintOverlay(container, guides = [], marquee = null) {
  const stage = container.querySelector('#stage');
  if (!stage) return;
  let ov = stage.querySelector(':scope > .sl-overlay');
  if (!ov) {
    ov = document.createElement('div');
    ov.className = 'sl-overlay';
    stage.appendChild(ov);
  }
  const sel = selection();
  let html = '';
  if (sel.length && !editingText) {
    const rects = drawnRects(container);
    if (sel.length === 1) {
      const e = elementsOf(slide())[sel[0]];
      const r = rects[sel[0]];
      // An auto-height text box only has a width to change: its height is whatever its words need.
      const dirs = boxOf(e).h == null ? ['w', 'e'] : HANDLE_DIRS;
      html += dirs.map((d) => {
        const x = d.includes('w') ? r.x : d.includes('e') ? r.x + r.w : r.x + r.w / 2;
        const y = d.includes('n') ? r.y : d.includes('s') ? r.y + r.h : r.y + r.h / 2;
        return `<div class="sl-handle" data-handle="${d}" style="left:${x}%;top:${y}%;cursor:${d}-resize"
                     aria-label="${esc(t('slides.edit.resize'))}"></div>`;
      }).join('');
    } else {
      const b = boundsOf(sel.map((i) => rects[i]));
      html += `<div class="sl-groupbox" style="left:${b.x}%;top:${b.y}%;width:${b.w}%;height:${b.h}%"></div>`;
    }
  }
  for (const g of guides) {
    html += g.axis === 'x'
      ? `<div class="sl-guide" style="left:${g.at}%;top:0;bottom:0;width:0;border-left:1px solid #ff2d87"></div>`
      : `<div class="sl-guide" style="top:${g.at}%;left:0;right:0;height:0;border-top:1px solid #ff2d87"></div>`;
  }
  if (marquee) {
    html += `<div class="sl-marquee" style="left:${marquee.x}%;top:${marquee.y}%;width:${marquee.w}%;height:${marquee.h}%"></div>`;
  }
  ov.innerHTML = html;
}

/* A selection change: the canvas chrome and the panels that follow the selection. Nodes are kept. */
function paintSelection(container) {
  paintOutlines(container);
  paintOverlay(container);
  renderLayers(container);
  renderProps(container);
  updateArrangeBar(container);
}

/* The Style tab's position and size numbers follow a drag as it happens, not only after it. */
function syncBoxInputs(container) {
  const e = elementsOf(slide())[state.ei];
  if (!e) return;
  for (const [id, key, dec] of [['pX', 'x', 0], ['pY', 'y', 0], ['pW', 'w', 0], ['pH', 'h', 1]]) {
    const v = boxOf(e)[key];
    if (v == null) continue;
    const r = container.querySelector(`#${id}`); const n = container.querySelector(`#${id}n`);
    if (r) r.value = v;
    if (n) n.value = Number(v).toFixed(dec);
  }
}

/*
 * Follow one pointer until it lifts, with the stage capturing it so a drag that leaves the canvas
 * keeps going. The listeners are removed on the way out — every time, including on cancel.
 */
function trackPointer(ev, container, onMove, onEnd) {
  const stage = container.querySelector('#stage');
  /*
   * Captured on the first MOVE, not on the press: a capture retargets the click that follows to
   * the stage, and a double-click on a text box then arrives without its element — so a plain
   * click stays uncaptured and a drag that leaves the canvas still keeps going.
   */
  let captured = false;
  const move = (m) => {
    if (m.pointerId !== ev.pointerId) return;
    if (!captured) {
      captured = true;
      try { stage.setPointerCapture(ev.pointerId); } catch { /* a synthetic pointer: still works uncaptured */ }
    }
    onMove(m);
  };
  const end = (m) => {
    if (m.pointerId !== ev.pointerId) return;
    stage.removeEventListener('pointermove', move);
    stage.removeEventListener('pointerup', end);
    stage.removeEventListener('pointercancel', end);
    try { stage.releasePointerCapture(ev.pointerId); } catch { /* already released */ }
    gesture = null;
    onEnd(m);
  };
  gesture = { pointerId: ev.pointerId };
  stage.addEventListener('pointermove', move);
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
}

function onStagePointerDown(ev, container) {
  closeContextMenu();
  if (ev.button !== 0 || gesture) return;
  // Working on the canvas takes the keyboard with it: a number box left focused in the inspector
  // would otherwise swallow the arrow keys meant to nudge the element just clicked.
  const ae = document.activeElement;
  if (ae && ae !== document.body && !ae.closest('#stage') && typeof ae.blur === 'function') ae.blur();
  if (editingText) {
    // A click inside the box being edited places the caret; anywhere else finishes the edit.
    if (editingText.node.contains(ev.target)) return;
    ev.preventDefault();
    finishInlineEdit(container, true);
    return;
  }
  const handle = ev.target.closest('[data-handle]');
  if (handle) { ev.preventDefault(); startResize(ev, handle.dataset.handle, container); return; }

  const node = ev.target.closest('#stage > [data-ei]');
  if (node) {
    ev.preventDefault();
    const i = Number(node.dataset.ei);
    const sel = selection();
    // A click picks the element's whole group; Alt+click picks just that one element inside it.
    const members = ev.altKey ? [i] : expandToGroups(elementsOf(slide()), [i]);
    if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
      select(sel.includes(i) ? sel.filter((k) => !members.includes(k)) : sel.concat(members), i);
      paintSelection(container);
      return;
    }
    // Pressing on a member of a multi-selection drags the whole group, as in PowerPoint.
    if (!sel.includes(i)) select(members, i); else state.ei = i;
    paintSelection(container);
    startMove(ev, container);
    return;
  }

  // Empty canvas. A finger there scrolls the page on a tablet, so touch only deselects.
  if (ev.pointerType === 'touch') { select([], -1); paintSelection(container); return; }
  ev.preventDefault();
  startMarquee(ev, container, ev.shiftKey || ev.ctrlKey || ev.metaKey);
}

function startMove(ev, container) {
  const els = elementsOf(slide());
  const sel = selection();
  const r = container.querySelector('#stage').getBoundingClientRect();
  const rects = drawnRects(container);
  const starts = sel.map((i) => ({ i, e: els[i], x: Number(boxOf(els[i]).x) || 0, y: Number(boxOf(els[i]).y) || 0 }));
  const group = boundsOf(sel.map((i) => rects[i]));
  const others = rects.filter((_, k) => !sel.includes(k));
  let moved = false;
  trackPointer(ev, container, (m) => {
    if (!moved && Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < GRAB_PX) return;
    moved = true;
    let dx = ((m.clientX - ev.clientX) / r.width) * 100;
    let dy = ((m.clientY - ev.clientY) / r.height) * 100;
    let guides = [];
    if (state.snap && !m.altKey) {
      const sn = snapRect(r, { ...group, x: group.x + dx, y: group.y + dy }, others, 'move');
      dx = sn.x - group.x; dy = sn.y - group.y; guides = sn.guides;
    }
    for (const st of starts) {
      const b = editBox(st.e);
      b.x = clampPos(st.x + dx);
      b.y = clampPos(st.y + dy);
      const n = stageNode(container, st.i);
      if (n) { n.style.left = `${b.x}%`; n.style.top = `${b.y}%`; }
    }
    paintOverlay(container, guides);
    syncBoxInputs(container);
  }, () => {
    paintOverlay(container);
    if (moved) touch(container);
  });
}

function startResize(ev, dir, container) {
  const i = state.ei;
  const e = elementsOf(slide())[i];
  if (!e) return;
  const r = container.querySelector('#stage').getBoundingClientRect();
  const rects = drawnRects(container);
  const start = rects[i];
  const autoH = boxOf(e).h == null;
  const others = rects.filter((_, k) => k !== i);
  const minH = e.kind === 'rule' ? 0.1 : 0.5;
  let changed = false;
  trackPointer(ev, container, (m) => {
    if (!changed && Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < 1) return;
    changed = true;
    const dx = ((m.clientX - ev.clientX) / r.width) * 100;
    const dy = autoH ? 0 : ((m.clientY - ev.clientY) / r.height) * 100;
    const keep = !autoH && (KEEP_ASPECT_KINDS.includes(e.kind) !== m.shiftKey);
    let nb = resizeRect(start, dir, dx, dy, { keepAspect: keep, fromCenter: m.altKey, minW: 1, minH });
    let guides = [];
    // Alt is "from the centre" here, so it also means "no snapping"; a locked ratio is not snapped
    // either, because snapping one edge would break the ratio the operator asked to keep.
    if (state.snap && !m.altKey && !keep) {
      const sn = snapRect(r, nb, others, 'resize', dir);
      guides = sn.guides; nb = sn;
    }
    const b = editBox(e);
    b.x = clampPos(nb.x);
    b.w = round2(Math.max(1, Math.min(200, nb.w)));
    if (!autoH) {
      b.y = clampPos(nb.y);
      b.h = round2(Math.max(minH, Math.min(200, nb.h)));
    }
    const n = stageNode(container, i);
    if (n) {
      n.style.left = `${b.x}%`; n.style.width = `${b.w}%`;
      if (!autoH) { n.style.top = `${b.y}%`; n.style.height = `${b.h}%`; }
    }
    paintOverlay(container, guides);
    syncBoxInputs(container);
  }, () => {
    paintOverlay(container);
    if (changed) touch(container);
  });
}

function startMarquee(ev, container, additive) {
  const r = container.querySelector('#stage').getBoundingClientRect();
  const at = (p) => ({ x: ((p.clientX - r.left) / r.width) * 100, y: ((p.clientY - r.top) / r.height) * 100 });
  const p0 = at(ev);
  const base = additive ? selection() : [];
  const rects = drawnRects(container);
  let moved = false;
  trackPointer(ev, container, (m) => {
    if (!moved && Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < GRAB_PX) return;
    moved = true;
    const p1 = at(m);
    const box = { x: Math.min(p0.x, p1.x), y: Math.min(p0.y, p1.y), w: Math.abs(p1.x - p0.x), h: Math.abs(p1.y - p0.y) };
    // As in PowerPoint, an element is picked up only when the marquee encloses all of it.
    const enclosed = rects.map((q, k) => (q.x >= box.x && q.y >= box.y && q.x + q.w <= box.x + box.w
      && q.y + q.h <= box.y + box.h ? k : -1)).filter((k) => k >= 0);
    // A grouped element comes along only when its whole group is enclosed.
    const els = elementsOf(slide());
    const inside = enclosed.filter((k) => expandToGroups(els, [k]).every((m) => enclosed.includes(m)));
    select(base.concat(inside), state.ei);
    paintOutlines(container);
    paintOverlay(container, [], box);
  }, () => {
    if (!moved && !additive) select([], -1);
    paintSelection(container);
  });
}

/* ------------------------------------------------------------ in-place text */

function onStageDblClick(ev, container) {
  // The topmost element under the pointer, even if the click was retargeted to the stage itself.
  const hit = ev.target === ev.currentTarget ? document.elementFromPoint(ev.clientX, ev.clientY) : ev.target;
  const node = hit && hit.closest('#stage > [data-ei]');
  if (!node || editingText) return;
  const i = Number(node.dataset.ei);
  const s = slide();
  const e = elementsOf(s)[i];
  if (!e || !INLINE_TEXT_KINDS.includes(e.kind)) return;
  select([i], i);
  paintSelection(container);
  // The stored words, not the canvas's rendering of them: a `{{…}}` token has to stay editable.
  editingText = { i, node, before: s.fields[e.slot] || '' };
  node.textContent = editingText.before;
  node.contentEditable = 'plaintext-only';
  if (node.contentEditable !== 'plaintext-only') node.contentEditable = 'true';
  node.style.cursor = 'text';
  node.style.outline = '1.5px dashed var(--primary)';
  node.dataset.editing = '1';
  paintOverlay(container);
  node.focus();
  const range = document.createRange();
  range.selectNodeContents(node);
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(range);
  node.addEventListener('keydown', (k) => {
    k.stopPropagation();
    if (k.key === 'Escape') { k.preventDefault(); finishInlineEdit(container, false); }
    else if (k.key === 'Enter' && !k.shiftKey) { k.preventDefault(); finishInlineEdit(container, true); }
  });
  node.addEventListener('blur', () => finishInlineEdit(container, true), { once: true });
}

function finishInlineEdit(container, keep) {
  const ed = editingText;
  if (!ed) return;
  editingText = null;
  const s = slide();
  const e = elementsOf(s)[ed.i];
  const v = ed.node.innerText.replace(/\n$/, '');
  if (keep && e && v !== ed.before) {
    s.fields[e.slot] = v;
    touch(container);
    return;
  }
  renderStage(container);
  paintSelection(container);
}

/* ------------------------------------------------------------ actions */

function deleteSelection(container) {
  const s = slide();
  const arr = elementsOf(s);
  const sel = selection();
  if (!sel.length) return;
  for (const i of [...sel].sort((a, b) => b - a)) {
    const [gone] = arr.splice(i, 1);
    if (gone && !arr.some((x) => x.slot === gone.slot)) delete s.fields[gone.slot];
  }
  pruneGroups(arr);
  select([], -1);
  touch(container);
}

/* Layer order. Selection follows the elements themselves, not the indices they used to have. */
function applyOrder(container, op) {
  const arr = elementsOf(slide());
  const sel = selection();
  if (!sel.length) return;
  const order = reorder(arr.length, sel, op);
  if (order.every((v, k) => v === k)) return;
  const primary = arr[state.ei];
  const chosen = sel.map((i) => arr[i]);
  arr.splice(0, arr.length, ...order.map((k) => arr[k]));
  select(chosen.map((e) => arr.indexOf(e)), arr.indexOf(primary));
  touch(container);
}

function applyAlign(container, how) {
  const els = elementsOf(slide());
  const sel = selection();
  if (!sel.length || ((how === 'dist-h' || how === 'dist-v') && sel.length < 3)) return;
  const rects = drawnRects(container);
  const mine = sel.map((i) => rects[i]);
  const out = how === 'dist-h' ? distributeRects(mine, 'x')
    : how === 'dist-v' ? distributeRects(mine, 'y')
      : alignRects(mine, how);
  sel.forEach((i, k) => { const b = editBox(els[i]); b.x = clampPos(out[k].x); b.y = clampPos(out[k].y); });
  touch(container);
}

function nudge(container, dx, dy) {
  const els = elementsOf(slide());
  const sel = selection();
  if (!sel.length) return;
  for (const i of sel) {
    const b = editBox(els[i]);
    b.x = clampPos((Number(b.x) || 0) + dx);
    b.y = clampPos((Number(b.y) || 0) + dy);
  }
  // Holding an arrow key down is one move, so it is one undo step.
  touch(container, 'nudge');
}

function copySelection(cut) {
  const sel = selection();
  if (!sel.length) return false;
  clip = copyElements(slide(), sel);
  // A cut pastes back where it was; a copy lands offset, so the copy is visibly a second thing.
  pasteCount = cut ? -1 : 0;
  return true;
}

function pasteItems(container, items, offset) {
  if (!items || !items.length) return;
  const s = slide();
  if (!s) return;
  const before = elementsOf(s).length;
  const room = maxElements() - before;
  if (room < items.length) {
    showToast(t('slides.edit.too_many', { max: maxElements() }), 'error');
    if (room <= 0) return;
  }
  const idx = pasteElements(s, items, offset, maxElements());
  warnIfLarge(before, elementsOf(s).length);
  select(idx, idx[idx.length - 1]);
  touch(container);
}

function undoRedo(container, redo) {
  const cur = snapshot();
  const snap = redo ? undoHistory.redo(cur) : undoHistory.undo(cur);
  if (snap == null) return;
  const doc = JSON.parse(snap);
  // Publishing gives slides their widget ids; undoing to before a publish must not forget them, or
  // the next publish would build a second set of widgets and orphan the first.
  const ids = new Map(state.deck.doc.slides.map((sl) => [sl.id, sl.widget_id]));
  for (const sl of doc.slides) if (ids.get(sl.id)) sl.widget_id = ids.get(sl.id);
  state.deck.doc = doc;
  undoHistory.rebase(snapshot());
  state.si = Math.max(0, Math.min(state.si, doc.slides.length - 1));
  const n = elementsOf(slide()).length;
  select(selection().filter((i) => i < n), state.ei < n ? state.ei : -1);
  state.dirty = true;
  paintAll(container);
  updateArrangeBar(container);
}

function runAction(container, act) {
  switch (act) {
    case 'undo': undoRedo(container, false); break;
    case 'redo': undoRedo(container, true); break;
    case 'cut': if (copySelection(true)) deleteSelection(container); break;
    case 'copy': copySelection(false); break;
    case 'paste': pasteCount++; pasteItems(container, clip, 2 * pasteCount); break;
    case 'duplicate': {
      const sel = selection();
      if (sel.length) pasteItems(container, copyElements(slide(), sel), 2);
      break;
    }
    case 'delete': deleteSelection(container); break;
    case 'select-all': {
      const n = elementsOf(slide()).length;
      select(Array.from({ length: n }, (_, i) => i), state.ei >= 0 ? state.ei : n - 1);
      paintSelection(container);
      break;
    }
    case 'front': case 'forward': case 'backward': case 'back': applyOrder(container, act); break;
    case 'left': case 'center': case 'right': case 'top': case 'middle': case 'bottom':
    case 'dist-h': case 'dist-v':
      applyAlign(container, act); break;
    case 'snap': state.snap = !state.snap; updateArrangeBar(container); break;
    case 'group': {
      const members = groupElements(elementsOf(slide()), selection());
      if (members.length) { select(members, state.ei); touch(container); }
      break;
    }
    case 'ungroup': {
      const freed = ungroupElements(elementsOf(slide()), selection());
      if (freed.length) { select(freed, state.ei); touch(container); }
      break;
    }
    default: break;
  }
}

/* ------------------------------------------------------------ toolbar and context menu */

const ICON = (d) => `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" aria-hidden="true">${d}</svg>`;
const ARRANGE_ICONS = {
  undo: ICON('<path d="M5 3 2 6l3 3"/><path d="M2 6h8a4 4 0 0 1 0 8H7"/>'),
  redo: ICON('<path d="m11 3 3 3-3 3"/><path d="M14 6H6a4 4 0 0 0 0 8h3"/>'),
  front: ICON('<rect x="5" y="5" width="9" height="9" fill="currentColor" stroke="none"/><rect x="2" y="2" width="9" height="9"/>'),
  forward: ICON('<rect x="2" y="2" width="8" height="8"/><path d="M12 14V7m-2.5 2.5L12 7l2.5 2.5"/>'),
  backward: ICON('<rect x="2" y="2" width="8" height="8"/><path d="M12 7v7m-2.5-2.5L12 14l2.5-2.5"/>'),
  back: ICON('<rect x="2" y="2" width="9" height="9" fill="currentColor" stroke="none"/><rect x="5" y="5" width="9" height="9" fill="var(--bg-card,#fff)"/>'),
  left: ICON('<path d="M2 1v14"/><rect x="4" y="3" width="9" height="3"/><rect x="4" y="10" width="5" height="3"/>'),
  center: ICON('<path d="M8 1v14"/><rect x="3" y="3" width="10" height="3"/><rect x="5" y="10" width="6" height="3"/>'),
  right: ICON('<path d="M14 1v14"/><rect x="3" y="3" width="9" height="3"/><rect x="7" y="10" width="5" height="3"/>'),
  top: ICON('<path d="M1 2h14"/><rect x="3" y="4" width="3" height="9"/><rect x="10" y="4" width="3" height="5"/>'),
  middle: ICON('<path d="M1 8h14"/><rect x="3" y="3" width="3" height="10"/><rect x="10" y="5" width="3" height="6"/>'),
  bottom: ICON('<path d="M1 14h14"/><rect x="3" y="3" width="3" height="9"/><rect x="10" y="7" width="3" height="5"/>'),
  'dist-h': ICON('<path d="M1 2v12M15 2v12"/><rect x="6" y="4" width="4" height="8"/>'),
  'dist-v': ICON('<path d="M2 1h12M2 15h12"/><rect x="4" y="6" width="8" height="4"/>'),
  duplicate: ICON('<rect x="5" y="5" width="9" height="9"/><path d="M11 2H2v9"/>'),
  delete: ICON('<path d="M3 4h10M6 4V2h4v2m-6 0 1 10h6l1-10"/>'),
  snap: ICON('<path d="M3 1v14M1 13h14"/><path d="M6 10 12 4" stroke-dasharray="2 2"/>'),
  group: ICON('<rect x="1" y="1" width="14" height="14" stroke-dasharray="2 2"/><rect x="3.5" y="3.5" width="5" height="4"/><rect x="7.5" y="8.5" width="5" height="4"/>'),
  ungroup: ICON('<rect x="1.5" y="1.5" width="6" height="5"/><rect x="8.5" y="9.5" width="6" height="5"/>'),
};

/* Every label is a literal t() key, so the i18n guard can see each one is defined. */
function actionLabels() {
  return {
    undo: t('slides.edit.undo'), redo: t('slides.edit.redo'),
    cut: t('slides.edit.cut'), copy: t('slides.edit.copy'), paste: t('slides.edit.paste'),
    duplicate: t('slides.edit.duplicate'), delete: t('slides.edit.delete'),
    front: t('slides.edit.front'), forward: t('slides.edit.forward'),
    backward: t('slides.edit.backward'), back: t('slides.edit.back'),
    left: t('slides.edit.align_left'), center: t('slides.edit.align_center'), right: t('slides.edit.align_right'),
    top: t('slides.edit.align_top'), middle: t('slides.edit.align_middle'), bottom: t('slides.edit.align_bottom'),
    'dist-h': t('slides.edit.distribute_h'), 'dist-v': t('slides.edit.distribute_v'),
    snap: t('slides.edit.snap'),
    group: t('slides.edit.group'), ungroup: t('slides.edit.ungroup'),
  };
}
const SHORTCUTS = {
  undo: 'Ctrl+Z', redo: 'Ctrl+Shift+Z', cut: 'Ctrl+X', copy: 'Ctrl+C', paste: 'Ctrl+V', duplicate: 'Ctrl+D',
  delete: 'Del', group: 'Ctrl+G', ungroup: 'Ctrl+Shift+G', front: 'Ctrl+Shift+]', forward: 'Ctrl+]', backward: 'Ctrl+[', back: 'Ctrl+Shift+[',
};

function arrangeBarHtml() {
  const L = actionLabels();
  const btn = (act) => `<button type="button" class="sl-tool" data-act="${act}"
      title="${esc(L[act] + (SHORTCUTS[act] ? ` (${SHORTCUTS[act]})` : ''))}" aria-label="${esc(L[act])}">${ARRANGE_ICONS[act]}</button>`;
  const sep = '<span class="sl-tool-sep" aria-hidden="true"></span>';
  return [['undo', 'redo'], ['front', 'forward', 'backward', 'back'],
    ['left', 'center', 'right', 'top', 'middle', 'bottom'], ['dist-h', 'dist-v'], ['group', 'ungroup'], ['duplicate', 'delete'], ['snap']]
    .map((g) => g.map(btn).join('')).join(sep);
}

/* What each action needs to be worth pressing. */
function actionEnabled(act) {
  const n = selection().length;
  if (act === 'undo') return undoHistory.canUndo;
  if (act === 'redo') return undoHistory.canRedo;
  if (act === 'paste') return !!(clip && clip.length);
  if (act === 'dist-h' || act === 'dist-v') return n >= 3;
  if (act === 'snap' || act === 'select-all') return true;
  if (act === 'group') return canGroup(elementsOf(slide()), selection());
  if (act === 'ungroup') return canUngroup(elementsOf(slide()), selection());
  return n > 0;
}

function updateArrangeBar(container) {
  container.querySelectorAll('#arrangeBar [data-act]').forEach((b) => {
    b.disabled = !actionEnabled(b.dataset.act);
    if (b.dataset.act === 'snap') {
      b.setAttribute('aria-pressed', state.snap ? 'true' : 'false');
      b.classList.toggle('on', state.snap);
    }
  });
}

function closeContextMenu() {
  document.querySelectorAll('.sl-ctx').forEach((n) => n.remove());
}

function onStageContextMenu(ev, container) {
  ev.preventDefault();
  if (editingText) return;
  closeContextMenu();
  const node = ev.target.closest('#stage > [data-ei]');
  if (node) {
    const i = Number(node.dataset.ei);
    if (!selection().includes(i)) select(expandToGroups(elementsOf(slide()), [i]), i);
  } else {
    select([], -1);
  }
  paintSelection(container);
  const n = selection().length;
  const L = actionLabels();
  const groups = [['cut', 'copy', 'paste', 'duplicate', 'delete'], ['group', 'ungroup'], ['front', 'forward', 'backward', 'back']];
  if (n > 1) groups.push(['left', 'center', 'right', 'top', 'middle', 'bottom']);
  if (n > 2) groups.push(['dist-h', 'dist-v']);
  const menu = document.createElement('div');
  menu.className = 'sl-ctx';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = groups.map((g) => g.map((act) => `<button type="button" role="menuitem" data-act="${act}"
      ${actionEnabled(act) ? '' : 'disabled'}><span>${esc(L[act])}</span><kbd>${esc(SHORTCUTS[act] || '')}</kbd></button>`).join(''))
    .join('<hr>');
  document.body.appendChild(menu);
  const w = menu.offsetWidth; const h = menu.offsetHeight;
  menu.style.left = `${Math.max(4, Math.min(ev.clientX, window.innerWidth - w - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(ev.clientY, window.innerHeight - h - 4))}px`;
  menu.addEventListener('click', (c) => {
    const b = c.target.closest('[data-act]');
    if (!b || b.disabled) return;
    closeContextMenu();
    runAction(container, b.dataset.act);
  });
  const first = menu.querySelector('button:not([disabled])');
  if (first) first.focus();
}

/*
 * The keyboard, bound ONCE for the module and active only while an editor is mounted. It stands
 * aside whenever focus is in something that types — an input, the inspector, a text box being
 * edited on the canvas — so Ctrl+Z there is the field's own undo and Backspace deletes a letter,
 * not the element. Focus inside a dialog is outside the editor and is left alone too.
 */
let keysBound = false;
function bindEditorKeys() {
  if (keysBound) return;
  keysBound = true;
  document.addEventListener('keydown', (ev) => {
    const container = editorContainer;
    const stage = container && container.querySelector('#stage');
    if (!state.deck || !stage || !stage.isConnected) return;
    const target = ev.target;
    if (target && target !== document.body && !container.contains(target)) return;
    // .fsel: a media picker's rows and chips are buttons, so Delete or an arrow key there would
    // otherwise delete or move the selected element instead of moving through the list.
    if (target && target.closest && target.closest('input, textarea, select, .fsel, [contenteditable="true"], [contenteditable="plaintext-only"]')) return;
    const mod = ev.ctrlKey || ev.metaKey;
    const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    let act = null;
    if (mod && key === 'z') act = ev.shiftKey ? 'redo' : 'undo';
    else if (mod && key === 'y') act = 'redo';
    else if (mod && key === 'a') act = 'select-all';
    else if (mod && key === 'c') act = 'copy';
    else if (mod && key === 'x') act = 'cut';
    else if (mod && key === 'v') act = 'paste';
    else if (mod && key === 'd') act = 'duplicate';
    else if (mod && key === 'g') act = ev.shiftKey ? 'ungroup' : 'group';
    else if (mod && ev.code === 'BracketRight') act = ev.shiftKey ? 'front' : 'forward';
    else if (mod && ev.code === 'BracketLeft') act = ev.shiftKey ? 'back' : 'backward';
    else if (!mod && (key === 'Delete' || key === 'Backspace')) act = 'delete';
    if (act) {
      // With nothing to act on, the browser keeps the key (copying page text, say). Otherwise its
      // own meaning — Ctrl+D bookmarks, Ctrl+A selects the page — must not fire as well.
      if (!actionEnabled(act)) return;
      ev.preventDefault();
      runAction(container, act);
      return;
    }
    if (key === 'Escape') {
      closeContextMenu();
      if (selection().length) { select([], -1); paintSelection(container); }
      return;
    }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!mod && arrows[key] && selection().length) {
      ev.preventDefault();
      const step = ev.shiftKey ? 10 : 1;
      nudge(container, arrows[key][0] * step, arrows[key][1] * step);
    }
  });
  // A context menu closes on any press outside it, and when the page scrolls under it.
  document.addEventListener('pointerdown', (ev) => {
    if (!ev.target.closest || !ev.target.closest('.sl-ctx')) closeContextMenu();
  }, true);
  window.addEventListener('scroll', closeContextMenu, true);
}

/*
 * ⚠️ The same keyframes the SERVER emits (lib/slide-render.js). Kept in one <style> injected once
 * rather than per render: the editor previewing something different from what ships would make the
 * whole tool a liar, so if these ever diverge the preview is the thing that is wrong.
 */
function ensureKeyframes() {
  if (document.getElementById('stKeyframes')) return;
  const st = document.createElement('style');
  st.id = 'stKeyframes';
  st.textContent = `
    #stage.playing > div[data-anim] { animation-name:var(--kf); animation-duration:var(--dur);
      animation-delay:var(--delay); animation-fill-mode:both; animation-timing-function:var(--ease,ease-out); }
    #stage.playing > div[data-anim="fade"]   { --kf:st-fade }
    #stage.playing > div[data-anim="slideL"] { --kf:st-slide-l }
    #stage.playing > div[data-anim="slideR"] { --kf:st-slide-r }
    #stage.playing > div[data-anim="slideU"] { --kf:st-slide-u }
    #stage.playing > div[data-anim="slideD"] { --kf:st-slide-d }
    #stage.playing > div[data-anim="zoom"]   { --kf:st-zoom }
    #stage.playing > div[data-anim="wipe"]   { --kf:st-wipe }
    @keyframes st-fade    { from{opacity:0} to{opacity:1} }
    @keyframes st-slide-l { from{opacity:0;transform:translateX(-14%)} to{opacity:1;transform:none} }
    @keyframes st-slide-r { from{opacity:0;transform:translateX(14%)}  to{opacity:1;transform:none} }
    @keyframes st-slide-u { from{opacity:0;transform:translateY(26%)}  to{opacity:1;transform:none} }
    @keyframes st-slide-d { from{opacity:0;transform:translateY(-26%)} to{opacity:1;transform:none} }
    @keyframes st-zoom    { from{opacity:0;transform:scale(.86)}       to{opacity:1;transform:none} }
    @keyframes st-wipe    { from{clip-path:inset(0 100% 0 0)}          to{clip-path:inset(0 0 0 0)} }
    #stage.exiting > div[data-exit] { animation-name:var(--xkf); animation-duration:var(--xdur);
      animation-delay:0s; animation-fill-mode:both; animation-timing-function:var(--xease,ease-in); }
    #stage.exiting > div[data-exit="fade"]   { --xkf:st-fade-out }
    #stage.exiting > div[data-exit="slideL"] { --xkf:st-slide-l-out }
    #stage.exiting > div[data-exit="slideR"] { --xkf:st-slide-r-out }
    #stage.exiting > div[data-exit="slideU"] { --xkf:st-slide-u-out }
    #stage.exiting > div[data-exit="slideD"] { --xkf:st-slide-d-out }
    #stage.exiting > div[data-exit="zoom"]   { --xkf:st-zoom-out }
    #stage.exiting > div[data-exit="wipe"]   { --xkf:st-wipe-out }
    @keyframes st-fade-out    { from{opacity:1} to{opacity:0} }
    @keyframes st-slide-l-out { from{opacity:1;transform:none} to{opacity:0;transform:translateX(-14%)} }
    @keyframes st-slide-r-out { from{opacity:1;transform:none} to{opacity:0;transform:translateX(14%)} }
    @keyframes st-slide-u-out { from{opacity:1;transform:none} to{opacity:0;transform:translateY(-26%)} }
    @keyframes st-slide-d-out { from{opacity:1;transform:none} to{opacity:0;transform:translateY(26%)} }
    @keyframes st-zoom-out    { from{opacity:1;transform:none} to{opacity:0;transform:scale(.86)} }
    @keyframes st-wipe-out    { from{clip-path:inset(0 0 0 0)}            to{clip-path:inset(0 0 0 100%)} }${motionCss()}`;
  document.head.appendChild(st);
}

/*
 * Previews the exits NOW rather than at the end of the dwell: waiting out a 30-second slide to see
 * half a second of motion is not a preview. The canvas returns to rest afterwards, so every
 * element is grabbable again (the same reason entrances only play on request, see renderStage).
 */
let exitPreviewTimer = null;
function playExit() {
  const stage = document.getElementById('stage');
  const s = slide();
  if (!stage || !s) return;
  stage.classList.remove('playing', 'exiting');
  void stage.offsetWidth;
  stage.classList.add('exiting');
  const longest = elementsOf(s).reduce((m, e) => (hasExit(e) ? Math.max(m, e.exit.duration) : m), 0);
  clearTimeout(exitPreviewTimer);
  exitPreviewTimer = setTimeout(() => stage.classList.remove('exiting'), (longest + 0.6) * 1000);
}

function hasExit(e) { return !!(e && e.exit && e.exit.animation && e.exit.animation !== 'none'); }
/* The server's exitFitTime (lib/slide-render.js): entrance landed, exit over `lead` before the end. */
function exitFitOf(s) {
  return elementsOf(s).reduce((m, e) =>
    (hasExit(e) ? Math.max(m, entranceEnd(e) + e.exit.duration + e.exit.lead) : m), 0);
}

let stopText = null;
function stopTextFx() { if (stopText) { stopText(); stopText = null; } }
function play() {
  const stage = document.getElementById('stage');
  if (!stage) return;
  stopTextFx();
  stage.classList.remove('exiting');
  stage.classList.remove('playing');
  void stage.offsetWidth;                     // reflow, so the animation restarts
  stage.classList.add('playing');
  const s = slide();
  if (s) stopText = playTextFx(stage, elementsOf(s));
}

function settleOf(s) {
  return elementsOf(s).reduce((m, e) => Math.max(m, entranceEnd(e)), 0);
}

/* ============================================================ filmstrip */

function renderStrip(container) {
  const d = state.deck;
  container.querySelector('#strip').innerHTML = d.doc.slides.map((s, i) => `
    <button data-slide="${i}" style="flex:0 0 auto;width:124px;padding:0;cursor:pointer;text-align:start;
      border:1px solid ${i === state.si ? 'var(--primary)' : 'var(--border)'};border-radius:4px;overflow:hidden;background:var(--surface)">
      <div style="position:relative;aspect-ratio:${esc(aspectCss())};width:min(100%, calc(96px * ${aspectParts()[0]} / ${aspectParts()[1]}));margin:0 auto;container-type:size;background:${esc(slideBackdrop(s))}">
        ${backgroundImageUrl(s) ? `<div style="position:absolute;inset:0;background-size:cover;background-position:center;background-image:url(${esc(backgroundImageUrl(s))})"></div>` : ''}
        ${(s.template.background_dim || 0) > 0 && (backgroundImageUrl(s) || s.template.background_video_content_id) ? `<div style="position:absolute;inset:0;background:rgba(0,0,0,${s.template.background_dim})"></div>` : ''}
        ${elementsOf(s).map((e) => `<div style="position:absolute;overflow:hidden;${esc(styleFor(e))}">${
          // A thumbnail shows what the slide shows: a clock reads as a clock, and a QR is a shape
          // rather than the raw URL behind it, which at 124px is unreadable noise either way.
          LIVE_KINDS.includes(e.kind) ? esc(liveText(e, Date.now()) || resolveInterpolatedText(s.fields[e.slot] || ''))
            : e.kind === 'qr' || e.kind === 'trend' ? ''
            : TEXT_KINDS.includes(e.kind) ? esc(resolveInterpolatedText(s.fields[e.slot] || '')) : ''}</div>`).join('')}
      </div>
      <div style="display:flex;gap:6px;padding:4px 6px;border-top:1px solid var(--border)">
        <span style="flex:1;font-size:11px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.name)}</span>
        <span style="font-size:10px;color:var(--text-muted)">${s.dwell_sec}s</span>
      </div>
    </button>`).join('')
    + `<button id="addSlide" style="flex:0 0 auto;width:124px;border:1px dashed var(--border);
        border-radius:4px;background:none;color:var(--text-muted);cursor:pointer;font-size:12px">${esc(t('slides.editor.add_slide'))}</button>`;

  container.querySelector(`#strip [data-slide="${state.si}"]`)?.setAttribute('aria-current', 'true');
  container.querySelectorAll('[data-slide]').forEach((b) => {
    b.addEventListener('click', () => {
      // Switching to a slide lands it SETTLED (no auto entrance) so elements are grabbable at once.
      state.si = +b.dataset.slide; state.ei = 0; state.sel = []; paintAll(container);
    });
    b.addEventListener('contextmenu', (ev) => onStripContextMenu(ev, container, +b.dataset.slide));
    b.addEventListener('dblclick', async (ev) => {
      ev.stopPropagation();
      const idx = +b.dataset.slide;
      const targetSlide = state.deck.doc.slides[idx];
      if (!targetSlide) return;
      const newName = await promptDialog({ label: t('slides.prompt_rename_slide'), value: targetSlide.name });
      if (newName !== null && newName.trim()) {
        targetSlide.name = newName.trim();
        touch(container);
        paintAll(container);
      }
    });
  });
  container.querySelector('#addSlide').addEventListener('click', () => {
    state.deck.doc.slides.splice(state.si + 1, 0, newSlide(t('slides.editor.slide_n', { n: state.deck.doc.slides.length + 1 })));
    // A newly added slide lands settled too, not mid-entrance.
    state.si++; state.ei = 0; state.sel = []; touch(container);
  });
}

/*
 * Whole-slide actions, shared by the filmstrip's menu and the Slide tab. Both only edit the unsaved
 * document: nothing reaches a screen until Publish, so a duplicate (which starts unpublished, see
 * duplicateSlide) is invisible to live screens until the author publishes the deck.
 */
const MAX_DECK_SLIDES = 100;                  // lib/slide-deck.js MAX_SLIDES: the server drops the rest
function duplicateSlideAt(container, idx) {
  const slides = state.deck.doc.slides;
  if (!slides[idx]) return;
  if (slides.length >= MAX_DECK_SLIDES) { showToast(t('slides.slide.too_many', { max: MAX_DECK_SLIDES }), 'error'); return; }
  const at = duplicateSlide(slides, idx, t('slides.slide.copy_name', { name: slides[idx].name }), state.deck.doc.shapes);
  // The copy lands selected and settled, like a newly added slide.
  state.si = at; state.ei = 0; state.sel = []; touch(container);
}
function deleteSlideAt(container, idx) {
  const slides = state.deck.doc.slides;
  if (!slides[idx]) return;
  if (slides.length === 1) { showToast(t('slides.slide.last_one'), 'error'); return; }
  slides.splice(idx, 1);
  if (state.si >= idx) state.si = Math.max(0, state.si - 1);
  state.si = Math.min(state.si, slides.length - 1);
  state.ei = 0; state.sel = []; touch(container);
}

function onStripContextMenu(ev, container, idx) {
  ev.preventDefault();
  closeContextMenu();
  if (!state.deck.doc.slides[idx]) return;
  const menu = document.createElement('div');
  menu.className = 'sl-ctx';
  menu.setAttribute('role', 'menu');
  const last = state.deck.doc.slides.length === 1;
  menu.innerHTML = `<button type="button" role="menuitem" data-slide-act="duplicate"><span>${esc(t('slides.slide.duplicate'))}</span></button>`
    + `<button type="button" role="menuitem" data-slide-act="delete" ${last ? 'disabled' : ''}><span>${esc(t('slides.slide.delete'))}</span></button>`;
  document.body.appendChild(menu);
  const w = menu.offsetWidth; const h = menu.offsetHeight;
  menu.style.left = `${Math.max(4, Math.min(ev.clientX, window.innerWidth - w - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(ev.clientY, window.innerHeight - h - 4))}px`;
  menu.addEventListener('click', (c) => {
    const b = c.target.closest('[data-slide-act]');
    if (!b || b.disabled) return;
    closeContextMenu();
    if (b.dataset.slideAct === 'duplicate') duplicateSlideAt(container, idx);
    else deleteSlideAt(container, idx);
  });
  const first = menu.querySelector('button:not([disabled])');
  if (first) first.focus();
}

/* ============================================================ inspector */

function renderLayers(container) {
  const s = slide(); if (!s) return;
  const sel = selection();
  container.querySelector('#layers').innerHTML = elementsOf(s).map((e, i) => `
    <button data-el="${i}" style="display:flex;align-items:center;gap:7px;padding:6px 12px;width:100%;
      text-align:start;border:0;cursor:pointer;border-bottom:1px solid var(--border);
      background:${sel.includes(i) ? 'var(--bg-hover, rgba(127,127,127,.12))' : 'none'}">
      <span style="width:14px;text-align:center;color:var(--text-muted);font-size:12px">${KINDS[e.kind].icon}</span>
      <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px">
        ${esc(TEXT_KINDS.includes(e.kind) ? (s.fields[e.slot] || kindLabel(e.kind)) : kindLabel(e.kind))}</span>
      ${e.group ? `<span title="${esc(t('slides.edit.in_group'))}" style="font-size:11px;color:var(--text-muted)">⧉</span>` : ''}
      ${hasCondition(e) ? `<span title="${esc(t('slides.when.has_condition'))}" style="font-size:11px;color:var(--text-muted)">◐</span>` : ''}
      <span style="font-size:10px;color:var(--text-muted);font-variant-numeric:tabular-nums">${
        !e.motion || e.motion.animation === 'none' ? '—' : `${e.motion.delay.toFixed(2)}+${e.motion.duration.toFixed(2)}`}</span>
    </button>`).join('');
  // The same element the canvas would pick: one selection, whichever of the two you click in.
  container.querySelectorAll('[data-el]').forEach((b) => b.addEventListener('click', (ev) => {
    const i = +b.dataset.el;
    const cur = selection();
    if (ev.shiftKey || ev.ctrlKey || ev.metaKey) select(cur.includes(i) ? cur.filter((k) => k !== i) : cur.concat(i), i);
    else select([i], i);
    paintSelection(container);
  }));
}

/*
 * The Content tab's two rows. The Style, Slide and Motion tabs build their own with the .sl-*
 * classes because they need slider/number pairs and grouping; this stays for the two plain fields
 * that do not.
 *
 * ⚠️ The `rng()` helper that used to live here is gone. It produced a slider with a static text
 * readout and every caller wired it to touch(), which repaints the panel and destroys the control
 * mid-drag — the bug that made Style and Motion unusable. Leaving it around would be leaving the
 * shape of that bug lying next to the code that replaced it.
 */
/*
 * Epoch milliseconds -> the value a <input type="datetime-local"> wants, in the AUTHOR's zone.
 *
 * ⚠️ NOT toISOString().slice(0,16). That is UTC, so an author in Chicago opening their own
 * countdown would see it five or six hours off and "correct" it — moving the target every time the
 * element was inspected. The offset has to be subtracted first.
 */
function localInput(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return '';
  const d = new Date(n - new Date(n).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

const row = (label, inner) =>
  `<div class="sl-row"><label>${label}</label>${inner}</div>`;

/*
 * A translated sentence with markup around some of its values ("lands at <strong>2.30s</strong>").
 * The sentence is escaped first, then each {name} in `html` is replaced by the markup given for it,
 * which the caller has escaped. So the locale files hold plain text only, and a translation can put
 * the value wherever its grammar needs it.
 */
function tHtml(key, html) {
  const marks = Object.fromEntries(Object.keys(html).map((k, i) => [k, `\u0001${i}\u0002`]));
  let out = esc(t(key, marks));
  Object.keys(html).forEach((k, i) => { out = out.split(`\u0001${i}\u0002`).join(html[k]); });
  return out;
}

/*
 * "Transparent background": the slide paints no colour, so on a screen whatever is behind it shows
 * (a zone underneath, the playlist or screen colour). The canvas and the filmstrip show a
 * checkerboard there instead of a colour, the usual sign for "see-through". Stored as
 * template.transparent_bg = true, or absent (server/lib/slide-deck.js keeps only `true`).
 */
const SLIDE_CHECKER = 'repeating-conic-gradient(#3a3f4b 0% 25%, #262a33 0% 50%) 50% / 16px 16px';
function slideIsTransparent(s) { return !!(s && s.template && s.template.transparent_bg === true); }
function slideBackdrop(s) { return slideIsTransparent(s) ? SLIDE_CHECKER : (s.template.background || '#000'); }

function renderProps(container) {
  // After this function has written the panel (every branch below returns early): mount the folder
  // browsers on its media selects, and on the deck bar's music select, and drop the replaced ones.
  queueMicrotask(() => syncMediaPicks(container));
  const host = container.querySelector('#props');
  const s = slide(); if (!s) { host.innerHTML = ''; return; }

  if (state.tab === 'slide') {
    if (!s.template.audio || typeof s.template.audio !== 'object') s.template.audio = {};
    const voId = s.template.audio.vo || '';
    const voVol = s.template.audio.vo_volume == null ? 1 : s.template.audio.vo_volume;
    const bgId = s.template.background_content_id || '';
    const bgDs = typeof s.template.background_ds === 'string' ? s.template.background_ds : '';
    const bgVid = s.template.background_video_content_id || '';
    const dim = s.template.background_dim == null ? 0 : s.template.background_dim;
    host.innerHTML =
      `<div class="sl-group"><p class="sl-legend">${esc(t('slides.tab_slide'))}</p>
         <div class="sl-row"><label for="sName">${esc(t('slides.slide.name'))}</label>
           <input class="input" id="sName" value="${esc(s.name)}"></div>
         <div class="sl-row"><label for="sDwell">${esc(t('slides.slide.dwell'))}</label>
           <div class="sl-slide"><input type="range" id="sDwell" min="1" max="60" step="1" value="${s.dwell_sec}">
             <input type="number" class="sl-num" id="sDwelln" min="1" max="60" step="1" value="${s.dwell_sec}"></div></div>
       </div>`
      + `<div class="sl-group"><p class="sl-legend">${esc(t('slides.slide.voiceover'))}</p>
           <div class="sl-row"><label for="sVo">${esc(t('slides.slide.track'))}</label>
             <select class="input" id="sVo" data-media-pick="audio">${mediaOptions(audioContent(), voId)}</select></div>
           ${voId ? `<div class="sl-row"><label for="sVoVol">${esc(t('slides.slide.volume'))}</label>
             <div class="sl-slide"><input type="range" id="sVoVol" min="0" max="1" step="0.05" value="${voVol}">
               <input type="number" class="sl-num" id="sVoVoln" min="0" max="1" step="0.05" value="${voVol.toFixed(2)}"></div></div>
             <p class="sl-note">${esc(t('slides.slide.vo_note'))}</p>` : ''}
         </div>`
      // Interactive slides (server lib/slide-tap.js): the slide waits while someone uses it.
      + `<div class="sl-group"><p class="sl-legend">${esc(t('slides.interactive.title'))}</p>
           <label style="display:flex;align-items:center;gap:6px;font-size:12px;margin-bottom:7px;cursor:pointer">
             <input type="checkbox" id="sInteractive" style="margin:0"${s.template.interactive ? ' checked' : ''}> ${esc(t('slides.interactive.wait'))}</label>
           ${s.template.interactive ? `<div class="sl-row"><label for="sIdle">${esc(t('slides.interactive.idle'))}</label>
             <input type="number" class="input sl-num" id="sIdle" min="15" max="3600" step="5" value="${Number(s.template.interactive.idle_sec) || 30}"></div>` : ''}
           <p class="sl-note">${esc(t('slides.interactive.note'))}</p>
           <p class="sl-note">${esc(t('slides.interactive.remote_note'))}</p>
         </div>`
      + `<div class="sl-group"><p class="sl-legend">${esc(t('slides.slide.background'))}</p>
           <label style="display:flex;align-items:center;gap:6px;font-size:12px;margin-bottom:7px;cursor:pointer">
             <input type="checkbox" id="sBgClear" style="margin:0"${slideIsTransparent(s) ? ' checked' : ''}> ${esc(t('slides.slide.transparent'))}</label>
           ${slideIsTransparent(s) ? `<p class="sl-note" id="sBgClearNote">${esc(t('slides.slide.transparent_note'))}</p>` : ''}
           <div class="sl-row"${slideIsTransparent(s) ? ' style="display:none"' : ''}><label for="sBg">${esc(t('slides.slide.colour'))}</label>
             <input type="color" class="sl-colour" id="sBg" value="${esc(s.template.background || '#000000')}"${slideIsTransparent(s) ? ' disabled' : ''}></div>
           <div class="sl-row"><label for="sBgSrc">${esc(t('slides.ds_image.source'))}</label>
             <select class="input" id="sBgSrc">
               <option value="library" ${bgDs ? '' : 'selected'}>${esc(t('slides.ds_image.library'))}</option>
               <option value="ds" ${bgDs ? 'selected' : ''}>${esc(t('slides.ds_image.from_ds'))}</option></select></div>
           ${bgDs ? `<div class="sl-row"><label for="sBgDs">${esc(t('slides.ds_image.field'))}</label>
             <select class="input" id="sBgDs"><option value="">${esc(t('slides.ds_image.pick_field'))}</option>${dsFieldOptions(bgDs)}</select></div>
             <p class="sl-note">${esc(dsImageUrl(bgDs) ? t('slides.ds_image.note') : t('slides.ds_image.pending'))}</p>
             <p class="sl-note">${esc(dsTextHint())}</p>` : ''}
           <div class="sl-row"><label for="sBgImg">${esc(bgDs ? t('slides.ds_image.fallback') : t('slides.slide.photo'))}</label>
             <select class="input" id="sBgImg" data-media-pick="image">${mediaOptions(imageContent(), bgId)}</select></div>
           <div class="sl-row"><label for="sBgVid">${esc(t('slides.slide.video'))}</label>
             <select class="input" id="sBgVid" data-media-pick="video">${mediaOptions(videoContent(), bgVid)}</select></div>
           ${bgVid ? `<p class="sl-note">${esc(t('slides.slide.poster_note'))} ${esc(t('slides.video_poster_photo_note'))}</p>` : ''}
           ${(bgId || bgDs || bgVid) ? `<div class="sl-row"><label for="sDim">${esc(t('slides.slide.dim'))}</label>
             <div class="sl-slide"><input type="range" id="sDim" min="0" max="0.9" step="0.05" value="${dim}">
               <input type="number" class="sl-num" id="sDimn" min="0" max="0.9" step="0.05" value="${dim.toFixed(2)}"></div></div>
             <p class="sl-note">${esc(t('slides.slide.dim_note'))}</p>
           <div class="sl-row"><label for="sDrift">${esc(t('slides.motion.drift'))}</label>
             <select class="input" id="sDrift">${Object.entries(DRIFTS).map(([k, key]) =>
               `<option value="${k}" ${k === (s.template.background_drift || 'none') ? 'selected' : ''}>${esc(t(key))}</option>`).join('')}</select></div>` : ''}
           ${slideIsTransparent(s) ? '' : `<p class="sl-note">${esc(t('slides.slide.colour_note'))}</p>`}
         </div>`
      + `<div class="sl-group" style="display:flex;gap:8px;flex-wrap:wrap">
           <button class="btn btn-secondary btn-sm" id="dupSlide">${esc(t('slides.slide.duplicate'))}</button>
           <button class="btn btn-secondary btn-sm" id="delSlide">${esc(t('slides.slide.delete'))}</button></div>`;

    host.querySelector('#sName').oninput = (e) => { s.name = e.target.value; touchValue(container); };
    host.querySelector('#sBg').oninput = (e) => { s.template.background = e.target.value; touchValue(container); };
    // Rebuilds the panel: the colour row hides and the hint shows. The colour itself is kept, so
    // unticking brings back the one the slide had.
    host.querySelector('#sInteractive').onchange = (e) => {
      if (e.target.checked) s.template.interactive = { idle_sec: 30 }; else delete s.template.interactive;
      state.dirty = true; paintAll(container);
    };
    const idleIn = host.querySelector('#sIdle');
    // Commits on change, never on input: a half-typed number must not be saved (the editor's rule).
    if (idleIn) idleIn.onchange = (e) => {
      const n = Math.round(Number(e.target.value));
      if (Number.isFinite(n)) { s.template.interactive = { idle_sec: Math.min(3600, Math.max(15, n)) }; touchValue(container); }
    };
    host.querySelector('#sBgClear').onchange = (e) => {
      if (e.target.checked) s.template.transparent_bg = true; else delete s.template.transparent_bg;
      state.dirty = true; paintAll(container);
    };
    // Changing the photo shows or hides the Dim row, so this one genuinely rebuilds the panel.
    // Rebuilds the panel, because choosing a track reveals the volume row.
    host.querySelector('#sVo').onchange = (e) => {
      s.template.audio.vo = e.target.value || null;
      if (!e.target.value) delete s.template.audio.vo_volume;
      else if (s.template.audio.vo_volume == null) s.template.audio.vo_volume = 1;
      state.dirty = true; paintAll(container);
    };
    host.querySelector('#sBgImg').onchange = (e) => {
      s.template.background_content_id = e.target.value || null;
      if (!e.target.value && !s.template.background_video_content_id) delete s.template.background_dim;
      else if (s.template.background_dim == null) s.template.background_dim = 0.35;
      state.dirty = true; paintAll(container);
    };
    // #940: where the background photo comes from. "From a data source" starts on the first field of
    // the first synced source; the field picker below changes it.
    host.querySelector('#sBgSrc').onchange = (e) => {
      if (e.target.value === 'ds') {
        const tag = s.template.background_ds || firstDsTag();
        if (!tag) { showToast(`${t('slides.ds_image.no_source')} ${dsTextHint()}`, 'error'); e.target.value = 'library'; return; }
        s.template.background_ds = tag;
      } else delete s.template.background_ds;
      if (s.template.background_ds && s.template.background_dim == null) s.template.background_dim = 0.35;
      state.dirty = true; paintAll(container);
    };
    if (host.querySelector('#sBgDs')) {
      host.querySelector('#sBgDs').onchange = (e) => {
        if (e.target.value) s.template.background_ds = e.target.value;
        state.dirty = true; paintAll(container);
      };
    }
    host.querySelector('#sBgVid').onchange = (e) => {
      s.template.background_video_content_id = e.target.value || null;
      if (!e.target.value && !s.template.background_content_id) delete s.template.background_dim;
      else if (s.template.background_dim == null) s.template.background_dim = 0.35;
      state.dirty = true; paintAll(container);
    };
    const bindSlidePair = (id, set, dec) => {
      const r = host.querySelector(`#${id}`); const n = host.querySelector(`#${id}n`);
      if (!r || !n) return;
      const apply = (v, from) => {
        const num = Number(v); if (!Number.isFinite(num)) return;
        set(num);
        if (from !== 'range') r.value = num;
        if (from !== 'num') n.value = num.toFixed(dec);
        touchValue(container);
      };
      r.oninput = (ev) => apply(ev.target.value, 'range');
      n.onchange = (ev) => apply(ev.target.value, 'num');
    };
    bindSlidePair('sVoVol', (v) => { s.template.audio.vo_volume = v; }, 2);
    bindSlidePair('sDwell', (v) => { s.dwell_sec = Math.round(v); }, 0);
    bindSlidePair('sDim', (v) => { s.template.background_dim = v; }, 2);
    const sDrift = host.querySelector('#sDrift');
    if (sDrift) sDrift.onchange = (ev) => {
      if (ev.target.value === 'none') delete s.template.background_drift; else s.template.background_drift = ev.target.value;
      state.dirty = true; paintAll(container); play();
    };
    host.querySelector('#dupSlide').onclick = () => duplicateSlideAt(container, state.si);
    host.querySelector('#delSlide').onclick = () => deleteSlideAt(container, state.si);
    return;
  }

  const e = elementsOf(s)[state.ei];
  if (!e) {
    host.innerHTML = `<p style="font-size:12px;color:var(--text-muted)">${esc(elementsOf(s).length
      ? t('slides.edit.nothing_selected') : t('slides.edit.add_hint'))}</p>`;
    return;
  }
  const isText = TEXT_KINDS.includes(e.kind);

  // "Show this element when ..." (components/slide-visibility-panel.js).
  if (state.tab === 'when') {
    renderWhenPanel(host, e, {
      dsOptions: dsFieldOptions,
      firstDsTag: firstAnyDsTag,
      rawValue: dsRawValue,
      changed: (rebuild) => (rebuild ? touch(container) : touchValue(container)),
    });
    renderTapPanel(host, e, s, container);
    return;
  }

  if (state.tab === 'content') {
    host.innerHTML =
      (e.kind === 'qr'
        ? row(esc(t('slides.qr.tracked_link')), `<select class="input" id="pQrLink"><option value="">${esc(t('slides.qr.not_tracked'))}</option>${(qrLinksCache || []).map((l) =>
              `<option value="${esc(l.id)}" ${s.fields[e.slot] === qrShortUrl(l) ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>`)
          + `<p style="font-size:11.5px;color:var(--text-muted);grid-column:1/-1;margin:0">${esc(t('slides.qr.tracked_help'))}</p>`
          + row(esc(t('slides.qr.encodes')), `<textarea class="input" id="pText" rows="2" style="resize:vertical">${esc(s.fields[e.slot] || '')}</textarea>`)
          + `<p id="pQrPrivate" style="font-size:11.5px;color:#ca8a04;grid-column:1/-1;margin:0" hidden></p>`
          + `<p style="font-size:11.5px;color:var(--text-muted);grid-column:1/-1;margin:0">${esc(t('slides.qr.encodes_help'))}</p>`
          + row(esc(t('slides.qr.error_correction')), `<select class="input" id="pQrEc">${QR_LEVELS.map(([v, key]) =>
              `<option value="${v}" ${(e.qr_ec || 'M') === v ? 'selected' : ''}>${esc(t(key))}</option>`).join('')}</select>`)
          + row(esc(t('slides.qr.modules')), `<input type="color" class="input" id="pQrFg" value="${esc(e.qr_fg || '#000000')}">`)
          + row(esc(t('slides.qr.code_background')), `<input type="color" class="input" id="pQrBg" value="${esc(e.qr_bg || '#FFFFFF')}">`)
          + `<p style="font-size:11.5px;color:var(--text-muted);grid-column:1/-1;margin:0">${esc(t('slides.qr.contrast_help'))}</p>`
        : e.kind === 'clock'
        // The format samples (13:45, Monday, 5 January 2026) are what the screen shows, not words.
        ? row(esc(t('slides.props.format')), `<select class="input" id="pFmt">${CLOCK_FORMATS.map(([v, lbl]) =>
              `<option value="${v}" ${(e.clock_format || '24') === v ? 'selected' : ''}>${esc(lbl)}</option>`).join('')}</select>`)
          + row(esc(t('slides.props.time_zone')), `<input class="input" id="pTz" placeholder="${esc(t('slides.props.panel_own'))}" value="${esc(e.tz || '')}">`)
          + row(esc(t('slides.props.language')), `<input class="input" id="pLoc" placeholder="${esc(t('slides.props.panel_own'))}" value="${esc(e.locale || '')}">`)
          + `<p style="font-size:11.5px;color:var(--text-muted);grid-column:1/-1;margin:0">${esc(t('slides.props.clock_note'))}</p>`
        : e.kind === 'date'
        ? row(esc(t('slides.props.format')), `<select class="input" id="pFmt">${DATE_FORMATS.map(([v, lbl]) =>
              `<option value="${v}" ${(e.date_format || 'long') === v ? 'selected' : ''}>${esc(lbl)}</option>`).join('')}</select>`)
          + row(esc(t('slides.props.time_zone')), `<input class="input" id="pTz" placeholder="${esc(t('slides.props.panel_own'))}" value="${esc(e.tz || '')}">`)
          + row(esc(t('slides.props.language')), `<input class="input" id="pLoc" placeholder="${esc(t('slides.props.panel_own'))}" value="${esc(e.locale || '')}">`)
        : e.kind === 'countdown'
        ? row(esc(t('slides.props.counts_down_to')), `<input type="datetime-local" class="input" id="pTarget" value="${esc(localInput(e.target))}">`)
          + row(esc(t('slides.props.language')), `<input class="input" id="pLoc" placeholder="${esc(e.locale == null ? t('slides.props.countdown_lang_default') : t('slides.props.panel_own'))}" value="${esc(e.locale || '')}">`)
          + row(esc(t('slides.props.then_shows')), `<textarea class="input" id="pText" rows="2" style="resize:vertical">${esc(s.fields[e.slot] || '')}</textarea>`)
          + `<p style="font-size:11.5px;color:var(--text-muted);grid-column:1/-1;margin:0">${esc(t('slides.props.countdown_note'))}</p>`
        : e.kind === 'lettering'
        ? row(esc(t('slides.props.words')), `<textarea class="input" id="pText" rows="2" style="resize:vertical">${esc(s.fields[e.slot] || '')}</textarea>`)
          + `<p style="font-size:11.5px;color:var(--text-muted);grid-column:1/-1;margin:0">${esc(t('slides.props.lettering_note'))}
               <strong>${esc(t('slides.props.lettering_warn'))}</strong> ${esc(t('slides.props.lettering_check'))}</p>`
        : isText
        /*
         * ⚠️ ONE grid cell. .sl-row is a two-column grid (label | control), so a picker placed as a
         * second child dropped into the label column of the next row ("⚡ Ins▾").
         *
         * And the keys are the ones each source ACTUALLY has, read from its last sync — the same
         * list the Data Sources page shows. A fixed calendar list offered status / next_title for
         * a Sheet or a Weather source, which have no such keys, and the tag then showed nothing.
         */
        ? row(esc(t(e.kind === 'trend' ? 'slides.trend.numbers' : 'slides.text')), `<div style="min-width:0">
            <textarea class="input" id="pText" rows="3" style="resize:vertical;width:100%">${esc(s.fields[e.slot] || '')}</textarea>
            ${DATA_SOURCES_LIST && DATA_SOURCES_LIST.length > 0 ? `
              <select class="input" id="pDsVarPicker" style="font-size:11px;padding:3px 6px;margin:6px 0 0;width:100%">
                <option value="">${esc(t('slides.insert_var'))}</option>
                ${DATA_SOURCES_LIST.map((ds) => {
                  const keys = dataSourceKeys(ds);
                  return `<optgroup label="${esc(ds.name)} (${esc(ds.slug)})">${keys.length
                    ? keys.map((k) => `<option value="${esc(`{{ds:${ds.slug}.${k}}}`)}">${esc(k)}</option>`).join('')
                    : `<option value="" disabled>${esc(t('slides.ds_no_data'))}</option>`}</optgroup>`;
                }).join('')}
              </select>
            ` : ''}</div>`)
          + (e.kind === 'trend' ? `<p style="font-size:11.5px;color:var(--text-muted);grid-column:1/-1;margin:0">${esc(t('slides.trend.note'))}</p>
            <label style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer">
              <input type="checkbox" id="pWave" style="margin:0"${e.wave === true ? ' checked' : ''}> ${esc(t('slides.trend.wave'))}</label>` : '')
        : e.kind === 'image'
          ? row(esc(t('slides.ds_image.source')), `<select class="input" id="pImgSrc">
                 <option value="library" ${e.content_ds ? '' : 'selected'}>${esc(t('slides.ds_image.library'))}</option>
                 <option value="ds" ${e.content_ds ? 'selected' : ''}>${esc(t('slides.ds_image.from_ds'))}</option></select>`)
            + (e.content_ds ? row(esc(t('slides.ds_image.field')), `<select class="input" id="pImgDs"><option value="">${esc(t('slides.ds_image.pick_field'))}</option>${dsFieldOptions(e.content_ds)}</select>`)
              + `<p style="font-size:11.5px;color:var(--text-muted);grid-column:1/-1;margin:0">${esc(dsImageUrl(e.content_ds) ? t('slides.ds_image.note') : t('slides.ds_image.pending'))}</p>` : '')
            + row(esc(e.content_ds ? t('slides.ds_image.fallback') : t('slides.slide.photo')),
              `<select class="input" id="pImg" data-media-pick="image">${mediaOptions(imageContent(), e.content_id || '')}</select>`)
            + row(esc(t('slides.props.fit')), `<select class="input" id="pFit">
                 <option value="cover" ${(e.fit || 'cover') === 'cover' ? 'selected' : ''}>${esc(t('slides.props.fit_cover'))}</option>
                 <option value="contain" ${e.fit === 'contain' ? 'selected' : ''}>${esc(t('slides.props.fit_contain_image'))}</option>
               </select>`)
            + `<p style="font-size:11.5px;color:var(--text-muted);grid-column:1/-1;margin:0">${
                 tHtml('slides.props.image_note', { fit: `<strong>${esc(t('slides.props.fit_inside'))}</strong>` })}</p>`
          : e.kind === 'video'
          ? row(esc(t('slides.slide.video')),
              `<select class="input" id="pImg" data-media-pick="video">${mediaOptions(videoContent(), e.content_id || '')}</select>`)
            + row(esc(t('slides.props.fit')), `<select class="input" id="pFit">
                 <option value="cover" ${(e.fit || 'cover') === 'cover' ? 'selected' : ''}>${esc(t('slides.props.fit_cover'))}</option>
                 <option value="contain" ${e.fit === 'contain' ? 'selected' : ''}>${esc(t('slides.props.fit_contain_video'))}</option>
               </select>`)
            + `<p style="font-size:11.5px;color:var(--text-muted);grid-column:1/-1;margin:0">${esc(t('slides.props.video_note'))} ${esc(t('slides.video_poster_note'))}</p>`
          : `<p style="font-size:12px;color:var(--text-muted)">${esc(t('slides.props.decorative'))}</p>`)
      + `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
           <button class="btn btn-secondary btn-sm" id="pFwd">${esc(t('slides.props.forward'))}</button>
           <button class="btn btn-secondary btn-sm" id="pDel">${esc(t('slides.props.delete'))}</button></div>`;
    if (host.querySelector('#pText')) {
      host.querySelector('#pText').oninput = (ev) => {
        /*
         * ⚠️ One string, into fields. The template is not touched — that is the whole design.
         *
         * ⚠️ AND touchValue, NOT touch. This fired on every keystroke and called the full repaint,
         * which rewrites the panel's innerHTML — so the textarea was destroyed and recreated after
         * each character and the caret went with it. Typing a headline was impossible past the
         * first letter. Same defect as the Style and Motion sliders, in the one control where it is
         * most obvious and was somehow the last to be found; a source guard caught it, not use.
         */
        s.fields[e.slot] = ev.target.value; touchValue(container);
      };
    }
    const dsPicker = host.querySelector('#pDsVarPicker');
    if (dsPicker) {
      dsPicker.onchange = (ev) => {
        const val = ev.target.value;
        if (!val) return;
        const textEl = host.querySelector('#pText');
        if (textEl) {
          const start = textEl.selectionStart ?? textEl.value.length;   // 0 is a caret, not "none"
          const end = textEl.selectionEnd ?? textEl.value.length;
          const old = textEl.value;
          textEl.value = old.substring(0, start) + val + old.substring(end);
          s.fields[e.slot] = textEl.value;
          touchValue(container);
          ev.target.value = '';
        }
      };
    }
    /*
     * ⚠️ touchValue, NOT touch, for every one of these — the same rule the Text box above states.
     * touch() rewrites the panel's innerHTML, which destroys the control being used; on a <select>
     * that closes the dropdown mid-choice, and on the zone box it eats the caret after one letter.
     */
    const bindCfg = (id, apply) => {
      const el = host.querySelector(id);
      if (el) el.onchange = (ev) => { apply(ev.target.value); touchValue(container); };
      return el;
    };
    const wave = host.querySelector('#pWave');
    if (wave) wave.onchange = () => { e.wave = wave.checked; state.dirty = true; paintAll(container); if (e.wave) play(); };
    bindCfg('#pQrEc', (v) => { e.qr_ec = v; });
    // A tracked link fills the encoded text with its short address (views/qr-codes.js).
    /*
     * A code that holds a private address (the dashboard was open at localhost, a LAN IP or a .local
     * name when the link was picked, or one was typed) scans to nothing on a visitor's phone. Same
     * rule as the QR codes page (components/private-host.js).
     */
    const qrWarn = host.querySelector('#pQrPrivate');
    const paintQrWarn = () => {
      if (!qrWarn) return;
      const h = urlHost(s.fields[e.slot]);
      qrWarn.hidden = !(h && isPrivateHost(h));
      qrWarn.textContent = qrWarn.hidden ? '' : t('slides.qr.private_address', { host: h });
    };
    paintQrWarn();
    if (qrWarn) host.querySelector('#pText').addEventListener('input', paintQrWarn);
    const qrLinkSel = host.querySelector('#pQrLink');
    if (qrLinkSel) qrLinkSel.onchange = () => {
      const links = qrLinksCache || [];
      const l = links.find((x) => x.id === qrLinkSel.value);
      if (l) {
        s.fields[e.slot] = qrShortUrl(l);
      } else {
        /*
         * "Not tracked": the code goes back to the link's own destination, so it still opens the
         * same page but no longer counts scans. Matched on the path, so a short address picked at
         * another dashboard address (LAN vs public) is recognised too. Text that is not a short
         * address is left alone — there is nothing to untrack.
         */
        let path = '';
        try { path = new URL(String(s.fields[e.slot] || '')).pathname; } catch (_) { path = ''; }
        const was = path && links.find((x) => x.path === path);
        if (!was) return;
        s.fields[e.slot] = was.target_url || '';
      }
      const textEl = host.querySelector('#pText');
      if (textEl) textEl.value = s.fields[e.slot];
      paintQrWarn();
      touchValue(container);
    };
    if (e.kind === 'qr' && qrLinksCache === null) {
      qrLinksCache = [];
      api.get('/qr-links').then((rows) => { qrLinksCache = Array.isArray(rows) ? rows : []; if (qrLinksCache.length) renderProps(container); }).catch(() => {});
    }
    bindCfg('#pFit', (v) => { e.fit = v; });
    bindCfg('#pQrFg', (v) => { e.qr_fg = v; });
    bindCfg('#pQrBg', (v) => { e.qr_bg = v; });
    bindCfg('#pFmt', (v) => { if (e.kind === 'clock') e.clock_format = v; else e.date_format = v; });
    bindCfg('#pTz', (v) => { e.tz = v.trim(); });
    bindCfg('#pLoc', (v) => { e.locale = v.trim(); });
    bindCfg('#pTarget', (v) => {
      /*
       * ⚠️ STORED AS EPOCH MILLISECONDS. A datetime-local input yields a string with no zone, so
       * keeping it verbatim would mean the countdown resolved against whatever zone the PANEL is
       * in — the same poster ending at different moments in two buildings. Date.parse of a
       * zoneless string uses the AUTHOR's zone here, which is the one they meant.
       */
      const ms = Date.parse(v);
      e.target = Number.isFinite(ms) ? ms : null;
    });
    if (host.querySelector('#pImg')) {
      // A select is not a control you are mid-drag on, and swapping the photo changes nothing else
      // in this panel, so keep the control intact. Snap a freshly added (or already matched) box to
      // the picked asset's natural aspect ratio so new photos do not land cropped in a fixed box.
      host.querySelector('#pImg').onchange = (ev) => {
        const prevId = e.content_id || null;
        e.content_id = ev.target.value || null;
        pendingAutoFit.delete(e);
        if (e.content_id && !e.content_ds && shouldAutoFit(e, prevId)) {
          const dims = mediaDims(e.content_id);
          if (dims) snapBoxToDims(e, dims.width, dims.height);
          else queueAutoFit(e);
        }
        touchValue(container);
      };
    }
    // #940: photo from a data source field. Switching rebuilds the panel (the field row appears).
    if (host.querySelector('#pImgSrc')) {
      host.querySelector('#pImgSrc').onchange = (ev) => {
        if (ev.target.value === 'ds') {
          const tag = e.content_ds || firstDsTag();
          if (!tag) { showToast(`${t('slides.ds_image.no_source')} ${dsTextHint()}`, 'error'); ev.target.value = 'library'; return; }
          e.content_ds = tag;
          if (shouldAutoFit(e, e.content_id || null)) queueAutoFit(e);
        } else {
          delete e.content_ds;
          pendingAutoFit.delete(e);
        }
        state.dirty = true; paintAll(container);
      };
    }
    if (host.querySelector('#pImgDs')) {
      host.querySelector('#pImgDs').onchange = (ev) => {
        if (ev.target.value) {
          e.content_ds = ev.target.value;
          if (shouldAutoFit(e, null)) queueAutoFit(e);
        }
        state.dirty = true; paintAll(container);
      };
    }
    host.querySelector('#pFwd').onclick = () => applyOrder(container, 'forward');
    host.querySelector('#pDel').onclick = () => deleteSelection(container);
    return;
  }

  if (state.tab === 'style') {
    const st = e.style;
    // A panel's gradient as the renderer will read it, or null for a solid fill (and every non-panel).
    const grad = e.kind === 'box' ? normalizeGradient(st.gradient) : null;
    const grp = (legend, inner) => `<div class="sl-group"><p class="sl-legend">${legend}</p>${inner}</div>`;
    /*
     * ⚠️ A SLIDER *AND* A NUMBER BOX FOR EVERY VALUE. Dragging is for finding a look; typing is for
     * matching one. A 290px panel gives a slider about 100px of travel, so "x = 64%" is roughly the
     * best you can do by dragging — which is fine until two slides need the same margin and you
     * cannot say so.
     */
    const pair = (label, id, min, max, step, v, unit) => `
      <div class="sl-row"><label for="${id}">${label}</label>
        <div class="sl-slide">
          <input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${v}">
          <input type="number" class="sl-num" id="${id}n" min="${min}" max="${max}" step="${step}"
                 value="${(+v).toFixed(step < 1 ? 2 : 0)}" aria-label="${unit ? tHtml('slides.props.in_unit', { label, unit: esc(unit) }) : label}">
        </div></div>`;

    // security-ok(dom-html-sink): labels are esc(t()) or the literals X/Y, values are esc()'d or numbers from the normalised deck, aria text goes through tHtml
    host.innerHTML =
      grp(esc(t('slides.props.position_size')),
        pair('X', 'pX', -20, 110, 1, boxOf(e).x, '%')
        + pair('Y', 'pY', -20, 110, 1, boxOf(e).y, '%')
        + pair(esc(t('slides.props.width')), 'pW', 1, 120, 1, boxOf(e).w, '%')
        + (boxOf(e).h != null ? pair(esc(t('slides.props.height')), 'pH', 0.2, 110, 0.2, boxOf(e).h, '%') : '')
        + (KEEP_ASPECT_KINDS.includes(e.kind) && boxOf(e).h != null && (e.content_id || e.content_ds)
          ? `<div class="sl-row"><button type="button" class="btn btn-secondary btn-sm" id="pMatchAspect" style="grid-column:1/-1">${esc(t('slides.edit.match_aspect'))}</button></div>`
          : '')
        // #1093: in an extra layout, put this element back where the main layout has it.
        + (shapeOverride(e, false) ? `<div class="sl-row"><button type="button" class="btn btn-secondary btn-sm" id="pShapeReset">${esc(t('slides.shapes.reset_element'))}</button></div>` : ''))

      + (GLYPH_KINDS.includes(e.kind) ? grp(esc(t('slides.props.type')),
          `<div class="sl-row"><label for="pFont">${esc(t('slides.props.font'))}</label>
             <select class="input" id="pFont">${FONT_CATALOGUE.map((f) =>
               `<option value="${esc(f.id)}" ${f.id === resolveFont(st.font) ? 'selected' : ''}>${
                 esc(f.label)} — ${esc(f.role)}</option>`).join('')}</select></div>`
          + `<p class="sl-note">${esc((FONT_CATALOGUE.find((f) => f.id === resolveFont(st.font)) || {}).note || '')}
               <button class="sl-link" id="pUpFont">${esc(t('slides.props.upload_font'))}</button>
               <input type="file" id="pFontFile" accept=".woff2,.woff,.ttf,.otf,font/*" hidden>
               <span id="pFontMsg"></span></p>`
          + pair(esc(t('slides.props.size')), 'pSize', 0.5, 30, 0.2, st.size_cqw, '')
          + (isUploadedFont(st.font)
              // ⚠️ Hidden rather than shown-and-ignored: an uploaded face ships at one weight, so
              // offering 400–800 would be a control that silently does nothing.
              ? `<p class="sl-note">${esc(t('slides.props.uploaded_font_note'))}</p>`
              : `<div class="sl-row"><label>${esc(t('slides.props.weight'))}</label><div class="sl-seg">${
                  [400, 600, 700, 800].map((w) =>
                    `<button data-w="${w}" aria-pressed="${w === st.weight}">${w}</button>`).join('')}</div></div>`)
          + `<div class="sl-row"><label>${esc(t('slides.props.align'))}</label><div class="sl-seg">${
              ['left', 'center', 'right'].map((a) =>
                `<button data-a="${a}" aria-pressed="${a === st.align}">${esc(t(`slides.props.align_${a}`))}</button>`).join('')}</div></div>`)
        : '')

      + grp(esc(t('slides.props.appearance')),
        /*
         * Panels only, like Corner. The fill type adds and removes rows, so choosing it rebuilds
         * the panel (a button is not a control anybody is mid-drag on); every value in it is a
         * touchValue, exactly like the rows below. It comes first, so the rows read in order:
         * fill, start colour, end colour.
         */
        (e.kind === 'box'
          ? `<div class="sl-row"><label>${esc(t('slides.props.fill'))}</label><div class="sl-seg">${
              [['solid', 'slides.props.fill_solid'], ['linear', 'slides.props.fill_linear'], ['radial', 'slides.props.fill_radial']]
                .map(([v, k]) => `<button data-fill="${v}" aria-pressed="${(grad ? grad.type : 'solid') === v}">${esc(t(k))}</button>`)
                .join('')}</div></div>`
          : '')
        + (grad
          ? `<div class="sl-row"><label for="pColor">${esc(t('slides.props.start_colour'))}</label>
               <input type="color" class="sl-colour" id="pColor" value="${esc(st.color)}"></div>`
            + `<div class="sl-row"><label for="pGradColor">${esc(t('slides.props.end_colour'))}</label>
               <input type="color" class="sl-colour" id="pGradColor" value="${esc(grad.color)}"></div>`
            + (grad.type === 'linear' ? pair(esc(t('slides.props.angle')), 'pGradAng', 0, 359, 1, grad.angle, '°') : '')
            + pair(esc(t('slides.props.start_opacity')), 'pGradA1', 0, 1, 0.05, grad.from, '')
            + pair(esc(t('slides.props.end_opacity')), 'pGradA2', 0, 1, 0.05, grad.to, '')
            + `<p class="sl-note">${esc(t('slides.props.fill_note'))}</p>`
          : `<div class="sl-row"><label for="pColor">${esc(t('slides.props.colour'))}</label>
               <input type="color" class="sl-colour" id="pColor" value="${esc(st.color)}"></div>`)
        + ((e.kind === 'image' || e.kind === 'video' || e.kind === 'box') ? pair(esc(t('slides.props.corner')), 'pRad', 0, 12, 0.2, st.radius_cqw || 0, '') : '')
        + pair(esc(t('slides.props.opacity')), 'pOp', 0.1, 1, 0.05, st.opacity == null ? 1 : st.opacity, ''))

      + `<p class="sl-note" style="margin-top:9px">${esc(t('slides.props.sizes_note'))}</p>`;

    /*
     * ⚠️ touchValue, NEVER touch — and the two inputs update EACH OTHER rather than re-rendering.
     * Rebuilding this panel on input destroys the control under the pointer, which is what made
     * every slider here move exactly one step and stop.
     */
    const bindPair = (id, set, decimals) => {
      const r = host.querySelector(`#${id}`);
      const n = host.querySelector(`#${id}n`);
      if (!r || !n) return;
      const apply = (v, from) => {
        const num = Number(v);
        if (!Number.isFinite(num)) return;
        set(num);
        if (from !== 'range') r.value = num;
        if (from !== 'num') n.value = num.toFixed(decimals);
        touchValue(container);
      };
      r.oninput = (ev) => apply(ev.target.value, 'range');
      // `change`, not `input`: on `input` a half-typed "-" or "1." reads as 0 and yanks the element
      // across the stage while somebody is still typing.
      n.onchange = (ev) => apply(ev.target.value, 'num');
    };
    bindPair('pX', (v) => { editBox(e).x = v; }, 0);
    bindPair('pY', (v) => { editBox(e).y = v; }, 0);
    bindPair('pW', (v) => { editBox(e).w = v; }, 0);
    bindPair('pH', (v) => { editBox(e).h = v; }, 1);
    const matchBtn = host.querySelector('#pMatchAspect');
    if (matchBtn) matchBtn.onclick = () => matchSelectedAspect(container, e);
    const shapeReset = host.querySelector('#pShapeReset');
    if (shapeReset) shapeReset.onclick = () => { resetShapeBox(e); touch(container); };
    bindPair('pSize', (v) => { st.size_cqw = v; }, 1);
    bindPair('pRad', (v) => { st.radius_cqw = v; }, 1);
    bindPair('pOp', (v) => { st.opacity = v; }, 2);

    host.querySelector('#pColor').oninput = (ev) => { st.color = ev.target.value; touchValue(container); };

    host.querySelectorAll('[data-fill]').forEach((b) => b.onclick = () => {
      const v = b.dataset.fill;
      if (v === 'solid') delete st.gradient;
      // First switch to a gradient: the panel's own colour fading out downwards — the band over a
      // video that is the usual reason to want one. Linear <-> radial keeps everything else.
      else st.gradient = { ...(st.gradient || { color: st.color, angle: 180, start_opacity: 1, end_opacity: 0 }), type: v };
      touch(container);
    });
    const pGradColor = host.querySelector('#pGradColor');
    if (pGradColor) pGradColor.oninput = (ev) => { st.gradient.color = ev.target.value; touchValue(container); };
    bindPair('pGradAng', (v) => { st.gradient.angle = v; }, 0);
    bindPair('pGradA1', (v) => { st.gradient.start_opacity = v; }, 2);
    bindPair('pGradA2', (v) => { st.gradient.end_opacity = v; }, 2);

    const pFont = host.querySelector('#pFont');
    // The font note and the weight control both depend on which font is chosen, so this one DOES
    // rebuild the panel — a select is not a control you are mid-drag on.
    if (pFont) pFont.onchange = (ev) => { st.font = ev.target.value; state.dirty = true; paintAll(container); };

    host.querySelectorAll('[data-w]').forEach((b) => b.onclick = () => {
      st.weight = +b.dataset.w;
      host.querySelectorAll('[data-w]').forEach((x) => x.setAttribute('aria-pressed', x === b));
      touchValue(container);
    });
    host.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => {
      st.align = b.dataset.a;
      host.querySelectorAll('[data-a]').forEach((x) => x.setAttribute('aria-pressed', x === b));
      touchValue(container);
    });

    const upBtn = host.querySelector('#pUpFont');
    if (upBtn) {
      const file = host.querySelector('#pFontFile');
      const msg = host.querySelector('#pFontMsg');
      upBtn.onclick = () => file.click();
      file.onchange = async (ev) => {
        const f = ev.target.files && ev.target.files[0];
        if (!f) return;
        msg.style.color = 'var(--text-muted)';
        msg.textContent = ` ${t('slides.props.uploading')}`;
        try {
          const fd = new FormData();
          fd.append('font', f);
          fd.append('name', f.name.replace(/\.[a-z0-9]+$/i, ''));
          /*
           * ⚠️ Asked at the point of upload, not buried in settings. This server redistributes the
           * file to every screen showing a slide in it, so "where did this come from" needs an
           * answer somebody can give later.
           */
          const note = (await promptDialog({ label: t('slides.props.font_licence_prompt'), value: '' })) || '';
          fd.append('licence_note', note.slice(0, 300));
          const added = await api.postForm('/fonts', fd);
          FONT_CATALOGUE = FONT_CATALOGUE.concat([added]);
          document.getElementById('stSlideFonts')?.remove();  // rebuild with the new face in it
          ensureFontFaces();
          st.font = added.id;
          touch(container);
          showToast(t('slides.props.font_added', { name: added.label }), 'success');
        } catch (err) {
          msg.style.color = 'var(--danger)';
          msg.textContent = ` ${err.message || t('slides.props.font_upload_failed')}`;
        }
      };
    }
    return;
  }

  // ---------------------------------------------------------------- motion
  const m = e.motion || { animation: 'none', delay: 0, duration: 0.5, easing: 'ease-out' };
  const grpM = (legend, inner) => `<div class="sl-group"><p class="sl-legend">${legend}</p>${inner}</div>`;
  const pairM = (label, id, min, max, step, v, dec) => `
    <div class="sl-row"><label for="${id}">${label}</label>
      <div class="sl-slide">
        <input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${v}">
        <input type="number" class="sl-num" id="${id}n" min="${min}" max="${max}" step="${step}"
               value="${(+v).toFixed(dec)}">
      </div></div>`;

  const none = m.animation === 'none' || !e.motion;
  // The exit: timed from the END of the slide (lead = gone this long before it is replaced), so it
  // follows a length overridden in a playlist. Off unless chosen.
  const x = e.exit || { animation: 'none', lead: 0, duration: 0.5, easing: 'ease-in' };
  const noExit = !hasExit(e);
  const fx = e.text_fx || { type: 'none', spread: 0.5 };
  const optsM = (map, cur) => Object.entries(map).map(([k, key]) =>
    `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(t(key))}</option>`).join('');

  // security-ok(dom-html-sink): labels and option texts are esc(t()), option values are ANIMS/EASES' fixed keys, delay and duration are numbers
  host.innerHTML =
    grpM(esc(t('slides.motion.entrance')),
      `<div class="sl-row"><label for="mAnim">${esc(t('slides.motion.effect'))}</label>
         <select class="input" id="mAnim">${Object.entries(ANIMS).map(([k, key]) =>
           `<option value="${k}" ${k === m.animation ? 'selected' : ''}>${esc(t(key))}</option>`).join('')}</select></div>`
      + (none
        ? `<p class="sl-note">${esc(t('slides.motion.none_note'))}</p>`
        : pairM(esc(t('slides.motion.delay')), 'mDelay', 0, 10, 0.05, m.delay, 2)
          + pairM(esc(t('slides.motion.duration')), 'mDur', 0.1, 5, 0.05, m.duration, 2)
          + `<div class="sl-row"><label for="mEase">${esc(t('slides.motion.easing'))}</label>
               <select class="input" id="mEase">${Object.entries(EASES).map(([k, key]) =>
                 `<option value="${k}" ${k === m.easing ? 'selected' : ''}>${esc(t(key))}</option>`).join('')}</select></div>`))
    + (FX_KINDS.includes(e.kind) ? grpM(esc(t('slides.motion.text_fx')),
      `<div class="sl-row"><label for="mText">${esc(t('slides.motion.effect'))}</label>
         <select class="input" id="mText">${optsM(TEXT_FX, fx.type)}</select></div>`
      + (fx.type === 'none' ? '' : pairM(esc(t('slides.motion.duration')), 'mSpread', 0.1, 10, 0.05, fx.spread, 2))
      + (none && (fx.type === 'letters' || fx.type === 'words')
        ? `<p class="sl-note">${esc(t('slides.motion.text_needs_entrance'))}</p>` : '')) : '')
    + (e.kind === 'image' || e.kind === 'video' ? grpM(esc(t('slides.motion.drift')),
      `<div class="sl-row"><label for="mDrift">${esc(t('slides.motion.effect'))}</label>
         <select class="input" id="mDrift">${optsM(DRIFTS, e.drift || 'none')}</select></div>`) : '')
    + grpM(esc(t('slides.motion.exit')),
      `<div class="sl-row"><label for="xAnim">${esc(t('slides.motion.effect'))}</label>
         <select class="input" id="xAnim">${Object.entries(EXITS).map(([k, key]) =>
           `<option value="${k}" ${k === x.animation ? 'selected' : ''}>${esc(t(key))}</option>`).join('')}</select></div>`
      + (noExit
        ? `<p class="sl-note">${esc(t('slides.motion.exit_none_note'))}</p>`
        : pairM(esc(t('slides.motion.exit_lead')), 'xLead', 0, 30, 0.05, x.lead, 2)
          + pairM(esc(t('slides.motion.duration')), 'xDur', 0.05, 10, 0.05, x.duration, 2)
          + `<div class="sl-row"><label for="xEase">${esc(t('slides.motion.easing'))}</label>
               <select class="input" id="xEase">${Object.entries(EASES).map(([k, key]) =>
                 `<option value="${k}" ${k === x.easing ? 'selected' : ''}>${esc(t(key))}</option>`).join('')}</select></div>`
          + `<p class="sl-note">${esc(t('slides.motion.exit_note'))}</p>`
          + `<button class="btn btn-secondary btn-sm" id="xPlay" type="button">${esc(t('slides.play_exit'))}</button>`))
    + grpM(esc(t('slides.motion.timing')), `<div id="mTimeline"></div>`);

  renderMiniTimeline(container);

  host.querySelector('#mAnim').onchange = (ev) => {
    // Structural for this panel: choosing "None" removes the delay, duration and easing rows.
    e.motion = ev.target.value === 'none' ? null : { ...m, animation: ev.target.value };
    state.dirty = true; paintAll(container); play();
  };

  /*
   * ⚠️ touchValue, and the timeline redrawn by hand — NOT a panel rebuild.
   *
   * This tab had exactly the bug the Style tab had: every slider called touch(), which repaints the
   * props panel and replaces the innerHTML of the control being dragged. The slider died on its
   * first input event, so delay and duration each moved one step and stopped.
   *
   * Only the timeline needs redrawing as a value changes, and it is a separate element, so it can
   * be replaced without touching the inputs.
   */
  const bindMotion = (id, key, dec) => {
    const r = host.querySelector(`#${id}`);
    const n = host.querySelector(`#${id}n`);
    if (!r || !n) return;
    const apply = (v, from) => {
      const num = Number(v);
      if (!Number.isFinite(num)) return;
      if (!e.motion) e.motion = { ...m };
      e.motion[key] = num;
      if (from !== 'range') r.value = num;
      if (from !== 'num') n.value = num.toFixed(dec);
      touchValue(container);
      renderMiniTimeline(container);
    };
    r.oninput = (ev) => apply(ev.target.value, 'range');
    n.onchange = (ev) => apply(ev.target.value, 'num');
    // ⚠️ `change` fires on RELEASE, so the entrance replays once you have finished choosing rather
    // than restarting on every pixel of the drag.
    r.onchange = () => play();
  };
  bindMotion('mDelay', 'delay', 2);
  bindMotion('mDur', 'duration', 2);

  const mText = host.querySelector('#mText');
  if (mText) mText.onchange = (ev) => {
    const type = ev.target.value;
    if (type === 'none') delete e.text_fx;
    else e.text_fx = { type, spread: { count: 1.2, wheel: 5 }[type] || (e.text_fx && ['letters', 'words'].includes(e.text_fx.type) ? e.text_fx.spread : 0.5) };
    state.dirty = true; paintAll(container); play();
  };
  const sR = host.querySelector('#mSpread'), sN = host.querySelector('#mSpreadn');
  if (sR && sN) {
    const apply = (v, other) => {
      const num = Math.min(10, Math.max(0.1, Number(v)));
      if (!Number.isFinite(num) || !e.text_fx) return;
      e.text_fx.spread = num;
      other.value = other === sN ? num.toFixed(2) : num;
      touchValue(container); renderMiniTimeline(container);
    };
    sR.oninput = () => apply(sR.value, sN);
    sR.onchange = () => play();
    sN.onchange = () => { apply(sN.value, sR); play(); };
  }
  const mDrift = host.querySelector('#mDrift');
  if (mDrift) mDrift.onchange = (ev) => {
    if (ev.target.value === 'none') delete e.drift; else e.drift = ev.target.value;
    state.dirty = true; paintAll(container); play();
  };

  host.querySelector('#xAnim').onchange = (ev) => {
    e.exit = ev.target.value === 'none' ? null : { ...x, animation: ev.target.value };
    state.dirty = true; paintAll(container); if (e.exit) playExit();
  };
  const bindExit = (id, key, dec) => {
    const r = host.querySelector(`#${id}`);
    const n = host.querySelector(`#${id}n`);
    if (!r || !n) return;
    const apply = (v, from) => {
      // Typed into the number box: empty or junk keeps the old value, anything else is held to the
      // slider's own range (the server clamps again on save; the preview should not show nonsense).
      if (String(v).trim() === '' || !e.exit) { n.value = e.exit ? Number(e.exit[key]).toFixed(dec) : n.value; return; }
      let num = Number(v);
      if (!Number.isFinite(num)) { n.value = Number(e.exit[key]).toFixed(dec); return; }
      num = Math.min(Number(r.max), Math.max(Number(r.min), num));
      e.exit[key] = num;
      if (from !== 'range') r.value = num;
      if (from !== 'num') n.value = num.toFixed(dec);
      touchValue(container);
      renderMiniTimeline(container);
    };
    r.oninput = (ev) => apply(ev.target.value, 'range');
    n.onchange = (ev) => apply(ev.target.value, 'num');
    if (key === 'duration') r.onchange = () => playExit();
  };
  bindExit('xLead', 'lead', 2);
  bindExit('xDur', 'duration', 2);
  const xEase = host.querySelector('#xEase');
  if (xEase) xEase.onchange = (ev) => { if (e.exit) { e.exit.easing = ev.target.value; touchValue(container); playExit(); } };
  const xPlay = host.querySelector('#xPlay');
  if (xPlay) xPlay.onclick = () => playExit();

  const mEase = host.querySelector('#mEase');
  if (mEase) mEase.onchange = (ev) => {
    if (!e.motion) e.motion = { ...m };
    e.motion.easing = ev.target.value;
    touchValue(container); play();
  };
}

/*
 * Where this element's entrance sits against the slide's dwell, with the others behind it.
 *
 * ⚠️ THE ONE THING A MOTION PANEL HAS TO SHOW. Delay and duration are meaningless in isolation: a
 * 0.8s delay is fine on a ten-second slide and is most of a two-second one, and an element that
 * settles after the slide is replaced reads on a wall as text that never arrives. The numbers alone
 * cannot tell you that; the picture can.
 *
 * The other elements are drawn too, because motion is choreography — you are choosing when THIS
 * element lands relative to the ones around it, not in a vacuum.
 */
/*
 * Interactive slides: "When tapped" for one element (server lib/slide-tap.js). Open a web page over
 * the slide, show another slide of this deck, or go back to where the visitor started. Stored as
 * e.tap only when set; the server checks every value again.
 */
function renderTapPanel(host, e, s, container) {
  const tap = e.tap || null;
  const action = tap ? tap.action : '';
  const others = ((state.deck && state.deck.doc && state.deck.doc.slides) || []).filter((x) => x.id !== s.id);
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
  const box = document.createElement('div');
  box.className = 'sl-group';
  // security-ok(dom-html-sink): labels are esc(t()), slide names and the URL are esc()'d, option values are fixed words or slide ids
  box.innerHTML = `<p class="sl-legend">${esc(t('slides.tap.title'))}</p>
    <div class="sl-row"><label for="tAction">${esc(t('slides.tap.action'))}</label>
      <select class="input" id="tAction">${opt('', t('slides.tap.none'), action)}${opt('url', t('slides.tap.url'), action)}${opt('slide', t('slides.tap.slide'), action)}${opt('back', t('slides.tap.back'), action)}</select></div>
    ${action === 'url' ? `<div class="sl-row"><label for="tUrl">${esc(t('slides.tap.address'))}</label>
      <input class="input" id="tUrl" type="url" placeholder="https://" value="${esc(tap.url || '')}"></div>` : ''}
    ${action === 'slide' ? `<div class="sl-row"><label for="tSlide">${esc(t('slides.tap.which'))}</label>
      <select class="input" id="tSlide">${others.map((x) => opt(x.id, x.name || x.id, tap.slide)).join('')}</select></div>` : ''}
    <p class="sl-note">${esc(t(s.template.interactive ? 'slides.tap.note' : 'slides.tap.note_not_waiting'))}</p>`;
  host.appendChild(box);
  box.querySelector('#tAction').onchange = (ev) => {
    const a = ev.target.value;
    if (!a) delete e.tap;
    else if (a === 'url') e.tap = { action: 'url', url: (tap && tap.url) || '' };
    else if (a === 'slide') e.tap = { action: 'slide', slide: others[0] ? others[0].id : '' };
    else e.tap = { action: 'back' };
    touch(container);
  };
  const url = box.querySelector('#tUrl');
  if (url) url.oninput = (ev) => { e.tap = { action: 'url', url: ev.target.value.trim() }; touchValue(container); };
  const sl = box.querySelector('#tSlide');
  if (sl) sl.onchange = (ev) => { e.tap = { action: 'slide', slide: ev.target.value }; touchValue(container); };
}

function renderMiniTimeline(container) {
  const host = container.querySelector('#mTimeline');
  const s = slide();
  if (!host || !s) return;

  const els = elementsOf(s);
  const endOf = entranceEnd;
  const settle = els.reduce((mx, x) => Math.max(mx, endOf(x)), 0);
  const span = Math.max(s.dwell_sec, settle) * 1.02 || 1;
  const dwellPct = (s.dwell_sec / span) * 100;

  const rows = els.map((x, i) => {
    const sel = i === state.ei;
    const anim = x.motion && x.motion.animation !== 'none';
    const left = anim ? (x.motion.delay / span) * 100 : 0;
    const width = anim ? Math.max(((endOf(x) - x.motion.delay) / span) * 100, 1) : 100;
    const over = anim && endOf(x) > s.dwell_sec + 0.001;
    const bg = !anim ? 'var(--border)' : over ? 'var(--danger)' : (sel ? 'var(--primary)' : 'var(--text-muted)');
    return `<div style="position:relative;height:${sel ? 11 : 7}px;margin-bottom:3px;
              background:var(--bg-hover,rgba(127,127,127,.14));border-radius:2px">
        <div style="position:absolute;top:0;bottom:0;left:${left}%;width:${width}%;
             background:${bg};border-radius:2px;opacity:${anim ? (sel ? 1 : .55) : .35}"></div>
        ${hasExit(x) ? (() => {
          // The exit, where the screen plays it: ending `lead` before the cut, never before its
          // entrance landed. Hatched, so it reads as leaving rather than arriving. Red when it does
          // not fit, which on a screen means it is skipped: the player's own test (entrance landed +
          // exit + lead within the dwell, as exitFitOf), so the bar and the warning text agree.
          const xStart = Math.max(endOf(x), s.dwell_sec - x.exit.lead - x.exit.duration);
          const fits = endOf(x) + x.exit.duration + x.exit.lead <= s.dwell_sec + 0.001;
          return `<div style="position:absolute;top:0;bottom:0;left:${(xStart / span) * 100}%;
             width:${Math.max((x.exit.duration / span) * 100, 1)}%;border-radius:2px;opacity:${sel ? 1 : .55};
             background:repeating-linear-gradient(135deg,${fits ? (sel ? 'var(--primary)' : 'var(--text-muted)') : 'var(--danger)'} 0 3px,transparent 3px 5px)"></div>`;
        })() : ''}
        ${dwellPct < 99.5 ? `<div style="position:absolute;top:-2px;bottom:-2px;left:${dwellPct}%;
             width:2px;background:var(--danger)"></div>` : ''}
      </div>`;
  }).join('');
  const exitFit = exitFitOf(s);

  const mine = els[state.ei];
  const mineEnd = mine ? endOf(mine) : 0;
  const overruns = els.filter((x) => endOf(x) > s.dwell_sec + 0.001).length;

  const secs = (v) => `<strong>${esc(v)}s</strong>`;
  // security-ok(dom-html-sink): rows are fixed markup with computed numbers; the sentence is tHtml/esc(t())/esc(tn()) with only secs() markup, which esc()s its number
  host.innerHTML = rows + `<p class="sl-note" style="margin-top:6px">${
    mine && mine.motion && mine.motion.animation !== 'none'
      ? tHtml('slides.motion.lands_at', { time: secs(mineEnd.toFixed(2)) })
      : esc(t('slides.motion.from_start'))}
    ${settle > 0
      ? tHtml('slides.motion.replaced_settled', { dwell: secs(s.dwell_sec), settle: secs(settle.toFixed(2)) })
      : tHtml('slides.motion.replaced_at', { dwell: secs(s.dwell_sec) })}${
      // ⚠️ The warning an operator needs when motion outlives its slide (slides.motion.overrun:
      // "… never finish(es) — raise the dwell on the Slide tab").
      overruns ? ` <span style="color:var(--danger)">${esc(tn('slides.motion.overrun', overruns))}</span>` : ''}${
      exitFit > s.dwell_sec + 0.001
        ? ` <span style="color:var(--danger)">${esc(t('slides.motion.exit_overrun', { sec: exitFit.toFixed(2) }))}</span>` : ''}</p>`;
}


/* ============================================================ status, save, publish */

function renderStatus(container) {
  const d = state.deck;
  const total = d.doc.slides.reduce((a, s) => a + s.dwell_sec, 0);
  container.querySelector('#deckStatus').textContent =
    tn('slides.editor.deck_meta', d.doc.slides.length, { sec: total })
    + (state.dirty ? ` · ${t('slides.editor.unsaved_lower')}` : '');

  // Warnings are computed locally so they track the edit, and re-checked by the server on save.
  const warn = d.doc.slides
    .map((s) => ({ s, settle: Math.max(settleOf(s), exitFitOf(s)) }))
    .filter((x) => x.settle > x.s.dwell_sec);
  /*
   * #1277: a slide past the soft line (40) may stutter on a low-power player; one past this
   * server's limit (a deck saved under a higher SLIDE_MAX_ELEMENTS) cannot be saved until it fits.
   */
  const max = maxElements(); const soft = softElements();
  const size = d.doc.slides.map((s) => ({ s, n: elementsOf(s).length })).filter((x) => x.n > soft || x.n > max);
  container.querySelector('#warnBox').innerHTML = (warn.length ? `
    <div class="settings-section" style="border-inline-start:3px solid var(--danger);margin-bottom:12px;padding:10px 13px">
      <strong style="font-size:13px">${esc(t('slides.editor.warn_title'))}</strong>
      <ul style="margin:6px 0 0;padding-inline-start:18px;font-size:12.5px;color:var(--text-muted)">
        ${warn.map((x) => `<li>${esc(t('slides.editor.warn_item', { name: x.s.name, settle: x.settle.toFixed(2), dwell: x.s.dwell_sec }))}</li>`).join('')}
      </ul></div>` : '') + (size.length ? `
    <div class="settings-section" style="border-inline-start:3px solid ${size.some((x) => x.n > max) ? 'var(--danger)' : 'var(--warning)'};margin-bottom:12px;padding:10px 13px">
      <strong style="font-size:13px">${esc(t('slides.editor.large_title'))}</strong>
      <ul style="margin:6px 0 0;padding-inline-start:18px;font-size:12.5px;color:var(--text-muted)">
        ${size.map((x) => `<li>${esc(x.n > max
    ? t('slides.editor.over_item', { name: x.s.name, count: x.n, max })
    : t('slides.editor.large_item', { name: x.s.name, count: x.n }))}</li>`).join('')}
      </ul></div>` : '');
}

/*
 * QA pass 5 fresh-5: someone else saved this deck since it was opened here (the server answered
 * 409 DECK_CHANGED). Resolves 'reload' (load their version, dropping the edits made here),
 * 'overwrite' (save this version over theirs) or null (do nothing yet).
 */
function askDeckConflict() {
  return new Promise((resolve) => {
    let answer = null;
    const d = openDialog({
      title: t('slides.editor.conflict_title'),
      size: 'sm',
      html: `<div class="lib-confirm-text"><p class="lib-dialog-message">${esc(t('slides.editor.conflict_body'))}</p></div>
        <div class="lib-dialog-actions">
          <button type="button" class="btn btn-secondary" data-cancel>${esc(t('common.cancel'))}</button>
          <button type="button" class="btn btn-secondary" data-overwrite>${esc(t('slides.editor.conflict_overwrite'))}</button>
          <button type="button" class="btn btn-primary" data-reload>${esc(t('slides.editor.conflict_reload'))}</button>
        </div>`,
      initialFocus: '[data-reload]',
      onRequestClose: () => { resolve(answer); return true; },
    });
    d.root.querySelector('[data-cancel]').addEventListener('click', () => d.requestClose('cancel'));
    d.root.querySelector('[data-overwrite]').addEventListener('click', () => { answer = 'overwrite'; d.requestClose('confirm'); });
    d.root.querySelector('[data-reload]').addEventListener('click', () => { answer = 'reload'; d.requestClose('confirm'); });
  });
}

async function save(container) {
  if (state.saving) return;
  state.saving = true;
  try {
    const d = state.deck;
    const sent = snapshot();
    let fresh;
    try {
      // base_revision: the version this editor loaded. A newer one on the server is a 409.
      fresh = await api.put(`/slide-decks/${d.id}`, { name: d.name, doc: d.doc, base_revision: d.revision || 0 });
    } catch (e) {
      if (!(e && e.status === 409 && e.code === 'DECK_CHANGED')) throw e;
      const choice = await askDeckConflict();
      if (choice === 'reload') {
        state.deck = await api.get(`/slide-decks/${d.id}`);
        state.dirty = false;
        undoHistory.reset(snapshot());
        paintAll(container);
        showToast(t('slides.editor.conflict_reloaded'), 'info');
        return;
      }
      if (choice !== 'overwrite') return;
      fresh = await api.put(`/slide-decks/${d.id}`, { name: d.name, doc: d.doc, base_revision: e.body && Number.isInteger(e.body.revision) ? e.body.revision : 0 });
    }
    /*
     * ⚠️ EDITED WHILE THE SAVE WAS IN FLIGHT — or mid-drag when it landed: keep the editor's own
     * document. Swapping in the server's copy here would throw the newer edit away, and a drag in
     * progress would go on moving an element that is no longer in the deck.
     */
    if (snapshot() !== sent || gesture) {
      state.deck = { ...fresh, name: d.name, doc: d.doc };
      renderStatus(container);
      showToast(t('slides.editor.saved'), 'success');
      return true;
    }
    state.deck = fresh; state.dirty = false;
    // What the server stored is now the current state, not an edit to undo.
    undoHistory.rebase(snapshot());
    paintAll(container);
    showToast(t('slides.editor.saved'), 'success');
    pollDsImages(container);
    return true;
  } catch (e) {
    showToast(oversizedMessage(e) || e.message || t('slides.editor.save_failed'), 'error', oversizedMessage(e) ? 9000 : 4000);
  } finally { state.saving = false; }
}

async function publish(container) {
  // A save that did not go through (failed, or a conflict left unanswered) does not publish.
  if (state.dirty && !(await save(container))) return;
  // 3.0 accessibility: list errors/warnings first, with "Publish anyway".
  if (!(await confirmAccessibility('slide_deck', state.deck.id))) return;
  try {
    const out = await api.post(`/slide-decks/${state.deck.id}/publish`, {});
    state.deck = out;
    undoHistory.rebase(snapshot());
    paintAll(container);
    const n = out.published ? out.published.slides : state.deck.doc.slides.length;
    // ⚠️ Says what actually happened, including that it is now a playlist — an operator who does not
    // know that has no idea where to go to put these on a screen.
    showToast(tn('slides.editor.published_toast', n), 'success');
  } catch (e) {
    showToast(oversizedMessage(e) || e.message || t('slides.editor.publish_failed'), 'error');
  }
}

/*
 * Generate the CURRENT slide from a sentence.
 *
 * ⚠️ IT REPLACES THE SLIDE, AND SAYS SO BEFORE IT DOES. The server returns a whole {template,
 * fields} pair — layout and words together — so applying it discards whatever was there. Ctrl+Z
 * now brings the old slide back, but the confirmation stays: an operator who does not know that
 * should still not lose a good hand-built slide to a mediocre generated one without being asked. An EMPTY slide (one default
 * element, no words typed) is not worth asking about, so it is replaced without ceremony.
 *
 * ⚠️ THE DECK IS NOT SAVED HERE. The result lands as an unsaved edit like any other, so an operator
 * who dislikes it can navigate away and lose nothing. Generating straight into a save would make
 * the model's output authoritative before anyone had looked at it.
 */
let aiBusy = false;
let aiBgBusy = false;   // an image generation costs money per click; never let two run
let aiLayerBusy = false; // and this one is up to FIVE generations per click
let liveLayer = null;     // the live build of the running job, put back on the stage by renderStage

/*
 * Run a generation as a background job (server/lib/ai-jobs.js) with the live build on the stage.
 *
 * `start()` is the API call with { async: true }. An older server that still answers in one go is
 * taken as it is. While the job runs the slide builds itself over the stage (components/ai-live-
 * build.js); `finish(result)` then applies it exactly as the synchronous answer always was, and
 * the preview is removed only after that, so the finished slide does not jump.
 *
 * `cancelOnLeave`: leaving the editor cancels the job (a slide nobody will receive), or, for a
 * layered slide, leaves it running so its pictures still land in the content library.
 * Resolves the result, or null when it was cancelled or the editor was left.
 */
async function runAiJob(container, { start, cancelOnLeave, say, target }) {
  // The token this job is started with: a cancel sent after a workspace switch must still carry it.
  const token = localStorage.getItem('token');
  let out = await start();
  if (!out || !out.job_id) return out;          // an older server: the answer itself
  const jobId = out.job_id;
  const stage = container.querySelector('#stage');
  const cancelBtn = container.querySelector('#aiCancelBtn');
  let cancelled = false;
  let ended = false;
  // Closing the tab or switching workspace cancels a slide job; a layered one keeps going.
  const untrack = trackJob(jobId, { token, cancelOnLeave });
  /*
   * Only on the slide it is for: the operator can click another slide while this runs. renderStage
   * empties the stage on every repaint, and puts this layer back (liveLayer below) when it belongs.
   */
  const live = createLiveStage({
    host: stage, kind: 'slide', styleFor: (e) => (e && e.box ? styleFor(e) : ''),
    onScreen: () => !target || slide() === target,
  });
  liveLayer = live;
  const onCancel = () => {
    cancelled = true;
    cancelBtn.disabled = true;
    cancelJobWithToken(jobId, token);
  };
  if (cancelBtn) { cancelBtn.hidden = false; cancelBtn.disabled = false; cancelBtn.onclick = onCancel; }
  try {
    const job = await pollJob({
      getJob: api.aiJob, jobId,
      isAlive: () => container.isConnected && !cancelled,
      onUpdate: (j) => { live.apply(j.parts); say(progressText(j.progress, t)); },
    });
    ended = true;
    if (job.status === 'detached') {
      if (!cancelled && cancelOnLeave) cancelJobWithToken(jobId, token);
      if (cancelled) say(t('ai.job.cancelled'));
      return null;
    }
    if (job.status === 'cancelled') { say(t('ai.job.cancelled')); return null; }
    if (job.status !== 'done') throw new Error(job.error || t('slides.ai.failed'));
    out = job.result || {};
    out.__live = live;                            // finish() paints, then the preview goes
    return out;
  } catch (e) {
    // A poll that failed for good: the job would run on, unwatched. Stop it unless it is a layered
    // one, whose pictures still land in the library.
    if (!ended && cancelOnLeave) cancelJobWithToken(jobId, token);
    throw e;
  } finally {
    untrack();
    if (cancelBtn) { cancelBtn.hidden = true; cancelBtn.onclick = null; }
    if (!out || !out.__live) { live.destroy(); if (liveLayer === live) liveLayer = null; }
  }
}

/** Take the preview away once the finished slide has been painted under it. */
function endLive(out) {
  if (out && out.__live) { if (liveLayer === out.__live) liveLayer = null; out.__live.destroy(); delete out.__live; }
}

/*
 * ⚠️ ONE AI JOB AT A TIME IN THE EDITOR. Generate and Generate layers share the Cancel button and the
 * live layer, so while either runs both are disabled (and both flags refuse a second start).
 */
function aiButtonsBusy(container, busy) {
  for (const id of ['#aiGenBtn', '#aiChangeBtn', '#aiLayerBtn']) {
    const b = container.querySelector(id);
    if (b) b.disabled = !!busy;
  }
}
/*
 * The hosted-images picker for the open editor, or null (hosted AI off / not loaded yet). Only the
 * single-image background uses it: layered generation is several images plus a text-model plan,
 * and stays on the workspace's own endpoints in this version.
 */
let hostedCtl = null;

/*
 * Generate a background PICTURE for the slide you are on.
 *
 * ⚠️ SEPARATE FROM aiGenerate ON PURPOSE. That one replaces the whole slide — layout, words,
 * colours — and is destructive enough to confirm first. This only sets a background behind whatever
 * is already there, so it needs no confirmation and must never touch the elements: the common case
 * is "I like this slide, give it a photo".
 */
/* The server saves an AI picture to the content library, so it asks what an upload asks (lib/page-access.js). */
function mayMakePictures() { return canWrite() && !isPageReadonlyNow('content'); }

async function aiGenerateBackground(container) {
  const promptEl = container.querySelector('#aiPrompt');
  const statusEl = container.querySelector('#aiStatus');
  const btn = container.querySelector('#aiBgBtn');
  const prompt = (promptEl.value || '').trim();
  const say = (msg, bad) => {
    statusEl.textContent = msg;
    statusEl.style.color = bad ? 'var(--danger, #e05252)' : 'var(--text-muted)';
  };
  if (!prompt) { say(t('slides.editor.ai_bg_need_prompt'), true); promptEl.focus(); return; }
  if (aiBgBusy) return;                    // single-flight: an image costs money per call
  if (!state.deck.doc.slides.length) { say(t('slides.editor.add_slide_first'), true); return; }

  /*
   * ⚠️ REMEMBER WHICH SLIDE THIS WAS FOR. Generation takes tens of seconds and the operator can
   * click another slide meanwhile; applying to state.si on return would drop the picture onto
   * whatever they happen to be looking at. Resolved by identity afterwards, the same way
   * aiGenerate relocates its target.
   */
  const target = state.deck.doc.slides[state.si];

  aiBgBusy = true;
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = t('slides.ai.working');
  say(t('slides.editor.ai_bg_working'));
  try {
    /*
     * ⚠️ ASK FOR THE DECK'S SHAPE, not a fixed 16:9. A portrait deck given a landscape background
     * crops to a centre band, which is exactly the complaint that made xAI's aspect_ratio matter
     * in the first place — repeating it locally would be worse, because here we know the answer.
     */
    let out;
    if (hostedCtl && hostedCtl.isHosted()) {
      // Confirms the exact cost first; null = the user declined or was sent to buy credits.
      out = await hostedCtl.generate(prompt, aspectPixels());
      if (!out) { say(''); return; }
    } else {
      out = await api.aiGenerateBackground(prompt, aspectPixels());
    }
    if (!out || !out.content_id) throw new Error(t('slides.editor.ai_no_image'));
    const idx = state.deck.doc.slides.indexOf(target);
    if (idx < 0) { say(t('slides.editor.ai_slide_gone'), true); return; }
    target.template = target.template || {};
    target.template.background_content_id = out.content_id;
    /*
     * ⚠️ REFRESH THE CONTENT INDEX, or the picture is invisible. contentUrl() resolves an id
     * against state.contentIndex — a list cached when the editor opened — so a file created a
     * moment ago is not in it and the lookup returns null. The slide would carry a correct
     * background_content_id, save it, publish it, and show a blank stage the whole time: right
     * data, and an editor that cannot see it. The dropdowns in the Slide tab read the same list,
     * so they would not offer it either.
     */
    await loadContent();
    // The refresh replaced the index, which drops the files this deck uses beyond the list (#1068).
    loadDeckContent(container).catch(() => {});
    /*
     * A readable default scrim. Text sits over this, and a photo at full brightness behind pale
     * type is the single most common way a generated background makes a slide unreadable — the
     * operator can take it back to 0 in the Slide tab if they want the picture untouched.
     */
    if (!(target.template.background_dim > 0)) target.template.background_dim = 0.35;
    touch(container);
    /*
     * ⚠️ paintAll, NOT render(). render() is this MODULE'S VIEW ENTRY POINT — it replaces
     * container.innerHTML with the deck LIST. Calling it here set the background on the model,
     * marked the deck dirty, then destroyed the editor and threw the unsaved change away: the
     * operator saw "it generated something but nothing happened to my slide", and the Generate
     * button they clicked next belonged to a view that no longer existed. One wrong function name,
     * two symptoms, and the half-committed state made it look like two separate bugs.
     */
    paintAll(container);
    say(out.credits_spent ? t('slides.editor.ai_bg_done_credits', { spent: out.credits_spent, balance: out.balance }) : t('slides.editor.ai_bg_done'));
  } catch (e) {
    say(String((e && e.message) || e).slice(0, 200), true);
  } finally {
    aiBgBusy = false;
    btn.disabled = false;
    btn.textContent = label;
  }
}

/*
 * A background plus cut-out objects, each landing as its own element with its own entrance.
 *
 * ⚠️ THE EXPENSIVE ONE. A press is one generation for the background and one per object, all on the
 * operator's metered endpoint, so this is single-flight on its own flag and says what it is about
 * to spend before it spends it.
 */
async function aiGenerateLayered(container) {
  const promptEl = container.querySelector('#aiPrompt');
  const statusEl = container.querySelector('#aiStatus');
  const btn = container.querySelector('#aiLayerBtn');
  const prompt = (promptEl.value || '').trim();
  const say = (msg, bad) => {
    statusEl.textContent = msg;
    statusEl.style.color = bad ? 'var(--danger, #e05252)' : 'var(--text-muted)';
  };
  if (!prompt) { say(t('slides.editor.ai_layers_need_prompt'), true); promptEl.focus(); return; }
  if (aiLayerBusy || aiBusy) return;
  if (!state.deck.doc.slides.length) { say(t('slides.editor.add_slide_first'), true); return; }

  const OBJECTS = 3;
  /*
   * ⚠️ ASKED, NOT ASSUMED. Every other button here costs at most one generation; this one costs
   * four and replaces the whole slide. Both of those are surprises worth one click to avoid.
   */
  if (!(await confirmDialog({ message: t('slides.editor.ai_layers_confirm', { n: OBJECTS + 1 }) }))) return;

  // Same identity trick as the background button: this takes a minute and the operator can move.
  const target = state.deck.doc.slides[state.si];

  aiLayerBusy = true;
  aiButtonsBusy(container, true);
  const label = btn.textContent;
  btn.textContent = t('slides.ai.working');
  say(t('slides.editor.ai_layers_working', { n: OBJECTS + 1 }));
  let out = null;
  try {
    /*
     * In the background (it takes minutes, well past a proxy's 100 s), building itself on the stage.
     * Leaving the editor does NOT cancel it: the pictures it makes land in the content library.
     */
    out = await runAiJob(container, {
      start: () => api.aiGenerateLayered(prompt, aspectPixels(), OBJECTS, { async: true }),
      cancelOnLeave: false, say, target,
    });
    if (out === null) return;
    if (!out || !out.template) throw new Error(t('slides.editor.ai_nothing'));
    const idx = state.deck.doc.slides.indexOf(target);
    if (idx < 0) { say(t('slides.editor.ai_slide_gone'), true); return; }
    target.template = out.template;
    target.fields = out.fields || {};
    // The new cut-outs are content created seconds ago, so the cached index cannot resolve them and
    // every layer would render as an empty placeholder. Same trap as the background button.
    await loadContent();
    loadDeckContent(container).catch(() => {});   // and bring back the deck's files beyond the list
    touch(container);
    paintAll(container);
    /*
     * ⚠️ SAY WHAT DID NOT ARRIVE. An object whose backdrop came back as a gradient is refused
     * server-side rather than laid on as a torn cut-out — so the operator can get four layers, or
     * two, and the difference must not be something they have to notice for themselves.
     */
    const short = out.generated === out.requested
      ? t('slides.editor.ai_layers_built', { n: out.generated })
      : t('slides.editor.ai_layers_built_some', { n: out.generated, total: out.requested });
    say(out.notes && out.notes.length ? `${short} ${out.notes[0]}` : short, out.generated < out.requested);
  } catch (e) {
    say(String((e && e.message) || e).slice(0, 200), true);
  } finally {
    endLive(out);
    aiLayerBusy = false;
    aiButtonsBusy(container, false);
    btn.textContent = label;
  }
}

/*
 * "Make the headline bigger" (#1342): the AI changes the slide that is there. The server answers with a short list of changes
 * (server/lib/ai-refine.js); everything it does not name stays as it is. The change is on the canvas at once, and one press
 * takes it back. Nothing is saved until Save. Earlier requests about the same slide go along, so "a bit more" works.
 */
let aiChanged = null;                        // { after }: the document right after the last AI change, for its own Undo button
let aiTurns = { key: null, list: [] };
function showAiUndo(container) {
  const b = container.querySelector('#aiUndoBtn');
  if (aiChanged && (!state.deck || aiChanged.after !== snapshot())) aiChanged = null;      // edited since: the editor's own Undo is the right one now
  if (b) b.hidden = !aiChanged;
}
function applyAiChanges(s, c) {
  const els = elementsOf(s), LOOK = { size: 'size_cqw', weight: 'weight', align: 'align', color: 'color', opacity: 'opacity' };
  const look = (e, o) => {
    e.style = e.style || {};
    for (const k of Object.keys(LOOK)) if (o[k] !== undefined) e.style[LOOK[k]] = o[k];
    if (o.color && e.style.gradient) e.style.gradient.color = o.color;
  };
  for (const o of c.edits || []) {
    const e = els.find((x) => x.slot === o.id);
    if (!e) continue;                          // deleted while the AI was working
    if (['x', 'y', 'w', 'h'].some((k) => o[k] !== undefined)) { const b = editBox(e); for (const k of ['x', 'y', 'w', 'h']) if (o[k] !== undefined) b[k] = o[k]; }
    look(e, o);
    if (o.text !== undefined) s.fields[e.slot] = o.text;
  }
  for (const id of c.remove || []) { const i = els.findIndex((x) => x.slot === id); if (i >= 0) { els.splice(i, 1); delete s.fields[id]; } }
  for (const o of c.add || []) {
    if (els.length >= maxElements()) break;
    const e = newElement(o.kind);
    for (const k of ['x', 'y', 'w', 'h']) if (o[k] !== undefined) e.box[k] = o[k];
    look(e, o);
    if (o.text !== undefined) s.fields[e.slot] = o.text;
    // A new panel goes behind the words, not over them.
    const words = o.kind === 'box' ? els.findIndex((x) => TEXT_KINDS.includes(x.kind)) : -1;
    if (words >= 0) els.splice(words, 0, e); else els.push(e);
  }
  if (c.background) { s.template.background = c.background; }
  pruneGroups(els);
}
async function aiChange(container) {
  if (aiBusy || aiLayerBusy) return;
  const promptEl = container.querySelector('#aiPrompt'), statusEl = container.querySelector('#aiStatus'), btn = container.querySelector('#aiChangeBtn');
  const say = (msg, bad) => { statusEl.textContent = msg || ''; statusEl.style.color = bad ? '#ff6b6b' : 'var(--text-muted)'; };
  const prompt = (promptEl.value || '').trim(), s = slide();
  if (!prompt) { say(t('slides.ai.need_change'), true); promptEl.focus(); return; }
  if (!s || !elementsOf(s).length) { say(t('slides.ai.nothing_to_change'), true); return; }
  const deckId = state.deck.id, shape = activeShape(), key = `${deckId}/${s.id}`;
  if (aiTurns.key !== key) aiTurns = { key, list: [] };
  const els = elementsOf(s), view = {
    template: { background: s.template.background, elements: els.map((e) => ({ slot: e.slot, kind: e.kind, box: boxOf(e), style: e.style })) },
    fields: Object.fromEntries(els.filter((e) => TEXT_KINDS.includes(e.kind)).map((e) => [e.slot, (s.fields || {})[e.slot] || ''])),
  };
  aiBusy = true;
  aiButtonsBusy(container, true);
  say('');
  let out = null;
  try {
    out = await runAiJob(container, {
      start: () => api.aiRefineSlide({ prompt, slide: view, history: aiTurns.list, selected: selection().map((i) => els[i] && els[i].slot).filter(Boolean), ...canvasPixels() }, { async: true }),
      cancelOnLeave: true, say, target: s,
    });
    if (out === null) return;
    // The same rule as Generate: a change is for the slide and layout it was asked about, or for none.
    if (!state.deck || state.deck.id !== deckId) return;
    const cur = slide();
    if (!cur || cur.id !== s.id || activeShape() !== shape) { say(t('slides.ai.moved_on'), true); return; }
    applyAiChanges(cur, out);
    select([], elementsOf(cur).length ? Math.min(Math.max(state.ei, 0), elementsOf(cur).length - 1) : -1);
    touch(container);
    aiChanged = { after: snapshot() };
    showAiUndo(container);
    aiTurns.list = [...aiTurns.list, { request: prompt, reply: out.reply || '' }].slice(-4);
    if (promptEl.value.trim() === prompt) promptEl.value = '';
    say([out.reply || t('slides.ai.changed', { n: out.count }), ...(out.notes || [])].join(' '));
  } catch (err) {
    say((err && err.message) || t('slides.ai.failed'), true);
  } finally {
    endLive(out);
    aiBusy = false;
    aiButtonsBusy(container, false);
  }
}

async function aiGenerate(container) {
  /*
   * ⚠️ ONE AT A TIME, AND THE FLAG IS NOT btn.disabled. A disabled button ignores clicks but the
   * Enter binding calls this directly, and key auto-repeat fires it continuously — so a held Enter
   * launched one 180-second request per repeat. It also corrupted the button permanently: the
   * second call read `label` from the DOM AFTER the first had set it to "Generating…", so `finally`
   * restored that as the resting text for ever.
   */
  if (aiBusy || aiLayerBusy) return;
  const promptEl = container.querySelector('#aiPrompt');
  const statusEl = container.querySelector('#aiStatus');
  const btn = container.querySelector('#aiGenBtn');
  const prompt = (promptEl.value || '').trim();
  const say = (msg, bad) => {
    statusEl.textContent = msg || '';
    statusEl.style.color = bad ? '#ff6b6b' : 'var(--text-muted)';
  };
  if (!prompt) { say(t('slides.ai.need_prompt'), true); promptEl.focus(); return; }

  /*
   * ⚠️ A DECK CAN HAVE NO SLIDES, and this used to return silently when it did — a Generate button
   * that does nothing, on the one occasion (an empty deck) when generating is most obviously what
   * you want. A deck created through the API carries no slides at all unless a doc is supplied, so
   * this is a reachable state and not a theoretical one. Make the slide, then fill it.
   */
  if (!slide()) {
    state.deck.doc.slides.push(newSlide(t('slides.editor.slide_n', { n: state.deck.doc.slides.length + 1 })));
    state.si = state.deck.doc.slides.length - 1;
    state.ei = 0; state.sel = [];
    /*
     * ⚠️ MARKED AND PAINTED BEFORE THE REQUEST, NOT AFTER. Without this the strip and the header
     * describe the old empty deck for the whole generation, and if the generation then FAILS the
     * slide stays in the document with dirty still false — invisible, unwarned, and swept into
     * whatever save happens next.
     */
    touch(container);
  }
  const s = slide();
  const untouched = elementsOf(s).length <= 1
    && Object.values(s.fields || {}).every((v) => !String(v || '').trim() || String(v) === 'New slide' || String(v) === t('slides.editor.new_slide_text'));
  if (!untouched && !(await confirmDialog({ message: t('slides.ai.replace_warn'), danger: true }))) return;

  aiBusy = true;
  aiButtonsBusy(container, true);
  btn.textContent = t('slides.ai.working');
  say('');
  /* The slide is identified by ID, not by object, for the re-check after the await below. */
  const targetId = s.id;
  const targetDeckId = state.deck && state.deck.id;
  let out = null;
  try {
    // In the background, building itself on the stage; leaving the editor cancels it.
    out = await runAiJob(container, {
      start: () => api.aiGenerateSlide(prompt, canvasPixels(), { async: true }),
      cancelOnLeave: true, say, target: s,
    });
    if (out === null) return;

    /*
     * ⚠️ THE USER HAS HAD UP TO 180 SECONDS TO MOVE. Writing to the captured slide object would
     * replace whichever slide they navigated to — or one they deleted, or a slide in another deck —
     * silently, while repainting something else and reporting success. The confirmation they gave
     * was about THIS slide; if it is no longer the one in front of them, the answer is dropped and
     * said so, not applied somewhere they did not ask for.
     */
    if (!state.deck || state.deck.id !== targetDeckId) return;
    const idx = state.deck.doc.slides.findIndex((x) => x.id === targetId);
    if (idx === -1 || idx !== state.si) { say(t('slides.ai.moved_on'), true); return; }
    const s2 = state.deck.doc.slides[idx];
    /*
     * ⚠️ The slide KEEPS ITS OWN identity — id, name and dwell. Those belong to the deck, not to
     * the generated content, and replacing them would renumber the strip and reset a dwell the
     * operator had already tuned for this slot.
     */
    /*
     * ⚠️ KEEP A BACKGROUND PICTURE THE OPERATOR ALREADY HAS. The model returns a whole template, so
     * assigning it wholesale silently discarded background_content_id — generate a background, then
     * regenerate the words, and the photo vanished with no mention of it. The two buttons have to
     * be symmetrical: "Generate background" never touches the elements, so "Generate" must not
     * throw away the background.
     *
     * The generated background COLOUR is still taken: it sits behind the photo and shows through
     * wherever the image does not cover, so honouring it costs nothing and keeps the palette the
     * model chose. Only the picture and its scrim are carried across.
     */
    const keptBg = s2.template && s2.template.background_content_id;
    const keptDim = s2.template && s2.template.background_dim;
    s2.template = out.template;
    if (keptBg) {
      s2.template.background_content_id = keptBg;
      if (keptDim != null) s2.template.background_dim = keptDim;
    }
    s2.fields = out.fields || {};
    state.ei = 0; state.sel = [];
    // touch(), not a bare repaint: it records the step, so Undo brings the old slide back even
    // when nothing was edited before (a fresh history had no step to undo).
    touch(container);
    say(t('slides.ai.done', { n: out.elements != null ? out.elements : elementsOf(s2).length }));
  } catch (err) {
    // The server distinguishes "AI is not configured" from "timed out" from "returned nonsense",
    // and each needs a different action from the person reading it.
    say((err && err.message) || t('slides.ai.failed'), true);
  } finally {
    endLive(out);
    aiBusy = false;
    // Read the resting label from i18n rather than from a variable captured mid-flight.
    aiButtonsBusy(container, false);
    btn.textContent = t('slides.ai.generate');
  }
}

/* ============================================================ content */

/*
 * The deck's authoring shape as a CSS aspect-ratio.
 *
 * ⚠️ EDITOR-ONLY. The renderer is already shape-agnostic — width:100%/height:100% with every size
 * in cqw — so a slide fills whatever container a screen gives it. This exists so the operator
 * designs on the canvas they will actually get: laying a portrait screen out on a 16:9 stage looks
 * right here and wrong on the wall.
 */
const ASPECT_CHOICES = [
  ['16:9', 'slides.aspect.landscape'], ['9:16', 'slides.aspect.portrait'],
  ['4:3', 'slides.aspect.landscape'], ['3:4', 'slides.aspect.portrait'],
  // Tablet room-signs are commonly 3:2 / 2:3 (e.g. a 800x1200 ThinkSmart panel is exactly 2:3) or
  // 16:10 / 10:16. Without these a 16:9 deck can never fill such a panel — it always letterboxes.
  ['3:2', 'slides.aspect.landscape_tablet'], ['2:3', 'slides.aspect.portrait_tablet'],
  ['16:10', 'slides.aspect.landscape'], ['10:16', 'slides.aspect.portrait'],
  ['1:1', 'slides.aspect.square'], ['21:9', 'slides.aspect.ultrawide'],
  ['5:3', 'slides.aspect.epaper'],
  ['4:1', 'slides.aspect.banner_ticker'],
  ['1:4', 'slides.aspect.tower_column'],
  ['8:1', 'slides.aspect.banner_matrix'],
  ['1:8', 'slides.aspect.tower_led_column'],
  ['16:1', 'slides.aspect.banner_strip'],
  ['1:16', 'slides.aspect.tower_led_column'],
];

/*
 * A custom shape: two whole numbers from 1 to 99, the same rule as server/lib/slide-deck.js
 * normalizeAspect (and what the renderer parses). Digits only, so it is safe in a CSS aspect-ratio.
 */
const CUSTOM_ASPECT_RE = /^([1-9]\d?):([1-9]\d?)$/;

function deckAspect() {
  const a = state.deck && state.deck.doc && state.deck.doc.aspect;
  if (ASPECT_CHOICES.some(([v]) => v === a)) return a;
  return CUSTOM_ASPECT_RE.test(String(a || '')) ? a : '16:9';
}

function isCustomAspect() { return !ASPECT_CHOICES.some(([v]) => v === deckAspect()); }
/* The shape on the canvas: the extra layout being edited (#1093), else the deck's main shape. */
function viewAspect() { return activeShape() || deckAspect(); }
function aspectParts() { return viewAspect().split(':').map(Number); }

/** CSS wants `16/9`, the stored value is `16:9`. */
function aspectCss() { return viewAspect().replace(':', '/'); }

/*
 * The screen resolution the deck is laid out for, as the AI layout planner sizes text against it:
 * 1080 on the short side (1920x1080 for 16:9, 1080x1920 portrait), the long side from the deck's
 * aspect. Not aspectPixels(), which is an image-generation size and would make prompts say
 * 1792x1008 and size text against that.
 */
function canvasPixels() {
  const [w, h] = aspectParts();
  const ratio = Math.max(w, h) / Math.min(w, h);
  const long = Math.min(8192, Math.round(1080 * ratio));
  return w >= h ? { width: long, height: 1080 } : { width: 1080, height: long };
}

/*
 * Pixel dimensions to ask an image generator for, in the deck's shape. The routes accept 256 to 4096
 * per side (routes/ai.js), so a long banner keeps its short side at 256 and grows the long one, as
 * far as 4096 allows, rather than asking for a strip 112px tall that the route would widen anyway.
 */
function aspectPixels() {
  const [w, h] = aspectParts();
  const ratio = Math.max(w, h) / Math.min(w, h);
  let long = 1792;
  let short = Math.round(long / ratio);
  if (short < 256) { short = 256; long = Math.min(4096, Math.round(256 * ratio)); }
  return w >= h ? { width: long, height: short } : { width: short, height: long };
}

/*
 * ⚠️ THE LED GRID IS A DRAWING AID, NOTHING MORE. An LED strip or matrix shows a slide at its own
 * resolution (its screen profile's width x height), so an operator laying out text for a 64x8
 * matrix needs to see which LEDs each letter lands on. The grid is drawn over the canvas in the
 * editor only; the embedded renderer never reads it. Bounded like an LED profile (512 a side,
 * 16384 LEDs), the same rule as slide-deck.js normalizeLedGrid.
 */
const LED_GRID_MAX_SIDE = 512;
const LED_GRID_MAX_LEDS = 16384;

function validLedGrid(cols, rows) {
  return Number.isInteger(cols) && Number.isInteger(rows) && cols >= 1 && rows >= 1
    && cols <= LED_GRID_MAX_SIDE && rows <= LED_GRID_MAX_SIDE && cols * rows <= LED_GRID_MAX_LEDS;
}

function ledGrid() {
  const g = state.deck && state.deck.doc && state.deck.doc.led_grid;
  return g && validLedGrid(g.cols, g.rows) ? g : null;
}

/** A starting grid for the deck's shape: 8 LEDs across the short side, the common matrix height. */
function suggestedLedGrid() {
  const [w, h] = aspectParts();
  let cols = w >= h ? Math.round(8 * w / h) : 8;
  let rows = w >= h ? 8 : Math.round(8 * h / w);
  cols = Math.min(LED_GRID_MAX_SIDE, Math.max(1, cols));
  rows = Math.min(LED_GRID_MAX_SIDE, Math.max(1, rows));
  return validLedGrid(cols, rows) ? { cols, rows } : { cols: 64, rows: 8 };
}

/**
 * The deck shape for an LED grid: cols:rows reduced, scaled down to fit two digits if it must.
 * Returns { aspect, exact }.
 */
function aspectForGrid(cols, rows) {
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd(cols, rows);
  let w = cols / g; let h = rows / g;
  if (w <= 99 && h <= 99) return { aspect: `${w}:${h}`, exact: true };
  const k = 99 / Math.max(w, h);
  w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
  return { aspect: `${w}:${h}`, exact: false };
}

/*
 * The screens in this workspace that are LED panels, with the size they render at. An LED profile
 * is the parameterized XIAO preset or a raw RGB888 profile; its width x height is the LED count.
 * Fetched once per editor; a failure just leaves the "Match a screen" list empty.
 */
async function loadLedScreens() {
  if (state.ledScreens) return state.ledScreens;
  state.ledScreens = [];
  try {
    const devices = await api.getDevices();
    for (const d of Array.isArray(devices) ? devices : []) {
      let p = null;
      try {
        p = typeof d.screen_profile === 'string' && d.screen_profile.trim().startsWith('{')
          ? JSON.parse(d.screen_profile)
          : (d.screen_profile && typeof d.screen_profile === 'object' ? d.screen_profile : null);
      } catch (_) { p = null; }
      if (!p) continue;
      const led = p.preset === 'seeed-xiao-led'
        || ((p.colorDepth === '24bit-rgb888' || p.colorDepth === 'rgb888') && p.outputFormat === 'raw');
      const cols = parseInt(p.width, 10); const rows = parseInt(p.height, 10);
      if (led && validLedGrid(cols, rows)) state.ledScreens.push({ id: d.id, name: d.name || d.id, cols, rows });
    }
  } catch (_) { /* no list: the operator types the size */ }
  return state.ledScreens;
}

/** The "Match a screen" list, rebuilt only when it changed (the stage repaints on every edit). */
function refreshLedMatch(container) {
  const match = container.querySelector('#ledMatch');
  if (!match) return;
  const screens = state.ledScreens || [];
  const opts = ['<option value="">' + esc(t(screens.length ? 'slides.edit.led_match_pick' : 'slides.edit.led_match_none')) + '</option>']
    .concat(screens.map((x) => `<option value="${esc(x.id)}">${esc(x.name)} (${x.cols}×${x.rows})</option>`)).join('');
  if (match.innerHTML !== opts) match.innerHTML = opts;
}

/** Draw the LED grid over the canvas: a dark mask with one round hole per LED. */
function paintLedGrid(stage) {
  const g = ledGrid();
  if (!g) return;
  const d = document.createElement('div');
  d.className = 'sl-led-grid';
  d.setAttribute('aria-hidden', 'true');
  // z-index 4: over the slide's elements (which set none), under the selection overlay (5).
  d.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:4;'
    + 'background-image:radial-gradient(circle at center, transparent 0 36%, rgba(0,0,0,.62) 44%);'
    + `background-size:calc(100% / ${g.cols}) calc(100% / ${g.rows});`;
  stage.appendChild(d);
}

/* The screens of the wall this deck is made for: their edges, and the gaps between them (which nothing shows) dimmed. */
function paintWallScreens(stage) {
  const list = state.deck && state.deck.doc && state.deck.doc.wall_screens;
  if (!Array.isArray(list)) return;
  const pct = (n) => (Number(n) || 0) * 100 + '%';
  list.forEach((r, i) => {
    const d = document.createElement('div');
    d.className = 'sl-wall-screen';
    d.setAttribute('aria-hidden', 'true');
    d.style.cssText = 'position:absolute;pointer-events:none;z-index:4;box-sizing:border-box;border:1px dashed rgba(255,255,255,.75);outline:1px dashed rgba(0,0,0,.6);outline-offset:-2px';
    d.style.left = pct(r.x); d.style.top = pct(r.y); d.style.width = pct(r.w); d.style.height = pct(r.h);
    const n = document.createElement('span');
    n.textContent = String(i + 1);
    n.style.cssText = 'position:absolute;right:3px;bottom:1px;font:600 10px system-ui;color:#fff;text-shadow:0 0 3px #000,0 0 2px #000';
    d.appendChild(n);
    stage.appendChild(d);
  });
}

/* The workspace's video walls with screens, offered as shapes. A failure just leaves them out of the list. */
async function loadWallShapes(container) {
  try { state.walls = (await api.get('/walls')).filter((w) => wallShapeOf(w)); } catch { state.walls = []; }
  const group = container.querySelector('#aspectWalls');
  if (!group) return;
  group.hidden = !state.walls.length;
  group.replaceChildren(...state.walls.map((w) => { const o = document.createElement('option'); o.value = 'wall:' + w.id; o.textContent = w.name; return o; }));
}

function contentUrl(id) {
  if (!id) return null;
  const c = (state.contentIndex || []).find((x) => x.id === id);
  if (!c) return null;
  return c.remote_url || (c.filepath ? `/uploads/content/${encodeURIComponent(c.filepath)}` : null);
}

/*
 * #940: a photo bound to a data source field (`content_ds` / `background_ds`, one {{ds:slug.field}}
 * tag). The SERVER downloads the image the field points at into the library; the data source list
 * says which local file each bound field shows now (image_fields). The remote address itself is
 * never put on the stage: the preview shows the same local copy a screen will.
 */
const DS_IMAGE_TAG_RE = /^\{\{ds:([a-zA-Z0-9_-]{1,64})\.([a-zA-Z0-9_]{1,100})\}\}$/;
function dsImageUrl(tag) {
  const m = DS_IMAGE_TAG_RE.exec(typeof tag === 'string' ? tag : '');
  if (!m) return null;
  const ds = (DATA_SOURCES_LIST || []).find((x) => String(x.slug || '').toLowerCase() === m[1].toLowerCase());
  const f = ds && ds.image_fields && ds.image_fields[m[2]];
  return f && typeof f.url === 'string' && f.url.startsWith('/uploads/content/') ? f.url : null;
}
// What an image element shows: its data source image when bound and fetched, else its library photo.
function elementImageUrl(e) { return (e.content_ds && dsImageUrl(e.content_ds)) || contentUrl(e.content_id); }
function backgroundImageUrl(s) { return (s.template.background_ds && dsImageUrl(s.template.background_ds)) || contentUrl(s.template.background_content_id); }
// The field picker: every key of every source, as the tag the slide stores.
function dsFieldOptions(selected) {
  return (DATA_SOURCES_LIST || []).map((ds) => {
    const keys = dataSourceKeys(ds);
    return `<optgroup label="${esc(ds.name)} (${esc(ds.slug)})">${keys.length
      ? keys.map((k) => { const v = `{{ds:${ds.slug}.${k}}}`; return `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(k)}</option>`; }).join('')
      : `<option value="" disabled>${esc(t('slides.ds_no_data'))}</option>`}</optgroup>`;
  }).join('');
}
// The first field any source has, preferring one whose name says it is a picture.
function firstDsTag() {
  let first = null;
  for (const ds of DATA_SOURCES_LIST || []) {
    for (const k of dataSourceKeys(ds)) {
      const tag = `{{ds:${ds.slug}.${k}}}`;
      if (/image|photo|picture|logo|img/i.test(k)) return tag;
      if (!first) first = tag;
    }
  }
  return first;
}
const deckHasDsImages = (d) => !!(d && d.doc && JSON.stringify(d.doc).includes('_ds":"{{ds:'));
/*
 * After a save with a binding the server fetches in the background; ask again a few times so the
 * preview shows the image once it is there, without a reload.
 */
let dsPollTimer = null;
function pollDsImages(container, tries = 6) {
  clearTimeout(dsPollTimer);
  if (tries <= 0 || !deckHasDsImages(state.deck)) return;
  dsPollTimer = setTimeout(async () => {
    const before = JSON.stringify((DATA_SOURCES_LIST || []).map((x) => x.image_fields || {}));
    try { DATA_SOURCES_LIST = await api.getDataSources(); } catch (_) { return; }
    if (JSON.stringify((DATA_SOURCES_LIST || []).map((x) => x.image_fields || {})) !== before) { paintAll(container); return; }
    pollDsImages(container, tries - 1);
  }, 3000);
}

async function loadFonts() {
  try {
    // #1192: a limited person may not read the widget and font libraries; the decks' own list has both.
    const limited = isScopeLimitedNow() ? await api.get('/slide-decks/fonts') : null;
    const r = limited || await api.get('/widgets/slide-fonts');
    const bundled = Array.isArray(r && r.fonts) ? r.fonts : [];
    // Uploaded fonts sit after the bundled ones. A failure here must not lose the bundled list —
    // an operator with no uploads should never notice this call exists.
    let custom = [];
    try {
      const u = limited ? { fonts: limited.custom } : await api.get('/fonts');
      custom = Array.isArray(u && u.fonts) ? u.fonts : [];
    } catch (e2) { custom = []; }
    FONT_CATALOGUE = bundled.concat(custom);
    ensureFontFaces();
  } catch (e) {
    // Not fatal: the picker falls back to whatever is stored and the stage uses a generic. A deck
    // is still fully editable without the list.
    FONT_CATALOGUE = [];
  }
}

async function loadContent() {
  try {
    /*
     * ⚠️ ONE LIST PER KIND. `/content` with no query returns the 100 newest rows of EVERY type, so
     * a workspace whose last hundred uploads were videos would offer an empty image list while its
     * library is full of pictures. Asking per type is what makes each picker complete.
     *
     * ⚠️ AND EVERY PAGE OF IT (#1068). One request at the server's maximum (500) still listed only
     * the newest 500 of a kind: an older photo could not be picked, and a slide that used one showed
     * "none" in the editor while its screens played it. api.getAllContent pages like the playlist
     * picker (#417), up to its ceiling, and says when it stopped there.
     *
     * ⚠️ AND IT IS THREE KINDS, NOT ONE. This used to fetch images alone, which quietly emptied
     * every other picker built on this index: videoContent() filters it for the background-video
     * selector and could never match, because the only rows in it were images. The audio pickers
     * added for voiceovers and music beds would have been the third casualty of the same line.
     *
     * mime_type is CARRIED, because the filters key on it. The previous shape dropped it, so those
     * filters were reduced to guessing from the filename — which fails outright for remote URLs,
     * where the name is whatever the operator typed and carries no extension at all.
     */
    const [lists, folders] = await Promise.all([
      Promise.all(['image', 'video', 'audio'].map((type) =>
        api.getAllContent({ type }).catch(() => null))),
      // The media pickers browse by the Content library's folders. Without them they are still a
      // searchable list, so a failure here is not fatal either.
      api.getFolders().catch(() => []),
    ]);
    /*
     * #1148: this runs on every visit now, so a refresh that fails keeps the list from the last one
     * instead of emptying pickers that worked a moment ago. With no list yet, a failed kind is empty.
     */
    if (lists.some((l) => l === null) && Array.isArray(state.contentIndex)) return;
    state.contentFolders = Array.isArray(folders) ? folders : [];
    for (let i = 0; i < lists.length; i++) if (!lists[i]) lists[i] = { items: [], truncated: false };
    state.contentTruncated = lists.filter((l) => l.truncated).map((l) => l.items.length);
    state.contentIndex = lists
      .flatMap((l) => (Array.isArray(l.items) ? l.items : []))
      .map(indexRow);
  } catch (e) {
    if (!Array.isArray(state.contentIndex)) { state.contentIndex = []; state.contentTruncated = []; }
  }
}

function indexRow(c) {
  return {
    id: c.id, filename: c.filename, filepath: c.filepath, remote_url: c.remote_url, mime_type: c.mime_type,
    folder_id: c.folder_id || null, thumbnail_path: c.thumbnail_path || null,
    width: Number(c.width) || null, height: Number(c.height) || null,
  };
}

/** Every content id a deck refers to: music, voiceovers, background photo and video, element media. */
function deckContentIds(deck) {
  const doc = (deck && deck.doc) || {};
  const ids = new Set();
  if (doc.music) ids.add(doc.music);
  for (const sl of doc.slides || []) {
    const tp = (sl && sl.template) || {};
    for (const v of [tp.background_content_id, tp.background_video_content_id, tp.audio && tp.audio.vo]) if (v) ids.add(v);
    for (const e of tp.elements || []) if (e && e.content_id) ids.add(e.content_id);
  }
  return [...ids].filter((id) => typeof id === 'string');
}

// Ids the server answered 404 for (deleted, or not in this workspace): not asked for again. A
// failure for any other reason (offline, 429, a 5xx) is not remembered, so the next open retries.
const contentGone = new Set();

/*
 * ⚠️ THE FILES THIS DECK USES ARE NAMED EVEN WHEN THE LIST STOPPED SHORT (#1068). The index holds
 * at most getAllContent's ceiling per kind, newest first, so a deck made long ago can name a file
 * that is not in it, and its picker would show "none" while the slide still plays that file. Each
 * such id is fetched on its own and added to the index; one that answers 404 is really gone.
 */
async function loadDeckContent(container) {
  const deck = state.deck;
  if (!deck || !Array.isArray(state.contentIndex)) return;
  const have = new Set(state.contentIndex.map((c) => c.id));
  const missing = deckContentIds(deck).filter((id) => !have.has(id) && !contentGone.has(id)).slice(0, 100);
  if (!missing.length) return;
  const rows = await Promise.all(missing.map((id) => api.getContentItem(id).catch((err) => {
    if (err && err.status === 404) contentGone.add(id);
    return null;
  })));
  if (state.deck !== deck || !Array.isArray(state.contentIndex)) return;
  // Checked against the index as it is now: a second backfill (the background and cut-out buttons
  // run at once) or a loadContent() may have changed it during the awaits.
  const now = new Set(state.contentIndex.map((c) => c.id));
  const found = rows.filter((c) => c && c.id && !now.has(c.id) && (now.add(c.id), true)).map(indexRow);
  if (!found.length) return;
  state.contentIndex.push(...found);
  if (container.querySelector('#stage')) paintAll(container);
}
