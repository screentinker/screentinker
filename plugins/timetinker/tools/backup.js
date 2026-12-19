#!/usr/bin/env node
'use strict';

/*
 * TimeTinker disaster-recovery backup (an operator tool; the server can keep running).
 *
 *   node plugins/timetinker/tools/backup.js --data-dir /data [--out /backups/timetinker-2027-04-15]
 *
 * Writes, into a new private directory (mode 0700):
 *   timetinker.db    a consistent copy (VACUUM INTO, safe while the server writes), integrity-checked
 *   secret.key       the key that signs QR and display codes (mode 0600). Treat the backup as secret.
 *   manifest.json    format, schema version, row counts and SHA-256 of both files
 *
 * The plugin's data directory is $PLUGIN_DATA_DIR/timetinker, or $DATA_DIR/plugin-data/timetinker.
 * This is NOT a substitute for backing up ScreenTinker itself: workspaces and accounts live in the
 * core database, and TimeTinker data is only meaningful next to the core database it belongs to.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; }
function die(msg) { console.error(`timetinker backup: ${msg}`); process.exit(1); }
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

function pluginDir() {
  if (arg('--plugin-dir')) return path.resolve(arg('--plugin-dir'));
  if (process.env.PLUGIN_DATA_DIR) return path.join(process.env.PLUGIN_DATA_DIR, 'timetinker');
  const dataDir = arg('--data-dir') || process.env.DATA_DIR;
  if (!dataDir) die('give --data-dir (ScreenTinker DATA_DIR) or --plugin-dir');
  return path.join(path.resolve(dataDir), 'plugin-data', 'timetinker');
}

function main() {
  const src = pluginDir();
  const dbFile = path.join(src, 'timetinker.db');
  if (!fs.existsSync(dbFile)) die(`no TimeTinker database at ${dbFile}`);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = path.resolve(arg('--out') || path.join(process.cwd(), `timetinker-backup-${stamp}`));
  if (fs.existsSync(out) && fs.readdirSync(out).length) die(`${out} exists and is not empty`);
  fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  fs.chmodSync(out, 0o700);

  const { loadDriver } = require('../lib/db');
  const Database = loadDriver();
  const tmp = path.join(out, '.timetinker.db.tmp');
  const live = new Database(dbFile);
  try {
    live.pragma('busy_timeout = 15000');
    live.prepare('VACUUM INTO ?').run(tmp);
  } finally { live.close(); }
  const copy = new Database(tmp);
  let counts;
  let schema;
  try {
    const ic = copy.prepare('PRAGMA integrity_check').all();
    if (!(ic.length === 1 && Object.values(ic[0])[0] === 'ok')) die('integrity check of the copy failed');
    schema = Number(copy.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value);
    counts = {};
    for (const t of ['campaigns', 'questions', 'participants', 'submissions', 'moderation_actions', 'reveal_events', 'capsules', 'capsule_entries',
      'entry_revisions', 'predictions', 'outcomes', 'votes', 'physical_artifacts', 'artifact_links', 'delivery_queue', 'audit_log']) {
      counts[t] = copy.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    }
    counts.workspaces = copy.prepare('SELECT COUNT(DISTINCT workspace_id) AS n FROM (SELECT workspace_id FROM campaigns UNION SELECT workspace_id FROM capsules UNION SELECT workspace_id FROM physical_artifacts)').get().n;
  } finally { copy.close(); }
  fs.renameSync(tmp, path.join(out, 'timetinker.db'));
  fs.chmodSync(path.join(out, 'timetinker.db'), 0o600);

  const files = { 'timetinker.db': sha(path.join(out, 'timetinker.db')) };
  const secret = path.join(src, 'secret.key');
  if (fs.existsSync(secret)) {
    fs.copyFileSync(secret, path.join(out, 'secret.key'));
    fs.chmodSync(path.join(out, 'secret.key'), 0o600);
    files['secret.key'] = sha(path.join(out, 'secret.key'));
  } else {
    console.warn('timetinker backup: no secret.key found; restored QR and display codes will need replacing');
  }
  const manifest = { format: 'timetinker-dr-backup', version: 1, created_at: new Date().toISOString(), schema_version: schema, counts, files };
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ ok: true, out, schema_version: schema, counts }));
}

main();
