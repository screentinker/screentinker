'use strict';

/*
 * #945 plugin dashboard pages against a REAL boot of server.js, twice:
 *   - plugins OFF (the default): /me carries no plugin_pages flag, /api/plugin-pages and
 *     /plugins/_sdk.js are not there (P1).
 *   - plugins ON with the bundled hello-page sample enabled: /me flags it, the page is listed for a
 *     signed-in member, its entry and the helper are served from /plugins/.
 *
 * The test opens the server's database through db/sqlite-driver.js, so it also runs on Node 24 with
 * ST_SQLITE_DRIVER=node.
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Database } = require('../db/sqlite-driver');
const { freePort } = require('./helpers/free-port');

const ROOT = path.join(__dirname, '..');
const procs = [];
const dirs = [];
after(() => {
  for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* */ } }
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
});

async function bootServer(dataDir, extraEnv) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(path.join(dataDir, 'boot.log'), 'a');
  const env = { ...process.env, DATA_DIR: dataDir, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', JWT_SECRET: 'e2e-plugin-pages', ...extraEnv };
  if (!extraEnv.PLUGINS_ENABLED) delete env.PLUGINS_ENABLED;
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd] });
  procs.push(proc);
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(base + '/api/status')).ok) return { proc, base }; } catch { /* */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not boot: ' + fs.readFileSync(path.join(dataDir, 'boot.log'), 'utf8').slice(-2000));
}
async function stop(proc) {
  await new Promise((r) => { proc.once('exit', r); proc.kill('SIGTERM'); setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* */ } }, 5000); });
}
async function register(base) {
  const email = 'pp' + crypto.randomBytes(4).toString('hex') + '@x.local';
  const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Passw0rd123!x' }) });
  const body = await r.json();
  assert.ok(body.token, 'registered: ' + JSON.stringify(body));
  return body.token;
}
const auth = (tok) => ({ headers: { Authorization: 'Bearer ' + tok } });

test('plugins off: no flag on /me, no /api/plugin-pages, no /plugins/_sdk.js (P1)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-pp-off-'));
  dirs.push(dataDir);
  const { proc, base } = await bootServer(dataDir, {});
  const tok = await register(base);
  const me = await (await fetch(base + '/api/auth/me', auth(tok))).json();
  assert.equal('plugin_pages' in me, false, '/me says nothing about plugin pages');
  assert.equal((await fetch(base + '/api/plugin-pages', auth(tok))).status, 404);
  const sdk = await fetch(base + '/plugins/_sdk.js');
  const body = await sdk.text();
  assert.doesNotMatch(body, /st-plugin:hello/, 'the helper is not served');
  assert.doesNotMatch(String(sdk.headers.get('content-type')), /javascript/);
  await stop(proc);
});

test('plugins on: the enabled sample page is flagged, listed, and served', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-pp-on-'));
  dirs.push(dataDir);
  const env = { PLUGINS_ENABLED: 'true', BUNDLED_PLUGINS_DIR: path.join(ROOT, '..', 'plugins'), PLUGINS_DIR: path.join(dataDir, 'plugins') };
  // First boot creates the schema; enable the sample the way Admin > Plugins does; restart to load it.
  let { proc, base } = await bootServer(dataDir, env);
  await stop(proc);
  const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
  db.prepare("INSERT INTO plugin_state (id, enabled, updated_at) VALUES ('hello-page', 1, strftime('%s','now')) ON CONFLICT(id) DO UPDATE SET enabled = 1").run();
  db.close();
  ({ proc, base } = await bootServer(dataDir, env));

  const tok = await register(base);
  const me = await (await fetch(base + '/api/auth/me', auth(tok))).json();
  assert.equal(me.plugin_pages, true);
  const r = await fetch(base + '/api/plugin-pages', auth(tok));
  assert.equal(r.status, 200);
  const list = await r.json();
  const page = list.pages.find((p) => p.plugin_id === 'hello-page');
  assert.ok(page, JSON.stringify(list));
  assert.equal(page.url, '/plugins/hello-page/hello.html');
  assert.equal(page.route, '#/plugins/hello-page/hello');
  assert.equal(page.icon, 'star');
  assert.equal((await fetch(base + '/api/plugin-pages')).status, 401, 'session required');

  const entry = await fetch(base + page.url);
  assert.equal(entry.status, 200);
  assert.match(await entry.text(), /<script src="\/plugins\/_sdk\.js"><\/script>/);
  const sdk = await fetch(base + '/plugins/_sdk.js');
  assert.equal(sdk.status, 200);
  assert.match(String(sdk.headers.get('content-type')), /javascript/);
  assert.match(await sdk.text(), /st-plugin:hello/);
  // The frame is same-origin: framing by this origin stays allowed.
  assert.notEqual(String(entry.headers.get('x-frame-options')).toUpperCase(), 'DENY');
  await stop(proc);
});
