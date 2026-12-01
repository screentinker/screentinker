'use strict';

// One-time cleanup of zones stored before they were validated (db/database.js,
// device_timezone_cleanup_v1). An override the server now refuses would make every Save of the device
// fail, and a reported zone straight from telemetry could hold markup.
//
// Boots the database once, plants legacy rows, forgets the migration ran, and boots again in a fresh
// module cache so the one-time step runs over them.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-tzclean-'));
process.env.DATA_DIR = tmp;

function boot() {
  for (const k of Object.keys(require.cache)) if (k.includes(`${path.sep}server${path.sep}`) && !k.includes('node_modules')) delete require.cache[k];
  return require('../db/database').db;
}

test('legacy device zones are cleaned up once, and good ones are left alone', () => {
  let db = boot();
  const cols = db.prepare('PRAGMA table_info(devices)').all().map((c) => c.name);
  const rows = [
    // id, timezone, reported_timezone
    ['d-good', 'Europe/Berlin', 'Europe/Berlin'],
    ['d-unset', 'UTC', null],
    ['d-lower', 'europe/paris', null],
    ['d-gmt', 'GMT', null],
    ['d-offset', '+05:30', null],
    ['d-junk', 'GMT+2', '<img src=x onerror=alert(1)>'],
  ];
  const insert = db.prepare(`INSERT INTO devices (id, name, timezone, reported_timezone${cols.includes('pairing_code') ? ', pairing_code' : ''})
                             VALUES (?, ?, ?, ?${cols.includes('pairing_code') ? ', ?' : ''})`);
  for (const [id, tz, rep] of rows) {
    insert.run(...[id, id, tz, rep, ...(cols.includes('pairing_code') ? [id] : [])]);
  }
  db.prepare("DELETE FROM schema_migrations WHERE id = 'device_timezone_cleanup_v1'").run();
  db.close();

  db = boot();
  const got = Object.fromEntries(db.prepare('SELECT id, timezone, reported_timezone FROM devices').all()
    .map((d) => [d.id, [d.timezone, d.reported_timezone]]));
  assert.deepEqual(got['d-good'], ['Europe/Berlin', 'Europe/Berlin']);
  assert.deepEqual(got['d-unset'], ['UTC', null]);
  assert.deepEqual(got['d-lower'], ['Europe/Paris', null], 'canonical spelling');
  assert.deepEqual(got['d-gmt'], ['Etc/UTC', null], 'an explicit UTC stays a choice');
  assert.deepEqual(got['d-offset'], ['UTC', null], 'a raw offset goes back to unset');
  assert.deepEqual(got['d-junk'], ['UTC', null], 'a non-zone override and a markup report are dropped');
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = 'device_timezone_cleanup_v1'").get());
  db.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows may still hold the file */ }
});
