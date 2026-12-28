'use strict';
// tizen/store-cert/apply.py: every Samsung store package gets the renewed author certificate. Throwaway keys, made with
// openssl on every run; the package is a small one built here the way `tizen package` lays its signatures out.
const { test, before, after } = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const DIR = path.join(__dirname, '..', '..', 'tizen', 'store-cert'), APPLY = path.join(DIR, 'apply.py');
const has = (c, a) => spawnSync(c, [a]).status === 0, skip = !(has('python3', '--version') && has('openssl', 'version')) && 'needs python3 and openssl';
let T; const f = (n) => path.join(T, n);
const run = (c, a, input) => { const r = spawnSync(c, a, { input, encoding: 'utf8' }); assert.equal(r.status, 0, `${c} ${a[0]}: ${r.stderr}`); return r.stdout; };
const b64 = (n) => new crypto.X509Certificate(fs.readFileSync(f(n))).raw.toString('base64');
const sha = (b) => crypto.createHash('sha512').update(b).digest('base64');
const PY = "import sys,json,zipfile,base64\n";
const unzip = (p) => Object.fromEntries(Object.entries(JSON.parse(run('python3', ['-c', PY + "z=zipfile.ZipFile(sys.argv[1]);print(json.dumps({n:base64.b64encode(z.read(n)).decode() for n in z.namelist()}))", p]))).map(([k, v]) => [k, Buffer.from(v, 'base64')]));
const zip = (p, files) => run('python3', ['-c', PY + "z=zipfile.ZipFile(sys.argv[1],'w')\nfor n,v in json.load(sys.stdin).items(): z.writestr(n,base64.b64decode(v))", p], JSON.stringify(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v).toString('base64')]))));

function signature(files, key, certs) {
  const refs = Object.entries(files).map(([n, v]) => `<Reference URI="${encodeURIComponent(n)}">\n<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha512"></DigestMethod>\n<DigestValue>${sha(v)}</DigestValue>\n</Reference>`).join('\n');
  const inner = `\n<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha512"></SignatureMethod>\n${refs}\n</SignedInfo>`;
  const value = crypto.sign('sha512', Buffer.from('<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">' + inner), fs.readFileSync(f(key))).toString('base64');
  return `<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">\n<SignedInfo>${inner}\n<SignatureValue>${value}</SignatureValue>\n<KeyInfo>\n<X509Data>\n${certs.map((c) => `<X509Certificate>\n${b64(c)}\n</X509Certificate>`).join('\n')}\n</X509Data>\n</KeyInfo>\n</Signature>`;
}
function wgt(name, authorKey, authorCert) {
  const files = { 'config.xml': '<widget/>', 'js/app one.js': 'play()' };
  files['author-signature.xml'] = signature(files, authorKey, [authorCert, 'oldca.crt']);
  files['signature1.xml'] = signature(files, 'dist.key', ['dist.crt', 'oldca.crt']);
  zip(f(name), files); return f(name);
}
const apply = (p, ...more) => spawnSync('python3', [APPLY, p, '--certs', f('certs'), '--signer', f('dist.pem'), ...more], { encoding: 'utf8' });

before(() => {
  if (skip) return;
  T = fs.mkdtempSync(path.join(os.tmpdir(), 'st-store-cert-')); fs.mkdirSync(f('certs'));
  const self = (n, days = '30') => run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', f(n + '.key'), '-out', f(n + '.crt'), '-days', days, '-subj', '/CN=' + n]);
  ['author', 'other', 'dist', 'oldca', 'newca'].forEach((n) => self(n));
  run('openssl', ['req', '-x509', '-key', f('author.key'), '-out', f('certs/author.crt'), '-days', '3000', '-subj', '/CN=author']);   // the same key, renewed
  fs.copyFileSync(f('newca.crt'), f('certs/ca.crt'));
  fs.writeFileSync(f('dist.pem'), fs.readFileSync(f('dist.key'), 'utf8') + fs.readFileSync(f('dist.crt'), 'utf8'));
});
after(() => { if (T) fs.rmSync(T, { recursive: true, force: true }); });

test('the renewed certificate goes in, the files and the author signature stay as they were', { skip }, () => {
  const p = wgt('a.wgt', 'author.key', 'author.crt'), was = unzip(p), r = apply(p);
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /renewed one in place/);
  const now = unzip(p), a = String(now['author-signature.xml']), d = String(now['signature1.xml']), flat = (s) => s.replace(/\s/g, '');
  assert.deepEqual(Object.keys(now), Object.keys(was));
  for (const n of ['config.xml', 'js/app one.js']) assert.deepEqual(now[n], was[n]);
  assert.ok(flat(a).includes(flat(b64('certs/author.crt'))) && flat(a).includes(flat(b64('newca.crt'))) && !flat(a).includes(flat(b64('author.crt'))));
  const val = (s) => /<SignatureValue>([^<]+)</.exec(s)[1].replace(/\s/g, '');
  assert.equal(val(a), val(String(was['author-signature.xml'])));
  // Checked here with node, not with the script's own code.
  const info = /<SignedInfo>[^]*<\/SignedInfo>/.exec(d)[0].replace('<SignedInfo>', '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">');
  assert.ok(crypto.verify('sha512', Buffer.from(info), crypto.createPublicKey(fs.readFileSync(f('dist.crt'))), Buffer.from(val(d), 'base64')));
  assert.ok(d.includes(sha(now['author-signature.xml'])));
  const again = fs.readFileSync(p); assert.equal(apply(p).status, 0); assert.deepEqual(fs.readFileSync(p), again, 'a second run changes nothing');
});
test('a package signed with somebody else\'s key is left alone', { skip }, () => {
  const p = wgt('b.wgt', 'other.key', 'other.crt'), was = fs.readFileSync(p), r = apply(p);
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /another key/); assert.deepEqual(fs.readFileSync(p), was);
});
test('a changed file, an extra file, no signature or another distributor stops the build', { skip }, () => {
  const bad = (name, change, want, ...more) => { const p = wgt(name, 'author.key', 'author.crt'), x = unzip(p); change(x); zip(p, x); const was = fs.readFileSync(p), r = apply(p, ...more); assert.notEqual(r.status, 0, name); assert.match(r.stderr, want); assert.deepEqual(fs.readFileSync(p), was); };
  bad('c.wgt', (x) => { x['js/app one.js'] = 'evil()'; }, /is not the file that was signed/);
  bad('d.wgt', (x) => { x['more.js'] = 'x'; }, /does not cover every file/);
  bad('e.wgt', (x) => { delete x['signature1.xml']; }, /not signed/);
  fs.writeFileSync(f('other.pem'), fs.readFileSync(f('other.key'), 'utf8') + fs.readFileSync(f('other.crt'), 'utf8'));
  bad('f.wgt', () => {}, /another distributor signature/, '--signer', f('other.pem'));
});
test('the certificates in the project belong together and are for the key the store knows', () => {
  const c = new crypto.X509Certificate(fs.readFileSync(path.join(DIR, 'author.crt'))), ca = new crypto.X509Certificate(fs.readFileSync(path.join(DIR, 'ca.crt')));
  assert.ok(c.verify(ca.publicKey)); assert.match(c.subject, /CN=ScreenTinker/); assert.equal(new Date(c.validTo).getUTCFullYear(), 2041);
  assert.equal(crypto.createHash('sha256').update(c.publicKey.export({ type: 'spki', format: 'der' })).digest('hex'), '983cfc00b84d80973d6a48ed40f7710dc1123dad4fc849ea1e9c56bcbca7d6cb');
});
test('the store build runs it', () => {
  assert.match(fs.readFileSync(path.join(DIR, '..', 'build-wgt.sh'), 'utf8'), /\[ "\$STORE" = 1 \] && python3 store-cert\/apply\.py/);
});
