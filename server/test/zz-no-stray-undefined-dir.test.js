'use strict';

/*
 * A test once left server/undefined/certs/.jwt_secret in the source tree: mesh-enroll.test.js saved
 * process.env.DATA_DIR (unset) and "restored" it with `process.env.DATA_DIR = prev`, which stores the
 * STRING "undefined", so the next config load built every state path under ./undefined/. config.js
 * now refuses that value (config-paths.test.js). This file is the guard on the tests themselves:
 *  1. no test restores a location variable by plain assignment from a copy that may be undefined;
 *  2. no server/undefined folder exists when this file runs (named zz- so it runs late in its shard;
 *     CI deals files out to shards, so (1) is the part that covers every file).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SERVER = path.join(__dirname, '..');
const VARS = ['DATA_DIR', 'DB_PATH', 'UPLOADS_DIR', 'CERTS_DIR', 'AI_JOBS_DIR', 'PLAYER_DIST_DIR',
  'BUNDLED_PLUGINS_DIR', 'PLUGINS_DIR', 'PLUGIN_INBOX_DIR', 'PLUGIN_DATA_DIR', 'SSL_CERT', 'SSL_KEY'];

test('no test restores a location variable by plain assignment of a copy that may be undefined', () => {
  const bad = [];
  for (const f of fs.readdirSync(__dirname).filter((n) => n.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
    for (const v of VARS) {
      const saved = new Set();
      const save = new RegExp(`(?:const|let|var)\\s+(\\w+)\\s*=\\s*process\\.env\\.${v}\\s*;`, 'g');
      for (let m; (m = save.exec(src));) saved.add(m[1]);
      for (const name of saved) {
        const restore = new RegExp(`^.*process\\.env\\.${v}\\s*=\\s*${name}\\s*;.*$`, 'gm');
        for (let m; (m = restore.exec(src));) {
          const line = m[0];
          const guarded = /delete process\.env/.test(line) || new RegExp(`${name}\\s*(?:===?|!==?)\\s*(?:undefined|null)`).test(line);
          if (!guarded) bad.push(`${f}: ${line.trim()}`);
        }
      }
    }
  }
  assert.deepEqual(bad, [], 'restore with `if (prev === undefined) delete process.env.X; else process.env.X = prev;`');
});

test('no test run so far left server/undefined behind', () => {
  assert.equal(fs.existsSync(path.join(SERVER, 'undefined')), false,
    'server/undefined exists: a test loaded config with a location variable set to the string "undefined"');
});
