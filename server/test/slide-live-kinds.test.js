'use strict';

/*
 * The four kinds ported out of the designer: qr, clock, date, countdown.
 *
 * ⚠️ WHY THIS PORT NEEDED ITS OWN SECURITY ARGUMENT. frontend/js/views/designer.js implements the
 * same four features by BUILDING A SCRIPT PER ELEMENT — interpolating the element's configuration
 * into JavaScript source (`setInterval` with a date pasted in, `fetch` with a URL pasted in). Every
 * one of those interpolations is a place where operator input becomes program text, and the slide
 * renderer has spent its whole life keeping script out of its output on purpose.
 *
 * So the port is only sound if the script is a CONSTANT and the configuration travels as data. That
 * is not a property you can eyeball once and trust — it is one edit away from being false — so it
 * is asserted here directly: the emitted script is compared byte-for-byte against the constant, and
 * the constant is checked for interpolation syntax.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const R = require('../lib/slide-render');

const render = (elements, fields = {}) =>
  R.renderSlideHtml({ template: { elements }, fields });

/* An image element only becomes an <img> when its content resolves; without a resolver it is the
 * missing-photo placeholder, which is a different branch entirely. */
const renderWithImages = (elements, fields = {}) =>
  R.renderSlideHtml({ template: { elements }, fields }, { resolveImage: () => '/uploads/content/x.png' });

/** Markup that would execute or restructure the document if any escape were missing. */
const EVIL = '"><img src=x onerror=alert(1)><script>alert(2)</script>';

/*
 * ⚠️ COUNTED AGAINST THE FITTER, NOT AGAINST ZERO.
 *
 * Every slide document now carries FIT_SCRIPT — the few lines that size the stage to the deck's
 * shape and convert cqw to px for engines with no container queries. So "this document has no
 * script" stopped meaning zero <script> tags and started meaning "no LIVE_SCRIPT", which is what
 * each of these assertions was actually about: a static slide must not ship a ticker, and a QR or a
 * hostile field must not add one. Counting raw tags again would either fail on the fitter or, worse,
 * be relaxed to `<= 2` and stop catching an injected script at all.
 */
const liveScripts = (html) => (html.split(R.LIVE_SCRIPT).length - 1);
// A slide that draws glyphs also carries FONT_SCRIPT (#972), a constant like the fitter. It is taken
// out by its exact text, so an injected <script> is still counted.
const scriptTags = (html) => (html.split(R.FONT_SCRIPT).join('').match(/<script/g) || []).length;
const FITTER_SCRIPTS = 1;


/* ============ the script is a constant, and that is the whole design ============ */

test('⚠️ the live script contains NO interpolation of any kind', () => {
  /*
   * The single property everything else rests on. A `${` in this string means some element's
   * configuration is being pasted into JavaScript, which is the designer's model and the reason
   * this file argues the port had to be done differently.
   */
  assert.ok(!R.LIVE_SCRIPT.includes('${'), 'template interpolation in the live script');
  assert.ok(!/\+\s*(el|cfg|slide|e)\./.test(R.LIVE_SCRIPT), 'concatenation of an element value into source');
});

test('⚠️ the script never writes HTML — textContent only', () => {
  // The second half of the argument: even a value that arrived carrying markup lands on screen as
  // characters. An innerHTML here would reopen the exact hole the constant script closes.
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write|outerHTML/.test(R.LIVE_SCRIPT));
  assert.ok(R.LIVE_SCRIPT.includes('textContent'));
});

test('⚠️ the script contains no evaluator', () => {
  assert.ok(!/\beval\b|new Function|setTimeout\(\s*['"]/.test(R.LIVE_SCRIPT));
});

test('the emitted script is byte-identical to the constant', () => {
  const html = render([{ kind: 'clock' }]);
  assert.ok(html.includes(R.LIVE_SCRIPT), 'the document must carry the constant unmodified');
  assert.equal(liveScripts(html), 1, 'and carry it exactly once');
});

test('a live element is pinned to its own compositing layer (old-WebView repaint hardening)', () => {
  /*
   * A live element rewrites its textContent every second. On some old Android System WebViews the
   * in-place update composites over the previous frame without clearing it, so the changing glyphs
   * smear into a repeated ghost column (field report: a room-sign clock's minutes "repeating down
   * the edge"). translateZ(0) forces the element onto its own backing layer the compositor
   * re-rasterises each frame. The transform is an identity (nothing moves).
   */
  const html = render([{ kind: 'clock' }]);
  const rule = html.match(/\.live \{[^}]*\}/);
  assert.ok(rule, 'a .live CSS rule must be emitted');
  assert.match(rule[0], /transform:\s*translateZ\(0\)/, 'live element promoted to its own layer');
  assert.match(rule[0], /backface-visibility:\s*hidden/, 'and the layer clears cleanly');
});

test('⚠️ the script selector matches the class the renderer emits', () => {
  /*
   * These two live 200 lines apart and nothing but this test connects them. Rename one and every
   * clock on every screen silently stops ticking — with no error anywhere, because a selector that
   * matches nothing is not an error.
   */
  const sel = R.LIVE_SCRIPT.match(/querySelectorAll\('([^']+)'\)/);
  assert.ok(sel, 'the script must select its elements');
  const html = render([{ kind: 'clock' }]);
  assert.ok(html.includes(`class="e t ${sel[1].replace('.', '')}"`), `nothing carries ${sel[1]}`);
});

test('the script rides only on documents that need it', () => {
  // Every player fetches this document fresh on every play; shipping a ticker to a slide of static
  // text is dead weight on hardware that has little to spare.
  assert.equal(liveScripts(render([{ kind: 'head', slot: 'a' }])), 0);
  assert.equal(liveScripts(render([{ kind: 'image' }, { kind: 'box' }])), 0);
});

test('many live elements still emit exactly one script', () => {
  const html = render([{ kind: 'clock' }, { kind: 'date' }, { kind: 'countdown', slot: 'a' }]);
  assert.equal(liveScripts(html), 1);
  assert.equal(scriptTags(html), FITTER_SCRIPTS + 1, 'the fitter and the ticker, and nothing else');
});

/* ============ configuration is validated, then escaped anyway ============ */

test('⚠️ a hostile clock format / timezone / locale never reaches the document', () => {
  const html = render([{ kind: 'clock', clock_format: EVIL, tz: EVIL, locale: EVIL }]);
  assert.ok(html.includes('data-fmt="24"'), 'an unknown format must become the default');
  assert.ok(!html.includes('data-tz='), 'a malformed zone must be dropped, not emitted');
  assert.ok(!html.includes('data-loc='), 'a malformed locale must be dropped, not emitted');
  assert.ok(!html.includes('<img'), 'markup breakout');
});

test('⚠️ the countdown done-message is operator text and is escaped', () => {
  // The one value on a live element that comes straight from a field, so the one that matters most.
  const html = render([{ kind: 'countdown', slot: 'd' }], { d: EVIL });
  assert.ok(!html.includes('<img'), 'markup breakout through data-done');
  assert.ok(html.includes('&quot;&gt;&lt;img'), 'the message must survive as escaped characters');
  assert.equal(scriptTags(html), FITTER_SCRIPTS + 1, 'the payload must not add a script tag');
});

test('a legitimate zone and locale are carried through', () => {
  const html = render([{ kind: 'clock', clock_format: '12s', tz: 'America/Chicago', locale: 'en-GB' }]);
  assert.ok(html.includes('data-fmt="12s"'));
  assert.ok(html.includes('data-tz="America/Chicago"'));
  assert.ok(html.includes('data-loc="en-GB"'));
});

test('every clock format in the allowlist survives, and nothing else does', () => {
  for (const f of Object.keys(R.CLOCK_FORMATS)) {
    assert.ok(render([{ kind: 'clock', clock_format: f }]).includes(`data-fmt="${f}"`));
  }
  for (const f of ['', '36', 'HH:mm', null, 12, {}]) {
    assert.ok(render([{ kind: 'clock', clock_format: f }]).includes('data-fmt="24"'), `${f} slipped through`);
  }
});

test('every date format in the allowlist survives, and nothing else does', () => {
  for (const f of Object.keys(R.DATE_FORMATS)) {
    assert.ok(render([{ kind: 'date', date_format: f }]).includes(`data-fmt="${f}"`));
  }
  assert.ok(render([{ kind: 'date', date_format: 'yyyy-mm-dd' }]).includes('data-fmt="long"'));
});

/* ============ the countdown target ============ */

test('a countdown target is normalized to epoch milliseconds', () => {
  const n = R.normalizeSlide({ template: { elements: [{ kind: 'countdown', target: '2027-01-01T00:00:00Z' }] } });
  assert.equal(n.elements[0].cfg.target, Date.UTC(2027, 0, 1));
});

test('a numeric target is taken as milliseconds', () => {
  const n = R.normalizeSlide({ template: { elements: [{ kind: 'countdown', target: 1798761600000 }] } });
  assert.equal(n.elements[0].cfg.target, 1798761600000);
});

test('⚠️ an unusable target becomes null rather than a wrong date', () => {
  /*
   * NaN interpolated into data-to would render as "NaN", and the script's parseInt would then make
   * every countdown on the slide read as its done-message — a screen quietly announcing that an
   * event has already happened.
   */
  for (const v of ['soon', '', null, undefined, {}, NaN, -1, Date.UTC(9999, 0, 1)]) {
    const n = R.normalizeSlide({ template: { elements: [{ kind: 'countdown', target: v }] } });
    assert.equal(n.elements[0].cfg.target, null, `${String(v)} should not produce a target`);
  }
  assert.ok(!render([{ kind: 'countdown', slot: 'a', target: 'soon' }]).includes('data-to='));
});

/* ============ QR ============ */

test('a QR renders as an inline SVG with no script and no external request', () => {
  const html = render([{ kind: 'qr', slot: 'q' }], { q: 'https://screentinker.com' });
  assert.ok(html.includes('<svg'), 'no svg emitted');
  assert.equal(liveScripts(html), 0, 'a QR must not need the ticker');
  assert.equal(scriptTags(html), FITTER_SCRIPTS, 'and must not add a script of its own');
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html.match(/<svg[\s\S]*?<\/svg>/)[0]),
    'the svg must not reference a third-party renderer');
});

test('⚠️ the payload becomes geometry, never markup', () => {
  const html = render([{ kind: 'qr', slot: 'q' }], { q: EVIL });
  assert.ok(!html.includes('<img'), 'markup breakout through the payload');
  assert.ok(!html.includes('onerror=alert'), 'the payload must not appear as text either');
});

test('a different payload draws a different code', () => {
  // Guards against the placeholder-for-everything failure, where a QR renders but encodes nothing.
  const a = render([{ kind: 'qr', slot: 'q' }], { q: 'https://a.example' });
  const b = render([{ kind: 'qr', slot: 'q' }], { q: 'https://b.example' });
  assert.notEqual(a.match(/<path d="([^"]*)"/)[1], b.match(/<path d="([^"]*)"/)[1]);
});

test('⚠️ the quiet zone is present', () => {
  /*
   * Four clear modules a side are part of the spec, not padding. Without them a code still LOOKS
   * correct in the editor and frequently will not decode against a real phone — a failure nobody
   * discovers until the poster is on a wall.
   */
  const svg = R.qrSvg('https://screentinker.com', 'M', '#000000', '#FFFFFF');
  const dim = Number(svg.match(/viewBox="0 0 (\d+)/)[1]);
  const maxX = Math.max(...[...svg.matchAll(/M(\d+) (\d+)h(\d+)/g)].map((m) => +m[1] + +m[3]));
  const minX = Math.min(...[...svg.matchAll(/M(\d+) /g)].map((m) => +m[1]));
  assert.ok(minX >= 4, `modules start at ${minX}, inside the quiet zone`);
  assert.ok(dim - maxX >= 4, `modules reach ${maxX} of ${dim}, inside the quiet zone`);
});

test('an empty or unencodable payload falls back to the placeholder, not an exception', () => {
  assert.equal(R.qrSvg('', 'M', '#000', '#FFF'), null);
  assert.equal(R.qrSvg('x'.repeat(2000), 'H', '#000', '#FFF'), null, 'too long for level H');
  const html = render([{ kind: 'qr', slot: 'q' }], { q: '' });
  assert.ok(html.includes('class="ph"'), 'an empty QR should show the same quiet gap a photo does');
});

test('QR colours come from the validated palette only', () => {
  const html = render([{ kind: 'qr', slot: 'q', qr_bg: 'red;}</style><script>x()</script>' }],
    { q: 'https://a.example' });
  assert.ok(html.includes('fill="#FFFFFF"'), 'a non-hex background must fall back to white');
  assert.equal(scriptTags(html), FITTER_SCRIPTS, 'the hostile colour must not add a script');
});

/* ============ the flag split that is easy to get wrong ============ */

test('⚠️ a clock gets an @font-face; a QR does not', () => {
  /*
   * THE BUG THIS PORT COULD EASILY HAVE SHIPPED. The face filter used to read KINDS[kind].text,
   * which was right only while "reads a field" and "shows characters" were the same set. A clock
   * shows characters and reads no field: under the old flag it rendered in whatever face the panel
   * happened to have — differently on Android, Tizen and BrightSign — which is precisely the
   * failure the bundled font set was built to end, and it is invisible on the machine that authored
   * the slide because that machine has the font installed.
   */
  assert.ok(/@font-face/.test(render([{ kind: 'clock' }])), 'a clock must carry its font');
  assert.ok(/@font-face/.test(render([{ kind: 'date' }])), 'a date must carry its font');
  assert.ok(/@font-face/.test(render([{ kind: 'countdown', slot: 'a' }])), 'a countdown must carry its font');
  assert.ok(!/@font-face/.test(render([{ kind: 'qr', slot: 'q' }], { q: 'https://a.example' })),
    'a QR draws no glyphs and must not pull a font onto the wire');
});

test('the flags agree with what each kind actually emits', () => {
  for (const [kind, k] of Object.entries(R.KINDS)) {
    // Lettering is judged WITH its artwork: without it, the words are set in type as a fallback
    // (#1072, covered in lettering-needs-ai.test.js), which does need a face.
    const html = kind === 'lettering'
      ? renderWithImages([{ kind, slot: 'a', content_id: 'c' }], { a: 'https://a.example' })
      : render([{ kind, slot: 'a' }], { a: 'https://a.example' });
    assert.equal(/@font-face/.test(html), k.glyphs, `${kind}: glyphs flag disagrees with the output`);
    assert.equal(html.includes('data-live='), !!k.live, `${kind}: live flag disagrees with the output`);
  }
});

/* ============ forward and backward compatibility ============ */

test('⚠️ an older server meeting a newer deck degrades instead of throwing', () => {
  // Decks outlive the servers that render them: a slide using a kind this build has never heard of
  // must still put something on the wall.
  const n = R.normalizeSlide({ template: { elements: [{ kind: 'hologram', slot: 'a' }] } });
  assert.equal(n.elements[0].kind, 'body');
  assert.equal(n.elements[0].cfg, null);
});

test('kinds that need no configuration carry none', () => {
  // `image` is deliberately absent: it gained a `fit` setting, which has a sensible default and so
  // does not make it a `config` kind, but does give it a cfg object.
  for (const kind of ['head', 'body', 'stat', 'rule', 'box']) {
    const n = R.normalizeSlide({ template: { elements: [{ kind }] } });
    assert.equal(n.elements[0].cfg, null, `${kind} should not have gained a cfg`);
  }
});

test('⚠️ the AI generator is not offered kinds it cannot fill', () => {
  // It can write a headline. It cannot invent a URL to encode or a date to count down to, and a
  // kind built entirely from defaults reads as a broken slide rather than an empty one.
  const src = require('fs').readFileSync(require.resolve('../routes/ai.js'), 'utf8');
  const listed = src.match(/const SLIDE_KINDS = [\s\S]*?;\n/)[0];
  assert.ok(listed.includes('.config'), 'ai.js must exclude kinds that need configuration');
  // And the flag is actually set on the ones that need it, so the filter above has something to bite.
  assert.deepEqual(
    Object.keys(R.KINDS).filter((k) => R.KINDS[k].config).sort(),
    ['clock', 'countdown', 'date', 'lettering', 'qr', 'trend', 'video'],
  );
});

/* ============ the save round-trip, where this feature could lose everything silently ============ */

/*
 * ⚠️ THE TRAP THIS SECTION EXISTS FOR. lib/slide-deck.js rebuilds every stored element KEY BY KEY
 * on save — deliberately, because writing normalizeSlide's output back would rename half the
 * document. Which means any field not explicitly named there is dropped, on every save, with no
 * error: a clock loses its time zone and a countdown its target the next time the deck is touched
 * for an unrelated reason, and the editor keeps showing the operator's own choice until they
 * reload. The renderer's vocabulary and the writer's list are two halves of one duty.
 */

const deckLib = require('../lib/slide-deck');
const VIEW = require('fs').readFileSync(
  require.resolve('../../frontend/js/views/slides.js'), 'utf8');

const deckWith = (elements, fields = {}) => ({
  slides: [{ id: 's1', name: 'n', dwell_sec: 10, template: { elements }, fields }],
});
const savedEl = (deck, i = 0) => deckLib.normalizeDeck(deck).slides[0].template.elements[i];

test('⚠️ a clock keeps its format, zone and language across a save', () => {
  const e = savedEl(deckWith([{ kind: 'clock', slot: 'a', clock_format: '12s', tz: 'Europe/London', locale: 'en-GB' }]));
  assert.equal(e.clock_format, '12s');
  assert.equal(e.tz, 'Europe/London');
  assert.equal(e.locale, 'en-GB');
});

test('⚠️ a date keeps its format across a save', () => {
  const e = savedEl(deckWith([{ kind: 'date', slot: 'a', date_format: 'numeric', tz: 'Asia/Tokyo' }]));
  assert.equal(e.date_format, 'numeric');
  assert.equal(e.tz, 'Asia/Tokyo');
});

test('⚠️ a countdown keeps its target across a save', () => {
  const t = Date.UTC(2027, 5, 1, 9, 30);
  assert.equal(savedEl(deckWith([{ kind: 'countdown', slot: 'a', target: t }])).target, t);
});

test('⚠️ a QR keeps its level and background across a save', () => {
  const e = savedEl(deckWith([{ kind: 'qr', slot: 'a', qr_ec: 'H', qr_bg: '#EEEEEE' }], { a: 'https://a.example' }));
  assert.equal(e.qr_ec, 'H');
  assert.equal(e.qr_bg, '#EEEEEE');
});

test('a second save changes nothing — the document is a fixed point', () => {
  // Decks are re-saved constantly for unrelated reasons. A round-trip that drifts loses a little
  // more each time, which is the shape of failure nobody notices until it has happened everywhere.
  const deck = deckWith([
    { kind: 'clock', slot: 'a', clock_format: '12', tz: 'Europe/London' },
    { kind: 'countdown', slot: 'b', target: Date.UTC(2027, 0, 1) },
    { kind: 'qr', slot: 'c', qr_ec: 'Q' },
  ], { b: 'Open', c: 'https://a.example' });
  const once = deckLib.normalizeDeck(deck);
  assert.deepEqual(deckLib.normalizeDeck(once), once);
});

test('⚠️ hostile config does not survive a save either', () => {
  // The stored document is read back by the editor, which draws the filmstrip with innerHTML — the
  // path that was stored XSS once already. Saving is a second door onto the same decision.
  const e = savedEl(deckWith([{ kind: 'clock', slot: 'a', clock_format: EVIL, tz: EVIL, locale: EVIL }]));
  assert.equal(e.clock_format, '24');
  assert.equal(e.tz, '');
  assert.equal(e.locale, '');
});

test('a kind that needs no config gains no keys on save', () => {
  const e = savedEl(deckWith([{ kind: 'head', slot: 'a' }], { a: 'hi' }));
  for (const k of ['clock_format', 'date_format', 'tz', 'locale', 'target', 'qr_ec', 'qr_bg', 'fit']) {
    assert.ok(!(k in e), `a headline should not carry ${k}`);
  }
});

/* ============ the editor offers exactly what the server accepts ============ */

test('⚠️ the editor and the renderer agree on every allowlist', () => {
  /*
   * They are duplicated: there is no module shared between a server lib and a browser view here.
   * The failure without this test is quiet in the worst way — the editor offers a format, the
   * operator picks it, the save silently substitutes the default, and the wall shows something the
   * person who built it never chose.
   */
  const pairs = (re) => {
    const m = VIEW.match(re);
    assert.ok(m, `list not found in the editor: ${re}`);
    return [...m[1].matchAll(/\['([^']+)',/g)].map((x) => x[1]).sort();
  };
  assert.deepEqual(pairs(/const CLOCK_FORMATS = \[([\s\S]*?)\];/), Object.keys(R.CLOCK_FORMATS).sort());
  assert.deepEqual(pairs(/const DATE_FORMATS = \[([\s\S]*?)\];/), Object.keys(R.DATE_FORMATS).sort());
  assert.deepEqual(pairs(/const QR_LEVELS = \[([\s\S]*?)\];/), Object.keys(R.QR_EC).sort());
});

test('⚠️ the editor and the renderer agree on which kinds are live and which draw glyphs', () => {
  // Three flat lists in the view against three flags in KINDS. Drift here is how a clock ends up
  // without a font control, or a QR with one it cannot use.
  const names = (re) => {
    const m = VIEW.match(re);
    assert.ok(m, `list not found in the editor: ${re}`);
    return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  };
  const server = (flag) => Object.keys(R.KINDS).filter((k) => R.KINDS[k][flag]).sort();
  assert.deepEqual(names(/const LIVE_KINDS = \[([^\]]*)\];/), server('live'));
  assert.deepEqual(names(/const GLYPH_KINDS = \[([^\]]*)\];/), server('glyphs'));
  assert.deepEqual(names(/const TEXT_KINDS = \[([^\]]*)\];/), server('text'));
});

/* ============ the defect a screenshot found and no amount of reading did ============ */

test('⚠️ a QR added with no styling is BLACK ON WHITE, not white on white', () => {
  /*
   * THE BUG. The modules originally inherited style.color, the way every text kind does — and
   * style.color defaults to #FFFFFF, because slides are usually light text on a dark background.
   * So a QR dropped onto a slide rendered as white modules on the white panel behind them: a solid
   * white square. Every assertion in this file still passed. The path data was all there, the quiet
   * zone was right, the payload encoded correctly. It only showed up as an image.
   */
  const html = render([{ kind: 'qr', slot: 'q' }], { q: 'https://screentinker.com' });
  const fills = [...html.matchAll(/fill="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(fills, ['#FFFFFF', '#000000'], 'panel white, modules black');
  assert.notEqual(fills[0], fills[1], 'a QR whose modules match its panel is a blank square');
});

test('⚠️ the modules do not follow style.color', () => {
  // The wiring that caused it. A slide's text colour has nothing to do with whether a code scans.
  const html = render([{ kind: 'qr', slot: 'q', style: { color: '#FF0000' } }], { q: 'https://a.example' });
  assert.ok(!html.includes('fill="#FF0000"'), 'the element colour must not reach the modules');
});

test('a deliberate colour choice is still honoured', () => {
  const html = render([{ kind: 'qr', slot: 'q', qr_fg: '#003366', qr_bg: '#FFEECC' }], { q: 'https://a.example' });
  assert.ok(html.includes('fill="#FFEECC"') && html.includes('fill="#003366"'));
});

test('⚠️ a QR nobody can scan is a WARNING, not a silent render', () => {
  /*
   * The one element that can be drawn perfectly and still not work: a camera decodes by
   * thresholding light against dark, so a low-contrast pair yields something unmistakably a QR
   * that no phone reads — and the author cannot tell by looking at it.
   */
  const warn = deckLib.deckWarnings(deckLib.normalizeDeck({
    slides: [{ id: 's1', name: 'Poster', dwell_sec: 10,
      template: { elements: [{ kind: 'qr', slot: 'q', qr_fg: '#EEEEEE', qr_bg: '#FFFFFF' }] },
      fields: { q: 'https://a.example' } }],
  }));
  const hit = warn.find((w) => w.kind === 'qr-contrast');
  assert.ok(hit, 'a white-on-white QR must warn');
  assert.ok(hit.contrast < 3, `contrast reported as ${hit.contrast}`);
  assert.match(hit.message, /camera/i);
});

test('a normal QR produces no warning', () => {
  const warn = deckLib.deckWarnings(deckLib.normalizeDeck({
    slides: [{ id: 's1', name: 'Poster', dwell_sec: 10,
      template: { elements: [{ kind: 'qr', slot: 'q' }] }, fields: { q: 'https://a.example' } }],
  }));
  assert.equal(warn.filter((w) => w.kind === 'qr-contrast').length, 0);
});

test('the QR foreground survives a save like every other config field', () => {
  const e = savedEl(deckWith([{ kind: 'qr', slot: 'a', qr_fg: '#112233' }], { a: 'https://a.example' }));
  assert.equal(e.qr_fg, '#112233');
});

/* ============ how a photo sits in its box ============ */

test('⚠️ a cut-out fits inside its box instead of being cropped to fill it', () => {
  /*
   * THE DEFECT A SPIKE FOUND, and the reason this option exists. `cover` fills the box and crops
   * the overflow, which is right for a photograph used as a panel and wrong for an object with
   * transparency around it — the crop slices through the object. Measured: a generated pumpkin laid
   * into a 34x62 box lost its bottom third, and it reads as a bad photo rather than a setting
   * anybody would think to look for.
   */
  const cover = renderWithImages([{ kind: 'image', content_id: 'x' }]);
  const contain = renderWithImages([{ kind: 'image', content_id: 'x', fit: 'contain' }]);
  assert.ok(!/<img class="fit"/.test(cover), 'cover is the default and needs no class');
  assert.ok(/<img class="fit"/.test(contain), 'contain must be marked');
  assert.ok(/\.e img\.fit \{ object-fit:contain; \}/.test(contain), 'and the rule must be present');
});

test('⚠️ a slide authored before this option renders byte for byte as it did', () => {
  // A layout change nobody asked for is a worse bug than a missing option: these are on screens.
  const before = renderWithImages([{ kind: 'image', content_id: 'x' }, { kind: 'head', slot: 'a' }], { a: 'hi' });
  // (data-st-cid is the offline-media marker, lib/slide-render.js cidAttr: not a layout attribute.)
  assert.match(before, /<img(?: data-st-cid="[^"]+")? src=/, 'no class attribute on a default image');
  assert.ok(!before.includes('class="fit"'));
});

test('an unknown fit falls back to cover rather than reaching the markup', () => {
  const html = renderWithImages([{ kind: 'image', content_id: 'x', fit: '" onerror=alert(1)' }]);
  assert.ok(!html.includes('onerror'), 'markup breakout through fit');
  assert.ok(!html.includes('class="fit"'));
});

test('every fit in the allowlist survives, and nothing else does', () => {
  assert.deepEqual(Object.keys(R.IMAGE_FITS).sort(), ['contain', 'cover']);
  for (const f of ['fill', 'none', '', null, 7]) {
    const n = R.normalizeSlide({ template: { elements: [{ kind: 'image', fit: f }] } });
    assert.equal(n.elements[0].cfg.fit, 'cover', `${String(f)} slipped through`);
  }
});

test('fit survives a save like every other per-element setting', () => {
  // The same silent-loss trap: unnamed keys are dropped by sanitizeStored on every save.
  assert.equal(savedEl(deckWith([{ kind: 'image', slot: 'a', fit: 'contain' }])).fit, 'contain');
  assert.equal(savedEl(deckWith([{ kind: 'image', slot: 'a' }])).fit, 'cover');
});

/* ============ layered placement: keeping objects out of the words ============ */

/*
 * ⚠️ TESTED HERE BECAUSE THE FAILURE WAS SEEN ON A REAL RUN, not imagined. The plan prompt asks the
 * model to keep objects clear of the headline; a run that produced a good background, leaf and cup
 * also dropped a pair of mittens directly under "20% OFF". Asking is right — a cooperating model
 * composes better than a corrected one — but it cannot be the only defence.
 */
const AI_SRC = require('fs').readFileSync(require.resolve('../routes/ai.js'), 'utf8');

test('⚠️ object placement is ENFORCED, not merely requested in the prompt', () => {
  assert.match(AI_SRC, /function placeClear/, 'there must be a server-side placement rule');
  assert.match(AI_SRC, /box: placeClear\(/, 'and every object must go through it');
});

test('the text band is reserved and objects are pushed clear of it', () => {
  // Exercised through the module's own constants so the test cannot drift from the rule.
  const zone = AI_SRC.match(/const TEXT_ZONE = Object\.freeze\(\{ x: (\d+), y: (\d+), w: (\d+), h: (\d+) \}\)/);
  assert.ok(zone, 'TEXT_ZONE must be declared');
  const [, zx, zy, zw, zh] = zone.map(Number);
  assert.ok(zw > 40 && zh > 40, 'the reserved band must actually cover where the words sit');
  assert.ok(zx < 10 && zy < 30, 'and start where the headline starts');
});

test('⚠️ the headline box is sized for the wrap that will happen', () => {
  /*
   * A headline as short as "20% OFF" wrapped to two lines at 12cqw in a 52%-wide box and the second
   * line landed on the subhead. Nothing server-side can measure text, so the geometry has to assume
   * the wrap rather than the intent — and the subhead has to clear a two-line headline.
   */
  const head = AI_SRC.match(/slot: 'headline'[\s\S]*?box: \{ x: \d+, y: (\d+), w: (\d+) \}[\s\S]*?size_cqw: ([\d.]+)/);
  const sub = AI_SRC.match(/slot: 'subhead'[\s\S]*?box: \{ x: \d+, y: (\d+), w: (\d+) \}/);
  assert.ok(head && sub, 'both text elements must be findable');
  const headY = Number(head[1]); const headSize = Number(head[3]); const subY = Number(sub[1]);
  assert.ok(headSize <= 10, `headline at ${headSize}cqw is large enough to wrap unexpectedly`);
  assert.ok(subY - headY >= 2.5 * headSize,
    `subhead at ${subY} does not clear a two-line headline starting at ${headY} at ${headSize}cqw`);
});

test('the plan asks for text short enough for the size it is set at', () => {
  assert.match(AI_SRC, /at most 14 characters/, 'the headline length must be constrained upstream too');
});

/* ============ lettering: a picture of words that is still a record ============ */

test('⚠️ the words a lettering element depicts stay in fields', () => {
  /*
   * THE PROMISE THIS FEATURE COULD EASILY HAVE BROKEN. slide-render.js opens by arguing that the
   * changeable text must stay OUT of the layout, so somebody can come back in three months and
   * change a number. Generated lettering is an image, and the obvious implementation stops there —
   * at which point the words have ceased to exist as data, and the slide has become the thing this
   * whole module was written to prevent.
   */
  const n = R.normalizeSlide({
    template: { elements: [{ kind: 'lettering', slot: 'w', content_id: 'c' }] },
    fields: { w: 'AUTUMN SALE' },
  });
  assert.equal(n.fields.w, 'AUTUMN SALE', 'the words must survive normalization');
  assert.ok(R.KINDS.lettering.text, 'lettering must read its field');
});

test('⚠️ the artwork carries the words as alt text', () => {
  // A headline that is a picture is invisible to a screen reader, to a search, and to anyone
  // reading the document as text — and the words are the one thing we reliably know about it.
  const html = R.renderSlideHtml({
    template: { elements: [{ kind: 'lettering', slot: 'w', content_id: 'c' }] },
    fields: { w: 'AUTUMN SALE' },
  }, { resolveImage: () => '/uploads/content/a.png' });
  assert.match(html, /<img class="fit"(?: data-st-cid="[^"]+")? src="[^"]+" alt="AUTUMN SALE">/);
});

test('⚠️ words that look like markup are escaped into the alt attribute', () => {
  const html = R.renderSlideHtml({
    template: { elements: [{ kind: 'lettering', slot: 'w', content_id: 'c' }] },
    fields: { w: EVIL },
  }, { resolveImage: () => '/uploads/content/a.png' });
  assert.ok(!html.includes('<img src=x'), 'markup breakout through alt');
  assert.ok(html.includes('&quot;'), 'the words must survive as escaped characters');
});

test('⚠️ lettering can never be cropped, and the setting is not offered', () => {
  /*
   * Cropping a word is not a styling choice — it removes letters, and "20% OF" two feet tall on a
   * wall is worse than no slide. So `contain` is fixed here rather than defaulted.
   */
  for (const attempt of ['cover', 'fill', '', null]) {
    const n = R.normalizeSlide({ template: { elements: [{ kind: 'lettering', slot: 'w', fit: attempt }] } });
    assert.equal(n.elements[0].cfg.fit, 'contain', `fit=${String(attempt)} must not take effect`);
  }
  const html = R.renderSlideHtml({
    template: { elements: [{ kind: 'lettering', slot: 'w', content_id: 'c', fit: 'cover' }] },
    fields: { w: 'HI' },
  }, { resolveImage: () => '/u/a.png' });
  assert.match(html, /<img class="fit"/, 'the artwork must always be contained');
});

test('lettering draws no glyphs of its own, so it pulls no font onto the wire', () => {
  const html = R.renderSlideHtml({
    template: { elements: [{ kind: 'lettering', slot: 'w', content_id: 'c' }] },
    fields: { w: 'HI' },
  }, { resolveImage: () => '/u/a.png' });
  assert.ok(!/@font-face/.test(html), 'the words are painted into the image, not set in a face');
});

test('lettering with no artwork yet shows its words in type rather than breaking', () => {
  // The element is placeable before it has been generated, and a missing upload must not throw.
  // #1072: the words reach the screen as type; only an element with no words is the placeholder.
  const html = R.renderSlideHtml({
    template: { elements: [{ kind: 'lettering', slot: 'w' }] }, fields: { w: 'HI' },
  });
  assert.match(html, /<div class="e t"[^>]*>HI<\/div>/);
  const empty = R.renderSlideHtml({ template: { elements: [{ kind: 'lettering', slot: 'w' }] }, fields: { w: '' } });
  assert.ok(empty.includes('class="ph"'));
});

test('lettering survives a save, words and all', () => {
  const deck = deckWith([{ kind: 'lettering', slot: 'w', content_id: 'c' }], { w: 'AUTUMN SALE' });
  const saved = deckLib.normalizeDeck(deck).slides[0];
  assert.equal(saved.template.elements[0].kind, 'lettering');
  assert.equal(saved.template.elements[0].fit, 'contain');
  assert.equal(saved.fields.w, 'AUTUMN SALE');
});

test('⚠️ the operator is told to check the spelling, every time', () => {
  /*
   * Nothing server-side can verify that the picture spells the headline, and a misspelled word set
   * two feet tall is the worst thing this feature can produce. The operator is the check, so the
   * route has to tell them there is something to check.
   */
  assert.match(AI_SRC, /check it reads/i, 'the route must warn about generated spelling');
});

test('⚠️ lettering falls back to real type rather than leaving no headline', () => {
  // A slide whose whole purpose is to say one thing must not come back saying nothing because an
  // image endpoint had a bad minute.
  assert.match(AI_SRC, /letteringDone/, 'there must be a fallback path');
  assert.match(AI_SRC, /if \(headline && !letteringDone\)/, 'and it must emit a real head element');
});

test('the AI slide generator is not offered lettering either', () => {
  // Like qr and countdown: it cannot produce a content_id, so a lettering element from it would be
  // a permanent empty placeholder.
  assert.ok(R.KINDS.lettering.config, 'lettering must be a config kind');
});

test('⚠️ the subhead is sized for its length, because the model ignores the cap it is given', () => {
  /*
   * The plan prompt asks for at most 40 characters; a real run answered with 48 — "Autumn Sale -
   * Warm up your home with rustic charm" — which at a fixed 4.5cqw wrapped to three lines and ran
   * out of the bottom of the text band and over the objects. Asking is still worth doing, but the
   * geometry cannot depend on the answer.
   */
  assert.match(AI_SRC, /function subheadSize/, 'the subhead size must be derived, not fixed');
  assert.match(AI_SRC, /size_cqw: subheadSize\(subhead\)/, 'and actually used');
  const fn = AI_SRC.match(/function subheadSize\(text\) \{[\s\S]*?\n\}/)[0];
  // eslint-disable-next-line no-new-func
  const subheadSize = new Function(`${fn}; return subheadSize;`)();
  assert.ok(subheadSize('Autumn Sale') > subheadSize('Autumn Sale - Warm up your home with rustic charm'),
    'a longer subhead must be set smaller');
  assert.equal(subheadSize('x'.repeat(48)), 3.6);
  assert.ok(subheadSize('x'.repeat(200)) >= 3, 'and never collapse to nothing');
});

/* ============ video backgrounds ============ */

const renderBg = (template, fields = {}, urls = {}) =>
  R.renderSlideHtml({ template, fields }, { resolveImage: (id) => urls[id] || null });

test('a video background renders as a muted, looping, autoplaying layer', () => {
  const html = renderBg({ background_video_content_id: 'v', elements: [] }, {},
    { v: '/uploads/content/clip.mp4' });
  const tag = html.match(/<video[^>]*>/)[0];
  for (const attr of ['autoplay', 'muted', 'loop', 'playsinline']) {
    assert.ok(tag.includes(attr), `a background video must be ${attr}`);
  }
  assert.ok(tag.includes('src="/uploads/content/clip.mp4"'));
});

test('⚠️ muted is not a default — there is no way to turn it off', () => {
  /*
   * Three reasons, any one sufficient: autoplay without a gesture is only permitted for muted
   * media, so an unmuted background would never start; the player already decides which ZONE owns
   * the audio and a widget cannot see out of its iframe to respect that; and scenery that talks
   * over the next zone is a support call.
   */
  const html = renderBg({ background_video_content_id: 'v', elements: [] }, {}, { v: '/c.mp4' });
  assert.match(html, /<video[^>]*\bmuted\b/);
  const src = require('fs').readFileSync(require.resolve('../lib/slide-render.js'), 'utf8');
  assert.ok(!/background_video_muted|video_audio|bg_audio/.test(src), 'muting must not be configurable');
});

test('⚠️ hwz="off" is emitted, or the video plays OVER the slide on a BrightSign', () => {
  /*
   * With hardware z-order the video decodes onto a plane the DOM sits BEHIND, so a background
   * would cover the headline and the cut-outs — the exact inverse of a background. The codebase
   * already documents this for transitions and PiP, and suppressMedia() pauses video rather than
   * covering it precisely because covering it does not work.
   */
  const html = renderBg({ background_video_content_id: 'v', elements: [] }, {}, { v: '/c.mp4' });
  assert.match(html, /<video[^>]*hwz="off"/);
});

test('⚠️ the still becomes the poster rather than being replaced', () => {
  /*
   * A slide document is fetched fresh on every play and a video is megabytes. For the seconds
   * before the first frame decodes — and for good on a panel that cannot decode it — what shows is
   * the still. Dropping it would turn every one of those cases into a black rectangle behind white
   * text.
   */
  const html = renderBg({ background_content_id: 'i', background_video_content_id: 'v', elements: [] },
    {}, { i: '/still.jpg', v: '/clip.mp4' });
  assert.match(html, /<video[^>]*poster="\/still\.jpg"/);
  assert.equal((html.match(/<div class="bg"/g) || []).length, 0,
    'the still rides as the poster, not as a second layer to paint');
});

test('a video with no still is fine, and emits no empty poster', () => {
  const html = renderBg({ background_video_content_id: 'v', elements: [] }, {}, { v: '/clip.mp4' });
  assert.ok(!html.includes('poster='), 'an absent still must not become poster=""');
});

test('the scrim still applies over a video', () => {
  // Text over moving footage is harder to read than over a still, not easier.
  const html = renderBg({ background_video_content_id: 'v', background_dim: 0.4, elements: [] },
    {}, { v: '/clip.mp4' });
  assert.match(html, /<div class="scrim" style="background:rgba\(0,0,0,0\.4\)">/);
  // Compared inside the BODY: `.scrim` also appears in the stylesheet above, so searching the whole
  // document finds the CSS rule and says the scrim comes first no matter what the layers do.
  const body = html.slice(html.indexOf('<body'));
  assert.ok(body.indexOf('<video') < body.indexOf('<div class="scrim"'),
    'the scrim must sit above the video');
});

test('a slide with neither still nor video gets no scrim, whatever the dim says', () => {
  const html = renderBg({ background_dim: 0.5, elements: [] });
  const body = html.slice(html.indexOf('<body'));
  assert.ok(!body.includes('class="scrim"'), 'a scrim over a flat colour is just a darker flat colour');
});

test('⚠️ a hostile video url cannot break out of the attribute', () => {
  const html = renderBg({ background_video_content_id: 'v', elements: [] }, {},
    { v: '" onerror=alert(1) x="' });
  /*
   * The escaped characters DO still read as "onerror=alert(1)" inside the attribute value — that is
   * the payload surviving as data, which is correct. What must not happen is the quote closing the
   * attribute, so the test is on the structure of the tag, not on the presence of the string.
   */
  const tag = html.match(/<video[^>]*>/)[0];
  assert.ok(tag.includes('&quot;'), 'the quote must be entity-encoded');
  assert.equal((tag.match(/"/g) || []).length % 2, 0, 'attribute quoting must stay balanced');
  assert.ok(!/\ssrc="[^"]*"\s+onerror/.test(tag), 'nothing may escape the src attribute');
});

test('the video background survives a save', () => {
  // The same silent-loss trap: sanitizeStored rebuilds the template key by key.
  const saved = deckLib.normalizeDeck({
    slides: [{ id: 's1', name: 'n', dwell_sec: 10,
      template: { background_video_content_id: 'vid-1', elements: [] }, fields: {} }],
  }).slides[0];
  assert.equal(saved.template.background_video_content_id, 'vid-1');
});

test('an over-long content id is refused rather than interpolated', () => {
  const n = R.normalizeSlide({ template: { background_video_content_id: 'x'.repeat(200) } });
  assert.equal(n.backgroundVideoContentId, null);
});

test('⚠️ the editor offers only video in the video picker', () => {
  /*
   * The renderer cannot tell a clip from a photo — it resolves an id to a URL and emits it — so a
   * JPEG chosen here becomes a <video> that never decodes. It would not even look broken: the
   * poster shows, so the operator gets a still and no explanation for why it does not move.
   */
  assert.match(VIEW, /function videoContent\(\)/, 'the picker must filter by type');
  assert.match(VIEW, /id="sBgVid"[\s\S]{0,200}videoContent\(\)/, 'and the select must use it');
});

/* ============ countdown units follow the element's language ============ */

/*
 * The live script, run for real against a stand-in DOM: the only way to see the words a panel
 * would show. `attrs` are the element's data- attributes exactly as the renderer wrote them.
 */
function countdownText(html, { now = Date.UTC(2027, 0, 1), language = 'en-US' } = {}) {
  const vm = require('node:vm');
  const attrs = {};
  const tag = /<div class="e t live"([^>]*)>/.exec(html);
  assert.ok(tag, 'no live element in the document');
  for (const m of tag[1].matchAll(/(data-[a-z]+)="([^"]*)"/g)) attrs[m[1]] = m[2];
  const el = { textContent: '', getAttribute: (n) => (Object.prototype.hasOwnProperty.call(attrs, n) ? attrs[n] : null) };
  const body = R.LIVE_SCRIPT.replace(/^<script>/, '').replace(/<\/script>$/, '');
  const FakeDate = class extends Date { static now() { return now; } };
  vm.runInNewContext(body, {
    document: { querySelectorAll: () => [el] },
    navigator: { language },
    setInterval: () => 0,
    Date: FakeDate, Intl, Math, String, Object, parseInt, isFinite,
  });
  return { text: el.textContent, attrs };
}
const NOW = Date.UTC(2027, 0, 1);
const IN_3D = NOW + ((3 * 24 + 4) * 3600 + 5 * 60 + 6) * 1000;
const IN_2H = NOW + (2 * 3600 + 5 * 60 + 6) * 1000;
const cd = (extra) => render([{ kind: 'countdown', slot: 'a', target: IN_3D, ...extra }], { a: 'Done' });

test('⚠️ a countdown with no locale is unchanged: no data-loc, English units', () => {
  const html = cd({});
  assert.ok(!html.includes('data-loc='), 'a stored countdown must render byte-for-byte as before');
  assert.equal(countdownText(html, { now: NOW, language: 'de-DE' }).text, '3d 4h 5m',
    'a countdown from before translated units stays English even on a German panel');
  const short = render([{ kind: 'countdown', slot: 'a', target: IN_2H }], { a: 'Done' });
  assert.equal(countdownText(short, { now: NOW }).text, '2h 5m 6s');
});

test('countdown units in German and Japanese, and English for en', () => {
  assert.equal(countdownText(cd({ locale: 'de' }), { now: NOW }).text, '3\u00a0Tg. 4\u00a0Std. 5\u00a0Min.');
  assert.equal(countdownText(cd({ locale: 'de-CH' }), { now: NOW }).text, '3\u00a0Tg. 4\u00a0Std. 5\u00a0Min.');
  assert.equal(countdownText(cd({ locale: 'ja' }), { now: NOW }).text, '3日 4時間 5分');
  assert.equal(countdownText(cd({ locale: 'en' }), { now: NOW }).text, '3d 4h 5m');
  assert.equal(countdownText(cd({ locale: 'sv' }), { now: NOW }).text, '3d 4h 5m', 'an untranslated language falls back to English');
  const short = render([{ kind: 'countdown', slot: 'a', target: IN_2H, locale: 'zh' }], { a: 'Done' });
  assert.equal(countdownText(short, { now: NOW }).text, '2小时 5分 6秒');
});

test("a countdown locale of '' follows the panel's language (a template left on auto)", () => {
  const html = cd({ locale: '' });
  const r = countdownText(html, { now: NOW, language: 'ja-JP' });
  assert.equal(r.attrs['data-loc'], 'auto');
  assert.equal(r.text, '3日 4時間 5分');
  assert.equal(countdownText(html, { now: NOW, language: 'en-GB' }).text, '3d 4h 5m');
  // A hostile tag is the screen's language, never an attribute value.
  const evil = cd({ locale: EVIL });
  assert.ok(evil.includes('data-loc="auto"'));
  assert.ok(!evil.includes('onerror'));
  // Expired: the done message, whatever the language.
  assert.equal(countdownText(cd({ locale: 'de' }), { now: IN_3D + 1000 }).text, 'Done');
});

test('⚠️ a countdown keeps its language across a save, and gains none it did not have', () => {
  assert.equal(savedEl(deckWith([{ kind: 'countdown', slot: 'a', target: IN_3D, locale: 'de' }])).locale, 'de');
  assert.equal(savedEl(deckWith([{ kind: 'countdown', slot: 'a', target: IN_3D, locale: '' }])).locale, '');
  assert.ok(!('locale' in savedEl(deckWith([{ kind: 'countdown', slot: 'a', target: IN_3D }]))));
});

test('⚠️ the editor and the renderer use the same countdown units', () => {
  const lit = (src, re) => Function(`return (${re.exec(src)[1]});`)();
  const server = lit(R.LIVE_SCRIPT, /var UNITS = (\{[\s\S]*?\n {2}\});/);
  const editor = lit(VIEW, /const COUNTDOWN_UNITS = (\{[\s\S]*?\n\});/);
  assert.deepEqual(editor, server);
  assert.deepEqual(Object.keys(server).sort(), ['de', 'en', 'es', 'fr', 'hi', 'it', 'ja', 'nl', 'pt', 'zh']);
  for (const [l, u] of Object.entries(server)) assert.equal(u.length, 4, `${l} needs day, hour, minute, second`);
});

/* ============ a clock with no zone of its own shows the SCREEN's zone ============ */

/*
 * 3.3.0 emulator pass: slide clocks showed the panel's OS clock zone (often UTC on signage), not the
 * screen's zone that schedules and the #1066 conditions use. The render route passes the screen's
 * zone; a clock or date without its own tz now reads it from the stage.
 */
function liveText(html, now) {
  const vm = require('node:vm');
  const attrs = {};
  const tag = /<div class="e t live"([^>]*)>/.exec(html);
  for (const m of tag[1].matchAll(/(data-[a-z]+)="([^"]*)"/g)) attrs[m[1]] = m[2];
  const el = { textContent: '', getAttribute: (n) => (Object.prototype.hasOwnProperty.call(attrs, n) ? attrs[n] : null) };
  const st = /<div class="stage"([^>]*)>/.exec(html);
  const stageTz = st && /data-st-ctz="([^"]*)"/.exec(st[1]);
  const stage = { getAttribute: (n) => (n === 'data-st-ctz' && stageTz ? stageTz[1] : null) };
  const body = R.LIVE_SCRIPT.replace(/^<script>/, '').replace(/<\/script>$/, '');
  const FakeDate = class extends Date { static now() { return now; } };
  vm.runInNewContext(body, {
    document: { querySelectorAll: () => [el], querySelector: (q) => (q === '.stage' ? stage : null) },
    navigator: { language: 'en-US' }, setInterval: () => 0,
    Date: FakeDate, Intl, Math, String, Object, parseInt, isFinite,
  });
  return el.textContent;
}
const AT = Date.UTC(2027, 0, 1, 15, 30);   // 15:30 UTC = 09:30 in Chicago, 00:30 next day in Tokyo

test("a clock with no zone of its own shows the screen's zone", () => {
  const html = R.renderSlideHtml({ template: { elements: [{ kind: 'clock', clock_format: '24' }] }, fields: {} }, { timezone: 'America/Chicago' });
  assert.match(html, /<div class="stage" data-st-ctz="America\/Chicago">/);
  assert.equal(liveText(html, AT), '09:30');
});

test("a clock's own zone still wins over the screen's", () => {
  const html = R.renderSlideHtml({ template: { elements: [{ kind: 'clock', clock_format: '24', tz: 'Asia/Tokyo' }] }, fields: {} }, { timezone: 'America/Chicago' });
  assert.ok(!/<div class="stage"[^>]*data-st-ctz/.test(html), 'nothing to inherit: the stage carries no zone');
  assert.equal(liveText(html, AT), '00:30');
});

test('no screen zone (the editor preview) or no clock: the slide renders as before', () => {
  const html = render([{ kind: 'clock', clock_format: '24' }]);
  assert.ok(html.includes('<div class="stage">'), 'no zone given, no attribute');
  const plain = R.renderSlideHtml({ template: { elements: [{ kind: 'head', slot: 'a' }] }, fields: { a: 'Hi' } }, { timezone: 'America/Chicago' });
  assert.ok(plain.includes('<div class="stage">'), 'a slide with no clock is byte for byte as before');
  const bad = R.renderSlideHtml({ template: { elements: [{ kind: 'clock' }] }, fields: {} }, { timezone: '"><script>' });
  assert.ok(bad.includes('<div class="stage">'), 'a zone that is not a zone is dropped');
});

test('the live script reads only the clock zone attribute, never the conditions\' data-st-tz', () => {
  // data-st-tz carries the unknown 'UTC' default on condition slides; a clock must never fall back to it.
  assert.ok(R.LIVE_SCRIPT.includes("getAttribute('data-st-ctz')"));
  assert.ok(!/getAttribute\(\s*['"]data-st-tz['"]/.test(R.LIVE_SCRIPT), 'LIVE_SCRIPT must not read data-st-tz');
});

test("a condition slide on a screen with no KNOWN zone keeps the panel's clock (conditions still get the default)", () => {
  const els = [{ kind: 'clock', clock_format: '24' }, { kind: 'head', slot: 'a', visible_when: { kind: 'days', days: [1, 2, 3, 4, 5, 6, 7] } }];
  const html = R.renderSlideHtml({ template: { elements: els }, fields: { a: 'Hi' } }, { timezone: 'UTC', clockTimezone: null });
  assert.match(html, /<div class="stage" data-st-tz="UTC" data-st-vv="[^"]*">/, 'the conditions keep their zone as before');
  assert.ok(!/<div class="stage"[^>]*data-st-ctz/.test(html), 'but the clock gets none: an unknown zone must not move it to UTC');
  const known = R.renderSlideHtml({ template: { elements: els }, fields: { a: 'Hi' } }, { timezone: 'America/Chicago', clockTimezone: 'America/Chicago' });
  assert.match(known, /data-st-tz="America\/Chicago"[^>]*data-st-ctz="America\/Chicago"/);
  assert.equal(liveText(known, AT), '09:30');
});

/*
 * regression-5 (qa-tv-2 in slides): a live clock or date with no locale used the JS engine's ICU
 * default (Intl.DateTimeFormat(undefined)), which is Korean on LG webOS 4 while navigator.language
 * is en-US. It now uses the screen's language, as the clock widget does (lib/screen-locale.js).
 */
function liveTextIn(html, { now, language }) {
  const vm = require('node:vm');
  const attrs = {};
  const tag = /<div class="e t live"([^>]*)>/.exec(html);
  for (const m of tag[1].matchAll(/(data-[a-z]+)="([^"]*)"/g)) attrs[m[1]] = m[2];
  const el = { textContent: '', getAttribute: (n) => (Object.prototype.hasOwnProperty.call(attrs, n) ? attrs[n] : null) };
  const seen = [];
  const RecIntl = { DateTimeFormat: Object.assign(function (l, o) { seen.push(l); return new Intl.DateTimeFormat(l, o); }, { supportedLocalesOf: (x) => Intl.DateTimeFormat.supportedLocalesOf(x) }) };
  const body = R.LIVE_SCRIPT.replace(/^<script>/, '').replace(/<\/script>$/, '');
  const FakeDate = class extends Date { static now() { return now; } };
  vm.runInNewContext(body, {
    document: { querySelectorAll: () => [el], querySelector: () => null },
    navigator: { language }, setInterval: () => 0,
    Date: FakeDate, Intl: RecIntl, Math, String, Object, parseInt, isFinite,
  });
  return { text: el.textContent, seen };
}

test('regression-5: a slide clock and date with no locale use the screen language, never the engine default', () => {
  const date = render([{ kind: 'date', date_format: 'long', tz: 'UTC' }]);
  const de = liveTextIn(date, { now: AT, language: 'de-DE' });
  assert.equal(de.text, new Intl.DateTimeFormat('de-DE', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(AT)));
  assert.ok(!de.seen.includes(undefined), `formatted with ${JSON.stringify(de.seen)}`);
  const clock = render([{ kind: 'clock', clock_format: '12', tz: 'UTC' }]);
  const en = liveTextIn(clock, { now: AT, language: 'en-US' });
  assert.ok(!en.seen.includes(undefined), `formatted with ${JSON.stringify(en.seen)}`);
  assert.match(en.text, /03:30\s?PM/);
  // A locale the element names still wins.
  const fr = liveTextIn(render([{ kind: 'date', date_format: 'long', tz: 'UTC', locale: 'fr' }]), { now: AT, language: 'de-DE' });
  assert.match(fr.text, /janvier/);
});

test('regression-5: the kiosk clock and the headlines widget use the screen language too', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const kiosk = fs.readFileSync(path.join(__dirname, '..', 'routes', 'kiosk.js'), 'utf8');
  assert.match(kiosk, /SCREEN_LOCALE_JS/);
  assert.doesNotMatch(kiosk, /toLocaleTimeString\(\)/, 'no bare engine-default clock');
  const widgets = fs.readFileSync(path.join(__dirname, '..', 'routes', 'widgets.js'), 'utf8');
  assert.doesNotMatch(widgets, /toLocale(?:Time|Date)?String\(undefined/, 'no engine-default formatting in widget pages');
  // The helper itself (also what the clock widget inlines).
  const vm = require('node:vm');
  const { SCREEN_LOCALE_JS } = require('../lib/screen-locale');
  const pick = (navigator) => vm.runInNewContext(`${SCREEN_LOCALE_JS}; screenLocale()`, { navigator, Intl, Date });
  assert.equal(pick({ language: 'en-US' }), 'en-US');
  assert.equal(pick({ language: '', languages: ['ja'] }), 'ja');
  assert.equal(pick(undefined), 'en');
});

/* ============ a 24-hour clock is zero-padded on old engines too ============ */

/*
 * QA pass 3 (players-6): Chrome 53 (the Android 7 WebView) ignores hour:'2-digit' when hour12 is
 * false, so a 24-hour slide clock read '5:04' there and '05:04' everywhere else. The stand-in Intl
 * below formats as that engine does (hour not padded, no formatToParts); the live script must pad it.
 */
function clockOnOldEngine(html, now) {
  const vm = require('node:vm');
  const attrs = {};
  const tag = /<div class="e t live"([^>]*)>/.exec(html);
  for (const m of tag[1].matchAll(/(data-[a-z]+)="([^"]*)"/g)) attrs[m[1]] = m[2];
  const el = { textContent: '', getAttribute: (n) => (Object.prototype.hasOwnProperty.call(attrs, n) ? attrs[n] : null) };
  function DateTimeFormat(l, o) {
    const real = new Intl.DateTimeFormat(l, o);
    return {
      format: (d) => (o && o.hour12 === false || (o && o.hourCycle === 'h23') ? real.format(d).replace(/^0(?=[0-9])/, '') : real.format(d)),
      resolvedOptions: () => ({ ...real.resolvedOptions(), hourCycle: undefined }),
    };
  }
  DateTimeFormat.supportedLocalesOf = (x) => Intl.DateTimeFormat.supportedLocalesOf(x);
  const body = R.LIVE_SCRIPT.replace(/^<script>/, '').replace(/<\/script>$/, '');
  const FakeDate = class extends Date { static now() { return now; } };
  vm.runInNewContext(body, {
    document: { querySelectorAll: () => [el], querySelector: () => null },
    navigator: { language: 'en-US' }, setInterval: () => 0,
    Date: FakeDate, Intl: { DateTimeFormat }, Math, String, Object, parseInt, isFinite,
  });
  return el.textContent;
}

test('a 24-hour slide clock pads its hour on an engine whose Intl does not (Chrome 53)', () => {
  const at = Date.UTC(2027, 0, 1, 5, 4, 9);
  const c = (extra) => render([{ kind: 'clock', tz: 'UTC', ...extra }]);
  assert.equal(clockOnOldEngine(c({ clock_format: '24', locale: 'ja-JP' }), at), '05:04');
  assert.equal(clockOnOldEngine(c({ clock_format: '24s', locale: 'de-DE' }), at), '05:04:09');
  assert.equal(clockOnOldEngine(c({ clock_format: '24', locale: 'en-GB' }), Date.UTC(2027, 0, 1, 15, 4)), '15:04', 'two digits stay as they are');
  // 12-hour is left exactly as the engine formats it.
  assert.equal(clockOnOldEngine(c({ clock_format: '12', locale: 'en-US' }), at),
    new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'UTC' }).format(new Date(at)));
});
