'use strict';

// Which reconnects are incidents (lib/reconnect-incidents.js). Prod, 2026-12-16: ~1,350 red
// "Network problem: Local network up but server unreachable (router/internet/upstream)" a day across
// ~140 screens, nearly all gaps of seconds with 100% uptime, many caused on OUR side (an nginx
// security update, a server restart). A screen on 5 Gb fiber showed a dozen a day.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ri = require('../lib/reconnect-incidents');

const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);
const BOOT_LONG_AGO = NOW - 3 * 86400 * 1000;

test('a brief gap from a web player is a quiet reconnect, not a "network problem" blaming the site', () => {
  const d = ri.decide({ offline_ms: 2400, link_lost: false, cold_start: false }, { nowMs: NOW, bootMs: BOOT_LONG_AGO });
  assert.equal(d.quiet, true);
  assert.equal(d.type, 'reconnect');
  assert.equal(d.reason, 'brief_reconnect');
  assert.match(d.detail, /dropped for 2s and came back/);
  assert.doesNotMatch(d.detail, /router|upstream|unreachable/i, 'no blame without evidence');
});

test('the Android "server_down" verdict on a brief gap is quiet too (a probe is not a long outage)', () => {
  const d = ri.decide({ offline_ms: 9000, internet_ok: true }, { nowMs: NOW, bootMs: BOOT_LONG_AGO });
  assert.equal(d.quiet, true);
  assert.equal(d.reason, 'brief_reconnect');
});

test('a brief gap where the local link blipped says so, still quietly', () => {
  const d = ri.decide({ offline_ms: 4000, link_lost: true }, { nowMs: NOW, bootMs: BOOT_LONG_AGO });
  assert.equal(d.quiet, true);
  assert.match(d.detail, /link blipped/);
});

test('a long gap is still an incident, classified as before, with its length', () => {
  const noProbe = ri.decide({ offline_ms: 5 * 60 * 1000 }, { nowMs: NOW, bootMs: BOOT_LONG_AGO });
  assert.equal(noProbe.quiet, false);
  assert.equal(noProbe.type, 'network');
  assert.match(noProbe.detail, /down 5m$/);
  const noInternet = ri.decide({ offline_ms: 120000, internet_ok: false }, { nowMs: NOW, bootMs: BOOT_LONG_AGO });
  assert.equal(noInternet.reason, 'no_internet');
  assert.match(noInternet.detail, /down 2m/);
  // The threshold itself: 59 s is brief, 60 s is an incident.
  assert.equal(ri.decide({ offline_ms: ri.BRIEF_MS - 1000 }, { nowMs: NOW, bootMs: BOOT_LONG_AGO }).quiet, true);
  assert.equal(ri.decide({ offline_ms: ri.BRIEF_MS }, { nowMs: NOW, bootMs: BOOT_LONG_AGO }).quiet, false);
});

test('a reboot is always recorded, however short', () => {
  const d = ri.decide({ cold_start: true, offline_ms: 1000 }, { nowMs: NOW, bootMs: BOOT_LONG_AGO });
  assert.equal(d.quiet, false);
  assert.equal(d.type, 'reboot');
});

test('a player that did not measure the gap keeps the old classification (old builds)', () => {
  const d = ri.decide({ link_lost: false }, { nowMs: NOW, bootMs: BOOT_LONG_AGO });
  assert.equal(d.quiet, false);
  assert.equal(d.type, 'network');
});

test('OUR restart: a gap that began before this process was up is server maintenance, even if long', () => {
  const boot = NOW - 40 * 1000;          // server came up 40 s ago
  const d = ri.decide({ offline_ms: 90 * 1000 }, { nowMs: NOW, bootMs: boot });
  assert.equal(d.quiet, true);
  assert.equal(d.reason, 'server_maintenance');
  assert.match(d.detail, /ScreenTinker server restart or maintenance/);
  // ...but not a gap that began well after we were up.
  assert.equal(ri.decide({ offline_ms: 90 * 1000 }, { nowMs: NOW, bootMs: NOW - 4 * 60 * 1000 }).reason, 'network');
});

test('OUR maintenance: most of the fleet dropping within seconds is a burst; a few screens are not', () => {
  const b = ri.createBurstTracker();
  const t0 = NOW - 30 * 1000;
  for (let i = 0; i < 100; i++) b.noteDisconnect(t0 + i * 20, 118);      // nginx restart: 100 of 118 in 2 s
  assert.equal(b.wasBurst(t0 + 500), true);
  const d = ri.decide({ offline_ms: 30 * 1000 - 300 }, { nowMs: NOW, bootMs: BOOT_LONG_AGO, burst: b });
  assert.equal(d.reason, 'server_maintenance');

  const small = ri.createBurstTracker();
  for (let i = 0; i < 8; i++) small.noteDisconnect(t0 + i * 100, 118);    // one site's 8 screens
  assert.equal(small.wasBurst(t0 + 300), false);
  // A big fleet: 15 drops are not 15% of 1,000.
  const big = ri.createBurstTracker();
  for (let i = 0; i < 20; i++) big.noteDisconnect(t0 + i * 100, 1000);
  assert.equal(big.wasBurst(t0 + 500), false);
  assert.equal(big.wasBurst(NOW + 10 * 60 * 1000), false);
});

test('three short drops in the window raise ONE "unstable connection" incident', () => {
  const base = Math.floor(NOW / 1000);
  assert.equal(ri.unstable([base - 600, base - 300], [2000, 3000], false), null, 'two is not enough');
  const u = ri.unstable([base - 720, base - 300, base], [2000, 8000, 3000], false);
  assert.equal(u.type, 'network');
  assert.equal(u.reason, 'unstable');
  assert.match(u.detail, /3 short drops in 12 min \(longest 8s\)/);
  assert.equal(ri.unstable([base - 720, base - 300, base], [2000, 8000, 3000], true), null, 'once per window');
});

test('the gap is read back from a reconnect row for the unstable summary', () => {
  assert.equal(ri.gapFromDetail('Connection dropped for 8s and came back'), 8000);
  assert.equal(ri.gapFromDetail('ScreenTinker server restart or maintenance, back in 1m 5s'), 65000);
  assert.equal(ri.gapFromDetail('nothing here'), null);
});

// ---------------------------------------------------------------- wiring

test('the socket handler decides with reconnect-incidents and feeds the burst tracker', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'ws', 'deviceSocket.js'), 'utf8');
  const h = src.slice(src.indexOf("'connectivity-report'(deviceId, data, ctx) {"), src.indexOf("'play-event'(deviceId, data, ctx) {"));
  assert.match(h, /reconnectIncidents\.decide\(data, \{ nowMs, bootMs: heartbeat\._BACKLOG\.bootAt, burst: reconnectBursts \}\)/);
  assert.match(h, /reconnectIncidents\.unstable\(/);
  assert.match(src, /reconnectBursts\.noteDisconnect\(Date\.now\(\), heartbeat\.getConnectedCount\(\)\)/);
});

test('the device route keeps reconnect rows out of the incident list and summarises them', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'devices.js'), 'utf8');
  assert.match(src, /FROM device_events WHERE device_id = \? AND type != 'reconnect' ORDER BY/);
  assert.match(src, /reconnectSummary/);
});

test('the dashboard hides short finished offline periods and shows the quiet summary', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'device-detail.js'), 'utf8');
  assert.match(src, /const BRIEF_OFFLINE_SEC = 60;/);
  assert.match(src, /if \(!p\.ongoing && p\.end - p\.start < BRIEF_OFFLINE_SEC\) \{ briefPeriods\+\+; continue; \}/);
  assert.match(src, /device\.incidents\.quiet_summary/);
  assert.equal(ri.BRIEF_MS / 1000, 60, 'the dashboard line and the server rule are the same minute');
});

test('both player bundles skip "screen off" while the page is unloading (a reload is not a sleep)', () => {
  for (const f of ['index.html', 'legacy.html']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'player', f), 'utf8');
    // Whitespace-tolerant: legacy.html is the transpiled build (function() {...} over several lines).
    assert.match(src, /addEventListener\(['"]beforeunload['"],\s*(?:\(\)\s*=>|function\s*\(\))\s*\{\s*pageLeaving = true;?\s*\}\)/, f);
    assert.match(src, /if \(document\.hidden && pageLeaving\)\s*(?:return;|\{\s*return;\s*\})/, f);
  }
});

test('the close code says who dropped the connection, appended to the reconnect detail', () => {
  const cf = ri.decide({ offline_ms: 1300, cold_start: false, disconnect_reason: 'transport close', close_code: 1001, close_reason: 'CloudFlare WebSocket proxy restarting' }, { nowMs: 1e12 });
  assert.equal(cf.reason, 'brief_reconnect');
  assert.equal(cf.detail, 'Connection dropped for 1s and came back · Cloudflare restarted its connection (1001)');
  assert.equal(ri.gapFromDetail(cf.detail), 1000, 'the summary still reads the gap');

  assert.equal(ri.closeCause({ close_code: 1006, close_reason: '' }), 'connection cut with no close message (1006)');
  assert.equal(ri.closeCause({ close_code: 4000, close_reason: 'bye\nnow' }), 'closed with code 4000 "bye now"');
  assert.equal(ri.closeCause({ disconnect_reason: 'ping timeout' }), 'no heartbeat from the server (ping timeout)');
  assert.equal(ri.closeCause({ close_code: 99999, close_reason: 'x'.repeat(500) }), '', 'an invalid code with no Cloudflare text says nothing');
  assert.ok(ri.closeCause({ close_code: 4001, close_reason: 'y'.repeat(500) }).length < 120, 'device text is capped');
  // Older players send none of it: the detail is unchanged.
  assert.equal(ri.decide({ offline_ms: 1300, cold_start: false }, { nowMs: 1e12 }).detail, 'Connection dropped for 1s and came back');
  // A long gap keeps its cause too.
  assert.match(ri.decide({ offline_ms: 600000, cold_start: false, close_code: 1006 }, { nowMs: 1e12 }).detail, / · down 10m · connection cut with no close message \(1006\)$/);
});

test('web and Tizen players send the close code and reason of the drop that opened the gap', () => {
  const files = [['player', 'index.html'], ['player', 'legacy.html']].map((p) => path.join(__dirname, '..', ...p));
  files.push(path.join(__dirname, '..', '..', 'tizen', 'js', 'app.js'));
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    assert.match(src, /gapClose = describeClose\(reason, details\)/, f);
    assert.match(src, /close_code: gapClose \? gapClose\.code : (?:undefined|void 0)/, f);
    assert.match(src, /details && details\.context/, f);
  }
});
