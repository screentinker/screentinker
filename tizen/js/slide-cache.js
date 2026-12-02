/*
 * Slides offline on Tizen (#939): a slide's page, its fonts and its media, held on the panel.
 *
 * A slide is three things: its render page (/api/widgets/:id/render?rev=…), the fonts that page
 * names (url(/fonts/…), uploaded ones under /fonts/u/…) and its photos and clips, which the server
 * lists on the assignment as `widget_media` (server/lib/slide-media.js) and the page references as
 * /uploads/content/<filepath>. Android (SlidePageCache, SlideMediaResponder) and the native player
 * (player/slide_cache.py, the st-slide scheme) hold all three; this is the same design within what a
 * Tizen web app can do:
 *
 *   - MEDIA rides the existing MediaCache (media-cache.js): withMedia() adds a slide's widget_media
 *     to the items the sweep downloads, so it is fetched, resumed, revision-keyed and pruned exactly
 *     like playlist media. Nothing here downloads media.
 *   - PAGE and FONTS live in wgt-private/st-slides, one page per (widget, rev, transparency) and one
 *     file per font path, fetched by the playlist sweep with the URL the player loads. A font is
 *     stored as the data: URI it becomes, so mounting a page is string work, not byte work.
 *   - SERVING: a page held with all its fonts is mounted as an iframe srcdoc, sandboxed to
 *     allow-scripts exactly like a held HTML bundle (renderBundle). Online too: the slide then costs
 *     no request at all. compose() makes it self-sufficient:
 *       * <base href=server>: everything not held still loads from the server, as before;
 *       * fonts inlined as their data: URIs (a data: face loads in any origin);
 *       * held media is NOT given a file:// URL. Chrome refuses local files to a sandboxed frame
 *         ("Not allowed to load local resource", measured), and dropping the sandbox would give the
 *         slide's scripts this app's privileges. The page already knows the other way in, the web
 *         player's (#795/#948): its MEDIA_SCRIPT asks its parent for any [data-st-cid] it could not
 *         load (`st-slide-media`) and makes its own blob: URL from the bytes it is sent. So a held
 *         element's network URL is replaced by about:blank, the frame asks, answerMedia() reads the
 *         file from disk and posts it back. Nothing is downloaded online, nothing is missing
 *         offline. If no answer ever comes (an older panel that cannot read a Blob), RESTORE_SCRIPT
 *         puts the server URL back after a few seconds: never worse than before this existed.
 *       * #st-end (#976): a srcdoc has no address of its own to carry the fragment, so the page sets
 *         its own location.hash before EXIT_SCRIPT reads it. The fragment is never part of a key.
 *
 * ⚠️ AN EMPTY OR SUSPENDED PAYLOAD IS NEVER A PRUNE (#991, the MediaCache rule): the caller passes
 * only the items of a renderable payload, and prune() runs only when there is at least one. A
 * deleted screen wipes explicitly (app.js device:unpaired, reason 'deleted').
 *
 * Tizen 5.0+ only, like MediaCache (the synchronous FileSystemManager). On 4.0 create() returns null
 * and slides render from the server exactly as they always did.
 *
 * The backend is injected; every decision here is tested in Node (server/test/tizen-slide-cache.test.js).
 * ES5 only: Tizen 4.0's engine parses this file too, even where it cannot use it.
 */
(function (root) {
  'use strict';

  var INDEX_KEY = 'st_slide_index';
  var DIR = 'wgt-private/st-slides';
  var MAX_PAGE_CHARS = 4 * 1024 * 1024;
  var MAX_FONT_BYTES = 4 * 1024 * 1024;
  // A clip handed to a frame is read into memory first. Above this it stays a network URL: a panel
  // asked to hold half a gigabyte in a Blob is a panel that restarts.
  var MAX_BLOB_BYTES = 96 * 1024 * 1024;
  // Blobs kept between mounts, so a looping playlist does not re-read the same clip every pass.
  var BLOB_KEEP_BYTES = 160 * 1024 * 1024;
  var RESTORE_MS = 8000;

  var ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  var FONT_URL_RE = /url\(\s*(['"]?)(\/fonts\/[^'")\s]+)\1\s*\)/g;
  var FONT_MIME = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };

  function isArray(a) { return Object.prototype.toString.call(a) === '[object Array]'; }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  /* ------------------------------------------------------------------ pure rules */

  function safeId(id) { return !!id && ID_RE.test(String(id)); }

  /* A widget item (the player's own test: widget_id and no content_id). */
  function isWidget(it) { return !!(it && it.widget_id && !it.content_id); }

  /*
   * May this item's page be held? A slide always (widget_type, or the slide-only widget_media list);
   * anything else only when the server marks it widget_offline (server/lib/widget-offline.js: a
   * template that needs nothing but itself). A server that predates the flag: slides only.
   */
  function holdsPage(it) {
    if (!isWidget(it) || !safeId(it.widget_id)) return false;
    return it.widget_type === 'slide' || isArray(it.widget_media) || it.widget_offline === true;
  }

  function revOf(it) { var r = Number(it && it.widget_rev); return isFinite(r) ? r : 0; }

  /* The cache key: widget, rev and transparency (#986 renders a different page for each). */
  function keyOf(it) { return String(it.widget_id) + '_' + revOf(it) + '_' + (it.transparent_bg ? 1 : 0); }

  /* The URL the player loads for this widget (player.js renderWidget), minus any #st-end. */
  function renderUrl(base, deviceId, it) {
    return String(base || '').replace(/\/+$/, '') + '/api/widgets/' + it.widget_id + '/render'
      + (deviceId ? '?device=' + encodeURIComponent(deviceId) : '?d=')
      + '&rev=' + (it.widget_rev || 0) + (it.transparent_bg ? '&transparent=1' : '');
  }

  /* The fonts a page names: raw /fonts/ paths, in order, once each. */
  function fontPaths(html) {
    var out = [], m;
    var re = new RegExp(FONT_URL_RE.source, 'g');
    while ((m = re.exec(html || '')) !== null) {
      var p = m[2];
      if (p.indexOf('..') < 0 && out.indexOf(p) < 0) out.push(p);
    }
    return out;
  }

  /*
   * content_id -> { content_id, content_rev, mime_type } for the holdable media of every held page
   * among `items`. Remote media is fetched by the page itself; an entry without a filepath has no
   * file to cache.
   */
  function mediaIndex(items) {
    var out = {};
    (items || []).forEach(function (it) {
      if (!holdsPage(it) || !isArray(it.widget_media)) return;
      it.widget_media.forEach(function (m) {
        if (!m || !m.content_id || m.remote_url || !m.filepath) return;
        if (own(out, m.content_id)) return;
        out[m.content_id] = { content_id: m.content_id, content_rev: m.content_rev || 0, mime_type: m.mime_type || '' };
      });
    });
    return out;
  }

  /* `items` plus the media of their slides, as MediaCache items: what one sweep keeps and fetches. */
  function withMedia(items) {
    var list = (items || []).slice();
    var have = {};
    list.forEach(function (it) { if (it && it.content_id) have[it.content_id] = 1; });
    var idx = mediaIndex(items);
    Object.keys(idx).forEach(function (cid) {
      if (!have[cid]) list.push({ content_id: cid, content_rev: idx[cid].content_rev, mime_type: idx[cid].mime_type, __slide_media: true });
    });
    return list;
  }

  function escAttr(s) {
    return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function unescAttr(s) {
    return String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }

  /*
   * Put back a held element's server URL when its bytes never arrived. Same "loaded" test as the
   * page's own MEDIA_SCRIPT (server/lib/slide-render.js), so an element that got its blob is left
   * alone. ES5, like everything in a slide.
   */
  var RESTORE_SCRIPT = '<script>(function(){var R=__R__;setTimeout(function(){'
    + 'var els=document.querySelectorAll("[data-st-cid]");'
    + 'for(var i=0;i<els.length;i++){var el=els[i],u=R[el.getAttribute("data-st-cid")];if(!u)continue;'
    + 'try{if(el.tagName==="IMG"){if(el.complete&&el.naturalWidth>0)continue;el.src=u;}'
    + 'else if(el.tagName==="VIDEO"){if(el.readyState>=2)continue;el.src=u;var p=el.play&&el.play();if(p&&p.catch)p.catch(function(){});}'
    + 'else{if(/blob:/.test(el.style.backgroundImage||""))continue;el.style.backgroundImage="url(\\""+u+"\\")";}}catch(e){}}'
    + '},' + RESTORE_MS + ');})();</script>';

  /*
   * A held page made self-sufficient for a srcdoc frame. Pure.
   *   o.base   the server, for everything not held
   *   o.fonts  path -> data: URI (every font the page names; the caller checked)
   *   o.strip  content_id -> true: media the player will hand over (answerMedia)
   *   o.end    epoch ms the player moves on (#st-end), or null
   */
  function compose(html, o) {
    var base = String(o.base || '').replace(/\/+$/, '');
    var fonts = o.fonts || {};
    var strip = o.strip || {};
    var restore = {}, anyRestore = false;

    var out = String(html).replace(new RegExp(FONT_URL_RE.source, 'g'), function (m, q, p) {
      return own(fonts, p) ? 'url(' + q + fonts[p] + q + ')' : m;
    });

    // Only the reference on an element that carries data-st-cid is swapped: that is the element the
    // page's MEDIA_SCRIPT will ask about. Anything else (a poster) keeps its server URL.
    out = out.replace(/<(img|video|div)\b[^>]*>/gi, function (tag) {
      var m = /\sdata-st-cid="([^"]*)"/.exec(tag);
      if (!m) return tag;
      var cid = unescAttr(m[1]);
      if (!own(strip, cid)) return tag;
      var was = null;
      var t = tag.replace(/(\ssrc=")([^"]*)(")/, function (all, a, v, b) { was = v; return a + 'about:blank' + b; });
      if (was === null) {
        t = tag.replace(/(background-image:url\()([^)]*)(\))/, function (all, a, v, b) { was = v; return a + 'about:blank' + b; });
      }
      if (was === null) return tag;
      var url = unescAttr(was).replace(/^["']|["']$/g, '');
      if (url.charAt(0) === '/' && url.charAt(1) !== '/') url = base + url;
      restore[cid] = url;
      anyRestore = true;
      return t;
    });

    var head = '<base href="' + escAttr(base + '/') + '">';
    if (o.end) head += '<script>try{location.hash="st-end=' + Number(o.end) + '"}catch(e){}</script>';
    var h = /<head\b[^>]*>/i.exec(out);
    out = h ? out.slice(0, h.index + h[0].length) + head + out.slice(h.index + h[0].length) : head + out;

    if (anyRestore) {
      var script = RESTORE_SCRIPT.replace('__R__', JSON.stringify(restore).replace(/</g, '\\u003c'));
      var at = out.search(/<\/body>/i);
      out = at >= 0 ? out.slice(0, at) + script + out.slice(at) : out + script;
    }
    return out;
  }

  /* Binary string (x-user-defined) -> base64. */
  function binaryToBase64(text) {
    var parts = [];
    for (var i = 0; i < text.length; i += 0x2000) {
      var chunk = [];
      var end = Math.min(text.length, i + 0x2000);
      for (var j = i; j < end; j++) chunk.push(text.charCodeAt(j) & 0xff);
      parts.push(String.fromCharCode.apply(null, chunk));
    }
    return typeof btoa === 'function' ? btoa(parts.join('')) : null;
  }

  function fontMime(path, type) {
    if (type && /^font\//i.test(type)) return type.split(';')[0].trim();
    var ext = (/\.([A-Za-z0-9]+)(?:$|[?#])/.exec(path) || [])[1];
    return (ext && FONT_MIME[ext.toLowerCase()]) || 'application/octet-stream';
  }

  /* ------------------------------------------------------------------ the store */

  function SlideCache(backend, mediaCache) {
    this.backend = backend;
    this.media = mediaCache || function () { return null; };   // -> MediaCache | null
    var idx = null;
    try { idx = backend.loadIndex(); } catch (e) { idx = null; }
    this.index = (idx && idx.pages && idx.fonts) ? idx : { pages: {}, fonts: {}, seq: 0 };
    this.busy = false;
    this.mediaById = {};
    this.fontMem = {};          // path -> data: URI, the last few read
    this.fontMemOrder = [];
    this.blobs = {};            // content_id|rev -> { blob, size }
    this.blobOrder = [];
  }

  SlideCache.prototype.save = function () {
    try { this.backend.saveIndex(this.index); } catch (e) { /* a full store must not break playback */ }
  };

  /* The media the current payload's slides show: what answerMedia may hand out. Synchronous. */
  SlideCache.prototype.setItems = function (items) {
    this.mediaById = mediaIndex(items);
  };

  /* Page and every font it names are on disk. Media is not required (it falls back to the server). */
  SlideCache.prototype.isReady = function (it) {
    if (!holdsPage(it)) return false;
    var p = this.index.pages[keyOf(it)];
    if (!p || !p.file) return false;
    for (var i = 0; i < (p.fonts || []).length; i++) {
      var f = this.index.fonts[p.fonts[i]];
      if (!f || !f.file) return false;
    }
    return true;
  };

  SlideCache.prototype.fontData = function (path) {
    if (own(this.fontMem, path)) return this.fontMem[path];
    var f = this.index.fonts[path];
    if (!f || !f.file) return null;
    var s = null;
    try { s = this.backend.readText(f.file); } catch (e) { s = null; }
    if (!s || s.indexOf('data:') !== 0) return null;
    this.fontMem[path] = s;
    this.fontMemOrder.push(path);
    while (this.fontMemOrder.length > 12) delete this.fontMem[this.fontMemOrder.shift()];
    return s;
  };

  /* A held media entry this player can hand over as a Blob, or null. */
  SlideCache.prototype.heldMedia = function (m) {
    if (!this.backend.canReadBlob()) return null;
    var mc = this.media();
    if (!m || !mc || typeof mc.localInfo !== 'function') return null;
    var info = mc.localInfo(m.content_id, m.content_rev);
    if (!info || !(info.size > 0) || info.size > MAX_BLOB_BYTES) return null;
    return { info: info, mime: m.mime_type, rev: m.content_rev };
  };

  /*
   * { html, sandbox } for a held page, or null: then the player loads the server URL as before.
   * `end` is the #st-end moment or null. Never throws.
   */
  SlideCache.prototype.mountSpec = function (it, base, end) {
    try {
      if (!this.isReady(it)) return null;
      var key = keyOf(it);
      var p = this.index.pages[key];
      var html = this.backend.readText(p.file);
      if (!html) { this.dropPage(key); return null; }
      var fonts = {};
      for (var i = 0; i < (p.fonts || []).length; i++) {
        var d = this.fontData(p.fonts[i]);
        if (!d) { this.dropFont(p.fonts[i]); return null; }
        fonts[p.fonts[i]] = d;
      }
      var strip = {};
      var self = this;
      // What is mounted can always be answered for, whichever payload it came from.
      var own2 = mediaIndex([it]);
      Object.keys(own2).forEach(function (cid) {
        if (!own(self.mediaById, cid)) self.mediaById[cid] = own2[cid];
        if (self.heldMedia(own2[cid])) strip[cid] = true;
      });
      return { html: compose(html, { base: base, fonts: fonts, strip: strip, end: end || null }), sandbox: 'allow-scripts' };
    } catch (e) {
      return null;
    }
  };

  /*
   * The page's MEDIA_SCRIPT asked for ids (st-slide-media). Answers with what is held, as Blobs.
   * Returns { cid: Blob }, possibly empty. Never throws.
   */
  SlideCache.prototype.answerMedia = function (ids) {
    var files = {}, any = false;
    for (var i = 0; i < ids.length && i < 48; i++) {
      var cid = ids[i];
      if (typeof cid !== 'string') continue;
      var h = own(this.mediaById, cid) ? this.heldMedia(this.mediaById[cid]) : null;
      if (!h) continue;
      var k = cid + '|' + h.rev;
      var b = this.blobs[k];
      if (!b) {
        var blob = null;
        try { blob = this.backend.readBlob(h.info.path, h.mime); } catch (e) { blob = null; }
        if (!blob) continue;
        b = this.blobs[k] = { blob: blob, size: h.info.size };
        this.blobOrder.push(k);
        this.trimBlobs(k);
      }
      files[cid] = b.blob;
      any = true;
    }
    return any ? files : null;
  };

  SlideCache.prototype.trimBlobs = function (keep) {
    var total = 0, self = this;
    this.blobOrder.forEach(function (k) { if (self.blobs[k]) total += self.blobs[k].size; });
    while (total > BLOB_KEEP_BYTES && this.blobOrder.length > 1) {
      var k = this.blobOrder[0] === keep ? this.blobOrder.splice(1, 1)[0] : this.blobOrder.shift();
      if (this.blobs[k]) { total -= this.blobs[k].size; delete this.blobs[k]; }
    }
  };

  SlideCache.prototype.dropPage = function (key) {
    var p = this.index.pages[key];
    if (p && p.file) { try { this.backend.remove(p.file); } catch (e) { /* best effort */ } }
    delete this.index.pages[key];
    this.save();
  };

  SlideCache.prototype.dropFont = function (path) {
    var f = this.index.fonts[path];
    if (f && f.file) { try { this.backend.remove(f.file); } catch (e) { /* best effort */ } }
    delete this.index.fonts[path];
    delete this.fontMem[path];
    this.save();
  };

  /*
   * Keep the pages of `items` (and the fonts they name); delete every other page and font. The
   * caller runs this only from a payload with assignments; wipe() is the explicit delete.
   */
  SlideCache.prototype.prune = function (items) {
    var keep = {}, keepFonts = {}, self = this;
    (items || []).forEach(function (it) { if (holdsPage(it)) keep[keyOf(it)] = 1; });
    Object.keys(this.index.pages).forEach(function (key) {
      if (!keep[key]) { self.dropPage(key); return; }
      (self.index.pages[key].fonts || []).forEach(function (p) { keepFonts[p] = 1; });
    });
    Object.keys(this.index.fonts).forEach(function (p) { if (!keepFonts[p]) self.dropFont(p); });
    var blobKeep = mediaIndex(items);
    Object.keys(this.blobs).forEach(function (k) { if (!own(blobKeep, k.split('|')[0])) delete self.blobs[k]; });
    this.blobOrder = this.blobOrder.filter(function (k) { return !!self.blobs[k]; });
    // Files no index entry names: a write that landed before a crash could record it.
    try {
      if (typeof this.backend.list === 'function') {
        this.backend.list(function (names) {
          var named = {};
          Object.keys(self.index.pages).forEach(function (k) { named[self.index.pages[k].file] = 1; });
          Object.keys(self.index.fonts).forEach(function (p) { named[self.index.fonts[p].file] = 1; });
          (names || []).forEach(function (n) { if (!named[n]) { try { self.backend.remove(n); } catch (e) { /* best effort */ } } });
        });
      }
    } catch (e) { /* reclaim is best-effort */ }
  };

  SlideCache.prototype.wipe = function () {
    this.blobs = {}; this.blobOrder = [];
    this.prune([]);
  };

  SlideCache.prototype.newName = function (prefix, ext) {
    this.index.seq = (Number(this.index.seq) || 0) + 1;
    return prefix + this.index.seq + ext;
  };

  /* Fetch and store one page. Resolves true when it is on disk afterwards. */
  SlideCache.prototype.fetchPage = function (it, base, deviceId) {
    var self = this, key = keyOf(it);
    if (this.index.pages[key]) return Promise.resolve(true);
    var pending;
    try { pending = this.backend.httpGet(renderUrl(base, deviceId, it), false); } catch (e) { return Promise.resolve(false); }
    return Promise.resolve(pending).then(function (res) {
      if (!res || res.status !== 200 || !res.text || res.text.length > MAX_PAGE_CHARS) return false;
      // An error page, a captive portal or a proxy's login form is not a slide. The type header is
      // CORS-safelisted, so it is always readable; when absent, the document has to look like one.
      if (res.type ? !/^text\/html/i.test(res.type) : !/<html[\s>]/i.test(res.text)) return false;
      var file = self.newName('p', '.html');
      var ok = false;
      try { ok = self.backend.writeText(file, res.text); } catch (e) { ok = false; }
      if (!ok) { try { self.backend.remove(file); } catch (e2) { /* best effort */ } return false; }
      // The file first, then the entry: an index never names bytes that are not there.
      self.index.pages[key] = { file: file, fonts: fontPaths(res.text) };
      self.save();
      return true;
    }, function () { return false; });
  };

  /* Fetch and store one font (immutable, Cache-Control: immutable on the server). */
  SlideCache.prototype.fetchFont = function (path, base) {
    var self = this;
    if (this.index.fonts[path] && this.index.fonts[path].file) return Promise.resolve(true);
    var pending;
    try { pending = this.backend.httpGet(String(base || '').replace(/\/+$/, '') + path, true); } catch (e) { return Promise.resolve(false); }
    return Promise.resolve(pending).then(function (res) {
      if (!res || res.status !== 200 || !res.text || res.text.length > MAX_FONT_BYTES) return false;
      var b64 = binaryToBase64(res.text);
      if (!b64) return false;
      var file = self.newName('f', '.txt');
      var ok = false;
      try { ok = self.backend.writeText(file, 'data:' + fontMime(path, res.type) + ';base64,' + b64); } catch (e) { ok = false; }
      if (!ok) { try { self.backend.remove(file); } catch (e2) { /* best effort */ } return false; }
      self.index.fonts[path] = { file: file };
      self.save();
      return true;
    }, function () { return false; });
  };

  /*
   * One pass: prune, then every held page not yet complete (page, then its fonts). Serialised, like
   * MediaCache.sync, and never throws. `items` are a renderable payload's (and any schedule plan's).
   */
  SlideCache.prototype.sync = function (items, base, deviceId) {
    if (this.busy || !base) return Promise.resolve();
    this.busy = true;
    var self = this;
    var list = (items || []).filter(holdsPage);
    if ((items || []).length) { try { this.prune(items); } catch (e) { /* never blocks fetching */ } }
    var seen = {};
    list = list.filter(function (it) { var k = keyOf(it); if (seen[k]) return false; seen[k] = 1; return true; });

    function fonts(it) {
      var p = self.index.pages[keyOf(it)];
      var paths = (p && p.fonts) || [];
      function step(i) {
        if (i >= paths.length) return Promise.resolve();
        return self.fetchFont(paths[i], base).then(function () { return step(i + 1); });
      }
      return step(0);
    }
    function item(i) {
      if (i >= list.length) return Promise.resolve();
      var it = list[i];
      return self.fetchPage(it, base, deviceId)
        .then(function (ok) { return ok ? fonts(it) : null; })
        .catch(function () { /* this page stalled; the rest continue */ })
        .then(function () { return item(i + 1); });
    }
    return item(0).catch(function () {}).then(function () { self.busy = false; });
  };

  /* ------------------------------------------------------------------ the Tizen adapter
   * No decisions here, only platform calls: the same 5.0 synchronous FileSystemManager MediaCache
   * and BundleStore use (see media-cache.js for why not the callback API).
   */
  function tizenBackend() {
    var fsm = null;
    try { fsm = (typeof tizen !== 'undefined' && tizen.filesystem) ? tizen.filesystem : null; }
    catch (e) { fsm = null; }
    var usable = !!(fsm && typeof fsm.openFile === 'function' && typeof fsm.pathExists === 'function');

    function pathFor(name) { return DIR + '/' + name; }

    return {
      available: function () { return usable; },
      loadIndex: function () {
        try { return JSON.parse(localStorage.getItem(INDEX_KEY) || 'null'); } catch (e) { return null; }
      },
      saveIndex: function (idx) {
        try { localStorage.setItem(INDEX_KEY, JSON.stringify(idx)); } catch (e) { /* full */ }
      },
      readText: function (name) {
        if (!usable) return null;
        var fh = null;
        try {
          var p = pathFor(name);
          if (!fsm.pathExists(p)) return null;
          fh = fsm.openFile(p, 'r', false);
          if (!fh || typeof fh.readString !== 'function') return null;
          return fh.readString() || null;
        } catch (e) {
          return null;
        } finally {
          if (fh) { try { fh.close(); } catch (e2) { /* already gone */ } }
        }
      },
      writeText: function (name, text) {
        if (!usable) return false;
        var fh = null;
        try {
          fh = fsm.openFile(pathFor(name), 'w', true);          // makeParents: creates st-slides
          if (!fh || typeof fh.writeString !== 'function') return false;
          fh.writeString(text);
          if (typeof fh.flush === 'function') fh.flush();
          return true;
        } catch (e) {
          return false;
        } finally {
          if (fh) { try { fh.close(); } catch (e2) { /* already gone */ } }
        }
      },
      remove: function (name) {
        if (!usable) return;
        try {
          var p = pathFor(name);
          if (fsm.pathExists(p)) fsm.deleteFile(p, function () {}, function () {});
        } catch (e) { /* not present, or refused */ }
      },
      // 5.0 listDirectory: asynchronous, hands back plain names.
      list: function (cb) {
        if (!usable || typeof fsm.listDirectory !== 'function') return;
        try {
          if (!fsm.pathExists(DIR)) return;
          fsm.listDirectory(DIR, function (names) { cb(names || []); }, function () { /* not there */ });
        } catch (e) { /* best effort */ }
      },
      canReadBlob: function () {
        return usable && typeof Blob === 'function';
      },
      // A held clip or photo for a sandboxed frame. `path` is MediaCache's (wgt-private/st-media/…).
      readBlob: function (path, mime) {
        if (!usable) return null;
        var fh = null;
        try {
          if (!fsm.pathExists(path)) return null;
          fh = fsm.openFile(path, 'r', false);
          if (!fh) return null;
          var raw = typeof fh.readBlob === 'function' ? fh.readBlob() : new Blob([fh.readData()]);
          return mime ? new Blob([raw], { type: mime }) : raw;
        } catch (e) {
          return null;
        } finally {
          if (fh) { try { fh.close(); } catch (e2) { /* already gone */ } }
        }
      },
      httpGet: function (url, binary) {
        return new Promise(function (resolve) {
          var xhr = new XMLHttpRequest();
          xhr.open('GET', url, true);
          if (binary) xhr.overrideMimeType('text/plain; charset=x-user-defined');
          xhr.timeout = 60000;
          xhr.onerror = function () { resolve(null); };
          xhr.ontimeout = function () { resolve(null); };
          xhr.onload = function () {
            resolve({ status: xhr.status, text: xhr.responseText || '', type: xhr.getResponseHeader('Content-Type') || '' });
          };
          try { xhr.send(null); } catch (e) { resolve(null); }
        });
      }
    };
  }

  /* The live instance, or null where the platform cannot store (Tizen 4.0): slides then stream. */
  SlideCache.create = function (mediaCache) {
    try {
      var backend = tizenBackend();
      if (!backend.available()) return null;
      return new SlideCache(backend, mediaCache);
    } catch (e) {
      return null;
    }
  };

  /*
   * Answer a frame's st-slide-media ask. Only a frame on this page: the reply carries file bytes.
   * `win` is the player window; `cache()` the live SlideCache or null.
   */
  SlideCache.listen = function (win, cache) {
    win.addEventListener('message', function (ev) {
      var d = ev && ev.data;
      if (!d || d.type !== 'st-slide-media' || !isArray(d.ids) || !ev.source) return;
      var sc = cache();
      if (!sc) return;
      var frames = win.document.querySelectorAll('iframe'), ours = false;
      for (var i = 0; i < frames.length; i++) if (frames[i].contentWindow === ev.source) { ours = true; break; }
      if (!ours) return;
      var files = sc.answerMedia(d.ids);
      if (files) { try { ev.source.postMessage({ type: 'st-slide-media-reply', files: files }, '*'); } catch (e) { /* frame gone */ } }
    });
  };

  SlideCache.INDEX_KEY = INDEX_KEY;
  SlideCache.DIR = DIR;
  SlideCache.MAX_BLOB_BYTES = MAX_BLOB_BYTES;
  SlideCache.holdsPage = holdsPage;
  SlideCache.keyOf = keyOf;
  SlideCache.renderUrl = renderUrl;
  SlideCache.fontPaths = fontPaths;
  SlideCache.mediaIndex = mediaIndex;
  SlideCache.withMedia = withMedia;
  SlideCache.compose = compose;
  SlideCache.binaryToBase64 = binaryToBase64;
  SlideCache.tizenBackend = tizenBackend;

  root.SlideCache = SlideCache;
  if (typeof module === 'object' && module.exports) module.exports = SlideCache;
})(typeof window !== 'undefined' ? window : this);
