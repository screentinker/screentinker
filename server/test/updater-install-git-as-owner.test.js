'use strict';

/*
 * scripts/updater/install-systemd.sh runs as root, and the documented install chowns the checkout
 * to the service user. git 2.35.2+ refuses a repository owned by someone else ("detected dubious
 * ownership"), so a bare `git rev-parse` as root failed (silently, 2>/dev/null) and the installer
 * called a good checkout "not inside a ScreenTinker git checkout". Reported by a self-hoster.
 * Every git call there must go through git_as_owner, like st-updater.sh's as_owner.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'updater', 'install-systemd.sh'), 'utf8');
// Code only: full-line comments dropped, trailing "  # ..." comments cut (none of the lines checked
// here has a # inside a string).
const CODE = SRC.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#\s.*$/, '')).join('\n');

test('the installer never runs git as root on the checkout', () => {
  const body = CODE.replace(/git_as_owner\(\) \{[\s\S]*?\n\}/, '');   // the helper itself may call git
  const bare = body.split('\n').filter((l) => /(^|[\s;(|&])git\s/.test(l) && !/git_as_owner/.test(l) && !/echo /.test(l));
  assert.deepEqual(bare, [], 'every git call goes through git_as_owner');
  assert.match(SRC, /APP_DIR="\$\(git_as_owner "\$WORKDIR" rev-parse --show-toplevel/);
});

test('git_as_owner runs git as the directory owner, never adds a safe.directory exception', () => {
  const fn = SRC.match(/git_as_owner\(\) \{[\s\S]*?\n\}/)[0];
  assert.match(fn, /stat -c %U "\$dir"/);
  assert.match(fn, /runuser -u "\$owner" --/);
  assert.doesNotMatch(CODE, /safe\.directory/);
});

test('runuser is checked before it is first needed', () => {
  assert.ok(SRC.indexOf('command -v runuser') < SRC.indexOf('APP_DIR="$(git_as_owner'));
});

/*
 * The service name. The README and install-service.sh make screentinker.service; the Debian 13 and
 * Raspberry Pi setup scripts make screentinker-server.service (#1170: upgrade.sh and the updater
 * did not look for it); install-service.sh made remotedisplay.service before 3.x. Unset, each
 * script takes the first of those that exists, else screentinker. Run for real against a fake
 * systemctl that knows only the units in FAKE_UNITS.
 */
const { execFileSync } = require('child_process');
const os = require('os');
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
function detectedName(rel, units) {
  const s = read(rel);
  const m = s.match(/^if \[ -z "\$\{SERVICE_NAME:-\}" \]; then\n[\s\S]*?\n^fi$/m);
  assert.ok(m, `${rel}: the SERVICE_NAME detection block`);
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'st-svc-'));
  fs.writeFileSync(path.join(bin, 'systemctl'), '#!/bin/sh\n[ "$1" = cat ] || exit 1\nfor u in $FAKE_UNITS; do [ "$u" = "$2" ] && exit 0; done\nexit 1\n', { mode: 0o755 });
  try {
    return execFileSync('bash', ['-c', `${m[0]}\necho "$SERVICE_NAME"`], {
      env: { PATH: `${bin}:/usr/bin:/bin`, FAKE_UNITS: units.join(' ') }, encoding: 'utf8',
    }).trim();
  } finally { fs.rmSync(bin, { recursive: true, force: true }); }
}
for (const rel of ['scripts/install-service.sh', 'scripts/updater/install-systemd.sh', 'scripts/upgrade.sh']) {
  test(`${rel} finds the server's unit under any of its names when SERVICE_NAME is unset`, () => {
    assert.doesNotMatch(read(rel), /SERVICE_NAME="\$\{SERVICE_NAME:-screentinker\}"/, 'no fixed default');
    assert.equal(detectedName(rel, []), 'screentinker', 'nothing installed: the new name');
    assert.equal(detectedName(rel, ['screentinker-server']), 'screentinker-server', 'a setup-script install');
    assert.equal(detectedName(rel, ['remotedisplay']), 'remotedisplay', 'an old install-service.sh install');
    assert.equal(detectedName(rel, ['remotedisplay', 'screentinker']), 'screentinker', 'screentinker first');
    assert.equal(detectedName(rel, ['remotedisplay', 'screentinker-server']), 'screentinker-server');
  });
}
test('install-service.sh writes the unit it found, from the one template', () => {
  const s = read('scripts/install-service.sh');
  assert.match(s, /sudo tee "\/etc\/systemd\/system\/\$SERVICE_NAME\.service"/);
  assert.match(s, /SERVICE_FILE="\$SCRIPT_DIR\/systemd\/screentinker-server\.service"/);
  assert.doesNotMatch(s.replace(/^\s*#.*$/gm, ''), /systemctl (enable|start|status) remotedisplay/);
});
