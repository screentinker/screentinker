// TimeTinker voting page: after the reveal, phones on the venue network rate the predictions.
(function () {
  'use strict';
  var T = window.TTP;
  var C = window.TTC;
  var h = C.h;
  var app = document.getElementById('app');
  var CATS = ['correct', 'partial', 'technically', 'incorrect', 'too_early'];
  var mine = {};
  try { mine = JSON.parse(localStorage.getItem('tt.votes.' + C.code().slice(0, 40)) || '{}') || {}; } catch (e) { mine = {}; }

  function message(text) { C.clear(app).appendChild(h('div', { class: 'card' }, h('p', {}, text))); }

  function load() {
    if (!C.code()) { message(T.badCode); return; }
    C.request('GET', '/vote-feed', undefined, function (status, j) {
      if (status !== 200) { message(C.errorText(status, j, T)); return; }
      C.applyBranding(j.campaign);
      C.clear(app);
      app.appendChild(h('h1', {}, j.campaign.name));
      app.appendChild(h('h2', {}, T.vote));
      if (!j.revealed) { app.appendChild(h('div', { class: 'card' }, h('p', {}, T.notRevealed))); return; }
      if (!j.voting_enabled) { app.appendChild(h('div', { class: 'card' }, h('p', {}, T.votesClosed))); return; }
      if (!j.candidates.length) { app.appendChild(h('div', { class: 'card' }, h('p', {}, T.noPredictions))); return; }
      app.appendChild(h('p', { class: 'muted' }, T.showOfHands));
      j.candidates.forEach(function (p) {
        var row = h('div', { class: 'votes' });
        var tally = h('p', { class: 'muted' });
        function showTally(v) { tally.textContent = CATS.map(function (k) { return T.verdicts[k] + ' ' + (v[k] || 0); }).join(' · '); }
        showTally(p.votes);
        CATS.forEach(function (k) {
          row.appendChild(h('button', { type: 'button', class: mine[p.id] === k ? 'chosen' : '', 'aria-pressed': mine[p.id] === k ? 'true' : 'false', onclick: function () {
            C.request('POST', '/votes', { prediction_id: p.id, category: k }, function (status, r) {
              if (status !== 200) { tally.textContent = C.errorText(status, r, T); return; }
              mine[p.id] = k;
              try { localStorage.setItem('tt.votes.' + C.code().slice(0, 40), JSON.stringify(mine)); } catch (e) { /* ignore */ }
              var bs = row.querySelectorAll('button');
              for (var i = 0; i < bs.length; i++) { var on = CATS[i] === k; bs[i].className = on ? 'chosen' : ''; bs[i].setAttribute('aria-pressed', on ? 'true' : 'false'); }
              showTally(r.votes);
            });
          } }, T.verdicts[k]));
        });
        app.appendChild(h('div', { class: 'card' }, h('p', { class: 'muted' }, p.question), h('p', {}, p.prediction), p.by ? h('p', { class: 'muted' }, '— ' + p.by) : null, row, tally));
      });
    });
  }
  load();
})();
