/*
 * Plays a stored MP4 on an LG panel whose <video> refuses a stored file (webOS 4: error 4, measured).
 *
 * The file is read from the store piece by piece and handed to the decoder through MediaSource, as streaming apps do. An
 * ordinary MP4 has one index for the whole file; MediaSource wants short fragments that each carry their own. This reads the
 * index and writes those fragments. The pictures and sound are passed on untouched, nothing is re-encoded.
 *
 * StLgVideo.install(): every video.src = <a stored file> goes the way this panel can play it, and the player never knows.
 */
(function (root) {
  'use strict';
  var AHEAD = 12, BEHIND = 6, SPAN = 2;                        // seconds: to keep ready, to keep behind, per fragment
  function u32(b, i) { return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0; }
  function u64(b, i) { return u32(b, i) * 4294967296 + u32(b, i + 4); }
  function name(b, i) { return String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]); }
  function read(blob, a, z) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(new Uint8Array(r.result)); }; r.onerror = function () { no(r.error); }; r.readAsArrayBuffer(blob.slice(a, z)); }); }
  function join(list) { var n = 0, i; for (i = 0; i < list.length; i++) n += list[i].length; var o = new Uint8Array(n); for (n = i = 0; i < list.length; i++) { o.set(list[i], n); n += list[i].length; } return o; }
  function n32(v) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }
  function box(type) { var body = join(Array.prototype.slice.call(arguments, 1)); return join([n32(body.length + 8), [type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)], body]); }
  /* The boxes directly inside b[a..z): [{ t, a: start of the box, d: start of its content, z: its end }] */
  function boxes(b, a, z) {
    var out = [];
    while (a + 8 <= z) { var n = u32(b, a), h = 8; if (n === 1) { n = u64(b, a + 8); h = 16; } else if (n === 0) n = z - a; if (n < h || a + n > z) break; out.push({ t: name(b, a + 4), a: a, d: a + h, z: a + n }); a += n; }
    return out;
  }
  function kid(b, p, path) { path.split('.').forEach(function (t) { p = p && boxes(b, p.d, p.z).filter(function (x) { return x.t === t; })[0]; }); return p; }

  /* Where the index is: files saved for the web have it first, others last. */
  function findIndex(blob) {
    function at(a) {
      if (a + 8 > blob.size) return Promise.reject(new Error('no index in this file'));
      return read(blob, a, a + 16).then(function (h) {
        var n = u32(h, 0), t = name(h, 4); if (n === 1) n = u64(h, 8); else if (n === 0) n = blob.size - a;
        if (t === 'moof') throw new Error('already in fragments');
        if (t === 'moov') { if (n > 32e6) throw new Error('index too large'); return read(blob, a, a + n); }
        if (n < 8) throw new Error('not an mp4'); return at(a + n);
      });
    }
    return at(0);
  }
  function hex2(v) { return (v < 16 ? '0' : '') + v.toString(16); }
  function codecOf(b, stsd) {
    var e = { t: name(b, stsd.d + 12), d: stsd.d + 16, z: stsd.d + 8 + u32(b, stsd.d + 8) }, i, c;
    if (e.t === 'avc1' || e.t === 'avc3') { c = boxes(b, e.d + 78, e.z).filter(function (x) { return x.t === 'avcC'; })[0]; return e.t + '.' + hex2(b[c.d + 1]) + hex2(b[c.d + 2]) + hex2(b[c.d + 3]); }
    if (e.t === 'hvc1' || e.t === 'hev1') {
      c = boxes(b, e.d + 78, e.z).filter(function (x) { return x.t === 'hvcC'; })[0].d;
      var p = b[c + 1], rev = 0, v = u32(b, c + 2); for (i = 0; i < 32; i++) if (v & (1 << i)) rev |= 1 << (31 - i);
      var s = e.t + '.' + ['', 'A', 'B', 'C'][p >> 6] + (p & 31) + '.' + (rev >>> 0).toString(16).toUpperCase() + '.' + (p & 32 ? 'H' : 'L') + b[c + 12], cons = [];
      for (i = 6; i < 12; i++) cons.push(b[c + i]); while (cons.length && !cons[cons.length - 1]) cons.pop();
      return s + cons.map(function (x) { return '.' + x.toString(16).toUpperCase(); }).join('');
    }
    if (e.t === 'mp4a') {
      // The decoder's own description: tag 4 holds the kind, tag 5 the profile.
      for (i = e.d + 28; i < e.z - 4; i++) if (name(b, i) === 'esds') break;
      function tag(want) { for (var j = i + 8; j < e.z - 2;) { var t = b[j++], n = 0, k; do { k = b[j++]; n = (n << 7) | (k & 127); } while (k & 128); if (t === want) return j; j += t === 3 ? 3 : t === 4 ? 13 : n; } return 0; }
      var d4 = tag(4), d5 = tag(5); if (!d4) throw new Error('unknown sound');
      return 'mp4a.' + hex2(b[d4]) + (b[d4] === 0x40 && d5 ? '.' + (b[d5] >> 3) : '');
    }
    throw new Error('cannot pass on ' + e.t);
  }
  function parse(b) {
    var moov = { d: 8, z: b.length }, tracks = [];
    boxes(b, 8, b.length).forEach(function (tb) {
      if (tb.t !== 'trak') return;
      var hd = kid(b, tb, 'mdia.hdlr'), kind = name(b, hd.d + 8); if (kind !== 'vide' && kind !== 'soun') return;
      var tk = kid(b, tb, 'tkhd'), md = kid(b, tb, 'mdia.mdhd'), st = kid(b, tb, 'mdia.minf.stbl'), g = function (t) { return kid(b, st, t); };
      var T = { kind: kind, id: u32(b, tk.d + (b[tk.d] ? 20 : 12)), scale: u32(b, md.d + (b[md.d] ? 20 : 12)), trak: tb, st: st, codec: codecOf(b, g('stsd')), start: 0 };
      var el = kid(b, tb, 'edts.elst');                        // where in the track the film begins
      if (el) { var v1 = b[el.d], k = u32(b, el.d + 4), at = el.d + 8; for (; k--; at += v1 ? 20 : 12) { var mt = v1 ? u64(b, at + 8) : u32(b, at + 4); if (mt !== (v1 ? 18446744073709552000 : 4294967295)) { T.start = mt; break; } } }
      var sz = g('stsz').d, n = u32(b, sz + 8), one = u32(b, sz + 4), i, j, c; T.n = n;
      T.size = new Uint32Array(n); for (i = 0; i < n; i++) T.size[i] = one || u32(b, sz + 12 + i * 4);
      T.dts = new Float64Array(n + 1); T.dur = new Uint32Array(n); T.cts = new Int32Array(n); T.off = new Float64Array(n); T.key = new Uint8Array(n);
      var tt = g('stts').d, m = u32(b, tt + 4), t = 0; for (i = j = 0; j < m; j++) for (c = u32(b, tt + 8 + j * 8); c-- && i < n; i++) { T.dts[i] = t; T.dur[i] = u32(b, tt + 12 + j * 8); t += T.dur[i]; } T.dts[n] = t;
      var ct = g('ctts'); if (ct) { ct = ct.d; m = u32(b, ct + 4); for (i = j = 0; j < m; j++) for (c = u32(b, ct + 8 + j * 8); c-- && i < n; i++) T.cts[i] = u32(b, ct + 12 + j * 8) | 0; }
      var ss = g('stss'); if (ss) { m = u32(b, ss.d + 4); for (j = 0; j < m; j++) T.key[u32(b, ss.d + 8 + j * 4) - 1] = 1; } else for (i = 0; i < n; i++) T.key[i] = 1;
      var co = g('stco'), wide = !co; if (wide) co = g('co64'); co = co.d; var chunks = u32(b, co + 4), sc = g('stsc').d, runs = u32(b, sc + 4), r = 0;
      for (i = j = 0; j < chunks; j++) { while (r + 1 < runs && u32(b, sc + 8 + (r + 1) * 12) <= j + 1) r++; var o = wide ? u64(b, co + 8 + j * 8) : u32(b, co + 8 + j * 4); for (c = u32(b, sc + 12 + r * 12); c-- && i < n; i++) { T.off[i] = o; o += T.size[i]; } }
      if (n) tracks.push(T);
    });
    if (!tracks.some(function (t) { return t.kind === 'vide'; })) throw new Error('no picture in this file');
    return tracks.sort(function (a, z) { return a.kind < z.kind ? 1 : -1; }).filter(function (t, i, l) { return !i || t.kind !== l[i - 1].kind; });
  }
  /* The same track description, with the index taken out and "fragments follow" added. */
  function initOf(b, tracks) {
    function rebuilt(p) {
      if (p.t === 'edts') return new Uint8Array(0);
      if (p.t === 'stbl') { var e = [0, 0, 0, 0, 0, 0, 0, 0], s = kid(b, p, 'stsd'); return box('stbl', b.subarray(s.a, s.z), box('stts', e), box('stsc', e), box('stsz', e, [0, 0, 0, 0]), box('stco', e)); }
      if (p.t === 'trak' || p.t === 'mdia' || p.t === 'minf') return box.apply(null, [p.t].concat(boxes(b, p.d, p.z).map(rebuilt)));
      return b.subarray(p.a, p.z);
    }
    var mv = boxes(b, 8, b.length).filter(function (x) { return x.t === 'mvhd'; })[0], ftyp = box('ftyp', [105, 115, 111, 53, 0, 0, 0, 1, 105, 115, 111, 53, 105, 115, 111, 54, 109, 112, 52, 49]);
    return join([ftyp, box.apply(null, ['moov', b.subarray(mv.a, mv.z)].concat(tracks.map(function (t) { return rebuilt(t.trak); }), [box.apply(null, ['mvex'].concat(tracks.map(function (t) { return box('trex', [0, 0, 0, 0], n32(t.id), n32(1), n32(0), n32(0), n32(0)); })))]))]);
  }
  /* Cut at key pictures, about SPAN seconds each; the sound follows the picture. */
  function plan(tracks) {
    var v = tracks[0], cuts = [], at = 0, i; for (i = 1; i <= v.n; i++) if (i === v.n || (v.key[i] && v.dts[i] - v.dts[at] >= SPAN * v.scale)) { cuts.push([at, i]); at = i; }
    var s = tracks[1], k = 0, last = 0; for (i = Math.max(0, v.n - 32); i < v.n; i++) last = Math.max(last, v.dts[i] + v.cts[i] + v.dur[i]);
    function shown(i) { return ((i < v.n ? v.dts[i] + v.cts[i] : last) - v.start) / v.scale; }      // pictures are stored out of order: when it is SHOWN
    return cuts.map(function (c, n) {
      var f = { t: Math.max(0, shown(c[0])), z: shown(c[1]), runs: [c] };
      if (s) { var a = k; while (k < s.n && (n === cuts.length - 1 || (s.dts[k] - s.start) / s.scale < f.z)) k++; f.runs.push([a, k]); }
      return f;
    });
  }
  function piece(blob, a, z) { return read(blob, a, z).then(function (x) { if (x.length !== z - a) throw new Error('file too short'); return x; }); }
  function fragment(blob, tracks, f, seq) {
    var jobs = [];
    f.runs.forEach(function (r, ti) {                          // neighbours in the file are read in one go
      var T = tracks[ti], i = r[0]; while (i < r[1]) { var a = T.off[i], z = a; while (i < r[1] && T.off[i] === z) { z += T.size[i]; i++; } jobs.push(piece(blob, a, z)); }
    });
    return Promise.all(jobs).then(function (parts) {
      function moof(base) {
        var trafs = [], pos = base;
        f.runs.forEach(function (r, ti) {
          var T = tracks[ti], n = r[1] - r[0]; if (!n) return;
          var rows = new Uint8Array(n * 16), dv = new DataView(rows.buffer), bytes = 0, d = T.dts[r[0]];
          for (var i = 0; i < n; i++) { var s = r[0] + i; dv.setUint32(i * 16, T.dur[s]); dv.setUint32(i * 16 + 4, T.size[s]); dv.setUint32(i * 16 + 8, T.key[s] ? 0x02000000 : 0x01010000); dv.setInt32(i * 16 + 12, T.cts[s] - T.start); bytes += T.size[s]; }
          trafs.push(box('traf', box('tfhd', [0, 2, 0, 0], n32(T.id)), box('tfdt', [1, 0, 0, 0], n32(Math.floor(d / 4294967296)), n32(d % 4294967296)), box('trun', [1, 0, 15, 1], n32(n), n32(pos), rows)));
          pos += bytes;
        });
        return box.apply(null, ['moof', box('mfhd', [0, 0, 0, 0], n32(seq))].concat(trafs));
      }
      var head = moof(moof(0).length + 8);
      return join([head, box.apply(null, ['mdat'].concat(parts))]);
    });
  }

  function attach(v, blob, set) {
    var ms = new MediaSource(), url = URL.createObjectURL(ms), sb, tracks, frags, next = 0, seq = 0, busy = false, dead = false, timer;
    function gone() { return dead || v.__stLg !== ms; }
    function stop() { dead = true; clearInterval(timer); v.removeEventListener('seeking', seek); v.removeEventListener('timeupdate', fill); }
    function fail(e) { if (gone()) return; stop(); try { console.warn('[lg-video] ' + (e && e.message || e)); } catch (x) { /* */ } try { if (ms.readyState === 'open') ms.endOfStream('decode'); else set('data:video/mp4,'); } catch (x) { set('data:video/mp4,'); } }
    function idle(work) { return new Promise(function (ok, no) { function end() { sb.removeEventListener('updateend', end); ok(); } sb.addEventListener('updateend', end); try { work(); } catch (e) { sb.removeEventListener('updateend', end); no(e); } }); }
    function covered(t) { for (var i = 0; i < sb.buffered.length; i++) if (t >= sb.buffered.start(i) - 0.2 && t < sb.buffered.end(i) - 0.05) return sb.buffered.end(i); return 0; }
    function pick(t) { var i = 0; while (i + 1 < frags.length && frags[i + 1].t <= t + 0.01) i++; return i; }
    function room() { var t = v.currentTime, from = sb.buffered.length ? sb.buffered.start(0) : 0; return t - from > BEHIND * 2 ? idle(function () { sb.remove(0, frags[pick(t - BEHIND)].t || 0.001); }) : Promise.resolve(); }
    function fill() {
      if (busy || gone() || !frags) return;
      if (next >= frags.length) { if (ms.readyState === 'open' && !sb.updating) try { ms.endOfStream(); } catch (e) { /* */ } return; }
      if (frags[next].t > v.currentTime + AHEAD) return;
      busy = true; var mine = next;
      fragment(blob, tracks, frags[mine], ++seq).then(function (bytes) { return gone() ? 0 : room().then(function () { return idle(function () { sb.appendBuffer(bytes); }); }); })
        .then(function () { busy = false; if (next === mine) next++; fill(); }, function (e) {
          busy = false; if (e && e.name === 'QuotaExceededError' && v.currentTime > frags[pick(v.currentTime)].t) return void setTimeout(fill, 500); fail(e); });
    }
    function seek() { if (gone() || !frags) return; var t = v.currentTime; if (!covered(t)) next = pick(t); else { var end = covered(t); next = pick(end); if (frags[next].z <= end + 0.05) next++; } fill(); }
    v.__stLg = ms;
    ms.addEventListener('sourceopen', function open() {
      ms.removeEventListener('sourceopen', open); URL.revokeObjectURL(url);
      findIndex(blob).then(function (b) {
        if (gone()) return; tracks = parse(b); var type = 'video/mp4; codecs="' + tracks.map(function (t) { return t.codec; }).join(', ') + '"';
        if (!MediaSource.isTypeSupported(type)) throw new Error('this panel cannot play ' + type);
        sb = ms.addSourceBuffer(type); var f = plan(tracks); ms.duration = Math.max(f[f.length - 1].z, 0.04);
        return idle(function () { sb.appendBuffer(initOf(b, tracks)); }).then(function () { frags = f; v.addEventListener('seeking', seek); v.addEventListener('timeupdate', fill); timer = setInterval(function () { if (gone()) stop(); else fill(); }, 1000); fill(); });
      }).catch(fail);
    });
    set(url);
  }

  var feeds = null, plays = null;                                            // does this panel's <video> open a stored file itself?
  /* Asked once per start with a tiny packaged clip. No answer in time counts as no: the other way works everywhere. */
  function probe(bytes) {
    return trial(bytes, false).then(function (r) { plays = r; return r || !root.MediaSource ? false : trial(bytes, true); }).then(function (f) {
      feeds = f; try { console.log('[lg-video] stored files play ' + (plays ? 'directly' : f ? 'through MediaSource' : 'not at all here: videos come from the server')); } catch (e) { /* */ } return plays || f; });
  }
  /* Can a stored file with these first bytes be played on this panel? */
  function can(head) { return plays !== false || (!!feeds && head === 'mp4'); }
  function trial(bytes, feed) {
    return new Promise(function (ok) {
      var v = document.createElement('video'), t = setTimeout(function () { end(false); }, 6000), done = false, u = URL.createObjectURL(new Blob([bytes]));
      function end(r) { if (done) return; done = true; clearTimeout(t); v.__stLg = null; try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) { /* */ } if (v.parentNode) v.parentNode.removeChild(v); URL.revokeObjectURL(u); ok(r); }
      v.muted = true; v.style.cssText = 'position:absolute;width:2px;height:2px;left:0;top:0;opacity:0.01'; v.ontimeupdate = function () { if (v.currentTime > 0.1 && v.videoWidth) end(true); }; v.onended = function () { end(v.videoWidth > 0); }; v.onerror = function () { end(false); };
      document.body.appendChild(v); if (feed) attach(v, new Blob([bytes]), function (x) { v.src = x; }); else v.src = u; var p = v.play(); if (p && p.catch) p.catch(function () { /* onerror or the time decides */ });
    });
  }
  function install(blobOf) {
    var P = HTMLMediaElement.prototype, own = Object.getOwnPropertyDescriptor(P, 'src'); if (!own || !own.set || !root.MediaSource) return false;
    Object.defineProperty(P, 'src', { configurable: true, enumerable: true, get: function () { return this.__stSrc || own.get.call(this); }, set: function (u) {
      var v = this, b = v.tagName === 'VIDEO' && plays === false && /^blob:/.test(String(u)) ? blobOf(String(u)) : null;
      v.__stLg = null; v.__stSrc = b ? String(u) : null; if (!b) { own.set.call(v, u); return; } attach(v, b, function (x) { own.set.call(v, x); }); } });
    var rm = Element.prototype.removeAttribute; P.removeAttribute = function (n) { if (n === 'src') { this.__stLg = null; this.__stSrc = null; } return rm.call(this, n); };
    return true;
  }
  root.StLgVideo = { can: can, install: install, probe: probe, force: function (x) { plays = x; feeds = !x; }, attach: attach, parse: parse, plan: plan, fragment: fragment, initOf: initOf, findIndex: findIndex };
})(window);
