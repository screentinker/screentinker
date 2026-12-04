// The family wall. Reads the key from the URL fragment, polls the kiosk API, and draws everything
// with textContent. Writes (tick a chore, ask for a reward, add or tick a grocery item) go to the
// same kiosk API, which the server only accepts from the site's trusted networks.
(function () {
  'use strict';
  var S = window.FA_STRINGS;
  var BASE = '/api/plugin-kiosk/family-apps';
  var POLL_MS = 30000;
  var VIEWS = ['all', 'chores', 'dinner', 'notes', 'grocery'];

  var params = new URLSearchParams(location.search);
  var view = VIEWS.indexOf(params.get('view')) >= 0 ? params.get('view') : 'all';
  var key = new URLSearchParams(location.hash.replace(/^#/, '')).get('key') || '';
  var root = document.getElementById('wall');
  var statusEl = document.getElementById('status');
  var state = null;
  var timer = null;
  var asking = null;   // member id whose reward chooser is open

  function h(tag, cls) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) el.appendChild(x instanceof Node ? x : document.createTextNode(String(x))); });
      else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  function on(el, fn) { el.addEventListener('click', fn); return el; }
  function status(msg) {
    statusEl.textContent = msg || '';
    statusEl.className = msg ? 'show' : '';
  }
  function message(msg) {
    while (root.firstChild) root.removeChild(root.firstChild);
    root.appendChild(h('div', 'message', msg));
  }

  function call(method, path, body) {
    var init = { method: method, headers: { 'X-Family-Key': key }, cache: 'no-store', credentials: 'omit' };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    return fetch(BASE + path, init).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 403 && j && j.code === 'network_not_allowed') { var e = new Error(S.wallRefused); e.fatal = true; throw e; }
        if (r.status === 401) { var k = new Error(S.wallKeyMissing); k.fatal = true; throw k; }
        if (!r.ok) throw new Error(j && j.error ? j.error : ('HTTP ' + r.status));
        return j;
      });
    });
  }

  function load() {
    clearTimeout(timer);
    return call('GET', '/state').then(function (s) {
      state = s; status(''); render();
    }).catch(function (e) {
      if (e.fatal) message(e.message); else status(S.wallOffline);
    }).then(function () { timer = setTimeout(load, POLL_MS); });
  }

  function write(method, path, body, done) {
    return call(method, path, body).then(function (s) {
      state = s; render(); if (done) status(done); else status('');
      if (done) setTimeout(function () { status(''); }, 3000);
    }).catch(function (e) { status(e.message); setTimeout(function () { status(''); }, 4000); });
  }

  /* ---------------------------------------------------------------- sections */

  function chores() {
    var people = state.members.map(function (m) {
      var pct = m.total ? Math.round((m.done / m.total) * 100) : 100;
      var bar = h('div', 'bar', h('span'));
      bar.firstChild.style.width = pct + '%';
      var list = m.chores.map(function (c) {
        return on(h('button', 'chore' + (c.done ? ' done' : ''), h('span', 'box', c.done ? '✓' : ''), h('span', 'label', c.title), h('span', 'pill', '+' + c.coins)),
          function () { write('POST', '/chores/' + encodeURIComponent(c.id) + (c.done ? '/undo' : '/done')); });
      });
      var ask = state.rewards.length ? on(h('button', 'ask', S.askReward), function () { asking = asking === m.id ? null : m.id; render(); }) : null;
      var chooser = asking === m.id ? h('div', 'rewards', state.rewards.map(function (r) {
        return on(h('button', null, r.title + ' (' + r.cost + ')'), function () {
          asking = null;
          write('POST', '/redemptions', { member_id: m.id, reward_id: r.id }, S.asked);
        });
      })) : null;
      return h('div', 'person',
        h('div', 'person-head', h('span', 'dot c-' + m.color), h('span', 'name', m.name),
          h('span', 'pill', m.done + '/' + m.total), h('span', 'pill', m.coins + ' ' + S.coins), ask),
        bar, chooser,
        m.total && m.done === m.total ? h('div', 'muted', S.allDone) : null,
        list);
    });
    return h('section', null, h('h2', null, S.todayBoard), people.length ? people : h('div', 'muted', S.noPeople));
  }

  function dinner() {
    var week = h('div', 'week');
    state.week.slice(1).forEach(function (d) {
      var p = d.date.split('-').map(Number);
      var wd = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
      week.appendChild(h('span', 'muted', S.dayNames[wd]));
      week.appendChild(h('span', null, d.dinner || '-'));
    });
    return h('section', null, h('h2', null, S.tonightDinner),
      h('div', 'big', state.tonight_dinner || S.nothingPlanned), week);
  }

  function notes() {
    return h('section', null, h('h2', null, S.notesTitle),
      state.notes.length ? h('div', 'notes', state.notes.map(function (n) { return h('div', 'note c-' + n.color, n.text); }))
        : h('div', 'muted', S.noNotes));
  }

  function grocery() {
    var input = h('input');
    input.type = 'text';
    input.maxLength = 80;
    input.placeholder = S.groceryItem;
    input.setAttribute('aria-label', S.addItem);
    var form = h('form', 'add', input, h('button', null, S.add));
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value;
      input.value = '';
      if (text.trim()) write('POST', '/grocery', { text: text });
    });
    var items = state.grocery.map(function (g) {
      return on(h('button', 'chore' + (g.done ? ' done' : ''), h('span', 'box', g.done ? '✓' : ''), h('span', 'label', g.text)),
        function () { write('POST', '/grocery/' + encodeURIComponent(g.id) + '/toggle'); });
    });
    return h('section', null, h('h2', null, S.grocery), items.length ? items : h('div', 'muted', S.noGrocery), form);
  }

  function render() {
    if (!state) return;
    // Keep a half-typed grocery item across a poll.
    var typing = root.querySelector('form.add input');
    var draft = typing ? typing.value : '';
    var hadFocus = typing && document.activeElement === typing;
    while (root.firstChild) root.removeChild(root.firstChild);
    root.className = view === 'all' ? '' : 'single';
    if (view === 'all' || view === 'chores') root.appendChild(chores());
    if (view === 'all' || view === 'dinner') root.appendChild(dinner());
    if (view === 'all' || view === 'notes') root.appendChild(notes());
    if (view === 'all' || view === 'grocery') root.appendChild(grocery());
    var again = root.querySelector('form.add input');
    if (again && draft) { again.value = draft; if (hadFocus) again.focus(); }
  }

  if (!key) { message(S.wallKeyMissing); return; }
  load();
})();
