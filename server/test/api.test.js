'use strict';

// Public-API integration suite. Boots the REAL server.js as a subprocess against an
// isolated DB and exercises the token front door end to end. Three tiers:
//   1. Partition firewall   - every JWT-only router 401s a token; derived from the SAME
//                             config/api-surface.js that server.js mounts from, so the
//                             test and the mount list cannot drift.
//   2. Threat model         - the 6 categories we verified by hand (gates, binding,
//                             scope ladder, render bypass, lifecycle, JWT no-regression).
//   3. Device WS round-trip - real socket.io-client: valid token registers, wrong rejected.
// Node built-ins + socket.io-client (devDep) only.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const ioClient = require('socket.io-client');
const { PUBLIC_ROUTERS, JWT_ONLY_ROUTERS } = require('../config/api-surface');

const { freePort } = require('./helpers/free-port');
let PORT, BASE;
const DATA_DIR = path.join(os.tmpdir(), 'st-api-test-' + crypto.randomBytes(4).toString('hex'));
const LOG = path.join(os.tmpdir(), 'st-api-test-' + crypto.randomBytes(4).toString('hex') + '.log');

let proc;
const S = {}; // shared fixtures populated in before()

async function jfetch(p, opts = {}) {
  const res = await fetch(BASE + p, opts);
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body };
}
const auth = (tok, extra = {}) => ({ headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', ...extra } });
const post = (tok, obj, extra) => ({ method: 'POST', ...auth(tok, extra), body: JSON.stringify(obj) });

before(async () => {
    PORT = await freePort();
    BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  // wait for the server to answer /api/status
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* not yet */ }
    await new Promise(r => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));

  // user1 (first user -> platform_admin, workspace A); user2 (workspace B)
  let r = await jfetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'u1@test.local', password: 'test12345', name: 'U1' }) });
  S.jwt = r.body.token; S.user1 = r.body.user.id;
  r = await jfetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'u2@test.local', password: 'test12345', name: 'U2' }) });
  S.jwt2 = r.body.token;

  // scoped tokens (read/write/full) for user1, all bound to workspace A
  S.tok = {};
  for (const scope of ['read', 'write', 'full']) {
    const c = await jfetch('/api/tokens', post(S.jwt, { name: scope, scope }));
    S.tok[scope] = c.body.token; S.wsA = c.body.workspace_id;
  }
  // workspace B id (from a user2 token)
  S.wsB = (await jfetch('/api/tokens', post(S.jwt2, { name: 'b', scope: 'read' }))).body.workspace_id;

  // marker playlists (one per workspace) + a group + a widget
  S.playlistA = (await jfetch('/api/playlists', post(S.jwt, { name: 'PA-marker' }))).body.id;
  await jfetch('/api/playlists', post(S.jwt2, { name: 'PB-marker' }));
  S.groupId = (await jfetch('/api/groups', post(S.jwt, { name: 'G' }))).body.id;
  S.widgetId = (await jfetch('/api/widgets', post(S.jwt, { name: 'W', widget_type: 'clock', config: {} }))).body.id;

  // layouts + zones in workspace A (user1) and workspace B (user2) - for the gap-fix
  // assertions and the cross-tenant rejection (the is_template OR workspace_id guard).
  const zone = (n) => ({ name: n, x_percent: 0, y_percent: 0, width_percent: 100, height_percent: 100 });
  const layA = await jfetch('/api/layouts', post(S.jwt, { name: 'LA', zones: [zone('ZA')] }));
  S.layoutA = layA.body.id; S.zoneA = layA.body.zones[0].id;
  const layB = await jfetch('/api/layouts', post(S.jwt2, { name: 'LB', zones: [zone('ZB')] }));
  S.layoutB = layB.body.id; S.zoneB = layB.body.zones[0].id;

  // a paired device with a known token (for the WS round-trip) - inserted into the
  // server's live DB (WAL: a second connection's commit is visible to the server).
  const db = new (require('better-sqlite3'))(path.join(DATA_DIR, 'db', 'remote_display.db'), { timeout: 5000 });
  S.deviceId = crypto.randomUUID();
  S.deviceToken = 'devtok_' + crypto.randomBytes(16).toString('hex');
  db.prepare("INSERT INTO devices (id,name,user_id,workspace_id,device_token,status,created_at) VALUES (?,?,?,?,?,'offline',strftime('%s','now'))")
    .run(S.deviceId, 'WS-dev', S.user1, S.wsA, S.deviceToken);
  // #109 PiP fixtures: a device in workspace B (cross-tenant isolation) and the wsA
  // device as a member of the wsA group (group-targeting expansion).
  S.deviceIdB = crypto.randomUUID();
  db.prepare("INSERT INTO devices (id,name,user_id,workspace_id,device_token,status,created_at) VALUES (?,?,?,?,?,'offline',strftime('%s','now'))")
    .run(S.deviceIdB, 'WS-dev-B', S.user1, S.wsB, 'devtok_' + crypto.randomBytes(16).toString('hex'));
  db.prepare('INSERT INTO device_group_members (group_id, device_id) VALUES (?, ?)').run(S.groupId, S.deviceId);
  db.close();
});

after(() => {
  if (proc) proc.kill('SIGKILL');
  for (const f of [DATA_DIR, LOG]) { try { fs.rmSync(f, { recursive: true, force: true }); } catch { /* */ } }
});

// ───────────────────────── TIER 1: PARTITION FIREWALL ─────────────────────────
// Derived from config/api-surface.js (the same list server.js mounts from). The day
// someone gives a JWT-only router the token door (or moves a privileged router into the
// public set), one of these fails.

for (const r of JWT_ONLY_ROUTERS) {
  test(`firewall: JWT-only ${r.path} rejects a Bearer st_ token (401)`, async () => {
    const res = await jfetch(r.path, auth(S.tok.read));
    assert.equal(res.status, 401, `${r.path} must 401 a token - a token reached a privileged router`);
  });
}
for (const r of PUBLIC_ROUTERS) {
  test(`partition: public ${r.path} accepts a token (not 401)`, async () => {
    const res = await jfetch(r.path, auth(S.tok.read));
    assert.notEqual(res.status, 401, `${r.path} is public but rejected a valid token`);
  });
}
test('partition: known-privileged routers are JWT-only and never public', () => {
  const MUST_BE_PRIVATE = ['/api/admin', '/api/workspaces', '/api/ai', '/api/provision', '/api/white-label', '/api/tokens', '/api/plugin-submissions'];
  const jwtOnly = new Set(JWT_ONLY_ROUTERS.map(r => r.path));
  const publicSet = new Set(PUBLIC_ROUTERS.map(r => r.path));
  for (const p of MUST_BE_PRIVATE) {
    assert.ok(jwtOnly.has(p), `${p} must be in JWT_ONLY_ROUTERS`);
    assert.ok(!publicSet.has(p), `${p} must NOT be on the token door (PUBLIC_ROUTERS)`);
  }
});
test('partition: public and JWT-only sets are disjoint', () => {
  const publicSet = new Set(PUBLIC_ROUTERS.map(r => r.path));
  for (const r of JWT_ONLY_ROUTERS) assert.ok(!publicSet.has(r.path), `${r.path} is in BOTH sets`);
});
test('partition: the public token surface is exactly the reviewed set (snapshot firewall)', () => {
  // Putting a router on the token door must be a DELIBERATE, reviewed change: update this
  // list and justify it in review. A NEW privileged route silently mounted on the token
  // front door (the failure mode we care about) fails HERE.
  const EXPECTED_PUBLIC = [
    '/api/devices', '/api/content', '/api/folders', '/api/assignments', '/api/layouts',
    '/api/widgets', '/api/schedules', '/api/walls', '/api/reports', '/api/groups',
    '/api/playlists', '/api/activity', '/api/kiosk', '/api/pip', '/api/mixer',
    // Trigger DEFINITIONS, added deliberately: an AV integrator provisioning a site configures these
    // from their own tooling, so the token door is the point. Writes carry the same requireScope
    // ('full') + role pairing as /api/pip, and reads are workspace-scoped like every sibling.
    // ⚠️ The FIRE path is NOT here — it is device-local, because a trigger that needs this server is
    // a trigger that fails with the WAN down. See docs/triggers-design.md.
    '/api/triggers',
    // CAP emergency feeds, added deliberately: an integrator wires a site's alert feed from its own
    // tooling. Every mutation is requireScope('full') + workspace admin (a feed can take over every
    // screen in scope); reads are workspace-scoped like the siblings.
    '/api/cap-feeds',
    // Tracked QR links, added deliberately: workspace content (a name and a target URL) an integrator
    // may create from their own tooling; reads are workspace-scoped, writes need the write scope.
    // The public redirect /q/:code is not on this door at all.
    '/api/qr-links',
    /*
     * Zapier, added deliberately: Zapier (and Make, n8n…) IS an API token. Reads (the auth test,
     * polling, dropdowns) need read; subscribing and the data action need write (the door's own
     * rule for a POST); the emergency, playlist and trigger actions need full AND a workspace admin,
     * because they take over screens. Subscription target URLs are https, public addresses only
     * (lib/ssrf-guard) and shown back by host only. Inbound hook URLs are NOT minted here — that is
     * /api/automation, JWT only — and the inbound door /api/hooks/in is not on this door at all.
     */
    '/api/zapier',
    /*
     * Uploaded transitions, added deliberately. Same reasoning as fonts, already on this door: it is
     * workspace content an integrator may reasonably manage from their own tooling, and every route
     * here is workspace-scoped like its siblings.
     *
     * ⚠️ Worth knowing at review time: the payload is GLSL that will execute on the GPU of every
     * screen in that workspace. That reach is real but not new — a `write` token can already change
     * what those screens play. It is bounded by the engine's existing failure mode (an unknown or
     * broken shader hard-cuts, it never blanks a screen) and by validation refusing anything without
     * the renderer's entry point, anything with a preprocessor directive, anything over 64 KB, and
     * anything declaring more than eight parameters. Uploads are prefixed `custom-` and consulted
     * only AFTER the shipped manifest, so no upload can shadow a built-in.
     */
    '/api/transitions/custom',
    /*
     * Slide decks, added deliberately. The deck is an AUTHORING document — it publishes to a
     * playlist of slide widgets and then takes no part in playback — and both of those objects are
     * already on this door, so keeping the thing that writes them off it would be a limitation with
     * no principle behind it: an integrator generating decks from their own data is the obvious use.
     *
     * ⚠️ What is worth knowing at review time is that PUBLISH creates widgets and playlist items,
     * so a `write` token here can add objects to the library. That is the same reach a write token
     * already has against /api/widgets and /api/playlists directly, and every route is
     * workspace-scoped through accessContext exactly as its siblings are — a deck cannot publish
     * into, or read from, a workspace the caller is not a member of.
     */
    '/api/slide-decks',
    /*
     * Uploaded slide fonts, added deliberately. Reads and deletes are workspace-scoped through
     * accessContext like every sibling.
     *
     * ⚠️ What review should weigh: an upload here is REDISTRIBUTED by this server — every screen
     * showing a slide in that face fetches the file, from a URL that cannot be authenticated
     * (the slide's iframe is an opaque origin and carries no credentials, the same constraint
     * /uploads/content already lives with). The id is a uuid, so unguessable rather than secret.
     * A `write` token can therefore put a file on this origin that the public can fetch — which is
     * exactly what it can already do with /api/content, at larger sizes.
     */
    '/api/fonts',
    /*
     * Data sources (iCal/API feeds) for slide-template interpolation, added deliberately. The
     * authoring value a workspace stores here is a feed URL plus the subscription config, and the
     * objects it affects (slide decks, widgets, playlists) are already on this door, so an
     * integrator provisioning feeds from their own tooling is the intended caller — the same
     * reasoning that put slide-decks and triggers here.
     *
     * ⚠️ Two things review should weigh, both already mitigated:
     *  1. `/test` (and background sync) fetch an OPERATOR-SUPPLIED URL. Callers can therefore cause
     *     the server to make an outbound request, so the fetch path is SSRF-guarded (scheme
     *     allowlist, DNS + private-IP vetting, socket pinning, per-hop redirect re-vetting), the
     *     `/test` trigger is rate-limited to 10/min, and in-flight fetches are bounded by a
     *     process-wide concurrency cap; errors are deliberately not echoed back (they would aid
     *     SSRF reconnaissance). Note the actual FIRE of these feeds to screens happens on the
     *     device/client, not here.
     *  2. Credentials in feed URLs are stored in the workspace's data-source config and are only
     *     readable by that workspace's members (and the server's own render path), matching the
     *     promise siblings on this door already make.
     */
    '/api/data-sources',
    /*
     * Display power schedules — the weekly BACKLIGHT clock — added deliberately. Same reasoning as
     * triggers: an AV integrator provisioning a site configures "the screens are dark 22:00-06:00"
     * from their own tooling, and that belongs in a handover script rather than twenty dashboard
     * visits. Writes carry the same requireScope('full') + role pairing as /api/pip and /api/triggers,
     * and reads are workspace-scoped like every sibling.
     *
     * ⚠️ What review should weigh, since this one is unusually easy to misread: a `full` token here
     * can make an estate go DARK on a timer, which looks exactly like mass hardware failure to
     * whoever is standing in front of it. Three things bound that, and they are the reason this is
     * on the door rather than off it:
     *
     *  1. It is the PANEL, not the device. The player keeps running throughout — content syncs,
     *     OTA proceeds, heartbeats continue — and `screen_on` wakes it instantly. Nothing here can
     *     power a device off; there is no such command, deliberately, because a device that is off
     *     cannot be told to come back on.
     *  2. A screen reports `display_power: scheduled_off` on every heartbeat, so a deliberately
     *     dark screen is DISTINGUISHABLE from a dead one in the dashboard. That is what stops this
     *     becoming an undiagnosable outage.
     *  3. The reach is not new: a `write` token can already assign an empty playlist and leave the
     *     same screens showing nothing, with no telemetry saying it was on purpose.
     *
     * ⚠️ The DECISION is not here. The panel evaluates its own windows offline against
     * shared/power-window-vectors.json — same principle as the trigger fire path — so nothing on
     * this door is consulted at the moment a screen actually sleeps.
     */
    '/api/display-power-schedules',
    /*
     * Saved device endpoints — REST calls a PANEL makes on its own network — added deliberately.
     * Same reasoning as triggers and power schedules: an integrator provisioning a site configures
     * "poll the PLC every minute" from their own tooling, and that belongs in a handover script.
     * Writes carry the same requireScope('full') + role pairing as its siblings.
     *
     * ⚠️ What review should weigh, because this one is genuinely new reach: a `full` token here can
     * make a screen issue HTTP requests INSIDE the customer's private network, on a timer, for ever.
     * Four things bound it:
     *
     *  1. The scheme allowlist (shared/http-target-vectors.json) applies at save time and again on
     *     the panel. file:// and content:// are refused, so this cannot become "read a file off the
     *     device" — which is the only escalation of KIND available here.
     *  2. The caller already holds `full`, which on a device-owner panel can run `shell`. Reaching
     *     a LAN host is not an escalation for them; it is what they asked for.
     *  3. Responses are capped at 64 KiB and relayed only to THIS device's workspace dashboards.
     *  4. Header values are encrypted at rest and never returned by any read surface, so a
     *     workspace member who can list endpoints still cannot read the credentials in them.
     *
     * ⚠️ And the reach stops at the tenant: http_request is NOT a mesh command, so no other server
     * can aim a panel this way. See the note in lib/device-command.js.
     */
    '/api/device-endpoints',
    '/api/approvals',
    '/api/revisions',
    /*
     * #1194 zero-touch enrollment keys, added deliberately: the issue asks for a rollout script or MDM
     * to mint the key that its images carry. Every method is requireScope('full') AND a workspace
     * admin behind the token (routes/enrollment-keys.js), the same power as POST /provision/pair,
     * which a full token already has. The key is shown once; reads carry only its prefix.
     */
    '/api/enrollment-keys',
  ].sort();
  assert.deepEqual(PUBLIC_ROUTERS.map(r => r.path).sort(), EXPECTED_PUBLIC);
});

// ───────────────────────── TIER 2: THREAT MODEL ─────────────────────────

// (a) in-handler privileged gates: the role-strip makes platform/elevated checks deny a
// token. /devices/unassigned is the canonical ELEVATED gate; the template-write gates on
// content/folders/layouts/widgets/kiosk share the identical !PLATFORM_ROLES(role='user').
test('gate: GET /api/devices/unassigned denies a token (403, ELEVATED gate via role-strip)', async () => {
  const res = await jfetch('/api/devices/unassigned', auth(S.tok.full)); // full scope passes the scope gate; the in-handler gate fires
  assert.equal(res.status, 403);
});
test('gate: a token cannot create a platform template (role-strip)', async () => {
  // PLATFORM_ROLES gate on layout templates - either 403 or the flag is silently dropped.
  const res = await jfetch('/api/layouts', post(S.tok.full, { name: 'T', is_template: true, zones: [] }));
  const isTemplate = res.body && (res.body.is_template === 1 || res.body.is_template === true);
  assert.ok(res.status === 403 || !isTemplate, 'token created a platform template');
});

// (b) workspace-binding strip - token IGNORES X-Workspace-Id, JWT HONORS it (both directions)
test('binding: a token IGNORES X-Workspace-Id (stays in its bound workspace)', async () => {
  const res = await jfetch('/api/playlists', auth(S.tok.read, { 'X-Workspace-Id': S.wsB }));
  const names = (Array.isArray(res.body) ? res.body : res.body.playlists || []).map(p => p.name);
  assert.ok(names.includes('PA-marker'), 'token should still see workspace A');
  assert.ok(!names.includes('PB-marker'), 'token leaked into workspace B via the header');
});
test('binding: a JWT HONORS X-Workspace-Id (multi-workspace switching intact)', async () => {
  const withHdr = await jfetch('/api/playlists', auth(S.jwt, { 'X-Workspace-Id': S.wsB }));
  const wNames = (Array.isArray(withHdr.body) ? withHdr.body : withHdr.body.playlists || []).map(p => p.name);
  assert.ok(wNames.includes('PB-marker'), 'JWT + header must see workspace B');
  const noHdr = await jfetch('/api/playlists', auth(S.jwt));
  const nNames = (Array.isArray(noHdr.body) ? noHdr.body : noHdr.body.playlists || []).map(p => p.name);
  assert.ok(nNames.includes('PA-marker') && !nNames.includes('PB-marker'), 'JWT default workspace must be A');
});

// (c) scope ladder: read<write<full
test('scope: read token can GET but not POST (403)', async () => {
  assert.equal((await jfetch('/api/playlists', auth(S.tok.read))).status, 200);
  assert.equal((await jfetch('/api/playlists', post(S.tok.read, { name: 'x' }))).status, 403);
});
test('scope: write token can POST but not command (403, command needs full)', async () => {
  assert.equal((await jfetch('/api/playlists', post(S.tok.write, { name: 'w-made' }))).status, 201);
  assert.equal((await jfetch(`/api/groups/${S.groupId}/command`, post(S.tok.write, { type: 'reboot' }))).status, 403);
});
test('scope: full token can command (not 403)', async () => {
  const res = await jfetch(`/api/groups/${S.groupId}/command`, post(S.tok.full, { type: 'reboot' }));
  assert.notEqual(res.status, 403, 'full scope should pass the operational gate');
});

// (d) dual-path render bypass: render public, CRUD locked, no secret leak
test('bypass: GET /api/widgets/:id/render is public (200, no auth) and leaks no secret', async () => {
  const res = await fetch(`${BASE}/api/widgets/${S.widgetId}/render`);
  assert.equal(res.status, 200);
  const html = await res.text();
  for (const leak of ['device_token', 'workspace_id', 'password', S.tok.read]) {
    assert.ok(!html.includes(leak), `render leaked ${leak}`);
  }
});
test('bypass: widget CRUD still requires auth (no-auth list/PUT -> 401)', async () => {
  assert.equal((await fetch(`${BASE}/api/widgets`)).status, 401);
  assert.equal((await fetch(`${BASE}/api/widgets/${S.widgetId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
});

// (e) token lifecycle
test('lifecycle: create returns the secret once; list never returns it; revoke -> 401', async () => {
  const created = await jfetch('/api/tokens', post(S.jwt, { name: 'lifecycle', scope: 'read' }));
  const secret = created.body.token;
  assert.ok(secret && secret.startsWith('st_'), 'create must return the full secret once');
  // works
  assert.equal((await jfetch('/api/playlists', auth(secret))).status, 200);
  // list never contains the secret
  const list = await jfetch('/api/tokens', auth(S.jwt));
  assert.ok(!JSON.stringify(list.body).includes(secret), 'list leaked the secret');
  // revoke -> next call 401
  await jfetch(`/api/tokens/${created.body.id}`, { method: 'DELETE', ...auth(S.jwt) });
  assert.equal((await jfetch('/api/playlists', auth(secret))).status, 401, 'revoked token must 401');
});

// (f) bearerAuth byte-equivalence: a JWT caller is unaffected by the new middleware -
// it does every method on the public routers (tokenScopeGate is a no-op for JWT) and
// still reaches the JWT-only routers.
test('no-regression: JWT does full CRUD on a public router (scope gate is a no-op for JWT)', async () => {
  const c = await jfetch('/api/playlists', post(S.jwt, { name: 'jwt-crud' }));
  assert.equal(c.status, 201);
  assert.equal((await jfetch(`/api/playlists/${c.body.id}`, { method: 'PUT', ...auth(S.jwt), body: JSON.stringify({ name: 'jwt-crud2' }) })).status, 200);
  assert.equal((await jfetch(`/api/playlists/${c.body.id}`, { method: 'DELETE', ...auth(S.jwt) })).status, 200);
});
test('no-regression: JWT reaches a JWT-only router (requireAuth path unchanged)', async () => {
  const res = await jfetch('/api/tokens', auth(S.jwt)); // token mgmt is JWT-only
  assert.equal(res.status, 200, 'JWT must still reach JWT-only routers');
});

// ───────────────────────── TIER 3: DEVICE WS ROUND-TRIP ─────────────────────────

function deviceRegister(payload, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const sock = ioClient(`${BASE}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
    const got = { connected: false, registered: false, playlist: false, authError: false };
    const finish = () => { try { sock.close(); } catch { /* */ } resolve(got); };
    sock.on('connect', () => { got.connected = true; sock.emit('device:register', payload); });
    sock.on('device:registered', (d) => { got.registered = d.device_id === payload.device_id; sock.emit('device:heartbeat', { device_id: payload.device_id }); });
    sock.on('device:playlist-update', () => { got.playlist = true; });
    sock.on('device:auth-error', () => { got.authError = true; finish(); });
    setTimeout(finish, timeoutMs);
  });
}
test('device WS: valid device_token registers and receives its playlist', async () => {
  const got = await deviceRegister({ device_id: S.deviceId, device_token: S.deviceToken, device_info: { app_version: 'test' } });
  assert.ok(got.connected, 'device socket should connect');
  assert.ok(got.registered, 'valid device_token should authenticate');
  assert.ok(got.playlist, 'registered device should receive device:playlist-update');
});
test('device WS: wrong device_token is rejected (auth-error, never registered)', async () => {
  const got = await deviceRegister({ device_id: S.deviceId, device_token: 'WRONG-TOKEN', device_info: {} });
  assert.ok(got.authError, 'wrong token should emit device:auth-error');
  assert.ok(!got.registered, 'wrong token must not register');
});

// #139 Phase 2 (Option B): event-driven OTA status. Registers (which, with no ota fields in
// device_info, persists ota_status='none' via the backstop), then emits a valid ota-status and
// a foreign-id one in order on the authenticated socket.
function deviceOtaSeq(payload, otaEvents, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const sock = ioClient(`${BASE}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
    const finish = () => { try { sock.close(); } catch { /* */ } resolve(); };
    sock.on('connect', () => sock.emit('device:register', payload));
    sock.on('device:registered', () => { for (const e of otaEvents) sock.emit('device:ota-status', e); setTimeout(finish, 500); });
    sock.on('device:auth-error', finish);
    setTimeout(finish, timeoutMs);
  });
}
test('device WS: device:ota-status persists the fields; a foreign device_id is a safe no-op (#139)', async () => {
  await deviceOtaSeq(
    { device_id: S.deviceId, device_token: S.deviceToken, device_info: { app_version: 'test' } },
    [
      { device_id: S.deviceId, ota_status: 'manual_update_required', ota_target_version: '1.9.1-beta6', ota_attempts: 3 },
      { device_id: 'nope-not-a-device', ota_status: 'none', ota_target_version: null, ota_attempts: 0 }, // foreign id -> no-op, no throw
    ]);
  const dev = await jfetch(`/api/devices/${S.deviceId}`, auth(S.jwt));
  assert.equal(dev.body.ota_status, 'manual_update_required', 'valid ota-status persisted');
  assert.equal(dev.body.ota_target_version, '1.9.1-beta6');
  assert.equal(dev.body.ota_attempts, 3, 'and the foreign-id event did not overwrite it');
});

// #1167: an APK update that cannot install (signed by another key) reaches the device read, from
// the structured ota-status field and from the Force update log line every 3.x player sends.
test('device WS: an APK signature mismatch is stored and shown on the device and the list (#1167)', async () => {
  await deviceOtaSeq(
    { device_id: S.deviceId, device_token: S.deviceToken, device_info: { app_version: '3.3.1' } },
    [{ device_id: S.deviceId, ota_status: 'pending', ota_target_version: '3.3.2', ota_attempts: 0, ota_failure: 'signature_mismatch', ota_failure_version: '3.3.2' }]);
  let dev = await jfetch(`/api/devices/${S.deviceId}`, auth(S.jwt));
  assert.equal(dev.body.ota_failure_current.code, 'signature_mismatch');
  assert.equal(dev.body.ota_failure_current.version, '3.3.2');
  const list = await jfetch('/api/devices', auth(S.jwt));
  assert.equal(list.body.find((d) => d.id === S.deviceId).ota_failure_current.code, 'signature_mismatch');
  // An older player sends ota-status without ota_failure: that keeps the stored failure.
  await deviceOtaSeq(
    { device_id: S.deviceId, device_token: S.deviceToken, device_info: { app_version: '3.3.1' } },
    [{ device_id: S.deviceId, ota_status: 'none', ota_target_version: null, ota_attempts: 0 },
      { device_id: S.deviceId, ota_status: 'none', ota_failure: 'made_up' }]);
  dev = await jfetch(`/api/devices/${S.deviceId}`, auth(S.jwt));
  assert.equal(dev.body.ota_failure_current.code, 'signature_mismatch', 'an absent or unknown reason changes nothing');
  // Once the screen runs that version, the failure is history.
  await deviceOtaSeq({ device_id: S.deviceId, device_token: S.deviceToken, device_info: { app_version: '3.3.2' } }, []);
  dev = await jfetch(`/api/devices/${S.deviceId}`, auth(S.jwt));
  assert.equal(dev.body.ota_failure_current, null);
  // An explicit null clears it; then the Force update log line from a 3.x player sets it again.
  await deviceOtaSeq({ device_id: S.deviceId, device_token: S.deviceToken, device_info: { app_version: '3.3.1' } },
    [{ device_id: S.deviceId, ota_status: 'none', ota_failure: null }]);
  dev = await jfetch(`/api/devices/${S.deviceId}`, auth(S.jwt));
  assert.equal(dev.body.ota_failure_current, null);
  await deviceEmitSeq({ device_id: S.deviceId, device_token: S.deviceToken, device_info: { app_version: '3.3.1' } }, 'device:log',
    [{ tag: 'ota', level: 'error', message: 'Force update: 3.3.2 not installed \u2014 APK is signed by a different key than the installed app (downloaded 30061367 bytes)' }]);
  dev = await jfetch(`/api/devices/${S.deviceId}`, auth(S.jwt));
  assert.deepEqual([dev.body.ota_failure_current.code, dev.body.ota_failure_current.version], ['signature_mismatch', '3.3.2']);
  assert.equal(dev.body.platform_family !== undefined, true);
});

// Device health (lib/device-health.js): device:os-health is stored sanitised and comes back on the
// device read with the warnings it adds up to; a foreign device_id is a no-op. The OS update policy
// is validated on PUT.
function deviceEmitSeq(payload, event, events, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const sock = ioClient(`${BASE}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
    const finish = () => { try { sock.close(); } catch { /* */ } resolve(); };
    sock.on('connect', () => sock.emit('device:register', payload));
    sock.on('device:registered', () => { for (const e of events) sock.emit(event, e); setTimeout(finish, 500); });
    sock.on('device:auth-error', finish);
    setTimeout(finish, timeoutMs);
  });
}
test('device WS: device:os-health is stored sanitised and read back with its warnings', async () => {
  await deviceEmitSeq(
    { device_id: S.deviceId, device_token: S.deviceToken, device_info: { app_version: 'test' } },
    'device:os-health',
    [
      { device_id: S.deviceId, health: { os: 'Debian GNU/Linux 13 (trixie)', updates: 491, security_updates: 6,
        security_packages: ['libevent-2.1-7t64', '<b>x</b>'], reboot_required: true, power: { undervoltage_seen: true },
        injected: 'dropped', checked_at: 1 } },
      { device_id: 'nope-not-a-device', health: { updates: 1 } },
    ]);
  const dev = await jfetch(`/api/devices/${S.deviceId}`, auth(S.jwt));
  assert.equal(dev.body.os_health.updates, 491);
  assert.deepEqual(dev.body.os_health.security_packages, ['libevent-2.1-7t64']);
  assert.equal('injected' in dev.body.os_health, false);
  assert.deepEqual(dev.body.health_warnings.map((w) => w.code), ['undervoltage_seen', 'reboot_required', 'os_security_updates']);
  assert.deepEqual(dev.body.os_update_effective, { policy: 'notify', time: '03:00', source: 'default' });
  const list = await jfetch('/api/devices', auth(S.jwt));
  const row = list.body.find((d) => d.id === S.deviceId);
  assert.equal(row.health_warnings.length, 3, 'the list carries the warnings for the badge');
  assert.equal(row.os_health, undefined, 'but not the whole report');
});
test('device PUT: the OS update policy and time are validated, and read back as effective', async () => {
  const bad = await jfetch(`/api/devices/${S.deviceId}`, { method: 'PUT', ...auth(S.jwt), body: JSON.stringify({ os_update_policy: 'yolo' }) });
  assert.equal(bad.status, 400);
  const badT = await jfetch(`/api/devices/${S.deviceId}`, { method: 'PUT', ...auth(S.jwt), body: JSON.stringify({ os_update_time: '25:00' }) });
  assert.equal(badT.status, 400);
  const ok = await jfetch(`/api/devices/${S.deviceId}`, { method: 'PUT', ...auth(S.jwt), body: JSON.stringify({ os_update_policy: 'security', os_update_time: '04:15' }) });
  assert.equal(ok.status, 200);
  const dev = await jfetch(`/api/devices/${S.deviceId}`, auth(S.jwt));
  assert.deepEqual(dev.body.os_update_effective, { policy: 'security', time: '04:15', source: 'device' });
  const clear = await jfetch(`/api/devices/${S.deviceId}`, { method: 'PUT', ...auth(S.jwt), body: JSON.stringify({ os_update_policy: '', os_update_time: null }) });
  assert.equal(clear.status, 200);
});

// ───────────────────────── TIER 4: #92 FOLLOW-UP COVERAGE ─────────────────────────
// The non-security gaps named in the self-review (issue #92): the gap-fix fields + the
// cross-tenant guard (the security-relevant one), docs serving, and the token lifecycle
// branches the suite didn't exercise.

test('gap: playlist item accepts zone_id and returns it on read', async () => {
  const created = await jfetch(`/api/playlists/${S.playlistA}/items`, post(S.jwt, { widget_id: S.widgetId, zone_id: S.zoneA }));
  assert.equal(created.status, 201);
  assert.equal(created.body.zone_id, S.zoneA);
  const items = await jfetch(`/api/playlists/${S.playlistA}/items`, auth(S.jwt));
  assert.ok(items.body.some(i => i.zone_id === S.zoneA), 'GET items must return zone_id');
});
test('gap: playlist item REJECTS a cross-tenant zone_id (400, is_template OR workspace_id guard)', async () => {
  const res = await jfetch(`/api/playlists/${S.playlistA}/items`, post(S.jwt, { widget_id: S.widgetId, zone_id: S.zoneB }));
  assert.equal(res.status, 400, 'a zone from another workspace must be rejected');
});
test('gap: device PUT accepts layout_id and returns it on read', async () => {
  const put = await jfetch(`/api/devices/${S.deviceId}`, { method: 'PUT', ...auth(S.jwt), body: JSON.stringify({ layout_id: S.layoutA }) });
  assert.equal(put.status, 200);
  assert.equal(put.body.layout_id, S.layoutA);
  const dev = await jfetch(`/api/devices/${S.deviceId}`, auth(S.jwt));
  assert.equal(dev.body.layout_id, S.layoutA, 'GET device must return layout_id');
});
test('gap: device PUT REJECTS a cross-tenant layout_id (400)', async () => {
  const res = await jfetch(`/api/devices/${S.deviceId}`, { method: 'PUT', ...auth(S.jwt), body: JSON.stringify({ layout_id: S.layoutB }) });
  assert.equal(res.status, 400, 'a layout from another workspace must be rejected');
});

test('#467: the device list carries each display\'s platform_family and app_version', async () => {
  const r = await jfetch('/api/devices', auth(S.jwt));
  assert.equal(r.status, 200);
  const d = r.body.find((x) => x.id === S.deviceId);
  assert.ok(d, 'the paired test device is listed');
  assert.ok(['android', 'web', 'tizen', 'brightsign', 'vega', 'linux', 'windows'].includes(d.platform_family), String(d.platform_family));
  assert.ok('app_version' in d);
});

test('#467: /api/version reports the served APK version (null when none is staged), without auth', async () => {
  const r = await jfetch('/api/version');
  assert.equal(r.status, 200);
  assert.ok('apk_version' in r.body, 'apk_version key present');
  assert.ok(r.body.apk_version === null || typeof r.body.apk_version === 'string');
  assert.equal(typeof r.body.hash, 'string');
});

test('docs: /openapi.yaml serves the spec document', async () => {
  const res = await fetch(BASE + '/openapi.yaml');
  assert.equal(res.status, 200);
  assert.ok((await res.text()).includes('openapi: 3.1'), 'must serve the OpenAPI document');
});
test('docs: /docs serves the Redoc viewer wired to the spec', async () => {
  const res = await fetch(BASE + '/docs');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('<redoc') && html.includes('/openapi.yaml'), 'must serve the Redoc page pointing at /openapi.yaml');
});

test('token-create: rejects a workspace the caller is not a member of (400)', async () => {
  // user1 is platform_admin (resolveTenancy lets them into wsB via the header) but is NOT
  // a member of wsB; the create endpoint checks accessContext with the platform role
  // stripped to 'user', so it must refuse to bind a token there.
  const res = await jfetch('/api/tokens', post(S.jwt, { name: 'x', scope: 'read' }, { 'X-Workspace-Id': S.wsB }));
  assert.equal(res.status, 400);
  assert.equal((await jfetch('/api/tokens', post(S.jwt, { name: 'x2', scope: 'read' }))).status, 201, 'own workspace still works');
});
// The must_change_password gate is middleware logic and is unit-tested with an injected
// in-memory DB in test/apitoken-unit.test.js (cross-process DB visibility against the
// subprocess server is unreliable for asserting that specific branch).
test('token-auth: last_used_at is stamped on first use', async () => {
  const created = await jfetch('/api/tokens', post(S.jwt, { name: 'lu', scope: 'read' }));
  const before = (await jfetch('/api/tokens', auth(S.jwt))).body.find(t => t.id === created.body.id);
  assert.equal(before.last_used_at, null, 'a fresh token has no last_used_at');
  await jfetch('/api/playlists', auth(created.body.token)); // use it once
  const after = (await jfetch('/api/tokens', auth(S.jwt))).body.find(t => t.id === created.body.id);
  assert.ok(after.last_used_at, 'last_used_at is set after first use');
});

// ───────────────────────── TIER 5: #109 PiP OVERLAY (POST /api/pip) ─────────────────────────
// MVP: image/web overlay pushed to a device/group, full-scope, workspace-isolated.
const pipBody = (over = {}) => ({ device_id: S.deviceId, type: 'image', uri: 'https://example.com/x.png', position: 'top-right', width: 480, height: 360, duration: 30, ...over });

// authz: requireScope('full')
test('pip: read/write tokens are rejected (403, needs full)', async () => {
  assert.equal((await jfetch('/api/pip', post(S.tok.read, pipBody()))).status, 403);
  assert.equal((await jfetch('/api/pip', post(S.tok.write, pipBody()))).status, 403);
});
test('pip: full token is accepted (offline device reported, not queued)', async () => {
  const res = await jfetch('/api/pip', post(S.tok.full, pipBody()));
  assert.equal(res.status, 200);
  assert.equal(res.body.target, 'device');
  assert.ok(res.body.pip_id, 'server generates a pip_id');
  assert.equal(res.body.total, 1);
  assert.equal(res.body.offline, 1, 'the offline device is reported offline');
  assert.equal(res.body.sent, 0);
});

// workspace isolation: a wsA token cannot address a wsB device, nor a non-existent id.
test('pip: workspace isolation — wsA token cannot target a wsB device (404)', async () => {
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ device_id: S.deviceIdB }))).then(r => r.status)), 404);
});
test('pip: unknown device/group id is 404', async () => {
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ device_id: crypto.randomUUID() })))).status, 404);
});

// group targeting: device_id resolves to a group and expands to its members.
test('pip: group id expands to members (group with 1 member)', async () => {
  const res = await jfetch('/api/pip', post(S.tok.full, pipBody({ device_id: S.groupId })));
  assert.equal(res.status, 200);
  assert.equal(res.body.target, 'group');
  assert.equal(res.body.total, 1, 'the group has one member device');
});

// payload validation
test('pip: payload validation (type / uri / position / bounds / color)', async () => {
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ type: 'video' })))).status, 400);   // not in allowlist
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ uri: 'ftp://x/y' })))).status, 400); // bad scheme
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ uri: 'not a url' })))).status, 400);
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ position: 'middle' })))).status, 400);
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ width: 5 })))).status, 400);          // below DIM_MIN
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ duration: -1 })))).status, 400);
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ opacity: 2 })))).status, 400);
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ background_color: 'red' })))).status, 400);
  assert.equal((await jfetch('/api/pip', post(S.tok.full, pipBody({ device_id: '' })))).status, 400);
});

// clear: POST /api/pip/clear and DELETE /api/pip, both full-scope.
test('pip clear: full token clears (POST /clear and DELETE), read token rejected', async () => {
  assert.equal((await jfetch('/api/pip/clear', post(S.tok.full, { device_id: S.deviceId }))).status, 200);
  assert.equal((await jfetch('/api/pip/clear', post(S.tok.read, { device_id: S.deviceId }))).status, 403);
  const del = await jfetch('/api/pip', { method: 'DELETE', ...auth(S.tok.full), body: JSON.stringify({ device_id: S.deviceId }) });
  assert.equal(del.status, 200);
});

// ───────────────────────── TIER 6: VERSION & UPDATE INDICATOR ─────────────────────────

test('version: GET /api/version includes latest_version and update_available', async () => {
  const res = await fetch(`${BASE}/api/version`);
  assert.equal(res.status, 200);
  const body = await res.json();
  // Fields must exist (type presence, not specific value — server may or
  // may not have polled GHCR yet).
  assert.ok('latest_version' in body, '/api/version must include latest_version');
  assert.ok('update_available' in body, '/api/version must include update_available');
  assert.ok(typeof body.update_available === 'boolean', 'update_available must be boolean');
});

test('version: POST /api/admin/check-update returns version comparison (admin)', async () => {
  // user1 is platform_admin — must be able to check-update
  const res = await jfetch('/api/admin/check-update', post(S.jwt, {}));
  assert.equal(res.status, 200);
  assert.ok(res.body, 'check-update must return a body');
  assert.ok('current' in res.body, 'must include current');
  assert.ok('latest' in res.body, 'must include latest');
  assert.ok('update_available' in res.body, 'must include update_available');
});

test('version: POST /api/admin/check-update rejects non-admin (403)', async () => {
  // user2 is a regular user, not platform_admin — must be rejected
  const res = await jfetch('/api/admin/check-update', post(S.jwt2, {}));
  assert.equal(res.status, 403, 'non-admin must get 403 on check-update');
});

test('version: POST /api/admin/trigger-update (docker disabled) returns instructions', async () => {
  const res = await jfetch('/api/admin/trigger-update', post(S.jwt, {}));
  assert.equal(res.status, 200);
  assert.ok(res.body, 'trigger-update must return a body');
  assert.ok('instructions' in res.body || 'docker_enabled' in res.body,
    'must return instructions or docker_enabled flag');
});
