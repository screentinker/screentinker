/*
 * The web player's page, packed inside an app (iPhone/iPad, Vega, BrightSign), with the checks of js/trust.js around it.
 *
 * A page that comes from the server cannot check that server. So once a server has shown that it signs, the app stops
 * loading /player and starts this copy instead (scripts/build-signed-player.js packs it). The page itself is unchanged:
 * everything it gets from the server passes through here first.
 *   - the socket: only signed playlists and commands get through when blocking is on, and nothing but silence in a lock
 *   - files: kept in IndexedDB, held against their signed fingerprint, and played from there
 *   - widget and HTML bundle pages: asked for with their proof, and shown from the checked text in a closed frame
 * With blocking on the page is only ever told about items that are here and checked, so it never waits for one on screen.
 * A server that does not sign: everything plays as it always did. ES5: a BrightSign can be Chrome 65.
 */
(function (root, main) { if (root.StKept) root.StKept.ready(function () { main(root); }); else main(root); })(window, function (root) {
  'use strict';
  var T = root.StTrust, SHELL = String(root.__stShell || ''), VERSION = String(root.__stVersion || ''), PACKED = root.__stPacked || {}, q = {};
  String(location.search || '').replace(/^\?/, '').split('&').forEach(function (x) { var i = x.indexOf('='); if (i > 0) try { q[x.slice(0, i)] = decodeURIComponent(x.slice(i + 1).replace(/\+/g, ' ')); } catch (e) { /* not ours */ } });
  var SUFFIX = Number(q.screen) > 1 ? '_s' + Number(q.screen) : '', BUNDLE = 'application/vnd.screentinker.bundle+zip';
  function get(k) { try { return localStorage.getItem(k + SUFFIX); } catch (e) { return null; } }
  function set(k, v) { try { if (v === null) localStorage.removeItem(k + SUFFIX); else localStorage.setItem(k + SUFFIX, v); } catch (e) { /* no room */ } }
  function json(s, or) { try { var v = JSON.parse(s); return v === null || v === undefined ? or : v; } catch (e) { return or; } }
  function warn(m) { try { console.warn('signing: ' + m); } catch (e) { /* */ } }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  var conf = json(get('rd_web_player'), {}), server = String(q.server || conf.serverUrl || (/^https?:/.test(location.protocol) ? location.origin : '')).replace(/\/+$/, '');
  var deviceId = conf.deviceId || q.device_id || '', token = conf.deviceToken || '', sock = null, online = false, lastRegister = null, stops = {}, sayQueue = [];
  function report(m) {
    warn(m);
    if (sock && online && lastRegister) try { sock.emit('device:log', { device_id: deviceId, tag: 'signing', level: 'warn', message: m }); return; } catch (e) { /* later */ }
    if (sayQueue.length < 50) sayQueue.push(m);
  }
  var trust = new T.Guard({ load: function () { return get('st_trust'); }, store: function (v) { set('st_trust', v); }, report: report });
  trust.noteServer(server);
  var watch = new T.Watch(trust, root.__stLockUrl || T.KEYS.lockUrls, onNote);
  function must() { return trust.enforce() || trust.locked(); }
  var held = null;
  /** BrightSign: during a lock the host takes no package from the server. Blocking alone does not stop them, though they are not signed
   *  yet: a player that refused every update could never be repaired from afar. */
  function holdUpdates() {
    var b = root.ScreenTinkerBS, on = trust.locked();
    if (SHELL !== 'brightsign' || held === on || !b || typeof b.holdUpdates !== 'function') return;
    held = on; try { b.holdUpdates(on); } catch (e) { held = null; }
  }

  /** BrightSign: which package may be installed. The offer is checked here, the host then takes only the file with that hash. */
  var said = '';
  function checkPackage() {
    var b = root.ScreenTinkerBS, must = trust.mustSign('brightsign');
    if (SHELL !== 'brightsign' || SUFFIX || !b || typeof b.approvePackage !== 'function') return;
    function say(sha, why) { b.approvePackage(sha, must); if (why && why !== said) warn('update: ' + why + (must ? ', not installed' : ' (only reported)')); said = why; }
    fetch(server + '/api/brightsign/package?version=' + encodeURIComponent(VERSION), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (o) {
      if (!o.sha256 || o.version === VERSION) return say('', '');
      var why = trust.updateProblem('brightsign', o.signature, o.sha256, VERSION) || (JSON.parse(o.signature.manifest).version === VERSION ? 'it is the version that runs here' : '');
      say(why ? '' : String(o.sha256), why);
    }).then(null, function () { b.approvePackage('', must); });
  }

  // ---- what is kept: files as Blobs, pages as text. In memory when the engine has no storage for it.
  var files = {}, pages = {}, db = null, RAM = 96 * 1048576;
  /** The screen does not wait longer than this for its storage. A slow one that still answers is taken after all: late(). */
  function openDb(done, late) {
    var over = false, t = setTimeout(function () { end(null); }, 4000);
    function end(d) { if (over) { if (d && !db) { db = d; late(); } return; } over = true; clearTimeout(t); db = d; done(); }
    try {
      var r = indexedDB.open('st-signed' + SUFFIX, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('files'); r.result.createObjectStore('pages'); };
      r.onerror = r.onblocked = function () { end(null); };
      r.onsuccess = function () { end(r.result); };
    } catch (e) { end(null); }
  }
  function readAll(store, into, done) {
    if (!db) return done();
    try {
      var c = db.transaction(store).objectStore(store).openCursor();
      c.onsuccess = function () { var x = c.result; if (!x) return done(); into[x.key] = x.value; x['continue'](); };
      c.onerror = function () { done(); };
    } catch (e) { done(); }
  }
  function put(store, key, v, done) {
    if (!db) return done(false);
    try {
      var t = db.transaction(store, 'readwrite'); t.objectStore(store).put(v, key);
      t.oncomplete = function () { done(true); }; t.onerror = t.onabort = function () { done(false); };
    } catch (e) { done(false); }
  }
  function drop(store, key) { try { if (db) db.transaction(store, 'readwrite').objectStore(store)['delete'](key); } catch (e) { /* tried again at the next sweep */ } }

  // ---- files
  var byPath = {}, wanted = {}, queue = [], busy = false, tries = {};
  function fileKey(id, rev) { return id + '.' + (Number(rev) || 0); }
  /** Here, and what was signed (or nothing was signed to hold it against)? */
  function goodFile(id, rev) { var f = files[fileKey(id, rev)], w = f && trust.want(id, rev); return f && (!w || f.sha === w) ? f : null; }
  function urlOf(f) { if (!f.url) f.url = URL.createObjectURL(f.blob); return f.url; }
  function hash(blob, done) {
    var sha = new T.Sha(), at = 0, STEP = 1048576;
    (function next() {
      if (at >= blob.size) return done(T.hex(sha.digest()));
      var r = new FileReader();
      r.onload = function () { sha.update(new Uint8Array(r.result)); at += STEP; setTimeout(next, 4); };       // the picture on screen goes first
      r.onerror = function () { done(null); };
      r.readAsArrayBuffer(blob.slice(at, at + STEP));
    })();
  }
  function ramUsed() { var n = 0; Object.keys(files).forEach(function (k) { if (files[k].ram) n += files[k].blob.size; }); return n; }
  function pump() {
    if (busy || trust.locked()) return;
    var now = Date.now(), job = null, i;
    for (i = 0; i < queue.length; i++) if (!((tries[queue[i].key] || {}).at > now)) { job = queue.splice(i, 1)[0]; break; }
    if (!job) return;
    if (!wanted[job.key] || goodFile(job.id, job.rev)) return pump();
    busy = true;
    function end(ok) {
      busy = false;
      if (ok) { delete tries[job.key]; changed(); } else { var t = tries[job.key] || { n: 0 }; t.n++; t.at = Date.now() + Math.min(300000, 5000 * Math.pow(2, t.n)); tries[job.key] = t; queue.push(job); }
      pump();
    }
    nativeFetch(server + '/uploads/content/' + job.path + '?rev=' + job.rev, { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); }).then(function (b) {
      hash(b, function (sha) {
        if (!sha || !trust.fileOk(job.id, job.rev, sha)) return end(false);
        var f = { blob: b, sha: sha, type: b.type || job.type };
        put('files', job.key, f, function (kept) {
          if (!kept) { if (ramUsed() + b.size > RAM) { warn('no room for ' + job.id); return end(false); } f.ram = true; }
          var old = files[job.key]; files[job.key] = f; if (old && old.url) later(old.url); end(true);
        });
      });
    })['catch'](function () { end(false); });
  }
  function later(url) { setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { /* */ } }, 120000); }

  // ---- pages: a widget as the server renders it, or an HTML bundle flattened into one. Same proof for both.
  var asking = {}, waiting = [];
  function pageKey(p) { return p.kind + '|' + p.id + '|' + (p.transparent ? 1 : 0) + '|' + p.rev; }
  function parsePage(url) {
    var u = String(url), m, frag = u.indexOf('#') < 0 ? '' : u.slice(u.indexOf('#')), args = {};
    u = u.split('#')[0];
    if (u.indexOf(server + '/') !== 0) return null;
    m = /^\/api\/(widgets|content)\/([A-Za-z0-9_-]{1,64})\/(render|bundle)(?:\?(.*))?$/.exec(u.slice(server.length));
    if (!m || (m[1] === 'widgets') !== (m[3] === 'render')) return null;
    (m[4] || '').split('&').forEach(function (x) { var i = x.indexOf('='); args[i < 0 ? x : x.slice(0, i)] = i < 0 ? '' : x.slice(i + 1); });
    return { kind: m[3] === 'render' ? 'w' : 'b', id: m[2], rev: Number(args.rev) || 0, transparent: args.transparent === '1', url: u, hash: frag };
  }
  function goodPage(p, exact) {
    var x = pages[pageKey(p)], best = null, head;
    if (x && x.ok) return x;
    if (exact) return null;
    head = p.kind + '|' + p.id + '|' + (p.transparent ? 1 : 0) + '|';                                          // an earlier checked one stays up until the new one is here
    Object.keys(pages).forEach(function (k) { if (k.indexOf(head) === 0 && pages[k].ok && (!best || pages[k].at > best.at)) best = pages[k]; });
    return best;
  }
  function askPage(p) {
    var key = pageKey(p), a = asking[key], now = Date.now(), url;
    if (trust.locked() || (a && (a.busy || a.at > now)) || (pages[key] && pages[key].ok)) return;
    a = asking[key] = a || { n: 0 }; a.busy = true;
    url = p.url + '&proof=1' + (p.kind === 'b' ? '&device=' + encodeURIComponent(deviceId) : '');
    nativeFetch(url, { credentials: 'omit', redirect: 'error', cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var type = r.headers.get('content-type') || ''; return r.text().then(function (t) { return { text: t, type: type }; });
    }).then(function (res) {
      // A server that has never signed is not told off for a page without a proof.
      var got = trust.signs() || /^application\/json/i.test(res.type) ? trust.fromAnswer(res, p.id, p.rev, p.transparent, deviceId) : { html: res.text, csp: '' };
      if (!got) throw new Error('refused');
      pages[key] = { html: got.html, csp: got.csp, ok: !!got.ok, at: Date.now() };
      put('pages', key, pages[key], function () { /* else for this run only */ });
      delete asking[key]; changed();
    })['catch'](function () {
      a.busy = false; a.n++; var wait = Math.min(300000, 7500 * Math.pow(2, a.n)); a.at = Date.now() + wait;
      setTimeout(function () { if (wanted[key]) askPage(p); }, wait + 50);
    });
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function lit(s) { return JSON.stringify(s).replace(/</g, '\\u003c'); }
  /** The checked text on its own: it has no address and no headers any more, so both are written into it. */
  function standalone(x, p) {
    var out = String(x.html), at = p.url.indexOf('?'), head, rules, m;
    if (p.kind === 'w') out = out.replace(/\blocation\.search\b/g, function () { return lit(at < 0 ? '' : p.url.slice(at)); });
    if (p.kind === 'w' && p.hash) out = out.replace(/\blocation\.hash\b(?!\s*=[^=])/g, function () { return lit(p.hash); });
    rules = String(x.csp || '').split(';').map(function (r) { return r.trim(); }).filter(function (r) { return r && !/^(sandbox|frame-ancestors|report-uri)\b/i.test(r); });
    head = (p.kind === 'w' && !/<base\b/i.test(out) ? '<base href="' + esc(server) + '/">' : '') + (rules.length ? '<meta http-equiv="Content-Security-Policy" content="' + esc(rules.join('; ').replace(/'self'/g, server)) + '">' : '');
    m = /<head\b[^>]*>/i.exec(out);
    return m ? out.slice(0, m.index + m[0].length) + head + out.slice(m.index + m[0].length) : head + out;
  }

  // ---- the playlist: what it needs, and what of it may be shown
  var current = null, delivered = '', soon = null, started = false, owed = false;
  function isItem(v) { return !!v && typeof v === 'object' && !Array.isArray(v) && (!!v.content_id || !!v.widget_id); }
  function pageOf(a) {
    if (a.widget_id && !a.content_id) return { kind: 'w', id: a.widget_id, rev: Number(a.widget_rev) || 0, transparent: !!a.transparent_bg, hash: '',
      url: server + '/api/widgets/' + a.widget_id + '/render?device=' + encodeURIComponent(deviceId) + '&rev=' + (a.widget_rev || 0) + (a.transparent_bg ? '&transparent=1' : '') + (/^holidaytinker-/.test(a.widget_type) ? '&htAudio=1' : '') };
    if (a.content_id && a.mime_type === BUNDLE) return { kind: 'b', id: a.content_id, rev: Number(a.content_rev) || 0, transparent: !!a.transparent_bg, hash: '', url: server + '/api/content/' + a.content_id + '/bundle?rev=' + (a.content_rev || 0) + (a.transparent_bg ? '&transparent=1' : '') };
    return null;
  }
  function ready(a) {
    var p = pageOf(a); if (p) return !!goodPage(p);
    return !!a.remote_url || !a.filepath || !!goodFile(a.content_id, a.content_rev);
  }
  function walk(v, f, depth) {
    if (!v || typeof v !== 'object' || depth > 14) return;
    if (isItem(v)) f(v);
    Object.keys(v).forEach(function (k) { walk(v[k], f, depth + 1); });
  }
  function allowed(v, depth) {                                                 // a copy with only what is here and checked
    if (!v || typeof v !== 'object' || depth > 14) return v;
    if (Array.isArray(v)) return v.filter(function (x) { return !isItem(x) || ready(x); }).map(function (x) { return allowed(x, depth + 1); });
    var out = {};
    Object.keys(v).forEach(function (k) { if (k === 'widget_media') out[k] = v[k]; else if (!(isItem(v[k]) && !ready(v[k]))) out[k] = allowed(v[k], depth + 1); });
    return out;
  }
  function historyList() { var h = json(get('st_trust_history'), []); return Array.isArray(h) ? h : []; }
  function note(a) {
    var p = pageOf(a), key;
    if (p) { wanted[pageKey(p)] = p; return p; }
    if (a.content_id && a.filepath && !a.remote_url) {
      key = fileKey(a.content_id, a.content_rev); byPath[a.filepath] = { id: a.content_id, rev: Number(a.content_rev) || 0 };
      wanted[key] = { key: key, id: a.content_id, rev: Number(a.content_rev) || 0, path: a.filepath, type: a.mime_type || '' };
    }
    return null;
  }
  function sync(p) {
    var keep = {};
    wanted = {}; queue = [];
    walk(p, function (a) { var w = note(a); if (w && (trust.signs() || w.kind === 'b' || a.widget_offline || a.widget_type === 'slide')) askPage(w); }, 0);
    Object.keys(wanted).forEach(function (k) {
      var w = wanted[k], x; keep[k] = 1;
      if (w.key) { if (!goodFile(w.id, w.rev)) queue.push(w); return; }
      x = goodPage(w); Object.keys(pages).forEach(function (n) { if (x && pages[n] === x) keep[n] = 1; });
    });
    historyList().forEach(function (e) { walk(e.p, function (a) { var w = pageOf(a); keep[w ? pageKey(w) : fileKey(a.content_id, a.content_rev)] = 1; }, 0); });
    Object.keys(files).forEach(function (k) { if (!keep[k]) { if (files[k].url) later(files[k].url); delete files[k]; drop('files', k); } });
    Object.keys(pages).forEach(function (k) { if (!keep[k]) { delete pages[k]; drop('pages', k); } });
    pump();
  }
  /** Hands the page its playlist. With blocking on: what is ready now, and again each time more is. */
  function deliver(first) {
    if (!current || trust.locked()) return;
    var fn = stops['device:playlist-update'], p = current, s; if (!fn) return;
    if (trust.enforce() && !current.suspended) {
      p = allowed(current, 0); s = JSON.stringify(p);
      if (!first && s === delivered) return;
      if ((current.assignments || []).length && !(p.assignments || []).length && !p.default_content) return;      // nothing yet: what is up stays up
      if (!first) delete p.take_fx;
      delivered = s;
    } else if (!first) return;
    fn(p);
  }
  function changed() {
    waiting = waiting.filter(function (w) { return document.contains(w.f) || Date.now() - w.at < 60000; });
    waiting.slice().forEach(function (w) { mount(w.f, w.p, true); });
    clearTimeout(soon); soon = setTimeout(function () { deliver(false); }, 400);
  }

  // ---- what the page puts on screen
  var setAttr = Element.prototype.setAttribute, nativeFetch = root.fetch ? root.fetch.bind(root) : null;
  function abs(u) { try { return new URL(String(u), server + '/').href; } catch (e) { return String(u); } }
  function fromServer(u) { try { var o = new URL(u).origin; return o === new URL(server).origin || (/^https?:/.test(location.protocol) && o === location.origin); } catch (e) { return false; } }
  function decode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
  function fileAt(u) {
    var m = /^[a-z]+:\/\/[^\/]+\/uploads\/content\/([^?#]+)/i.exec(u), n = m && (own(byPath, m[1]) ? m[1] : decode(m[1])), b = n && own(byPath, n) ? byPath[n] : null;
    if (!b) { m = /^[a-z]+:\/\/[^\/]+\/api\/content\/([A-Za-z0-9-]+)\/file\b/i.exec(u); if (m) Object.keys(byPath).forEach(function (k) { if (byPath[k].id === m[1]) b = byPath[k]; }); }
    return b ? goodFile(b.id, b.rev) : null;
  }
  function mount(f, p, again) {
    if (again && f.__stPage !== p) return;
    var x = must() ? goodPage(p) : online ? null : pages[pageKey(p)] || goodPage(p);
    f.__stPage = p; waiting = waiting.filter(function (w) { return w.f !== f; });
    if (!x && !must()) { if (!again) { f.removeAttribute('srcdoc'); setAttr.call(f, 'src', p.url + p.hash); } return; }
    f.__stClosed = true; setAttr.call(f, 'sandbox', 'allow-scripts'); f.removeAttribute('src');
    if (x) { setAttr.call(f, 'srcdoc', standalone(x, p)); return; }
    f.removeAttribute('srcdoc'); waiting.push({ f: f, p: p, at: Date.now() }); wanted[pageKey(p)] = wanted[pageKey(p)] || p; askPage(p);
  }
  /** Where an element may really load from: an address, or a page to mount. */
  function real(el, url) {
    var u = String(url === null || url === undefined ? '' : url), a, p, f, tag = el.tagName, name;
    if (!u || /^(blob|data|about):/i.test(u)) return u;
    a = abs(u);
    if (!fromServer(a)) return trust.locked() ? 'data:,' : u;
    if (tag === 'IFRAME' && (p = parsePage(a))) return p;
    name = a.slice(new URL(a).origin.length).split(/[?#]/)[0];
    if (tag === 'SCRIPT' && own(PACKED, name)) return URL.createObjectURL(new Blob([PACKED[name]], { type: 'text/javascript' }));
    if ((f = fileAt(a))) return urlOf(f);
    if (!must()) return u;
    trust.say('REFUSED this file, it was not checked: ' + name.slice(0, 80));
    return tag === 'IFRAME' ? 'about:blank' : 'data:,';
  }
  function apply(el, url) {
    var r = real(el, url); el.__stSrc = String(url);
    if (typeof r === 'object') return mount(el, r, false);
    el.__stPage = null; setAttr.call(el, 'src', r);
  }
  function hook(proto) {
    var d = proto && Object.getOwnPropertyDescriptor(proto, 'src'); if (!d || !d.set) return;
    Object.defineProperty(proto, 'src', { configurable: true, enumerable: d.enumerable, set: function (v) { apply(this, v); }, get: function () { return this.__stSrc && (this.hasAttribute('src') || this.__stPage) ? abs(this.__stSrc) : d.get.call(this); } });
  }
  var HOOKED = { IMG: 1, VIDEO: 1, AUDIO: 1, SOURCE: 1, TRACK: 1, IFRAME: 1, SCRIPT: 1, EMBED: 1 };
  function hookAll() {
    ['HTMLImageElement', 'HTMLMediaElement', 'HTMLSourceElement', 'HTMLTrackElement', 'HTMLIFrameElement', 'HTMLScriptElement', 'HTMLEmbedElement'].forEach(function (n) { hook(root[n] && root[n].prototype); });
    Element.prototype.setAttribute = function (n, v) {
      var k = String(n).toLowerCase();
      if (k === 'src' && HOOKED[this.tagName]) return apply(this, v);
      if (k === 'sandbox' && this.__stClosed) v = 'allow-scripts';
      return setAttr.call(this, n, v);
    };
    if (nativeFetch) root.fetch = function (input, init) {
      var u = abs(typeof input === 'string' ? input : (input && input.url) || input), p, f, x, only = !!(init && init.headers && init.headers['X-ST-Cache-Only']);
      if (!fromServer(u)) return trust.locked() ? Promise.reject(new TypeError('locked')) : nativeFetch(input, init);
      if ((p = parsePage(u))) {
        x = goodPage(p); if (!x && !must() && !online) x = pages[pageKey(p)];
        if (x && (must() || !online)) return Promise.resolve(new Response(standalone(x, p), { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
        if (must()) { askPage(p); return Promise.reject(new TypeError('not checked yet')); }
        return nativeFetch(input, init);
      }
      if (/\/uploads\/content\//.test(u)) {
        if ((f = fileAt(u))) return Promise.resolve(new Response(f.blob, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'Content-Length': String(f.blob.size) } }));
        if (only || must()) return Promise.resolve(new Response(null, { status: 504 }));
      }
      return nativeFetch(input, init);
    };
    // The page's own cache worker comes from the server, so it is not used here: this store does its work and answers for it.
    var nobody = { postMessage: function (m, ports) {
      if (!m || m.type !== 'st-cache-status' || !ports || !ports[0]) return;
      var s = { wanted: 0, ready: 0, ready_bytes: 0, partial: 0, partial_bytes: 0, usage: null, quota: null, error: null };
      Object.keys(wanted).forEach(function (k) { var w = wanted[k], f = w.key && goodFile(w.id, w.rev); if (w.key) { s.wanted++; if (f) { s.ready++; s.ready_bytes += f.blob.size; } } });
      ports[0].postMessage(s);
    } }, never = new Promise(function () { /* never */ });
    try { Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller: nobody, ready: never, register: function () { return never; }, addEventListener: function () { /* */ }, removeEventListener: function () { /* */ }, getRegistrations: function () { return Promise.resolve([]); } } }); } catch (e) { /* then its files are just fetched twice */ }
  }

  // ---- the socket
  function bytes(b) { var a = [], i; for (i = 0; i < b.length; i++) a.push(b.charCodeAt(i)); return a; }
  function utf8(s) { return bytes(unescape(encodeURIComponent(s))); }
  function unb64(s) { return bytes(atob(String(s).replace(/-----[^-]+-----|\s/g, ''))); }
  /** Moving to another server is judged by its own signature. '' = go. */
  function moveProblem(d) {
    var x = d && d.signed, m, p = d && d.payload;
    try {
      if (!x) return 'it is not signed';
      m = JSON.parse(x.m);
      return trust.signerProblem(x) || (!T.verifyBytes(utf8('st-move/1\n' + x.m), unb64(x.sig), unb64(x.pub)) ? 'bad signature' : trust.notMe(m, deviceId) ||
        (!m.payload || !p || m.payload.url !== p.url || m.payload.enrol_key !== p.enrol_key ? 'signed for another address' : !(m.at > (trust.s.move_at || 0)) ? 'this move was already used' : ''));
    } catch (e) { return 'unreadable signature'; }
  }
  function guard(s) {
    var on = s.on, emit = s.emit; sock = s; stops = {}; online = false;
    s.emit = function (ev, d) {
      if (ev === 'device:register' && d && typeof d === 'object') {
        lastRegister = d; if (d.device_id) deviceId = d.device_id; if (d.device_token) token = d.device_token;
        var list = d.capabilities || (d.device_info && d.device_info.capabilities);
        if (!Array.isArray(list)) d.capabilities = ['playlist.verify']; else if (list.indexOf('playlist.verify') < 0) list.push('playlist.verify');
        if (trust.verifiedId() && deviceId && trust.verifiedId() !== deviceId) d.verified_id = trust.verifiedId();
      }
      if (ev === 'device:self-unpair') { trust.noteServer('', true); set('st_trust_history', null); trust.noteServer(server); }      // a person with the PIN: the next pairing starts over
      return emit.apply(s, arguments);
    };
    s.on = function (ev, fn) {
      if (ev === 'connect' || ev === 'connect_error' || ev === 'disconnect') return on.call(s, ev, function () { if (ev !== 'connect_error') online = ev === 'connect'; return fn.apply(this, arguments); });
      stops[ev] = fn; if (ev === 'device:playlist-update' && owed) setTimeout(function () { if (owed && trust.locked()) lockedNow(null); owed = false; }, 0);
      return on.call(s, ev, function (d) {
        var ok = trust.admit(ev, d, deviceId, token), was, why;
        if (ok === undefined) return;
        if (ev === 'device:registered' && ok) { if (ok.device_id) deviceId = ok.device_id; if (ok.device_token) token = ok.device_token; fn(ok); sayQueue.splice(0).forEach(report); return; }
        if (ev === 'device:field-patch' && trust.enforce()) return;            // not signed: the new page follows, with its proof
        if (ev === 'device:command' && ok && ok.type === 'set_server_url' && trust.signs()) {
          why = moveProblem(d) || (SHELL === 'ios' ? '' : 'this player only moves at the screen');
          if (why) { trust.say('REFUSED this move: ' + why); return; }
          trust.s.move_at = JSON.parse(d.signed.m).at; trust.save();
        }
        if (ev !== 'device:playlist-update') return fn(ok);
        was = trust.org() + trust.lockUrls([]).join();
        ok = trust.playlist(ok, deviceId);
        if (trust.org() + trust.lockUrls([]).join() !== was) watch.start();                                  // just learned its customer, or its owner's lock address
        if (!ok) return;                                                                                       // the last good content plays on
        remember(d, ok); current = ok; sync(ok); deliver(true);
      });
    };
    return s;
  }
  function wrapIo() {
    var io = root.io; if (typeof io !== 'function' || io.__st) return;
    var w = function (url, o) {
      var at = String(url || '').replace(/\/device$/, '').replace(/\/+$/, '');
      if (at && at !== server) { server = at; trust.noteServer(at); watch.start(); }                           // typed by a person at the screen
      return guard(io(url, o));
    };
    Object.keys(io).forEach(function (k) { w[k] = io[k]; }); w.__st = 1; root.io = w;
  }

  // ---- the lock
  function remember(raw, p) {
    try {
      if (p.suspended) return;
      var at = raw && raw.signed ? JSON.parse(raw.signed.m).seq : 0, was = historyList(), now = T.Guard.keepHistory(was, at || Date.now(), T.Guard.offlineSafe(p, function () { return true; }, function () { return true; }));
      if (JSON.stringify(now) !== JSON.stringify(was)) set('st_trust_history', JSON.stringify(now));
    } catch (e) { /* no room: a lock then keeps what is up */ }
  }
  function safe(p) {
    walk(p, note, 0);
    var out = T.Guard.offlineSafe(p, function (a) { return !!goodFile(a.content_id, a.content_rev); }, function (a) { var x = goodPage(pageOf(a), true); return !!x && T.Guard.standsAlone(a, x.html); });
    out.triggers = []; return out;
  }
  function paused(show) {
    var c = document.getElementById('stPaused');
    if (!show) { if (c) c.parentNode.removeChild(c); return; }
    if (c) return;
    c = document.createElement('div'); c.id = 'stPaused'; c.textContent = 'Paused for safety. This screen comes back by itself.';
    c.style.cssText = 'position:fixed;z-index:2147483647;top:0;left:0;right:0;bottom:0;background:#0b0f14;color:#e6edf3;font:28px sans-serif;display:flex;align-items:center;justify-content:center;text-align:center;padding:40px';
    document.body.appendChild(c);
  }
  function lockedNow(n) {
    var kept = n ? null : get('st_trust_safe'), p = safe(n ? T.Guard.beforeTrouble(historyList(), n) || current : json(get('st_trust_safe'), null) || (historyList()[0] || {}).p), fn = stops['device:playlist-update'], some = p.assignments.length > 0 || !!p.default_content, none;
    if (!kept) set('st_trust_safe', JSON.stringify(p));                     // after a restart: what is not here now may only be late
    set('rd_playlist_cache', JSON.stringify(p.assignments)); set('rd_triggers_cache', null); set('rd_layout_cache', JSON.stringify(p.layout || null));
    current = null; delivered = ''; queue = []; waiting = []; paused(!some);
    owed = !fn && started; if (!fn) return;                                 // the page read its list before this one: it gets it once it listens
    [['device:pip-clear', {}], ['device:screenshare-stop', {}], ['device:talk-stop', {}], ['device:live-publish', { action: 'stop' }], ['device:remote-stop', {}]].forEach(function (x) { try { if (stops[x[0]]) stops[x[0]](x[1]); } catch (e) { warn('lock: ' + x[0] + ': ' + e.message); } });
    none = json(JSON.stringify(p), {}); none.assignments = []; delete none.default_content; fn(none);        // whatever was up is started anew
    if (some) fn(p);
  }
  function onNote(n) {
    var did = trust.onNote(n); warn('note: ' + did);
    if (did === 'lock') lockedNow(n);
    else if (did === 'unlock') { paused(false); set('st_trust_safe', null); if (sock && online && lastRegister) sock.emit('device:register', lastRegister); }     // the server answers with the playlist
  }

  // ---- start: open the store, ask for a lock, then let the page's own scripts run in their order
  function run() {
    started = true;
    var held = document.querySelectorAll('script[type="st/held"]'), add = document.addEventListener, late = [], i, s;
    document.addEventListener = function (ev, fn, o) { if (ev === 'DOMContentLoaded') late.push(fn); else add.call(document, ev, fn, o); };
    for (i = 0; i < held.length; i++) { s = document.createElement('script'); s.text = held[i].text; document.head.appendChild(s); wrapIo(); }
    document.addEventListener = add;
    late.forEach(function (fn) { try { fn.call(document, new Event('DOMContentLoaded')); } catch (e) { warn(e.message); } });
    if (trust.locked()) paused(!(json(get('st_trust_safe'), {}).assignments || []).length);
    watch.start(); holdUpdates(); setInterval(function () { pump(); holdUpdates(); }, 5000);
    checkPackage(); setInterval(checkPackage, 600000);
  }
  function start() {
    if (server && conf.serverUrl !== server) { conf.serverUrl = server; set('rd_web_player', JSON.stringify(conf)); }
    hookAll();
    function load(done) {
      var f = {}, g = {};
      readAll('files', f, function () { readAll('pages', g, function () {
        Object.keys(f).forEach(function (k) { if (!own(files, k)) { delete f[k].url; files[k] = f[k]; } });      // one fetched meanwhile is newer
        Object.keys(g).forEach(function (k) { if (!own(pages, k)) pages[k] = g[k]; });
        done();
      }); });
    }
    openDb(function () { load(function () {
      walk([json(get('rd_playlist_cache'), []), json(get('rd_triggers_cache'), []), historyList()], note, 0);      // which file is which, before anything plays
      if (!(trust.lockable() && trust.heard() && deviceId)) return run();      // one that never answered is not waited for: watch.start() asks it
      watch.first(5000, function (line) { warn('verified before playing: ' + line); if (trust.locked()) lockedNow(null); run(); });
    }); }, function () { load(function () { warn('storage answered late: ' + Object.keys(files).length + ' files'); if (trust.locked()) lockedNow(null); else changed(); }); });
  }
  root.StGate = { checkPackage: checkPackage, trust: trust, files: files, pages: pages, standalone: standalone, parsePage: parsePage };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
});
