'use strict';

/*
 * #634 — every way of installing a server ships the native Raspberry Pi player.
 *
 * `raspberry-pi-setup.sh --native <server>` installs the .deb from <server>/download/pi, so a Pi
 * always runs the build that matches its server. But the .deb is not in git (native/dist/ is
 * ignored) and no install path built it: a self-hosted server answered 404, and the setup script
 * blamed the server version ("is the server 2.3 or later?") on a 2.6.2 server. These guards keep
 * each path building it; the last test builds the package for real in a scratch copy.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const VERSION = read('VERSION').trim();

test('the Docker image builds the package and puts it where /download/pi looks', () => {
  const df = read('Dockerfile');
  assert.match(df, /AS pi-deb\b/, 'a pi-deb build stage');
  assert.match(df, /RUN [^\n]*native\/packaging\/linux\/build-deb\.sh/, 'the stage runs build-deb.sh');
  assert.match(df, /COPY --from=pi-deb \/build\/native\/dist\/ \/app\/native\/dist\//);
  // lib/package-cache.js resolves <repo>/native/dist from server/lib; in the image that is /app.
  assert.equal(path.posix.join('/app/server/lib', '..', '..', 'native', 'dist'), '/app/native/dist');
  const ignore = read('.dockerignore').split('\n').map((l) => l.trim());
  for (const p of ['native', 'native/', 'shared', 'shared/', 'VERSION']) {
    assert.ok(!ignore.includes(p), `.dockerignore must not drop ${p}: the stage copies it`);
  }
});

test('upgrade.sh builds it for the release it checked out, after npm ci, and never fails on it', () => {
  const s = read('scripts/upgrade.sh');
  const npm = s.indexOf('( cd server && npm ci --omit=dev )');
  const build = s.indexOf('sh scripts/lib/player-packages.sh build || true');
  const restart = s.indexOf('STEP="restarting the server"');
  assert.ok(npm > 0 && build > npm && restart > build, 'npm ci, then the package, then the restart');
  // #1171: the build itself lives in the script the dashboard updater runs too.
  const lib = read('scripts/lib/player-packages.sh');
  const fn = lib.slice(lib.indexOf('build_pi() {'), lib.indexOf('\n}\n', lib.indexOf('build_pi() {')));
  assert.match(fn, /native\/packaging\/linux\/build-deb\.sh/);
  assert.match(fn, /command -v dpkg-deb/, 'skipped, with a note, where dpkg-deb is missing');
  assert.doesNotMatch(fn, /\bexit\b/, 'a server upgrade must not fail on the Pi package');
});

test('a fresh Debian install builds it too', () => {
  const s = read('scripts/debian-13-setup.sh');
  const npm = s.indexOf('npm ci --omit=dev');
  const build = s.indexOf('native/packaging/linux/build-deb.sh');
  const chown = s.indexOf('chown -R "$RUNTIME_USER"', npm);
  assert.ok(npm > 0 && build > npm && chown > build, 'built before the checkout is handed to the runtime user');
});

test('finalize bundles it in the release tarball and attaches it to the release', () => {
  const s = read('scripts/finalize-release.sh');
  assert.match(s, /PI_DEB="native\/dist\/screentinker-pi_\$\{VERSION\}_all\.deb"/);
  assert.match(s, /native\/packaging\/linux\/build-deb\.sh "\$VERSION"/);
  assert.match(s, /ScreenTinker\.wgt "\$PI_DEB"\n/, 'in the tar list');
  assert.match(s, /gh release upload "\$TAG" [^\n]*"\$PI_DEB" --clobber/, 'and uploaded');
});

test('the setup script says what a 404 means instead of blaming the server version', () => {
  const s = read('scripts/raspberry-pi-setup.sh');
  assert.doesNotMatch(s, /is the server 2\.3 or later/);
  assert.match(s, /\$PI_HTTP" = 404/);
  assert.match(s, /does not host the native Raspberry Pi player/);
  assert.match(s, /without --native for the browser player/);
});

const haveTools = ['dpkg-deb', 'rsync'].every((t) => spawnSync('sh', ['-c', `command -v ${t}`]).status === 0);

test('build-deb.sh produces screentinker-pi_<VERSION>_all.deb', { skip: !haveTools && 'needs dpkg-deb and rsync' }, () => {
  // A scratch copy of exactly what the Docker stage copies, so the checkout's native/dist is untouched.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-pi-deb-'));
  try {
    fs.cpSync(path.join(REPO, 'native'), path.join(tmp, 'native'), {
      recursive: true, filter: (src) => !/[\\/](dist|__pycache__|\.venv)([\\/]|$)/.test(src),
    });
    fs.mkdirSync(path.join(tmp, 'shared'));
    fs.cpSync(path.join(REPO, 'shared', 'Transitions'), path.join(tmp, 'shared', 'Transitions'), { recursive: true });
    fs.copyFileSync(path.join(REPO, 'VERSION'), path.join(tmp, 'VERSION'));
    const out = execFileSync(path.join(tmp, 'native', 'packaging', 'linux', 'build-deb.sh'), { encoding: 'utf8' }).trim().split('\n').pop();
    assert.equal(out, path.join(tmp, 'native', 'dist', `screentinker-pi_${VERSION}_all.deb`));
    const field = (f) => execFileSync('dpkg-deb', ['-f', out, f], { encoding: 'utf8' }).trim();
    assert.equal(field('Package'), 'screentinker-pi');
    assert.equal(field('Version'), VERSION);
    assert.equal(field('Architecture'), 'all');
    // The name is what lib/deb-cache.js matches, so /download/pi will find it.
    assert.match(path.basename(out), /^screentinker-pi_\d+\.\d+\.\d+(~[0-9A-Za-z.]+)?_all\.deb$/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

/* ── upgrade.sh downloads the release's player packages ─────────────────────────────────────── */

const crypto = require('node:crypto');
const UPGRADE = read('scripts/upgrade.sh');
// #1171: the download is scripts/lib/player-packages.sh, shared with the dashboard's updater.
const LIB_PATH = path.join(__dirname, '..', '..', 'scripts', 'lib', 'player-packages.sh');
const LIB = read('scripts/lib/player-packages.sh');
const FETCH = LIB.slice(LIB.indexOf('fetch_release() {'), LIB.indexOf('\n}\n', LIB.indexOf('fetch_release() {')) + 3);
// The shell st-updater.sh runs under on a Debian/Ubuntu host: dash where it exists (stricter POSIX).
const POSIX_SH = spawnSync('sh', ['-c', 'command -v dash'], { encoding: 'utf8' }).stdout.trim() || 'sh';

test('upgrade.sh downloads the player packages after the checkout and before the restart, and can be told not to', () => {
  const at = UPGRADE.indexOf('sh scripts/lib/player-packages.sh fetch "$TARGET"');
  assert.ok(FETCH.length > 100 && at > UPGRADE.indexOf('git checkout -q "$TARGET"') && at < UPGRADE.indexOf('STEP="restarting the server"'));
  assert.match(UPGRADE, /if \[ "\$\{UPGRADE_SKIP_PLAYERS:-0\}" = 1 \]; then\n\s+echo "==> Player packages: left as they are/);
  assert.match(FETCH, /sha256sum/, 'every file is checked against the release digest');
  assert.doesNotMatch(FETCH, /\bexit\b/, 'never ends the upgrade');
});

const haveSha = spawnSync('sh', ['-c', 'command -v sha256sum && command -v curl']).status === 0;

/**
 * Run scripts/lib/player-packages.sh fetch in a scratch checkout, with `curl`
 * answering the GitHub API from a fake release whose assets are local files.
 */
function runFetch(t, { assets, before = {}, digestOverride = {}, tag = 'v9.0.0' }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'st-fetch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = path.join(root, 'app'); const files = path.join(root, 'files'); const bin = path.join(root, 'bin');
  for (const d of [app, files, bin]) fs.mkdirSync(d);
  for (const [name, body] of Object.entries(before)) {
    fs.mkdirSync(path.dirname(path.join(app, name)), { recursive: true });
    fs.writeFileSync(path.join(app, name), body);
  }
  const release = { assets: Object.entries(assets).map(([name, body]) => {
    fs.writeFileSync(path.join(files, name), body);
    const digest = 'sha256:' + (digestOverride[name] || crypto.createHash('sha256').update(body).digest('hex'));
    return { name, digest, browser_download_url: 'file://' + path.join(files, name) };
  }) };
  fs.writeFileSync(path.join(root, 'release.json'), JSON.stringify(release));
  const realCurl = spawnSync('sh', ['-c', 'command -v curl'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/bash\nfor a in "$@"; do case "$a" in https://api.github.com/*) cat '${root}/release.json'; exit 0;; esac; done\nexec '${realCurl}' "$@"\n`, { mode: 0o755 });
  // As both callers run it: its own process, from the checkout root, under a POSIX shell.
  const r = spawnSync('sh', ['-c', `cd '${app}' && ${POSIX_SH} '${LIB_PATH}' fetch ${tag} && echo FETCH-DONE`], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${path.dirname(process.execPath)}:${process.env.PATH}`, UPGRADE_RELEASE_REPO: 'o/r' } });
  const has = (name) => fs.existsSync(path.join(app, name));
  const body = (name) => fs.readFileSync(path.join(app, name), 'utf8');
  return { r, out: r.stdout + r.stderr, has, body };
}

test('a verified package replaces the old one, which is kept as .bak-pre-<tag>; the installers go to native/dist', { skip: !haveSha && 'needs curl and sha256sum' }, (t) => {
  const f = runFetch(t, {
    before: { 'ScreenTinker.apk': 'old apk', 'ScreenTinker.apk.version': '8.0.0\n' },
    assets: {
      'ScreenTinker.apk': 'new apk', 'ScreenTinker.apk.version': '9.0.0\n', 'ScreenTinker.ipk': 'ipk',
      'ScreenTinker-Setup-9.0.0.exe': 'exe', 'screentinker-9.0.0.tar.gz': 'not a player', 'autorun.zip': 'built by the server',
    },
  });
  assert.equal(f.r.status, 0, f.out);
  assert.match(f.out, /FETCH-DONE/);
  assert.equal(f.body('ScreenTinker.apk'), 'new apk');
  assert.equal(f.body('ScreenTinker.apk.version'), '9.0.0\n');
  assert.equal(f.body('ScreenTinker.apk.bak-pre-v9.0.0'), 'old apk');
  assert.equal(f.body('ScreenTinker.ipk'), 'ipk');
  assert.equal(f.body('native/dist/ScreenTinker-Setup-9.0.0.exe'), 'exe');
  assert.ok(!f.has('screentinker-9.0.0.tar.gz') && !f.has('autorun.zip'), 'only player packages');
});

test('the signed Pi package of the release replaces the one built here, and signatures land beside their packages', { skip: !haveSha && 'needs curl and sha256sum' }, (t) => {
  const deb = 'screentinker-pi_9.0.0_all.deb', before = { ['native/dist/' + deb]: 'built here' };
  const f = runFetch(t, { before, assets: { [deb]: 'signed one', [deb + '.sig.json']: 's1', 'ScreenTinker.ipk': 'ipk', 'ScreenTinker.ipk.sig.json': 's2', 'autorun.zip': 'zip', 'autorun.zip.sig.json': 's3', 'evil.sig.json': 'x', 'server-payload.zip.sig.json': 'x' } });
  assert.equal(f.r.status, 0, f.out); assert.equal(f.body('native/dist/' + deb), 'signed one'); assert.equal(f.body(`native/dist/${deb}.sig.json`), 's1');
  assert.equal(f.body('ScreenTinker.ipk.sig.json'), 's2'); assert.equal(f.body('brightsign/autorun.zip'), 'zip'); assert.equal(f.body('brightsign/autorun.zip.sig.json'), 's3'); assert.ok(!f.has('evil.sig.json') && !f.has('server-payload.zip.sig.json'));
  const old = runFetch(t, { before, assets: { [deb]: 'other build' } }); assert.equal(old.body('native/dist/' + deb), 'built here', 'an unsigned one brings nothing');
});

test('a file that fails its checksum is not used, and the APK\'s .version never moves without the APK', { skip: !haveSha && 'needs curl and sha256sum' }, (t) => {
  const f = runFetch(t, {
    before: { 'ScreenTinker.apk': 'old apk', 'ScreenTinker.apk.version': '8.0.0\n' },
    assets: { 'ScreenTinker.apk': 'tampered', 'ScreenTinker.apk.version': '9.0.0\n', 'ScreenTinker.ipk': 'ipk' },
    digestOverride: { 'ScreenTinker.apk': '0'.repeat(64) },
  });
  assert.equal(f.r.status, 0, 'a bad file never fails the upgrade:\n' + f.out);
  assert.match(f.out, /ScreenTinker\.apk does not match the release checksum/);
  assert.equal(f.body('ScreenTinker.apk'), 'old apk');
  assert.equal(f.body('ScreenTinker.apk.version'), '8.0.0\n', 'a sidecar ahead of its APK is a reinstall loop');
  assert.equal(f.body('ScreenTinker.ipk'), 'ipk', 'the others still update');
  assert.ok(!f.has('ScreenTinker.apk.new'), 'no partial file left');
});

test('a release with nothing attached yet changes nothing', { skip: !haveSha && 'needs curl and sha256sum' }, (t) => {
  const f = runFetch(t, { before: { 'ScreenTinker.apk': 'old apk' }, assets: {} });
  assert.equal(f.r.status, 0, f.out);
  assert.match(f.out, /none attached to v9\.0\.0 yet/);
  assert.equal(f.body('ScreenTinker.apk'), 'old apk');
});

test('a tag that is not a plain release name is refused before it names a file or a URL', { skip: !haveSha && 'needs curl and sha256sum' }, (t) => {
  for (const tag of ['../../x', '.hidden', 'v1;id']) {
    const f = runFetch(t, { before: { 'ScreenTinker.apk': 'old apk' }, assets: { 'ScreenTinker.apk': 'new apk' }, tag: `'${tag}'` });
    assert.equal(f.r.status, 0, f.out);
    assert.match(f.out, /not a release tag/);
    assert.equal(f.body('ScreenTinker.apk'), 'old apk');
  }
});

/* ── #1171: the dashboard's "Update Now" updater runs the same step ───────────────────────────── */

test('st-updater.sh updates the player packages after the new release is up, as the app user, never sourced', () => {
  const s = read('scripts/updater/st-updater.sh');
  const verify = s.indexOf('wait_for_version "$JOB_TARGET" || { git_rollback');
  const players = s.indexOf('git_players "v$JOB_TARGET"');
  const done = s.indexOf('set_status done "Now running v$JOB_TARGET.');
  assert.ok(verify > 0 && players > verify && done > players, 'only once the new release answers, so a rollback never serves its players');
  const fn = s.slice(s.indexOf('git_players() {'), s.indexOf('\n}\n', s.indexOf('git_players() {')));
  assert.match(fn, /as_owner sh "\$_pp" build/);
  assert.match(fn, /as_owner sh "\$_pp" fetch "\$1"/);
  assert.doesNotMatch(fn, /return 1|exit/, 'never fails the update');
  assert.match(fn, /UPGRADE_SKIP_PLAYERS/);
  // Root must never execute the app-writable copy: no `. file` or `source file` anywhere.
  assert.doesNotMatch(s.replace(/^\s*#.*$/gm, ''), /(^|[;&|]\s*)(\.|source)\s+[^\n]*player-packages/m);
  assert.match(read('server/lib/instance-updater.js'), /'verify', 'players', 'rollback'/, 'the dashboard counts it as still running');
});

test('player-packages.sh is POSIX: the updater host shell parses it', () => {
  const r = spawnSync(POSIX_SH, ['-n', LIB_PATH], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const u = spawnSync(POSIX_SH, [LIB_PATH], { encoding: 'utf8' });
  assert.equal(u.status, 2, 'no subcommand is a usage error');
});
