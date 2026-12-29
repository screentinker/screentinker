/*
 * Offline media cache for the Tizen player.
 *
 * Tizen was the one player that cached NOTHING but the playlist. A panel could come back from a
 * reboot knowing exactly what to show and then fetch every frame of it from a server that was not
 * there — the playlist survived the outage and the content did not, which from the floor looks the
 * same as having nothing at all. `offline.cache` is deliberately absent from the Tizen capability
 * baseline for exactly this reason; this is what makes it earnable.
 *
 * A service worker is not available here: the widget runs from an app:// origin, so the mechanism
 * the web player uses does not exist. The platform's own persistent store does: tizen.filesystem
 * under wgt-private, which survives reboots and app updates, and whose file:// URI both <video> and
 * AVPlay accept as a source.
 *
 * RESUMABLE, for the same reason as everywhere else in this product: a signage panel is often on
 * the worst link in the building, and a transfer that restarts from zero on every interruption
 * never finishes at all. Progress is appended to a `.part` file and continued with Range on the
 * next pass.
 *
 * REVISION-KEYED, so caching cannot make a screen permanently wrong. Replacing an asset in the
 * dashboard changes its content_rev; a cached copy at a different revision is treated as a miss and
 * re-fetched, and its bytes are deleted. Without that, "cached for offline" would mean "can never
 * be updated".
 *
 * The BACKEND is injected so every decision here is testable in Node without a TV (see
 * server/test/tizen-media-cache.test.js). The Tizen-specific parts — resolving wgt-private,
 * appending to a stream, turning a file into a URI — are the only things that need hardware, and
 * they are the parts with no logic in them.
 */
(function (root) {
  'use strict';

  var INDEX_KEY = 'st_media_index';
  // 1MB. Smaller than the web player's 4MB because each chunk crosses the JS/native boundary as a
  // byte array here, and a 4MB array is a memory spike on a TV that a slow link does not justify.
  var CHUNK_BYTES = 1024 * 1024;

  function MediaCache(backend) {
    this.backend = backend;
    this.index = backend.loadIndex() || {};
    this.busy = false;
  }

  MediaCache.CHUNK_BYTES = CHUNK_BYTES;
  MediaCache.INDEX_KEY = INDEX_KEY;

  MediaCache.prototype.save = function () {
    try { this.backend.saveIndex(this.index); } catch (e) { /* a full store must not break playback */ }
  };

  /*
   * The local URI for an item, or null when the bytes we hold are not the bytes it wants.
   *
   * The revision comparison is the whole point: `!==` rather than a truthiness check, so an item
   * that arrives WITHOUT a revision (an older server) still matches a cached copy recorded without
   * one, and a changed revision never matches a stale copy.
   */
  MediaCache.prototype.localUrl = function (contentId, rev) {
    if (!contentId) return null;
    var e = this.index[contentId];
    if (!e || !e.complete) return null;
    if (String(e.rev || '') !== String(rev || '')) return null;
    // Signing (js/trust.js): with blocking on, only the file the signed playlist names.
    if (root.__stTrust && !root.__stTrust.fileOk(contentId, rev, e.sha)) return null;
    return e.uri || null;
  };

  /*
   * The same match as localUrl, with the on-disk path and size: what a held slide needs to hand a
   * sandboxed frame the bytes (tizen/js/slide-cache.js). Null exactly when localUrl is null.
   */
  MediaCache.prototype.localInfo = function (contentId, rev) {
    var uri = this.localUrl(contentId, rev);
    if (!uri) return null;
    var e = this.index[contentId];
    return e.path ? { path: e.path, uri: uri, size: e.total || e.bytes || 0 } : null;
  };

  /*
   * Bring [contentId] a little closer to being cached. One call = one attempt: it transfers what
   * the link allows and returns, leaving the rest for the next sweep. Never throws.
   *
   * Returns 'done' | 'progress' | 'stalled' | 'restart' — 'progress' being the one that matters,
   * because a caller that cannot tell progress from failure will back a slow link off into a dead
   * one.
   */
  MediaCache.prototype.fetchStep = function (contentId, rev, url) {
    var self = this;
    var e = this.index[contentId];

    // A different revision means the bytes on disk describe an asset that no longer exists.
    // Wait for any async remove() to finish before starting the new download at offset 0.
    var preDrop = null;
    if (e && String(e.rev || '') !== String(rev || '')) {
      preDrop = this.drop(contentId);
      e = null;
    }
    if (e && e.complete && root.__stTrust && root.__stTrust.enforce() && !root.__stTrust.fileOk(contentId, rev, e.sha)) {
      preDrop = this.drop(contentId);                       // kept from before it was checked, or not the signed one
      e = null;
    }
    if (e && e.complete) return Promise.resolve('done');
    // A server that offered no validator for this revision cannot be resumed from, and asking again
    // only re-downloads a chunk we already know we will throw away. See applyChunk.
    if (e && e.unresumable) return Promise.resolve('stalled');

    if (!e) {
      e = this.index[contentId] = { rev: rev, bytes: 0, total: 0, validator: null, complete: false, path: null, uri: null };
    }

    return Promise.resolve(preDrop).then(function () {
      var pending;
      try {
        pending = e.bytes > 0 && e.validator
          ? self.backend.httpRange(url, e.bytes, e.bytes + CHUNK_BYTES - 1, e.validator)
          : self.backend.httpRange(url, 0, CHUNK_BYTES - 1, null);
      } catch (err) {
        return 'stalled';
      }
      // The backend hands back a promise (the real one is an ASYNC XHR — a synchronous request on
      // this thread would freeze the player for as long as the chunk takes, which on the links this
      // exists for is a stalled screen, not a slow download). Tests may hand back a plain value.
      return Promise.resolve(pending).then(function (res) {
        return self.applyChunk(contentId, rev, res);
      }, function () { return 'stalled'; });
    });
  };

  /* The decision half, given whatever the server said. Pure enough to reason about on its own. */
  MediaCache.prototype.applyChunk = function (contentId, rev, res) {
    var e = this.index[contentId];
    if (!e) return 'stalled';
    if (!res) return 'stalled';

    if (res.status === 416) {
      // Our partial is at or past the end of the asset — it belongs to something else. Keeping it
      // would mean asking for a range past the end on every future sweep and never recovering.
      this.drop(contentId);
      return 'restart';
    }

    if (res.status === 200) {
      // No range support, or If-Range told the server the asset changed. Either way the body is the
      // WHOLE asset and anything we already hold is wrong. Wait for remove() before writing so an
      // async delete cannot land after the new chunk.
      var dropped200 = this.drop(contentId);
      e = this.index[contentId] = { rev: rev, bytes: 0, total: res.total || 0, validator: res.validator || null, complete: false, path: null, uri: null };
      var self = this;
      return Promise.resolve(dropped200).then(function () {
        return self.commit(contentId, e, res.body, 0, res.total || (res.body && res.body.length) || 0);
      }).then(function (ok) {
        if (!ok) return 'stalled';
        // 'done' is a claim about the ASSET, not about the write. A 200 whose body is shorter than
        // its own Content-Length (a truncated proxy response) wrote successfully and is still
        // incomplete; reporting 'done' there stopped the sweep on an asset that had more to fetch.
        return e.complete ? 'done' : 'progress';
      });
    }

    if (res.status !== 206) return 'stalled';

    // Content-Length on a 206 is the length of the CHUNK. The full size only comes from
    // Content-Range, and without it there is nothing to decide completeness against.
    if (!(res.total > 0) || res.start !== e.bytes) return 'stalled';
    if (e.total && res.total !== e.total) { this.drop(contentId); return 'restart'; }
    if (e.validator && res.validator && e.validator !== res.validator) { this.drop(contentId); return 'restart'; }

    e.total = res.total;
    // No validator means no safe resume: a later attempt could append the tail of a different
    // asset. We keep the bytes only when we can prove on the next pass that they still belong.
    e.validator = res.validator || null;

    var self2 = this;
    return Promise.resolve(this.commit(contentId, e, res.body, e.bytes, res.total)).then(function (wrote) {
      if (!wrote) return 'stalled';

      /*
       * No validator and more to fetch: there is no safe resume. A later attempt could append the
       * tail of a different asset, so the bytes have to go.
       *
       * What matters is that we then STOP asking. Dropping alone left the entry absent, so the next
       * sweep started from zero, pulled the same first megabyte, dropped it again, and did that every
       * sweep forever — burning the link this feature exists to be gentle on, permanently, for an
       * asset it could never finish. A tombstone at the current revision records "we tried, this
       * server will not let us resume" and costs one skipped item instead. Publishing a new revision
       * clears it (prune drops anything at a superseded rev), and an asset small enough to arrive in
       * one chunk is unaffected — it completes before this branch is reached.
       */
      if (!e.validator && !e.complete) {
        self2.drop(contentId);
        self2.index[contentId] = { rev: rev, unresumable: true, bytes: 0, total: 0, validator: null, complete: false, path: null, uri: null };
        self2.save();
        return 'stalled';
      }
      return e.complete ? 'done' : 'progress';
    });
  };

  /* Append [body] at [offset] and mark the entry complete when it reaches [total]. */
  MediaCache.prototype.commit = function (contentId, e, body, offset, total) {
    if (!body || !body.length) return false;
    var self = this;
    function finishWrite(written) {
      // If prune/drop removed this entry while the write was in flight, clean up the orphan file.
      // Fire-and-forget is safe here because `busy` serialises sweeps.
      if (self.index[contentId] !== e) {
        try { self.backend.remove(contentId); } catch (errRm) {}
        return false;
      }
      if (written === -1 && offset > 0) {
        // Refused resume (missing or shorter partial on disk): drop the stale entry so the next
        // sweep restarts from 0 instead of asking for the same unreachable offset forever.
        var dropped = self.drop(contentId);
        if (dropped && typeof dropped.then === 'function') {
          return dropped.then(function () { return false; });
        }
        return false;
      }
      if (!(written > 0)) return false;
      // Signing (js/trust.js): the fingerprint grows with the file, and is kept with it so a resume can go on.
      var tr = root.__stTrust, want = tr ? tr.want(contentId, e.rev) : null;
      if (tr && tr.signs()) {
        var run = offset === 0 ? new root.StTrust.Sha() : e.hs ? root.StTrust.Sha.from(e.hs) : null;
        if (run && run.n === offset) e.hs = run.update(body.slice(0, written)).state();
        else if (want) { self.drop(contentId); return false; }      // begun before this server signed: once more, checked
      }
      e.bytes = offset + written;
      e.total = total || e.total;

      if (e.total > 0 && e.bytes >= e.total) {
        if (e.hs) { e.sha = root.StTrust.hex(root.StTrust.Sha.from(e.hs).digest()); delete e.hs; }
        if (tr && !tr.fileOk(contentId, e.rev, e.sha)) { self.drop(contentId); return false; }
        // Promote only when whole. A player handed a partial file has no way to report it as
        // incomplete — only as broken.
        var promoted;
        try { promoted = self.backend.promotePart(contentId); } catch (err) { promoted = null; }
        if (promoted && typeof promoted.then === 'function') {
          return promoted.then(function (res) {
            if (self.index[contentId] !== e) {
              // Fire-and-forget is safe here because `busy` serialises sweeps.
              try { self.backend.remove(contentId); } catch (errRm2) {}
              return false;
            }
            if (!res) return false;
            e.complete = true;
            e.path = res.path;
            e.uri = res.uri;
            self.save();
            return true;
          }, function () { return false; });
        }
        if (!promoted) return false;
        e.complete = true;
        e.path = promoted.path;
        e.uri = promoted.uri;
      }
      self.save();
      return true;
    }

    var writtenRes;
    try {
      writtenRes = this.backend.appendPart(contentId, body, offset);
    } catch (err) {
      return false;
    }
    if (writtenRes && typeof writtenRes.then === 'function') {
      return writtenRes.then(finishWrite, function () { return false; });
    }
    return finishWrite(writtenRes);
  };

  /* Forget an entry and delete its bytes, partial or complete. Returns remove()'s promise if async. */
  MediaCache.prototype.drop = function (contentId) {
    var rm;
    try { rm = this.backend.remove(contentId); } catch (e) { /* best effort */ }
    delete this.index[contentId];
    this.save();
    return rm;
  };

  /*
   * Delete anything the current playlist does not reference, and anything at a superseded revision.
   *
   * Without this the cache only ever grows: a panel that has cycled through a year of campaigns
   * fills its storage with assets nobody will play again, and the failure lands as a write error on
   * whatever happens to be downloading at the time.
   */
  MediaCache.prototype.prune = function (items) {
    var keep = {};
    (items || []).forEach(function (it) {
      if (it && it.content_id) keep[it.content_id] = String(it.content_rev || '');
    });
    var self = this, old = {};       // what a lock can go back to (app.js remember); nothing after a wipe
    if ((items || []).length && typeof window !== 'undefined' && window.__stHistoryItems) window.__stHistoryItems().forEach(function (it) { if (it.content_id) old[it.content_id] = 1; });
    Object.keys(this.index).forEach(function (id) {
      if (old[id]) return;
      var wanted = keep[id];
      if (wanted === undefined || wanted !== String(self.index[id].rev || '')) self.drop(id);
    });
  };

  /*
   * One pass over the playlist: prune, then advance each uncached item in turn.
   *
   * Serialised on purpose. Three concurrent transfers on a link that cannot finish one produce
   * three unfinished transfers instead of one finished one — and on a TV they also produce three
   * simultaneous native writes competing with video decode.
   */
  MediaCache.prototype.sync = function (items, urlFor) {
    if (this.busy) return Promise.resolve();
    this.busy = true;
    var self = this;

    /*
     * ⚠️ A PAYLOAD THAT REFERENCES NO MEDIA IS NEVER A PRUNE. The server sends `assignments: []` for
     * a screen between playlists, for a playlist never published, AND when a published snapshot
     * fails to parse, and that last one is indistinguishable on the wire from "needs nothing".
     * Pruning on it deleted every cached asset, leaving the panel nothing to play offline until it
     * had re-downloaded it all. Same rule as Android (CacheJanitor), Pi/Windows and the web
     * player's worker. An explicit delete from the dashboard calls prune([]) directly instead.
     */
    var referencesMedia = (items || []).some(function (it) { return it && it.content_id; });
    if (referencesMedia) {
      try { this.prune(items); } catch (e) { /* pruning must never block fetching */ }
    }
    // A hold item (application/x-st-hold, remote_url hold://…) has NO bytes: never fetch or cache it.
    // remote_url already excludes it; the mime check keeps that true if a hold ever arrives bare.
    var list = (items || []).filter(function (it) {
      return it && it.content_id && !it.remote_url && it.mime_type !== 'application/x-st-hold';
    });

    /*
     * One item at a time, and within an item, keep going while bytes are landing — exactly the
     * shape the other players use. Serialised on purpose: three concurrent transfers on a link that
     * cannot finish one produce three unfinished transfers instead of one finished one, and on a TV
     * they also compete with video decode for the same memory.
     */
    function item(i) {
      if (i >= list.length) return Promise.resolve();
      var it = list[i];
      var guard = 0;
      function step() {
        // Bounded, so one enormous asset cannot monopolise the pass and starve the rest of the
        // playlist; whatever is left resumes on the next sweep.
        if (guard++ >= 32) return Promise.resolve();
        return self.fetchStep(it.content_id, it.content_rev, urlFor(it)).then(function (verdict) {
          return verdict === 'progress' ? step() : null;
        });
      }
      return step().catch(function () { /* this item stalled; the rest of the playlist continues */ })
        .then(function () { return item(i + 1); });
    }

    return item(0).catch(function () {}).then(function () { self.busy = false; });
  };

  /* ------------------------------------------------------------------ *
   * The Tizen adapter. No decisions live here — only platform calls.
   *
   * ⚠️ EVERY CALL HERE IS THE 5.0 SYNCHRONOUS FileSystemManager, deliberately, and the version
   * before it used the DEPRECATED callback API in a way that could not work at all:
   *
   *   tizen.filesystem.resolve(...)  is declared `void`. It hands the directory to a callback and
   *     returns undefined — so `var dir = tizen.filesystem.resolve(...)` set dir to undefined,
   *     available() answered false, MediaCache.create() returned null, and the offline cache did
   *     not exist on a single panel in the field. It failed CLOSED, which is the only reason this
   *     never showed up as corruption: the capability was correctly withheld, and the feature was
   *     simply never there.
   *   File.openStream(...)           is asynchronous. `written` was read on the line after the
   *     call, before any callback could have run, so appendPart returned 0 every time.
   *   File.moveTo(...)               is asynchronous, belongs on the PARENT DIRECTORY, and takes
   *     (originFullPath, destinationFullPath). It was called on the FILE handle with the
   *     destination first and a bare name second — three documented errors in one call, each of
   *     which alone raises IOError.
   *
   * The 5.0 API (`openFile` -> FileHandle, `toURI`, `pathExists`) is genuinely synchronous, which
   * is what the decision layer above actually needs. Tizen 5.0 is the 2019 model year; a 4.0 panel
   * has none of it and is told so by available() rather than being handed a cache that writes
   * nothing.
   *
   * There is no rename step. `moveFile` is callback-based even in the 5.0 API, and promoting a
   * finished download by renaming it was only ever belt-and-braces: `localUrl` already refuses to
   * hand out an entry that is not `complete`, so a partial file at the final name is unreachable.
   * Removing the rename removes the last asynchronous operation from `tizenBackend` (the 5.0 adapter).
   * For Tizen 4.0 panels without `openFile`, see `tizen4Backend` below, which wraps the callback
   * API in Promises that `commit()` and `drop()` await.
   * ------------------------------------------------------------------ */
  var DIR = 'wgt-private/st-media';
  var ROOT_DIR = 'wgt-private';
  var SUB_DIR = 'st-media';

  function loadIndex() {
    try { return JSON.parse(localStorage.getItem(INDEX_KEY) || '{}'); } catch (e) { return {}; }
  }
  function saveIndex(idx) {
    try { localStorage.setItem(INDEX_KEY, JSON.stringify(idx)); } catch (e) { /* full */ }
  }
  function httpRange(url, start, end, validator) {
    return new Promise(function (resolve) {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      // Raw bytes. Tizen 4.0 drops every zero byte from responseText (even as x-user-defined), which
      // saved damaged files. Text is only for a runtime that refuses arraybuffer.
      try { xhr.responseType = 'arraybuffer'; } catch (eType) { /* text below */ }
      var raw = xhr.responseType === 'arraybuffer';
      if (!raw) xhr.overrideMimeType('text/plain; charset=x-user-defined');
      xhr.setRequestHeader('Range', 'bytes=' + start + '-' + end);
      if (validator) xhr.setRequestHeader('If-Range', validator);
      // A stalled chunk must give up rather than hold the slot forever — on a bad link a hung
      // request is indistinguishable from a dead one, and the next sweep resumes anyway.
      xhr.timeout = 60000;
      function done(res) { resolve(res); }
      xhr.onerror = function () { done(null); };
      xhr.ontimeout = function () { done(null); };
      xhr.onload = function () {
        var cr = xhr.getResponseHeader('Content-Range') || '';
        var m = /bytes\s+(\d+)-(\d+)\/(\d+)/.exec(cr);
        var body = null;
        if (xhr.status === 200 || xhr.status === 206) {
          var src = raw ? new Uint8Array(xhr.response || 0) : xhr.responseText || '';
          body = [];
          for (var i = 0; i < src.length; i++) body.push(raw ? src[i] : src.charCodeAt(i) & 0xff);
          if (m && body.length !== m[2] - m[1] + 1) return done(null);   // not what the server says it sent
        }
        /*
         * total comes from Content-Range on a 206 and from Content-Length ONLY on a 200.
         *
         * Content-Length on a 206 is the length of the CHUNK, so falling back to it would
         * report a 1MB first slice of a 50MB video as a 1MB asset — and the decision layer,
         * correctly trusting its input, would mark it complete and hand the panel a truncated
         * file to play. It is not hypothetical: a proxy that strips Content-Range, or a CORS
         * context where the header is simply not readable, produces exactly this. 0 means
         * "unknown", which the decision layer already treats as a stall.
         */
        var isPartial = xhr.status === 206;
        done({
          status: xhr.status,
          start: m ? Number(m[1]) : 0,
          total: m ? Number(m[3]) : (isPartial ? 0 : Number(xhr.getResponseHeader('Content-Length') || 0)),
          validator: xhr.getResponseHeader('ETag') || xhr.getResponseHeader('Last-Modified') || null,
          body: body
        });
      };
      try { xhr.send(null); } catch (e) { done(null); }
    });
  }

  function tizenBackend() {
    var fsm = null;
    try { fsm = (typeof tizen !== 'undefined' && tizen.filesystem) ? tizen.filesystem : null; }
    catch (e) { fsm = null; }

    // The whole synchronous surface has to be present. Probing one method and assuming the rest is
    // how a half-supported runtime ends up with a cache that half works.
    var usable = !!(fsm &&
      typeof fsm.openFile === 'function' &&
      typeof fsm.toURI === 'function' &&
      typeof fsm.pathExists === 'function');

    function pathFor(contentId) { return DIR + '/' + contentId; }

    return {
      available: function () { return usable; },
      loadIndex: loadIndex,
      saveIndex: saveIndex,
      httpRange: httpRange,
      /*
       * A POSITIONED write, not an append.
       *
       * 'a' appends at EOF, so the moment the index and the file disagreed by so much as one chunk
       * — a power cut between the write and the index save, which is precisely the event this whole
       * feature exists for — every later chunk landed in the wrong place and the panel promoted a
       * silently corrupt video. Seeking to the offset makes a repeated write IDEMPOTENT: replaying
       * a chunk overwrites the same bytes with the same bytes, so the crash window stops mattering
       * instead of being papered over.
       */
      appendPart: function (contentId, body, offset) {
        if (!usable || !body || !body.length) return 0;
        var fh = null;
        try {
          // 'w' truncates, which is what a fresh start means; 'rw' keeps what is there to write
          // into. makeParents:true creates wgt-private/st-media on first use.
          fh = fsm.openFile(pathFor(contentId), offset > 0 ? 'rw' : 'w', true);
          if (!fh) return 0;
          if (offset > 0) fh.seek(offset, 'BEGIN');
          fh.writeData(new Uint8Array(body));
          if (typeof fh.flush === 'function') fh.flush();
          return body.length;
        } catch (e) {
          return 0;                       // no space, no permission, no file — all "did not write"
        } finally {
          if (fh) { try { fh.close(); } catch (e2) { /* already gone */ } }
        }
      },
      /*
       * Nothing to promote — the bytes have been written to their final name all along. This just
       * answers with the URI, and only once the file is really there.
       */
      promotePart: function (contentId) {
        if (!usable) return null;
        var p = pathFor(contentId);
        try {
          if (!fsm.pathExists(p)) return null;
          return { path: p, uri: fsm.toURI(p) };
        } catch (e) { return null; }
      },
      remove: function (contentId) {
        if (!usable) return;
        var p = pathFor(contentId);
        try {
          if (!fsm.pathExists(p)) return;
          // Still callback-based even in the 5.0 API, and best-effort by design: a delete that
          // fails costs disk, while blocking on it would cost playback.
          fsm.deleteFile(p, function () {}, function () {});
        } catch (e) { /* not present, or refused */ }
      }
    };
  }

  /*
   * Tizen 4.0 asynchronous backend (tizen.filesystem.resolve + File.openStream).
   *
   * Tizen 4.0 panels (e.g. QM32R-AN / Chromium 56) lack the 5.0 synchronous openFile/pathExists/toURI
   * methods. Without this backend, MediaCache.create() returned null and every video was streamed
   * over HTTPS in a loop. Every callback here resolves a Promise, and commit() awaits it.
   */
  function tizen4Backend() {
    var fsm = null;
    try { fsm = (typeof tizen !== 'undefined' && tizen.filesystem) ? tizen.filesystem : null; }
    catch (e) { fsm = null; }

    var usable = !!(fsm && typeof fsm.resolve === 'function');

    function resolveMediaDir(createIfMissing) {
      return new Promise(function (resolve, reject) {
        if (!usable) { reject(new Error('unavailable')); return; }
        try {
          fsm.resolve(DIR, function (dir) { resolve(dir); }, function () {
            if (!createIfMissing) { reject(new Error('missing')); return; }
            try {
              fsm.resolve(ROOT_DIR, function (rootDir) {
                try {
                  resolve(rootDir.resolve(SUB_DIR));
                } catch (e1) {
                  try { resolve(rootDir.createDirectory(SUB_DIR)); }
                  catch (e2) { reject(e2); }
                }
              }, function (err) { reject(err); }, 'rw');
            } catch (e3) { reject(e3); }
          }, 'rw');
        } catch (e) { reject(e); }
      });
    }

    return {
      available: function () { return usable; },
      // Files saved before httpRange read raw bytes are damaged on 4.0: forget them once, so they are fetched again.
      loadIndex: function () {
        try { if (!localStorage.getItem('st_media_raw')) { localStorage.setItem('st_media_raw', '1'); saveIndex({}); } } catch (e) { /* no store: nothing kept either */ }
        return loadIndex();
      },
      saveIndex: saveIndex,
      httpRange: httpRange,
      appendPart: function (contentId, body, offset) {
        if (!usable || !body || !body.length) return Promise.resolve(0);
        return resolveMediaDir(true).then(function (dir) {
          return new Promise(function (resolve) {
            var file = null;
            try {
              try {
                file = dir.resolve(contentId);
              } catch (e) {
                if (offset > 0) { resolve(-1); return; }
                file = dir.createFile(contentId);
              }
              if (offset > 0 && Number(file.fileSize) < offset) {
                // Partial is shorter than expected; signal -1 so commit() drops the entry and restarts from 0.
                resolve(-1);
                return;
              }
              var mode = offset > 0 ? 'rw' : 'w';
              file.openStream(mode, function (stream) {
                try {
                  if (offset > 0) stream.position = offset;
                  stream.writeBytes(body);
                  try { stream.close(); } catch (eClose) {}
                  resolve(body.length);
                } catch (eWrite) {
                  try { stream.close(); } catch (eClose2) {}
                  resolve(0);
                }
              }, function () { resolve(0); });
            } catch (eOp) {
              resolve(0);
            }
          });
        }, function () { return 0; });
      },
      promotePart: function (contentId) {
        if (!usable) return Promise.resolve(null);
        return resolveMediaDir(false).then(function (dir) {
          try {
            var file = dir.resolve(contentId);
            var uri = typeof file.toURI === 'function' ? file.toURI() : null;
            if (!uri) return null;
            return { path: file.fullPath || (DIR + '/' + contentId), uri: uri };
          } catch (e) { return null; }
        }, function () { return null; });
      },
      remove: function (contentId) {
        if (!usable) return Promise.resolve();
        return resolveMediaDir(false).then(function (dir) {
          return new Promise(function (resolve) {
            try {
              dir.deleteFile(DIR + '/' + contentId, function () { resolve(); }, function () { resolve(); });
            } catch (e) { resolve(); }
          });
        }, function () {});
      }
    };
  }

  MediaCache.tizenBackend = tizenBackend;
  MediaCache.tizen4Backend = tizen4Backend;

  /*
   * The live instance, or null when the platform cannot give us persistent storage. Null is a
   * supported state everywhere it is used: the player falls back to streaming from the server,
   * which is what it did before this existed.
   */
  MediaCache.create = function () {
    try {
      var backend = tizenBackend();
      if (backend.available()) return new MediaCache(backend);
      var b4 = tizen4Backend();
      if (b4.available()) return new MediaCache(b4);
      return null;
    } catch (e) {
      return null;
    }
  };

  root.MediaCache = MediaCache;
  if (typeof module === 'object' && module.exports) module.exports = MediaCache;
})(typeof window !== 'undefined' ? window : this);
