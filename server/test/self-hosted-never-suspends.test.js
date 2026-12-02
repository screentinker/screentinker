'use strict';

/*
 * The suspended screen (checkDeviceAccess / buildPlaylistPayload in ws/deviceSocket.js,
 * lib/paused-card.js):
 *
 *  1. A suspended payload carries NOTHING a customer made: its only item is the reserved,
 *     server-rendered paused page.
 *  2. Its shape is split on player.suspend_hold. A player that holds a suspension itself gets
 *     `suspended: true` + the card text. Every other player (Android up to 3.2.6 kept cycling its
 *     cached playlist behind the card and never reads assignments when `suspended` is set) gets the
 *     one-item paused page and NO flag, so its playlist is replaced.
 *  3. A screen that is NOT suspended gets exactly what it got before (the unchecked builder).
 *  4. Proof-of-play for the paused page is never written, live or offline backfill.
 *  5. The paused page renders fixed text only, whatever the query says.
 *  6. SELF-HOSTED NEVER SUSPENDS. Plan limits are a hosted-service matter. A self-hosted database
 *     can still hold plan rows that would trip the hosted checks (it ran in hosted mode before
 *     SELF_HOSTED was set and its trials lapsed to Free, an admin moved an account to Free, or
 *     SELF_HOSTED_SIGNUP_PLAN=trial accounts are past their 14 days). None of that may black out a
 *     screen the operator owns, nor swap its playlist for the paused page.
 */

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-selfhost-nosuspend-' + crypto.randomBytes(4).toString('hex'));
delete process.env.SELF_HOSTED;
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { Server } = require('socket.io');
const { db } = require('../db/database');
const config = require('../config');
const setupDeviceSocket = require('../ws/deviceSocket');
const pausedCard = require('../lib/paused-card');

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const uid = (p) => p + '-' + crypto.randomBytes(4).toString('hex');

let httpServer, io, app, appServer, base;
before(async () => {
  httpServer = http.createServer(); io = new Server(httpServer); setupDeviceSocket(io);
  // Mirror hosted prod: Free = 1 screen.
  db.prepare("UPDATE plans SET max_devices = 1 WHERE id = 'free'").run();
  app = express();
  app.use('/api/widgets', require('../routes/widgets'));
  appServer = app.listen(0, '127.0.0.1');
  await new Promise((r) => (appServer.listening ? r() : appServer.once('listening', r)));
  base = `http://127.0.0.1:${appServer.address().port}`;
});
after(() => { io.close(); httpServer.close(); appServer.close(); });

function withSelfHosted(on, fn) {
  const prev = config.selfHosted;
  config.selfHosted = on;
  try { return fn(); } finally { config.selfHosted = prev; }
}

function mkUser({ plan_id = 'free', trial_expired_at = null } = {}) {
  const id = uid('u');
  db.prepare('INSERT INTO users (id, email, name, plan_id, trial_plan, trial_started, trial_expired_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, id + '@t.local', 'T', plan_id, 'pro', null, trial_expired_at);
  return id;
}

/** A screen with a real published playlist of two images, so "nothing customer-made" is a real claim. */
function mkScreen(userId, createdAt, { holds = false } = {}) {
  const pid = uid('pl');
  const cids = [uid('c'), uid('c')];
  for (const cid of cids) {
    db.prepare("INSERT INTO content (id, user_id, filename, filepath, mime_type, file_size) VALUES (?, ?, ?, ?, 'image/png', 1)")
      .run(cid, userId, cid + '.png', cid + '.png');
  }
  // Screens play the published copy.
  const snapshot = JSON.stringify(cids.map((content_id) => ({ content_id })));
  db.prepare("INSERT INTO playlists (id, user_id, name, status, published_snapshot) VALUES (?, ?, 'Loop', 'published', ?)").run(pid, userId, snapshot);
  cids.forEach((cid, i) => db.prepare('INSERT INTO playlist_items (playlist_id, content_id, sort_order, duration_sec) VALUES (?, ?, ?, 10)').run(pid, cid, i));
  const id = uid('d');
  db.prepare("INSERT INTO devices (id, name, user_id, playlist_id, playlist_source, created_at, updated_at, capabilities) VALUES (?, ?, ?, ?, 'device', ?, ?, ?)")
    .run(id, 'screen ' + id, userId, pid, createdAt, createdAt, holds ? JSON.stringify(['player.suspend_hold', 'playback.image', 'playback.widget']) : null);
  return { id, cids };
}

const SCENARIOS = [
  { name: 'a lapsed trial on Free', user: () => mkUser({ trial_expired_at: now() - 3 * DAY }), reason: 'trial_expired', pausedId: 'st-paused-card-trial', message: 'Trial Expired' },
  { name: 'a Free account over its screen limit', user: () => mkUser(), reason: 'device_limit', pausedId: 'st-paused-card', message: 'Device Limit Reached' },
];

function assertOnlyPausedItem(p, sc, customerIds) {
  assert.equal(p.assignments.length, 1, 'exactly one item');
  const [a] = p.assignments;
  assert.equal(a.widget_id, sc.pausedId, 'the reserved paused page');
  assert.ok(pausedCard.isPausedCardId(a.widget_id));
  assert.equal(a.content_id, null);
  assert.equal(a.duration_sec, 3600, 'long, so an old player does not churn');
  assert.equal(a.log_play, 0);
  const json = JSON.stringify(p);
  for (const cid of customerIds) assert.ok(!json.includes(cid), 'no customer content anywhere in it');
}

for (const sc of SCENARIOS) {
  test(`hosted: ${sc.name}, a player that HOLDS gets the suspended card + only the paused item`, () => {
    const u = sc.user();
    mkScreen(u, now() - 10 * DAY, { holds: true });
    const extra = mkScreen(u, now() - 9 * DAY, { holds: true });
    withSelfHosted(false, () => {
      const p = setupDeviceSocket.buildPlaylistPayload(extra.id);
      assert.equal(p.suspended, true);
      assert.equal(p.reason, sc.reason);
      assert.equal(p.message, sc.message);
      assert.deepEqual(Object.keys(p).sort(), ['assignments', 'detail', 'message', 'reason', 'suspended']);
      assertOnlyPausedItem(p, sc, extra.cids);
    });
  });

  test(`hosted: ${sc.name}, an OLDER player gets only the paused page and no suspended flag`, () => {
    const u = sc.user();
    mkScreen(u, now() - 10 * DAY);
    const extra = mkScreen(u, now() - 9 * DAY);
    withSelfHosted(false, () => {
      const p = setupDeviceSocket.buildPlaylistPayload(extra.id);
      assert.deepEqual(Object.keys(p), ['assignments'], 'no flag: old Android ignores assignments when it sees one');
      assertOnlyPausedItem(p, sc, extra.cids);
    });
  });

  test(`hosted: ${sc.name}, the screen within the plan is unchanged (byte-identical)`, () => {
    const u = sc.user();
    const first = mkScreen(u, now() - 10 * DAY, { holds: true });
    mkScreen(u, now() - 9 * DAY);
    withSelfHosted(false, () => {
      const p = setupDeviceSocket.buildPlaylistPayload(first.id);
      assert.equal(p.suspended, undefined);
      assert.equal(p.assignments.length, 2);
      assert.equal(JSON.stringify(p), JSON.stringify(setupDeviceSocket.buildPlaylistPayloadUnchecked(first.id)));
    });
  });

  test(`self-hosted: ${sc.name} never suspends a screen nor swaps in the paused page`, () => {
    const u = sc.user();
    mkScreen(u, now() - 10 * DAY);
    const extra = mkScreen(u, now() - 9 * DAY);
    const extra2 = mkScreen(u, now() - 8 * DAY, { holds: true });
    withSelfHosted(true, () => {
      for (const d of [extra, extra2]) {
        assert.deepEqual(setupDeviceSocket.checkDeviceAccess(d.id), { allowed: true });
        const p = setupDeviceSocket.buildPlaylistPayload(d.id);
        assert.equal(p.suspended, undefined, 'self-hosted never sends the suspended card');
        assert.equal(p.assignments.length, 2, 'and the screen gets its real playlist');
        assert.ok(!p.assignments.some((a) => pausedCard.isPausedCardId(a.widget_id)));
      }
    });
    withSelfHosted(false, () => {
      assert.equal(setupDeviceSocket.checkDeviceAccess(extra.id).allowed, false, 'the same rows DO suspend on the hosted service');
    });
  });
}

test('proof-of-play for the paused page is never written (live start/end and offline backfill)', () => {
  const u = mkUser();
  const real = mkScreen(u, now() - 10 * DAY);
  const paused = mkScreen(u, now() - 9 * DAY);
  const ctx = { reply() {}, session: {} };
  const count = (dev) => db.prepare('SELECT COUNT(*) AS n FROM play_logs WHERE device_id = ?').get(dev).n;

  // Old Android names a widget in content_id; newer players send widget_id. Both are dropped.
  for (const data of [
    { event: 'play_start', content_id: 'st-paused-card', content_name: 'Device Limit Reached' },
    { event: 'play_end', content_id: 'st-paused-card', completed: true },
    { event: 'play_start', widget_id: 'st-paused-card-trial', content_name: 'Trial Expired' },
    { event: 'play_offline', plays: [
      { content_id: 'st-paused-card', started_at: now() - 7200, ended_at: now() - 3600, client_event_id: uid('e') },
      { widget_id: 'st-paused-card-trial', started_at: now() - 3600, ended_at: now() - 10, client_event_id: uid('e') },
    ] },
  ]) {
    const r = setupDeviceSocket.applyPlayerEvent('play-event', paused.id, { device_id: paused.id, ...data }, ctx);
    assert.equal(r.ok, true);
  }
  assert.equal(count(paused.id), 0, 'no play_logs row, so it can never reach reports, billing or analytics');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM play_logs WHERE widget_id LIKE 'st-paused-card%' OR content_name IN ('Trial Expired', 'Device Limit Reached')").get().n, 0);

  // Control: a real play on another screen is still recorded.
  setupDeviceSocket.applyPlayerEvent('play-event', real.id, { device_id: real.id, event: 'play_start', content_id: real.cids[0], content_name: 'x.png' }, ctx);
  assert.equal(count(real.id), 1);
});

test('the paused page renders fixed text only, runs no script, and ignores the query', async () => {
  for (const [id, title] of [['st-paused-card', 'Device Limit Reached'], ['st-paused-card-trial', 'Trial Expired']]) {
    const evil = encodeURIComponent('<script>alert(1)</script>');
    const res = await fetch(`${base}/api/widgets/${id}/render?device=${evil}&message=${evil}&detail=${evil}&rev=1`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, new RegExp(`<h1>${title}</h1>`));
    assert.match(html, /ScreenTinker/);
    assert.ok(!/<script/i.test(html), 'no script, and nothing from the query');
    assert.ok(!html.includes('alert'), 'query text is never rendered');
    assert.match(res.headers.get('content-security-policy') || '', /default-src 'none'/);
  }
  // An unknown id under the reserved prefix is not a page (and is not looked up as a widget).
  const miss = await fetch(`${base}/api/widgets/st-paused-card-whatever/render`);
  assert.equal(miss.status, 404);
});

test('the paused page escapes its text', () => {
  const html = pausedCard.renderHtml('st-paused-card-trial');
  // The trial detail has an apostrophe: it is escaped, not emitted raw.
  assert.ok(html.includes('Free plan&#39;s limit'));
  assert.equal(pausedCard.renderHtml('w-anything'), null);
});
