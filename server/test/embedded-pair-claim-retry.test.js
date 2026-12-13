'use strict';

/*
 * QA pass 3 (players-3): GET /api/embedded/pair/status burnt the claim secret on the first answer
 * that carried the device token. A panel that lost that one answer (Wi-Fi) kept polling with its
 * genuine secret, each poll counted as a failed guess against the whole IP, and after 5 the site's
 * address was locked out of embedded pairing for 15 minutes: the panel never got its token, and the
 * other panels behind the same NAT could neither collect theirs nor register.
 *
 * Now: a retry with the same secret within a short window gets the same answer again (and is not a
 * failure); failures count against the claim being guessed, not the address; a wrong secret is still
 * locked out after 5 tries. Against a real server, as the firmware calls it.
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
let proc, db, BASE, TOKEN;
const DATA_DIR = path.join(os.tmpdir(), 'st-claimretry-' + crypto.randomBytes(4).toString('hex'));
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
  const reg = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `claim${Date.now()}@x.test`, password: 'Passw0rd123' }),
  }).then((r) => r.json());
  TOKEN = reg.token;
  assert.ok(TOKEN, 'signed up');
});

after(() => { try { db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } fs.rmSync(DATA_DIR, { recursive: true, force: true }); try { fs.rmSync(LOG, { force: true }); } catch { /* */ } });

const register = async () => {
  const r = await fetch(BASE + '/api/embedded/pair/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ screen_profile: 'seeed-reterminal-sticky' }),
  });
  return { status: r.status, body: await r.json() };
};
const status = async (id, secret) => {
  const r = await fetch(`${BASE}/api/embedded/pair/status?device_id=${encodeURIComponent(id)}`, { headers: secret ? { Authorization: 'Bearer ' + secret } : {} });
  return { status: r.status, body: await r.json() };
};
const pair = async (code, name) => {
  const r = await fetch(BASE + '/api/provision/pair', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN },
    body: JSON.stringify({ pairing_code: code, name }),
  });
  return r.status;
};

test('a panel that lost the answer carrying its token gets it again on retry; nothing locks', async () => {
  const a = (await register()).body;
  const b = (await register()).body;
  assert.equal(await pair(a.pairing_code, 'Panel A'), 200);

  const first = await status(a.device_id, a.claim_secret);
  assert.equal(first.status, 200);
  assert.equal(first.body.paired, true);
  assert.ok(first.body.device_token);
  // That answer is "lost": the firmware polls again, past the old 5-failure lockout.
  for (let i = 0; i < 7; i++) {
    const again = await status(a.device_id, a.claim_secret);
    assert.equal(again.status, 200, `retry ${i + 1}: ${JSON.stringify(again.body)}`);
    assert.equal(again.body.paired, true);
    assert.equal(again.body.device_token, first.body.device_token, 'the same token');
  }
  // The secret is no longer stored in the clear.
  const row = db.prepare('SELECT claim_secret FROM devices WHERE id = ?').get(a.device_id);
  assert.notEqual(row.claim_secret, a.claim_secret);
  assert.ok(!String(row.claim_secret).includes(a.claim_secret));

  // The other panel on the same address is untouched, and a new one still registers.
  const bPending = await status(b.device_id, b.claim_secret);
  assert.equal(bPending.status, 200);
  assert.equal(bPending.body.paired, false);
  assert.equal(await pair(b.pairing_code, 'Panel B'), 200);
  const bPaired = await status(b.device_id, b.claim_secret);
  assert.equal(bPaired.status, 200);
  assert.ok(bPaired.body.device_token);
  assert.equal((await register()).status, 200);
});

test('the replay window is short: after it the burnt secret is refused', async () => {
  const a = (await register()).body;
  assert.equal(await pair(a.pairing_code, 'Panel late'), 200);
  assert.equal((await status(a.device_id, a.claim_secret)).body.paired, true);
  // Age the burn past the window.
  const row = db.prepare('SELECT claim_secret FROM devices WHERE id = ?').get(a.device_id);
  const aged = String(row.claim_secret).replace(/^burnt:(\d+):/, (m, t) => `burnt:${Number(t) - 24 * 3600}:`);
  assert.notEqual(aged, row.claim_secret, 'the burn records when it happened');
  db.prepare('UPDATE devices SET claim_secret = ? WHERE id = ?').run(aged, a.device_id);
  const late = await status(a.device_id, a.claim_secret);
  assert.equal(late.status, 401);
  assert.ok(!late.body.device_token);
});

test('guessing a claim is still locked out after 5 tries, and only that claim is', async () => {
  const victim = (await register()).body;
  const other = (await register()).body;
  for (let i = 0; i < 5; i++) {
    const r = await status(victim.device_id, crypto.randomBytes(32).toString('hex'));
    assert.equal(r.status, 401, `guess ${i + 1}`);
  }
  const locked = await status(victim.device_id, crypto.randomBytes(32).toString('hex'));
  assert.equal(locked.status, 429, 'the guessed claim locks');
  assert.equal((await status(victim.device_id, victim.claim_secret)).status, 429, 'even the right secret waits out the lockout');
  // Another panel behind the same address is not blocked, and registration still works.
  const o = await status(other.device_id, other.claim_secret);
  assert.equal(o.status, 200, JSON.stringify(o.body));
  assert.equal(o.body.paired, false);
  assert.equal((await register()).status, 200);
});

test('probing unknown device ids is locked out per address without blocking known panels', async () => {
  const known = (await register()).body;
  for (let i = 0; i < 5; i++) {
    const r = await status(crypto.randomUUID(), crypto.randomBytes(32).toString('hex'));
    assert.equal(r.status, 404, `probe ${i + 1}`);
  }
  assert.equal((await status(crypto.randomUUID(), 'x')).status, 429, 'the address is locked for unknown ids');
  assert.equal((await status(known.device_id, known.claim_secret)).status, 200, 'a real panel still polls');
  assert.equal((await register()).status, 200, 'and a new one registers');
});
