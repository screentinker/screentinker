'use strict';

/*
 * The Reports and Audience pages compute on a worker (lib/report-runner.js) and read the rollup where it
 * holds the same answer (lib/play-report wholeRolledHours). Production 2026-12-28: 50.6 s with the whole
 * server frozen, from one GET /api/reports/summary.
 */
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-reprun-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const config = require('../config');
const rollup = require('../services/play-rollup');
const report = require('../lib/play-report');
const audience = require('../lib/audience');
const { createReportRunner } = require('../lib/report-runner');

const at = (iso) => Math.floor(Date.parse(iso) / 1000);
const NOW = at('2027-03-12T06:20:00Z');
const quiet = { warn() {} };

before(() => {
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES ('u','r@t.local','x','admin')").run();
  db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('o','O','u')").run();
  for (const w of ['wa', 'wb']) db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, 'o', ?)").run(w, w);
  const d = db.prepare("INSERT INTO devices (id, name, workspace_id, reported_timezone, timezone) VALUES (?, ?, ?, ?, 'UTC')");
  d.run('chi', 'chi', 'wa', 'America/Chicago'); d.run('kol', 'kol', 'wb', 'Asia/Kolkata');
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES ('w1','u','wa','text','sign','{}'), ('cap','u','wa','cap_alert','cap','{}')").run();
});
beforeEach(() => {
  for (const t of ['play_logs', 'play_log_hourly', 'play_log_rollup_dirty', 'audience_buckets']) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare('UPDATE play_log_rollup_state SET raw_floor_hour = 0 WHERE id = 1').run();
  rollup.setWatermark(0, NOW);
});
after(() => { try { db.close(); } catch { /* closed */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

function play(iso, { dev = 'chi', ws = 'wa', widget = 'w1', name = 'sign', dur = 10 } = {}) {
  const t = at(iso);
  db.prepare(`INSERT INTO play_logs (device_id, widget_id, content_name, started_at, ended_at, duration_sec, trigger_type, workspace_id)
              VALUES (?,?,?,?,?,?,'playlist',?)`).run(dev, widget, name, t, t + dur, dur, ws);
}
const args = (start, end, ws = 'wa') => ({ startEpoch: at(start), endEpoch: at(end), workspaceId: ws });
const total = (a) => report.summarise(report.hourlyRows(a), report.deviceZones()).overall.total_plays;
const fromRaw = (a) => report.hourlyRows(a).filter((r) => r.bucket_utc != null).reduce((n, r) => n + r.plays, 0);
const roll = () => rollup.rollupOnce({ now: NOW });

test('whole rolled hours come from the rollup; the part hours at each end come from raw', () => {
  for (const t of ['01:05', '02:10', '02:50', '03:30', '04:30', '05:10', '05:50', '06:10']) play(`2027-03-12T${t}:00Z`);
  roll();
  const a = args('2027-03-12T02:30:00Z', '2027-03-12T05:30:00Z');
  assert.equal(total(a), 4);      // 02:50, 03:30, 04:30, 05:10
  assert.equal(fromRaw(a), 2);    // 02:50 and 05:10
  assert.equal(total(args('2027-03-12T00:00:00Z', '2027-03-12T06:20:00Z')), 8);
});

test('a play that arrived late is counted before its hour is recomputed', () => {
  play('2027-03-12T03:30:00Z'); roll();
  play('2027-03-12T03:40:00Z');
  assert.equal(total(args('2027-03-12T00:00:00Z', '2027-03-12T06:20:00Z')), 2);
});

test('a :30 zone and an emergency-alert card still read raw', () => {
  play('2027-03-12T03:40:00Z', { dev: 'kol', ws: 'wb' }); play('2027-03-12T03:30:00Z', { widget: 'cap', name: 'Emergency alert: A' });
  play('2027-03-12T03:35:00Z', { widget: 'cap', name: 'Emergency alert: B' }); roll();
  const k = args('2027-03-12T00:00:00Z', '2027-03-12T06:00:00Z', 'wb');
  assert.equal(fromRaw(k), 1);
  assert.equal(report.summarise(report.hourlyRows(k), report.deviceZones()).by_hour.find((h) => h.plays).hour, 9);
  assert.equal(report.summarise(report.hourlyRows(args('2027-03-12T00:00:00Z', '2027-03-12T06:00:00Z'))).by_content.length, 2);
});

test('audience: plays are counted only on a screen that was counting people', () => {
  play('2027-03-12T03:30:10Z'); play('2027-03-12T04:30:10Z');
  db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size) VALUES ('c1','u','wa','a.mp4','a.mp4','video/mp4',1) ON CONFLICT DO NOTHING").run();
  db.prepare("UPDATE play_logs SET content_id = 'c1', widget_id = NULL").run();
  db.prepare(`INSERT INTO audience_buckets (device_id, workspace_id, bucket_start, bucket_sec, item_kind, item_id, present_max, present_avg_x100, arrivals, impressions, d0,d1,d2,d3,d4,d5)
              VALUES ('chi','wa',?,60,'content','c1',1,100,1,4,0,1,0,0,0,0)`).run(at('2027-03-12T03:30:00Z'));
  const r = audience.report('wa', { start: at('2027-03-12T00:00:00Z'), end: NOW });
  assert.equal(r.by_item[0].plays, 1);
  assert.equal(r.by_item[0].impressions_per_play, 4);
});

test('the worker gives the same answer as the main thread, for both reports', async () => {
  for (const t of ['02:10', '03:30', '06:10']) play(`2027-03-12T${t}:00Z`);
  roll();
  const runner = createReportRunner({ dbPath: config.dbPath, db, logger: quiet });
  try {
    assert.equal(runner.mode, 'worker');
    const a = { ...args('2027-03-12T00:00:00Z', '2027-03-12T06:20:00Z'), deviceId: null };
    assert.deepEqual(await runner.run('summary', a), JSON.parse(JSON.stringify(report.summarise(report.hourlyRows(a), report.deviceZones()))));
    const w = { start: a.startEpoch, end: a.endEpoch, tzOffsetMin: 0 };
    assert.deepEqual(await runner.run('audience', { workspaceId: 'wa', ...w }), audience.report('wa', w));
    const [x, y] = [runner.run('summary', a), runner.run('summary', a)];
    assert.equal(x, y, 'identical requests in flight share one computation');
    await x;
  } finally { await runner.stop(); }
});

test('a worker that hangs or dies answers null and leaves the event loop free; never an inline compute', async () => {
  const file = path.join(process.env.DATA_DIR, 'hang.js');
  fs.writeFileSync(file, "require('node:worker_threads').parentPort.on('message', () => { for (;;) {} });");
  const runner = createReportRunner({ dbPath: config.dbPath, db: null, logger: quiet, workerFile: file, timeoutMs: 400 });
  let ticks = 0;
  const beat = setInterval(() => { ticks++; }, 20);
  assert.equal(await runner.run('summary', {}), null);
  clearInterval(beat);
  assert.ok(ticks > 5, `the loop ran while the worker was stuck (${ticks} ticks)`);
  assert.equal(await runner.run('summary', { again: 1 }), null, 'in its restart pause: null at once');
  await runner.stop();
});
