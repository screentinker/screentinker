'use strict';

/*
 * QA pass 2 time-2/3/4, the pure parts:
 *  - routes/schedules.js expandSchedule draws wall-clock occurrences (end = the end time of day on
 *    the same or the next date, never start + milliseconds) and looks one day back, whatever zone
 *    the server runs in: 2027 US, EU and Auckland transitions.
 *  - the dashboard reads a stamp as its fields (frontend/js/lib/schedule-calendar.js stampParts)
 *    and writes one without the browser's DST (schedule-grid.js toLocalStamp), so the edit dialog
 *    does not move a time in the browser's spring-forward gap.
 *  - lib/schedule-stamp: the validator, and the one-time repair of stored space-form times.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const Database = require('better-sqlite3');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-wallclock-'));
process.env.JWT_SECRET = 'test-secret-wallclock';
const { expandSchedule } = require('../routes/schedules');
const { normalizeWallClock, normalizeStoredScheduleStamps } = require('../lib/schedule-stamp');

function inTimezone(tz, fn) {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'TZ');
  const original = process.env.TZ;
  process.env.TZ = tz;
  try { return fn(); } finally { if (had) process.env.TZ = original; else delete process.env.TZ; }
}
const nightly = (startHM, endHM) => ({ id: 'n', recurrence: 'FREQ=DAILY', recurrence_end: null,
  start_time: `2027-01-04T${startHM}`, end_time: `2027-01-05T${endHM}` });
// The range the week route builds: local midnight of the first day to local midnight `days` later.
const range = (y, mo, d, days) => [new Date(y, mo - 1, d), new Date(y, mo - 1, d + days)];
const spans = (evs) => evs.map((e) => [e.instance_start, e.instance_end]);

for (const [tz, label, [y, mo, d]] of [
  ['America/Chicago', 'US spring forward', [2027, 3, 14]],
  ['America/New_York', 'US fall back', [2027, 11, 7]],
  ['Europe/London', 'EU spring forward', [2027, 3, 28]],
  ['Europe/Berlin', 'EU fall back', [2027, 10, 31]],
  ['Pacific/Auckland', 'NZ fall back', [2027, 4, 4]],
  ['Pacific/Auckland', 'NZ spring forward', [2027, 9, 26]],
]) {
  test(`server in ${tz}, ${label}: overnight 22:00-06:00 ends at 06:00 and the prior evening is included`, () => {
    const evs = inTimezone(tz, () => expandSchedule(nightly('22:00', '06:00'), ...range(y, mo, d, 1)));
    const p = (n) => String(n).padStart(2, '0');
    const day = `${y}-${p(mo)}-${p(d)}`;
    const prev = new Date(Date.UTC(y, mo - 1, d - 1)).toISOString().slice(0, 10);
    const next = new Date(Date.UTC(y, mo - 1, d + 1)).toISOString().slice(0, 10);
    assert.deepEqual(spans(evs), [[`${prev}T22:00:00`, `${day}T06:00:00`], [`${day}T22:00:00`, `${next}T06:00:00`]]);
  });
}

test('a start in the server zone\'s spring-forward gap is drawn at its wall-clock time', () => {
  for (const [tz, date] of [['America/Chicago', [2027, 3, 14]], ['Europe/London', [2027, 3, 28]]]) {
    const hm = tz === 'Europe/London' ? ['01:30', '02:30'] : ['02:30', '03:30'];
    const evs = inTimezone(tz, () => expandSchedule(
      { id: 'g', recurrence: 'FREQ=DAILY', start_time: `2027-01-04T${hm[0]}`, end_time: `2027-01-04T${hm[1]}` }, ...range(...date, 1)));
    const day = new Date(Date.UTC(date[0], date[1] - 1, date[2])).toISOString().slice(0, 10);
    assert.deepEqual(spans(evs), [[`${day}T${hm[0]}:00`, `${day}T${hm[1]}:00`]], tz);
  }
});

test('the lookback never draws an occurrence before the series starts, nor past recurrence_end', () => {
  const evs = expandSchedule({ id: 's', recurrence: 'FREQ=DAILY', recurrence_end: '2027-03-22',
    start_time: '2027-03-21T22:00', end_time: '2027-03-22T06:00' }, ...range(2027, 3, 21, 7));
  assert.deepEqual(spans(evs), [['2027-03-21T22:00:00', '2027-03-22T06:00:00'], ['2027-03-22T22:00:00', '2027-03-23T06:00:00']]);
});

test('a one-off overlapping the range start is included; one that ended before it is not', () => {
  const [a, b] = range(2027, 3, 21, 7);
  assert.equal(expandSchedule({ id: 'o', start_time: '2027-03-20T22:00', end_time: '2027-03-21T06:00' }, a, b).length, 1);
  assert.equal(expandSchedule({ id: 'o', start_time: '2027-03-20T08:00', end_time: '2027-03-20T17:00' }, a, b).length, 0);
});

const FRONT = (f) => pathToFileURL(path.join(__dirname, '..', '..', 'frontend', 'js', 'lib', f)).href;

test('dashboard: a stamp in the browser\'s DST gap keeps its minutes, and is written back unchanged', async () => {
  const C = await import(FRONT('schedule-calendar.js'));
  const G = await import(FRONT('schedule-grid.js'));
  await inTimezone('America/New_York', async () => {
    // new Date('2027-03-14T02:30') is 03:30 in this browser: the old dialog showed and saved that.
    assert.equal(new Date('2027-03-14T02:30').getHours(), 3, 'fixture: the gap exists here');
    assert.equal(C.stampMinutes('2027-03-14T02:30:00'), 150);
    const day = C.stampDay('2027-03-14T02:30:00');
    assert.equal(C.ymd(day), '2027-03-14');
    assert.equal(G.toLocalStamp(day, 150), '2027-03-14T02:30:00');
    assert.equal(G.toLocalStamp(day, 24 * 60 + 30), '2027-03-15T00:30:00', 'minutes past midnight roll onto the next date');
    // Editing one occurrence of a series keeps the series' times as written.
    const ev = { id: 'x', recurrence: 'FREQ=DAILY', start_time: '2027-03-10T02:30:00', end_time: '2027-03-10T03:30:00' };
    const plan = C.planOccurrenceEdit(ev, new Date(2027, 2, 12), { startMin: 9 * 60, endMin: 10 * 60 });
    const tail = plan.create.find((s) => s.recurrence);
    assert.deepEqual([tail.start_time, tail.end_time], ['2027-03-13T02:30:00', '2027-03-13T03:30:00']);
  });
});

test('validator: real wall-clock times only', () => {
  assert.equal(normalizeWallClock('2027-04-05 09:00'), '2027-04-05T09:00');
  assert.equal(normalizeWallClock('2027-04-05t09:00:30'), '2027-04-05T09:00:30');
  assert.equal(normalizeWallClock('2027-04-05T09:00'), '2027-04-05T09:00');
  for (const bad of ['tomorrow', '2027-4-8T9:00', '2027-02-29T09:00', '2027-04-05T24:00', '2027-04-05T09:60', '2027-04-05T09:00Z', '', null, 7]) {
    assert.equal(normalizeWallClock(bad), null, String(bad));
  }
  assert.equal(normalizeWallClock('2028-02-29T09:00'), '2028-02-29T09:00', 'a leap day is real');
});

test('migration: stored space-form times get their T; everything else is left as it was', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE schedules (id TEXT PRIMARY KEY, start_time TEXT NOT NULL, end_time TEXT NOT NULL)');
  const ins = db.prepare('INSERT INTO schedules VALUES (?,?,?)');
  ins.run('space', '2027-04-05 09:00', '2027-04-05 17:00:00');
  ins.run('lower', '2027-04-07t09:00', '2027-04-07T17:00');
  ins.run('ok', '2027-04-08T09:00', '2027-04-08T17:00');
  ins.run('junk', 'tomorrow', 'later');
  ins.run('badspace', '2027-02-30 09:00', '2027-02-30 17:00');
  assert.equal(normalizeStoredScheduleStamps(db), 2);
  const rows = Object.fromEntries(db.prepare('SELECT * FROM schedules').all().map((r) => [r.id, [r.start_time, r.end_time]]));
  assert.deepEqual(rows, {
    space: ['2027-04-05T09:00', '2027-04-05T17:00:00'],
    lower: ['2027-04-07T09:00', '2027-04-07T17:00'],
    ok: ['2027-04-08T09:00', '2027-04-08T17:00'],
    junk: ['tomorrow', 'later'],
    badspace: ['2027-02-30 09:00', '2027-02-30 17:00'],
  });
  assert.equal(normalizeStoredScheduleStamps(db), 0, 'idempotent');
});

// QA regression-6: Duplicate and "this occurrence only" built their new rows without the zone, so
// a copy of a schedule pinned to its own zone was stored unpinned and ran on the screen's clock.
test('dashboard: copies of a pinned schedule stay pinned to its zone', async () => {
  const C = await import(FRONT('schedule-calendar.js'));
  const pinned = { id: 'p', device_id: 'd', recurrence: 'FREQ=DAILY', timezone: 'Asia/Tokyo', timezone_explicit: 1,
    start_time: '2027-03-01T09:00:00', end_time: '2027-03-01T17:00:00' };
  assert.deepEqual(C.pinnedZoneFields(pinned), { timezone: 'Asia/Tokyo' });
  assert.deepEqual(C.pinnedZoneFields({ ...pinned, timezone_explicit: 0 }), {}, 'a label only is not sent');
  assert.deepEqual(C.pinnedZoneFields({ ...pinned, timezone: 'UTC' }), {});
  const plan = C.planOccurrenceEdit(pinned, new Date(2027, 2, 10), { startMin: 600, endMin: 660 });
  assert.ok(plan.create.length >= 1);
  for (const row of plan.create) assert.equal(row.timezone, 'Asia/Tokyo');
  const unpinned = C.planOccurrenceEdit({ ...pinned, timezone_explicit: 0 }, new Date(2027, 2, 10), { startMin: 600, endMin: 660 });
  for (const row of unpinned.create) assert.equal('timezone' in row, false);
  // The view's Duplicate spreads the same helper into its POST body.
  const view = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'schedule.js'), 'utf8');
  const dup = view.slice(view.indexOf('async function duplicateSchedule'), view.indexOf('async function deleteSchedule'));
  assert.match(dup, /\.\.\.pinnedZoneFields\(ev\)/);
});
