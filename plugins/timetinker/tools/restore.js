#!/usr/bin/env node
'use strict';

/*
 * TimeTinker disaster-recovery restore. STOP the ScreenTinker server first.
 *
 *   node plugins/timetinker/tools/restore.js --from /backups/timetinker-2027-04-15 --data-dir /data [--force]
 *
 * Checks the manifest (format, SHA-256 of every file, integrity of the database, a schema this
 * plugin can open), moves the current TimeTinker data aside to timetinker.pre-restore-<time> (never
 * deletes it), and puts the backup in place with private permissions.
 *
 * Restore the ScreenTinker core database from the SAME point in time first (workspaces and
 * accounts live there). TimeTinker will not delete data for workspaces the core database does not
 * know: its background sweep waits 7 days, and deletes nothing at all while every one of its
 * workspaces is missing.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; }
const has = (name) => process.argv.includes(name);
function die(msg) { console.error(`timetinker restore: ${msg}`); process.exit(1); }
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

function main() {
  const from = arg('--from');
  if (!from) die('give --from <backup directory>');
  const dest = arg('--plugin-dir') ? path.resolve(arg('--plugin-dir'))
    : process.env.PLUGIN_DATA_DIR ? path.join(process.env.PLUGIN_DATA_DIR, 'timetinker')
      : (arg('--data-dir') || process.env.DATA_DIR) ? path.join(path.resolve(arg('--data-dir') || process.env.DATA_DIR), 'plugin-data', 'timetinker')
        : die('give --data-dir (ScreenTinker DATA_DIR) or --plugin-dir');
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(from, 'manifest.json'), 'utf8')); } catch (e) { die(`no readable manifest.json in ${from}: ${e.message}`); }
  if (manifest.format !== 'timetinker-dr-backup' || manifest.version !== 1) die('not a TimeTinker backup (format/version)');
  for (const [f, want] of Object.entries(manifest.files || {})) {
    if (!/^(timetinker\.db|secret\.key)$/.test(f)) die(`unexpected file in manifest: ${f}`);
    if (sha(path.join(from, f)) !== want) die(`${f} does not match its checksum; refusing`);
  }
  const { loadDriver, SCHEMA_VERSION } = require('../lib/db');
  if (manifest.schema_version > SCHEMA_VERSION) die(`backup schema ${manifest.schema_version} is newer than this plugin (${SCHEMA_VERSION}); upgrade the plugin first`);
  const Database = loadDriver();
  const check = new Database(path.join(from, 'timetinker.db'), { readonly: true });
  try {
    const ic = check.prepare('PRAGMA integrity_check').all();
    if (!(ic.length === 1 && Object.values(ic[0])[0] === 'ok')) die('the backup database fails its integrity check');
  } finally { check.close(); }

  // A running server keeps a fresh WAL next to its database. Refuse unless forced.
  const wal = path.join(dest, 'timetinker.db-wal');
  if (fs.existsSync(wal) && Date.now() - fs.statSync(wal).mtimeMs < 120000 && !has('--force')) {
    die('the TimeTinker database looks in use (WAL written in the last 2 minutes). Stop ScreenTinker first, or pass --force.');
  }
  if (fs.existsSync(dest)) {
    const aside = `${dest}.pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.renameSync(dest, aside);
    console.log(`timetinker restore: previous data kept at ${aside}`);
  }
  fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
  fs.copyFileSync(path.join(from, 'timetinker.db'), path.join(dest, 'timetinker.db'));
  fs.chmodSync(path.join(dest, 'timetinker.db'), 0o600);
  if (manifest.files['secret.key']) {
    fs.copyFileSync(path.join(from, 'secret.key'), path.join(dest, 'secret.key'));
    fs.chmodSync(path.join(dest, 'secret.key'), 0o600);
  } else {
    console.warn('timetinker restore: the backup has no secret.key. A new one is created at start: receipts and coin claim codes keep working, QR and display codes must be replaced (Revoke and replace codes on each campaign).');
  }
  console.log(JSON.stringify({ ok: true, restored_to: dest, schema_version: manifest.schema_version, counts: manifest.counts }));
}

main();
