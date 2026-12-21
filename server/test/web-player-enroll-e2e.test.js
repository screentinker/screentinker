'use strict';
/*
 * #1194: the web player enrolls itself from /player#enroll=<key> in a real browser.
 *
 *  - a good key: the page exchanges it at POST /api/enroll, stores the identity exactly as pairing
 *    does, takes the key out of the address, restarts, and the screen comes online in the key's
 *    workspace without a pairing code ever being entered;
 *  - a refused key: the page falls back to the ordinary pairing screen and says why under the code;
 *  - a screen that is already paired ignores a key (and still removes it from the address).
 *
 * SKIPS cleanly when no Chrome/Chromium or puppeteer-core is available.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

function findChromium() {
  const candidates = [process.env.CHROMIUM_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
  for (const c of candidates) { try { if (fs.statSync(c).isFile()) return c; } catch { /* next */ } }
  return null;
}
function findPuppeteer() {
  try { return require(path.join(__dirname, '..', 'node_modules', 'puppeteer-core')); } catch { return null; }
}
const CHROME = process.env.SBX_NO_BROWSER ? null : findChromium();
const puppeteer = findPuppeteer();
const SKIP = !CHROME || !puppeteer ? (!puppeteer ? 'puppeteer-core not installed' : 'no chromium binary found') : false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc, BASE, DATA_DIR, LOG, browser, db, owner;

async function waitFor(fn, ms = 20000, step = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

before(async () => {
  if (SKIP) return;
  DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-enroll-e2e-'));
  LOG = path.join(DATA_DIR, 'server.log');
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'a');
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 160 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await sleep(250);
  }
  if (!up) throw new Error('server did not boot: ' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  const email = 'e2e' + crypto.randomBytes(4).toString('hex') + '@x.local';
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Passw0rd123' }) })).json();
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  owner = { jwt: reg.token, ws: db.prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?').get(user.id).workspace_id };
  browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });
});

after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  try { db && db.close(); } catch { /* */ }
  if (proc) await new Promise((r) => { proc.once('exit', r); proc.kill('SIGKILL'); });
  if (DATA_DIR) fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

async function createKey(body) {
  const r = await fetch(BASE + '/api/enrollment-keys', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + owner.jwt, 'Content-Type': 'application/json', 'X-Workspace-Id': owner.ws },
    body: JSON.stringify({ name: 'e2e', ...body }),
  });
  const j = await r.json();
  assert.equal(r.status, 201, JSON.stringify(j));
  return j;
}

/*
 * The player takes the key out of its address and may reload while doing it. A page.evaluate that lands
 * during that navigation throws "Execution context was destroyed"; that is the page moving, not a
 * failure, so reads retry (bounded) instead of failing the test. Assertions are unchanged.
 */
const NAV_RACE = /Execution context was destroyed|Cannot find context|frame was detached|Target closed/;
async function evalSettled(page, fn, arg, tries = 40) {
  for (let i = 0; ; i++) {
    try { return await page.evaluate(fn, arg); } catch (e) {
      if (!NAV_RACE.test(String(e && e.message)) || i >= tries) throw e;
      await sleep(250);
    }
  }
}
const stored = (page) => evalSettled(page, () => { try { return JSON.parse(localStorage.getItem('rd_web_player') || '{}'); } catch (_) { return {}; } });

test('a web player opened at /player#enroll=<key> adds itself, forgets the key and comes online', { skip: SKIP }, async () => {
  const k = await createKey({ max_uses: 1, name_prefix: 'Kiosk' });
  const page = await (await browser.createBrowserContext()).newPage();
  await page.goto(BASE + '/player#enroll=' + k.key, { waitUntil: 'domcontentloaded' });
  const cfg = await waitFor(async () => { const c = await stored(page); return c.deviceId && c.paired ? c : null; });
  assert.ok(cfg, 'the page stored an identity');
  assert.ok(cfg.deviceToken, 'and its token');
  const dev = db.prepare('SELECT workspace_id, name FROM devices WHERE id = ?').get(cfg.deviceId);
  assert.equal(dev.workspace_id, owner.ws);
  assert.equal(dev.name, 'Kiosk 1');
  // The key is gone from the address, from storage and from the session.
  await waitFor(async () => !(await page.url()).includes('enroll'), 5000);
  assert.ok(!page.url().includes(k.key), 'the key is not left in the address: ' + page.url());
  const leftovers = await evalSettled(page, (key) => JSON.stringify(localStorage) + JSON.stringify(sessionStorage), k.key);
  assert.ok(!leftovers.includes(k.key), 'the key is not kept in storage');
  // After the restart it registers with the stored pair and goes online, no pairing code entered.
  const online = await waitFor(() => {
    const r = db.prepare('SELECT status, last_heartbeat FROM devices WHERE id = ?').get(cfg.deviceId);
    return r && r.status === 'online' ? r : null;
  }, 30000);
  assert.ok(online, 'the enrolled screen came online');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM devices WHERE workspace_id = ?').get(owner.ws).n, 1, 'one screen, no stray provisioning row in the workspace');
  await page.close();
});

test('a refused key falls back to the pairing screen and says why', { skip: SKIP }, async () => {
  const bad = 'ste_' + crypto.randomBytes(32).toString('base64url');
  const page = await (await browser.createBrowserContext()).newPage();
  await page.goto(BASE + '/player#enroll=' + bad, { waitUntil: 'domcontentloaded' });
  const note = await waitFor(() => evalSettled(page, () => {
    const el = document.getElementById('enrolKeyNotice');
    return el && getComputedStyle(el).display !== 'none' ? el.textContent : null;
  }), 20000);
  assert.match(note || '', /enrollment key/);
  assert.ok(!page.url().includes(bad));
  const cfg = await stored(page);
  assert.ok(!cfg.paired, 'not paired');
  await page.close();
});

test('an already paired screen ignores a key, and the key still leaves the address', { skip: SKIP }, async () => {
  const k = await createKey({ max_uses: 5 });
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const r = await fetch(BASE + '/api/enroll', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9' }, body: JSON.stringify({ enrollment_key: k.key }) });
  const first = await r.json();
  assert.equal(r.status, 201);
  await page.evaluateOnNewDocument((c) => { if (!localStorage.getItem('rd_web_player')) localStorage.setItem('rd_web_player', JSON.stringify(c)); },
    { serverUrl: BASE, deviceId: first.device_id, deviceToken: first.device_token, paired: true });
  await page.goto(BASE + '/player#enroll=' + k.key, { waitUntil: 'domcontentloaded' });
  await sleep(3000);
  const cfg = await stored(page);
  assert.equal(cfg.deviceId, first.device_id, 'kept its identity');
  assert.ok(!page.url().includes(k.key));
  assert.equal(db.prepare('SELECT use_count FROM enrollment_keys WHERE id = ?').get(k.id).use_count, 1, 'no second use spent');
  await page.close();
});
