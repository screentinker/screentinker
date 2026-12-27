/*
 * The built-in player on LG: the Samsung player's own files (tizen/js, copied in by build-ipk.sh), started on
 * top of what an LG panel has. The content is checked here, in the app, where a hacked server cannot take the check away.
 *
 *   storage   js/lg-store.js answers the file calls the player makes
 *   video     js/lg-video.js where this panel cannot open a stored video itself
 *   power     js/device-control.js (SCAP) behind the calls the player makes to a Samsung panel
 *
 * Which player runs is decided in index.html's app.js (engine()). A built-in player that cannot stay up gives way to the
 * server's page after a few starts, but never on a screen that is locked or that refuses unsigned content.
 */
(function (root) {
  'use strict';
  var CONF = root.__stLg || {}, TRIES = 'st_engine_tries', OK_AFTER = 60000;
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* */ } }
  function log(m) { try { console.log('[lg] ' + m); } catch (e) { /* */ } }
  function version() { return CONF.version || '0.0.0'; }

  set(TRIES, String((Number(get(TRIES)) || 0) + 1));
  setTimeout(function () { set(TRIES, '0'); }, OK_AFTER);

  root.tizen = { application: { getCurrentApplication: function () { return { appInfo: { version: version() }, exit: function () { try { root.close(); } catch (e) { /* */ } } }; } } };
  root.__stPlatformName = 'webOS';
  root.__stPlayerLabel = 'LG webOS';

  /* The player speaks to a Samsung panel through b2bcontrol; the same questions, answered by SCAP. */
  var caps = root.STWebOS ? STWebOS.capabilities() : [], b2b = {};
  function via(action) { return function () { var a = arguments, ok = a[a.length - 2], no = a[a.length - 1]; STWebOS.run(action).then(ok, no); }; }
  if (caps.indexOf('system.reboot') >= 0) {
    b2b.rebootDevice = via('reboot');
    b2b.setPanelMute = function (state, ok, no) { STWebOS.run(state === 'ON' ? 'screen_off' : 'screen_on').then(ok, no); };
    root.b2bapis = { b2bcontrol: b2b };
  }
  if (root.STWebOS) STWebOS.platformInfo().then(function (i) { if (i && i.firmware) root.__stPlatformName = 'webOS ' + i.firmware; });

  /* A stored video this panel cannot open counts as not stored: it plays from the server, as it always did here. (A screen
   * that refuses unsigned content skips it instead, because what the server sends then cannot be checked first.) */
  function onlyPlayable() {
    var P = root.MediaCache && root.MediaCache.prototype, own = P && P.localUrl; if (!own) return;
    P.localUrl = function () { var u = own.apply(this, arguments), k = u && StLgStore.kind(u); return u && (k === 'mp4' || k === 'webm') && !StLgVideo.can(k) ? null : u; };
  }
  function load(list, done) {
    if (!list.length) return done();
    var s = document.createElement('script'); s.src = list[0]; s.onload = function () { if (/media-cache\.js$/.test(list[0])) onlyPlayable(); load(list.slice(1), done); };
    s.onerror = function () { log('missing: ' + list[0]); load(list.slice(1), done); }; document.body.appendChild(s);
  }
  function local(name) { return new Promise(function (ok) { var x = new XMLHttpRequest(); x.open('GET', name); x.responseType = 'arraybuffer'; x.onload = function () { ok(x.response && x.response.byteLength ? x.response : null); }; x.onerror = function () { ok(null); }; try { x.send(); } catch (e) { ok(null); } }); }

  var store = StLgStore.open().then(function () { root.tizen.filesystem = StLgStore.fs; return true; }, function (e) { log('nothing can be kept on this panel: ' + (e && e.message)); return false; });
  var video = local('probe.mp4').then(function (b) { return b ? StLgVideo.probe(b) : true; });
  Promise.all([store, video]).then(function () {
    StLgVideo.install(StLgStore.blobOf);
    load(CONF.scripts || [], function () {
      var dc = root.STDeviceControl, was = dc && dc.run;
      if (dc) dc.run = function (type, payload) {
        type = String(type || '').toLowerCase();
        // An update is a program from the server. Nothing signs an LG one yet, so a screen that checks takes none this way.
        if (type === 'update') { if (!root.StLgUpdate || refusesUpdates()) return Promise.resolve({ ok: false, supported: false, action: 'update', note: 'refused: LG updates are not signed yet' }); return StLgUpdate.now().then(function () { return { ok: true, supported: true, action: 'update' }; }, function (e) { return { ok: false, supported: true, action: 'update', note: String(e && e.message || e) }; }); }
        if (type === 'restart' || type === 'shutdown') return caps.indexOf('system.reboot') < 0 ? was(type, payload) : STWebOS.run(type).then(function () { return { ok: true, supported: true, action: type }; }, function (e) { return { ok: false, supported: true, action: type, note: String(e && e.message || e) }; });
        return was(type, payload);
      };
      var sc = root.STCapabilities, had = sc && sc.detect;
      if (had) sc.detect = function () { var l = had.apply(sc, arguments); if (caps.indexOf('system.self_update') >= 0 && !refusesUpdates() && l.indexOf('system.self_update') < 0) l.push('system.self_update'); return l; };
      log('built-in player ' + version() + ' started');
    });
  });
  function refusesUpdates() { var t = root.__stTrust; return !!(t && (t.locked() || t.enforce())); }
  root.StLg = { refusesUpdates: refusesUpdates };
})(window);
