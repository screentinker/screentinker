'use strict';

/*
 * The Docker image runs the server as `screentinker` (1001:1001), not root. There is no USER line:
 * docker/entrypoint.sh starts as root, re-owns the state an earlier (root) image left behind, then
 * drops to 1001 with setpriv. These tests pin both halves: the Dockerfiles wire it up, and the
 * script's decisions (re-own or not, recurse or not, never follow a link, drop or just exec).
 *
 * The script is run for real under sh. Being root is faked with an `id` on PATH that answers 0, and
 * `chown` / `setpriv` are fakes that record their arguments, so nothing here needs root or Docker.
 * The real proof (an image built and booted on an empty and on a root-owned volume) is a manual
 * step recorded in the commit; this keeps the logic from regressing.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..');
const ENTRYPOINT = path.join(REPO, 'docker', 'entrypoint.sh');
const linux = process.platform === 'linux';

for (const name of ['Dockerfile', 'Dockerfile.embedded']) {
  test(`${name}: the server starts through the entrypoint that drops to an unprivileged user`, () => {
    const df = fs.readFileSync(path.join(REPO, name), 'utf8');
    assert.match(df, /useradd --system --uid 1001 --gid 1001 .*screentinker/, 'a fixed uid, so volumes keep one owner across rebuilds');
    assert.match(df, /^COPY --chmod=755 docker\/entrypoint\.sh \/usr\/local\/bin\/screentinker-entrypoint\.sh$/m);
    assert.match(df, /^ENTRYPOINT \["\/usr\/local\/bin\/screentinker-entrypoint\.sh"\]$/m);
    assert.match(df, /^CMD \["node", "server\.js"\]$/m);
    assert.match(df, /chown 1001:1001 \/data \/app\/server\/data/, 'a new named volume copies /data from the image, owner included');
    // The entrypoint is what drops privileges. A USER line would stop it re-owning old volumes, and
    // would make every derived image (the -av one) need `USER root` to apt-get.
    const runtime = df.slice(df.lastIndexOf('\nFROM '));
    assert.doesNotMatch(runtime, /^USER /m);
    // Ordered: the entrypoint and CMD are the last word in the image.
    assert.ok(runtime.indexOf('ENTRYPOINT') > runtime.indexOf('useradd --system --uid 1001'));
  });
}

test('the entrypoint is in the build context and is plain POSIX sh', () => {
  const src = fs.readFileSync(ENTRYPOINT, 'utf8');
  assert.match(src, /^#!\/bin\/sh\n/);
  const ignore = fs.readFileSync(path.join(REPO, '.dockerignore'), 'utf8');
  assert.doesNotMatch(ignore, /^docker\/?$/m, 'docker/ must reach the build context');
  assert.equal(spawnSync('sh', ['-n', ENTRYPOINT]).status, 0, 'sh -n');
  assert.match(src, /exec setpriv --reuid="\$U" --regid="\$G" --clear-groups --no-new-privs -- "\$@"/);
});

/* A fake root: `id -u` says 0, chown and setpriv only record what they were asked. */
function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-entry-'));
  const bin = path.join(dir, 'bin');
  const log = path.join(dir, 'calls.log');
  fs.mkdirSync(bin);
  const fake = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  fake('id', `if [ "$1" = -u ]; then echo "\${FAKE_UID:-0}"; else exec /usr/bin/id "$@"; fi`);
  fake('chown', `printf 'chown %s\\n' "$*" >> "${log}"`);
  fake('setpriv', `printf 'setpriv %s HOME=%s\\n' "$*" "$HOME" >> "${log}"`);
  const data = path.join(dir, 'data');
  fs.mkdirSync(path.join(data, 'db'), { recursive: true });
  fs.mkdirSync(path.join(data, 'uploads', 'content'), { recursive: true });
  fs.writeFileSync(path.join(data, 'db', 'remote_display.db'), '');
  fs.writeFileSync(path.join(data, 'uploads', 'content', 'deep.mp4'), '');
  const run = (env = {}, args = ['node', 'server.js']) => {
    const r = spawnSync('sh', [ENTRYPOINT, ...args], {
      encoding: 'utf8',
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: '/root', DATA_DIR: data, ...(T === 1001 ? {} : { ST_UID: String(T), ST_GID: String(T) }), ...env },
    });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
    fs.rmSync(log, { force: true });
    return { ...r, calls };
  };
  return { dir, data, run, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const me = linux ? { uid: process.getuid(), gid: process.getgid() } : null;
// The uid the "as root" tests expect the server to run as. The temporary volume is owned by whoever
// runs the test, and GitHub's runner user IS uid 1001, the image's default, so there the volume would
// already look right. Then target another uid (ST_UID/ST_GID, passed by the harness) to keep it
// "owned by someone else".
const T = me && me.uid === 1001 ? 4242 : 1001;

test('as root, a volume owned by someone else is re-owned recursively, then the server runs as 1001', { skip: !linux }, (t) => {
  const h = harness(); t.after(h.cleanup);
  const id = T;
  const r = h.run();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.calls.includes(`chown -h ${id}:${id} ${h.data}`), r.calls.join('\n'));
  const chowns = r.calls.filter((c) => c.startsWith('chown'));
  assert.ok(!chowns.some((c) => / -R /.test(c)), 'no chown -R: it would re-own hard links at any depth');
  for (const p of ['db', 'db/remote_display.db', 'uploads/content', 'uploads/content/deep.mp4']) {
    assert.ok(chowns.some((c) => c.startsWith(`chown -h ${id}:${id} `) && c.split(' ').includes(path.join(h.data, p))), `${p} re-owned, entry by entry:\n${chowns.join('\n')}`);
  }
  const sp = r.calls.find((c) => c.startsWith('setpriv '));
  assert.equal(sp, `setpriv --reuid=${id} --regid=${id} --clear-groups --no-new-privs -- node server.js HOME=` + (fs.existsSync('/home/screentinker') ? '/home/screentinker' : '/tmp'));
  assert.match(r.stderr, /re-owning/);
});

test('as root, a volume that is already right is not walked and nothing is chowned', { skip: !linux }, (t) => {
  const h = harness(); t.after(h.cleanup);
  const r = h.run({ ST_UID: String(me.uid), ST_GID: String(me.gid) });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls.filter((c) => c.startsWith('chown')), [], 'a correct big volume costs one stat, not a walk');
  assert.ok(r.calls.some((c) => c.startsWith(`setpriv --reuid=${me.uid} --regid=${me.gid} `)));
});

test('below a correct top, a wrong file or directory in the first two levels is re-owned, deeper ones are left', { skip: !linux }, (t) => {
  /* Needs a second group to make "wrong" without root: the top is put in it, everything else keeps
   * the primary group. */
  const h = harness(); t.after(h.cleanup);
  const other = (spawnSync('id', ['-G'], { encoding: 'utf8' }).stdout || '').trim().split(/\s+/).map(Number).find((g) => g !== me.gid);
  if (other === undefined || spawnSync('chgrp', [String(other), h.data]).status !== 0) { t.skip('no second group to chgrp to'); return; }
  const outside = path.join(h.dir, 'outside-secret');
  fs.writeFileSync(outside, 'x');
  fs.symlinkSync(outside, path.join(h.data, 'evil'));          // depth 1: a link the app user could plant
  fs.writeFileSync(path.join(h.data, 'loose.db'), '');          // depth 1: a file a root `docker exec` left
  const r = h.run({ ST_UID: String(me.uid), ST_GID: String(other) });
  assert.equal(r.status, 0, r.stderr);
  const chowns = r.calls.filter((c) => c.startsWith('chown'));
  const want = `${me.uid}:${other}`;
  // depth 1 directories: walked in full, entry by entry (never chown -R)
  assert.ok(!chowns.some((c) => / -R /.test(c)), chowns.join('\n'));
  for (const p of ['db', 'db/remote_display.db', 'uploads', 'uploads/content/deep.mp4']) {
    assert.ok(chowns.some((c) => c.startsWith(`chown -h ${want} `) && c.split(' ').includes(path.join(h.data, p))), `${p}:\n${chowns.join('\n')}`);
  }
  assert.ok(chowns.some((c) => c === `chown -h ${want} ${path.join(h.data, 'loose.db')}`), chowns.join('\n'));
  assert.ok(!chowns.some((c) => c.split(' ').includes(h.data)), 'the top itself is right, so it is not walked');
  assert.ok(!chowns.some((c) => c.split(' ').includes(path.join(h.data, 'evil')) || c.split(' ').includes(outside)), 'a symlink is never handed to chown');
});

test('a directory override that is a symlink is skipped, and the recursive chown never dereferences', { skip: !linux }, (t) => {
  const h = harness(); t.after(h.cleanup);
  const elsewhere = path.join(h.dir, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(h.dir, 'uploads-link'));
  const r = h.run({ UPLOADS_DIR: path.join(h.dir, 'uploads-link') });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.calls.some((c) => c.includes('uploads-link') || c.includes(elsewhere)), r.calls.join('\n'));
  assert.ok(r.calls.includes(`chown -h ${T}:${T} ${h.data}`));
  assert.ok(!r.calls.some((c) => / -R /.test(c)));
});

/* ops-6: chown -R re-owned every file in a wrong-owned tree whatever its link count, so a hard link
 * planted in /data to a root file outside it was handed to the app user. */
test('a hard-linked file is never re-owned, at any depth, and is named in the log', { skip: !linux }, (t) => {
  const h = harness(); t.after(h.cleanup);
  const out1 = path.join(h.dir, 'outside1'), out2 = path.join(h.dir, 'outside2');
  fs.writeFileSync(out1, 'x'); fs.writeFileSync(out2, 'y');
  fs.mkdirSync(path.join(h.data, 'uploads', 'sub', 'deeper'), { recursive: true });
  fs.linkSync(out1, path.join(h.data, 'uploads', 'sub', 'deeper', 'hl'));
  fs.linkSync(out2, path.join(h.data, 'hardlink_top'));
  const r = h.run();
  assert.equal(r.status, 0, r.stderr);
  const chowns = r.calls.filter((c) => c.startsWith('chown'));
  assert.ok(!chowns.some((c) => c.includes('hardlink_top') || c.split(' ').includes(path.join(h.data, 'uploads', 'sub', 'deeper', 'hl')) || c.includes(out1) || c.includes(out2)), chowns.join('\n'));
  assert.ok(chowns.some((c) => c.split(' ').includes(path.join(h.data, 'uploads', 'sub', 'deeper'))), 'the folders around them still are');
  assert.match(r.stderr, /left alone \(more than one hard link\): .*hardlink_top/);
  assert.match(r.stderr, /left alone \(more than one hard link\): .*deeper\/hl/);
});

test('below a correct top, a hard link inside a wrong-owned folder is still left alone', { skip: !linux }, (t) => {
  const h = harness(); t.after(h.cleanup);
  const other = (spawnSync('id', ['-G'], { encoding: 'utf8' }).stdout || '').trim().split(/\s+/).map(Number).find((g) => g !== me.gid);
  if (other === undefined || spawnSync('chgrp', [String(other), h.data]).status !== 0) { t.skip('no second group to chgrp to'); return; }
  const out1 = path.join(h.dir, 'outside1');
  fs.writeFileSync(out1, 'x');
  fs.mkdirSync(path.join(h.data, 'uploads', 'sub'), { recursive: true });
  fs.linkSync(out1, path.join(h.data, 'uploads', 'sub', 'hl'));
  fs.linkSync(out1, path.join(h.data, 'top_hl'));
  const r = h.run({ ST_UID: String(me.uid), ST_GID: String(other) });
  assert.equal(r.status, 0, r.stderr);
  const chowns = r.calls.filter((c) => c.startsWith('chown'));
  assert.ok(chowns.some((c) => c.split(' ').includes(path.join(h.data, 'uploads', 'sub'))), chowns.join('\n'));
  // Whole paths, not the letters "hl": the random temp folder name can contain those.
  for (const p of [path.join(h.data, 'uploads', 'sub', 'hl'), path.join(h.data, 'top_hl'), out1]) {
    assert.ok(!chowns.some((c) => c.split(' ').includes(p)), `${p}:\n${chowns.join('\n')}`);
  }
});

/* ops-7: a read-only file in /data (the documented ScreenTinker.apk:ro mount) made the first start
 * after an upgrade warn that the server might not be able to write /data. Not writable here is
 * simulated with the file's mode (the test does not run as root). */
test('a read-only entry is skipped without a warning', { skip: !linux || process.getuid() === 0 }, (t) => {
  const h = harness(); t.after(() => { try { fs.chmodSync(path.join(h.data, 'ScreenTinker.apk'), 0o644); } catch { /* */ } h.cleanup(); });
  const apk = path.join(h.data, 'ScreenTinker.apk');
  fs.writeFileSync(apk, 'apk');
  fs.chmodSync(apk, 0o444);
  // The fake chown fails for that file, the way chown on a read-only mount does (EROFS), and so
  // does a recursive one, which would reach it.
  fs.writeFileSync(path.join(h.dir, 'bin', 'chown'), `#!/bin/sh\nprintf 'chown %s\\n' "$*" >> "${path.join(h.dir, 'calls.log')}"\ncase "$*" in *ScreenTinker.apk*|-R*) exit 1 ;; esac\n`, { mode: 0o755 });
  const r = h.run();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.calls.some((c) => c.includes('ScreenTinker.apk')), r.calls.join('\n'));
  assert.doesNotMatch(r.stderr, /could not re-own/);
  assert.match(r.stderr, /re-owning/);
});

/* ops-4: with ST_UID=0 the -av image runs its browser as st-render, which could read the database
 * and uploads (0755 folders). Other users now get no access to the data folders. */
test('ST_UID=0 removes other users\' access to the data folders, and changes no owner', { skip: !linux }, (t) => {
  const h = harness(); t.after(h.cleanup);
  const up = path.join(h.dir, 'uploads-elsewhere');
  fs.mkdirSync(up, { mode: 0o755 });
  fs.chmodSync(h.data, 0o755); fs.chmodSync(up, 0o755);
  const r = h.run({ ST_UID: '0', UPLOADS_DIR: up }, ['sh', '-c', 'echo ran']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, [], 'no chown, no setpriv');
  assert.equal(fs.statSync(h.data).mode & 0o007, 0, 'the data folder');
  assert.equal(fs.statSync(up).mode & 0o007, 0, 'an UPLOADS_DIR outside it');
  assert.equal(fs.statSync(h.data).mode & 0o770, 0o750 & 0o770, 'owner and group keep theirs');
});

test('a filesystem that refuses chown at the top is not walked', { skip: !linux }, (t) => {
  const h = harness(); t.after(h.cleanup);
  fs.writeFileSync(path.join(h.dir, 'bin', 'chown'), `#!/bin/sh\nprintf 'chown %s\\n' "$*" >> "${path.join(h.dir, 'calls.log')}"\nexit 1\n`, { mode: 0o755 });
  const r = h.run();
  assert.equal(r.status, 0, 'never fails the start');
  assert.deepEqual(r.calls.filter((c) => c.startsWith('chown')), [`chown -h ${T}:${T} ${h.data}`]);
  assert.match(r.stderr, /refuses chown/);
  assert.ok(r.calls.some((c) => c.startsWith('setpriv ')));
});

test('started as a non-root user, it changes nothing and execs the command', { skip: !linux || process.getuid() === 0 }, (t) => {
  const h = harness(); t.after(h.cleanup);
  const r = h.run({ FAKE_UID: String(me.uid) }, ['sh', '-c', 'echo "ran $HOME"']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, [], 'no chown, no setpriv');
  assert.equal(r.stdout.trim(), 'ran /tmp', 'an unwritable HOME (/root) is replaced');
});

test('ST_UID=0 keeps running as root on purpose: no repair, no drop', { skip: !linux }, (t) => {
  const h = harness(); t.after(h.cleanup);
  const r = h.run({ ST_UID: '0' }, ['sh', '-c', 'echo ran']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, []);
  assert.equal(r.stdout.trim(), 'ran');
});

test('a non-numeric ST_UID is refused rather than passed to chown', { skip: !linux }, (t) => {
  const h = harness(); t.after(h.cleanup);
  const r = h.run({ ST_UID: 'root' });
  assert.equal(r.status, 64);
  assert.deepEqual(r.calls, []);
});
