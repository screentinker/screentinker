'use strict';
/*
 * A throwaway lab for the signing tests: a copy of the players, the signer and the lock service that carry TEST keys, made on the spot.
 * The real source holds real public keys whose private halves are on paper, so no test can sign for it. Nothing here is a secret and
 * nothing is kept: every run makes new keys. Not under a folder called test: node --test would run each script by itself.
 *   node ops/signing-lab/lab.js <folder>     then: node <folder>/test/tizen.js
 */
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process'), ROOT = path.join(__dirname, '../..');
const SKIP = new Set(['node_modules', '.git', 'build', '.gradle', '.kotlin', '__pycache__', '.pytest_cache']);
exports.make = (dir) => {
  const D = dir + '/st-lab', S = require(ROOT + '/signer/sig'); fs.mkdirSync(D, { recursive: true });
  for (const d of ['signer', 'ops', 'tizen', 'webos', 'native', 'server', 'android/app/src/main/java/com/remotedisplay/player/trust', 'android/app/src/test/resources', 'frontend', 'docs', 'plugins', 'shared', 'scripts', 'brightsign', 'roku'])
    if (fs.existsSync(path.join(ROOT, d))) fs.cpSync(path.join(ROOT, d), path.join(D, d), { recursive: true, filter: (f) => !SKIP.has(path.basename(f)) && !(d === 'server' && /\/server\/(test|uploads|data|certs|db\/.*\.db.*)$/.test(f)) });
  for (const f of fs.readdirSync(ROOT)) if (fs.statSync(path.join(ROOT, f)).isFile()) fs.copyFileSync(path.join(ROOT, f), path.join(D, f));
  fs.symlinkSync(fs.realpathSync(ROOT + '/server/node_modules'), D + '/server/node_modules'); fs.symlinkSync('server/node_modules', D + '/node_modules'); fs.symlinkSync('st-lab', dir + '/st-draft');
  for (const d of ['lab-keys', 'lab-emergency', 'offline-key']) fs.mkdirSync(`${dir}/${d}`);
  const k = { emergency: S.newKey(), release: S.newKey(), 'spare-release': S.newKey() }; for (const [n, x] of Object.entries(k)) fs.writeFileSync(`${dir}/lab-keys/${n}.pub`, x.publicKey);
  fs.writeFileSync(dir + '/lab-emergency/emergency.pub', k.emergency.publicKey); fs.writeFileSync(dir + '/lab-emergency/key.pem', k.emergency.privateKey);
  fs.writeFileSync(dir + '/offline-key/release.pem', k.release.privateKey); fs.writeFileSync(dir + '/offline-key/spare.pem', k['spare-release'].privateKey); fs.writeFileSync(dir + '/release.pub', k.release.publicKey); fs.writeFileSync(dir + '/spare.pub', k['spare-release'].publicKey);
  execFileSync('python3', [D + '/ops/set-player-keys.py', dir + '/lab-keys'], { stdio: 'pipe' });
  const w = D + '/server/widget-code.json', m = JSON.parse(fs.readFileSync(w, 'utf8')).manifest; fs.writeFileSync(w, JSON.stringify({ manifest: m, sig: S.sign('code', m, k.release.privateKey) }) + '\n');
  fs.cpSync(__dirname, dir + '/test', { recursive: true }); fs.mkdirSync(dir + '/pyenv/bin', { recursive: true }); fs.symlinkSync(execFileSync('python3', ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8' }).trim(), dir + '/pyenv/bin/python');
  return dir;
};
if (require.main === module) console.log(exports.make(path.resolve(process.argv[2] || 'signing-lab')));
