'use strict';

/*
 * Christmas 2026, minute by minute, on simulated clocks (the host clock is never touched).
 *
 * For an experience built from the Christmas pack, in several time zones (America/Chicago first),
 * at the moments that matter from December 23, 2026 to Christmas 2027: which scene the schedule
 * picks, the countdown (never negative; "Merry Christmas" all of the 25th; next year's from the
 * 26th), what the screen feed says the local offset is, manual overrides that expire on time, and
 * a demo whose clock never touches the live schedule.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const PLUG = path.join(__dirname, '..', '..', 'plugins', 'holidaytinker');
const T = require(path.join(PLUG, 'lib', 'timeline'));
const M = require(path.join(PLUG, 'lib', 'model'));
const F = require(path.join(PLUG, 'lib', 'feed'));
const { loadPacks } = require(path.join(PLUG, 'lib', 'pack-loader'));
const codesLib = require(path.join(PLUG, 'lib', 'codes'));
const { createStore } = require(path.join(PLUG, 'lib', 'storage'));
const { createService, emptyState, normalise } = require(path.join(PLUG, 'lib', 'service'));

const PACKS = loadPacks(path.join(PLUG, 'packs'));
const XMAS = PACKS.get('christmas');
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/* UTC instant of a wall-clock time 'YYYY-MM-DDTHH:MM' in a zone (HolidayTinker's own, DST-exact). */
const at = (zone, iso) => M.localToUtc(zone, Number(iso.slice(0, 4)), T.parseMD(iso.slice(5)));

function harness(zone) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-xmas-'));
  const store = createStore(() => dir, { emptyState, normalise, flushDelayMs: 5 });
  let clock = Date.parse('2026-12-01T12:00:00Z');
  const svc = createService({ store, packs: PACKS, codes: codesLib.createCodes(Buffer.alloc(32, 1)), now: () => clock });
  const id = svc.createExperience('ws1', { timezone: zone });
  const e = () => store.load('ws1').experiences.find((x) => x.id === id);
  const sceneAt = (utc) => { const x = e(); return T.activeScene(x, utc, M.offsetMinutes(x.timezone, utc)); };
  return { store, svc, id, e, sceneAt, set: (ms) => { clock = ms; }, now: () => clock };
}

const MOMENTS = [
  ['2026-12-23T12:00', 'dashboard', 'advent'],
  ['2026-12-23T23:59', 'dashboard', 'advent'],
  ['2026-12-24T00:00', 'fireplace', 'eve-day'],
  ['2026-12-24T16:59', 'fireplace', 'eve-day'],
  ['2026-12-24T17:00', 'northpole', 'eve-night'],
  ['2026-12-24T23:59', 'northpole', 'eve-night'],
  ['2026-12-25T00:00', 'northpole', 'eve-night'],
  ['2026-12-25T05:59', 'northpole', 'eve-night'],
  ['2026-12-25T06:00', 'morning', 'morning'],
  ['2026-12-25T09:59', 'morning', 'morning'],
  ['2026-12-25T10:00', 'dashboard', 'day'],
  ['2026-12-25T15:00', 'dashboard', 'day'],
  ['2026-12-26T00:00', 'memories', 'after'],
  ['2026-12-31T23:59', 'memories', 'after'],
  ['2027-01-01T00:00', 'countdown', null],
  ['2027-12-24T17:00', 'northpole', 'eve-night'],
  ['2027-12-25T06:00', 'morning', 'morning'],
];

for (const zone of ['America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Australia/Sydney', 'Asia/Kolkata', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
  describe(`schedule in ${zone}`, () => {
    test('each Christmas moment shows the planned scene', () => {
      const h = harness(zone);
      for (const [wall, scene, seg] of MOMENTS) {
        const a = h.sceneAt(at(zone, wall));
        assert.equal(a.scene, scene, `${wall} ${zone}`);
        assert.equal(a.segment || null, seg, `${wall} ${zone} segment`);
        if (a.until) assert.ok(a.until > at(zone, wall), 'the next change is in the future');
      }
    });
    test('the countdown is never negative, says Christmas all day on the 25th, then counts to 2027', () => {
      const h = harness(zone);
      const target = XMAS.target;
      const hold = target.hold_hours * HOUR;
      const xmas26 = at(zone, '2026-12-25T00:00');
      const xmas27 = at(zone, '2027-12-25T00:00');
      for (let t = at(zone, '2026-12-23T00:00'); t <= at(zone, '2027-01-02T00:00'); t += 37 * MIN) {
        const off = M.offsetMinutes(zone, t);
        const local = T.toLocal(t, off);
        const occ = T.occurrence(target.at, local, hold);
        const cd = T.countdown(occ, local);
        assert.ok(cd.total >= 0 && cd.d >= 0 && cd.h >= 0 && cd.m >= 0 && cd.s >= 0, `never negative at ${new Date(t).toISOString()}`);
        const occUtc = T.toUtc(occ, off);
        if (t < xmas26 + hold) assert.equal(occUtc, xmas26, `before the 26th: Christmas 2026 (${new Date(t).toISOString()})`);
        else assert.equal(occUtc, xmas27, `from the 26th: Christmas 2027 (${new Date(t).toISOString()})`);
      }
      const atMidnight = T.countdown(T.occurrence(target.at, T.toLocal(xmas26, M.offsetMinutes(zone, xmas26)), hold), T.toLocal(xmas26, M.offsetMinutes(zone, xmas26)));
      assert.equal(atMidnight.total, 0, 'zero at midnight, not -1 second');
    });
  });
}

describe('screens, overrides and the demo', () => {
  test('the screen feed carries the zone offset for that instant (Chicago is UTC-6 at Christmas)', () => {
    const h = harness('America/Chicago');
    const s = h.store.load('ws1');
    const d = F.display(s, s.experiences[0], XMAS, at('America/Chicago', '2026-12-24T22:00'), h.svc.codesFor);
    assert.equal(d.offset_min, -360);
    assert.equal(d.server_now, at('America/Chicago', '2026-12-24T22:00'));
  });
  test('a screen that starts halfway through a scene gets that scene and when it began', () => {
    const h = harness('America/Chicago');
    const a = h.sceneAt(at('America/Chicago', '2026-12-25T08:30'));
    assert.equal(a.scene, 'morning');
    assert.equal(a.since, at('America/Chicago', '2026-12-25T06:00'), 'the morning sequence anchors at 6:00, so a late screen goes straight to the greeting');
  });
  test('a manual override shows until it expires, then the schedule resumes; it never outlives its end', () => {
    const h = harness('America/Chicago');
    const t0 = at('America/Chicago', '2026-12-24T19:00');
    h.set(t0);
    h.svc.setOverride('ws1', h.id, { scene: 'fireplace', minutes: 30 });
    assert.equal(h.sceneAt(t0 + 29 * MIN).scene, 'fireplace');
    assert.equal(h.sceneAt(t0 + 30 * MIN).scene, 'northpole', 'expired exactly on time');
    const s = h.store.load('ws1');
    h.set(t0 + 31 * MIN);
    assert.equal(F.display(s, s.experiences[0], XMAS, t0 + 31 * MIN, h.svc.codesFor).exp.override, null, 'screens are not told about an expired override');
  });
  test('the demo runs on its own clock and leaves the live Christmas schedule untouched', () => {
    const h = harness('America/Chicago');
    const before = JSON.stringify({ timeline: h.e().timeline, target: h.e().target, timezone: h.e().timezone });
    const t0 = at('America/Chicago', '2026-12-24T12:00');
    h.set(t0);
    h.svc.demoControl('ws1', h.id, 'start');
    assert.equal(h.sceneAt(t0 + MIN).scene, 'demo');
    h.set(t0 + 10 * MIN);
    h.svc.demoControl('ws1', h.id, 'next');
    h.svc.demoControl('ws1', h.id, 'exit');
    assert.equal(JSON.stringify({ timeline: h.e().timeline, target: h.e().target, timezone: h.e().timezone }), before, 'schedule, target and zone unchanged');
    assert.equal(h.sceneAt(t0 + 11 * MIN).scene, 'fireplace', 'back to the live schedule');
  });
  test('an invalid date or time is refused, never rolled over', () => {
    assert.equal(T.parseMD('02-30T00:00'), null);
    assert.equal(T.parseMD('12-25T24:00'), null);
    assert.equal(T.parseMD('13-01T00:00'), null);
    assert.ok(T.parseMD('02-29T00:00'), 'February 29 is a valid yearly moment');
    const leapless = T.at(2027, T.parseMD('02-29T00:00'));
    assert.equal(new Date(leapless).getUTCMonth(), 1, 'in a year without it, Feb 29 stays in February (the 28th), never March 1');
  });
});
