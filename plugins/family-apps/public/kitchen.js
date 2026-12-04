// Groceries and dinner: a shared grocery list and a two-week dinner planner.
(function () {
  'use strict';
  var FA = window.FA; var S = FA.S; var h = FA.h;
  var P = FA.page(render);

  function addDays(date, n) {
    var p = date.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
  }
  function weekday(date) {
    var p = date.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
  }

  function render(s, root) {
    FA.clear(root);
    root.appendChild(h('div', { class: 'grid' }, groceryCard(s), dinnerCard(s)));
  }

  function groceryCard(s) {
    var form = h('form', { class: 'row', onsubmit: function (e) {
      e.preventDefault();
      P.run('POST', '/grocery', { text: form.elements.text.value }).then(function (r) { if (r) form.reset(); });
    } },
    h('input', { type: 'text', name: 'text', maxlength: s.limits.grocery_text, placeholder: S.groceryItem, required: 'required' }),
    h('button', { class: 'primary', type: 'submit' }, S.add));
    return h('div', { class: 'card' },
      h('h2', null, S.grocery),
      s.grocery.length ? h('ul', { class: 'list' }, s.grocery.map(function (g) {
        return h('li', null,
          h('input', { type: 'checkbox', checked: g.done, 'aria-label': g.text, onchange: function (e) { P.run('PATCH', '/grocery/' + g.id, { done: e.target.checked }); } }),
          h('span', { class: 'grow' + (g.done ? ' struck' : '') }, g.text),
          h('button', { type: 'button', class: 'small', onclick: function () { P.run('DELETE', '/grocery/' + g.id); } }, S.remove));
      })) : h('p', { class: 'muted' }, S.noGrocery),
      form,
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: function () { P.run('POST', '/grocery/clear-done'); } }, S.clearDone)));
  }

  function dinnerRow(s, date, i) {
    var input = h('input', { type: 'text', maxlength: s.limits.dinner, value: s.dinners[date] || '', placeholder: S.dinnerPlaceholder, 'aria-label': date });
    return h('form', { class: 'row', onsubmit: function (e) {
      e.preventDefault();
      P.run('PUT', '/dinners/' + date, { text: input.value }).then(function (r) { if (r) FA.toast(S.saved); });
    } },
    h('span', { style: 'width:110px' }, (i === 0 ? S.tonight : S.dayNames[weekday(date)]) + ' ', h('span', { class: 'muted' }, date.slice(5))),
    input,
    h('button', { type: 'submit', class: 'small' }, S.save));
  }

  function dinnerCard(s) {
    var rows = [];
    for (var i = 0; i < 14; i++) rows.push(dinnerRow(s, addDays(s.today, i), i));
    return h('div', { class: 'card' }, h('h2', null, S.dinners), rows);
  }
})();
