// Shared helpers for the family-apps dashboard pages. Every value from the server is put on the page
// with textContent or as an attribute value through h(): never innerHTML, never markup from data.
(function () {
  'use strict';
  var S = window.FA_STRINGS;
  var BASE = '/api/plugins/family-apps';

  /** h('button', { class: 'x', onclick: fn, type: 'button' }, 'text', node, ...) */
  function h(tag, attrs) {
    var el = document.createElement(tag);
    var a = attrs || {};
    Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (v === undefined || v === null || v === false) return;
      if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = String(v);
      else if (k === 'value') el.value = String(v);
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, String(v));
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c === undefined || c === null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  function api(method, path, body) {
    var init = { method: method, headers: {} };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    return window.ScreenTinker.api(BASE + path, init).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j && j.error ? j.error : ('HTTP ' + r.status));
        return j;
      });
    });
  }

  var toastEl = null;
  var toastTimer = null;
  function toast(msg, isError) {
    if (!toastEl) { toastEl = h('div', { class: 'toast', role: 'status' }); document.body.appendChild(toastEl); }
    toastEl.textContent = String(msg);
    toastEl.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.className = 'toast'; }, 3500);
  }
  function fail(e) { toast(S.failed + (e && e.message ? e.message : e), true); }

  /*
   * Boot a page: wait for the dashboard's context, refuse a viewer politely (the server refuses
   * them anyway), load /state and call render(state). Returns reload().
   */
  function page(render) {
    var root = document.getElementById('app');
    var state = null;
    function reload() {
      return api('GET', '/state').then(function (s) { state = s; render(s, root); }).catch(fail);
    }
    root.textContent = S.loading;
    window.ScreenTinker.onContext(function (ctx) {
      if (ctx.role !== 'editor' && ctx.role !== 'admin') { root.textContent = S.needEditor; return; }
      if (!state) reload();
    });
    return {
      reload: reload,
      /** Run a write, re-render with the state it returns. */
      run: function (method, path, body) {
        return api(method, path, body).then(function (s) {
          state = s && s.state ? s.state : s;
          render(state, root);
          return s;
        }).catch(fail);
      },
    };
  }

  function colorDot(color) { return h('span', { class: 'dot c-' + (color || 'blue') }); }
  function colorSelect(colors, value) {
    return h('select', { 'aria-label': S.color }, colors.map(function (c) {
      return h('option', { value: c, selected: c === value ? 'selected' : null }, c);
    }));
  }

  window.FA = { S: S, h: h, clear: clear, api: api, toast: toast, fail: fail, page: page, colorDot: colorDot, colorSelect: colorSelect };
})();
