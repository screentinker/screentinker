'use strict';

/*
 * QA devices-p6-5: the proof-of-play throttle is per ITEM (and zone), not per device.
 *
 * It capped play_start inserts at one per device (later device + zone) per 2 s, so ANY start within
 * 2 s of the previous one was dropped: an emergency alert that cut in a second after an item started
 * left no row at all, although the card was on screen. Now the same item in the same zone is still
 * capped at one row per 2 s (the runaway 0-second playlist it exists for), a different item is not,
 * and a burst cap per zone bounds a runaway that cycles through many items.
 */

const lib = require('../lib/play-throttle');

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
const DATA_DIR = path.join(os.tmpdir(), 'st-pti-' + crypto.randomBytes(4).toString('hex'));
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
  S.device = crypto.randomUUID();
  S.token = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT INTO devices (id, name, status, device_token, created_at)
              VALUES (?, 'B', 'online', ?, strftime('%s','now'))`).run(S.device, S.token);
  S.bundle = crypto.randomUUID();
  S.image = crypto.randomUUID();
  S.widget = crypto.randomUUID();
  db.prepare("INSERT INTO content (id, filename, filepath, mime_type) VALUES (?, 'tile.zip', 'tile.zip', 'application/vnd.screentinker.bundle+zip')").run(S.bundle);
  db.prepare("INSERT INTO content (id, filename, filepath, mime_type) VALUES (?, 'next.png', 'next.png', 'image/png')").run(S.image);
  db.prepare(`INSERT INTO widgets (id, name, widget_type, config, created_at, updated_at)
              VALUES (?, 'Clock', 'clock', '{}', strftime('%s','now'), strftime('%s','now'))`).run(S.widget);
});
after(() => {
  try { db && db.close(); } catch { /* */ }
  try { proc.kill('SIGKILL'); } catch { /* */ }
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

function connect() {
  return new Promise((resolve, reject) => {
    const s = ioClient(BASE + '/device', { transports: ['websocket'], reconnection: false });
    s.on('connect', () => s.emit('device:register', { device_id: S.device, device_token: S.token }));
    s.on('device:registered', () => resolve(s));
    s.on('device:auth-error', (e) => reject(new Error(e && e.error)));
    setTimeout(() => reject(new Error('register timeout')), 10000);
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clearThrottle = () => wait(2200);
const rowsFor = (id) => db.prepare('SELECT * FROM play_logs WHERE device_id = ? AND (content_id = ? OR widget_id = ?) ORDER BY id').all(S.device, id, id);
const ev = (s, body) => s.emit('device:play-event', { device_id: S.device, ...body });

test('unit: the same item is capped, a different item is not', () => {
  const t = lib.createPlayThrottle();
  const vid = { content_id: 'vid' }, alert = { widget_id: 'card' };
  assert.ok(t.take('d1', null, vid, 1000), 'the first start is written');
  assert.equal(t.take('d1', null, vid, 1500), null, 'the same item 0.5 s later is a runaway repeat');
  assert.ok(t.take('d1', null, alert, 1600), 'THE BUG: a different item 0.6 s later is a real play');
  assert.ok(t.take('d1', null, vid, 3000), 'the same item again after the gap');
  assert.ok(t.take('d1', 'z2', vid, 3001), 'another zone has its own clock');
  assert.ok(t.take('d2', null, vid, 3002), 'and so does another device');
});

test('unit: a runaway over many items is still capped per zone', () => {
  const t = lib.createPlayThrottle();
  let written = 0;
  for (let i = 0; i < 50; i++) if (t.take('d1', null, { content_id: 'c' + i }, 10000 + i * 20)) written++;
  assert.equal(written, lib.ZONE_BURST, `at most ${lib.ZONE_BURST} rows per zone per ${lib.MIN_GAP_MS} ms`);
});

test('unit: undo winds a retracted start back, and the item map stays bounded', () => {
  const t = lib.createPlayThrottle();
  const tok = t.take('d1', null, { content_id: 'bundle' }, 1000);
  t.undo(tok);
  assert.ok(t.take('d1', null, { content_id: 'bundle' }, 1100), 'the retracted start no longer counts');
  for (let i = 0; i < 1000; i++) t.take('d1', null, { content_id: 'c' + i }, 5000 + i * 3000);
  assert.equal(t.size(), 1, 'one entry per device and zone');
});

test('THE BUG over a socket: an alert 0.5 s after an item still gets its play row', async () => {
  const s = await connect();
  try {
    await clearThrottle();
    ev(s, { event: 'play_start', content_id: S.image, content_name: 'next.png' });
    await wait(500);
    ev(s, { event: 'play_end', content_id: S.image, completed: false });
    ev(s, { event: 'play_start', content_id: null, widget_id: S.widget, content_name: 'Emergency alert: Drill' });
    await wait(500);
    assert.equal(rowsFor(S.image).length, 1);
    const alert = rowsFor(S.widget);
    assert.equal(alert.length, 1, 'the alert row was written (was: dropped by the 2 s throttle)');
    assert.equal(alert[0].content_name, 'Emergency alert: Drill');
    // The same alert start repeated at once is still a runaway repeat.
    ev(s, { event: 'play_start', content_id: null, widget_id: S.widget, content_name: 'Emergency alert: Drill' });
    await wait(400);
    assert.equal(rowsFor(S.widget).length, 1, 'the same item within 2 s is still throttled');
  } finally { s.close(); }
  db.prepare('DELETE FROM play_logs WHERE device_id = ?').run(S.device);
});
