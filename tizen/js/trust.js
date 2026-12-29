/*
 * Does this screen still trust its server? The Samsung twin of trust/TrustGuard.kt and
 * trust/guard.py, same rules. ES5 and no WebCrypto: the oldest panels have neither BigInt nor
 * crypto.subtle for a packaged app, so SHA-256 and the P-256 check are here (checking only, no secrets).
 */
(function (root) {
  'use strict';

  // ---- SHA-256, fed in pieces (a video arrives a megabyte at a time)
  var K = [], H0 = [];
  (function () {
    function frac(x) { return ((x - Math.floor(x)) * 4294967296) | 0; }
    for (var n = 2; K.length < 64; n++) {
      var prime = true;
      for (var d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
      if (!prime) continue;
      if (H0.length < 8) H0.push(frac(Math.pow(n, 1 / 2)));
      K.push(frac(Math.pow(n, 1 / 3)));
    }
  })();
  function Sha() { this.h = H0.slice(); this.buf = []; this.n = 0; this.w = new Array(64); }
  Sha.prototype.block = function (b, o) {
    var w = this.w, h = this.h, i, x, y;
    for (i = 0; i < 16; i++, o += 4) w[i] = (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
    for (; i < 64; i++) {
      x = w[i - 15]; y = w[i - 2];
      w[i] = (w[i - 16] + w[i - 7] + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ (x >>> 3)) +
        ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ (y >>> 10))) | 0;
    }
    var a = h[0], b1 = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], q = h[7], t1, t2;
    for (i = 0; i < 64; i++) {
      t1 = (q + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      t2 = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b1) ^ (a & c) ^ (b1 & c))) | 0;
      q = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b1; b1 = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b1) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + q) | 0;
  };
  Sha.prototype.update = function (b) {
    var i = 0;
    this.n += b.length;
    if (this.buf.length) {
      while (i < b.length && this.buf.length < 64) this.buf.push(b[i++]);
      if (this.buf.length < 64) return this;
      this.block(this.buf, 0); this.buf = [];
    }
    for (; i + 64 <= b.length; i += 64) this.block(b, i);
    for (; i < b.length; i++) this.buf.push(b[i]);
    return this;
  };
  Sha.prototype.digest = function () {
    var bits = this.n * 8, pad = [128], i, out = [];
    while ((this.n + pad.length) % 64 !== 56) pad.push(0);
    for (i = 7; i >= 0; i--) pad.push(Math.floor(bits / Math.pow(256, i)) & 255);
    this.update(pad);
    for (i = 0; i < 32; i++) out.push((this.h[i >> 2] >>> (24 - 8 * (i & 3))) & 255);
    return out;
  };
  /** To carry on after a restart: plain numbers, kept with the half-finished download. */
  Sha.prototype.state = function () { return { h: this.h, b: this.buf, n: this.n }; };
  Sha.from = function (s) { var x = new Sha(); if (s) { x.h = s.h.slice(); x.buf = s.b.slice(); x.n = s.n; } return x; };
  function hex(b) { return b.map(function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join(''); }
  function utf8(s) { s = unescape(encodeURIComponent(s)); var b = []; for (var i = 0; i < s.length; i++) b.push(s.charCodeAt(i)); return b; }
  var A64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function unb64(s) {
    s = String(s || '').replace(/=+$/, '');
    var out = [], acc = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var v = A64.indexOf(s.charAt(i));
      if (v < 0) return [];
      acc = ((acc << 6) | v) & 0xffffff; bits += 6;
      if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); }
    }
    return out;
  }

  // ---- P-256. Numbers are 12 limbs of 22 bits (Montgomery, R = 2^264): every sum stays under 2^53.
  var L = 12, W = 22, M = (1 << W) - 1;
  function fromBytes(b) {
    var a = [], i, j, bit;
    for (i = 0; i < L; i++) a.push(0);
    for (i = 0; i < b.length * 8; i++) {
      bit = (b[b.length - 1 - (i >> 3)] >> (i & 7)) & 1;
      if (bit) { j = Math.floor(i / W); a[j] |= 1 << (i % W); }
    }
    return a;
  }
  function fromHex(h) { var b = []; for (var i = 0; i < h.length; i += 2) b.push(parseInt(h.substr(i, 2), 16)); return fromBytes(b); }
  function cmp(a, b) { for (var i = L - 1; i >= 0; i--) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; }
  function zero(a) { for (var i = 0; i < L; i++) if (a[i]) return false; return true; }
  function rawSub(a, b) { var r = [], c = 0; for (var i = 0; i < L; i++) { var t = a[i] - b[i] - c; c = t < 0 ? 1 : 0; r.push(t & M); } return r; }
  function rawAdd(a, b) { var r = [], c = 0; for (var i = 0; i < L; i++) { var t = a[i] + b[i] + c; r.push(t & M); c = t >> W; } return r; }
  function Field(h) {
    this.m = fromHex(h);
    var inv = 1, m0 = this.m[0], i;
    for (i = 0; i < 5; i++) inv = Math.imul ? Math.imul(inv, 2 - Math.imul(m0, inv)) : mul32(inv, 2 - mul32(m0, inv));
    this.k = (-inv) & M;
    var x = fromHex('01');
    for (i = 0; i < 2 * L * W; i++) x = this.add(x, x);
    this.r2 = x;
    this.one = this.to(fromHex('01'));
  }
  function mul32(a, b) { return (((a >>> 16) * b << 16) + (a & 65535) * b) | 0; }
  Field.prototype.add = function (a, b) { var r = rawAdd(a, b); return cmp(r, this.m) >= 0 ? rawSub(r, this.m) : r; };
  Field.prototype.sub = function (a, b) { return cmp(a, b) >= 0 ? rawSub(a, b) : rawSub(rawAdd(a, this.m), b); };
  Field.prototype.mul = function (a, b) {
    var t = [], i, j, u, c, m = this.m;
    for (i = 0; i <= L; i++) t.push(0);
    for (i = 0; i < L; i++) {
      for (j = 0; j < L; j++) t[j] += a[i] * b[j];
      u = ((t[0] & M) * this.k) & M;
      for (j = 0; j < L; j++) t[j] += u * m[j];
      c = Math.floor(t[0] / (M + 1));
      for (j = 0; j < L; j++) t[j] = t[j + 1];
      t[0] += c; t[L] = 0;
    }
    c = 0;
    for (i = 0; i < L; i++) { u = t[i] + c; t[i] = u % (M + 1); c = Math.floor(u / (M + 1)); }
    t.length = L;
    return cmp(t, m) >= 0 ? rawSub(t, m) : t;
  };
  Field.prototype.to = function (a) { return this.mul(a, this.r2); };
  Field.prototype.inv = function (a) {                      // a^(m-2)
    var e = rawSub(this.m, fromHex('02')), r = this.one;
    for (var i = 255; i >= 0; i--) { r = this.mul(r, r); if (bitOf(e, i)) r = this.mul(r, a); }
    return r;
  };
  function bitOf(a, i) { return (a[Math.floor(i / W)] >> (i % W)) & 1; }
  var P = new Field('ffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
  var N = new Field('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  var B = P.to(fromHex('5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b'));
  var G = [P.to(fromHex('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296')),
    P.to(fromHex('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')), P.one];
  function dbl(p) {
    if (!p || zero(p[1])) return null;
    var d = P.mul(p[2], p[2]), g = P.mul(p[1], p[1]), b = P.mul(p[0], g), t = P.mul(P.sub(p[0], d), P.add(p[0], d));
    var a = P.add(P.add(t, t), t), b4 = P.add(b, b); b4 = P.add(b4, b4);
    var x = P.sub(P.mul(a, a), P.add(b4, b4)), yz = P.add(p[1], p[2]), g8 = P.mul(g, g);
    g8 = P.add(g8, g8); g8 = P.add(g8, g8); g8 = P.add(g8, g8);
    return [x, P.sub(P.mul(a, P.sub(b4, x)), g8), P.sub(P.sub(P.mul(yz, yz), g), d)];
  }
  function plus(p, q) {
    if (!p) return q;
    if (!q) return p;
    var z1 = P.mul(p[2], p[2]), z2 = P.mul(q[2], q[2]), u1 = P.mul(p[0], z2), u2 = P.mul(q[0], z1);
    var s1 = P.mul(p[1], P.mul(q[2], z2)), s2 = P.mul(q[1], P.mul(p[2], z1)), h = P.sub(u2, u1), r = P.sub(s2, s1);
    if (zero(h)) return zero(r) ? dbl(p) : null;
    var h2 = P.mul(h, h), h3 = P.mul(h2, h), v = P.mul(u1, h2), x = P.sub(P.sub(P.mul(r, r), h3), P.add(v, v));
    return [x, P.sub(P.mul(r, P.sub(v, x)), P.mul(s1, h3)), P.mul(h, P.mul(p[2], q[2]))];
  }
  var SPKI = '3059301306072a8648ce3d020106082a8648ce3d03010703420004';
  function point(der) {
    if (der.length !== 91 || hex(der.slice(0, 27)) !== SPKI) return null;
    var x = fromBytes(der.slice(27, 59)), y = fromBytes(der.slice(59, 91));
    if (cmp(x, P.m) >= 0 || cmp(y, P.m) >= 0) return null;
    x = P.to(x); y = P.to(y);
    var right = P.add(P.sub(P.mul(P.mul(x, x), x), P.add(P.add(x, x), x)), B);
    return cmp(P.mul(y, y), right) === 0 ? [x, y, P.one] : null;
  }
  function verifyBytes(msg, sig, der) {
    var q = point(der);
    if (!q || sig.length !== 64) return false;
    var r = fromBytes(sig.slice(0, 32)), s = fromBytes(sig.slice(32));
    if (zero(r) || zero(s) || cmp(r, N.m) >= 0 || cmp(s, N.m) >= 0) return false;
    var e = fromBytes(new Sha().update(msg).digest());
    if (cmp(e, N.m) >= 0) e = rawSub(e, N.m);
    var w = N.inv(N.to(s)), u1 = N.mul(e, w), u2 = N.mul(r, w), gq = plus(G, q), p = null;
    for (var i = 255; i >= 0; i--) {
      p = dbl(p);
      var a = bitOf(u1, i), b = bitOf(u2, i);
      if (a || b) p = plus(p, a && b ? gq : a ? G : q);
    }
    if (!p) return false;
    var zz = P.mul(p[2], p[2]);
    if (cmp(P.mul(P.to(r), zz), p[0]) === 0) return true;
    var rn = rawAdd(r, N.m);                                // x may have wrapped once around n
    return cmp(rn, P.m) < 0 && cmp(P.mul(P.to(rn), zz), p[0]) === 0;
  }

  // ---- the guard
  /* The public keys this player trusts. Set by ops/set-player-keys.py, never by hand. */
  var KEYS = {
    emergency: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfDtCQjYfsvjoSU3pTfcwfiiyFBWYGjS31n74SPHZ+TYXFzI9mAnOo6bLyCuwk8kJEvukSX8Vim2NtdogmTPfbw==',
    release: ['MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfidN4ZVr1cwUTIKhFpVzRo62AFgBA5NZzqCOvBJUrhWGQQWVULjt3bF3k+hA3DxcVOMkSgqmlh/YhFFH/7HQCA==',
      'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAENf0iZTHksZHWkj/ezK8+kDax8JPqwwPFG4CWXjy1GHDKwGrd+gbFLIBqxtWcqLsBVzSve9oQOrwK6OLj3LnXww=='], // main, spare
    // Asked side by side, so one domain, provider or relay that is down, or keeps quiet, cannot hide a lock. Placeholders: nothing answers yet.
    lockUrls: ['https://lock.screentinker.com', 'https://lock.bytetinker.com']
  };
  // ⚠️ Turn one on only after a signed update was seen to install on a real panel or player of that kind: until then a missing or wrong
  // signature is only logged, because a screen that refuses every update cannot be repaired from afar.
  var SIGNED_UPDATES = { lg: false, brightsign: false };
  var FORGET = ['signer', 'seq', 'org', 'org_locked', 'org_serial', 'org_serial_for', 'enforce', 'cmd_at', 'dev', 'own_key', 'own_urls', 'heard'];
  var SIGNED = { 'device:pip-show': 1, 'device:screenshare-start': 1, 'device:talk-start': 1, 'device:remote-start': 1, 'device:remote-touch': 1, 'device:remote-key': 1, 'device:live-publish': 1, 'device:command': 1,
    'device:wifi-networks': 1, 'device:trigger-wire': 1, 'device:settings-pin': 1, 'device:content-delete': 1, 'device:screenshare-code': 1 };
  // Harmless, and what gets a screen out of trouble when the signer is down.
  var UNSIGNED_OK = { refresh: 1, update: 1, identify: 1, reboot: 1, set_server_url: 1 };
  var SAFE = ['layout', 'orientation', 'background_color', 'timezone', 'playback_order', 'power_schedule', 'preload_mode'];
  function strip(pem) { return String(pem || '').replace(/-----[^-]+-----|\s/g, ''); }
  function verify(label, text, sig, key) { try { return verifyBytes(utf8(label + '\n' + text), unb64(sig), unb64(key)); } catch (e) { return false; } }
  function keyId(b64) { return hex(new Sha().update(unb64(b64)).digest()).slice(0, 16); }
  function ours(url) {
    var m = /^https?:\/\/([^\/?#\\]*)/i.exec(String(url || '')), h = m ? m[1].replace(/^.*@/, '').replace(/:\d*$/, '').toLowerCase() : '';
    return h === 'screentinker.com' || /\.screentinker\.com$/.test(h);
  }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  /* Is version a older than b? X.Y.Z, or X.Y.Z-rcN (or ~rcN), which comes before X.Y.Z. Unreadable counts as older. As check_update.py. */
  function older(a, b) {
    function key(v) {
      var m = /^(\d+)\.(\d+)\.(\d+)(?:[-~]([0-9A-Za-z.]+))?$/.exec(String(v)); if (!m) return null;
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? 0 : 1].concat(((m[4] || '').match(/\d+|[A-Za-z]+/g) || []).map(function (x) { return /^\d/.test(x) ? Number(x) : x; }));
    }
    var p = key(a), q = key(b), i; if (!p || !q) return true;
    for (i = 0; i < Math.max(p.length, q.length); i++) {
      if (p[i] === q[i]) continue;
      if (p[i] === undefined || q[i] === undefined) return p[i] === undefined;
      return typeof p[i] === typeof q[i] ? p[i] < q[i] : typeof p[i] === 'string';
    }
    return false;
  }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

  /** Each fingerprint with the revision of the file it is for. */
  function withRevs(facts, payload) {
    var revs = {}, out = {};
    (function walk(v, depth) {
      if (depth > 40 || !v || typeof v !== 'object') return;
      if (!Array.isArray(v) && v.content_id && v.content_rev) revs['$' + v.content_id] = Number(v.content_rev) || 0;
      Object.keys(v).forEach(function (k) { walk(v[k], depth + 1); });
    })(payload, 0);
    Object.keys(facts || {}).forEach(function (id) { if (isObj(facts[id])) out[id] = { sha256: facts[id].sha256, rev: revs['$' + id] || 0 }; });
    return out;
  }

  /** opts: load() -> string, store(string), report(string), keys */
  function Guard(opts) {
    this.o = opts; this.keys = opts.keys || KEYS; this.said = {}; this.saidN = 0; this.badOnes = {};
    try { this.s = JSON.parse(opts.load() || '{}') || {}; } catch (e) { this.s = {}; }
    this.facts = this.s.facts || {};
  }
  var g = Guard.prototype;
  g.save = function () { this.o.store(JSON.stringify(this.s)); };
  /** Remembered for the lock service, which tells the owner: a hacked server would keep it quiet. Only what kind and how often, as
   *  three letters: playlist/widget/file/move/command, unsigned/signature wrong, refused/only reported. */
  g.refused = function (m) {
    var no = /^(REFUSED|would refuse) (?:this (playlist|file|download)|(widget|move)\b)?/.exec(m), now = Date.now(), c, b;
    if (!no || /until it is checked/.test(m)) return;
    c = ({ playlist: 'p', file: 'f', download: 'f', widget: 'w', move: 'm' }[no[2] || no[3]] || 'c') + (/it is not signed/.test(m) ? 'u' : 's') + (no[1] === 'REFUSED' ? 'r' : 'o');
    b = own(this.badOnes, c) ? this.badOnes[c] : null;
    this.badOnes[c] = b && now - b[2] < 3600000 ? [b[0] + 1, b[1], now] : [1, now, now];
  };
  /** For the question to the lock service: what was refused since `after`. Empty nearly always. */
  g.bad = function (after) {
    var b = this.badOnes, now = Date.now();
    return Object.keys(b).sort().filter(function (c) { return b[c][2] > after; }).map(function (c) { return c + ':' + Math.min(b[c][0], 999999) + ':' + Math.max(0, Math.round((now - b[c][1]) / 1000)); }).join(',');
  };
  g.say = function (m) { this.refused(m); if (this.saidN < 200 && !own(this.said, m)) { this.said[m] = 1; this.saidN++; if (this.o.report) this.o.report(m); } };
  g.locked = function () { return !!(this.s.locked || this.s.org_locked); };
  g.hosted = function () { return !!this.s.hosted; };
  /** Hosted: our emergency key may lock it. Self-hosted: nobody, unless its own signer named its owner's key. */
  g.lockable = function () { return this.hosted() || !!this.s.own_key; };
  /** A lock service has answered this screen before. Only then is one worth waiting for at a start. */
  g.heard = function () { return !!this.s.heard; };
  g.answered = function () { if (!this.s.heard) { this.s.heard = true; this.save(); } };
  /** Where to ask for a lock. A self-hosted screen never contacts us, only an address its owner gave. */
  g.lockUrls = function (oursList) { return this.hosted() ? oursList : this.s.own_key ? this.s.own_urls || [] : []; };
  /** From a good signature of a self-hosted signer. The first key stays: a signer taken over later can move the address, never replace the key. */
  g.ownLock = function (o) {
    if (this.hosted() || !isObj(o)) return;
    var k = this.s.own_key || strip(o.key), pt = null; try { pt = point(unb64(k)); } catch (e) { /* not a key */ }
    if (!pt) return;
    this.s.own_key = k;
    this.s.own_urls = (Array.isArray(o.urls) ? o.urls : []).filter(function (u) { return typeof u === 'string' && /^https?:\/\//.test(u); }).slice(0, 2).map(function (u) { return u.replace(/\/+$/, ''); });
  };
  g.enforce = function () { return !!this.s.enforce; };
  g.org = function () { return this.s.org || ''; };
  g.orgSerial = function () { return this.s.org_serial_for === this.org() ? this.s.org_serial || 0 : 0; };
  g.mark = function () { return [this.s.serial || 0, this.org(), this.orgSerial(), !!this.s.retired].join('/'); };
  /** The id this screen was last signed under. The server hands out ids, so its word alone does not change this: a hacked one
   *  could call every screen "A" and send them all what was signed for A. */
  g.verifiedId = function () { return this.s.dev || ''; };
  g.notMe = function (m, deviceId) {
    return m.device !== deviceId ? 'signed for another screen' : this.s.dev && this.s.dev !== deviceId ? 'the server calls this screen by another name' : '';
  };
  g.no = function () { return this.enforce() ? 'REFUSED' : 'would refuse'; };
  /** The address, always chosen by a person at the screen on this platform: a new one starts over. */
  g.noteServer = function (url, startOver) {
    var now = String(url || '').replace(/\/+$/, ''), s = this.s, before = JSON.stringify(s);
    if (startOver || (s.server && now && s.server !== now)) {
      FORGET.concat(['hosted', 'locked', 'serial', 'facts']).forEach(function (k) { delete s[k]; });
      this.facts = {}; this.cmdAt = 0;
    }
    if (now) s.server = now;
    if (ours(now)) s.hosted = true;
    if (JSON.stringify(s) !== before) this.save();
  };
  /** Why an update package may not be installed, '' when it may: kind is what release-key.sh signed it as, sha256 the hash of the bytes held here. */
  g.updateProblem = function (kind, offer, sha256, current) {
    var m = isObj(offer) && typeof offer.manifest === 'string' ? offer.manifest : '', o;
    if (!m) return 'the server sent no release signature';
    if (!this.liveKeys().some(function (k) { return verify('st-update/1', m, offer.sig, k); })) return 'not signed by the ScreenTinker release key';
    try { o = JSON.parse(m); } catch (e) { o = {}; }
    if (o.kind !== kind || !/^[0-9a-f]{64}$/.test(String(o.sha256)) || o.sha256 !== String(sha256).toLowerCase()) return 'the signature is for a different package';
    return older(o.version, current) ? 'it is older than what runs here (' + o.version + ')' : '';
  };
  /** Must an update for this kind of player be signed? Only where unsigned content is refused, and only once SIGNED_UPDATES says so. */
  g.mustSign = function (kind) { return !!SIGNED_UPDATES[String(kind).split('-')[0]] && this.enforce(); };
  g.liveKeys = function () { return this.s.retired ? this.keys.release.slice(1) : this.keys.release; };
  g.onNote = function (n) {
    var m = n && typeof n.m === 'string' ? n.m : '', sig = n && n.sig, s = this.s, o;
    try { o = JSON.parse(m); } catch (e) { o = null; }
    var rel = this.keys.release;
    if (isObj(o) && o.type === 'retire-release') {           // only the SPARE release key can cancel the main one
      if (rel.length < 2 || o.key !== keyId(rel[0]) || !verify('st-statement/1', m, sig, rel[rel.length - 1])) return 'not signed by the spare release key';
      if (s.retired) return 'old note';
      s.retired = { m: m, sig: sig }; this.save();
      return 'retired';
    }
    if (!verify('st-statement/1', m, sig, this.hosted() ? this.keys.emergency : s.own_key || this.keys.emergency)) return this.lockable() ? 'not signed by the emergency key' : 'self-hosted: ignored';
    if (!isObj(o) || (o.type !== 'lock' && o.type !== 'unlock') || typeof o.serial !== 'number' || !(o.serial >= 0)) return 'bad note';
    if (!this.lockable()) return 'self-hosted: ignored';
    var scope = String(o.scope || '');
    if (scope.indexOf('org:') === 0) {
      if (!this.org() || scope !== 'org:' + this.org()) return 'for another customer';
      if (o.serial <= this.orgSerial()) return 'old note';
      s.org_serial = o.serial; s.org_serial_for = this.org();
      if (o.type === 'lock') s.org_locked = String(o.id || 'yes'); else delete s.org_locked;
    } else {
      if (scope !== 'hosted') return 'bad note';
      if (o.serial <= (s.serial || 0)) return 'old note';
      s.serial = o.serial;
      if (o.type === 'lock') s.locked = String(o.id || 'yes'); else delete s.locked;
      // Every later note repeats the clean signer, so a screen that missed the all-clear still hears of it.
      if (o.signer && String(o.signer) !== s.signer) { s.signer = String(o.signer); delete s.seq; delete s.cmd_at; this.cmdAt = 0; }
    }
    this.save();
    return o.type === 'unlock' && this.locked() ? 'still locked' : o.type;
  };
  /** The one checkpoint for everything the server sends: undefined = ignore it. */
  g.admit = function (event, d, deviceId, token) {
    if (!this.locked() && event === 'device:unpaired' && this.enforce() && isObj(d) && d.reason === 'deleted') {
      this.say('REFUSED wiping this screen: it is not signed. It asks to be paired again and keeps its content');
      return { reason: 'not_found' };
    }
    if (!this.locked() && event === 'device:paired' && this.enforce() && isObj(d) && own(d, 'settings_pin')) {      // not signed: the signed device:settings-pin follows
      var c = {}; Object.keys(d).forEach(function (k) { if (k !== 'settings_pin') c[k] = d[k]; }); return c;
    }
    if (!this.locked()) return SIGNED[event] ? this.command(event, d, deviceId) : d === undefined ? null : d;
    if (event === 'device:registered') return deviceId && token ? { device_id: deviceId, device_token: token } : undefined;   // its OWN identity: the player saves what it is handed
    if (event === 'device:heartbeat-ack') return {};
    if (event === 'device:throttled') return d === undefined ? null : d;
    return undefined;
  };
  /** Overlays, remote control, screen share, talk, camera, commands: what was SIGNED is what the player gets. Undefined = ignore it. */
  g.command = function (event, d, deviceId) {
    var b = isObj(d) ? d : {}, typ = event === 'device:command' ? String(b.type || '') : '', x = b.signed, s = this.s, m = null, why;
    if (own(UNSIGNED_OK, typ) || (event === 'device:live-publish' && b.action === 'stop') || (event === 'device:screenshare-code' && !b.code)) return d === undefined ? null : d;
    try {
      if (!isObj(x)) why = 'it is not signed';
      else {
        m = JSON.parse(x.m);
        why = this.signerProblem(x) || (!verify('st-command/1', x.m, x.sig, strip(x.pub)) ? 'bad signature' : this.notMe(m, deviceId) || (
          m.event !== event ? 'signed for something else' : typeof m.at !== 'number' || m.at <= Math.max(this.cmdAt || 0, s.cmd_at || 0) ? 'already used' : !isObj(m.payload) ? 'unreadable signature' : ''));
      }
    } catch (e) { why = 'unreadable signature'; }
    if (!why) {
      this.cmdAt = m.at;
      if (event.indexOf('remote-') < 0 || m.at - (s.cmd_at || 0) > 60000) { s.cmd_at = m.at; this.save(); }   // not a write for every key press
      return m.payload;
    }
    if (this.signs()) this.say(this.no() + ' ' + (typ || event.slice(7)) + ': ' + why);
    return this.enforce() ? undefined : d === undefined ? null : d;
  };
  /** A widget page asked for with its proof: { html, csp, ok }, or null = do not show it (ok = verified). What was SIGNED is what is shown. */
  g.page = function (text, widget, rev, transparent, deviceId) {
    var got = null, why, o, x, m;
    try {
      o = JSON.parse(text); x = o.signed;
      if (!isObj(x)) { why = 'it is not signed'; if (isObj(o.page) && typeof o.page.html === 'string') got = { html: o.page.html, csp: String(o.page.csp || '') }; }
      else {
        m = JSON.parse(x.m);
        if (typeof m.html === 'string') got = { html: m.html, csp: String(m.csp || '') };
        why = this.signerProblem(x) || (!verify('st-page/1', x.m, x.sig, strip(x.pub)) ? 'bad signature' : this.notMe(m, deviceId) || (
          m.widget !== String(widget) || m.rev !== Number(rev) || m.transparent !== !!transparent ? 'signed as another page' : !got ? 'unreadable signature' : ''));
      }
    } catch (e) { why = got ? 'unreadable signature' : 'it is not signed'; }
    if (!why) { got.ok = true; return got; }
    this.say(this.no() + ' widget ' + widget + ': ' + why);
    return this.enforce() ? null : got;
  };
  /** This server has shown that it signs: ask for widget pages with their proof. */
  g.signs = function () { return Number(this.s.seq) > 0 || !!this.s.enforce || !!this.s.signer; };
  /** page() for an HTTP answer { text, type }, whether the server signed it or just sent the page. */
  g.fromAnswer = function (res, widget, rev, transparent, deviceId) {
    var type = String(res.type || '');
    if (/^application\/json/i.test(type)) return this.page(res.text, widget, rev, transparent, deviceId);
    if (type && !/^text\/html/i.test(type)) return null;
    return this.page(JSON.stringify({ page: { html: res.text } }), widget, rev, transparent, deviceId);
  };
  /** Is this signer the one we trust? '' = yes. */
  g.signerProblem = function (x) {
    var pub = strip(x.pub), s = this.s, cert = x.cert;
    if (!point(unb64(pub))) return 'no signer key';
    var certified = !!cert && this.liveKeys().some(function (k) { return verify('st-signer-cert/1', cert.manifest, cert.sig, k); }) && JSON.parse(cert.manifest).pub === x.pub;
    if (this.hosted() && !certified) return 'signer is not certified';
    if (s.signer && s.signer !== keyId(pub)) return this.hosted() ? 'signer was retired by the all-clear' : 'signer changed';
    return '';
  };
  /** The playlist to use from one device:playlist-update, or null to keep the last good one. */
  g.playlist = function (raw, deviceId) {
    var x = raw && raw.signed;
    if (!x) {
      if (this.signs()) this.say(this.no() + ' this playlist: it is not signed');
      return this.enforce() ? null : raw;
    }
    var m = null, why;
    try { m = JSON.parse(x.m); } catch (e) { /* judged below */ }
    if (!isObj(m) || !isObj(m.payload)) why = 'unreadable signature';
    else { try { why = this.judge(x, m, deviceId); } catch (e2) { why = 'unreadable signature'; } }
    this.say(why === 'ok' ? 'signature ok' : this.no() + ' this playlist: ' + why);
    return why === 'ok' || !this.enforce() ? (m && m.payload) || null : null;
  };
  g.judge = function (x, m, deviceId) {
    var bad = this.signerProblem(x), pub = strip(x.pub), s = this.s;
    if (bad) return bad;
    if (!verify('st-playlist/1', x.m, x.sig, pub)) return 'bad signature';
    if (m.device !== deviceId) return 'signed for another screen';
    if (s.dev && s.dev !== deviceId && m.was !== s.dev) return 'the server calls this screen by another name';
    if (typeof m.seq !== 'number' || m.seq < (s.seq || 0)) return 'older than what was already signed';
    if (!s.signer && !this.hosted()) s.signer = keyId(pub);         // first contact is trusted (build 0)
    s.dev = deviceId; s.seq = m.seq; s.org = String(m.org || '');
    if (m.enforce === true) s.enforce = true; else delete s.enforce;
    this.ownLock(m.lock);
    s.facts = this.facts = withRevs(m.facts, m.payload);
    this.save();
    var self = this;
    (m.notes || []).forEach(function (n) { self.say('signer note: ' + String(n).slice(0, 80)); });
    return 'ok';
  };
  /** The signed fingerprint for this revision of a file, or null (nothing to hold it against). */
  g.want = function (id, rev) {
    var f = own(this.facts, id) ? this.facts[id] : null;
    return f && f.sha256 && !(f.rev && rev && Number(rev) !== f.rev) ? f.sha256 : null;
  };
  g.fileOk = function (id, rev, sha) {
    var w = this.want(id, rev);
    if (!w || w === sha || (!sha && !this.enforce())) return true;
    this.say(this.no() + (sha ? ' this file, it is not the signed one: ' : ' this file until it is checked: ') + id);
    return !this.enforce();
  };
  /** The playlists to fall back on in a lock: the current one, and up to three from before it that each stayed up for at least an
   *  hour (`at` = when it was signed, in ms). A run of quick changes never pushes out the good one. */
  Guard.keepHistory = function (old, at, p) {
    function what(x) { return JSON.stringify([x.assignments || null, x.default_content || null]); }
    var h = (Array.isArray(old) ? old : []).filter(function (e) { return isObj(e) && isObj(e.p); }), last = h[h.length - 1];
    if (last && what(last.p) === what(p)) return h;
    // An empty one that did not last (a screen on its pairing card) is never the one to go back to.
    var none = last && !(last.p.assignments || []).length && !last.p.default_content;
    if (last && (h.length > 1 || none) && at - last.at < 3600000) h.pop();
    return h.concat([{ at: at, p: p }]).slice(-4);
  };
  /** What a locked screen shows: the last playlist from before the trouble. The owner can say when that was (`since`): then nothing
   *  newer plays, even if that leaves it empty. Otherwise an hour before the lock, or the oldest known. Null = keep what is up. */
  Guard.beforeTrouble = function (history, note) {
    var o; try { o = JSON.parse(note.m); } catch (e) { return null; }
    var said = typeof o.since === 'number', since = said ? o.since : Number(o.serial) - 3600000;
    var h = (Array.isArray(history) ? history : []).filter(function (e) { return isObj(e) && isObj(e.p); }), good = h.filter(function (e) { return e.at <= since; });
    return good.length ? good[good.length - 1].p : said ? {} : h.length ? h[0].p : null;
  };
  /** What may play while locked: pictures, video and sound already on this TV. */
  /* What works with no server: these show what they were given; any other page has to look like it needs nobody. Same list and
   * rule in SignedPages.kt and trust/guard.py. */
  var STANDS_ALONE = { slide: 1, calendar: 1, clock: 1, text: 1, 'menu-board': 1 };
  var NEEDS_NET = /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|<(?:iframe|frame|object|embed|link)\b|@import|\/api\/|\b(?:src|href|poster|data)\s*=\s*["']?\s*(?:https?:)?\/|url\(\s*["']?\s*(?:https?:)?\/(?!fonts\/)/i;
  Guard.standsAlone = function (a, html) { return !!own(STANDS_ALONE, String(a.widget_type)) || a.widget_offline === true || !NEEDS_NET.test(String(html).replace(/<base\b[^>]*>/gi, '')); };
  Guard.offlineSafe = function (p, hasFile, hasPage) {
    function ok(a) { if (a && a.widget_id && !a.content_id && !a.remote_url) return !!hasPage && !!hasPage(a); return !!a && !!a.content_id && !a.widget_id && !a.remote_url && /^(image|video|audio)\//.test(a.mime_type || '') && hasFile(a); }
    var out = {};
    p = isObj(p) ? p : {};
    SAFE.forEach(function (k) { if (own(p, k)) out[k] = p[k]; });
    out.assignments = (Array.isArray(p.assignments) ? p.assignments : []).filter(ok);
    if (ok(p.default_content)) out.default_content = p.default_content;
    return out;
  };

  // ---- the player's own line to the lock service, one per address. A self-hosted screen contacts nobody but its own owner's address.
  function Line(guard, urls, slot, onNote) { this.g = guard; this.url = function () { return guard.lockUrls(urls)[slot]; }; this.onNote = onNote; this.wait = 30000; this.gen = 0; this.me = ''; while (this.me.length < 16) this.me += Math.floor(Math.random() * 16).toString(16); }
  Line.prototype.ask = function (now, timeout, done) {
    var gu = this.g, x = new XMLHttpRequest(), over = false, bad = now ? '' : gu.bad(this.told || 0);
    function end(status, note) { if (!over) { over = true; done(status, note, x); } }
    x.open('GET', this.url() + '/v1/note?after=' + (gu.s.serial || 0) + '&d=' + (now ? '' : this.me) + '&org=' + gu.org() + '&oafter=' + gu.orgSerial() +
      '&r=' + (gu.s.retired ? 1 : 0) + (now ? '&now=1' : bad ? '&bad=' + bad : '') + '&t=' + Date.now() + Math.random(), true);
    x.timeout = timeout;
    x.onload = function () { var n = null; if (x.status === 200) try { n = JSON.parse(String(x.responseText).slice(0, 8192)); } catch (e) { /* not a note */ } end(x.status, n); };
    x.onerror = x.ontimeout = x.onabort = function () { end(0, null); };
    try { x.send(null); } catch (e) { end(0, null); }
    return x;
  };
  /** Before anything plays: at most `limit` ms, then done(line) whatever happened. */
  Line.prototype.first = function (limit, done) {
    var self = this, left = 6, over = false, t = setTimeout(function () { end('not reachable (too slow)'); }, limit);
    function end(line) { if (over) return; over = true; clearTimeout(t); done('lock service ' + line); }
    (function next() {
      if (left-- < 1) return end('sent too many notes');
      self.ask(true, 3000, function (st, n) {
        if (st === 204) self.g.answered();
        if (st !== 200 || !n) return end(st === 204 ? 'reached' : st ? 'answered ' + st : 'not reachable');
        var before = self.g.mark(); self.onNote(n);        // taken even when it comes too late for `limit`
        if (self.g.mark() === before) return end('sent a note that changed nothing');
        next();
      });
    })();
  };
  Line.prototype.start = function () {
    var self = this, gen = ++this.gen;
    clearTimeout(this.timer);
    if (this.xhr) { var old = this.xhr; this.xhr = null; try { old.abort(); } catch (e) { /* done already */ } }
    function later(ms) { if (gen === self.gen) self.timer = setTimeout(function () { if (gen === self.gen) self.start(); }, ms); }
    if (!this.url()) return;
    var asked = Date.now();
    this.xhr = this.ask(false, 90000, function (st, n, x) {
      if (gen !== self.gen) return;                          // a newer question is out
      self.xhr = null;
      if (st === 200 || st === 204) self.told = asked;       // refusals up to here have been reported on this line
      var before = self.g.mark();
      if (st === 200 && n) self.onNote(n);
      if (st === 204 || (st === 200 && n && self.g.mark() !== before)) {
        self.wait = 30000; self.g.answered();
        return later(st === 204 ? Math.max(50, Math.min(300, Number(x.getResponseHeader('Retry-After')) || 0) * 1000) : 50);
      }
      later(self.wait * (0.5 + Math.random())); self.wait = Math.min(300000, self.wait * 2);
    });
  };

  /** urls: one address or a list, all asked at the same time. */
  function Watch(guard, urls, onNote) {
    urls = [].concat(urls); this.lines = [0, 1].map(function (i) { return new Line(guard, urls, i, onNote); });
  }
  Watch.prototype.start = function () { this.lines.forEach(function (l) { l.start(); }); };
  /** done(line) once: when all have answered, or a second after the first one that could be reached. */
  Watch.prototype.first = function (limit, done) {
    var ask = this.lines.filter(function (l) { return !!l.url(); }), left = ask.length, best = '', over = false;
    function end() { if (!over) { over = true; done(best || 'lock service self-hosted'); } }
    if (!left) return end();
    ask.forEach(function (l) { l.first(limit, function (line) {
      if (!best || line === 'lock service reached') best = line;
      if (--left < 1) end(); else if (line === 'lock service reached') setTimeout(end, 1000);
    }); });
  };

  var api = { Guard: Guard, Watch: Watch, Sha: Sha, hex: hex, verifyBytes: verifyBytes, KEYS: KEYS, SIGNED_UPDATES: SIGNED_UPDATES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.StTrust = api;
})(typeof window !== 'undefined' ? window : this);
