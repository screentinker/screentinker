/*
 * ScreenTinker webOS shell.
 *
 * The web player (/player on the ScreenTinker server) does the playing. This app gives it what
 * a page in a browser cannot have on an LG signage panel: an installed launcher that starts on
 * boot, a place to enter the server address with the remote, and a bridge to the panel's power
 * and update services (js/device-control.js). The player runs in an iframe; the two talk over
 * postMessage, and only what the panel can genuinely do is announced to the player, which
 * declares exactly that to the server.
 *
 * Protocol (player -> shell): { source:'screentinker-player', type:'host:hello' }
 *                             { source:'screentinker-player', type:'host:command', action, payload }
 *                             { source:'screentinker-player', type:'host:back' }
 *          (shell -> player): { source:'screentinker-host', type:'host:ready', platform, capabilities, info }
 *                             { source:'screentinker-host', type:'host:result', action, ok, error }
 *                             { source:'screentinker-host', type:'host:key', key, keyCode }
 */
(function () {
  'use strict';
  var APP_VERSION_FALLBACK = '3.6.1';   // stamped from appinfo.json by build-ipk.sh
  // The file this build is published as, and so the one it updates itself from. build-ipk.sh
  // stamps it: ScreenTinker.ipk, or com.lg.app.signage.ipk for the Local application mode build.
  var IPK_FILE = 'ScreenTinker.ipk';
  var KEY_SERVER = 'st_server_url';
  var KEY_UPDATE_TRIED = 'st_update_tried';
  var BACK_KEY = 461;                    // webOS remote "Back"
  var UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;
  var REPAIR_MS = 10 * 60 * 1000;
  // Baked default so a fresh panel plays with nothing typed. A value entered on the remote, or
  // shipped in config.json, still wins over it (see boot). Hard-coded to the hosted service.
  var DEFAULT_SERVER = 'https://screentinker.com';
  // The player posts host:hello within a second or two of loading in the frame. If it has not by
  // the time below, the load stalled or failed: no network yet at boot or wake-from-standby, LG's
  // native "CHECK NETWORK CONNECTION (-106)" overlay, or a blank frame on the shell's black
  // background. Remount and keep trying, backing off to the cap, so a panel heals itself instead
  // of sitting dark until a human presses RETRY. host:hello is reliable here because the player
  // only skips it when it is the TOP-LEVEL window; in our iframe it always sends.
  var PLAYER_HELLO_MS = 25000;           // grace for the first/each mount to come up
  var RETRY_MAX_MS = 60000;              // cap on the growing wait between remounts

  var $ = function (id) { return document.getElementById(id); };
  var frame = null;
  var serverUrl = '';
  var packagedConfig = null;
  var playerReady = false;               // flipped by host:hello from the player in the frame
  var helloTimer = null;                 // watchdog: remounts the frame if host:hello never comes
  var helloWait = PLAYER_HELLO_MS;       // grows each failed mount, reset when the player comes up

  function log(m) { try { console.log('[st-shell] ' + m); } catch (e) {} }

  // The server address typed on the remote ends up as the player iframe's src. Rebuilt behind a
  // LITERAL scheme, never kept as typed, so it can only ever be an http(s) URL: a typed
  // "javascript:…" becomes the harmless host name "javascript" instead of script in the app's origin.
  function normaliseUrl(u) {
    u = String(u || '').trim();
    if (!u) return '';
    var m = /^(https?):\/\/(.*)$/i.exec(u);
    var scheme = m && m[1].toLowerCase() === 'https' ? 'https://' : 'http://';
    var rest = (m ? m[2] : u).replace(/\/+$/, '');
    // Parse as a URL and return a value DERIVED from it, only behind a positive
    // http(s) protocol guard, so a javascript:/data: URI typed into the server
    // field or planted in localStorage can never reach iframe.src. Returning the
    // URL-derived string (not the raw input) is what makes this an actual
    // sanitizer on the value that flows to the sink (#833, js/xss-through-dom).
    try {
      var p = new URL(scheme + rest);
      if (p.protocol === 'http:' || p.protocol === 'https:') {
        return (p.origin + p.pathname).replace(/\/+$/, '');
      }
    } catch (e) { /* fall through to '' */ }
    return '';
  }

  // A config.json next to the app wins over nothing, and a value typed on the remote wins over
  // it: fleets deployed from an SI server ship the address in the package; a single panel is
  // typed in once.
  // The app runs from file://, where webOS's Chromium refuses fetch() ("Failed to fetch", seen on
  // the webOS 6 emulator, Chrome 79) but XHR reads the file (status 0). fetch() alone meant a
  // packaged config.json was never read and every such panel went to DEFAULT_SERVER instead.
  function readLocalJson(name) {
    return new Promise(function (resolve) {
      try {
        var x = new XMLHttpRequest();
        x.open('GET', name);
        x.onload = function () {
          if (x.status !== 0 && x.status !== 200) return resolve(null);
          try { resolve(JSON.parse(x.responseText)); } catch (e) { resolve(null); }
        };
        x.onerror = function () { resolve(null); };
        x.send();
      } catch (e) { resolve(null); }
    });
  }

  function loadPackagedConfig() {
    return fetch('config.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return readLocalJson('config.json'); })
      .then(function (j) { packagedConfig = j || null; return packagedConfig; })
      .catch(function () { packagedConfig = null; return null; });
  }

  function storedServer() { try { return localStorage.getItem(KEY_SERVER) || ''; } catch (e) { return ''; } }
  function storeServer(u) { try { localStorage.setItem(KEY_SERVER, u); } catch (e) {} }

  // ---------------------------------------------------------------- which player
  /*
   * 'page': the server's page in a frame, as on every LG screen before. 'builtin': player.html, the player inside this app, which
   * checks what it shows. Every screen starts on 'page' and stays there while its server signs nothing. Once the server signs, its
   * page hands this screen's identity over (host:identity) and the built-in player runs from the next start.
   * {"engine":"page"} in config.json keeps a fleet on the page whatever the server does.
   *
   * 'repair': the built-in player did not stay up five times in a row. A screen that blocks unsigned content must not fall back to
   * a page the server controls, so it shows a card, takes an update if there is one, and tries again. Locked screens go to 'page':
   * that shows only the lock's own card, and still hears the all-clear.
   */
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { /* */ } return null; }
  function engine() {
    if (!window.__stBuiltin) return 'page';                             // a package without the player in it
    if ((packagedConfig && packagedConfig.engine) === 'page') return 'page';
    var t = {}; try { t = JSON.parse(ls('st_trust') || '{}') || {}; } catch (e) { /* */ }
    if (!ls('st_device_id') || !ls('st_device_token')) return 'page';
    if ((Number(ls('st_engine_tries')) || 0) < 5) return 'builtin';
    return t.enforce && !t.locked && !t.org_locked ? 'repair' : 'page';
  }
  var repairing = false;
  function repair() {
    repairing = true;
    showStatus('This screen could not start. It tries again by itself.');
    setTimeout(checkUpdate, 15000); setInterval(checkUpdate, UPDATE_CHECK_MS);
    setTimeout(function () { if (repairing) startBuiltin(); }, REPAIR_MS);
  }
  function startBuiltin() { if (!ls(KEY_SERVER)) ls(KEY_SERVER, serverUrl); log('built-in player'); location.replace('player.html'); }
  function onIdentity(d, origin) {
    if (!window.__stBuiltin || !d || ls('st_device_id') || (origin !== new URL(serverUrl).origin && origin !== new URL(serverUrl).origin.replace(/^http:/, 'https:'))) return;
    if (!/^[0-9a-f-]{36}$/i.test(String(d.device_id)) || !/^[0-9a-zA-Z_-]{16,200}$/.test(String(d.device_token))) return;
    ls('st_device_id', String(d.device_id)); ls('st_device_token', String(d.device_token)); ls('st_engine_tries', '0');
    log('pairing taken over; the built-in player starts next time');
  }

  // ---------------------------------------------------------------- the player frame
  function playerUrl() {
    var path = supportsModernPlayer() ? '/player' : '/player/legacy';
    // autoplay_audio=1 (#627): an unattended signage panel has nobody to tap for sound, and the
    // frame is mounted with allow="autoplay". The player still checks that sound really is allowed
    // before using it; operator mutes, wall followers and the remote mute apply as everywhere.
    return serverUrl + path + '?host=webos&autoplay_audio=1&v=' + encodeURIComponent(APP_VERSION_FALLBACK);
  }

  function supportsModernPlayer() {
    try { return Function('return ({ value: 1 })?.value ?? 0')() === 1; } catch (e) { return false; }
  }

  function supportsLegacyPlayer() {
    try { return Function('const value = `ok`; return (() => value)()')() === 'ok'; } catch (e) { return false; }
  }

  /*
   * Signing (js/trust.js, the same file as tizen/js/trust.js). The player page comes from the server, so checks
   * inside it would be the server's to remove. This shell is ours: when the owner's signed lock arrives it takes the
   * page away and shows a card until the signed all-clear. Hosted screens only; a self-hosted one contacts nobody.
   */
  var trust = null, lockWatch = null;
  if (window.StTrust) {
    trust = new StTrust.Guard({ load: function () { try { return localStorage.getItem('st_trust'); } catch (e) { return ''; } }, store: function (v) { try { localStorage.setItem('st_trust', v); } catch (e) {} }, report: log });
    lockWatch = new StTrust.Watch(trust, window.__stLockUrl || StTrust.KEYS.lockUrls, function (n) {
      var did = trust.onNote(n);
      log('trust note: ' + did);
      if (did === 'lock' && frame) mountPlayer();
      else if (did === 'unlock' && !frame && serverUrl) mountPlayer();
    });
  }
  /* Set the server, ask for a lock (5 s at most, so no internet never means a blank screen), then play. */
  function startPlayer() {
    if (!trust) return mountPlayer();
    trust.noteServer(serverUrl);
    // A lock service that never answered this screen is not waited for: it is asked while the screen already plays.
    if (!trust.lockable() || !trust.heard()) { lockWatch.start(); return mountPlayer(); }
    $('setup').classList.add('hidden'); showStatus('Verifying…');
    lockWatch.first(5000, function (line) { log('verified before playing: ' + line); if (serverUrl) mountPlayer(); lockWatch.start(); });
  }

  function mountPlayer() {
    var stage = $('stage');
    if (frame) { try { stage.removeChild(frame); } catch (e) {} frame = null; }
    playerReady = false;
    if (trust && trust.locked()) {
      if (helloTimer) { clearTimeout(helloTimer); helloTimer = null; }
      $('setup').classList.add('hidden');
      showStatus('Paused for safety. This screen comes back by itself.');
      return;
    }
    frame = document.createElement('iframe');
    frame.setAttribute('allow', 'autoplay; fullscreen; encrypted-media');
    frame.src = playerUrl();
    stage.appendChild(frame);
    $('setup').classList.add('hidden');
    showStatus();            // anything but a black screen while the frame loads
    armHelloWatchdog();      // retry the mount if the player never reports in
    log('player mounted: ' + frame.src);
  }

  // The player reached the server and started. Stop the watchdog and clear the connecting screen.
  function markPlayerReady() {
    playerReady = true;
    helloWait = PLAYER_HELLO_MS;
    if (helloTimer) { clearTimeout(helloTimer); helloTimer = null; }
    hideStatus();
  }

  function armHelloWatchdog() {
    if (helloTimer) clearTimeout(helloTimer);
    helloTimer = setTimeout(function () {
      helloTimer = null;
      if (playerReady) return;
      log('player did not report in ' + helloWait + 'ms; remounting');
      showStatus('Reconnecting to the server…');
      helloWait = Math.min(Math.round(helloWait * 1.5), RETRY_MAX_MS);
      mountPlayer();         // reschedules its own watchdog
    }, helloWait);
  }

  function showStatus(msg) {
    var s = $('status'); if (!s) return;
    var m = $('statusMsg'); if (m) m.textContent = msg || 'Connecting to the server…';
    var h = $('statusHint'); if (h) h.textContent = String(serverUrl || '').replace(/^https?:\/\//, '');
    s.classList.remove('hidden');
  }
  function hideStatus() { var s = $('status'); if (s) s.classList.add('hidden'); }

  // ---------------------------------------------------------------- the bridge
  function post(msg) {
    if (!frame || !frame.contentWindow) return;
    msg.source = 'screentinker-host';
    try { frame.contentWindow.postMessage(msg, '*'); } catch (e) {}
  }

  function announce() {
    var caps = (window.STWebOS && STWebOS.capabilities()) || [];
    var infoP = (window.STWebOS && STWebOS.platformInfo()) || Promise.resolve({});
    infoP.then(function (info) {
      post({ type: 'host:ready', platform: 'webos', version: APP_VERSION_FALLBACK, capabilities: caps, info: info || {} });
      log('announced caps=' + caps.join(',') + ' model=' + (info && info.model));
    });
  }

  function onCommand(action, payload) {
    if (!window.STWebOS) return post({ type: 'host:result', action: action, ok: false, error: 'unsupported' });
    var p = payload || {};
    // An update always is the file this server publishes, checked here: the page does not get to name another one.
    (action === 'update' ? updateNow() : STWebOS.run(action, p)).then(function () {
      post({ type: 'host:result', action: action, ok: true });
    }, function (e) {
      post({ type: 'host:result', action: action, ok: false, error: (e && e.message) || String(e) });
      log(action + ' failed: ' + ((e && e.message) || e));
    });
  }

  window.addEventListener('message', function (ev) {
    if (!frame || ev.source !== frame.contentWindow) return;   // only our own player
    var d = ev.data;
    if (!d || d.source !== 'screentinker-player') return;
    if (d.type === 'host:hello') { markPlayerReady(); announce(); if (window.__stBuiltin && !ls('st_device_id')) post({ type: 'host:identity-please' }); }
    else if (d.type === 'host:identity') onIdentity(d, ev.origin);
    else if (d.type === 'host:command' && typeof d.action === 'string') onCommand(d.action, d.payload);
    else if (d.type === 'host:back') onBack();
  });

  // ---------------------------------------------------------------- self-update
  // Ask the server what it publishes; install when it is newer than us, once per version.
  function newer(a, b) {
    // parseInt, as the server's compareVersions does (lib/ipk-cache.js): Number('6-beta1') is NaN,
    // which made a prerelease "never newer" here while the server served it as newest.
    var toN = function (n) { return parseInt(n, 10) || 0; };
    var pa = String(a).split('.').map(toN), pb = String(b).split('.').map(toN);
    for (var i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
    return false;
  }
  /*
   * Whether to try installing `published` now, and the record to store if so. The record used to be
   * just the version, written before the install ran and never cleared, so a dropped download, a full
   * disk or a power cut mid-copy meant that version was never tried again. Now a failed or
   * interrupted attempt is retried after a back-off, a few times, and a version that keeps "installing"
   * without changing what we run still cannot loop. A bare version left by an older shell counts as one
   * attempt long ago, which un-sticks panels that are already stuck.
   */
  var UPDATE_RETRY_MS = 5 * 60 * 60 * 1000;
  var UPDATE_MAX_ATTEMPTS = 4;
  function updateAttempt(raw, published, now) {
    var rec = null;
    try { rec = raw ? JSON.parse(raw) : null; } catch (e) { rec = null; }
    if (!rec || typeof rec !== 'object') rec = raw ? { v: String(raw), n: 1, at: 0 } : null;
    if (!rec || rec.v !== published) return { v: published, n: 1, at: now };
    var n = Number(rec.n) || 1, at = Number(rec.at) || 0;
    if (n >= UPDATE_MAX_ATTEMPTS || now - at < UPDATE_RETRY_MS) return null;
    return { v: published, n: n + 1, at: now };
  }
  /* What to install and how to check it: the server's signature for our file, held against the bytes the panel saved. */
  function updateOf(j) {
    var kind = IPK_FILE === 'ScreenTinker.ipk' ? 'lg' : 'lg-local', sig = j && j.signatures && j.signatures[IPK_FILE];
    return {
      url: serverUrl + '/webos/' + IPK_FILE,
      check: function (sha) { return trust ? trust.updateProblem(kind, sig, sha, APP_VERSION_FALLBACK) : 'the checker is not running'; },
      must: function () { return !!(trust && trust.mustSign(kind)); }
    };
  }
  /* An update a person asked for: whatever this server publishes, checked the same way. */
  function updateNow() {
    return fetch(serverUrl + '/webos/version.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; })
      .then(function (j) { return STWebOS.run('update', updateOf(j)); });
  }
  function checkUpdate() {
    // 'system.self_update' is what device-control.js announces. This used to ask for system.update,
    // which nothing announces, so a panel never updated itself on its own.
    if (trust && trust.locked()) return;               // nothing from the server, updates least of all
    if (!serverUrl || !window.STWebOS || STWebOS.capabilities().indexOf('system.self_update') < 0) return;
    fetch(serverUrl + '/webos/version.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !j.version || !j.available) return;
        // A server that predates `files` only publishes ScreenTinker.ipk.
        if (j.files ? !j.files[IPK_FILE] : IPK_FILE !== 'ScreenTinker.ipk') return;
        // The version of OUR file, where the server says it (3.1.3+); the top-level version
        // describes ScreenTinker.ipk on older servers, and the two builds can differ.
        var published = (j.versions && j.versions[IPK_FILE]) || j.version;
        if (!newer(published, APP_VERSION_FALLBACK)) return;
        var tried = '';
        try { tried = localStorage.getItem(KEY_UPDATE_TRIED) || ''; } catch (e) {}
        var attempt = updateAttempt(tried, published, Date.now());
        if (!attempt) return;                          // backing off, or out of attempts for this version
        // Recorded before the install: upgradeApplication can relaunch us mid-way.
        try { localStorage.setItem(KEY_UPDATE_TRIED, JSON.stringify(attempt)); } catch (e) {}
        log('update available: ' + published + ' (running ' + APP_VERSION_FALLBACK + ', attempt ' + attempt.n + ')');
        STWebOS.run('update', updateOf(j))
          .then(function () { log('update installed'); }, function (e) { log('update failed: ' + (e && e.message)); });
      })
      .catch(function () {});
  }

  // ---------------------------------------------------------------- setup screen
  function showSetup(allowCancel) {
    $('server').value = serverUrl || (packagedConfig && packagedConfig.serverUrl) || '';
    $('setupError').classList.add('hidden');
    $('cancel').classList.toggle('hidden', !allowCancel);
    $('setup').classList.remove('hidden');
    var infoP = (window.STWebOS && STWebOS.platformInfo()) || Promise.resolve({});
    infoP.then(function (info) {
      var bits = ['App v' + APP_VERSION_FALLBACK];
      if (info && info.model) bits.push(info.model);
      if (info && info.serial) bits.push('S/N ' + info.serial);
      if (info && info.firmware) bits.push('webOS ' + info.firmware);
      if (!(window.STWebOS && STWebOS.available())) bits.push('no SCAP: power and update controls unavailable');
      $('info').textContent = bits.join(' · ');
    });
    setTimeout(function () { $('server').focus(); }, 50);
  }

  function showUnsupported() {
    showSetup(false);
    $('server').disabled = true;
    $('save').disabled = true;
    $('setupError').textContent = 'This TV browser is too old for ScreenTinker. webOS 4 or newer is required.';
    $('setupError').classList.remove('hidden');
  }

  function saveSetup() {
    var u = normaliseUrl($('server').value);
    if (!u) { $('setupError').textContent = 'Enter the server address.'; $('setupError').classList.remove('hidden'); return; }
    var changed = !!serverUrl && u !== serverUrl;
    serverUrl = u;
    storeServer(u);
    // A person at the screen chose this server: start over with it. This is also the way out when the built-in player cannot start.
    if (trust) trust.noteServer(u, true);
    if (repairing || changed) ['st_device_id', 'st_device_token', 'st_engine_tries'].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) { /* */ } });
    repairing = false;
    startPlayer();
    setTimeout(checkUpdate, 15000);
  }

  // When the panel's link finally comes up (the common boot/standby-wake race), remount at once
  // instead of waiting out the watchdog. Only when the player is not already up, so a working
  // player is never disturbed by a network blip.
  window.addEventListener('online', function () {
    if (playerReady || !serverUrl || repairing) return;
    log('network online; remounting player now');
    helloWait = PLAYER_HELLO_MS;
    mountPlayer();
  });

  // Back toggles the setup screen. It arrives here directly, or from the player as host:back when
  // keyboard focus sits inside the player frame (the shell's document then sees no keys at all).
  function onBack() {
    if ($('setup').classList.contains('hidden')) showSetup(!!serverUrl);
    else if (serverUrl) { $('setup').classList.add('hidden'); }
  }

  document.addEventListener('keydown', function (ev) {
    if (ev.keyCode === BACK_KEY || ev.key === 'GoBack') {
      ev.preventDefault();
      onBack();
      return;
    }
    // Keyboard focus stays on this document, not the player frame, so the player never sees the
    // remote. Forward other keys while it shows (#1006: a remote key ends the kiosk attract loop).
    if (frame && $('setup').classList.contains('hidden')) {
      post({ type: 'host:key', key: String(ev.key || ''), keyCode: ev.keyCode | 0 });
    }
  });

  // ---------------------------------------------------------------- boot
  function boot() {
    $('save').addEventListener('click', saveSetup);
    $('cancel').addEventListener('click', function () { $('setup').classList.add('hidden'); });
    $('server').addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.keyCode === 13) saveSetup(); });
    if (!supportsLegacyPlayer()) { showUnsupported(); return; }
    loadPackagedConfig().then(function (cfg) {
      serverUrl = normaliseUrl(storedServer() || (cfg && cfg.serverUrl) || DEFAULT_SERVER);
      var run = serverUrl ? engine() : '';
      if (run === 'builtin') return startBuiltin();
      if (run === 'repair') return repair();
      if (serverUrl) { startPlayer(); setTimeout(checkUpdate, 15000); setInterval(checkUpdate, UPDATE_CHECK_MS); }
      else showSetup(false);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
