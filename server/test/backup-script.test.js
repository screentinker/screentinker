'use strict';

/*
 * scripts/backup.sh, run for real against throwaway SQLite files, keys and media, with systemctl
 * (and, where a test needs a fixed clock or a failing mirror, date and rsync) replaced by stubs.
 *
 * What a nightly backup owes the operator, each found broken in the 3.4.1 release review:
 *   - two runs in the same minute: the second deleted the first one's good database copy, exit 0;
 *   - a failed step still exited 0, and still ran retention: after DB_KEEP_DAYS of failures no
 *     database copy was left at all;
 *   - a set was published without its key, or with a content snapshot of a stale mirror;
 *   - DATA_DIR elsewhere (env or the systemd unit) was ignored: it backed up a stale in-checkout db;
 *   - a BACKUP_DIR with a space: retention deleted the folder named by the part before the space.
 * Every test here failed on the script as it was (f02e93ba) and passes on the fix.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');
const { Database } = require('../db/sqlite-driver');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'backup.sh');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const HAS_FLOCK = spawnSync('sh', ['-c', 'command -v flock'], { encoding: 'utf8' }).status === 0;

function stub(bin, name, body) {
  const p = path.join(bin, name);
  fs.writeFileSync(p, `#!/bin/bash\n${body}\n`);
  fs.chmodSync(p, 0o755);
}

function makeDb(file, marker) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.exec('CREATE TABLE marker (v TEXT)');
  db.prepare('INSERT INTO marker (v) VALUES (?)').run(marker);
  db.close();
}

function markerOf(file) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try { return db.prepare('SELECT v FROM marker').get().v; } finally { db.close(); }
}

/*
 * A fixture install: APP is a checkout whose server/ holds a STALE database, key and uploads (what a
 * plain checkout leaves behind after DATA_DIR moved), DATA is the server's real data folder.
 * scripts/ is the real one (db-tool.js runs on the server's own SQLite). systemctl is always a stub,
 * so a unit on the machine running the tests is never read.
 */
function fixture(t, { backupName = 'bk dir', dataName = 'data' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'st-backup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = path.join(root, 'app');
  const data = path.join(root, dataName);
  fs.mkdirSync(path.join(app, 'server'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'scripts'), path.join(app, 'scripts'));
  for (const [dir, marker] of [[path.join(app, 'server'), 'STALE-CHECKOUT'], [data, 'LIVE-DATA-DIR']]) {
    makeDb(path.join(dir, 'db', 'remote_display.db'), marker);
    fs.mkdirSync(path.join(dir, 'certs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'certs', '.jwt_secret'), `key-of-${marker}`.padEnd(128, 'k'), { mode: 0o600 });
    fs.mkdirSync(path.join(dir, 'uploads', 'content'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'uploads', 'content', `${marker}.mp4`), `media of ${marker}`);
  }
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  // No unit unless UNIT_ENV is set; then a unit named screentinker with that Environment=.
  // A unit named screentinker exists when UNIT_ENV, UNIT_ENV_FILES or UNIT_EXISTS is set. UNIT_ENV is
  // printed exactly as given (systemd 255 prints `"DATA_DIR=/srv/st data" PLAIN=1`, checked on a real
  // transient unit); UNIT_EXEC is its ExecStart.
  stub(bin, 'systemctl', `case "$1" in
  cat) [ -n "\${UNIT_ENV:-}\${UNIT_ENV_FILES:-}\${UNIT_EXISTS:-}" ] && [ "$2" = screentinker ] && exit 0; exit 1 ;;
  show) case "$3" in
      Environment) [ -n "\${UNIT_ENV:-}" ] && printf '%s\\n' "$UNIT_ENV" ;;
      EnvironmentFiles) [ -n "\${UNIT_ENV_FILES:-}" ] && printf '%s (ignore_errors=no)\\n' "$UNIT_ENV_FILES" ;;
      ExecStart) printf '%s\\n' "\${UNIT_EXEC:-{ path=/usr/bin/node ; argv[]=/usr/bin/node server.js ; }}" ;;
    esac; exit 0 ;;
  *) exit 1 ;;
esac`);
  stub(bin, 'date', 'if [ -n "${FAKE_DATE:-}" ]; then exec /bin/date -d "$FAKE_DATE" "$@"; fi\nexec /bin/date "$@"');
  stub(bin, 'rsync', `last="\${@: -1}"
if [ "\${FAIL_MIRROR:-0}" = 1 ] && [[ "$last" == */content-latest/ ]]; then echo "rsync: write failed: No space left on device (28)" >&2; exit 11; fi
exec /usr/bin/rsync "$@"`);
  const backups = path.join(root, backupName);
  const run = (env = {}) => {
    const r = spawnSync('bash', [SCRIPT], {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: root, SCREENTINKER_DIR: app, BACKUP_DIR: backups, ...env },
    });
    const log = fs.existsSync(path.join(backups, 'backup.log')) ? fs.readFileSync(path.join(backups, 'backup.log'), 'utf8') : '';
    return { ...r, out: `${r.stdout}${r.stderr}\n--- backup.log ---\n${log}`, log };
  };
  const list = (re) => (fs.existsSync(backups) ? fs.readdirSync(backups).filter((n) => re.test(n)).sort() : []);
  const live = { DB: path.join(data, 'db', 'remote_display.db'), UPLOADS: path.join(data, 'uploads'), CERTS: path.join(data, 'certs') };
  return { root, app, data, backups, run, list, live };
}

const DBS = /^remote_display-.*\.db$/;
const KEYS = /^remote_display-.*\.jwt_secret$/;
const SNAPS = /^content-2/;

test('two runs at the same moment both keep a complete set (no name collision, no deleted copy)', (t) => {
  const f = fixture(t);
  const at = { ...f.live, FAKE_DATE: '2026-12-17 03:00:00' };
  const r1 = f.run(at);
  assert.equal(r1.status, 0, r1.out);
  const r2 = f.run(at);
  assert.equal(r2.status, 0, r2.out);
  const dbs = f.list(DBS);
  assert.equal(dbs.length, 2, `both runs keep their database copy: ${dbs}\n${r2.out}`);
  assert.equal(f.list(KEYS).length, 2, 'each with its key');
  assert.equal(f.list(SNAPS).length, 2, 'and its content snapshot');
  for (const n of dbs) assert.equal(markerOf(path.join(f.backups, n)), 'LIVE-DATA-DIR');
  assert.deepEqual(fs.readdirSync(f.backups).filter((n) => n.startsWith('.partial-')), [], 'no partial output left');
});

test('⚠️ a failed database copy exits non-zero, publishes nothing, and keeps the only (expired) earlier set', (t) => {
  const f = fixture(t);
  const old = f.run({ ...f.live, FAKE_DATE: '40 days ago 03:00' });
  assert.equal(old.status, 0, old.out);
  // Make the earlier set really 40 days old on disk (retention judges database copies by mtime).
  for (const n of [...f.list(DBS), ...f.list(KEYS)]) {
    const p = path.join(f.backups, n);
    const when = new Date(Date.now() - 40 * 86400 * 1000);
    fs.utimesSync(p, when, when);
  }
  const before = [...f.list(DBS), ...f.list(KEYS), ...f.list(SNAPS)];
  const corrupt = path.join(f.root, 'corrupt.db');
  fs.writeFileSync(corrupt, Buffer.alloc(65536, 7));
  const r = f.run({ ...f.live, DB: corrupt });
  assert.notEqual(r.status, 0, `a failed backup must not exit 0\n${r.out}`);
  assert.match(r.stderr, /ERROR: db backup failed/, 'the error reaches stderr (cron mail), not only the log');
  assert.deepEqual([...f.list(DBS), ...f.list(KEYS), ...f.list(SNAPS)], before,
    'the earlier set survives (retention does not run after a failure) and nothing new is published');
  assert.equal(markerOf(path.join(f.backups, f.list(DBS)[0])), 'LIVE-DATA-DIR');
});

test('a key that cannot be copied fails the run instead of publishing a database copy without it', { skip: IS_ROOT && 'root reads a mode-000 file' }, (t) => {
  const f = fixture(t);
  const certs = path.join(f.root, 'certs-unreadable');
  fs.mkdirSync(certs);
  fs.writeFileSync(path.join(certs, '.jwt_secret'), 'x'.repeat(128), { mode: 0o000 });
  const r = f.run({ ...f.live, CERTS: certs });
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.log, /ERROR: could not copy the encryption key/);
  assert.deepEqual(f.list(DBS), [], 'no database copy is published without its key');
  assert.deepEqual(f.list(SNAPS), []);
});

test('a failed content mirror fails the run instead of snapshotting a stale mirror', (t) => {
  const f = fixture(t);
  const ok = f.run({ ...f.live, FAKE_DATE: 'yesterday 03:00' });
  assert.equal(ok.status, 0, ok.out);
  fs.writeFileSync(path.join(f.data, 'uploads', 'content', 'new-today.mp4'), 'new');
  const r = f.run({ ...f.live, FAIL_MIRROR: '1' });
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.log, /ERROR: content-latest rsync failed/);
  assert.equal(f.list(DBS).length, 1, 'only yesterday\'s set');
  assert.equal(f.list(SNAPS).length, 1);
});

test('⚠️ the database the SERVER uses is backed up: DATA_DIR from the environment or the systemd unit', (t) => {
  const f = fixture(t);
  // Secret encrypted the way the app does (lib/secretbox.js, key from DATA_DIR/certs/.jwt_secret).
  const box = (dataDir, op, arg) => {
    const r = spawnSync(process.execPath, ['-e', `const b = require(${JSON.stringify(path.join(ROOT, 'server', 'lib', 'secretbox.js'))}); process.stdout.write(String(b.${op}(process.argv[1])))`, arg], {
      encoding: 'utf8', env: { PATH: process.env.PATH, DATA_DIR: dataDir },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const enc = box(f.data, 'encrypt', 'live-secret');

  for (const [label, env] of [['environment', { DATA_DIR: f.data }], ['systemd unit', { UNIT_ENV: `NODE_ENV=production DATA_DIR=${f.data}` }]]) {
    fs.rmSync(f.backups, { recursive: true, force: true });
    const r = f.run(env);
    assert.equal(r.status, 0, `${label}\n${r.out}`);
    const [db] = f.list(DBS);
    assert.ok(db, r.out);
    assert.equal(markerOf(path.join(f.backups, db)), 'LIVE-DATA-DIR', `${label}: not the stale in-checkout database\n${r.out}`);
    assert.match(r.log, new RegExp(`db=${f.data.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/db/remote_display\\.db \\[DATA_DIR`), 'the log says which database and why');

    // Restore the set into a clean data folder (README steps) and read it back.
    const ts = db.replace(/^remote_display-/, '').replace(/\.db$/, '');
    const fresh = path.join(f.root, `restore-${label.replace(/\W/g, '')}`);
    fs.mkdirSync(path.join(fresh, 'db'), { recursive: true });
    fs.mkdirSync(path.join(fresh, 'certs'));
    fs.copyFileSync(path.join(f.backups, db), path.join(fresh, 'db', 'remote_display.db'));
    fs.copyFileSync(path.join(f.backups, `remote_display-${ts}.jwt_secret`), path.join(fresh, 'certs', '.jwt_secret'));
    fs.cpSync(path.join(f.backups, `content-${ts}`), path.join(fresh, 'uploads'), { recursive: true });
    assert.equal(markerOf(path.join(fresh, 'db', 'remote_display.db')), 'LIVE-DATA-DIR');
    assert.equal(fs.readFileSync(path.join(fresh, 'uploads', 'content', 'LIVE-DATA-DIR.mp4'), 'utf8'), 'media of LIVE-DATA-DIR');
    assert.equal(box(fresh, 'decrypt', enc), 'live-secret', `${label}: the restored key decrypts the saved secret`);
  }
});

test('explicit DB / UPLOADS / CERTS still win over DATA_DIR', (t) => {
  const f = fixture(t);
  const stale = path.join(f.app, 'server');
  const r = f.run({ DATA_DIR: f.data, DB: path.join(stale, 'db', 'remote_display.db'), UPLOADS: path.join(stale, 'uploads'), CERTS: path.join(stale, 'certs') });
  assert.equal(r.status, 0, r.out);
  assert.equal(markerOf(path.join(f.backups, f.list(DBS)[0])), 'STALE-CHECKOUT');
});

test('a server keyed by JWT_SECRET (no key file) is backed up, with the warning to keep that value', (t) => {
  const f = fixture(t);
  const r = f.run({ UNIT_ENV: `DATA_DIR=${f.data} JWT_SECRET=${'e'.repeat(64)}`, CERTS: path.join(f.root, 'no-certs') });
  assert.equal(r.status, 0, r.out);
  assert.match(r.log, /WARN: the server takes its key from JWT_SECRET \[JWT_SECRET \(unit screentinker\)\]/);
  assert.doesNotMatch(r.log, /e{64}/, 'the secret itself is never logged');
  assert.equal(f.list(DBS).length, 1);
  assert.equal(f.list(KEYS).length, 0);
});

test('⚠️ retention with a space in BACKUP_DIR prunes the old snapshots and nothing outside', (t) => {
  const f = fixture(t, { backupName: 'bk dir' });
  // The path before the space: the old `ls | xargs rm -rf` deleted exactly this.
  const canary = path.join(f.root, 'bk', 'keep-me');
  fs.mkdirSync(canary, { recursive: true });
  fs.writeFileSync(path.join(canary, 'CANARY'), 'x');
  for (const d of ['4 days ago', '3 days ago', '2 days ago', 'yesterday']) {
    const r = f.run({ ...f.live, DAILY_KEEP: '2', FAKE_DATE: `${d} 03:00` });
    assert.equal(r.status, 0, r.out);
  }
  assert.ok(fs.existsSync(path.join(canary, 'CANARY')), 'a folder outside BACKUP_DIR was deleted');
  assert.equal(f.list(SNAPS).length, 2, `DAILY_KEEP=2 keeps two snapshots: ${f.list(SNAPS)}`);
});

test('a run that finds another one going exits 75 and touches nothing', { skip: !HAS_FLOCK && 'no flock(1)' }, async (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.backups, { recursive: true });
  const lock = path.join(f.backups, '.backup.lock');
  const ready = path.join(f.root, 'locked');
  // Another run holds the lock (flock(1), the same lock backup.sh takes).
  // Its own process group: flock's child shell inherits the locked descriptor, so both must go.
  const holder = spawn('flock', [lock, 'sh', '-c', `touch '${ready}'; sleep 30`], { stdio: 'ignore', detached: true });
  const release = () => { try { process.kill(-holder.pid, 'SIGKILL'); } catch { /* gone */ } };
  t.after(release);
  for (let i = 0; i < 100 && !fs.existsSync(ready); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(fs.existsSync(ready), 'the lock holder started');
  const r = f.run(f.live);
  assert.equal(r.status, 75, r.out);
  assert.deepEqual([...f.list(DBS), ...f.list(SNAPS)], []);
  const gone = new Promise((r2) => holder.once('exit', r2));
  release();
  await gone;
  const again = f.run(f.live);
  assert.equal(again.status, 0, again.out);
  assert.equal(f.list(DBS).length, 1);
});

/*
 * V-2/V-3 follow-up (verifier, 3.4.1 review): systemd QUOTES an Environment= assignment that holds a
 * space, and server/.env is where `npm start` installs keep DATA_DIR. Both were missed and the stale
 * in-checkout database was backed up with exit 0.
 */
test('⚠️ a DATA_DIR with a space is read from the unit (quoted Environment= and EnvironmentFile=)', (t) => {
  const f = fixture(t, { dataName: 'data dir' });
  const cases = [
    ['Environment="DATA_DIR=..."', { UNIT_ENV: `NODE_ENV=production "DATA_DIR=${f.data}" SELF_HOSTED=true` }],
    ['EnvironmentFile with DATA_DIR="..."', (() => {
      const file = path.join(f.root, 'env file');
      fs.writeFileSync(file, `# settings\nPORT=3001\nDATA_DIR="${f.data}"\n`);
      return { UNIT_ENV_FILES: file };
    })()],
  ];
  for (const [label, env] of cases) {
    fs.rmSync(f.backups, { recursive: true, force: true });
    const r = f.run(env);
    assert.equal(r.status, 0, `${label}\n${r.out}`);
    const [db] = f.list(DBS);
    assert.equal(markerOf(path.join(f.backups, db)), 'LIVE-DATA-DIR', `${label}\n${r.out}`);
    assert.match(r.log, /\[DATA_DIR \(unit screentinker\)\]/, label);
  }
});

test('server/.env is used when `npm start` reads it, and a mismatch fails instead of guessing', (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.app, 'server', '.env'), `PORT=3001\nDATA_DIR=${f.data}   # data on the big disk\n`);
  // No unit (README quick start, pm2 running npm start): .env is in effect.
  let r = f.run({});
  assert.equal(r.status, 0, r.out);
  assert.equal(markerOf(path.join(f.backups, f.list(DBS)[0])), 'LIVE-DATA-DIR', r.out);
  assert.match(r.log, /\[DATA_DIR \(server\/\.env\)\]/);
  // A unit that starts the server through npm: in effect too.
  fs.rmSync(f.backups, { recursive: true, force: true });
  r = f.run({ UNIT_EXISTS: '1', UNIT_EXEC: '{ path=/usr/bin/npm ; argv[]=/usr/bin/npm start ; }' });
  assert.equal(r.status, 0, r.out);
  assert.equal(markerOf(path.join(f.backups, f.list(DBS)[0])), 'LIVE-DATA-DIR', r.out);
  // A unit that runs `node server.js` does not read .env, yet .env points at another real database:
  // which one the server uses cannot be told from here, so the run fails and publishes nothing.
  fs.rmSync(f.backups, { recursive: true, force: true });
  r = f.run({ UNIT_EXISTS: '1' });
  assert.equal(r.status, 1, r.out);
  assert.match(r.stderr, /cannot tell which database the server uses: server\/\.env sets DATA_DIR/);
  assert.deepEqual(f.list(DBS), []);
});

test('a unit whose DATA_DIR cannot be read fails loudly instead of backing up the in-checkout copy', (t) => {
  const f = fixture(t);
  // Unbalanced quoting: the value cannot be parsed, but the unit plainly sets DATA_DIR.
  const r = f.run({ UNIT_ENV: `NODE_ENV=production "DATA_DIR=${f.data}` });
  assert.equal(r.status, 1, r.out);
  assert.match(r.stderr, /the screentinker unit sets DATA_DIR, but its value could not be read/);
  assert.deepEqual(f.list(DBS), []);
});

test('V-8: retention prunes only its own database copies, never upgrade.sh\'s pre-upgrade copies', (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.backups, { recursive: true });
  const old = new Date(Date.now() - 60 * 86400 * 1000);
  const mine = path.join(f.backups, 'remote_display-20250101-030000.db');
  const upgrade = path.join(f.backups, 'remote_display-pre-v3.4.0-20250101-120000.db');
  for (const p of [mine, upgrade]) { fs.writeFileSync(p, 'x'); fs.utimesSync(p, old, old); }
  const r = f.run(f.live);
  assert.equal(r.status, 0, r.out);
  assert.equal(fs.existsSync(mine), false, 'an expired nightly copy is pruned');
  assert.equal(fs.existsSync(upgrade), true, 'the upgrade rollback copy is left to the operator');
});

/*
 * V-14 (verifier re-check, 3.4.1 review): the "fail instead of guessing" check matched DATA_DIR= as a
 * SUBSTRING, so a documented PLUGIN_DATA_DIR=, a commented-out `# DATA_DIR=` line or an empty
 * DATA_DIR= (unset to the server) made every nightly run of a plain in-checkout install exit 1.
 */
test('V-14: PLUGIN_DATA_DIR, a commented DATA_DIR and an empty DATA_DIR do not fail an in-checkout install', (t) => {
  const f = fixture(t);
  const envFile = path.join(f.root, 'screentinker.env');
  fs.writeFileSync(envFile, `# DATA_DIR=/var/lib/old-location\n  #DATA_DIR=/also/old\nPORT=3001\nDATA_DIR=\n`);
  const cases = [
    ['PLUGIN_DATA_DIR in Environment=', { UNIT_ENV: `NODE_ENV=production PLUGIN_DATA_DIR=${f.root}/plugin-data` }],
    ['commented and empty DATA_DIR in an EnvironmentFile', { UNIT_ENV_FILES: envFile }],
    ['empty DATA_DIR= in Environment=', { UNIT_ENV: 'NODE_ENV=production DATA_DIR=' }],
    ['quoted empty "DATA_DIR=" in Environment=', { UNIT_ENV: 'NODE_ENV=production "DATA_DIR="' }],
  ];
  for (const [label, env] of cases) {
    fs.rmSync(f.backups, { recursive: true, force: true });
    const r = f.run(env);
    assert.equal(r.status, 0, `${label}\n${r.out}`);
    assert.equal(markerOf(path.join(f.backups, f.list(DBS)[0])), 'STALE-CHECKOUT', `${label}: the in-checkout database is the server's`);
    assert.doesNotMatch(r.out, /cannot tell which database/, label);
  }
});

test('V-14 neighbours: plain unit DATA_DIR, no unit at all, and DATA_DIR in the environment only still exit 0', (t) => {
  const f = fixture(t);
  for (const [label, env, marker] of [
    ['plain unquoted unit DATA_DIR', { UNIT_ENV: `NODE_ENV=production DATA_DIR=${f.data}` }, 'LIVE-DATA-DIR'],
    ['no unit, no DATA_DIR', {}, 'STALE-CHECKOUT'],
    ['DATA_DIR in the environment only', { DATA_DIR: f.data }, 'LIVE-DATA-DIR'],
    ['unit without DATA_DIR', { UNIT_ENV: 'NODE_ENV=production PORT=3001' }, 'STALE-CHECKOUT'],
  ]) {
    fs.rmSync(f.backups, { recursive: true, force: true });
    const r = f.run(env);
    assert.equal(r.status, 0, `${label}\n${r.out}`);
    assert.equal(markerOf(path.join(f.backups, f.list(DBS)[0])), marker, label);
  }
});
