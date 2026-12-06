'use strict';

/*
 * THE FRAME BRIDGE: a widget frame's public reads, filled in by the page that shows it, in a preview
 * behind a login proxy (forward auth in front of the whole host).
 *
 * Widget, kiosk and template pages run in iframes sandboxed to allow-scripts: an opaque origin. Chrome
 * sends no SameSite=Lax cookie with that frame's own requests, so a proxy that guards the whole host
 * turns them away with its login redirect. In a dashboard or player preview the newsfeed had no items,
 * a board no live data, a template no binary assets and a kiosk page no logo. The page around the
 * frame is a same-origin client WITH the proxy's cookie, so it can fetch them.
 *
 * ⚠️ ONLY WHAT A SCREEN READS WITHOUT SIGNING IN. Every path in RULES is served to anonymous callers
 * on purpose (screens have no session): uploads and fonts by unguessable name, news by a signed link,
 * the widget polls and BI image by widget id, template assets by package hash. The page never adds
 * the dashboard's token, and ScreenTinker reads no cookie on these routes, so a frame gets exactly
 * what it would get from a host without a proxy, and nothing else: GET only, this server only, these
 * paths only. The page checks the path against its own copy of the rules (player/index.html,
 * frontend/js/components/frame-asset-bridge.js; test/frame-bridge.test.js keeps all three
 * equal), whatever the frame sends.
 *
 * ⚠️ A PAIRED SCREEN IS NOT CHANGED. The frame asks its parent once ("hello") whether it helps. Only
 * the web player in its dashboard preview and the dashboard itself say yes; a paired web player says
 * no at once; Android and the native player show the page top-level (no parent) and old players, or
 * a panel's own app page, never answer, so after HELLO_MS the script stands down for good. Until then
 * a request that SUCCEEDS is never touched; only a failed one waits for the answer, and with a no it
 * reaches the widget exactly as it failed (the same events, the same state), just up to HELLO_MS
 * later. ES5 throughout: old Tizen and webOS engines render these pages.
 *
 * A page that frames markup of its own (the text widget runs its HTML in a nested sandboxed frame)
 * passes that frame's asks up to its own parent, under the same rules, and answers its hello with
 * its own answer: nested frames are bridged exactly as far as the outermost page allows.
 */

const HELLO_MS = 500;

/* Paths a frame may have the page fetch for it. Query strings only where the route takes one. */
const RULES = [
  /^\/uploads\/content\/[^?#\\\s]+(?:\?rev=[A-Za-z0-9._-]{1,64})?$/,
  /^\/fonts\/[^?#\\\s]+$/,
  /^\/api\/news-feeds\/(?:items|image)(?:\?[A-Za-z0-9=&%._~+-]*)?$/,
  /^\/api\/widgets\/[A-Za-z0-9_-]{1,64}\/(?:data|queue|curbside|social)\.json(?:\?[A-Za-z0-9=&%._~+-]*)?$/,
  /^\/api\/widgets\/[A-Za-z0-9_-]{1,64}\/bi-image\.png(?:\?[A-Za-z0-9=&%._~+-]*)?$/,
  /^\/api\/templates\/asset\/[0-9a-f]{64}\/[^?#\\\s]+$/,
];

/*
 * ⚠️ A path counts only as written. The rules accept `%`, and the URL parser turns an encoded dot
 * segment (`%2e%2e`) into `..` when a request is built, so /uploads/content/%2e%2e/%2e%2e/api/auth/me
 * passed the rules and reached /api/auth/me. No literal `..` and no encoded dot, slash or backslash
 * before the query, here, in the frame script below, and in both page halves (player/index.html,
 * frontend/js/components/frame-asset-bridge.js), which also resolve the path and require it to stay
 * the same. test/frame-bridge.test.js tries encoded traversal against all of them.
 */
const ENCODED_SEP = /%(?:2e|2f|5c)/i;
function isBridgePath(p) {
  if (typeof p !== 'string' || !p || p.length > 2048 || p.charAt(0) !== '/') return false;
  const q = p.indexOf('?');
  const head = q < 0 ? p : p.slice(0, q);
  if (head.indexOf('..') >= 0 || ENCODED_SEP.test(head)) return false;
  try {
    const u = new URL(p, 'http://localhost');
    if (u.origin !== 'http://localhost' || decodeURI(u.pathname + u.search) !== decodeURI(p)) return false;
  } catch { return false; }
  return RULES.some((r) => r.test(p));
}

// security-ok(server-html-interp): the only interpolations are this file's own constants (RULES as JSON strings, HELLO_MS)
const SCRIPT = `<script data-st-frame-bridge>
(function () {
  var W = window;
  if (W.parent === W || !W.postMessage || W.__stFrameBridge) return;
  W.__stFrameBridge = 1;
  /* The key the dashboard gave this load (frontend frame-asset-bridge.js, #1106): in the URL fragment
     for a src frame, in a meta for a srcdoc frame. A player ignores it. */
  function stBridgeKey() {
    try {
      var m = /(?:^|[#&])st-bridge=([0-9a-f]{32})(?:&|$)/.exec(location.hash || '');
      if (m) return m[1];
      var e = document.querySelector ? document.querySelector('meta[name="st-bridge"]') : null;
      return (e && e.getAttribute('content')) || '';
    } catch (err) { return ''; }
  }
  var KEY = stBridgeKey();
  var R = [${RULES.map((r) => JSON.stringify(r.source)).join(', ')}], rules = [];
  /* security-ok(regex-dynamic): R is the fixed RULES list written in by the server, never page or user input */
  for (var i = 0; i < R.length; i++) rules.push(new RegExp(R[i]));
  var a = document.createElement('a');
  a.href = '/';
  var origin = a.protocol + '//' + a.host;
  function pathOf(u) {
    if (u == null || u === '') return null;
    /* security-ok(url-sink): a detached anchor that is never inserted or navigated, used only to resolve u to an absolute URL */
    try { a.href = String(u); } catch (e) { return null; }
    var full = String(a.href), h = full.indexOf('#');
    if (h >= 0) full = full.substring(0, h);
    if (full.indexOf(origin + '/') !== 0) return null;
    return listed(full.substring(origin.length));
  }

  /* 0: asked, no answer yet. 1: the page helps. -1: it does not (or never answered). */
  var state = 0, waiting = [], seq = 0, pending = {};
  function settle(s) {
    if (state !== 0) return;
    state = s;
    var w = waiting; waiting = [];
    for (var j = 0; j < w.length; j++) { try { w[j](); } catch (e) {} }
  }
  function settled(cb) { if (state !== 0) cb(); else waiting.push(cb); }
  /* Only a frame the page itself marked (a text widget's markup frame), never a site it embeds.
     The author's markup can set data-st-bridge on an outside iframe too; that site then gets the
     listed paths, which the author's own script in that page could read anyway. */
  function isChild(w) {
    var f = document.getElementsByTagName ? document.getElementsByTagName('iframe') : [];
    for (var n = 0; n < f.length; n++) {
      if (f[n].contentWindow === w) return !!(f[n].hasAttribute && f[n].hasAttribute('data-st-bridge'));
    }
    return false;
  }
  function listed(p) {
    if (typeof p !== 'string' || p.charAt(0) !== '/' || p.length > 2048) return null;
    var q = p.indexOf('?'), head = q < 0 ? p : p.substring(0, q);
    /* No dot segment, literal or encoded (the URL parser turns %2e%2e into ..). */
    if (head.indexOf('..') >= 0 || /%(?:2e|2f|5c)/i.test(head)) return null;
    for (var k = 0; k < rules.length; k++) if (rules[k].test(p)) return p;
    return null;
  }
  W.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.type !== 'st-frame-bridge' || !ev.source) return;
    if (ev.source === W.parent) {
      if (d.op === 'ready') settle(d.ok === true ? 1 : -1);
      else if (d.op === 'reply' && pending[d.id]) { var cb = pending[d.id]; delete pending[d.id]; cb(d); }
      return;
    }
    /* A frame of this page's own (a text widget's markup runs in one): pass its asks up, same rules. */
    if (!isChild(ev.source)) return;
    var child = ev.source;
    if (d.op === 'hello') {
      settled(function () { try { child.postMessage({ type: 'st-frame-bridge', op: 'ready', ok: state === 1 }, '*'); } catch (e) {} });
    } else if (d.op === 'get') {
      var id = d.id, p = typeof id === 'number' ? listed(d.path) : null;
      var answer = function (r) {
        var out = { type: 'st-frame-bridge', op: 'reply', id: id, ok: !!(r && r.ok) };
        if (out.ok) { out.status = r.status; out.ctype = r.ctype; out.body = r.body; }
        try { child.postMessage(out, '*'); } catch (e) {}
      };
      if (p) ask(p, answer); else answer(null);
    }
  });
  setTimeout(function () { settle(-1); }, ${HELLO_MS});
  try { W.parent.postMessage({ type: 'st-frame-bridge', op: 'hello', key: KEY }, '*'); } catch (e) { settle(-1); }

  /* Have the page fetch one path. cb(reply) with reply.ok, or cb(null). Never throws. */
  function ask(path, cb) {
    settled(function () {
      if (state !== 1) { cb(null); return; }
      var id = ++seq;
      pending[id] = cb;
      try { W.parent.postMessage({ type: 'st-frame-bridge', op: 'get', id: id, path: path, key: KEY }, '*'); } catch (e) { delete pending[id]; cb(null); return; }
      setTimeout(function () { if (pending[id]) { delete pending[id]; cb(null); } }, 20000);
    });
  }
  var turnedAway = { 401: 1, 403: 1, 407: 1 };

  /* fetch(): a GET of a bridge path that failed, or came back as the proxy's refusal. */
  if (W.fetch && W.Promise && typeof W.Response === 'function') {
    var nativeFetch = W.fetch;
    W.fetch = function (input, init) {
      var p = nativeFetch.apply(W, arguments);
      if (state === -1) return p;
      var path = null;
      try {
        var m = (init && init.method) || (input && typeof input === 'object' && input.method) || 'GET';
        if (String(m).toUpperCase() === 'GET') path = pathOf(typeof input === 'string' ? input : input && input.url);
      } catch (e) { path = null; }
      if (!path) return p;
      function viaPage(orig, threw) {
        return new W.Promise(function (resolve, reject) {
          ask(path, function (d) {
            if (d && d.ok) {
              try { resolve(new W.Response(d.body, { status: d.status || 200, headers: { 'Content-Type': d.ctype || 'application/octet-stream' } })); return; } catch (e) {}
            }
            if (threw) reject(orig); else resolve(orig);
          });
        });
      }
      return p.then(function (r) {
        var html = r && r.redirected && /text\\/html/i.test((r.headers && r.headers.get('content-type')) || '');
        return r && (turnedAway[r.status] || html) ? viaPage(r, false) : r;
      }, function (err) { return viaPage(err, true); });
    };
  }

  /* XMLHttpRequest: hold the failure, ask the page, then deliver its answer or replay the failure. */
  var NX = W.XMLHttpRequest;
  if (NX && NX.prototype && Object.defineProperty && document.addEventListener) {
    var nativeOpen = NX.prototype.open;
    NX.prototype.open = function (m, u) {
      try { this.__stPath = String(m).toUpperCase() === 'GET' ? pathOf(u) : null; } catch (e) { this.__stPath = null; }
      return nativeOpen.apply(this, arguments);
    };
    var Bridged = function () { var x = new NX(); hook(x); return x; };
    Bridged.prototype = NX.prototype;
    var C = ['UNSENT', 'OPENED', 'HEADERS_RECEIVED', 'LOADING', 'DONE'];
    for (var c = 0; c < C.length; c++) { try { Bridged[C[c]] = c; } catch (e) {} }
    W.XMLHttpRequest = Bridged;
  }
  function fire(x, type) {
    var e;
    try { e = new Event(type); } catch (er) { e = document.createEvent('Event'); e.initEvent(type, false, false); }
    x.dispatchEvent(e);
  }
  function def(x, k, v) { try { Object.defineProperty(x, k, { value: v, configurable: true, writable: true }); } catch (e) {} }
  function readBody(b, type, ok, fail) {
    if (type === 'blob') { ok('', b); return; }
    try {
      var fr = new FileReader();
      fr.onload = function () {
        if (type === 'arraybuffer') { ok('', fr.result); return; }
        var text = String(fr.result || ''), resp = text;
        if (type === 'json') { try { resp = JSON.parse(text); } catch (e) { resp = null; } }
        ok(text, resp);
      };
      fr.addEventListener('error', fail);   /* not an on-handler: renders are checked for that word */
      if (type === 'arraybuffer') fr.readAsArrayBuffer(b); else fr.readAsText(b);
    } catch (e) { fail(); }
  }
  /* Registered when the request is created, so these run before any handler the widget sets. */
  function hook(x) {
    var phase = 0, held = [];   /* 0: native. 1: holding the failure. 2: delivering. */
    function stop(ev) { if (ev.stopImmediatePropagation) ev.stopImmediatePropagation(); }
    var nativeAbort = x.abort, aborted = false;
    x.abort = function () { aborted = true; return nativeAbort.apply(x, arguments); };
    /* A request used again (a poll that calls open() on the same object) starts native again: the
       answer delivered last time sits in own properties that hide the native getters. */
    var openOnce = x.open, given = ['readyState', 'status', 'statusText', 'responseText', 'response', 'responseURL',
      'getResponseHeader', 'getAllResponseHeaders'];
    x.open = function () {
      for (var g = 0; g < given.length; g++) { try { delete x[given[g]]; } catch (e) {} }
      phase = 0; held = []; aborted = false;
      return openOnce.apply(x, arguments);
    };
    x.addEventListener('readystatechange', function (ev) {
      if (phase === 2) return;
      if (phase === 1) { stop(ev); return; }
      if (aborted || x.readyState !== 4 || !x.__stPath || state === -1) return;
      if (x.status !== 0 && !turnedAway[x.status]) return;
      phase = 1; stop(ev);
      ask(x.__stPath, function (d) { if (d && d.ok) deliver(d); else replay(); });
    });
    var ends = ['load', 'error', 'timeout', 'abort', 'loadend'];
    for (var e = 0; e < ends.length; e++) x.addEventListener(ends[e], function (ev) { if (phase === 1) { held.push(ev.type); stop(ev); } });
    function replay() {
      phase = 2;
      fire(x, 'readystatechange');
      for (var k = 0; k < held.length; k++) fire(x, held[k]);
    }
    function deliver(d) {
      readBody(d.body, x.responseType, function (text, resp) {
        def(x, 'readyState', 4); def(x, 'status', d.status || 200); def(x, 'statusText', 'OK');
        def(x, 'responseText', text); def(x, 'response', resp); def(x, 'responseURL', origin + x.__stPath);
        x.getResponseHeader = function (n) { return /^content-type$/i.test(n) ? (d.ctype || null) : null; };
        x.getAllResponseHeaders = function () { return d.ctype ? 'content-type: ' + d.ctype + '\\r\\n' : ''; };
        phase = 2;
        fire(x, 'readystatechange'); fire(x, 'load'); fire(x, 'loadend');
      }, replay);
    }
  }

  /* A picture, clip or sound whose file the proxy turned away. Errors do not bubble: listen in capture. */
  if (document.addEventListener) {
    document.addEventListener('error', function (ev) {
      var el = ev.target;
      if (!el || state === -1) return;
      var tag = el.tagName;
      if (tag !== 'IMG' && tag !== 'VIDEO' && tag !== 'AUDIO' && tag !== 'SOURCE') return;
      var path = pathOf(el.currentSrc || el.src || (el.getAttribute && el.getAttribute('src')));
      /* Once per address, not once per element: a slideshow that gives the same img the next
         picture is asked again. The answer is a data: or blob: URL, which pathOf never lists. */
      if (!path || el.__stBridged === path) return;
      el.__stBridged = path;
      ask(path, function (d) {
        if (!d || !d.ok) return;
        var target = tag === 'SOURCE' && el.parentNode ? el.parentNode : el;
        function use(u) {
          try {
            /* The element's previous blob: URL is no longer shown: free its bytes. */
            if (target.__stBlob && target.__stBlob !== u && W.URL && URL.revokeObjectURL) { try { URL.revokeObjectURL(target.__stBlob); } catch (er) {} }
            target.__stBlob = u.indexOf('blob:') === 0 ? u : null;
            /* security-ok(url-sink): u is a data: or blob: URL this script made from bytes of a same-origin listed path */
            target.src = u;
            if (tag === 'SOURCE' && target.load) target.load();
          } catch (er) {}
        }
        /* A picture as a data: URL (pages that allow img data: do not all allow blob:), a clip as blob:. */
        if (target.tagName === 'IMG' || (target.tagName === 'PICTURE')) {
          try { var fr = new FileReader(); fr.onload = function () { use(fr.result); }; fr.readAsDataURL(d.body); } catch (er) {}
          return;
        }
        if (!W.URL || !URL.createObjectURL) return;
        try { use(URL.createObjectURL(d.body)); } catch (er) {}
      });
    }, true);
  }
})();
</script>`;

/*
 * Whether a page's Content-Security-Policy lets an inline script run. A page that runs no script
 * (cloud documents, the paused card) is left exactly as it is: the script could not run there, and
 * every load would log a refused script.
 */
function allowsInlineScript(csp) {
  if (!csp) return true;
  const list = Array.isArray(csp) ? csp : [String(csp)];
  return list.every((c) => {
    const parts = String(c).split(';').map((s) => s.trim().toLowerCase());
    const src = parts.find((s) => /^script-src(\s|$)/.test(s)) || parts.find((s) => /^default-src(\s|$)/.test(s));
    return !src || /'unsafe-inline'/.test(src);
  });
}

/*
 * Put the bridge into a rendered page, as early as possible: right after <head> (or <html>, or at the
 * very top), so it is in place before any of the page's own scripts make a request. A page that has
 * it already is returned unchanged.
 */
/*
 * The index just past the first `<name>` or `<name ...>` tag in `lower` (the page, lower-cased) that
 * starts before `limit` and whose text passes `want`; -1 if there is none. Plain indexOf scans that
 * only move forward: linear in the page whatever the author wrote. (A regular expression here took
 * polynomial time on a page of repeated "<meta ".)
 */
const SPACE = ' \t\n\r\f';
function tagEnd(lower, name, limit, want) {
  const open = '<' + name;
  let from = 0;
  for (;;) {
    const i = lower.indexOf(open, from);
    if (i < 0 || i >= limit) return -1;
    const c = lower.charAt(i + open.length);
    if (c !== '>' && (!c || SPACE.indexOf(c) < 0)) { from = i + open.length; continue; }   // <metadata>, <header>
    const end = c === '>' ? i + open.length : lower.indexOf('>', i);
    if (end < 0) return -1;
    if (!want || want(lower.slice(i, end))) return end + 1;
    from = end + 1;
  }
}

function inject(html) {
  // The element itself, not the name: a text widget carries an escaped copy inside its srcdoc.
  if (typeof html !== 'string' || html.indexOf('<script data-st-frame-bridge>') >= 0) return html;
  const at = (n) => html.slice(0, n) + SCRIPT + html.slice(n);
  const lower = html.toLowerCase();
  // After the charset declaration, never before it: a browser looks for it in the first 1024 bytes,
  // and this script is bigger than that.
  const charset = tagEnd(lower, 'meta', 1024, (tag) => tag.indexOf('charset') >= 0);
  if (charset > 0) return at(charset);
  const head = tagEnd(lower, 'head', Infinity);
  if (head > 0) return at(head);
  const root = tagEnd(lower, 'html', Infinity);
  if (root > 0) return at(root);
  let lead = 0;
  while (lead < lower.length && SPACE.indexOf(lower.charAt(lead)) >= 0) lead++;
  if (lower.startsWith('<!doctype', lead)) {
    const end = lower.indexOf('>', lead);
    if (end > 0) return at(end + 1);
  }
  return SCRIPT + html;
}

module.exports = { RULES, HELLO_MS, SCRIPT, isBridgePath, inject, allowsInlineScript };
