/*
 * ScreenTinker plugin page helper, served at /plugins/_sdk.js when plugins are on (#945).
 *
 *   <script src="/plugins/_sdk.js"></script>
 *   <script>
 *     ScreenTinker.onContext(function (ctx) { ... ctx.workspace_id, ctx.role, ctx.theme, ctx.locale });
 *     ScreenTinker.api('/api/plugins/my-plugin/things').then(function (r) { return r.json(); });
 *   </script>
 *
 * What it does:
 *   - says hello to the dashboard and receives its context by postMessage. Every message is checked:
 *     the sender must be THIS window's parent and the origin must be this page's own origin.
 *   - applies the dashboard theme: links the dashboard's own /css/variables.css and sets data-theme,
 *     so var(--bg-primary), var(--text-primary), var(--accent) ... match the shell without copying it.
 *   - api(path): fetch() to this plugin's API with the signed-in session, for paths under /api/plugins/.
 *
 * ⚠️ NOT A SANDBOX. The page is a same-origin frame: it can reach window.parent and the dashboard's
 * storage (that is how api() finds the session). Plugin pages run with the same trust as the plugin's
 * server code. See docs/plugins.md "Dashboard pages".
 */
(function () {
  'use strict';
  var HELLO = 'st-plugin:hello';
  var CONTEXT = 'st-plugin:context';
  var ROLES = ['viewer', 'editor', 'admin'];
  var THEMES = ['graphite', 'light', 'classic', 'control-room'];
  var origin = window.location.origin;
  var listeners = [];
  var current = null;

  function isTrusted(event) {
    if (window.parent === window) return false;            // not framed: nobody to trust
    if (event.source !== window.parent) return false;      // only the frame's own parent
    if (event.origin !== origin) return false;             // and only from this origin
    var d = event.data;
    return !!d && typeof d === 'object' && d.type === CONTEXT && !!d.context && typeof d.context === 'object';
  }

  // Keep only the documented fields, each type-checked. Anything else in the message is ignored.
  function clean(c) {
    return Object.freeze({
      workspace_id: typeof c.workspace_id === 'string' && c.workspace_id.length <= 128 ? c.workspace_id : null,
      role: ROLES.indexOf(c.role) >= 0 ? c.role : null,
      theme: THEMES.indexOf(c.theme) >= 0 ? c.theme : 'graphite',
      locale: typeof c.locale === 'string' && /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(c.locale) ? c.locale : 'en',
    });
  }

  function applyTheme(ctx) {
    var root = document.documentElement;
    if (!document.querySelector('link[data-st-sdk-theme]')) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/css/variables.css';
      link.setAttribute('data-st-sdk-theme', '');
      (document.head || root).appendChild(link);
    }
    if (ctx.theme === 'graphite') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', ctx.theme);
    root.setAttribute('lang', ctx.locale);
  }

  window.addEventListener('message', function (event) {
    if (!isTrusted(event)) return;
    current = clean(event.data.context);
    applyTheme(current);
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](current); } catch (e) { if (window.console) console.error(e); }
    }
  });

  function token() {
    try { return window.localStorage.getItem('token'); } catch (e) { return null; }
  }

  /*
   * The path api() may send the session to, or null. Checked on the RESOLVED address, not the string:
   * "/api/plugins/%2e%2e/auth/me" resolves to /api/auth/me. Encoded dots and slashes and backslashes
   * are refused outright, then the browser's own resolution must stay on this origin under /api/plugins/.
   */
  function resolveApiPath(path) {
    if (typeof path !== 'string' || path.indexOf('/api/plugins/') !== 0) return null;
    if (/\\|%2e|%2f|%5c/i.test(path)) return null;
    var u;
    try { u = new URL(path, origin); } catch (e) { return null; }
    if (u.origin !== origin || u.pathname.indexOf('/api/plugins/') !== 0) return null;
    if (u.pathname.split('/').some(function (s) { return s === '..' || s === '.'; })) return null;
    return u.pathname + u.search;
  }

  window.ScreenTinker = Object.freeze({
    /** Call fn with the context now (if one has arrived) and every time the dashboard sends it. */
    onContext: function (fn) {
      if (typeof fn !== 'function') return;
      listeners.push(fn);
      if (current) { try { fn(current); } catch (e) { if (window.console) console.error(e); } }
    },
    get context() { return current; },
    /** fetch() a path under /api/plugins/ with the signed-in session. */
    api: function (path, init) {
      var target = resolveApiPath(path);
      if (!target) return Promise.reject(new Error('ScreenTinker.api only reaches /api/plugins/...'));
      var opts = init ? Object.assign({}, init) : {};
      var headers = new Headers(opts.headers || {});
      var t = token();
      if (t && !headers.has('Authorization')) headers.set('Authorization', 'Bearer ' + t);
      if (opts.body && typeof opts.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
      opts.headers = headers;
      opts.credentials = 'same-origin';
      return window.fetch(target, opts);
    },
  });

  if (window.parent !== window) window.parent.postMessage({ type: HELLO, v: 1 }, origin);
})();
