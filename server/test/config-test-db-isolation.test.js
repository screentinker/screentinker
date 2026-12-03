'use strict';

// A test process that never picks a database must not get the in-repo server/db/remote_display.db.
// Dozens of test files load db/database.js only through some lib module; when they all shared that
// one file, two of them booting at once raced the boot migrations and one died with
// "[tenant-cascade] Migration FAILED: database is locked" (CI, data-sources-builtin.test.js).
// config.js now gives such a process a private database under the OS temp dir (NODE_TEST_CONTEXT).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..');
const DEFAULT_DB = path.join(SERVER, 'db', 'remote_display.db');

/** config.dbPath as a fresh node process computes it, with exactly this environment. */
function dbPathWith(env) {
  const clean = { ...process.env };
  delete clean.DB_PATH; delete clean.DATA_DIR; delete clean.NODE_TEST_CONTEXT; delete clean.ST_TEST_DB_DIR;
  const out = execFileSync(process.execPath, ['-e', `
    const c = require(${JSON.stringify(path.join(SERVER, 'config.js'))});
    if (process.env.NODE_TEST_CONTEXT && !process.env.DB_PATH && !process.env.DATA_DIR) {
      require('fs').mkdirSync(require('path').dirname(c.dbPath), { recursive: true });
      require('fs').writeFileSync(c.dbPath, 'stand-in');
    }
    const { Worker } = require('node:worker_threads');
    const w = new Worker('const { parentPort } = require("node:worker_threads"); parentPort.postMessage(require(' + JSON.stringify(${JSON.stringify(path.join(SERVER, 'config.js'))}) + ').dbPath);', { eval: true });
    w.once('message', (wp) => { process.stdout.write(JSON.stringify({ main: c.dbPath, worker: wp, pid: process.pid })); w.terminate(); });
  `], { env: { ...clean, ...env }, encoding: 'utf8' });
  return JSON.parse(out);
}

test('under the test runner, no DB_PATH and no DATA_DIR means a private temp database, never the in-repo one', () => {
  const r = dbPathWith({ NODE_TEST_CONTEXT: 'child-v8' });
  assert.notEqual(path.resolve(r.main), DEFAULT_DB);
  assert.equal(path.dirname(path.dirname(r.main)), os.tmpdir());
  assert.match(path.basename(path.dirname(r.main)), /^st-test-db-/);
  assert.notEqual(path.dirname(dbPathWith({ NODE_TEST_CONTEXT: 'child-v8' }).main), path.dirname(r.main), 'one per process');
  assert.equal(r.worker, r.main, 'a worker thread re-evaluating config lands on the same file');
  assert.equal(fs.existsSync(path.dirname(r.main)), false, 'removed when the process exits');
});

test('a child process that inherits the parent\'s ST_TEST_DB_DIR still gets its own database', () => {
  const r = dbPathWith({ NODE_TEST_CONTEXT: 'child-v8', ST_TEST_DB_DIR: `${process.pid}:${os.tmpdir()}/st-test-db-parent` });
  assert.notEqual(path.dirname(r.main), path.join(os.tmpdir(), 'st-test-db-parent'));
  assert.equal(r.worker, r.main);
});

test('an explicit DB_PATH or DATA_DIR still wins under the test runner', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-cfg-db-'));
  try {
    assert.equal(dbPathWith({ NODE_TEST_CONTEXT: 'child-v8', DB_PATH: path.join(tmp, 'x.db') }).main, path.join(tmp, 'x.db'));
    assert.equal(dbPathWith({ NODE_TEST_CONTEXT: 'child-v8', DATA_DIR: tmp }).main, path.join(tmp, 'db', 'remote_display.db'));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('outside the test runner (production) the default is unchanged: server/db/remote_display.db', () => {
  assert.equal(path.resolve(dbPathWith({}).main), DEFAULT_DB);
});

test('this very process, under the runner with nothing set, does not point at the in-repo database', () => {
  if (process.env.DB_PATH || process.env.DATA_DIR || !process.env.NODE_TEST_CONTEXT) return;
  assert.notEqual(path.resolve(require('../config').dbPath), DEFAULT_DB);
});
