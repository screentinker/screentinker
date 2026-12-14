'use strict';

/*
 * QA pass 8 devices-p8-3: /reports/summary folded every emergency alert into one "by content" line.
 * Every alert's play row carries the emergency hook's card widget_id, so keying widget rows on
 * widget_id alone merged "Fire drill" and "Gas leak" into one line named after MAX(content_name).
 * Each alert (its headline, in content_name since #1239) now gets its own line; totals unchanged.
 */
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa8rep-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const rollup = require('../services/play-rollup');
const report = require('../lib/play-report');

const WS = 'ws-q8', ALERT = 'w-q8-alert', SIGN = 'w-q8-sign';
const DEVS = ['d-q8-a', 'd-q8-b', 'd-q8-c'];
const T0 = Math.floor(Date.parse('2027-04-01T10:00:00Z') / 1000);

before(() => {
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES ('u-q8','q8@t.local','x','admin')").run();
  db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('o-q8','Q8','u-q8')").run();
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, 'o-q8', 'Q8')").run(WS);
  for (const d of DEVS) db.prepare("INSERT INTO devices (id, name, workspace_id) VALUES (?, ?, ?)").run(d, d, WS);
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, 'u-q8', ?, 'cap_alert', 'Emergency alert: Emergency alert (dashboard)', '{}')").run(ALERT, WS);
  db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, 'u-q8', ?, 'text', 'sign', '{}')").run(SIGN, WS);
  db.prepare('UPDATE play_log_rollup_state SET raw_floor_hour = 0 WHERE id = 1').run();
  rollup.setWatermark(0, T0);

  const ins = db.prepare(`INSERT INTO play_logs (device_id, widget_id, content_name, started_at, ended_at, duration_sec, trigger_type, workspace_id)
                          VALUES (?,?,?,?,?,?, 'playlist', ?)`);
  // Both alerts in the same quarter hour on every device, so the raw GROUP BY sees them together.
  for (const d of DEVS) {
    ins.run(d, ALERT, 'Emergency alert: Fire drill P8A', T0 + 10, T0 + 25, 15, WS);
    ins.run(d, ALERT, 'Emergency alert: Gas leak P8B', T0 + 40, T0 + 60, 20, WS);
    ins.run(d, SIGN, 'sign', T0 + 70, T0 + 80, 10, WS);
  }
  // The same widget renamed between two plays stays one line (only alerts split by name).
  ins.run(DEVS[0], SIGN, 'sign v2', T0 + 90, T0 + 100, 10, WS);
});

const summary = (deviceId = null) => report.summarise(
  report.hourlyRows({ startEpoch: T0, endEpoch: T0 + 3600, workspaceId: WS, deviceId }), report.deviceZones());

test('devices-p8-3: two alerts on several devices are two lines, each with its own plays', () => {
  const s = summary();
  const alerts = s.by_content.filter((c) => c.widget_id === ALERT);
  assert.deepEqual(alerts.map((c) => [c.content_name, c.plays, c.total_seconds]).sort(),
    [['Emergency alert: Fire drill P8A', 3, 45], ['Emergency alert: Gas leak P8B', 3, 60]]);
  const sign = s.by_content.filter((c) => c.widget_id === SIGN);
  assert.equal(sign.length, 1, 'a renamed ordinary widget is still one line');
  assert.equal(sign[0].plays, 4);
});

test('devices-p8-3: totals are unchanged', () => {
  const s = summary();
  assert.equal(s.overall.total_plays, 10);
  assert.equal(s.overall.total_duration_sec, 45 + 60 + 40);
  assert.equal(s.by_content.reduce((n, c) => n + c.plays, 0), 10);
  assert.equal(s.by_device.reduce((n, d) => n + d.plays, 0), 10);
  const one = summary(DEVS[1]);
  assert.deepEqual(one.by_content.filter((c) => c.widget_id === ALERT).map((c) => c.plays), [1, 1]);
  assert.equal(one.overall.total_plays, 3);
});
