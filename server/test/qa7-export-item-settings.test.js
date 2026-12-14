'use strict';

/*
 * QA pass 7: A PLAYLIST ITEM'S OWN SETTINGS SURVIVE A WORKSPACE EXPORT AND IMPORT.
 *
 * The workspace export wrote each item's content, zone, order and duration only. Its play window
 * (play_from, play_until), on/off switch, data-source condition (play_when), weight, mute, fit,
 * proof-of-play logging, "play every N seconds", transparent background and daypart blocks were
 * lost, so an item switched off, or one meant only for the weekend sale, played all the time on
 * the imported screens. The invariant: every one of them comes back as it was; a hand-edited file's
 * bad values are dropped (the item keeps the default) and counted, never stored.
 *
 * Full path against a real server process: build a workspace, export it, import it elsewhere.
 */


const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const ioClient = require('socket.io-client');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DATA_DIR = path.join(os.tmpdir(), 'st-qa7items-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';
let proc, BASE, db;

const call = async (token, method, p, body, extra = {}) => {
  const res = await fetch(BASE + p, { method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, body: json };
};
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
async function register() {
  const xff = `198.18.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}`;
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
    body: JSON.stringify({ email: 'x' + crypto.randomBytes(4).toString('hex') + '@example.com', password: 'Passw0rd123', name: 'X' }) })).json();
  return { token: reg.token, userId: reg.user.id, wsId: reg.current_workspace_id };
}
function startPlayer(code) {
  const sock = ioClient(`${BASE}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
  const got = { registered: null, paired: null, updates: [] };
  sock.on('connect', () => sock.emit('device:register', { pairing_code: code, device_info: { app_version: 'test', screen_width: 1920, screen_height: 1080 } }));
  sock.on('device:registered', (d) => { got.registered = d; });
  sock.on('device:paired', (d) => { got.paired = d; });
  sock.on('device:playlist-update', (p) => { got.updates.push(p); });
  return { sock, got };
}
async function until(fn, ms = 8000) {
  for (let t = 0; t < ms; t += 50) { if (fn()) return true; await sleep(50); }
  return false;
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
});

after(() => { try { db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } });


const H = (a) => ({ 'X-Workspace-Id': a.wsId });
const itemsOf = (playlistId) => db.prepare('SELECT * FROM playlist_items WHERE playlist_id = ? ORDER BY sort_order').all(playlistId);
const blocksOf = (itemId) => db.prepare('SELECT active_days, start_time, end_time, start_date, end_date FROM playlist_item_schedules WHERE playlist_item_id = ? ORDER BY sort_order').all(itemId);

async function buildAndExport() {
  const a = await register();
  const w1 = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'text', name: 'Weekend sale', config: { html: '<p>SALE</p>' } }, H(a)), 'widget');
  const w2 = ok(await call(a.token, 'POST', '/api/widgets', { widget_type: 'clock', name: 'Clock', config: {} }, H(a)), 'widget');
  const pl = ok(await call(a.token, 'POST', '/api/playlists', { name: 'Store loop' }, H(a)), 'playlist');
  const i1 = ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: w1.id, duration_sec: 8 }, H(a)), 'item 1');
  const i2 = ok(await call(a.token, 'POST', `/api/playlists/${pl.id}/items`, { widget_id: w2.id, duration_sec: 5 }, H(a)), 'item 2');
  ok(await call(a.token, 'PUT', `/api/playlists/${pl.id}/items/${i1.id}`, {
    play_from: '2027-05-01T08:00', play_until: '2027-05-03T20:00', weight: 3, fit_mode: 'cover', log_play: false, muted: true,
    play_when: { type: 'tag', op: 'has', value: 'sale' }, repeat_every_sec: 60, transparent_bg: true,
  }, H(a)), 'item 1 settings');
  ok(await call(a.token, 'PUT', `/api/playlists/${pl.id}/items/${i1.id}/schedules`, { blocks: [{ days: [0, 6], start: '09:00', end: '18:00', start_date: null, end_date: null }] }, H(a)), 'dayparts');
  ok(await call(a.token, 'PUT', `/api/playlists/${pl.id}/items/${i2.id}`, { enabled: false }, H(a)), 'item 2 off');
  const ex = await call(a.token, 'GET', '/api/status/export', undefined, H(a));
  assert.equal(ex.status, 200);
  return { a, pl, ex: ex.body };
}

test('every per-item setting travels, and comes back as it was', async () => {
  const { ex } = await buildAndExport();
  const exported = ex.playlist_items.sort((x, y) => x.sort_order - y.sort_order);
  assert.equal(exported[0].play_from, '2027-05-01T08:00');
  assert.deepEqual(exported[0].schedules, [{ days: [0, 6], start: '09:00', end: '18:00', start_date: null, end_date: null }]);
  assert.equal(exported[1].enabled, 0);
  assert.ok(!('weight' in exported[1]) && !('play_from' in exported[1]), 'an item at the defaults carries no extra keys');

  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', ex, { 'X-Workspace-Id': b.wsId, 'X-Forwarded-For': '198.51.100.71' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  const newPl = db.prepare("SELECT id FROM playlists WHERE workspace_id = ? AND name = 'Store loop'").get(b.wsId);
  const [r1, r2] = itemsOf(newPl.id);
  assert.deepEqual({ play_from: r1.play_from, play_until: r1.play_until, weight: r1.weight, fit_mode: r1.fit_mode, log_play: r1.log_play, muted: r1.muted, repeat_every_sec: r1.repeat_every_sec, transparent_bg: r1.transparent_bg, enabled: r1.enabled },
    { play_from: '2027-05-01T08:00', play_until: '2027-05-03T20:00', weight: 3, fit_mode: 'cover', log_play: 0, muted: 1, repeat_every_sec: 60, transparent_bg: 1, enabled: 1 });
  assert.deepEqual(JSON.parse(r1.play_when), { type: 'tag', op: 'has', value: 'sale' });
  assert.deepEqual(blocksOf(r1.id), [{ active_days: '0,6', start_time: '09:00', end_time: '18:00', start_date: null, end_date: null }]);
  assert.equal(r2.enabled, 0, 'a switched-off item stays off');
  assert.ok(!im.body.stats.item_settings_dropped);
});

test('a hand-edited file\'s bad item settings are dropped and counted, never stored', async () => {
  const { ex } = await buildAndExport();
  const it = ex.playlist_items.sort((x, y) => x.sort_order - y.sort_order)[0];
  Object.assign(it, { play_from: 'next tuesday', weight: -4, fit_mode: 'zoom', play_when: { op: 'nonsense' }, repeat_every_sec: 3, schedules: [{ days: [9], start: '25:00', end: '01:00' }] });
  const b = await register();
  const im = await call(b.token, 'POST', '/api/status/import', ex, { 'X-Workspace-Id': b.wsId, 'X-Forwarded-For': '198.51.100.72' });
  assert.equal(im.status, 200, JSON.stringify(im.body));
  assert.equal(im.body.stats.item_settings_dropped, 6);
  const newPl = db.prepare("SELECT id FROM playlists WHERE workspace_id = ? AND name = 'Store loop'").get(b.wsId);
  const [r1] = itemsOf(newPl.id);
  assert.deepEqual({ play_from: r1.play_from, weight: r1.weight, fit_mode: r1.fit_mode, play_when: r1.play_when, repeat_every_sec: r1.repeat_every_sec },
    { play_from: null, weight: 1, fit_mode: null, play_when: null, repeat_every_sec: null });
  assert.equal(r1.play_until, '2027-05-03T20:00', 'the good values next to them are kept');
  assert.deepEqual(blocksOf(r1.id), []);
});
