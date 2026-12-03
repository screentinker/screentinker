'use strict';

// A test process that never picks a database must not get the in-repo server/db/remote_display.db.
// Dozens of test files load db/database.js only through some lib module; when they all shared that
// one file, two of them booting at once raced the boot migrations and one died with
// "[tenant-cascade] Migration FAILED: database is locked" (CI, data-sources-builtin.test.js).
// config.js now gives such a process a private database under the OS temp dir (NODE_TEST_CONTEXT).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..');
const DEFAULT_DB = path.join(SERVER, 'db', 'remote_display.db');

/** config.dbPath as a fresh node process computes it, with exactly this environment. */
function dbPathWith(env) {
  const clean = { ...process.env };
  delete clean.DB_PATH; delete clean.DATA_DIR; delete clean.NODE_TEST_CONTEXT; delete clean.ST_TEST_DB_DIR; delete clean.NODE_ENV;
  const r = spawnSync(process.execPath, ['-e', `
    const c = require(${JSON.stringify(path.join(SERVER, 'config.js'))});
    // Only a temp database gets the stand-in file (it shows the exit cleanup); never the in-repo one.
    if (process.env.NODE_TEST_CONTEXT && !process.env.DB_PATH && !process.env.DATA_DIR && c.dbPath !== ${JSON.stringify(DEFAULT_DB)}) {
      require('fs').mkdirSync(require('path').dirname(c.dbPath), { recursive: true });
      require('fs').writeFileSync(c.dbPath, 'stand-in');
    }
    const { Worker } = require('node:worker_threads');
    const w = new Worker('const { parentPort } = require("node:worker_threads"); parentPort.postMessage(require(' + JSON.stringify(${JSON.stringify(path.join(SERVER, 'config.js'))}) + ').dbPath);', { eval: true });
    w.once('message', (wp) => { process.stdout.write(JSON.stringify({ main: c.dbPath, worker: wp, pid: process.pid })); w.terminate(); });
  `], { env: { ...clean, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { ...JSON.parse(r.stdout), stderr: r.stderr };
}

test('under the test runner, no DB_PATH and no DATA_DIR means a private temp database, never the in-repo one', () => {
  const r = dbPathWith({ NODE_TEST_CONTEXT: 'child-v8' });
  assert.notEqual(path.resolve(r.main), DEFAULT_DB);
  assert.equal(path.dirname(path.dirname(r.main)), os.tmpdir());
  assert.match(path.basename(path.dirname(r.main)), /^st-test-db-/);
  assert.notEqual(path.dirname(dbPathWith({ NODE_TEST_CONTEXT: 'child-v8' }).main), path.dirname(r.main), 'one per process');
  assert.equal(r.worker, r.main, 'a worker thread re-evaluating config lands on the same file');
  assert.equal(fs.existsSync(path.dirname(r.main)), false, 'removed when the process exits');
  const warned = r.stderr.split('\n').filter((l) => l.includes('private temp database'));
  assert.equal(warned.length, 1, 'one warning per process, naming the file: ' + r.stderr);
  assert.ok(warned[0].includes(r.main));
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

test('never with NODE_ENV=production, even under the test runner with nothing set', () => {
  const r = dbPathWith({ NODE_TEST_CONTEXT: 'child-v8', NODE_ENV: 'production' });
  assert.equal(path.resolve(r.main), DEFAULT_DB);
  assert.doesNotMatch(r.stderr, /private temp database/);
});

test('leftovers of a killed run are swept: only our own, stale, dead-pid directories', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-cfg-sweep-'));
  try {
    const old = (Date.now() - 7 * 60 * 60 * 1000) / 1000;
    const make = (name, { age = old, file = true } = {}) => {
      const d = path.join(tmp, name);
      fs.mkdirSync(d);
      if (file) { fs.writeFileSync(path.join(d, 'remote_display.db'), 'x'); fs.utimesSync(path.join(d, 'remote_display.db'), age, age); }
      fs.utimesSync(d, age, age);
      return d;
    };
    // A pid that is certainly gone: a child we started and waited for.
    const deadPid = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout.trim();
    const staleDead = make(`st-test-db-${deadPid}-AbC123`);
    const stalePidless = make('st-test-db-ZyX987');
    const staleAlive = make(`st-test-db-${process.pid}-Live01`);
    const freshDead = make(`st-test-db-${deadPid}-New001`, { age: Date.now() / 1000 });
    const notOurs = make('st-test-db-something-else');
    const notOurs2 = make('other-AbC123');
    const target = make('target', { file: false });
    const link = path.join(tmp, `st-test-db-${deadPid}-Lnk001`);
    fs.symlinkSync(target, link);

    const r = dbPathWith({ NODE_TEST_CONTEXT: 'child-v8', TMPDIR: tmp, TMP: tmp, TEMP: tmp });
    assert.equal(path.dirname(path.dirname(r.main)), tmp);
    assert.equal(fs.existsSync(staleDead), false, 'a stale dir of a dead pid is removed');
    assert.equal(fs.existsSync(stalePidless), false, 'a stale pid-less dir (older naming) is removed');
    assert.equal(fs.existsSync(staleAlive), true, 'a live pid keeps its dir, however old');
    assert.equal(fs.existsSync(freshDead), true, 'a recent dir is kept');
    assert.equal(fs.existsSync(notOurs), true);
    assert.equal(fs.existsSync(notOurs2), true);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true, 'a symlink is never followed or removed');
    assert.equal(fs.existsSync(target), true);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
