/* ScreenTinker — Tizen TV web player.
 * Speaks the same /device socket.io protocol as the Android player:
 *   emit  device:register {pairing_code | device_id+device_token, device_info, fingerprint}
 *   recv  device:registered {device_id, device_token, status}
 *   recv  device:paired {name}        -> go to playback
 *   recv  device:unpaired {reason}    -> clear creds, re-provision
 *   recv  device:auth-error {error}
 *   recv  device:playlist-update {assignments, layout, orientation, suspended?, message?, detail?}
 *   emit  device:heartbeat {device_id, telemetry}   every 15s
 */
(function () {
  'use strict';

  // #119: one source of truth for the player version. Resolve at runtime from the
  // packaged config.xml via the Tizen application API; fall back to a constant that
  // build-wgt.sh stamps from config.xml's version="" so the dashboard always shows the
  // version that is actually installed (never the old hardcoded '1.0.0').
  var APP_VERSION_FALLBACK = '3.6.1'; // st:app-version — stamped by build-wgt.sh
  var APP_VERSION = (function () {
    try {
      var v = tizen.application.getCurrentApplication().appInfo.version;
      if (v) return v;
    } catch (e) {}
    return APP_VERSION_FALLBACK;
  })();
  var HEARTBEAT_MS = 15000;
  var DEFAULT_DURATION = 10;
  var MIN_DURATION = 3;

  var LS = {
    url: 'st_server_url',
    id: 'st_device_id',
    token: 'st_device_token',
    fp: 'st_fingerprint',
    code: 'st_pairing_code',
    payload: 'st_payload_cache', // A2: last renderable playlist-update, replayed on cold-start/offline
    clock: 'st_clock_offset',    // #group-sync: cached server-clock offset (survives reboot/outage)
    suspended: 'st_suspended'    // {reason,message,detail} while the account is suspended (survives reboot)
  };

  // ---- persistent state ----
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function del(k) { try { localStorage.removeItem(k); } catch (e) {} }

  /*
   * #939: the held slides (js/slide-cache.js), or null where the platform cannot store (Tizen 4.0),
   * in which case slides stream from the server as before. Created with the media cache it reads
   * a slide's photos and clips from; the player finds it at window.__stSlideCache.
   */
  var slideCacheTried = false;
  function slideCache() {
    if (slideCacheTried) return window.__stSlideCache || null;
    slideCacheTried = true;
    try {
      if (!window.SlideCache) return null;
      if (!window.__stMediaCache && window.MediaCache) window.__stMediaCache = window.MediaCache.create();
      if (!window.__stMediaCache) return null;
      window.__stSlideCache = window.SlideCache.create(function () { return window.__stMediaCache || null; },
        function () { return !!(socket && socket.connected && authenticated); });
      if (window.__stSlideCache) window.__stSlideCache.trust = window.__stTrust || null;
      if (window.__stSlideCache) window.SlideCache.listen(window, function () { return window.__stSlideCache || null; });
    } catch (e) { window.__stSlideCache = null; }
    return window.__stSlideCache || null;
  }

  function uuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
  function fingerprint() {
    var fp = get(LS.fp);
    if (!fp) { fp = uuid().replace(/-/g, ''); set(LS.fp, fp); }
    return fp;
  }
  function pairingCode() {
    var c = get(LS.code);
    if (!c) { c = String(Math.floor(100000 + Math.random() * 900000)); set(LS.code, c); }
    return c;
  }

  // ---- DOM ----
  var elSetup = document.getElementById('setup');
  var elPairing = document.getElementById('pairing');
  var elStage = document.getElementById('stage');
  var elPip = document.getElementById('pip'); // #109: PiP overlay layer (above #stage)
  var elUrl = document.getElementById('serverUrl');
  var elConnect = document.getElementById('connectBtn');
  var elSetupStatus = document.getElementById('setupStatus');
  var elPairCode = document.getElementById('pairCode');
  var elPairStatus = document.getElementById('pairStatus');
  var elPairQr = document.getElementById('pairQr');
  var elPairQrCanvas = document.getElementById('pairQrCanvas');
  var pairLink = null;   // #962: device:registered's pair_link ({ url, qr: { rows } }) while unpaired
  var elReset = document.getElementById('resetBtn');
  var elToast = document.getElementById('toast');

  function show(el) { [elSetup, elPairing, elStage].forEach(function (e) { e.classList.add('hidden'); }); el.classList.remove('hidden'); }
  var toastTimer = null;
  function toast(msg, sticky) {
    elToast.textContent = msg; elToast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    if (!sticky) toastTimer = setTimeout(function () { elToast.classList.add('hidden'); }, 4000);
  }
  function clearToast() { if (toastTimer) clearTimeout(toastTimer); elToast.classList.add('hidden'); }

  // Keep the screen awake (best effort across Tizen APIs)
  function keepAwake() {
    // appcommon.setScreenSaver is the keep-awake on a Samsung TV (public level, no privilege).
    // tizen.power.request used to sit beside it; the Power API is not part of the TV web profile
    // and its privilege was never declared, so it only ever threw into the catch. Removed.
    try { if (window.webapis && webapis.appcommon) webapis.appcommon.setScreenSaver(webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_OFF); } catch (e) {}
  }

  // A5 — MONOTONIC clock for lifecycle time deltas (watchdog silence, resume hidden-duration), so an
  // NTP/RTC wall-clock step on a 24/7 TV can't false-fire (forward jump) or blind (backward jump) the
  // watchdog. Date.now() is kept ONLY where a real wall clock is needed (telemetry, cross-device wall sync).
  var mono = (typeof performance !== 'undefined' && performance.now)
    ? function () { return performance.now(); }
    : function () { return Date.now(); };

  // FIX A — RE-ASSERT keep-awake on an interval. tizen.power.request / the screensaver-off
  // setting can be released when the TV backgrounds/suspends the app, and the player had no
  // way to re-suppress it (keepAwake was only called at boot/connect/command). ~30s is well
  // under any TV screensaver timeout and the calls are cheap best-effort no-ops. Cleared by
  // stopKeepAwake() on app teardown.
  var keepAwakeTimer = null;
  function startKeepAwake() {
    stopKeepAwake();
    keepAwake();
    keepAwakeTimer = setInterval(keepAwake, 30000);
  }
  function stopKeepAwake() { if (keepAwakeTimer) { clearInterval(keepAwakeTimer); keepAwakeTimer = null; } }

  // FIX B — VISIBILITY / RESUME handling. On a TV, a background/suspend can (a) release
  // keep-awake and (b) silently drop the socket, leaving it HALF-OPEN — socket.connected stays
  // true while the transport is dead, which socket.io CANNOT detect, so it won't auto-reconnect.
  //
  // Double-connect discipline (the one way this could reintroduce #148's duplicate socket):
  //   - DEFER to socket.io when the socket is already disconnected (socket.io owns that
  //     reconnect, and #118 re-registers on 'connect').
  //   - OWN a clean teardown-before-reopen (via connect(), which disconnects the old socket
  //     FIRST — cancelling any socket.io reconnect — then opens exactly ONE new socket) ONLY
  //     for the half-open case socket.io can't see.
  //   These are mutually-exclusive socket states (connected vs not), so a manual reconnect
  //   never races socket.io's auto-reconnect. We do NOT manually re-register (connect's 'connect'
  //   handler does, once). Half-open is inferred from how long the app was hidden — socket.connected
  //   alone is unreliable post-suspend and there is no server ack channel to actively probe
  //   without a server change (out of scope for this client-only build).
  var hiddenAtMs = 0;
  var SUSPEND_HIDE_MS = 3000; // hidden >= this ≈ an OS suspend that can half-open the socket

  // Pure decision, factored out so the double-connect logic is unit-testable:
  //   'reconnect' = half-open -> own teardown+reopen ; 'defer' = already down -> socket.io owns it ; 'noop'
  function resumeDecision(hasSocket, socketConnected, hiddenMs) {
    if (!hasSocket) return 'noop';
    if (!socketConnected) return 'defer';
    return (hiddenMs >= SUSPEND_HIDE_MS) ? 'reconnect' : 'noop';
  }
  // Samsung CO-MT-01: media must come back in the same state after Smart Hub / another app. The
  // platform pauses <video> and AVPlay on hide and nothing restarted them, so a looping video
  // resumed as a frozen frame. suspend()/resume() live in the player (they walk the shared #stage,
  // so zones are covered too); a media element that cannot simply play() again is re-mounted by
  // whichever renderer owns the stage.
  function replayCurrent() {
    if (stageOwner === 'zones') {
      var cp = get(LS.payload);
      if (cp) { try { onPlaylist(JSON.parse(cp)); } catch (e) {} }
    } else if (stageOwner === 'wallzones') {
      // Wall zones re-mount from the cached payload too; invalidate so the unchanged signature does
      // not keep a stalled element — every zone lands back on the shared clock.
      wallZones.invalidate();
      var wp = get(LS.payload);
      if (wp) { try { onPlaylist(JSON.parse(wp)); } catch (e) {} }
    } else if (stageOwner === 'player') {
      player.playCurrent();
    } else if (stageOwner === 'campaign' && campaignPlayer) {
      campaignPlayer.remount();   // the current step again; the campaign does not move on
    }
  }
  function onVisibility() {
    if (document.visibilityState === 'hidden' || document.hidden) {
      hiddenAtMs = mono(); // A5: monotonic
      try { player.suspend(); } catch (e) {}
      return;
    }
    keepAwake(); // re-assert immediately on resume
    try { player.resume(replayCurrent); } catch (e) { replayCurrent(); }
    var hiddenMs = hiddenAtMs ? (mono() - hiddenAtMs) : 0; // A5: monotonic hidden-duration
    hiddenAtMs = 0;
    var action = resumeDecision(!!socket, !!(socket && socket.connected), hiddenMs);
    if (action === 'reconnect') connect(); // teardown-before-reopen -> exactly one socket; #118 registers once
    // 'defer' -> socket.io auto-reconnects (re-registers on 'connect'); 'noop' -> healthy, do nothing
  }
  if (typeof window !== 'undefined') window.__stResumeDecision = resumeDecision; // test hook (inert in prod)

  // FIX B (hardened) — application-level LIVENESS WATCHDOG. The resume path above only fires on
  // visibilitychange, so a socket that goes half-open with NO visibility event (network drop, NAT
  // idle timeout, transport death while foregrounded) would never be caught: socket.connected stays
  // true on a dead socket and socket.io won't reconnect. The watchdog watches for server SILENCE.
  // The server sends an engine ping every ~15s (config.pingInterval) AND app events, so a healthy
  // socket refreshes lastServerMsgAt at least every ~15s (markAlive is wired into a central receive
  // path in connect(): socket.onAny + socket.io 'ping'). If the socket goes quiet past the liveness
  // window while we still believe we're connected + authenticated, it is half-open -> clean
  // teardown-before-reopen via connect() (exactly one socket; #118 re-registers once).
  //
  // Double-connect discipline: the watchdog fires ONLY while socket.connected===true (the half-open
  // state socket.io cannot see) — socket.io's own auto-reconnect only runs when socket.connected is
  // false, so the two never overlap. connect() is teardown-first, and it resets lastServerMsgAt, so
  // the watchdog and the resume fast-path can't double-fire a second reconnect. Client-only: uses
  // signals the server already sends; no server change.
  var lastServerMsgAt = 0;
  var livenessConfirmed = false;              // v4 degrade-safe: DON'T arm until a device:heartbeat-ack
  // v4 canonical anti-herd THRESHOLD: 45s ± up to 10s random jitter (was a fixed 35s), so a fleet
  // doesn't all declare half-open simultaneously under a shared cause (server load delaying acks
  // fleet-wide). Matches the APK's LivenessWatchdog.thresholdMs so the three clients behave
  // identically on the wire. Re-jittered per connect().
  var THRESHOLD_BASE_MS = 45000, THRESHOLD_JITTER_MS = 10000;
  function thresholdMs(rand) { return THRESHOLD_BASE_MS + Math.round((rand - 0.5) * 2 * THRESHOLD_JITTER_MS); }
  var livenessWindowMs = THRESHOLD_BASE_MS;
  var watchdogTimer = null;
  // v4: ANY inbound refreshes the SILENCE timestamp (so other server traffic keeps a healthy socket
  // alive) — but it does NOT arm. Arming gates on the ack specifically (see the device:heartbeat-ack
  // handler), so engine pings alone can't arm us against an ack-less server.
  function markAlive() { lastServerMsgAt = mono(); }         // A5 monotonic
  // Pure, unit-testable. Reconnect ONLY when a connected+authenticated socket whose liveness we have
  // ARMED (seen >=1 device:heartbeat-ack — v4 degrade-safe: a server that never app-acks never arms
  // us, so no false-fire even though engine pings keep flowing) has gone silent past the window.
  function watchdogShouldReconnect(hasSocket, connected, authed, confirmed, silentMs, windowMs) {
    return !!(hasSocket && connected && authed && confirmed && silentMs > windowMs);
  }
  function startWatchdog() {
    stopWatchdog();
    watchdogTimer = setInterval(function () {
      var silentMs = lastServerMsgAt ? (mono() - lastServerMsgAt) : 0; // A5 monotonic
      if (watchdogShouldReconnect(!!socket, !!(socket && socket.connected), authenticated, livenessConfirmed, silentMs, livenessWindowMs)) {
        connect(); // half-open backstop: teardown-first -> one socket, #118 re-registers once
      }
    }, 10000);
  }
  function stopWatchdog() { if (watchdogTimer) { clearInterval(watchdogTimer); watchdogTimer = null; } }
  if (typeof window !== 'undefined') { window.__stWatchdogShouldReconnect = watchdogShouldReconnect; window.__stThresholdMs = thresholdMs; }

  // ---- networking ----
  var socket = null;
  var deviceId = get(LS.id);
  var deviceToken = get(LS.token);
  var serverUrl = get(LS.url);
  var heartbeatTimer = null;
  /* Signing (js/trust.js): signed playlists and files, and the lock. Null = a build without it, as before. */
  var trust = null, lockWatch = null;
  if (window.StTrust) {
    trust = new StTrust.Guard({ load: function () { return get('st_trust'); }, store: function (v) { set('st_trust', v); }, report: function (m) { try { console.warn('signing: ' + m); reportCmd('warn', 'signing', m); } catch (e) {} } });
    trust.noteServer(serverUrl);
    lockWatch = new StTrust.Watch(trust, window.__stLockUrl || StTrust.KEYS.lockUrls, onTrustNote);
    window.__stTrust = trust;
  }
  function mediaCache() { if (!window.__stMediaCache && window.MediaCache) window.__stMediaCache = window.MediaCache.create(); return window.__stMediaCache || null; }
  /* While locked: only pictures, video and sound that are already on this TV. */
  function history() { try { return JSON.parse(get('st_trust_history') || '[]'); } catch (e) { return []; } }
  function safePayload(then) {
    var p = then || null; if (!p) try { p = JSON.parse(get(LS.payload) || 'null'); } catch (e) {}
    return StTrust.Guard.offlineSafe(p, function (a) { var mc = mediaCache(); return !!(mc && mc.localUrl(a.content_id, a.content_rev)); },
      function (a) { try { slideCache(); return !!(window.SlideCache && window.SlideCache.holdsForLock(a)); } catch (e) { return false; } });
  }
  function onTrustNote(n) {
    var did = trust.onNote(n);
    try { console.warn('trust note: ' + did); } catch (e) {}
    if (did === 'lock') {
      takeDown();
      var safe = safePayload(StTrust.Guard.beforeTrouble(history(), n));
      set(LS.payload, JSON.stringify(safe)); clearOfflinePlan();
      if (player) {
        // A page that stays up would still be the one the server gave: everything is started anew.
        if (safe.assignments.some(function (a) { return a.widget_id; })) { var none = JSON.parse(JSON.stringify(safe)); none.assignments = []; delete none.default_content; onPlaylist(none); set(LS.payload, JSON.stringify(safe)); }
        onPlaylist(safe);
      }
    } else if (did === 'unlock' && socket && socket.connected) register();   // the server answers with the playlist
  }
  /* A lock also ends what the server had put up or opened: its own "stop" is ignored from here on. */
  var stops = {};
  function takeDown() {
    [['device:pip-clear', {}], ['device:screenshare-stop', {}], ['device:talk-stop', {}], ['device:live-publish', { action: 'stop' }], ['device:remote-stop', {}]].forEach(function (x) {
      try { if (stops[x[0]]) stops[x[0]](x[1]); } catch (e) { try { console.warn('lock: ' + x[0] + ': ' + e.message); } catch (e2) {} }
    });
  }
  /* What a lock can go back to; the files stay on the TV (media-cache.js prune). */
  function remember(raw, p) {
    try {
      var at = raw && raw.signed ? JSON.parse(raw.signed.m).seq : 0, was = history(), now = StTrust.Guard.keepHistory(was, at || Date.now(), StTrust.Guard.offlineSafe(p, function () { return true; }, function () { return true; }));
      if (JSON.stringify(now) !== JSON.stringify(was)) set('st_trust_history', JSON.stringify(now));
    } catch (e) { /* no room: a lock then keeps what is up */ }
  }
  window.__stHistoryItems = function () {
    var out = []; history().forEach(function (e) { out = out.concat(e.p.assignments || [], e.p.default_content ? [e.p.default_content] : []); }); return window.SlideCache ? window.SlideCache.withMedia(out) : out;
  };
  /* Everything the server sends passes here first. */
  function guarded(sock) {
    var on = sock.on;
    sock.on = function (ev, fn) {
      if (ev === 'connect' || ev === 'connect_error' || ev === 'disconnect') return on.call(sock, ev, fn);
      stops[ev] = fn;
      return on.call(sock, ev, function (d) {
        var ok = trust.admit(ev, d, deviceId, deviceToken);
        if (ok === undefined) return;
        if (ev === 'device:playlist-update') {
          var org = trust.org() + trust.lockUrls([]).join();
          ok = trust.playlist(ok, deviceId);
          if (trust.org() + trust.lockUrls([]).join() !== org) lockWatch.start();       // just learned its customer, or its owner's lock address: ask again now
          if (!ok) return;                                  // keep the last good content
          remember(d, ok);
        }
        fn(ok);
      });
    };
    return sock;
  }
  var beatCount = 0;
  var authenticated = false; // #118: true only between device:registered and disconnect/auth-error
  // QA tv2-1: true while the server says this screen is not claimed yet. The pairing card stays up
  // (a playlist-update must not swap it for the empty stage) until device:paired.
  var awaitingClaim = false;
  var streamTimer = null;    // #120: dashboard preview streaming interval
  // feat/offline-cause-log: connectivity-report state. Track in-session disconnects so a reconnect can
  // tell the server WHY it was gone (local link lost vs server/upstream unreachable). A browser can't
  // see SSID/RSSI, so we send only offline_ms + link_lost + cold_start:false.
  var disconnectedAtMono = 0;     // mono() at the first disconnect of the current gap (0 = not in a gap)
  var linkLostDuringGap = false;  // navigator went offline at any point during the gap
  // How the drop that opened the gap happened (socket.io reason + WebSocket close code/reason), so the
  // server can say who closed it. Same shape as the web player's.
  var gapClose = null;
  function describeClose(reason, details) {
    var out = { reason: typeof reason === 'string' ? reason.slice(0, 40) : undefined };
    var ev = details && details.context;
    if (ev && typeof ev.code === 'number') {
      out.code = ev.code;
      if (typeof ev.reason === 'string' && ev.reason) out.text = ev.reason.slice(0, 120);
    }
    return out;
  }

  // #group-sync clock discipline. Server is the time authority (heartbeat-ack). Cache a smoothed
  // offset so synced_now = Date.now() + clockOffsetMs keeps schedule sync aligned through an outage.
  var clockOffsetMs = (function () { var v = Number(get(LS.clock)); return isFinite(v) ? v : 0; })();
  var clockRttMs = null;
  function syncedNow() { return Date.now() + clockOffsetMs; }
  function ingestClockSample(serverMs, clientMs) {
    if (!serverMs || !clientMs) return;
    var t4 = Date.now(), rtt = Math.max(0, t4 - clientMs);
    if (rtt > 5000) return;                            // absurd RTT (GC/sleep stall) — don't poison offset
    var sample = serverMs - (clientMs + t4) / 2;       // NTP-style: offset = server - (t1+t4)/2
    if (clockRttMs === null || Math.abs(sample - clockOffsetMs) > 1000) clockOffsetMs = Math.round(sample);
    else clockOffsetMs = Math.round(clockOffsetMs * 0.8 + sample * 0.2);
    clockRttMs = Math.round(rtt);
    set(LS.clock, String(clockOffsetMs));
  }
  // Stream a group-sync diagnostic to the dashboard live-log (tag 'sync').
  function reportSync(level, msg) {
    try { if (socket && socket.connected && deviceId) socket.emit('device:log', { device_id: deviceId, tag: 'sync', level: level, message: msg }); } catch (e) {}
  }

  function deviceInfo() {
    return {
      android_version: platformName(),
      app_version: APP_VERSION,
      screen_width: window.screen ? screen.width : window.innerWidth,
      screen_height: window.screen ? screen.height : window.innerHeight
    };
  }
  /* The LG app runs these same files (webos/js/lg-platform.js) and says so. */
  function platformName() { return window.__stPlatformName || 'Tizen ' + (tizenVersion() || ''); }
  function tizenVersion() {
    try { return tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version'); } catch (e) { return ''; }
  }

  function telemetry() {
    var t = { uptime_seconds: Math.floor(performance.now() / 1000) };
    // #74/#75: OS timezone + UTC clock (effective-tz resolution + skew indicator)
    try { t.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (e) { t.timezone = null; }
    t.device_utc = Date.now();
    try {
      tizen.systeminfo.getPropertyValue('BATTERY', function (b) {
        t.battery_level = Math.round((b.level || 0) * 100);
        t.battery_charging = !!b.isCharging;
      });
    } catch (e) {}
    return t;
  }

  function connect() {
    if (!serverUrl) { show(elSetup); return; }
    keepAwake();
    if (socket) { try { socket.disconnect(); } catch (e) {} socket = null; }
    if (registerTimer) { clearTimeout(registerTimer); registerTimer = null; } // H4: a fresh connect supersedes any pending re-register
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    refusedForGood = false;   // a deliberate connect (setup, resume, watchdog) may try again, once

    var base = serverUrl.replace(/\/+$/, '');
    socket = io(base + '/device', {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,      // v4 canonical: 1s start (was 2s)
      reconnectionDelayMax: 30000,  // v4 canonical: 30s cap, within the ~30-60s band (was 10s)
      randomizationFactor: 0.2,     // v4 canonical: ±20% jitter (was ±50%); exponential-double shape kept
      timeout: 20000                // cheap parity (GAP4c): match /player + APK; 10s prematurely errored slow TV WebKit / WS-blocked networks
    });

    if (trust) guarded(socket);

    // FIX B (hardened): central receive-path liveness. A fresh socket is assumed alive; then EVERY
    // inbound server message refreshes lastServerMsgAt — app events via onAny, and the engine ping
    // (~15s) via the manager 'ping'. This resets liveness so the watchdog / resume fast-path can't
    // double-fire, and feeds the watchdog's server-silence detection. (io() returns a fresh socket
    // per connect — verified — so these listeners don't accumulate.)
    lastServerMsgAt = mono();                 // A5 monotonic
    livenessConfirmed = false;                // v4 degrade-safe: DIS-arm until a heartbeat-ack re-arms
    livenessWindowMs = thresholdMs(Math.random()); // v4: fresh 45s ± up to 10s jitter for this connection
    socket.onAny(markAlive);                  // refresh SILENCE on any inbound (does not arm)
    socket.io.on('ping', markAlive);          // engine ping refreshes silence too (still does not arm)

    socket.on('connect', function () {
      // #118: a brand-new socket is not authenticated until device:registered. Reset the
      // flag and kill any heartbeat carried over from the previous socket, so a beat can't
      // fire on this fresh, unregistered connection (TV sleep/wake reconnects often).
      authenticated = false;
      offlinePlaysLinkChanged();
      stopHeartbeat();
      clearToast();
      register();
    });
    socket.on('connect_error', function (err) {
      if (!deviceId) {
        // Not provisioned yet — fall back to the server prompt so a bad/unreachable
        // URL can be corrected instead of leaving a blank screen.
        elUrl.value = serverUrl || '';
        elSetupStatus.textContent = 'Could not reach server: ' + (err && err.message ? err.message : 'error');
        elSetupStatus.className = 'status error';
        show(elSetup); elUrl.focus();
      } else {
        toast('Reconnecting…', true);
      }
    });
    socket.on('disconnect', function (reason, details) {
      authenticated = false; // #118
      offlinePlaysLinkChanged();
      /*
       * socket.io does not reconnect after the SERVER closed the socket ('io server disconnect'):
       * a throttle, a replica waiting for its primary (device:throttled, M-1), an eviction. Nothing
       * else watches a closed socket here (the watchdog needs a connected one), so the TV stayed
       * offline until it was relaunched. Reconnect after the hold the server asked for, else 3 s.
       */
      /*
       * N-1: never after a definite refusal (a blocked device, a refused identity): that TV was
       * refused for good, and reconnecting made it knock every few seconds for ever. And back off:
       * 3 s, 6 s, 12 s ... up to 5 minutes, with +-20% jitter so a fleet does not come back in step,
       * reset by a successful registration. A longer hold asked by device:throttled wins.
       */
      if (reason === 'io server disconnect' && !refusedForGood) {
        var backoffMs = Math.min(300000, Math.round(3000 * Math.pow(2, Math.min(serverCloseCount, 10)) * (0.8 + Math.random() * 0.4)));
        serverCloseCount++;
        var holdMs = Math.min(300000, Math.max(backoffMs, throttleHoldUntil - Date.now()));
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(function () { reconnectTimer = null; connect(); }, holdMs);
      }
      throttleHoldUntil = 0;
      stopHeartbeat();        // #118: no beats on a dead socket
      // feat/offline-cause-log: open an offline gap so the next reconnect can report cause.
      if (!disconnectedAtMono) {
        disconnectedAtMono = mono();
        linkLostDuringGap = (typeof navigator !== 'undefined' && navigator.onLine === false);
        gapClose = describeClose(reason, details);
      }
      toast('Reconnecting…', true);
    });

    socket.on('device:registered', function (data) {
      serverCloseCount = 0; refusedForGood = false;   // N-1: a good registration resets the backoff
      deviceId = data.device_id; deviceToken = data.device_token;
      set(LS.id, deviceId); set(LS.token, deviceToken);
      authenticated = true; // #118: this socket may now send post-register events
      clearToast();         // #118: drop any stale "Not authenticated…" banner
      flushOfflinePlays();  // #299: authenticated, so any offline backlog can be replayed
      if (kioskOutbox) kioskOutbox.onRegistered();   // #473: queued usage records + held web_error incidents
      // feat/offline-cause-log: reconnected after an in-session disconnect -> report the gap length +
      // whether the local link dropped. cold_start:false because the app SURVIVED the gap (a reboot
      // would have lost this in-process state). Browser has no SSID/RSSI to add.
      if (disconnectedAtMono) {
        try {
          socket.emit('device:connectivity-report', {
            device_id: deviceId,
            offline_ms: Math.max(0, Math.round(mono() - disconnectedAtMono)),
            link_lost: linkLostDuringGap,
            disconnect_reason: gapClose ? gapClose.reason : undefined,
            close_code: gapClose ? gapClose.code : undefined,
            close_reason: gapClose ? gapClose.text : undefined,
            cold_start: false
          });
        } catch (e) {}
        disconnectedAtMono = 0; linkLostDuringGap = false;
      }
      startHeartbeat();
      reportCapabilities(); // #125: surface the fleet-control backend to the dashboard
      pairLink = (data && data.pair_link) || null;   // #962
      // Unclaimed: 'provisioning' (first register, and since QA tv2-1 every reconnect of an unclaimed
      // row), or a pair_link, which the server sends only while the row has no owner (an older server
      // answered such a reconnect 'online', and a relaunched TV showed no code to claim).
      awaitingClaim = data.status === 'provisioning' || !!pairLink;
      if (awaitingClaim) showPairing();
      else drawPairQr();
    });

    // v4 degrade-safe ARM: the watchdog arms ONLY after the first app-level device:heartbeat-ack.
    // A server that sends engine pings but no app-ack (old/pre-contract server) never arms us, so the
    // watchdog can't false-fire — markAlive (onAny) still refreshed lastServerMsgAt for the silence
    // check, but ARMING is gated on the ack specifically.
    socket.on('device:heartbeat-ack', function (d) { livenessConfirmed = true; if (d) ingestClockSample(d.server_ms, d.client_ms); });

    socket.on('device:paired', function () {
      awaitingClaim = false;
      del(LS.code); clearToast(); show(elStage);
    });

    socket.on('device:unpaired', function (data) {
      del(LS.id); del(LS.token); del(LS.code); del(LS.payload);
      clearOfflinePlan(); // #825: a schedule plan belongs to the pairing that sent it
      clearOfflinePlays(); // QA pass 7 devices-p7-5: and so does the offline play backlog
      deviceId = null; deviceToken = null;
      // Deleted on the dashboard: nothing it downloaded belongs to a screen any more. ONLY on
      // 'deleted' — the register path's 'not_found' is also what a restored backup or an
      // unreplicated edge says, and wiping on it would empty every panel at once.
      if (data && data.reason === 'deleted') {
        try {
          if (!window.__stMediaCache && window.MediaCache) window.__stMediaCache = window.MediaCache.create();
          if (window.__stMediaCache) window.__stMediaCache.prune([]);
        } catch (e) { /* best effort */ }
        try { if (window.BundleStore) window.BundleStore.prune([]); } catch (e) { /* best effort */ }
        try { var dsc = slideCache(); if (dsc) dsc.wipe(); } catch (e) { /* best effort */ }
      }
      // FIX F — back off 3s before re-registering, symmetric with the auth-error path below,
      // so a repeatedly-unpaired device (e.g. MDM re-pair churn) can't tight-loop
      // register -> unpaired -> register.
      scheduleRegister(3000);
    });

    socket.on('device:auth-error', function (data) {
      // #118: NEVER sticky. A transient pre-register rejection must self-clear, not paint
      // a permanent strip over still-playing content. Stop the heartbeat so a rejected beat
      // can't sustain a reject -> auth-error loop.
      authenticated = false;
      stopHeartbeat();
      // "Send device:register first" / "Registration failed, please retry" are about this socket,
      // not our identity (an event that beat register to a fresh socket). Register again and keep
      // the pairing; wiping it here put a paired screen back on the pairing code.
      var err = (data && data.error) ? String(data.error) : '';
      if ((data && data.retry === true) || /^(Not authenticated|Registration failed)/.test(err)) {
        scheduleRegister(3000);
        return;
      }
      toast(err || 'Auth error', false);
      refusedForGood = true;   // N-1: no automatic reconnect when the server then closes the socket
      // Bad/stale token or fingerprint-reclaim block: drop creds and re-pair.
      del(LS.id); del(LS.token); del(LS.payload); // A2: clear cached content when identity is lost
      clearOfflinePlan();                         // #825: and the schedule plan with it
      clearOfflinePlays();                        // QA pass 7 devices-p7-5: and the offline plays
      deviceId = null; deviceToken = null;
      scheduleRegister(3000);
    });

    // #314: the server asks for a pause before the next try; honoured when it closes the socket.
    socket.on('device:throttled', function (d) {
      var ms = Math.min(5 * 60 * 1000, Math.max(1000, (d && Number(d.retry_after_ms)) || 0));
      throttleHoldUntil = Date.now() + ms;
    });
    socket.on('device:playlist-update', onLivePlaylist);
    // #299: the server names the offline plays it settled; only those leave the queue.
    socket.on('device:play-offline-ack', onOfflinePlaysAck);
    // #473 v2: the server names the usage records it stored; only those leave the queue.
    socket.on('device:kiosk-sessions-ack', function (d) { if (kioskOutbox) kioskOutbox.onAck(d); });

    // ---- remote control from the dashboard (#120 / #121 / #125) ----
    // Mirror the web/Android player. The server emits device:command with the set in
    // server/routes/device-groups.js (ALLOWED_COMMANDS) plus 'refresh', and the
    // screenshot/remote events below. (The old device:reload listener was dead — the
    // server never emits it — so 'refresh' replaces it.)
    //
    // #125: reboot / screen power / shutdown now go through STDeviceControl, which
    // drives the real Samsung b2bcontrol/systemcontrol surface on a partner-signed
    // panel. Where that surface is absent (web / URL-Launcher / consumer TV), it
    // resolves { supported:false } and we fall back to the local black overlay for
    // screen_off so the command still does something visible.
    socket.on('device:command', function (data) {
      var type = (data && data.type) ? String(data.type).toLowerCase() : '';
      var payload = (data && data.payload) ? data.payload : null;
      if (!type) return;

      // "Wake" intents always clear any black overlay and re-assert screen-awake,
      // independent of (and in addition to) the panel API.
      if (type === 'screen_on' || type === 'launch') { clearScreenOff(); keepAwake(); }

      // Volume is handled here, not in STDeviceControl: it is not a Samsung fleet-control action
      // and it must work on EVERY build, not only a partner-signed panel. Previously it fell
      // through to STDeviceControl's default case and was answered "unknown command" — the
      // dashboard slider did nothing on Tizen at all.
      if (type === 'set_volume') { applyVolume(payload); return; }

      // Live debug log: the dashboard's "Debug logging" checkbox. Also not a fleet-control action,
      // so it must not reach STDeviceControl, which answers anything it does not know "unknown command".
      if (type === 'set_debug') { setRemoteDebug(payload); return; }

      if (!window.STDeviceControl) { reportCmd('error', type, 'device-control unavailable'); return; }
      STDeviceControl.run(type, payload).then(function (res) {
        var note = res.note;
        // No real panel-power surface: keep the pre-#125 behaviour — a black overlay
        // (content keeps running behind it) — so screen_off isn't a silent no-op.
        if (type === 'screen_off' && res.supported === false) {
          showScreenOff();
          res = { ok: true, supported: true, reload: false };
          note = 'no panel API — black overlay fallback';
        }
        var level = res.ok ? 'info' : (res.supported === false ? 'warn' : 'error');
        reportCmd(level, type, note || (res.ok ? 'ok' : 'failed'));
        // Delay the reload so the log/result emit reaches the server first.
        if (res.reload) setTimeout(function () { location.reload(); }, 1200);
      });
    });

    // #120: dashboard preview — single shot and start/stop streaming.
    socket.on('device:screenshot-request', function () { captureAndSend(); });
    socket.on('device:remote-start', function () { startStreaming(); });
    socket.on('device:remote-stop', function () { stopStreaming(); });

    // 3.0 screen share (js/screen-share-tizen.js): the content steps aside exactly as for screen-off
    // (AVPlay torn down, <video> paused) and comes back the same way when the share ends.
    if (window.STShareTizen) {
      STShareTizen.wire(socket, {
        creds: function () { return deviceId && deviceToken ? { deviceId: deviceId, deviceToken: deviceToken, serverUrl: serverUrl } : null; },
        pause: function () {
          try { if (player && player.avActive && player.avStop) player.avStop(); } catch (e) {}
          try { var v = elStage.querySelectorAll('video'); for (var i = 0; i < v.length; i++) { try { v[i].pause(); } catch (e2) {} } } catch (e) {}
        },
        resume: function () {
          if (document.getElementById('screenOffOverlay')) return;   // blanked meanwhile: screen_on restores
          if (stageOwner === 'wallzones') { replayCurrent(); return; }
          try { if (player && player.playCurrent) player.playCurrent(); } catch (e) {}
        },
        log: function (level, msg) { try { reportCmd(level, 'screen_share', msg); } catch (e) {} },
      });
    }

    // Dashboard remote control (parity with the web player) — touch injection + D-pad/volume/mute keys
    // + real-time per-item mute. All wrapped so a malformed payload can never wedge the socket.
    socket.on('device:remote-touch', function (data) {
      try {
        if (!data) return;
        // #473 privacy: a visitor is using an interactive page — the dashboard may not act for them.
        if (player.kioskSessionActive()) { kioskLog('info', 'remote touch refused: interactive session in progress'); return; }
        var x = (data.x || 0) * elStage.offsetWidth, y = (data.y || 0) * elStage.offsetHeight;
        var el = document.elementFromPoint(x, y);
        if (el && el.click) el.click();
      } catch (e) {}
    });
    socket.on('device:remote-key', function (data) {
      try {
        if (!data) return;
        if (player.kioskSessionActive()) { kioskLog('info', 'remote key refused: interactive session in progress'); return; }
        // Wall zones run on the shared clock and own the stage: stepping the single-zone player
        // here would paint its stale playlist over the zones.
        if (stageOwner === 'wallzones') return;
        var v = player.getCurrentVideo();
        var n = player.getItemCount();
        switch (data.keycode) {
          case 'KEYCODE_DPAD_RIGHT': player.advance(); break;
          case 'KEYCODE_DPAD_LEFT':  if (n > 0) player.gotoIndex((player.getIndex() - 1 + n) % n); break;
          case 'KEYCODE_DPAD_CENTER':
          case 'KEYCODE_ENTER':      if (v) { if (v.paused) v.play(); else v.pause(); } break;
          case 'KEYCODE_VOLUME_UP':  if (v && !player.isWallFollower()) { v.volume = Math.min(1, v.volume + 0.1); v.muted = false; } break;
          case 'KEYCODE_VOLUME_DOWN': if (v) { v.volume = Math.max(0, v.volume - 0.1); } break;
          case 'KEYCODE_MENU':       if (v && !(player.isWallFollower() && v.muted)) { v.muted = !v.muted; } break;
          case 'KEYCODE_HOME':       if (n > 0) player.gotoIndex(0); break;
          case 'KEYCODE_BACK':       toggleInfoOverlay(); break;
          case 'KEYCODE_POWER':      if (document.getElementById('screenOffOverlay')) clearScreenOff(); else showScreenOff(); break;
        }
      } catch (e) {}
    });
    // #129 real-time per-item mute — apply immediately if the toggled item is the one on screen now.
    socket.on('device:mute-changed', function (data) {
      // The "Now serving" chime follows the same toggle, for whichever frame shows that widget (full
      // screen or a zone), before the on-screen check below (player.js stNoteLiveMute).
      try { if (typeof stNoteLiveMute === 'function') stNoteLiveMute(data); } catch (e) {}
      try {
        var item = player.getCurrentItem();
        var v = player.getCurrentVideo();
        if (!data || !item || !data.content_id || item.content_id !== data.content_id) return;
        // `v` is null for a YouTube item — it is an iframe, not a <video> — so this handler did
        // nothing at all for the one content type people most often want muted.
        if (v) { v.muted = !!data.muted; return; }
        if (item.mime_type === 'video/youtube') player.setYouTubeMuted(!!data.muted);
        // A portrait clip on AVPlay has no element either: its mute is the TV's (tizen-portrait-mute).
        else if (player.avActive && !player.isWallFollower()) player._setAvMute(!!data.muted);
      } catch (e) {}
    });

    // ---- video wall sync (mirrors the web player) ----
    // Leader broadcasts position; followers align index + drift-correct their video.
    socket.on('wall:sync', function (d) { wallController.onSync(d); });
    socket.on('wall:sync-request', function (d) { wallController.onSyncRequest(d); });
    // #group-sync: clock/schedule — no leader relay. Server only nudges an immediate re-align.
    socket.on('group:resync', function (d) {
      if (!groupSync.active()) return;
      if (d && d.group_id && d.group_id !== groupSync.groupId) return;
      reportSync('info', 'manual resync requested'); groupSync.tick();
    });

    // #109: PiP overlay — a pushed floating layer above the playlist. The player
    // fetches the uri itself (same trust model as remote_url content).
    socket.on('device:pip-show', function (d) { if (suspension) return; pipOverlay.show(d); });   // nothing plays while suspended
    socket.on('device:pip-clear', function (d) { pipOverlay.clear(d && d.pip_id); });
  }

  function register() {
    var msg = { device_info: deviceInfo(), fingerprint: fingerprint() };
    // v4 client identity block — additive, canonical snake_case (same field shape as the APK, so the
    // server consumes one thing). Backward-compatible: an old server ignores unknown fields.
    msg.client_type = 'wgt';
    msg.client_version = APP_VERSION;             // config.xml version (stamped by build-wgt.sh)
    msg.platform = platformName();
    msg.contract_version = 'v4';
    // What this player can ACTUALLY do, probed at runtime (js/capabilities.js). The dashboard hides
    // every control we do not declare, so a Tizen panel stops showing buttons for things the
    // platform cannot honour. Omitted entirely if the module failed to load: the server then falls
    // back to its per-platform baseline, which is the right behaviour for an older .wgt and much
    // better than declaring an empty set, which would read as "supports nothing".
    try {
      if (window.STCapabilities) {
        msg.capabilities = STCapabilities.detect();
        if (typeof STCapabilities.missingVideoCodecs === 'function') {
          var mvc = STCapabilities.missingVideoCodecs();
          if (mvc && mvc.length) msg.missing_video_codecs = mvc;
        }
      }
    } catch (e) {}
    if (deviceId && deviceToken) { msg.device_id = deviceId; msg.device_token = deviceToken; }
    else { msg.pairing_code = pairingCode(); }
    if (trust && trust.verifiedId() && deviceId && trust.verifiedId() !== deviceId) msg.verified_id = trust.verifiedId();   // given a new id: the signer has to agree
    socket.emit('device:register', msg);
  }

  function showPairing() {
    elPairCode.textContent = pairingCode();
    drawPairQr();
    show(elPairing);
  }

  /*
   * #962: beside the code, a QR of the dashboard deep link that opens the pair dialog with it filled
   * in (the person still confirms there). The server builds it (server/lib/pair-link.js) and sends
   * module rows of '0'/'1', so no QR library is needed here. Anything malformed, or no link (an
   * older server, no public address), hides it and the code stands alone. ES5: runs on Tizen 4.
   */
  function pairQrRows(link) {
    if (!link || typeof link.url !== 'string' || !/^https?:\/\/[^\s#]+\/app#\/pair\?code=[0-9]{6}$/.test(link.url)) return null;
    var rows = link.qr && link.qr.rows;
    if (!rows || typeof rows.length !== 'number') return null;
    var n = rows.length;
    if (!n || n > 200) return null;
    for (var i = 0; i < n; i++) {
      if (typeof rows[i] !== 'string' || rows[i].length !== n || /[^01]/.test(rows[i])) return null;
    }
    return rows;
  }
  function drawPairQr() {
    if (!elPairQr || !elPairQrCanvas) return;
    var rows = pairQrRows(pairLink);
    var g = rows && elPairQrCanvas.getContext ? elPairQrCanvas.getContext('2d') : null;
    if (!rows || !g) { elPairQr.classList.add('hidden'); return; }
    var n = rows.length, quiet = 4, cells = n + quiet * 2;
    var short = Math.min(window.innerWidth || 1920, window.innerHeight || 1080);
    var scale = Math.max(1, Math.floor((short * 0.26) / cells));
    elPairQrCanvas.width = elPairQrCanvas.height = cells * scale;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, cells * scale, cells * scale);
    g.fillStyle = '#000000';
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        if (rows[y].charAt(x) === '1') g.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
      }
    }
    elPairQr.classList.remove('hidden');
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(function () {
      // #118: only beat on a socket that finished device:register, or the server's
      // requireDeviceAuth() rejects the beat with device:auth-error.
      if (!socket || !socket.connected || !deviceId || !authenticated) return;
      socket.emit('device:heartbeat', { device_id: deviceId, client_ms: Date.now(), telemetry: telemetry() });
      // FIX C — every 4th beat (~60s) ask for a fresh playlist by re-emitting device:register;
      // the server responds with a fresh device:playlist-update (deviceSocket.js). This was
      // previously a duplicate device:heartbeat (comment != code), so the .wgt had NO working
      // fallback refresh and relied entirely on server push. Matches the Android player.
      if ((++beatCount % 4) === 0) register();
    }, HEARTBEAT_MS);
  }
  function stopHeartbeat() {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  }

  // ---- remote control + dashboard preview (#120 / #121) ----
  // Screen on/off uses a black overlay (a sideloaded web app can't power the panel
  // off cleanly), mirroring the web player.
  // Volume, 0-100 from the dashboard.
  //
  // Prefers tizen.tvaudiocontrol — that is the TV's OWN volume, so it applies to whatever is
  // playing including AVPlay video, which lives on a hardware plane the media elements know
  // nothing about. Setting el.volume alone would leave portrait video at full blast.
  //
  // Falls back to the media elements where the TV profile is absent (URL-Launcher / browser
  // context), and remembers the level so items mounted LATER inherit it — media elements are
  // created per item, so a one-shot set would last only until the playlist advanced.
  var mediaVolume = null;   // 0..1, null = never set
  var tvVolumeSet = false;  // the last level went to the TV's own volume (tvaudiocontrol)
  // The "Now serving" chime's scale (player.js). When the TV's own volume took the level it already
  // scales every sound the app makes, Web Audio included, so the chime is not attenuated twice.
  window.__stChimeMediaVolume = function () { return tvVolumeSet ? null : mediaVolume; };

  /*
   * ⚠️ THE WIRE FORMAT IS `level`, AND IT IS A 0..1 FRACTION.
   *
   * That is what the dashboard sends — `sendCommand(id, 'set_volume', { level: value / 100 })` in
   * frontend/js/views/device-detail.js — and what the Android player reads (`optDouble("level")`).
   * This handler looked for `value`/`volume` as a 0..100 percentage, so it matched nothing the
   * dashboard has ever sent: every slider move reported "no usable value in payload" and changed
   * nothing, while the panel declared audio.volume as a working capability.
   *
   * Both halves had to move together, and that is the trap. Accepting `level` while still treating
   * it as a percentage turns a request for 50% into 0.5% — inaudible, indistinguishable from broken,
   * and it would have looked exactly like a fix.
   */
  function applyVolume(payload) {
    var pct;
    if (payload && payload.level !== undefined && isFinite(Number(payload.level))) {
      pct = Number(payload.level) * 100;                 // the canonical wire form: a fraction
    } else if (payload && payload.value !== undefined) {
      pct = payload.value;                               // legacy/hand-issued: already a percentage
    } else if (payload) {
      pct = payload.volume;
    }
    var n = Number(pct);
    if (!isFinite(n)) { reportCmd('warn', 'set_volume', 'no usable value in payload'); return; }
    n = Math.max(0, Math.min(100, n));
    mediaVolume = n / 100;

    var tv = null;
    try { tv = window.STCapabilities ? STCapabilities.tvAudio() : null; } catch (e) {}
    if (tv) {
      try {
        tv.setVolume(Math.round(n));
        tvVolumeSet = true;
        reportCmd('info', 'set_volume', 'TV volume set to ' + Math.round(n) + '% (tvaudiocontrol)');
        return;
      } catch (e) {
        // Fall through to the media elements rather than reporting success for nothing.
        reportCmd('warn', 'set_volume', 'tvaudiocontrol refused (' + (e && e.message ? e.message : e) + ') — using media volume');
      }
    }
    tvVolumeSet = false;
    applyMediaVolume();
    reportCmd('info', 'set_volume', 'media volume set to ' + Math.round(n) + '%');
  }
  function applyMediaVolume() {
    if (mediaVolume === null) return;
    try {
      var els = document.querySelectorAll('video, audio');
      for (var i = 0; i < els.length; i++) {
        try { els[i].volume = mediaVolume; } catch (e) {}
      }
    } catch (e) {}
  }
  // Media elements are created per item across several render paths, so re-apply on every 'play'.
  // Captured, because media events do not bubble.
  try {
    document.addEventListener('play', function () { applyMediaVolume(); }, true);
  } catch (e) {}

  // Blanking has to reach the HARDWARE PLANE, not just the DOM.
  //
  // A z-index overlay covers the web layer only. Portrait/flipped video runs through AVPlay
  // (#170), which composites on a separate hardware plane the DOM cannot draw over — so on a
  // portrait panel the old overlay went up and the video kept playing straight through it. The
  // screen never went dark, which is the whole point of the command. Tearing the AVPlay session
  // down is what actually blanks it; the same trap bit the BrightSign port from the other side.
  //
  // Landscape <video> is paused too: cheap, and it stops audio continuing behind a black screen.
  function showScreenOff() {
    if (!document.getElementById('screenOffOverlay')) {
      var o = document.createElement('div');
      o.id = 'screenOffOverlay';
      o.style.cssText = 'position:fixed;inset:0;background:#000;z-index:9999';
      document.body.appendChild(o);
    }
    try { if (player && player.avActive && player.avStop) player.avStop(); } catch (e) {}
    try {
      var vids = document.querySelectorAll('video');
      for (var i = 0; i < vids.length; i++) { try { vids[i].pause(); } catch (e2) {} }
    } catch (e) {}
  }
  function clearScreenOff() {
    var o = document.getElementById('screenOffOverlay');
    // Not blanked: nothing to restore, and re-mounting would restart the current item for no reason.
    if (!o) return;
    if (o.parentNode) o.parentNode.removeChild(o);
    // A torn-down AVPlay session cannot be resumed, so re-mount the current item from scratch.
    // playCurrent(), not gotoIndex(): gotoIndex early-returns when the index has not changed, so it
    // would leave a blanked portrait panel dark after screen_on.
    // Wall zones own the stage instead: re-mount them (each zone rejoins the shared clock) rather
    // than paint the single-zone player's stale playlist over them.
    if (stageOwner === 'wallzones') { replayCurrent(); return; }
    try { if (player && player.playCurrent) player.playCurrent(); } catch (e) {}
  }
  // Diagnostic info overlay (parity with the web player). Toggled by the dashboard remote BACK key —
  // NOT the physical TV BACK (10009), which still exits to setup. A quick on-site troubleshooting panel.
  function toggleInfoOverlay() {
    var existing = document.getElementById('infoOverlay');
    if (existing) { if (existing.parentNode) existing.parentNode.removeChild(existing); return; }
    var item = (typeof player !== 'undefined' && player) ? player.getCurrentItem() : null;
    var o = document.createElement('div');
    o.id = 'infoOverlay';
    o.style.cssText = 'position:fixed;inset:0;z-index:99998;background:rgba(0,0,0,0.82);color:#e6e6e6;' +
      'font:16px/1.7 sans-serif;padding:6vh 6vw;box-sizing:border-box';
    // Values are escaped: the server URL is typed on the remote and "Now playing" is an uploaded
    // filename, and both used to be parsed as markup here.
    function row(k, val) {
      return '<div><span style="color:#8ab4f8;display:inline-block;min-width:210px">' + k + '</span>' +
        (val == null || val === '' ? '—' : esc(val)) + '</div>';
    }
    o.innerHTML = '<h2 style="margin:0 0 14px;color:#fff">ScreenTinker — ' + (window.__stPlayerLabel || 'Tizen') + ' Player</h2>' +
      row('Device ID', deviceId) +
      row('Server', serverUrl) +
      row('App version', APP_VERSION) +
      row('Connection', (socket && socket.connected) ? 'online' : 'offline') +
      row('Orientation', (player && player.orientation) || 'landscape') +
      row('Now playing', item ? (item.filename || item.widget_id || item.content_id) : 'idle') +
      row('Playlist position', player ? ((player.getIndex() + 1) + ' / ' + player.getItemCount()) : '—') +
      row('Screen', (screen.width + '×' + screen.height));
    document.body.appendChild(o);
  }
  // #109: report PiP show/clear over the existing device:log channel (tag 'pip') so it
  // surfaces in the dashboard device log. Used as the PipOverlay log callback.
  function reportPip(level, msg) {
    try {
      if (socket && deviceId) socket.emit('device:log', { device_id: deviceId, tag: 'pip', level: level, message: msg });
    } catch (e) {}
  }

  // feat/offline-cause-log: typed incident feed (device:event) — server inserts a device_events row.
  // Best-effort + auth-guarded (requireDeviceAuth rejects events on a pre-register socket).
  function emitDeviceEvent(type, reason, detail) {
    try {
      if (!socket || !socket.connected || !deviceId || !authenticated) return;
      var m = { device_id: deviceId, type: type };
      if (reason) m.reason = reason;
      if (detail) m.detail = detail;
      socket.emit('device:event', m);
    } catch (e) {}
  }

  // set_debug (js/debug-log.js): stream the console/error ring buffer to the dashboard's live panel.
  // send() reads the CURRENT socket, so a reconnect mid-stream keeps streaming on the new one.
  var debugStream = window.STDebugLog ? STDebugLog.createStream({
    send: function (tag, level, message) {
      if (!socket || !socket.connected || !deviceId) return;
      socket.emit('device:log', { device_id: deviceId, tag: tag, level: level, message: message });
    },
    platform: function () {
      var bits = [window.__stPlayerLabel || 'Tizen'];
      try { bits.push('screen ' + screen.width + 'x' + screen.height); } catch (e) {}
      try {
        var caps = window.STDeviceControl && STDeviceControl.capabilities ? STDeviceControl.capabilities() : null;
        if (caps) bits.push('control ' + (caps.backend || 'none'));
      } catch (e) {}
      try { bits.push(navigator.userAgent); } catch (e) {}
      return bits.join(' - ');
    },
  }) : null;

  function setRemoteDebug(payload) {
    var on = !!(payload && payload.enabled);
    if (!debugStream) { if (on) reportCmd('warn', 'set_debug', 'debug log unavailable on this build'); return; }
    debugStream.set(on);
  }

  // #125: report a command outcome to the dashboard. device:log surfaces live as
  // dashboard:device-log on the open device-detail screen; device:command-result is
  // a structured echo (harmless if the server doesn't handle it).
  function reportCmd(level, type, msg) {
    var message = '[' + type + '] ' + msg;
    try {
      if (socket && deviceId) {
        socket.emit('device:log', { device_id: deviceId, tag: 'command', level: level, message: message });
        socket.emit('device:command-result', { device_id: deviceId, type: type, level: level, message: msg });
      }
    } catch (e) {}
  }

  // #125: log the panel's control surface at startup so the dashboard shows whether
  // fleet control is actually wired (backend "none" on web / consumer TV / unsigned).
  // QA tv3-3: device:registered also answers the ~60 s re-register (FIX C), so post the lines
  // only when they are new for this device: once per app start, again if a value changes.
  var lastCapsReport = null;
  function reportCapabilities() {
    try {
      var caps = (window.STDeviceControl && STDeviceControl.capabilities)
        ? STDeviceControl.capabilities() : { backend: 'none', reboot: false, panel: false };
      var capsMsg = 'fleet control backend=' + caps.backend + ' reboot=' + caps.reboot + ' panel=' + caps.panel;
      // A3 observability: the keep-awake fix only actually holds the screen if these APIs resolve on the
      // TV's firmware/signing path. Surface their presence to the dashboard log so Bold can VERIFY on real
      // hardware whether keep-awake is real (vs a silent no-op) — the load-bearing check for the flap fix.
      var ka = 'keep-awake: setScreenSaver=' + !!(window.webapis && webapis.appcommon)
             + ' tizen.power=' + !!(window.tizen && tizen.power);
      var key = deviceId + '\n' + capsMsg + '\n' + ka;
      if (key === lastCapsReport) return;
      lastCapsReport = key;
      reportCmd('info', 'capabilities', capsMsg);
      reportCmd('info', 'keepawake', ka);
    } catch (e) {}
  }

  // #120: best-effort dashboard preview. The Tizen TV runtime decodes <video> onto a
  // hardware overlay plane and plays YouTube in a cross-origin <iframe>; neither can be
  // read back into a <canvas> (drawImage yields black / throws). So video/YouTube fall
  // back to a status card — the same shape as the web player's fallback — while images
  // (same-origin / CORS-ok) capture for real. This gives the dashboard a truthful frame
  // instead of a dead button.
  // The name on the preview card, same rules as the web player's previewItemName (QA tv2-7,
  // tv3-2): a widget or an alert card has no filename, and a stream address is never printed.
  function previewItemName(item) {
    if (!item) return '';
    if (item.filename) return item.filename;
    if (item.widget_name) return item.widget_name;
    if (item.widget_type === 'cap_alert') return 'Emergency alert';
    return item.widget_type || item.mime_type || 'content';
  }
  function captureAndSend() {
    if (!socket || !socket.connected || !deviceId || !authenticated) return;
    var canvas = document.createElement('canvas');
    canvas.width = 960; canvas.height = 540;
    var ctx = canvas.getContext('2d');
    var captured = false;
    // #473 privacy: during an interactive session the preview is a BLANK frame, so nobody watching
    // the dashboard sees what a visitor types. (A cross-origin frame could never be captured anyway;
    // this makes the frame deliberately empty rather than a status card that names the page.)
    if (player.kioskSessionActive()) {
      try {
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 960, 540);
        var b = canvas.toDataURL('image/jpeg', 0.4).split(',')[1];
        if (b) socket.emit('device:screenshot', { device_id: deviceId, image_b64: b });
      } catch (e) {}
      return;
    }
    // 3.0 screen share: the screen IS the share while one is up — say so, rather than show the
    // paused playlist underneath (the shared <video> is on the hardware plane too).
    try {
      if (window.STShareTizen && STShareTizen.drawCard(ctx, 960, 540)) {
        var sb = canvas.toDataURL('image/jpeg', 0.4).split(',')[1];
        if (sb) socket.emit('device:screenshot', { device_id: deviceId, image_b64: sb });
        return;
      }
    } catch (e) {}
    try {
      var img = elStage.querySelector('img');
      if (img && img.complete && img.naturalWidth > 0) {
        try { ctx.drawImage(img, 0, 0, 960, 540); captured = true; } catch (e) {}
      }
      if (!captured) {
        ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, 960, 540);
        ctx.fillStyle = '#3b82f6'; ctx.font = 'bold 28px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('ScreenTinker (' + (window.__stPlayerLabel || 'Tizen') + ')', 480, 225);
        ctx.fillStyle = '#94a3b8'; ctx.font = '16px sans-serif';
        // QA tv3-2: name what is on screen (an alert card is not a video), as the web player does.
        var cur = null;
        try { cur = player.getCurrentItem(); } catch (e) {}
        ctx.fillText(cur ? 'Playing: ' + previewItemName(cur) : 'No content', 480, 265);
        ctx.fillText('Live preview unavailable for this item on ' + (window.__stPlayerLabel || 'Tizen'), 480, 293);
        // The screen's language, not the engine default (Korean on some engines; QA tv3-1).
        var lang = (navigator.language || (navigator.languages && navigator.languages[0]) || 'en');
        var stamp; try { stamp = new Date().toLocaleTimeString(lang); } catch (e) { stamp = new Date().toLocaleTimeString('en'); }
        ctx.fillText(stamp, 480, 321);
      }
    } catch (e) {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 960, 540);
    }
    try {
      var base64 = canvas.toDataURL('image/jpeg', 0.4).split(',')[1];
      if (base64 && base64.length > 100) {
        socket.emit('device:screenshot', { device_id: deviceId, image_b64: base64 });
      }
    } catch (e) {}
  }
  function startStreaming() { stopStreaming(); streamTimer = setInterval(captureAndSend, 1000); }
  function stopStreaming() { if (streamTimer) { clearInterval(streamTimer); streamTimer = null; } }

  // H4 (teardown hygiene): TRACK the register re-try so a reset/reconnect can cancel a pending late
  // register (Lens 2 found it untracked -> a stray register could fire on a fresh socket).
  var registerTimer = null;
  var reconnectTimer = null;      // reconnect after the server closed the socket (see 'disconnect')
  var throttleHoldUntil = 0;      // epoch ms until which the server asked us to wait (device:throttled)
  var serverCloseCount = 0;       // server-closed sockets since the last good registration (backoff)
  var refusedForGood = false;     // a definite auth-error: the server-closed reconnect is not attempted
  function scheduleRegister(delay) {
    if (registerTimer) clearTimeout(registerTimer);
    registerTimer = setTimeout(function () { registerTimer = null; register(); }, delay);
  }
  // H4: stop the per-SESSION timers/loops when leaving playback (reset / BACK-to-setup). Otherwise the
  // player loop keeps firing on the hidden stage and throws (serverUrl=null), heartbeat/stream keep
  // running, and a pending register can fire late. Keep-awake + the watchdog are LIFETIME timers
  // (guarded no-ops while off-session) and are intentionally left running. Idempotent.
  function teardownSession() {
    stopHeartbeat();
    stopStreaming();
    try { if (campaignPlayer) campaignPlayer.stop(); } catch (e) {}
    try { player.stop(); } catch (e) {}
    try { wallZones.clear(); } catch (e) {}
    stageOwner = ''; // #162: stage cleared — next playlist must repaint
    if (registerTimer) { clearTimeout(registerTimer); registerTimer = null; }
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    authenticated = false;
  }

  // ---- playback ----
  var player = new PlaylistPlayer(elStage, function () { return serverUrl.replace(/\/+$/, ''); }, function () { return deviceId || ''; });
  // QA devices-p5-3: a clip that cannot load while the server is unreachable is skipped promptly.
  player.isOffline = function () { return !(socket && socket.connected); };
  /* ===================== #299 offline proof-of-play =====================
   * Playback here is offline-native; reporting was not. A play that happened while the socket was
   * down was dropped at this hook and could never be recovered, so an outage left a permanent hole
   * in play_logs. Now it is kept and replayed with its REAL times once the socket returns.
   */
  var OFFLINE_PLAY_KEY = 'st_offline_plays';
  var offlinePlays = new OfflinePlayQueue();
  var offlinePlayOpen = null;
  var offlineFlushTimer = null;   // resends a batch that got no reply (offline-play-queue.js nextBatch)
  try { offlinePlays.restore(get(OFFLINE_PLAY_KEY)); } catch (e) {}
  if (offlinePlays.size()) console.log('[play] offline backlog restored: ' + offlinePlays.size());

  function persistOfflinePlays(force) {
    // Storage failure must cost the backlog, never playback. Throttled past 2,000 plays (#1252: a
    // week's backlog is ~1 MB, not rewritten on every ad); the page going away forces the last write.
    try { offlinePlays.save(function (text) { set(OFFLINE_PLAY_KEY, text); }, force); } catch (e) {}
  }
  try { window.addEventListener('pagehide', function () { if (offlinePlays.size()) persistOfflinePlays(true); }); } catch (e) {}
  try { window.addEventListener('unload', function () { if (offlinePlays.size()) persistOfflinePlays(true); }); } catch (e) {}

  /*
   * Send the backlog, one batch at a time, each kept until the server's reply accounts for it
   * (offline-play-queue.js nextBatch / onAck). A batch with no reply is sent again after a timeout;
   * the server de-duplicates by client_event_id, so a resend never double-counts.
   * NEVER clear on a timer: until 3.4.x a batch was dropped 4 s after sending, reply or not, and a
   * send into a dying socket or a refused write lost up to 500 plays for good.
   */
  function flushOfflinePlays() {
    if (offlineFlushTimer) { clearTimeout(offlineFlushTimer); offlineFlushTimer = null; }
    if (!offlinePlays.size()) return;
    // Registered on THIS socket: a flush racing the register is refused by the server (no reply).
    if (!socket || !socket.connected || !deviceId || !authenticated) return;
    var out = offlinePlays.nextBatch(Date.now());
    if (out) {
      try {
        socket.emit('device:play-event', { device_id: deviceId, event: 'play_offline', plays: out.plays, batch_id: out.batch_id });
        console.log('[play] sent ' + out.plays.length + ' offline plays, ' + offlinePlays.size() + ' queued');
      } catch (e) { /* kept: the timeout below sends it again */ }
    }
    var wait = offlinePlays.waitMs(Date.now());
    if (wait >= 0) offlineFlushTimer = setTimeout(flushOfflinePlays, wait + 50);
  }

  // device:play-offline-ack: drop what the server settled, then send the next batch (if any).
  function onOfflinePlaysAck(d) {
    try { if (offlinePlays.onAck(d)) persistOfflinePlays(); } catch (e) {}
    flushOfflinePlays();
  }

  // A connect or disconnect: a reply to a batch sent before it can no longer arrive, so that batch
  // is forgotten (its plays stay queued) and the next flush starts afresh.
  function offlinePlaysLinkChanged() {
    if (offlineFlushTimer) { clearTimeout(offlineFlushTimer); offlineFlushTimer = null; }
    try { offlinePlays.connectionChanged(); } catch (e) {}
  }

  /*
   * QA pass 7 devices-p7-5: the backlog belongs to the pairing that played it. Reset, a change of
   * server and a lost identity drop it, so it is never replayed under another device identity (it
   * landed on the new, unpaired screen with no workspace). The schedule plan goes the same way (#825).
   */
  function clearOfflinePlays() {
    offlinePlayOpen = null;
    var n = offlinePlays.size();
    try { offlinePlays.clear(); } catch (e) {}
    try { del(OFFLINE_PLAY_KEY); } catch (e) {}
    if (n) console.log('[play] offline backlog of the old pairing dropped: ' + n);
  }

  // Proof-of-play: forward the player's device:play-event to the server (populates play_logs / Reports).
  player.onPlayEvent = function (payload) {
    try {
      // Live only once THIS socket is registered (M-5): the server refuses a play event before
      // device:registered ("Not authenticated"), so such a play is recorded the offline way.
      if (socket && socket.connected && deviceId && authenticated) {
        /*
         * QA pass 7 devices-p7-4: started offline, ended online. The server never saw the start, so
         * a bare play_end would close nothing and the play was lost (one per outage). Queue it
         * whole with its real start, then flush, as the web player does. A start online drops any
         * stale offline start.
         */
        if (payload && payload.event === 'play_end' && offlinePlayOpen) {
          var was = offlinePlayOpen; offlinePlayOpen = null;
          if (payload.skipped !== true && (was.content_id || null) === (payload.content_id || null) && (was.widget_id || null) === (payload.widget_id || null)) {
            offlinePlays.add(OfflinePlayQueue.makePlay({
              client_event_id: offlinePlays.newId(),
              content_id: was.content_id, widget_id: was.widget_id, content_name: was.content_name,
              started_at: was.started_at, ended_at: Math.floor(Date.now() / 1000), completed: !!payload.completed
            }));
            persistOfflinePlays();
            flushOfflinePlays();
            return;
          }
        }
        if (payload && payload.event === 'play_start') offlinePlayOpen = null;
        socket.emit('device:play-event', payload);
        return;
      }
      /*
       * Offline. Remember the start; complete and queue it when the item is left. An end with no
       * matching start is discarded rather than given an invented start time — a fabricated
       * timestamp in a report is worse than a missing row.
       */
      if (!payload) return;
      // #649: a bundle that asked to be skipped was not a play — the start is dropped, never queued.
      if (payload.event === 'play_end' && payload.skipped === true) { offlinePlayOpen = null; return; }
      if (payload.event === 'play_start') {
        offlinePlayOpen = {
          content_id: payload.content_id || null,
          widget_id: payload.widget_id || null,
          content_name: payload.content_name || null,
          started_at: Math.floor(Date.now() / 1000)
        };
      } else if (payload.event === 'play_end' && offlinePlayOpen) {
        var open = offlinePlayOpen; offlinePlayOpen = null;
        offlinePlays.add(OfflinePlayQueue.makePlay({
          client_event_id: offlinePlays.newId(),
          content_id: open.content_id,
          widget_id: open.widget_id,
          content_name: open.content_name,
          started_at: open.started_at,
          ended_at: Math.floor(Date.now() / 1000),
          completed: !!payload.completed
        }));
        persistOfflinePlays();
      }
    } catch (e) {}
  };
  // #649: a bundle's skip (js/player.js) reaches the dashboard's device log under the 'bundle' tag.
  window.__stBundleLog = function (level, msg) {
    try {
      if (socket && socket.connected && deviceId && authenticated) {
        socket.emit('device:log', { device_id: deviceId, tag: 'bundle', level: level, message: msg });
      }
    } catch (e) {}
  };
  /* ===================== #473 interactive web pages (framed) =====================
   * js/kiosk-session.js owns the page; this wires it to the socket: usage records (queued in
   * localStorage, sent after registration and after each session, dropped only on ack) and
   * web_error incidents (held in memory while offline, max 10). Rules: window.KioskLogic.
   */
  function kioskLog(level, msg) {
    try { console.log('[Kiosk] ' + msg); } catch (e) {}
    try {
      if (socket && socket.connected && deviceId && authenticated) {
        socket.emit('device:log', { device_id: deviceId, tag: 'Kiosk', level: level, message: msg });
      }
    } catch (e) {}
  }
  var kioskOutbox = null, kiosk = null;
  try {
    if (typeof KioskSession !== 'undefined' && typeof KioskOutbox !== 'undefined' && window.KioskLogic) {
      kioskOutbox = new KioskOutbox({
        storage: (function () { try { return localStorage; } catch (e) { return null; } })(),
        getSocket: function () { return socket; },
        getDeviceId: function () { return deviceId; },
        canSend: function () { return !!(socket && socket.connected && deviceId && authenticated); },
        log: kioskLog
      });
      var kioskWebsetting = function () { try { return (window.tizen && tizen.websetting) || null; } catch (e) { return null; } };
      kiosk = new KioskSession({
        container: elStage,
        log: kioskLog,
        onHold: function () { player.hold(); },
        onRelease: function () { player.release(); },
        onSkip: function () { player.skipSoon(); },
        onError: function (reason, detail) { kioskOutbox.reportError(reason, detail); },
        onSessionEnd: function (r) { kioskOutbox.addSession(r); },
        websetting: kioskWebsetting
      });
      // A session cut off by a crash or power cut: count it (interrupted) and wipe before anything loads.
      KioskSession.recover((function () { try { return localStorage; } catch (e) { return null; } })(), kioskOutbox, kioskWebsetting(), kioskLog);
      player.setKiosk(kiosk);
    }
  } catch (e) { kiosk = null; kioskOutbox = null; }

  // Multi-zone layout renderer (matches the Android player). app.js picks the renderer
  // per playlist-update from payload.layout; the two never run at once.
  var zoneRenderer = new ZoneRenderer(elStage, function () { return serverUrl.replace(/\/+$/, ''); }, function () { return deviceId || ''; });
  // QA devices-p5-3 in zones: the same offline test as the full-screen player, and a suspended app
  // (player.suspend pauses every clip on the shared stage) never counts as a stall.
  zoneRenderer.isOffline = function () { return !(socket && socket.connected); };
  zoneRenderer.isHeld = function () { return !!player._suspended; };
  // QA devices-p6-1: an ordinary layout's zones record proof of play per zone, live only like the web
  // player's (the offline queue pairs one full-screen start with one end, and is not keyed by zone).
  zoneRenderer.onPlayEvent = function (payload) {
    if (socket && socket.connected && deviceId && authenticated) socket.emit('device:play-event', payload);
  };
  // #162: player and zoneRenderer SHARE the single #stage node. Track who currently owns it so we
  // only blank the OTHER renderer when actually switching modes — never on a same-mode unchanged
  // update, which (combined with each renderer's unchanged-sig short-circuit) used to leave the
  // stage blank. '' = neither (idle/suspended/cold start).
  var stageOwner = '';
  // Video-wall sync (mirrors the web player). Drives the single-zone player as leader or
  // follower. canEmit gates wall emits on auth+connection so a pre-register tick can't
  // trip device:auth-error (same guard rationale as the heartbeat).
  var wallController = new WallController(
    elStage, player,
    function () { return socket; },
    function () { return deviceId; },
    function () { return authenticated && !!socket && socket.connected; }
  );
  // #624: a wall keeps every item's fixed duration (the shared clock), so play to end is off there.
  player.wallActive = function () { return wallController.active(); };
  // #group-sync: clock/schedule group sync (no leader, offline-native). Separate from WallController.
  var groupSync = new GroupSyncController(player, function () { return clockOffsetMs; }, reportSync);
  // Wall zones: a video wall's own layout, every zone paced by the SAME server-disciplined clock
  // group sync uses (syncedNow), no leader relay. Owns the stage as 'wallzones'.
  var wallZones = new WallZoneRenderer(elStage, function () { return serverUrl.replace(/\/+$/, ''); }, function () { return deviceId || ''; }, function () { return syncedNow(); }, reportSync);
  /*
   * 3.0 campaigns (js/campaign.js): whole layouts switching with full-screen items. Layout steps draw
   * through zoneRenderer, full-screen steps play through player, so the stage keeps one owner at a
   * time ('campaign'). Zone plays and layout_start go out live only, like the web player's: the
   * offline play queue pairs one start with one end, and a full-screen step's item is already
   * recorded (and queued offline) by player.onPlayEvent like any item.
   */
  var campaignPlayer = (window.CampaignPlayer && window.StCampaign) ? new CampaignPlayer({
    player: player,
    zones: zoneRenderer,
    getDeviceId: function () { return deviceId || ''; },
    emit: function (payload) {
      if (socket && socket.connected && deviceId && authenticated) socket.emit('device:play-event', payload);
    }
  }) : null;
  // The campaign in a payload this player plays, or null (no campaign, a wall, a synced group, or
  // this build without js/campaign.js).
  function payloadCampaign(payload) {
    try { return campaignPlayer ? StCampaign.parse(payload) : null; } catch (e) { return null; }
  }
  // #109: PiP overlay layer. Renders into #pip (above #stage); never touches the
  // playlist. Reports show/clear over device:log (tag 'pip').
  var pipOverlay = new PipOverlay(elPip, { log: reportPip });

  // Rotate the playback stage in software for portrait / flipped signage. Tizen TVs
  // are fixed-landscape, so we rotate the CONTENT (not the panel). Values mirror the
  // dashboard: landscape / portrait / landscape-flipped / portrait-flipped.
  function mergeCustomShaders(map) {
    if (!map || typeof map !== 'object' || !window.__TRANSITION_SHADERS) return;
    for (var id in map) {
      if (Object.prototype.hasOwnProperty.call(map, id) && typeof map[id] === 'string') {
        window.__TRANSITION_SHADERS[id] = map[id];
      }
    }
  }
  function applyOrientation(o) {
    // #109: apply the SAME transform to #stage AND #pip so the overlay's corner
    // positions track the visible CONTENT, not the physical panel, in every orientation.
    orientEl(elStage.style, o);
    if (elPip) orientEl(elPip.style, o);
    // #170: the player needs the orientation so portrait/flipped VIDEO routes through AVPlay
    // (hardware-plane rotation) instead of the CSS-rotated <video> that Tizen blacks out.
    try { if (player && player.setOrientation) player.setOrientation(o); } catch (e) {}
  }
  function orientEl(s, o) {
    if (!o || o === 'landscape') {
      s.position = ''; s.top = ''; s.left = '';
      s.width = ''; s.height = ''; s.transform = ''; s.transformOrigin = '';
      return;
    }
    var deg = o === 'portrait' ? 90 : o === 'portrait-flipped' ? 270 : o === 'landscape-flipped' ? 180 : 0;
    var swap = (deg === 90 || deg === 270);
    s.position = 'absolute';
    s.top = '50%';
    s.left = '50%';
    s.width = swap ? '100vh' : '100vw';
    s.height = swap ? '100vw' : '100vh';
    s.transformOrigin = 'center center';
    s.transform = 'translate(-50%, -50%) rotate(' + deg + 'deg)';
  }

  /*
   * #325/#660: the colour behind everything on the stage, the payload's background_color (the
   * playlist's own colour, else the device's; the server picks). Empty puts the stylesheet's black
   * back, so moving off a coloured playlist restores the screen's own colour. AVPlay video is its
   * own element above the stage, so this never covers it.
   */
  function applyBackground(c) {
    var ok = typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c);
    elStage.style.background = ok ? c : '';
    document.body.style.background = ok ? c : '';
  }

  /* ===================== #825 offline schedule plan =====================
   * Opt-in (capabilities.js declares offline.schedule_plan only when this controller exists). The
   * logic is in js/offline-plan-tizen.js on top of the shared STOfflinePlan; this is the wiring.
   * FAIL OPEN: if anything here is missing or throws, the player does exactly what it did before
   * (replay st_payload_cache at boot, keep the last payload through an outage).
   */
  function lastPayload() { try { return JSON.parse(get(LS.payload) || 'null'); } catch (e) { return null; } }
  var offlinePlan = (function () {
    try {
      var mcOk = false;
      try {
        if (!window.__stMediaCache && window.MediaCache) window.__stMediaCache = window.MediaCache.create();
        mcOk = !!window.__stMediaCache;
      } catch (e) { mcOk = false; }
      var usable = mcOk && window.STOfflinePlan && window.STTizenOfflinePlan
        && STTizenOfflinePlan.storageUsable(localStorage);
      if (!usable) {
        // Not declared, so never driven: a plan left over from a build or a panel that could do it
        // must not steer this one.
        if (window.STTizenOfflinePlan) del(STTizenOfflinePlan.PLAN_KEY);
        return null;
      }
      return STTizenOfflinePlan.create({
        plan: window.STOfflinePlan,
        storage: { get: get, set: set, del: del },
        now: syncedNow,
        cache: function () { return window.__stMediaCache || null; },
        cacheItems: function (items, orientation) {
          return window.StVideoPlan ? window.StVideoPlan.cacheItems(items, orientation) : items;
        },
        log: function (level, msg) {
          try { if (socket && socket.connected && deviceId && authenticated) socket.emit('device:log', { device_id: deviceId, tag: 'offline-plan', level: level, message: msg }); } catch (e) {}
        }
      });
    } catch (e) { return null; }
  })();
  window.__stOfflinePlan = offlinePlan;
  function clearOfflinePlan() {
    try { if (offlinePlan) offlinePlan.clear(); else if (window.STTizenOfflinePlan) del(STTizenOfflinePlan.PLAN_KEY); } catch (e) {}
  }
  // Every live device:playlist-update comes through here; replays and offline states do not.
  function onLivePlaylist(payload) {
    var p = payload;
    if (offlinePlan) {
      try { p = offlinePlan.ingestLive(payload); } catch (e) { p = payload; }
    }
    onPlaylist(p);
  }
  // The offline driver. Acts only while this socket is not live; the server owns the screen
  // otherwise. 1s keeps a boundary within a second of the trusted clock and costs one scan of at
  // most 1024 in-memory intervals.
  if (offlinePlan) {
    setInterval(function () {
      try {
        if (!deviceId || !deviceToken) return;
        if (socket && socket.connected && authenticated) return;
        // The operator is on the server prompt or a pairing code is up: never pull the stage over it.
        if (!elSetup.classList.contains('hidden') || !elPairing.classList.contains('hidden')) return;
        // Suspended: only a live, non-suspended payload may take the card down (never the plan).
        if (suspension) return;
        var p = offlinePlan.tick(lastPayload);   // parsed only when an edge is crossed
        if (p) onPlaylist(p);
      } catch (e) { /* the screen keeps what it has */ }
    }, 1000);
  }

  /*
   * Account suspension (trial expired / over the plan's screen limit). Held in memory and in
   * LS.suspended so a reboot comes back on the card instead of replaying LS.payload (which is kept,
   * as is the media cache: an upgrade resumes at once). Only a non-suspended payload clears it.
   */
  var suspension = null;
  function readSuspension() { try { var v = JSON.parse(get(LS.suspended) || 'null'); return v && typeof v === 'object' ? v : null; } catch (e) { return null; } }
  // message/detail are server strings: built with textContent, never markup.
  function showSuspendedCard(s) {
    elStage.innerHTML = '';
    var card = document.createElement('div');
    card.className = 'card';
    card.style.position = 'relative';
    var h = document.createElement('h1');
    h.textContent = s.message || 'Display suspended';
    var sub = document.createElement('p');
    sub.className = 'sub';
    sub.textContent = s.detail || '';
    card.appendChild(h); card.appendChild(sub);
    elStage.appendChild(card);
  }

  function onPlaylist(payload) {
    if (!payload) return;
    // #473: a visitor is using an interactive page. Park the update (latest wins) and apply it on
    // release — a layout or wall change would otherwise restart the page under them. A suspension
    // is the operator taking the screen away, so it applies now (stop() ends the session).
    if (!payload.suspended && player.park(function () { onPlaylist(payload); })) return;
    // 3.0 campaigns: parsed once here; null for a wall, a synced group or a payload without one.
    var camp = payload.suspended ? null : payloadCampaign(payload);
    // Interactive pages are fullscreen-only: a wall or a synced group renders them passively.
    var interactiveOk = !payload.wall_config && !payload.group_sync;
    // So does a campaign: its steps move on by its own clock, which a held page would fight.
    if (camp) interactiveOk = false;
    if (!interactiveOk) player.dropHold();
    player.setInteractiveAllowed(interactiveOk);
    applyBackground(payload.background_color);
    if (payload.suspended) {
      // Its assignments (if any) are the server's paused page for players that ignore the flag:
      // never rendered here, never cached, never swept against.
      suspension = { reason: payload.reason || null, message: payload.message || null, detail: payload.detail || null };
      set(LS.suspended, JSON.stringify(suspension));
      // player.stop() ends playback, slide audio and proof-of-play with it.
      if (campaignPlayer) campaignPlayer.stop();
      player.stop();
      zoneRenderer.clear();
      wallZones.clear();
      wallController.exit();
      groupSync.exit();   // its clock tick must not drive the player under the card
      try { pipOverlay.clear(); } catch (e) {}
      // #320: an operator's uploaded shaders ride in with the playlist, keyed by the ids the items
      // reference. Tizen resolves a shader from the same global the web player does, so merging is
      // the whole integration and the packaged .wgt needs no rebuild. Missing id -> hard cut, as before.
      mergeCustomShaders(payload.custom_shaders);
      applyOrientation(payload.orientation || 'landscape');
      showSuspendedCard(suspension);
      show(elStage);
      stageOwner = ''; // suspended card owns the stage; force a repaint when we resume
      return;
    }
    if (suspension) { suspension = null; del(LS.suspended); }   // lifted: resume normally below
    // A2: cache the last RENDERABLE payload so a reboot / WS-outage with no connectivity replays it
    // instead of showing the idle card. Only non-suspended payloads are cached.
    try { set(LS.payload, JSON.stringify(payload)); } catch (e) {}
    // ...and cache the CONTENT the payload points at, which is the half that was missing. A playlist
    // that survives an outage and media that does not just means the panel knows precisely what it
    // cannot show. Deferred off the render path: the sweep is synchronous and this call arrives
    // while the stage is being repainted.
    // (The doubled braces this block used to carry were a templating artifact, not syntax: `{{ }}`
    // parses as a block inside a block, so it ran correctly and read as a typo in eight places.)
    try {
      if (!window.__stMediaCache && window.MediaCache) window.__stMediaCache = window.MediaCache.create();
      var mc = window.__stMediaCache;
      if (mc && serverUrl) {
        var mcItems = payload.assignments || [];
        // 3.0 campaigns: every zone item and full-screen item a campaign can show is cached too, or
        // the sweep would prune them and the campaign could not play offline.
        if (camp) mcItems = mcItems.concat(StCampaign.itemsOf(camp));
        // 3.0 TV-safe video: a tall video that plays the server's copy here is cached AS that copy
        // (its own key and revision); the original it replaces is one this TV cannot decode.
        if (window.StVideoPlan) mcItems = window.StVideoPlan.cacheItems(mcItems, payload.wall_config ? 'landscape' : (payload.orientation || 'landscape'));
        var mcBase = serverUrl.replace(/\/+$/, '');
        // #825: with a committed or pending schedule plan, the sweep also keeps (and fetches) what
        // every future interval needs, then lets the plan commit once all of it is on disk. Without
        // a plan this hands back mcItems untouched.
        if (offlinePlan) mcItems = offlinePlan.cacheItems(mcItems, payload);
        // #939: a slide's page and fonts (slide-cache.js), and its widget_media added to what the
        // media sweep downloads and keeps. Told synchronously, so a frame that asks for its media
        // before the sweep runs is answered from what is already on disk.
        var sc = slideCache();
        if (sc) { sc.setItems(mcItems); mcItems = window.SlideCache.withMedia(mcItems); }
        var scItems = mcItems;
        // Prune only when THIS payload has assignments (the MediaCache rule): plan items alone never
        // turn an empty payload into a prune.
        var scPrune = !!(payload.assignments && payload.assignments.length);
        if (camp && StCampaign.itemsOf(camp).length) scPrune = true;   // a campaign's items are this payload's too
        setTimeout(function () {
          if (sc) { try { sc.sync(scItems, mcBase, deviceId, scPrune); } catch (e) { /* never blocks media */ } }
          var swept = mc.sync(mcItems, function (it) {
            if (it.__path) return mcBase + it.__path;
            return mcBase + '/api/content/' + it.content_id + '/file'
              + (it.content_rev ? '?rev=' + encodeURIComponent(it.content_rev) : '');
          });
          if (offlinePlan && swept && typeof swept.then === 'function') {
            swept.then(function () { offlinePlan.afterSync(lastPayload()); }, function () {});
          }
        }, 2000);
      }
    } catch (e) { /* caching must never break the payload path */ }
    // If we have content + we're paired, make sure we're on the stage.
    // Not while the screen is unclaimed (QA tv2-1): the server sends a reconnecting unclaimed
    // screen its (empty) playlist too, and that used to hide the code it needs to be paired.
    if (awaitingClaim) { /* the pairing card stays up until device:paired */ }
    else if (elPairing.classList.contains('hidden') === false) show(elStage);
    else if (elStage.classList.contains('hidden')) show(elStage);

    // default/standby content: the server resolves the device's fallback image and sends it top-level
    // (null/absent when unset). Stash it on the player so the idle sinks (idle/nothingScheduled) can show
    // it INSTEAD of the "nothing scheduled" card. It is NOT a playlist item — it never enters assignments
    // or the sig, so it can't restart playback.
    player.defaultContent = payload.default_content || null;

    // A payload without a campaign ends one: hand the stage back to the normal path below, which
    // repaints from scratch because stageOwner no longer names a renderer.
    if (!camp && campaignPlayer && campaignPlayer.active()) {
      console.log('[campaign] ended, back to the playlist');
      campaignPlayer.stop();
      player.stop();
      zoneRenderer.clear();
      stageOwner = '';
    }

    if (payload.wall_config && WallZoneRenderer.wanted(payload.wall_config, payload.layout)) {
      // Video wall WITH its own layout (wall_config.canvas_layout): the zones are in percent of the
      // wall's player rect, drawn inside the wall-positioned #stage, each on the shared clock. The
      // single-zone player and the plain zone renderer give up the stage; there is no wall:sync relay
      // in either direction (WallController zones mode). The whole payload — wall_config included —
      // is already cached in LS.payload and replayed at cold boot before the socket connects, so an
      // offline reboot comes back as this panel's slice.
      if (stageOwner !== 'wallzones') { player.stop(); zoneRenderer.clear(); wallZones.invalidate(); }
      groupSync.exit();
      player.setScheduleDriven(false);
      wallController.apply(payload.wall_config, { zones: true });   // positions #stage first
      wallZones.setTimezone(payload.timezone || null);
      wallZones.render(payload.layout, payload.assignments || [], payload.wall_config);
      stageOwner = 'wallzones';
      return;
    }
    wallZones.clear();   // no-op unless leaving wall-zone mode (layout cleared, wall left, emergency)

    if (payload.wall_config) {
      // Video wall: fullscreen content mapped into this screen's slice. No multi-zone,
      // and no orientation transform — the wall geometry owns the stage. Wall renders via
      // the single-zone player, so it OWNS the stage like 'player'.
      // #162: only blank the zone renderer when switching away from it, and invalidate the
      // player's sig so it repaints (see the single-zone branch for the full rationale).
      if (stageOwner !== 'player') { zoneRenderer.clear(); player.invalidate(); }
      groupSync.exit();                 // wall and group are mutually exclusive
      player.setScheduleDriven(false);  // #157: wall gates on wallFollower, not scheduleDriven
      wallController.apply(payload.wall_config);
      // No orientation transform on a wall, so none for video routing either: a screen that was
      // portrait before joining must not keep playing AVPlay-rotated or turned (3.0 TV-safe) copies.
      try { player.setOrientation('landscape'); } catch (e) {}
      player.setTimezone(payload.timezone || null);
      player.load(payload.assignments || [], payload.playback_order);
      stageOwner = 'player';
      return;
    }

    // #group-sync: not a wall — enter clock/schedule group sync if the payload carries a group_sync
    // block, else leave it. No leader/relay: the schedule tick drives index+position locally, so it
    // keeps running offline. Content renders through the normal path below (per-item mute honored).
    wallController.exit();   // never in wall mode here
    if (payload.group_sync) groupSync.apply(payload.group_sync.group_id);
    else groupSync.exit();
    // #157: group-sync advances via its own tick, so suppress the solo deferred-rotation there.
    player.setScheduleDriven(!!payload.group_sync);
    // #320: an operator's uploaded shaders ride in with the playlist, keyed by the ids the items
    // reference. Tizen resolves a shader from the same global the web player does, so merging is
    // the whole integration and the packaged .wgt needs no rebuild. Missing id -> hard cut, as before.
    mergeCustomShaders(payload.custom_shaders);
    applyOrientation(payload.orientation || 'landscape');
    if (camp) {
      // 3.0 campaigns: the campaign owns the stage; `assignments` (its simplified version) is only
      // what the media cache and the offline replay keep. Adopting the same campaign again (a refresh,
      // the heartbeat re-register) is a no-op, so its steps and zones keep playing.
      if (stageOwner !== 'campaign') { player.stop(); zoneRenderer.clear(); }
      player.setTimezone(payload.timezone || null);
      zoneRenderer.setTimezone(payload.timezone || null);
      zoneRenderer.setPlaybackOrder(payload.playback_order || 'sequential');
      campaignPlayer.setTimezone(payload.timezone || null);
      if (stageOwner !== 'campaign') campaignPlayer.stop();   // a stage taken over: start again
      campaignPlayer.adopt(camp);
      stageOwner = 'campaign';
      return;
    }
    var layout = payload.layout;
    if (layout && Array.isArray(layout.zones) && layout.zones.length) { // B3: non-array zones would throw in zoneRenderer
      // Multi-zone layout (matches the Android player). Leave single-zone mode first — but only
      // when we were actually in it, else stopping the player blanks the shared #stage and the
      // zone renderer's unchanged-sig guard then declines to repaint (#162).
      if (stageOwner !== 'zones') { player.stop(); zoneRenderer.invalidate(); }
      zoneRenderer.setTimezone(payload.timezone || null); // #74/#75: effective tz
      zoneRenderer.setPlaybackOrder(payload.playback_order || 'sequential');
      zoneRenderer.render(layout, payload.assignments || []);
      stageOwner = 'zones';
    } else {
      // Fullscreen single zone. player & zoneRenderer SHARE #stage. Blanking the zone renderer on
      // EVERY update and then hitting player.load()'s unchanged-sig `return` stranded the stage
      // blank — permanent for a single looping item (no advance timer to self-heal) and firing
      // ~every 60s on the heartbeat re-register (#162). Only blank the zone renderer when switching
      // away from it, and invalidate the player's sig so it repaints on the switch.
      if (stageOwner !== 'player') { zoneRenderer.clear(); player.invalidate(); }
      player.setTimezone(payload.timezone || null); // #74/#75: effective tz for schedule eval
      player.load(payload.assignments || [], payload.playback_order);
      stageOwner = 'player';
    }
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

  // ---- setup screen wiring ----
  if (serverUrl) elUrl.value = serverUrl;
  elConnect.addEventListener('click', doConnect);
  /*
   * ⚠️ THE REMOTE HAS NO TAB KEY. Down in a text field only moves its caret, so with no handler the
   * Connect button was unreachable from a remote: a screen could be set up only with a USB keyboard
   * (Tab). Down/Up now move between the field and the button. The on-screen keyboard's Done key
   * (65376) connects like Enter; before, it only closed the keyboard.
   */
  elUrl.addEventListener('keydown', function (e) {
    if (e.keyCode === 13 || e.keyCode === 65376) { e.preventDefault(); doConnect(); }
    else if (e.keyCode === 40) { e.preventDefault(); elConnect.focus(); }
  });
  elConnect.addEventListener('keydown', function (e) {
    if (e.keyCode === 38) { e.preventDefault(); elUrl.focus(); }
  });
  function doConnect() {
    var v = (elUrl.value || '').trim();
    if (!v) { elSetupStatus.textContent = 'Enter a server URL'; return; }
    if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    // #825: another server's schedule is not this one's; nor are its offline plays (QA pass 7 devices-p7-5).
    if (serverUrl && v !== serverUrl) { clearOfflinePlan(); clearOfflinePlays(); }
    serverUrl = v; set(LS.url, serverUrl);
    if (trust) { trust.noteServer(serverUrl); lockWatch.start(); }
    elSetupStatus.className = 'status';
    elSetupStatus.textContent = 'Connecting…';
    connect();
  }
  /*
   * The Server URL form, from the stage or the pairing screen. ONE helper for both ways there
   * (Return > Change server, backToServerPrompt, and the pairing screen's own #resetBtn), because
   * the two copies drifted twice: the button kept the "Reconnecting…" toast (QA pass 8 devices-p8-4)
   * and then the form's old "Connecting…" line (QA pass 9 devices-p9-2).
   * - H4: stop heartbeat/stream/player-loop and a pending register, no dangling timers on setup.
   * - qa-tv-3: socket.disconnect() fires 'disconnect' synchronously, whose handler puts up a STICKY
   *   "Reconnecting…". Nothing is reconnecting now (the operator left on purpose), and nothing else
   *   would clear it until the next connect, so it sat on the setup form. Cleared after the
   *   disconnect, not before.
   * - Nothing is connecting either: doConnect's "Connecting…" goes too.
   */
  function showServerPrompt() {
    if (socket) { try { socket.disconnect(); } catch (x) {} }
    teardownSession();
    clearToast();
    elSetupStatus.textContent = ''; elSetupStatus.className = 'status';
    show(elSetup); elUrl.focus();   // a remote has to land somewhere to type
  }
  elReset.addEventListener('click', function () {
    del(LS.url); del(LS.id); del(LS.token); del(LS.code); del(LS.payload); del(LS.suspended);
    suspension = null;
    if (typeof trust !== 'undefined' && trust) { trust.noteServer('', true); lockWatch.start(); }   // a person at the screen: the next server starts over
    clearOfflinePlan(); // #825
    clearOfflinePlays(); // QA pass 7 devices-p7-5: never replayed under the next pairing
    deviceId = null; deviceToken = null; serverUrl = null;
    showServerPrompt();
  });

  // TV remote RETURN key (10009).
  //
  // Samsung certification (CO-US-05, "Terminating Applications"): on the application's home page,
  // Return must exit — ideally after a confirmation popup. For a paired TV the playback stage IS
  // the home page (boot lands on it), and Return used to drop the operator onto the Server URL
  // form instead, which a QA tester reads as "Return does not exit". So: on the stage and the
  // pairing screen, Return opens a three-way popup (Exit / Change server / Cancel) that the D-pad
  // can drive; "Change server" is the old behaviour. On the setup screen — the first thing an
  // unpaired TV shows — Return exits directly, as before. The Exit key (10182) is deliberately
  // not handled anywhere: Samsung asks that it stay with the platform.
  function exitApp(reason) {
    stopKeepAwake(); stopWatchdog(); // FIX A/B: clear timers cleanly before the app exits
    sendExitSignal('clean_exit', reason); // exit-signal: operator-initiated exit = confident clean_exit
    try { if (player) player.avStop(); } catch (x) {}   // never leave the TV muted by a muted AVPlay clip
    try { tizen.application.getCurrentApplication().exit(); } catch (x) {}
  }
  function backToServerPrompt() {
    elUrl.value = serverUrl || '';
    showServerPrompt();   // the same reset as the pairing screen's Change server
  }
  var elExitDialog = document.getElementById('exitDialog');
  var exitButtons = Array.prototype.slice.call(elExitDialog.querySelectorAll('button'));
  var exitFocus = 0;
  function exitDialogOpen() { return !elExitDialog.classList.contains('hidden'); }
  function focusExitButton(i) {
    exitFocus = (i + exitButtons.length) % exitButtons.length;
    try { exitButtons[exitFocus].focus(); } catch (x) {}
  }
  function openExitDialog() { elExitDialog.classList.remove('hidden'); focusExitButton(0); }
  function closeExitDialog() { elExitDialog.classList.add('hidden'); }
  function exitDialogAction(action) {
    closeExitDialog();
    if (action === 'exit') exitApp('back_key');
    else if (action === 'server') backToServerPrompt();
  }
  exitButtons.forEach(function (b) {
    b.addEventListener('click', function () { exitDialogAction(b.getAttribute('data-action')); });
  });
  function isBack(e) { return e.keyCode === 10009 || e.keyCode === 461; }   // Samsung, LG
  document.addEventListener('keydown', function (e) {
    if (exitDialogOpen()) {
      // The popup owns every key while it is up; nothing leaks to the stage or the URL field.
      if (isBack(e)) { closeExitDialog(); }
      else if (e.keyCode === 37 || e.keyCode === 38) { focusExitButton(exitFocus - 1); }
      else if (e.keyCode === 39 || e.keyCode === 40) { focusExitButton(exitFocus + 1); }
      else if (e.keyCode === 13) { exitDialogAction(exitButtons[exitFocus].getAttribute('data-action')); }
      e.preventDefault(); e.stopPropagation();
      return;
    }
    if (isBack(e)) { // Samsung RETURN / BACK
      if (!elSetup.classList.contains('hidden')) exitApp('back_key');
      else openExitDialog();
    }
    // QA tv2-6: arrows and OK reach an interactive slide on the stage (lib/slide-tap.js moves focus
    // between its tappable elements and opens the focused one). The app keeps focus for Return.
    if ((e.keyCode === 13 || (e.keyCode >= 37 && e.keyCode <= 40)) && !elStage.classList.contains('hidden')) {
      if (forwardKeyToSlides(e.keyCode)) e.preventDefault();
    }
  }, true);
  /*
   * QA devices-1: the keys go to ONE slide, the one with KEY FOCUS, not to every slide on the stage
   * (two interactive slides in two zones both opened a page on one OK). Key focus starts on the
   * main zone's slide (a zone marked main, else the largest), preferring a slide that has tap
   * targets (each says how many with st:tap-ready). An arrow that finds nothing more that way in
   * the slide comes back as st:key-edge, and key focus moves to the nearest slide that way, as
   * Android's own focus moves between zone WebViews. Same rule as the web player (stKeyFocusFrame).
   */
  var keyFocusWin = null;
  // ...and its zone: a zone that moves between slides gets a new frame (a new window), and key
  // focus must stay with that zone rather than jump to another that announced its targets first.
  var keyFocusZone = null;
  function zoneOf(f) {
    for (var n = f; n && n.nodeType === 1; n = n.parentNode) if (n.getAttribute && n.getAttribute('data-st-zone') === '1') return n;
    return null;
  }
  var keyTargets = [];   // [{ w: a slide frame's window, n: tap targets it announced }]
  function isSlideFrame(f) {
    // A slide from the server, or one replayed from the slide cache (srcdoc, js/player.js).
    var src = f.getAttribute('src') || '';
    return (/\/api\/widgets\/[^\/?#]+\/render/.test(src) || f.hasAttribute('srcdoc')) && !!f.contentWindow;
  }
  function targetsOf(w) {
    for (var i = 0; i < keyTargets.length; i++) if (keyTargets[i].w === w) return keyTargets[i].n;
    return 0;
  }
  function shownFrame(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentNode) {
      var cs = window.getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    }
    return true;
  }
  function inMainZone(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentNode) if (n.getAttribute('data-st-main') === '1') return true;
    return false;
  }
  function slideFrames() {
    var out = [], frames = document.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) {
      if (!isSlideFrame(frames[i])) continue;
      var r = frames[i].getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || !shownFrame(frames[i])) continue;
      out.push({ f: frames[i], w: frames[i].contentWindow, r: r, main: inMainZone(frames[i]) });
    }
    return out;
  }
  function keyPool(frames) {
    var withTaps = [];
    for (var i = 0; i < frames.length; i++) if (targetsOf(frames[i].w) > 0) withTaps.push(frames[i]);
    return withTaps.length ? withTaps : frames;
  }
  function keyFocusFrame(frames) {
    var i;
    if (!frames.length) return null;
    for (i = 0; i < frames.length; i++) if (frames[i].w === keyFocusWin) return frames[i];
    if (keyFocusZone && document.documentElement.contains(keyFocusZone)) {
      for (i = 0; i < frames.length; i++) if (zoneOf(frames[i].f) === keyFocusZone) { keyFocusWin = frames[i].w; return frames[i]; }
    }
    var pool = keyPool(frames), pick = null;
    for (i = 0; i < pool.length; i++) if (pool[i].main) { pick = pool[i]; break; }
    if (!pick) {
      pick = pool[0];
      for (i = 1; i < pool.length; i++) if (pool[i].r.width * pool[i].r.height > pick.r.width * pick.r.height) pick = pool[i];
    }
    keyFocusWin = pick.w;
    keyFocusZone = zoneOf(pick.f);
    return pick;
  }
  function nearestFrame(from, dir, frames) {
    var cx = from.r.left + from.r.width / 2, cy = from.r.top + from.r.height / 2, best = null, bestD = Infinity;
    for (var i = 0; i < frames.length; i++) {
      var c = frames[i];
      if (c === from) continue;
      var dx = c.r.left + c.r.width / 2 - cx, dy = c.r.top + c.r.height / 2 - cy, main, side;
      if (dir === 37) { main = -dx; side = dy; } else if (dir === 39) { main = dx; side = dy; } else if (dir === 38) { main = -dy; side = dx; } else { main = dy; side = dx; }
      if (main <= 1) continue;
      var d = main + 2 * Math.abs(side);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }
  function keyEdge(fromWin, keyCode) {
    var frames = slideFrames(), from = null, others = [], i;
    for (i = 0; i < frames.length; i++) { if (frames[i].w === fromWin) from = frames[i]; else others.push(frames[i]); }
    if (!from) return;
    var to = nearestFrame(from, keyCode, keyPool(others));
    if (!to) return;   // nothing that way: key focus stays where it is
    try { from.w.postMessage({ type: 'st:key-blur' }, '*'); } catch (e) { /* frame gone */ }
    keyFocusWin = to.w;
    keyFocusZone = zoneOf(to.f);
    // A slide that took real focus gets the keys straight from the engine: hand focus over too.
    if (document.activeElement && document.activeElement.tagName === 'IFRAME') { try { to.f.focus(); } catch (e) { /* */ } }
    try { to.w.postMessage({ type: 'st:key', keyCode: keyCode }, '*'); } catch (e) { /* frame gone */ }
  }
  window.addEventListener('message', function (ev) {
    var d = ev && ev.data;
    if (!d || typeof d !== 'object' || !ev.source || (d.type !== 'st:tap-ready' && d.type !== 'st:key-edge')) return;
    try {
      var frames = document.querySelectorAll('iframe'), ours = false, i;
      for (i = 0; i < frames.length; i++) if (frames[i].contentWindow === ev.source && isSlideFrame(frames[i])) { ours = true; break; }
      if (!ours) return;
      if (d.type === 'st:tap-ready') {
        // Kept to the frames still on the page, so the list never grows with the playlist.
        var kept = [];
        for (i = 0; i < keyTargets.length; i++) {
          for (var j = 0; j < frames.length; j++) if (frames[j].contentWindow === keyTargets[i].w && keyTargets[i].w !== ev.source) { kept.push(keyTargets[i]); break; }
        }
        kept.push({ w: ev.source, n: Math.max(0, Number(d.targets) || 0) });
        keyTargets = kept;
      } else if (typeof d.keyCode === 'number') keyEdge(ev.source, d.keyCode);
    } catch (err) { /* a key must never break the player */ }
  });
  function forwardKeyToSlides(keyCode) {
    try {
      var c = keyFocusFrame(slideFrames());
      if (!c) return false;
      c.w.postMessage({ type: 'st:key', keyCode: keyCode }, '*');
      return true;
    } catch (err) { return false; /* a key must never break the player */ }
  }

  // ---- boot ----
  // Always reach the server prompt until the display is actually paired. Only a
  // fully provisioned device (has a saved device_id + token) goes straight to
  // playback; otherwise show the setup screen and ask for / confirm the server.
  startKeepAwake();                                          // FIX A: assert + re-assert keep-awake on an interval
  document.addEventListener('visibilitychange', onVisibility); // FIX B: suspend/resume fast-path
  startWatchdog();                                           // FIX B (hardened): server-silence liveness backstop

  // feat/offline-cause-log: display sleep / backgrounding proxy — screen off/on on a TV.
  document.addEventListener('visibilitychange', function () {
    emitDeviceEvent(document.hidden ? 'display_off' : 'display_on');
  });
  // feat/offline-cause-log: browser-side offline detection feeds link_lost on the next reconnect — if
  // navigator goes offline during a disconnect gap, the drop was the local link (Wi‑Fi/Ethernet).
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('offline', function () { if (disconnectedAtMono) linkLostDuringGap = true; });
  }

  // @exit-signal-slice:start — v4-exit-signal-phase3.test.js evals the lines between these markers.
  // Exit-signal contract v1 — best-effort last gasp. crashed: window.onerror / unhandledrejection.
  // clean_exit: operator BACK-key exit (below) + pagehide(persisted=false, a real unload not a bfcache
  // suspend). Sends over BOTH the live socket (reliable when still connected, e.g. BACK-key / in-app
  // crash) AND navigator.sendBeacon (reliable-on-unload — Chromium webview); the server dedups. Honesty:
  // only these two confident categories; uncertain -> nothing -> server infers 'silent'. A Tizen system/
  // launcher terminate fires NO hook here -> correctly falls to 'silent'. Idempotent (first wins).
  var __exitSent = false;
  function sendExitSignal(reason, detail) {
    try {
      if (__exitSent) return;
      if (reason !== 'crashed' && reason !== 'clean_exit') return;
      if (!deviceId || !deviceToken || !serverUrl) return;              // unpaired -> nothing to attribute
      __exitSent = true;
      var d = (typeof detail === 'string' && detail) ? detail.slice(0, 200) : undefined;
      if (socket && socket.connected) { try { socket.emit('device:exit', { device_id: deviceId, reason: reason, detail: d }); } catch (e) {} }
      if (navigator.sendBeacon) {
        var body = JSON.stringify({ device_id: deviceId, device_token: deviceToken, reason: reason, detail: d });
        navigator.sendBeacon(serverUrl.replace(/\/+$/, '') + '/api/device/exit', new Blob([body], { type: 'application/json' }));
      }
    } catch (e) { /* a dying app must never throw */ }
  }
  window.addEventListener('error', function (ev) {
    if (!ev) return;
    var isResourceError = ev.target && ev.target !== window && (ev.target.src || ev.target.href); // img/script load fail is NOT a crash
    if (isResourceError) return;
    sendExitSignal('crashed', (ev.error && ev.error.message) || ev.message || 'error');
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev && ev.reason;
    sendExitSignal('crashed', (r && (r.message || String(r))) || 'unhandledrejection');
  });
  window.addEventListener('pagehide', function (ev) {
    if (ev && ev.persisted) return;   // bfcache suspend (may restore) — NOT a death; the watchdog owns it
    sendExitSignal('clean_exit', 'pagehide');
  });
  // @exit-signal-slice:end
  // tizen-portrait-mute: a muted AVPlay clip holds the TV's own mute; an unload must give it back.
  window.addEventListener('pagehide', function (ev) {
    if (ev && ev.persisted) return;
    try { if (player && player._restoreAvMute) player._restoreAvMute(); } catch (e) {}
  });
  function boot() {
  if (serverUrl && deviceId && deviceToken) {
    // A2: render cached content IMMEDIATELY so a cold-start/offline TV isn't blank while the socket
    // connects (or if it can't). The socket's fresh device:playlist-update replaces it on connect.
    show(elStage);
    // #825: with a committed schedule plan, boot into the interval the clock is in, so content
    // whose schedule ended while the panel was off never flashes up. No plan, or no opinion from
    // it, is the A2 replay exactly as before.
    var _bp = null;
    // Suspended when it went down: the card, not the cached playlist or the offline plan.
    var _sp = readSuspension();
    if (_sp) { try { onPlaylist({ suspended: true, reason: _sp.reason, message: _sp.message, detail: _sp.detail }); } catch (e) {} }
    else try { _bp = offlinePlan ? offlinePlan.boot(lastPayload) : null; } catch (e) { _bp = null; }
    if (_bp) { try { onPlaylist(_bp); } catch (e) { _bp = null; } }
    var _cp = (_bp || _sp) ? null : get(LS.payload);
    if (_cp) { try { onPlaylist(JSON.parse(_cp)); } catch (e) {} }
    connect();                                      // paired — reconnect to playback
  } else if (serverUrl) {
    show(elSetup); elUrl.value = serverUrl;          // server known, not paired — confirm + connect
    elSetupStatus.className = 'status';
    elSetupStatus.textContent = 'Connecting…';
    connect();
  } else {
    show(elSetup); elUrl.focus();                    // first run — ask for the server
  }
  }
  /* "Verifying" before anything plays: is there a lock? Bounded, so no internet never means a blank screen;
   * and only where a lock service has answered before: otherwise it is asked while the screen already plays. */
  if (trust && trust.lockable() && trust.heard() && deviceId && deviceToken) {
    show(elStage); toast('Verifying…', true);
    lockWatch.first(5000, function (line) {
      try { console.log('verified before playing: ' + line); } catch (e) {}
      clearToast();
      if (trust.locked()) { set(LS.payload, JSON.stringify(safePayload())); clearOfflinePlan(); }
      boot(); lockWatch.start();
    });
  } else { boot(); if (trust) lockWatch.start(); }

  // Expose for debugging
  window.__st = { connect: connect, reset: function () { elReset.click(); } };
})();
