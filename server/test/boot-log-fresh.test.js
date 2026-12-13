'use strict';

/*
 * A fresh install's boot log has nothing in it that looks like a failure (ops-10): no "backfill
 * deferred: no such table: main.organizations", no "Multi-tenancy schema not present" warning and
 * no pre-migration snapshots of the empty database it just made (they stayed in db/ for ever), no
 * "@brightsign/screenshot NOT available" on a server with no BrightSign, and the email line says
 * nothing is configured instead of naming a default transport. Boots the real server.
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { freePort } = require('./helpers/free-port');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-boot-fresh-'));
const LOG = DATA_DIR + '.log';
let proc;
after(() => { try { proc.kill('SIGKILL'); } catch { /* */ } fs.rmSync(DATA_DIR, { recursive: true, force: true }); fs.rmSync(LOG, { force: true }); });

test('a fresh install boots without warnings that look like failures', async () => {
  const port = await freePort();
  const fd = fs.openSync(LOG, 'w');
  const env = { ...process.env, DATA_DIR, PORT: String(port), SELF_HOSTED: 'true', NODE_ENV: 'production', ST_SKIP_DEP_PREFLIGHT: '1' };
  for (const k of Object.keys(env)) if (/^(EMAIL_TRANSPORT|SMTP_|GRAPH_)/.test(k)) delete env[k];
  proc = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', fd, fd] });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(`http://127.0.0.1:${port}/api/status`)).ok; } catch { /* */ }
    if (!up) await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(up, 'server up');
  await new Promise((r) => setTimeout(r, 1000));   // the listen callback logs just after the port opens
  const log = fs.readFileSync(LOG, 'utf8');
  assert.doesNotMatch(log, /backfill deferred/);
  assert.doesNotMatch(log, /Multi-tenancy schema not present/);
  assert.doesNotMatch(log, /Pre-migration snapshot|Snapshot: /);
  assert.doesNotMatch(log, /bs-capture/, 'no BrightSign here, nothing to say');
  assert.doesNotMatch(log, /ExperimentalWarning/);
  assert.match(log, /\[EMAIL\] email: none configured \(emails are logged to stdout\)/);
  assert.doesNotMatch(log, /\[EMAIL\] transport: graph/);
  const stray = fs.readdirSync(path.join(DATA_DIR, 'db')).filter((n) => /^remote_display\.pre-/.test(n));
  assert.deepEqual(stray, [], 'no snapshot of an empty database is left in db/');
});
