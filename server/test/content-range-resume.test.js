'use strict';

// A player on a bad link cannot download a large asset in one unbroken call. It has to be able to
// come back and ask for "the rest", which means GET /api/content/:id/file must honour Range — and
// must reject a resume against an asset that changed underneath it, or the player would splice two
// different files together and cache the result as whole.
//
// Both behaviours come from res.sendFile / the `send` module rather than from code in this repo,
// which is exactly why they are worth pinning: they are load-bearing for offline resilience and a
// future middleware (compression, a custom Content-Length, a stream wrapper) would silently take
// them away. Nothing in the route would look wrong afterwards — downloads would simply start over
// from zero forever on the sites that need resume most.

// ⚠️ Against the real server.js: GET /api/content/:id/file is answered by the public handler there
// (contentServable gate), which runs before the authenticated content router. routes/content.js used
// to carry a second /:id/file handler that never ran; this test exercised it, not the live one.

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { freePort } = require('./helpers/free-port');

const TMP = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'st-range-'));
const DATA_DIR = path.join(TMP, 'data');
const ID = 'range-fixture';
const BODY = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));  // 1000 known bytes
let proc, base, sqlite, auth;

/** Raw request so we can see the status line and headers, not just a parsed body. */
function get(id, headers) {
  return new Promise((resolve, reject) => {
    http.get(`${base}/api/content/${id}/file`, { headers: { Authorization: auth, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}
const req = (headers) => get(ID, headers);

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const logFd = fs.openSync(path.join(TMP, 'server.log'), 'w');
  const env = { ...process.env };
  delete env.DISABLE_REGISTRATION;
  Object.assign(env, { DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test', JWT_SECRET: 'range-' + crypto.randomBytes(8).toString('hex') });
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', logFd, logFd] });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(base + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(path.join(TMP, 'server.log'), 'utf8').slice(-2000));
  const reg = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'range@t.local', password: 'Passw0rd123!', createOrg: true }) });
  const r = await reg.json();
  assert.equal(reg.status, 201, JSON.stringify(r));
  auth = 'Bearer ' + r.token;

  const contentDir = path.join(DATA_DIR, 'uploads', 'content');
  fs.mkdirSync(contentDir, { recursive: true });
  fs.writeFileSync(path.join(contentDir, 'range-fixture.bin'), BODY);
  const Database = require('better-sqlite3');
  sqlite = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  sqlite.pragma('busy_timeout = 5000');
  // In the caller's own workspace: readable by a member (requesterCanAccessContent in server.js).
  sqlite.prepare('INSERT INTO content (id, user_id, workspace_id, filename, mime_type, file_size, filepath) VALUES (?,?,?,?,?,?,?)')
    .run(ID, r.user.id, r.current_workspace_id, 'range-fixture.bin', 'application/octet-stream', BODY.length, 'range-fixture.bin');
  sqlite.prepare('INSERT INTO content (id, user_id, workspace_id, filename, mime_type, file_size, remote_url) VALUES (?,?,?,?,?,?,?)')
    .run('range-remote', r.user.id, r.current_workspace_id, 'feed', 'text/html', 0, 'https://example.com/');
});

after(() => {
  try { if (proc) proc.kill('SIGKILL'); } catch { /* */ }
  try { if (sqlite) sqlite.close(); } catch { /* */ }
  if (!process.env.KEEP_TMP) { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ } }
});

test('the route advertises range support', async () => {
  const r = await req({});
  assert.equal(r.status, 200);
  assert.equal(r.headers['accept-ranges'], 'bytes');
  assert.equal(r.body.length, BODY.length);
});

test('a resume request returns 206 with exactly the remaining bytes', async () => {
  // This is the player's second attempt: 400 bytes already on disk in the .part, ask for the rest.
  const r = await req({ Range: 'bytes=400-' });
  assert.equal(r.status, 206, 'a resume must not be answered with the whole file');
  assert.equal(r.headers['content-range'], `bytes 400-999/${BODY.length}`);
  assert.deepEqual(r.body, BODY.subarray(400), 'the tail must line up byte-for-byte with the head already cached');
});

test('the declared total in Content-Range is what the player validates completeness against', async () => {
  // The player has no other trustworthy source for the full size: Content-Length on a 206 is the
  // length of the CHUNK. Parsing the total out of Content-Range is what stops a resumed download
  // being promoted while still short.
  const r = await req({ Range: 'bytes=999-' });
  assert.equal(r.status, 206);
  assert.match(r.headers['content-range'], /\/1000$/);
  assert.equal(r.body.length, 1);
});

test('a request starting past the end is refused, not answered with an empty body', async () => {
  // The player treats this as "my .part is stale or longer than the asset" and starts over. If the
  // server answered 200/206-with-nothing instead, the bad .part would survive every retry.
  const r = await req({ Range: 'bytes=5000-' });
  assert.equal(r.status, 416);
});

test('If-Range with a stale validator falls back to the WHOLE file instead of a splice', async () => {
  // The one that actually protects the cache. If the asset changed since the .part was started,
  // appending the tail of the new file to the head of the old one produces a corrupt asset whose
  // byte count is nonetheless exactly right — it would pass the completeness check and be played.
  // If-Range makes the server answer 200, and the player restarts from zero.
  const r = await req({ Range: 'bytes=400-', 'If-Range': '"not-the-current-etag"' });
  assert.equal(r.status, 200, 'a changed entity must yield the full body, not a 206 tail');
  assert.equal(r.body.length, BODY.length);
});

test('If-Range with the CURRENT validator still resumes', async () => {
  const head = await req({});
  const etag = head.headers.etag;
  assert.ok(etag, 'no ETag means the player has no validator to send and every resume restarts');
  const r = await req({ Range: 'bytes=400-', 'If-Range': etag });
  assert.equal(r.status, 206);
  assert.deepEqual(r.body, BODY.subarray(400));
});

test('remote-url content still 404s rather than serving a range of nothing', async () => {
  const r = await get('range-remote', { Range: 'bytes=0-' });
  assert.equal(r.status, 404);
});

test('routes/content.js has no /:id/file or /:id/thumbnail handler (server.js answers them first)', () => {
  const src = fs.readFileSync(require.resolve('../routes/content'), 'utf8');
  assert.doesNotMatch(src, /router\.get\('\/:id\/(file|thumbnail)'/);
});
