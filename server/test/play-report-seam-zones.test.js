'use strict';

/*
 * Proof-of-play summary (lib/play-report.js), three QA pass 2 findings:
 *
 * time-6  The raw/rollup seam was MIN(started_at), mid-hour. The oldest raw hour was then read from
 *         both sides (its rollup row below the split, its raw rows above it) and counted twice.
 * time-7  Raw rows were grouped to the UTC hour and the hour's START converted to the device zone,
 *         so in a +5:30 zone a play at 09:10 local was hour 8 and one at 00:10 the previous day.
 * time-8  The device zone was the reported one ahead of the operator's override, the reverse of
 *         the order the scheduler, the payload and the preview use.
 */
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-playrep-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const rollup = require('../services/play-rollup');
const report = require('../lib/play-report');

const HOUR = 3600;
const WS = 'ws-pr', DEV = 'dev-kol', W = 'widget-pr';
const at = (iso) => Math.floor(Date.parse(iso) / 1000);

before(() => {
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES ('u-pr','pr@t.local','x','admin')").run();
  db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('o-pr','PR','u-pr')").run();
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, 'o-pr', 'PR')").run(WS);
  db.prepare("INSERT INTO devices (id, name, workspace_id, reported_timezone, timezone) VALUES (?, 'KOL', ?, 'Asia/Kolkata', 'UTC')").run(DEV, WS);
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, 'u-pr', ?, 'text', 'sign', '{}')").run(W, WS);
});

beforeEach(() => {
  db.prepare('DELETE FROM play_logs').run();
  db.prepare('DELETE FROM play_log_hourly').run();
  db.prepare("UPDATE devices SET timezone = 'UTC' WHERE id = ?").run(DEV);
  // Never pruned, nothing rolled: each test sets the seam state it needs.
  db.prepare('UPDATE play_log_rollup_state SET raw_floor_hour = 0 WHERE id = 1').run();
  rollup.setWatermark(0, at('2027-03-12T06:00:00Z'));
});

function play(iso, dur = 10) {
  const t = at(iso);
  db.prepare(`INSERT INTO play_logs (device_id, widget_id, content_name, started_at, ended_at, duration_sec, trigger_type, workspace_id)
              VALUES (?,?,?,?,?,?, 'playlist', ?)`).run(DEV, W, 'sign', t, t + dur, dur, WS);
}
const summary = (startIso, endIso) => report.summarise(
  report.hourlyRows({ startEpoch: at(startIso), endEpoch: at(endIso), workspaceId: WS, deviceId: DEV }), report.deviceZones());

test('time-6: the oldest raw hour, already rolled up, is counted once', () => {
  play('2027-03-12T03:40:00Z');
  rollup.setWatermark(0, at('2027-03-12T06:00:00Z'));
  rollup.rollupOnce({ now: at('2027-03-12T06:00:00Z') });
  assert.equal(db.prepare('SELECT SUM(play_count) AS n FROM play_log_hourly').get().n, 1, 'fixture: the hour is rolled up');
  const s = summary('2027-03-12T03:00:00Z', '2027-03-12T04:00:00Z');
  assert.equal(s.overall.total_plays, 1);
  assert.equal(s.by_content[0].plays, 1);
  // And from before the oldest raw hour, across it.
  assert.equal(summary('2027-03-12T00:00:00Z', '2027-03-12T05:00:00Z').overall.total_plays, 1);
});

test('time-6: a legacy partial oldest hour is read from the rollup, not the surviving raw rows', () => {
  play('2027-03-12T03:10:00Z'); play('2027-03-12T03:40:00Z'); play('2027-03-12T04:20:00Z');
  rollup.setWatermark(0, at('2027-03-12T06:00:00Z'));
  rollup.rollupOnce({ now: at('2027-03-12T06:00:00Z') });
  // An old prune that stopped mid-hour: 03:10 is gone, 03:40 survives, the floor is the next hour.
  db.prepare('DELETE FROM play_logs WHERE started_at < ?').run(at('2027-03-12T03:30:00Z'));
  const prev = db.prepare('SELECT raw_floor_hour FROM play_log_rollup_state WHERE id = 1').get().raw_floor_hour;
  db.prepare('UPDATE play_log_rollup_state SET raw_floor_hour = ? WHERE id = 1').run(at('2027-03-12T04:00:00Z'));
  try {
    assert.equal(summary('2027-03-12T00:00:00Z', '2027-03-12T05:00:00Z').overall.total_plays, 3);
  } finally {
    db.prepare('UPDATE play_log_rollup_state SET raw_floor_hour = ? WHERE id = 1').run(prev);
  }
});

test('time-7: raw plays in a +5:30 zone land in their own local hour and day', () => {
  play('2027-03-12T03:40:00Z');   // 09:10 IST
  play('2027-03-12T18:40:00Z');   // 00:10 IST on the 13th
  const s = summary('2027-03-12T00:00:00Z', '2027-03-13T00:00:00Z');
  const hours = s.by_hour.filter((h) => h.plays).map((h) => h.hour);
  assert.deepEqual(hours, [0, 9]);
  assert.deepEqual(s.by_day.map((d) => [d.day, d.plays]), [['2027-03-12', 1], ['2027-03-13', 1]]);
});

test('time-7: a rolled-up hour in a half-hour zone goes to the local hour holding its midpoint', () => {
  const rows = [{ device_id: DEV, content_id: null, widget_id: W, content_name: 'x', hour_utc: at('2027-03-12T03:00:00Z'), plays: 2, seconds: 20 }];
  const s = report.summarise(rows, new Map([[DEV, 'Asia/Kolkata']]));
  assert.equal(s.by_hour[9].plays, 2, '03:00-04:00Z is 08:30-09:30 IST; the midpoint is 09:00');
});

test('time-7: whole-hour zones are unchanged, including a 2027 DST day', () => {
  play('2027-03-14T06:40:00Z');   // 01:40 EST, before the US spring-forward
  play('2027-03-14T07:10:00Z');   // 03:10 EDT, after it
  const s = report.summarise(
    report.hourlyRows({ startEpoch: at('2027-03-14T00:00:00Z'), endEpoch: at('2027-03-15T00:00:00Z'), workspaceId: WS, deviceId: DEV }),
    new Map([[DEV, 'America/New_York']]));
  assert.deepEqual(s.by_hour.filter((h) => h.plays).map((h) => h.hour), [1, 3]);
});

test("time-8: the operator's zone wins over the one the screen reports", () => {
  play('2027-03-12T03:40:00Z');
  db.prepare("UPDATE devices SET timezone = 'Asia/Tokyo' WHERE id = ?").run(DEV);
  assert.equal(report.deviceZones().get(DEV), 'Asia/Tokyo');
  const s = summary('2027-03-12T00:00:00Z', '2027-03-13T00:00:00Z');
  assert.equal(s.by_hour[12].plays, 1, '03:40Z is 12:40 in Tokyo');
  // 'UTC' is the unset default: the reported zone applies.
  db.prepare("UPDATE devices SET timezone = 'UTC' WHERE id = ?").run(DEV);
  assert.equal(report.deviceZones().get(DEV), 'Asia/Kolkata');
});
