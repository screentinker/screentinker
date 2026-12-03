'use strict';

/*
 * Third cross-tenant 404 sweep (follow-up to #1034 widgets and #1040 content, playlists, screens,
 * decks): screens and everything keyed on them. Devices, device groups, LED and Wi-Fi settings,
 * screen share, layouts, schedules, video walls, ONVIF cameras, fonts, custom transitions, the
 * embedded API, corporate preview and slot content, config copy and workspace moves used to answer
 * 403 for an id in a workspace the caller cannot reach and 404 for an id that does not exist, which
 * told any account which ids exist in other tenants (and, for a move, the workspace's and the
 * screen's names; for a schedule or a slot, the panel's wall).
 *
 *   - by-id routes: another org, another workspace of the same org, and both with X-Workspace-Id
 *     naming the victim's workspace, get the same status, body and content type as an unknown id,
 *     and nothing changes
 *   - ids named in a BODY or query: the same answer as an unknown id
 *   - 403 stays where the caller can see the resource and their role cannot change it (read-only
 *     member, template, an org owner across their own workspaces); owners, org owners and platform
 *     staff still succeed; a screen's own device token still reads its content
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-xt404d-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-xt404d';
process.env.RATE_LIMIT_BACKSTOP = '0';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { hashToken, bearerAuth, tokenScopeGate } = require('../middleware/apiToken');
const { resolveTenancy } = require('../lib/tenancy');

const OA = 'o-xd-a', OB = 'o-xd-b';
const WSA = 'ws-xd-a', WSA2 = 'ws-xd-a2', WSB = 'ws-xd-b';
const OWNER = 'u-xd-owner', VIEWER = 'u-xd-viewer', SIBLING = 'u-xd-sibling', OTHER = 'u-xd-other', STAFF = 'u-xd-staff';
const homeWs = { [OWNER]: WSA, [VIEWER]: WSA, [SIBLING]: WSA2, [OTHER]: WSB, [STAFF]: WSA };

// Victim (WSA) resources.
const D = 'd-xd-a', DW = 'd-xd-a-wall', G = 'g-xd-a', S = 's-xd-a', VW = 'vw-xd-a', L = 'lay-xd-a', LZ = 'lz-xd-a';
const C = crypto.randomUUID(), P = 'pl-xd-a', FONT = 'font-xd-a', SH = 'sh-xd-a', CAM = crypto.randomUUID();
const FP = 'fp-xd-victim', TPL_L = 'lay-xd-template', SLOT = 'slot-xd', FILL = 'fill-xd-a', HQ_P = 'pl-xd-hq', FILL_P = 'pl-xd-fill';
const DEVICE_TOKEN = 'devtok-' + crypto.randomBytes(8).toString('hex');
const own = {};
for (const [who, ws, tag] of [[OTHER, WSB, 'b'], [SIBLING, WSA2, 'a2']]) {
  own[who] = { ws, d: `d-xd-${tag}`, g: `g-xd-${tag}`, s: `s-xd-${tag}`, w: `vw-xd-${tag}`, p: `pl-xd-${tag}`,
    c: crypto.randomUUID(), l: `lay-xd-${tag}`, sh: `sh-xd-${tag}`, token: null };
}
const UNKNOWN = 'xd-does-not-exist';

let server, base;
const tokenOf = (u) => generateToken(db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(u), homeWs[u]);

async function call(who, method, p, body, headers = {}) {
  const auth = who === null ? {} : { Authorization: `Bearer ${typeof who === 'string' && who.startsWith('Bearer:') ? who.slice(7) : tokenOf(who)}` };
  const r = await fetch(`${base}${p}`, {
    method,
    headers: { ...auth, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json, type: r.headers.get('content-type') };
}

// Everything a refused request could have changed.
const TABLES = ['devices', 'device_groups', 'device_group_members', 'schedules', 'video_walls', 'video_wall_devices', 'layouts',
  'layout_zones', 'custom_fonts', 'custom_shaders', 'content', 'playlists', 'playlist_items', 'corporate_slot_fills', 'device_settings',
  'device_wifi_networks'];
const snapshot = () => JSON.stringify(TABLES.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));

const CALLERS = [
  ['another org', OTHER, {}],
  ['another org naming the victim workspace', OTHER, { 'X-Workspace-Id': WSA }],
  ['another workspace of the same org', SIBLING, {}],
  ['another workspace of the same org naming the victim workspace', SIBLING, { 'X-Workspace-Id': WSA }],
];

// An error that names the id it stopped on ("Screen <id> not found") echoes the caller's own input;
// that echo is masked so the comparison is about everything else.
const mask = (text, id) => text.split(String(id)).join('<id>');

async function assertSameAsUnknown(label, who, headers, method, foreignPath, unknownPath, foreignBody, unknownBody, expect, ids) {
  const unknown = await call(who, method, unknownPath, unknownBody, headers);
  const foreign = await call(who, method, foreignPath, foreignBody, headers);
  assert.equal(unknown.status, expect.status, `${label}: unknown id (${unknown.text})`);
  assert.equal(foreign.status, unknown.status, `${label}: status leaks existence (${foreign.text})`);
  assert.equal(mask(foreign.text, ids[0]), mask(unknown.text, ids[1]), `${label}: body leaks existence`);
  assert.equal(foreign.type, unknown.type, `${label}: content type differs`);
  if (expect.body) assert.deepEqual(foreign.json, expect.body, label);
}

function mintApiToken(userId, ws, scope = 'full') {
  const secret = 'st_' + crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope) VALUES (?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), hashToken(secret), secret.slice(0, 11), 'xd', userId, ws, scope);
  return secret;
}

before(async () => {
  fs.mkdirSync(require('../config').contentDir, { recursive: true });
  const user = db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, 'x', ?)");
  user.run(OWNER, 'xdo@t.local', 'user'); user.run(VIEWER, 'xdv@t.local', 'user'); user.run(SIBLING, 'xds@t.local', 'user');
  user.run(OTHER, 'xdb@t.local', 'user'); user.run(STAFF, 'xdp@t.local', 'platform_admin');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?), (?, ?, ?)').run(OA, 'Org A', OWNER, OB, 'Org B', OTHER);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)')
    .run(WSA, OA, 'Victim store', WSA2, OA, 'Sibling store', WSB, OB, 'B');
  db.prepare('UPDATE organizations SET hq_workspace_id = ? WHERE id = ?').run(WSA, OA);
  db.prepare(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES
    (?, ?, 'workspace_admin'), (?, ?, 'workspace_viewer'), (?, ?, 'workspace_admin'), (?, ?, 'workspace_admin')`)
    .run(WSA, OWNER, WSA, VIEWER, WSA2, SIBLING, WSB, OTHER);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner'), (?, ?, 'org_owner')")
    .run(OA, OWNER, OB, OTHER);

  const dev = db.prepare('INSERT INTO devices (id, user_id, workspace_id, name, playlist_id, device_token, wall_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const group = db.prepare('INSERT INTO device_groups (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)');
  const sched = db.prepare("INSERT INTO schedules (id, user_id, workspace_id, device_id, title, start_time, end_time) VALUES (?, ?, ?, ?, 'T', '2026-01-01T09:00:00', '2026-01-01T10:00:00')");
  const wall = db.prepare('INSERT INTO video_walls (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)');
  const pl = db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)');
  const content = db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, mime_type, filepath, duration_sec) VALUES (?, ?, ?, ?, 'image/png', '', 10)");
  const lay = db.prepare('INSERT INTO layouts (id, user_id, workspace_id, name, is_template) VALUES (?, ?, ?, ?, ?)');
  const shader = db.prepare("INSERT INTO custom_shaders (id, workspace_id, uploaded_by, shader_id, name, source, params, created_at) VALUES (?, ?, ?, ?, 'Wipe', 'void main(){}', '[]', 0)");

  pl.run(P, OWNER, WSA, 'Victim playlist');
  content.run(C, OWNER, WSA, 'victim.png');
  dev.run(D, OWNER, WSA, 'Victim screen', P, DEVICE_TOKEN, null);
  wall.run(VW, OWNER, WSA, 'Victim wall');
  dev.run(DW, OWNER, WSA, 'Victim wall panel', null, null, VW);
  db.prepare('INSERT INTO video_wall_devices (wall_id, device_id, grid_col, grid_row) VALUES (?, ?, 0, 0)').run(VW, DW);
  group.run(G, OWNER, WSA, 'Victim group');
  db.prepare('INSERT INTO device_group_members (device_id, group_id) VALUES (?, ?)').run(D, G);
  sched.run(S, OWNER, WSA, D);
  lay.run(L, OWNER, WSA, 'Victim layout', 0);
  db.prepare("INSERT INTO layout_zones (id, layout_id, name) VALUES (?, ?, 'Main')").run(LZ, L);
  lay.run(TPL_L, null, null, 'Template', 1);
  db.prepare("INSERT INTO custom_fonts (id, workspace_id, uploaded_by, name, css_family, filepath, format, file_size, created_at) VALUES (?, ?, ?, 'Victim font', 'VictimFont', 'victim.woff2', 'woff2', 10, 0)")
    .run(FONT, WSA, OWNER);
  shader.run(SH, WSA, OWNER, 'custom-xd-a');
  db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, mime_type, filepath, onvif) VALUES (?, ?, ?, 'Camera', 'video/rtsp', '', ?)")
    .run(CAM, OWNER, WSA, JSON.stringify({ xaddr: 'http://192.0.2.10/onvif/device_service', profile_token: 'p1' }));
  db.prepare("INSERT INTO device_settings (fingerprint, workspace_id, device_name) VALUES (?, ?, 'Removed victim screen')").run(FP, WSA);
  // Head office slot content: a slot of org A, and the victim store's fill of it.
  pl.run(HQ_P, OWNER, WSA, 'HQ');
  pl.run(FILL_P, OWNER, WSA, 'Victim fill');
  db.prepare("INSERT INTO corporate_slots (id, organization_id, playlist_id, name) VALUES (?, ?, ?, 'Local promo')").run(SLOT, OA, HQ_P);
  db.prepare("INSERT INTO corporate_slot_fills (id, slot_id, workspace_id, scope_kind, scope_id, fill_playlist_id) VALUES (?, ?, ?, 'workspace', ?, ?)")
    .run(FILL, SLOT, WSA, WSA, FILL_P);

  for (const [who, o] of Object.entries(own)) {
    pl.run(o.p, who, o.ws, 'Mine');
    content.run(o.c, who, o.ws, 'mine.png');
    dev.run(o.d, who, o.ws, 'My screen', o.p, null, null);
    group.run(o.g, who, o.ws, 'My group');
    sched.run(o.s, who, o.ws, o.d);
    wall.run(o.w, who, o.ws, 'My wall');
    lay.run(o.l, who, o.ws, 'My layout', 0);
    shader.run(o.sh, o.ws, who, 'custom-' + o.sh);
    o.token = mintApiToken(who, o.ws, 'read');
  }

  // Set up as server.js does, so the routes that build a preview payload find its helpers.
  const { Server } = require('socket.io');
  require('../ws/deviceSocket')(new Server(require('node:http').createServer()));
  const app = express();
  app.use(express.json());
  const io = { of: () => ({ to: () => ({ emit() {} }), emit() {}, in: () => ({ fetchSockets: async () => [] }), sockets: new Map(), adapter: { rooms: new Map() } }), to: () => ({ emit() {} }), emit() {} };
  app.set('io', io);
  // Every router twice: under /api with a session, and under /t/api with an API token, mounted the
  // way server.js mounts the token-reachable routers.
  const authed = (p, mod) => {
    app.use(p, requireAuth, resolveTenancy, require(mod));
    app.use('/t' + p, bearerAuth, resolveTenancy, tokenScopeGate, require(mod));
  };
  authed('/api/devices', '../routes/devices');
  authed('/api/groups', '../routes/device-groups');
  authed('/api/device-led', '../routes/device-led');
  authed('/api/device-wifi', '../routes/device-wifi');
  authed('/api/screen-share', '../routes/screen-share');
  authed('/api/layouts', '../routes/layouts');
  authed('/api/schedules', '../routes/schedules');
  authed('/api/walls', '../routes/video-walls');
  authed('/api/onvif', '../routes/onvif');
  authed('/api/fonts', '../routes/fonts');
  authed('/api/transitions/custom', '../routes/custom-shaders');
  authed('/api/corporate', '../routes/corporate');
  app.use('/api/embedded', require('../routes/embedded'));
  app.use(require('../lib/corporate/guard').errorHandler);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  try { server.close(); } catch { /* */ }
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

const nf = (error) => ({ status: 404, body: { error } });
const DEVICE_NF = nf('Device not found');
const AT = encodeURIComponent('2026-06-01T12:00:00Z');

// [label, method, path(id), body(id, own), foreign id, expected unknown answer]
const BY_ID = [
  ['GET device', 'GET', (id) => `/api/devices/${id}`, undefined, D, DEVICE_NF],
  ['PUT device', 'PUT', (id) => `/api/devices/${id}`, () => ({ name: 'Pwned' }), D, DEVICE_NF],
  ['DELETE device', 'DELETE', (id) => `/api/devices/${id}`, undefined, D, DEVICE_NF],
  ['device preview payload', 'GET', (id) => `/api/devices/${id}/preview-payload`, undefined, D, DEVICE_NF],
  ['device diagnostic logs', 'GET', (id) => `/api/devices/${id}/diagnostic-logs`, undefined, D, DEVICE_NF],
  ['device simulate', 'GET', (id) => `/api/devices/${id}/simulate?at=${AT}`, undefined, D, DEVICE_NF],
  ['device timeline', 'GET', (id) => `/api/devices/${id}/timeline?from=${AT}`, undefined, D, DEVICE_NF],
  ['device view state', 'GET', (id) => `/api/devices/${id}/view`, undefined, D, DEVICE_NF],
  ['device view change', 'PUT', (id) => `/api/devices/${id}/view`, () => ({ enabled: true }), D, DEVICE_NF],
  ['device live', 'GET', (id) => `/api/devices/${id}/live`, undefined, D, DEVICE_NF],
  ['device re-adopt', 'POST', (id) => `/api/devices/${id}/re-adopt`, () => ({ fingerprint: FP }), D, DEVICE_NF],
  ['GET group devices', 'GET', (id) => `/api/groups/${id}/devices`, undefined, G, nf('group not found')],
  ['PUT group', 'PUT', (id) => `/api/groups/${id}`, () => ({ name: 'Pwned' }), G, nf('group not found')],
  ['DELETE group', 'DELETE', (id) => `/api/groups/${id}`, undefined, G, nf('group not found')],
  ['GET device LED', 'GET', (id) => `/api/device-led/${id}`, undefined, D, DEVICE_NF],
  ['PUT device LED', 'PUT', (id) => `/api/device-led/${id}`, () => ({}), D, DEVICE_NF],
  ['GET device Wi-Fi', 'GET', (id) => `/api/device-wifi/${id}`, undefined, D, DEVICE_NF],
  ['add device Wi-Fi', 'POST', (id) => `/api/device-wifi/${id}/networks`, () => ({ ssid: 'x', password: 'password1' }), D, DEVICE_NF],
  ['screen share device', 'GET', (id) => `/api/screen-share/devices/${id}`, undefined, D, DEVICE_NF],
  ['screen share group', 'GET', (id) => `/api/screen-share/groups/${id}`, undefined, G, nf('Group not found')],
  ['screen share workspace', 'GET', (id) => `/api/screen-share/workspace/${id}`, undefined, WSA, nf('Workspace not found')],
  ['GET layout', 'GET', (id) => `/api/layouts/${id}`, undefined, L, nf('Layout not found')],
  ['PUT layout', 'PUT', (id) => `/api/layouts/${id}`, () => ({ name: 'Pwned' }), L, nf('Layout not found')],
  ['DELETE layout', 'DELETE', (id) => `/api/layouts/${id}`, undefined, L, nf('Layout not found')],
  ['add layout zone', 'POST', (id) => `/api/layouts/${id}/zones`, () => ({ name: 'Z' }), L, nf('Layout not found')],
  ['layout of a screen', 'PUT', (id) => `/api/layouts/device/${id}`, () => ({ layout_id: null }), D, DEVICE_NF],
  ['PUT schedule', 'PUT', (id) => `/api/schedules/${id}`, () => ({ title: 'Pwned' }), S, nf('Schedule not found')],
  ['DELETE schedule', 'DELETE', (id) => `/api/schedules/${id}`, undefined, S, nf('Schedule not found')],
  ['schedules of a screen', 'GET', (id) => `/api/schedules/device/${id}`, undefined, D, DEVICE_NF],
  ['week of a screen', 'GET', (id) => `/api/schedules/week?device_id=${id}`, undefined, D, DEVICE_NF],
  ['GET wall', 'GET', (id) => `/api/walls/${id}`, undefined, VW, nf('Wall not found')],
  ['PUT wall', 'PUT', (id) => `/api/walls/${id}`, () => ({ name: 'Pwned' }), VW, nf('Wall not found')],
  ['DELETE wall', 'DELETE', (id) => `/api/walls/${id}`, undefined, VW, nf('Wall not found')],
  ['wall members', 'PUT', (id) => `/api/walls/${id}/devices`, () => ({ devices: [] }), VW, nf('Wall not found')],
  ['GET camera', 'GET', (id) => `/api/onvif/cameras/${id}`, undefined, CAM, nf('Camera not found')],
  ['DELETE font', 'DELETE', (id) => `/api/fonts/${id}`, undefined, FONT, nf('Font not found')],
  ['DELETE custom transition', 'DELETE', (id) => `/api/transitions/custom/${id}`, undefined, SH, nf('Not found')],
  ['corporate preview of a screen', 'GET', (id) => `/api/corporate/preview?device_id=${id}`, undefined, D, DEVICE_NF],
  ['config copy preview', 'GET', (id, o) => `/api/devices/config-copy/preview?mode=copy&from_device_id=${o.d}&to_device_id=${id}`, undefined, D,
    { status: 404, body: { error: 'Screen not found', code: 'CONFIG_COPY_NOT_FOUND' } }],
  ['config copy', 'POST', () => '/api/devices/config-copy', (id, o) => ({ mode: 'copy', from_device_id: id, to_device_id: o.d }), D,
    { status: 404, body: { error: 'Screen not found', code: 'CONFIG_COPY_NOT_FOUND' } }],
  ['move a screen', 'GET', (id, o) => `/api/devices/move-workspace/preview?device_ids=${id}&workspace_id=${o.ws}`, undefined, D, { status: 404 }],
  ['move a screen into another workspace', 'GET', (id, o) => `/api/devices/move-workspace/preview?device_ids=${o.d}&workspace_id=${id}`, undefined, WSA,
    nf('Workspace not found')],
];

test('another tenant gets the unknown-id answer on every by-id route, byte for byte, and changes nothing', async () => {
  const before = snapshot();
  for (const [name, method, p, body, foreignId, expect] of BY_ID) {
    for (const [label, who, headers] of CALLERS) {
      const o = own[who];
      await assertSameAsUnknown(`${name}, ${label}`, who, headers, method, p(foreignId, o), p(UNKNOWN, o),
        body && body(foreignId, o), body && body(UNKNOWN, o), expect, [foreignId, UNKNOWN]);
    }
  }
  assert.equal(snapshot(), before, 'nothing was changed');
});

test('an id of another tenant named in a body answers like an unknown id, and changes nothing', async () => {
  const before = snapshot();
  const T = { start_time: '2026-03-01T09:00:00', end_time: '2026-03-01T10:00:00', title: 'x' };
  for (const [label, who, headers] of CALLERS) {
    const o = own[who];
    const cases = [
      ['group add screen', 'POST', `/api/groups/${o.g}/devices`, (id) => ({ device_id: id }), D, DEVICE_NF],
      ['group add content', 'POST', `/api/groups/${o.g}/assign-content`, (id) => ({ content_id: id }), C, nf('Content not found')],
      ['group assign playlist', 'POST', `/api/groups/${o.g}/assign-playlist`, (id) => ({ playlist_id: id }), P, nf('Playlist not found')],
      ['screen layout', 'PUT', `/api/layouts/device/${o.d}`, (id) => ({ layout_id: id }), L, { status: 400, body: { error: 'Invalid layout_id' } }],
      ['schedule a screen', 'POST', '/api/schedules', (id) => ({ ...T, device_id: id, playlist_id: o.p }), D, DEVICE_NF],
      ['schedule a wall panel', 'POST', '/api/schedules', (id) => ({ ...T, device_id: id, playlist_id: o.p }), DW, DEVICE_NF],
      ['schedule a group', 'POST', '/api/schedules', (id) => ({ ...T, group_id: id, playlist_id: o.p }), G, nf('Group not found')],
      ['schedule a wall', 'POST', '/api/schedules', (id) => ({ ...T, wall_id: id, playlist_id: o.p }), VW, nf('Video wall not found')],
      ['schedule content', 'POST', '/api/schedules', (id) => ({ ...T, device_id: o.d, content_id: id }), C, { status: 404 }],
      ['schedule a playlist', 'POST', '/api/schedules', (id) => ({ ...T, device_id: o.d, playlist_id: id }), P, { status: 404 }],
      ['schedule a layout', 'POST', '/api/schedules', (id) => ({ ...T, device_id: o.d, layout_id: id }), L, { status: 404 }],
      ['schedule a zone', 'POST', '/api/schedules', (id) => ({ ...T, device_id: o.d, playlist_id: o.p, zone_id: id }), LZ, nf('zone not found')],
      ['retarget a schedule to a screen', 'PUT', `/api/schedules/${o.s}`, (id) => ({ device_id: id }), D, { status: 404 }],
      ['retarget a schedule to a wall panel', 'PUT', `/api/schedules/${o.s}`, (id) => ({ device_id: id }), DW, { status: 404 }],
      ['retarget a schedule to a group', 'PUT', `/api/schedules/${o.s}`, (id) => ({ group_id: id }), G, { status: 404 }],
      ['retarget a schedule to a wall', 'PUT', `/api/schedules/${o.s}`, (id) => ({ wall_id: id }), VW, { status: 404 }],
      ['schedule content edit', 'PUT', `/api/schedules/${o.s}`, (id) => ({ content_id: id }), C, { status: 404 }],
      ['schedule zone edit', 'PUT', `/api/schedules/${o.s}`, (id) => ({ zone_id: id }), LZ, nf('zone not found')],
      ['new wall playlist', 'POST', '/api/walls', (id) => ({ name: 'W', playlist_id: id }), P, nf('Playlist not found')],
      ['wall playlist', 'PUT', `/api/walls/${o.w}`, (id) => ({ playlist_id: id }), P, nf('Playlist not found')],
      ['wall content', 'PUT', `/api/walls/${o.w}`, (id) => ({ content_id: id }), C, nf('Content not found')],
      ['wall layout', 'PUT', `/api/walls/${o.w}`, (id) => ({ layout_id: id }), L, nf('Layout not found')],
      ['wall leader', 'PUT', `/api/walls/${o.w}`, (id) => ({ leader_device_id: id }), D, nf('Leader device not found')],
      ['wall members', 'PUT', `/api/walls/${o.w}/devices`, (id) => ({ devices: [{ device_id: id, grid_col: 0, grid_row: 0 }] }), D, { status: 404 }],
      ['wall single content', 'PUT', `/api/walls/${o.w}/content`, (id) => ({ content_id: id }), C, nf('Content not found')],
      ['re-adopt saved settings', 'POST', `/api/devices/${o.d}/re-adopt`, (id) => ({ fingerprint: id }), FP, nf('No saved settings for that fingerprint')],
      ['share to a screen', 'POST', '/api/screen-share/shares', (id) => ({ device_ids: [id] }), D, DEVICE_NF],
    ];
    for (const [name, method, p, body, foreignId, expect] of cases) {
      await assertSameAsUnknown(`${name}, ${label}`, who, headers, method, p, p, body(foreignId), body(UNKNOWN), expect, [foreignId, UNKNOWN]);
    }
  }
  assert.equal(snapshot(), before, 'nothing was changed');
});

test('an API token bound to another workspace gets the unknown-id answer, even when its owner can reach the row', async () => {
  // The org owner reaches WSA as a user, but a token they minted for WSA2 must not: the specific
  // "reachable" 403s would otherwise tell it which ids exist there.
  const tokens = [['org owner token bound to the sibling workspace', mintApiToken(OWNER, WSA2, 'full'), own[SIBLING]],
    ['another org token', mintApiToken(OTHER, WSB, 'full'), own[OTHER]]];
  const before = snapshot();
  for (const [label, secret, o] of tokens) {
    for (const [name, method, p, body, foreignId] of BY_ID) {
      const unknown = await call('Bearer:' + secret, method, '/t' + p(UNKNOWN, o), body && body(UNKNOWN, o));
      const foreign = await call('Bearer:' + secret, method, '/t' + p(foreignId, o), body && body(foreignId, o));
      assert.equal(foreign.status, unknown.status, `${name}, ${label}: status leaks existence (${foreign.text})`);
      assert.equal(mask(foreign.text, foreignId), mask(unknown.text, UNKNOWN), `${name}, ${label}: body leaks existence`);
      assert.equal(foreign.type, unknown.type, `${name}, ${label}`);
    }
    for (const [p, error] of [[`/api/devices/${D}`, 'Device not found'], [`/api/groups/${G}/devices`, 'group not found'],
      [`/api/layouts/${L}`, 'Layout not found'], [`/api/walls/${VW}`, 'Wall not found'], [`/api/schedules/device/${D}`, 'Device not found']]) {
      const res = await call('Bearer:' + secret, 'GET', '/t' + p);
      assert.equal(res.status, 404, `${label} ${p}: ${res.text}`);
      assert.deepEqual(res.json, { error });
    }
    // Named in a body: the owner's sibling-bound token cannot learn the victim's screen exists.
    const add = await call('Bearer:' + secret, 'POST', `/t/api/groups/${o.g}/devices`, { device_id: D });
    assert.equal(add.status, 404, add.text);
  }
  assert.equal(snapshot(), before);
});

test('an API token of another workspace gets the unknown-id answer from the embedded API', async () => {
  for (const o of Object.values(own)) {
    const foreign = await call('Bearer:' + o.token, 'GET', `/api/embedded/info?device_id=${D}`);
    const unknown = await call('Bearer:' + o.token, 'GET', `/api/embedded/info?device_id=${UNKNOWN}`);
    assert.equal(unknown.status, 404, unknown.text);
    assert.equal(foreign.status, 404, foreign.text);
    assert.equal(foreign.text, unknown.text);
    assert.equal(foreign.type, unknown.type);
  }
});

test('another store of the organization gets the unknown-id answer for slot content, and its scope', async () => {
  const before = snapshot();
  for (const headers of [{}, { 'X-Workspace-Id': WSA }]) {
    for (const [method, sub, body] of [['GET', '/preview', undefined], ['PUT', '', { fill_playlist_id: own[SIBLING].p }], ['DELETE', '', undefined]]) {
      await assertSameAsUnknown(`fill ${method}${sub}`, SIBLING, headers, method, `/api/corporate/fills/${FILL}${sub}`,
        `/api/corporate/fills/${UNKNOWN}${sub}`, body, body, nf('Not found'), [FILL, UNKNOWN]);
    }
    // A wall panel's scope used to answer "split the wall" with the wall's id before any access check.
    const fill = (id) => ({ scope_kind: 'device', scope_id: id });
    const unknown = await call(SIBLING, 'POST', `/api/corporate/slots/${SLOT}/fills`, fill(UNKNOWN), headers);
    const foreign = await call(SIBLING, 'POST', `/api/corporate/slots/${SLOT}/fills`, fill(DW), headers);
    assert.equal(unknown.status, 400, unknown.text);
    assert.equal(unknown.json.code, 'CORPORATE_FILL_SCOPE');
    assert.equal(foreign.status, unknown.status, foreign.text);
    assert.equal(mask(foreign.text, DW), mask(unknown.text, UNKNOWN));
    assert.doesNotMatch(foreign.text, new RegExp(VW));
  }
  assert.equal(snapshot(), before, 'nothing was changed');
});

test('a read-only member of the victim workspace can read, and still gets 403 on writes', async () => {
  for (const p of [`/api/devices/${D}`, `/api/groups/${G}/devices`, `/api/layouts/${L}`, `/api/walls/${VW}`, `/api/device-led/${D}`,
    `/api/schedules/device/${D}`, `/api/devices/${D}/view`, `/api/devices/${D}/preview-payload`]) {
    const r = await call(VIEWER, 'GET', p);
    assert.equal(r.status, 200, `${p}: ${r.text}`);
  }
  const before = snapshot();
  for (const [method, p, body] of [
    ['PUT', `/api/devices/${D}`, { name: 'x' }],
    ['PUT', `/api/groups/${G}`, { name: 'x' }],
    ['PUT', `/api/layouts/${L}`, { name: 'x' }],
    ['PUT', `/api/schedules/${S}`, { title: 'x' }],
    ['PUT', `/api/walls/${VW}`, { name: 'x' }],
    ['PUT', `/api/device-led/${D}`, {}],
    ['PUT', `/api/layouts/device/${D}`, { layout_id: null }],
  ]) {
    const r = await call(VIEWER, method, p, body);
    assert.equal(r.status, 403, `${method} ${p}: ${r.text}`);
    assert.deepEqual(r.json, { error: 'Read-only access' }, `${method} ${p}`);
  }
  const view = await call(VIEWER, 'PUT', `/api/devices/${D}/view`, { enabled: true });
  assert.equal(view.status, 403, view.text);
  assert.deepEqual(view.json, { error: 'Only workspace admins can change view-only access' });
  assert.equal(snapshot(), before);
});

test('a template layout stays visible to everyone: readable, and still 403 to change', async () => {
  assert.equal((await call(OTHER, 'GET', `/api/layouts/${TPL_L}`)).status, 200);
  const r = await call(OTHER, 'PUT', `/api/layouts/${TPL_L}`, { name: 'Mine' });
  assert.equal(r.status, 403, r.text);
});

test('an org owner reaches a sibling workspace, and keeps the specific 403 across their own workspaces', async () => {
  const o = own[SIBLING];
  const hdr = { 'X-Workspace-Id': WSA2 };
  for (const p of [`/api/devices/${o.d}`, `/api/groups/${o.g}/devices`, `/api/layouts/${o.l}`, `/api/walls/${o.w}`, `/api/schedules/device/${o.d}`]) {
    const r = await call(OWNER, 'GET', p, undefined, hdr);
    assert.equal(r.status, 200, `${p}: ${r.text}`);
  }
  const before = snapshot();
  const expect403 = async (method, p, body, error) => {
    const r = await call(OWNER, method, p, body);
    assert.equal(r.status, 403, `${method} ${p}: ${r.text}`);
    if (error) assert.deepEqual(r.json, { error }, `${method} ${p}`);
  };
  await expect403('POST', `/api/groups/${G}/devices`, { device_id: o.d }, 'Device is not in this group\'s workspace');
  await expect403('POST', `/api/groups/${G}/assign-content`, { content_id: o.c }, 'Content is not in this group\'s workspace');
  await expect403('POST', `/api/groups/${G}/assign-playlist`, { playlist_id: o.p }, 'Playlist is not in this group\'s workspace');
  await expect403('PUT', `/api/layouts/device/${D}`, { layout_id: o.l }, 'Layout is not in this device\'s workspace and is not a template');
  await expect403('PUT', `/api/walls/${VW}`, { playlist_id: o.p }, 'Playlist is not in this workspace');
  await expect403('PUT', `/api/walls/${VW}`, { leader_device_id: o.d }, 'Leader device is not in this workspace');
  await expect403('PUT', `/api/walls/${VW}/devices`, { devices: [{ device_id: o.d, grid_col: 0, grid_row: 0 }] }, `Device ${o.d} is not in this workspace`);
  await expect403('PUT', `/api/schedules/${S}`, { device_id: o.d }, 'device is not in this workspace');
  await expect403('DELETE', `/api/transitions/custom/${o.sh}`, undefined, 'Not your transition');
  const T = { start_time: '2026-03-01T09:00:00', end_time: '2026-03-01T10:00:00', title: 'x' };
  await expect403('POST', '/api/schedules', { ...T, device_id: D, playlist_id: o.p }, 'playlist is not in this workspace');
  await expect403('POST', '/api/schedules', { ...T, device_id: o.d, playlist_id: P }, 'playlist is not in this workspace');
  // Moving a sibling store's screen into the victim store: the org owner administers both, so the
  // config copy between workspaces keeps its own specific refusal.
  const cc = await call(OWNER, 'GET', `/api/devices/config-copy/preview?mode=copy&from_device_id=${D}&to_device_id=${o.d}`);
  assert.equal(cc.status, 400, cc.text);
  assert.equal(cc.json.code, 'CONFIG_COPY_OTHER_WORKSPACE');
  assert.equal(snapshot(), before);
});

test('platform staff and the owner still reach everything', async () => {
  for (const who of [STAFF, OWNER]) {
    for (const p of [`/api/devices/${D}`, `/api/groups/${G}/devices`, `/api/layouts/${L}`, `/api/walls/${VW}`, `/api/schedules/device/${D}`,
      `/api/device-led/${D}`, `/api/devices/${D}/view`, `/api/devices/${D}/preview-payload`, `/api/onvif/cameras/${CAM}`, `/api/corporate/preview?device_id=${D}`]) {
      const r = await call(who, 'GET', p, undefined, { 'X-Workspace-Id': WSA });
      assert.equal(r.status, 200, `${who} ${p}: ${r.text}`);
    }
  }
  const put = await call(OWNER, 'PUT', `/api/devices/${D}`, { name: 'Renamed' });
  assert.equal(put.status, 200, put.text);
  assert.equal(db.prepare('SELECT name FROM devices WHERE id = ?').get(D).name, 'Renamed');
  const fill = await call(OWNER, 'GET', `/api/corporate/fills/${FILL}/preview`);
  assert.equal(fill.status, 200, fill.text);
});

test('a schedule moved onto a wall panel of its own workspace still gets the wall-panel answer', async () => {
  // PUT now checks ownership first; a reachable panel must still reach the wall-panel refusal.
  const r = await call(OWNER, 'PUT', `/api/schedules/${S}`, { device_id: DW });
  assert.equal(r.status, 409, r.text);
  assert.equal(r.json.code, 'WALL_PANEL');
  assert.equal(r.json.wall_id, VW);
});

test('a platform operator reaches every workspace too', async () => {
  const OP = 'u-xd-operator';
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'xdop@t.local', 'x', 'platform_operator')").run(OP);
  homeWs[OP] = WSA;
  for (const p of [`/api/devices/${D}`, `/api/layouts/${L}`, `/api/walls/${VW}`, `/api/groups/${G}/devices`]) {
    const r = await call(OP, 'GET', p, undefined, { 'X-Workspace-Id': WSA });
    assert.equal(r.status, 200, `${p}: ${r.text}`);
  }
});

test('a screen reading its own content with its device token is unaffected', async () => {
  const r = await call('Bearer:' + DEVICE_TOKEN, 'GET', `/api/embedded/info?device_id=${D}`);
  assert.equal(r.status, 200, r.text);
  // Another screen's token never reaches this one (the device-token path is the device itself).
  const wrong = await call('Bearer:' + DEVICE_TOKEN, 'GET', `/api/embedded/info?device_id=${own[OTHER].d}`);
  assert.equal(wrong.status, 401, wrong.text);
});
