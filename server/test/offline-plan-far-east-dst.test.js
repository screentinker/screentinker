'use strict';

/*
 * QA time-5: the offline schedule plan missed a schedule edge in the hour before a DST fall-back in
 * zones east of UTC+12. utcCandidatesForLocal probed offsets at naive +/- 12 h only; for a zone at
 * +13 (Auckland) or +13:45 (Chatham) the real instant is naive - 13 h or more, so every probe landed
 * after the transition and the first of the two repeated occurrences had no edge. An offline screen
 * played the wrong thing for it. The plan must match a minute-by-minute walk of the same verdict.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('../lib/offline-schedule-plan');
const { makeClock } = require('../lib/local-clock');

const MIN = 60 * 1000;

// A daily window, end minute inclusive like the engine (services/scheduler.js isScheduleActiveAt).
function daily(id, startHM, endHM) {
  const m = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  return { id, playlist_id: 'p-' + id, start_time: `2027-03-01T${startHM}`, end_time: `2027-03-01T${endHM}`, a: m(startHM), b: m(endHM) };
}
const pickAt = (rows, local) => rows.find((s) => local.min >= s.a && local.min <= s.b) || null;

// Every minute of the horizon, coalesced: the reference the plan's edge search must reproduce.
function minuteWalk(rows, clock, start, end) {
  const out = [];
  let cur = pickAt(rows, clock(start)), from = start;
  for (let t = start + MIN; t < end; t += MIN) {
    const next = pickAt(rows, clock(t));
    if ((next && next.id) !== (cur && cur.id)) { out.push([from, t, cur ? cur.id : null]); from = t; cur = next; }
  }
  out.push([from, end, cur ? cur.id : null]);
  return out;
}

function check(tz, sched, now, hours) {
  const clock = makeClock(tz);
  const horizonMs = hours * 60 * MIN;
  const plan = build({ schedules: [sched], timezone: tz, now, horizonMs, clock, pickAt });
  const got = plan.intervals.map((i) => [i.start_utc_ms, i.end_utc_ms, i.schedule_id]);
  assert.deepEqual(got, minuteWalk([sched], clock, now, now + horizonMs));
  return got.filter((g) => g[2]).map((g) => [new Date(g[0]).toISOString().slice(0, 16), new Date(g[1]).toISOString().slice(0, 16)]);
}

test('Pacific/Auckland fall-back 2027-04-04: both 02:15-02:45 occurrences are in the plan', () => {
  const runs = check('Pacific/Auckland', daily('a', '02:15', '02:45'), Date.UTC(2027, 3, 3, 11), 6);
  assert.deepEqual(runs, [['2027-04-03T13:15', '2027-04-03T13:46'], ['2027-04-03T14:15', '2027-04-03T14:46']]);
});

test('Pacific/Chatham fall-back 2027-04-04 (+13:45 -> +12:45): the first 02:30-03:00 run is planned', () => {
  const runs = check('Pacific/Chatham', daily('c', '02:30', '03:00'), Date.UTC(2027, 3, 3, 12), 4);
  assert.equal(runs[0][0], '2027-04-03T12:45', 'the occurrence before the transition (02:30 CHADT)');
  assert.ok(runs.length >= 2, 'and the repeated one after it');
});

test('Pacific/Kiritimati (+14) and Etc/GMT+12 (-12): ordinary days still match the walk', () => {
  check('Pacific/Kiritimati', daily('k', '09:00', '10:00'), Date.UTC(2027, 3, 3, 0), 30);
  check('Etc/GMT+12', daily('w', '09:00', '10:00'), Date.UTC(2027, 3, 3, 0), 30);
});

test('America/New_York and Europe/London 2027 transitions are unchanged', () => {
  check('America/New_York', daily('n', '01:15', '01:45'), Date.UTC(2027, 10, 7, 4), 4);
  check('Europe/London', daily('l', '01:15', '01:45'), Date.UTC(2027, 9, 31, 0), 3);
  check('America/New_York', daily('s', '02:30', '03:30'), Date.UTC(2027, 2, 14, 5), 4);
});
