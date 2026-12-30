/*
 * HolidayTinker screen engine, part 3 of 3: scenes and the controller that picks one.
 *
 * A scene is { bg(), mount(root), update(feed), second(), unmount() }. The controller asks
 * HT_TIME.activeScene (the same function the dashboard uses) once a second which scene should be
 * on, and swaps with a short fade when the answer changes. Everything from the server is drawn
 * with textContent; the only markup inserted is the QR code SVG the server itself generated.
 */

var STAGE = D.getElementById('stage');
var CUR = { key: '', scene: null, name: '' };

function exp() { return (FEED && FEED.exp) || {}; }
function strings() { return S; }
function household() { var e = exp(); return e.household || ''; }
function namesLine() {
  var n = exp().names || [];
  if (!n.length || n.join(', ').length>74) return '';
  if (n.length === 1) return n[0];
  return n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
}
function messages() {
  if (CUR.demo) return (CFG.pack && CFG.pack.demo && CFG.pack.demo.messages) || [];
  return (FEED && FEED.messages) || [];
}
function photos() {
  if (CUR.demo) return demoPhotos();
  return ((FEED && FEED.photos) || []).filter(function (p) { return !p.memory; });
}
function demoPhotos() {
  var out = [], list = (CFG.pack && CFG.pack.demo && CFG.pack.demo.photos) || [];
  for (var i = 0; i < list.length; i++) out.push({ art: list[i].art, caption: list[i].caption });
  return out;
}
function memories() {
  if (CUR.demo) return (CFG.pack && CFG.pack.demo && CFG.pack.demo.memories) || [];
  return (FEED && FEED.memories) || [];
}
function themeRenderer() {
  var e = exp(), id = CFG.theme && CFG.theme !== 'inherit' ? CFG.theme : (CUR.themeId || e.theme), list = e.themes || CFG.themes || [];
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return list[0] || { renderer: 'classic', palette: CFG.palette, font: 'serif' };
}
function applyTheme() {
  var th = themeRenderer();
  if (th.palette && FEED && FEED.exp) FEED.exp.palette = th.palette;
  CFG.palette = th.palette || CFG.palette;
  var p = pal(), b = D.body.style;
  b.setProperty ? (b.setProperty('--bg', p.bg), b.setProperty('--bg2', p.bg2), b.setProperty('--accent', p.accent), b.setProperty('--accent2', p.accent2),
    b.setProperty('--text', p.text), b.setProperty('--muted', p.muted), b.setProperty('--light', p.light)) : null;
  b.color = p.text; b.backgroundColor = p.bg;
  D.body.className = D.body.className.replace(/\b(r|f)-\S+/g, '') + ' r-' + (th.renderer || 'classic') + ' f-' + (th.font || 'serif');
  CUR.appliedTheme = th.id;
  return th;
}

/* ---------------------------------------------------------------- small building blocks */

function header(root, title, sub) {
  var h = el('div', 'hd');
  h.appendChild(el('div', 'hd-title', title || household() || ''));
  if (sub) h.appendChild(el('div', 'hd-sub', sub));
  if (CUR.demo) h.appendChild(el('div', 'badge', str('demo')));
  root.appendChild(h);
  return h;
}
function offlineNote(root) {
  var n = el('div', 'net');
  root.appendChild(n);
  function upd() { setText(n, NET.state === 'offline' && NET.everOk ? str('offline') : ''); }
  upd();
  return upd;
}
function qrBox(cls) {
  // An <img> of the server's own QR code (generated from an address it validated). Live, so a
  // rotated participation code shows its new QR without re-rendering this page.
  var src = CFG.qr_data || '';
  if (!src) {
    var o = origin(), revision = exp().qr_revision;
    if (!(revision === undefined ? CFG.qr : revision) || !CFG.code || !o) return null;
    src = o + '/api/plugin-kiosk/holidaytinker/qr.svg?k=' + encodeURIComponent(CFG.code);
    if (revision) src += '&v=' + encodeURIComponent(revision);
  }
  var b = el('div', 'qr ' + (cls || '')), img = D.createElement('img');
  img.alt = '';
  img.onerror = function () { b.style.display = 'none'; };
  img.src = src;
  b.appendChild(img);
  return b;
}

function targetMs() {
  var e = exp(), at = e.target || '12-25T00:00', hold = (e.hold_hours === undefined ? 24 : e.hold_hours) * TM.HOUR;
  return { at: TM.occurrence(at, localNow(), hold), hold: hold };
}

function Countdown(opts) {
  var o = opts || {}, root = el('div', 'cd' + (o.compact ? ' compact' : '')), cells = {}, units = o.seconds === false ? ['d', 'h', 'm'] : ['d', 'h', 'm', 's'];
  var labels = { d: str('days'), h: str('hours'), m: str('minutes'), s: str('seconds') };
  for (var i = 0; i < units.length; i++) {
    var c = el('div', 'cd-cell'), v = el('b', 'cd-v', '--');
    c.appendChild(v); c.appendChild(el('span', 'cd-l', labels[units[i]]));
    root.appendChild(c); cells[units[i]] = v;
  }
  return {
    root: root,
    set: function (left) {
      for (var k in cells) {
        if (!cells.hasOwnProperty(k)) continue;
        var val = k === 'd' ? String(left.d) : pad2(left[k]);
        if (cells[k].textContent !== val) {
          cells[k].textContent = val;
          if (!Q.still) { cells[k].className = 'cd-v tick'; (function (n) { later(function () { n.className = 'cd-v'; }, 380); })(cells[k]); }
        }
      }
    }
  };
}

/*
 * A rotating set of cards: messages, memories, greetings. Items are identified by id (or text), so
 * when the list changes the rotation carries on where it was, and an item that disappears (hidden,
 * removed, revoked) leaves the screen at once instead of staying until its turn is over. onWrap is
 * called each time every item has been shown once (the memories scene uses it to page).
 */
function Rotator(container, items, render, seconds, onWrap) {
  var i = 0, gen = 0, timer = 0, self = this, period = CFG.rot_ms || Math.max(4, seconds || 9) * 1000, shownKey = null, cur = null;
  this.items = items || [];
  function keyOf(x) { return x ? (x.id || x.text || x.art || '') : ''; }
  function show() {
    var my = ++gen;
    if (!self.items.length) { clear(container); cur = null; shownKey = null; return; }
    var item = self.items[i % self.items.length];
    var card = render(item, i % self.items.length);
    shownKey = keyOf(item);
    if (Q.still) { clear(container); container.appendChild(card); cur = card; }
    else {
      // Only the card on screen fades out; anything older still fading is dropped now.
      for (var k = container.childNodes.length - 1; k >= 0; k--) if (container.childNodes[k] !== cur) container.removeChild(container.childNodes[k]);
      var old = cur;
      cur = card;
      card.className += ' fade';
      container.appendChild(card);
      later(function () { if (my !== gen) return; card.className = card.className.replace(' fade', ''); if (old && old.parentNode === container) { old.className += ' fade'; later(function () { if (old.parentNode === container && old !== cur) container.removeChild(old); }, 700); } }, 30);
    }
    i++;
    if (onWrap && self.items.length && i % self.items.length === 0) safe(onWrap, 'wrap');
  }
  function restartTimer() { if (timer) cancel(timer); timer = every(show, period); }
  this.start = function () { show(); restartTimer(); };
  this.set = function (list) {
    var was = self.items.length;
    self.items = list || [];
    if (!self.items.length) { if (was) { clear(container); cur = null; shownKey = null; } return; }
    var still = false;
    for (var k = 0; k < self.items.length; k++) if (keyOf(self.items[k]) === shownKey) { still = true; break; }
    if (!was || !still) { show(); restartTimer(); }
  };
  /* A different page of items: it starts from its first item at the next turn (the card on screen keeps its time). */
  this.reset = function (list) { self.items = list || []; i = 0; if (!cur || !self.items.length) { show(); restartTimer(); } };
  this.stop = function () { if (timer) cancel(timer); timer = 0; gen++; };
}

function messageCard(m) {
  var c = el('div', 'card msg');
  c.appendChild(el('div', 'msg-t', m.text));
  if (m.nick) c.appendChild(el('div', 'msg-by', m.nick));
  return c;
}

function polaroid(p, big) {
  var f = el('div', 'pola' + (big ? ' big' : ''));
  var frame = el('div', 'pola-img');
  if (p.art) {
    var c = D.createElement('canvas'); c.width = 480; c.height = 360;
    safe(function () { drawArt(c, p.art); }, 'art');
    frame.appendChild(c);
  } else {
    var img = D.createElement('img');
    img.alt = '';
    img.onerror = function () { f.className += ' broken'; };   // a missing photo is a blank frame, never a crash
    // p.src: the dashboard preview hands over small data: copies; screens load from the kiosk door.
    img.src = p.src && /^data:image\/jpeg;base64,/.test(p.src) ? p.src : photoUrl(p.id, big ? 'display' : 'thumb');
    frame.appendChild(img);
  }
  f.appendChild(frame);
  if (p.caption) f.appendChild(el('div', 'pola-c', p.caption));
  return f;
}

/* ---------------------------------------------------------------- scenes */

var SCENES = {};

SCENES.countdown = function () {
  var root, cd, label, date, merry, sub, upd;
  return {
    bg: function () { return cabinScene(true,function(){return backgroundFor(themeRenderer().renderer);}); },
    mount: function (r) {
      root = el('div', 'scene s-countdown');
      header(root, household() ? str('welcome_household', { name: household() }) : '', '');
      var main = el('div', 'main center');
      label = el('div', 'cd-label', str('until_christmas'));
      cd = Countdown({ seconds: CFG.opts.show_seconds !== false && !CUR.demoFast });
      merry = el('div', 'merry', str('merry_christmas')); merry.style.display = 'none';
      sub = el('div', 'sub');
      date = el('div', 'cd-date muted');
      main.appendChild(label); main.appendChild(cd.root); main.appendChild(merry); main.appendChild(sub); main.appendChild(date);
      root.appendChild(main);
      upd = offlineNote(root);
      r.appendChild(root);
      this.second();
    },
    second: function () {
      var t = targetMs(), local = localNow(), e = exp();
      if (CUR.demo) {
        // Demo countdown: a fast run down to Christmas, then the celebration, on the demo's own clock.
        var k = clamp(CUR.demoT / Math.max(1, CUR.demoLen - 6000), 0, 1), left = Math.round((1 - k) * (3 * 86400 + 4 * 3600 + 27 * 60 + 15) * 1000);
        if (left <= 0) { cd.root.style.display = 'none'; label.style.display = 'none'; merry.style.display = ''; setText(sub, e.greeting || str('season_greeting')); return; }
        cd.set(TM.countdown(left, 0)); setText(label, str('until_christmas')); setText(date, ''); return;
      }
      if (local >= t.at && local < t.at + t.hold) {
        cd.root.style.display = 'none'; label.style.display = 'none'; merry.style.display = '';
        setText(merry, namesLine() ? str('merry_christmas').replace('!', ', ' + namesLine() + '!') : str('merry_christmas'));
        setText(sub, e.greeting || str('season_greeting')); setText(date, '');
      } else {
        cd.root.style.display = ''; label.style.display = ''; merry.style.display = 'none';
        cd.set(TM.countdown(t.at, local));
        setText(label, (e.target_label && e.target_label !== 'Christmas') ? str('until') + ' ' + e.target_label : str('until_christmas'));
        var p = TM.parts(t.at);
        setText(date, CFG.months ? CFG.months[p.m - 1] + ' ' + p.d + ', ' + p.y : p.y + '-' + pad2(p.m) + '-' + pad2(p.d));
        setText(sub, '');
      }
      upd();
    },
    update: function () { this.second(); },
    unmount: function () {}
  };
};

SCENES.greeting = function () {
  var rot, root;
  return {
    bg: function () { return backgroundFor(themeRenderer().renderer); },
    mount: function (r) {
      root = el('div', 'scene s-greeting');
      header(root, '', '');
      var main = el('div', 'main center');
      var e = exp();
      main.appendChild(el('div', 'merry', namesLine() ? str('merry_christmas').replace('!', ', ' + namesLine() + '!') : str('merry_christmas')));
      main.appendChild(el('div', 'sub', e.greeting || str('season_greeting')));
      if (household()) main.appendChild(el('div', 'sub muted', str('from_household', { name: household() })));
      var box = el('div', 'greet-rot');
      main.appendChild(box);
      root.appendChild(main);
      r.appendChild(root);
      rot = new Rotator(box, (CFG.pack && CFG.pack.greetings) || [], function (g) {
        var c = el('div', 'card greet'); c.appendChild(el('div', 'greet-t', g.text)); c.appendChild(el('div', 'greet-l muted', g.lang)); return c;
      }, 5);
      rot.start();
    },
    second: function () {}, update: function () {},
    unmount: function () { if (rot) rot.stop(); }
  };
};

SCENES.messages = function () {
  var rot, root, empty, qr;
  return {
    bg: function () { return backgroundFor(themeRenderer().renderer); },
    mount: function (r) {
      root = el('div', 'scene s-messages');
      header(root, str('messages_title'), household());
      var main = el('div', 'main split');
      var box = el('div', 'rot-box big');
      empty = el('div', 'empty muted', str('no_messages'));
      main.appendChild(box); main.appendChild(empty);
      var side = el('div', 'side');
      qr = qrBox();
      if (qr && exp().guests && exp().guests.messages && !CUR.demo) { side.appendChild(qr); side.appendChild(el('div', 'qr-l', str('scan_to_send'))); side.appendChild(el('div', 'qr-s muted', str('on_wifi'))); main.appendChild(side); }
      root.appendChild(main);
      r.appendChild(root);
      rot = new Rotator(box, messages(), messageCard, CFG.opts.interval || 9);
      rot.start();
      this.update();
    },
    update: function () { rot.set(messages()); empty.style.display = messages().length ? 'none' : ''; },
    second: function () {},
    unmount: function () { if (rot) rot.stop(); }
  };
};

SCENES.photos = function () {
  var root, wall, timer, idx = 0, gen = 0, curSet = null, shown = [];
  function per() { return VW > VH * 1.2 ? 3 : (VW > VH ? 2 : 2); }
  function show() {
    var list = photos(), my = ++gen;
    var n = Math.min(per(), list.length);
    shown = [];
    if (!n) { clear(wall); curSet = null; wall.appendChild(el('div', 'empty muted', str('no_photos'))); return; }
    for (var k = wall.childNodes.length - 1; k >= 0; k--) if (wall.childNodes[k] !== curSet) wall.removeChild(wall.childNodes[k]);
    var set = el('div', 'pola-set n' + n);
    for (var i = 0; i < n; i++) {
      var it = list[(idx + i) % list.length];
      shown.push(it.id || it.art || '');
      var p = polaroid(it, n === 1);
      p.style.transform = Q.still ? '' : 'rotate(' + (((idx + i) * 37) % 9 - 4) + 'deg)';
      set.appendChild(p);
    }
    idx = (idx + n) % list.length;
    if (Q.still) { clear(wall); wall.appendChild(set); curSet = set; return; }
    var old = curSet; curSet = set; set.className += ' fade'; wall.appendChild(set);
    later(function () { if (my !== gen) return; set.className = set.className.replace(' fade', ''); if (old) { old.className += ' fade'; later(function () { if (old.parentNode && old !== curSet) old.parentNode.removeChild(old); }, 800); } }, 40);
  }
  function stale() {
    var list = photos(), ids = {}, i;
    for (i = 0; i < list.length; i++) ids[list[i].id || list[i].art || ''] = 1;
    for (i = 0; i < shown.length; i++) if (!ids[shown[i]]) return true;
    return false;
  }
  return {
    bg: function () { return backgroundFor(themeRenderer().renderer); },
    mount: function (r) {
      root = el('div', 'scene s-photos');
      header(root, str('photos_title'), household());
      var lights = el('div', 'string-lights');
      for (var i = 0; i < 18; i++) lights.appendChild(el('i', 'b' + (i % 4)));
      root.appendChild(lights);
      wall = el('div', 'main pola-wall');
      root.appendChild(wall);
      r.appendChild(root);
      show();
      timer = every(show, Math.max(5, CFG.opts.interval || 8) * 1000);
    },
    // Show again at once when the wall is empty, or a photo on it was hidden or removed.
    update: function () { if (!curSet || stale()) { show(); if (timer) cancel(timer); timer = every(show, Math.max(5, CFG.opts.interval || 8) * 1000); } },
    second: function () {},
    unmount: function () { if (timer) cancel(timer); gen++; }
  };
};

SCENES.fireplace = function () {
  var root, cap;
  return {
    bg: function () { return cabinScene(false,function(){return new Fireplace({ intensity: CFG.opts.intensity || 2, stockings: CFG.opts.stockings !== false, names: exp().names || [] }); }); },
    mount: function (r) {
      root = el('div', 'scene s-fire');
      cap = el('div', 'fire-cap');
      if (CFG.opts.caption !== false) {
        cap.appendChild(el('div', 'fire-t', household() ? str('from_household', { name: household() }) : str('merry_christmas')));
        cap.appendChild(el('div', 'fire-s muted', exp().greeting || str('season_greeting')));
      }
      root.appendChild(cap);
      r.appendChild(root);
    },
    update: function () {}, second: function () {},
    unmount: function () {}
  };
};

SCENES.tree = function () {
  var root, tree;
  return {
    bg: function () { tree = new Tree({ pattern: CFG.opts.lights || 'twinkle' }); tree.extra = extraOrnaments(); return winterBackground('tree', tree); },
    mount: function (r) {
      root = el('div', 'scene s-tree');
      var cap = el('div', 'tree-cap');
      cap.appendChild(el('div', 'tree-t', household() ? str('from_household', { name: household() }) : str('merry_christmas')));
      root.appendChild(cap);
      r.appendChild(root);
    },
    update: function () { if (tree) { var n = extraOrnaments(); if (n !== tree.extra) { tree.extra = n; paintStill(); requestFrame(); } } },
    second: function () {},
    unmount: function () {}
  };
};
function extraOrnaments() {
  var n = 0;
  if (CFG.opts.ornament_per_message) n += messages().length;
  if (CFG.opts.ornament_per_guest && FEED && FEED.trivia && FEED.trivia.scores) n += FEED.trivia.scores.length;
  if (CUR.demo) n = 20;
  return Math.min(60, n);
}

SCENES.dinner = function () {
  var root, cd, label, ready, sub;
  function mealAt() { var e = exp(); return TM.occurrence((e.dinner && e.dinner.at) || '12-25T17:00', localNow(), 3 * TM.HOUR); }
  return {
    bg: function () { return backgroundFor(themeRenderer().renderer); },
    mount: function (r) {
      root = el('div', 'scene s-dinner');
      header(root, household(), '');
      var main = el('div', 'main center');
      label = el('div', 'cd-label');
      cd = Countdown({ seconds: true });
      ready = el('div', 'merry ready'); ready.style.display = 'none';
      sub = el('div', 'sub');
      main.appendChild(label); main.appendChild(cd.root); main.appendChild(ready); main.appendChild(sub);
      root.appendChild(main); r.appendChild(root);
      this.second();
    },
    second: function () {
      var e = exp(), d = e.dinner || {}, meal = d.meal || 'Dinner', at = mealAt(), local = localNow();
      var isReady = d.state === 'ready' || (d.state !== 'later' && local >= at && local < at + 3 * TM.HOUR);
      if (isReady) {
        cd.root.style.display = 'none'; label.style.display = 'none'; ready.style.display = '';
        setText(ready, str('dinner_ready', { meal: meal })); setText(sub, str('dinner_ready_sub'));
      } else {
        cd.root.style.display = ''; label.style.display = ''; ready.style.display = 'none';
        setText(label, str('dinner_in', { meal: meal }));
        cd.set(TM.countdown(at, local)); setText(sub, d.poll && (d.yes || d.no) ? d.yes + ' ready · ' + d.no + ' not yet' : '');
      }
    },
    update: function () { this.second(); },
    unmount: function () {}
  };
};

SCENES.memories = function () {
  var root, rot, empty, years, pageKey = '';
  // The years with memories: the whole collection's (from the feed's page info), not just this page's.
  function allYears() {
    var p = !CUR.demo && FEED && FEED.mem_page;
    if (p && p.years) return p.years;
    var list = sortMem(memories()), seen = {}, out = [];
    for (var i = 0; i < list.length; i++) if (list[i].year && !seen[list[i].year]) { seen[list[i].year] = 1; out.push(list[i].year); }
    return out;
  }
  function pageOf() { var p = !CUR.demo && FEED && FEED.mem_page; return p ? p.at + '/' + p.total : ''; }
  // A strip of the years along the bottom, the current memory's year lit.
  function markYear(y) {
    var ys = allYears(), i, at = 0;
    // At most 12 years on the strip: a window that follows the memory on screen.
    if (ys.length > 12) {
      for (i = 0; i < ys.length; i++) if (ys[i] === y) at = i;
      var from = Math.max(0, Math.min(ys.length - 12, at - 5));
      ys = ys.slice(from, from + 12);
    }
    var key = ys.join(',');
    if (years.getAttribute('data-k') !== key) {
      years.setAttribute('data-k', key); clear(years);
      for (i = 0; i < ys.length; i++) years.appendChild(el('span', 'mem-yr', 'Christmas ' + ys[i]));
    }
    for (i = 0; i < years.children.length; i++) years.children[i].className = 'mem-yr' + (years.children[i].textContent === 'Christmas ' + y ? ' on' : '');
  }
  return {
    bg: function () { return backgroundFor(themeRenderer().renderer); },
    mount: function (r) {
      root = el('div', 'scene s-memories');
      header(root, str('memories_title'), household());
      var main = el('div', 'main center');
      var box = el('div', 'rot-box');
      empty = el('div', 'empty muted', str('memories_empty'));
      main.appendChild(box); main.appendChild(empty);
      root.appendChild(main); r.appendChild(root);
      years = el('div', 'mem-years');
      root.appendChild(years);
      rot = new Rotator(box, CUR.demo ? sortMem(memories()) : memories(), function (m) {
        markYear(m.year);
        var c = el('div', 'card mem');
        if (m.year) c.appendChild(el('div', 'mem-y', 'Christmas ' + m.year));
        if (m.q) c.appendChild(el('div', 'mem-q muted', m.q));
        c.appendChild(el('div', 'msg-t', m.text));
        if (m.nick) c.appendChild(el('div', 'msg-by', m.nick));
        return c;
      }, CFG.opts.interval || 10, function () { if (!CUR.demo) memAdvance(); });
      pageKey = pageOf();
      rot.start();
      this.update();
    },
    update: function () {
      var k = pageOf();
      // A new page starts from its first memory; the same page carries on where it was.
      if (k !== pageKey) { pageKey = k; rot.reset(memories()); } else rot.set(memories());
      empty.style.display = memories().length ? 'none' : '';
    },
    second: function () {},
    unmount: function () { if (rot) rot.stop(); }
  };
};
function sortMem(list) { return list.slice().sort(function (a, b) { return (a.year || 0) - (b.year || 0); }); }

/* ---------------------------------------------------------------- games on the big screen */

SCENES.trivia = function () {
  var root, main, last = '';
  function draw() {
    var tr = CUR.demo ? demoTrivia() : (FEED && FEED.trivia) || { state: 'idle' };
    var key = tr.state + '|' + tr.qi + '|' + tr.answer + '|' + (tr.scores ? tr.scores.length : 0) + '|' + (tr.tally ? tr.tally.join(',') : '');
    if (key === last) { tickTimer(tr); return; }
    last = key;
    clear(main);
    if (tr.state === 'idle' || tr.state === 'done') {
      main.appendChild(el('div', 'merry', tr.state === 'done' ? str('trivia_done') : str('trivia_waiting')));
      var q = qrBox(); if (q && !CUR.demo) { main.appendChild(q); main.appendChild(el('div', 'qr-l', str('scan_to_join'))); }
      return;
    }
    if (tr.state === 'scores') { main.appendChild(scoreboard(tr.scores || [])); return; }
    main.appendChild(el('div', 'tq-n muted', str('trivia_question', { n: tr.qi + 1, total: tr.total })));
    main.appendChild(el('div', 'tq', tr.q));
    var grid = el('div', 'choices');
    for (var i = 0; i < tr.choices.length; i++) {
      var c = el('div', 'choice' + (tr.answer === i ? ' right' : (tr.answer !== null && tr.answer !== undefined ? ' dim' : '')));
      c.appendChild(el('b', '', String.fromCharCode(65 + i)));
      c.appendChild(el('span', '', tr.choices[i]));
      if (tr.tally) { var bar = el('i', 'tally'); bar.style.width = Math.round(100 * tr.tally[i] / Math.max(1, sum(tr.tally))) + '%'; c.appendChild(bar); }
      grid.appendChild(c);
    }
    main.appendChild(grid);
    var foot = el('div', 'tq-foot');
    foot.appendChild(el('div', 'tq-count muted', str('trivia_answers_in', { n: tr.answered || 0 })));
    var timer = el('div', 'tq-timer'); timer.appendChild(el('i', ''));
    foot.appendChild(timer);
    main.appendChild(foot);
    tickTimer(tr);
  }
  function tickTimer(tr) {
    var bar = main.querySelector && main.querySelector('.tq-timer i');
    if (!bar || tr.state !== 'question') return;
    var left = clamp(1 - (now() - tr.opened_at) / (tr.seconds * 1000), 0, 1);
    bar.style.width = Math.round(left * 100) + '%';
  }
  return {
    bg: function () { return backgroundFor(themeRenderer().renderer); },
    mount: function (r) {
      root = el('div', 'scene s-trivia');
      header(root, str('trivia_title'), household());
      main = el('div', 'main center');
      root.appendChild(main); r.appendChild(root);
      draw();
    },
    update: draw, second: draw, unmount: function () {}
  };
};
function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }
function scoreboard(scores) {
  var box = el('div', 'scores');
  box.appendChild(el('div', 'cd-label', str('trivia_scores')));
  var ol = el('ol', 'lb');
  for (var i = 0; i < scores.length && i < 8; i++) {
    var li = el('li', i === 0 ? 'first' : '');
    li.appendChild(el('b', 'r', String(i + 1)));
    li.appendChild(el('span', 't', scores[i].name));
    li.appendChild(el('b', 'v', String(scores[i].score)));
    ol.appendChild(li);
  }
  box.appendChild(ol);
  return box;
}
function demoTrivia() {
  var qs = (CFG.pack && CFG.pack.demo && CFG.pack.demo.trivia_q) || [];
  if (!qs.length) return { state: 'idle' };
  var per = CUR.demoLen / qs.length, i = Math.min(qs.length - 1, Math.floor(CUR.demoT / per)), into = CUR.demoT - i * per, q = qs[i];
  var reveal = into > per * 0.6;
  return { state: 'question', qi: i, total: qs.length, q: q.q, choices: q.choices, answer: reveal ? q.answer : null, answered: Math.min(7, Math.floor(into / 700)),
    tally: reveal ? [1, 2, 4, 0].slice(0, q.choices.length).map(function (v, k) { return k === q.answer ? 5 : v; }) : null, opened_at: now() - into, seconds: Math.round(per * 0.6 / 1000) };
}

SCENES.activities = function () {
  var root, main, wheel = null, last = '';
  function draw() {
    var a = (FEED && FEED.exp && FEED.exp.activity) || { kind: 'none' }, kind = a.kind;
    var key = kind + '|' + JSON.stringify(kind === 'poll' ? FEED.poll : kind === 'roulette' ? FEED.roulette : kind === 'bingo' ? FEED.bingo : kind === 'guesswho' ? FEED.guesswho : kind === 'trivia' ? FEED.trivia : null);
    if (key === last) return;
    last = key;
    if (kind !== 'roulette') wheel = null;
    // Trivia is shown by the trivia scene itself (desired() switches to it), never nested in here.
    clear(main);
    if (kind === 'poll' && FEED.poll) {
      var p = FEED.poll;
      main.appendChild(el('div', 'cd-label', str('poll_title')));
      main.appendChild(el('div', 'tq', p.q));
      var bars = el('div', 'poll');
      for (var i = 0; i < p.options.length; i++) {
        var row = el('div', 'poll-r'), k = p.total ? p.counts[i] / p.total : 0;
        row.appendChild(el('span', 'poll-o', p.options[i]));
        var bar = el('i', 'poll-b'); bar.style.width = Math.max(2, Math.round(k * 100)) + '%'; row.appendChild(bar);
        row.appendChild(el('b', 'poll-n', String(p.counts[i])));
        bars.appendChild(row);
      }
      main.appendChild(bars);
      main.appendChild(el('div', 'muted', str('poll_votes', { n: p.total })));
    } else if (kind === 'roulette' && FEED.roulette && FEED.roulette.names.length) {
      var ro = FEED.roulette;
      main.appendChild(el('div', 'cd-label', str('roulette_title')));
      var c = D.createElement('canvas'); c.className = 'wheel'; c.width = 640; c.height = 640;
      main.appendChild(c);
      main.appendChild(el('div', 'merry small', ro.current ? str('roulette_next') + ': ' + ro.current : ''));
      if (!ro.remaining && ro.turns) main.appendChild(el('div', 'muted', str('roulette_done')));
      wheel = { c: c, names: ro.names, target: ro.current, start: new Date().getTime(), from: wheel ? wheel.at : 0, at: 0 };
      spinWheel();
    } else if (kind === 'bingo') {
      var b = FEED.bingo;
      main.appendChild(el('div', 'cd-label', str('bingo_title')));
      main.appendChild(el('div', 'muted', str('bingo_called') + ': ' + b.called_count));
      var list = el('div', 'bingo');
      for (var j = b.called.length - 1; j >= 0; j--) list.appendChild(el('div', 'card bingo-c' + (j === b.called.length - 1 ? ' last' : ''), b.called[j]));
      main.appendChild(list);
      var q2 = qrBox('small'); if (q2) main.appendChild(q2);
    } else if (kind === 'guesswho' && FEED.guesswho) {
      var g = FEED.guesswho;
      main.appendChild(el('div', 'cd-label', str('guess_title')));
      var row2 = el('div', 'gw');
      row2.appendChild(polaroid({ id: g.photo_id }, true));
      var opts = el('div', 'choices one');
      for (var m = 0; m < g.choices.length; m++) {
        var ch = el('div', 'choice' + (g.answer === m ? ' right' : (g.answer !== null ? ' dim' : '')));
        ch.appendChild(el('b', '', String.fromCharCode(65 + m))); ch.appendChild(el('span', '', g.choices[m])); opts.appendChild(ch);
      }
      row2.appendChild(opts); main.appendChild(row2);
      if (g.answer !== null) main.appendChild(el('div', 'merry small', str('guess_reveal') + ' ' + g.choices[g.answer] + '!'));
    } else {
      main.appendChild(el('div', 'merry', str('activities_title')));
      if (FEED && FEED.santa && FEED.santa.drawn) main.appendChild(el('div', 'sub', str('santa_drawn')));
      var q3 = qrBox(); if (q3) { main.appendChild(q3); main.appendChild(el('div', 'qr-l', str('scan_to_join'))); }
    }
  }
  function spinWheel() {
    if (!wheel) return;
    var w = wheel, names = w.names, n = names.length, ctx = w.c.getContext('2d'), p = pal();
    var idx = 0; for (var i = 0; i < n; i++) if (names[i] === w.target) idx = i;
    var seg = 6.2832 / n, goal = 6.2832 * 5 - (idx + 0.5) * seg - Math.PI / 2;
    var k = Q.still ? 1 : clamp((new Date().getTime() - w.start) / 4500, 0, 1), e = 1 - Math.pow(1 - k, 3);
    w.at = w.target ? goal * e : 0;
    ctx.clearRect(0, 0, 640, 640);
    var colors = [p.accent2, '#1f6b3d', p.accent, '#2b5f9e', '#c0c7d0', '#7a3b8f'];
    for (i = 0; i < n; i++) {
      ctx.beginPath(); ctx.moveTo(320, 320); ctx.arc(320, 320, 300, w.at + i * seg, w.at + (i + 1) * seg); ctx.closePath();
      ctx.fillStyle = colors[i % colors.length]; ctx.fill();
      ctx.save(); ctx.translate(320, 320); ctx.rotate(w.at + (i + 0.5) * seg); ctx.fillStyle = '#ffffff';
      ctx.font = 'bold ' + Math.max(14, Math.min(30, 360 / n)) + 'px sans-serif'; ctx.textAlign = 'right'; ctx.fillText(names[i].slice(0, 16), 285, 9); ctx.restore();
    }
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(320, 320, 34, 0, 6.2832); ctx.fill();
    ctx.fillStyle = p.accent; ctx.beginPath(); ctx.moveTo(300, 8); ctx.lineTo(340, 8); ctx.lineTo(320, 52); ctx.closePath(); ctx.fill();
    if (k < 1) later(spinWheel, 33);
  }
  return {
    bg: function () { return backgroundFor(themeRenderer().renderer); },
    mount: function (r) { root = el('div', 'scene s-activities'); header(root, household(), ''); main = el('div', 'main center'); root.appendChild(main); r.appendChild(root); draw(); },
    update: draw, second: function () {}, unmount: function () { wheel = null; }
  };
};

/* ---------------------------------------------------------------- the dashboard */

SCENES.dashboard = function (sections) {
  var root, parts = [], rots = [];
  return {
    bg: function () { return backgroundFor(themeRenderer().renderer); },
    mount: function (r) {
      root = el('div', 'scene s-dash');
      header(root, household() || str('merry_christmas'), '');
      var grid = el('div', 'main dash n' + Math.min(sections.length, 6));
      for (var i = 0; i < sections.length; i++) {
        var s = sections[i], box = el('div', 'tile t-' + s);
        grid.appendChild(box);
        parts.push(tile(s, box));
      }
      root.appendChild(grid);
      r.appendChild(root);
      this.second();
    },
    update: function () { for (var i = 0; i < parts.length; i++) if (parts[i] && parts[i].update) parts[i].update(); },
    second: function () { for (var i = 0; i < parts.length; i++) if (parts[i] && parts[i].second) parts[i].second(); },
    unmount: function () { for (var i = 0; i < parts.length; i++) if (parts[i] && parts[i].stop) parts[i].stop(); for (i = 0; i < rots.length; i++) rots[i].stop(); }
  };
  function tile(s, box) {
    var t;
    if (s === 'clock') {
      var tm = el('div', 'clk'), dt = el('div', 'clk-d muted');
      box.appendChild(tm); box.appendChild(dt);
      return { second: function () { var p = TM.parts(localNow()); setText(tm, pad2(p.h) + ':' + pad2(p.mi)); setText(dt, (CFG.days ? CFG.days[p.dow] + ', ' : '') + (CFG.months ? CFG.months[p.m - 1] + ' ' + p.d : p.m + '/' + p.d)); } };
    }
    if (s === 'countdown') {
      box.appendChild(el('div', 'tile-l', str('until_christmas')));
      var cd = Countdown({ compact: true, seconds: false }), merry = el('div', 'merry small', str('merry_christmas'));
      box.appendChild(cd.root); box.appendChild(merry);
      return { second: function () { var tg = targetMs(), l = localNow(), on = l >= tg.at && l < tg.at + tg.hold; cd.root.style.display = on ? 'none' : ''; merry.style.display = on ? '' : 'none'; if (!on) cd.set(TM.countdown(tg.at, l)); } };
    }
    if (s === 'dinner') {
      var lab = el('div', 'tile-l'), cd2 = Countdown({ compact: true, seconds: false }), rd = el('div', 'merry small');
      box.appendChild(lab); box.appendChild(cd2.root); box.appendChild(rd);
      return { second: function () {
        var e = exp(), d = e.dinner || {}, at = TM.occurrence(d.at || '12-25T17:00', localNow(), 3 * TM.HOUR), l = localNow();
        var ready = d.state === 'ready' || (d.state !== 'later' && l >= at && l < at + 3 * TM.HOUR);
        setText(lab, str('dinner_in', { meal: d.meal || 'Dinner' })); cd2.root.style.display = ready ? 'none' : ''; rd.style.display = ready ? '' : 'none';
        setText(rd, str('dinner_ready', { meal: d.meal || 'Dinner' })); if (!ready) cd2.set(TM.countdown(at, l));
      } };
    }
    if (s === 'greeting') {
      box.appendChild(el('div', 'merry small', namesLine() ? str('merry_christmas').replace('!', ', ' + namesLine() + '!') : str('merry_christmas')));
      box.appendChild(el('div', 'sub small', exp().greeting || str('season_greeting')));
      return null;
    }
    if (s === 'messages') {
      box.appendChild(el('div', 'tile-l', str('messages_title')));
      var mb = el('div', 'rot-box'), em = el('div', 'empty muted', str('no_messages'));
      box.appendChild(mb); box.appendChild(em);
      t = new Rotator(mb, messages(), messageCard, 9); t.start(); rots.push(t);
      return { update: function () { t.set(messages()); em.style.display = messages().length ? 'none' : ''; }, second: function () { em.style.display = messages().length ? 'none' : ''; } };
    }
    if (s === 'photos') {
      var pb = el('div', 'rot-box photo'), ep = el('div', 'empty muted', str('no_photos'));
      box.appendChild(pb); box.appendChild(ep);
      var pr = new Rotator(pb, photos(), function (p) { return polaroid(p, true); }, 8); pr.start(); rots.push(pr);
      return { update: function () { pr.set(photos()); ep.style.display = photos().length ? 'none' : ''; }, second: function () { ep.style.display = photos().length ? 'none' : ''; } };
    }
    if (s === 'qr') {
      var q = qrBox('small');
      if (q && exp().guests && exp().guests.enabled) { box.appendChild(q); box.appendChild(el('div', 'qr-l', str('scan_to_join'))); }
      else box.style.display = 'none';
      return null;
    }
    if (s === 'activities') {
      box.appendChild(el('div', 'tile-l', str('upcoming')));
      var ul = el('ul', 'agenda');
      box.appendChild(ul);
      return { second: function () { agenda(ul); } };
    }
    if (s === 'family') {
      if (CFG.opts.family_text) { box.appendChild(el('div', 'tile-l', CFG.opts.family_label || '')); box.appendChild(el('div', 'sub small', CFG.opts.family_text)); }
      else box.style.display = 'none';
      return null;
    }
    return null;
  }
};
/* The next few timeline entries after now, for the "coming up" tile. */
function agenda(ul) {
  var e = exp(), list = e.timeline || [], l = localNow(), out = [], i;
  for (i = 0; i < list.length; i++) {
    if (list[i].disabled) continue;
    var at = TM.occurrence(list[i].from, l, 0);
    out.push({ at: at, label: list[i].label || list[i].scene });
  }
  out.sort(function (a, b) { return a.at - b.at; });
  var key = '';
  for (i = 0; i < out.length && i < 3; i++) key += out[i].label + out[i].at;
  if (ul.getAttribute('data-k') === key) return;
  ul.setAttribute('data-k', key);
  clear(ul);
  for (i = 0; i < out.length && i < 3; i++) {
    var p = TM.parts(out[i].at), li = el('li');
    li.appendChild(el('b', '', (CFG.months ? CFG.months[p.m - 1].slice(0, 3) + ' ' + p.d : p.m + '/' + p.d) + ' ' + pad2(p.h) + ':' + pad2(p.mi)));
    li.appendChild(el('span', '', ' ' + out[i].label));
    ul.appendChild(li);
  }
}

/* ---------------------------------------------------------------- North Pole Operations */

/*
 * A playful simulation, labelled as one on screen. Progress runs from the configured departure to
 * the configured arrival (local time), along a fictional route on an original map. No real
 * location is used: "next stop" is the general area the family typed ("Your neighborhood").
 */
function journey() {
  var e = exp(), n = e.northpole || {}, l = localNow();
  if (CUR.demo) {
    var k = clamp(CUR.demoT / CUR.demoLen, 0, 1);
    if (CUR.demoScene === 'arrival') k = clamp(0.86 + CUR.demoT / CUR.demoLen * 0.2, 0, 1.05);
    return { k: k, left: Math.max(0, (1 - k) * 4.2 * TM.HOUR), done: k >= 1, before: false };
  }
  var arr = TM.occurrence(n.arrival || '12-25T00:30', l, 8 * TM.HOUR);
  var dep = TM.at(TM.parts(arr).y, TM.parseMD(n.departure || '12-24T18:00'));
  if (dep >= arr) dep = TM.at(TM.parts(arr).y - 1, TM.parseMD(n.departure || '12-24T18:00'));
  var k2 = (l - dep) / Math.max(1, arr - dep);
  return { k: clamp(k2, 0, 1.05), left: Math.max(0, arr - l), done: l >= arr, before: l < dep, dep: dep, arr: arr };
}

SCENES.northpole = function () {
  if (W.HT_WINTER && W.HT_WINTER.pole && CX) return observatoryScene();
  var root, mapC, mapX, rows = {}, logBox, greetBox, eta, rot, logRot, islands = null, mw = 0, mh = 0;
  var route = (CFG.pack && CFG.pack.northpole && CFG.pack.northpole.route) || [];
  function row(table, key, label) {
    var tr = el('div', 'np-row'); tr.appendChild(el('span', 'np-k', label)); var v = el('b', 'np-v', '...'); tr.appendChild(v); table.appendChild(tr); rows[key] = v; return v;
  }
  function pointAt(k) {
    if (route.length < 2) return { x: 0.5, y: 0.5, i: 0 };
    var segs = route.length - 1, f = clamp(k, 0, 1) * segs, i = Math.min(segs - 1, Math.floor(f)), u = f - i;
    return { x: lerp(route[i].x, route[i + 1].x, u), y: lerp(route[i].y, route[i + 1].y, u), i: i + (u > 0.5 ? 1 : 0) };
  }
  function drawMap(t) {
    if (!mapX) return;
    var w = mapC.width, h = mapC.height, p = pal(), j = journey(), i;
    if (w !== mw || h !== mh || !islands) { mw = w; mh = h; islands = makeIslands(w, h); }
    mapX.fillStyle = '#04241a'; mapX.fillRect(0, 0, w, h);
    mapX.strokeStyle = rgba(p.accent, 0.08); mapX.lineWidth = 1; mapX.beginPath();
    for (i = 1; i < 10; i++) { mapX.moveTo(i * w / 10, 0); mapX.lineTo(i * w / 10, h); mapX.moveTo(0, i * h / 10); mapX.lineTo(w, i * h / 10); }
    mapX.stroke();
    for (i = 0; i < islands.length; i++) {
      var is = islands[i];
      mapX.fillStyle = i === 0 ? '#e6f4ee' : rgba(p.accent, 0.22); mapX.strokeStyle = rgba(p.accent, 0.6); mapX.lineWidth = 1.5;
      mapX.beginPath();
      for (var q = 0; q < is.length; q++) { if (q) mapX.lineTo(is[q][0], is[q][1]); else mapX.moveTo(is[q][0], is[q][1]); }
      mapX.closePath(); mapX.fill(); mapX.stroke();
    }
    // The route: flown part bright, the rest dashed.
    var here = pointAt(j.k);
    mapX.lineWidth = Math.max(2, w / 300);
    mapX.strokeStyle = rgba(p.light, 0.9); mapX.beginPath(); mapX.moveTo(route[0].x * w, route[0].y * h);
    var segs = route.length - 1, f = clamp(j.k, 0, 1) * segs;
    for (i = 1; i < route.length && i <= f; i++) mapX.lineTo(route[i].x * w, route[i].y * h);
    mapX.lineTo(here.x * w, here.y * h); mapX.stroke();
    if (mapX.setLineDash) mapX.setLineDash([6, 8]);
    mapX.strokeStyle = rgba(p.accent, 0.5); mapX.beginPath(); mapX.moveTo(here.x * w, here.y * h);
    for (i = Math.ceil(f + 0.0001); i < route.length; i++) mapX.lineTo(route[i].x * w, route[i].y * h);
    mapX.stroke(); if (mapX.setLineDash) mapX.setLineDash([]);
    for (i = 0; i < route.length; i++) {
      mapX.fillStyle = i <= f ? p.light : rgba(p.accent, 0.8);
      mapX.beginPath(); mapX.arc(route[i].x * w, route[i].y * h, Math.max(3, w / 160), 0, 6.2832); mapX.fill();
      if (i === route.length - 1 || i === 0) {
        var lab = i === route.length - 1 ? (exp().northpole && exp().northpole.region) || route[i].name : route[i].name, fs = Math.max(11, Math.round(w / 46));
        mapX.font = 'bold ' + fs + 'px monospace'; mapX.lineWidth = Math.max(3, fs / 4); mapX.strokeStyle = 'rgba(0,20,12,0.85)';
        var lx = Math.min(route[i].x * w + 12, w - mapX.measureText(lab).width - 6), ly = i === 0 ? route[i].y * h + fs * 1.9 : route[i].y * h - 10;
        mapX.strokeText(lab, lx, ly); mapX.fillStyle = p.light; mapX.fillText(lab, lx, ly);
      }
    }
    // Radar sweep around the sleigh.
    var sx = here.x * w, sy = here.y * h, rr = Math.min(w, h) * 0.22, ang = Q.fps ? t * 1.6 : 0.8;
    mapX.strokeStyle = rgba(p.accent, 0.35); mapX.lineWidth = 1;
    for (i = 1; i <= 3; i++) { mapX.beginPath(); mapX.arc(sx, sy, rr * i / 3, 0, 6.2832); mapX.stroke(); }
    for (i = 0; i < 24; i++) {
      var a0 = ang - i * 0.04;
      mapX.fillStyle = rgba(p.accent, 0.22 * (1 - i / 24));
      mapX.beginPath(); mapX.moveTo(sx, sy); mapX.arc(sx, sy, rr, a0 - 0.04, a0); mapX.closePath(); mapX.fill();
    }
    // The sleigh: a glowing, gently pulsing marker with a little sleigh on it.
    var u = Math.max(10, Math.min(w, h) / 34), pulse = Q.fps ? 1 + 0.25 * Math.sin(t * 3) : 1;
    mapX.globalAlpha = 0.9; mapX.drawImage(glowSprite(p.light, 64), sx - u * 2.4 * pulse, sy - u * 2.4 * pulse, u * 4.8 * pulse, u * 4.8 * pulse); mapX.globalAlpha = 1;
    mapX.strokeStyle = p.light; mapX.lineWidth = 2; mapX.beginPath(); mapX.arc(sx, sy, u * 1.3 * pulse, 0, 6.2832); mapX.stroke();
    mapX.fillStyle = p.accent2; mapX.beginPath();
    mapX.moveTo(sx - u, sy + u * 0.35); mapX.lineTo(sx + u * 0.9, sy + u * 0.35); mapX.quadraticCurveTo(sx + u * 1.2, sy + u * 0.3, sx + u * 1.1, sy - u * 0.25);
    mapX.lineTo(sx + u * 0.6, sy - u * 0.05); mapX.lineTo(sx - u * 0.55, sy - u * 0.05); mapX.lineTo(sx - u * 0.75, sy - u * 0.5); mapX.lineTo(sx - u, sy - u * 0.45); mapX.closePath(); mapX.fill();
    mapX.strokeStyle = p.accent; mapX.lineWidth = Math.max(1.5, u / 6); mapX.beginPath(); mapX.moveTo(sx - u * 1.1, sy + u * 0.62); mapX.lineTo(sx + u * 1.05, sy + u * 0.62); mapX.quadraticCurveTo(sx + u * 1.35, sy + u * 0.6, sx + u * 1.3, sy + u * 0.3); mapX.stroke();
  }
  function makeIslands(w, h) {
    var r = rng(77), out = [], i, k;
    var cap = []; for (k = 0; k <= 16; k++) { var a = Math.PI + k / 16 * Math.PI; cap.push([w * 0.5 + Math.cos(a) * w * 0.16 * (0.85 + r() * 0.2), h * 0.0 - Math.sin(a) * h * 0.11 * (0.85 + r() * 0.3)]); }
    out.push(cap);
    for (i = 1; i < route.length; i++) {
      var cx = route[i].x * w, cy = route[i].y * h, rr0 = Math.min(w, h) * (0.06 + r() * 0.035), rx = rr0 * (1.1 + r() * 0.4), ry = rr0 * (0.8 + r() * 0.3), pts = [];
      for (k = 0; k < 14; k++) { var aa = k / 14 * 6.2832, m = 0.78 + r() * 0.36; pts.push([cx + Math.cos(aa) * rx * m, cy + Math.sin(aa) * ry * m]); }
      out.push(pts);
    }
    return out;
  }
  function fit() {
    if (!mapC) return;
    var b = mapC.parentNode, w = b.clientWidth || 600, h = b.clientHeight || 400, dpr = Math.min(1.5, W.devicePixelRatio || 1);
    mapC.width = Math.round(w * dpr); mapC.height = Math.round(h * dpr); mapC.style.width = w + 'px'; mapC.style.height = h + 'px';
    islands = null;
  }
  return {
    bg: function () { return new NorthPoleBg(); },
    mount: function (r) {
      root = el('div', 'scene s-np');
      var hd = el('div', 'hd');
      hd.appendChild(el('div', 'hd-title np-title', str('np_title')));
      hd.appendChild(el('div', 'badge', str('np_simulated')));
      if (CUR.demo) hd.appendChild(el('div', 'badge', str('demo')));
      root.appendChild(hd);
      var main = el('div', 'main np');
      var mapBox = el('div', 'np-map term');
      mapC = D.createElement('canvas'); mapBox.appendChild(mapC);
      try { mapX = mapC.getContext('2d'); } catch (e) { mapX = null; }
      main.appendChild(mapBox);
      var side = el('div', 'np-side');
      var tbl = el('div', 'term np-table');
      row(tbl, 'sleigh', str('np_sleigh')); row(tbl, 'reindeer', str('np_reindeer')); row(tbl, 'cookies', str('np_cookies'));
      row(tbl, 'presents', str('np_presents')); row(tbl, 'next', str('np_next'));
      side.appendChild(tbl);
      var etaBox = el('div', 'term np-eta'); etaBox.appendChild(el('div', 'np-k', str('np_eta'))); eta = el('div', 'np-big', '--:--:--'); etaBox.appendChild(eta);
      side.appendChild(etaBox);
      var stats = el('div', 'term np-stats');
      row(stats, 'delivered', str('np_delivered')); row(stats, 'eaten', str('np_eaten')); row(stats, 'energy', str('np_energy')); row(stats, 'weather', str('np_weather'));
      side.appendChild(stats);
      main.appendChild(side);
      root.appendChild(main);
      var foot = el('div', 'np-foot term');
      logBox = el('div', 'np-log'); greetBox = el('div', 'np-greet');
      foot.appendChild(logBox); foot.appendChild(greetBox);
      root.appendChild(foot);
      r.appendChild(root);
      later(fit, 50);
      on(W, 'resize', fit);
      var logs = ((CFG.pack && CFG.pack.northpole && CFG.pack.northpole.log) || []).slice();
      logRot = new Rotator(logBox, logs, function (s) { return el('div', 'card np-line', '> ' + s); }, 6); logRot.start();
      rot = new Rotator(greetBox, (CFG.pack && CFG.pack.greetings) || [], function (g) { return el('div', 'card np-line', g.text + ' (' + g.lang + ')'); }, 5); rot.start();
      TICKERS.push(function (t) { drawMap(t); });
      this.second();
    },
    second: function () {
      var j = journey(), e = exp(), n = e.northpole || {}, k = clamp(j.k, 0, 1), np = (CFG.pack && CFG.pack.northpole) || {};
      var total = np.presents_total || 1e9, stopIdx = pointAt(k).i;
      setText(rows.sleigh, j.before ? str('np_status_preflight') : (j.done ? str('np_status_landed') : (k > 0.88 ? str('np_status_approach') : str('np_status_flight'))));
      setText(rows.reindeer, k > 0.95 ? str('np_excellent') : str('np_nominal'));
      setText(rows.cookies, k > 0.75 ? str('np_critical') : (k > 0.4 ? str('np_low') : str('np_full')));
      setText(rows.presents, Math.round((1 - k) * 100) + '%');
      setText(rows.next, j.done ? '-' : (k > 0.88 || stopIdx >= route.length - 1 ? (n.region || str('np_next')) : (route[Math.min(route.length - 1, stopIdx + 1)] || {}).name || ''));
      var c = TM.countdown(j.left, 0);
      setText(eta, j.done ? str('np_arriving') : pad2(c.d * 24 + c.h) + ':' + pad2(c.m) + ':' + pad2(c.s));
      setText(rows.delivered, num(total * k));
      setText(rows.eaten, num(total * k / 3.2));
      setText(rows.energy, Math.round(100 - k * 37) + '%');
      var wl = np.weather || [''];
      setText(rows.weather, wl[Math.floor(k * wl.length * 0.999)] || '');
      if (!Q.fps) drawMap(0);
    },
    update: function () { this.second(); },
    unmount: function () { if (rot) rot.stop(); if (logRot) logRot.stop(); off(W, 'resize', fit); }
  };
};

/* ---------------------------------------------------------------- Christmas morning */

/*
 * Night -> North Pole connection -> checklist -> DELIVERY SUCCESSFUL -> celebration -> greeting ->
 * photos and messages. Anchored to when the morning began on this screen's schedule (the timeline
 * entry's start, an override, or a replay from the dashboard), so a screen that reloads at 8:30
 * goes straight to the greeting instead of replaying the whole sequence; "Replay" plays it again.
 */
SCENES.morning = function (anchor) {
  var root, phase = '', box, lines, celebrated = false, settled = null, list = [];
  function dur() { return CUR.demo ? CUR.demoLen : Math.max(20, (exp().morning && exp().morning.duration_s) || 75) * 1000; }
  function elapsed() {
    if (CUR.demo) return CUR.demoT + (CUR.demoScene === 'reveal' ? dur() * 0.72 : 0);
    var m = exp().morning || {}, a = Math.max(anchor || 0, m.replay_at || 0);
    return a ? now() - a : dur() + 1;
  }
  function checklist() {
    var m = exp().morning || {}, out = [], c = m.checklist || [], h = m.humor || [], j = 0;
    for (var i = 0; i < c.length; i++) {
      out.push({ ok: true, text: c[i] });
      if (h.length && (i === 2 || i === 4) && j < h.length) out.push({ ok: false, text: h[j++] });
    }
    return out;
  }
  function set(p) {
    if (phase === p) return false;
    // Leaving the settled view (a replay starts again at night): stop its rotators, allow confetti again.
    if (settled && p !== 'settled') { settled[0].stop(); settled[1].stop(); settled = null; }
    if (p === 'night') celebrated = false;
    // Night, connection, checklist and success share the night sky; the celebration brings the theme.
    if ((p === 'night' || p === 'connect' || p === 'check' || p === 'success') && !(BG.current instanceof NightBg)) setBackground(new NightBg());
    phase = p; list = checklist(); clear(box); return true;
  }
  function render() {
    var d = dur(), t = elapsed(), k = t / d, m = exp().morning || {}, i;
    if (Q.still && k < 1) k = 0.7;   // reduced motion: the finished checklist, no flashing, then the greeting
    if (k < 0.1) {
      if (set('night')) { box.appendChild(el('div', 'm-quiet', 'Christmas Eve...')); }
    } else if (k < 0.25) {
      if (set('connect')) {
        box.appendChild(el('div', 'm-title', m.title || str('morning_title')));
        lines = el('div', 'm-lines term'); box.appendChild(lines);
        lines.appendChild(el('div', 'm-line', str('morning_connecting')));
        var bar = el('div', 'm-bar'); bar.appendChild(el('i')); box.appendChild(bar);
      }
      var b = box.querySelector && box.querySelector('.m-bar i'); if (b) b.style.width = Math.round(clamp((k - 0.1) / 0.15, 0, 1) * 100) + '%';
      if (k > 0.2 && lines && lines.children.length < 2) lines.appendChild(el('div', 'm-line ok', str('morning_connected')));
    } else if (k < 0.7) {
      if (set('check')) { box.appendChild(el('div', 'm-title', m.title || str('morning_title'))); lines = el('div', 'm-lines term'); box.appendChild(lines); }
      var shown = Math.min(list.length, Math.floor((k - 0.25) / 0.45 * (list.length + 1)));
      while (lines.children.length < shown) {
        var it = list[lines.children.length], ln = el('div', 'm-line' + (it.ok ? ' ok' : ' warn'));
        ln.appendChild(el('b', '', it.ok ? '[OK] ' : '[INFO] ')); ln.appendChild(D.createTextNode(it.text));
        lines.appendChild(ln);
      }
    } else if (k < 0.8) {
      if (set('success')) {
        box.appendChild(el('div', 'm-title', m.title || str('morning_title')));
        var l2 = el('div', 'm-lines term'); for (i = 0; i < list.length; i++) { var ok = el('div', 'm-line' + (list[i].ok ? ' ok' : ' warn')); ok.appendChild(el('b', '', list[i].ok ? '[OK] ' : '[INFO] ')); ok.appendChild(D.createTextNode(list[i].text)); l2.appendChild(ok); }
        box.appendChild(l2);
        box.appendChild(el('div', 'm-success', str('morning_success')));
      }
    } else if (k < 1.0 || CUR.demo) {
      if (set('celebrate')) {
        if (!celebrated && !Q.still) { setBackground(new Celebrate(backgroundFor(themeRenderer().renderer))); celebrated = true; }
        else setBackground(backgroundFor(themeRenderer().renderer));
        box.appendChild(el('div', 'merry huge', greeting()));
        if (m.subgreeting) box.appendChild(el('div', 'sub', m.subgreeting));
        if (household()) box.appendChild(el('div', 'sub muted', str('from_household', { name: household() })));
      }
    } else if (set('settled')) {
      setBackground(backgroundFor(themeRenderer().renderer));
      var hd = el('div', 'm-settled');
      hd.appendChild(el('div', 'merry', greeting()));
      box.appendChild(hd);
      var grid = el('div', 'dash n2 m-grid');
      var a = el('div', 'tile'), b2 = el('div', 'tile');
      grid.appendChild(a); grid.appendChild(b2); box.appendChild(grid);
      var pr = new Rotator(a, photos(), function (p) { return polaroid(p, true); }, 8); pr.start();
      var mr = new Rotator(b2, messages(), messageCard, 9); mr.start();
      settled = [pr, mr, a, b2, grid];
      fitSettled();
    }
  }
  // Photos and messages side by side; whichever is empty steps aside; both empty: the greeting alone.
  function fitSettled() {
    var hasP = photos().length > 0, hasM = messages().length > 0;
    settled[2].style.display = hasP ? '' : 'none';
    settled[3].style.display = hasM ? '' : 'none';
    settled[4].className = 'dash m-grid ' + (hasP && hasM ? 'n2' : 'n1');
  }
  function greeting() {
    var m = exp().morning || {}, g = m.greeting || str('merry_christmas');
    return namesLine() ? g.replace(/!?$/, ', ' + namesLine() + '!') : g;
  }
  return {
    bg: function () { return new NightBg(); },
    mount: function (r) { root = el('div', 'scene s-morning'); box = el('div', 'main center'); root.appendChild(box); r.appendChild(root); render(); },
    second: render,
    update: function () { if (settled) { settled[0].set(photos()); settled[1].set(messages()); fitSettled(); } },
    unmount: function () { if (settled) { settled[0].stop(); settled[1].stop(); } }
  };
};

/* ---------------------------------------------------------------- demo-only scenes */

SCENES.intro = function () {
  return {
    bg: function () { return new Celebrate(backgroundFor(themeRenderer().renderer)); },
    mount: function (r) {
      var root = el('div', 'scene s-intro'), main = el('div', 'main center');
      main.appendChild(el('div', 'intro-t', str('intro_title')));
      main.appendChild(el('div', 'sub', str('intro_sub')));
      main.appendChild(el('div', 'sub muted', str('tagline')));
      root.appendChild(main); r.appendChild(root);
    },
    second: function () {}, update: function () {}, unmount: function () {}
  };
};
SCENES.closing = function () {
  return {
    bg: function () { return new Tree({ pattern: 'twinkle', scale: 0.72 }); },
    mount: function (r) {
      var root = el('div', 'scene s-closing'), main = el('div', 'main bottom');
      main.appendChild(el('div', 'merry', str('closing')));
      main.appendChild(el('div', 'sub', str('closing_sub')));
      root.appendChild(main); r.appendChild(root);
    },
    second: function () {}, update: function () {}, unmount: function () {}
  };
};

/* ---------------------------------------------------------------- audio (silent unless chosen) */
// Only a compatible fullscreen player adds this fragment. Older players,
// standalone widgets and zones retain their own audio and retry behaviour.
function playerSound(scene) {
  if (CFG.preview || W.parent === W || !/(?:#|&)st-holiday-v1=1(?:&|$)/.test(W.location.hash)) return false;
  var opts = CFG.opts, local = opts.audio_url || '', radio = opts.radio_url || '';
  var stop = scene === 'unavailable' || opts.audio_muted;
  var legacy = local && (!/^\/uploads\/content\/[a-zA-Z0-9_.-]+$/.test(local) || local.indexOf('..') >= 0);
  var mode = stop || legacy ? 'stop' : (radio || local ? 'play' : 'inherit');
  W.parent.postMessage({ type: 'st-holiday-audio-v1', mode: mode,
    radio: radio, local: legacy ? '' : local, volume: opts.volume }, '*');
  return !legacy || stop;
}

/*
 * Music or crackle for the fireplace: the operator's own content item (lib/render.js resolves it and
 * leaves audio_url empty when it is muted, at volume 0 or not set, so nothing is requested then).
 * One element at a time, looping, at the chosen volume. When the browser refuses to start sound
 * without a gesture, it stays silent and tries again on the first tap or key (players allow
 * autoplay). Stopping detaches the source without pointing it anywhere else.
 */
function startAudio() {
  if (R.audio || R.reconnect || R.radioExhausted || R.dead) return;
  stopAudio();
  var live = !R.useLocal && CFG.opts.radio_url;
  if ((!live && !CFG.opts.audio_url) || CFG.preview || !W.Audio || R.reconnect) return;
  var vol = clamp(Number(CFG.opts.volume), 0, 1);
  if (!(vol > 0)) return;
  try {
    var a = new W.Audio(); a.loop = !live; a.preload = 'auto'; a.volume = vol;
    R.audio = a;
    var failed;
    if (live) {
      failed = function () {
        if (R.audio !== a || R.dead) return;
        var tries = R.radioAttempts || 0;
        stopAudio();
        if (CFG.opts.audio_url) { R.useLocal = true; startAudio(); return; }
        if (tries >= 2) { R.radioExhausted = true; return; }
        R.radioAttempts = tries + 1;
        R.reconnect = later(function () { R.reconnect = null; startAudio(); }, 5000 * (tries + 1));
      };
      a.onerror = a.onended = failed;
      a.onplaying = function () {
        if (R.audio !== a) return;
        R.radioAttempts = 0;
        if (R.bufferWatch) cancel(R.bufferWatch);
        R.bufferWatch = null;
      };
      a.onwaiting = function () {
        if (R.audio === a && !R.bufferWatch) R.bufferWatch = later(failed, 20000);
      };
      a.onwaiting();
    }
    // security-ok(url-sink): fixed HTTPS station chosen by render.js or validated library content.
    a.src = live || CFG.opts.audio_url;
    var retry = function () {
      if (R.audio !== a) return;
      try { var p2 = a.play(); if (p2 && p2['catch']) p2['catch'](function () { /* still refused */ }); } catch (e) { /* */ }
    };
    var pr = a.play();
    if (pr && pr['catch']) pr['catch'](function (err) {
      // Autoplay refused: silent until someone touches the screen or presses a key.
      if (R.audio !== a) return;
      if (live && err && err.name !== 'NotAllowedError') { failed(); return; }
      if (R.bufferWatch) cancel(R.bufferWatch);
      R.bufferWatch = null;
      R.audioRetry = retry;
      on(D, 'pointerdown', retry); on(D, 'touchstart', retry); on(D, 'keydown', retry);
    });
  } catch (e) { stopAudio(); }
}
function stopAudio() {
  if (R.reconnect) cancel(R.reconnect);
  if (R.bufferWatch) cancel(R.bufferWatch);
  R.reconnect = R.bufferWatch = null;
  var a = R.audio, fn = R.audioRetry;
  R.audio = null; R.audioRetry = null;
  if (fn) {
    var keep = [];
    for (var i = 0; i < R.listeners.length; i++) {
      var l = R.listeners[i];
      if (l[2] === fn) { try { l[0].removeEventListener(l[1], fn, false); } catch (e) { /* */ } } else keep.push(l);
    }
    R.listeners = keep;
  }
  if (!a) return;
  a.onerror = a.onended = a.onplaying = a.onwaiting = null;
  try { a.pause(); a.removeAttribute('src'); a.load(); } catch (e) { /* */ }
}

/* ---------------------------------------------------------------- the controller */

function desired() {
  if (NET.revoked && !CFG.preview) return { scene: 'unavailable', offNetwork: NET.offNetwork, key: NET.offNetwork ? 'unavailable|network' : 'unavailable' };
  var e = exp(), forced = CFG.scene && CFG.scene !== 'auto' ? CFG.scene : null;
  var a = forced ? { scene: forced, theme: null, since: null, sections: null } : TM.activeScene(e, now(), offsetMin());
  if (forced === 'demo' || a.scene === 'demo') {
    var seq = (CFG.pack && CFG.pack.demo && CFG.pack.demo.sequence) || [];
    // A standalone demo runs on this player's own clock from when the page started (both ends of the
    // subtraction on the same clock); a hosted demo follows the server's clock.
    var pos = forced === 'demo' && (!e.demo || e.demo.state === 'stopped') ? new Date().getTime() - (CFG.demo_epoch || LOOP.t0) : TM.demoPosition(e.demo, now());
    var st = TM.demoStep(seq, pos);
    if (!st) return { scene: 'countdown', key: 'countdown' };
    return { scene: st.step.scene, demo: true, demoT: st.t, demoLen: st.length, key: 'demo|' + st.step.id + '|' + st.loop, paused: e.demo && e.demo.state === 'paused' };
  }
  // The activities scene with a trivia game on is the trivia scene (one header, its own timer bar).
  if (a.scene === 'activities' && e.activity && e.activity.kind === 'trivia') return { scene: 'trivia', key: 'activities-trivia|' + (a.since || '') };
  var sections = a.sections || CFG.opts.sections || e.sections || ['clock', 'countdown', 'messages', 'photos'];
  return { scene: a.scene, theme: a.theme, since: a.since, sections: sections, key: a.scene + '|' + (a.theme || '') + '|' + (a.scene === 'dashboard' ? sections.join(',') : '') + '|' + (a.since || '') };
}

function build(d) {
  var name = d.scene;
  if (name === 'unavailable') return { bg: function () { return backgroundFor('classic'); }, mount: function (r) { var s = el('div', 'scene'), m = el('div', 'main center'); m.appendChild(el('div', 'sub muted', str(d.offNetwork ? 'off_network' : 'unavailable'))); s.appendChild(m); r.appendChild(s); }, second: function () {}, update: function () {}, unmount: function () {} };
  if (name === 'arrival') return SCENES.northpole();
  if (name === 'delivery') return SCENES.morning(0);
  if (name === 'reveal') return SCENES.morning(0);
  if (name === 'dashboard') return SCENES.dashboard(d.sections);
  if (name === 'morning') return SCENES.morning(d.since || 0);
  var f = SCENES[name] || SCENES.countdown;
  return f();
}

// Only settings consumed at mount belong here. Feed counters, timers and games
// keep their live state between polls. Widget settings stay as the reversible fallback.
var originalMantel = { count: CFG.opts.count, stitch: CFG.opts.stitch, intensity: CFG.opts.intensity, caption: CFG.opts.caption };
function presentation(d) {
  var e = exp(), m = CFG.opts.use_mantel && e.mantel;
  var fireplace = d.scene === 'fireplace', cabin = fireplace || d.scene === 'countdown';
  return JSON.stringify([e.household, e.greeting, cabin ? m : null,
    d.scene === 'greeting' || d.scene === 'morning' || (fireplace && !CFG.opts.room) ? e.names : null,
    e.guests && e.guests.enabled, e.guests && e.guests.messages, e.qr_revision, e.target_label,
    (d.scene === 'northpole' || d.scene === 'arrival') ? e.northpole : null, d.scene === 'morning' ? e.morning : null]);
}
function swap(d) {
  CUR.presentation = presentation(d);
  var mantel = (CFG.opts.use_mantel && exp().mantel) || originalMantel;
  CFG.opts.count = mantel.count == null ? -1 : mantel.count;
  CFG.opts.stitch = mantel.stitch;
  CFG.opts.intensity = mantel.intensity;
  CFG.opts.caption = mantel.caption;
  var old = CUR.scene, oldRoot = CUR.holder || null;
  // Only the scene on screen fades out; an older one still fading (two swaps in quick succession) goes now.
  for (var k = STAGE.childNodes.length - 1; k >= 0; k--) if (STAGE.childNodes[k] !== oldRoot) STAGE.removeChild(STAGE.childNodes[k]);
  CUR.key = d.key; CUR.name = d.scene; CUR.demo = !!d.demo; CUR.demoT = d.demoT || 0; CUR.demoLen = d.demoLen || 1; CUR.demoScene = d.scene;
  CUR.themeId = d.theme || null;
  if (old) safe(function () { old.unmount(d.scene); }, 'unmount');
  TICKERS = [];
  applyTheme();
  var sc = build(d);
  CUR.scene = sc;
  // Keep one live connection through scheduled scene swaps. Library-only playback
  // on the original whole-experience widget remains confined to the fireplace.
  if (playerSound(d.scene)) stopAudio();
  else if (d.scene === 'unavailable') { stopAudio(); R.radioExhausted = false; R.radioAttempts = 0; R.useLocal = false; }
  else if (CFG.opts.radio_url || d.scene === 'fireplace') startAudio();
  else stopAudio();
  safe(function () { setBackground(sc.bg()); }, 'background');
  var holder = el('div', 'holder' + (Q.still ? '' : ' fade'));
  CUR.holder = holder;
  STAGE.appendChild(holder);
  safe(function () { sc.mount(holder); }, 'mount ' + d.scene);
  if (Q.still) { if (oldRoot) STAGE.removeChild(oldRoot); }
  else {
    later(function () { holder.className = 'holder'; }, 30);
    if (oldRoot) { oldRoot.className += ' fade'; later(function () { if (oldRoot.parentNode && oldRoot !== CUR.holder) oldRoot.parentNode.removeChild(oldRoot); }, 700); }
  }
  requestFrame();
}

function second() {
  var d = desired();
  if (d.key !== CUR.key) swap(d);
  else {
    CUR.demoT = d.demoT || 0;
    if (CUR.scene) safe(function () { CUR.scene.second(); }, 'second');
  }
  if (!Q.fps && TICKERS.length) requestFrame();
}

onFeed(function (f) {
  if (f && f.exp && (f.exp.quality !== CFG._q || f.exp.reduced_motion !== CFG._rm)) { CFG._q = f.exp.quality; CFG._rm = f.exp.reduced_motion; chooseQuality(f.exp.quality); resize(); }
  var d = desired();
  if (d.key !== CUR.key) swap(d);
  // A theme chosen in the dashboard reaches a screen showing the same scene too (a fireplace or
  // countdown widget never changes scene): rebuild it in the new theme.
  else if (CUR.scene && (themeRenderer().id !== CUR.appliedTheme || CUR.presentation !== presentation(d))) swap(d);
  else if (CUR.scene) { if (BG.current && BG.current.refreshNames) BG.current.refreshNames(); CUR.scene.update(f); }
});

/* ---------------------------------------------------------------- start */

(function start() {
  chooseQuality(FEED && FEED.exp ? FEED.exp.quality : 'auto');
  CFG._q = FEED && FEED.exp ? FEED.exp.quality : null;
  resize();
  if (CFG.demo_epoch === undefined) CFG.demo_epoch = new Date().getTime();
  swap(desired());
  every(second, 1000);
  if (!CFG.preview) later(poll, 300);
  W.__HT = { R: R, Q: Q, NET: NET, CUR: CUR, BG: BG, CABIN: CABIN, loopFps: loopFps, teardown: teardown, swap: function (s) { CFG.scene = s; second(); } };
})();
