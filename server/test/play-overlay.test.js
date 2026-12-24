'use strict';

/*
 * Play rows for what covers the screen (lib/play-overlay).
 *
 * A trigger overlay covered the whole screen and logged nothing, while the ad underneath kept its
 * row and closed it as a full, completed play: a 16 s ad covered for 6 s of it read 16 s, completed.
 * Now the player closes the covered item with completed = false at the moment it was covered
 * (ago_ms), and each item the overlay shows gets a row of its own, trigger_type 'trigger', naming the
 * trigger. These tests pin the server half: the overlay row is stored with its type and trigger, is
 * not dropped by the playlist's 2 s throttle, is closed by its own play_end, and survives the offline
 * backfill; anything else a player calls trigger_type is an ordinary play, as before.
 */

const lib = require('../lib/play-overlay');

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const ioClient = require('../node_modules/socket.io-client');
const { freePort } = require('./helpers/free-port');

let PORT, BASE, proc, db;
const DATA_DIR = path.join(os.tmpdir(), 'st-pov-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';
const S = {};

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  S.ws = crypto.randomUUID();
  const org = crypto.randomUUID();
  db.pragma('foreign_keys = OFF');   // an owner user is not what this test is about
  db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES (?, 'O', 'nobody')").run(org);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, 'W')").run(S.ws, org);
  S.device = crypto.randomUUID();
  S.token = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT INTO devices (id, name, status, device_token, workspace_id, created_at)
              VALUES (?, 'Checker', 'online', ?, ?, strftime('%s','now'))`).run(S.device, S.token, S.ws);
  S.ad = crypto.randomUUID();
  S.card = crypto.randomUUID();
  db.prepare("INSERT INTO content (id, filename, filepath, mime_type) VALUES (?, 'juice-ad.mp4', 'juice-ad.mp4', 'video/mp4')").run(S.ad);
  db.prepare("INSERT INTO content (id, filename, filepath, mime_type) VALUES (?, 'card.zip', 'card.zip', 'application/vnd.screentinker.bundle+zip')").run(S.card);
});
after(() => {
  try { db && db.close(); } catch { /* */ }
  try { proc.kill('SIGKILL'); } catch { /* */ }
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

function connect(onPayload) {
  return new Promise((resolve, reject) => {
    const s = ioClient(BASE + '/device', { transports: ['websocket'], reconnection: false });
    if (onPayload) s.on('device:playlist-update', onPayload);
    s.on('connect', () => s.emit('device:register', { device_id: S.device, device_token: S.token }));
    s.on('device:registered', () => resolve(s));
    s.on('device:auth-error', (e) => reject(new Error(e && e.error)));
    setTimeout(() => reject(new Error('register timeout')), 10000);
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (s, body) => s.emit('device:play-event', { device_id: S.device, ...body });
const rows = () => db.prepare('SELECT * FROM play_logs WHERE device_id = ? ORDER BY id').all(S.device);
const clear = () => db.prepare('DELETE FROM play_logs WHERE device_id = ?').run(S.device);

test('unit: only the listed overlay types are overlays; ago_ms and text are bounded', () => {
  assert.equal(lib.overlayType({ trigger_type: 'trigger' }), 'trigger');
  assert.equal(lib.overlayType({ trigger_type: 'cover' }), 'cover');
  for (const t of [undefined, null, '', 'playlist', 'layout', 'bogus', 7, ['trigger']]) {
    assert.equal(lib.overlayType({ trigger_type: t }), null, `${JSON.stringify(t)} is an ordinary play`);
  }
  assert.equal(lib.agoMs({}), 0);
  assert.equal(lib.agoMs({ ago_ms: -5 }), 0);
  assert.equal(lib.agoMs({ ago_ms: 'x' }), 0);
  assert.equal(lib.agoMs({ ago_ms: 1500.7 }), 1500);
  assert.equal(lib.agoMs({ ago_ms: 1e12 }), lib.MAX_AGO_MS, 'a wrong clock cannot move a row far back');
  assert.equal(lib.cleanText('  Price\ncard\u0000 '), 'Price card');
  assert.equal(lib.cleanText('x'.repeat(500)).length, 200);
  assert.equal(lib.cleanText({}), null);
  assert.deepEqual(lib.overlayFields({ overlay_id: 42, overlay_name: '' }), { overlay_id: '42', overlay_name: null });
});

test('unit: listings keep trigger rows unless asked to leave them out, and covers only when asked', () => {
  assert.equal(lib.overlayFilterSql({}), " AND COALESCE(pl.trigger_type, '') NOT IN ('cover')");
  assert.equal(lib.overlayFilterSql({ include_covers: '1' }), '');
  assert.equal(lib.overlayFilterSql({ exclude_triggers: '1', include_covers: 'true' }), " AND COALESCE(pl.trigger_type, '') NOT IN ('trigger')");
  assert.equal(lib.overlayFilterSql({ exclude_triggers: "1'; DROP TABLE x;--", include_covers: '1' }), '', 'only 1 / true count');
});

test('the payload tells the player which overlay rows this server stores', async () => {
  let payload = null;
  const s = await connect((p) => { payload = p; });
  try {
    for (let i = 0; i < 40 && !payload; i++) await wait(100);
    assert.ok(payload, 'a payload arrived');
    assert.deepEqual(payload.play_log_overlays, lib.payloadFlag());
  } finally { s.close(); }
});

test('THE BUG: a trigger cutting into an ad leaves the ad cut short and a row of its own', async () => {
  clear();
  const s = await connect();
  try {
    ev(s, { event: 'play_start', content_id: S.ad, content_name: 'juice-ad.mp4', duration_sec: 10 });
    await wait(2200);
    // The trigger fired 1.2 s before the end reached the server: ago_ms carries the real moment.
    ev(s, { event: 'play_end', content_id: S.ad, completed: false, ago_ms: 1200 });
    // 0 s after the ad's row closed, inside the playlist's 2 s gap: must not be dropped.
    ev(s, { event: 'play_start', content_id: S.card, content_name: 'Price card', trigger_type: 'trigger',
            overlay_id: 'trg-1', overlay_name: 'Price check' });
    await wait(1200);
    ev(s, { event: 'play_end', content_id: S.card, content_name: 'Price card', trigger_type: 'trigger',
            overlay_id: 'trg-1', overlay_name: 'Price check', completed: true });
    await wait(400);
    const r = rows();
    assert.equal(r.length, 2, JSON.stringify(r));
    const [ad, card] = r;
    assert.equal(ad.trigger_type, 'playlist');
    assert.equal(ad.completed, 0, 'the covered ad is not a completed play');
    assert.ok(ad.duration_sec >= 0 && ad.duration_sec <= 2, `its real length (was ${ad.duration_sec})`);
    assert.equal(card.trigger_type, 'trigger');
    assert.equal(card.content_id, S.card);
    assert.equal(card.content_name, 'Price card');
    assert.equal(card.overlay_id, 'trg-1');
    assert.equal(card.overlay_name, 'Price check');
    assert.equal(card.completed, 1);
    assert.ok(card.ended_at != null && card.duration_sec >= 0 && card.duration_sec <= 2);
    assert.equal(card.workspace_id, S.ws, 'the workspace is snapshotted like any play');
  } finally { s.close(); }
});

test('a trigger row is closed by its own end, never the playlist row of the same content', async () => {
  clear();
  const s = await connect();
  try {
    // The same bundle in the playlist and in a trigger: the playlist row stays open under the overlay.
    ev(s, { event: 'play_start', content_id: S.card, content_name: 'card.zip' });
    await wait(300);
    ev(s, { event: 'play_start', content_id: S.card, content_name: 'card.zip', trigger_type: 'trigger', overlay_name: 'T' });
    await wait(300);
    ev(s, { event: 'play_end', content_id: S.card, trigger_type: 'trigger', completed: false });
    await wait(300);
    const [base, ov] = rows();
    assert.equal(base.ended_at, null, 'the playlist row is still open');
    assert.equal(ov.trigger_type, 'trigger');
    assert.ok(ov.ended_at != null);
    assert.equal(ov.completed, 0);
    ev(s, { event: 'play_end', content_id: S.card, completed: true });
    await wait(300);
    assert.ok(rows()[0].ended_at != null, 'and its own end closes it');
  } finally { s.close(); }
});

test('a trigger start with no end before it closes the earlier trigger row as cut short', async () => {
  clear();
  const s = await connect();
  try {
    await wait(2200);   // clear of the previous test's throttle
    ev(s, { event: 'play_start', content_id: S.card, content_name: 'card.zip', trigger_type: 'trigger', overlay_name: 'First' });
    await wait(1300);   // its play_end is lost
    ev(s, { event: 'play_start', content_id: S.ad, content_name: 'juice-ad.mp4', trigger_type: 'trigger', overlay_name: 'Second' });
    await wait(300);
    const all = rows(), first = all.find((r) => r.overlay_name === 'First'), second = all.find((r) => r.overlay_name === 'Second');
    assert.ok(first.ended_at != null, 'the earlier trigger row is closed');
    assert.equal(first.ended_at, second.started_at, 'at the moment the next one started');
    assert.equal(first.completed, 0);
    assert.equal(second.ended_at, null);
  } finally { s.close(); }
});

test('a cover start closes a lost earlier cover, and a trigger start leaves an open cover alone', async () => {
  clear();
  const s = await connect();
  try {
    await wait(2200);
    ev(s, { event: 'play_start', content_name: 'Price card', trigger_type: 'cover', overlay_name: 'Price card', overlay_id: '111' });
    await wait(300);
    ev(s, { event: 'play_start', content_id: S.card, content_name: 'card.zip', trigger_type: 'trigger', overlay_name: 'T' });
    await wait(1300);
    let cover = rows().find((r) => r.overlay_id === '111');
    assert.equal(cover.ended_at, null, 'a trigger can fire while a cover is up');
    ev(s, { event: 'play_start', content_name: 'Price card', trigger_type: 'cover', overlay_name: 'Price card', overlay_id: '222' });
    await wait(300);
    const all = rows(), next = all.find((r) => r.overlay_id === '222');
    cover = all.find((r) => r.overlay_id === '111');
    assert.equal(cover.ended_at, next.started_at, 'the lost cover ends when the next one starts');
    assert.equal(cover.completed, 0);
    assert.equal(all.find((r) => r.trigger_type === 'trigger').ended_at, null, 'and the trigger is untouched');
  } finally { s.close(); }
});

test('an end moment from before the start never makes an end before the start or a negative duration', async () => {
  clear();
  const s = await connect();
  try {
    await wait(2200);
    // The item started 0.3 s ago, but the end says it happened 60 s back (a cover that went up before
    // the loop advanced to this item, its command still in flight): the review's -58 s case.
    ev(s, { event: 'play_start', content_id: S.ad, content_name: 'juice-ad.mp4', duration_sec: 10 });
    await wait(300);
    ev(s, { event: 'play_end', content_id: S.ad, completed: false, ago_ms: 60000 });
    // And the same for an overlay row, closed through its remembered rowid.
    ev(s, { event: 'play_start', content_id: S.card, content_name: 'card.zip', trigger_type: 'trigger', overlay_name: 'T' });
    await wait(300);
    ev(s, { event: 'play_end', content_id: S.card, trigger_type: 'trigger', completed: false, ago_ms: 60000 });
    await wait(300);
    const all = rows();
    assert.equal(all.length, 2, JSON.stringify(all));
    for (const r of all) {
      assert.ok(r.ended_at != null, 'closed');
      assert.ok(r.ended_at >= r.started_at, `${r.trigger_type}: ended ${r.ended_at} before it started ${r.started_at}`);
      assert.equal(r.duration_sec, 0, `${r.trigger_type}: duration ${r.duration_sec}`);
      assert.equal(r.completed, 0);
    }
    await wait(2200);   // leave the play throttle clear for the next test
  } finally { s.close(); }
});

test('an unknown trigger_type is an ordinary play, as before', async () => {
  clear();
  const s = await connect();
  try {
    ev(s, { event: 'play_start', content_id: S.ad, content_name: 'juice-ad.mp4', trigger_type: 'bogus' });
    await wait(300);
    const [r] = rows();
    assert.equal(r.trigger_type, 'playlist');
    assert.equal(r.overlay_id, null);
  } finally { s.close(); }
});

test('an overlay play made offline is backfilled with its type and trigger', async () => {
  clear();
  const s = await connect();
  try {
    const now = Math.floor(Date.now() / 1000);
    const ack = new Promise((resolve) => s.once('device:play-offline-ack', resolve));
    ev(s, { event: 'play_offline', plays: [
      { client_event_id: crypto.randomUUID(), content_id: S.ad, content_name: 'juice-ad.mp4',
        started_at: now - 30, ended_at: now - 26, completed: false },
      { client_event_id: crypto.randomUUID(), content_id: S.card, content_name: 'Price card',
        started_at: now - 26, ended_at: now - 20, completed: true,
        trigger_type: 'trigger', overlay_id: 'trg-1', overlay_name: 'Price check' },
    ] });
    const a = await ack;
    assert.equal(a.written, 2);
    const [ad, card] = rows();
    assert.equal(ad.trigger_type, 'playlist');
    assert.equal(ad.duration_sec, 4);
    assert.equal(ad.completed, 0);
    assert.equal(card.trigger_type, 'trigger');
    assert.equal(card.overlay_name, 'Price check');
    assert.equal(card.duration_sec, 6);
  } finally { s.close(); }
});

test('THE BUG, cover route: another app covers the screen mid-ad (local API cover_start / cover_end)', async () => {
  clear();
  const s = await connect();
  try {
    await wait(2200);   // past the playlist throttle's 2 s for the ad started by the tests above
    ev(s, { event: 'play_start', content_id: S.ad, content_name: 'juice-ad.mp4', duration_sec: 10 });
    await wait(2200);
    // cover_start: the ad is cut short where the card went up, and the card is a row of its own.
    ev(s, { event: 'play_end', content_id: S.ad, completed: false, ago_ms: 200 });
    ev(s, { event: 'play_start', content_id: null, content_name: 'Price card', trigger_type: 'cover',
            overlay_id: '5012345678900', overlay_name: 'Price card', ago_ms: 200 });
    await wait(1200);
    ev(s, { event: 'play_end', content_id: null, content_name: 'Price card', trigger_type: 'cover',
            overlay_id: '5012345678900', overlay_name: 'Price card', completed: true });
    // The loop carries on with the next ad, at once: not throttled by the cover either.
    ev(s, { event: 'play_start', content_id: S.card, content_name: 'next-ad.zip', duration_sec: 10 });
    await wait(400);
    const [ad, cover, next] = rows();
    assert.equal(ad.completed, 0);
    assert.ok(ad.duration_sec >= 1 && ad.duration_sec <= 3, `ad ran ~2 s (was ${ad.duration_sec})`);
    assert.equal(cover.trigger_type, 'cover');
    assert.equal(cover.content_id, null);
    assert.equal(cover.content_name, 'Price card');
    assert.equal(cover.overlay_id, '5012345678900');
    assert.equal(cover.completed, 1);
    assert.ok(cover.duration_sec >= 0 && cover.duration_sec <= 2);
    assert.equal(next.trigger_type, 'playlist');
    assert.equal(next.content_id, S.card);
  } finally { s.close(); }
});
