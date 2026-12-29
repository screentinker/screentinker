/*
 * First-party signup attribution for the marketing pages. No network calls, no cookies, no third
 * parties, no fingerprinting.
 *
 * When a visitor arrives from another site, or from a link carrying UTM tags, this keeps a small
 * record in their own browser's localStorage:
 *   ref           the referring site's hostname only (never its path or query)
 *   land          the path of the page they landed on (never its query string, which can hold tokens)
 *   utm_source / utm_medium / utm_campaign   short tag values, lowercase letters, digits . _ - only
 *   at            when
 * `st_touch_first` is written once (and replaced after 90 days); `st_touch_last` on every arrival
 * from outside. Moving between our own pages changes nothing. The records leave the browser only if
 * the person creates an account (frontend/js/views/login.js sends them with the signup), and are
 * then cleared. Nothing is kept when the browser sends Global Privacy Control or Do Not Track.
 * Server side: server/lib/referral-source.js.
 */
(function () {
  'use strict';
  try {
    if (navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || window.doNotTrack === '1') return;
    var MAX_AGE = 90 * 86400000;
    var here = location.hostname.replace(/^www\./, '');
    var ref = null;
    if (document.referrer) {
      try {
        var r = new URL(document.referrer);
        var h = r.hostname.toLowerCase().replace(/^www\./, '');
        if (/^https?:$/.test(r.protocol) && h !== here && !h.endsWith('.' + here)) ref = h.slice(0, 64);
      } catch (e) { /* not a URL */ }
    }
    var q = new URLSearchParams(location.search);
    var tag = function (k) {
      var v = (q.get(k) || '').trim().toLowerCase();
      return /^[a-z0-9._-]{1,48}$/.test(v) ? v : null;
    };
    var touch = { ref: ref, land: location.pathname.slice(0, 64), utm_source: tag('utm_source'), utm_medium: tag('utm_medium'), utm_campaign: tag('utm_campaign'), at: Date.now() };
    var fromOutside = !!(touch.ref || touch.utm_source || touch.utm_medium || touch.utm_campaign);
    var first = null;
    try { first = JSON.parse(localStorage.getItem('st_touch_first') || 'null'); } catch (e) { first = null; }
    var stale = !first || !(Date.now() - Number(first.at) < MAX_AGE);
    // The first page seen is the first touch even when it is direct (typed address, bookmark, an app
    // that sends no referrer): that is recorded as what it is, not guessed.
    if (stale) localStorage.setItem('st_touch_first', JSON.stringify(touch));
    if (fromOutside) localStorage.setItem('st_touch_last', JSON.stringify(touch));
  } catch (e) { /* storage blocked: attribution is optional */ }
})();
