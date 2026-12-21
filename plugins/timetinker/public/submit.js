// TimeTinker participant page: read the campaign, write a message or prediction, get a receipt.
(function () {
  'use strict';
  var T = window.TTP;
  var C = window.TTC;
  var h = C.h;
  var app = document.getElementById('app');
  var camp = null;
  var offset = 0;
  var tick = null;
  var pendingRequestId = null;   // reused on a retry so a lost response cannot create a second entry

  function message(text) { C.clear(app).appendChild(h('div', { class: 'card' }, h('p', {}, text))); }

  function load() {
    if (!C.code()) { message(T.badCode); return; }
    C.request('GET', '/campaign', undefined, function (status, j) {
      if (status !== 200) { message(C.errorText(status, j, T)); return; }
      camp = j;
      offset = j.server_now - new Date().getTime();
      C.applyBranding(j);
      draw();
    });
  }

  function header() {
    var cd = h('div', { class: 'count', 'aria-live': 'off' });
    function upd() { if (!camp.reveal_at) { cd.textContent = ''; return; }
      var past = camp.reveal_at <= new Date().getTime() + offset;
      cd.textContent = (past ? T.revealedOn : T.revealOn) + ' ' + C.fmtDate(camp.reveal_at, camp.timezone) + (past ? '' : ' · ' + C.countdown(camp.reveal_at, offset, T)); }
    upd();
    clearInterval(tick); tick = setInterval(upd, 1000);
    return [camp.demo ? h('span', { class: 'badge' }, T.demo) : null, h('h1', {}, camp.name), camp.description ? h('p', { class: 'muted' }, camp.description) : null, cd];
  }

  function draw() {
    C.clear(app);
    app.appendChild(h('div', {}, header()));
    if (!camp.accepting) {
      app.appendChild(h('div', { class: 'card' }, h('p', {}, camp.blocker === 'not_open' ? T.notOpen : T.closed)));
      if (camp.voting_enabled && (camp.phase === 'revealed' || camp.phase === 'archived')) {
        // Same code, the voting page: built from a fixed path, never from data.
        app.appendChild(h('p', {}, h('a', { href: 'vote.html#c=' + encodeURIComponent(C.code()) }, T.voteNow)));
      }
      app.appendChild(lookupBox());
      return;
    }
    if (camp.instructions) app.appendChild(h('p', {}, camp.instructions));
    var form = h('form', { class: 'card', novalidate: 'novalidate' });
    form.appendChild(h('label', { id: 'ql' }, T.pickQuestion));
    var qs = h('div', { role: 'radiogroup', 'aria-labelledby': 'ql' });
    camp.questions.forEach(function (q, i) {
      qs.appendChild(h('label', { class: 'opt' }, h('input', { type: 'radio', name: 'q', value: q.id, checked: i === 0 }), h('span', {}, q.text)));
    });
    form.appendChild(qs);
    var ta = h('textarea', { id: 'answer', maxlength: String(camp.max_chars), required: 'required' });
    var left = h('div', { class: 'count' });
    function updLeft() { left.textContent = (camp.max_chars - ta.value.length) + ' ' + T.chars; }
    ta.addEventListener('input', updLeft); updLeft();
    form.appendChild(h('label', { for: 'answer' }, T.yourAnswer));
    form.appendChild(ta); form.appendChild(left);
    var name = null;
    if (camp.allow_names) {
      name = h('input', { type: 'text', id: 'name', maxlength: '40', autocomplete: 'nickname' });
      form.appendChild(h('label', { for: 'name' }, camp.allow_anonymous ? T.displayName : T.displayNameRequired));
      form.appendChild(name);
      form.appendChild(h('p', { class: 'muted small' }, T.nameNote));
    }
    form.appendChild(h('label', { id: 'vl' }, T.visibility));
    var vis = h('div', { role: 'radiogroup', 'aria-labelledby': 'vl' });
    var consentWrap = h('label', { class: 'opt' });
    var consent = h('input', { type: 'checkbox', id: 'consent' });
    consentWrap.appendChild(consent);
    var consentText = h('span', {}, camp.require_moderation ? T.consent : T.consentNoMod);
    consentWrap.appendChild(consentText);
    // Reuse beyond this event: a separate, optional box, offered only for the public visibilities.
    var reuseWrap = h('label', { class: 'opt' });
    var reuse = h('input', { type: 'checkbox', id: 'reuse' });
    reuseWrap.appendChild(reuse);
    reuseWrap.appendChild(h('span', {}, T.reuse));
    function portable(v) { return v === 'public_anonymous' || v === 'public_attributed'; }
    function updConsent() {
      var v = selectedVis();
      consentWrap.style.display = v && v !== 'private' ? '' : 'none';
      consentText.textContent = v === 'event_display' ? (camp.require_moderation ? T.consentEvent : T.consentEventNoMod) : (camp.require_moderation ? T.consent : T.consentNoMod);
      reuseWrap.style.display = portable(v) ? '' : 'none';
      if (!portable(v)) reuse.checked = false;
    }
    camp.allowed_visibilities.forEach(function (v) {
      vis.appendChild(h('label', { class: 'opt' }, h('input', { type: 'radio', name: 'vis', value: v, checked: v === camp.default_visibility, onchange: updConsent }), h('span', {}, T.vis[v] || v)));
    });
    form.appendChild(vis);
    form.appendChild(consentWrap);
    form.appendChild(reuseWrap);
    updConsent();
    var serial = h('input', { type: 'text', id: 'serial', autocomplete: 'off', autocapitalize: 'characters' });
    var claim = h('input', { type: 'text', id: 'claim', autocomplete: 'off', autocapitalize: 'characters' });
    if (camp.challenge_coins !== false) form.appendChild(h('details', {}, h('summary', {}, T.coin), h('label', { for: 'serial' }, T.coinSerial), serial, h('label', { for: 'claim' }, T.coinClaim), claim));
    var err = h('p', { class: 'err', role: 'alert' });
    var btn = h('button', { type: 'submit' }, T.send);
    form.appendChild(err); form.appendChild(btn);
    form.appendChild(h('p', { class: 'muted' }, T.sealedNote));

    function selectedVis() {
      var r = form.querySelector('input[name=vis]:checked');
      return r ? r.value : 'private';
    }
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.textContent = '';
      var q = form.querySelector('input[name=q]:checked');
      var body = {
        question_id: q ? q.value : '', text: ta.value, visibility: selectedVis(), consent_public: consent.checked,
        consent_reuse: portable(selectedVis()) && consent.checked && reuse.checked,
        display_name: name ? name.value : '', request_id: pendingRequestId || (pendingRequestId = C.randomId(12)),
      };
      if (serial.value || claim.value) body.artifact = { serial: serial.value, claim_code: claim.value };
      btn.disabled = true; btn.textContent = T.sending;
      C.request('POST', '/submissions', body, function (status, j) {
        btn.disabled = false; btn.textContent = T.send;
        if (status === 201) { pendingRequestId = null; done(j); return; }
        if (status !== 0) pendingRequestId = null;   // the server answered: a new attempt is a new request
        err.textContent = C.errorText(status, j, T);
      });
    });
    app.appendChild(form);
    app.appendChild(lookupBox());
  }

  function done(r) {
    C.clear(app);
    app.appendChild(h('div', {}, header()));
    var copyBtn = h('button', { type: 'button', class: 'secondary', onclick: function () {
      if (navigator.clipboard) navigator.clipboard.writeText(r.receipt).then(function () { copyBtn.textContent = T.copied; });
    } }, T.copy);
    app.appendChild(h('div', { class: 'card' }, h('h2', { class: 'ok' }, T.sentTitle), h('p', {}, T.receipt), h('div', { class: 'receipt' }, r.receipt), copyBtn,
      h('button', { type: 'button', class: 'secondary', onclick: draw }, T.another)));
  }

  function lookupBox() {
    var input = h('input', { type: 'text', id: 'rc', placeholder: T.lookupPlaceholder, autocapitalize: 'characters', autocomplete: 'off' });
    var out = h('div', { 'aria-live': 'polite' });
    return h('div', { class: 'card' }, h('h2', {}, T.lookupTitle), h('label', { for: 'rc' }, T.lookup), input,
      h('button', { type: 'button', class: 'secondary', onclick: function () {
        C.request('POST', '/receipt', { code: input.value }, function (status, j) {
          C.clear(out);
          if (status !== 200) { out.appendChild(h('p', { class: 'err' }, C.errorText(status, j, T))); return; }
          out.appendChild(h('p', {}, j.question));
          if (!j.revealed) { out.appendChild(h('p', {}, T.stillSealed)); return; }
          out.appendChild(h('p', { class: 'muted' }, T.yourText));
          out.appendChild(h('p', {}, j.text));
          out.appendChild(h('p', { class: 'muted' }, j.shown_publicly ? T.shownPublicly : T.notShown));
          if (j.kept_for_reuse) out.appendChild(h('p', { class: 'muted' }, T.keptForReuse));
        });
      } }, T.lookup), out);
  }

  load();
})();
