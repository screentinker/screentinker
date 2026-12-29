'use strict';

/*
 * How much one slide may hold, in one place (#1277).
 *
 * A slide is bounded three ways, and the three have to move together or raising one is a trap:
 *   - elements:  what the editor lets you place and the renderer draws;
 *   - fields:    the text values (one per text element) normalizeSlide keeps;
 *   - refs:      the distinct photos, lettering and clips a slide hands a player to cache offline.
 * They used to be three constants in three files (slide-render MAX_ELEMENTS 40 and MAX_FIELDS 60,
 * slide-media MAX_REFS 48) plus a copy in the editor. Raising the element cap alone made text and
 * pictures past the 60th field or 48th picture vanish on save, with no error.
 *
 * ⚠️ TWO NUMBERS, ON PURPOSE.
 *   - The INSTANCE limit (SLIDE_MAX_ELEMENTS, default 40) is a policy about what players can draw
 *     smoothly. It is enforced when a slide is WRITTEN (deck save, deck publish, slide widget
 *     save): an over-limit slide is refused with a clear error, never cut down.
 *   - The CEILING (the largest preset) is the hard bound the renderer and the stored document are
 *     normalized to. It is what "everything is bounded" (lib/slide-render.js) means for a slide.
 *     Rendering and storage use the ceiling, not the instance limit, so an operator who lowers
 *     SLIDE_MAX_ELEMENTS never has a published slide cut on screen or a saved deck cut on its next
 *     read. Such a deck still opens and plays; saving it again is refused until it fits.
 *
 * The presets are fixed rather than free-form: each one is a statement about hardware we can stand
 * behind, and a free number invites "1000000".
 */

// Today's values: what every player has been drawing since slides shipped.
const BASE = Object.freeze({ elements: 40, fields: 60, refs: 48 });

const PRESETS = Object.freeze({
  40: 'safe for every player (the default)',
  120: 'capable players: x86 mini PCs, recent Android boxes, Raspberry Pi 4 and 5',
  400: 'very large: only for strong players; test on your slowest screen',
});
const PRESET_VALUES = Object.freeze(Object.keys(PRESETS).map(Number).sort((a, b) => a - b));

/* Past this many elements the editor warns that a slide may stutter on low-power players. */
const SOFT_ELEMENTS = BASE.elements;

/**
 * The three bounds for an element count, in today's ratios (fields 1.5x, refs 1.2x), never below
 * today's values.
 */
function boundsFor(elements) {
  const n = Math.max(BASE.elements, Math.floor(Number(elements) || 0));
  return Object.freeze({
    elements: n,
    fields: Math.max(BASE.fields, Math.round(n * 1.5)),
    refs: Math.max(BASE.refs, Math.round(n * 1.2)),
  });
}

const DEFAULT = boundsFor(BASE.elements);
const CEILING = boundsFor(PRESET_VALUES[PRESET_VALUES.length - 1]);

/**
 * Read SLIDE_MAX_ELEMENTS. Pure, for tests and for the boot log.
 * @returns {{ bounds, source: 'default'|'env', warning: string|null }}
 */
function resolve(env = process.env) {
  const raw = env && env.SLIDE_MAX_ELEMENTS;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { bounds: DEFAULT, source: 'default', warning: null };
  }
  const s = String(raw).trim();
  const n = /^\d+$/.test(s) ? Number(s) : NaN;
  if (PRESET_VALUES.includes(n)) return { bounds: boundsFor(n), source: 'env', warning: null };
  return {
    bounds: DEFAULT,
    source: 'default',
    warning: `[slides] SLIDE_MAX_ELEMENTS="${s.slice(0, 40)}" is not one of ${PRESET_VALUES.join(', ')}; `
      + `using the default of ${BASE.elements} elements per slide.`,
  };
}

/* Cached per raw value, so a test (or a restart with another value) is seen without a reset hook. */
let cache = { raw: Symbol('unset'), value: null };
function current() {
  const raw = process.env.SLIDE_MAX_ELEMENTS;
  if (cache.raw !== raw) cache = { raw, value: resolve(process.env) };
  return cache.value;
}

/** This instance's bounds: { elements, fields, refs }. */
function limits() { return current().bounds; }

/** What the editor is told: the instance's bounds plus where the soft warning starts. */
function forEditor() {
  const b = limits();
  return { elements: b.elements, fields: b.fields, refs: b.refs, soft_elements: SOFT_ELEMENTS };
}

/** Said once at boot: an unknown value, or a raised limit, so the operator sees what is in effect. */
function bootMessages() {
  const r = current();
  if (r.warning) return { warn: [r.warning], info: [] };
  if (r.bounds.elements === BASE.elements) return { warn: [], info: [] };
  return {
    warn: [],
    info: [`[slides] up to ${r.bounds.elements} elements per slide (SLIDE_MAX_ELEMENTS: ${PRESETS[r.bounds.elements]}).`],
  };
}

const MEDIA_KINDS = new Set(['image', 'lettering', 'video']);

function elementsOfTemplate(template) {
  return template && typeof template === 'object' && Array.isArray(template.elements) ? template.elements : [];
}

/** Distinct media ids a raw slide template names (photo, lettering, video, the two backgrounds). */
function mediaRefCount(template) {
  const ids = new Set();
  const add = (id) => { if (typeof id === 'string' && id) ids.add(id); };
  if (template && typeof template === 'object') {
    add(template.background_content_id);
    add(template.background_video_content_id);
  }
  for (const e of elementsOfTemplate(template)) {
    if (e && typeof e === 'object' && MEDIA_KINDS.has(e.kind)) add(e.content_id);
  }
  return ids.size;
}

/**
 * Is a raw slide (as written: { template, fields }) inside the bounds? null when it is, otherwise
 * { what: 'elements'|'fields'|'media', count, max }.
 * `slotsOnly`: count only the fields an element uses (a deck stores nothing else).
 */
function checkSlide(template, fields, bounds = limits(), { slotsOnly = false } = {}) {
  const els = elementsOfTemplate(template);
  if (els.length > bounds.elements) return { what: 'elements', count: els.length, max: bounds.elements };
  const f = fields && typeof fields === 'object' && !Array.isArray(fields) ? Object.keys(fields) : [];
  let nFields = f.length;
  if (slotsOnly) {
    // The same names lib/slide-deck.js keeps: each element's slot, or the `slot_<index>` it is given.
    const slots = new Set();
    els.forEach((e, i) => { slots.add(`slot_${i}`); if (e && typeof e === 'object' && typeof e.slot === 'string') slots.add(e.slot); });
    nFields = f.filter((k) => slots.has(k)).length;
  }
  if (nFields > bounds.fields) return { what: 'fields', count: nFields, max: bounds.fields };
  const refs = mediaRefCount(template);
  if (refs > bounds.refs) return { what: 'media', count: refs, max: bounds.refs };
  return null;
}

/** The first slide of a raw deck document that is over the bounds, or null. */
function checkDeck(doc, bounds = limits()) {
  const slides = doc && typeof doc === 'object' && Array.isArray(doc.slides) ? doc.slides : [];
  for (let i = 0; i < slides.length; i++) {
    const s = slides[i] && typeof slides[i] === 'object' ? slides[i] : {};
    const p = checkSlide(s.template, s.fields, bounds, { slotsOnly: true });
    if (p) return { ...p, slide_index: i, slide_name: typeof s.name === 'string' ? s.name.slice(0, 120) : '' };
  }
  return null;
}

const NOUN = { elements: 'elements', fields: 'text fields', media: 'pictures and videos' };

/**
 * The 422 body for an over-limit slide. `code` lets the editor say it in the user's language;
 * `error` is the English sentence for API callers.
 */
function errorBody(problem) {
  const where = problem.slide_index != null
    ? `Slide ${problem.slide_index + 1}${problem.slide_name ? ` ("${problem.slide_name}")` : ''}`
    : 'This slide';
  return {
    error: `${where} has ${problem.count} ${NOUN[problem.what]}; this server allows up to ${problem.max} on one slide. `
      + 'Nothing was saved. Remove some, or split the slide in two. A server administrator can raise the limit with SLIDE_MAX_ELEMENTS.',
    code: 'SLIDE_TOO_LARGE',
    what: problem.what,
    count: problem.count,
    max: problem.max,
    ...(problem.slide_index != null ? { slide_index: problem.slide_index } : {}),
  };
}

module.exports = {
  BASE, DEFAULT, CEILING, PRESETS, PRESET_VALUES, SOFT_ELEMENTS,
  boundsFor, resolve, limits, forEditor, bootMessages,
  mediaRefCount, checkSlide, checkDeck, errorBody,
};
