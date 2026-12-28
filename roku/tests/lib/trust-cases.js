'use strict';
/*
 * Cases for the Roku's signature check (source/lib/p256.brs) and guard (trustguard.brs). What is expected comes from two
 * others: node's own crypto for signatures, and tizen/js/trust.js for every decision of the guard, fed the same messages.
 * Keys are made here for the run and thrown away.
 */
const c = require('crypto'), path = require('path');
const REPO = path.resolve(__dirname, '../../..');
const S = require(path.join(REPO, 'signer/sig.js')), T = require(path.join(REPO, 'tizen/js/trust.js'));

const p = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n, n = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const G = [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n];
const mod = (a, m) => ((a % m) + m) % m;
const pow = (a, e, m) => { let r = 1n; for (a = mod(a, m); e; e >>= 1n) { if (e & 1n) r = r * a % m; a = a * a % m; } return r; };
const inv = (a, m) => pow(a, m - 2n, m);
const add = (P, Q) => { if (!P) return Q; if (!Q) return P; let l; if (P[0] === Q[0]) { if (P[1] !== Q[1]) return null; l = mod(3n * P[0] * P[0] - 3n, p) * inv(2n * P[1], p); } else l = mod(Q[1] - P[1], p) * inv(Q[0] - P[0], p); const x = mod(l * l - P[0] - Q[0], p); return [x, mod(l * (P[0] - x) - P[1], p)]; };
const mul = (k, P) => { let r = null; for (; k; k >>= 1n) { if (k & 1n) r = add(r, P); P = add(P, P); } return r; };
const b32 = (x) => Buffer.from(x.toString(16).padStart(64, '0'), 'hex'), u = (b) => BigInt('0x' + b.toString('hex'));
const HEAD = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d03010703420004', 'hex');
const spki = (Q) => Buffer.concat([HEAD, b32(Q[0]), b32(Q[1])]).toString('base64');
const strip = (pem) => pem.replace(/-----[^-]+-----|\s/g, '');
const hash = (t) => u(c.createHash('sha256').update(t).digest());
const signWith = (d, text, k) => { const r = mod(mul(k, G)[0], n); return [r, mod(inv(k, n) * (hash(text) + r * d), n)]; };
const raw = (r, s) => Buffer.concat([b32(r), b32(s)]).toString('base64');

function p256Cases() {
  const file = 'p256 (vs node crypto and tizen/js/trust.js)', out = [];
  const add1 = (id, key, text, sig, must) => {
    let node = false, usable = false; try { const pk = c.createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' }); usable = true; node = c.verify('sha256', Buffer.from(text), { key: pk, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64')); } catch { /* no */ }
    const tz = T.verifyBytes([...Buffer.from(text)], [...Buffer.from(sig, 'base64')], [...Buffer.from(key, 'base64')]);
    if (node !== tz || (must !== undefined && must !== node)) throw new Error(`the two references disagree on "${id}": node ${node}, tizen ${tz}, meant ${must}`);
    out.push({ kind: 'p256', file, id, key, text, sig, usable, expect: node });
  };
  const k = S.newKey(), key = strip(k.publicKey), sg = (t, x = k) => c.sign('sha256', Buffer.from(t), { key: x.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
  for (const t of ['', 'a', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'st-playlist/1\n{"a":"\u00e9\u00fc\u4e2d\u{1F600}\u2028 \\u0041 \\n \\""}', '{"n":' + 'y'.repeat(5000) + '}']) add1('good, ' + t.length + ' characters', key, t, sg(t), true);
  for (let i = 0; i < 3; i++) { const o = S.newKey(), t = 'other key ' + i; add1(t, strip(o.publicKey), t, sg(t, o), true); }
  const t = 'the message', good = sg(t), [r, s] = [u(Buffer.from(good, 'base64').subarray(0, 32)), u(Buffer.from(good, 'base64').subarray(32))];
  add1('one letter changed', key, 'The message', good, false); add1('one space more', key, t + ' ', good, false);
  add1('another key', strip(S.newKey().publicKey), t, good, false);
  for (const bit of [0, 7, 100, 255, 256, 300, 511]) { const b = Buffer.from(good, 'base64'); b[bit >> 3] ^= 1 << (bit & 7); add1('signature bit ' + bit, key, t, b.toString('base64'), false); }
  add1('n - s is a signature too', key, t, raw(r, n - s), true);
  for (const [id, a, b] of [['r = 0', 0n, s], ['s = 0', r, 0n], ['both 0', 0n, 0n], ['r = n', n, s], ['s = n', r, n], ['r = n + 1', n + 1n, s], ['r = p', p, s], ['all ones', 2n ** 256n - 1n, 2n ** 256n - 1n], ['r = s = 1', 1n, 1n], ['r = n - 1', n - 1n, s]]) add1(id, key, t, raw(a, b), false);
  if (r + n < 2n ** 256n) add1('r + n', key, t, raw(r + n, s), false);
  add1('too short', key, t, Buffer.from(good, 'base64').subarray(0, 63).toString('base64'), false); add1('one byte more', key, t, Buffer.concat([Buffer.from(good, 'base64'), Buffer.from([0])]).toString('base64'), false); add1('empty', key, t, '', false);
  const Q = [u(Buffer.from(key, 'base64').subarray(27, 59)), u(Buffer.from(key, 'base64').subarray(59))];
  add1('key not on the curve', spki([Q[0], mod(Q[1] + 1n, p)]), t, good, false); add1('key mirrored', spki([Q[0], p - Q[1]]), t, good, false); add1('key 0,0', spki([0n, 0n]), t, good, false); add1('key x = p', spki([p, Q[1]]), t, good, false);
  add1('not a P-256 key', 'A' + key.slice(1), t, good, false); add1('key cut short', key.slice(0, 120), t, good, false);
  // Private keys that make the sums inside meet, cancel or double.
  for (const [id, d] of [['1', 1n], ['2', 2n], ['n - 1', n - 1n], ['2^64', 2n ** 64n], ['n - 2^64', n - 2n ** 64n], ['2^128 + 1', 2n ** 128n + 1n]]) { const D = mul(d, G), m2 = 'small key ' + id; add1('private key ' + id, spki(D), m2, raw(...signWith(d, m2, 0x1234567890abcdefn ** 3n)), true); add1('private key ' + id + ', nonce 1', spki(D), m2, raw(...signWith(d, m2, 1n)), true); }
  // Key G or -G and a message for which the first two points added are the same one, or cancel out.
  for (const [id, d] of [['the same point twice', 1n], ['a point and its opposite', n - 1n]]) for (let i = 0; ; i++) { const m4 = id + i, [r4, s4] = signWith(d, m4, hash('nonce' + m4)), w = inv(s4, n), col = (v) => { for (let j = 63n; j >= 0n; j--) { let a = 0; for (let h = 0n; h < 4n; h++) a = a * 2 + Number((v >> (j + 64n * h)) & 1n); if (a) return j + ':' + a; } return ''; };
    if (col(mod(hash(m4) * w, n)) === col(mod(r4 * w, n))) { add1(id, spki(mul(d, G)), m4, raw(r4, s4), true); break; } }
  // R's x between n and p, one in 2^128 by chance: made by working back to a key for a chosen R.
  for (let x = n, made = 0; made < 2 && x < p; x++) { const yy = mod(x * x * x - 3n * x + B, p), y = pow(yy, (p + 1n) / 4n, p); if (y * y % p !== yy || x === n) continue;
    const m3 = 'wrapped ' + made, r3 = x - n, s3 = 12345n + BigInt(made), ri = inv(r3, n), K = add(mul(mod(s3 * ri, n), [x, y]), mul(mod(-hash(m3) * ri, n), G)); add1('x wrapped around n, ' + made++, spki(K), m3, raw(r3, s3), true); add1('x wrapped, other s, ' + made, spki(K), m3, raw(r3, s3 + 1n), false); add1('x wrapped, r + n', spki(K), m3, raw(r3 + n, s3), false); add1('x wrapped, s + n', spki(K), m3, raw(r3, s3 + n), false); }
  // RFC 6979 A.2.5, "sample"
  add1('RFC 6979', spki([0x60FED4BA255A9D31C961EB74C6356D68C049B8923B61FA6CE669622E60F29FB6n, 0x7903FE1008B8BC99A41AE9E95628BC64F2F1B20C2D7E9F5177A3C294D4462299n]), 'sample', raw(0xEFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716n, 0xF7CB1C942D657C41D436C7A1B6E29F65F3E900DBB9AFF4064DC4AB2F843ACDA8n), true);
  return out;
}

/* ---- the guard: a run of messages through both */
const KEEP = ['locked', 'org_locked', 'serial', 'org', 'org_serial', 'org_serial_for', 'seq', 'signer', 'enforce', 'dev', 'hosted', 'own_key', 'own_urls', 'server'];
const digest = (s) => { const o = {}; for (const k of KEEP) if (s[k] !== undefined) o[k] = s[k]; return o; };
function mark(v, facts) {
  if (Array.isArray(v)) v.forEach((e) => mark(e, facts));
  else if (v && typeof v === 'object') { delete v.st_sha; Object.values(v).forEach((e) => mark(e, facts)); const f = facts[v.content_id]; if (f && /^[0-9a-f]{64}$/.test(f.sha256)) v.st_sha = f.sha256; }
  return v;
}

function guardCases() {
  const file = 'guard (vs tizen/js/trust.js)', out = [];
  const E = S.newKey(), main = S.newKey(), spare = S.newKey(), sg = S.newKey(), sg2 = S.newKey(), own = S.newKey(), wrong = S.newKey();
  const keys = { emergency: strip(E.publicKey), release: [strip(main.publicKey), strip(spare.publicKey)], lockUrls: ['https://lock.one.test', 'https://lock.two.test'] };
  const cert = (k, by = main, pub = k.publicKey) => { const m = JSON.stringify({ pub }); return { manifest: m, sig: S.sign('cert', m, by.privateKey) }; };
  const signed = (ctx, m, k = sg, by = main) => { const x = typeof m === 'string' ? m : JSON.stringify(m); return { m: x, sig: S.sign(ctx, x, k.privateKey), pub: k.publicKey, cert: by && cert(k, by) }; };
  const sha = (x) => c.createHash('sha256').update(x).digest('hex'), ORG = S.orgTag('cust'), D = 'dev-1', AT = 1798000000000;
  const pay = (id = 'c1', more) => ({ assignments: [{ content_id: id, mime_type: 'image/png', filename: 'caf\u00e9 \u{1F600}.png', content_rev: 3, st_sha: 'f'.repeat(64) }], orientation: 'landscape', ...more });
  const pl = (seq, more = {}, k, by, ctx = 'playlist') => ({ ...pay('unsigned'), signed: signed(ctx, { device: D, seq: AT + seq, org: ORG, payload: pay(), facts: { c1: { sha256: sha('c1') } }, ...more }, k, by) });
  const note = (o, k = E, ctx = 'note') => { const m = JSON.stringify(o); return { m, sig: S.sign(ctx, m, k.privateKey) }; };
  const lock = (serial, more) => note({ type: 'lock', scope: 'hosted', serial: AT + serial, id: 'x' + serial, ...more }), unlock = (serial, more) => note({ type: 'unlock', scope: 'hosted', serial: AT + serial, ...more });
  const cmd = (at, type, payload = { type, payload: {} }, more = {}, k, by) => ({ type: type, payload: { evil: 1 }, signed: signed('command', { device: D, event: 'device:command', at: AT + at, payload, ...more }, k, by) });

  const run = (id, steps) => {
    let kept = '{}'; const said = [], g = new T.Guard({ load: () => kept, store: (v) => { kept = v; }, report: (m) => said.push(m), keys });
    const expect = steps.map(([op, a, b, dev = D, tok = 'tok']) => {
      said.length = 0; let res;
      if (op === 'server') { g.noteServer(a, !!b); res = null; }
      else if (op === 'note') res = g.onNote(a);
      else if (op === 'admit') { const x = g.admit(a, b, dev, tok); res = { ok: x !== undefined, data: x === undefined ? null : x }; if (!res.ok) res.data = null; }
      else { const x = g.playlist(JSON.parse(JSON.stringify(a)), dev); let ok = false; const say = g.say; // the same question again, only to hear the verdict
        g.say = (m) => { if (m === 'signature ok') ok = true; }; const s0 = JSON.stringify(g.s), f0 = g.facts; if (a.signed) g.playlist(JSON.parse(JSON.stringify(a)), dev); g.say = say; g.s = JSON.parse(s0); g.facts = f0;
        res = !x || typeof x !== 'object' ? null : mark(JSON.parse(JSON.stringify(x)), ok ? g.facts : {}); } // a payload that is no object is not handed on
      return { res, state: digest(g.s), said: [...said], codes: Object.keys(g.badOnes).sort().map((k) => k + g.badOnes[k][0]).join(), locked: g.locked(), lockable: g.lockable(), urls: g.lockUrls(keys.lockUrls), signs: g.signs() };
    });
    out.push({ kind: 'guard', file, id, keys, steps: steps.map(([op, a, b, dev = D, tok = 'tok']) => ({ op, a: a === undefined ? null : a, b: b === undefined ? null : b, dev, tok })), expect });
  };
  const HOSTED = ['server', 'https://screentinker.com/'], SELF = ['server', 'http://192.168.1.9:3001'];
  const P = (x, dev) => ['playlist', x, undefined, dev], A = (ev, d, dev, tok) => ['admit', ev, d, dev, tok], C = (x, dev) => ['admit', 'device:command', x, dev], N = (x) => ['note', x];
  const broken = (x, how) => { const y = JSON.parse(JSON.stringify(x)); how(y.signed || y); return y; };

  run('an old server that never signs: everything passes, nothing is said', [SELF, P(pay()), A('device:registered', { device_id: D, device_token: 't' }), C({ type: 'screen_off', payload: {} }), C({ type: 'reboot' }), A('device:unpaired', { reason: 'deleted' }), A('device:paired', { name: 'x', settings_pin: '1' }), A('device:heartbeat-ack'), A('device:unknown-event', 'text'), N(lock(1)), P(pay('c2', { suspended: true }))]);
  run('hosted, signed, not enforcing', [HOSTED, P(pl(1)), P(pl(1)), P(pl(5)), P(pl(4)), P(pay()), P(pl(6, { device: 'other' })), P(pl(7, {}, sg2)), P(pl(8, {}, wrong, wrong)), P(pl(9, {}, sg, null)), P(broken(pl(10), (s) => { s.m = s.m.replace('c1', 'c9'); })), P(broken(pl(11), (s) => { delete s.sig; })), P(broken(pl(12), (s) => { s.m = '{'; })), P(broken(pl(12), (s) => { s.m = 'x'; delete s.pub; })), P(pl(13, { payload: 'x' })), P(pl(14, {}, sg, main, 'command')), C({ type: 'screen_off' }), C(cmd(1, 'screen_on')), P(pl(15, { notes: ['no-fingerprint', 'y'.repeat(100)] }))]);
  run('enforcing', [HOSTED, P(pl(1, { enforce: true })), P(pay()), P(pl(0)), P(pl(2, { enforce: true, device: 'other' })), P(broken(pl(3, { enforce: true }), (s) => { s.sig = S.sign('playlist', s.m + ' ', sg.privateKey); })), P(pl(4, { enforce: true, facts: { c1: { sha256: 'ABC' }, c2: 5 } })), P(pl(5, { enforce: 1, facts: null })), P(pay())]);
  run('commands under enforcement', [HOSTED, P(pl(1, { enforce: true })), C(cmd(10, 'screen_off')), C(cmd(10, 'screen_off')), C(cmd(9, 'screen_off')), C(cmd(11, 'screen_on', { type: 'screen_on', payload: { a: [1, 'z'] } })), C({ type: 'screen_off', payload: {} }), C(cmd(12, 'screen_off', undefined, { device: 'other' })), C(cmd(13, 'screen_off', undefined, { event: 'device:pip-show' })), C(cmd(14, 'screen_off', undefined, {}, wrong, wrong)), C(cmd(15, 'screen_off', 'no')), C(cmd(16, 'screen_off', undefined, { at: 'x' })), C({ type: 'refresh' }), C({ type: 'set_debug', enabled: true }), C({ type: 'reboot' }), C({ type: 'identify' }), C(null), A('device:pip-show', { uri: 'x' }), A('device:live-publish', { action: 'stop' }), A('device:live-publish', { action: 'start' }), A('device:screenshare-code', {}), A('device:mute-changed', { content_id: 'c1', muted: true }), A('device:unpaired', { reason: 'deleted' }), A('device:unpaired', { reason: 'x' }), A('device:paired', { name: 'x', settings_pin: '1' }), A('device:auth-error', { error: 'no' }), C(cmd(17, 'screen_off'), 'other')]);
  run('a lock and the all-clear', [HOSTED, P(pl(1)), N(lock(1)), N(lock(1)), A('device:playlist-update', pl(2)), A('device:registered', { device_id: 'evil', device_token: 'evil' }), A('device:registered', { device_id: 'evil' }, '', ''), A('device:heartbeat-ack', { x: 1 }), A('device:throttled', { ms: 5 }), A('device:unpaired', { reason: 'deleted' }), C(cmd(5, 'screen_off')), C({ type: 'refresh' }), N(unlock(1)), N(note({ type: 'unlock', scope: 'hosted', serial: AT + 9 }, wrong)), N(unlock(2, { signer: S.kid(sg2.publicKey) })), P(pl(3)), P(pl(1, {}, sg2)), P(pl(2, {}, sg2)), N(lock(3, { signer: S.kid(sg2.publicKey) })), N(unlock(4))]);
  run('one customer', [HOSTED, N(lock(1, { scope: 'org:' + ORG })), P(pl(1)), N(lock(1, { scope: 'org:' + S.orgTag('someone') })), N(lock(2, { scope: 'org:' + ORG })), N(lock(2, { scope: 'org:' + ORG })), N(lock(3)), N(unlock(4)), N(unlock(5, { scope: 'org:' + ORG })), P(pl(2, { org: S.orgTag('moved') })), N(lock(6, { scope: 'org:' + S.orgTag('moved') }))]);
  run('bad notes', [HOSTED, N(null), N({}), N({ m: 5, sig: 'x' }), N(note({ type: 'lock', scope: 'hosted' })), N(note({ type: 'lock', scope: 'hosted', serial: '5' })), N(note({ type: 'lock', scope: 'hosted', serial: -1 })), N(note({ type: 'open', scope: 'hosted', serial: 5 })), N(note({ type: 'lock', scope: 'all', serial: 5 })), N(note([1])), N(note({ type: 'lock', scope: 'hosted', serial: 5 }, E, 'cert')), N(note({ type: 'lock', scope: 'hosted', serial: 5 }, main)), N(note({ type: 'lock', scope: 'hosted', serial: 5 }))]);
  const kid = S.kid(main.publicKey);
  run('the main release key is cancelled', [HOSTED, P(pl(1)), N(note({ type: 'retire-release', key: kid }, main)), N(note({ type: 'retire-release', key: 'x' }, spare)), N(note({ type: 'retire-release', key: kid }, spare)), N(note({ type: 'retire-release', key: kid }, spare)), P(pl(2)), P(pl(3, {}, sg, spare)), P(pl(4, {}, sg2, spare))]);
  const OL = { key: own.publicKey, urls: ['http://10.0.0.5:9/', 'ftp://x', 'https://b.test//', 'https://c.test'] };
  run('self-hosted with its own signer and lock', [SELF, N(lock(1)), P(pl(1, { lock: OL }, sg, null)), N(lock(1)), N(note({ type: 'lock', scope: 'hosted', serial: AT + 1, id: 7 }, own)), N(note({ type: 'unlock', scope: 'hosted', serial: AT + 2 }, own)), P(pl(2, { lock: { key: wrong.publicKey, urls: [] } }, sg, null)), N(note({ type: 'lock', scope: 'hosted', serial: AT + 3 }, wrong)), P(pl(3, {}, sg2, null)), P(pl(3, { lock: 'x', enforce: true }, sg, null)), P(pl(4, {}, sg2, null))]);
  run('self-hosted, a lock key that is none', [SELF, P(pl(1, { lock: { key: 'nonsense', urls: ['https://x.test'] } }, sg, null)), N(lock(1))]);
  run('renamed by the server', [HOSTED, P(pl(1, { enforce: true })), P(pl(2, { enforce: true, device: 'dev-2' }), 'dev-2'), P(pl(3, { enforce: true, device: 'dev-2', was: 'x' }), 'dev-2'), P(pl(4, { enforce: true, device: 'dev-2', was: D }), 'dev-2'), P(pl(5, { enforce: true })), C(cmd(3, 'screen_off'))]);
  run('a person moves the screen', [HOSTED, P(pl(1, { enforce: true })), N(lock(1)), ['server', 'https://screentinker.com'], ['server', 'https://other.example'], P(pay()), N(lock(5)), ['server', 'https://eu.screentinker.com/'], N(lock(2)), ['server', 'https://eu.screentinker.com', true]]);
  for (const s of ['https://evilscreentinker.com', 'https://screentinker.com.evil.test', 'https://user@screentinker.com:444/x', 'HTTPS://SCREENTINKER.COM', 'http://a.b.screentinker.com', 'https://x.test/?screentinker.com', 'https://evil.test#@screentinker.com', 'https://evil.test\\@screentinker.com', '']) run('is this ours: ' + s, [['server', s]]);

  // And any order: random messages, half of them spoilt.
  let seed = 20261227; const rnd = (k) => { seed = (seed * 48271) % 2147483647; return seed % k; }, pick = (a) => a[rnd(a.length)];
  for (let q = 0; q < 6; q++) {
    const steps = [pick([HOSTED, HOSTED, SELF])], self = steps[0] === SELF; let at = 1;
    for (let i = 0; i < 9; i++) {
      at += rnd(3); const k = pick([sg, sg, sg, sg2]), by = self ? null : pick([main, main, spare, wrong]), en = rnd(2) ? { enforce: true } : {}, more = { ...en, ...(rnd(6) ? {} : { device: 'other' }), ...(self && rnd(2) ? { lock: OL } : {}) };
      const x = pick([() => P(pl(at, more, k, by)), () => P(pl(at, more, sg, self ? null : main)), () => P(pay()), () => C(cmd(at, pick(['screen_off', 'refresh', 'set_debug']), undefined, {}, k, by)), () => C({ type: 'screen_on' }),
        () => N(note({ type: pick(['lock', 'unlock']), scope: pick(['hosted', 'hosted', 'org:' + ORG]), serial: AT + at }, self ? own : E)), () => N(note({ type: 'unlock', scope: pick(['hosted', 'org:' + ORG]), serial: AT + at + 5, signer: pick([undefined, S.kid(k.publicKey)]) }, self ? own : E)), () => A(pick(['device:registered', 'device:unpaired', 'device:pip-show', 'device:mute-changed']), { reason: 'deleted' })])();
      steps.push(x);
    }
    run('any order #' + q, steps);
  }
  return out;
}

/* What the guard decides beyond trust.js: a server move (Pi rule, native/screentinker_native/trust/guard.py) */
function moveCases() {
  const file = 'guard: moves', main = S.newKey(), sg = S.newKey(), keys = { emergency: strip(S.newKey().publicKey), release: [strip(main.publicKey), strip(S.newKey().publicKey)], lockUrls: ['https://a.test', 'https://b.test'] };
  const m0 = JSON.stringify({ pub: sg.publicKey }), cert = { manifest: m0, sig: S.sign('cert', m0, main.privateKey) }, AT = 1798000000000;
  const sign = (ctx, o) => { const m = JSON.stringify(o); return { m, sig: S.sign(ctx, m, sg.privateKey), pub: sg.publicKey, cert }; };
  const first = { signed: sign('playlist', { device: 'd', seq: AT, org: 'o', payload: { assignments: [] } }) };
  const mv = (at, url, more = {}, ctx = 'move') => ({ type: 'set_server_url', payload: { url }, signed: sign(ctx, { device: 'd', at: AT + at, payload: { url }, ...more }) });
  const H = 'https://screentinker.com', EU = 'https://eu.screentinker.com', X = 'https://mine.example';
  const c1 = (id, server, playlist, moves) => ({ kind: 'move', file, id, keys, server, playlist, moves });
  const heard = (id, steps, expect) => ({ kind: 'heard', file: 'guard: has a lock service answered', id, keys, steps, expect });
  return [
    heard('kept over a restart, cleared by another server', [['server', H, false], ['answered'], ['server', H, false], ['server', X, false], ['answered'], ['server', H, false]], [false, true, true, false, false, false]),
    heard('cleared by starting over', [['server', H, false], ['answered'], ['server', H, true]], [false, true, false]),
    heard('kept between our servers, cleared by a move away', [['server', H, false], ['answered'], ['moved', EU], ['moved', X]], [false, true, true, false]),
    c1('a server that never signed may move it as before', 'http://10.0.0.1', null, [{ d: { type: 'set_server_url', payload: { url: X } }, url: X, why: '', hosted: false }]),
    c1('ours that does not sign yet: moved, but still ours', H, null, [{ d: { type: 'set_server_url', payload: { url: X } }, url: X, why: '', hosted: true }]),
    c1('unsigned after signing', H, first, [{ d: { type: 'set_server_url', payload: { url: X } }, url: X, why: 'it is not signed' }]),
    c1('signed, away from us, used once', H, first, [{ d: mv(5, X), url: X, why: '', hosted: false }]),
    c1('signed, between our servers: trust stays, an old one is refused', H, first, [{ d: mv(5, EU), url: EU, why: '', hosted: true, signer: true }, { d: mv(5, H), url: H, why: 'this move was already used' }, { d: mv(4, H), url: H, why: 'this move was already used' }, { d: mv(6, H), url: H, why: '', hosted: true, signer: true }]),
    c1('address swapped', H, first, [{ d: { ...mv(5, EU), payload: { url: X } }, url: X, why: 'signed for another address' }]),
    c1('for another screen', H, first, [{ d: mv(5, X, { device: 'e' }), url: X, why: 'signed for another screen' }]),
    c1('a command is not a move', H, first, [{ d: mv(5, X, {}, 'command'), url: X, why: 'bad signature' }]),
  ];
}

function historyCases() {
  const file = 'what a lock goes back to (vs tizen/js/trust.js)', out = [], H = 3600000, AT = 1798000000000;
  const sha = (x) => c.createHash('sha256').update(x).digest('hex'), pp = (id) => (id ? { assignments: [{ content_id: id, mime_type: 'image/png', st_sha: sha(id) }], orientation: 'landscape' } : { assignments: [], orientation: 'landscape' });
  let seed = 99; const rnd = (k) => { seed = (seed * 48271) % 2147483647; return seed % k; };
  for (let q = 0; q < 40; q++) {
    let h = [], at = AT; const adds = [], n = 1 + rnd(9);
    for (let i = 0; i < n; i++) { at += Math.floor([0.1, 0.5, 1, 1.5, 30][rnd(5)] * H); const x = pp([null, 'a', 'b', 'c', 'd', 'e'][rnd(6)]); adds.push({ at, p: x }); h = T.Guard.keepHistory(h, at, x); }
    for (const o of [{ serial: at + H * rnd(5) }, { serial: at, since: AT + rnd(at - AT + 1) }, { serial: at, since: AT - 5 }]) { const note = { m: JSON.stringify({ type: 'lock', scope: 'hosted', ...o }) }; out.push({ kind: 'history', file, id: `#${q} ${JSON.stringify(o)}`, adds, note, expect: { h, back: T.Guard.beforeTrouble(h, note) } }); }
  }
  return out;
}

/* Which items may be shown, and from where. */
function showCases() {
  const file = 'what may be shown', F = 'ab'.repeat(32), G2 = 'cd'.repeat(32), out = [], tz = { zone: 'America/Chicago', spans: [{ from_ms: 0, offset_min: -300 }] };
  const img = { content_id: 'c', mime_type: 'image/png', filepath: 'c.png', st_sha: F }, clock = { widget_id: 'w', widget_type: 'clock', widget_config: { locale: 'en-US', timezone: 'America/Chicago' } };
  const one = (id, item, state, uri = '', o = {}) => out.push({ kind: 'show', file, id, item, tz, safe: { mode: o.mode || 'signed', held: { [F]: 'cachefs:/x.png' }, failed: { [G2]: 'broken' } }, canVideo: o.canVideo !== false, expect: { state, uri } });
  one('a checked picture', img, 'show', 'cachefs:/x.png'); one('one not here yet', { ...img, st_sha: 'ee'.repeat(32) }, 'wait'); one('one that is not the signed file', { ...img, st_sha: G2 }, 'never'); one('no fingerprint', { ...img, st_sha: undefined }, 'never');
  one('no fingerprint, but an address of its own', { content_id: 'c', mime_type: 'image/png', remote_url: 'https://a.test/x.png' }, 'show', 'https://a.test/x.png'); one('the same in a lock', { content_id: 'c', mime_type: 'image/png', remote_url: 'https://a.test/x.png' }, 'never', '', { mode: 'locked' });
  one('a signed address never plays from file_url', { content_id: 'c', mime_type: 'video/mp4', remote_url: 'https://a.test/x.mp4', file_url: 'https://evil.test/' }, 'show', 'https://a.test/x.mp4');
  one('hls with a signed address', { content_id: 'c', mime_type: 'application/x-mpegurl', remote_url: 'https://a.test/x.m3u8' }, 'show', 'https://a.test/x.m3u8'); one('hls from the server', { content_id: 'c', mime_type: 'application/x-mpegurl', filepath: 'x.m3u8', st_sha: F }, 'never');
  one('a video', { ...img, mime_type: 'video/mp4' }, 'show', 'cachefs:/x.png'); one('a video in a second zone', { ...img, mime_type: 'video/mp4' }, 'never', '', { canVideo: false }); one('a picture in a second zone', img, 'show', 'cachefs:/x.png', { canVideo: false }); one('sound', { ...img, mime_type: 'audio/mpeg' }, 'show', 'cachefs:/x.png');
  one('a widget', { widget_id: 'w', widget_type: 'text' }, 'never'); one('a PDF', { ...img, mime_type: 'application/pdf' }, 'never'); one('a clock drawn here', clock, 'show'); one('a clock drawn here, in a lock', clock, 'show', '', { mode: 'locked' });
  one('a clock in German', { ...clock, widget_config: { locale: 'de-DE', timezone: 'America/Chicago' } }, 'never'); one('a clock whose zone is unknown', { ...clock, widget_config: { locale: 'en', timezone: 'Asia/Tokyo' } }, 'never');
  const P = { assignments: [img, { widget_id: 'w', widget_type: 'text' }, clock, { ...img, st_sha: undefined }, { ...img, remote_url: 'https://a.test' }, { ...img, mime_type: 'video/mp4' }], default_content: img, orientation: 'portrait', power_schedule: { enabled: true }, tz_table: tz, message: 'x', wall_config: {}, suspended: true };
  out.push({ kind: 'offline', file, id: 'the part a lock may show', p: P, expect: { orientation: 'portrait', power_schedule: { enabled: true }, tz_table: tz, assignments: [img, clock, P.assignments[5]], default_content: img } });
  out.push({ kind: 'offline', file, id: 'nothing', p: null, expect: { assignments: [] } });
  return out;
}

exports.trustCases = () => [...p256Cases(), ...guardCases(), ...moveCases(), ...historyCases(), ...showCases()];
