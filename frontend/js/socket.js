import { showToast } from './components/toast.js';
import { t } from './i18n.js';
let dashboardSocket = null;
const listeners = new Map();
let refusalRetryMs = 2000;
// Devices outside the current workspace a page is watching (watchDevice). Declared up here, before
// any handler reads it, so no early event can hit it in its temporal dead zone.
const watchedDevices = new Set();

async function recheckLoginAfterRefusal() {
  let status = 0;
  let token = null;
  try {
    token = localStorage.getItem('token');
    const res = await fetch('/api/auth/me', { headers: token ? { Authorization: 'Bearer ' + token } : {} });
    status = res.status;
  } catch (e) { /* offline: retry below */ }
  // A 401 for a token this tab has since replaced (the tab that changed the password got a fresh
  // one while this check was in flight) says nothing about the login: check again with the new one.
  let current = null;
  try { current = localStorage.getItem('token'); } catch (_) { /* storage blocked */ }
  if (status === 401 && current && current !== token) status = 0;
  if (status === 401) {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    window.location.hash = '#/login';
    window.location.reload();
    return;
  }
  // Still signed in (MFA/password step pending, a server restart mid-handshake, or offline): try again,
  // backing off to a minute, with the token as it is now.
  setTimeout(() => {
    if (!dashboardSocket || dashboardSocket.connected || dashboardSocket.active) return;
    dashboardSocket.auth = { token: localStorage.getItem('token') };
    dashboardSocket.connect();
  }, refusalRetryMs);
  refusalRetryMs = Math.min(refusalRetryMs * 2, 60000);
}

/*
 * A fresh session token for this tab (api.js keepSession: a password, 2FA or passkey change, or
 * "sign out everywhere else"). The server ends every socket on the old token, this one included, so
 * reconnect with the new one; a socket that is still up picks it up on its next reconnect.
 */
window.addEventListener('st:session-token', () => {
  if (!dashboardSocket) return;
  dashboardSocket.auth = { token: localStorage.getItem('token') };
  if (!dashboardSocket.connected && !dashboardSocket.active) dashboardSocket.connect();
});

/*
 * ⚠️ `io` IS A GLOBAL FROM ANOTHER REQUEST. index.html loads /socket.io/socket.io.js as its own
 * classic <script>, and app.js calls connectSocket() at the top level, BEFORE its first route(). When
 * that one request failed (a dropped connection, a proxy or service-worker hiccup), io() threw a
 * ReferenceError that ended app.js right there: no route(), no hashchange listener, a blank
 * dashboard for every signed-in load, and a pairing QR deep link (#962) that opened nothing. Signed
 * out, the same page worked, because connectSocket() only runs with a session. So a missing client
 * never throws: the page routes as usual and the client is fetched again, connecting when it lands.
 */
let clientRetryMs = 1000;
let clientLoading = false;
function loadClientThenConnect() {
  if (clientLoading) return;
  clientLoading = true;
  console.error('Dashboard socket: the Socket.IO client did not load; fetching it again');
  const s = document.createElement('script');
  s.src = '/socket.io/socket.io.js';
  s.onload = () => { clientLoading = false; s.remove(); if (typeof window.io === 'function') connectSocket(); else retry(); };
  s.onerror = () => { clientLoading = false; s.remove(); retry(); };
  function retry() {
    setTimeout(() => { if (!dashboardSocket) loadClientThenConnect(); }, clientRetryMs);
    clientRetryMs = Math.min(clientRetryMs * 2, 60000);
  }
  document.head.appendChild(s);
}

export function connectSocket() {
  if (dashboardSocket) return dashboardSocket;
  if (typeof window.io !== 'function') { loadClientThenConnect(); return null; }
  const token = localStorage.getItem('token');
  dashboardSocket = io('/dashboard', {
    auth: { token },
    // Prefer WebSocket; fall back to polling on the same connect attempt.
    // Mirrors the player-side fix in 1aee4f2 - skips the polling->WS upgrade
    // dance that was causing the dashboard socket to flicker on Apply.
    transports: ['websocket', 'polling']
  });

  dashboardSocket.on('connect', () => {
    console.log('Dashboard connected, socket id:', dashboardSocket.id);
    refusalRetryMs = 2000;
    // A new socket starts in the current workspace's room only; ask again for every device page
    // that is watching a screen elsewhere (see watchDevice).
    for (const id of watchedDevices) dashboardSocket.emit('dashboard:watch-device', { device_id: id });
    updateConnectionStatus(true);
    emit('connected');
  });

  dashboardSocket.on('connect_error', (err) => {
    console.error('Dashboard socket connect error:', err.message);
    // A refusal from the server's auth check (expired or revoked login) is final: Socket.IO does not
    // retry it, so the page would sit on "Disconnected" forever while cached views still load. Ask the
    // API whether the login is still good: a 401 signs out like any other request; otherwise retry.
    if (!dashboardSocket.active) recheckLoginAfterRefusal();
  });

  dashboardSocket.on('disconnect', (reason) => {
    console.log('Dashboard disconnected:', reason);
    updateConnectionStatus(false);
    emit('disconnected');
    /*
     * The server closed it on purpose, and Socket.IO does not reconnect after that. The usual cause
     * is a revoked login (a password change or "sign out everywhere else", server/middleware/auth.js
     * bumpTokenVersion): then the check below signs this tab out. If this tab made the change, it is
     * handed a fresh token, and the 'st:session-token' listener reconnects with it straight away. The
     * pause lets that token arrive before anyone asks the server about the old one.
     */
    if (reason === 'io server disconnect') setTimeout(() => {
      if (dashboardSocket && !dashboardSocket.connected && !dashboardSocket.active) recheckLoginAfterRefusal();
    }, 1500);
  });

  // Device status updates
  dashboardSocket.on('dashboard:device-status', (data) => {
    emit('device-status', data);
  });

  // Screenshot ready
  // Screen verification: a screen's verified/blank/frozen/... state changed (lib/screen-verify).
  dashboardSocket.on('dashboard:verification-state', (data) => emit('verification-state', data));
  // Device health (lib/device-health.js): a screen sent a fresh OS report.
  dashboardSocket.on('dashboard:device-health', (data) => emit('device-health', data));
  dashboardSocket.on('dashboard:device-ota', (data) => emit('device-ota', data));   // #1167
  dashboardSocket.on('dashboard:screenshot-ready', (data) => {
    emit('screenshot-ready', data);
  });

  // Talk session state from the screen itself. The one that matters is `listen_only_no_mic`: the
  // player asked for the microphone when the operator clicked 2-way, did not get one, and carried on
  // one-way. Without this the operator sees a working session that silently is not two-way.
  dashboardSocket.on('dashboard:talk-state', (data) => {
    emit('talk-state', data);
  });

  // #720: a screen reported what it did with its Wi-Fi list (never a password, just states).
  dashboardSocket.on('dashboard:wifi-result', (data) => emit('wifi-result', data));

  // #161 device-owner tooling: remote-shell output
  dashboardSocket.on('dashboard:shell-result', (data) => {
    emit('shell-result', data);
  });

  // Interactive terminal (system.pty). The server sends these to THIS socket only — never to a
  // workspace room — because a terminal echoes whatever is typed into it. See server/lib/pty-relay.js.
  dashboardSocket.on('dashboard:pty-opened', (data) => emit('pty-opened', data));
  dashboardSocket.on('dashboard:pty-data', (data) => emit('pty-data', data));
  dashboardSocket.on('dashboard:pty-exit', (data) => emit('pty-exit', data));
  dashboardSocket.on('dashboard:pty-error', (data) => emit('pty-error', data));

  // Device added
  dashboardSocket.on('dashboard:device-added', (data) => {
    emit('device-added', data);
  });

  // Device removed
  dashboardSocket.on('dashboard:device-removed', (data) => {
    emit('device-removed', data);
  });

  // Playback state
  dashboardSocket.on('dashboard:playback-state', (data) => {
    emit('playback-state', data);
  });

  // Live device debug log line (device-detail screen streams these when the
  // per-device "Debug logging" checkbox is on).
  dashboardSocket.on('dashboard:device-log', (data) => {
    emit('device-log', data);
  });

  // Diagnostic log upload for embedded/fielded devices (#3 / mcu#9)
  dashboardSocket.on('dashboard:embedded-logs', (data) => {
    emit('embedded-logs', data);
  });

  // Playback progress (play_start with duration — drives device-card progress bars)
  dashboardSocket.on('dashboard:playback-progress', (data) => {
    emit('playback-progress', data);
  });

  // Wall changed — dashboard refreshes wall cards + device-grouping layout
  // This person's place in an organization changed (a hand-over, leaving): the page re-reads who they are.
  dashboardSocket.on('dashboard:access-changed', () => emit('access-changed', {}));
  dashboardSocket.on('dashboard:wall-changed', () => {
    emit('wall-changed');
  });

  // Content ack
  dashboardSocket.on('dashboard:content-ack', (data) => {
    emit('content-ack', data);
  });

  return dashboardSocket;
}

// QA pass 3 (journey-4): the text was set only on connect/disconnect, so after a language change the
// sidebar kept the old language until the next reconnect. Re-word it on every change.
let lastConnected = false;
if (typeof window !== 'undefined') window.addEventListener('language-changed', () => updateConnectionStatus(lastConnected));

function updateConnectionStatus(connected) {
  lastConnected = !!connected;
  const el = document.getElementById('connectionStatus');
  if (!el) return;
  const dot = el.querySelector('.status-dot');
  const text = el.querySelector('span:last-child');
  if (connected) {
    dot.className = 'status-dot online';
    text.textContent = t('common.connected');
  } else {
    dot.className = 'status-dot offline';
    text.textContent = t('common.disconnected');
  }
}

export function on(event, callback) {
  if (!listeners.has(event)) listeners.set(event, []);
  listeners.get(event).push(callback);
}

export function off(event, callback) {
  if (!listeners.has(event)) return;
  const cbs = listeners.get(event);
  const idx = cbs.indexOf(callback);
  if (idx > -1) cbs.splice(idx, 1);
}

function emit(event, data) {
  const cbs = listeners.get(event);
  if (cbs) cbs.forEach(cb => cb(data));
}

// Optional callback receives the server-side ack: { delivered, reason, capability }.
// reason is 'offline' (no live connection) or 'unsupported' (this player type can't
// take screenshots). Callers without a callback keep firing-and-forgetting — the
// dashboard grid and the device-detail 5s poll stay silent; only the explicit
// Screenshot button asks for the verdict.
// opts.manual marks a request a person made (the button). Without it the server treats the request
// as automatic polling, which a display whose preview mode is 'manual' refuses (lib/device-preview.js).
export function requestScreenshot(deviceId, callback, opts = {}) {
  console.log('requestScreenshot:', deviceId, 'socket connected:', dashboardSocket?.connected);
  if (!dashboardSocket) return;
  const payload = { device_id: deviceId, ...(opts.manual ? { manual: true } : {}) };
  if (typeof callback === 'function') {
    dashboardSocket.timeout(5000).emit('dashboard:request-screenshot', payload, (err, ack) => {
      if (err) callback({ delivered: false, reason: 'no_ack' });
      else callback(ack || { delivered: false, reason: 'no_ack' });
    });
  } else {
    dashboardSocket.emit('dashboard:request-screenshot', payload);
  }
}

/*
 * The socket only joins the CURRENT workspace's room (server/lib/socket-rooms.js roomsForDashboard).
 * A device page can show a screen from another workspace (a platform or organization admin acting
 * as), so it asks for that screen's room too; otherwise its screenshots, logs and status would
 * never arrive. Remembered, so a reconnect asks again. The server applies the same read check as
 * the HTTP API.
 */
export function watchDevice(deviceId) {
  if (!deviceId) return;
  watchedDevices.add(deviceId);
  if (dashboardSocket && dashboardSocket.connected) dashboardSocket.emit('dashboard:watch-device', { device_id: deviceId });
}

// With a callback, the server's verdict comes back: { delivered: true } or { delivered: false,
// reason: 'offline' | 'unsupported' }. 'no_ack' means nothing answered in time (a server from
// before the answer existed, or a dropped socket).
export function startRemote(deviceId, callback) {
  console.log('startRemote:', deviceId, 'socket connected:', dashboardSocket?.connected);
  if (!dashboardSocket) { if (typeof callback === 'function') callback({ delivered: false, reason: 'no_ack' }); return; }
  if (typeof callback === 'function') {
    dashboardSocket.timeout(5000).emit('dashboard:remote-start', { device_id: deviceId }, (err, ack) => {
      callback(err ? { delivered: false, reason: 'no_ack' } : (ack || { delivered: false, reason: 'no_ack' }));
    });
  } else {
    dashboardSocket.emit('dashboard:remote-start', { device_id: deviceId });
  }
}

export function stopRemote(deviceId) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:remote-stop', { device_id: deviceId });
}

// #talk: ask a device to join / leave the two-way voice intercom. Server-relayed and gated like
// remote control; the audio itself flows over WebRTC (see lib/talk-client.js), not this socket.
export function startTalk(deviceId, duplex, cb) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:talk-start', { device_id: deviceId, duplex: !!duplex }, cb);
}
export function stopTalk(deviceId) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:talk-stop', { device_id: deviceId });
}

// #talk broadcast: tell every device in a group/workspace to LISTEN to the shared channel. scope is
// { kind: 'group'|'workspace', id }. The operator's mic is published separately (BroadcastTalkClient).
export function startGroupTalk(scope, cb) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:group-talk-start', { scope }, cb);
}
export function stopGroupTalk(scope) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:group-talk-stop', { scope });
}

// #go2rtc: ask a player to start/stop publishing its screen live. Best-effort — the server only
// relays it when live video is enabled for the device, and the player needs a user gesture to
// grant screen capture, so a delivered ack means the request reached the panel, not that a stream
// is up. The viewer tile re-polls the live descriptor to find out.
export function requestLivePublish(deviceId, callback) {
  if (!dashboardSocket) return;
  if (callback) {
    dashboardSocket.timeout(5000).emit('dashboard:live-publish', { device_id: deviceId, action: 'start' }, (err, ack) => {
      callback(err ? { delivered: false, reason: 'timeout' } : ack);
    });
  } else {
    dashboardSocket.emit('dashboard:live-publish', { device_id: deviceId, action: 'start' });
  }
}
export function stopLivePublish(deviceId) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:live-publish', { device_id: deviceId, action: 'stop' });
}

export function sendTouch(deviceId, x, y, action) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:remote-touch', { device_id: deviceId, x, y, action });
}

// #159: a drag → swipe gesture (scroll). Normalized start+end + duration (ms).
export function sendSwipe(deviceId, x1, y1, x2, y2, duration) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:remote-touch', { device_id: deviceId, x: x1, y: y1, x2, y2, duration, action: 'swipe' });
}

export function sendKey(deviceId, keycode) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:remote-key', { device_id: deviceId, keycode });
}

// Optional callback receives the server-side ack: { delivered, queued, reason }.
// Callers without a callback keep firing-and-forgetting (no behavior change).
// With a callback, we use Socket.IO's .timeout() so the callback always fires -
// either with the ack or with an Error if the server doesn't respond in 5s.
/*
 * ⚠️ A REFUSED COMMAND MUST NEVER BE SILENT.
 *
 * From 2.1.5 the server refused set_debug (and three other device-page commands) as "invalid
 * command type" and said so in its reply, but those callers sent with no callback, so the reply
 * went nowhere: the Debug logging panel just stayed empty, for two months, until two users noticed.
 * A send with no callback of its own now gets this one, which shows any refusal. Callers that pass
 * a callback handle the reply themselves (most already show their own toasts); a caller that only
 * handles some cases can hand the rest to reportCommandRefusal.
 *
 * 'offline' and 'queued' are not refusals (the command waits for the screen), so they stay quiet.
 */
const REFUSALS = new Set(['invalid', 'forbidden', 'unsupported', 'refused', 'rejected', 'corporate', 'no_ack']);

export function reportCommandRefusal(type, ack) {
  if (!ack || ack.delivered !== false || ack.queued || !REFUSALS.has(ack.reason)) return false;
  if (ack.reason === 'no_ack') showToast(t('device.toast.command_no_ack', { cmd: type }), 'error');
  else if (ack.reason === 'unsupported') showToast(t('device.toast.command_unsupported', { cmd: type, cap: ack.capability || '' }), 'error');
  else showToast(t('device.toast.command_refused', { cmd: type, reason: ack.error || ack.reason }), 'error');
  return true;
}

export function sendCommand(deviceId, type, payload, callback) {
  if (!dashboardSocket) return;
  if (typeof callback !== 'function') callback = (ack) => { reportCommandRefusal(type, ack); };
  if (typeof callback === 'function') {
    dashboardSocket.timeout(5000).emit('dashboard:device-command', { device_id: deviceId, type, payload }, (err, ack) => {
      if (err) callback({ delivered: false, reason: 'no_ack' });
      else callback(ack || { delivered: false, reason: 'no_ack' });
    });
  } else {
    dashboardSocket.emit('dashboard:device-command', { device_id: deviceId, type, payload });
  }
}

// Interactive terminal. `data` is base64 of the raw bytes, in both directions.
export function ptyOpen(deviceId, cols, rows, cb) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:pty-open', { device_id: deviceId, cols, rows }, cb);
}
export function ptyInput(sessionId, data) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:pty-input', { session_id: sessionId, data });
}
export function ptyResize(sessionId, cols, rows) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:pty-resize', { session_id: sessionId, cols, rows });
}
export function ptyClose(sessionId) {
  if (dashboardSocket) dashboardSocket.emit('dashboard:pty-close', { session_id: sessionId });
}

export function getSocket() { return dashboardSocket; }
