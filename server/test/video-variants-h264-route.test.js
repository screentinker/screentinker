'use strict';

/*
 * #1174, through the real server: GET /api/content/:id/file serves a video's H.264 copy when asked
 * with the copy's revision (what a screen that cannot decode the original is sent as content_rev),
 * under exactly the original's gate, and the original for any other revision; /variant/h264 serves
 * it too. And the per-screen setting: a workspace editor saves it on PUT /api/devices/:id, a viewer
 * cannot, and a change lands in the activity log.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc, db, BASE;
const DATA_DIR = path.join(os.tmpdir(), 'st-vvhr-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';
const A = {}, B = {};
const CONTENT_DIR = path.join(DATA_DIR, 'uploads', 'content');

const call = async (method, p, tok, body) => {
  const res = await fetch(BASE + p, { method, headers: { ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const text = Buffer.from(await res.arrayBuffer()).toString('utf8');
  let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, text, json };
};

async function account(o, name) {
  const reg = await call('POST', '/api/auth/register', null, { email: name + crypto.randomBytes(4).toString('hex') + '@example.com', password: 'Passw0rd123', name });
  assert.ok(reg.json && reg.json.token, JSON.stringify(reg.json));
  Object.assign(o, { jwt: reg.json.token, userId: reg.json.user.id, wsId: reg.json.current_workspace_id });
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', RATE_LIMIT_BACKSTOP: '0', VIDEO_VARIANTS_ENABLED: 'false' },
    stdio: ['ignore', logFd, logFd] });
  let up = false;
  for (let i = 0; i < 120; i++) { try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ } await sleep(250); }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  await account(A, 'owner');
  await account(B, 'other');
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
});
after(() => {
  try { db.close(); } catch { /* */ }
  try { proc.kill('SIGKILL'); } catch { /* */ }
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

test('/file: the copy for the copy revision, the original otherwise, both behind the same gate', async () => {
  const id = crypto.randomUUID();
  const orig = `${id}.mp4`;
  const copy = `stv_${id}_h264_0a1b2c3d.mp4`;
  fs.mkdirSync(CONTENT_DIR, { recursive: true });
  fs.writeFileSync(path.join(CONTENT_DIR, orig), 'ORIGINAL-AV1');
  fs.writeFileSync(path.join(CONTENT_DIR, copy), 'COPY-H264');
  db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size, width, height, video_codec, video_codec_file, created_at, updated_at)
              VALUES (?, ?, ?, 'yt.mp4', ?, 'video/mp4', 12, 1920, 1080, 'av1', ?, 1000, 1000)`).run(id, A.userId, A.wsId, orig, orig);
  db.prepare(`INSERT INTO content_video_variants (content_id, kind, workspace_id, source_file, status, filepath, file_size, updated_at)
              VALUES (?, 'h264', ?, ?, 'ready', ?, 9, 2000)`).run(id, A.wsId, orig, copy);

  const f = (q, tok) => call('GET', `/api/content/${id}/file${q}`, tok);
  assert.equal((await f('?rev=2000', A.jwt)).text, 'COPY-H264');
  assert.equal((await f('?rev=1000', A.jwt)).text, 'ORIGINAL-AV1', 'the original revision');
  assert.equal((await f('', A.jwt)).text, 'ORIGINAL-AV1', 'no revision');
  assert.equal((await f('?rev=1999', A.jwt)).text, 'ORIGINAL-AV1', 'any other revision');
  assert.equal((await call('GET', `/api/content/${id}/variant/h264`, A.jwt)).text, 'COPY-H264');

  // The gate: unreferenced content of another workspace is a 404 for the copy exactly as for the original.
  const unknown = await call('GET', `/api/content/${crypto.randomUUID()}/file?rev=2000`, B.jwt);
  for (const [q, tok] of [['?rev=2000', B.jwt], ['?rev=2000', null], ['?rev=1000', null]]) {
    const r = await f(q, tok);
    assert.equal(r.status, 404, `${q} ${tok ? 'other account' : 'anonymous'}`);
    assert.equal(r.text, unknown.text);
  }
  assert.equal((await call('GET', `/api/content/${id}/variant/h264`, null)).status, 404);

  // Replaced bytes: the old copy is never served, even for its revision.
  db.prepare('UPDATE content SET filepath = ? WHERE id = ?').run(`${id}-new.mp4`, id);
  fs.writeFileSync(path.join(CONTENT_DIR, `${id}-new.mp4`), 'NEW-BYTES');
  assert.equal((await f('?rev=2000', A.jwt)).text, 'NEW-BYTES');
});

test('the per-screen setting: an editor saves it, the change is logged once, another account is refused', async () => {
  const dev = crypto.randomUUID();
  db.prepare("INSERT INTO devices (id, name, user_id, workspace_id, platform, client_type) VALUES (?, 'box', ?, ?, 'Android 9', 'apk')").run(dev, A.userId, A.wsId);
  const logs = () => db.prepare("SELECT details FROM activity_log WHERE device_id = ? AND action = 'device_h264_copies' ORDER BY id").all(dev).map((r) => r.details);

  const on = await call('PUT', `/api/devices/${dev}`, A.jwt, { h264_copies: 1 });
  assert.equal(on.status, 200, on.text);
  assert.equal(on.json.h264_copies, 1);
  assert.equal(db.prepare('SELECT h264_copies FROM devices WHERE id = ?').get(dev).h264_copies, 1);
  assert.equal(logs().length, 1);
  assert.match(logs()[0], / on$/);

  await call('PUT', `/api/devices/${dev}`, A.jwt, { h264_copies: 1, name: 'box' });
  assert.equal(logs().length, 1, 'saving it unchanged logs nothing');
  await call('PUT', `/api/devices/${dev}`, A.jwt, { name: 'box 2' });
  assert.equal(db.prepare('SELECT h264_copies FROM devices WHERE id = ?').get(dev).h264_copies, 1, 'a save without the field leaves it');

  const off = await call('PUT', `/api/devices/${dev}`, A.jwt, { h264_copies: 0 });
  assert.equal(off.json.h264_copies, 0);
  assert.equal(logs().length, 2);
  assert.match(logs()[1], / off$/);

  // Another account cannot reach the screen at all.
  const foreign = await call('PUT', `/api/devices/${dev}`, B.jwt, { h264_copies: 1 });
  assert.ok(foreign.status === 403 || foreign.status === 404, String(foreign.status));
  assert.equal(db.prepare('SELECT h264_copies FROM devices WHERE id = ?').get(dev).h264_copies, 0);
});
