/*
 * A file store for the built-in player on LG.
 *
 * The player (tizen/js, the same files) keeps media, slides and bundles through a handful of tizen.filesystem calls that
 * answer at once. LG has no such API, but it has IndexedDB. So: the list of files and handles to their bytes (Blobs, which
 * stay on disk) are read once at start, every call after that is answered from memory, and writes go to disk behind it.
 * What the disk did not take is forgotten at the next start, never half trusted (reconcile).
 * A panel that refuses to store (full, or no storage) keeps up to RAM_MAX in memory: a screen that only plays checked files
 * must have the file to check it, and would stay blank without this. Those are fetched again after a restart.
 *
 * window.StLgStore = { open() -> Promise, fs, stats() }. ES5: webOS 4 is Chrome 53.
 */
(function (root) {
  'use strict';
  var DB = 'st_files', db = null, files = {}, full = false, queue = Promise.resolve(), RAM_MAX = 96 * 1048576;
  var TEXT = /^wgt-private\/st-(slides|bundles)\//;          // read back at once by the player, so kept as text
  function log(m) { try { console.log('[lg-store] ' + m); } catch (e) { /* */ } }

  function tx(mode, work) {
    return new Promise(function (ok, no) {
      if (!db) { var e = new Error('no storage'); e.name = 'NoStorage'; throw e; }
      var t = db.transaction(['files', 'parts'], mode), out = work(t.objectStore('files'), t.objectStore('parts'));
      t.oncomplete = function () { ok(out && out.result); };
      t.onerror = t.onabort = function () { no(t.error || new Error('storage')); };
    });
  }
  function later(work) { queue = queue.then(work).then(null, function (e) { log('write: ' + (e && (e.name || e.message))); }); return queue; }
  function range(path) { return IDBKeyRange.bound([path, 0], [path, Infinity]); }
  function ram() { var n = 0; Object.keys(files).forEach(function (p) { if (files[p].ram) n += files[p].size; }); return n; }
  function lost(f, e) {                                       // the disk is full, or refuses
    if (!f.ram && files[f.path] === f && ram() + f.size <= RAM_MAX) {
      f.ram = true; log('kept in memory only: ' + f.path + ' (' + (e && e.name) + ')');
      return drop(f.path);
    }
    full = true; f.bad = true; log('not kept: ' + f.path + ' (' + (e && e.name) + ')');
    if (files[f.path] === f) forget(f.path);
  }
  function drop(path) { if (db) return tx('readwrite', function (a, b) { a.delete(path); b.delete(range(path)); }).then(null, function () { /* the disk refuses this too */ }); }
  function forget(path) {
    var f = files[path]; if (!f) return; delete files[path];
    if (f.url) { var u = f.url; setTimeout(function () { try { URL.revokeObjectURL(u); } catch (e) { /* */ } }, 60000); }  // may still be on screen
    later(function () { return Promise.resolve(drop(path)).then(function () { full = false; }); });
  }
  function meta(f) { return { path: f.path, size: f.size, n: f.parts.length }; }
  function put(f, i) {
    later(function () {
      if (files[f.path] !== f || f.bad || f.ram) return;
      return tx('readwrite', function (a, b) { b.put(f.parts[i], [f.path, i]); a.put(meta(f)); }).then(function () {
        // Swap the piece held in memory for the one on disk.
        return tx('readonly', function (a, b) { return b.get([f.path, i]); }).then(function (x) { if (x && files[f.path] === f && f.parts[i] && f.parts[i].size === x.size) f.parts[i] = x; });
      }, function (e) { lost(f, e); });
    });
  }
  /* What a file is, by its first bytes: a video needs a player that can open it, a picture does not. */
  function kindOf(b) { return b[4] === 102 && b[5] === 116 && b[6] === 121 && b[7] === 112 ? 'mp4' : b[0] === 26 && b[1] === 69 && b[2] === 223 && b[3] === 163 ? 'webm' : 'other'; }
  function whole(f) { return new Blob(f.parts); }
  function fail(name) { var e = new Error(name); e.name = name; throw e; }

  function Handle(f, write) { this.f = f; this.w = write; this.at = 0; }
  Handle.prototype.seek = function (n) { this.at = n; };
  Handle.prototype.writeData = function (bytes) {
    var f = this.f; if (!this.w || full || files[f.path] !== f) fail('IOError');
    var old = f.size, b = new Blob([bytes]);
    if (f.ram && ram() + b.size > RAM_MAX) { lost(f, { name: 'memory full' }); fail('IOError'); }
    if (this.at === 0 && typeof bytes !== 'string' && bytes.length > 7) f.kind = kindOf(bytes);
    if (this.at === old) { f.parts.push(b); f.size += b.size; put(f, f.parts.length - 1); }
    else {                                                    // written before: the same place again
      if (this.at > old) fail('IOError');
      var all = whole(f); f.parts = [new Blob([all.slice(0, this.at), b, all.slice(this.at + b.size)])]; f.size = f.parts[0].size;
      if (!f.ram) later(function () { return tx('readwrite', function (a, p) { p.delete(range(f.path)); }); }); put(f, 0);
    }
    this.at += b.size;
  };
  Handle.prototype.writeString = function (s) { this.writeData(s); this.f.text = String(s); };
  Handle.prototype.readString = function () { return this.f.text || ''; };
  Handle.prototype.readBlob = function () { return whole(this.f); };
  Handle.prototype.readBlobNonBlocking = function (ok) { var f = this.f; setTimeout(function () { ok(whole(f)); }, 0); };
  Handle.prototype.flush = Handle.prototype.close = function () {};

  function names(dir) { return Object.keys(files).filter(function (p) { return p.indexOf(dir + '/') === 0; }).map(function (p) { return p.slice(dir.length + 1); }); }
  var fs = {
    openFile: function (path, mode) {
      var f = files[path];
      if (mode === 'r') return f ? new Handle(f, false) : fail('NotFoundError');
      if (mode === 'w' || !f) { if (mode !== 'w') fail('NotFoundError'); if (f) forget(path); f = files[path] = { path: path, parts: [], size: 0 }; }
      return new Handle(f, true);
    },
    pathExists: function (path) { return !!files[path] || names(path).length > 0; },
    toURI: function (path) { var f = files[path]; if (!f) fail('NotFoundError'); if (!f.url) f.url = URL.createObjectURL(whole(f)); return f.url; },
    deleteFile: function (path, ok, no) { if (files[path]) { forget(path); if (ok) ok(); } else if (no) no(); },
    listDirectory: function (dir, ok) { ok(names(dir)); },
    resolve: function (dir, ok, no) { var l = names(dir); if (l.length) ok({ listFiles: function (cb) { var o = l.map(function (n) { return { name: n, fullPath: dir + '/' + n }; }); if (cb) cb(o); return o; } }); else if (no) no(); }
  };

  /* The player's own list says which files are whole. Where the disk disagrees, the entry goes and the file is fetched again. */
  function reconcile() {
    var idx, dropped = 0; try { idx = JSON.parse(localStorage.getItem('st_media_index') || '{}'); } catch (e) { idx = {}; }
    var known = {};
    Object.keys(idx).forEach(function (id) {
      var p = 'wgt-private/st-media/' + id, f = files[p], e = idx[id]; known[p] = 1;
      if (e.unresumable) return;
      if (!f || f.size < e.bytes || (e.complete && f.size !== e.bytes)) { delete idx[id]; dropped++; if (f) forget(p); }
      else if (e.complete) e.uri = fs.toURI(p);
    });
    Object.keys(files).forEach(function (p) { if (p.indexOf('wgt-private/st-media/') === 0 && !known[p]) { dropped++; forget(p); } });
    try { localStorage.setItem('st_media_index', JSON.stringify(idx)); } catch (e) { /* */ }
    return dropped;
  }

  function open() {
    var opened = new Promise(function (ok, no) {
      if (!root.indexedDB) return no(new Error('no storage'));
      var q = indexedDB.open(DB, 1), t = setTimeout(function () { no(new Error('storage did not answer')); }, 8000);
      q.onupgradeneeded = function () { q.result.createObjectStore('files', { keyPath: 'path' }); q.result.createObjectStore('parts'); };
      q.onsuccess = function () { clearTimeout(t); ok(q.result); }; q.onerror = function () { clearTimeout(t); no(q.error); };
    });
    return opened.then(function (d) {
      db = d;
      return tx('readonly', function (a, b) {
        a.openCursor().onsuccess = function (e) { var c = e.target.result; if (!c) return; files[c.value.path] = { path: c.value.path, size: c.value.size, n: c.value.n, parts: [] }; c.continue(); };
        b.openCursor().onsuccess = function (e) { var c = e.target.result; if (!c) return; (files[c.key[0]] = files[c.key[0]] || { path: c.key[0], parts: [], n: -1 }).parts[c.key[1]] = c.value; c.continue(); };
      });
    }).then(function () {
      var texts = [];
      Object.keys(files).forEach(function (p) {
        var f = files[p], n = 0; for (var i = 0; i < f.parts.length; i++) n += f.parts[i] ? f.parts[i].size : NaN;
        if (f.parts.length !== f.n || n !== f.size) { forget(p); return; }
        if (TEXT.test(p)) texts.push(new Promise(function (ok) { var r = new FileReader(); r.onload = function () { f.text = r.result; ok(); }; r.onerror = function () { forget(p); ok(); }; r.readAsText(whole(f)); }));
      });
      Object.keys(files).forEach(function (p) { if (p.indexOf('wgt-private/st-media/') !== 0) return; var f = files[p]; texts.push(new Promise(function (ok) { var r = new FileReader(); r.onload = function () { f.kind = kindOf(new Uint8Array(r.result)); ok(); }; r.onerror = function () { forget(p); ok(); }; r.readAsArrayBuffer(whole(f).slice(0, 8)); })); });
      return Promise.all(texts);
    }).then(null, function (e) { log('storage unusable, memory only: ' + (e && (e.name || e.message))); db = null; files = {}; }).then(function () { var gone = reconcile(); log(Object.keys(files).length + ' files kept, ' + gone + ' to fetch again'); return true; });
  }

  root.StLgStore = { kind: function (url) { for (var p in files) if (files[p].url === url) return files[p].kind; return 'other'; }, open: open, fs: fs, blobOf: function (url) { for (var p in files) if (files[p].url === url) return whole(files[p]); return null; }, settled: function () { return queue; },
    stats: function () { var n = 0; Object.keys(files).forEach(function (p) { n += files[p].size; }); return { files: Object.keys(files).length, bytes: n, ram: ram(), full: full }; } };
})(window);
