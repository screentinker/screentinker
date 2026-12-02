'use strict';

/*
 * #1007 LAN fence against real servers: every fenced door, default off, the admin setting, the
 * activity log, spoofed proxy headers, and a trusted proxy chain with the instance fence.
 *
 * The test client always connects from 127.0.0.1, so "inside" is a fence that lists `loopback` and
 * "outside" is one that does not.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const ioClient = require('socket.io-client');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(name, extraEnv) {
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), `st-lanfence-${name}-`));
  const LOG = path.join(DATA_DIR, 'server.log');
  const PORT = await freePort();
  const BASE = `http://127.0.0.1:${PORT}`;
  const env = { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', ...extraEnv };
  for (const k of ['VIEW_TRUSTED_PROXIES', 'LAN_FENCE', 'LAN_FENCE_SCOPES']) if (!(k in extraEnv)) delete env[k];
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', fs.openSync(LOG, 'a'), fs.openSync(LOG, 'a')] });
  let up = false;
  for (let i = 0; i < 160 && !up; i++) { try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ } if (!up) await sleep(250); }
  if (!up) throw new Error('server did not boot: ' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  const srv = { BASE, DATA_DIR, proc, U: {}, sockets: [] };
  srv.db = () => new (require('better-sqlite3'))(path.join(DATA_DIR, 'db', 'remote_display.db'));
  srv.run = (sql, ...a) => { const d = srv.db(); try { return d.prepare(sql).run(...a); } finally { d.close(); } };
  srv.get = (sql, ...a) => { const d = srv.db(); try { return d.prepare(sql).get(...a); } finally { d.close(); } };
  srv.call = async (who, method, p, body, headers = {}) => {
    const h = { 'Content-Type': 'application/json', ...headers };
    if (who) { h.Authorization = `Bearer ${srv.U[who].token}`; h['X-Workspace-Id'] = srv.U[who].ws; }
    const r = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
  srv.register = async (name) => {
    const r = await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${name}-${Date.now()}@fence.test`, password: 'Passw0rd123', name }) });
    const b = await r.json();
    assert.equal(r.status, 201, JSON.stringify(b));
    srv.U[name] = { token: b.token, id: b.user.id, ws: b.current_workspace_id };
  };
  srv.stop = async () => {
    for (const s of srv.sockets) { try { s.close(); } catch { /* */ } }
    await new Promise((r) => { proc.once('exit', r); proc.kill('SIGKILL'); });
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  };
  return srv;
}

function connectDevice(srv, id, token, capabilities) {
  return new Promise((resolve, reject) => {
    const sock = ioClient(`${srv.BASE}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
    srv.sockets.push(sock);
    sock.got = [];
    sock.onAny((ev, data) => sock.got.push({ ev, data }));
    const t = setTimeout(() => reject(new Error('register timeout')), 8000);
    sock.on('connect', () => sock.emit('device:register', { device_id: id, device_token: token, capabilities, device_info: { app_version: 'test' } }));
    sock.on('device:registered', () => { clearTimeout(t); resolve(sock); });
    sock.on('device:auth-error', (e) => { clearTimeout(t); reject(new Error('auth ' + JSON.stringify(e))); });
  });
}
async function waitFor(fn, ms = 5000) {
  const t0 = Date.now();
  for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timed out'); await sleep(40); }
}

describe('workspace fence, every door', () => {
  let S, Q, LOC, HOOK, WIDGET, ROOM_WIDGET, FORM, DEV, SHARE_DEV, SHARE_TOK, shareSock;
  const JWT_SECRET = crypto.randomBytes(32).toString('hex');
  // The room display's panel capability, minted the way lib/rooms/service.js panelToken does.
  const panel = (widgetId, deviceId, deviceToken) => crypto.createHmac('sha256', JWT_SECRET)
    .update(`room-panel|${widgetId}|${deviceId}|${crypto.createHash('sha256').update(deviceToken).digest('hex')}`).digest('base64url');
  const SECRET = 'fence-secret-' + crypto.randomBytes(6).toString('hex');

  before(async () => {
    S = await boot('ws', { TRIGGER_INGRESS: '1', TRIGGER_INGRESS_UDP_PORT: String(await freePort()), JWT_SECRET });
    await S.register('owner');
    await S.register('editor');
    await S.register('outsider');
    S.run("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')", S.U.owner.ws, S.U.editor.id);
    S.U.editor.ws = S.U.owner.ws;
    const ws = S.U.owner.ws;

    Q = (await S.call('owner', 'POST', '/api/queues', { name: 'Pharmacy', timezone: 'Europe/Lisbon' })).body;
    LOC = (await S.call('owner', 'POST', '/api/curbside', { name: 'Front lot', timezone: 'Europe/Lisbon' })).body;
    assert.ok(Q.staff_path && LOC.staff_path, 'queue and curbside location created');
    const hook = await S.call('owner', 'POST', '/api/automation', { name: 'Fire panel', kind: 'emergency', config: { op: 'clear', scopes: [{ scope_kind: 'workspace' }] } });
    assert.equal(hook.status, 201, JSON.stringify(hook.body));
    HOOK = hook.body;
    WIDGET = (await S.call('owner', 'POST', '/api/widgets', { widget_type: 'clock', name: 'Clock', config: {} })).body;
    const rw = await S.call('owner', 'POST', '/api/widgets', { widget_type: 'room-display', name: 'Room', config: {} });
    assert.equal(rw.status, 201, JSON.stringify(rw.body));
    ROOM_WIDGET = rw.body;
    const pl = (await S.call('owner', 'POST', '/api/playlists', { name: 'Lobby' })).body;
    const form = await S.call('owner', 'POST', '/api/content-requests/forms', { title: 'Send us a slide', targets: [{ label: 'Lobby', playlist_id: pl.id }] });
    assert.equal(form.status, 201, JSON.stringify(form.body));
    FORM = form.body;

    // A screen with a trigger secret (accepts HTTP), never connected: an allowed fire answers 503 device_offline.
    DEV = crypto.randomUUID();
    S.run("INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, device_token, trigger_secret, triggers_accept_http) VALUES (?, ?, ?, 'Hall', ?, 'offline', ?, ?, 1)",
      DEV, S.U.owner.id, ws, crypto.randomUUID().slice(0, 6), 'devtok_' + crypto.randomBytes(12).toString('hex'), SECRET);
    // A connected screen that takes meeting-room screen shares.
    SHARE_DEV = crypto.randomUUID();
    const tok = SHARE_TOK = 'devtok_' + crypto.randomBytes(12).toString('hex');
    S.run("INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, status, device_token) VALUES (?, ?, ?, 'Boardroom', ?, 'offline', ?)",
      SHARE_DEV, S.U.owner.id, ws, crypto.randomUUID().slice(0, 6), tok);
    shareSock = await connectDevice(S, SHARE_DEV, tok, ['playback.video', 'remote.screen_share']);
    const g = await S.call('owner', 'PUT', `/api/screen-share/devices/${SHARE_DEV}/guest`, { enabled: true });
    assert.equal(g.status, 200, JSON.stringify(g.body));
  });
  after(async () => { if (S) await S.stop(); });

  const qStaff = () => Q.staff_path.split('#')[1];
  const cStaff = () => LOC.staff_path.split('#')[1];
  const doors = {
    trigger: () => S.call(null, 'POST', '/api/trigger', `ST1 ${SECRET} fire`, { 'Content-Type': 'text/plain' }),
    hook: () => S.call(null, 'POST', new URL(HOOK.url).pathname, { hello: 1 }),
    room: () => S.call(null, 'POST', `/api/room-panel/${ROOM_WIDGET.id}/action`, JSON.stringify({ action: 'book', device: 'x', panel: 'y' }), { 'Content-Type': 'text/plain' }),
    queueStaff: () => S.call(null, 'POST', '/api/public/queue/s/next', {}, { 'X-Queue-Staff-Key': qStaff() }),
    curbStaff: () => S.call(null, 'POST', '/api/public/curbside/s/ack', { id: 'nope' }, { 'X-Curbside-Staff-Key': cStaff() }),
    ticket: () => S.call(null, 'POST', `/api/public/queue/c/${Q.customer_path.split('/').pop()}/ticket`, { client_id: crypto.randomUUID() }),
    checkin: () => S.call(null, 'POST', `/api/public/curbside/c/${LOC.customer_path.split('/').pop()}/checkin`, { spot: '1', order_ref: String(crypto.randomInt(1000, 9999)) }, { 'X-Curbside-Client': crypto.randomUUID() }),
    request: () => S.call(null, 'POST', `/api/public/requests/form/${FORM.code}/start`, { name: 'Ann', email: `ann${crypto.randomInt(1e6)}@x.org` }),
    share: async () => {
      const c = await waitFor(() => { const e = [...shareSock.got].reverse().find((x) => x.ev === 'device:screenshare-code'); return e && e.data && e.data.code ? e : null; });
      shareSock.got.length = 0;
      const r = await S.call(null, 'POST', '/api/share/join', { code: c.data.code, name: 'Guest' });
      if (r.status === 201) await S.call('owner', 'DELETE', `/api/screen-share/devices/${SHARE_DEV}`);
      return r;
    },
  };
  // With a valid capability and no room chosen, an allowed action answers 409 "no room selected".
  doors.roomPanel = () => S.call(null, 'POST', `/api/room-panel/${ROOM_WIDGET.id}/action`, JSON.stringify({ action: 'book', minutes: 15, device: SHARE_DEV, panel: panel(ROOM_WIDGET.id, SHARE_DEV, SHARE_TOK) }), { 'Content-Type': 'text/plain' });
  const SCREENS_ETC = ['trigger', 'hook', 'roomPanel', 'queueStaff', 'curbStaff'];
  const VISITORS = ['ticket', 'checkin', 'request', 'share'];
  const fenced = (r) => r.status === 403 && (r.body === 'network_not_allowed\n' || (r.body && r.body.code === 'network_not_allowed'));
  const setFence = (who, body, ws = S.U.owner.ws) => S.call(who, 'PUT', `/api/workspaces/${ws}/lan-fence`, body);

  test('default off: every door answers exactly as before', async () => {
    const st = await S.call('owner', 'GET', `/api/workspaces/${S.U.owner.ws}/lan-fence`);
    assert.equal(st.status, 200);
    assert.equal(st.body.enabled, false);
    assert.equal(S.get('SELECT lan_fence FROM workspaces WHERE id = ?', S.U.owner.ws).lan_fence, null);
    for (const name of [...SCREENS_ETC, ...VISITORS]) {
      const r = await doors[name]();
      assert.ok(!fenced(r), `${name}: ${r.status} ${JSON.stringify(r.body)}`);
    }
    // And with a spoofed header, still nothing changes while the fence is off.
    const r = await S.call(null, 'POST', '/api/public/queue/s/next', {}, { 'X-Queue-Staff-Key': qStaff(), 'X-Forwarded-For': '8.8.8.8', 'CF-Connecting-IP': '8.8.8.8' });
    assert.equal(r.status, 200);
  });

  test('room display: without the panel capability the answer is the generic one, fence or not', async () => {
    assert.equal((await setFence('owner', { enabled: true, cidrs: ['10.0.0.0/8'] })).status, 200);
    try {
      const r = await doors.room();
      assert.equal(r.status, 403);
      assert.ok(!fenced(r), 'a caller holding only a widget id learns nothing about the fence');
      assert.equal(S.get("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'lan_fence:refused' AND details LIKE 'room display%'").n, 0);
    } finally {
      assert.equal((await setFence('owner', { enabled: false, cidrs: [] })).status, 200);
    }
  });

  test('only a workspace admin may read or change it; a stranger gets the unknown-id 404', async () => {
    assert.equal((await setFence('editor', { enabled: true, cidrs: ['10.0.0.0/8'] })).status, 403);
    assert.equal((await S.call('editor', 'GET', `/api/workspaces/${S.U.owner.ws}/lan-fence`)).status, 403);
    const stranger = await setFence('outsider', { enabled: true, cidrs: ['10.0.0.0/8'] });
    const unknown = await setFence('outsider', { enabled: true, cidrs: ['10.0.0.0/8'] }, crypto.randomUUID());
    assert.equal(stranger.status, 404);
    assert.deepEqual(stranger, unknown);
    assert.equal((await S.call(null, 'PUT', `/api/workspaces/${S.U.owner.ws}/lan-fence`, { enabled: true, cidrs: ['10.0.0.0/8'] })).status, 401);
    assert.equal(S.get('SELECT lan_fence FROM workspaces WHERE id = ?', S.U.owner.ws).lan_fence, null, 'nothing was written');
    // Validation.
    assert.equal((await setFence('owner', { enabled: true, cidrs: ['0.0.0.0/0'] })).status, 400);
    assert.equal((await setFence('owner', { enabled: true, cidrs: [] })).status, 400);
    assert.equal((await setFence('owner', { enabled: true, cidrs: ['10.0.0.0/8'], scopes: ['all'] })).status, 400);
    assert.equal((await setFence('owner', { enabled: 'yes', cidrs: ['10.0.0.0/8'] })).status, 400);
  });

  test('fence on, caller outside: screens, hooks and staff links refused; visitors untouched by default; reads untouched', async () => {
    const put = await setFence('owner', { enabled: true, cidrs: ['10.0.0.0/8', 'private'] });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual(put.body.scopes, ['screens', 'automation', 'staff']);
    for (const name of SCREENS_ETC) {
      const r = await doors[name]();
      assert.ok(fenced(r), `${name} should be refused: ${r.status} ${JSON.stringify(r.body)}`);
    }
    for (const name of VISITORS) {
      const r = await doors[name]();
      assert.ok(!fenced(r), `${name} is not in the default scopes: ${r.status} ${JSON.stringify(r.body)}`);
    }
    // A poll is not a write.
    assert.equal((await S.call(null, 'GET', '/api/public/queue/s/state', undefined, { 'X-Queue-Staff-Key': qStaff() })).status, 200);
    // The refusal is in the activity log (once per sender, not once per request) and in the hook's history.
    const rows = S.get("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'lan_fence:refused' AND workspace_id = ?", S.U.owner.ws).n;
    assert.equal(rows, 5, 'one row per refused door');
    await doors.queueStaff();
    assert.equal(S.get("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'lan_fence:refused' AND workspace_id = ?", S.U.owner.ws).n, rows, 'a retry does not add a row');
    assert.ok(S.get("SELECT 1 AS x FROM activity_log WHERE action = 'lan_fence:refused' AND details LIKE 'trigger:%' AND device_id = ?", DEV));
    assert.ok(S.get("SELECT 1 AS x FROM automation_hook_calls WHERE hook_id = ? AND status = 403 AND outcome LIKE '%trusted networks%'", HOOK.id), 'the hook history shows the refusal');
    assert.ok(S.get("SELECT 1 AS x FROM activity_log WHERE action = 'workspace_lan_fence_changed' AND workspace_id = ?", S.U.owner.ws));
  });

  test('visitors scope: ticket, check-in, request form and screen share join refused too', async () => {
    assert.equal((await setFence('owner', { enabled: true, cidrs: ['private'], scopes: ['visitors'] })).status, 200);
    for (const name of VISITORS) {
      const r = await doors[name]();
      assert.ok(fenced(r), `${name} should be refused: ${r.status} ${JSON.stringify(r.body)}`);
    }
    // The spent share code was replaced.
    await waitFor(() => shareSock.got.find((x) => x.ev === 'device:screenshare-code' && x.data && x.data.code));
    for (const name of SCREENS_ETC) assert.ok(!fenced(await doors[name]()), `${name} is out of scope now`);
  });

  test('caller inside (loopback listed): everything goes through', async () => {
    assert.equal((await setFence('owner', { enabled: true, cidrs: ['loopback'], scopes: ['screens', 'automation', 'staff', 'visitors'] })).status, 200);
    for (const name of [...SCREENS_ETC, ...VISITORS]) {
      const r = await doors[name]();
      assert.ok(!fenced(r), `${name}: ${r.status} ${JSON.stringify(r.body)}`);
    }
  });

  test('⚠️ spoofed proxy headers from an untrusted peer are refused, even from inside', async () => {
    for (const h of [{ 'X-Forwarded-For': '127.0.0.1' }, { 'CF-Connecting-IP': '127.0.0.1' }, { Forwarded: 'for=127.0.0.1' }, { 'X-Real-IP': '127.0.0.1' }]) {
      const r = await S.call(null, 'POST', '/api/public/queue/s/next', {}, { 'X-Queue-Staff-Key': qStaff(), ...h });
      assert.ok(fenced(r), `${JSON.stringify(h)}: ${r.status}`);
    }
  });

  test('turning it off restores the old behaviour, and other workspaces were never affected', async () => {
    assert.equal((await setFence('owner', { enabled: false, cidrs: ['loopback'] })).status, 200);
    const r = await S.call(null, 'POST', '/api/public/queue/s/next', {}, { 'X-Queue-Staff-Key': qStaff(), 'X-Forwarded-For': '8.8.8.8' });
    assert.equal(r.status, 200);
    const st = await S.call('owner', 'GET', `/api/workspaces/${S.U.owner.ws}/lan-fence`);
    assert.equal(st.body.enabled, false);
    assert.deepEqual(st.body.cidrs, ['loopback'], 'the list is kept for next time');
  });
});

describe('instance fence through a trusted proxy chain', () => {
  let S, Q;
  before(async () => {
    S = await boot('inst', { LAN_FENCE: '192.168.0.0/16, fd00::/8', VIEW_TRUSTED_PROXIES: 'loopback' });
    await S.register('owner');
    Q = (await S.call('owner', 'POST', '/api/queues', { name: 'Desk' })).body;
  });
  after(async () => { if (S) await S.stop(); });
  const next = (h) => S.call(null, 'POST', '/api/public/queue/s/next', {}, { 'X-Queue-Staff-Key': Q.staff_path.split('#')[1], ...h });

  const refused = (r) => r.status === 403 && r.body && r.body.code === 'network_not_allowed';
  test('the client behind the trusted proxy is judged, not the proxy', async () => {
    for (const xff of ['192.168.1.5', 'fd00::5', '::ffff:192.168.1.5']) {
      const r = await next({ 'X-Forwarded-For': xff });
      assert.ok(!refused(r) && r.status < 500, `${xff}: ${r.status} ${JSON.stringify(r.body)}`);
    }
    // A client inventing a LAN hop in front of its real address (the proxy appended the real one),
    // an internet client, and no forwarded address at all (the proxy itself, loopback, is the caller).
    for (const h of [{ 'X-Forwarded-For': '8.8.8.8' }, { 'X-Forwarded-For': '2001:db8::1' }, { 'X-Forwarded-For': '192.168.1.5, 8.8.8.8' }, {}]) {
      assert.ok(refused(await next(h)), JSON.stringify(h));
    }
    // The instance fence is invisible in the workspace setting except as a flag.
    const st = await S.call('owner', 'GET', `/api/workspaces/${S.U.owner.ws}/lan-fence`);
    assert.deepEqual(st.body.instance, { enabled: true, scopes: ['screens', 'automation', 'staff'] });
    assert.ok(!JSON.stringify(st.body).includes('192.168'));
  });

  test('visitor pages are outside the default instance scopes', async () => {
    const r = await S.call(null, 'POST', `/api/public/queue/c/${Q.customer_path.split('/').pop()}/ticket`, { client_id: crypto.randomUUID() }, { 'X-Forwarded-For': '8.8.8.8' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  });
});
