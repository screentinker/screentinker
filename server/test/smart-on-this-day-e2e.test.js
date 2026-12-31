'use strict';

/*
 * #1004 "On this day" through the real server: an uploaded JPEG's EXIF capture date lands in
 * content.taken_at, a date rule publishes this day's memories as ordinary snapshot items, and the
 * editor preview's playlist_id is scoped to the caller's workspace (another tenant's id is a 404,
 * the same as an id that does not exist).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc, BASE, DATA_DIR;
let A, B;

const J = (t, b, m = 'POST') => ({
  method: m,
  headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
  ...(b === undefined ? {} : { body: JSON.stringify(b) }),
});
const api = async (p, ...a) => { const r = await fetch(BASE + p, ...a); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const dbHandle = () => new (require('better-sqlite3'))(path.join(DATA_DIR, 'db', 'remote_display.db'));
const one = (sql, ...args) => { const raw = dbHandle(); try { return raw.prepare(sql).get(...args); } finally { raw.close(); } };

function addContent(t, filename, { mime = 'image/jpeg', taken = '', created = null } = {}) {
  const raw = dbHandle();
  const id = crypto.randomUUID();
  raw.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, taken_at, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, strftime('%s','now')))`)
    .run(id, t.userId, t.workspaceId, filename, `uploads/${filename}`, mime, taken, created);
  raw.close();
  return id;
}

async function register(tag) {
  const reg = await (await fetch(BASE + '/api/auth/register', J(null, {
    email: `${tag}${Date.now()}${crypto.randomBytes(2).toString('hex')}@example.com`, password: 'Passw0rd123', name: tag,
  }))).json();
  return { jwt: reg.token, workspaceId: reg.current_workspace_id, userId: reg.user && reg.user.id };
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'otd-'));
  const logFd = fs.openSync(path.join(DATA_DIR, 'server.log'), 'a');
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(path.join(DATA_DIR, 'server.log'), 'utf8').slice(-2000));
  A = await register('otda');
  B = await register('otdb');
  for (const t of [A, B]) if (!t.userId) t.userId = one('SELECT user_id FROM workspace_members WHERE workspace_id = ?', t.workspaceId)?.user_id || null;
});
after(() => { try { proc.kill('SIGKILL'); } catch { /* */ } });

// Today's date in UTC, the zone these rules name explicitly, as the server will see it. A run that
// could straddle UTC midnight skips the one date-dependent test rather than blocking the file
// until midnight has passed (the date arithmetic itself is unit-tested with a fixed clock).
const NEAR_MIDNIGHT = 86400000 - (Date.now() % 86400000) < 3 * 60 * 1000 && 'within 3 minutes of UTC midnight';
const now = new Date();
const mmdd = `${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
const otherDay = mmdd === '06-15' ? '06-16' : '06-15';
const RULES = { match: 'all', rules: [{ field: 'date', op: 'on_this_day' }], sort: 'name', timezone: 'UTC' };

test('an uploaded JPEG keeps its EXIF capture date; a PNG is marked as having none', async () => {
  const sharp = require('sharp');
  const jpg = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#336699' } })
    .jpeg().withExif({ IFD2: { DateTimeOriginal: '2019:07:04 21:30:00' } }).toBuffer();
  const png = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#996633' } }).png().toBuffer();
  for (const [bytes, name, type] of [[jpg, 'holiday.jpg', 'image/jpeg'], [png, 'screenshot.png', 'image/png']]) {
    const fd = new FormData();
    fd.append('files', new Blob([bytes], { type }), name);
    const r = await fetch(BASE + '/api/content', { method: 'POST', body: fd, headers: { Authorization: `Bearer ${A.jwt}` } });
    assert.ok(r.status < 300, `upload ${name}: ${r.status} ${await r.text()}`);
  }
  assert.equal(one('SELECT taken_at FROM content WHERE workspace_id = ? AND filename = ?', A.workspaceId, 'holiday.jpg').taken_at, '2019-07-04 21:30:00');
  assert.equal(one('SELECT taken_at FROM content WHERE workspace_id = ? AND filename = ?', A.workspaceId, 'screenshot.png').taken_at, '');
});

test('a date rule publishes this day\'s memories from earlier years, and never another tenant\'s', { skip: NEAR_MIDNIGHT }, async () => {
  addContent(A, 'a-taken-2018.jpg', { taken: `2018-${mmdd} 10:00:00` });
  addContent(A, 'a-uploaded-2020.png', { mime: 'image/png', created: Math.floor(Date.parse(`2020-${mmdd}T12:00:00Z`) / 1000) });
  addContent(A, 'a-other-day.jpg', { taken: `2018-${otherDay} 10:00:00` });
  addContent(A, 'a-this-year.jpg', { taken: `${now.getUTCFullYear()}-${mmdd} 00:00:00` });
  addContent(B, 'b-taken-2018.jpg', { taken: `2018-${mmdd} 10:00:00` });
  const pl = (await api('/api/playlists', J(A.jwt, { name: 'Memories', smart_rules: RULES }))).body;
  assert.ok(pl.id, JSON.stringify(pl));
  assert.equal((await api(`/api/playlists/${pl.id}/publish`, J(A.jwt, {}))).status, 200);
  const snap = JSON.parse(one('SELECT published_snapshot FROM playlists WHERE id = ?', pl.id).published_snapshot);
  assert.deepEqual(snap.map((i) => i.filename).sort(), ['a-taken-2018.jpg', 'a-uploaded-2020.png']);

  // The page of a screen that plays it: there are no item rows, and it said "No content assigned".
  const raw = dbHandle(); const dev = crypto.randomUUID();
  raw.prepare("INSERT INTO devices (id, name, workspace_id, user_id, playlist_id, status) VALUES (?, 'Lobby', ?, ?, ?, 'offline')").run(dev, A.workspaceId, A.userId, pl.id); raw.close();
  const page = await api(`/api/devices/${dev}`, J(A.jwt, undefined, 'GET'));
  assert.deepEqual(page.body.smart_playlist, { name: 'Memories', items: 2 }, JSON.stringify(page.body).slice(0, 300));

  const got = (await api(`/api/playlists/${pl.id}`, J(A.jwt, undefined, 'GET'))).body;
  assert.equal(got.smart.on_this_day.zone, 'UTC');
  assert.equal(got.smart.on_this_day.zone_source, 'rule');
  const mem = Object.fromEntries(got.smart.items.map((i) => [i.filename, i.memory]));
  assert.deepEqual(mem['a-taken-2018.jpg'], { year: 2018, source: 'taken' });
  assert.deepEqual(mem['a-uploaded-2020.png'], { year: 2020, source: 'uploaded' });
});

test('preview: playlist_id from another workspace is a 404 exactly like an unknown id', async () => {
  const mine = (await api('/api/playlists', J(A.jwt, { name: 'Mine', smart_rules: { ...RULES, timezone: '' } }))).body;
  const theirs = (await api('/api/playlists', J(B.jwt, { name: 'Theirs', smart_rules: RULES }))).body;
  const ok = await api('/api/playlists/smart-preview', J(A.jwt, { smart_rules: { ...RULES, timezone: '' }, playlist_id: mine.id }));
  assert.equal(ok.status, 200);
  assert.ok(['server', 'screens'].includes(ok.body.on_this_day.zone_source));
  const cross = await api('/api/playlists/smart-preview', J(A.jwt, { smart_rules: RULES, playlist_id: theirs.id }));
  const unknown = await api('/api/playlists/smart-preview', J(A.jwt, { smart_rules: RULES, playlist_id: crypto.randomUUID() }));
  assert.equal(cross.status, 404);
  assert.equal(unknown.status, 404);
  assert.deepEqual(cross.body, unknown.body);
  assert.ok(!(await api('/api/playlists/smart-preview', J(A.jwt, { smart_rules: RULES }))).body.items.some((i) => i.filename.startsWith('b-')));
});

test('a bad time zone or an incomplete fallback is refused', async () => {
  for (const bad of [{ ...RULES, timezone: 'Mars/Base' }, { ...RULES, fallback: 'others' }, { ...RULES, fallback: 'folder' }]) {
    assert.equal((await api('/api/playlists', J(A.jwt, { name: 'bad', smart_rules: bad }))).status, 400, JSON.stringify(bad));
  }
});
