/*
 * HolidayTinker guest page, opened from the QR code on a screen. No app, no account.
 *
 * The participation code arrives in the URL FRAGMENT (#htp_...), which browsers never send to a
 * server, so it is not in any log; this page sends it as a header to the fenced kiosk door. A
 * random session id made here (kept in this browser) lets a guest change a vote or answer once
 * instead of adding another; the server stores only a hash of it. Nothing typed here is shown on a
 * screen until someone at home approves it. Every value is drawn with textContent.
 */
(function () {
  'use strict';
  var KIOSK = '/api/plugin-kiosk/holidaytinker';
  var app = document.getElementById('app');
  var code = String(location.hash || '').replace(/^#/, '').trim();
  var view = 'home', st = null, msg = { text: '', show: false, keep: false }, nick = '', note = null, timer = null, card = null, picked = {};
  var sid = getSid();

  function getSid() {
    var k = 'holidaytinker.sid', v = null;
    try { v = localStorage.getItem(k); } catch (e) { /* private mode */ }
    if (!v || !/^g_[A-Za-z0-9_-]{16,43}$/.test(v)) {
      var b = new Uint8Array(18); crypto.getRandomValues(b);
      v = 'g_' + btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      try { localStorage.setItem(k, v); } catch (e) { /* session only */ }
    }
    return v;
  }
  try { nick = localStorage.getItem('holidaytinker.nick') || ''; } catch (e) { /* */ }

  function h(tag, attrs) {
    var e = document.createElement(tag), k, i;
    if (attrs) for (k in attrs) {
      if (attrs[k] === undefined || attrs[k] === null || attrs[k] === false) continue;
      if (k === 'class') e.className = attrs[k]; else if (k === 'text') e.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else if (k === 'value') e.value = attrs[k]; else if (k === 'checked') e.checked = !!attrs[k];
      else e.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
    for (i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) { if (c === null || c === undefined || c === false) return; if (Array.isArray(c)) { c.forEach(function (x) { add(e, x); }); return; } e.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c))); }

  function call(method, path, body) {
    var opt = { method: method, headers: { 'X-HolidayTinker-Key': code }, credentials: 'omit', cache: 'no-store' };
    if (body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    return fetch(KIOSK + path, opt).then(function (r) {
      return r.text().then(function (t) {
        var j; try { j = JSON.parse(t); } catch (e) { j = {}; }
        if (!r.ok) {
          var m = (j && j.error) || 'Something went wrong';
          if (r.status === 403 && j && j.code === 'network_not_allowed') m = 'Connect to this home\'s Wi-Fi, then scan again.';
          if (r.status === 401) m = 'This code is no longer valid. Scan the QR code on the screen again.';
          var er = new Error(m); er.status = r.status; throw er;
        }
        return j;
      });
    }, function () { throw new Error('Cannot reach the screen\'s server. Are you on this home\'s Wi-Fi?'); });
  }

  function refresh() {
    if (view === 'bingo') card = null;
    return call('GET', '/join').then(function (j) { st = j; applyTheme(); if (view === 'trivia' || view === 'guess' || view === 'home' || view === 'polls' || view === 'bingo') draw(); })
      .catch(function (e) { st = st || null; note = { err: e.message }; draw(); });
  }
  function applyTheme() {
    var p = st && st.exp && st.exp.palette; if (!p) return;
    document.body.style.background = 'radial-gradient(ellipse at top,' + p.bg2 + ',' + p.bg + ' 70%) fixed';
    document.title = st.exp.name || 'Join in';
  }

  function go(v) { view = v; note = null; draw(); window.scrollTo(0, 0); }
  function back() { return h('button', { class: 'back', onclick: function () { go('home'); }, text: '← Back' }); }
  function notice() { return note ? h('div', { class: note.err ? 'err' : 'ok', role: 'status', text: note.err || note.ok }) : null; }

  function draw() {
    app.textContent = '';
    if (!code || !/^htp_/.test(code)) { add(app, h('div', { class: 'card' }, h('h2', { text: 'Scan the QR code' }), h('p', { text: 'Open this page by scanning the QR code on the screen.' }))); return; }
    if (!st) { add(app, [h('h1', { text: 'Join in' }), notice() || h('p', { text: 'Loading...' })]); return; }
    var e = st.exp;
    if (!e.enabled) { add(app, [h('h1', { text: e.name }), h('div', { class: 'card', text: 'Guests are not being asked to join in right now.' })]); return; }
    add(app, [h('h1', { text: e.household || e.name }), h('p', { class: 'sub', text: e.household ? e.name : '' })]);
    var views = { home: vHome, message: vMessage, preview: vPreview, sent: vSent, trivia: vTrivia, polls: vPolls, bingo: vBingo, guess: vGuess, dinner: vDinner, santa: vSanta };
    add(app, (views[view] || vHome)(e));
  }

  function vHome(e) {
    var items = [];
    if (e.messages) items.push(['✉️', 'Send a holiday message', 'message']);
    if (st.trivia && st.trivia.state && st.trivia.state !== 'idle' && st.trivia.state !== 'done') items.push(['❓', 'Play Christmas trivia', 'trivia']);
    if (st.polls && st.polls.length) items.push(['📊', 'Vote in a family poll', 'polls']);
    if (st.bingo && st.bingo.active) items.push(['🎲', 'Christmas bingo', 'bingo']);
    if (st.guesswho) items.push(['🔍', 'Guess who', 'guess']);
    if (e.dinner) items.push(['🍽️', 'Ready for ' + e.dinner.meal + '?', 'dinner']);
    if (st.santa && st.santa.drawn) items.push(['🎁', 'Secret Santa: see who you are giving to', 'santa']);
    return [
      e.notice ? h('div', { class: 'card notice', text: e.notice }) : h('div', { class: 'card notice', text: 'Anything you send is seen by the people hosting before it appears on a screen.' }),
      notice(),
      h('label', { for: 'nick', text: 'Your nickname (optional)' }),
      h('input', { id: 'nick', type: 'text', maxlength: 30, value: nick, autocomplete: 'nickname', oninput: function (ev) { nick = ev.target.value; try { localStorage.setItem('holidaytinker.nick', nick); } catch (x) { /* */ } } }),
      h('div', { class: 'menu card' }, items.length ? items.map(function (it) { return h('button', { onclick: function () { go(it[2]); } }, h('span', { class: 'ic', 'aria-hidden': 'true', text: it[0] }), h('span', { text: it[1] })); })
        : h('p', { class: 'muted', text: 'Nothing to join right now. Keep this page open; games appear here when they start.' }))
    ];
  }

  function vMessage(e) {
    var ta = h('textarea', { id: 'msg', maxlength: 280, 'aria-describedby': 'cnt', oninput: function (ev) { msg.text = ev.target.value; cnt.textContent = msg.text.length + ' / 280'; } });
    ta.value = msg.text;
    var cnt = h('div', { id: 'cnt', class: 'count', text: msg.text.length + ' / 280' });
    return [back(), h('div', { class: 'card' }, h('h2', { text: 'Your holiday message' }), h('label', { for: 'msg', text: 'Message' }), ta, cnt,
      e.attribution ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: msg.show, onchange: function (ev) { msg.show = ev.target.checked; } }), h('span', { text: 'Show my nickname with it' + (nick ? ' (' + nick + ')' : '') })) : null,
      h('button', { class: 'primary', onclick: function () { if (!msg.text.trim()) { note = { err: 'Write a message first.' }; draw(); return; } go('preview'); }, text: 'Preview' })), notice()];
  }

  function vPreview(e) {
    var agree = false, sendBtn;
    sendBtn = h('button', { class: 'primary', disabled: true, onclick: function () {
      sendBtn.disabled = true;
      call('POST', '/join/message', { sid: sid, nick: nick, text: msg.text, show_name: !!(e.attribution && msg.show), keep_memory: !!msg.keep, consent: true })
        .then(function () { msg.text = ''; go('sent'); }).catch(function (er) { note = { err: er.message }; draw(); });
    }, text: 'Send for approval' });
    return [h('button', { class: 'back', onclick: function () { go('message'); }, text: '← Edit' }),
      h('div', { class: 'card' }, h('h2', { text: 'This is how it will look' }), h('div', { class: 'preview', text: msg.text }),
        msg.show && nick && e.attribution ? h('div', { class: 'by', text: '– ' + nick }) : null),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: function (ev) { agree = ev.target.checked; sendBtn.disabled = !agree; } }),
        h('span', { text: 'I am happy for this to be shown on the screens here after the hosts approve it.' })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: msg.keep, onchange: function (ev) { msg.keep = ev.target.checked; } }),
        h('span', { text: 'Also keep it as a Christmas memory, so the hosts may show it again in future years (optional).' })),
      sendBtn, notice()];
  }

  function vSent() {
    return [h('div', { class: 'card center' }, h('h2', { text: 'Thank you!' }), h('p', { text: 'Your message is waiting for approval. Watch the screen!' }),
      h('button', { class: 'primary', onclick: function () { go('home'); }, text: 'Done' }))];
  }

  function vTrivia() {
    var tr = st.trivia || {};
    var head = [back(), h('h2', { text: 'Christmas trivia' })];
    if (tr.state === 'question') {
      var mine = picked['t' + tr.qi];
      return head.concat([h('div', { class: 'card' }, h('p', { class: 'muted small', text: 'Question ' + (tr.qi + 1) + ' of ' + tr.total }), h('h2', { text: tr.q }),
        tr.mode === 'teams' ? h('p', { class: 'small', text: 'Team: ' + (tr.teams[picked.team || 0] || '') + ' (tap to change)', onclick: function () { picked.team = ((picked.team || 0) + 1) % tr.teams.length; draw(); } }) : null,
        tr.choices.map(function (c, i) {
          return h('button', { class: 'choice' + (mine === i ? ' on' : ''), onclick: function () {
            call('POST', '/join/trivia', { sid: sid, nick: nick, qi: tr.qi, choice: i, team: tr.mode === 'teams' ? (picked.team || 0) : undefined })
              .then(function () { picked['t' + tr.qi] = i; note = { ok: 'Answer locked in. You can change it until time is up.' }; draw(); })
              .catch(function (er) { note = { err: er.message }; draw(); });
          } }, h('b', { text: String.fromCharCode(65 + i) }), h('span', { text: c }));
        })), notice()]);
    }
    if (tr.state === 'reveal') {
      var my = picked['t' + tr.qi];
      return head.concat([h('div', { class: 'card' }, h('h2', { text: tr.q }), tr.choices.map(function (c, i) {
        return h('button', { class: 'choice' + (tr.answer === i ? ' right' : (my === i ? ' on' : '')), disabled: true }, h('b', { text: String.fromCharCode(65 + i) }), h('span', { text: c }));
      }), h('p', { class: 'center', text: my === undefined ? 'Get ready for the next one!' : (my === tr.answer ? 'You got it!' : 'Not this time. Next one!') }))]);
    }
    return head.concat([h('div', { class: 'card center', text: tr.state === 'scores' ? 'Look at the screen for the scores!' : 'Waiting for the next question...' })]);
  }

  function vPolls() {
    return [back(), h('h2', { text: 'Family polls' })].concat(st.polls.map(function (p) {
      return h('div', { class: 'card' }, h('h2', { text: p.q }), p.options.map(function (o, i) {
        return h('button', { class: 'choice' + (picked['p' + p.id] === i ? ' on' : ''), onclick: function () {
          call('POST', '/join/poll', { sid: sid, poll_id: p.id, option: i }).then(function () { picked['p' + p.id] = i; note = { ok: 'Vote counted. Tap another to change it.' }; draw(); })
            .catch(function (er) { note = { err: er.message }; draw(); });
        } }, h('b', { text: String.fromCharCode(65 + i) }), h('span', { text: o }));
      }));
    })).concat([notice()]);
  }

  function vBingo() {
    if (!card) call('POST', '/join/bingo', { sid: sid }).then(function (j) { card = j.cells; draw(); }).catch(function (er) { note = { err: er.message }; draw(); });
    var grid = h('div', { class: 'bingo', role: 'grid', 'aria-label': 'Your bingo card' });
    (card || []).forEach(function (c) { grid.appendChild(h('div', { role: 'gridcell', class: c.called ? 'called' : '', text: c.text })); });
    return [back(), h('h2', { text: 'Your bingo card' }), h('p', { class: 'small muted', text: 'Squares light up as the host calls them. Shout BINGO when you have a line!' }), grid,
      h('button', { onclick: function () { call('POST', '/join/bingo', { sid: sid }).then(function (j) { card = j.cells; draw(); }); }, text: 'Update my card' }), notice()];
  }

  function vGuess() {
    var g = st.guesswho;
    if (!g) return [back(), h('div', { class: 'card center', text: 'Waiting for the next round...' })];
    return [back(), h('h2', { text: 'Guess who?' }), h('img', { class: 'ph', alt: 'The photo for this round', src: KIOSK + '/photo/' + g.photo_id + '?v=thumb&k=' + encodeURIComponent(code) }),
      g.choices.map(function (c, i) {
        return h('button', { class: 'choice' + (picked['g' + g.round] === i ? ' on' : ''), onclick: function () {
          call('POST', '/join/guess', { sid: sid, nick: nick, round: g.round, choice: i }).then(function () { picked['g' + g.round] = i; note = { ok: 'Guess saved!' }; draw(); })
            .catch(function (er) { note = { err: er.message }; draw(); });
        } }, h('b', { text: String.fromCharCode(65 + i) }), h('span', { text: c }));
      }), notice()];
  }

  function vDinner(e) {
    return [back(), h('div', { class: 'card' }, h('h2', { text: 'Ready for ' + e.dinner.meal + '?' }),
      ['yes', 'no'].map(function (v) {
        return h('button', { class: 'choice' + (picked.dinner === v ? ' on' : ''), onclick: function () {
          call('POST', '/join/dinner', { sid: sid, vote: v }).then(function () { picked.dinner = v; note = { ok: 'Thanks! The cook has been told.' }; draw(); }).catch(function (er) { note = { err: er.message }; draw(); });
        } }, h('b', { text: v === 'yes' ? '✓' : '…' }), h('span', { text: v === 'yes' ? 'Yes, I\'m hungry!' : 'Not quite yet' }));
      })), notice()];
  }

  var santaShown = null;
  function vSanta() {
    var inp = h('input', { id: 'sc', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'hts_...' });
    if (santaShown) {
      return [back(), h('div', { class: 'card center' }, h('p', { text: 'Hi ' + santaShown.you + '! You are Secret Santa for' }), h('div', { class: 'secret', text: santaShown.recipient }),
        h('p', { class: 'small muted', text: 'Keep it secret! This is only on your phone; screens never show it.' }),
        h('button', { onclick: function () { santaShown = null; go('home'); }, text: 'Hide it' }))];
    }
    return [back(), h('div', { class: 'card' }, h('h2', { text: 'Secret Santa' }), h('p', { class: 'small', text: 'Enter the private code the organizer gave you. Only you will see who you drew.' }),
      h('label', { for: 'sc', text: 'Your code' }), inp,
      h('button', { class: 'primary', onclick: function () {
        call('POST', '/join/santa', { code: inp.value.trim() }).then(function (j) { santaShown = j; draw(); }).catch(function (er) { note = { err: er.message }; draw(); });
      }, text: 'Show me' })), notice()];
  }

  draw();
  refresh();
  // A light refresh so games appear as the host starts them. Stops when the page is hidden.
  timer = setInterval(function () { if (!document.hidden && view !== 'message' && view !== 'preview' && view !== 'santa') refresh(); }, 4000);
  window.addEventListener('pagehide', function () { clearInterval(timer); });
  window.addEventListener('hashchange', function () { code = String(location.hash || '').replace(/^#/, '').trim(); st = null; refresh(); });
})();
