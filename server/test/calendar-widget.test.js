'use strict';

/*
 * The calendar widget (#1002, lib/calendar-widget.js): what reaches the page from the iCal sources
 * (recurring, all-day, zones across DST), what the screen draws at a given moment (calPlan, run
 * here exactly as inlined into the page), the cleaning of its config (colours are CSS!), and that
 * no event text can become markup.
 *
 * The SERVER runs in a zone far from every calendar here, so nothing below can pass by accident of
 * the server's own clock lining up with the calendar's.
 */
process.env.TZ = 'Pacific/Auckland';

const test = require('node:test');
const assert = require('node:assert/strict');
const acorn = require('acorn');
const cw = require('../lib/calendar-widget');
const { resolveIcalData } = require('../lib/data-sources/ical-resolver');
const { tzTable } = require('../lib/tz-table');

const DAY = 86400000;
const dayOf = (iso) => Math.floor(Date.parse(iso + 'T00:00:00Z') / DAY);
const resolverOver = (map) => (slug, key) => (map[slug] ? map[slug][key] : null);

const NY_TZ = `BEGIN:VTIMEZONE
TZID:America/New_York
BEGIN:DAYLIGHT
TZOFFSETFROM:-0500
TZOFFSETTO:-0400
DTSTART:20070311T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
TZNAME:EDT
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:-0400
TZOFFSETTO:-0500
DTSTART:20071104T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
TZNAME:EST
END:STANDARD
END:VTIMEZONE`;

const FAMILY_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//ScreenTinker Test//EN
${NY_TZ}
BEGIN:VEVENT
UID:pizza
SUMMARY:Pizza night
DTSTART;TZID=America/New_York:20261023T180000
DTEND;TZID=America/New_York:20261023T190000
RRULE:FREQ=WEEKLY
END:VEVENT
BEGIN:VEVENT
UID:bday
SUMMARY:Mia's birthday
DTSTART;VALUE=DATE:20100105
DTEND;VALUE=DATE:20100106
RRULE:FREQ=YEARLY
END:VEVENT
BEGIN:VEVENT
UID:trip
SUMMARY:Trip to the coast
DTSTART;VALUE=DATE:20261030
DTEND;VALUE=DATE:20261102
END:VEVENT
END:VCALENDAR`;

async function familyData(now) {
  return resolveIcalData({ raw_data: FAMILY_ICS, lookahead_days: 120, max_events: 200, timezone: 'America/New_York' }, now);
}

/* ---------------------------------- ICS parsing into events ---------------------------------- */

test('a weekly TZID event keeps its local time across the DST change (America/New_York)', async () => {
  const now = new Date('2026-10-28T12:00:00Z');
  const data = await familyData(now);
  const cfg = cw.normalizeConfig({ sources: [{ slug: 'family' }] });
  const evs = cw.collectEvents(cfg, resolverOver({ family: data })).filter((e) => e.t === 'Pizza night');
  // 18:00 EDT is 22:00Z; after the change on 1 November, 18:00 EST is 23:00Z.
  assert.equal(new Date(evs[0].s).toISOString(), '2026-10-30T22:00:00.000Z');
  assert.equal(new Date(evs[1].s).toISOString(), '2026-11-06T23:00:00.000Z');
  assert.equal(evs[0].a, 0);
  // And on the screen in New York both are a Friday evening at 18:00.
  const spans = tzTable('America/New_York', now.getTime(), 400 * DAY).spans;
  for (const e of evs.slice(0, 2)) {
    const wall = new Date(e.s + cw.calOffset(spans, e.s) * 60000);
    assert.equal(wall.getUTCHours(), 18);
    assert.equal(wall.getUTCDay(), 5);
  }
});

test('all-day events are calendar dates, whatever the server zone; end is exclusive', async () => {
  const data = await familyData(new Date('2026-10-28T12:00:00Z'));
  const evs = cw.collectEvents(cw.normalizeConfig({ sources: [{ slug: 'family' }] }), resolverOver({ family: data }));
  const trip = evs.find((e) => e.t === 'Trip to the coast');
  assert.deepEqual([trip.a, trip.s, trip.e], [1, dayOf('2026-10-30'), dayOf('2026-11-02')]);
  const bday = evs.find((e) => e.t === "Mia's birthday");
  assert.deepEqual([bday.a, bday.s, bday.e], [1, dayOf('2027-01-05'), dayOf('2027-01-06')]);
});

test('series with no COUNT or UNTIL are bounded (daily for a year, minutely)', async () => {
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:walk
SUMMARY:Walk the dog
DTSTART:20200101T120000Z
DTEND:20200101T123000Z
RRULE:FREQ=DAILY
END:VEVENT
BEGIN:VEVENT
UID:tick
SUMMARY:Tick
DTSTART:20200101T000000Z
DTEND:20200101T000100Z
RRULE:FREQ=MINUTELY
END:VEVENT
END:VCALENDAR`;
  const t0 = Date.now();
  const data = await resolveIcalData({ raw_data: ics, lookahead_days: 365, max_events: 200 }, new Date('2026-10-28T12:00:00Z'));
  assert.ok(Date.now() - t0 < 5000, 'expanded quickly');
  assert.equal(data.event_count, 200, 'the source ceiling holds');
  // Even a source claiming more never makes the widget read past its own cap.
  const evs = cw.collectEvents(cw.normalizeConfig({ sources: [{ slug: 'x' }] }), resolverOver({ x: { ...data, event_count: 1e9 } }));
  assert.equal(evs.length, 200);
});

test('BYHOUR/BYMINUTE/BYSECOND lists cannot explode a DAILY or YEARLY rule (no COUNT, no UNTIL)', async () => {
  const list = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i).join(',');
  for (const rule of [
    `FREQ=DAILY;BYHOUR=${list(0, 23)};BYMINUTE=${list(0, 59)};BYSECOND=${list(0, 59)}`,
    `FREQ=YEARLY;BYMONTH=${list(1, 12)};BYMONTHDAY=${list(1, 31)};BYHOUR=${list(0, 23)};BYMINUTE=${list(0, 59)};BYSECOND=${list(0, 59)}`,
  ]) {
    const ics = `BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:bomb\nSUMMARY:Bomb\nDTSTART:20260101T000000Z\nDTEND:20260101T000001Z\nRRULE:${rule}\nEND:VEVENT\nEND:VCALENDAR`;
    const t0 = Date.now();
    const data = await resolveIcalData({ raw_data: ics, lookahead_days: 365, max_events: 200 }, new Date('2026-10-28T12:00:00Z'));
    // Before the bound a month of the first rule took 24 s and a gigabyte; a year never finished.
    assert.ok(Date.now() - t0 < 5000, `${rule.slice(0, 30)}: ${Date.now() - t0} ms`);
    assert.equal(data.event_count, 200);
    assert.ok(Date.parse(data.event_0_start_iso) >= Date.parse('2026-10-28T12:00:00Z') - 1000, 'from now, not from midnight');
  }
});

test('a feed of many daily series read a year ahead is bounded as a whole, and today still shows', async () => {
  const body = Array.from({ length: 1000 }, (_, i) => `BEGIN:VEVENT\nUID:s${i}\nSUMMARY:Series ${i}\nDTSTART:20260101T${String(8 + (i % 10)).padStart(2, '0')}0000Z\nDTEND:20260101T${String(8 + (i % 10)).padStart(2, '0')}3000Z\nRRULE:FREQ=DAILY\nEND:VEVENT`).join('\n');
  const t0 = Date.now();
  const data = await resolveIcalData({ raw_data: `BEGIN:VCALENDAR\nVERSION:2.0\n${body}\nEND:VCALENDAR`, lookahead_days: 365, max_events: 200 }, new Date('2026-10-28T06:00:00Z'));
  // Unbounded, this was 365000 occurrences and 43 s of the server's event loop.
  assert.ok(Date.now() - t0 < 10000, `${Date.now() - t0} ms`);
  assert.equal(data.event_count, 200);
  assert.equal(data.event_0_start_iso.slice(0, 10), '2026-10-28', 'the nearest occurrences are kept');
});

/*
 * The budget must not cost an ordinary calendar anything (review of #1002). Each feed below is the
 * same as the one with only the events that can show, so the answer must be identical to that one's:
 * series that ended years ago, or a filtered-out invite, used to shrink every series' window.
 */
const vevent = (uid, start, rule, summary) => `BEGIN:VEVENT\nUID:${uid}\nSUMMARY:${summary}\nDTSTART${start.includes('T') ? '' : ';VALUE=DATE'}:${start}\n${start.includes('T') ? 'DURATION:PT1H' : 'DURATION:P1D'}\n${rule ? `RRULE:${rule}\n` : ''}END:VEVENT`;
const vcal = (events) => `BEGIN:VCALENDAR\nVERSION:2.0\n${events.join('\n')}\nEND:VCALENDAR`;

test('budget: series that ended long ago cost nothing, the birthday 320 days out still shows', async () => {
  const now = new Date('2026-12-02T10:00:00Z');
  const bday = vevent('bday', '20001020', 'FREQ=YEARLY', 'Bday Bob');
  const ended = Array.from({ length: 80 }, (_, i) => vevent(`old${i}`, '20150101T090000Z', 'FREQ=DAILY;UNTIL=20151231T000000Z', `Old ${i}`));
  const cfg = { lookahead_days: 365, max_events: 200, timezone: 'UTC' };
  const alone = await resolveIcalData({ ...cfg, raw_data: vcal([bday]) }, now);
  const withEnded = await resolveIcalData({ ...cfg, raw_data: vcal([...ended, bday]) }, now);
  assert.equal(alone.event_count, 1);
  assert.equal(alone.event_0_start_iso.slice(0, 10), '2027-10-20');
  assert.deepEqual(withEnded, alone);
});

test('budget: one MINUTELY invite, filtered out or not, never pushes a birthday out of the window', async () => {
  const now = new Date('2026-12-02T10:00:00Z');
  const bday = vevent('bday', '20000101', 'FREQ=YEARLY', 'Bday Ann');
  const spam = vevent('spam', '20261201T090000Z', 'FREQ=MINUTELY', 'Spam');
  const cfg = { lookahead_days: 60, max_events: 200, timezone: 'UTC' };
  const alone = await resolveIcalData({ ...cfg, filter_text: 'Bday', raw_data: vcal([bday]) }, now);
  assert.equal(alone.event_count, 1);
  assert.deepEqual(await resolveIcalData({ ...cfg, filter_text: 'Bday', raw_data: vcal([spam, bday]) }, now), alone);
  assert.deepEqual(await resolveIcalData({ ...cfg, exclude_text: 'spam', raw_data: vcal([spam, bday]) }, now),
    await resolveIcalData({ ...cfg, exclude_text: 'spam', raw_data: vcal([bday]) }, now));
  const raw = await resolveIcalData({ ...cfg, raw_events: true, raw_data: vcal([spam, bday]) }, now);
  assert.ok(raw.some((e) => e.uid.startsWith('bday@') && e.dayKey === '2027-01-01'), 'shown next to the invite too');
});

test('budget: an ordinary busy calendar is expanded in full (weekday meeting + 1000 yearly birthdays)', async () => {
  const now = new Date('2026-12-02T10:00:00Z');
  const pad = (n) => String(n).padStart(2, '0');
  const bdays = Array.from({ length: 1000 }, (_, i) => vevent(`b${i}`, `2000${pad(1 + (i % 12))}${pad(1 + (i % 28))}`, 'FREQ=YEARLY', `Bday ${i}`));
  const standup = vevent('standup', '20260105T090000Z', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'Standup');
  const raw = await resolveIcalData({ raw_events: true, raw_data: vcal([standup, ...bdays]), lookahead_days: 365, max_events: 200, timezone: 'UTC' }, now);
  const seen = new Set(raw.map((e) => e.uid.split('@')[0]));
  for (let i = 0; i < 1000; i++) assert.ok(seen.has(`b${i}`), `birthday ${i}`);
  // Every weekday from today (Auckland midnight, the server's zone here) to the end of the window.
  const end = new Date(now); end.setDate(end.getDate() + 365); end.setHours(23, 59, 59, 999);
  let weekdays = 0;
  for (let t = Date.parse('2026-12-02T09:00:00Z'); t <= end.getTime(); t += DAY) if (new Date(t).getUTCDay() % 6 !== 0) weekdays++;
  assert.equal(raw.filter((e) => e.uid.startsWith('standup@')).length, weekdays);
});

test('budget: hostile series shrink only themselves, and every one keeps its next occurrence', async () => {
  const list = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i).join(',');
  const now = new Date('2026-12-02T10:00:00Z');
  const bombs = Array.from({ length: 60 }, (_, i) => vevent(`bomb${i}`, '20250101T000000Z', `FREQ=DAILY;BYHOUR=${list(0, 23)};BYMINUTE=${list(0, 59)}`, `Bomb ${i}`));
  const weekly = vevent('gym', '20260105T180000Z', 'FREQ=WEEKLY;BYDAY=MO,TH', 'Gym');
  const bday = vevent('bday', '20000615', 'FREQ=YEARLY', 'Bday Cy');
  const t0 = Date.now();
  const raw = await resolveIcalData({ raw_events: true, raw_data: vcal([...bombs, weekly, bday]), lookahead_days: 365, max_events: 200, timezone: 'UTC' }, now);
  assert.ok(Date.now() - t0 < 10000, `${Date.now() - t0} ms`);
  const alone = await resolveIcalData({ raw_events: true, raw_data: vcal([weekly, bday]), lookahead_days: 365, max_events: 200, timezone: 'UTC' }, now);
  const quiet = raw.filter((e) => !e.uid.startsWith('bomb'));
  assert.deepEqual(quiet, alone, 'the gym and the birthday are untouched by the bombs');
  for (let i = 0; i < 60; i++) {
    const own = raw.filter((e) => e.uid.startsWith(`bomb${i}@`));
    assert.ok(own.length >= 1, `bomb ${i} keeps its next occurrence`);
    assert.ok(own[0].start.getTime() <= now.getTime() + 60000, 'the one on now');
  }
});

/* ---------------------------------------- calPlan ----------------------------------------- */

test('calPlan: days in the screen\'s zone, finished events gone, the one in progress kept', () => {
  const spans = tzTable('Europe/Berlin', Date.parse('2026-12-02T00:00:00Z'), 400 * DAY).spans;
  const now = Date.parse('2026-12-02T12:00:00Z');   // 13:00 in Berlin
  const evs = [
    { t: 'Breakfast', s: Date.parse('2026-12-02T07:00:00Z'), e: Date.parse('2026-12-02T08:00:00Z'), a: 0, c: 0, k: 0 },
    { t: 'Lunch', s: Date.parse('2026-12-02T11:30:00Z'), e: Date.parse('2026-12-02T12:30:00Z'), a: 0, c: 0, k: 0 },
    // 23:30 Berlin on the 2nd, which is already the 2nd in UTC too; and 00:30 Berlin on the 3rd, still the 2nd in UTC.
    { t: 'Late', s: Date.parse('2026-12-02T22:30:00Z'), e: Date.parse('2026-12-02T22:45:00Z'), a: 0, c: 0, k: 0 },
    { t: 'After midnight', s: Date.parse('2026-12-02T23:30:00Z'), e: Date.parse('2026-12-03T00:30:00Z'), a: 0, c: 0, k: 0 },
    // Ends at local midnight exactly: not on the next day.
    { t: 'Evening', s: Date.parse('2026-12-02T20:00:00Z'), e: Date.parse('2026-12-02T23:00:00Z'), a: 0, c: 0, k: 0 },
    { t: 'Holiday', s: dayOf('2026-12-03'), e: dayOf('2026-12-05'), a: 1, c: 1, k: 0 },
  ];
  const plan = cw.calPlan(evs, now, spans, 3, 3, 366);
  assert.equal(plan.today, dayOf('2026-12-02'));
  const titles = plan.cols.map((c) => c.items.map((i) => i.ev.t));
  assert.deepEqual(titles, [
    ['Lunch', 'Evening', 'Late'],
    ['Holiday', 'After midnight'],
    ['Holiday'],
  ]);
  assert.equal(plan.cols[1].items[0].first, true);
  assert.equal(plan.cols[2].items[0].first, false);
});

test('calPlan: the 25-hour day at the end of DST is one day (Europe/Berlin, 25 October 2026)', () => {
  const spans = tzTable('Europe/Berlin', Date.parse('2026-10-20T00:00:00Z'), 400 * DAY).spans;
  const now = Date.parse('2026-10-24T22:30:00Z');   // 00:30 CEST on the 25th
  const evs = [
    // 23:30 CET on the 25th = 22:30Z. With the summer offset it would wrongly land on the 26th.
    { t: 'Late on the long day', s: Date.parse('2026-10-25T22:30:00Z'), e: Date.parse('2026-10-25T22:50:00Z'), a: 0, c: 0, k: 0 },
    // 00:10 CET on the 26th.
    { t: 'Just after', s: Date.parse('2026-10-25T23:10:00Z'), e: Date.parse('2026-10-25T23:20:00Z'), a: 0, c: 0, k: 0 },
  ];
  const plan = cw.calPlan(evs, now, spans, 2, 0, 366);
  assert.equal(plan.today, dayOf('2026-10-25'));
  assert.deepEqual(plan.cols.map((c) => c.items.map((i) => i.ev.t)), [['Late on the long day'], ['Just after']]);
});

test('calPlan: countdowns are the next date of each title, within the horizon, soonest first', () => {
  const now = Date.parse('2026-12-02T10:00:00Z');
  const at = (iso) => Date.parse(iso);
  const evs = [
    { t: 'Pizza night', s: at('2026-12-05T18:00:00Z'), e: at('2026-12-05T20:00:00Z'), a: 0, c: 0, k: 1 },
    { t: 'Pizza Night', s: at('2026-12-12T18:00:00Z'), e: at('2026-12-12T20:00:00Z'), a: 0, c: 0, k: 1 },
    { t: 'Mia\'s birthday', s: dayOf('2026-12-11'), e: dayOf('2026-12-12'), a: 1, c: 1, k: 1 },
    { t: 'Dentist', s: at('2026-12-03T09:00:00Z'), e: at('2026-12-03T10:00:00Z'), a: 0, c: 0, k: 0 },
    { t: 'Far away', s: dayOf('2028-01-10'), e: dayOf('2028-01-11'), a: 1, c: 1, k: 1 },
    { t: 'Today thing', s: dayOf('2026-12-02'), e: dayOf('2026-12-03'), a: 1, c: 1, k: 1 },
    { t: 'Already over', s: at('2026-12-02T08:00:00Z'), e: at('2026-12-02T09:00:00Z'), a: 0, c: 0, k: 1 },
  ];
  const UTC = [{ from_ms: 0, offset_min: 0 }];
  const plan = cw.calPlan(evs, now, UTC, 1, 6, 365);
  assert.deepEqual(plan.cds.map((c) => [c.ev.t, c.days]), [['Today thing', 0], ['Pizza night', 3], ["Mia's birthday", 9]]);
  assert.equal(cw.calPlan(evs, now, UTC, 1, 2, 365).cds.length, 2, 'countdown_max');
  assert.equal(cw.calPlan(evs, now, UTC, 1, 6, 5).cds.length, 2, 'horizon');
});

test('calPlan with no zone table uses the screen\'s own clock', () => {
  const now = Date.now();
  assert.equal(cw.calDay(null, now), Math.floor((now - new Date(now).getTimezoneOffset() * 60000) / DAY));
});

/* -------------------------------------- config cleaning -------------------------------------- */

test('config: colours are rebuilt hex or a palette colour, never CSS from the config', () => {
  const evil = ['red;}</style><script>alert(1)</script>', 'url(//x)', '#fff;background:url(//x)', 'expression(1)', '#12345', { a: 1 }, 'constructor'];
  const c = cw.normalizeConfig({ sources: evil.map((color, i) => ({ slug: `s${i}`, color })) });
  for (const s of c.sources) assert.match(s.color, /^#[0-9a-f]{6}$/);
  assert.equal(cw.normalizeConfig({ sources: [{ slug: 'a', color: '#ABC' }] }).sources[0].color, '#abc');
});

test('config: slugs, limits and defaults', () => {
  const c = cw.normalizeConfig({
    sources: [{ slug: 'Family' }, { slug: 'family' }, { slug: '../x' }, { slug: 'a b' }, null, 'x', ...Array.from({ length: 20 }, (_, i) => ({ slug: `c${i}` }))],
    days: 99, countdown_max: -4, countdown_days: 'x', hour_cycle: 'h23', locale: "en'-x", theme: 'neon',
    countdown_keywords: 'Birthday, holiday;  ,TRIP\nbirthday', timezone_source: 'fixed', title: 'A\u2028B<i>',
  });
  assert.deepEqual(c.sources.map((s) => s.slug), ['family', 'c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
  assert.equal(c.sources.length, cw.MAX_SOURCES);
  assert.deepEqual([c.days, c.countdown_max, c.countdown_days, c.hour_cycle, c.locale, c.theme], [7, 0, 366, 'auto', '', 'dark']);
  assert.equal(c.countdown_keywords, 'birthday, holiday, trip');
  assert.equal(c.timezone_source, 'fixed');
  assert.equal(c.title, 'A B<i>', 'plain text; escaped where it is shown');
  assert.deepEqual(cw.normalizeConfig(null).sources, []);
  assert.equal(cw.normalizeConfig({}).timezone_source, 'screen');
});

test('collectEvents: bad dates dropped, keywords and calendar flags, location optional, a throwing source tolerated', () => {
  const src = {
    event_count: 6,
    event_0_title: 'Birthday party', event_0_start_iso: '2026-12-10T15:00:00Z', event_0_end_iso: '2026-12-10T17:00:00Z', event_0_all_day: 'false', event_0_location: 'Home',
    event_1_title: 'Bad', event_1_start_iso: 'not a date', event_1_all_day: 'false',
    event_2_title: 'Feb 31', event_2_start_iso: '2027-02-31T00:00:00.000Z', event_2_end_iso: '2027-03-01T00:00:00.000Z', event_2_all_day: 'true',
    event_3_title: 'No end', event_3_start_iso: '2026-12-11T00:00:00.000Z', event_3_all_day: 'true',
    event_4_title: { toString() { return 'object title'; } }, event_4_start_iso: '2026-12-12T10:00:00Z', event_4_end_iso: '2026-12-12T09:00:00Z', event_4_all_day: 'false',
    event_5_title: 'Forever', event_5_start_iso: '2026-12-12T00:00:00.000Z', event_5_end_iso: '2099-01-01T00:00:00.000Z', event_5_all_day: 'true',
  };
  const cfg = cw.normalizeConfig({ sources: [{ slug: 'a' }, { slug: 'b', countdown: true }, { slug: 'boom' }], countdown_keywords: 'BIRTHDAY', show_location: false });
  const evs = cw.collectEvents(cfg, (slug, key) => {
    if (slug === 'boom') throw new Error('no');
    if (slug === 'b') return key === 'event_count' ? 1 : { event_0_title: 'Holiday', event_0_start_iso: '2026-12-24T00:00:00.000Z', event_0_end_iso: '2026-12-25T00:00:00.000Z', event_0_all_day: 'true' }[key];
    return src[key];
  });
  assert.deepEqual(evs.map((e) => [e.t, e.k, e.c, e.l]), [
    ['Birthday party', 1, 0, ''], ['No end', 0, 0, ''], ['object title', 0, 0, ''], ['Forever', 0, 0, ''], ['Holiday', 1, 1, ''],
  ]);
  assert.equal(evs[1].e - evs[1].s, 1, 'an all-day event without an end lasts one day');
  assert.equal(evs[2].e, evs[2].s, 'an end before the start is clamped');
  assert.equal(evs[3].e - evs[3].s, 366, 'a span is capped');
  assert.deepEqual(cw.collectEvents(cfg, null), []);
});

/* ------------------------------------------ render ------------------------------------------ */

const NASTY = [
  '</script><script>parent.alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<!--',
  ']]><svg onload=alert(1)>',
  'a\u2028b\u2029c & "d" \'e\'',
];

function pageOf(titles, extra = {}) {
  const data = { event_count: titles.length };
  titles.forEach((t, i) => Object.assign(data, {
    [`event_${i}_title`]: t, [`event_${i}_location`]: t, [`event_${i}_all_day`]: 'false',
    [`event_${i}_start_iso`]: '2026-12-02T18:00:00Z', [`event_${i}_end_iso`]: '2026-12-02T19:00:00Z',
  }));
  return cw.renderCalendarWidget({ sources: [{ slug: 'fam', name: '<b>Fam</b>', color: '#ff0000' }, { slug: 'other', name: 'Other' }], timezone: 'America/Chicago', ...extra }, { resolveData: resolverOver({ fam: data }), now: Date.parse('2026-12-02T12:00:00Z') });
}

test('render: event text and calendar names reach the page only as escaped JSON', () => {
  const html = pageOf(NASTY);
  const m = /<script type="application\/json" id="cal-data">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, 'data block');
  assert.doesNotMatch(m[1], /[<>&\u2028\u2029]/, 'no raw < > & or line separators inside the JSON');
  const data = JSON.parse(m[1]);
  assert.deepEqual(data.ev.map((e) => e.t), NASTY.map((t) => t.replace(/[\u2028\u2029]+/g, ' ')));
  assert.equal(data.cal[0].n, '<b>Fam</b>');
  // Outside the JSON block, none of it.
  const rest = html.replace(m[0], '');
  for (const bad of ['onerror', 'parent.alert', '<img', '<svg', '<b>Fam']) assert.ok(!rest.includes(bad), bad);
  // Exactly the two script blocks the page is made of: the data and the one inline script.
  assert.equal((html.match(/<script/g) || []).length, 2);
});

test('render: the page script is ES5, sets text with textContent, and has no innerHTML', () => {
  const html = pageOf(['x']);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((x) => x[1]);
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => acorn.parse(scripts[0], { ecmaVersion: 5 }));
  assert.doesNotMatch(scripts[0], /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  assert.match(scripts[0], /textContent/);
  // A colour only touches a style after passing the screen's own hex check too.
  assert.match(scripts[0], /COLOR\.test\(c\)/);
});

test('render: the zone table, the CSP and the theme', () => {
  const html = pageOf(['x'], { theme: 'light' });
  const data = JSON.parse(/id="cal-data">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.ok(Array.isArray(data.tz) && data.tz.length >= 2, 'Chicago has DST changes within 400 days');
  assert.equal(JSON.parse(/id="cal-data">([\s\S]*?)<\/script>/.exec(pageOf(['x'], { timezone: 'Not/AZone' }))[1]).tz, null, 'an unknown zone means the screen\'s clock');
  assert.match(html, /background:#f8fafc/);
  assert.match(cw.CSP, /sandbox allow-scripts/);
  assert.match(cw.CSP, /default-src 'none'/);
  assert.doesNotMatch(cw.CSP, /connect-src|allow-same-origin/);
  assert.match(cw.renderCalendarWidget({}, {}), /cal-data/, 'no calendars still renders');
});

test('render: one zone table per zone per day, none without calendars', () => {
  const dataOf = (html) => JSON.parse(/id="cal-data">([\s\S]*?)<\/script>/.exec(html)[1]);
  const at = (iso, cfg = { sources: [{ slug: 'x' }], timezone: 'Europe/Berlin' }) => dataOf(cw.renderCalendarWidget(cfg, { resolveData: () => null, now: Date.parse(iso) })).tz;
  const morning = at('2026-12-02T00:10:00Z');
  assert.ok(morning.length >= 2);
  assert.deepEqual(at('2026-12-02T23:50:00Z'), morning, 'the same table all day (cached, and the page bytes stay put)');
  assert.notDeepEqual(at('2026-12-03T00:10:00Z'), morning);
  assert.ok(morning[0].from_ms <= Date.parse('2026-12-02T00:10:00Z') - DAY + 600000, 'starts a day back');
  assert.ok(morning[morning.length - 1].from_ms > Date.parse('2027-10-01T00:00:00Z'), 'still reaches past next October');
  assert.equal(at('2026-12-02T12:00:00Z', { sources: [], timezone: 'Europe/Berlin' }), null, 'no calendars, no table');
});

test('render: the page draws in a DOM without errors (fake DOM)', () => {
  const vm = require('node:vm');
  const html = pageOf(NASTY);
  const json = /id="cal-data">([\s\S]*?)<\/script>/.exec(html)[1];
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const all = [];
  const mk = (tag) => {
    const n = {
      tagName: tag, children: [], className: '', style: {}, _t: '', scrollHeight: 0, clientHeight: 0,
      appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
      removeChild(c) { this.children.splice(this.children.indexOf(c), 1); return c; },
      get firstChild() { return this.children[0] || null; },
      get textContent() { return this._t + this.children.map((c) => c.textContent).join(''); },
      set textContent(v) { this.children = []; this._t = String(v); },
      getElementsByClassName(cls) { const out = []; const walk = (x) => { for (const c of x.children || []) { if (c.className && c.className.split(' ').includes(cls)) out.push(c); walk(c); } }; walk(this); return out; },
    };
    all.push(n);
    return n;
  };
  const root = mk('div');
  const doc = {
    createElement: mk,
    createTextNode: (s) => ({ textContent: String(s), children: [] }),
    getElementById: (id) => (id === 'root' ? root : id === 'cal-data' ? { textContent: json } : null),
  };
  // The page reads the clock to hide past events: pin it to the fixture's morning, or this fails after 19:00 UTC on 2026-12-02.
  const NOW = Date.parse('2026-12-02T12:00:00Z');
  class FixedDate extends Date { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } }
  const ctx = { document: doc, window: { addEventListener() {} }, setInterval() {}, Date: FixedDate, Intl, JSON, Math, String };
  vm.runInNewContext(script, ctx);
  const text = root.textContent;
  for (const t of NASTY) assert.ok(text.includes(t.replace(/[\u2028\u2029]+/g, ' ')), 'drawn as text: ' + t);
  assert.ok(text.includes('<b>Fam</b>'), 'calendar name drawn as text');
  assert.ok(all.every((n) => !('innerHTML' in n)), 'nothing assigned innerHTML');
  const evEls = all.filter((n) => n.className === 'ev' || n.className === 'ev now');
  assert.ok(evEls.length >= NASTY.length);
  for (const n of evEls) assert.equal(n.style.borderLeftColor, '#ff0000');
});

/* ------------------------------------ wiring elsewhere ------------------------------------- */

test('follows the screen\'s time zone by default; a fixed zone stays put', () => {
  const wl = require('../lib/widget-location');
  const place = { lat: null, lon: null, label: '', timezone: 'Asia/Tokyo', timezoneKnown: true };
  assert.equal(wl.followsScreen('calendar', {}), true);
  assert.equal(wl.followsScreen('calendar', { timezone_source: 'fixed' }), false);
  assert.equal(wl.applyPlace('calendar', { timezone: 'UTC' }, place).timezone, 'Asia/Tokyo');
  assert.equal(wl.applyPlace('calendar', { timezone: 'UTC', timezone_source: 'fixed' }, place).timezone, 'UTC');
  // A screen with only the column's 'UTC' default (zone not known) keeps the calendar's own zone.
  assert.equal(wl.applyPlace('calendar', { timezone: 'Europe/Paris' }, { ...place, timezone: 'UTC', timezoneKnown: false }).timezone, 'Europe/Paris');
  assert.ok(wl.revSalt('calendar', {}, place) > 0);
  assert.notEqual(wl.revSalt('calendar', {}, place), wl.revSalt('calendar', {}, { ...place, timezone: 'Europe/Paris' }));
});

test('a calendar change moves the widget (whole-source binding), a rename follows the slug, players may hold it offline', () => {
  const { showsChange } = require('../lib/data-sources/service');
  const cfg = cw.normalizeConfig({ sources: [{ slug: 'family' }, { slug: 'birthdays' }] });
  assert.equal(showsChange(JSON.stringify(cfg), 'family', ['event_3_title']), true);
  assert.equal(showsChange(JSON.stringify(cfg), 'fam', ['event_3_title']), false);
  const { rewriteConfig, referencesSlug } = require('../lib/data-sources/slug-refs');
  assert.equal(referencesSlug(JSON.stringify(cfg), 'birthdays'), true);
  assert.equal(rewriteConfig(cfg, 'birthdays', 'bdays'), true);
  assert.deepEqual(cfg.sources.map((s) => s.slug), ['family', 'bdays']);
  const { offlineOf } = require('../lib/widget-offline');
  assert.deepEqual(offlineOf(null, { widget_type: 'calendar', config: '{}' }), { offline: true, media: null });
  const { BUILTIN_WIDGET_TYPES } = require('../lib/plugins/reserved');
  assert.ok(BUILTIN_WIDGET_TYPES.includes('calendar'));
});
