/*
 * HolidayTinker dashboard page. Runs in the dashboard's plugin frame and talks only to
 * /api/plugins/holidaytinker through ScreenTinker.api (the signed-in session, this workspace).
 *
 * Every value from the server is put on the page with textContent or as an input's value: no
 * innerHTML anywhere. The one HTML document shown (the live preview) goes into a sandboxed
 * iframe's srcdoc, with scripts allowed and no same-origin access.
 */
(function () {
  'use strict';
  var S = window.HT_STR || {};
  var BASE = '/api/plugins/holidaytinker';
  var app = document.getElementById('app');
  var st = null, cur = null, tab = 'overview', role = 'viewer', busy = false, photoUrls = {}, previewOpts = { widget: 'holidaytinker-experience', scene: 'auto', theme: 'inherit', quality: 'inherit', portrait: false };
  var SCENES = ['countdown', 'dashboard', 'fireplace', 'tree', 'photos', 'messages', 'dinner', 'trivia', 'activities', 'memories', 'northpole', 'morning', 'greeting'];
  var SECTIONS = ['clock', 'countdown', 'dinner', 'greeting', 'messages', 'photos', 'activities', 'qr', 'family'];

  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function t(k, vars) { var s = S[k] !== undefined ? S[k] : k; return String(s).replace(/\{(\w+)\}/g, function (m, x) { return vars && vars[x] !== undefined ? vars[x] : m; }); }
  function h(tag, attrs) {
    var e = document.createElement(tag), i, k;
    if (attrs) for (k in attrs) {
      if (!Object.prototype.hasOwnProperty.call(attrs, k) || attrs[k] === undefined || attrs[k] === null || attrs[k] === false) continue;
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else if (k === 'value') e.value = attrs[k];
      else if (k === 'checked') e.checked = !!attrs[k];
      else if (k === 'style') e.setAttribute('style', attrs[k]);
      else e.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
    for (i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(e, x); }); return; }
    e.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  function toast(msg, err) {
    var el = document.getElementById('toast');
    el.textContent = msg; el.className = 'show' + (err ? ' err' : '');
    clearTimeout(toast.t); toast.t = setTimeout(function () { el.className = ''; }, err ? 6000 : 2200);
  }
  function call(method, path, body) {
    return ScreenTinker.api(BASE + path, { method: method, body: body === undefined ? undefined : JSON.stringify(body) }).then(function (r) {
      return r.text().then(function (txt) {
        var j; try { j = JSON.parse(txt); } catch (e) { j = { error: txt }; }
        if (!r.ok) { var err = new Error((j && j.error) || t('err')); err.status = r.status; throw err; }
        return j;
      });
    }, function () { throw new Error(t('offline')); });
  }
  /* A change: send, take the fresh state from the answer, redraw. */
  // before(j), when given, runs after the answer and before the page is drawn again.
  function act(method, path, body, okMsg, before) {
    if (busy) return Promise.resolve();
    busy = true;
    return call(method, path, body).then(function (j) {
      var s = j && j.experiences ? j : (j && j.state) || null;
      if (s) setState(s);
      if (typeof before === 'function') before(j);
      if (okMsg !== false) toast(okMsg || t('saved'));
      return j;
    }).catch(function (e) { toast(e.message, true); throw e; }).then(function (x) { busy = false; draw(); return x; }, function (e) { busy = false; draw(); return Promise.reject(e); }).catch(function () {});
  }
  function setState(s) {
    st = s; role = s.role || 'viewer';
    if (!cur || !s.experiences.some(function (e) { return e.id === cur; })) cur = s.experiences.length ? s.experiences[0].id : null;
  }
  function load() { return call('GET', '/state').then(function (s) { setState(s); draw(); }).catch(function (e) { app.textContent = ''; add(app, h('p', { class: 'pad', text: e.message })); }); }
  function E() { return st && st.experiences.filter(function (e) { return e.id === cur; })[0]; }
  function P() { var e = E(); return st.packs.filter(function (p) { return p.id === (e ? e.pack : 'christmas'); })[0] || st.packs[0]; }
  function canWrite() { return role === 'editor' || role === 'admin'; }
  function ep(path) { return '/experiences/' + encodeURIComponent(cur) + path; }
  function lines(v) { return String(v || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean); }
  function field(label, input, hint) { return h('div', null, h('label', { text: label }), input, hint ? h('div', { class: 'hint', text: hint }) : null); }
  function input(value, attrs) { var a = attrs || {}; a.value = value === undefined || value === null ? '' : value; a.type = a.type || 'text'; return h('input', a); }
  function select(value, options, attrs) {
    var s = h('select', attrs || {});
    options.forEach(function (o) { var v = typeof o === 'object' ? o.value : o, l = typeof o === 'object' ? o.label : o; var op = h('option', { value: v, text: l }); if (String(v) === String(value)) op.selected = true; s.appendChild(op); });
    return s;
  }
  function checkbox(on, label, attrs) { var a = attrs || {}; a.type = 'checkbox'; a.checked = !!on; var i = h('input', a); return h('label', { class: 'check' }, i, h('span', { text: label })); }
  function btn(label, onclick, cls, extra) { var a = { class: 'btn ' + (cls || ''), type: 'button', onclick: onclick }; if (extra) for (var k in extra) a[k] = extra[k]; if (!canWrite() && cls !== 'ro') a.disabled = true; return h('button', a, label); }
  function sceneOpts(withAuto) {
    var o = SCENES.map(function (s) { return { value: s, label: t('sc_' + s) }; });
    return withAuto ? [{ value: 'auto', label: 'Follow the schedule' }, { value: 'demo', label: t('sc_demo') }].concat(o) : o;
  }
  function timezones(selected) {
    var list = zoneList().slice();
    if (list.indexOf('UTC') < 0) list.unshift('UTC');
    if (selected && list.indexOf(selected) < 0) list.unshift(selected);
    return list;
  }
  function zoneList() {
    try { if (Intl.supportedValuesOf) return Intl.supportedValuesOf('timeZone'); } catch (e) { /* older browsers */ }
    return ['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Asia/Tokyo', 'Australia/Sydney'];
  }
  function fmtMs(ms, tz) { try { return new Date(ms).toLocaleString(undefined, { timeZone: tz, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return new Date(ms).toLocaleString(); } }

  /* ---------------------------------------------------------------- first-run wizard */

  var wiz = { step: 1, household: '', timezone: '', target: '12-25T00:00', theme: 'classic', guests: false, base_url: location.origin };
  function drawWizard() {
    var total = 5, p = st.packs[0];
    if (!wiz.timezone) { try { wiz.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { wiz.timezone = 'UTC'; } }
    var steps = h('div', { class: 'steps' }); for (var i = 1; i <= total; i++) steps.appendChild(h('i', { class: i <= wiz.step ? 'on' : '' }));
    var body;
    if (wiz.step === 1) body = field(t('wiz_name'), input(wiz.household, { maxlength: 60, oninput: function (e) { wiz.household = e.target.value; }, placeholder: 'The Evergreen Family', autofocus: true }), t('wiz_name_hint'));
    if (wiz.step === 2) body = h('div', null,
      field(t('wiz_tz'), select(wiz.timezone, timezones(wiz.timezone), { onchange: function (e) { wiz.timezone = e.target.value; } })),
      field(t('wiz_date'), h('div', { class: 'row' },
        h('div', { style: 'flex:1' }, input(wiz.target.slice(0, 5), { maxlength: 5, 'aria-label': 'Month-day', oninput: function (e) { wiz.target = e.target.value + wiz.target.slice(5); } })),
        h('div', { style: 'flex:1' }, input(wiz.target.slice(6), { type: 'time', 'aria-label': 'Time', oninput: function (e) { wiz.target = wiz.target.slice(0, 6) + e.target.value; } }))), t('wiz_date_hint')));
    if (wiz.step === 3) body = h('div', null, h('label', { text: t('wiz_theme') }), themePicker(p, wiz.theme, function (id) { wiz.theme = id; draw(); }));
    if (wiz.step === 4) body = h('div', null, h('label', { text: t('wiz_guests') }),
      h('div', { class: 'btns' }, btn(t('yes'), function () { wiz.guests = true; draw(); }, wiz.guests ? 'primary' : ''), btn(t('no'), function () { wiz.guests = false; draw(); }, !wiz.guests ? 'primary' : '')),
      h('div', { class: 'hint', text: t('wiz_guests_hint') }));
    if (wiz.step === 5) body = field(t('wiz_address'), input(wiz.base_url, { type: 'url', oninput: function (e) { wiz.base_url = e.target.value; } }), t('wiz_address_hint'));
    var nav = h('div', { class: 'btns' },
      wiz.step > 1 ? btn(t('back'), function () { wiz.step--; draw(); }) : null,
      wiz.step < total ? btn(t('next'), function () { wiz.step++; draw(); }, 'primary') : btn(t('wiz_done'), function () {
        act('POST', '/setup', { name: p.edition || 'Christmas', household: wiz.household, timezone: wiz.timezone, target: wiz.target, theme: wiz.theme, guests: wiz.guests, base_url: wiz.base_url }, t('saved'));
      }, 'primary'));
    return h('div', { class: 'wizard card' }, h('h2', { text: t('wiz_title') }), h('div', { class: 'muted small', text: t('wiz_step', { n: wiz.step, total: total }) }), steps, body, nav,
      !canWrite() ? h('div', { class: 'notice', text: t('viewer_note') }) : null);
  }

  function themePicker(p, value, onPick) {
    return h('div', { class: 'themes' }, p.themes.map(function (th) {
      var sw = h('div', { class: 'swatch' }); ['bg', 'bg2', 'accent', 'accent2', 'light'].forEach(function (k) { sw.appendChild(h('i', { style: 'background:' + th.palette[k] })); });
      return h('button', { class: 'theme' + (th.id === value ? ' on' : ''), type: 'button', 'aria-pressed': th.id === value ? 'true' : 'false', onclick: function () { onPick(th.id); } },
        sw, h('b', { text: th.name }), h('div', { class: 'small muted', text: th.description }));
    }));
  }

  /* ---------------------------------------------------------------- shell */

  var TABS = ['overview', 'experiences', 'christmas', 'guests', 'activities', 'photos', 'messages', 'schedule', 'designer', 'moderation', 'memories', 'settings'];
  function draw() {
    if (!st) return;
    var keep = document.activeElement && document.activeElement.id;
    app.textContent = '';
    if (!st.experiences.length) { add(app, drawWizard()); return; }
    var e = E();
    var pending = st.messages.filter(function (m) { return m.status === 'pending'; }).length;
    var top = h('div', { class: 'top' },
      h('div', { class: 'brand' }, h('div', { class: 'logo', 'aria-hidden': 'true', text: '❄' }), h('div', null, h('h1', { text: t('title') }), h('small', { text: t('tagline') }))),
      h('span', { class: 'pill warn', text: t('experimental') }), h('div', { class: 'grow' }),
      st.experiences.length > 1 ? select(cur, st.experiences.map(function (x) { return { value: x.id, label: x.name }; }), { 'aria-label': t('tab_experiences'), onchange: function (ev) { cur = ev.target.value; draw(); } }) : h('b', { text: e.name }),
      h('span', { class: 'pill ' + (e.enabled ? 'ok' : 'bad'), text: e.enabled ? t('enabled') : t('disabled') }));
    var tabs = h('div', { class: 'tabs', role: 'tablist' }, TABS.map(function (k) {
      return h('button', { role: 'tab', 'aria-selected': tab === k ? 'true' : 'false', class: tab === k ? 'on' : '', onclick: function () { tab = k; draw(); } },
        t('tab_' + k), k === 'moderation' && pending ? h('span', { class: 'count', text: String(pending) }) : null);
    }));
    var main = h('main', { role: 'tabpanel' });
    if (!canWrite()) main.appendChild(h('div', { class: 'notice', text: t('viewer_note') }));
    var views = { overview: vOverview, experiences: vExperiences, christmas: vChristmas, guests: vGuests, activities: vActivities, photos: vPhotos, messages: vMessages,
      schedule: vSchedule, designer: vDesigner, moderation: vModeration, memories: vMemories, settings: vSettings };
    try { add(main, views[tab](e)); } catch (err) { main.appendChild(h('p', { text: t('err') + ': ' + err.message })); }
    add(app, [top, tabs, main]);
    if (keep && document.getElementById(keep)) document.getElementById(keep).focus();
  }

  /* ---------------------------------------------------------------- overview */

  function vOverview(e) {
    var n = e.now || {}, ovScene = { v: 'fireplace' }, ovFor = { v: '60' };
    var srcText = { timeline: t('source_timeline'), override: t('source_override'), 'default': t('source_default'), demo: t('source_demo') }[n.source] || '';
    var nowCard = h('div', { class: 'card' }, h('h2', { text: t('on_screen_now') }),
      h('div', { class: 'now' }, h('span', { class: 'big', text: t('sc_' + n.scene) }), h('span', { class: 'pill', text: srcText }),
        n.until ? h('span', { class: 'muted', text: t('until_word') + ' ' + fmtMs(n.until, e.timezone) }) : null),
      h('h3', { text: t('override_title') }),
      h('div', { class: 'row' },
        h('div', { style: 'flex:2;min-width:180px' }, select(ovScene.v, sceneOpts(false), { 'aria-label': t('scene'), onchange: function (ev) { ovScene.v = ev.target.value; } })),
        h('div', { style: 'flex:1;min-width:150px' }, select(ovFor.v, [{ value: '30', label: t('minutes_30') }, { value: '60', label: t('hour_1') }, { value: '180', label: t('hour_3') }, { value: 'none', label: t('until_cleared') }], { 'aria-label': t('override_for'), onchange: function (ev) { ovFor.v = ev.target.value; } })),
        btn(t('override_set'), function () { act('POST', ep('/override'), { scene: ovScene.v, minutes: ovFor.v === 'none' ? null : Number(ovFor.v) }); }, 'primary'),
        e.override ? btn(t('override_clear'), function () { act('POST', ep('/override'), { clear: true }); }) : null),
      h('div', { class: 'btns' },
        btn(t('morning_replay'), function () { act('POST', ep('/morning/replay')); }),
        btn(t('dinner_ready'), function () { act('POST', ep('/dinner'), { state: 'ready' }); }, e.dinner.state === 'ready' ? 'primary' : ''),
        btn(t('dinner_later'), function () { act('POST', ep('/dinner'), { state: 'later' }); }, e.dinner.state === 'later' ? 'primary' : ''),
        btn(t('dinner_auto'), function () { act('POST', ep('/dinner'), { state: 'auto' }); }, e.dinner.state === 'auto' ? 'primary' : '')));
    var d = e.demo || {};
    var demoCard = h('div', { class: 'card' }, h('h2', { text: t('demo_title') }), h('p', { class: 'muted', text: t('demo_hint') }),
      h('div', { class: 'btns' },
        d.state === 'stopped' ? btn(t('demo_start'), function () { act('POST', ep('/demo'), { action: 'start' }); }, 'primary') : null,
        d.state === 'running' ? btn(t('demo_pause'), function () { act('POST', ep('/demo'), { action: 'pause' }); }) : null,
        d.state === 'paused' ? btn(t('demo_resume'), function () { act('POST', ep('/demo'), { action: 'resume' }); }, 'primary') : null,
        d.state !== 'stopped' ? [btn(t('demo_prev'), function () { act('POST', ep('/demo'), { action: 'prev' }); }), btn(t('demo_next'), function () { act('POST', ep('/demo'), { action: 'next' }); }),
          btn(t('demo_restart'), function () { act('POST', ep('/demo'), { action: 'restart' }); }), btn(t('demo_exit'), function () { act('POST', ep('/demo'), { action: 'exit' }); }, 'danger')] : null),
      h('div', { class: 'btns' }, e.demo_data ? btn(t('demo_data_clear'), function () { act('POST', ep('/demo-data'), { clear: true }); }) : btn(t('demo_data_load'), function () { act('POST', ep('/demo-data'), {}); })),
      h('div', { class: 'hint', text: t('demo_data_hint') }));
    var stats = h('div', { class: 'card' }, h('h2', { text: e.name }),
      h('p', { class: 'muted', text: (e.household || '') + (e.household ? ' · ' : '') + e.timezone }),
      h('div', { class: 'row' },
        h('span', { class: 'pill', text: st.messages.filter(function (m) { return m.exp === e.id && m.status === 'approved'; }).length + ' ' + t('messages').toLowerCase() }),
        h('span', { class: 'pill', text: st.photos.filter(function (p) { return p.exp === e.id; }).length + ' ' + t('photos').toLowerCase() }),
        h('span', { class: 'pill ' + (e.guests.enabled ? 'ok' : ''), text: t('guests') + ': ' + (e.guests.enabled ? t('yes') : t('no')) }),
        h('span', { class: 'pill', text: t('privacy') + ': ' + (e.personalization.enabled ? t('personal') : 'private') })),
      h('p', { class: 'small muted', text: t('privacy_body') }));
    return h('div', null, nowCard, h('div', { class: 'cols' }, demoCard, stats));
  }

  /* ---------------------------------------------------------------- experiences */

  function vExperiences() {
    var p = st.packs[0];
    return h('div', { class: 'card' }, h('h2', { text: t('tab_experiences') }),
      h('table', null, h('thead', null, h('tr', null, h('th', { text: t('name') }), h('th', { text: t('theme') }), h('th', { text: t('on_screen_now') }), h('th'))),
        h('tbody', null, st.experiences.map(function (x) {
          return h('tr', null, h('td', null, h('b', { text: x.name }), h('div', { class: 'small muted', text: x.household })),
            h('td', { text: x.theme }), h('td', { text: t('sc_' + (x.now && x.now.scene)) }),
            h('td', null, h('div', { class: 'btns', style: 'margin:0' },
              btn(x.enabled ? t('disable_action') : t('enable_action'), function () { cur = x.id; act('PATCH', '/experiences/' + x.id, { enabled: !x.enabled }); }, 'small'),
              btn(t('duplicate'), function () { act('POST', '/experiences/' + x.id + '/duplicate'); }, 'small'),
              btn(t('export'), function () { download('/experiences/' + x.id + '/export', 'holidaytinker-' + x.name.replace(/[^a-z0-9]+/gi, '-') + '.json'); }, 'small ro'),
              btn(t('delete'), function () { if (confirm(t('confirm_delete_exp', { name: x.name }))) act('DELETE', '/experiences/' + x.id); }, 'small danger'))));
        }))),
      h('div', { class: 'btns' }, btn(t('new_experience'), function () { act('POST', '/experiences', { pack: p.id, name: (p.edition || p.name) }); }, 'primary')));
  }

  function download(path, name) {
    call('GET', path).then(function (j) {
      var blob = new Blob([JSON.stringify(j, null, 2)], { type: 'application/json' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }).catch(function (e) { toast(e.message, true); });
  }

  /* ---------------------------------------------------------------- christmas (look, dates, morning, north pole) */

  function vChristmas(e) {
    var f = {}, p = P();
    function v(k, val) { f[k] = val; }
    var look = h('div', { class: 'card' }, h('h2', { text: t('theme') }), themePicker(p, e.theme, function (id) { act('PATCH', ep(''), Object.assign({}, f, { theme: id })); }),
      h('div', { class: 'cols' },
        field(t('name'), input(e.name, { maxlength: 60, oninput: function (ev) { v('name', ev.target.value); } })),
        field(t('household'), input(e.household, { maxlength: 60, oninput: function (ev) { v('household', ev.target.value); } })),
        field(t('target'), input(e.target, { maxlength: 11, oninput: function (ev) { v('target', ev.target.value); } }), 'MM-DDTHH:MM, e.g. 12-25T00:00'),
        field(t('greeting'), input(e.greeting, { maxlength: 160, placeholder: 'Wishing you joy, warmth and wonder this season', oninput: function (ev) { v('greeting', ev.target.value); } })),
        field(t('quality'), select(e.quality, ['auto', 'high', 'standard', 'low', 'static'].map(function (q) { return { value: q, label: t('q_' + q) }; }), { onchange: function (ev) { v('quality', ev.target.value); } }))),
      checkbox(e.reduced_motion, t('reduced_motion'), { onchange: function (ev) { v('reduced_motion', ev.target.checked); } }),
      h('h3', { text: t('personal') }), h('div', { class: 'hint', text: t('personal_hint') }),
      checkbox(e.personalization.enabled, t('personal'), { onchange: function (ev) { v('personalization', { enabled: ev.target.checked, names: (f.personalization && f.personalization.names) || e.personalization.names }); } }),
      field(t('names'), input(e.personalization.names.join(', '), { oninput: function (ev) { v('personalization', { enabled: f.personalization ? f.personalization.enabled : e.personalization.enabled, names: ev.target.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean) }); } })),
      h('h3', { text: t('meal') }),
      h('div', { class: 'cols' },
        field(t('meal'), input(e.dinner.meal, { maxlength: 40, oninput: function (ev) { v('dinner', Object.assign({}, f.dinner, { meal: ev.target.value })); } })),
        field(t('meal_at'), input(e.dinner.at, { maxlength: 11, oninput: function (ev) { v('dinner', Object.assign({}, f.dinner, { at: ev.target.value })); } }))),
      checkbox(e.dinner.poll, t('meal_poll'), { onchange: function (ev) { v('dinner', Object.assign({}, f.dinner, { poll: ev.target.checked })); } }),
      h('div', { class: 'btns' }, btn(t('save'), function () { act('PATCH', ep(''), f); }, 'primary')));
    var m = {};
    var morning = h('div', { class: 'card' }, h('h2', { text: t('morning') }),
      h('div', { class: 'cols' },
        field(t('morning_title'), input(e.morning.title, { maxlength: 60, oninput: function (ev) { m.title = ev.target.value; } })),
        field(t('morning_len'), input(e.morning.duration_s, { type: 'number', min: 20, max: 300, oninput: function (ev) { m.duration_s = Number(ev.target.value); } })),
        field(t('morning_greeting'), input(e.morning.greeting, { maxlength: 60, oninput: function (ev) { m.greeting = ev.target.value; } })),
        field(t('morning_sub'), input(e.morning.subgreeting, { maxlength: 160, oninput: function (ev) { m.subgreeting = ev.target.value; } }))),
      h('div', { class: 'cols' },
        field(t('checklist'), h('textarea', { rows: 7, oninput: function (ev) { m.checklist = lines(ev.target.value); } }, e.morning.checklist.join('\n'))),
        h('div', null, field(t('humor'), h('textarea', { rows: 7, oninput: function (ev) { m.humor = lines(ev.target.value); } }, e.morning.humor.join('\n'))),
          checkbox(e.morning.humor_enabled, t('humor_on'), { onchange: function (ev) { m.humor_enabled = ev.target.checked; } }))),
      h('div', { class: 'btns' }, btn(t('save'), function () { act('PATCH', ep(''), { morning: m }); }, 'primary'), btn(t('morning_replay'), function () { act('POST', ep('/morning/replay')); })));
    var n = {};
    var np = h('div', { class: 'card' }, h('h2', { text: t('northpole') }), h('div', { class: 'notice', text: t('np_note') }),
      checkbox(e.northpole.norad_embed === true, t('np_norad'), { onchange: function (ev) { n.norad_embed = ev.target.checked; } }),
      h('p', { text: t('np_norad_help') }),
      h('div', { class: 'cols' },
        field(t('np_dep'), input(e.northpole.departure, { maxlength: 11, oninput: function (ev) { n.departure = ev.target.value; } })),
        field(t('np_arr'), input(e.northpole.arrival, { maxlength: 11, oninput: function (ev) { n.arrival = ev.target.value; } })),
        field(t('np_region'), input(e.northpole.region, { maxlength: 60, oninput: function (ev) { n.region = ev.target.value; } }), t('np_region_hint')),
        field(t('np_details'), input(e.northpole.details, { maxlength: 120, oninput: function (ev) { n.details = ev.target.value; } }))),
      h('div', { class: 'btns' }, btn(t('save'), function () { act('PATCH', ep(''), { northpole: n }); }, 'primary')));
    return h('div', null, look, morning, np);
  }

  /* ---------------------------------------------------------------- family and guests */

  var qrUrl = null;
  function vGuests(e) {
    var g = {};
    var qrBox = h('div', { style: 'width:220px;height:220px;background:#fff;border-radius:10px;padding:10px' });
    if (e.join_url && e.guests.enabled) {
      ScreenTinker.api(BASE + ep('/qr.svg')).then(function (r) { return r.ok ? r.blob() : null; }).then(function (b) {
        if (!b) return; if (qrUrl) URL.revokeObjectURL(qrUrl); qrUrl = URL.createObjectURL(b);
        qrBox.appendChild(h('img', { src: qrUrl, alt: 'QR code', style: 'width:100%;height:100%' }));
      }).catch(function () {});
    }
    return h('div', null, h('div', { class: 'card' }, h('h2', { text: t('guests') }),
      checkbox(e.guests.enabled, t('guests_on'), { onchange: function (ev) { g.enabled = ev.target.checked; } }),
      checkbox(e.guests.messages, t('guests_messages'), { onchange: function (ev) { g.messages = ev.target.checked; } }),
      checkbox(e.guests.attribution, t('guests_attr'), { onchange: function (ev) { g.attribution = ev.target.checked; } }),
      field(t('notice'), h('textarea', { maxlength: 400, rows: 3, placeholder: 'Messages you send may be shown on the screens in our home after we approve them.', oninput: function (ev) { g.notice = ev.target.value; } }, e.guests.notice)),
      field(t('retention'), input(e.guests.retention_days, { type: 'number', min: 1, max: 400, oninput: function (ev) { g.retention_days = Number(ev.target.value); } })),
      h('div', { class: 'btns' }, btn(t('save'), function () { act('PATCH', ep(''), { guests: g }); }, 'primary'))),
      h('div', { class: 'card' }, h('h2', { text: t('join_link') }), h('p', { class: 'muted', text: t('join_hint') }),
        e.join_url ? h('div', { class: 'row', style: 'align-items:flex-start' }, e.guests.enabled ? qrBox : null,
          h('div', { style: 'flex:1;min-width:240px' }, h('div', { class: 'code', text: e.join_url }), h('div', { class: 'btns' },
            btn(t('copy'), function () { copy(e.join_url); }, 'ro'), btn(t('rotate_join'), function () { act('POST', ep('/rotate'), { which: 'join' }); }, 'danger'))))
          : h('p', { class: 'notice', text: t('no_address') })));
  }
  function copy(text) {
    try { navigator.clipboard.writeText(text).then(function () { toast(t('copied')); }, function () { toast(text); }); } catch (e) { toast(text); }
  }

  /* ---------------------------------------------------------------- activities */

  function vActivities(e) {
    var p = P(), out = [];
    var a = e.activity || { kind: 'none' };
    out.push(h('div', { class: 'card' }, h('h2', { text: t('activity_now') }), h('div', { class: 'btns' },
      ['none', 'trivia', 'poll', 'roulette', 'bingo', 'guesswho'].map(function (k) {
        return btn(k === 'none' ? t('stop_activity') : t({ trivia: 'trivia', poll: 'polls', roulette: 'roulette', bingo: 'bingo', guesswho: 'guesswho' }[k]), function () { act('PUT', ep('/activity'), { kind: k }); }, a.kind === k ? 'primary' : '');
      }))));
    // Trivia
    var ts = e.trivia.session, opts = { count: 10, seconds: 30, mode: 'individual', teams: 'Team Holly, Team Ivy' };
    var q = { q: '', choices: '', answer: 1 };
    out.push(h('div', { class: 'card' }, h('h2', { text: t('trivia') }),
      checkbox(e.trivia.use_builtin !== false, t('trivia_builtin', { n: p.trivia_count }), { onchange: function (ev) { act('PUT', ep('/trivia'), { custom: e.trivia.custom, use_builtin: ev.target.checked }); } }),
      ts && ts.state !== 'idle' && ts.state !== 'done' ? h('div', null,
        h('p', null, h('b', { text: 'Q' + (ts.qi + 1) + '/' + ts.total + ': ' }), ts.q),
        h('p', { class: 'muted', text: (ts.answered || 0) + ' answered · ' + (ts.players || 0) + ' players' }),
        h('div', { class: 'btns' },
          ts.state === 'question' ? btn(t('trivia_reveal'), function () { act('POST', ep('/trivia'), { action: 'reveal' }, false); }, 'primary') : btn(t('trivia_next'), function () { act('POST', ep('/trivia'), { action: 'next' }, false); }, 'primary'),
          btn(t('trivia_scores'), function () { act('POST', ep('/trivia'), { action: 'scores' }, false); }),
          btn(t('trivia_end'), function () { act('POST', ep('/trivia'), { action: 'end' }); }, 'danger')))
        : h('div', null, h('div', { class: 'row' },
          h('div', null, field(t('trivia_count'), input(10, { type: 'number', min: 1, max: 30, oninput: function (ev) { opts.count = Number(ev.target.value); } }))),
          h('div', null, field(t('trivia_seconds'), input(30, { type: 'number', min: 5, max: 300, oninput: function (ev) { opts.seconds = Number(ev.target.value); } }))),
          h('div', null, field(t('trivia_mode'), select('individual', [{ value: 'individual', label: t('individual') }, { value: 'teams', label: t('teams') }], { onchange: function (ev) { opts.mode = ev.target.value; } }))),
          h('div', { style: 'flex:1' }, field(t('team_names'), input(opts.teams, { oninput: function (ev) { opts.teams = ev.target.value; } })))),
          h('div', { class: 'btns' }, btn(t('trivia_start'), function () { act('POST', ep('/trivia'), { action: 'start', count: opts.count, seconds: opts.seconds, mode: opts.mode, teams: opts.teams.split(',').map(function (s) { return s.trim(); }).filter(Boolean) }); }, 'primary'))),
      h('h3', { text: t('trivia_custom') + ' (' + e.trivia.custom.length + ')' }),
      h('ul', null, e.trivia.custom.map(function (c, i) { return h('li', null, c.q + ' ', h('span', { class: 'muted', text: '(' + c.choices[c.answer] + ') ' }), btn(t('remove'), function () { var l = e.trivia.custom.slice(); l.splice(i, 1); act('PUT', ep('/trivia'), { custom: l }); }, 'small')); })),
      h('div', { class: 'cols' }, field(t('q_text'), input('', { maxlength: 200, oninput: function (ev) { q.q = ev.target.value; } })),
        field(t('q_choices'), h('textarea', { rows: 4, oninput: function (ev) { q.choices = ev.target.value; } })),
        field(t('q_answer'), input(1, { type: 'number', min: 1, max: 4, oninput: function (ev) { q.answer = Number(ev.target.value); } }))),
      h('div', { class: 'btns' }, btn(t('add_question'), function () { act('PUT', ep('/trivia'), { custom: e.trivia.custom.concat([{ q: q.q, choices: lines(q.choices), answer: q.answer - 1 }]) }); }))));
    // Polls
    var np = { q: '', options: '' };
    out.push(h('div', { class: 'card' }, h('h2', { text: t('polls') }),
      h('table', null, h('tbody', null, e.polls.map(function (pl) {
        return h('tr', null, h('td', null, h('b', { text: pl.q }), h('div', { class: 'small muted', text: pl.options.map(function (o, i) { return o + ' (' + pl.counts[i] + ')'; }).join(' · ') })),
          h('td', null, h('div', { class: 'btns', style: 'margin:0' },
            btn(pl.open ? t('close') : t('open'), function () { act('PATCH', ep('/polls/' + pl.id), { open: !pl.open }); }, 'small' + (pl.open ? ' primary' : '')),
            btn(t('show_on_screen'), function () { act('PATCH', ep('/polls/' + pl.id), { open: true }).then(function () { return act('PUT', ep('/activity'), { kind: 'poll', poll_id: pl.id }); }); }, 'small'),
            btn(t('reset'), function () { act('PATCH', ep('/polls/' + pl.id), { reset: true }); }, 'small'),
            btn(t('delete'), function () { act('DELETE', ep('/polls/' + pl.id)); }, 'small danger'))));
      }))),
      h('h3', { text: t('poll_new') }),
      h('div', { class: 'cols' }, field(t('poll_q'), input('', { maxlength: 160, oninput: function (ev) { np.q = ev.target.value; } })), field(t('poll_options'), h('textarea', { rows: 4, oninput: function (ev) { np.options = ev.target.value; } }))),
      h('div', { class: 'btns' }, btn(t('add'), function () { act('POST', ep('/polls'), { q: np.q, options: lines(np.options) }); }))));
    // Roulette
    var names = e.roulette.names.join('\n');
    out.push(h('div', { class: 'card' }, h('h2', { text: t('roulette') }),
      e.roulette.current ? h('p', null, 'Now: ', h('b', { text: e.roulette.current }), h('span', { class: 'muted', text: ' · ' + e.roulette.remaining.length + ' still to go' })) : null,
      field(t('roulette_names'), h('textarea', { rows: 5, oninput: function (ev) { names = ev.target.value; } }, names)),
      h('div', { class: 'btns' }, btn(t('save'), function () { act('PUT', ep('/roulette'), { names: lines(names) }); }),
        btn(t('spin'), function () { act('POST', ep('/roulette'), { action: 'spin' }, false); }, 'primary'), btn(t('skip'), function () { act('POST', ep('/roulette'), { action: 'skip' }, false); }),
        btn(t('undo'), function () { act('POST', ep('/roulette'), { action: 'undo' }, false); }), btn(t('roulette_reset'), function () { act('POST', ep('/roulette'), { action: 'reset' }); }))));
    // Bingo
    var phrases = e.bingo.phrases.join('\n');
    out.push(h('div', { class: 'card' }, h('h2', { text: t('bingo') }),
      h('p', { class: 'muted', text: e.bingo.called.length + ' called · ' + (e.bingo.players || 0) + ' phones playing' }),
      h('div', { class: 'btns' }, btn(t('bingo_call'), function () { act('POST', ep('/bingo'), { action: 'random' }, false); }, 'primary'), btn(t('reset'), function () { act('POST', ep('/bingo'), { action: 'reset' }); }),
        btn(t('bingo_print'), function () { printable(); }, 'ro')),
      h('div', { class: 'small', style: 'margin-top:8px' }, e.bingo.called.map(function (i) { return h('span', { class: 'pill', style: 'margin:2px', text: e.bingo.phrases[i] }); })),
      field(t('bingo_phrases'), h('textarea', { rows: 6, oninput: function (ev) { phrases = ev.target.value; } }, phrases)),
      h('div', { class: 'btns' }, btn(t('save'), function () { act('PUT', ep('/bingo'), { phrases: lines(phrases) }); }), btn(t('bingo_default'), function () { act('PUT', ep('/bingo'), { default: true }); }))));
    // Guess who
    var approved = st.photos.filter(function (x) { return x.exp === e.id && x.status === 'approved'; });
    var rounds = e.guesswho.rounds.map(function (r) { return { photo_id: r.photo_id, choices: r.choices.join(', '), answer: r.answer + 1 }; });
    function roundRow(r, i) {
      return h('tr', null, h('td', { text: String(i + 1) }),
        h('td', null, select(r.photo_id, approved.map(function (x) { return { value: x.id, label: x.caption || x.id.slice(0, 8) }; }), { onchange: function (ev) { r.photo_id = ev.target.value; } })),
        h('td', null, input(r.choices, { oninput: function (ev) { r.choices = ev.target.value; } })),
        h('td', null, input(r.answer, { type: 'number', min: 1, max: 6, style: 'width:70px', oninput: function (ev) { r.answer = Number(ev.target.value); } })));
    }
    var tbody = h('tbody', null, rounds.map(roundRow));
    out.push(h('div', { class: 'card' }, h('h2', { text: t('guesswho') }), h('p', { class: 'muted', text: t('guess_hint') }),
      e.guesswho.current >= 0 ? h('p', null, t('guess_round') + ' ' + (e.guesswho.current + 1) + '/' + e.guesswho.rounds.length + ' · ' + e.guesswho.guesses + ' guesses') : null,
      approved.length ? h('table', null, h('thead', null, h('tr', null, h('th', { text: '#' }), h('th', { text: t('guess_photo') }), h('th', { text: t('guess_names') }), h('th', { text: t('guess_answer') }))), tbody) : h('p', { class: 'muted', text: t('photo_hint') }),
      h('div', { class: 'btns' },
        approved.length ? btn(t('add'), function () { var r = { photo_id: approved[0].id, choices: '', answer: 1 }; rounds.push(r); tbody.appendChild(roundRow(r, rounds.length - 1)); }) : null,
        approved.length ? btn(t('save'), function () { act('PUT', ep('/guesswho'), { rounds: rounds.map(function (r) { return { photo_id: r.photo_id, choices: r.choices.split(',').map(function (s) { return s.trim(); }).filter(Boolean), answer: r.answer - 1 }; }) }); }) : null,
        btn(t('guess_next'), function () { act('POST', ep('/guesswho'), { action: 'next' }, false); }, 'primary'), btn(t('guess_reveal'), function () { act('POST', ep('/guesswho'), { action: 'reveal' }, false); }),
        btn(t('reset'), function () { act('POST', ep('/guesswho'), { action: 'reset' }); }))));
    // Secret Santa
    var sn = e.santa.participants.map(function (x) { return x.name; }).join('\n'), sx = e.santa.exclusions.map(function (x) { return x.join(' / '); }).join('\n');
    var codesBox = h('div');
    out.push(h('div', { class: 'card' }, h('h2', { text: t('santa') }), h('p', { class: 'muted', text: t('santa_hint') }),
      e.santa.drawn ? h('p', null, h('span', { class: 'pill ok', text: 'Drawn' }), ' ', e.santa.participants.map(function (x) { return x.name + (x.claimed ? ' (opened)' : ''); }).join(', ')) : null,
      h('div', { class: 'cols' }, field(t('santa_names'), h('textarea', { rows: 6, oninput: function (ev) { sn = ev.target.value; } }, sn)),
        field(t('santa_ex'), h('textarea', { rows: 6, oninput: function (ev) { sx = ev.target.value; } }, sx))),
      h('div', { class: 'btns' },
        btn(t('save'), function () { act('PUT', ep('/santa'), { names: lines(sn), exclusions: lines(sx).map(function (l) { return l.split('/').map(function (s) { return s.trim(); }); }) }); }),
        role === 'admin' ? btn(t('santa_draw'), function () {
          call('POST', ep('/santa/draw')).then(function (j) {
            setState(j.state); draw();
            tab = 'activities';
            var tb = h('table', { class: 'santa-codes' }, h('tbody', null, j.codes.map(function (c) { return h('tr', null, h('td', { text: c.name }), h('td', { text: c.code })); })));
            var holder = document.getElementById('santa-codes');
            if (holder) { holder.textContent = ''; add(holder, [h('h3', { text: t('santa_codes') }), h('p', { class: 'small muted', text: (e.join_url ? 'Open ' + e.join_url + ' then "Secret Santa".' : '') }), tb]); }
          }).catch(function (er) { toast(er.message, true); });
        }, 'primary') : null,
        e.santa.drawn ? btn(t('santa_reset'), function () { act('POST', ep('/santa/reset')); }, 'danger') : null),
      h('div', { id: 'santa-codes' }, codesBox)));
    return h('div', null, out);
  }
  /*
   * The cards are a document the server built with every phrase escaped, and no script. The window
   * is opened during the click (a pop-up blocker allows that, not one opened after a fetch) and
   * WITHOUT the 'noopener' feature: with it, window.open() returns null by specification, so the
   * page could never write the cards and always said "Allow pop-ups". opener = null cuts the
   * cards window's handle back to this page instead.
   */
  function printable() {
    var w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups to print', true); return; }
    try { w.opener = null; } catch (er) { /* already detached */ }
    ScreenTinker.api(BASE + ep('/bingo/printable?n=8')).then(function (r) {
      return r.text().then(function (txt) {
        if (r.ok) return txt;
        var j; try { j = JSON.parse(txt); } catch (er) { j = null; }
        throw new Error((j && j.error) || t('err'));
      });
    }).then(function (html) {
      w.document.open(); w.document.write(html); w.document.close();
    }).catch(function (er) { try { w.close(); } catch (e2) { /* */ } toast(er.message, true); });
  }

  /* ---------------------------------------------------------------- photos */

  function photoImg(id, variant) {
    var img = h('img', { alt: '' });
    var key = id + variant;
    if (photoUrls[key]) img.src = photoUrls[key];
    else ScreenTinker.api(BASE + '/photos/' + id + '/' + variant).then(function (r) { return r.ok ? r.blob() : null; }).then(function (b) { if (b) { photoUrls[key] = URL.createObjectURL(b); img.src = photoUrls[key]; } }).catch(function () {});
    return img;
  }
  function vPhotos(e) {
    var list = st.photos.filter(function (p) { return p.exp === e.id; });
    var meta = { caption: '', year: '', memory: false };
    var fileIn = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, 'aria-label': t('photo_add') });
    function upload() {
      var files = Array.prototype.slice.call(fileIn.files || []);
      if (!files.length) return;
      var i = 0;
      (function next() {
        if (i >= files.length) { toast(t('saved')); draw(); return; }
        toast(t('uploading', { n: (i + 1) + '/' + files.length }));
        var fr = new FileReader();
        fr.onload = function () {
          call('POST', ep('/photos'), { data: String(fr.result), caption: files.length === 1 ? meta.caption : '', year: meta.year ? Number(meta.year) : null, memory: meta.memory })
            .then(function (s) { setState(s); i++; next(); }).catch(function (er) { toast(files[i].name + ': ' + er.message, true); i++; setTimeout(next, 1500); });
        };
        fr.readAsDataURL(files[i]);
      })();
    }
    var usage = st.photo_usage || { bytes: 0, limit: 1 };
    return h('div', null, h('div', { class: 'card' }, h('h2', { text: t('photo_add') }), h('p', { class: 'muted', text: t('photo_hint') }),
      !st.capabilities.photos ? h('p', { class: 'notice', text: 'Photo processing is not available on this server.' }) : null,
      h('div', { class: 'cols' }, field(t('photo_add'), fileIn), field(t('caption'), input('', { maxlength: 120, oninput: function (ev) { meta.caption = ev.target.value; } })),
        field(t('year'), input('', { type: 'number', min: 1900, max: 2200, oninput: function (ev) { meta.year = ev.target.value; } }))),
      checkbox(false, t('memory_photo'), { onchange: function (ev) { meta.memory = ev.target.checked; } }),
      h('div', { class: 'btns' }, btn(t('add'), upload, 'primary')),
      h('p', { class: 'small muted', text: t('storage') + ': ' + (usage.bytes / 1048576).toFixed(1) + ' / ' + Math.round(usage.limit / 1048576) + ' MB' })),
      h('div', { class: 'photos' }, list.map(function (p) {
        var cap = p.caption;
        return h('div', { class: 'ph' }, photoImg(p.id, 'thumb'), h('div', { class: 'meta' },
          input(cap, { maxlength: 120, 'aria-label': t('caption'), oninput: function (ev) { cap = ev.target.value; } }),
          h('div', { class: 'small muted', text: (p.year || '') + (p.memory ? ' · memory' : '') + ' · ' + t('status_' + p.status) }),
          h('div', { class: 'btns' }, btn(t('save'), function () { act('PATCH', '/photos/' + p.id, { caption: cap }); }, 'small'),
            btn(p.status === 'approved' ? t('hide') : t('approve'), function () { act('PATCH', '/photos/' + p.id, { status: p.status === 'approved' ? 'hidden' : 'approved' }); }, 'small'),
            btn(t('delete'), function () { act('POST', '/moderation', { kind: 'photo', action: 'remove', ids: [p.id] }); }, 'small danger'))));
      })));
  }

  /* ---------------------------------------------------------------- messages and moderation */

  function msgRow(m, buttons) {
    return h('div', { class: 'm' }, h('div', { class: 't' }, m.text, h('div', { class: 'small muted', text: (m.nick ? m.nick + ' · ' : '') + m.source + ' · ' + t('status_' + m.status) + ' · ' + new Date(m.created_at).toLocaleString() })), buttons);
  }
  function vMessages(e) {
    var nm = { text: '', nick: '' };
    var list = st.messages.filter(function (m) { return m.exp === e.id && m.status !== 'pending'; }).slice().reverse();
    return h('div', null, h('div', { class: 'card' }, h('h2', { text: t('msg_add') }),
      h('div', { class: 'cols' }, field(t('msg_text'), h('textarea', { maxlength: 280, rows: 3, oninput: function (ev) { nm.text = ev.target.value; } })), field(t('msg_from'), input('', { maxlength: 30, oninput: function (ev) { nm.nick = ev.target.value; } }))),
      h('div', { class: 'btns' }, btn(t('add'), function () { act('POST', ep('/messages'), nm); }, 'primary'))),
      h('div', { class: 'card msgs' }, h('h2', { text: t('messages') + ' (' + list.length + ')' }), list.map(function (m) {
        return msgRow(m, h('div', { class: 'btns', style: 'margin:0' },
          m.status !== 'approved' ? btn(t('approve'), function () { act('POST', '/moderation', { action: 'approve', ids: [m.id] }); }, 'small') : btn(t('hide'), function () { act('POST', '/moderation', { action: 'hide', ids: [m.id] }); }, 'small'),
          btn(t('delete'), function () { act('POST', '/moderation', { action: 'remove', ids: [m.id] }); }, 'small danger')));
      })));
  }
  function vModeration(e) {
    var list = st.messages.filter(function (m) { return m.exp === e.id && m.status === 'pending'; });
    return h('div', { class: 'card msgs' }, h('h2', { text: t('moderation') + ' (' + list.length + ')' }),
      list.length ? h('div', { class: 'btns', style: 'margin:0 0 12px' }, btn(t('approve_all'), function () { act('POST', '/moderation', { action: 'approve', ids: list.map(function (m) { return m.id; }) }); }, 'primary'),
        btn(t('reject') + ' (' + list.length + ')', function () { act('POST', '/moderation', { action: 'reject', ids: list.map(function (m) { return m.id; }) }); }, 'danger')) : h('p', { class: 'muted', text: t('nothing_waiting') }),
      list.map(function (m) {
        return msgRow(m, h('div', { class: 'btns', style: 'margin:0' }, btn(t('approve'), function () { act('POST', '/moderation', { action: 'approve', ids: [m.id] }); }, 'small primary'),
          btn(t('reject'), function () { act('POST', '/moderation', { action: 'reject', ids: [m.id] }); }, 'small'),
          btn(t('delete'), function () { act('POST', '/moderation', { action: 'remove', ids: [m.id] }); }, 'small danger')));
      }));
  }

  /* ---------------------------------------------------------------- schedule */

  function vSchedule(e) {
    var rows = e.timeline.map(function (x) { return Object.assign({}, x); });
    var def = { v: e.default_scene };
    function row(x, i) {
      return h('tr', null,
        h('td', null, h('input', { type: 'checkbox', checked: !x.disabled, 'aria-label': t('enabled'), onchange: function (ev) { x.disabled = !ev.target.checked; } })),
        h('td', null, input(x.label, { maxlength: 120, oninput: function (ev) { x.label = ev.target.value; } })),
        h('td', null, input(x.from, { maxlength: 11, style: 'width:120px', oninput: function (ev) { x.from = ev.target.value; } })),
        h('td', null, input(x.to, { maxlength: 11, style: 'width:120px', oninput: function (ev) { x.to = ev.target.value; } })),
        h('td', null, select(x.scene, sceneOpts(false), { onchange: function (ev) { x.scene = ev.target.value; } })),
        h('td', null, btn(t('remove'), function (ev) { x._removed = true; var tr = ev.target.closest('tr'); if (tr) tr.style.display = 'none'; }, 'small')));
    }
    var tb = h('tbody', null, rows.map(row));
    return h('div', { class: 'card' }, h('h2', { text: t('schedule') }), h('p', { class: 'muted', text: t('sched_hint') }),
      h('div', { style: 'overflow-x:auto' }, h('table', null, h('thead', null, h('tr', null, h('th'), h('th', { text: t('label') }), h('th', { text: t('from') }), h('th', { text: t('to') }), h('th', { text: t('scene') }), h('th'))), tb)),
      field(t('default_scene'), select(def.v, sceneOpts(false), { onchange: function (ev) { def.v = ev.target.value; } })),
      h('div', { class: 'btns' },
        btn(t('add_line'), function () { var x = { label: '', from: '12-01T00:00', to: '12-02T00:00', scene: 'countdown', disabled: false }; rows.push(x); tb.appendChild(row(x, rows.length - 1)); }),
        btn(t('save'), function () { act('PATCH', ep(''), { timeline: rows.filter(function (x) { return !x._removed; }).map(function (x) { var y = Object.assign({}, x); delete y._removed; return y; }), default_scene: def.v }); }, 'primary'),
        btn(t('restore_pack'), function () { act('PATCH', ep(''), { timeline: P().timeline }); })));
  }

  /* ---------------------------------------------------------------- display designer */

  function vDesigner(e) {
    var m = Object.assign({ count: null, stitch: 'auto', intensity: 2, caption: true }, e.mantel || {});
    var sceneField = h('div', { style: 'flex:1;min-width:160px' }, field(t('scene'), select(previewOpts.scene, sceneOpts(true), { onchange: function (ev) { previewOpts.scene = ev.target.value; refresh(); } })));
    var seq = 0;
    function pick(key, label, values, labels) {
      return field(t(label), select(m[key], values.map(function (v, i) { return { value: v, label: t(labels[i]) }; }),
        { onchange: function (ev) { m[key] = key === 'intensity' ? Number(ev.target.value) : ev.target.value; refresh(); } }));
    }
    var count = input(m.count, { type: 'number', min: 0, max: 16, step: 1, placeholder: t('mantel_auto'),
      onchange: function (ev) { if (!ev.target.reportValidity()) return; m.count = ev.target.value === '' ? null : Number(ev.target.value); refresh(); } });
    var panel = h('div', { class: 'card' }, h('h3', { text: t('mantel') }), h('p', { class: 'hint', text: t('mantel_help') }),
      h('div', { class: 'cols' }, field(t('mantel_count'), count),
        pick('stitch', 'mantel_stitch', ['auto','name','initial','blank'], ['mantel_auto','mantel_names','mantel_initials','mantel_plain']),
        pick('intensity', 'mantel_fire', [1,2,3], ['fire_gentle','fire_cozy','fire_roaring'])),
      checkbox(m.caption, t('mantel_caption'), { onchange: function (ev) { m.caption = ev.target.checked; refresh(); } }),
      btn(t('mantel_save'), function () { if (count.reportValidity()) act('PATCH', ep(''), { mantel: m }); }, 'primary'));
    var frame = h('iframe', { title: 'Preview', sandbox: 'allow-scripts' });
    var box = h('div', { class: 'preview' + (previewOpts.portrait ? ' portrait' : '') }, frame);
    var widgets = [['holidaytinker-experience', 'Whole experience'], ['holidaytinker-countdown', 'Countdown'], ['holidaytinker-dashboard', 'Dashboard'], ['holidaytinker-fireplace', 'Fireplace'],
      ['holidaytinker-tree', 'Tree'], ['holidaytinker-photos', 'Photo wall'], ['holidaytinker-messages', 'Messages'], ['holidaytinker-dinner', 'Dinner countdown'], ['holidaytinker-trivia', 'Trivia'],
      ['holidaytinker-activities', 'Games'], ['holidaytinker-memories', 'Memories'], ['holidaytinker-northpole', 'North Pole Operations'], ['holidaytinker-morning', 'Christmas morning'], ['holidaytinker-demo', 'Five-Minute Christmas']];
    function refresh() {
      sceneField.hidden = previewOpts.widget !== 'holidaytinker-experience';
      var current = ++seq;
      panel.hidden = ['holidaytinker-fireplace','holidaytinker-experience','holidaytinker-countdown','holidaytinker-demo'].indexOf(previewOpts.widget) < 0;
      // security-ok(dom-html-sink): the server's own widget render (every value escaped there) into an iframe sandboxed without allow-same-origin
      call('POST', ep('/preview'), { widget: previewOpts.widget, scene: previewOpts.scene, theme: previewOpts.theme, quality: previewOpts.quality, mantel: m }).then(function (j) { if (current === seq) frame.srcdoc = j.html; }).catch(function (er) { toast(er.message, true); });
    }
    setTimeout(refresh, 0);
    return h('div', null, h('div', { class: 'card' }, h('h2', { text: t('designer') }),
      h('div', { class: 'row' },
        h('div', { style: 'flex:2;min-width:200px' }, field(t('widget'), select(previewOpts.widget, widgets.map(function (w) { return { value: w[0], label: w[1] }; }), { onchange: function (ev) { previewOpts.widget = ev.target.value; refresh(); } }))),
        sceneField,
        h('div', { style: 'flex:1;min-width:150px' }, field(t('theme'), select(previewOpts.theme, [{ value: 'inherit', label: e.theme }].concat(P().themes.map(function (x) { return { value: x.id, label: x.name }; })), { onchange: function (ev) { previewOpts.theme = ev.target.value; refresh(); } }))),
        h('div', { style: 'flex:1;min-width:150px' }, field(t('quality'), select(previewOpts.quality, [{ value: 'inherit', label: t('q_' + e.quality) }].concat(['auto', 'high', 'standard', 'low', 'static'].map(function (q) { return { value: q, label: t('q_' + q) }; })), { onchange: function (ev) { previewOpts.quality = ev.target.value; refresh(); } })))),
      h('div', { class: 'btns' }, btn(previewOpts.portrait ? t('preview_landscape') : t('preview_portrait'), function (ev) { previewOpts.portrait = !previewOpts.portrait; box.className = 'preview' + (previewOpts.portrait ? ' portrait' : ''); ev.target.textContent = t(previewOpts.portrait ? 'preview_landscape' : 'preview_portrait'); }, 'ro'), btn(t('refresh'), refresh, 'ro')),
      panel, h('div', { style: 'margin-top:12px' }, box)),
      h('div', { class: 'card' }, h('h2', { text: t('screen_code') }),
        e.display_code ? h('div', null, h('div', { class: 'code', text: e.display_code }), h('div', { class: 'btns' }, btn(t('copy'), function () { copy(e.display_code); }, 'ro'),
          btn(t('rotate_display'), function () { act('POST', ep('/rotate'), { which: 'display' }); }, 'danger'))) : null,
        h('p', { class: 'muted', text: t('how_to_add') })));
  }

  /* ---------------------------------------------------------------- memories */

  var memResult = null;   // the last import or reconcile answer, shown until the next one
  function vMemories(e) {
    var nm = { year: new Date().getFullYear(), q: '', text: '', nick: '' };
    var fileIn = h('input', { type: 'file', accept: 'application/json,.json', 'aria-label': t('tt_import') });
    var incRemoved = false, result = h('div', { class: 'tt-result', role: 'status', 'aria-live': 'polite' });
    function readFile(then) {
      var f = fileIn.files && fileIn.files[0];
      if (!f) { toast(t('tt_choose'), true); return; }
      if (f.size > 8 * 1024 * 1024) { toast('That file is larger than 8 MB', true); return; }
      var fr = new FileReader(); fr.onload = function () { then(String(fr.result)); }; fr.readAsText(f);
    }
    function showImport(r) {
      if (!r) return;
      var refused = 0; for (var k in r.refused) if (r.refused.hasOwnProperty(k)) refused += r.refused[k];
      var lines = [t('tt_added', { n: r.added }), t('tt_already', { n: r.already })];
      if (r.confirmed_legacy) lines.push(t('tt_confirmed', { n: r.confirmed_legacy }));
      if (refused) lines.push(t('tt_refused', { n: refused }) + ' (' + Object.keys(r.refused).map(function (k) { return t('why_' + k) + ': ' + r.refused[k]; }).join(', ') + ')');
      if (r.previously_removed) lines.push(t('tt_prev_removed', { n: r.previously_removed }));
      if (r.withdrawn_earlier) lines.push(t('tt_withdrawn_earlier', { n: r.withdrawn_earlier }));
      if (r.full) lines.push(t('tt_full', { n: r.full }));
      clear(result).appendChild(h('ul', null, lines.map(function (x) { return h('li', { text: x }); })));
      if (r.reconcile) result.appendChild(h('p', { class: 'warn', text: t('tt_reconcile_hint', { n: r.reconcile }) }));
    }
    // Reconcile: a preview first; "remove" applies the same archive (kept with the preview, since the
    // page is drawn again after every answer and the file chooser starts empty).
    function reconcile(apply, given) {
      var go = function (txt) { act('POST', ep('/memories/reconcile-timetinker'), { archive: txt, apply: apply }, false, function (r) { if (r) memResult = { exp: e.id, kind: 'reconcile', r: r, archive: txt }; }); };
      if (given) go(given); else readFile(go);
    }
    function showReconcile(r, apply) {
      clear(result);
      if (!r.remove.length) { result.appendChild(h('p', { text: t('tt_reconcile_none') })); return; }
      result.appendChild(h('p', { text: (r.applied ? t('tt_reconcile_done') : t('tt_reconcile_preview')) + ' ' + r.remove.length }));
      result.appendChild(h('ul', null, r.remove.map(function (x) { return h('li', { text: (x.year || '') + ' ' + x.text + ' (' + t('why_' + x.reason) + ')' }); })));
      if (!r.applied) result.appendChild(h('div', { class: 'btns' }, btn(t('tt_reconcile_apply', { n: r.remove.length }), function () { reconcile(true, memResult && memResult.archive); }, 'danger')));
    }
    if (memResult && memResult.exp === e.id) { if (memResult.kind === 'import') showImport(memResult.r); else showReconcile(memResult.r); }
    var held = e.memories.filter(function (m) { return m.hold; });
    var imports = (e.mem_imports || []).slice().reverse();
    return h('div', null,
      h('div', { class: 'card' }, h('h2', { text: t('mem_add') }),
        h('div', { class: 'cols' }, field(t('year'), input(nm.year, { type: 'number', min: 1900, max: 2200, oninput: function (ev) { nm.year = Number(ev.target.value); } })),
          field(t('mem_q'), input('', { maxlength: 160, placeholder: 'What made you happiest this year?', oninput: function (ev) { nm.q = ev.target.value; } })),
          field(t('mem_text'), h('textarea', { maxlength: 280, rows: 3, oninput: function (ev) { nm.text = ev.target.value; } })),
          field(t('msg_from'), input('', { maxlength: 30, oninput: function (ev) { nm.nick = ev.target.value; } }))),
        h('div', { class: 'btns' }, btn(t('add'), function () { act('POST', ep('/memories'), nm); }, 'primary'),
          btn(t('mem_from_messages'), function () { act('POST', ep('/memories/from-messages'), { year: nm.year }); })),
        h('p', { class: 'hint', text: t('mem_from_messages_hint') })),
      h('div', { class: 'card' }, h('h2', { text: t('tt_import') }), h('p', { class: 'muted', text: t('tt_hint') }),
        h('p', { class: 'warn', text: t('tt_copies') }),
        h('label', { class: 'field-l', text: t('tt_file') }), fileIn,
        checkbox(false, t('tt_include_removed'), { onchange: function (ev) { incRemoved = ev.target.checked; } }),
        h('div', { class: 'btns' },
          btn(t('import'), function () { readFile(function (txt) { act('POST', ep('/memories/import-timetinker'), { archive: txt, include_removed: incRemoved }, false, function (r) { if (r) memResult = { exp: e.id, kind: 'import', r: r }; }); }); }, 'primary'),
          btn(t('tt_reconcile'), function () { reconcile(false); })),
        h('p', { class: 'hint', text: t('tt_reconcile_about') }),
        result,
        imports.length ? h('div', null, h('h3', { text: t('tt_batches') }), h('table', null, h('tbody', null, imports.map(function (b) {
          return h('tr', null, h('td', { text: new Date(b.at).toLocaleString() }), h('td', { class: 'small muted', text: t('tt_batch_line', { n: b.added, when: new Date(b.exported_at).toLocaleDateString() }) }),
            h('td', null, btn(t('tt_remove_batch'), function () { if (window.confirm(t('tt_remove_batch_confirm', { n: b.added }))) act('DELETE', ep('/memories/imports/' + b.id)); }, 'small danger')));
        })))) : null,
        e.mem_tombstones && (e.mem_tombstones.removed || e.mem_tombstones.withdrawn) ? h('p', { class: 'small muted', text: t('tt_tombstones', { r: e.mem_tombstones.removed, w: e.mem_tombstones.withdrawn }) }) : null),
      held.length ? h('div', { class: 'card warn-card' }, h('h2', { text: t('mem_held_title', { n: held.length }) }), h('p', { text: t('mem_held_body') }),
        h('div', { class: 'btns' }, btn(t('mem_held_remove', { n: held.length }), function () { if (window.confirm(t('mem_held_remove_confirm', { n: held.length }))) act('DELETE', ep('/legacy-memories')); }, 'danger'))) : null,
      h('div', { class: 'card' }, h('h2', { text: t('memories') + ' (' + e.memories.length + ')' }),
        h('p', { class: 'hint', text: t('mem_screens', { n: e.mem_shown === undefined ? e.memories.length : e.mem_shown }) }),
        h('table', null, h('tbody', null, e.memories.slice().sort(function (a, b) { return (a.year || 0) - (b.year || 0); }).map(function (m) {
          var origin = m.hold ? t('mem_src_held') : m.src ? t('mem_src_tt') : m.source === 'messages' ? t('mem_src_msg') : m.source === 'demo' ? t('mem_src_demo') : t('mem_src_admin');
          return h('tr', null, h('td', { text: String(m.year || '') }), h('td', null, m.q ? h('div', { class: 'small muted', text: m.q }) : null, m.text),
            h('td', { class: 'small muted', text: (m.nick ? m.nick + ' · ' : '') + origin }),
            h('td', null, btn(t('delete'), function () { act('DELETE', ep('/memories/' + m.id)); }, 'small danger')));
        })))));
  }

  /* ---------------------------------------------------------------- settings */

  function vSettings(e) {
    var s = {}, fileIn = h('input', { type: 'file', accept: 'application/json,.json', 'aria-label': t('import') }), replace = { v: false };
    return h('div', null, h('div', { class: 'card' }, h('h2', { text: t('settings') }),
      h('div', { class: 'cols' }, field(t('address'), input(e.base_url, { type: 'url', placeholder: location.origin, oninput: function (ev) { s.base_url = ev.target.value; } }), t('wiz_address_hint')),
        field(t('tz'), select(e.timezone, timezones(e.timezone), { onchange: function (ev) { s.timezone = ev.target.value; } }))),
      h('div', { class: 'btns' }, btn(t('save'), function () { act('PATCH', ep(''), s); }, 'primary'))),
      h('div', { class: 'card' }, h('h2', { text: t('backup') }), h('p', { class: 'muted', text: t('backup_hint') }),
        h('div', { class: 'btns' }, btn(t('export'), function () { download('/export', 'holidaytinker-backup.json'); }, 'ro')),
        h('h3', { text: t('import') }), fileIn, checkbox(false, t('restore_replace'), { onchange: function (ev) { replace.v = ev.target.checked; } }),
        h('div', { class: 'btns' }, btn(t('import'), function () {
          var f = fileIn.files && fileIn.files[0]; if (!f) return;
          var fr = new FileReader(); fr.onload = function () { var doc; try { doc = JSON.parse(String(fr.result)); } catch (er) { toast('Not a JSON file', true); return; } act('POST', '/import', { backup: doc, replace: replace.v }); }; fr.readAsText(f);
        }))),
      role === 'admin' ? h('div', { class: 'card' }, h('h2', { text: t('delete_all') }), h('div', { class: 'btns' }, btn(t('delete_all'), function () {
        if (prompt(t('delete_all_confirm')) === 'DELETE') act('DELETE', '/data');
      }, 'danger'))) : null,
      h('div', { class: 'card' }, h('h2', { text: t('audit') }), h('table', null, h('tbody', null, (st.audit || []).map(function (a) {
        return h('tr', null, h('td', { class: 'small muted', text: new Date(a.at).toLocaleString() }), h('td', { text: a.action }), h('td', { class: 'small muted', text: a.detail || '' }));
      })))));
  }

  /* ---------------------------------------------------------------- start */

  ScreenTinker.onContext(function (ctx) { if (!st) load(); });
  setTimeout(function () { if (!st) load(); }, 600);
  // Keep "on screen now", moderation counts and game state fresh while the page is open.
  setInterval(function () { if (st && !busy && !document.hidden && !document.activeElement.matches('input,textarea,select')) call('GET', '/state').then(function (s) { setState(s); if (tab === 'overview' || tab === 'moderation') draw(); }).catch(function () {}); }, 15000);
})();
