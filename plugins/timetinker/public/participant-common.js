// Shared helpers for the participant pages. ES5 so a kiosk or old tablet browser runs them. Every
// value from the server goes on the page with textContent; nothing is parsed as HTML.
(function () {
  'use strict';
  var BASE = '/api/plugin-kiosk/timetinker';

  function h(tag, attrs) {
    var el = document.createElement(tag);
    var a = attrs || {};
    for (var k in a) {
      if (!Object.prototype.hasOwnProperty.call(a, k)) continue;
      var v = a[k];
      if (v === undefined || v === null || v === false) continue;
      if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = String(v);
      else if (k === 'value') el.value = String(v);
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, String(v));
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c === undefined || c === null || c === false) return;
    if (Object.prototype.toString.call(c) === '[object Array]') { for (var i = 0; i < c.length; i++) add(el, c[i]); return; }
    el.appendChild(c && c.nodeType ? c : document.createTextNode(String(c)));
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  function code() {
    var m = /(?:^|[#&])c=([A-Za-z0-9_-]+)/.exec(location.hash || '');
    return m ? m[1] : '';
  }
  /* A random key per browser per campaign, kept in this browser only (duplicate control, votes). */
  function participantKey(c) {
    var name = 'tt.pk.' + c.slice(0, 40);
    var k = null;
    try { k = localStorage.getItem(name); } catch (e) { k = null; }
    if (!k || !/^[A-Za-z0-9_-]{22,64}$/.test(k)) {
      k = randomId(24);
      try { localStorage.setItem(name, k); } catch (e) { /* private mode: a new key per visit */ }
    }
    return k;
  }
  function randomId(bytes) {
    var a = new Uint8Array(bytes);
    (window.crypto || window.msCrypto).getRandomValues(a);
    var s = '';
    for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function request(method, path, body, cb) {
    var x = new XMLHttpRequest();
    x.open(method, BASE + path);
    x.setRequestHeader('X-TimeTinker-Key', code());
    x.setRequestHeader('X-TimeTinker-Participant', participantKey(code()));
    if (body !== undefined) x.setRequestHeader('Content-Type', 'application/json');
    x.timeout = 20000;
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      var j = null;
      try { j = JSON.parse(x.responseText); } catch (e) { j = null; }
      cb(x.status, j || {});
    };
    x.send(body === undefined ? null : JSON.stringify(body));
  }
  function applyBranding(c) {
    var b = c.branding || {};
    var root = document.documentElement.style;
    if (/^#[0-9a-fA-F]{6}$/.test(b.accent || '')) root.setProperty('--accent', b.accent);
    if (/^#[0-9a-fA-F]{6}$/.test(b.background || '')) root.setProperty('--bg', b.background);
    if (/^#[0-9a-fA-F]{6}$/.test(b.text || '')) root.setProperty('--fg', b.text);
    document.body.className = b.theme === 'terminal' ? 'terminal' : b.theme === 'festive' ? 'festive' : '';
    document.title = c.name;
  }
  function errorText(status, j, T) {
    if (status === 0) return T.offNetwork;
    if (status === 403 && j.code === 'network_not_allowed') return T.offNetwork;
    if (status === 401 || (status === 404 && !j.code)) return T.badCode;
    return j.error || T.failed;
  }
  function fmtDate(ms, tz) {
    try { return new Date(ms).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short', timeZone: tz }); } catch (e) { return new Date(ms).toString(); }
  }
  function countdown(target, offset, T) {
    var ms = target - (new Date().getTime() + offset);
    if (ms < 0) ms = 0;
    var s = Math.floor(ms / 1000);
    return Math.floor(s / 86400) + T.days + ' ' + Math.floor(s % 86400 / 3600) + T.hours + ' ' + Math.floor(s % 3600 / 60) + T.minutes + ' ' + (s % 60) + T.seconds;
  }

  window.TTC = { h: h, clear: clear, code: code, request: request, applyBranding: applyBranding, errorText: errorText, fmtDate: fmtDate, countdown: countdown, randomId: randomId };
})();
