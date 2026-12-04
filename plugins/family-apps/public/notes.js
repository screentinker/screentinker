// Notes board: short notes pinned to the wall.
(function () {
  'use strict';
  var FA = window.FA; var S = FA.S; var h = FA.h;
  var P = FA.page(render);

  function render(s, root) {
    FA.clear(root);
    var color = FA.colorSelect(s.colors, 'yellow');
    color.name = 'color';
    var form = h('form', { class: 'row', onsubmit: function (e) {
      e.preventDefault();
      P.run('POST', '/notes', { text: form.elements.text.value, color: color.value }).then(function (r) { if (r) form.elements.text.value = ''; });
    } },
    h('input', { type: 'text', name: 'text', maxlength: s.limits.note, placeholder: S.noteText, required: 'required' }),
    color,
    h('button', { class: 'primary', type: 'submit' }, S.addNote));
    root.appendChild(h('div', { class: 'card', style: 'max-width:720px' },
      s.notes.length ? h('ul', { class: 'list' }, s.notes.map(function (n) {
        return h('li', null, FA.colorDot(n.color), h('span', { class: 'grow' }, n.text),
          h('span', { class: 'muted' }, new Date(n.at).toLocaleDateString()),
          h('button', { type: 'button', class: 'small', onclick: function () { P.run('DELETE', '/notes/' + n.id); } }, S.remove));
      })) : h('p', { class: 'muted' }, S.noNotes),
      form));
  }
})();
