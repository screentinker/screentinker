'use strict';

/*
 * An unwritable data folder stops the server with one line that names the folder, the uid it runs
 * as and the owner, and exit 73, instead of `Error: EACCES ... mkdir '/data/db'` and a stack trace
 * (docker run --user 1234:1234 on a fresh volume, a share that refuses chown).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = process.getuid && process.getuid() === 0;

test('booting on a data folder this user cannot write: one clear line, exit 73', { skip: root || process.platform === 'win32' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-ro-data-'));
  t.after(() => { fs.chmodSync(dir, 0o755); fs.rmSync(dir, { recursive: true, force: true }); });
  fs.chmodSync(dir, 0o555);
  const r = spawnSync(process.execPath, ['-e', "require('./db/database')"], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, DATA_DIR: dir, DB_PATH: '', NODE_ENV: 'production', ST_SKIP_DEP_PREFLIGHT: '1' },
  });
  assert.equal(r.status, 73, r.stderr);
  const lines = r.stderr.trim().split('\n').filter((l) => l.includes('FATAL'));
  assert.equal(lines.length, 1, r.stderr);
  assert.match(lines[0], new RegExp(`cannot write ${path.join(dir, 'db').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(EACCES\\)`));
  assert.match(lines[0], new RegExp(`runs as ${process.getuid()}:`));
  assert.match(lines[0], /Fix: /);
  assert.doesNotMatch(r.stderr, /\n\s+at /, 'no stack trace');
});

test('problemWith: null for a writable folder, and a missing one only needs a writable parent', () => {
  const { problemWith } = require('../lib/data-dir-check');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-rw-data-'));
  try {
    assert.equal(problemWith(dir), null);
    assert.equal(problemWith(path.join(dir, 'not', 'yet')), null);
    assert.equal(fs.existsSync(path.join(dir, 'not')), false, 'not made unless asked');
    assert.equal(problemWith(path.join(dir, 'db'), { create: true }), null);
    assert.ok(fs.existsSync(path.join(dir, 'db')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
