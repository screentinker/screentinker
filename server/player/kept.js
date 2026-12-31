/*
 * A second copy of what this player remembers (pairing, playlist, what it knows about signing), for a page that is opened from a file.
 *
 * Chrome now and then gives such a page an EMPTY localStorage for as long as it is open. What was saved is there again at a later start,
 * but what the empty page wrote is lost. Without this a BrightSign that starts offline then shows nothing, and has forgotten that it
 * must block. IndexedDB does not have the problem, so every change goes there too, with a number that only goes up. At the start the
 * side with the higher number is right, whether the other one is empty or only old. A reset is a change like any other: it stays a reset.
 *
 * Runs before signed.js, which waits for ready(). ES5: a BrightSign can be Chrome 65.
 */
(function (root) {
  'use strict';
  var waiting = [], done = false, NUMBER = 'st_kept_n', q = /[?&]screen=(\d+)/.exec(String(location.search || '')), own = q && Number(q[1]) > 1 ? '_s' + Number(q[1]) : '';
  function finish() { if (done) return; done = true; waiting.splice(0).forEach(function (fn) { fn(); }); }
  root.StKept = { ready: function (fn) { if (done) fn(); else waiting.push(fn); } };
  if (location.protocol !== 'file:' || !root.indexedDB) return finish();
  var proto = root.Storage.prototype, setItem = proto.setItem, removeItem = proto.removeItem, clear = proto.clear, ls, db = null, saved = {}, number = 0, timer = null, busy = false, again = false;
  try { ls = root.localStorage; } catch (e) { return finish(); }

  /** Two screens on one player share the storage: each keeps its own part, the first one also what has no number. */
  function mine(k) { var m = /_s\d+$/.exec(k); return k.indexOf(NUMBER) !== 0 && (m ? m[0] : '') === own; }
  function now() { var o = {}, i, k; for (i = 0; i < ls.length; i++) { k = ls.key(i); if (mine(k)) o[k] = ls.getItem(k); } return o; }
  function save() {
    timer = null;
    if (busy) { again = true; return; }
    var is = now(), put = Object.keys(is).filter(function (k) { return saved[k] !== is[k]; }), drop = Object.keys(saved).filter(function (k) { return !(k in is); });
    if (!put.length && !drop.length) return;
    try {
      var t = db.transaction('kept', 'readwrite'), s = t.objectStore('kept'), n = number + 1;
      put.forEach(function (k) { s.put(is[k], k); }); drop.forEach(function (k) { s['delete'](k); }); s.put(n, NUMBER);
      busy = true; number = n; try { setItem.call(ls, NUMBER + own, String(n)); } catch (e) { /* full: then the copy is the newer one */ }
      t.oncomplete = function () { saved = is; next(); };
      t.onerror = t.onabort = next;                                          // `saved` is as it was, so the next change writes these as well
    } catch (e) { next(); }
    function next() { busy = false; if (again) { again = false; soon(); } }
  }
  function soon() { if (!timer) timer = setTimeout(save, 250); }
  function follow() {
    proto.setItem = function (k, v) { setItem.call(this, k, v); if (this === ls) soon(); };
    proto.removeItem = function (k) { removeItem.call(this, k); if (this === ls) soon(); };
    proto.clear = function () { clear.call(this); if (this === ls) soon(); };
    soon();
  }
  function compare(copy) {
    var here = 0, was = Number(copy[NUMBER]) || 0; delete copy[NUMBER]; saved = copy;
    try { here = Number(ls.getItem(NUMBER + own)) || 0; } catch (e) { /* none */ }
    number = Math.max(here, was);
    if (was <= here) return follow();
    if (done) return;                                                        // too late to put back: leave the copy as it is for the next start
    try {
      Object.keys(now()).forEach(function (k) { if (!(k in copy)) removeItem.call(ls, k); });
      Object.keys(copy).forEach(function (k) { setItem.call(ls, k, copy[k]); });
      setItem.call(ls, NUMBER + own, String(was));
      console.warn('storage: ' + (here ? 'older than' : 'empty, put back from') + ' the second copy (' + here + ', ' + was + ')');
    } catch (e) { return; }                                                  // not all of it fits: do not write a part over the copy
    follow();
  }
  var known = null; try { known = ls.getItem(NUMBER + own); } catch (e) { /* none */ }
  setTimeout(finish, known ? 1500 : 4000);                                   // a screen does not wait longer than this for its storage
  try {
    var r = root.indexedDB.open('st-kept' + own, 1);
    r.onupgradeneeded = function () { r.result.createObjectStore('kept'); };
    r.onerror = r.onblocked = finish;
    r.onsuccess = function () {
      db = r.result; var copy = {};
      try {
        var c = db.transaction('kept').objectStore('kept').openCursor();
        c.onsuccess = function () { var x = c.result; if (x) { copy[x.key] = x.value; x['continue'](); return; } compare(copy); finish(); };
        c.onerror = finish;
      } catch (e) { finish(); }
    };
  } catch (e) { finish(); }
})(window);
