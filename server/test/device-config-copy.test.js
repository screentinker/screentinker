'use strict';

/*
 * #980: copy one screen's configuration onto another, or swap two (lib/device-config-copy.js,
 * POST /api/devices/config-copy). Mounted the way server.js mounts the public routers.
 *
 * MUTATION CHECK (verified once by reverting and watching the named test go red):
 *   - lib/device-config-copy.js validate: drop the same-workspace comparison
 *       -> "a screen in another workspace is refused, even for someone who can edit both"
 *   - lib/device-config-copy.js COPY_COLUMNS.label: add 'device_token'
 *       -> "the allowlist never names a secret or a hardware column"
 *   - lib/device-config-copy.js applyChange: drop the video_walls leader swap
 *       -> "a swap moves wall seats: remounted wall panels take each other's cell"
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-cfgcopy-'));
process.env.JWT_SECRET = 'test-secret-cfgcopy';
process.env.SELF_HOSTED = 'true';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');
const { generateToken } = require('../middleware/auth');
const { bearerAuth, tokenScopeGate, hashToken } = require('../middleware/apiToken');
const { resolveTenancy } = require('../lib/tenancy');
const lib = require('../lib/device-config-copy');

// node:sqlite (the Node 24 fallback) returns null-prototype rows: spread before deepEqual.
const row = (sql, ...a) => { const r = db.prepare(sql).get(...a); return r ? { ...r } : r; };
const rows = (sql, ...a) => db.prepare(sql).all(...a).map((r) => ({ ...r }));
const dev = (id) => row('SELECT * FROM devices WHERE id = ?', id);

const O = 'o-cc', O2 = 'o-cc2', WS = 'ws-cc', WS2 = 'ws-cc-2', WSX = 'ws-cc-x';
const U = 'u-cc', V = 'u-cc-viewer', E = 'u-cc-editor', X = 'u-cc-other';
db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'cc@t.local', 'x', 'user'), (?, 'ccv@t.local', 'x', 'user'), (?, 'cce@t.local', 'x', 'user'), (?, 'ccx@t.local', 'x', 'user')").run(U, V, E, X);
db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?), (?, ?, ?)').run(O, 'Org', U, O2, 'Other org', X);
db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)').run(WS, O, 'Hall C', WS2, O, 'Hall D', WSX, O2, 'Elsewhere');
db.prepare(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES
  (?, ?, 'workspace_admin'), (?, ?, 'workspace_admin'), (?, ?, 'workspace_viewer'), (?, ?, 'workspace_editor'), (?, ?, 'workspace_admin')`)
  .run(WS, U, WS2, U, WS, V, WS, E, WSX, X);

const mkPlaylist = (name, ws = WS) => { const id = crypto.randomUUID(); db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(id, U, ws, name); return id; };
const mkLayout = (name) => { const id = crypto.randomUUID(); db.prepare('INSERT INTO layouts (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(id, U, WS, name); return id; };
const mkContent = (name) => { const id = crypto.randomUUID(); db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, mime_type) VALUES (?, ?, ?, ?, 'image/png')").run(id, U, WS, name); return id; };
const mkGroup = (name, extra = {}) => {
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO device_groups (id, user_id, workspace_id, name, sync_enabled) VALUES (?, ?, ?, ?, ?)').run(id, U, WS, name, extra.sync ? 1 : 0);
  return id;
};
const mkTrigger = (name) => {
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO triggers (id, workspace_id, name, match_token, target_kind, target_ref) VALUES (?, ?, ?, ?, ?, ?)').run(id, WS, name, `tok-${id.slice(0, 8)}`, 'playlist', mkPlaylist(`${name} overlay`));
  return id;
};

/* Every secret and hardware column filled with a value unique to the screen. */
const SECRETS = ['device_token', 'trigger_secret', 'view_token_hash', 'view_token_enc', 'local_api_secret', 'settings_pin', 'claim_secret',
  'enrol_key', 'trigger_clear_all_token', 'pairing_code'];
const HARDWARE = ['hardware_model', 'hardware_serial', 'hardware_edid', 'reported_board', 'reported_orientation', 'mirror_location', 'ip_address',
  'app_version', 'android_version', 'ota_status', 'capabilities', 'status', 'last_heartbeat', 'screen_width', 'render_width', 'screen_profile'];
let seq = 0;
function mkDevice(name, ws = WS, extra = {}) {
  const id = `d-cc-${++seq}-${crypto.randomBytes(3).toString('hex')}`;
  db.prepare('INSERT INTO devices (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(id, U, ws, name);
  const vals = {};
  for (const c of SECRETS) vals[c] = `${c}-${id}`;
  Object.assign(vals, {
    hardware_model: `model-${id}`, hardware_serial: `serial-${id}`, hardware_edid: `edid-${id}`, reported_board: `board-${id}`,
    reported_orientation: 'portrait', mirror_location: null, ip_address: `10.0.0.${seq}`, app_version: `3.2.${seq}`, android_version: `Android ${seq}`,
    ota_status: `none-${seq}`, capabilities: JSON.stringify(['display.identify', `cap-${seq}`]), status: seq % 2 ? 'online' : 'offline',
    last_heartbeat: 1000 + seq, screen_width: 1000 + seq, render_width: 2000 + seq, screen_profile: `profile-${id}`,
    view_enabled: 1, local_api_enabled: seq % 2, triggers_accept_http: seq % 2, trigger_http_port: 9000 + seq, ota_enabled: seq % 2, ignore_battery: seq % 2,
    ...extra,
  });
  db.prepare(`UPDATE devices SET ${Object.keys(vals).map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(vals), id);
  return id;
}

/* Two fully configured screens: everything in the allowlist differs between them. */
function configured() {
  const pa = mkPlaylist('Front loop'); const pb = mkPlaylist('Back loop');
  const a = mkDevice('Hall C left', WS, {
    notes: 'by the door', tags: JSON.stringify(['hall-c', 'left']), latitude: 51.5, longitude: -0.12, location_label: 'Hall C, left wall',
    playlist_id: pa, playlist_source: 'device', layout_id: mkLayout('Split'), default_content_id: mkContent('logo-left.png'),
    orientation: 'portrait', background_color: '#112233', timezone: 'Europe/London', native_video: 1, a11y_viewing_distance_m: 4, a11y_screen_diagonal_in: 55,
    reboot_schedule: '03:00', reboot_last_date: '2026-11-30', live_video_enabled: 1, preview_mode: 'manual', screen_share_guest: 1, screen_share_multi: 0,
  });
  const b = mkDevice('Hall C right', WS, {
    notes: null, tags: JSON.stringify(['hall-c', 'right']), latitude: null, longitude: null, location_label: 'Hall C, right wall',
    playlist_id: pb, playlist_source: 'device', layout_id: null, default_content_id: null,
    orientation: 'landscape', background_color: null, timezone: 'UTC', native_video: 0, a11y_viewing_distance_m: null, a11y_screen_diagonal_in: null,
    reboot_schedule: null, live_video_enabled: 0, preview_mode: 'auto', screen_share_guest: 0, screen_share_multi: 1,
  });
  const g1 = mkGroup('Left side'); const g2 = mkGroup('Right side'); const both = mkGroup('Hall C', { sync: true });
  db.prepare('INSERT INTO device_group_members (device_id, group_id) VALUES (?, ?), (?, ?), (?, ?), (?, ?)').run(a, g1, b, g2, a, both, b, both);
  db.prepare('UPDATE device_groups SET leader_device_id = ? WHERE id = ?').run(a, both);
  const sch = crypto.randomUUID();
  db.prepare(`INSERT INTO schedules (id, user_id, workspace_id, device_id, playlist_id, title, start_time, end_time) VALUES (?, ?, ?, ?, ?, 'Lunch', '12:00', '13:00')`).run(sch, U, WS, a, pa);
  db.prepare(`INSERT INTO display_power_schedules (id, workspace_id, name, device_id, windows) VALUES (?, ?, 'Nights off', ?, '[]')`).run(crypto.randomUUID(), WS, a);
  db.prepare(`INSERT INTO device_endpoints (id, workspace_id, name, device_id, url, headers) VALUES (?, ?, 'Projector on', ?, 'http://10.0.0.9/on', '{"X-Key":"enc:v1:abc"}')`).run(crypto.randomUUID(), WS, a);
  db.prepare(`INSERT INTO device_languages (device_id, workspace_id, mode, langs) VALUES (?, ?, 'fixed', '["fr"]')`).run(b, WS);
  const trig = mkTrigger('Fire drill');
  db.prepare("INSERT INTO trigger_assignments (trigger_id, target_type, target_id) VALUES (?, 'device', ?)").run(trig, a);
  return { a, b, g1, g2, both, sch, trig, pa, pb };
}

/* The configuration a screen has, as one comparable object (allowlist columns + rows). */
function configOf(id) {
  const d = dev(id);
  const cols = {};
  for (const cls of lib.CLASSES) for (const c of lib.columnsFor(db, cls)) cols[c] = d[c];
  return {
    cols,
    groups: rows('SELECT group_id FROM device_group_members WHERE device_id = ? ORDER BY group_id', id).map((r) => r.group_id),
    schedules: rows('SELECT title, playlist_id FROM schedules WHERE device_id = ? ORDER BY title', id),
    power: rows('SELECT name FROM display_power_schedules WHERE device_id = ? ORDER BY name', id).map((r) => r.name),
    endpoints: rows('SELECT name FROM device_endpoints WHERE device_id = ? ORDER BY name', id).map((r) => r.name),
    languages: rows('SELECT mode, langs FROM device_languages WHERE device_id = ?', id),
    triggers: rows("SELECT trigger_id FROM trigger_assignments WHERE target_type = 'device' AND target_id = ? ORDER BY trigger_id", id).map((r) => r.trigger_id),
    wall: rows('SELECT wall_id, grid_col, grid_row, rotation, canvas_x FROM video_wall_devices WHERE device_id = ?', id),
  };
}
const untouchable = (id) => { const d = dev(id); const o = {}; for (const c of Object.keys(lib.NEVER_COPY)) if (c !== 'updated_at' && c !== 'reboot_last_date') o[c] = d[c]; return o; };

/* ── HTTP ── */
const pushes = [];
const rooms = new Map();
const io = {
  of: () => ({ adapter: { rooms }, to: (id) => ({ emit: (ev) => pushes.push({ id, ev }) }), emit() {} }),
  to: () => ({ emit() {} }), emit() {},
};
const app = express();
app.use(express.json());
app.set('io', io);
app.use('/api/devices', bearerAuth, resolveTenancy, tokenScopeGate, require('../routes/devices'));
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

const jwt = (u, ws = WS) => generateToken(row('SELECT id, email, role FROM users WHERE id = ?', u), ws);
function mint(userId, ws, scope) {
  const secret = 'st_' + crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope) VALUES (?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), hashToken(secret), secret.slice(0, 11), 'n', userId, ws, scope);
  return secret;
}
async function call(method, p, body, auth = jwt(U)) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const swap = (a, b, extra = {}, auth) => call('POST', '/api/devices/config-copy', { from_device_id: a, to_device_id: b, mode: 'swap', ...extra }, auth);
const copy = (a, b, extra = {}, auth) => call('POST', '/api/devices/config-copy', { from_device_id: a, to_device_id: b, mode: 'copy', ...extra }, auth);

/* ── The allowlist ─────────────────────────────────────────────────────────────────────────── */

test('every devices column is classified: copied (allowlist) or never copied, not both', () => {
  const cols = rows('PRAGMA table_info(devices)').map((c) => c.name);
  const allow = new Set(Object.values(lib.COPY_COLUMNS).flatMap((o) => Object.keys(o)));
  const never = new Set(Object.keys(lib.NEVER_COPY));
  const unclassified = cols.filter((c) => !allow.has(c) && !never.has(c));
  assert.deepEqual(unclassified, [], 'classify each new devices column in lib/device-config-copy.js (COPY_COLUMNS or NEVER_COPY)');
  assert.deepEqual([...allow].filter((c) => never.has(c)), [], 'a column is in both lists');
  for (const c of [...allow, ...never]) assert.ok(cols.includes(c), `${c} is listed but not in the schema`);
});

test('the allowlist never names a secret or a hardware column', () => {
  const allow = Object.values(lib.COPY_COLUMNS).flatMap((o) => Object.keys(o));
  // ^view_: the view-only access columns (view_token_*, view_enabled, view_cidrs) all start with it;
  // anywhere in the name it also caught preview_mode, a per-position behaviour setting.
  const forbidden = /token|secret|pin|claim|enrol|^view_|local_api|hardware_|reported_|mirror_|^ip_|version|^ota_|capabilit|^status$|heartbeat|pairing|user_id|workspace_id|team_id|screen_profile|^led_|^render_|^screen_(width|height)/;
  assert.deepEqual(allow.filter((c) => forbidden.test(c)), []);
  for (const c of SECRETS) assert.equal(lib.NEVER_COPY[c], 'credential', `${c} is a credential`);
  for (const t of Object.values(lib.ROW_TABLES).flat()) assert.notEqual(t.table, 'device_wifi_networks', 'Wi-Fi passwords never move');
});

test('every allowlisted field has an English label in the dialog', () => {
  const en = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'i18n', 'en.js'), 'utf8');
  for (const [cls, cols] of Object.entries(lib.COPY_COLUMNS)) {
    assert.match(en, new RegExp(`'config_copy\\.class\\.${cls}'`));
    for (const [c, kind] of Object.entries(cols)) if (kind !== 'hidden') assert.match(en, new RegExp(`'config_copy\\.field\\.${c}'`), c);
  }
  for (const cls of Object.keys(lib.ROW_TABLES)) assert.match(en, new RegExp(`'config_copy\\.field\\.rows\\.${cls}'`));
});

test('no table a swap rewrites is referenced by another table with a cascade (delete + insert is a move)', () => {
  const all = rows("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL");
  for (const t of Object.values(lib.ROW_TABLES).flat()) {
    const refs = all.filter((o) => new RegExp(`REFERENCES\\s+"?${t.table}"?\\b`, 'i').test(o.sql)).map((o) => o.name);
    assert.deepEqual(refs, [], `${t.table} is referenced by ${refs.join(', ')}`);
  }
});

/* ── Copy ──────────────────────────────────────────────────────────────────────────────────── */

test('copy: the target takes the source configuration; secrets, hardware and the source never change', async () => {
  const f = configured();
  const srcBefore = configOf(f.a);
  const srcLocked = untouchable(f.a);
  const dstLocked = untouchable(f.b);
  const r = await copy(f.a, f.b);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(configOf(f.a), srcBefore, 'the source is unchanged');
  const dst = configOf(f.b);
  assert.deepEqual(dst.cols, srcBefore.cols, 'every allowlisted column copied');
  assert.deepEqual(dst.groups, srcBefore.groups, 'groups replaced by the source groups');
  assert.deepEqual(dst.schedules, srcBefore.schedules);
  assert.deepEqual(dst.power, srcBefore.power);
  assert.deepEqual(dst.triggers, srcBefore.triggers);
  assert.deepEqual(dst.languages, [], 'the target had languages, the source none: a copy replaces');
  assert.deepEqual(dst.endpoints, [], 'endpoints hold credentials: never duplicated by a copy');
  assert.notEqual(rows('SELECT id FROM schedules WHERE device_id = ?', f.b)[0].id, f.sch, 'copied schedules are new rows');
  assert.deepEqual(untouchable(f.b), dstLocked, 'no secret, hardware or state column of the target changed');
  assert.deepEqual(untouchable(f.a), srcLocked);
  assert.equal(dev(f.b).reboot_last_date, null, 'a new reboot time can still fire today');
  assert.equal(row('SELECT leader_device_id FROM device_groups WHERE id = ?', f.both).leader_device_id, f.a, 'a copy never moves a leader role');
  // The response echoes the screens without their credentials.
  assert.ok(!JSON.stringify(r.body).includes(`device_token-${f.b}`));
});

test('copy: only the ticked parts; a copy cannot take a wall seat', async () => {
  const f = configured();
  const before = configOf(f.b);
  const r = await copy(f.a, f.b, { classes: ['display'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const after = configOf(f.b);
  assert.equal(after.cols.orientation, 'portrait');
  assert.equal(after.cols.name, before.cols.name, 'label not ticked');
  assert.deepEqual(after.groups, before.groups);
  const w = await copy(f.a, f.b, { classes: ['wall'] });
  assert.equal(w.status, 400);
  assert.equal(w.body.code, 'CONFIG_COPY_WALL');
});

/* ── Swap ──────────────────────────────────────────────────────────────────────────────────── */

test('swap: each screen takes the other configuration, and swapping back restores both (symmetry)', async () => {
  const f = configured();
  const A = configOf(f.a); const B = configOf(f.b);
  const lockA = untouchable(f.a); const lockB = untouchable(f.b);
  let r = await swap(f.a, f.b);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(configOf(f.a), B, 'A now has B configuration');
  assert.deepEqual(configOf(f.b), A, 'B now has A configuration');
  assert.deepEqual(untouchable(f.a), lockA, 'A keeps its own secrets and hardware');
  assert.deepEqual(untouchable(f.b), lockB);
  assert.equal(rows('SELECT device_id FROM schedules WHERE id = ?', f.sch)[0].device_id, f.b, 'a swap moves the same rows (ids kept)');
  assert.equal(row('SELECT leader_device_id FROM device_groups WHERE id = ?', f.both).leader_device_id, f.b, 'the sync leader role moves with the position');
  // Swapping B with A (the other order) brings everything back.
  r = await swap(f.b, f.a);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(configOf(f.a), A);
  assert.deepEqual(configOf(f.b), B);
  assert.equal(row('SELECT leader_device_id FROM device_groups WHERE id = ?', f.both).leader_device_id, f.a);
});

test('a swap moves wall seats: remounted wall panels take each other\'s cell (same wall, two walls, wall and no wall)', async () => {
  const mkWall = (name) => { const id = crypto.randomUUID(); db.prepare('INSERT INTO video_walls (id, user_id, workspace_id, name, grid_cols, grid_rows) VALUES (?, ?, ?, ?, 2, 1)').run(id, U, WS, name); return id; };
  const seat = (w, d, col, extra = {}) => {
    db.prepare('INSERT INTO video_wall_devices (wall_id, device_id, grid_col, grid_row, rotation, canvas_x) VALUES (?, ?, ?, 0, ?, ?)').run(w, d, col, extra.rotation || 0, extra.x ?? null);
    db.prepare('UPDATE devices SET wall_id = ? WHERE id = ?').run(w, d);
  };
  const seatOf = (d) => row('SELECT wall_id, grid_col, rotation, canvas_x FROM video_wall_devices WHERE device_id = ?', d) || null;
  // Same wall: left and right panels were swapped on remount.
  const w1 = mkWall('Lobby wall');
  const l = mkDevice('Lobby L'); const rr = mkDevice('Lobby R');
  seat(w1, l, 0, { x: 0 }); seat(w1, rr, 1, { rotation: 180, x: 1920 });
  db.prepare('UPDATE video_walls SET leader_device_id = ? WHERE id = ?').run(l, w1);
  let r = await swap(l, rr);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(seatOf(l), { wall_id: w1, grid_col: 1, rotation: 180, canvas_x: 1920 });
  assert.deepEqual(seatOf(rr), { wall_id: w1, grid_col: 0, rotation: 0, canvas_x: 0 });
  assert.equal(row('SELECT leader_device_id FROM video_walls WHERE id = ?', w1).leader_device_id, rr, 'the leader seat moves too');
  // Two walls.
  const w2 = mkWall('Bar wall');
  const bar = mkDevice('Bar 1'); seat(w2, bar, 0);
  r = await swap(l, bar);
  assert.equal(r.status, 200);
  assert.equal(seatOf(bar).wall_id, w1); assert.equal(dev(bar).wall_id, w1);
  assert.equal(seatOf(l).wall_id, w2); assert.equal(dev(l).wall_id, w2);
  // One on a wall, one not: the loose screen takes the seat, the wall screen leaves the wall.
  const loose = mkDevice('Spare');
  r = await swap(bar, loose);
  assert.equal(r.status, 200);
  assert.equal(seatOf(bar), null); assert.equal(dev(bar).wall_id, null);
  assert.deepEqual(seatOf(loose), { wall_id: w1, grid_col: 1, rotation: 180, canvas_x: 1920 });
  assert.equal(dev(loose).wall_id, w1);
});

test('walls and groups exclude each other: a change that would leave a wall panel in a group is refused, never silently resolved', async () => {
  const w = crypto.randomUUID();
  db.prepare('INSERT INTO video_walls (id, user_id, workspace_id, name, grid_cols, grid_rows) VALUES (?, ?, ?, ?, 1, 1)').run(w, U, WS, 'Foyer wall');
  const panel = mkDevice('Foyer panel');
  db.prepare('INSERT INTO video_wall_devices (wall_id, device_id, grid_col, grid_row) VALUES (?, ?, 0, 0)').run(w, panel);
  db.prepare('UPDATE devices SET wall_id = ? WHERE id = ?').run(w, panel);
  const g = mkGroup('Bar side');
  const grouped = mkDevice('Bar screen');
  db.prepare('INSERT INTO device_group_members (device_id, group_id) VALUES (?, ?)').run(grouped, g);
  const before = [configOf(panel), configOf(grouped)];
  // Swap with only "groups": the wall panel would take G while still on the wall.
  for (const classes of [['groups'], ['wall']]) {
    const pv = await call('GET', `/api/devices/config-copy/preview?from_device_id=${panel}&to_device_id=${grouped}&mode=swap&classes=${classes.join(',')}`);
    assert.equal(pv.status, 200, JSON.stringify(pv.body));
    assert.equal(pv.body.problem && pv.body.problem.code, 'CONFIG_COPY_WALL_GROUPS', `preview warns (${classes})`);
    const r = await swap(panel, grouped, { classes });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.code, 'CONFIG_COPY_WALL_GROUPS');
    assert.deepEqual([configOf(panel), configOf(grouped)], before, `nothing written (${classes})`);
  }
  // Copying groups onto a wall panel is refused the same way.
  const c = await copy(grouped, panel, { classes: ['groups'] });
  assert.equal(c.body.code, 'CONFIG_COPY_WALL_GROUPS');
  // Both parts together is consistent: the grouped screen takes the seat, the panel takes the group.
  const r = await swap(panel, grouped, { classes: ['groups', 'wall'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(configOf(panel).groups, [g]);
  assert.equal(configOf(panel).wall.length, 0);
  assert.equal(configOf(grouped).wall[0].wall_id, w);
  assert.deepEqual(configOf(grouped).groups, []);
});

test('admin-only settings (screen sharing, accessibility) are left alone by an editor and changed by an admin', async () => {
  const a = mkDevice('Room A', WS, { screen_share_guest: 1, screen_share_multi: 1, a11y_viewing_distance_m: 6, a11y_screen_diagonal_in: 65, orientation: 'portrait' });
  const b = mkDevice('Room B', WS, { screen_share_guest: 0, screen_share_multi: 0, a11y_viewing_distance_m: null, a11y_screen_diagonal_in: null, orientation: 'landscape' });
  const pv = await call('GET', `/api/devices/config-copy/preview?from_device_id=${a}&to_device_id=${b}&mode=copy`, null, jwt(E));
  const fields = pv.body.classes.flatMap((c) => c.fields);
  for (const k of ['screen_share_guest', 'screen_share_multi', 'a11y_viewing_distance_m', 'a11y_screen_diagonal_in']) {
    assert.equal(fields.find((f) => f.key === k).admin_only, true, `${k} marked admin only for an editor`);
  }
  let r = await copy(a, b, {}, jwt(E));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let d = dev(b);
  assert.equal(d.orientation, 'portrait', 'the rest is copied');
  assert.deepEqual([d.screen_share_guest, d.screen_share_multi, d.a11y_viewing_distance_m, d.a11y_screen_diagonal_in], [0, 0, null, null], 'an editor changes no admin-only setting');
  r = await copy(a, b, {}, jwt(U));
  assert.equal(r.status, 200);
  d = dev(b);
  assert.deepEqual([d.screen_share_guest, d.screen_share_multi, d.a11y_viewing_distance_m, d.a11y_screen_diagonal_in], [1, 1, 6, 65], 'a workspace admin copies them');
});

test('a failure part way through rolls the whole swap back (one transaction)', async () => {
  const f = configured();
  const A = configOf(f.a); const B = configOf(f.b);
  // Fail on the LAST step (trigger assignments are written after the device rows, groups and schedules).
  db.exec("CREATE TEMP TRIGGER cc_boom BEFORE INSERT ON trigger_assignments BEGIN SELECT RAISE(ABORT, 'boom'); END");
  try {
    const v = lib.validate(db, { user: row('SELECT id, role FROM users WHERE id = ?', U), workspaceId: WS }, { from_device_id: f.a, to_device_id: f.b, mode: 'swap' });
    assert.ok(!v.error, JSON.stringify(v));
    assert.throws(() => lib.applyChange(db, v), /boom/);
  } finally { db.exec('DROP TRIGGER IF EXISTS cc_boom'); }
  assert.deepEqual(configOf(f.a), A, 'A unchanged');
  assert.deepEqual(configOf(f.b), B, 'B unchanged');
  assert.equal(row('SELECT leader_device_id FROM device_groups WHERE id = ?', f.both).leader_device_id, f.a);
});

/* ── Permissions and scope ─────────────────────────────────────────────────────────────────── */

test('permissions: a viewer, a stranger and a write-scope token are refused; an editor and a full token may', async () => {
  const f = configured();
  const before = [configOf(f.a), configOf(f.b)];
  assert.equal((await swap(f.a, f.b, {}, jwt(V))).status, 403, 'workspace viewer');
  assert.equal((await swap(f.a, f.b, {}, jwt(X, WSX))).status, 404, 'someone from another organization (like an unknown screen)');
  assert.equal((await swap(f.a, f.b, {}, mint(U, WS, 'write'))).status, 403, 'write-scope token');
  assert.equal((await call('GET', `/api/devices/config-copy/preview?from_device_id=${f.a}&to_device_id=${f.b}&mode=swap`, null, jwt(V))).status, 403, 'viewer preview');
  assert.deepEqual([configOf(f.a), configOf(f.b)], before, 'nothing written');
  assert.equal((await swap(f.a, f.b, {}, jwt(E))).status, 200, 'workspace editor');
  assert.equal((await swap(f.a, f.b, {}, mint(U, WS, 'full'))).status, 200, 'full token');
});

test('a screen in another workspace is refused, even for someone who can edit both', async () => {
  const here = mkDevice('Here'); const there = mkDevice('There', WS2); const far = mkDevice('Far', WSX);
  const r = await swap(here, there);
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.code, 'CONFIG_COPY_OTHER_WORKSPACE');
  assert.equal((await copy(here, far)).status, 404, 'another organization: no access at all, like an unknown screen');
  assert.equal(dev(here).name, 'Here');
});

test('refused: the same screen twice, a mirror, a bad mode, an unknown part', async () => {
  const a = mkDevice('M1'); const b = mkDevice('M2');
  assert.equal((await swap(a, a)).body.code, 'CONFIG_COPY_SAME');
  assert.equal((await call('POST', '/api/devices/config-copy', { from_device_id: a, to_device_id: b, mode: 'merge' })).body.code, 'CONFIG_COPY_MODE');
  assert.equal((await swap(a, b, { classes: ['secrets'] })).body.code, 'CONFIG_COPY_CLASSES');
  db.prepare('UPDATE devices SET mirror_of = ? WHERE id = ?').run(a, b);
  assert.equal((await swap(a, b)).body.code, 'CONFIG_COPY_MIRROR');
});

test('scale-out: a workspace copied from another server is refused (its screens are managed there)', async () => {
  const wsR = 'ws-cc-replica';
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(wsR, O, 'Copied');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(wsR, U);
  const a = mkDevice('R1', wsR); const b = mkDevice('R2', wsR);
  db.prepare("UPDATE workspaces SET origin_node_id = 'node-elsewhere' WHERE id = ?").run(wsR);
  // From a session in that workspace, the replica interceptor (resolveTenancy) already refuses;
  // from a session in another workspace it does not see the copy, and this route's guard does.
  assert.equal((await swap(a, b, {}, jwt(U, wsR))).status, 409);
  const r = await swap(a, b, {}, jwt(U, WS));
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, 'CONFIG_COPY_REPLICATED');
  assert.equal(dev(a).name, 'R1');
  // And the route lives in routes/devices.js, which server.js mounts behind resolveTenancy (the
  // replica interceptor), declared before GET '/:id'.
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'devices.js'), 'utf8');
  assert.ok(src.indexOf("router.post('/config-copy'") > 0 && src.indexOf("router.post('/config-copy'") < src.indexOf("router.get('/:id'"));
  assert.ok(src.indexOf("router.get('/config-copy/preview'") < src.indexOf("router.get('/:id'"));
});

/* ── Preview, activity, push ───────────────────────────────────────────────────────────────── */

test('the preview lists the differing fields by part, resolves names, and writes nothing', async () => {
  const f = configured();
  const before = [configOf(f.a), configOf(f.b)];
  const r = await call('GET', `/api/devices/config-copy/preview?from_device_id=${f.a}&to_device_id=${f.b}&mode=copy`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([configOf(f.a), configOf(f.b)], before);
  const byKey = Object.fromEntries(r.body.classes.map((c) => [c.key, c]));
  assert.ok(!byKey.wall, 'a copy offers no wall part');
  const pl = byKey.content.fields.find((x) => x.key === 'playlist_id');
  assert.deepEqual({ from: pl.from, to: pl.to, same: pl.same }, { from: 'Front loop', to: 'Back loop', same: false });
  assert.ok(!byKey.content.fields.some((x) => x.key === 'playlist_source'), 'internal columns are not shown');
  const groups = byKey.groups.fields[0];
  assert.deepEqual(groups.from, ['Hall C', 'Left side']);
  assert.ok(r.body.notes.includes('copy_shares') && r.body.notes.includes('copy_no_endpoints'));
  const s = await call('GET', `/api/devices/config-copy/preview?from_device_id=${f.a}&to_device_id=${f.b}&mode=swap`);
  assert.ok(s.body.classes.some((c) => c.key === 'wall'));
  const beh = s.body.classes.find((c) => c.key === 'behaviour').fields.find((x) => x.key === 'rows.behaviour');
  assert.ok(beh.from.some((x) => x.kind === 'endpoint'), 'a swap shows the endpoints it moves');
  // Nothing in a preview is a secret.
  for (const c of SECRETS) assert.ok(!JSON.stringify(s.body).includes(`${c}-`), c);
});

test('both screens get an activity entry and a pushed update (and their sync-group peers)', async () => {
  const f = configured();
  const peer = mkDevice('Hall C centre');
  db.prepare('INSERT INTO device_group_members (device_id, group_id) VALUES (?, ?)').run(peer, f.both);
  for (const id of [f.a, f.b, peer]) rooms.set(id, new Set(['sock']));
  pushes.length = 0;
  // ws/deviceSocket.js attaches buildPlaylistPayload when the socket server starts; this process
  // has none, so stand in for it the same way.
  const sock = require('../ws/deviceSocket');
  const had = sock.buildPlaylistPayload;
  sock.buildPlaylistPayload = (id) => ({ device_id: id });
  let r;
  try { r = await swap(f.a, f.b); } finally { sock.buildPlaylistPayload = had; }
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const got = new Set(pushes.filter((p) => p.ev === 'device:playlist-update').map((p) => p.id));
  for (const id of [f.a, f.b, peer]) assert.ok(got.has(id), `pushed to ${id}`);
  for (const id of [f.a, f.b]) {
    const log = row("SELECT workspace_id, details FROM activity_log WHERE action = 'device.config_swap' AND device_id = ? ORDER BY id DESC LIMIT 1", id);
    assert.ok(log, `activity for ${id}`);
    assert.equal(log.workspace_id, WS);
    const d = JSON.parse(log.details);
    assert.equal(d.from_device_id, f.a); assert.equal(d.to_device_id, f.b);
  }
});

test('notify pushes through queueOrEmitPlaylistUpdate and sends each screen its own power schedule', () => {
  const a = mkDevice('N1'); const b = mkDevice('N2');
  const emitted = []; const delivered = [];
  const fake = { of: () => ({ adapter: { rooms: new Map([[a, new Set(['s'])], [b, new Set(['s'])]]) }, to: (id) => ({ emit: (ev) => emitted.push([id, ev]) }) }) };
  lib.notify(fake, db, new Set([a, b]), [a, b], { buildPayload: (id) => ({ id }), deliverCommand: (ns, d, type) => delivered.push([d.id, type]) });
  assert.deepEqual(emitted.map((e) => e[0]).sort(), [a, b].sort());
  assert.deepEqual(delivered.sort(), [[a, 'set_power_schedule'], [b, 'set_power_schedule']].sort());
});
