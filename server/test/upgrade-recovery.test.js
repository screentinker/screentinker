'use strict';

/*
 * scripts/upgrade.sh when the dependency install fails, run for real against a throwaway checkout
 * with two release tags, a local origin, and stubs for npm, systemctl, sudo and curl.
 *
 * ⚠️ Why (3.4.1 release review): `npm ci` replaces node_modules before it installs. When it died part
 * way (a registry timeout), the script stopped with the NEW release checked out over a half tree: the
 * old process kept serving from memory, and the next restart, whatever caused it, could not find
 * express. The history got two "failed" lines for the one attempt (set -E ran the ERR trap in the
 * subshell too), and a retry recorded the half-installed release as where it came from. The
 * native-driver rollback re-ran npm ci for the old release, which needs the same network that just
 * failed, and recorded "rolled_back" over a half tree when it did.
 *
 * The fix keeps the running release's tree aside until the new one is proven, and puts code and
 * tree back together on any failure before the restart.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'upgrade.sh');

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function stub(bin, name, body) {
  const p = path.join(bin, name);
  fs.writeFileSync(p, `#!/bin/bash\n${body}\n`);
  fs.chmodSync(p, 0o755);
}

/*
 * v1.0.0 is installed: its node_modules holds TREE=v1. v2.0.0 is the target; with `driver` its
 * package.json declares better-sqlite3, so the script probes the driver after the install.
 * npm's behaviour per `npm ci` call comes from a plan (one mode per call, the last repeats):
 *   ok       the v2 tree arrives complete (with a loadable better-sqlite3 when `driver`)
 *   partial  the v2 tree arrives part way, then the network fails (exit 1)
 *   nodriver the install "succeeds" but better-sqlite3 is missing (npm dropping a failed native build)
 *   killed   part way, then the upgrade script itself is killed (SIGKILL, like a power cut)
 */
function setup(t, { driver = false, sameVersion = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'st-upgrade-rec-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const origin = path.join(root, 'origin.git');
  const app = path.join(root, 'app');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(app, 'server'), { recursive: true });
  fs.writeFileSync(path.join(app, '.gitignore'), 'node_modules/\nnode_modules.pre-upgrade/\nbackups/\n.upgrade-in-progress\n');
  fs.writeFileSync(path.join(app, 'server', 'package.json'), '{"name":"t","version":"1.0.0"}\n');
  fs.writeFileSync(path.join(app, 'server', 'server.js'), '// v1\n');
  fs.writeFileSync(path.join(app, 'VERSION'), '1.0.0\n');
  // A lockfile, so the script can tell a whole tree (express installed) from a half one.
  fs.writeFileSync(path.join(app, 'server', 'package-lock.json'),
    JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/express': { version: '5.0.0' } } }));
  git(app, 'init', '-q');
  git(app, 'add', '.');
  git(app, 'commit', '-qm', 'v1');
  git(app, 'tag', 'v1.0.0');
  const deps = driver ? ',"dependencies":{"better-sqlite3":"*"}' : '';
  fs.writeFileSync(path.join(app, 'server', 'package.json'), `{"name":"t","version":"2.0.0"${deps}}\n`);
  fs.writeFileSync(path.join(app, 'server', 'server.js'), '// v2\n');
  // sameVersion: tags that do not bump VERSION (V-13), so .last-boot-version cannot tell them apart.
  fs.writeFileSync(path.join(app, 'VERSION'), sameVersion ? '1.0.0\n' : '2.0.0\n');
  git(app, 'commit', '-qam', 'v2');
  git(app, 'tag', 'v2.0.0');
  // A later release, for an install that moved on through another path (the dashboard updater).
  fs.writeFileSync(path.join(app, 'server', 'server.js'), '// v3\n');
  fs.writeFileSync(path.join(app, 'VERSION'), sameVersion ? '1.0.0\n' : '3.0.0\n');
  git(app, 'commit', '-qam', 'v3');
  git(app, 'tag', 'v3.0.0');
  git(app, 'checkout', '-q', 'v1.0.0');
  git(root, 'clone', '-q', '--bare', app, origin);
  git(app, 'remote', 'add', 'origin', origin);
  // The running release's dependency tree.
  const nm = path.join(app, 'server', 'node_modules');
  fs.mkdirSync(path.join(nm, 'express'), { recursive: true });
  fs.writeFileSync(path.join(nm, 'express', 'package.json'), '{}');
  fs.writeFileSync(path.join(nm, 'TREE'), 'v1');

  const log = path.join(root, 'calls.log');
  const plan = path.join(root, 'npm-plan');
  const realDriver = path.join(__dirname, '..', 'node_modules', 'better-sqlite3');
  stub(bin, 'npm', `echo "npm $*" >> '${log}'
[ "$1" = ci ] || exit 0
mode="$(head -1 '${plan}')"; [ "$(wc -l < '${plan}')" -gt 1 ] && sed -i 1d '${plan}'
rm -rf node_modules; mkdir -p node_modules
echo v2 > node_modules/TREE
case "$mode" in
  ok) mkdir -p node_modules/express; echo '{}' > node_modules/express/package.json; ${driver ? `ln -s '${realDriver}' node_modules/better-sqlite3;` : ''} exit 0 ;;
  nodriver) mkdir -p node_modules/express; echo '{}' > node_modules/express/package.json; exit 0 ;;
  partial) echo "npm error code ETIMEDOUT" >&2; exit 1 ;;
  killed) p=$PPID; kill_list=""
    while [ -n "$p" ] && [ "$p" -gt 1 ]; do
      # only "bash <path>/upgrade.sh ...": the script and its own subshells, never a shell that merely names it
      a0="$(tr '\\0' '\\n' < /proc/$p/cmdline 2>/dev/null | sed -n 1p)"; a1="$(tr '\\0' '\\n' < /proc/$p/cmdline 2>/dev/null | sed -n 2p)"
      case "$a0:$a1" in *bash:*/scripts/upgrade.sh) kill_list="$kill_list $p" ;; esac
      p="$(ps -o ppid= -p "$p" | tr -d ' ')"
    done
    kill -9 $kill_list; exit 137 ;;
esac`);
  stub(bin, 'sudo', `echo "sudo $*" >> '${log}'; exit 1`);
  stub(bin, 'systemctl', `echo "systemctl $*" >> '${log}'
case "$1" in show) exit 0 ;; is-active) exit 3 ;; *) exit 1 ;; esac`);
  stub(bin, 'curl', `echo '{"version":"2.0.0"}'`);

  const run = (...modes) => {
    fs.writeFileSync(plan, `${modes.join('\n')}\n`);
    fs.writeFileSync(log, '');
    const r = spawnSync('bash', [SCRIPT, 'v2.0.0'], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: root, APP_DIR: app, STATUS_URL: 'http://stub/api/status', SERVICE_NAME: 'st-test-no-such-unit',
        RESTART_CMD: `echo restart >> '${log}'`, UPGRADE_SKIP_PLAYERS: '1', ST_SKIP_TOOLCHAIN_CHECK: '1',
        GIT_CONFIG_NOSYSTEM: '1',
      },
    });
    return { ...r, out: r.stdout + r.stderr, calls: fs.readFileSync(log, 'utf8') };
  };
  const head = () => git(app, 'describe', '--tags').trim();
  const tree = () => { try { return fs.readFileSync(path.join(nm, 'TREE'), 'utf8').trim(); } catch { return 'none'; } };
  const history = () => {
    const f = path.join(app, 'backups', 'upgrade-history.jsonl');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  };
  const leftovers = () => fs.readdirSync(path.join(app, 'server')).filter((n) => n.startsWith('node_modules.')).sort();
  // What the server leaves when a release boots on the database (lib/upgrade-snapshot.js).
  const booted = (version) => {
    fs.mkdirSync(path.join(app, 'server', 'db'), { recursive: true });
    fs.writeFileSync(path.join(app, 'server', 'db', '.last-boot-version'), `${version}\n`);
  };
  const setTree = (v) => { fs.rmSync(nm, { recursive: true, force: true }); fs.mkdirSync(path.join(nm, 'express'), { recursive: true }); fs.writeFileSync(path.join(nm, 'express', 'package.json'), '{}'); fs.writeFileSync(path.join(nm, 'TREE'), v); };
  return { app, run, head, tree, history, leftovers, booted, setTree };
}

test('⚠️ npm ci failing part way puts the previous release AND its dependencies back, recorded once', (t) => {
  const s = setup(t);
  const r = s.run('partial');
  assert.notEqual(r.status, 0, r.out);
  assert.equal(s.head(), 'v1.0.0', `the previous release is checked out again\n${r.out}`);
  assert.equal(s.tree(), 'v1', 'and its dependency tree is back, so a restart runs what ran before');
  assert.ok(fs.existsSync(path.join(s.app, 'server', 'node_modules', 'express')));
  assert.deepEqual(s.leftovers(), []);
  assert.doesNotMatch(r.calls, /^restart$/m, 'not restarted');
  const h = s.history();
  assert.equal(h.length, 1, `one terminal result for one attempt: ${JSON.stringify(h)}`);
  assert.equal(h[0].result, 'rolled_back');
  assert.match(h[0].detail, /npm ci/);
  assert.equal((r.out.match(/the upgrade stopped while/g) || []).length, 1, `reported once\n${r.out}`);

  // A retry, with the network back, starts from the release that was really running.
  const again = s.run('ok');
  assert.equal(again.status, 0, again.out);
  assert.equal(s.head(), 'v2.0.0');
  assert.equal(s.tree(), 'v2');
  assert.deepEqual(s.leftovers(), [], 'the saved tree is dropped once the new one is final');
  const last = s.history().at(-1);
  assert.equal(last.result, 'done');
  assert.equal(last.from, 'v1.0.0', 'the retry records where it really came from');
});

test('⚠️ a driver that will not load rolls back without a second npm ci (no network needed)', (t) => {
  const s = setup(t, { driver: true });
  // Any npm ci after the first fails, as it would on a host whose registry just went away.
  const r = s.run('nodriver', 'partial');
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.out, /better-sqlite3 is missing or will not load/);
  assert.equal(s.head(), 'v1.0.0');
  assert.equal(s.tree(), 'v1', `the previous tree is back, not a half one\n${r.out}`);
  assert.equal((r.calls.match(/^npm ci/gm) || []).length, 1, r.calls);
  const h = s.history();
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.equal(h[0].result, 'rolled_back');
});

test('a driver that loads: the upgrade completes and restarts once', (t) => {
  const s = setup(t, { driver: true });
  const r = s.run('ok');
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /Database driver loads/);
  assert.equal(s.head(), 'v2.0.0');
  assert.equal(s.tree(), 'v2');
  assert.deepEqual(s.leftovers(), []);
  assert.equal((r.calls.match(/^restart$/gm) || []).length, 1);
  assert.deepEqual(s.history().map((x) => x.result), ['done']);
});

test('⚠️ after an upgrade killed mid-install, the next run goes back to the saved release first', { skip: !fs.existsSync('/proc/self/cmdline') && 'needs /proc to find the script to kill' }, (t) => {
  const s = setup(t);
  const killed = s.run('killed');
  assert.notEqual(killed.status, 0, killed.out);
  assert.equal(s.head(), 'v2.0.0', 'killed before it could put anything back');
  assert.deepEqual(s.leftovers(), ['node_modules.pre-upgrade', 'node_modules.pre-upgrade.from'], `the saved tree is all that is left of v1\n${killed.out}`);
  // The next run fails its install too: it must still end on the release that was running before
  // the killed one, with that release's tree, not on the half tree the kill left.
  const r = s.run('partial');
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.out, /An earlier upgrade was interrupted: putting \S+ and its dependencies back first/);
  assert.equal(s.head(), 'v1.0.0', r.out);
  assert.equal(s.tree(), 'v1', r.out);
  assert.deepEqual(s.leftovers(), []);
  const ok = s.run('ok');
  assert.equal(ok.status, 0, ok.out);
  assert.equal(s.head(), 'v2.0.0');
  assert.equal(s.history().at(-1).from, 'v1.0.0');
});

/*
 * ⚠️ V-2 (verifier, 3.4.1 review): the saved tree belongs to ONE attempt. A leftover from a killed run
 * was put back by a LATER run even after the install had moved on, leaving an older release on a
 * database the newer one had migrated, recorded as rolled_back.
 */
const PROC = !fs.existsSync('/proc/self/cmdline') && 'needs /proc to find the script to kill';

test('⚠️ a leftover tree is discarded, not restored, once the killed release was fixed by hand and booted', { skip: PROC }, (t) => {
  const s = setup(t);
  assert.notEqual(s.run('killed').status, 0);
  // The operator finishes v2.0.0 by hand (npm ci) and starts it: v2.0.0 boots on the database.
  s.setTree('v2-by-hand');
  s.booted('2.0.0');
  const r = s.run('partial');
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.out, /Discarding \S+node_modules\.pre-upgrade, left by an interrupted upgrade/);
  assert.doesNotMatch(r.out, /putting \S+ and its dependencies back first/);
  assert.equal(s.head(), 'v2.0.0', `never back to the release before the database moved on\n${r.out}`);
  assert.equal(s.tree(), 'v2-by-hand', 'the running release keeps its own tree');
  assert.deepEqual(s.leftovers(), []);
  const last = s.history().at(-1);
  assert.equal(last.result, 'rolled_back');
  assert.equal(last.from, 'v2.0.0');
});

test('⚠️ a leftover tree is discarded once the install moved to another release (dashboard updater)', { skip: PROC }, (t) => {
  const s = setup(t);
  assert.notEqual(s.run('killed').status, 0);
  // The dashboard updater (st-updater.sh, which knows nothing of the saved tree) installs v3.0.0.
  git(s.app, 'checkout', '-q', 'v3.0.0');
  s.setTree('v3');
  s.booted('3.0.0');
  const r = s.run('partial');
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.out, /Discarding/);
  assert.equal(s.head(), 'v3.0.0', r.out);
  assert.equal(s.tree(), 'v3');
  assert.deepEqual(s.leftovers(), []);
});

test('the saved tree\'s record sits beside it, so a symlinked node_modules is not written into', { skip: PROC }, (t) => {
  const s = setup(t);
  const nm = path.join(s.app, 'server', 'node_modules');
  const real = path.join(path.dirname(s.app), 'shared-node_modules');
  fs.renameSync(nm, real);
  fs.symlinkSync(real, nm);
  assert.notEqual(s.run('killed').status, 0);
  assert.deepEqual(fs.readdirSync(real).sort(), ['TREE', 'express'], 'killed mid-install: nothing written into the link target');
  const r = s.run('partial');
  assert.notEqual(r.status, 0, r.out);
  assert.equal(fs.lstatSync(nm).isSymbolicLink(), true, 'the symlink is put back as it was');
  assert.equal(s.tree(), 'v1');
  assert.deepEqual(fs.readdirSync(real).sort(), ['TREE', 'express'], 'nothing written into the link target');
});

/*
 * ⚠️ V-13 (verifier re-check): with tags that do not bump VERSION, the boot record cannot show whether
 * the target started, and the killed attempt's own saved tree was discarded as "moved on". The run
 * then saved the HALF tree as its previous one, and a failing retry left a server that could not
 * start (express missing), recorded as rolled_back. Whether the tree in place is whole decides now.
 */
test('⚠️ V-13: same-VERSION tags: after a kill, the next run restores the saved tree, never the half one', { skip: PROC }, (t) => {
  const s = setup(t, { sameVersion: true });
  s.booted('1.0.0');   // the running release has started on this database, as on any real install
  assert.notEqual(s.run('killed').status, 0);
  assert.equal(s.head(), 'v2.0.0');
  const r = s.run('partial');
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.out, /An earlier upgrade was interrupted: putting \S+ and its dependencies back first/, r.out);
  assert.doesNotMatch(r.out, /Discarding/);
  assert.equal(s.head(), 'v1.0.0', r.out);
  assert.equal(s.tree(), 'v1', 'the whole v1 tree, not the half one the kill left');
  assert.ok(fs.existsSync(path.join(s.app, 'server', 'node_modules', 'express', 'package.json')));
  assert.deepEqual(s.leftovers(), []);
  const last = s.history().at(-1);
  assert.equal(last.result, 'rolled_back');
  assert.equal(last.from, 'v1.0.0');
  const ok = s.run('ok');
  assert.equal(ok.status, 0, ok.out);
  assert.equal(s.head(), 'v2.0.0');
  assert.equal(s.tree(), 'v2');
});

test('V-13 neighbour: same-VERSION tags, the killed release finished by hand: its whole tree is kept', { skip: PROC }, (t) => {
  const s = setup(t, { sameVersion: true });
  s.booted('1.0.0');   // the running release has started on this database, as on any real install
  assert.notEqual(s.run('killed').status, 0);
  s.setTree('v2-by-hand');   // npm ci by hand at v2.0.0; same VERSION, so no new boot record
  const r = s.run('partial');
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.out, /Discarding \S+node_modules\.pre-upgrade, left by an interrupted upgrade: the install has moved on since\n\s+\(the dependencies of the release in place were installed since\)/);
  assert.equal(s.head(), 'v2.0.0', r.out);
  assert.equal(s.tree(), 'v2-by-hand');
  assert.deepEqual(s.leftovers(), []);
});
