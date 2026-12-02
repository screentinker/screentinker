'use strict';

/*
 * A suspended e-ink / ESP32 / LED screen (lapsed trial, beyond the plan's screen limit) renders the
 * fixed paused page, never its playlist.
 *
 * The socket players learn of a suspension from buildPlaylistPayload. An embedded panel polls
 * /api/embedded/render, which resolves the playlist directly (resolveCurrentItem /
 * resolveLayoutItems) and never asked checkDeviceAccess, so an over-limit panel kept rendering
 * customer content. Same verdict as the socket, self-hosted never suspends, the panel's cursor is
 * left alone (an upgrade resumes where it was), and the embedded routes write no proof-of-play.
 */

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-embedded-suspended-' + crypto.randomBytes(4).toString('hex'));
delete process.env.SELF_HOSTED;
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Server } = require('socket.io');
const { db } = require('../db/database');
const config = require('../config');
const setupDeviceSocket = require('../ws/deviceSocket');
const embedded = require('../routes/embedded');
const render = require('../lib/embedded-render');
const pausedCard = require('../lib/paused-card');

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const uid = (p) => p + '-' + crypto.randomBytes(4).toString('hex');

let httpServer, io;
before(() => {
  httpServer = http.createServer(); io = new Server(httpServer); setupDeviceSocket(io);
  db.prepare("UPDATE plans SET max_devices = 1 WHERE id = 'free'").run();   // hosted prod: Free = 1 screen
});
after(() => { io.close(); httpServer.close(); });

function withSelfHosted(on, fn) {
  const prev = config.selfHosted;
  config.selfHosted = on;
  try { return fn(); } finally { config.selfHosted = prev; }
}

function mkUser(trialExpiredAt = null) {
  const id = uid('u');
  db.prepare('INSERT INTO users (id, email, name, plan_id, trial_plan, trial_started, trial_expired_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, id + '@t.local', 'T', 'free', 'pro', null, trialExpiredAt);
  return id;
}

function mkPanel(userId, createdAt, { layout = false } = {}) {
  const pid = uid('pl');
  const cid = uid('c');
  const lid = layout ? uid('l') : null;
  db.prepare("INSERT INTO content (id, user_id, filename, filepath, mime_type, file_size) VALUES (?, ?, ?, ?, 'image/png', 1)").run(cid, userId, cid + '.png', cid + '.png');
  const snapshot = JSON.stringify([{ content_id: cid, filename: cid + '.png', mime_type: 'image/png', filepath: cid + '.png', duration_sec: 10, zone_id: layout ? 'z1-' + lid : null }]);
  db.prepare("INSERT INTO playlists (id, user_id, name, status, published_snapshot) VALUES (?, ?, 'Loop', 'published', ?)").run(pid, userId, snapshot);
  db.prepare('INSERT INTO playlist_items (playlist_id, content_id, sort_order, duration_sec) VALUES (?, ?, 0, 10)').run(pid, cid);
  if (layout) {
    db.prepare("INSERT INTO layouts (id, user_id, name) VALUES (?, ?, 'L')").run(lid, userId);
    db.prepare("INSERT INTO layout_zones (id, layout_id, name, x_percent, y_percent, width_percent, height_percent, sort_order) VALUES ('z1-' || ?, ?, 'a', 0, 0, 50, 100, 0), ('z2-' || ?, ?, 'b', 50, 0, 50, 100, 1)").run(lid, lid, lid, lid);
  }
  const id = uid('d');
  db.prepare("INSERT INTO devices (id, name, user_id, playlist_id, playlist_source, layout_id, created_at, updated_at) VALUES (?, ?, ?, ?, 'device', ?, ?, ?)")
    .run(id, 'panel ' + id, userId, pid, lid, createdAt, createdAt);
  return { id, cid };
}

for (const [name, mk, pausedId] of [
  ['a Free account over its screen limit', () => mkUser(), 'st-paused-card'],
  ['a lapsed trial on Free', () => mkUser(now() - 3 * DAY), 'st-paused-card-trial'],
]) {
  test(`hosted: ${name}, the extra panel resolves ONLY the paused page and its cursor is not moved`, () => {
    const u = mk();
    const first = mkPanel(u, now() - 10 * DAY);
    const extra = mkPanel(u, now() - 9 * DAY, { layout: true });
    withSelfHosted(false, () => {
      const r = embedded.resolveCurrentItem(extra.id);
      assert.equal(r.item.widget_id, pausedId);
      assert.ok(pausedCard.isPausedCardId(r.item.widget_id));
      assert.equal(r.total, 1);
      assert.ok(!JSON.stringify(r).includes(extra.cid), 'no customer content');
      assert.equal(embedded.resolveLayoutItems(extra.id), null, 'no layout, so even /render-layout falls to the paused frame');
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM embedded_cursor WHERE device_id = ?').get(extra.id).n, 0, 'cursor untouched');
      // Control: the panel within the plan still plays its own content.
      assert.equal(embedded.resolveCurrentItem(first.id).item.content_id, first.cid);
    });
  });
}

test('self-hosted never suspends an embedded panel', () => {
  const u = mkUser();
  mkPanel(u, now() - 10 * DAY);
  const extra = mkPanel(u, now() - 9 * DAY);
  withSelfHosted(true, () => {
    assert.equal(embedded.resolveCurrentItem(extra.id).item.content_id, extra.cid);
  });
  withSelfHosted(false, () => {
    assert.ok(pausedCard.isPausedCardId(embedded.resolveCurrentItem(extra.id).item.widget_id), 'the same rows suspend when hosted');
  });
});

test('the paused item renders the fixed paused page, never a widget type renderer', async () => {
  const src = require('node:fs').readFileSync(require.resolve('../lib/embedded-render'), 'utf8');
  assert.match(src, /pausedCard\.isPausedCardId\(item\.widget_id\)\s*\?\s*pausedCard\.renderHtml\(item\.widget_id\)/);
  assert.equal(typeof render.render, 'function');
});

test('embedded routes write no proof-of-play (so the paused page cannot reach reports)', () => {
  const src = require('node:fs').readFileSync(require.resolve('../routes/embedded'), 'utf8');
  assert.ok(!/play_logs|play_start|play-event/.test(src));
});
