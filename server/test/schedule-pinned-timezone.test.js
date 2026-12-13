'use strict';
// A schedule's `timezone` was stored and documented ("wall clock in the schedule's timezone") but
// never read: the scheduler always used the screen's clock, or the server's when the screen had
// none, so an API caller who sent timezone:'Asia/Tokyo' with Tokyo times got a schedule that never
// opened (QA qa-content-2).
//
// The rule pinned here:
//   - no zone, an empty one or 'UTC' (the stored default): the times are the screen's local time,
//     which is what the dashboard shows and sends. The stored value is only a label.
//   - an explicit IANA zone from the caller (timezone_explicit = 1): the times are wall clock in
//     THAT zone, for the tick, the preview simulator and the offline plan alike.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-pinned-tz-'));
process.env.NODE_ENV = 'test';

const scheduler = require('../services/scheduler');
const { pinnedScheduleTz } = require('../lib/device-timezone');
const { build } = require('../lib/offline-schedule-plan');
const { makeClock } = require('../lib/local-clock');

// 09:00-10:00 Tokyo on 2026-07-28 is 00:00-01:00 UTC, and 19:00-20:00 the day before in Chicago.
const TOKYO = { id: 'tk', playlist_id: 'p', start_time: '2026-07-28T09:00', end_time: '2026-07-28T10:00', timezone: 'Asia/Tokyo', timezone_explicit: 1 };
const LABEL = { ...TOKYO, id: 'lb', timezone_explicit: 0 };
const at = (iso) => new Date(iso);

test('only an explicit, real, non-UTC zone pins a schedule', () => {
  assert.equal(pinnedScheduleTz(TOKYO), 'Asia/Tokyo');
  assert.equal(pinnedScheduleTz(LABEL), null, 'a label filled in at creation is not a choice');
  assert.equal(pinnedScheduleTz({ ...TOKYO, timezone: 'UTC' }), null, "'UTC' is unset, as on a device");
  assert.equal(pinnedScheduleTz({ ...TOKYO, timezone: 'Not/AZone' }), null);
});

test('THE BUG: a pinned schedule runs on its own clock, whatever the screen is in', () => {
  // Screen in Chicago, schedule pinned to Tokyo: active at 00:30 UTC (09:30 Tokyo).
  assert.equal(scheduler.isScheduleActiveNow(TOKYO, at('2026-07-28T00:30:00Z'), 'America/Chicago'), true);
  assert.equal(scheduler.isScheduleActiveNow(TOKYO, at('2026-07-28T09:30:00Z'), 'America/Chicago'), false,
    '09:30 UTC is not 09:30 in Tokyo');
  // A screen with no zone (server clock) follows the pin too.
  assert.equal(scheduler.isScheduleActiveNow(TOKYO, at('2026-07-28T00:30:00Z'), null), true);
});

test('unpinned schedules keep the screen clock (the dashboard default, unchanged)', () => {
  // LABEL says Asia/Tokyo, but it is a label: on a Chicago screen 09:30 means 09:30 Chicago.
  assert.equal(scheduler.isScheduleActiveNow(LABEL, at('2026-07-28T14:30:00Z'), 'America/Chicago'), true);
  assert.equal(scheduler.isScheduleActiveNow(LABEL, at('2026-07-28T00:30:00Z'), 'America/Chicago'), false);
});

test('isScheduleActiveAt with the instant agrees with isScheduleActiveNow (simulator and offline plan path)', () => {
  const chicago = makeClock('America/Chicago');
  for (const iso of ['2026-07-28T00:30:00Z', '2026-07-28T01:00:00Z', '2026-07-28T01:01:00Z', '2026-07-28T14:30:00Z']) {
    const ms = Date.parse(iso);
    for (const s of [TOKYO, LABEL]) {
      assert.equal(scheduler.isScheduleActiveAt(s, chicago(ms), ms), scheduler.isScheduleActiveNow(s, new Date(ms), 'America/Chicago'), `${s.id} at ${iso}`);
    }
  }
});

test('the offline plan finds a pinned schedule\'s edges on its own clock', () => {
  const zone = 'America/Chicago';
  const plan = build({
    schedules: [TOKYO], timezone: zone, now: Date.parse('2026-07-27T12:00:00Z'), horizonMs: 24 * 3600 * 1000,
    clock: makeClock(zone),
    pickAt: (rows, local, _tz, ms) => rows.find((s) => scheduler.isScheduleActiveAt(s, local, ms)) || null,
  });
  const live = plan.intervals.filter((i) => i.schedule_id === 'tk');
  assert.equal(live.length, 1, JSON.stringify(plan.intervals));
  assert.equal(new Date(live[0].start_utc_ms).toISOString(), '2026-07-28T00:00:00.000Z');
  assert.equal(new Date(live[0].end_utc_ms).toISOString(), '2026-07-28T01:01:00.000Z', 'end minute inclusive, as live');
});
