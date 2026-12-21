// TimeTinker dashboard page. Every value from the server is put on the page with textContent or as
// an attribute value through h(): never innerHTML. The one exception, the QR code, is SVG our own
// server built from an address it built; it is parsed as SVG (DOMParser), never as HTML.
(function () {
  'use strict';
  var S = window.TT_STRINGS;
  var BASE = '/api/plugins/timetinker';
  var ctx = null;
  var state = { tab: 'overview', campaignId: null, sub: 'settings', modCampaign: null, predCampaign: null, anaCampaign: null, capsuleId: null };
  var app = document.getElementById('app');
  document.getElementById('tagline').textContent = S.tagline;

  /* ------------------------------------------------------------ helpers */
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
      else if (k === 'selected') el.selected = !!v;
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
  function download(path, fallbackName) {
    return window.ScreenTinker.api(BASE + path, { method: 'GET' }).then(function (r) {
      if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ('HTTP ' + r.status)); });
      var cd = r.headers.get('Content-Disposition') || '';
      var m = /filename="([^"]+)"/.exec(cd);
      return r.blob().then(function (b) { saveBlob(b, m ? m[1] : fallbackName); });
    }).catch(fail);
  }
  function saveBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  var toastEl = null; var toastTimer = null;
  function toast(msg, isError) {
    if (!toastEl) { toastEl = h('div', { class: 'toast', role: 'status' }); document.body.appendChild(toastEl); }
    toastEl.textContent = String(msg);
    toastEl.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.className = 'toast'; }, 3500);
  }
  function fail(e) { toast(S.failed + (e && e.message ? e.message : e), true); }
  var canWrite = function () { return ctx && (ctx.role === 'editor' || ctx.role === 'admin'); };
  var canAdmin = function () { return ctx && ctx.role === 'admin'; };
  function pill(kind, text) { return h('span', { class: 'pill ' + kind }, text); }
  function empty(icon, text, action) { return h('div', { class: 'empty' }, h('div', { class: 'big', 'aria-hidden': 'true' }, icon), h('p', {}, text), action || null); }
  /* Prev / next for a list the server pages with limit + offset. */
  function pager(total, offset, limit, go2) {
    // Numbers only: these come back from the server and from page state, and only ever show as text.
    total = Math.max(0, Math.floor(Number(total)) || 0); offset = Math.max(0, Math.floor(Number(offset)) || 0); limit = Math.max(1, Math.floor(Number(limit)) || 1);
    if (total <= limit) return null;
    var from = offset + 1; var to = Math.min(offset + limit, total);
    return h('div', { class: 'row' },
      h('button', { type: 'button', class: 'small', disabled: offset <= 0, onclick: function () { go2(Math.max(0, offset - limit)); } }, S.prev),
      h('span', { class: 'muted' }, from + '-' + to + ' / ' + total),
      h('button', { type: 'button', class: 'small', disabled: to >= total, onclick: function () { go2(offset + limit); } }, S.next));
  }
  function copyBtn(text) {
    return h('button', { type: 'button', class: 'small', onclick: function () {
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('clipboard unavailable'))).then(function () { toast(S.copied); }).catch(fail);
    } }, S.copy);
  }

  /* Times: stored as UTC ms; edited as wall-clock time in the campaign's zone (public/tz.js). */
  var toLocalInput = window.TTTZ.toLocalInput;
  var fromLocalInput = window.TTTZ.fromLocalInput;
  function fmt(ms, tz) {
    if (ms == null) return '-';
    try { return new Date(ms).toLocaleString(ctx && ctx.locale ? ctx.locale : undefined, { timeZone: tz || undefined, dateStyle: 'medium', timeStyle: 'short' }) + (tz ? ' (' + tz + ')' : ''); }
    catch (e) { return new Date(ms).toISOString(); }
  }
  function zones() {
    try { return Intl.supportedValuesOf('timeZone'); } catch (e) { return ['UTC', 'America/Chicago', 'America/New_York', 'America/Los_Angeles', 'Europe/London']; }
  }
  function localZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
    catch (e) { return 'UTC'; }
  }
  function zoneSelect(value) {
    var list = zones(); if (list.indexOf('UTC') < 0) list = ['UTC'].concat(list);
    if (list.indexOf(value) < 0) list = [value].concat(list);
    return h('select', { name: 'timezone' }, list.map(function (z) { return h('option', { value: z, selected: z === value }, z); }));
  }

  /* ------------------------------------------------------------ shell */
  var advanced = false;
  var TABS = ['overview', 'campaigns', 'moderation', 'predictions', 'reveals', 'capsules', 'coins', 'analytics', 'data', 'settings'];
  function drawTabs() {
    var nav = clear(document.getElementById('tabs'));
    TABS.forEach(function (t) {
      if ((t === 'moderation' || t === 'coins') && !canWrite()) return;
      if (t === 'coins' && !advanced && state.tab !== 'coins') return;
      nav.appendChild(h('button', { type: 'button', role: 'tab', 'aria-selected': state.tab === t ? 'true' : 'false',
        onclick: function () { state.tab = t; state.campaignId = null; state.capsuleId = null; go(); } }, S.tabs[t]));
    });
    if (canWrite()) nav.appendChild(h('button', { type: 'button', 'aria-expanded': advanced ? 'true' : 'false',
      onclick: function () { advanced = !advanced; drawTabs(); } }, advanced ? 'Fewer tools' : 'More tools'));
  }
  function go() {
    drawTabs();
    clear(app).appendChild(h('p', { class: 'muted' }, S.loading));
    var views = { overview: viewOverview, campaigns: viewCampaigns, moderation: viewModeration, predictions: viewPredictions,
      reveals: viewReveals, capsules: viewCapsules, coins: viewCoins, analytics: viewAnalytics, data: viewData, settings: viewSettings };
    Promise.resolve().then(views[state.tab]).catch(function (e) { clear(app).appendChild(h('p', { class: 'warn' }, S.failed + e.message)); });
  }
  function campaignPicker(current, onPick) {
    return api('GET', '/campaigns').then(function (r) {
      var list = r.campaigns || [];
      if (!list.length) return { el: empty('⏳', S.none), list: list, id: null };
      var id = current && list.some(function (c) { return c.id === current; }) ? current : list[0].id;
      var sel = h('select', { 'aria-label': S.pickCampaign, onchange: function () { onPick(sel.value); } },
        list.map(function (c) { return h('option', { value: c.id, selected: c.id === id }, c.name + ' · ' + S.status[c.status]); }));
      return { el: h('div', { class: 'row' }, h('label', {}, S.pickCampaign + ' '), sel), list: list, id: id };
    });
  }

  /* ------------------------------------------------------------ overview */
  function viewOverview() {
    return Promise.all([api('GET', '/overview'), api('GET', '/templates')]).then(function (res) {
      var o = res[0]; var tpls = res[1].templates;
      clear(app);
      var total = Object.keys(o.campaigns).reduce(function (n, k) { return n + o.campaigns[k]; }, 0);
      if (!total && canWrite()) {
        app.appendChild(h('div', { class: 'card' }, h('h2', {}, S.welcomeTitle), h('p', { class: 'help' }, S.welcomeBody),
          h('h3', {}, S.startFromTemplate),
          h('div', { class: 'row' }, tpls.filter(function (t) { return t.id !== 'cyphercon'; }).map(function (t) {
            return h('button', { type: 'button', onclick: function () { state.tab = 'campaigns'; state.newTemplate = t.id; go(); } }, t.label);
          })),
          h('h3', {}, S.tryDemo), h('p', { class: 'help' }, S.demoHelp), demoButton()));
      }
      var grid = h('div', { class: 'grid' });
      grid.appendChild(h('div', { class: 'card' }, h('h2', {}, S.tabs.campaigns),
        h('div', { class: 'row' }, Object.keys(o.campaigns).map(function (k) { return h('span', {}, pill(k, S.status[k] + ': ' + o.campaigns[k])); }))));
      grid.appendChild(h('div', { class: 'card' }, h('div', { class: 'stat' }, String(o.pending_moderation)), h('div', { class: 'muted' }, S.pendingModeration),
        h('div', { class: 'stat' }, String(o.entries)), h('div', { class: 'muted' }, S.entries)));
      grid.appendChild(h('div', { class: 'card' }, h('h2', {}, S.upcoming),
        o.upcoming.length ? h('ul', {}, o.upcoming.map(function (u) { return h('li', {}, u.name + ' · ' + fmt(u.reveal_at)); })) : h('p', { class: 'muted' }, S.none)));
      if (o.inbox && o.inbox.length) {
        grid.appendChild(h('div', { class: 'card' }, h('h2', {}, S.inbox), h('ul', {}, o.inbox.map(function (n) {
          return h('li', {}, h('button', { type: 'button', class: 'link', onclick: function () { state.tab = 'capsules'; state.capsuleId = n.capsule_id; go(); } }, n.title), ' ',
            h('button', { type: 'button', class: 'small', onclick: function () { api('POST', '/inbox/' + encodeURIComponent(n.id) + '/ack').then(go).catch(fail); } }, S.dismiss));
        }))));
      }
      if (total && canWrite()) grid.appendChild(h('div', { class: 'card' }, h('h2', {}, S.tryDemo), h('p', { class: 'help' }, S.demoHelp), demoButton()));
      app.appendChild(grid);
    });
  }
  function demoButton() {
    return h('button', { type: 'button', class: 'primary', onclick: function () {
      api('POST', '/demo', { base_url: location.origin, template: 'christmas', timezone: localZone() }).then(function (c) { state.tab = 'campaigns'; state.campaignId = c.id; state.sub = 'screens'; go(); }).catch(fail);
    } }, S.tryDemo);
  }

  /* ------------------------------------------------------------ campaigns */
  function viewCampaigns() {
    if (state.campaignId) return viewCampaign(state.campaignId);
    return Promise.all([api('GET', '/campaigns'), api('GET', '/templates')]).then(function (res) {
      var list = res[0].campaigns; var tpls = res[1].templates;
      clear(app);
      if (canWrite()) app.appendChild(newCampaignForm(tpls));
      if (!list.length) { app.appendChild(empty('⏳', S.none)); return; }
      app.appendChild(h('table', {}, h('thead', {}, h('tr', {}, [S.name, S.lifecycle, S.revealAt, S.entries, ''].map(function (x) { return h('th', {}, x); }))),
        h('tbody', {}, list.map(function (c) {
          return h('tr', {}, h('td', {}, c.name, c.demo ? [' ', pill('demo', 'DEMO')] : null), h('td', {}, pill(c.status, S.status[c.status])),
            h('td', {}, fmt(c.reveal_at, c.timezone)), h('td', {}, String(c.counts.total) + (c.counts.pending ? ' (' + c.counts.pending + ' ' + S.moderation.pending.toLowerCase() + ')' : '')),
            h('td', {}, h('button', { type: 'button', class: 'small', onclick: function () { state.campaignId = c.id; state.sub = 'settings'; go(); } }, S.open)));
        }))));
    });
  }
  function newCampaignForm(tpls) {
    var tplSel = h('select', { name: 'template' }, tpls.map(function (t) { return h('option', { value: t.id, selected: t.id === (state.newTemplate || 'blank') }, t.label); }));
    var name = h('input', { type: 'text', name: 'name', placeholder: S.name });
    return h('form', { class: 'card', onsubmit: function (ev) {
      ev.preventDefault();
      var body = { template: tplSel.value, base_url: location.origin };
      if (tplSel.value === 'christmas') body.timezone = localZone();
      if (name.value.trim()) body.name = name.value.trim();
      api('POST', '/campaigns', body).then(function (c) { state.newTemplate = null; state.campaignId = c.id; state.sub = 'settings'; go(); }).catch(fail);
    } }, h('h2', {}, S.newCampaign), h('div', { class: 'row' }, h('label', {}, S.template + ' '), tplSel, name, h('button', { type: 'submit', class: 'primary' }, S.create)));
  }

  function viewCampaign(id) {
    return api('GET', '/campaigns/' + encodeURIComponent(id)).then(function (c) {
      clear(app);
      app.appendChild(h('div', { class: 'row' }, h('button', { type: 'button', onclick: function () { state.campaignId = null; go(); } }, '← ' + S.back),
        h('h2', { class: 'grow' }, c.name), c.demo ? pill('demo', 'DEMO') : null, pill(c.status, S.status[c.status])));
      app.appendChild(lifecycleBar(c));
      var subs = ['settings', 'questions', 'submissions', 'screens', 'predictions', 'analytics'];
      app.appendChild(h('div', { class: 'subtabs', role: 'tablist' }, subs.map(function (s) {
        return h('button', { type: 'button', role: 'tab', 'aria-selected': state.sub === s ? 'true' : 'false', onclick: function () { state.sub = s; go(); } }, S.sub[s]);
      })));
      var box = h('div');
      app.appendChild(box);
      var fn = { settings: subSettings, questions: subQuestions, submissions: subSubmissions, screens: subScreens, predictions: subPredictions, analytics: subAnalytics }[state.sub];
      return fn(c, box);
    });
  }
  function lifecycleBar(c) {
    var bar = h('div', { class: 'card' }, h('div', { class: 'row' }, h('strong', {}, S.lifecycle + ':'),
      ['draft', 'collecting', 'sealed', 'scheduled', 'revealed', 'archived'].map(function (s) { return pill(s === c.status ? s : '', S.status[s]); })));
    var actions = h('div', { class: 'row' });
    function act(to, label, confirmText, cls) {
      return h('button', { type: 'button', class: cls || '', disabled: !canWrite(), onclick: function () {
        if (confirmText && !window.confirm(confirmText)) return;
        api('POST', '/campaigns/' + encodeURIComponent(c.id) + '/transition', { to: to }).then(function () { toast(S.saved); go(); }).catch(fail);
      } }, label);
    }
    if (c.status === 'draft') actions.appendChild(act('collecting', S.toCollecting, null, 'primary'));
    if (c.status === 'collecting') { actions.appendChild(act('scheduled', S.toScheduled, null, 'primary')); actions.appendChild(act('sealed', S.toSealed)); }
    if (c.status === 'sealed') { actions.appendChild(act('scheduled', S.toScheduled, null, 'primary')); actions.appendChild(act('collecting', S.reopen)); }
    if ((c.status === 'sealed' || c.status === 'scheduled') && c.reveal_at && Date.now() >= c.reveal_at) actions.appendChild(act('revealed', S.toRevealed, null, 'primary'));
    if (c.status !== 'archived') actions.appendChild(act('archived', S.toArchived, S.confirmArchive));
    if (canAdmin()) actions.appendChild(h('button', { type: 'button', class: 'danger', onclick: function () {
      if (!window.confirm(S.confirmDelete)) return;
      api('DELETE', '/campaigns/' + encodeURIComponent(c.id)).then(function () { state.campaignId = null; go(); }).catch(fail);
    } }, S.del));
    bar.appendChild(actions);
    bar.appendChild(h('div', { class: 'help' }, S.revealAt + ': ' + fmt(c.reveal_at, c.timezone) + ' (' + c.timezone + '). ' + S.notCrypto));
    return bar;
  }

  function subSettings(c, box) {
    var s = c.settings; var b = c.branding || {};
    var f = {};
    function inp(name, type, value, attrs) { f[name] = h('input', Object.assign({ type: type, name: name, value: value == null ? '' : value }, attrs || {})); return f[name]; }
    function chk(name, value) { f[name] = h('input', { type: 'checkbox', name: name, checked: !!value }); return f[name]; }
    f.description = h('textarea', { name: 'description' }, c.description);
    f.instructions = h('textarea', { name: 'instructions' }, s.instructions);
    f.timezone = zoneSelect(c.timezone);
    var vis = ['private', 'public_anonymous', 'public_attributed', 'event_display'];
    var visBoxes = vis.map(function (v) { return h('input', { type: 'checkbox', value: v, checked: s.allowed_visibilities.indexOf(v) >= 0, disabled: v === 'private' }); });
    f.default_visibility = h('select', { name: 'default_visibility' }, vis.map(function (v) { return h('option', { value: v, selected: v === s.default_visibility }, S.visibility[v]); }));
    f.theme = h('select', { name: 'theme' }, ['classic', 'terminal', 'festive', 'gold', 'romance', 'warm'].map(function (t) { return h('option', { value: t, selected: t === b.theme }, t); }));
    var form = h('form', { class: 'grid', onsubmit: function (ev) {
      ev.preventDefault();
      var tz = f.timezone.value;
      var body = {
        name: f.name.value, description: f.description.value, timezone: tz,
        opens_at: fromLocalInput(f.opens_at.value, tz), closes_at: fromLocalInput(f.closes_at.value, tz),
        reveal_at: fromLocalInput(f.reveal_at.value, tz), expires_at: fromLocalInput(f.expires_at.value, tz),
        base_url: f.base_url.value.trim(),
        branding: { theme: f.theme.value, accent: f.accent.value, background: f.background.value, text: f.text.value, logo_text: f.logo_text.value },
        settings: {
          instructions: f.instructions.value, allow_anonymous: f.allow_anonymous.checked, allow_names: f.allow_names.checked,
          require_moderation: f.require_moderation.checked, voting_enabled: f.voting_enabled.checked, show_counts: f.show_counts.checked,
          per_participant: Number(f.per_participant.value), default_visibility: f.default_visibility.value,
          retention_days: f.retention_days.value === '' ? null : Number(f.retention_days.value),
        },
      };
      var sealed = ['sealed', 'scheduled', 'revealed'].indexOf(c.status) >= 0;
      if (sealed) { delete body.opens_at; delete body.closes_at; if (c.status === 'revealed') delete body.reveal_at; }
      else {
        body.settings.max_chars = Number(f.max_chars.value);
        body.settings.allowed_visibilities = visBoxes.filter(function (x) { return x.checked; }).map(function (x) { return x.value; });
      }
      if (body.reveal_at === toIso(c.reveal_at)) delete body.reveal_at;
      api('PATCH', '/campaigns/' + encodeURIComponent(c.id), body).then(function () { toast(S.saved); go(); }).catch(fail);
    } },
      h('div', { class: 'card' },
        h('label', { class: 'field' }, S.name, inp('name', 'text', c.name)),
        h('label', { class: 'field' }, S.description, f.description),
        h('label', { class: 'field' }, S.instructions, f.instructions),
        h('label', { class: 'field' }, S.baseUrl, inp('base_url', 'url', c.base_url, { placeholder: 'http://192.168.1.10:3001' })),
        h('div', { class: 'help' }, S.baseUrlHelp)),
      h('div', { class: 'card' },
        h('label', { class: 'field' }, S.timezone, f.timezone), h('div', { class: 'help' }, S.timesInZone),
        h('label', { class: 'field' }, S.opensAt, inp('opens_at', 'datetime-local', toLocalInput(c.opens_at, c.timezone))),
        h('label', { class: 'field' }, S.closesAt, inp('closes_at', 'datetime-local', toLocalInput(c.closes_at, c.timezone))),
        h('div', { class: 'help' }, S.closeHint),
        h('label', { class: 'field' }, S.revealAt, inp('reveal_at', 'datetime-local', toLocalInput(c.reveal_at, c.timezone))),
        h('label', { class: 'field' }, S.expiresAt, inp('expires_at', 'datetime-local', toLocalInput(c.expires_at, c.timezone))),
        h('label', { class: 'field' }, S.retentionDays, inp('retention_days', 'number', s.retention_days, { min: 1 }))),
      h('div', { class: 'card' },
        h('label', { class: 'check' }, chk('allow_anonymous', s.allow_anonymous), S.allowAnonymous),
        h('label', { class: 'check' }, chk('allow_names', s.allow_names), S.allowNames),
        h('label', { class: 'check' }, chk('require_moderation', s.require_moderation), S.requireModeration),
        h('label', { class: 'check' }, chk('voting_enabled', s.voting_enabled), S.votingEnabled),
        h('label', { class: 'check' }, chk('show_counts', s.show_counts), S.showCounts),
        h('label', { class: 'field' }, S.maxChars, inp('max_chars', 'number', s.max_chars, { min: 20, max: 4000 })),
        h('label', { class: 'field' }, S.perParticipant, inp('per_participant', 'number', s.per_participant, { min: 1, max: 100 })),
        h('div', {}, h('div', {}, S.allowedVisibilities), vis.map(function (v, i) { return h('label', { class: 'check' }, visBoxes[i], S.visibility[v]); })),
        h('label', { class: 'field' }, S.defaultVisibility, f.default_visibility)),
      h('div', { class: 'card' }, h('h3', {}, S.colors),
        h('label', { class: 'field' }, S.theme, f.theme),
        h('div', { class: 'row' }, h('label', {}, S.accent + ' ', inp('accent', 'color', b.accent)), h('label', {}, S.background + ' ', inp('background', 'color', b.background)),
          h('label', {}, S.textColor + ' ', inp('text', 'color', b.text))),
        h('label', { class: 'field' }, S.logoText, inp('logo_text', 'text', b.logo_text || '')),
        canWrite() && c.status !== 'archived' ? h('button', { type: 'submit', class: 'primary' }, S.save) : null));
    box.appendChild(form);
  }
  function toIso(ms) { return ms == null ? null : new Date(ms).toISOString(); }

  function subQuestions(c, box) {
    return api('GET', '/campaigns/' + encodeURIComponent(c.id) + '/questions').then(function (r) {
      var locked = ['sealed', 'scheduled', 'revealed', 'archived'].indexOf(c.status) >= 0;
      if (locked) box.appendChild(h('p', { class: 'help' }, S.questionsLocked));
      var tbody = h('tbody');
      r.questions.forEach(function (q) {
        var act = h('input', { type: 'checkbox', checked: q.active, disabled: !canWrite(), 'aria-label': S.active, onchange: function () {
          api('PATCH', '/questions/' + encodeURIComponent(q.id), { active: act.checked }).then(function () { toast(S.saved); }).catch(fail);
        } });
        tbody.appendChild(h('tr', {}, h('td', { class: 'txt' }, q.text), h('td', {}, S.kinds[q.kind] || q.kind), h('td', {}, act),
          h('td', {}, canWrite() && !locked ? h('button', { type: 'button', class: 'small danger', onclick: function () {
            api('DELETE', '/questions/' + encodeURIComponent(q.id)).then(go).catch(fail);
          } }, S.del) : null)));
      });
      box.appendChild(h('table', {}, h('thead', {}, h('tr', {}, [S.questionText, S.kind, S.active, ''].map(function (x) { return h('th', {}, x); }))), tbody));
      if (canWrite() && !locked) {
        var text = h('input', { type: 'text', placeholder: S.questionText, class: 'grow' });
        var kind = h('select', {}, ['message', 'prediction', 'memory'].map(function (k) { return h('option', { value: k }, S.kinds[k]); }));
        box.appendChild(h('form', { class: 'row', onsubmit: function (ev) {
          ev.preventDefault();
          api('POST', '/campaigns/' + encodeURIComponent(c.id) + '/questions', { text: text.value, kind: kind.value }).then(go).catch(fail);
        } }, text, kind, h('button', { type: 'submit', class: 'primary' }, S.addQuestion)));
      }
    });
  }

  function subSubmissions(c, box) { return moderationTable(c.id, box); }

  function moderationTable(campaignId, box) {
    var filt = state.modFilter || { moderation: 'pending', q: '', vis: 'public' };
    var LIM = 100; var off = Math.max(0, Math.floor(Number(filt.offset)) || 0);
    var params = '?visibility=' + encodeURIComponent(filt.vis || '') + '&limit=' + LIM + '&offset=' + off + (filt.moderation ? '&moderation=' + encodeURIComponent(filt.moderation) : '') + (filt.q ? '&q=' + encodeURIComponent(filt.q) : '');
    return api('GET', '/campaigns/' + encodeURIComponent(campaignId) + '/submissions' + params).then(function (r) {
      var modSel = h('select', { 'aria-label': 'moderation filter', onchange: function () { filt.moderation = modSel.value; filt.offset = 0; state.modFilter = filt; go(); } },
        h('option', { value: '' }, S.filterAll), ['pending', 'approved', 'rejected', 'hidden'].map(function (m) { return h('option', { value: m, selected: filt.moderation === m }, S.moderation[m]); }));
      var visSel = h('select', { 'aria-label': 'visibility filter', onchange: function () { filt.vis = visSel.value; filt.offset = 0; state.modFilter = filt; go(); } },
        h('option', { value: 'public', selected: filt.vis === 'public' }, S.publicEntries), h('option', { value: 'private', selected: filt.vis === 'private' }, S.privateEntries),
        h('option', { value: '', selected: !filt.vis }, S.filterAll));
      var q = h('input', { type: 'search', placeholder: S.search, value: filt.q || '' });
      box.appendChild(h('form', { class: 'row', onsubmit: function (ev) { ev.preventDefault(); filt.q = q.value; state.modFilter = filt; go(); } }, visSel, modSel, q, h('button', { type: 'submit' }, S.search),
        h('span', { class: 'muted' }, r.total + ' ' + S.entries)));
      if (!r.items.length) { box.appendChild(empty('📭', S.none)); return; }
      var checks = [];
      var reason = h('input', { type: 'text', placeholder: S.reason });
      function bulk(action) {
        var ids = checks.filter(function (x) { return x.el.checked; }).map(function (x) { return x.id; });
        if (!ids.length) return;
        api('POST', '/moderation', { ids: ids, action: action, reason: reason.value }).then(function (res) { toast(S.saved + ': ' + res.changed); go(); }).catch(fail);
      }
      box.appendChild(h('div', { class: 'row' }, ['approve', 'reject', 'hide', 'restore'].map(function (a) {
        return h('button', { type: 'button', class: a === 'approve' ? 'primary' : '', onclick: function () { bulk(a); } }, S[a]);
      }), reason));
      var all = h('input', { type: 'checkbox', 'aria-label': S.selected, onchange: function () { checks.forEach(function (x) { if (!x.el.disabled) x.el.checked = all.checked; }); } });
      var tbody = h('tbody');
      r.items.forEach(function (s) {
        var cb = h('input', { type: 'checkbox', disabled: s.visibility === 'private', 'aria-label': S.selected });
        checks.push({ el: cb, id: s.id });
        var hist = h('div');
        tbody.appendChild(h('tr', {}, h('td', {}, cb),
          h('td', { class: 'txt' }, h('div', { class: 'muted' }, s.question), s.sealed ? h('em', { class: 'muted' }, S.sealedText) : s.text,
            s.display_name ? h('div', { class: 'muted' }, '— ' + s.display_name) : null, hist),
          h('td', {}, S.visibility[s.visibility], s.consent_reuse ? h('div', { class: 'muted' }, S.keptForReuse) : null),
          h('td', {}, s.visibility === 'private' ? pill('', S.notModerated) : pill(s.moderation, S.moderation[s.moderation]), s.displayable ? h('div', { class: 'muted' }, S.displayable) : null),
          h('td', {}, fmt(s.created_at)),
          h('td', {}, h('button', { type: 'button', class: 'small link', onclick: function () {
            api('GET', '/submissions/' + encodeURIComponent(s.id) + '/history').then(function (x) {
              clear(hist).appendChild(h('ul', { class: 'muted' }, x.history.map(function (e) { return h('li', {}, fmt(e.at) + ': ' + e.action + ' (' + e.from_state + ' → ' + e.to_state + ')' + (e.reason ? ' "' + e.reason + '"' : '')); })));
            }).catch(fail);
          } }, S.history),
          canAdmin() ? h('button', { type: 'button', class: 'small link danger', onclick: function () {
            if (!window.confirm(S.confirmDeleteEntry)) return;
            api('DELETE', '/submissions/' + encodeURIComponent(s.id)).then(function () { toast(S.entryDeleted); go(); }).catch(fail);
          } }, S.deleteEntry) : null)));
      });
      box.appendChild(h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, all), ['', S.colVisibility, S.colStatus, S.colReceived, ''].map(function (x) { return h('th', {}, x); }))), tbody));
      box.appendChild(pager(r.total, off, LIM, function (o) { filt.offset = o; state.modFilter = filt; go(); }));
    });
  }

  function subScreens(c, box) {
    return api('GET', '/campaigns/' + encodeURIComponent(c.id) + '/codes').then(function (k) {
      var qr = h('div', { class: 'qrbox', 'aria-label': 'QR code' });
      if (k.qr_svg) {
        // security-ok(dom-html-sink): parsed as SVG (not HTML) from our own server-built QR; only an svg root element is imported
        var doc = new DOMParser().parseFromString(k.qr_svg, 'image/svg+xml');
        if (doc.documentElement && doc.documentElement.nodeName === 'svg') qr.appendChild(document.importNode(doc.documentElement, true));
      }
      box.appendChild(h('div', { class: 'grid' },
        h('div', { class: 'card' }, h('h3', {}, S.submitUrl), k.submit_url ? h('div', { class: 'row' }, h('a', { href: k.submit_url, target: '_blank', rel: 'noopener' }, k.submit_url), copyBtn(k.submit_url)) : h('p', { class: 'warn' }, S.baseUrlHelp), qr,
          h('p', { class: 'help' }, S.fenceNote)),
        h('div', { class: 'card' }, h('h3', {}, S.displayCode), h('div', { class: 'key' }, k.display_code), h('div', { class: 'row' }, copyBtn(k.display_code)),
          h('p', { class: 'help' }, S.screensHelp),
          h('h3', {}, S.voteUrl), k.vote_url ? h('div', { class: 'row' }, h('a', { href: k.vote_url, target: '_blank', rel: 'noopener' }, k.vote_url), copyBtn(k.vote_url)) : null,
          canAdmin() ? h('button', { type: 'button', class: 'danger', onclick: function () {
            if (!window.confirm(S.confirmRotate)) return;
            api('POST', '/campaigns/' + encodeURIComponent(c.id) + '/rotate-codes').then(function () { toast(S.saved); go(); }).catch(fail);
          } }, S.rotate) : null)));
      return api('GET', '/campaigns/' + encodeURIComponent(c.id) + '/preview-feed').then(function (f) {
        box.appendChild(h('div', { class: 'card' }, h('h3', {}, S.previewFeed),
          h('p', { class: 'muted' }, (f.revealed ? S.status.revealed : S.status.sealed) + ' · ' + f.entries.length + ' ' + S.entries + (f.stats ? ' · ' + f.stats.entries + ' total' : '')),
          f.entries.slice(0, 5).map(function (e) { return h('p', {}, h('span', { class: 'muted' }, e.question + ': '), e.text, e.by ? ' — ' + e.by : ''); })));
      });
    });
  }

  function predictionsTable(campaignId, box) {
    var LIM = 100; var off = Math.max(0, Math.floor(Number(state.predOffset)) || 0);
    return Promise.all([api('GET', '/campaigns/' + encodeURIComponent(campaignId) + '/predictions?limit=' + LIM + '&offset=' + off), api('GET', '/campaigns/' + encodeURIComponent(campaignId) + '/leaderboard')]).then(function (res) {
      var preds = res[0].predictions; var lb = res[1].leaderboard; var ptotal = res[0].total;
      if (!preds.length) { box.appendChild(empty('🔮', S.none)); return; }
      box.appendChild(h('p', { class: 'help' }, S.outcomeAfterReveal));
      var tbody = h('tbody');
      preds.forEach(function (p) {
        var actual = h('textarea', { 'aria-label': S.outcome }, p.outcome || '');
        var comm = h('input', { type: 'text', placeholder: S.commentary, value: p.commentary || '' });
        var ver = h('select', { 'aria-label': S.verdict }, h('option', { value: '' }, '-'), Object.keys(S.verdicts).map(function (v) { return h('option', { value: v, selected: p.verdict === v }, S.verdicts[v]); }));
        tbody.appendChild(h('tr', {}, h('td', { class: 'txt' }, h('div', { class: 'muted' }, p.question), p.sealed ? h('em', { class: 'muted' }, S.sealedText) : p.prediction, p.by ? h('div', { class: 'muted' }, '— ' + p.by) : null,
          h('div', { class: 'muted' }, fmt(p.predicted_at))),
          h('td', {}, pill(p.moderation, S.moderation[p.moderation])),
          h('td', {}, p.sealed || !canWrite() ? (p.outcome || '-') : h('div', {}, actual, comm, ver, h('button', { type: 'button', class: 'small primary', onclick: function () {
            api('POST', '/predictions/' + encodeURIComponent(p.id) + '/outcome', { actual_text: actual.value, commentary: comm.value, verdict: ver.value || null }).then(function () { toast(S.saved); }).catch(fail);
          } }, S.recordOutcome))),
          h('td', {}, Object.keys(S.verdicts).map(function (v) { return p.votes[v] ? h('div', { class: 'muted' }, S.verdicts[v] + ': ' + p.votes[v]) : null; }))));
      });
      box.appendChild(h('table', {}, h('thead', {}, h('tr', {}, [S.prediction, S.colStatus, S.outcome, S.votes].map(function (x) { return h('th', {}, x); }))), tbody));
      box.appendChild(pager(ptotal, off, LIM, function (o) { state.predOffset = o; go(); }));
      box.appendChild(h('h3', {}, S.leaderboard));
      box.appendChild(h('p', { class: 'help' }, S.showOfHands));
      if (!lb.length) box.appendChild(h('p', { class: 'muted' }, S.none));
      else box.appendChild(h('ol', {}, lb.map(function (r) { return h('li', {}, r.prediction + (r.by ? ' — ' + r.by : '') + ' · ' + S.verdicts.correct + ': ' + r.votes.correct + ', ' + S.votes + ': ' + r.votes.total); })));
    });
  }
  function subPredictions(c, box) { return predictionsTable(c.id, box); }

  function analyticsView(campaignId, box) {
    return api('GET', '/campaigns/' + encodeURIComponent(campaignId) + '/analytics').then(function (a) {
      function bars(title, rows, key) {
        var max = rows.reduce(function (m, r) { return Math.max(m, r.n); }, 1);
        return h('div', { class: 'card' }, h('h3', {}, title), rows.length ? h('table', {}, h('tbody', {}, rows.map(function (r) {
          return h('tr', {}, h('td', { class: 'txt' }, String(r[key])), h('td', { style: 'width:45%' }, h('div', { class: 'bar', style: 'width:' + Math.max(2, Math.round(100 * r.n / max)) + '%' })), h('td', {}, String(r.n)));
        }))) : h('p', { class: 'muted' }, S.none));
      }
      box.appendChild(h('div', { class: 'grid' },
        h('div', { class: 'card' }, h('div', { class: 'stat' }, String(a.participants)), h('div', { class: 'muted' }, 'participants'),
          h('div', { class: 'stat' }, String(a.votes)), h('div', { class: 'muted' }, S.votes),
          h('div', { class: 'stat' }, String(a.named_entries)), h('div', { class: 'muted' }, 'entries with a name or handle')),
        bars(S.questionText, a.by_question, 'question'),
        bars('Visibility', a.by_visibility.map(function (r) { return { visibility: S.visibility[r.visibility] || r.visibility, n: r.n }; }), 'visibility'),
        bars('Moderation', a.by_moderation.map(function (r) { return { moderation: S.moderation[r.moderation] || r.moderation, n: r.n }; }), 'moderation'),
        bars('Per day (UTC)', a.by_day, 'day')));
      box.appendChild(h('p', { class: 'help' }, 'Counts only. Analytics never leave this server and never include message text.'));
    });
  }
  function subAnalytics(c, box) { return analyticsView(c.id, box); }

  /* ------------------------------------------------------------ cross-campaign tabs */
  function pickedView(key, render) {
    return campaignPicker(state[key], function (id) { state[key] = id; state.predOffset = 0; if (state.modFilter) state.modFilter.offset = 0; go(); }).then(function (p) {
      clear(app).appendChild(p.el);
      if (!p.id) return;
      state[key] = p.id;
      var box = h('div'); app.appendChild(box);
      return render(p.id, box);
    });
  }
  function viewModeration() { return pickedView('modCampaign', moderationTable); }
  function viewPredictions() { return pickedView('predCampaign', predictionsTable); }
  function viewAnalytics() { return pickedView('anaCampaign', analyticsView); }

  function viewReveals() {
    return api('GET', '/reveals').then(function (r) {
      clear(app);
      app.appendChild(h('p', { class: 'help' }, S.notCrypto));
      app.appendChild(h('h2', {}, S.upcoming));
      app.appendChild(r.upcoming.length ? h('table', {}, h('tbody', {}, r.upcoming.map(function (u) {
        return h('tr', {}, h('td', {}, u.name), h('td', {}, pill(u.status, S.status[u.status])), h('td', {}, fmt(u.reveal_at)), h('td', { class: 'muted' }, u.target_type));
      }))) : empty('🗓️', S.none));
      app.appendChild(h('h2', {}, 'History'));
      app.appendChild(r.past.length ? h('table', {}, h('tbody', {}, r.past.map(function (e) {
        return h('tr', {}, h('td', {}, e.name || e.target_type), h('td', {}, e.action), h('td', {}, fmt(e.executed_at)),
          h('td', { class: 'muted' }, e.late_ms > 60000 ? 'late by ' + Math.round(e.late_ms / 60000) + ' min (server was down)' : 'on time'));
      }))) : h('p', { class: 'muted' }, S.none));
    });
  }

  /* ------------------------------------------------------------ capsules */
  function viewCapsules() {
    if (state.capsuleId) return viewCapsule(state.capsuleId);
    return api('GET', '/capsules').then(function (r) {
      clear(app);
      app.appendChild(h('p', { class: 'help' }, S.capsulePrivate));
      var title = h('input', { type: 'text', placeholder: S.title });
      var type = h('select', {}, Object.keys(S.capsuleTypes).map(function (k) { return h('option', { value: k }, S.capsuleTypes[k]); }));
      var tz = zoneSelect(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
      var when = h('input', { type: 'datetime-local', 'aria-label': S.revealAt });
      app.appendChild(h('form', { class: 'card', onsubmit: function (ev) {
        ev.preventDefault();
        api('POST', '/capsules', { title: title.value, type: type.value, timezone: tz.value, reveal_at: fromLocalInput(when.value, tz.value) })
          .then(function (c) { state.capsuleId = c.id; go(); }).catch(fail);
      } }, h('h2', {}, S.capsuleNew), h('div', { class: 'row' }, title, type), h('div', { class: 'row' }, h('label', {}, S.revealAt + ' '), when, tz),
        h('button', { type: 'submit', class: 'primary' }, S.create)));
      app.appendChild(h('div', { class: 'row' }, h('button', { type: 'button', onclick: function () { download('/capsules-export', 'timetinker-my-capsules.json'); } }, S.exportMine)));
      if (!r.capsules.length) { app.appendChild(empty('💌', S.none)); return; }
      app.appendChild(h('table', {}, h('tbody', {}, r.capsules.map(function (c) {
        return h('tr', {}, h('td', {}, c.title), h('td', {}, S.capsuleTypes[c.type] || c.type), h('td', {}, pill(c.status, S.status[c.status])),
          h('td', {}, fmt(c.reveal_at, c.timezone)), h('td', {}, String(c.entry_count)),
          h('td', {}, h('button', { type: 'button', class: 'small', onclick: function () { state.capsuleId = c.id; go(); } }, S.open)));
      }))));
    });
  }
  function viewCapsule(id) {
    return api('GET', '/capsules/' + encodeURIComponent(id)).then(function (c) {
      clear(app);
      app.appendChild(h('div', { class: 'row' }, h('button', { type: 'button', onclick: function () { state.capsuleId = null; go(); } }, '← ' + S.back),
        h('h2', { class: 'grow' }, c.title), pill(c.status, S.status[c.status])));
      app.appendChild(h('p', { class: 'help' }, S.revealAt + ': ' + fmt(c.reveal_at, c.timezone) + '. ' + S.notCrypto));
      if (!c.readable) { app.appendChild(empty('🔒', S.sealedCapsule + ' (' + c.entry_count + ' ' + S.entries + ')')); }
      else {
        c.entries.forEach(function (e) {
          var ta = h('textarea', { 'aria-label': 'entry', disabled: !c.editable }, e.text);
          app.appendChild(h('div', { class: 'card' }, h('div', { class: 'muted' }, (S.kinds[e.kind] || e.kind) + ' · ' + fmt(e.created_at) + (e.revision > 1 ? ' · ' + e.revision + ' ' + S.revisions : '')), ta,
            c.editable ? h('div', { class: 'row' }, h('button', { type: 'button', onclick: function () { api('PATCH', '/entries/' + encodeURIComponent(e.id), { text: ta.value }).then(go).catch(fail); } }, S.save),
              h('button', { type: 'button', class: 'danger', onclick: function () { api('DELETE', '/entries/' + encodeURIComponent(e.id)).then(go).catch(fail); } }, S.del)) : null));
        });
        (c.predictions || []).forEach(function (p) {
          var actual = h('textarea', { 'aria-label': S.outcome }, p.actual_text || '');
          if (c.status === 'revealed' || c.status === 'archived') {
            app.appendChild(h('div', { class: 'card' }, h('h3', {}, S.prediction), h('p', {}, p.original_text), h('label', { class: 'field' }, S.outcome, actual),
              h('button', { type: 'button', onclick: function () { api('POST', '/predictions/' + encodeURIComponent(p.id) + '/outcome', { actual_text: actual.value }).then(function () { toast(S.saved); }).catch(fail); } }, S.recordOutcome)));
          }
        });
      }
      if (c.editable) {
        var text = h('textarea', { 'aria-label': S.addEntry });
        var kind = h('select', {}, ['message', 'prediction', 'memory'].map(function (k) { return h('option', { value: k, selected: (c.type === k) || (c.type === 'personal' && k === 'message') }, S.kinds[k]); }));
        app.appendChild(h('form', { class: 'card', onsubmit: function (ev) { ev.preventDefault(); api('POST', '/capsules/' + encodeURIComponent(c.id) + '/entries', { text: text.value, kind: kind.value }).then(go).catch(fail); } },
          h('h3', {}, S.addEntry), text, h('div', { class: 'row' }, kind, h('button', { type: 'submit', class: 'primary' }, S.add))));
        app.appendChild(h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', onclick: function () {
          api('POST', '/capsules/' + encodeURIComponent(c.id) + '/transition', { to: 'scheduled' }).then(go).catch(fail);
        } }, S.seal)));
      }
      app.appendChild(h('div', { class: 'row' }, h('button', { type: 'button', class: 'danger', onclick: function () {
        if (!window.confirm(S.confirmDelete)) return;
        api('DELETE', '/capsules/' + encodeURIComponent(c.id)).then(function () { state.capsuleId = null; go(); }).catch(fail);
      } }, S.del)));
    });
  }

  /* ------------------------------------------------------------ coins */
  function viewCoins() {
    return api('GET', '/artifacts?limit=200').then(function (r) {
      clear(app);
      app.appendChild(h('p', { class: 'help' }, S.coinsHelp));
      if (canAdmin()) {
        var prefix = h('input', { type: 'text', placeholder: 'CC27-FN', 'aria-label': S.prefix });
        var count = h('input', { type: 'number', min: 1, max: 1000, value: 100, 'aria-label': S.count });
        var label = h('input', { type: 'text', placeholder: S.label });
        app.appendChild(h('form', { class: 'card', onsubmit: function (ev) {
          ev.preventDefault();
          api('POST', '/artifacts/batches', { prefix: prefix.value, count: Number(count.value), label: label.value }).then(function (b) {
            saveBlob(new Blob([b.csv], { type: 'text/csv' }), 'timetinker-' + prefix.value.toUpperCase() + '-claim-codes.csv');
            toast(S.saved + ': ' + b.items.length);
            go();
          }).catch(fail);
        } }, h('h2', {}, S.generate), h('div', { class: 'row' }, prefix, count, label, h('button', { type: 'submit', class: 'primary' }, S.generate)), h('p', { class: 'help warn' }, S.downloadCsv)));
      }
      if (!r.items.length) { app.appendChild(empty('🪙', S.none)); return; }
      var detail = h('div');
      app.appendChild(h('table', {}, h('tbody', {}, r.items.map(function (a) {
        return h('tr', {}, h('td', {}, h('button', { type: 'button', class: 'link', onclick: function () {
          api('GET', '/artifacts/' + encodeURIComponent(a.id)).then(function (x) {
            clear(detail).appendChild(h('div', { class: 'card' }, h('h3', {}, x.serial), x.links.length ? h('ul', {}, x.links.map(function (l) {
              return h('li', {}, (l.campaign || '') + ' · ' + fmt(l.linked_at) + ': ' + (l.text === null ? '(sealed or not displayed)' : l.text));
            })) : h('p', { class: 'muted' }, S.none)));
          }).catch(fail);
        } }, a.serial)), h('td', {}, a.label), h('td', { class: 'muted' }, a.batch), h('td', {}, a.links + ' ' + S.links));
      }))));
      app.appendChild(detail);
    });
  }

  /* ------------------------------------------------------------ data */
  function viewData() {
    clear(app);
    var box = h('div', { class: 'grid' });
    box.appendChild(h('div', { class: 'card' }, h('h2', {}, S.tabs.data),
      canAdmin() ? h('div', { class: 'row' }, h('button', { type: 'button', onclick: function () { download('/export?scope=backup', 'timetinker-backup.json'); } }, S.exportBackup)) : null,
      canWrite() ? h('div', { class: 'row' }, h('button', { type: 'button', onclick: function () { download('/export?scope=public', 'timetinker-public.json'); } }, S.exportPublic)) : null,
      canWrite() ? h('p', { class: 'muted' }, S.exportPublicNote) : null,
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: function () { download('/capsules-export', 'timetinker-my-capsules.json'); } }, S.exportMine))));
    var file = h('input', { type: 'file', accept: 'application/json,.json' });
    var capFile = h('input', { type: 'file', accept: 'application/json,.json' });
    function readJson(input, path) {
      var f = input.files && input.files[0];
      if (!f) return;
      if (f.size > 8 * 1024 * 1024) { toast('File too large', true); return; }
      f.text().then(function (t) { return api('POST', path, JSON.parse(t)); }).then(function (r) { toast(S.imported + ': ' + JSON.stringify(r)); }).catch(fail);
    }
    if (canAdmin()) box.appendChild(h('div', { class: 'card' }, h('h2', {}, S.importArchive), h('p', { class: 'help' }, S.importHelp), file,
      h('button', { type: 'button', class: 'primary', onclick: function () { readJson(file, '/import'); } }, S.importArchive)));
    box.appendChild(h('div', { class: 'card' }, h('h2', {}, S.importMine), capFile,
      h('button', { type: 'button', onclick: function () { readJson(capFile, '/capsules-import'); } }, S.importMine)));
    app.appendChild(box);
    if (canAdmin()) {
      return api('GET', '/audit?limit=100').then(function (r) {
        app.appendChild(h('h2', {}, S.audit));
        app.appendChild(h('table', {}, h('tbody', {}, r.audit.map(function (a) {
          return h('tr', {}, h('td', {}, fmt(a.at)), h('td', {}, a.actor), h('td', {}, a.action), h('td', { class: 'muted' }, a.target_type + ' ' + a.target_id), h('td', { class: 'muted' }, a.detail));
        }))));
      });
    }
  }

  function viewSettings() {
    clear(app);
    app.appendChild(h('div', { class: 'card' }, h('h2', {}, S.tabs.settings), h('p', { class: 'help' }, S.settingsHelp), h('p', { class: 'help' }, S.fenceNote), h('p', { class: 'help' }, S.notCrypto)));
    if (!canAdmin()) return;
    return api('GET', '/maintenance').then(function (m) {
      var s = m.snapshots || {};
      var mb = function (b) { return b == null ? '-' : (b / 1048576).toFixed(1) + ' MiB'; };
      app.appendChild(h('div', { class: 'card' }, h('h2', {}, S.maintenance),
        h('p', { class: 'help' }, S.snapshotHelp),
        h('table', {}, h('tbody', {},
          h('tr', {}, h('th', {}, S.snapLast), h('td', {}, s.last_ok_at ? fmt(s.last_ok_at) : S.none)),
          h('tr', {}, h('th', {}, S.snapSize), h('td', {}, mb(s.last_bytes) + (s.last_ms != null ? ' · ' + s.last_ms + ' ms' : ''))),
          h('tr', {}, h('th', {}, S.snapKept), h('td', {}, String(s.kept || 0) + ' / ' + String(s.keep || 7))),
          h('tr', {}, h('th', {}, S.snapState), h('td', {}, s.running ? S.snapRunning : s.last_error ? h('span', { class: 'warn' }, S.snapFailed + ' (' + s.last_error + ', ' + s.consecutive_failures + 'x) · ' + S.snapNext + ' ' + fmt(s.next_attempt_at)) : S.snapOk)),
          h('tr', {}, h('th', {}, S.schema), h('td', {}, String(m.schema_version)))))));
    });
  }

  /* ------------------------------------------------------------ boot */
  window.ScreenTinker.onContext(function (c) {
    var first = !ctx;
    ctx = c;
    if (!c.role) { clear(app).appendChild(h('p', {}, S.needMember)); return; }
    if (first) go();
  });
})();
