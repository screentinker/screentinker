'use strict';

/*
 * Player updates carry a signature made offline (ops/release-key.sh). This server passes it on and cannot make one; each player holds the
 * bytes it is about to install against it. Test keys only, made here.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm'), crypto = require('node:crypto');
const { spawnSync, execFileSync } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..'), read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-signed-')); test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
for (const d of ['data', 'player-dist']) fs.mkdirSync(path.join(TMP, d));
Object.assign(process.env, { DATA_DIR: path.join(TMP, 'data'), PLAYER_DIST_DIR: path.join(TMP, 'player-dist'), NODE_ENV: 'test', SELF_HOSTED: 'true' });

const S = require('../../signer/sig'), T = require('../../tizen/js/trust.js'), R = require('../lib/release-signature');
const KEY = S.newKey(), SPARE = S.newKey(), strip = (p) => p.replace(/-----[^-]+-----|\s/g, ''), sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const VERSION = read('VERSION').trim();
const offer = (kind, version, bytes, key = KEY) => { const manifest = JSON.stringify({ v: 1, kind, version, sha256: sha(bytes) }); return { manifest, sig: S.sign('update', manifest, key.privateKey) }; };
const guard = (s = {}) => { let kept = JSON.stringify(s); return new T.Guard({ load: () => kept, store: (v) => { kept = v; }, report() {}, keys: { emergency: strip(S.newKey().publicKey), release: [strip(KEY.publicKey), strip(SPARE.publicKey)], lockUrls: [] } }); };

test('only the bytes that were signed, as this kind of player and not older than what runs, may be installed', () => {
  const g = guard(), b = Buffer.from('app'), ok = offer('lg', '3.6.0', b);
  assert.equal(g.updateProblem('lg', ok, sha(b), '3.5.0'), ''); assert.equal(g.updateProblem('lg', ok, sha(b), '3.6.0'), '', 'the same version again is harmless');
  assert.match(g.updateProblem('lg', undefined, sha(b), '3.5.0'), /no release signature/); assert.match(g.updateProblem('lg', { manifest: 5 }, sha(b), '3.5.0'), /no release signature/);
  assert.match(g.updateProblem('lg', ok, sha('other'), '3.5.0'), /different package/); assert.match(g.updateProblem('lg-local', ok, sha(b), '3.5.0'), /different package/);
  assert.match(g.updateProblem('lg', offer('lg', '3.6.0', b, S.newKey()), sha(b), '3.5.0'), /not signed by/); assert.match(g.updateProblem('lg', { ...ok, manifest: ok.manifest.replace('3.6.0', '3.6.1') }, sha(b), '3.5.0'), /not signed by/);
  assert.match(g.updateProblem('lg', ok, sha(b), '3.6.1'), /older/); assert.match(g.updateProblem('lg', offer('lg', '3.6.0-rc2', b), sha(b), '3.6.0'), /older/); assert.equal(g.updateProblem('lg', offer('lg', '3.6.0-rc10', b), sha(b), '3.6.0-rc9'), '');
  assert.match(g.updateProblem('lg', offer('lg', 'x', b), sha(b), '3.5.0'), /older/, 'unreadable counts as older');
  g.s.retired = { m: '', sig: '' }; assert.match(g.updateProblem('lg', ok, sha(b), '3.5.0'), /not signed by/, 'a cancelled release key'); assert.equal(g.updateProblem('lg', offer('lg', '3.6.0', b, SPARE), sha(b), '3.5.0'), '');
});
test('LG and BrightSign only report until SIGNED_UPDATES says otherwise, and never refuse where nothing is blocked', () => {
  assert.deepEqual(T.SIGNED_UPDATES, { lg: false, brightsign: false }, 'turn on only after a real panel and a real player took a signed update');
  const on = guard({ enforce: true }), off = guard(); assert.ok(!on.mustSign('lg-local') && !on.mustSign('brightsign'));
  T.SIGNED_UPDATES.lg = true; try { assert.ok(on.mustSign('lg-local') && !off.mustSign('lg') && !on.mustSign('brightsign')); } finally { T.SIGNED_UPDATES.lg = false; }
});

/** webos/js/device-control.js on a make-believe panel: files in memory, SCAP's 10240 bytes per read. */
function panel(sent, { endError = false, noRead = false } = {}) {
  const files = {}, calls = [], sb = { console: { log: (m) => calls.push('log ' + m) }, Uint8Array, Promise, setTimeout, StTrust: T };
  sb.window = sb; sb.Storage = function () {};
  const P = sb.Storage.prototype;
  P.mkdir = (ok) => ok(); P.removeFile = (ok, no, o) => { calls.push('remove'); delete files[o.file]; ok(); };
  P.copyFile = (ok, no, o) => { files[o.destination] = Buffer.from(sent); calls.push('copy'); ok(); };
  P.readFile = (ok, no, o) => { const f = files[o.path]; assert.ok(o.length > 0 && o.length <= 10240 && o.encoding === 'binary'); if (noRead || (endError && o.position >= f.length)) return no({ errorText: 'EOF' }); ok({ data: new Uint8Array(f.subarray(o.position, o.position + o.length)).buffer }); };
  P.upgradeApplication = (ok, no, o) => { calls.push('install ' + JSON.stringify(o)); ok(); };
  vm.runInNewContext(read('webos/js/device-control.js'), sb);
  return { run: (p) => sb.STWebOS.run('update', p), installed: () => calls.some((c) => c.startsWith('install')), calls, files };
}
test('LG checks the copy on the panel, not what the server said it sent', async () => {
  for (const size of [1, 10239, 10240, 20480, 273298]) for (const endError of [false, true]) {
    const app = crypto.randomBytes(size), g = guard({ enforce: true }), sig = offer('lg', '3.6.0', app), p = panel(app, { endError });
    await p.run({ url: 'http://x/webos/ScreenTinker.ipk', check: (h) => g.updateProblem('lg', sig, h, '3.5.0'), must: () => true });
    assert.ok(p.installed(), `${size} bytes`); assert.match(p.calls.at(-1), /"type":"ipk"/);
  }
  const app = crypto.randomBytes(20480), sig = offer('lg', '3.6.0', app), g = guard(), check = (h) => g.updateProblem('lg', sig, h, '3.5.0');
  for (const evil of [Buffer.concat([app, Buffer.from('x')]), app.subarray(0, 10240), crypto.randomBytes(20480)]) {
    const p = panel(evil); await assert.rejects(p.run({ url: 'u', check, must: () => true }), /refused: .*different package/); assert.ok(!p.installed()); assert.deepEqual(Object.keys(p.files), [], 'and the copy is gone');
    const soft = panel(evil); await soft.run({ url: 'u', check, must: () => false }); assert.ok(soft.installed()); assert.ok(soft.calls.some((c) => /only reported/.test(c)));
  }
  const blind = panel(app, { noRead: true }); await assert.rejects(blind.run({ url: 'u', check, must: () => true }), /could not be read back/); assert.ok(!blind.installed());
  const plain = panel(app); await plain.run({ url: 'u' }); assert.ok(plain.installed(), 'a caller without a check works as before');
});
test('LG: the page the server sends cannot name another file, or skip the check', () => {
  const app = read('webos/js/app.js'); assert.match(app, /\(action === 'update' \? updateNow\(\) : STWebOS\.run\(action, p\)\)/); assert.match(app, /STWebOS\.run\('update', updateOf\(j\)\)/);
  assert.match(read('webos/make-player.py'), /now: function \(\) \{ server\(\); return updateNow\(\); \}/);
});

test('the server passes on a signature only with the bytes it is for', () => {
  const f = path.join(TMP, 'p.bin'); fs.writeFileSync(f, 'pkg'); assert.equal(R.signed(f), null); const s = offer('pi', '1.0.0', 'pkg'); fs.writeFileSync(f + '.sig.json', JSON.stringify(s));
  assert.deepEqual(R.signed(f), s); assert.deepEqual(R.signatureFor(f, sha('pkg')), s); assert.equal(R.signatureFor(f, sha('else')), null);
  fs.writeFileSync(f, 'replaced since'); assert.equal(R.signed(f), null); fs.writeFileSync(f + '.sig.json', 'junk'); assert.equal(R.signed(f), null);
});
test('Docker: at the same version the signed Pi package wins over the one built into the image, and a newer one always wins', () => {
  const cfg = require('../config'), pc = require('../lib/package-cache'), a = path.join(TMP, 'img'), b = cfg.playerDistDir; fs.mkdirSync(a);
  const put = (d, v, sig) => { const f = path.join(d, `x_${v}.deb`); fs.writeFileSync(f, d + v); if (sig) fs.writeFileSync(f + '.sig.json', JSON.stringify(offer('pi', v, d + v))); return f; };
  const c = pc.createPackageCache({ name: 'x', filenameRe: /^x_(\d+\.\d+\.\d+)\.deb$/, envDirVar: 'ST_NONE' }); assert.deepEqual(c.candidateDirs(), [cfg.dataDir, pc.REPO_DIST, b]);
  const dirs = [cfg.dataDir, a, b];
  const src = read('server/lib/package-cache.js').replace('return [config.dataDir,', 'return process.env.ST_DIRS ? JSON.parse(process.env.ST_DIRS) : [config.dataDir,'), m = { exports: {} };
  vm.runInThisContext(`(function (module, exports, require, __dirname) {${src}\n})`)(m, m.exports, (n) => require(n.startsWith('.') ? path.join(REPO, 'server/lib', n) : n), path.join(REPO, 'server/lib'));
  process.env.ST_DIRS = JSON.stringify(dirs); const k = m.exports.createPackageCache({ name: 'x', filenameRe: /^x_(\d+\.\d+\.\d+)\.deb$/, envDirVar: 'ST_NONE' });
  try {
    const own = put(a, '3.6.0'), rel = put(b, '3.6.0', true); assert.equal(k.refresh().path, rel); fs.rmSync(rel + '.sig.json'); assert.equal(k.refresh().path, own);
    const newer = put(a, '3.6.1'); put(b, '3.6.0', true); assert.equal(k.refresh().path, newer); const op = put(cfg.dataDir, '3.0.0'); assert.equal(k.refresh().path, op, "an operator's own copy still wins"); fs.rmSync(op);
  } finally { delete process.env.ST_DIRS; }
});
test('BrightSign players update from the release file itself once it is here with its signature', () => {
  const bs = require('../lib/brightsign-package'), cfg = require('../config'), f = path.join(cfg.playerDistDir, 'autorun.zip'); assert.equal(bs.releasePackage(), null);
  fs.writeFileSync(f, 'zip'); assert.equal(bs.releasePackage(), null, 'unsigned'); fs.writeFileSync(f + '.sig.json', JSON.stringify(offer('brightsign', '0.0.1', 'zip'))); assert.equal(bs.releasePackage(), null, 'of another version');
  const s = offer('brightsign', VERSION, 'zip'); fs.writeFileSync(f + '.sig.json', JSON.stringify(s)); const r = bs.releasePackage(); assert.deepEqual([r.sha256, r.size, r.path, r.signature], [sha('zip'), 3, f, s]);
  const srv = read('server/server.js'); assert.match(srv, /package\/download' \+ \(rel \? '\?release=1' : ''\)/); assert.match(srv, /req\.query\.release === '1' && bsPackage\.releasePackage\(\)/);
});
test('BrightSign: the host installs only what the page on the card approved, where that is required', () => {
  const b = read('brightsign/autorun.brs'), s = b.slice(b.indexOf('Sub CheckPackageUpdate('), b.indexOf('Sub RecordPackageAttempt')), at = s.indexOf('LCase(approved$) <> LCase(manifest.sha256)');
  assert.ok(at > s.indexOf('manifest.sha256 = invalid') && at < s.indexOf('GetToFile('), 'after the answer is known to be whole, before anything is downloaded'); assert.match(s.slice(at, at + 400), /if must\$ = "1" then[\s\S]*?return/);
  assert.match(read('brightsign/st-bridge.js'), /regSet\(\{ pkg_approved: sha256 \|\| '', pkg_must_sign: must \? '1' : '0' \}\)/);
});

const tools = ['jq', 'xxd', 'openssl', 'python3', 'dpkg-deb', 'bash'].every((t) => spawnSync('sh', ['-c', `command -v ${t}`]).status === 0);
test('release-key.sh signs a whole release with one passphrase, and nothing that is not what it is called', { skip: !tools && 'needs jq, xxd, openssl, dpkg-deb' }, () => {
  const D = path.join(TMP, 'rk'), F = path.join(D, 'files'), bin = path.join(D, 'bin'); for (const d of ['ops', 'signer', 'files', 'bin', 'keys', 'deb/DEBIAN']) fs.mkdirSync(path.join(D, d), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'ops/release-key.sh'), path.join(D, 'ops/release-key.sh')); fs.writeFileSync(path.join(D, 'signer/release.pub'), KEY.publicKey); fs.writeFileSync(path.join(D, 'keys/release.key.age'), KEY.privateKey);
  fs.writeFileSync(path.join(bin, 'age'), `#!/bin/sh\necho x >> '${D}/asked'\ncat "$2"\n`, { mode: 0o755 });     // stands in for the passphrase prompt
  const deb = (v, name = 'screentinker-pi') => { fs.writeFileSync(path.join(D, 'deb/DEBIAN/control'), `Package: ${name}\nVersion: ${v}\nArchitecture: all\nMaintainer: x <x@x.test>\nDescription: x\n`); const o = path.join(F, 'screentinker-pi_3.6.0_all.deb'); execFileSync('dpkg-deb', ['--build', path.join(D, 'deb'), o], { stdio: 'pipe' }); return o; };
  const pi = deb('3.6.0'), exe = path.join(F, 'ScreenTinker-Setup-3.6.0.exe'); fs.writeFileSync(exe, 'MZ');
  const zip = path.join(F, 'autorun.zip'); execFileSync('python3', ['-c', `import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1],"w")\nz.writestr("autozip.brs","x");z.writestr("signed.html","x");z.writestr("autorun.brs",'    return "3.6.0"   \\' ST_PACKAGE_VERSION')`, zip]);
  const run = (args, say = 'yes\n') => spawnSync('bash', [path.join(D, 'ops/release-key.sh'), ...args], { input: say, encoding: 'utf8', env: { ...process.env, PATH: bin + ':' + process.env.PATH, KEY_DIR: path.join(D, 'keys') } });
  let r = run(['packages', '3.6.0', pi, exe, zip], 'no\n'); assert.notEqual(r.status, 0); assert.ok(!fs.existsSync(pi + '.sig.json'), 'no means no');
  r = run(['packages', '3.6.0', pi, exe, zip]); assert.equal(r.status, 0, r.stderr); assert.equal(fs.readFileSync(D + '/asked', 'utf8'), 'x\n', 'one passphrase');
  const g = guard(); for (const [f, k] of [[pi, 'pi'], [exe, 'win'], [zip, 'brightsign']]) assert.equal(g.updateProblem(k, R.signed(f), sha(fs.readFileSync(f)), '3.5.0'), '', k);
  const py = spawnSync('python3', ['-c', `import json,sys\nsys.path.insert(0,sys.argv[1])\nfrom screentinker_native.trust.check_update import check\nprint(check("pi",sys.argv[3],"3.6.0",{"signature":json.load(open(sys.argv[2]))},[open(sys.argv[4]).read()]))`, path.join(REPO, 'native'), pi + '.sig.json', sha(fs.readFileSync(pi)), path.join(D, 'signer/release.pub')], { encoding: 'utf8' }); assert.equal(py.stdout.trim(), 'ok', py.stderr);
  for (const [args, why] of [[['packages', '3.6.1', pi], /says it is version 3\.6\.0/], [['packages', '3.6.1', exe], /is not version/], [['packages', '3.6.1', zip], /says it is version/], [['packages', '3.6.0', path.join(D, 'keys/release.key.age')], /not a player package/], [['update', zip, 'pi', '3.6.0'], /a player package and its kind/]]) { r = run(args); assert.notEqual(r.status, 0, args.join(' ')); assert.match(r.stderr, why); }
  deb('3.6.0', 'other'); r = run(['packages', '3.6.0', pi]); assert.match(r.stderr, /not the Pi player/);
});
test('a release is not finished without its signatures, and what CI built is compared before it is signed', () => {
  const s = read('scripts/finalize-release.sh'), at = (x) => { const i = s.indexOf(x); assert.ok(i > 0, x); return i; };
  assert.ok(at('no release key at') < at('./gradlew assembleRelease'), 'said before the long part'); assert.ok(at('scripts/lib/same-packages.sh "$TAG"') < at('ops/release-key.sh packages') && at('ops/release-key.sh packages') < at('"${SIGNATURES[@]}"'));
  for (const f of ['screentinker-pi_${VERSION}_all.deb', 'ScreenTinker.ipk', 'com.lg.app.signage.ipk', 'autorun.zip']) assert.ok(s.slice(at('EXPECTED="'), at('Checking $TAG carries')).includes('\n' + f + '.sig.json\n'), f);
  const y = read('.github/workflows/release.yml'); assert.ok(y.indexOf('- run: npm ci --omit=dev\n        working-directory: server') < y.indexOf('build-autorun-zip.sh') && y.includes('- run: npm ci --omit=dev\n        working-directory: server'), 'the BrightSign player is packed from server/node_modules');
  assert.match(read('native/screentinker_native/trust/check_update.py'), /^RELEASES_ARE_SIGNED = True$/m);
});
