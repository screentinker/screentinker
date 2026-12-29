const heartbeat = require('../services/heartbeat');
const { resolveSessionUser, isPlatformRole } = require('../middleware/auth');
const { db } = require('../db/database');
const { accessContext, accessibleWorkspaceIds } = require('../lib/tenancy');
const { roomsForDashboard, deviceRoom } = require('../lib/socket-rooms');
const { protectSocket } = require('../lib/safe-socket');
const playerCapabilities = require('../lib/player-capabilities');
const devicePreview = require('../lib/device-preview');   // who may picture a display
const remoteAccess = require('../lib/device-remote-access');   // per-display Remote / Terminal switches
const { ALLOWED_COMMANDS, deliverCommand, validateCommand, canRunAdminCommands } = require('../lib/device-command');
const replicaProxy = require('../lib/replica-proxy');   // scale-out: copied devices are commanded on the primary
const bsSnapshotQueue = require('../lib/brightsign-snapshot-queue');
// Server-side framebuffer capture, for a BrightSign whose player cannot capture itself.
const bsCapture = require('../lib/brightsign-capture');
const bsDeviceSocketRef = require('./deviceSocket');
const go2rtc = require('../lib/go2rtc');
const orgWebrtc = require('../lib/org-webrtc');   // #talk: per-org talk flag + ICE override
const appConfig = require('../config');
const ptyRelay = require('../lib/pty-relay');   // interactive terminal (system.pty) — one socket, never a room
const pageAccess = require('../lib/page-access');   // #1153 step 3: view-only areas

// Phase 2.3: workspace-scoped socket rooms + per-command permission gates.
// Replaces the previous flat dashboardNs.emit broadcast (which leaked every
// device's status/screenshot/playback events to every connected dashboard)
// and the legacy admin/superadmin role bypass (dead code post-Phase-1
// rename - admin -> user, superadmin -> platform_admin).
//
// On connect: enumerate the user's accessible workspace_ids and socket.join
// a room per workspace. Outbound broadcasts route via dashboardNs.to(room).
// Inbound commands check permission against the target device's workspace.

// Permission gate for inbound socket commands. Read tier = workspace_viewer+;
// write tier = workspace_editor+. Platform_admin and org_owner/admin always
// pass via actingAs.
const corpActor = require('../lib/corporate/actor');
const corpGuard = require('../lib/corporate/guard');
// The corporate actor for this dashboard socket (it does not pass resolveTenancy, so there is no
// AsyncLocalStorage store to fall back on). Rebuilt per call: memberships can change mid-session.
function socketActor(socket) {
  return corpActor.fromUser({ id: socket.userId, role: socket.userRole });
}

/*
 * ⚠️ THE AUDIT TRAIL MUST NOT DEPEND ON WHICH DOOR WAS USED. POST /api/devices/:id/command is
 * logged by activityLogger; the device page sends the same commands (shell, install_apk,
 * set_server_url, update, reboot...) through this socket, which left only a console line. One
 * activity_log row per accepted action, the same as the REST call. The payload is NOT stored (a
 * shell line or an APK URL can carry a secret); a URL command records only the host it points at.
 */
const { logActivity } = require('../services/activity');
function auditSocketAction(socket, action, deviceId, details, workspaceId = null) {
  try {
    const ip = (socket.handshake && socket.handshake.address) || null;
    logActivity(socket.userId, action, details, deviceId, ip, workspaceId, null);
  } catch (_) { /* logActivity shouts on its own; the action already happened */ }
}
function commandAuditDetails(type, payload, r) {
  const parts = [`type: ${String(type).slice(0, 40)}`, `status: ${r.status}`, 'via: dashboard socket'];
  const url = payload && (payload.url || payload.apk_url);
  if (typeof url === 'string') {
    try { parts.push(`host: ${new URL(url).host.slice(0, 120)}`); } catch (_) { /* not a URL: leave it out */ }
  }
  return parts.join(', ');
}

/*
 * ⚠️ RE-RESOLVE THE SESSION BEFORE A WRITE. The handshake resolved the user once and cached the
 * role on the socket, so a user deleted, logged out everywhere (token_version), demoted from
 * platform staff, or a support session whose grant was revoked kept fleet control (commands, PTY,
 * remote input) for as long as the tab stayed open. Re-running the same resolver as requireAuth is
 * one HMAC + one indexed lookup, cheap enough per write action; reads stay on the cached identity.
 * A session that no longer resolves is disconnected, not just refused — its rooms are stale too.
 */
function revalidateSocket(socket) {
  const token = socket.handshake && socket.handshake.auth && socket.handshake.auth.token;
  let session = null;
  try { session = token ? resolveSessionUser(token) : null; } catch (_) { session = null; }
  if (!session || session.viaRecovery || !session.user || session.user.id !== socket.userId) {
    try { socket.disconnect(true); } catch (_) { /* already gone */ }
    return false;
  }
  socket.userRole = session.user.role;
  return true;
}

// Write tier on a whole workspace (the scope of a group or workspace talk broadcast).
function canWriteWorkspace(socket, workspaceId) {
  if (!workspaceId) return false;
  if (!revalidateSocket(socket)) return false;
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId);
  if (!ws) return false;
  const ctx = accessContext(socket.userId, socket.userRole, ws);
  if (!ctx) return false;
  if (scopedIn(socket, ws.id)) return false;   // #1192: screens are not a scoped kind yet
  return ctx.actingAs || ctx.workspaceRole === 'workspace_editor' || ctx.workspaceRole === 'workspace_admin';
}

/*
 * #1192 scoped roles (lib/resource-scope.js): a person limited to some folders and playlists in a
 * workspace does nothing with its screens over this socket, reads included (watching, screenshots),
 * and does not join its room. Stopping a session they already started stays allowed ('stop').
 */
function scopedIn(socket, workspaceId) {
  try { return !!require('../lib/resource-scope').scopeForUser(db, socket.userId, socket.userRole, workspaceId); } catch (_) { return true; }
}

/*
 * #1153 step 3: is the Screens area ('dashboard', lib/page-access.js) view only for this socket's
 * user on this device's workspace? Every event that changes a screen (commands, remote input,
 * remote and talk sessions, the terminal) belongs to that area, as the REST /api/devices does.
 */
function deviceAreaReadOnly(socket, deviceId) {
  const device = db.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(deviceId);
  if (!device || !device.workspace_id) return false;
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(device.workspace_id);
  if (!ws) return false;
  const ctx = accessContext(socket.userId, socket.userRole, ws);
  return pageAccess.areaReadOnlyFor(db, { userId: socket.userId, role: socket.userRole, workspaceId: ws.id, ctx, area: 'dashboard' });
}

/*
 * tier: 'read'; 'write' (also refused when the Screens area is view only for the user); or 'stop',
 * the write tier WITHOUT the view-only check, for ending a remote or talk session: a session must
 * always be closable, even by someone whose area became view only while it ran.
 */
function canActOnDevice(socket, deviceId, tier /* 'read' | 'write' | 'stop' */) {
  if (tier !== 'read' && !revalidateSocket(socket)) return false;
  const device = db.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(deviceId);
  if (!device || !device.workspace_id) return false;
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(device.workspace_id);
  if (!ws) return false;
  const ctx = accessContext(socket.userId, socket.userRole, ws);
  if (!ctx) return false;
  if (tier !== 'stop' && scopedIn(socket, ws.id)) return false;
  if (tier === 'read') return ctx.actingAs || !!ctx.workspaceRole; // viewer/editor/admin all OK
  // write tier: platform_admin or org admin (actingAs), workspace_editor or workspace_admin
  const writer = ctx.actingAs || ctx.workspaceRole === 'workspace_editor' || ctx.workspaceRole === 'workspace_admin';
  if (!writer) return false;
  if (tier === 'write' && pageAccess.areaReadOnlyFor(db, { userId: socket.userId, role: socket.userRole, workspaceId: ws.id, ctx, area: 'dashboard' })) return false;
  return true;
}

/*
 * ⚠️ MAY THIS SOCKET RUN A SHELL ON THIS SCREEN — the one definition, used by the PTY authoriser.
 * Every rule a `shell` command meets in deliverCommand, in the same order: write tier on the
 * device's workspace, the corporate rule (on a screen head office drives, the organization's admins
 * only), and the admin-only rule (lib/device-command.js ADMIN_ONLY_COMMANDS). The actor is built
 * explicitly: this socket never passes resolveTenancy.
 */
function canRunShell(socket, deviceId) {
  if (!canActOnDevice(socket, deviceId, 'write')) return false;
  const actor = socketActor(socket);
  if (corpGuard.isControlledFor(actor, deviceId)) return false;
  return canRunAdminCommands(actor, { id: deviceId });
}

// The /dashboard namespace once setupDashboardSocket has run (null before, e.g. in unit tests).
let _dashboardNs = null;
function userRoom(userId) { return `user-sock:${userId}`; }

module.exports = function setupDashboardSocket(io) {
  const dashboardNs = io.of('/dashboard');
  _dashboardNs = dashboardNs;
  const deviceNs = io.of('/device');
  /*
   * The PTY relay authorises an open with EXACTLY the gate a `shell` command passes through:
   * canRunShell above (write tier, the corporate rule, and the admin-only rule). A PTY is at least
   * as powerful as a one-shot shell, so it must never be reachable by anyone the shell command
   * would refuse.
   */
  ptyRelay.bind(io);
  ptyRelay.setAuthorizer(canRunShell);
  const pty = ptyRelay.relay();

  dashboardNs.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));
    let session;
    try {
      // Same resolver as requireAuth, so the socket inherits the pre-TOTP refusal and the
      // forced-password-change gate that the HTTP surface enforces.
      session = resolveSessionUser(token);
    } catch (err) {
      if (err.code === 'mfa_required') return next(new Error('mfa_required'));
      if (err.code === 'password_change_required') return next(new Error('password_change_required'));
      return next(new Error('Invalid token'));
    }
    // Break-glass identities have no users row and no workspace membership, so
    // canActOnDevice -> accessContext already denied them every command. Refuse the
    // handshake rather than hold open a socket that can do nothing.
    if (session.viaRecovery) return next(new Error('Invalid token'));
    socket.userId = session.user.id;
    // Role + existence come from the LIVE users row, not the token claim: a deleted or
    // demoted user no longer keeps fleet control for the remainder of a 7-day JWT.
    socket.userRole = session.user.role;
    // The workspace this session is in (the token's claim). Rooms are joined for it alone; see
    // roomsForDashboard. Support sessions carry none and keep every accessible workspace.
    socket.currentWorkspaceId = (!session.viaSupport && session.decoded && session.decoded.current_workspace_id) || null;
    next();
  });

  dashboardNs.on('connection', (socket) => {
    // #146: same per-connection fail-fast as the device namespace — a throwing
    // dashboard handler disconnects only that client, never crashes the server.
    protectSocket(socket, () => socket.userId);
    // Note on workspace-switch lifecycle: the switcher (Phase 3 MVP) calls
    // window.location.reload() after switching, which forces a new socket
    // connection with fresh JWT claims. So workspace memberships are
    // re-evaluated at connect time and we don't need to re-evaluate per-emit.
    // Platform roles additionally join the unclaimed-device room, so live events about a screen
    // that has registered but not yet been paired reach the one operator allowed to see it,
    // instead of being dropped for want of a room. See lib/socket-rooms UNCLAIMED_ROOM.
    const wsIds = accessibleWorkspaceIds(socket.userId, socket.userRole).filter((id) => !scopedIn(socket, id));
    const rooms = roomsForDashboard(wsIds, isPlatformRole(socket.userRole), socket.currentWorkspaceId);
    for (const room of rooms) socket.join(room);
    // Per-user room, used ONLY to find this user's sockets for disconnectUserSockets — nothing is
    // ever emitted to it.
    socket.join(userRoom(socket.userId));
    console.log(`Dashboard client connected: ${socket.id} (user: ${socket.userId}, rooms: ${rooms.length})`);

    /*
     * The capability gate for the remote-view handlers.
     *
     * dashboard:device-command below has always checked this; these four did not, and the
     * reasoning that justifies it there applies here word for word — this socket is reachable
     * directly, and a dashboard tab left open still renders the controls the panel had when the
     * page was drawn. Measured: a display declaring `[]` still received screenshot-request,
     * remote-touch, remote-key and remote-start, silently, and the operator got a toast saying
     * the screenshot was on its way.
     *
     * The ack is OPTIONAL by design: the current dashboard senders (frontend/js/socket.js) pass
     * no callback, and a newer one that does gets told which capability is missing instead of
     * watching a spinner. Refusing loudly is the whole point of the mechanism.
     */
    // Silent by design, unlike the command path: the fleet view asks EVERY visible card for a
    // screenshot every 30s, so a log line per refusal would be hundreds every half-minute on a
    // real fleet. The ack carries the reason to anyone who asked for one.
    // The display's own Remote switch (lib/device-remote-access.js). Answered like a capability
    // refusal, so an old tab still showing the pad learns why nothing happens.
    function remoteRefused(device_id, ack) {
      if (remoteAccess.remoteAllowed(remoteAccess.readFlags(db, device_id))) return false;
      if (typeof ack === 'function') ack({ delivered: false, reason: 'remote_disabled' });
      return true;
    }

    // A write-tier refusal, told apart: 'area_read_only' when the person's member groups make the
    // Screens area view only (the page shows the same toast as a REST 403 area_read_only).
    function refusal(device_id) {
      let ro = false;
      try { ro = deviceAreaReadOnly(socket, device_id); } catch (_) { ro = false; }
      return ro ? { delivered: false, reason: 'area_read_only', code: 'area_read_only', area: 'dashboard', error: pageAccess.READ_ONLY_ERROR }
        : { delivered: false, reason: 'forbidden' };
    }

    function capabilityRefused(device_id, cap, ack) {
      const devRow = db.prepare('SELECT * FROM devices WHERE id = ?').get(device_id);
      if (playerCapabilities.supports(devRow, cap)) return false;
      if (typeof ack === 'function') ack({ delivered: false, reason: 'unsupported', capability: cap });
      return true;
    }

    /*
     * A page showing a device outside the current workspace (a platform admin or org admin acting
     * as, opening a device detail link) asks for that device's room, so its screenshots, logs and
     * status keep arriving. The same read gate the commands use: a socket can only ever watch what
     * the HTTP API would already let it open. Unclaimed devices resolve to UNCLAIMED_ROOM, which
     * platform roles have joined already.
     */
    socket.on('dashboard:watch-device', (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const deviceId = data && typeof data.device_id === 'string' ? data.device_id : null;
      if (!deviceId || !canActOnDevice(socket, deviceId, 'read')) return reply({ ok: false });
      const room = deviceRoom(deviceId);
      if (room && !socket.rooms.has(room)) socket.join(room);
      reply({ ok: true, room: !!room });
    });

    socket.on('dashboard:request-screenshot', (data, ack) => {
      const { device_id } = data || {};
      if (!canActOnDevice(socket, device_id, 'read')) return;
      if (capabilityRefused(device_id, 'remote.screenshot', ack)) return;
      /*
       * The display's preview mode (lib/device-preview.js). A request counts as automatic (the
       * dashboard's polling) unless it says a person pressed the button, so a client that keeps
       * polling a 'manual' display is refused here and not only by its own good manners.
       */
      const previewMode = devicePreview.modeForId(db, device_id);
      const manual = !!(data && data.manual === true);
      if (previewMode === 'off' || (previewMode === 'manual' && !manual)) {
        if (typeof ack === 'function') ack({ delivered: false, reason: previewMode === 'off' ? 'preview_off' : 'preview_manual' });
        return;
      }
      const conn = heartbeat.getConnection(device_id);
      if (conn) deviceNs.to(device_id).emit('device:screenshot-request', {});
      // BrightSign additionally leaves the request where its HOST can collect it. The page there
      // can capture only the graphics plane — video lives on a hardware plane the DOM cannot read —
      // and it cannot forward the request to the host either, because page->host messaging is dead
      // after load on that platform. So the host polls for this over HTTP, the one direction that
      // works. See lib/brightsign-snapshot-queue.js.
      try {
        const row = db.prepare('SELECT platform, ip_address FROM devices WHERE id = ?').get(device_id);

        /*
         * ⚠️ THIS GATE HAS NEVER MATCHED A REAL BRIGHTSIGN, and that is worth knowing before
         * trusting it. A BrightSign runs the web player inside a Chromium widget, so it reports
         * `platform = "Chrome 148"` — not "brightsign". Verified on an XT245. So the queue below
         * has never been populated for any BrightSign, on either build shape. It is left as-is
         * rather than widened because nothing collects that queue either (neither autorun polls
         * the two endpoints built for it), so changing it would swap one inert path for another.
         * Fix the collector and this gate together, or delete both.
         */
        if (row && String(row.platform || '').toLowerCase() === 'brightsign') {
          bsSnapshotQueue.request(device_id, { width: 960, height: 540 });
        }

        /*
         * ⚠️ CAPTURE FROM THIS PROCESS, GATED ON WHAT WE CAN ACTUALLY DO — not on what the device
         * calls itself. `bsCapture.available()` is true only when THIS server can load
         * @brightsign/screenshot, which is exactly the condition under which capturing here is
         * possible; a self-reported browser string is neither necessary nor sufficient, as the
         * "Chrome 148" above proves.
         *
         * ⚠️ AND ONLY FOR A DEVICE ON THIS BOARD. We capture OUR framebuffer, so sending it for a
         * device somewhere else would be a picture of the wrong screen, labelled convincingly. On a
         * server-on-a-player the local player connects over loopback, which is the one property
         * that actually distinguishes it from a mesh child or a panel across the room.
         *
         * Why this is needed at all: that build creates its widget WITHOUT nodejs_enabled, so the
         * page has no `require` and cannot capture; and brightsign/server/autorun.brs has no
         * snapshot code, so the host cannot either. Best-effort and additive — if another path does
         * answer, the newest frame simply wins.
         */
        if (bsCapture.isLoopback(row && row.ip_address) && bsCapture.available({ forCapture: true })) {
          bsCapture.capture({ width: 960, height: 540 })
            .then((b64) => { if (b64) bsDeviceSocketRef.ingestScreenshot(device_id, b64); })
            .catch(() => { /* a capture that fails is a missing picture, never an error path */ });
        }
      } catch (e) { /* the socket path already fired; queueing is the bonus, never the blocker */ }
      if (typeof ack === 'function') ack({ delivered: !!conn, reason: conn ? undefined : 'offline' });
    });

    /*
     * ⚠️ REMOTE INPUT IS RATE-LIMITED PER SOCKET (advisory 7.7). Every remote-key / remote-touch
     * was forwarded, and the Android player starts a thread and an `input keyevent` process per key,
     * so a script holding a write session could flood a panel until it stalled. A token bucket
     * shared by both events: a burst of REMOTE_INPUT_BURST, refilled at REMOTE_INPUT_PER_SEC. A
     * person typing or tapping fast is a handful per second (a swipe is ONE event carrying its end
     * point), so real use never meets it. Checked before the session re-check, so a flood costs
     * nothing past the bucket. Over the limit: dropped, and the optional ack says why.
     */
    const REMOTE_INPUT_BURST = 40;
    const REMOTE_INPUT_PER_SEC = 20;
    const inputBucket = { tokens: REMOTE_INPUT_BURST, at: Date.now() };
    function remoteInputLimited(ack) {
      const now = Date.now();
      inputBucket.tokens = Math.min(REMOTE_INPUT_BURST, inputBucket.tokens + ((now - inputBucket.at) / 1000) * REMOTE_INPUT_PER_SEC);
      inputBucket.at = now;
      if (inputBucket.tokens >= 1) { inputBucket.tokens -= 1; return false; }
      if (typeof ack === 'function') ack({ delivered: false, reason: 'rate_limited' });
      return true;
    }

    socket.on('dashboard:remote-touch', (data, ack) => {
      if (remoteInputLimited(ack)) return;
      const { device_id, x, y, x2, y2, duration, action } = data;
      if (!canActOnDevice(socket, device_id, 'write')) { if (typeof ack === 'function') ack(refusal(device_id)); return; }
      if (capabilityRefused(device_id, 'remote.input', ack)) return;
      if (remoteRefused(device_id, ack)) return;
      // Allowed on a head office screen (D13), and recorded so head office can see who did it.
      corpGuard.auditMandatedAction(socketActor(socket), { id: device_id }, 'remote_touch');
      // #159: a swipe/drag carries an end point + duration (for scrolling); tap is just x/y.
      require('../lib/content-signing').sendSigned(device_id, 'device:remote-touch', { x, y, x2, y2, duration, action }, (p) => deviceNs.to(device_id).emit('device:remote-touch', p));
      if (typeof ack === 'function') ack({ delivered: true });
    });

    socket.on('dashboard:remote-key', (data, ack) => {
      if (remoteInputLimited(ack)) return;
      const { device_id, keycode } = data;
      if (!canActOnDevice(socket, device_id, 'write')) { if (typeof ack === 'function') ack(refusal(device_id)); return; }
      if (capabilityRefused(device_id, 'remote.input', ack)) return;
      if (remoteRefused(device_id, ack)) return;
      corpGuard.auditMandatedAction(socketActor(socket), { id: device_id }, 'remote_key');
      console.log(`Remote key: ${keycode} -> ${device_id}`);
      require('../lib/content-signing').sendSigned(device_id, 'device:remote-key', { keycode }, (p) => deviceNs.to(device_id).emit('device:remote-key', p));
      if (typeof ack === 'function') ack({ delivered: true });
    });

    // Track which devices THIS dashboard socket has a live remote (screenshot-stream) session on, so
    // we can stop them if the tab closes / the socket drops — an orphaned stream keeps the device
    // capturing every second and can starve a weak panel's decoder (the black-screen we hit).
    socket.remoteSessions = new Set();

    socket.on('dashboard:remote-start', (data, ack) => {
      const { device_id } = data || {};
      if (!canActOnDevice(socket, device_id, 'write')) {
        // Answered, so the page does not take a refusal's silence for "started".
        if (typeof ack === 'function') ack(refusal(device_id));
        return;
      }
      if (capabilityRefused(device_id, 'remote.stream', ack)) return;
      if (remoteRefused(device_id, ack)) return;
      // A Remote session streams the screen. With the preview 'off' the server drops every frame
      // anyway (ingestScreenshot), so the player would upload for nothing, which costs exactly the
      // data volume this setting is there to save. The keys do not need the stream and stay.
      if (devicePreview.modeForId(db, device_id) === 'off') {
        if (typeof ack === 'function') ack({ delivered: false, reason: 'preview_off' });
        return;
      }
      const room = deviceNs.adapter.rooms.get(device_id);
      console.log(`Remote start for ${device_id}, room has ${room?.size || 0} socket(s)`);
      // Nobody in the room: say so. The page used to announce "Remote session started" without
      // hearing anything back, and a session was recorded here for a screen that never got it.
      if (!room || room.size === 0) {
        if (typeof ack === 'function') ack({ delivered: false, reason: 'offline' });
        return;
      }
      socket.remoteSessions.add(device_id);
      auditSocketAction(socket, 'device_remote_start', device_id, null);
      require('../lib/content-signing').sendSigned(device_id, 'device:remote-start', {}, (p) => deviceNs.to(device_id).emit('device:remote-start', p));
      console.log(`Remote session started for device ${device_id}`);
      if (typeof ack === 'function') ack({ delivered: true });
    });

    // Deliberately NOT capability-gated, for the same reason set_debug isn't: stopping is the
    // thing you need most when a panel's declaration has changed underneath a live stream, and
    // refusing it would strand that panel capturing forever.
    socket.on('dashboard:remote-stop', (data) => {
      const { device_id } = data;
      if (!canActOnDevice(socket, device_id, 'stop')) return;
      socket.remoteSessions.delete(device_id);
      require('../lib/content-signing').sendSigned(device_id, 'device:remote-stop', {}, (p) => deviceNs.to(device_id).emit('device:remote-stop', p));
      console.log(`Remote session stopped for device ${device_id}`);
    });

    // #talk: two-way voice intercom. Ask a player to join (subscribe the downlink + publish its mic
    // to the uplink); the operator side runs in the browser. Write-gated and remote.talk-gated like
    // remote control (it plays audio out of the device and opens its mic), and only relayed when the
    // live-video gate is on and a sidecar is up — talk rides the same go2rtc path. The audio itself
    // never touches this socket; it flows device<->go2rtc<->dashboard over WebRTC.
    socket.on('dashboard:talk-start', (data, ack) => {
      const { device_id } = data || {};
      const duplex = !!(data && data.duplex);   // true = 2-way (device also sends its mic)
      if (!canActOnDevice(socket, device_id, 'write')) { if (typeof ack === 'function') ack(refusal(device_id)); return; }
      /*
       * ⚠️ TWO-WAY IS NO LONGER GATED ON A DECLARED remote.mic.
       *
       * It used to be, and the declaration came from a probe the player ran at startup — which put a
       * browser media-permission prompt on top of the pairing code on a fresh Raspberry Pi. That probe
       * is gone, so nothing declares the capability any more and this gate would refuse 2-way on every
       * screen in the world.
       *
       * The capability is now PROVEN BY USE instead of declared in advance: the player asks for the
       * microphone when the operator clicks 2-way — the one moment a permission dialog is expected,
       * because a human just asked for it — and falls back to a one-way session if there is none,
       * reporting `listen_only_no_mic` back so the dashboard can say so. A screen with no microphone
       * gets a working one-way session rather than a refusal, which is the better failure anyway.
       *
       * remote.talk still gates it, as does the per-org WebRTC switch and go2rtc below.
       */
      if (capabilityRefused(device_id, 'remote.talk', ack)) return;
      const on = orgWebrtc.talkEnabledForDevice(device_id);
      if (!on || !go2rtc.enabled()) { if (typeof ack === 'function') ack({ delivered: false, reason: 'talk_unavailable' }); return; }
      const conn = heartbeat.getConnection(device_id);
      auditSocketAction(socket, 'device_talk_start', device_id, duplex ? 'two-way' : 'one-way');
      require('../lib/content-signing').sendSigned(device_id, 'device:talk-start', { mode: 'device', duplex, iceServers: orgWebrtc.iceServersForDevice(device_id) }, (p) => deviceNs.to(device_id).emit('device:talk-start', p));
      if (typeof ack === 'function') ack({ delivered: !!conn, reason: conn ? undefined : 'offline' });
    });

    // Stopping is never capability-gated (same reasoning as remote-stop): a stuck talk session must
    // always be closable. Tears down the device's audio and drops the go2rtc talk streams.
    socket.on('dashboard:talk-stop', (data) => {
      const { device_id } = data || {};
      if (!canActOnDevice(socket, device_id, 'stop')) return;
      require('../lib/content-signing').sendSigned(device_id, 'device:talk-stop', {}, (p) => deviceNs.to(device_id).emit('device:talk-stop', p));
      try {
        const d = db.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(device_id);
        if (d && d.workspace_id) {
          for (const dir of ['dn', 'up']) { const nm = go2rtc.talkStreamName(d.workspace_id, device_id, dir); if (nm) go2rtc.deleteStream(nm); }
        }
      } catch (_) { /* cleanup is never load-bearing */ }
    });

    // #talk broadcast (one-way PA): tell every device in a group/workspace to LISTEN to the shared
    // channel. The operator's mic is published to that channel over HTTP (routes in device-groups /
    // workspaces); this only fans the listen request out to the devices. Each device is filtered by
    // the SAME gates as a per-device talk (write access + remote.talk + its own live-video flags),
    // so a broadcast never makes a device play audio it is not individually cleared for.
    function scopeDevices(kind, id) {
      try {
        if (kind === 'group') {
          return db.prepare(`SELECT d.id, d.workspace_id, d.live_video_enabled FROM devices d
                             JOIN device_group_members dgm ON dgm.device_id = d.id WHERE dgm.group_id = ?`).all(id);
        }
        if (kind === 'workspace') {
          return db.prepare('SELECT id, workspace_id, live_video_enabled FROM devices WHERE workspace_id = ?').all(id);
        }
      } catch (_) {}
      return [];
    }

    socket.on('dashboard:group-talk-start', (data, ack) => {
      const kind = data && data.scope && data.scope.kind;
      const id = data && data.scope && data.scope.id;
      if ((kind !== 'group' && kind !== 'workspace') || !id) { if (typeof ack === 'function') ack({ delivered: false, reason: 'bad_scope' }); return; }
      if (!go2rtc.enabled()) { if (typeof ack === 'function') ack({ delivered: false, reason: 'talk_unavailable' }); return; }
      let sent = 0, skipped = 0;
      for (const d of scopeDevices(kind, id)) {
        // write access to this device, the device declares remote.talk, and live video is on for it
        // at both workspace and device level.
        if (!canActOnDevice(socket, d.id, 'write')) { skipped++; continue; }
        const devRow = db.prepare('SELECT * FROM devices WHERE id = ?').get(d.id);
        if (!playerCapabilities.supports(devRow, 'remote.talk')) { skipped++; continue; }
        if (!orgWebrtc.talkEnabledForDevice(d.id)) { skipped++; continue; }
        require('../lib/content-signing').sendSigned(d.id, 'device:talk-start', { mode: 'listen', scope: { kind, id }, iceServers: orgWebrtc.iceServersForDevice(d.id) }, (p) => deviceNs.to(d.id).emit('device:talk-start', p));
        sent++;
      }
      if (sent > 0) {
        let ws = kind === 'workspace' ? id : null;
        try { if (!ws) ws = (db.prepare('SELECT workspace_id FROM device_groups WHERE id = ?').get(id) || {}).workspace_id || null; } catch (_) { ws = null; }
        auditSocketAction(socket, 'group_talk_start', null, `${kind} ${String(id).slice(0, 64)}: ${sent} screen(s)`, ws);
      }
      if (typeof ack === 'function') ack({ delivered: sent > 0, sent, skipped });
    });

    socket.on('dashboard:group-talk-stop', (data) => {
      const kind = data && data.scope && data.scope.kind;
      const id = data && data.scope && data.scope.id;
      if ((kind !== 'group' && kind !== 'workspace') || !id) return;
      // ⚠️ Deleting the shared broadcast stream cuts EVERY listener off, so it needs write access to
      // the scope itself — as publishing to it does (requireGroupWrite / the workspace talk route).
      // It used to run for any {kind,id}, letting any dashboard user end another tenant's broadcast.
      let scopeWs = null;
      try {
        scopeWs = kind === 'workspace' ? id
          : (db.prepare('SELECT workspace_id FROM device_groups WHERE id = ?').get(id) || {}).workspace_id || null;
      } catch (_) { scopeWs = null; }
      if (!canWriteWorkspace(socket, scopeWs)) return;
      for (const d of scopeDevices(kind, id)) {
        if (canActOnDevice(socket, d.id, 'stop')) require('../lib/content-signing').sendSigned(d.id, 'device:talk-stop', {}, (p) => deviceNs.to(d.id).emit('device:talk-stop', p));
      }
      try { const nm = go2rtc.broadcastTalkStreamName(kind, id); if (nm) go2rtc.deleteStream(nm); } catch (_) {}
    });

    // #go2rtc: ask a player to PUBLISH its screen into go2rtc so this dashboard can watch it live.
    // Read-gated exactly like a screenshot (watching a screen is a read). Only relayed when live
    // video is enabled at all three levels AND a sidecar is configured; otherwise the dashboard
    // stays on snapshots and there is nothing for the player to publish to. The player needs a
    // user gesture to grant capture, so this is a request, not a guarantee (see the player's
    // device:live-publish handler and the deferred Android publisher).
    socket.on('dashboard:live-publish', (data, ack) => {
      const { device_id, action } = data || {};
      if (!canActOnDevice(socket, device_id, 'read')) return;
      if (action === 'stop') {
        require('../lib/content-signing').sendSigned(device_id, 'device:live-publish', { action: 'stop' }, (p) => deviceNs.to(device_id).emit('device:live-publish', p));
        // Clean up the placeholder stream so idle st_<hash> entries do not accumulate in go2rtc's
        // config. Best-effort and fire-and-forget: a failure just leaves an inert stream behind,
        // which the next publish reuses anyway.
        try {
          const d = db.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(device_id);
          if (d && d.workspace_id) { const nm = go2rtc.streamName(d.workspace_id, device_id); if (nm) go2rtc.deleteStream(nm); }
        } catch (_) { /* cleanup is never load-bearing */ }
        if (typeof ack === 'function') ack({ delivered: true });
        return;
      }
      const device = db.prepare('SELECT workspace_id, live_video_enabled FROM devices WHERE id = ?').get(device_id);
      // Live video is automatic watching: only a display whose preview is 'auto' streams.
      if (device && devicePreview.modeForId(db, device_id) !== 'auto') {
        if (typeof ack === 'function') ack({ delivered: false, reason: 'preview_mode' });
        return;
      }
      const ws = device && device.workspace_id
        ? db.prepare('SELECT live_video_enabled FROM workspaces WHERE id = ?').get(device.workspace_id) : null;
      const on = !!(appConfig.liveVideoEnabled && ws && ws.live_video_enabled && device && device.live_video_enabled);
      if (!on || !go2rtc.enabled()) {
        if (typeof ack === 'function') ack({ delivered: false, reason: 'live_disabled' });
        return;
      }
      const conn = heartbeat.getConnection(device_id);
      require('../lib/content-signing').sendSigned(device_id, 'device:live-publish', { action: 'start', iceServers: orgWebrtc.iceServersForDevice(device_id) }, (p) => deviceNs.to(device_id).emit('device:live-publish', p));
      if (typeof ack === 'function') ack({ delivered: !!conn, reason: conn ? undefined : 'offline' });
    });

    socket.on('dashboard:device-command', (data, rawAck) => {
      const { device_id, type, payload } = data || {};
      /*
       * ⚠️ EVERY REFUSAL IS LOGGED. set_debug and three other commands were refused here for two
       * months (#908) and nothing on the server said so: the reply went to dashboard code that
       * ignored it. One line per refusal (not offline/queued, which are waiting, not refused),
       * so a pattern like "set_debug refused 40 times this week" shows up in the journal.
       */
      const ack = (reply) => {
        if (reply && reply.delivered === false && !reply.queued && reply.reason !== 'offline') {
          console.warn(`[command] refused ${String(type).slice(0, 40)} on ${String(device_id).slice(0, 40)}: ${reply.reason}${reply.error ? ` (${String(reply.error).slice(0, 120)})` : ''} role=${socket.userRole || '?'}`);
        }
        if (typeof rawAck === 'function') rawAck(reply);
      };
      if (!canActOnDevice(socket, device_id, 'write')) {
        if (typeof ack === 'function') ack(refusal(device_id));
        return;
      }

      // Hiding the button is not enforcement. This socket is reachable directly, group sends fan
      // out to mixed-platform fleets, and an older dashboard tab left open still renders the old
      // controls. A command the panel cannot honour is refused HERE, with the capability named, so
      // it fails loudly instead of being delivered and silently ignored — which is the failure
      // this whole mechanism exists to end.
      /*
       * Scale-out C1 inventory: the REST path (routes/devices.js) refused a type outside
       * ALLOWED_COMMANDS and this path did not — two definitions of "a command an operator may
       * send". One list, both doors.
       */
      if (!ALLOWED_COMMANDS.includes(type)) {
        if (typeof ack === 'function') ack({ delivered: false, reason: 'invalid', error: 'invalid command type' });
        return;
      }
      // #312 follow-up: a malformed set_server_url must never reach a panel. Validate before deliver.
      const v = validateCommand(type, payload);
      if (!v.ok) { if (typeof ack === 'function') ack({ delivered: false, reason: 'invalid', error: v.error }); return; }
      const devRow = db.prepare('SELECT * FROM devices WHERE id = ?').get(device_id);
      /*
       * Scale-out (docs/scale-out.md): a COPIED device is the primary's to command. This is the
       * same REST -> proxy -> primary -> command-relay route a click on the primary takes, initiated
       * from this socket; the replica never emits to the screen itself, even when the screen is
       * attached here — one command path, and the primary is the one that decides.
       */
      if (devRow && devRow.workspace_id && replicaProxy.isCopiedWorkspace(db.prepare('SELECT origin_node_id FROM workspaces WHERE id = ?').get(devRow.workspace_id))) {
        const token = socket.handshake && socket.handshake.auth && socket.handshake.auth.token;
        replicaProxy.forwardJson(appConfig, { token, method: 'POST', path: `/api/devices/${encodeURIComponent(device_id)}/command`, body: { type, payload } })
          .then((r) => {
            if (typeof ack !== 'function') return;
            if (r.status >= 200 && r.status < 300) {
              const st = r.body && r.body.status;
              ack({ delivered: st === 'sent' || st === 'relayed', queued: st === 'queued', reason: st === 'sent' || st === 'relayed' ? undefined : 'offline', via: 'primary' });
            } else if (r.status === 503) ack({ delivered: false, reason: 'primary_unreachable' });
            else ack({ delivered: false, reason: (r.body && (r.body.code || r.body.error)) || `primary answered ${r.status}` });
          });
        return;
      }
      // ⚠️ One definition of "deliver a command", shared with the group route and the mesh path —
      // see lib/device-command.js for why it was extracted.
      const r = deliverCommand(deviceNs, devRow, type, payload, {
        actor: socketActor(socket),
        // #964: identify links to this server's dashboard, as this browser reached it.
        origin: type === 'identify' ? require('../lib/identify').originFromHandshake(socket.handshake) : undefined,
      });

      if (r.status === 'refused') {
        // Two refusals share this branch; `reason` tells the page which one it is (the admin-only
        // rule is not a head office lock, and must not be shown as one).
        const reason = r.code === 'ADMIN_ONLY_COMMAND' ? 'forbidden' : 'corporate';
        if (typeof ack === 'function') ack({ delivered: false, reason, code: r.code, error: r.error });
        return;
      }
      if (r.status === 'rejected') {
        if (typeof ack === 'function') ack({ delivered: false, reason: 'rejected', code: r.code, error: r.error });
        return;
      }
      if (r.status === 'unsupported') {
        console.warn(`Command ${type} refused for device ${device_id}: needs ${r.capability}`);
        if (typeof ack === 'function') ack({ delivered: false, reason: 'unsupported', capability: r.capability });
        return;
      }
      // Every outcome below is accepted (delivered, relayed, queued or waiting for the screen).
      auditSocketAction(socket, 'device_command', device_id, commandAuditDetails(type, payload, r));
      if (r.status === 'sent' || r.status === 'relayed') {
        console.log(`Command delivered to device ${device_id}: ${type}${r.via ? ` (via ${r.via})` : ''}`);
        if (typeof ack === 'function') ack({ delivered: true, via: r.via || null });
        return;
      }
      console.log(`Command for offline device ${device_id}: ${type} (queued=${r.status === 'queued'})`);
      if (typeof ack === 'function') {
        ack({ delivered: false, queued: r.status === 'queued', reason: 'offline', ...(r.firmware ? { firmware: r.firmware } : {}) });
      }
    });

    /*
     * Interactive terminal. Every rule — authorisation, the system.pty gate, session ownership in
     * both directions, the caps, idle timeout, audit — lives in lib/pty-relay.js so the device half
     * (ws/deviceSocket.js) enforces the same ones. The ack is optional, like the remote handlers.
     */
    socket.on('dashboard:pty-open', (data, ack) => { pty.open(socket, data || {}, ack); });
    socket.on('dashboard:pty-input', (data) => { pty.input(socket, data || {}); });
    socket.on('dashboard:pty-resize', (data) => { pty.resize(socket, data || {}); });
    socket.on('dashboard:pty-close', (data) => { pty.close(socket, data || {}); });

    socket.on('disconnect', () => {
      // A closed tab must not leave a shell running on the screen that nobody can see or close.
      pty.dashboardGone(socket);
      console.log(`Dashboard client disconnected: ${socket.id}`);
      // Stop any remote screenshot streams this socket left running (tab closed / navigated away),
      // so the device isn't left capturing forever.
      for (const device_id of socket.remoteSessions) {
        require('../lib/content-signing').sendSigned(device_id, 'device:remote-stop', {}, (p) => deviceNs.to(device_id).emit('device:remote-stop', p));
        console.log(`Auto-stopped orphaned remote session for ${device_id} (dashboard socket ${socket.id} gone)`);
      }
      socket.remoteSessions.clear();
    });
  });

  return dashboardNs;
};

/*
 * ⚠️ Close every open dashboard socket of a user whose access just shrank (deleted, removed from a
 * workspace, demoted, support grant revoked). The write-tier re-check above already refuses their
 * next action, but the socket also holds workspace ROOMS joined at connect, and would keep
 * receiving that workspace's live device events. A dashboard reconnects on its own; the new
 * handshake resolves the user and rooms afresh (or fails, for a deleted user / revoked grant).
 * Best-effort: never throws, and a no-op before the namespace exists.
 */
module.exports.disconnectUserSockets = function disconnectUserSockets(userId) {
  if (!_dashboardNs || !userId) return;
  try { _dashboardNs.in(userRoom(userId)).disconnectSockets(true); } catch (_) { /* best-effort */ }
};

/*
 * ⚠️ A REVOKED LOGIN MUST NOT KEEP A LIVE DASHBOARD. bumpTokenVersion() (password change or reset,
 * "sign out everywhere else", a 2FA or passkey change, deactivation) ends every older session on
 * the next HTTP request, but an open dashboard socket made no further request: writes were refused
 * (revalidateSocket), yet live device events, screenshots and status kept arriving for as long as
 * the tab stayed open. So close each of this user's sockets whose handshake token no longer
 * resolves. The tab that made the change has an old token on its socket too; its client reconnects
 * with the fresh token it was just given (frontend/js/socket.js). Local sockets only, best-effort,
 * never throws. Returns how many were closed.
 */
module.exports.endRevokedUserSockets = function endRevokedUserSockets(userId) {
  if (!_dashboardNs || !userId) return 0;
  let ended = 0;
  try {
    const ids = _dashboardNs.adapter.rooms.get(userRoom(userId));
    for (const id of ids ? [...ids] : []) {
      const socket = _dashboardNs.sockets.get(id);
      if (!socket) continue;
      const token = socket.handshake && socket.handshake.auth && socket.handshake.auth.token;
      let ok = false;
      try {
        // The handshake's own check, so a socket stays open exactly when it could connect now.
        const s = token ? resolveSessionUser(token) : null;
        ok = !!(s && s.user && s.user.id === socket.userId);
      } catch (_) { ok = false; }
      if (!ok) { try { socket.disconnect(true); ended++; } catch (_) { /* already gone */ } }
    }
  } catch (_) { /* best-effort */ }
  return ended;
};

/*
 * A user REMOVED from one workspace keeps their other memberships, so closing their dashboard
 * would be heavier than needed (the client does not auto-reconnect after a server-side close).
 * Instead take their open sockets out of that workspace's room — unless they still reach it some
 * other way (org admin, platform staff). Writes there are already refused live by canActOnDevice.
 */
module.exports.dropUserFromWorkspace = function dropUserFromWorkspace(userId, workspaceId) {
  if (!_dashboardNs || !userId || !workspaceId) return;
  try {
    const u = db.prepare('SELECT role FROM users WHERE id = ?').get(userId);
    if (u && accessibleWorkspaceIds(userId, u.role).includes(workspaceId)) return;
    _dashboardNs.in(userRoom(userId)).socketsLeave(require('../lib/socket-rooms').workspaceRoom(workspaceId));
  } catch (_) { /* best-effort */ }
};
/*
 * What this person may do in an organization changed (ownership handed over, they left). The server
 * reads organization roles fresh on every request, so nothing is stale there and no new sign-in is
 * needed; the open dashboard holds a copy of their role, though, and re-reads it on this.
 */
/*
 * #1192: a member group's scope changed in this workspace. Take every member now limited there out of
 * its socket room (their writes and reads are refused live anyway), and tell their dashboards to re-read /me.
 */
module.exports.applyScopes = function applyScopes(workspaceId) {
  if (!_dashboardNs || !workspaceId) return;
  try {
    const rscope = require('../lib/resource-scope');
    const room = require('../lib/socket-rooms').workspaceRoom(workspaceId);
    for (const m of db.prepare('SELECT wm.user_id, u.role FROM workspace_members wm JOIN users u ON u.id = wm.user_id WHERE wm.workspace_id = ?').all(workspaceId)) {
      if (rscope.scopeForUser(db, m.user_id, m.role, workspaceId)) _dashboardNs.in(userRoom(m.user_id)).socketsLeave(room);
      _dashboardNs.to(userRoom(m.user_id)).emit('dashboard:access-changed', {});
    }
  } catch (_) { /* best-effort: every socket action re-checks the scope live */ }
};
/*
 * #1192: one person's roles changed (a workspace role, an organization role, a membership added or
 * removed, SCIM or the platform admin pages). They may now be limited in a workspace whose room their
 * open dashboards joined while they were an admin: take those sockets out of it (a device room is the
 * workspace room, lib/socket-rooms.js) and tell the dashboards to re-read /me. Called through
 * lib/resource-scope.js membershipChanged() by every writer of workspace_members and
 * organization_members roles.
 */
module.exports.applyUserScopes = function applyUserScopes(userId) {
  if (!_dashboardNs || !userId) return;
  try {
    const rscope = require('../lib/resource-scope');
    const rooms = require('../lib/socket-rooms');
    const u = db.prepare('SELECT role FROM users WHERE id = ?').get(userId);
    if (!u) return;
    let limited = false;
    for (const m of db.prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?').all(userId)) {
      if (!rscope.scopeForUser(db, userId, u.role, m.workspace_id)) continue;
      _dashboardNs.in(userRoom(userId)).socketsLeave(rooms.workspaceRoom(m.workspace_id));
      limited = true;
    }
    if (limited) _dashboardNs.to(userRoom(userId)).emit('dashboard:access-changed', {});
  } catch (_) { /* best-effort: every socket action re-checks the scope live */ }
};
module.exports.tellAccessChanged = function tellAccessChanged(userId) {
  if (!_dashboardNs || !userId) return;
  try { _dashboardNs.to(userRoom(userId)).emit('dashboard:access-changed', {}); } catch (_) { /* best-effort */ }
};
module.exports.revalidateSocket = revalidateSocket;
module.exports.canRunShell = canRunShell;

/*
 * ⚠️ SHELL OUTPUT AND THE LIVE DEBUG LOG GO ONLY TO THOSE WHO COULD HAVE RUN THE SHELL.
 *
 * dashboard:shell-result and dashboard:device-log went to the whole workspace room, viewers
 * included (they join it, and dashboard:watch-device lets them join another device's). The page
 * filters by device id, but a member's own client can simply listen — so every viewer read every
 * admin's `cat` of a config file, and every credential-bearing URL a WebView logged while debug
 * logging was on. Now each socket in the room is judged by canRunShell, the rule the PTY uses.
 *
 * A device with NO workspace keeps the unclaimed room: only platform roles join it, and
 * canActOnDevice cannot answer for a device with no workspace (see lib/socket-rooms UNCLAIMED_ROOM).
 *
 * Cost: one session check and a few indexed lookups per socket per line while a debug log streams.
 * Workspace rooms are small; a broadcast is still one emit for the common, unclaimed-free case.
 */
module.exports.emitToShellUsers = function emitToShellUsers(dashboardNs, deviceId, event, payload) {
  if (!dashboardNs) return;
  const { UNCLAIMED_ROOM } = require('../lib/socket-rooms');
  const room = deviceRoom(deviceId);
  if (!room) return;
  if (room === UNCLAIMED_ROOM) { dashboardNs.to(room).emit(event, payload); return; }
  const ids = dashboardNs.adapter && dashboardNs.adapter.rooms && dashboardNs.adapter.rooms.get(room);
  for (const id of ids ? [...ids] : []) {
    const socket = dashboardNs.sockets.get(id);
    if (!socket || !socket.connected) continue;
    let ok = false;
    try { ok = canRunShell(socket, deviceId); } catch (_) { ok = false; }   // fail closed
    if (ok && socket.connected) socket.emit(event, payload);
  }
};
