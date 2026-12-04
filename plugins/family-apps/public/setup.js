// Family wall setup: time zone, the wall key, wall links and the slide fields.
(function () {
  'use strict';
  var FA = window.FA; var S = FA.S; var h = FA.h;
  var P = FA.page(render);
  var shownKey = null;   // only in memory, only right after it was made

  var FIELDS = ['today', 'tonight_dinner', 'tomorrow_dinner', 'dinner_0 ... dinner_6', 'notes_text', 'notes_count',
    'note_1 ... note_N', 'grocery_list', 'grocery_count', 'chores_done', 'chores_total', 'chores_left', 'rewards_pending',
    'members_count', 'member_1_name', 'member_1_coins', 'member_1_progress', 'member_1_percent', 'member_1_chores_left'];

  function wallUrl(view, key) {
    return location.origin + '/plugins/family-apps/wall.html?view=' + encodeURIComponent(view) + '#key=' + encodeURIComponent(key);
  }

  function download() {
    FA.api('GET', '/export').then(function (data) {
      var url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      var a = h('a', { href: url, download: 'family-apps.json' });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }).catch(FA.fail);
  }

  function render(s, root) {
    FA.clear(root);
    var tz = h('input', { type: 'text', maxlength: 64, value: s.settings.timezone, 'aria-label': S.timezone });
    var tzForm = h('form', { class: 'row', onsubmit: function (e) {
      e.preventDefault();
      P.run('PUT', '/settings', { timezone: tz.value }).then(function (r) { if (r) FA.toast(S.saved); });
    } }, tz, h('button', { type: 'submit', class: 'primary' }, S.save));

    var keyBody = [h('p', { class: 'help' }, S.kioskHelp)];
    keyBody.push(h('p', null, s.kiosk.enabled ? S.kioskOn + new Date(s.kiosk.created_at).toLocaleDateString() + ').' : S.kioskNone));
    if (shownKey) {
      keyBody.push(h('p', null, S.keyOnce), h('div', { class: 'key' }, shownKey));
      keyBody.push(h('h2', { style: 'margin-top:14px' }, S.wallLinks));
      keyBody.push(h('ul', { class: 'list' }, Object.keys(S.wallViews).map(function (v) {
        return h('li', null, h('span', { style: 'width:110px' }, S.wallViews[v]), h('span', { class: 'grow key' }, wallUrl(v, shownKey)));
      })));
    }
    keyBody.push(h('div', { class: 'row' },
      h('button', { type: 'button', class: 'primary', onclick: function () {
        P.run('POST', '/kiosk-key').then(function (r) { if (r && r.key) { shownKey = r.key; render(r.state, root); } });
      } }, s.kiosk.enabled ? S.rotateKey : S.newKey),
      s.kiosk.enabled ? h('button', { type: 'button', onclick: function () {
        if (window.confirm(S.confirmRemove)) { shownKey = null; P.run('DELETE', '/kiosk-key'); }
      } }, S.revokeKey) : null));

    root.appendChild(h('div', { class: 'grid' },
      h('div', { class: 'card' }, h('h2', null, S.timezone), tzForm),
      h('div', { class: 'card' }, h('h2', null, S.kioskKey), keyBody),
      h('div', { class: 'card' }, h('h2', null, S.yourData), h('p', { class: 'help' }, S.yourDataHelp),
        h('button', { type: 'button', onclick: download }, S.download)),
      h('div', { class: 'card' }, h('h2', null, S.slideKeys), h('p', { class: 'help' }, S.slideHelp),
        h('ul', { class: 'list' }, FIELDS.map(function (f) { return h('li', null, h('code', null, f)); })))));
  }
})();
