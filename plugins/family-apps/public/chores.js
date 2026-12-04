// Chores and coins: people, chores, today's board, rewards, reward requests and the coin ledger.
(function () {
  'use strict';
  var FA = window.FA; var S = FA.S; var h = FA.h;
  var P = FA.page(render);

  function memberName(s, id) {
    for (var i = 0; i < s.members.length; i++) if (s.members[i].id === id) return s.members[i].name;
    return '?';
  }
  function confirmed() { return window.confirm(S.confirmRemove); }
  function val(form, name) { return form.elements[name].value; }

  function render(s, root) {
    FA.clear(root);
    root.appendChild(h('div', { class: 'grid' },
      boardCard(s), requestsCard(s), peopleCard(s), choresCard(s), rewardsCard(s), ledgerCard(s)));
  }

  function boardCard(s) {
    return h('div', { class: 'card' },
      h('h2', null, S.todayBoard + ' ', h('span', { class: 'muted' }, s.today)),
      s.board.length ? s.board.map(function (m) {
        return h('div', null,
          h('div', { class: 'row' }, FA.colorDot(m.color), h('strong', { class: 'grow' }, m.name),
            h('span', { class: 'pill' }, m.done + '/' + m.total), h('span', { class: 'pill' }, m.coins + ' ' + S.coins)),
          h('ul', { class: 'list' }, m.chores.map(function (c) {
            return h('li', null,
              h('span', { class: 'grow' + (c.done ? ' struck' : '') }, c.title),
              h('span', { class: 'muted' }, '+' + c.coins),
              c.done
                ? h('button', { type: 'button', class: 'small', onclick: function () { P.run('POST', '/chores/' + c.id + '/undo'); } }, S.undo)
                : h('button', { type: 'button', class: 'small primary', onclick: function () { P.run('POST', '/chores/' + c.id + '/done'); } }, S.markDone));
          })));
      }) : h('p', { class: 'muted' }, S.noPeople));
  }

  function requestsCard(s) {
    var pending = s.redemptions.filter(function (r) { return r.status === 'pending'; });
    var form = h('form', { class: 'row', onsubmit: function (e) {
      e.preventDefault();
      P.run('POST', '/redemptions', { member_id: val(form, 'member'), reward_id: val(form, 'reward') });
    } },
    h('select', { name: 'member', 'aria-label': S.personName }, s.members.map(function (m) { return h('option', { value: m.id }, m.name); })),
    h('select', { name: 'reward', 'aria-label': S.rewardTitle }, s.rewards.map(function (r) { return h('option', { value: r.id }, r.title + ' (' + r.cost + ')'); })),
    h('button', { class: 'primary', type: 'submit', disabled: !s.members.length || !s.rewards.length ? 'disabled' : null }, S.requestFor));
    return h('div', { class: 'card' },
      h('h2', null, S.requests),
      pending.length ? h('ul', { class: 'list' }, pending.map(function (r) {
        var bal = s.balances[r.member_id] || 0;
        return h('li', null,
          h('span', { class: 'grow' }, memberName(s, r.member_id) + ': ' + r.title),
          h('span', { class: 'muted' }, r.cost + ' / ' + bal + ' ' + S.coins),
          h('button', { type: 'button', class: 'small primary', onclick: function () { P.run('POST', '/redemptions/' + r.id + '/approve'); } }, S.approve),
          h('button', { type: 'button', class: 'small', onclick: function () { P.run('POST', '/redemptions/' + r.id + '/deny'); } }, S.deny));
      })) : h('p', { class: 'muted' }, S.noRequests),
      form);
  }

  function peopleCard(s) {
    var form = h('form', { class: 'row', onsubmit: function (e) {
      e.preventDefault();
      P.run('POST', '/members', { name: val(form, 'name'), color: form.elements.color.value }).then(function (r) { if (r) form.reset(); });
    } },
    h('input', { type: 'text', name: 'name', maxlength: s.limits.name, placeholder: S.personName, required: 'required' }),
    (function () { var sel = FA.colorSelect(s.colors, 'blue'); sel.name = 'color'; return sel; })(),
    h('button', { class: 'primary', type: 'submit' }, S.addPerson));
    return h('div', { class: 'card' },
      h('h2', null, S.people),
      s.members.length ? h('ul', { class: 'list' }, s.members.map(function (m) {
        return h('li', null, FA.colorDot(m.color), h('span', { class: 'grow' }, m.name),
          h('span', { class: 'muted' }, S.balance + ': ' + (s.balances[m.id] || 0)),
          h('button', { type: 'button', class: 'small', onclick: function () { if (confirmed()) P.run('DELETE', '/members/' + m.id); } }, S.remove));
      })) : h('p', { class: 'muted' }, S.noPeople),
      form);
  }

  function dayBoxes(name) {
    return h('span', { class: 'days' }, S.dayNames.map(function (d, i) {
      return h('label', null, h('input', { type: 'checkbox', name: name, value: String(i), checked: true }), d);
    }));
  }

  function choresCard(s) {
    var form = h('form', { class: 'row', onsubmit: function (e) {
      e.preventDefault();
      var days = Array.prototype.filter.call(form.querySelectorAll('input[name=day]'), function (x) { return x.checked; })
        .map(function (x) { return Number(x.value); });
      P.run('POST', '/chores', { member_id: val(form, 'member'), title: val(form, 'title'), coins: Number(val(form, 'coins')), days: days })
        .then(function (r) { if (r) form.elements.title.value = ''; });
    } },
    h('select', { name: 'member', 'aria-label': S.personName }, s.members.map(function (m) { return h('option', { value: m.id }, m.name); })),
    h('input', { type: 'text', name: 'title', maxlength: s.limits.title, placeholder: S.choreTitle, required: 'required' }),
    h('input', { type: 'number', name: 'coins', min: 1, max: s.limits.coins, value: 5, 'aria-label': S.choreCoins }),
    dayBoxes('day'),
    h('button', { class: 'primary', type: 'submit', disabled: s.members.length ? null : 'disabled' }, S.addChore));
    return h('div', { class: 'card' },
      h('h2', null, S.chores),
      s.chores.length ? h('ul', { class: 'list' }, s.chores.map(function (c) {
        return h('li', null,
          h('span', { class: 'grow' }, c.title),
          h('span', { class: 'muted' }, memberName(s, c.member_id)),
          h('span', { class: 'muted' }, c.days.length === 7 ? '' : c.days.map(function (d) { return S.dayNames[d]; }).join(' ')),
          h('span', { class: 'pill' }, '+' + c.coins),
          h('button', { type: 'button', class: 'small', onclick: function () { if (confirmed()) P.run('DELETE', '/chores/' + c.id); } }, S.remove));
      })) : h('p', { class: 'muted' }, S.noChores),
      form);
  }

  function rewardsCard(s) {
    var form = h('form', { class: 'row', onsubmit: function (e) {
      e.preventDefault();
      P.run('POST', '/rewards', { title: val(form, 'title'), cost: Number(val(form, 'cost')) }).then(function (r) { if (r) form.reset(); });
    } },
    h('input', { type: 'text', name: 'title', maxlength: s.limits.title, placeholder: S.rewardTitle, required: 'required' }),
    h('input', { type: 'number', name: 'cost', min: 1, max: s.limits.cost, value: 20, 'aria-label': S.rewardCost }),
    h('button', { class: 'primary', type: 'submit' }, S.addReward));
    return h('div', { class: 'card' },
      h('h2', null, S.rewards),
      s.rewards.length ? h('ul', { class: 'list' }, s.rewards.map(function (r) {
        return h('li', null, h('span', { class: 'grow' }, r.title), h('span', { class: 'pill' }, r.cost + ' ' + S.coins),
          h('button', { type: 'button', class: 'small', onclick: function () { if (confirmed()) P.run('DELETE', '/rewards/' + r.id); } }, S.remove));
      })) : h('p', { class: 'muted' }, S.noRewards),
      form);
  }

  function ledgerCard(s) {
    var reversed = {};
    s.reversed.forEach(function (id) { reversed[id] = true; });
    var form = h('form', { class: 'row', onsubmit: function (e) {
      e.preventDefault();
      P.run('POST', '/ledger', { member_id: val(form, 'member'), amount: Number(val(form, 'amount')), note: val(form, 'note') })
        .then(function (r) { if (r) form.reset(); });
    } },
    h('select', { name: 'member', 'aria-label': S.personName }, s.members.map(function (m) { return h('option', { value: m.id }, m.name); })),
    h('input', { type: 'number', name: 'amount', min: -s.limits.adjust, max: s.limits.adjust, 'aria-label': S.amount, placeholder: S.amount, required: 'required' }),
    h('input', { type: 'text', name: 'note', maxlength: s.limits.ledger_note, placeholder: S.reason, required: 'required' }),
    h('button', { class: 'primary', type: 'submit', disabled: s.members.length ? null : 'disabled' }, S.adjust));
    return h('div', { class: 'card' },
      h('h2', null, S.ledger),
      h('p', { class: 'help' }, S.ledgerHelp),
      s.ticks.length ? h('div', null, h('strong', null, S.pendingToday), h('ul', { class: 'list' }, s.ticks.map(function (k) {
        return h('li', null, h('span', { class: 'amt-pos' }, '+' + k.coins),
          h('span', { class: 'grow' }, memberName(s, k.member_id) + ' \u00b7 ' + k.title));
      }))) : null,
      h('ul', { class: 'list' }, s.ledger.map(function (e) {
        var canReverse = e.kind !== 'reversal' && e.kind !== 'checkpoint' && !reversed[e.id];
        return h('li', null,
          h('span', { class: e.amount >= 0 ? 'amt-pos' : 'amt-neg' }, (e.amount > 0 ? '+' : '') + e.amount),
          h('span', { class: 'grow' + (reversed[e.id] ? ' struck' : '') },
            memberName(s, e.member_id) + ' · ' + (S.kinds[e.kind] || e.kind) + (e.note ? ': ' + e.note : '')),
          h('span', { class: 'muted' }, new Date(e.at).toLocaleDateString()),
          canReverse ? h('button', { type: 'button', class: 'small', onclick: function () { P.run('POST', '/ledger/' + e.id + '/reverse', {}); } }, S.reverse) : null);
      })),
      form);
  }
})();
