'use strict';

/*
 * Third cross-tenant 404 sweep (follow-up to #1034, #1040), the routes server.js registers itself:
 *
 *   - the PUBLIC content routes (/api/content/:id/file, /thumbnail, /variant/:kind, /bundle,
 *     /sssp3-fit/:id, /image-as-video). Players and <img> tags fetch these without a session, so
 *     they sit before the authenticated routers with their own gate. A row the gate refuses used to
 *     answer 403 "Content not assigned to any playlist or widget" and an unknown id 404, so anyone,
 *     without logging in, could tell which content ids exist in any tenant (and /file and /bundle
 *     described the row, "remote URL", "not a bundle", before the gate). Now both are the same 404.
 *     Who may fetch is unchanged: a referenced item still plays anonymously, and the owner still
 *     reads their unreferenced upload.
 *   - the dashboard screenshot route (its own session check)
 *   - the agency token surface (a content id of another workspace)
 *
 * Real server, real routes.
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
const DATA_DIR = path.join(os.tmpdir(), 'st-xt404p-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';
const A = {}, B = {};
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const UNKNOWN = crypto.randomUUID();

const call = async (method, p, tok, body) => {
  const res = await fetch(BASE + p, { method, headers: { ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const text = Buffer.from(await res.arrayBuffer()).toString('utf8');
  let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, text, json, type: res.headers.get('content-type') };
};

async function account(o, name) {
  const reg = await call('POST', '/api/auth/register', null, { email: name + crypto.randomBytes(4).toString('hex') + '@example.com', password: 'Passw0rd123', name });
  assert.ok(reg.json && reg.json.token, JSON.stringify(reg.json));
  Object.assign(o, { jwt: reg.json.token, userId: reg.json.user.id, wsId: reg.json.current_workspace_id });
}

// A content row of `o`'s workspace. kind: 'file' (an unreferenced image with a thumbnail), 'remote'
// (no file of its own), 'bundle' (an HTML bundle).
function content(o, kind = 'file') {
  const id = crypto.randomUUID();
  const dir = path.join(DATA_DIR, 'uploads', 'content');
  fs.mkdirSync(dir, { recursive: true });
  const name = id + (kind === 'bundle' ? '.zip' : '.png');
  if (kind !== 'remote') fs.writeFileSync(path.join(dir, name), PNG);
  fs.writeFileSync(path.join(dir, id + '_thumb.png'), PNG);
  db.prepare(`INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size, duration_sec, thumbnail_path, remote_url)
              VALUES (?, ?, ?, 'pic', ?, ?, ?, 10, ?, ?)`)
    .run(id, o.userId, o.wsId, kind === 'remote' ? '' : name, kind === 'bundle' ? 'application/vnd.screentinker.bundle+zip' : 'image/png',
      PNG.length, id + '_thumb.png', kind === 'remote' ? 'https://example.com/x.png' : null);
  return id;
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', RATE_LIMIT_BACKSTOP: '0' },
    stdio: ['ignore', logFd, logFd] });
  let up = false;
  for (let i = 0; i < 120; i++) { try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ } await sleep(250); }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  await account(A, 'victim');
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  await account(B, 'other');
});
after(() => {
  try { db.close(); } catch { /* */ }
  try { proc.kill('SIGKILL'); } catch { /* */ }
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); } catch { /* */ }
});

const ROUTES = [
  ['file', (id) => `/api/content/${id}/file`, 'file'],
  ['file of a remote item', (id) => `/api/content/${id}/file`, 'remote'],
  ['thumbnail', (id) => `/api/content/${id}/thumbnail`, 'file'],
  ['TV copy', (id) => `/api/content/${id}/variant/fit`, 'file'],
  ['bundle', (id) => `/api/content/${id}/bundle`, 'bundle'],
  ['bundle route for an image', (id) => `/api/content/${id}/bundle`, 'file'],
  ['SSSP3 rendition', (id) => `/api/content/${id}/sssp3-fit/abc`, 'file'],
  ['image as video', (id) => `/api/content/${id}/image-as-video?rev=1`, 'file'],
];

test('an unreferenced item of another workspace answers exactly like an unknown id, with or without a session', async () => {
  const ids = { file: content(A, 'file'), remote: content(A, 'remote'), bundle: content(A, 'bundle') };
  for (const [name, p, kind] of ROUTES) {
    for (const [who, tok] of [['anonymous', null], ['another account', B.jwt]]) {
      const unknown = await call('GET', p(UNKNOWN), tok);
      const foreign = await call('GET', p(ids[kind]), tok);
      assert.equal(unknown.status, 404, `${name}, ${who}: unknown id ${unknown.text}`);
      assert.equal(foreign.status, unknown.status, `${name}, ${who}: status leaks existence (${foreign.text})`);
      assert.equal(foreign.text, unknown.text, `${name}, ${who}: body leaks existence`);
      assert.equal(foreign.type, unknown.type, `${name}, ${who}: content type differs`);
    }
  }
});

test('who may fetch is unchanged: the owner reads an unreferenced upload, and a player any referenced one', async () => {
  const id = content(A, 'file');
  const own = await call('GET', `/api/content/${id}/file`, A.jwt);
  assert.equal(own.status, 200, own.text);
  assert.equal((await call('GET', `/api/content/${id}/thumbnail`, A.jwt)).status, 200);
  // The owner still learns what is wrong with their own row (described after the gate).
  const remote = content(A, 'remote');
  const r = await call('GET', `/api/content/${remote}/file`, A.jwt);
  assert.equal(r.status, 404);
  assert.deepEqual(r.json, { error: 'No file (remote URL content)' });
  const notBundle = await call('GET', `/api/content/${id}/bundle`, A.jwt);
  assert.deepEqual(notBundle.json, { error: 'Not an HTML bundle' });
  // Put it in a playlist: now any player (no credentials) gets it.
  const pl = crypto.randomUUID();
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(pl, A.userId, A.wsId, 'Lobby');
  db.prepare('INSERT INTO playlist_items (playlist_id, content_id, sort_order, duration_sec) VALUES (?, ?, 0, 10)').run(pl, id);
  for (const tok of [null, B.jwt]) {
    const f = await call('GET', `/api/content/${id}/file`, tok);
    assert.equal(f.status, 200, f.text);
    assert.equal((await call('GET', `/api/content/${id}/thumbnail`, tok)).status, 200);
  }
});

test('the screenshot route answers another tenant\'s screen like an unknown one', async () => {
  const dev = crypto.randomUUID();
  db.prepare('INSERT INTO devices (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(dev, A.userId, A.wsId, 'Lobby screen');
  const unknown = await call('GET', `/api/devices/${UNKNOWN}/screenshot`, B.jwt);
  const foreign = await call('GET', `/api/devices/${dev}/screenshot`, B.jwt);
  assert.equal(unknown.status, 404, unknown.text);
  assert.equal(foreign.status, 404, foreign.text);
  assert.equal(foreign.text, unknown.text);
  assert.equal(foreign.type, unknown.type);
  // The owner still gets past the gate (no screenshot yet is a different 404).
  const own = await call('GET', `/api/devices/${dev}/screenshot`, A.jwt);
  assert.deepEqual(own.json, { error: 'No screenshot available' });
});

test('an agency token naming another workspace\'s content gets the unknown-id answer', async () => {
  const pl = await call('POST', '/api/playlists', B.jwt, { name: 'Agency target' });
  assert.ok(pl.status === 200 || pl.status === 201, pl.text);
  const tok = await call('POST', '/api/tokens', B.jwt, { name: 'Agency', scope: 'agency', target_playlist_ids: [pl.json.id] });
  assert.ok(tok.status === 200 || tok.status === 201, tok.text);
  const foreignId = content(A, 'file');
  const before = db.prepare('SELECT COUNT(*) n FROM playlist_items WHERE playlist_id = ?').get(pl.json.id).n;
  const unknown = await call('POST', `/api/agency/playlists/${pl.json.id}/items`, tok.json.token, { content_id: UNKNOWN });
  const foreign = await call('POST', `/api/agency/playlists/${pl.json.id}/items`, tok.json.token, { content_id: foreignId });
  assert.equal(unknown.status, 404, unknown.text);
  assert.equal(foreign.status, 404, foreign.text);
  assert.equal(foreign.text, unknown.text);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM playlist_items WHERE playlist_id = ?').get(pl.json.id).n, before);
});
