'use strict';

/*
 * Decks: authored as one document, published as things the rest of the product already understands.
 *
 * ⚠️ THE DECISION THIS FILE ENCODES. Every survey of how signage vendors handle multi-page content
 * came back the same way — one template is ONE slide, and a sequence of slides is a playlist. So the
 * temptation is to say "decks are playlists, don't build a deck editor" and stop. That is right
 * about the DATA and wrong about the AUTHORING: building six slides that share a look, one widget at
 * a time, and then assembling a playlist by hand, is a worse job than it needs to be.
 *
 * Both halves are available. A deck is an editable SOURCE document; publishing it emits one slide
 * widget per page plus a playlist that orders them. Nothing downstream learns a new content type —
 * scheduling, groups, inheritance, the resolver and every player keep working because what reaches
 * them is a playlist of widgets, which is a thing that already existed. The deck row is the only
 * new object, and nothing but the editor reads it.
 *
 * ⚠️ LEAST-DESTRUCTIVE ON REPUBLISH. Publishing touches only the items whose widget this deck owns.
 * If an operator has added other content to the deck's playlist by hand, it is left exactly where it
 * is rather than being swept away by the next publish — a rebuild-from-scratch would be simpler to
 * write and would silently delete somebody's work.
 */

const { v4: uuidv4 } = require('uuid');
const { normalizeSlide, settleTime, exitFitTime, applyShapeLayout } = require('./slide-render');

const MAX_SLIDES = 100;
const MAX_NAME = 120;
const MIN_DWELL = 1;
const MAX_DWELL = 3600;

const nowSec = () => Math.floor(Date.now() / 1000);

/**
 * Validate a deck document into the shape publish can rely on.
 *
 * ⚠️ Total, like normalizeSlide and for the same reason: an operator's deck must not become
 * unopenable because one field went strange. Anything unrecognised is dropped, anything out of
 * range is clamped, and what comes back is always publishable.
 */
/**
 * Shapes a deck may be authored in. The RENDERER needs none of this — it is width:100%/height:100%
 * with every size in cqw, so a slide already fills whatever container a screen gives it. This
 * exists so the EDITOR can show the operator the canvas they are actually designing for: a portrait
 * screen laid out on a 16:9 stage looks right in the editor and wrong on the wall.
 */
const ASPECTS = ['16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '16:10', '10:16', '1:1', '21:9', '5:3', '4:1', '1:4',
  '8:1', '1:8', '16:1', '1:16'];

/*
 * A custom shape: two whole numbers from 1 to 99, which is exactly what slide-render's ASPECT_RE and
 * the a11y check parse (one or two digits each). Digits only, so it is as safe in a CSS aspect-ratio
 * as the presets. Not reduced: an operator who typed 64:8 sees 64:8 back.
 */
const CUSTOM_ASPECT_RE = /^([1-9]\d?):([1-9]\d?)$/;
function normalizeAspect(a) {
  if (ASPECTS.includes(a)) return a;
  const m = CUSTOM_ASPECT_RE.exec(String(a == null ? '' : a));
  return m ? `${Number(m[1])}:${Number(m[2])}` : '16:9';
}

/*
 * Where the screens of the wall this deck is made for sit on its canvas, as fractions of it. Only the editor reads
 * it (it draws their edges); what a wall shows is decided by the wall. Anything that is not a rectangle is dropped.
 */
const MAX_WALL_SCREENS = 4096;   // the largest wall, 64 x 64
function normalizeWallScreens(v) {
  if (!Array.isArray(v) || !v.length || v.length > MAX_WALL_SCREENS) return null;
  const num = (n) => (typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 100 ? n : null);
  const out = [];
  for (const r of v) {
    const o = r && typeof r === 'object' ? { x: num(r.x), y: num(r.y), w: num(r.w), h: num(r.h) } : null;
    if (o && o.x !== null && o.y !== null && o.w > 0 && o.h > 0) out.push(o);
  }
  return out.length ? out : null;
}

/*
 * The LED grid the editor draws over the canvas, so an operator designing for an LED strip or matrix
 * can see which LEDs a line of text lands on. EDITOR-ONLY, like the aspect: the embedded renderer
 * takes the panel's real size from its screen profile, never from here. Bounded like an LED profile
 * (embedded-profiles LED_MAX_SIDE / LED_MAX_PIXELS); anything else is no grid.
 */
const LED_GRID_MAX_SIDE = 512;
const LED_GRID_MAX_LEDS = 16384;
function normalizeLedGrid(g) {
  if (!g || typeof g !== 'object') return null;
  const cols = Number(g.cols); const rows = Number(g.rows);
  if (!Number.isInteger(cols) || !Number.isInteger(rows)) return null;
  if (cols < 1 || rows < 1 || cols > LED_GRID_MAX_SIDE || rows > LED_GRID_MAX_SIDE || cols * rows > LED_GRID_MAX_LEDS) return null;
  return { cols, rows };
}

/*
 * #1093: extra screen shapes. A deck keeps ONE set of content (words, pictures, fields, taps,
 * conditions, timing) and, per extra shape, only where each element sits:
 *
 *   shapes: { "<aspect>": { slides: { "<slide id>": { elements: { "<slot>": { x, y, w, h, hidden } } } } } }
 *
 * Keyed by the slide id and the element slot, the two identifiers the document already has and
 * keeps stable. Whitelisted like everything else here: an aspect must be one the editor offers (a
 * preset or a canonical custom shape) and not the main one, at most MAX_EXTRA_SHAPES of them, only
 * slides and slots the deck really has, and each number clamped to the range normalizeSlide allows
 * for a box. A shape with no overrides is kept (it plays the main layout in its own shape).
 */
const MAX_EXTRA_SHAPES = 4;
const BOX_RANGE = { x: [-50, 150], y: [-50, 150], w: [0.5, 200], h: [0.1, 200] };
function normalizeShapes(raw, mainAspect, slides) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const slotsBySlide = new Map(slides.map((s) => [s.id, new Set(s.template.elements.map((e) => e.slot))]));
  const out = {};
  for (const [aspect, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= MAX_EXTRA_SHAPES) break;
    if (normalizeAspect(aspect) !== aspect || aspect === mainAspect) continue;
    const slidesIn = (v && typeof v === 'object' && v.slides && typeof v.slides === 'object' && !Array.isArray(v.slides)) ? v.slides : {};
    const outSlides = {};
    for (const [sid, sv] of Object.entries(slidesIn)) {
      const slots = slotsBySlide.get(sid);
      if (!slots) continue;
      const elsIn = (sv && typeof sv === 'object' && sv.elements && typeof sv.elements === 'object' && !Array.isArray(sv.elements)) ? sv.elements : {};
      const outEls = {};
      for (const [slot, b] of Object.entries(elsIn)) {
        if (!slots.has(slot) || !b || typeof b !== 'object') continue;
        const box = {};
        for (const [k, [lo, hi]] of Object.entries(BOX_RANGE)) {
          const n = b[k];
          if (typeof n === 'number' && Number.isFinite(n)) box[k] = Math.min(hi, Math.max(lo, n));
        }
        if (b.hidden === true) box.hidden = true;
        if (Object.keys(box).length) outEls[slot] = box;
      }
      if (Object.keys(outEls).length) outSlides[sid] = { elements: outEls };
    }
    out[aspect] = { slides: outSlides };
  }
  return Object.keys(out).length ? out : null;
}

/** One extra shape of one slide, in the form applyShapeLayout takes. */
function shapeFor(normalized, aspect, slideId) {
  const sh = normalized.shapes && normalized.shapes[aspect];
  const sl = sh && sh.slides[slideId];
  return { aspect, elements: (sl && sl.elements) || {} };
}

function normalizeDeck(raw) {
  const doc = (raw && typeof raw === 'object') ? raw : {};
  const slidesIn = Array.isArray(doc.slides) ? doc.slides.slice(0, MAX_SLIDES) : [];

  const seen = new Set();
  const seenWidgets = new Set();
  const slides = slidesIn.map((s, i) => {
    const src = (s && typeof s === 'object') ? s : {};
    // ⚠️ Slide ids must be unique WITHIN the deck: they are how a republish recognises a slide it
    // has already made a widget for. A duplicate would make two slides fight over one widget, and
    // the loser would silently stop updating.
    let id = typeof src.id === 'string' && /^[a-z0-9_-]{1,64}$/i.test(src.id) ? src.id : null;
    if (!id || seen.has(id)) id = `s_${uuidv4().slice(0, 8)}`;
    seen.add(id);

    // ⚠️ Likewise one widget per slide. A slide copied with its widget_id (a duplicate made by an
    // older editor, a hand-edited document) would make publish write both slides into ONE widget
    // and one playlist item, so the copy would replace the original on screen. The later twin is
    // treated as never published and gets its own widget on the next publish.
    let widgetId = typeof src.widget_id === 'string' && src.widget_id.length <= 64 ? src.widget_id : null;
    if (widgetId && seenWidgets.has(widgetId)) widgetId = null;
    if (widgetId) seenWidgets.add(widgetId);

    const dwell = Number(src.dwell_sec);
    return {
      id,
      name: String(src.name == null ? '' : src.name).slice(0, MAX_NAME) || `Slide ${i + 1}`,
      dwell_sec: Number.isFinite(dwell) ? Math.min(MAX_DWELL, Math.max(MIN_DWELL, Math.round(dwell))) : 10,
      // Carried through publish so a republish updates the same widget rather than making another.
      // Never trusted for authorization — publish re-checks that the widget is this workspace's.
      widget_id: widgetId,
      ...sanitizeStored(src.template, src.fields),
    };
  });

  /*
   * ⚠️ ASPECT IS RETURNED EXPLICITLY, because this function returns a NEW object rather than
   * editing the one it was given — anything not named here is dropped on every save. That is the
   * same mechanism that once lost background_content_id, documented at length below, and a deck
   * silently reverting to landscape every time it was saved would be the identical bug wearing a
   * different hat.
   *
   * Whitelisted rather than free-form: it goes straight into a CSS aspect-ratio in the editor, and
   * an arbitrary string there is both a rendering accident and an injection point. A custom shape is
   * held to two small whole numbers (normalizeAspect).
   */
  const aspect = normalizeAspect(doc.aspect);
  // Returned explicitly for the same reason as aspect: anything not named here is lost on save.
  const led_grid = normalizeLedGrid(doc.led_grid);

  /*
   * ⚠️ THE BED IS A PROPERTY OF THE DECK, NOT OF A SLIDE — and that is the whole reason it plays
   * continuously. Publish stamps this one value onto every slide it emits, so every item in the
   * deck's playlist names the same track; the player then keeps a single element alive across
   * items because the id did not change. Storing it per slide would let two slides disagree, and
   * the bed would restart in the middle of the deck.
   *
   * Returned explicitly, like `aspect` above and for the identical reason: this function builds a
   * new object, so a field it does not name is deleted on the next save.
   */
  const music = typeof doc.music === 'string' && doc.music.length <= 64 ? doc.music : null;
  const mv = Number(doc.music_volume);
  const music_volume = Number.isFinite(mv) ? Math.min(1, Math.max(0, mv)) : 0.4;

  /*
   * #1093: the extra shapes, after slides (it checks slide ids and slots against them). Only when
   * there are any, so a deck without them keeps its exact stored shape.
   */
  const shapes = normalizeShapes(doc.shapes, aspect, slides);

  // Opt-in, and only stored when on, so a deck without it keeps its exact stored and published shape.
  const music_sync = !!music && doc.music_sync === true;

  const wall_screens = normalizeWallScreens(doc.wall_screens);   // absent unless the deck was made for a wall

  return { slides, aspect, led_grid, music, music_volume, ...(music_sync ? { music_sync } : {}), ...(wall_screens ? { wall_screens } : {}), ...(shapes ? { shapes } : {}) };
}

/*
 * Store only what the RENDERER would accept.
 *
 * ⚠️ THIS USED TO KEEP `template` EXACTLY AS SENT, AND THAT WAS STORED XSS. The slide editor draws
 * the filmstrip by interpolating a style string into an innerHTML attribute, so a colour of
 * `x" onmouseover="…` in a saved deck broke out of `style="…"` and ran script in the DASHBOARD
 * origin — where the session JWT lives — for whoever opened the deck next. An editor could write
 * it; an admin would run it. The wall was never at risk (routes/widgets.js re-normalises before
 * rendering), which is exactly why it could sit here unnoticed.
 *
 * ⚠️ NORMALIZE, THEN MAP BACK TO THE STORED SHAPE — do not simply store normalizeSlide's output.
 * That function is the renderer's view of a slide and renames things on the way (`backgroundDim`,
 * `backgroundContentId`, `contentId`); writing its output straight back would silently drop the
 * picture background an operator had set, because the editor reads the snake_case keys. So the
 * values are validated by the one authority that matters and then rewritten in the shape the
 * document has always used.
 */
/**
 * normalizeSlide's `cfg`, written back in the snake_case keys the document uses.
 *
 * ⚠️ THE FAILURE THIS EXISTS TO PREVENT IS SILENT. The map below rebuilds each element key by key,
 * so anything not named here is DROPPED on every save — a clock would lose its time zone and a
 * countdown its target the moment the deck was touched for an unrelated reason, with no error
 * anywhere and the editor showing the operator's own choice until they reloaded. Every field the
 * renderer accepts is a duty here too; the round-trip test in test/slide-deck-config-roundtrip.js
 * is what holds the two lists together.
 */
function storedCfg(e) {
  if (!e.cfg) return {};
  switch (e.kind) {
    case 'clock': return { clock_format: e.cfg.format, tz: e.cfg.tz, locale: e.cfg.locale };
    case 'date': return { date_format: e.cfg.format, tz: e.cfg.tz, locale: e.cfg.locale };
    // locale only when the element has one (null = a countdown from before translated units).
    case 'countdown': return e.cfg.locale == null ? { target: e.cfg.target } : { target: e.cfg.target, locale: e.cfg.locale };
    case 'image': return { fit: e.cfg.fit };
    case 'video': return { fit: e.cfg.fit };
    case 'lettering': return { fit: e.cfg.fit };
    case 'trend': return { wave: e.cfg.wave };
    case 'qr': return { qr_ec: e.cfg.ec, qr_fg: e.cfg.fg, qr_bg: e.cfg.bg };
    default: return {};
  }
}

function sanitizeStored(templateIn, fieldsIn) {
  const rawTemplate = (templateIn && typeof templateIn === 'object' && !Array.isArray(templateIn)) ? templateIn : { elements: [] };
  const allFields = (fieldsIn && typeof fieldsIn === 'object' && !Array.isArray(fieldsIn)) ? fieldsIn : {};
  /*
   * #1277: only the words an element uses go in. The rest are dropped below anyway, but here they
   * would count toward normalizeSlide's field bound first, so words left behind by deleted
   * elements could push a live element's words past it and lose them on save.
   */
  // An element without a usable slot is given `slot_<index>` by normalizeSlide, so that name counts too.
  const rawSlots = new Set();
  (Array.isArray(rawTemplate.elements) ? rawTemplate.elements : []).forEach((e, i) => {
    rawSlots.add(`slot_${i}`);
    if (e && typeof e === 'object' && typeof e.slot === 'string') rawSlots.add(e.slot);
  });
  const rawFields = {};
  for (const [k, v] of Object.entries(allFields)) if (rawSlots.has(k)) rawFields[k] = v;
  const settled = normalizeSlide({ template: rawTemplate, fields: rawFields });

  const template = {
    background: settled.background,
    background_content_id: settled.backgroundContentId,
    background_video_content_id: settled.backgroundVideoContentId,
    background_dim: settled.backgroundDim,
    ...(settled.backgroundDrift ? { background_drift: settled.backgroundDrift } : {}),
    // #940: the background photo from a data source field. Only when set, like transparent_bg below,
    // so a slide without one keeps its exact stored shape (no rev bump, no reload for nothing).
    ...(settled.backgroundDs ? { background_ds: settled.backgroundDs } : {}),
    /*
     * "Transparent background" (lib/slide-render.js, lib/backgrounds.js). Boolean `true` or
     * absent: normalizeSlide keeps only `true`, so a string, a number or `false` is dropped here.
     * Absent when off, so a slide saved before this existed keeps its exact stored shape and its
     * published widget config does not change (no rev bump, no screen reload for nothing).
     */
    ...(settled.transparent ? { transparent_bg: true } : {}),
    // Interactive slides (lib/slide-tap.js): the slide waits while someone uses it. Only when set.
    ...(settled.interactive ? { interactive: { idle_sec: settled.interactive.idle_sec } } : {}),
    /*
     * ⚠️ THE VOICEOVER ONLY. THE BED IS DELIBERATELY NOT STORED PER SLIDE.
     *
     * A voiceover belongs to a slide, so it is named here — and it has to be named, or it is
     * deleted on the next save, the mechanism that once dropped background_content_id.
     *
     * The bed belongs to the DECK. It reaches a slide exactly once, when publish writes it into the
     * widget config, and it is never written back into the document. Storing it here as well would
     * give a deck two places to disagree about one setting: a stale id on one slide would survive
     * saves, and the bed would restart in the middle of the deck — which is the single failure this
     * whole design exists to avoid. normalizeSlide still READS music, because that is how a
     * published widget config arrives at the renderer; it just never round-trips through here.
     */
    audio: {
      vo: settled.audio.vo,
      vo_volume: settled.audio.voVolume,
    },
    elements: settled.elements.map((e) => ({
      slot: e.slot,
      kind: e.kind,
      box: { x: e.x, y: e.y, w: e.w, ...(e.h == null ? {} : { h: e.h }) },
      content_id: e.contentId,
      // #940: a photo / lettering bound to a data source field. Only when set (see background_ds).
      ...(e.contentDs ? { content_ds: e.contentDs } : {}),
      style: {
        color: e.style.color,
        font: e.style.font,
        size_cqw: e.style.size,
        weight: e.style.weight,
        align: e.style.align,
        radius_cqw: e.style.radius,
        opacity: e.style.opacity,
        // Only when set: a solid panel keeps the exact stored shape it had before gradients.
        ...(e.style.gradient ? {
          gradient: {
            type: e.style.gradient.type,
            color: e.style.gradient.color,
            angle: e.style.gradient.angle,
            start_opacity: e.style.gradient.from,
            end_opacity: e.style.gradient.to,
          },
        } : {}),
      },
      motion: e.motion,
      // Only when set, as with gradient: a deck saved before exits existed keeps its exact stored
      // shape, so its published widget config does not change and no screen reloads for nothing.
      ...(e.exit ? { exit: e.exit } : {}),
      ...(e.textFx ? { text_fx: e.textFx } : {}),
      ...(e.drift ? { drift: e.drift } : {}),
      // "Show when ..." (lib/slide-visibility.js), already in its stored shape. Only when set.
      ...(e.visibleWhen ? { visible_when: e.visibleWhen } : {}),
      // Element group (editor only). Only when set, so an ungrouped deck keeps its stored shape.
      ...(e.group ? { group: e.group } : {}),
      // What a tap on this element does (lib/slide-tap.js). Only when set.
      ...(e.tap ? { tap: e.tap } : {}),
      ...storedCfg(e),
    })),
  };

  /* Words survive only for slots that survived, and only as the renderer accepted them. */
  const fields = {};
  for (const e of template.elements) {
    if (Object.prototype.hasOwnProperty.call(settled.fields, e.slot)) fields[e.slot] = settled.fields[e.slot];
  }
  return { template, fields };
}

/**
 * What a slide is worth warning about before it goes on a wall.
 *
 * ⚠️ THE COUPLING NOTHING ELSE IN THE PRODUCT KNOWS ABOUT: a slide's motion has to finish inside the
 * playlist item's duration. An animation that outlives its dwell is not a subtle defect — the text
 * is still arriving when the slide is replaced, so on the wall it reads as content that never
 * appears, and it looks like a broken player rather than a slide someone mis-timed.
 *
 * Returned rather than enforced. Refusing the save would be worse: an operator mid-edit has every
 * right to a slide that does not add up yet, and the editor can show this while they work.
 */
/*
 * Relative luminance and contrast ratio, the WCAG definitions.
 *
 * ⚠️ HERE BECAUSE A QR IS THE ONE ELEMENT THAT CAN BE DRAWN PERFECTLY AND STILL NOT WORK. A camera
 * decodes it by thresholding light against dark, so a low-contrast pair produces a picture that is
 * unmistakably a QR code and that no phone will read — and the person who made it has no way to
 * tell by looking. Every other warning in this file is about something the author could eventually
 * notice on a screen; this one they could not.
 */
function luminance(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const ch = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function contrastRatio(a, b) {
  const la = luminance(a); const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Below this a code is unreliable in the field even when it renders perfectly. */
const QR_MIN_CONTRAST = 3;

/**
 * @param {object} deck        a normalized deck
 * @param {object} [durations] content_id -> seconds, for media the deck references. Passed in by
 *                             the caller rather than looked up here: this function has no database,
 *                             which is what lets it be tested against a document and nothing else —
 *                             the same reason normalizeSlide takes a resolver instead of a table.
 */
function deckWarnings(deck, durations = {}) {
  const out = [];
  for (const s of deck.slides) {
    for (const e of normalizeSlide({ template: s.template, fields: s.fields }).elements) {
      if (e.kind !== 'qr' || !e.cfg) continue;
      const ratio = contrastRatio(e.cfg.fg, e.cfg.bg);
      if (ratio >= QR_MIN_CONTRAST) continue;
      out.push({
        slide_id: s.id,
        kind: 'qr-contrast',
        message: `A QR code on "${s.name}" is ${e.cfg.fg} on ${e.cfg.bg} — a contrast of `
          + `${ratio.toFixed(1)}:1. It will render, but a camera is unlikely to read it. `
          + `Dark modules on a light panel scan best.`,
        contrast: Number(ratio.toFixed(2)),
      });
    }
    /*
     * ⚠️ A VOICEOVER THAT OUTLIVES ITS SLIDE IS THE SAME DEFECT AS MOTION THAT DOES, and it is
     * worse to watch: the slide changes mid-sentence and the next slide inherits a voice talking
     * about the last one. The motion warning below has been here since decks shipped; this is the
     * identical rule applied to the identical mistake, so an operator who trusts one can trust both.
     *
     * Silent when the duration is unknown (a caller that passed nothing, a clip whose length was
     * never probed) — a warning that fires on missing data teaches people to ignore warnings.
     */
    const voSec = Number(durations[normalizeSlide({ template: s.template, fields: s.fields }).audio.vo]);
    if (Number.isFinite(voSec) && voSec > s.dwell_sec) {
      out.push({
        slide_id: s.id,
        kind: 'vo-outlives-dwell',
        message: `The voiceover on "${s.name}" runs ${voSec.toFixed(1)}s but the slide is replaced at `
          + `${s.dwell_sec}s — the end of it is never heard.`,
        vo_sec: Number(voSec.toFixed(2)),
        dwell_sec: s.dwell_sec,
      });
    }

    const settle = settleTime(normalizeSlide({ template: s.template, fields: s.fields }));
    if (settle > s.dwell_sec) {
      out.push({
        slide_id: s.id,
        kind: 'motion-outlives-dwell',
        message: `"${s.name}" is still animating at ${settle.toFixed(2)}s but is replaced at `
          + `${s.dwell_sec}s — some of it will never finish arriving.`,
        settle_sec: Number(settle.toFixed(2)),
        dwell_sec: s.dwell_sec,
      });
    }

    /*
     * An exit that cannot fit is skipped on the screen (the element stays until the cut), so this
     * is a warning about a missing effect, not about a broken slide. A playlist that overrides the
     * item's length is checked separately, against that length (routes/playlists.js).
     */
    const exitFit = exitFitTime(normalizeSlide({ template: s.template, fields: s.fields }));
    if (exitFit > s.dwell_sec) {
      out.push({
        slide_id: s.id,
        kind: 'exit-outlives-dwell',
        message: `"${s.name}" needs ${exitFit.toFixed(2)}s for its entrances and exits but is replaced at `
          + `${s.dwell_sec}s — an exit that does not fit is skipped.`,
        exit_fit_sec: Number(exitFit.toFixed(2)),
        dwell_sec: s.dwell_sec,
      });
    }
  }
  return out;
}

/**
 * Where in the deck's music a slide starts, in seconds: the dwell of every slide before it. Only
 * stamped when the deck keeps its music in time (music_sync). The player moves the bed there when it
 * is audibly off, so a republish, a resume part way through, or hours of slide changes that each run
 * a few hundredths long cannot leave the song out of step with the pictures.
 */
function musicAt(normalized, s) {
  const i = normalized.slides.findIndex((x) => x === s || x.id === s.id);
  return normalized.slides.slice(0, Math.max(0, i)).reduce((sum, x) => sum + (Number(x.dwell_sec) || 0), 0);
}

/**
 * The widget config one slide of a deck publishes as. Shared by publishDeck and by Make a sign
 * (routes/signs.js), which creates a sign's widget up front so the sign can go straight onto a
 * screen — and must write it in exactly the shape a later publish of the same deck would, or that
 * publish would see a "change" and bump every screen's render URL for nothing.
 */
function slideWidgetConfig(normalized, s, widgetBySlide = null, shapeAspect = null) {
  /*
   * Interactive slides: where this slide's "show another slide" taps go, as widget ids, because a
   * slide plays as its own widget and cannot ask the deck. Only the slides it taps to, and only
   * when it has such a tap, so every other slide's config (and so its widget_rev) stays the same.
   */
  const targets = require('./slide-tap').slideTargets(s.template.elements);
  const links = {};
  if (widgetBySlide) for (const id of targets) if (widgetBySlide.get(id)) links[id] = widgetBySlide.get(id);
  const template = {
    ...s.template,
    ...(Object.keys(links).length ? { links } : {}),
    audio: {
      ...s.template.audio, music: normalized.music, music_volume: normalized.music_volume,
      ...(normalized.music_sync ? { music_at: musicAt(normalized, s) } : {}),
    },
    /*
     * ⚠️ AND THE DECK'S SHAPE, for the same structural reason as the bed above: by the time it
     * plays, a deck is N independent widgets and nothing downstream can still ask the deck
     * anything. Stored on the deck, stamped here, so two slides can never disagree about the
     * shape they were laid out in.
     *
     * CARRIED, NOT YET HONOURED. The renderer still gives the stage the panel's whole box, so a
     * 16:9 deck on a 2560x1800 screen is a different composition (cover backgrounds cropped,
     * text past the edges). The CSS that fixes it needs container queries, which the Android
     * WebView on a lot of signage hardware does not have — see the long note in
     * test/slide-render.test.js. Stamping it now means every deck published from today already
     * carries its shape when the renderer can use it, with no republish needed then.
     */
    aspect: normalized.aspect,
  };
  /*
   * #1093: a variant for an extra shape is the same slide with that shape's boxes and aspect baked
   * in, so it renders like any other slide widget and an old player needs nothing new. Its taps go
   * to the other slides' variants of the same shape (widgetBySlide is that shape's map).
   */
  if (shapeAspect) {
    const shaped = applyShapeLayout({ template, fields: s.fields }, shapeFor(normalized, shapeAspect, s.id));
    return JSON.stringify({ template: shaped.template, fields: s.fields });
  }
  return JSON.stringify({ template, fields: s.fields });
}

/**
 * Publish a deck: one slide widget per page, ordered by a playlist.
 *
 * Returns a summary and the (possibly updated) document — slides that had no widget now carry the
 * one they were given, so the caller must persist what comes back or the next publish will make
 * duplicates.
 */
function publishDeck(db, { deck, doc, userId, playlistId, publishedWidgetIds, publishedVariants }) {
  const normalized = normalizeDeck(doc);
  const wsId = deck.workspace_id;
  const ts = nowSec();

  const run = db.transaction(() => {
    // ---------------------------------------------------------------- the playlist
    let plId = playlistId || deck.playlist_id;
    let playlist = plId ? db.prepare('SELECT * FROM playlists WHERE id = ?').get(plId) : null;
    /*
     * ⚠️ RE-CHECKED, NOT TRUSTED. playlist_id lives on the deck row, but a playlist can be deleted
     * out from under it, and a deck could in principle be pointed at a playlist in another
     * workspace. Either way the answer is to make a fresh one rather than write into it.
     */
    if (playlist && playlist.workspace_id !== wsId) playlist = null;
    if (!playlist) {
      plId = uuidv4();
      db.prepare(`INSERT INTO playlists (id, user_id, workspace_id, name, description, created_at, updated_at, status)
                  VALUES (?,?,?,?,?,?,?,'draft')`)
        .run(plId, userId, wsId, deck.name, 'Published from a slide deck', ts, ts);
      playlist = db.prepare('SELECT * FROM playlists WHERE id = ?').get(plId);
    }

    // ---------------------------------------------------------------- widgets, one per slide
    const ownedNow = [];
    // Existing slide widgets whose config this publish changed: the caller pushes the screens that
    // play them through any OTHER playlist (a banner zone, a hand-made loop), which this deck's own
    // republish does not reach.
    const changed = [];
    /*
     * Interactive slides: every slide's widget id is settled BEFORE any config is written, so a
     * slide can link to one that comes after it, or to one published for the first time now. An
     * existing slide widget of this workspace keeps its id; every other slide gets a fresh one here,
     * used for its INSERT below.
     */
    const preIds = normalized.slides.map((s) => {
      if (s.widget_id) {
        const w = db.prepare("SELECT id, workspace_id FROM widgets WHERE id = ? AND widget_type = 'slide'").get(s.widget_id);
        if (w && w.workspace_id === wsId) return w.id;
      }
      return uuidv4();
    });
    const widgetBySlide = new Map(normalized.slides.map((s, i) => [s.id, preIds[i]]));
    normalized.slides.forEach((s, i) => {
      /*
       * ⚠️ THE DECK'S BED IS STAMPED ONTO EVERY SLIDE, and that is what makes it continuous.
       *
       * The player keeps one audio element alive across items for as long as consecutive items
       * name the SAME track. A deck is N separate playlist items by the time it plays, so the
       * only way the bed survives an advance is for every one of those items to agree on the id.
       * Written here at publish rather than stored per slide, so the deck stays the single place
       * the operator sets it and two slides can never disagree.
       *
       * Also written when it is null — clearing the deck's music has to clear it everywhere, and
       * leaving a stale id on one slide would restart the bed in the middle of the deck.
       */
      const config = slideWidgetConfig(normalized, s, widgetBySlide);
      const name = slideWidgetName(deck, s);

      let existing = s.widget_id
        ? db.prepare("SELECT * FROM widgets WHERE id = ? AND widget_type = 'slide'").get(s.widget_id)
        : null;
      // Same reasoning as the playlist above: the id came out of a document, so it is checked
      // against this workspace before anything is written through it.
      if (existing && existing.workspace_id !== wsId) existing = null;

      if (existing) {
        /*
         * ⚠️ updated_at IS widget_rev — the value the player keys its render URL on. Bumping it
         * when nothing changed would hand every screen a new URL for identical bytes, so the
         * write is conditional on the content actually differing. Bumping it when something DID
         * change is equally load-bearing: without it the player reuses the WebView and the edit
         * never reaches the screen.
         */
        if (existing.config !== config || existing.name !== name) {
          db.prepare('UPDATE widgets SET name = ?, config = ?, updated_at = ? WHERE id = ?')
            .run(name, config, ts, existing.id);
          if (existing.config !== config) changed.push(existing.id);
        }
        s.widget_id = existing.id;
      } else {
        const id = preIds[i];
        db.prepare(`INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config, created_at, updated_at)
                    VALUES (?,?,?,'slide',?,?,?,?)`).run(id, userId, wsId, name, config, ts, ts);
        s.widget_id = id;
      }
      ownedNow.push({ widgetId: s.widget_id, sort: i, dwell: s.dwell_sec });
    });

    // ---------------------------------------------------------------- items this deck used to own
    /*
     * ⚠️ THE PRIOR SET COMES FROM THE DECK ROW, NOT FROM THE DOCUMENT — and a test is the reason.
     *
     * The first version diffed the incoming doc's `widget_id` fields against the new set. That is
     * wrong twice over. It cannot see a slide the operator removed BEFORE saving, because the
     * document has already forgotten it; and worse, widget_id sits inside a blob the caller
     * supplies, so putting another workspace's widget id on a slide made publish delete that
     * widget. Publishing must never be a way to reach outside the deck.
     *
     * published_widget_ids is written only by this function, so it is the server's own record of
     * what it made. Diffing against it is both complete and unforgeable.
     */
    const priorIds = Array.isArray(publishedWidgetIds) ? publishedWidgetIds.filter((v) => typeof v === 'string') : [];
    const keep = new Set(ownedNow.map((o) => o.widgetId));
    const dropped = priorIds.filter((id) => !keep.has(id));

    for (const widgetId of dropped) {
      db.prepare('DELETE FROM playlist_items WHERE playlist_id = ? AND widget_id = ?').run(plId, widgetId);
      /*
       * ⚠️ THE WIDGET ITSELF GOES ONLY IF NOTHING ELSE PLAYS IT. A slide removed from a deck is
       * usually rubbish nobody wants, but "usually" is not a licence to delete: the same widget can
       * have been added to another playlist by hand, and deleting it there would blank a screen
       * somebody else owns. Checked against every playlist, not just this one.
       */
      const stillUsed = db.prepare('SELECT COUNT(*) AS n FROM playlist_items WHERE widget_id = ?').get(widgetId).n;
      // ⚠️ Belt and braces on the workspace even here. priorIds is server-written so it should
      // never name a foreign widget — but a delete is the one operation where "should never" is
      // not good enough, and the clause costs nothing.
      if (!stillUsed) {
        db.prepare("DELETE FROM widgets WHERE id = ? AND widget_type = 'slide' AND workspace_id IS ?")
          .run(widgetId, wsId);
      }
    }

    // ---------------------------------------------------------------- order and dwell
    /*
     * ⚠️ UPSERT, NOT REBUILD. Deleting every row and re-inserting would be three lines shorter and
     * would throw away per-item state the deck does not model — schedules, zone, mute — which an
     * operator may have set on these items by hand. It would also churn item ids for no reason.
     */
    for (const o of ownedNow) {
      const row = db.prepare('SELECT id FROM playlist_items WHERE playlist_id = ? AND widget_id = ?')
        .get(plId, o.widgetId);
      if (row) {
        db.prepare('UPDATE playlist_items SET sort_order = ?, duration_sec = ?, updated_at = ? WHERE id = ?')
          .run(o.sort, o.dwell, ts, row.id);
      } else {
        db.prepare(`INSERT INTO playlist_items (playlist_id, widget_id, sort_order, duration_sec, created_at, updated_at)
                    VALUES (?,?,?,?,?,?)`).run(plId, o.widgetId, o.sort, o.dwell, ts, ts);
      }
    }

    // ---------------------------------------------------------------- extra shapes (#1093)
    const variantOut = publishVariants(db, {
      normalized, wsId, userId, ts, prior: publishedVariants, changed,
      names: new Map(normalized.slides.map((s) => [s.widget_id, slideWidgetName(deck, s).slice(0, 188)])),
    });

    db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(ts, plId);
    return {
      // The caller MUST persist this too: { aspect: { base widget id: variant widget id } }, the
      // record the next publish (and a delete) diffs against, as with publishedWidgetIds.
      publishedVariants: variantOut.variants,
      removedVariants: variantOut.removed,
      playlistId: plId,
      slideCount: normalized.slides.length,
      removed: dropped.length,
      // The caller MUST persist this — it is the only record of what publish created, and the next
      // publish cannot work out what to remove without it.
      publishedWidgetIds: ownedNow.map((o) => o.widgetId),
      changedWidgetIds: changed,
    };
  });

  const result = run();
  // publishedAspect: the main shape as published; the caller persists it (slide_decks.published_aspect).
  return { ...result, publishedAspect: normalized.aspect, doc: normalized, warnings: deckWarnings(normalized) };
}

/** The library name of a slide's widget (a shape variant adds its aspect). */
function slideWidgetName(deck, s) {
  return `${deck.name} — ${s.name}`.slice(0, 200);
}

/** A stored { aspect: { base: variant } } record, read defensively. */
function parseVariants(v) {
  let obj = v;
  if (typeof v === 'string') { try { obj = JSON.parse(v); } catch (_) { obj = null; } }
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [aspect, map] of Object.entries(obj)) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
    const m = {};
    for (const [b, vId] of Object.entries(map)) if (typeof vId === 'string' && vId) m[b] = vId;
    out[aspect] = m;
  }
  return out;
}

/** Every variant widget id in a record. */
function variantIds(rec) {
  const ids = [];
  for (const m of Object.values(parseVariants(rec))) ids.push(...Object.values(m));
  return [...new Set(ids)];
}

/*
 * Delete a variant widget this deck made, if nothing plays it directly. A variant is never in a
 * playlist (the screen gets it by a server-side swap, lib/slide-shapes.js), but an operator could
 * have added one by hand, and the same rule as base widgets applies: never blank a screen. Pinned
 * to the deck's workspace, like every delete here.
 */
function dropVariantWidget(db, widgetId, wsId) {
  const stillUsed = db.prepare('SELECT COUNT(*) AS n FROM playlist_items WHERE widget_id = ?').get(widgetId).n;
  if (stillUsed) return 0;
  return db.prepare("DELETE FROM widgets WHERE id = ? AND widget_type = 'slide' AND workspace_id IS ?").run(widgetId, wsId).changes;
}

/*
 * #1093: one widget per slide per extra shape. Runs inside publishDeck's transaction, after the
 * base widgets are settled (each slide's widget_id is final). The prior record is the server's
 * own, as with published_widget_ids: a variant is reused only if it is still a slide widget of
 * this workspace, and anything in the old record that this publish did not keep is removed.
 *
 * `changed` gets the BASE widget id of every slide whose variant was created, changed or removed,
 * so the caller pushes the screens playing that slide (the swap happens in their payload).
 */
function publishVariants(db, { normalized, wsId, userId, ts, prior, changed, names }) {
  const priorRec = parseVariants(prior);
  const variants = {};
  const keep = new Set();
  const check = db.prepare("SELECT * FROM widgets WHERE id = ? AND widget_type = 'slide'");
  for (const aspect of Object.keys(normalized.shapes || {})) {
    const old = priorRec[aspect] || {};
    // Settle every variant id first, so a tap can point at a slide published later in the deck.
    const byBase = new Map();
    for (const s of normalized.slides) {
      const was = old[s.widget_id] ? check.get(old[s.widget_id]) : null;
      byBase.set(s.widget_id, (was && was.workspace_id === wsId) ? was : null);
    }
    const ids = new Map(normalized.slides.map((s) => [s.widget_id, byBase.get(s.widget_id) ? byBase.get(s.widget_id).id : uuidv4()]));
    const linkMap = new Map(normalized.slides.map((s) => [s.id, ids.get(s.widget_id)]));
    variants[aspect] = {};
    for (const s of normalized.slides) {
      const config = slideWidgetConfig(normalized, s, linkMap, aspect);
      const name = `${names.get(s.widget_id) || s.name} (${aspect})`;
      const existing = byBase.get(s.widget_id);
      if (existing) {
        if (existing.config !== config || existing.name !== name) {
          db.prepare('UPDATE widgets SET name = ?, config = ?, updated_at = ? WHERE id = ?').run(name, config, ts, existing.id);
          if (existing.config !== config) changed.push(s.widget_id);
        }
      } else {
        db.prepare(`INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config, created_at, updated_at)
                    VALUES (?,?,?,'slide',?,?,?,?)`).run(ids.get(s.widget_id), userId, wsId, name, config, ts, ts);
        changed.push(s.widget_id);
      }
      variants[aspect][s.widget_id] = ids.get(s.widget_id);
      keep.add(ids.get(s.widget_id));
    }
  }
  let removed = 0;
  for (const [aspect, map] of Object.entries(priorRec)) {
    for (const [base, vId] of Object.entries(map)) {
      if (keep.has(vId)) continue;
      removed += dropVariantWidget(db, vId, wsId);
      if (!(variants[aspect] && variants[aspect][base])) changed.push(base);
    }
  }
  // De-duplicated in place: the caller pushes each screen once.
  const uniq = [...new Set(changed)];
  changed.length = 0;
  changed.push(...uniq);
  return { variants, removed };
}

module.exports = {
  MAX_SLIDES, MIN_DWELL, MAX_DWELL, MAX_EXTRA_SHAPES,
  normalizeShapes, parseVariants, variantIds, dropVariantWidget,
  normalizeDeck, deckWarnings, publishDeck, slideWidgetConfig,
  ASPECTS,
  normalizeAspect,
  normalizeLedGrid,
};
