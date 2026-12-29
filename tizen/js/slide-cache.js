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
 *         file from disk (without blocking where the platform can) and posts it back. Online only
 *         files up to ONLINE_BLOB_BYTES are handed over this way (a larger clip streams as before);
 *         offline anything up to MAX_BLOB_BYTES, when the frame asks for what failed to load. If no answer ever comes (an older panel that cannot read a Blob), RESTORE_SCRIPT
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
  // Online, only a small file is handed over (it then costs no request at all); a larger clip
  // streams from the server as it always did. Offline, anything up to the cap.
  var MAX_BLOB_BYTES = 32 * 1024 * 1024;
  var ONLINE_BLOB_BYTES = 4 * 1024 * 1024;
  // Blobs kept between mounts, so a looping playlist does not re-read the same clip every pass.
  var BLOB_KEEP_BYTES = 48 * 1024 * 1024;
  // A font held longer than this is fetched again when a new page names it (online only; the held
  // copy stays if that fails). /fonts are served immutable, but a deploy can change a bundled
  // face's bytes under the same name and there is no font version to key on.
  var FONT_REFRESH_MS = 24 * 60 * 60 * 1000;
  // What every page this player may hold contains: a slide (and a slide-kind template) renders its
  // stage, a code template its values block (server/lib/slide-render.js, templates/render.js). A
  // captive portal, a proxy login or an error page has neither.
  var PAGE_MARKERS = ['<div class="stage"', '<script id="st-values" type="application/json">'];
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

  /*
   * Signing: an HTML bundle's page is code like a widget's, so it is asked for, checked and held in the same way. Here it goes
   * as a widget entry whose id is the content's (that is also how the server signs it). Anything else is returned as it is.
   */
  var BUNDLE_MIME = 'application/vnd.screentinker.bundle+zip';
  function asPage(it) {
    if (!it || it.widget_id || !it.content_id || it.mime_type !== BUNDLE_MIME) return it;
    return { widget_id: it.content_id, widget_rev: it.content_rev || 0, transparent_bg: it.transparent_bg, st_bundle: true };
  }

  /* The URL the player loads for this widget (player.js renderWidget), minus any #st-end. */
  function renderUrl(base, deviceId, it) {
    return String(base || '').replace(/\/+$/, '') + (it.st_bundle ? '/api/content/' + it.widget_id + '/bundle' : '/api/widgets/' + it.widget_id + '/render')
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
        /*
         * A video's first-frame still (server lib/video-poster.js): its own MediaCache entry, keyed
         * "<id>__poster" and fetched from its own path (like video-plan.js's copies), so it is pruned
         * the moment the payload stops listing it. Kept at the server's size: scaling it here would
         * mean decoding it whole on the TV first. Answered to the page as "poster:<id>".
         */
        var p = m.poster;
        if (p && typeof p.filepath === 'string' && p.filepath && !/[\/\\]/.test(p.filepath) && Number(p.rev) > 0) {
          var key = posterKey(m.content_id);
          out[key] = { content_id: key, content_rev: Number(p.rev), mime_type: 'image/jpeg',
            __path: '/api/content/' + encodeURIComponent(m.content_id) + '/poster?rev=' + encodeURIComponent(p.rev) };
        }
      });
    });
    return out;
  }

  function posterKey(cid) { return cid + '__poster'; }

  /* `items` plus the media of their slides, as MediaCache items: what one sweep keeps and fetches. */
  function withMedia(items) {
    var list = (items || []).slice();
    var have = {};
    list.forEach(function (it) { if (it && it.content_id) have[it.content_id] = 1; });
    var idx = mediaIndex(items);
    Object.keys(idx).forEach(function (cid) {
      if (have[cid]) return;
      var entry = { content_id: cid, content_rev: idx[cid].content_rev, mime_type: idx[cid].mime_type, __slide_media: true };
      if (idx[cid].__path) entry.__path = idx[cid].__path;
      list.push(entry);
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
  function isLocked() { var t = root.__stTrust; return !!(t && t.locked && t.locked()); }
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

    // Locked: the page plays from this TV alone. Nothing it asks for leaves the TV, the server's own pictures and data least of all.
    var head = (isLocked() ? '<meta http-equiv="Content-Security-Policy" content="default-src data: blob: \'unsafe-inline\' \'unsafe-eval\'; connect-src \'none\'; form-action \'none\'">' : '') + '<base href="' + escAttr(base + '/') + '">';
    if (o.end) head += '<script>try{location.hash="st-end=' + Number(o.end) + '"}catch(e){}</script>';
    var h = /<head\b[^>]*>/i.exec(out);
    out = h ? out.slice(0, h.index + h[0].length) + head + out.slice(h.index + h[0].length) : head + out;

    if (anyRestore) {
      var json = JSON.stringify(restore).replace(/</g, '\\u003c');
      // A function, so a `$&` or `$'` in a URL is text and not a replacement pattern.
      var script = RESTORE_SCRIPT.replace('__R__', function () { return json; });
      var at = out.search(/<\/body>/i);
      out = at >= 0 ? out.slice(0, at) + script + out.slice(at) : out + script;
    }
    return out;
  }

  /*
   * A checked page is mounted from its text, so it has no address and no headers of its own: its policy goes
   * inside it, and the pages that read their screen's id from the address find it written in (queue, curbside, rooms, search).
   */
  function standalone(html, csp, base, query) {
    var server = String(base || '').replace(/\/+$/, '');
    var out = String(html).replace(/\blocation\.search\b/g, function () { return JSON.stringify(query).replace(/</g, '\\u003c'); });
    var rules = String(csp || '').split(';').map(function (r) { return r.trim(); }).filter(function (r) { return r && !/^(sandbox|frame-ancestors|report-uri)\b/i.test(r); });
    if (!rules.length) return out;
    var meta = '<meta http-equiv="Content-Security-Policy" content="' + escAttr(rules.join('; ').replace(/'self'/g, server)) + '">';
    var h = /<head\b[^>]*>/i.exec(out);
    return h ? out.slice(0, h.index + h[0].length) + meta + out.slice(h.index + h[0].length) : meta + out;
  }

  /*
   * A widget page that is not held yet: fetched with its proof, checked, then mounted. Refused with blocking on:
   * the frame stays empty and asks again. What was checked is remembered (Tizen 4.0 has no file store).
   */
  var checked = {}, checkedOrder = [], askedAt = {};

  /*
   * ⚠️ TIZEN 4.0 RUNS NOTHING INLINE IN A PAGE MOUNTED FROM TEXT: no <style>, no <script>, whether srcdoc, data: or blob:
   * (measured on the emulator; 7.0 runs srcdoc). A checked page was a bare 300x150 frame there. The same page from a file in
   * wgt-private does run, sandboxed. So: ask the engine once, and only where text does not run, write the page out.
   */
  var textRuns = null, textAsk = null, PAGE_DIR = 'st-pages', pageDir = null, written = {}, writtenOrder = [];
  function whenTextKnown(then) {
    if (textRuns !== null) return then(textRuns);
    if (textAsk) { textAsk.push(then); return; }
    textAsk = [then];
    var f = document.createElement('iframe'), timer = null, word = 'st-text-runs-' + Math.random();
    function done(v) {
      if (textRuns !== null) return;
      textRuns = v; clearTimeout(timer); window.removeEventListener('message', on);
      if (f.parentNode) f.parentNode.removeChild(f);
      var q = textAsk; textAsk = null; q.forEach(function (g) { g(v); });
    }
    function on(e) { if (e.source === f.contentWindow && e.data === word) done(true); }
    window.addEventListener('message', on);
    f.setAttribute('sandbox', 'allow-scripts');
    f.style.cssText = 'position:absolute;width:1px;height:1px;left:-9px;top:-9px;border:0';
    f.srcdoc = '<script>parent.postMessage("' + word + '","*")</script>';
    timer = setTimeout(function () { done(false); }, 3000);
    document.body.appendChild(f);
  }
  /* wgt-private/st-pages, emptied once per start: nothing written by an earlier run is ever shown. */
  function withPageDir(then) {
    if (pageDir) return then(pageDir);
    function no() { then(null); }
    try {
      tizen.filesystem.resolve('wgt-private', function (root) {
        function use(d) {
          d.listFiles(function (l) {
            var left = l.length; if (!left) { pageDir = d; return then(d); }
            function one() { if (!--left) { pageDir = d; then(d); } }
            l.forEach(function (x) { try { d.deleteFile(x.fullPath, one, one); } catch (e) { one(); } });
          }, no);
        }
        var d = null;
        try { d = root.resolve(PAGE_DIR); } catch (e) { try { d = root.createDirectory(PAGE_DIR); } catch (e2) { /* no store */ } }
        if (d) use(d); else no();
      }, no, 'rw');
    } catch (e) { no(); }
  }
  /* -> the file's address, or null. One file per page and revision, written again only when its text differs. */
  var dirQueue = Promise.resolve();
  function pageFile(name, html) {
    var p = dirQueue.then(function () {
      if (written[name] && written[name].html === html) return written[name].uri;
      return new Promise(function (ok) {
        withPageDir(function (d) {
          if (!d) return ok(null);
          var file = 'p' + Date.now() + '-' + Math.floor(Math.random() * 1e9) + '.html';
          try {
            var h = d.createFile(file);
            h.openStream('w', function (st) {
              try { st.write(html); st.close(); } catch (e) { return ok(null); }
              var was = written[name]; if (was) drop(d, was); else writtenOrder.push(name);
              written[name] = { html: html, uri: h.toURI(), path: h.fullPath };
              while (writtenOrder.length > 24) { var old = writtenOrder.shift(); drop(d, written[old]); delete written[old]; }
              ok(written[name].uri);
            }, function () { ok(null); }, 'UTF-8');
          } catch (e) { ok(null); }
        });
      });
    });
    dirQueue = p.then(null, function () { return null; });
    return dirQueue;
  }
  function drop(d, w) { try { d.deleteFile(w.path, function () {}, function () {}); } catch (e) { /* the next start empties it */ } }

  /* Put a page's text in a sandboxed frame, by the way this engine can. The newest call for a frame wins. */
  function mountText(f, name, html, base, end) {
    var turn = f.__stTurn = (f.__stTurn || 0) + 1;
    function text() { f.__stWait = false; f.srcdoc = compose(html, { base: base, end: end || null }); }
    if (textRuns === true) return text();
    f.__stWait = true;                              // nothing in it yet: player.js does not reveal it
    whenTextKnown(function (runs) {
      if (f.__stTurn !== turn) return;
      if (runs) return text();
      pageFile(name + (isLocked() ? '_L' : ''), compose(html, { base: base, end: null })).then(function (uri) {
        if (f.__stTurn !== turn) return;
        if (!uri) return text();
        f.__stWait = false;
        f.src = uri + (end ? '#st-end=' + Number(end) : '');
      });
    });
  }

  function checkedKey(it) { return String(it.widget_id) + '_' + (it.transparent_bg ? 1 : 0); }
  /* A TV with no file store: the checked pages before the newest, in memory, so that a lock has something to go back to. */
  var earlier = [], EARLIER_MAX = 24, EARLIER_CHARS = 8e6;
  function keepEarlier(p) {
    var sc = root.__stSlideCache, size = 0, i;
    if (!p || !p.ok || !p.key || (sc && sc.keyReady(p.key))) return;
    earlier = earlier.filter(function (e) { return e.key !== p.key; });
    earlier.push(p);
    for (i = earlier.length - 1; i >= 0; i--) { size += earlier[i].html.length; if (size > EARLIER_CHARS || earlier.length - i > EARLIER_MAX) { earlier = earlier.slice(i + 1); break; } }
  }
  /* The checked page in memory at exactly the revision this entry names, or null. */
  function exactly(it) {
    var had = checked[checkedKey(it)];
    if (had && had.ok && had.rev === revOf(it)) return had;
    return earlier.filter(function (e) { return e.key === keyOf(it); })[0] || null;
  }
  function keepChecked(it, p, deviceId) {     // on disk at once, not only at the next sweep: a restart must find it
    var sc = root.__stSlideCache;
    if (sc && p.ok && !sc.keyReady(keyOf(it))) { try { sc.keepPage(it, p.html, p, deviceId); } catch (e) { /* the sweep will */ } }
  }
  /* Resolves the checked page, remembered, or null. */
  function askChecked(it, base, deviceId, trust) {
    if (isLocked()) return Promise.resolve(null);
    var url = renderUrl(base, deviceId, it) + '&proof=1', key = checkedKey(it), rev = revOf(it);
    whenTextKnown(function () { /* asked early, so the first page does not wait for it */ });
    return tizenBackend().httpGet(url, false).then(function (res) {
      var p = res && res.status === 200 && res.text && sameUrl(url, res.url) ? trust.fromAnswer(res, it.widget_id, rev, it.transparent_bg, deviceId) : null;
      if (!p) return null;
      p.rev = rev; p.key = keyOf(it);
      if (!checked[key]) checkedOrder.push(key);
      else if (checked[key].rev !== rev) keepEarlier(checked[key]);
      checked[key] = p;
      keepChecked(it, p, deviceId);
      while (checkedOrder.length > 24) delete checked[checkedOrder.shift()];
      return p;
    });
  }
  /*
   * Is there something checked to show for this widget (this revision, or an earlier one)? Asked BEFORE anything leaves the
   * screen: a page that is not here yet, or was refused, must not put a black one up. No = it is asked for, at most every 15 s.
   */
  SlideCache.asPage = asPage;
  SlideCache.canShow = function (it, base, deviceId) {
    it = asPage(it);
    if (!isWidget(it)) return true;
    var trust = root.__stTrust, sc = root.__stSlideCache, had = checked[checkedKey(it)];
    if (isLocked()) return !!exactly(it) || !!(sc && sc.holds(it) && sc.best(it));
    if (!trust || !trust.enforce() || (had && had.ok) || (sc && sc.holds(it) && sc.best(it))) return true;
    var k = keyOf(it), now = Date.now();
    if (askedAt[k] && Math.abs(now - askedAt[k]) < 15000) return false;
    if (Object.keys(askedAt).length > 200) askedAt = {};
    askedAt[k] = now;
    askChecked(it, base, deviceId, trust).then(null, function () { /* asked again */ });
    return false;
  };
  /* For a lock: is this playlist entry's page here, checked, at exactly this revision, and does it work without the server? */
  SlideCache.holdsForLock = function (it) {
    if (!isWidget(it) || !safeId(it.widget_id) || !root.StTrust) return false;
    var sc = root.__stSlideCache, had = exactly(it), p = sc && sc.index.pages[keyOf(it)], html = null;
    if (p && p.ok && sc.keyReady(keyOf(it))) { try { html = sc.backend.readText(p.file); } catch (e) { html = null; } }
    if (!html && had) html = had.html;
    return !!html && root.StTrust.Guard.standsAlone(it, html);
  };
  SlideCache.mountChecked = function (f, it, src, base, deviceId, end, trust, old) {
    var rev = revOf(it), had = isLocked() ? exactly(it) : checked[checkedKey(it)], tries = 0;
    var query = '?device=' + encodeURIComponent(deviceId || '');
    f.setAttribute('sandbox', 'allow-scripts');
    function show(p) { mountText(f, checkedKey(it) + '_' + p.rev + '_' + (p.ok ? 1 : 0), standalone(p.html, p.csp, base, query), base, end); }
    if (had && had.rev === rev && (had.ok || !(trust.enforce() || isLocked()))) { show(had); keepChecked(it, had, deviceId); return; }
    if (isLocked()) { f.__stWait = true; return; }
    if (!old && had && had.ok && trust.enforce()) { show(had); old = had; }
    // An earlier checked one in the frame goes on while the new one is asked for. Otherwise the frame is empty: it is not
    // to be revealed yet (player.js), whatever its "load" says.
    if (!old) f.__stWait = true;
    (function go() {
      askChecked(it, base, deviceId, trust).then(function (p) {
        if (p) { show(p); return; }
        if (!trust.enforce() && !old) { f.__stTurn = (f.__stTurn || 0) + 1; f.__stWait = false; if (!it.st_bundle) f.removeAttribute('sandbox'); f.src = src; return; }     // as it always loaded
        if (tries++ < 240) setTimeout(function () { if (f.parentNode) go(); }, 15000);
      });
    })();
  };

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

  /* Did the answer come from the URL asked for? '' (an engine without responseURL) is not a no. */
  function sameUrl(asked, got) {
    if (!got) return true;
    var m = /^[a-z][a-z0-9+.-]*:\/\/[^\/?#]*(.*)$/i.exec(asked);
    var tail = m ? m[1] : asked;
    return got.length >= tail.length && got.slice(got.length - tail.length) === tail
      && /^[a-z][a-z0-9+.-]*:\/\/[^\/?#]*$/i.test(got.slice(0, got.length - tail.length));
  }

  function isPage(text) {
    for (var i = 0; i < PAGE_MARKERS.length; i++) if (text.indexOf(PAGE_MARKERS[i]) >= 0) return true;
    return false;
  }

  /* A font file, by its first bytes (x-user-defined text): WOFF2, WOFF, OpenType CFF or TrueType. */
  function isFontBytes(text) {
    if (!text || text.length < 4) return false;
    var sig = '';
    for (var i = 0; i < 4; i++) sig += String.fromCharCode(text.charCodeAt(i) & 0xff);
    return sig === 'wOF2' || sig === 'wOFF' || sig === 'OTTO' || sig === 'true' || sig === '\u0000\u0001\u0000\u0000';
  }

  function isFontType(type) {
    if (!type) return true;
    return /^(font\/|application\/(x-)?font-|application\/octet-stream|application\/vnd\.ms-opentype)/i.test(type);
  }

  /* ------------------------------------------------------------------ the store */

  function SlideCache(backend, mediaCache, online) {
    this.backend = backend;
    this.media = mediaCache || function () { return null; };   // -> MediaCache | null
    this.online = online || function () { return true; };      // -> is the server reachable now
    var idx = null;
    try { idx = backend.loadIndex(); } catch (e) { idx = null; }
    this.index = (idx && idx.pages && idx.fonts) ? idx : { pages: {}, fonts: {}, seq: 0 };
    this.busy = false;
    this.trust = null;          // js/trust.js Guard, set by app.js. Null = as before.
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

  /* With a server that signs, every widget page is held, so that it is checked before it is shown. */
  SlideCache.prototype.signs = function () { return !!(this.trust && this.trust.signs()); };
  SlideCache.prototype.must = function () { return !!(this.trust && (this.trust.enforce() || this.trust.locked())); };
  SlideCache.prototype.holds = function (it) { return holdsPage(it) || ((this.signs() || this.must()) && isWidget(it) && safeId(it.widget_id)); };

  /* The key to mount for `it`: its own page, else (blocking on) the newest earlier checked page of the same widget. */
  SlideCache.prototype.best = function (it) {
    var key = keyOf(it), self = this;
    if (this.keyReady(key)) return key;
    if (!this.must() || this.trust.locked()) return null;       // locked: that revision or nothing
    var head = String(it.widget_id) + '_', tail = '_' + (it.transparent_bg ? 1 : 0), top = null, topRev = -1;
    Object.keys(this.index.pages).forEach(function (k) {
      if (k.indexOf(head) !== 0 || k.slice(-tail.length) !== tail) return;
      var rev = Number(k.slice(head.length, -tail.length));
      if (rev > topRev && self.keyReady(k)) { top = k; topRev = rev; }
    });
    return top;
  };

  /* Page and every font it names are on disk. Media is not required (it falls back to the server). */
  SlideCache.prototype.isReady = function (it) { return this.holds(it) && this.keyReady(keyOf(it)); };
  SlideCache.prototype.keyReady = function (key) {
    var p = this.index.pages[key];
    if (!p || !p.file || (this.must() && !p.ok)) return false;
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
    if (!info || !(info.size > 0)) return null;
    var online = true;
    try { online = !!this.online(); } catch (e) { online = true; }
    if (info.size > (online ? ONLINE_BLOB_BYTES : MAX_BLOB_BYTES)) return null;
    return { info: info, mime: m.mime_type, rev: m.content_rev };
  };

  /*
   * { html, sandbox } for a held page, or null: then the player loads the server URL as before.
   * `end` is the #st-end moment or null. Never throws.
   */
  SlideCache.prototype.mountSpec = function (it, base, end) {
    try {
      var key = this.holds(it) ? this.best(it) : null;
      if (!key) return null;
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
      if (p.query) html = standalone(html, p.csp, base, p.query);
      return { html: compose(html, { base: base, fonts: fonts, strip: strip, end: end || null }), sandbox: 'allow-scripts', old: key !== keyOf(it) };
    } catch (e) {
      return null;
    }
  };

  /*
   * The page's MEDIA_SCRIPT asked for ids (st-slide-media). Resolves { cid: Blob } with what is held,
   * or null. One file at a time, read without blocking where the platform can (readBlob below).
   * Never rejects.
   */
  SlideCache.prototype.answerMedia = function (ids) {
    var self = this, files = {}, any = false;
    var list = (ids || []).slice(0, 48);
    function next(i) {
      if (i >= list.length) return Promise.resolve(any ? files : null);
      var cid = list[i];
      // "poster:<id>": the clip's first-frame still, held under its own key (mediaIndex).
      var key = (typeof cid === 'string' && cid.indexOf('poster:') === 0) ? posterKey(cid.slice(7)) : cid;
      var h = (typeof key === 'string' && own(self.mediaById, key)) ? self.heldMedia(self.mediaById[key]) : null;
      if (!h) return next(i + 1);
      var k = cid + '|' + h.rev;
      if (self.blobs[k]) { files[cid] = self.blobs[k].blob; any = true; return next(i + 1); }
      var pending;
      try { pending = self.backend.readBlob(h.info.path, h.mime); } catch (e) { pending = null; }
      return Promise.resolve(pending).then(function (blob) {
        if (blob) {
          self.blobs[k] = { blob: blob, size: h.info.size };
          self.blobOrder.push(k);
          self.trimBlobs(k);
          files[cid] = blob; any = true;
        }
      }, function () { /* this one is not handed over */ }).then(function () { return next(i + 1); });
    }
    return next(0);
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
    var keep = {}, keepWidgets = {}, keepFonts = {}, self = this;
    // What a lock can go back to stays too (js/app.js remember).
    if ((items || []).length && root.__stHistoryItems) { try { items = items.concat(root.__stHistoryItems().filter(isWidget)); } catch (e) { /* no history */ } }
    (items || []).map(asPage).forEach(function (it) { if (self.holds(it)) { keep[keyOf(it)] = 1; var b = self.best(it); if (b) keep[b] = 1; keepWidgets[String(it.widget_id)] = 1; } });
    Object.keys(this.index.pages).forEach(function (key) {
      if (!keep[key]) { self.dropPage(key); return; }
      (self.index.pages[key].fonts || []).forEach(function (p) { keepFonts[p] = 1; });
    });
    // A font also stays while a widget that used it is still played (`by`): an edit is a new rev
    // and a new page, and its faces are almost always the same ones. Without this every edit
    // re-downloaded every face, and an edit made while the new page cannot be fetched lost them.
    Object.keys(this.index.fonts).forEach(function (p) {
      var by = self.index.fonts[p].by || {};
      var used = keepFonts[p] || Object.keys(by).some(function (w) { return keepWidgets[w]; });
      if (!used) self.dropFont(p);
    });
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
    if (isLocked()) return Promise.resolve(false);
    var self = this, key = keyOf(it), held = this.index.pages[key], signs = this.signs() || this.must();
    if (held && (held.ok || !this.must())) return Promise.resolve(true);
    var pending, url = renderUrl(base, deviceId, it) + (signs ? '&proof=1' : '');
    try { pending = this.backend.httpGet(url, false); } catch (e) { return Promise.resolve(false); }
    return Promise.resolve(pending).then(function (res) {
      if (!res || res.status !== 200 || !res.text || res.text.length > MAX_PAGE_CHARS) return false;
      /*
       * ⚠️ A captive portal, a proxy's login form or an error page is not a slide, and a held page
       * is used online too, until the rev moves: storing one would put a hotel's WiFi login on the
       * screen for good. Three checks: no redirect, an HTML type (CORS-safelisted, so readable),
       * and a marker every page this player may hold contains (PAGE_MARKERS).
       */
      if (!sameUrl(url, res.url)) return false;
      var got = null, text = res.text;
      if (signs) {
        got = self.trust.fromAnswer(res, it.widget_id, revOf(it), it.transparent_bg, deviceId);
        if (!got) return false;
        text = got.html;
      } else if (res.type && !/^text\/html/i.test(res.type)) return false;
      if (!(got && got.ok) && !isPage(text)) return false;
      return self.keepPage(it, text, got, deviceId);
    }, function () { return false; });
  };

  /* Put one page on disk. `got` = what js/trust.js said of it, or null where nothing is signed. */
  SlideCache.prototype.keepPage = function (it, text, got, deviceId) {
    var key = keyOf(it);
    if (this.index.pages[key]) this.dropPage(key);
    var file = this.newName('p', '.html');
    var ok = false;
    try { ok = this.backend.writeText(file, text); } catch (e) { ok = false; }
    if (!ok) { try { this.backend.remove(file); } catch (e2) { /* best effort */ } return false; }
    // The file first, then the entry: an index never names bytes that are not there.
    var p = { file: file, fonts: fontPaths(text) };
    if (got) { p.ok = !!got.ok; p.csp = got.csp; p.query = '?device=' + encodeURIComponent(deviceId || ''); }
    this.index.pages[key] = p;
    this.save();
    return true;
  };

  /*
   * Fetch and store one font. A held one is kept unless `refresh` and it is older than
   * FONT_REFRESH_MS; a failed refresh keeps it. Only a real font file is stored: a portal's HTML
   * saved as data:font/woff2 would be trusted until the page goes.
   */
  SlideCache.prototype.fetchFont = function (path, base, refresh, widgetId) {
    var self = this, held = this.index.fonts[path];
    var now = this.backend.now ? this.backend.now() : Date.now();
    if (held && widgetId && !(held.by && held.by[widgetId])) { held.by = held.by || {}; held.by[widgetId] = 1; this.save(); }
    if (held && held.file && !(refresh && !(now - (held.at || 0) < FONT_REFRESH_MS))) return Promise.resolve(true);
    var pending, url = String(base || '').replace(/\/+$/, '') + path;
    try { pending = this.backend.httpGet(url, true); } catch (e) { return Promise.resolve(!!held); }
    return Promise.resolve(pending).then(function (res) {
      if (!res || res.status !== 200 || !res.text || res.text.length > MAX_FONT_BYTES) return !!held;
      if (!sameUrl(url, res.url) || !isFontType(res.type) || !isFontBytes(res.text)) return !!held;
      var b64 = binaryToBase64(res.text);
      if (!b64) return !!held;
      var file = self.newName('f', '.txt');
      var ok = false;
      try { ok = self.backend.writeText(file, 'data:' + fontMime(path, res.type) + ';base64,' + b64); } catch (e) { ok = false; }
      if (!ok) { try { self.backend.remove(file); } catch (e2) { /* best effort */ } return !!held; }
      if (held && held.file) { try { self.backend.remove(held.file); } catch (e3) { /* best effort */ } }
      var by = (held && held.by) || {};
      if (widgetId) by[widgetId] = 1;
      self.index.fonts[path] = { file: file, at: now, by: by };
      delete self.fontMem[path];
      self.save();
      return true;
    }, function () { return !!held; });
  };

  /*
   * One pass: prune, then every held page not yet complete (page, then its fonts). Serialised, like
   * MediaCache.sync, and never throws. `items`: the renderable payload's assignments plus the slides
   * a committed or pending offline schedule plan needs later (OfflinePlan cacheItems), so a slide in
   * a future interval is held and kept too. `prune`: the caller's word that the CURRENT payload has
   * assignments; an empty one (between playlists, or a snapshot that failed to parse) never prunes,
   * even when plan items make `items` non-empty.
   */
  SlideCache.prototype.sync = function (items, base, deviceId, prune) {
    if (this.busy || !base) return Promise.resolve();
    this.busy = true;
    var self = this;
    var list = (items || []).map(asPage).filter(function (it) { return self.holds(it); });
    if (prune && (items || []).length) { try { this.prune(items); } catch (e) { /* never blocks fetching */ } }
    var seen = {};
    list = list.filter(function (it) { var k = keyOf(it); if (seen[k]) return false; seen[k] = 1; return true; });

    function fonts(it, fresh) {
      var p = self.index.pages[keyOf(it)];
      var paths = (p && p.fonts) || [];
      function step(i) {
        if (i >= paths.length) return Promise.resolve();
        return self.fetchFont(paths[i], base, fresh, String(it.widget_id)).then(function () { return step(i + 1); });
      }
      return step(0);
    }
    function item(i) {
      if (i >= list.length) return Promise.resolve();
      var it = list[i];
      var fresh = !self.index.pages[keyOf(it)];
      return self.fetchPage(it, base, deviceId)
        .then(function (ok) { return ok ? fonts(it, fresh) : null; })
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
      now: function () { return Date.now(); },
      /*
       * A held clip or photo for a sandboxed frame, as a promise of a Blob (or null). `path` is
       * MediaCache's (wgt-private/st-media/...). readBlobNonBlocking (Tizen 5.0) reads off the
       * main thread; the synchronous readBlob is the fallback. Wrapping a Blob to set its type
       * references the bytes, it does not copy them.
       */
      readBlob: function (path, mime) {
        return new Promise(function (resolve) {
          if (!usable) { resolve(null); return; }
          var fh = null;
          function done(raw) {
            if (fh) { try { fh.close(); } catch (e2) { /* already gone */ } fh = null; }
            try { resolve(raw ? (mime ? new Blob([raw], { type: mime }) : raw) : null); } catch (e3) { resolve(null); }
          }
          try {
            if (!fsm.pathExists(path)) { resolve(null); return; }
            fh = fsm.openFile(path, 'r', false);
            if (!fh) { resolve(null); return; }
            if (typeof fh.readBlobNonBlocking === 'function') {
              fh.readBlobNonBlocking(function (b) { done(b); }, function () { done(null); });
            } else if (typeof fh.readBlob === 'function') {
              done(fh.readBlob());
            } else {
              done(null);
            }
          } catch (e) { done(null); }
        });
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
            resolve({ status: xhr.status, text: xhr.responseText || '', type: xhr.getResponseHeader('Content-Type') || '', url: xhr.responseURL || '' });
          };
          try { xhr.send(null); } catch (e) { resolve(null); }
        });
      }
    };
  }

  /* The live instance, or null where the platform cannot store (Tizen 4.0): slides then stream. */
  SlideCache.create = function (mediaCache, online) {
    try {
      var backend = tizenBackend();
      if (!backend.available()) return null;
      return new SlideCache(backend, mediaCache, online);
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
      var src = ev.source;
      Promise.resolve(sc.answerMedia(d.ids)).then(function (files) {
        if (files) { try { src.postMessage({ type: 'st-slide-media-reply', files: files }, '*'); } catch (e) { /* frame gone */ } }
      }, function () {});
    });
  };

  SlideCache.INDEX_KEY = INDEX_KEY;
  SlideCache.DIR = DIR;
  SlideCache.MAX_BLOB_BYTES = MAX_BLOB_BYTES;
  SlideCache.ONLINE_BLOB_BYTES = ONLINE_BLOB_BYTES;
  SlideCache.FONT_REFRESH_MS = FONT_REFRESH_MS;
  SlideCache.sameUrl = sameUrl;
  SlideCache.isFontBytes = isFontBytes;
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
