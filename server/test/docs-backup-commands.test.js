'use strict';

/*
 * The documented backup commands are the safe ones the scripts use (scripts/db-tool.js: VACUUM INTO
 * through the server's own SQLite, checkpointer paused). README and operations.md used to tell
 * operators to run the host's sqlite3 ".backup" against the LIVE database, the very thing
 * db-tool.js and backup.sh record as having corrupted production twice (sqlite3 before 3.51.3).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');

for (const f of ['README.md', 'docs/operations.md', 'docs/docker.md']) {
  test(`${f}: backs up through scripts/db-tool.js, never the host sqlite3 on the live database`, () => {
    const src = read(f);
    assert.doesNotMatch(src, /^\s*sqlite3 [^\n]*\.backup/m, 'no sqlite3 ".backup" command');
    assert.doesNotMatch(src, /^\s*sqlite3 [^\n]*integrity_check/m, 'no sqlite3 integrity check either');
    assert.match(src, /db-tool\.js snapshot /);
  });
}

test('the one-time VACUUM in maintenance-device-status-log.md stops the server first', () => {
  const src = read('docs/maintenance-device-status-log.md');
  const block = src.slice(src.indexOf('```sh'), src.indexOf('```', src.indexOf('```sh') + 5));
  assert.ok(block.indexOf('systemctl stop') >= 0 && block.indexOf('systemctl stop') < block.indexOf("'VACUUM;'"), block);
  assert.doesNotMatch(src, /low-traffic window/);
});
