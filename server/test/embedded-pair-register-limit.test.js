'use strict';

/*
 * POST /api/embedded/pair/register is anonymous and every call takes one of the 900,000 pairing
 * codes for 24h. Two bounds, against a real server:
 *   - a per-IP rate limit (30 a minute: a shelf of panels behind one NAT still pairs at once);
 *   - one address holds at most 100 unclaimed registrations; past that its OLDEST is dropped, so a
 *     busy site never sees an error but one address cannot fill the code space.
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
const DATA_DIR = path.join(os.tmpdir(), 'st-pairreg-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';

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
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* booting */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
});

after(() => { try { db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

const register = () => fetch(BASE + '/api/embedded/pair/register', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ screen_profile: 'seeed-reterminal-sticky' }),
});

test('one address cannot hold more than 100 unclaimed codes; the oldest goes, the new panel still pairs', async () => {
  const first = await register();
  assert.equal(first.status, 200);
  const firstId = (await first.json()).device_id;
  const ip = db.prepare('SELECT ip_address FROM devices WHERE id = ?').get(firstId).ip_address;
  assert.ok(ip, 'the registration records the address it came from');
  assert.equal(ip, '127.0.0.1', 'a dual-stack socket records plain IPv4, not ::ffff:127.0.0.1');
  // 120 older unclaimed registrations from the same address (seeded: the rate limit would take minutes).
  const ins = db.prepare(`INSERT INTO devices (id, pairing_code, device_token, claim_secret, status, client_type, ip_address, created_at)
                          VALUES (?, ?, ?, ?, 'provisioning', 'embedded', ?, ?)`);
  const old = [];
  for (let i = 0; i < 120; i++) {
    const id = crypto.randomUUID(); old.push(id);
    ins.run(id, String(100000 + i), crypto.randomBytes(16).toString('hex'), 'x', ip, 1000 + i);
  }
  const r = await register();
  assert.equal(r.status, 200, 'a new panel is never refused for the bound');
  const newId = (await r.json()).device_id;
  const held = db.prepare("SELECT id FROM devices WHERE status = 'provisioning' AND user_id IS NULL AND ip_address = ?").all(ip).map((x) => x.id);
  assert.equal(held.length, 100);
  assert.ok(held.includes(newId), 'the new registration is kept');
  assert.ok(!held.includes(old[0]), 'the oldest was dropped');
});

test('a per-IP rate limit on registration, high enough for a site pairing a batch at once', async () => {
  // The first test used 2 of the minute's 30.
  const statuses = [];
  for (let i = 0; i < 30; i++) statuses.push((await register()).status);
  assert.equal(statuses.filter((s) => s === 200).length, 28, JSON.stringify(statuses));
  assert.equal(statuses.filter((s) => s === 429).length, 2);
});
