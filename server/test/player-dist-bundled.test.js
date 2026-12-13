'use strict';

/*
 * PLAYER FILES BUNDLED IN THE RELEASE IMAGE (/app/player-dist, config.playerDistDir).
 *
 * scripts/finalize-release.sh pushes a last layer onto the published image holding the signed APK
 * (and its .version sidecar), the .wgt and both .ipk builds, so a Docker install serves /download
 * out of the box. Three things must hold:
 *
 *   1. The bundled copy is the LAST resort. An operator's /data copy still wins, and so does the
 *      repo-root copy a git + systemd install serves (prod: /opt/screentinker/ScreenTinker.apk).
 *   2. Whatever file is served is the one /api/update/check describes: apk_size and the declared
 *      version come from the same slot as /download/apk. A size mismatch is an OTA loop.
 *   3. Outside the image the bundled dir does not exist, so a native install is unchanged.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');

const { freePort } = require('./helpers/free-port');

const REPO = path.join(__dirname, '..', '..');
const tag = crypto.randomBytes(4).toString('hex');
const DATA_DIR = path.join(os.tmpdir(), 'st-pd-data-' + tag);
const DIST_DIR = path.join(os.tmpdir(), 'st-pd-dist-' + tag);
const LOG = path.join(os.tmpdir(), 'st-pd-' + tag + '.log');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(DIST_DIR, { recursive: true });

// Set before the caches are required: config.js reads them once.
process.env.DATA_DIR = DATA_DIR;
process.env.PLAYER_DIST_DIR = DIST_DIR;
const config = require('../config');
const apkCache = require('../lib/apk-cache');
const wgtCache = require('../lib/wgt-cache');
const ipkCache = require('../lib/ipk-cache');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REPO_APK = path.join(REPO, 'ScreenTinker.apk');
const repoHoldsApk = fs.existsSync(REPO_APK);

let proc, BASE;

after(() => {
  try { if (proc) proc.kill('SIGKILL'); } catch { /* */ }
  for (const d of [DATA_DIR, DIST_DIR]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
});

// ---- 1. order ------------------------------------------------------------------------------

test('the bundled dir defaults to <repo>/player-dist, which is /app/player-dist in the image', () => {
  assert.equal(config.playerDistDir, DIST_DIR, 'PLAYER_DIST_DIR overrides it');
  const src = fs.readFileSync(path.join(__dirname, '..', 'config.js'), 'utf8');
  assert.match(src, /playerDistDir:\s*process\.env\.PLAYER_DIST_DIR\s*\|\|\s*path\.join\(__dirname,\s*'\.\.',\s*'player-dist'\)/);
  // The image runs the server from /app/server (Dockerfile WORKDIR), so the default lands at /app/player-dist.
  assert.equal(path.posix.join('/app/server', '..', 'player-dist'), '/app/player-dist');
  // A native install (prod: /opt/screentinker) has no such dir, so nothing new is ever found there.
  assert.equal(fs.existsSync(path.join(REPO, 'player-dist')), false, 'a checkout carries no player-dist/');
});

test('APK: data copy, then repo root (prod), then bundled, in that order', () => {
  assert.deepEqual(apkCache.candidates('ScreenTinker.apk'), [
    path.join(DATA_DIR, 'ScreenTinker.apk'),
    REPO_APK,
    path.join(DIST_DIR, 'ScreenTinker.apk'),
  ]);
});

test('Tizen .wgt and both webOS .ipk builds check the bundled copy last', () => {
  const w = wgtCache.candidates();
  assert.equal(w[0], path.join(DATA_DIR, 'ScreenTinker.wgt'));
  assert.equal(w[1], path.join(REPO, 'ScreenTinker.wgt'), 'repo root unchanged');
  assert.equal(w[w.length - 1], path.join(DIST_DIR, 'ScreenTinker.wgt'));
  for (const f of ['ScreenTinker.ipk', 'com.lg.app.signage.ipk']) {
    const c = ipkCache.candidates(f);
    assert.equal(c[0], path.join(DATA_DIR, f));
    assert.equal(c[1], path.join(REPO, f), 'repo root unchanged');
    assert.equal(c[c.length - 1], path.join(DIST_DIR, f));
  }
});

test('APK slot: bundled used when there is no data copy; a data copy wins, sidecar follows the served file', (t) => {
  if (repoHoldsApk) return t.skip('this checkout holds a repo-root APK, which (correctly) shadows the bundled one');
  const data = path.join(DATA_DIR, 'ScreenTinker.apk');
  const bundled = path.join(DIST_DIR, 'ScreenTinker.apk');
  fs.writeFileSync(bundled, Buffer.alloc(2048, 2));
  fs.writeFileSync(bundled + '.version', '9.9.9\n');
  try {
    let s = apkCache.refresh();
    assert.equal(s.path, bundled);
    assert.equal(s.size, 2048);
    assert.equal(s.version, '9.9.9', 'the bundled sidecar describes the bundled bytes');

    fs.writeFileSync(data, Buffer.alloc(1024, 1));
    s = apkCache.refresh();
    assert.equal(s.path, data, 'an operator mount wins over the bundled copy');
    assert.equal(s.size, 1024);
    assert.equal(s.version, null, 'the bundled sidecar is NOT applied to the data copy');
  } finally {
    for (const f of [data, bundled, bundled + '.version']) { try { fs.unlinkSync(f); } catch { /* */ } }
    apkCache.refresh();
  }
});

test('Tizen slot: bundled used when nothing earlier exists, a data copy wins', (t) => {
  const earlier = wgtCache.candidates().slice(1, -1);
  if (earlier.some((p) => fs.existsSync(p))) return t.skip('this checkout holds a .wgt that shadows the bundled one');
  const data = path.join(DATA_DIR, 'ScreenTinker.wgt');
  const bundled = path.join(DIST_DIR, 'ScreenTinker.wgt');
  fs.writeFileSync(bundled, Buffer.alloc(3000, 3));
  try {
    assert.equal(wgtCache.refresh().path, bundled);
    assert.equal(wgtCache.get().size, 3000);
    fs.writeFileSync(data, Buffer.alloc(1500, 4));
    assert.equal(wgtCache.refresh().path, data);
    assert.equal(wgtCache.get().size, 1500);
  } finally {
    for (const f of [data, bundled]) { try { fs.unlinkSync(f); } catch { /* */ } }
    wgtCache.refresh();
  }
});

// ---- 2. the real check and download agree, through the server ----------------------------

const check = async (deviceId) => (await fetch(`${BASE}/api/update/check?version=0.0.1&device_id=${deviceId}`)).json();
async function downloadLength() {
  const r = await fetch(`${BASE}/download/apk`);
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, length: buf.length };
}
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(100); }
}

before(async () => {
  if (repoHoldsApk) return;
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    // Staged rollout waves are not under test here (an unknown device waits for the last wave).
    env: { ...process.env, DATA_DIR, PLAYER_DIST_DIR: DIST_DIR, OTA_APK_REFRESH_MS: '150', OTA_STAGED_ROLLOUT: 'off', SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
});

test('update check apk_size equals the served file: bundled only, then with a data copy mounted', async (t) => {
  if (repoHoldsApk) return t.skip('this checkout holds a repo-root APK, which (correctly) shadows the bundled one');

  // (Re)written here: the unit tests above share DIST_DIR and clean up after themselves.
  // The sidecar FIRST: a server refresh landing between the two writes saw the new APK with no
  // sidecar yet, advertised the server's own version, and the wait below (which looks only at the
  // size) stopped on that state. Seen on CI's Node 24 shard.
  fs.writeFileSync(path.join(DIST_DIR, 'ScreenTinker.apk.version'), '9.9.9\n');
  fs.writeFileSync(path.join(DIST_DIR, 'ScreenTinker.apk'), Buffer.alloc(2048, 2));
  let last;
  const a = await until(async () => { const r = last = await check('pd-a' + Date.now()); return r.apk_size === 2048 && r.latest_version === '9.9.9' ? r : null; });
  assert.ok(a, 'the bundled APK was picked up: ' + JSON.stringify(last));
  assert.equal(a.update_available, true);
  assert.equal(a.latest_version, '9.9.9', 'the bundled sidecar version is advertised');
  assert.equal(a.apk_size, 2048, 'apk_size is the bundled file');
  const da = await downloadLength();
  assert.equal(da.status, 200);
  assert.equal(da.length, a.apk_size, '/download/apk streams exactly what the check advertised');

  // The operator mounts their own copy: it wins, and the check describes IT, not the bundled one.
  fs.writeFileSync(path.join(DATA_DIR, 'ScreenTinker.apk'), Buffer.alloc(1024, 1));
  fs.writeFileSync(path.join(DATA_DIR, 'ScreenTinker.apk.version'), '9.9.8\n');
  const b = await until(async () => { const r = await check('pd-b' + Date.now()); return r.apk_size === 1024 ? r : null; });
  assert.ok(b, 'the data copy was picked up');
  assert.equal(b.latest_version, '9.9.8', 'and its own sidecar, not the bundled one');
  const db = await downloadLength();
  assert.equal(db.length, 1024, '/download/apk serves the data copy');
});
