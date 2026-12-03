'use strict';

/*
 * "Show this element when ..." on slide elements (lib/slide-visibility.js):
 *
 *   - the evaluator: field comparisons, times of day, instants from fields (with and without an
 *     offset, German dates, Unix seconds), offsets, windows across midnight, weekday fields in
 *     every dashboard language, weekday boxes, the screen's zone across daylight saving, and the
 *     "if data is missing" choice
 *   - normalize is total: junk in, null or a clean condition out
 *   - the file is ES5 with no closing-tag sequence, because the slide page inlines it for old engines
 *   - the renderer: a slide WITHOUT a condition renders byte for byte as before (screens cache the
 *     page by rev, so a changed page reloads every screen); with one, the first paint is decided on
 *     the server, the values are escaped, and the page carries the evaluator
 *   - the deck keeps the condition on save; a slide with one follows the screen's zone (and salts
 *     its rev when the zone changes, like a clock that follows the screen)
 *   - the editor's Condition tab is wired and translated in every locale
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const V = require('../lib/slide-visibility');
const R = require('../lib/slide-render');

const ROOT = path.join(__dirname, '..', '..');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'lib', 'slide-visibility.js'), 'utf8');

const at = (iso) => Date.parse(iso);
const ev = (raw, values, now, tz) => V.evaluate(V.normalize(raw), values, now, tz);
const F = (k) => `{{ds:raum.${k}}}`;

/* ============ evaluator ============ */

test('value conditions: filled, empty, text ignoring case, numbers with a decimal comma, field vs field', () => {
  const now = at('2026-12-03T12:00:00Z');
  const vals = { 'raum.status': 'Frei', 'raum.leer': '  ', 'raum.preis': '4,50', 'raum.alt': '5.20', 'raum.bestand': 0 };
  assert.equal(ev({ kind: 'value', field: F('status'), op: 'filled' }, vals, now), true);
  assert.equal(ev({ kind: 'value', field: F('leer'), op: 'empty' }, vals, now), true);
  assert.equal(ev({ kind: 'value', field: F('leer'), op: 'filled' }, vals, now), false);
  assert.equal(ev({ kind: 'value', field: F('status'), op: 'eq', value: 'frei' }, vals, now), true);
  assert.equal(ev({ kind: 'value', field: F('status'), op: 'neq', value: 'besetzt' }, vals, now), true);
  assert.equal(ev({ kind: 'value', field: F('preis'), op: 'lt', value: '4.6' }, vals, now), true);
  assert.equal(ev({ kind: 'value', field: F('preis'), op: 'lt', other: F('alt') }, vals, now), true);
  assert.equal(ev({ kind: 'value', field: F('bestand'), op: 'eq', value: '0' }, vals, now), true);
  assert.equal(ev({ kind: 'value', field: F('bestand'), op: 'lte', value: '0' }, vals, now), true);
  // A slug matches whatever its case in the tag.
  assert.equal(ev({ kind: 'value', field: '{{ds:RAUM.status}}', op: 'filled' }, vals, now), true);
  // Dates compare as dates, not as text.
  assert.equal(ev({ kind: 'value', field: F('a'), op: 'lt', other: F('b') },
    { 'raum.a': '09.01.2026', 'raum.b': '2026-01-10' }, now, 'UTC'), true);
  // gt between text and a number cannot be answered: the missing rule decides.
  assert.equal(ev({ kind: 'value', field: F('status'), op: 'gt', value: '3' }, vals, now), false);
  assert.equal(ev({ kind: 'value', field: F('status'), op: 'gt', value: '3', missing: 'show' }, vals, now), true);
});

test('missing or unreadable data follows the element\'s choice, hide by default', () => {
  const now = at('2026-12-03T12:00:00Z');
  for (const c of [
    { kind: 'value', field: F('nope'), op: 'filled' },
    { kind: 'time', op: 'after', from: { field: F('nope') } },
    { kind: 'time', op: 'after', from: { field: F('kaputt') } },
    { kind: 'weekday', field: F('kaputt') },
  ]) {
    const vals = { 'raum.kaputt': 'irgendwann', 'raum.nope': null };
    assert.equal(ev(c, vals, now), false, JSON.stringify(c));
    assert.equal(ev({ ...c, missing: 'show' }, vals, now), true, JSON.stringify(c));
  }
  // No values at all (the source has never synced).
  assert.equal(ev({ kind: 'value', field: F('x'), op: 'empty' }, undefined, now), false);
  // An object value is not a value.
  assert.equal(ev({ kind: 'value', field: F('o'), op: 'filled' }, { 'raum.o': { a: 1 } }, now), false);
});

test('time: now between two field instants, with and without an offset, German dates and Unix seconds', () => {
  const tz = 'Europe/Berlin';
  const vals = {
    'raum.start': '2026-12-03 13:00',              // wall clock in the screen zone = 12:00Z
    'raum.ende': '2026-12-03T15:00:00+01:00',      // an instant = 14:00Z
    'raum.de_start': '03.12.2026 13:00',
    'raum.unix_ende': String(at('2026-12-03T14:00:00Z') / 1000),
  };
  const c = { kind: 'time', op: 'between', from: { field: F('start') }, to: { field: F('ende') } };
  assert.equal(ev(c, vals, at('2026-12-03T11:59:00Z'), tz), false);
  assert.equal(ev(c, vals, at('2026-12-03T12:00:00Z'), tz), true);
  assert.equal(ev(c, vals, at('2026-12-03T13:59:59Z'), tz), true);
  assert.equal(ev(c, vals, at('2026-12-03T14:00:00Z'), tz), false);   // the end is exclusive
  const de = { kind: 'time', op: 'between', from: { field: F('de_start') }, to: { field: F('unix_ende') } };
  assert.equal(ev(de, vals, at('2026-12-03T13:00:00Z'), tz), true);
  assert.equal(ev(de, vals, at('2026-12-03T11:30:00Z'), tz), false);
  // "Starts soon": from 15 minutes before the start until the start.
  const soon = { kind: 'time', op: 'between', from: { field: F('start') }, from_offset: -15, to: { field: F('start') } };
  assert.equal(ev(soon, vals, at('2026-12-03T11:50:00Z'), tz), true);
  assert.equal(ev(soon, vals, at('2026-12-03T11:40:00Z'), tz), false);
  // Before / after a field.
  assert.equal(ev({ kind: 'time', op: 'before', from: { field: F('ende') } }, vals, at('2026-12-03T13:00:00Z'), tz), true);
  assert.equal(ev({ kind: 'time', op: 'after', from: { field: F('ende') } }, vals, at('2026-12-03T13:00:00Z'), tz), false);
  // The same wall-clock value means a different instant in another zone.
  assert.equal(ev(c, vals, at('2026-12-03T12:30:00Z'), 'America/New_York'), false);
});

test('time: a fixed instant, and a date without a time is the start of that day', () => {
  const c = { kind: 'time', op: 'after', from: { at: '2026-12-24T17:00:00.000Z' } };
  assert.equal(ev(c, {}, at('2026-12-24T16:59:00Z')), false);
  assert.equal(ev(c, {}, at('2026-12-24T17:00:00Z')), true);
  const until = { kind: 'time', op: 'before', from: { field: F('bis') }, from_offset: 1440 };   // through the whole day
  assert.equal(ev(until, { 'raum.bis': '2026-12-24' }, at('2026-12-24T22:00:00Z'), 'UTC'), true);
  assert.equal(ev(until, { 'raum.bis': '2026-12-24' }, at('2026-12-25T00:00:00Z'), 'UTC'), false);
});

test('time of day: daily windows read in the screen zone, across midnight and across daylight saving', () => {
  const lunch = { kind: 'time', op: 'between', from: { time: '11:00' }, to: { time: '14:00' } };
  // Berlin is UTC+1 in winter and UTC+2 in summer: 11:30 local both times.
  assert.equal(ev(lunch, {}, at('2026-01-15T10:30:00Z'), 'Europe/Berlin'), true);
  assert.equal(ev(lunch, {}, at('2026-07-15T09:30:00Z'), 'Europe/Berlin'), true);
  assert.equal(ev(lunch, {}, at('2026-07-15T10:30:00Z'), 'America/New_York'), false);   // 06:30 there
  const night = { kind: 'time', op: 'between', from: { time: '22:00' }, to: { time: '02:00' } };
  assert.equal(ev(night, {}, at('2026-01-15T23:30:00Z'), 'UTC'), true);
  assert.equal(ev(night, {}, at('2026-01-15T01:30:00Z'), 'UTC'), true);
  assert.equal(ev(night, {}, at('2026-01-15T12:00:00Z'), 'UTC'), false);
  assert.equal(ev({ kind: 'time', op: 'before', from: { time: '11:00' } }, {}, at('2026-01-15T09:00:00Z'), 'UTC'), true);
  assert.equal(ev({ kind: 'time', op: 'after', from: { time: '11:00' }, from_offset: -30 }, {}, at('2026-01-15T10:40:00Z'), 'UTC'), true);
  // A field holding a bare time is a time of day too.
  assert.equal(ev({ kind: 'time', op: 'between', from: { field: F('auf') }, to: { field: F('zu') } },
    { 'raum.auf': '08:00', 'raum.zu': '17:30 Uhr' }, at('2026-01-15T17:00:00Z'), 'UTC'), true);
  // The wall clock across the spring change: 02:30 does not exist in Berlin on 2026-03-29.
  assert.equal(V.wallToMs(2026, 3, 29, 3, 0, 0, 'Europe/Berlin'), at('2026-03-29T01:00:00Z'));
  assert.equal(V.wallToMs(2026, 10, 25, 12, 0, 0, 'Europe/Berlin'), at('2026-10-25T11:00:00Z'));
});

/*
 * The evaluator loaded fresh against a stand-in Intl, the way an old engine would run it.
 * `ignore` lists the options that engine drops: Chrome < 73 drops hourCycle, so en-US falls
 * back to its 12-hour clock unless hour12 says otherwise.
 */
function loadWithIntl(ignore, lowerDayPeriod) {
  const Real = Intl.DateTimeFormat;
  function DTF(loc, o) {
    const opts = Object.assign({}, o);
    for (const k of ignore) delete opts[k];
    const f = new Real(loc, opts);
    if (!lowerDayPeriod) return f;
    // Early V8 named the part "dayperiod".
    return { formatToParts: (d) => f.formatToParts(d).map((x) => (x.type === 'dayPeriod' ? { type: 'dayperiod', value: x.value } : x)) };
  }
  const fakeIntl = { DateTimeFormat: DTF };
  const mod = { exports: {} };
  new Function('self', 'module', 'Intl', SRC)(undefined, mod, fakeIntl);
  return mod.exports;
}

test('the hour is right on engines that ignore hourCycle (Chrome < 73) or give a dayPeriod', () => {
  const lunch = { kind: 'time', op: 'between', from: { time: '13:00' }, to: { time: '17:00' } };
  for (const [ignore, lower] of [[['hourCycle']], [['hourCycle', 'hour12']], [['hourCycle', 'hour12'], true]]) {
    const OV = loadWithIntl(ignore, lower);
    const e = (raw, now, tz) => OV.evaluate(OV.normalize(raw), {}, now, tz);
    const label = ignore.join('+') + (lower ? ' (dayperiod)' : '');
    assert.equal(OV.parts(at('2026-01-15T14:30:00Z'), 'UTC').h, 14, label);
    assert.equal(OV.parts(at('2026-01-15T00:30:00Z'), 'UTC').h, 0, label);
    assert.equal(OV.parts(at('2026-01-15T12:30:00Z'), 'UTC').h, 12, label);
    assert.equal(e(lunch, at('2026-01-15T14:30:00Z'), 'UTC'), true, label);
    assert.equal(e(lunch, at('2026-01-15T02:30:00Z'), 'UTC'), false, label);
    assert.equal(OV.wallToMs(2026, 1, 15, 14, 30, 0, 'Europe/Berlin'), at('2026-01-15T13:30:00Z'), label);
  }
});

test('weekday boxes on top of any condition, and a "days only" condition', () => {
  const thu = at('2026-12-03T12:00:00Z');   // a Thursday
  assert.equal(ev({ kind: 'days', days: [4] }, {}, thu, 'UTC'), true);
  assert.equal(ev({ kind: 'days', days: [1, 2, 3, 5] }, {}, thu, 'UTC'), false);
  // Still Wednesday in Honolulu.
  assert.equal(ev({ kind: 'days', days: [3] }, {}, at('2026-12-03T05:00:00Z'), 'Pacific/Honolulu'), true);
  const lunchWeekdays = { kind: 'time', op: 'between', from: { time: '11:00' }, to: { time: '14:00' }, days: [1, 2, 3, 4, 5] };
  assert.equal(ev(lunchWeekdays, {}, thu, 'UTC'), true);
  assert.equal(ev(lunchWeekdays, {}, at('2026-12-05T12:00:00Z'), 'UTC'), false);   // Saturday
  // The boxes hide even when data is missing and "show" is chosen: the day rule is not data.
  assert.equal(ev({ kind: 'value', field: F('x'), op: 'filled', missing: 'show', days: [6] }, {}, thu, 'UTC'), false);
});

test('weekday from a field: names in every dashboard language, ISO numbers, lists, ranges, dates', () => {
  const thu = at('2026-12-03T12:00:00Z');
  const on = (v, tz = 'UTC') => ev({ kind: 'weekday', field: F('tage') }, { 'raum.tage': v }, thu, tz);
  for (const v of ['Do', 'Donnerstag', 'thu', 'Thursday', 'jeudi', 'jueves', 'giovedì', 'quinta-feira', 'donderdag',
    'torsdag', 'czwartek', 'четверг', 'чт', '木曜日', '星期四', '周四', 'गुरुवार', '4', 'Mo-Fr', 'Fr-Do', 'Mo,Mi,Do',
    'Mo, Do', 'Mo – Fr', 'segunda-feira-sexta-feira', '2026-12-03', '03.12.2026', 'Do.']) {
    assert.equal(on(v), true, v);
  }
  for (const v of ['Mo', 'Sa,So', '7', '0', 'Fr-Mo', '2026-12-04']) assert.equal(on(v), false, v);
  assert.equal(ev({ kind: 'weekday', field: F('tage'), op: 'not_in' }, { 'raum.tage': 'Sa,So' }, thu, 'UTC'), true);
  // One unreadable part makes the whole value unreadable, rather than half-applied.
  assert.equal(on('Mo,Blumentag'), false);
  assert.equal(ev({ kind: 'weekday', field: F('tage'), missing: 'show' }, { 'raum.tage': 'Mo,Blumentag' }, thu, 'UTC'), true);
  assert.deepEqual(V.parseDays('Sa-Di'), [1, 2, 6, 7]);
});

test('weekday names: no name is claimed by two days', () => {
  const owner = {};
  for (let d = 1; d <= 7; d++) {
    for (const n of V.DAY_NAMES[d].split(' ')) {
      assert.ok(!owner[n] || owner[n] === d, `"${n}" is day ${owner[n]} and day ${d}`);
      owner[n] = d;
    }
  }
});

test('a per-condition zone replaces the screen zone; an unknown zone falls back to the panel clock', () => {
  const c = { kind: 'time', op: 'between', from: { time: '11:00' }, to: { time: '14:00' }, tz: 'Asia/Tokyo' };
  assert.equal(ev(c, {}, at('2026-01-15T03:00:00Z'), 'Europe/Berlin'), true);    // 12:00 in Tokyo
  assert.doesNotThrow(() => V.evaluate(V.normalize({ kind: 'days', days: [1, 2, 3, 4, 5, 6, 7] }), {}, Date.now(), 'Not/AZone'));
  assert.equal(V.evaluate(V.normalize({ kind: 'days', days: [1, 2, 3, 4, 5, 6, 7] }), {}, Date.now(), 'Not/AZone'), true);
});

test('normalize is total: junk gives null, a valid condition comes back clean', () => {
  for (const junk of [null, 1, 'x', [], {}, { kind: 'eval' }, { kind: 'value' }, { kind: 'value', field: 'status' },
    { kind: 'time', op: 'between', from: { time: '08:00' } }, { kind: 'time', from: { time: '25:00' } },
    { kind: 'days', days: [] }, { kind: 'days', days: [9, 'x'] }, { kind: 'weekday', field: '{{ds:a.b}}"><b>' }]) {
    assert.equal(V.normalize(junk), null, JSON.stringify(junk));
  }
  const c = V.normalize({ kind: 'time', op: 'nope', from: { time: '8:05', field: 'not a tag' }, from_offset: 99999,
    days: [7, 0, 3, 3, 8], missing: 'maybe', tz: 'Europe/Berlin"><script>', extra: 'dropped' });
  assert.deepEqual(c, { kind: 'time', op: 'after', from: { time: '08:05' }, from_offset: 10080, days: [3, 7], missing: 'hide' });
  const v = V.normalize({ kind: 'value', field: F('a'), op: 'eq', value: 'x'.repeat(500) });
  assert.equal(v.value.length, 200);
  assert.deepEqual(V.normalize({ kind: 'time', op: 'after', from: { at: '2026-12-24T18:00:00+01:00' } }).from, { at: '2026-12-24T17:00:00.000Z' });
  assert.deepEqual(V.refs(V.normalize({ kind: 'time', op: 'between', from: { field: F('a') }, to: { field: F('b') } })), [F('a'), F('b')]);
});

test('the evaluator is ES5 with no closing-tag sequence (it is inlined into the slide page)', () => {
  assert.equal(SRC.includes('</'), false);
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(code, /=>|\bconst\s|\blet\s|`|\bclass\s/);
  // It runs in a bare scope, the way the page runs it, and installs itself on the global object.
  const sandbox = {};
  new Function('self', SRC)(sandbox);
  assert.equal(typeof sandbox.STSlideVis.evaluate, 'function');
});

/* ============ renderer ============ */

const base = () => ({
  template: { elements: [
    { slot: 'a', kind: 'head', box: { x: 0, y: 0, w: 50 } },
    { slot: 'b', kind: 'box', box: { x: 0, y: 50, w: 50, h: 20 }, exit: { animation: 'fade', duration: 0.5, lead: 1 } },
  ] },
  fields: { a: 'Frei' },
});

test('a slide without a condition renders byte for byte as before', () => {
  const s = base();
  const html = R.renderSlideHtml(s);
  assert.doesNotMatch(html, /data-st-vc|data-st-vv|STSlideVis|\.vh/);
  // A junk condition is no condition, and leaves the page alone too.
  const junk = base(); junk.template.elements[0].visible_when = { kind: 'nonsense' };
  assert.equal(R.renderSlideHtml(junk), html);
  // The exit attribute still lands in front of the class (the replace it shares with conditions).
  assert.match(html, /<div data-st-x="st-fade-out"[^>]* class="e"/);
});

test('with a condition: the server paints the first frame, escapes the values, and ships the evaluator', () => {
  const s = base();
  s.template.elements[0].visible_when = { kind: 'value', field: '{{ds:Raum.status}}', op: 'eq', value: 'frei' };
  s.template.elements[1].visible_when = { kind: 'value', field: F('status'), op: 'eq', value: 'besetzt' };
  const data = { 'raum.status': 'Frei"><img src=x onerror=alert(1)>' };
  const resolveData = (slug, key) => data[`${slug.toLowerCase()}.${key}`];
  const html = R.renderSlideHtml(s, { resolveData, timezone: 'Europe/Berlin' });
  assert.match(html, /<div data-st-vc="[^"]*" class="e vh t"/);   // "Frei\"><img…" is not "frei"
  assert.match(html, /<div data-st-x="st-fade-out"[^>]* data-st-vc="[^"]*" class="e vh"/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /data-st-tz="Europe\/Berlin"/);
  assert.match(html, /\.e\.vh \{ display:none !important; \}/);
  assert.ok(html.includes('root.STSlideVis = api'), 'the page carries the evaluator');
  const ok = R.renderSlideHtml(s, { resolveData: () => 'frei' });
  assert.match(ok, /<div data-st-vc="[^"]*" class="e t" style=/);
  // A malformed zone never reaches the page.
  assert.match(R.renderSlideHtml(s, { resolveData, timezone: 'x"><script>' }), /data-st-tz=""/);
  // A field with no value yet is carried as null, so a later data patch can fill it.
  assert.match(R.renderSlideHtml(s), /data-st-vv="\{&quot;raum\.status&quot;:null\}"/);
});

test('the page script re-evaluates on the clock and on a data patch, in the page\'s own scope', () => {
  const s = base();
  s.template.elements[0].visible_when = { kind: 'value', field: F('status'), op: 'eq', value: 'frei' };
  const html = R.renderSlideHtml(s, { resolveData: () => 'besetzt' });
  const script = /<script>\n'use strict';[\s\S]*?<\/script>/.exec(html)[0].slice(8, -9);
  // A minimal DOM: the stage and the one element, holding a video.
  const video = { paused: false, plays: 0, pause() { this.paused = true; }, play() { this.paused = false; this.plays++; } };
  const el = { className: 'e t vh', attrs: { 'data-st-vc': JSON.stringify(V.normalize(s.template.elements[0].visible_when)) },
    getAttribute(n) { return this.attrs[n]; }, getElementsByTagName: (t) => (t === 'video' ? [video] : []) };
  const stage = { getAttribute: (n) => ({ 'data-st-tz': '', 'data-st-vv': '{"raum.status":"besetzt"}' }[n]) };
  let onMessage = null; let ticks = 0; let tick = null;
  const win = { addEventListener: (t, f) => { if (t === 'message') onMessage = f; } };
  const doc = { querySelector: () => stage, querySelectorAll: () => [el] };
  new Function('window', 'document', 'self', 'setInterval', script)(win, doc, win, (f) => { ticks++; tick = f; });
  assert.equal(ticks, 1, 'a once-a-second timer');
  assert.equal(el.className, 'e t vh');
  assert.equal(video.paused, true, 'a hidden video gives its decoder back');
  // Something starts it while hidden (the offline media swap, an autoplay retry): the next tick pauses it.
  video.play();
  tick();
  assert.equal(video.paused, true, 'paused again on the next tick');
  assert.equal(el.className, 'e t vh');
  video.plays = 0;
  onMessage({ data: { type: 'st-ds-patch', id: 1, fields: { 'raum.status': 'frei', 'other.key': 'x' } } });
  assert.equal(el.className, 'e t');
  assert.equal(video.paused, false, 'and plays again once shown');
  assert.equal(video.plays, 1);
  onMessage({ data: { type: 'st-ds-patch', id: 2, fields: { 'raum.status': 'besetzt' } } });
  assert.equal(el.className, 'e t vh');
  assert.equal(video.paused, true);
  onMessage({ data: { type: 'something-else' } });
  assert.equal(el.className, 'e t vh');
});

/* ============ deck, zone, route ============ */

test('the deck keeps the condition on save, cleaned, and drops a junk one', () => {
  const deck = require('../lib/slide-deck');
  const doc = deck.normalizeDeck({ slides: [{ name: 'S', template: { elements: [
    { slot: 'a', kind: 'head', box: { x: 0, y: 0, w: 50 }, visible_when: { kind: 'days', days: [5, 1], junk: 1 } },
    { slot: 'b', kind: 'head', box: { x: 0, y: 0, w: 50 }, visible_when: { kind: 'eval' } },
  ] }, fields: { a: 'A', b: 'B' } }] });
  const els = doc.slides[0].template.elements;
  assert.deepEqual(els[0].visible_when, { kind: 'days', days: [1, 5], missing: 'hide' });
  assert.equal('visible_when' in els[1], false);
});

test('a slide with a condition follows the screen\'s zone, and its rev changes when the zone does', () => {
  const wl = require('../lib/widget-location');
  const withCond = { template: { elements: [{ kind: 'head', visible_when: { kind: 'days', days: [1] } }] } };
  const without = { template: { elements: [{ kind: 'head' }] } };
  assert.equal(wl.followsScreen('slide', withCond), true);
  assert.equal(wl.followsScreen('slide', without), false);
  assert.equal(wl.followsScreen('slide', {}), false);
  const a = wl.revSalt('slide', withCond, { timezone: 'Europe/Berlin' });
  const b = wl.revSalt('slide', withCond, { timezone: 'America/Chicago' });
  assert.ok(a > 0 && b > 0 && a !== b);
  assert.equal(wl.revSalt('slide', without, { timezone: 'Europe/Berlin' }), 0);
  // The render route hands the screen's zone to the renderer; the slide case passes it on.
  const routes = fs.readFileSync(path.join(__dirname, '..', 'routes', 'widgets.js'), 'utf8');
  assert.match(routes, /timezone: place && place\.timezone \? place\.timezone : null/);
  assert.match(routes, /fieldMarkers: opts\.fieldMarkers,[^\n]*\n\s*timezone: opts\.timezone,/);
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /app\.get\('\/player\/slide-visibility\.js'/);
});

/* ============ editor ============ */

test('the editor has a Condition tab that previews with the screens\' evaluator', () => {
  const view = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'views', 'slides.js'), 'utf8');
  const panel = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'components', 'slide-visibility-panel.js'), 'utf8');
  assert.match(view, /\['content', 'style', 'motion', 'when', 'slide'\]/);
  assert.match(view, /state\.tab === 'when'[\s\S]{0,80}renderWhenPanel\(host, e,/);
  assert.match(view, /paintVisibility\(d, e\)/);
  assert.match(panel, /\/player\/slide-visibility\.js/);
  // Every label goes through t(), and a fixed date is stored as UTC.
  assert.doesNotMatch(panel, /row\('[A-Z]/);
  assert.match(panel, /toISOString\(\)/);
});

test('every Condition tab string exists in every locale', () => {
  const panel = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'components', 'slide-visibility-panel.js'), 'utf8');
  const view = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'views', 'slides.js'), 'utf8');
  const keys = new Set([...(panel + view).matchAll(/'(slides\.when\.[a-z_]+)'/g)].map((m) => m[1]));
  for (const o of ['filled', 'empty', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'after', 'before', 'between']) keys.add(`slides.when.op_${o}`);
  keys.add('slides.tab_when');
  assert.ok(keys.size > 60, `found only ${keys.size} keys`);
  const dir = path.join(ROOT, 'frontend', 'js', 'i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const missing = [...keys].filter((k) => !src.includes(`'${k}':`));
    assert.deepEqual(missing, [], `${f} is missing Condition tab strings`);
    // Placeholders survive translation.
    for (const k of ['now_shown', 'value_read']) {
      const line = src.split('\n').find((l) => l.includes(`'slides.when.${k}':`));
      for (const ph of k === 'now_shown' ? ['{time}', '{zone}'] : ['{field}', '{value}', '{read}']) {
        assert.ok(line.includes(ph), `${f} ${k} lost ${ph}`);
      }
    }
  }
});
