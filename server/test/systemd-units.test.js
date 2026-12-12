'use strict';
/*
 * #1170: the server's systemd unit has ONE copy, scripts/systemd/screentinker-server.service.
 * install-service.sh and the Debian 13 / Raspberry Pi setup scripts render it with render-unit.sh;
 * the README and the self-hosting guide are generated from it by sync-docs.js. These tests fail when
 * any of them drifts, so the copies cannot quietly disagree again.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const docs = require('../../scripts/systemd/sync-docs.js');
const RENDER = path.join(ROOT, 'scripts', 'systemd', 'render-unit.sh');

const SETUP = {
  USER: 'pi', WORKDIR: '/opt/screentinker/server', NODE: '/usr/bin/node', NAME: 'screentinker-server',
};
const SETUP_ENV = ['PORT=3001', 'SELF_HOSTED=true', 'HOST=0.0.0.0'];
function renderSh(values, env) {
  return execFileSync('bash', [RENDER, docs.TEMPLATE, ...Object.entries(values).map(([k, v]) => `${k}=${v}`)], {
    env: { ...process.env, UNIT_ENV: env.join('\n') }, encoding: 'utf8',
  });
}
/** { section: [key, ...] } of a unit's directives. */
function sections(unit) {
  const out = {}; let cur = null;
  for (const line of unit.split('\n')) {
    const h = line.match(/^\[(.+)\]$/);
    if (h) { cur = h[1]; out[cur] = []; continue; }
    const kv = line.match(/^([A-Za-z]+)=/);
    if (kv && cur) out[cur].push(kv[1]);
  }
  return out;
}

test('the README and the self-hosting guide show the template, word for word', () => {
  for (const r of docs.check()) {
    assert.ok(!r.error, `${r.file}: ${r.error}`);
    assert.ok(r.ok, `${r.file} differs from scripts/systemd/screentinker-server.service: run node scripts/systemd/sync-docs.js`);
  }
});

test('render-unit.sh and sync-docs.js render the template the same way', () => {
  const sh = renderSh(SETUP, SETUP_ENV);
  assert.equal(sh, docs.render(read('scripts/systemd/screentinker-server.service'), SETUP, SETUP_ENV));
  assert.doesNotMatch(sh, /@[A-Z]+@/, 'every placeholder filled');
  assert.match(sh, /^Environment=NODE_ENV=production\nEnvironment=PORT=3001\nEnvironment=SELF_HOSTED=true\nEnvironment=HOST=0\.0\.0\.0\n/m);
  assert.match(sh, /^User=pi$/m);
  assert.match(sh, /^ExecStart=\/usr\/bin\/node server\.js$/m);
  assert.ok(sh.startsWith('[Unit]\n'), 'the template\'s comment header is not part of the unit');
  // No extra environment: the @ENV@ line simply goes away.
  assert.doesNotMatch(renderSh(SETUP, []), /^@ENV@|^Environment=$/m);
});

test('render-unit.sh refuses a value it cannot place safely', () => {
  const r = spawnSync('bash', [RENDER, docs.TEMPLATE, 'USER=a|b'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /not allowed/);
});

test('the rendered unit keeps the settings the server depends on, each in the right section', () => {
  const unit = renderSh(SETUP, SETUP_ENV);
  const s = sections(unit);
  for (const k of ['Restart', 'RestartSec', 'RestartPreventExitStatus', 'OOMPolicy', 'SyslogIdentifier']) {
    assert.ok(s.Service.includes(k), `[Service] ${k}`);
  }
  assert.match(unit, /^RestartPreventExitStatus=78$/m, 'lib/node-guard.js exits 78');
  assert.match(unit, /^OOMPolicy=continue$/m);
  // StartLimit* belongs in [Unit]; under [Service] systemd ignores the interval (the old setup scripts' bug).
  assert.ok(!s.Service.some((k) => k.startsWith('StartLimit')), 'no StartLimit* under [Service]');
});

test('the setup scripts and install-service.sh render the template instead of carrying a copy', () => {
  for (const rel of ['scripts/debian-13-setup.sh', 'scripts/raspberry-pi-setup.sh', 'scripts/install-service.sh']) {
    const s = read(rel);
    assert.match(s, /render-unit\.sh/, rel);
    assert.doesNotMatch(s, /Description=ScreenTinker Digital Signage Server/, `${rel}: no inline copy of the server unit`);
  }
  for (const rel of ['scripts/debian-13-setup.sh', 'scripts/raspberry-pi-setup.sh']) {
    assert.match(read(rel), /screentinker-server\.service"[\s\S]{0,200}NAME=screentinker-server[\s\S]{0,80}> \/etc\/systemd\/system\/screentinker-server\.service/, rel);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, 'scripts', 'remotedisplay.service')), 'the old template is gone');
});

test('no unit text in the repo puts StartLimit* under [Service]', () => {
  for (const rel of ['scripts/debian-13-setup.sh', 'scripts/raspberry-pi-setup.sh', 'scripts/updater/install-systemd.sh',
    'native/packaging/linux/screentinker-pi.service', 'scripts/systemd/screentinker-server.service']) {
    // Each [Service] section, up to the next section header or heredoc end.
    for (const m of read(rel).matchAll(/^\[Service\]\n([\s\S]*?)(?=^\[|^[A-Z_]*EOF$)/gm)) {
      assert.doesNotMatch(m[1], /^StartLimit/m, `${rel}: StartLimit* under [Service] is ignored by systemd`);
    }
  }
});

test('systemd itself accepts the rendered unit (where systemd-analyze exists)', (t) => {
  const has = spawnSync('systemd-analyze', ['--version'], { encoding: 'utf8' });
  if (has.status !== 0) return t.skip('no systemd-analyze here');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'st-unit-'));
  try {
    const file = path.join(dir, 'st-render-check.service');
    // /bin/sh exists everywhere, so verify does not trip over a missing node.
    fs.writeFileSync(file, renderSh({ ...SETUP, NODE: '/bin/sh', USER: 'root', WORKDIR: '/' }, SETUP_ENV));
    const r = spawnSync('systemd-analyze', ['verify', '--man=no', file], { encoding: 'utf8', cwd: dir });
    const mine = (r.stderr + r.stdout).split('\n').filter((l) => l.includes('st-render-check.service'));
    assert.deepEqual(mine.filter((l) => /Unknown key|Unknown section|Invalid|Failed to parse/i.test(l)), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
