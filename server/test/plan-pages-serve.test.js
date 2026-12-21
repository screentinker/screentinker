'use strict';

/*
 * Marketing pages with plan tokens ({{plan:...}}, lib/plan-copy.js) are filled by a handler in
 * server.js that looks pages up by URL path. Two holes found in review of #1130, tested against the
 * real server.js:
 *
 *   1. The lookup used the RAW path, while express.static decodes it. `/pric%69ng.html` missed the
 *      handler, fell through to static, and served the page with its tokens unfilled.
 *   2. DISABLE_HOMEPAGE sent `/` and `/pricing` to the app, but `/pricing.html` and `/landing.html`
 *      still served the marketing pages.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.unref();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function boot(extraEnv) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-plan-pages-'));
  const port = await freePort();
  const env = { ...process.env };
  delete env.DISABLE_HOMEPAGE;
  Object.assign(env, {
    DATA_DIR: path.join(tmp, 'data'), PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test',
    JWT_SECRET: 'plan-pages-' + crypto.randomBytes(8).toString('hex'), ...extraEnv,
  });
  fs.mkdirSync(env.DATA_DIR, { recursive: true });
  const logFd = fs.openSync(path.join(tmp, 'server.log'), 'w');
  const proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', logFd, logFd] });
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(base + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot; see ' + path.join(tmp, 'server.log'));
  return {
    base,
    dbPath: path.join(env.DATA_DIR, 'db', 'remote_display.db'),
    get: (p) => fetch(base + p, { redirect: 'manual' }),
    stop: () => { try { proc.kill('SIGKILL'); } catch { /* */ } if (!process.env.KEEP_TMP) fs.rmSync(tmp, { recursive: true, force: true }); },
  };
}

describe('plan pages, homepage on', () => {
  let srv;
  before(async () => { srv = await boot({}); }, { timeout: 60000 });
  after(() => srv && srv.stop());

  for (const p of ['/pricing.html', '/pric%69ng.html', '/%70ricing.html', '/landing.html', '/l%61nding.html']) {
    test(`${p} is served with its plan figures filled`, async () => {
      const r = await srv.get(p);
      assert.equal(r.status, 200);
      const html = await r.text();
      assert.ok(!html.includes('{{plan:') && !html.includes('{{cards:') && !html.includes('{{rival:'), 'no raw token reaches the visitor');
      // /pricing shows prices; the homepage shows the Pro trial's screen count from the same rows.
      assert.match(html, /\$\d|up to \d+ screens/, 'a real plan figure is on the page');
    });
  }

  test('a path that does not decode is not a 500', async () => {
    const r = await srv.get('/pricing%E0%A4%A.html');
    assert.ok(r.status < 500, `got ${r.status}`);
  });
});

describe('plan pages, DISABLE_HOMEPAGE=true', () => {
  let srv;
  before(async () => { srv = await boot({ DISABLE_HOMEPAGE: 'true' }); }, { timeout: 60000 });
  after(() => srv && srv.stop());

  for (const p of ['/', '/pricing', '/pricing.html', '/pric%69ng.html', '/landing.html']) {
    test(`${p} goes to the app`, async () => {
      const r = await srv.get(p);
      assert.equal(r.status, 302);
      assert.equal(r.headers.get('location'), '/app');
    });
  }

  test('pages that are not the homepage still serve', async () => {
    const r = await srv.get('/guides/digital-signage-getting-started.html');
    assert.equal(r.status, 200);
  });
});

/*
 * hands-1: a fresh self-hosted server's homepage was the hosted marketing page (14-day trial,
 * "Start Free Today"), and the owner had to know to type /app to set it up.
 */
describe('homepage, SELF_HOSTED=true', () => {
  let srv;
  before(async () => { srv = await boot({ SELF_HOSTED: 'true' }); }, { timeout: 60000 });
  after(() => srv && srv.stop());

  test('with no account yet, the homepage and pricing go to setup and are not cached', async () => {
    for (const p of ['/', '/pricing', '/landing.html', '/pricing.html']) {
      const r = await srv.get(p);
      assert.equal(r.status, 302, p);
      assert.equal(r.headers.get('location'), '/app#/login', p);
      assert.match(r.headers.get('cache-control') || '', /no-store/, p);
    }
    const cfg = await (await srv.get('/api/auth/config')).json();
    assert.equal(cfg.needsSetup, true, 'the login page draws the setup form');
  });

  // The marketing pages are the hosted cloud's (14-day Pro trial, prices), which a self-hosted
  // server does not offer: after setup they go to the app, never back to the hosted offers.
  test('once the first account exists, the homepage and pricing go to the app, not the hosted offers', async () => {
    const Database = require('better-sqlite3');
    const db = new Database(srv.dbPath);
    try {
      db.prepare("INSERT INTO users (id, email, name) VALUES ('u-hands1', 'owner@example.test', 'Owner')").run();
    } finally { db.close(); }
    for (const p of ['/', '/pricing', '/landing.html', '/pricing.html', '/l%61nding.html']) {
      const r = await srv.get(p);
      assert.equal(r.status, 302, p);
      assert.equal(r.headers.get('location'), '/app', p);
      assert.match(r.headers.get('cache-control') || '', /no-store/, p);
    }
    const guide = await srv.get('/guides/digital-signage-getting-started.html');
    assert.equal(guide.status, 200, 'other pages still serve');
  });
});

describe('homepage, hosted, no account yet', () => {
  let srv;
  before(async () => { srv = await boot({ SELF_HOSTED: 'false' }); }, { timeout: 60000 });
  after(() => srv && srv.stop());

  test('the hosted homepage is unchanged before any signup', async () => {
    const r = await srv.get('/');
    assert.equal(r.status, 200);
  });
});
