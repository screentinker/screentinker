'use strict';

/*
 * GET /api/status/backup hands out a consistent SNAPSHOT (VACUUM INTO through scripts/db-tool.js),
 * not the raw database file. The database is in WAL mode, so the main file alone lacked every
 * commit still in the WAL: a playlist made a moment before the download was missing from it, while
 * integrity_check said ok. Boots the real server.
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

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-backup-snap-'));
const DB_DIR = path.join(DATA_DIR, 'db');
let proc, BASE, TOKEN;
const SECRET = 'backup-snapshot-' + crypto.randomBytes(8).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const fd = fs.openSync(DATA_DIR + '.log', 'w');
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, PORT: String(port), SELF_HOSTED: 'true', NODE_ENV: 'test', ST_SKIP_DEP_PREFLIGHT: '1',
      JWT_SECRET: SECRET },
    stdio: ['ignore', fd, fd],
  });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/api/status')).ok) break; } catch { /* */ } await sleep(250); }
  const reg = await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@x.test', password: 'Passw0rd123' }) }).then((r) => r.json());
  assert.equal(reg.user && reg.user.role, 'platform_admin', JSON.stringify(reg));
  TOKEN = reg.token;
});
after(() => { try { proc.kill('SIGKILL'); } catch { /* */ } fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

const leftovers = () => fs.readdirSync(DB_DIR).filter((n) => n.startsWith('.backup-download-'));

test('a row committed just before the download is in the backup', async () => {
  const name = 'just-made-' + crypto.randomBytes(4).toString('hex');
  const made = await fetch(BASE + '/api/playlists', { method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
  assert.ok(made.ok, `playlist created (${made.status})`);
  assert.ok(fs.statSync(path.join(DB_DIR, 'remote_display.db-wal')).size > 0, 'the change is still in the WAL');

  const res = await fetch(BASE + '/api/status/backup', { headers: { Authorization: 'Bearer ' + TOKEN } });
  assert.equal(res.status, 200);
  // gaps-9: the database only, and the response says what else a restore needs.
  assert.equal(res.headers.get('x-backup-contents'), 'database-only');
  assert.match(res.headers.get('x-backup-note') || '', /two-factor.*certs\/\.jwt_secret.*uploads/);
  const file = path.join(DATA_DIR, 'downloaded.db');
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.includes(Buffer.from(SECRET)), false, 'the key is never in the download');
  fs.writeFileSync(file, bytes);
  const bk = new Database(file, { readonly: true });
  try {
    assert.equal(bk.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.ok(bk.prepare('SELECT 1 FROM playlists WHERE name = ?').get(name), 'the new playlist is in the backup');
  } finally { bk.close(); }
  await sleep(200);
  assert.deepEqual(leftovers(), [], 'the temporary snapshot is deleted after the download');
});

test('a client that goes away mid-download leaves no snapshot behind', async () => {
  const ac = new AbortController();
  const p = fetch(BASE + '/api/status/backup', { headers: { Authorization: 'Bearer ' + TOKEN }, signal: ac.signal }).catch(() => null);
  await sleep(30);
  ac.abort();
  await p;
  for (let i = 0; i < 40 && leftovers().length; i++) await sleep(100);
  await sleep(1500);   // a snapshot still being made when the client left is removed when it finishes
  assert.deepEqual(leftovers(), []);
});
