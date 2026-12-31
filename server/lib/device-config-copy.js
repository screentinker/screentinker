'use strict';

/*
 * #980: copy one screen's configuration onto another, or swap two screens' configurations.
 *
 * The use case: facilities take a hall's screens down to paint, and remount them in the wrong
 * places. The admin runs "Identify all screens", walks past each panel, opens its page from the
 * QR (dashboard or the Manager app) and swaps its configuration with the screen that belongs
 * there. So "configuration" here means WHAT A POSITION IS: its name and location, what it plays,
 * how it is drawn, its schedules, its groups, and (swap only) its seat on a video wall. What the
 * PANEL is (hardware, credentials, what it reports) never moves.
 *
 * ⚠️ ALLOWLIST, NOT A DENYLIST. Only the columns and rows named in COPY_COLUMNS / ROW_TABLES are
 * ever read from one screen and written to the other. Every other devices column is listed in
 * NEVER_COPY with the reason, and test/device-config-copy.test.js fails when a devices column is in
 * neither list, so a new column has to be classified before it ships. A column added at runtime
 * by a migration this file has not heard of is simply not copied.
 *
 * Rules:
 *   - Same workspace only. Groups, walls, schedules, triggers and playlists are workspace-scoped,
 *     so a cross-workspace copy would either point a screen at another store's rows or need the
 *     whole "bring its playlist" machinery of a workspace move (lib/device-move.js). To get a
 *     screen into another workspace, move it first, then copy or swap there.
 *   - The caller must be able to EDIT both screens (the same check PUT /api/devices/:id runs:
 *     workspace member who is not a viewer, or an org/platform admin acting in it). API tokens
 *     need the `full` scope (it rewrites schedules and trigger targets as well).
 *   - One transaction, run inside the corporate membership guard (assertNoMandateLoss): a swap
 *     that changes which head office playlist a screen plays needs an org admin, exactly like
 *     dragging it between groups by hand. Head office's own rows that name a screen (a device
 *     mandate, an emergency scope, slot content) are head office's and are not rewritten here.
 *   - A display-link mirror plays what its original plays, so it is refused as either side.
 *   - Copy SHARES ids (the same playlist, layout and default content); it never duplicates media.
 *
 * Walls (swap only): a wall seat (grid cell, rotation, canvas rect) describes a position on the
 * wall, not the panel in it, so swapping the seat is exactly what a remounted wall panel needs.
 * Both screens on one wall exchange cells; on two walls they exchange walls and cells; if only one
 * is on a wall, the other takes its seat and the first leaves the wall. A wall or sync group
 * leader role swaps with the position too. Copy never touches walls: a seat holds one screen.
 */

const crypto = require('crypto');

/* What a field looks like in the preview: plain text, a list of labels, an on/off flag, a
 * reference to a named row (resolved to its name), a preload stage (lib/preload-mode.js, shown
 * translated, null as Standard), or hidden (copied, never shown). */
const COPY_COLUMNS = Object.freeze({
  // Where the screen is and what people call it: the position's identity, so it swaps.
  label: { name: 'text', notes: 'text', tags: 'list', location_label: 'text', latitude: 'text', longitude: 'text' },
  // What it plays. Same workspace, so every id stays valid.
  content: {
    playlist_id: 'playlist', playlist_source: 'hidden', layout_id: 'layout', default_content_id: 'content',
    // The scheduler's current pick; travels with the schedules so nothing flickers before its next tick.
    scheduled_playlist_id: 'hidden', scheduled_layout_id: 'hidden',
  },
  // How it is drawn: the mount decides orientation, the room decides colours and reading distance.
  display: {
    orientation: 'text', background_color: 'text', timezone: 'text', native_video: 'bool', preload_mode: 'preload',
    a11y_viewing_distance_m: 'text', a11y_screen_diagonal_in: 'text',
  },
  // Per-position behaviour set from the dashboard.
  behaviour: { reboot_schedule: 'text', live_video_enabled: 'bool', preview_mode: 'text', remote_enabled: 'bool', screen_share_guest: 'bool', screen_share_multi: 'bool' },
  // Swap only, with the seat row below.
  wall: { wall_id: 'hidden' },
});

/*
 * Rows in other tables that belong to the screen. owner = the column naming the device; id = how
 * the row's own key is regenerated on a copy ('text' = new uuid, 'int' = autoincrement, null = the
 * owner column is part of the key). swapOnly rows are moved by a swap and never duplicated by a copy.
 */
const ROW_TABLES = Object.freeze({
  // #1094 zone overrides of the screen itself (what one zone plays there): part of what it plays, so
  // they go with the playlist. Without this a screen imported from another server lost its own zone
  // override when a player took its place (QA pass 7 verify7-2). Its groups' rows stay with the group.
  content: [{ table: 'zone_overrides', owner: 'target_id', where: "target_type = 'device'", id: null }],
  groups: [{ table: 'device_group_members', owner: 'device_id', id: null }],
  schedules: [
    { table: 'schedules', owner: 'device_id', id: 'text' },
    // ⚠️ A power schedule head office's admin set (set_by_org_admin = 1) is head office's: it stays
    // with its screen, is never deleted by a copy and never moved by a swap.
    { table: 'display_power_schedules', owner: 'device_id', id: 'text', where: 'IFNULL(set_by_org_admin, 0) = 0' },
  ],
  behaviour: [
    { table: 'device_languages', owner: 'device_id', id: null },
    // Endpoint headers hold encrypted credentials (API keys): a swap moves the rows, a copy never
    // duplicates a credential onto another screen.
    { table: 'device_endpoints', owner: 'device_id', id: 'text', swapOnly: true },
  ],
  triggers: [{ table: 'trigger_assignments', owner: 'target_id', where: "target_type = 'device'", id: null }],
  wall: [{ table: 'video_wall_devices', owner: 'device_id', id: 'int', swapOnly: true }],
});

/* Settings only a workspace admin may change on their own routes (routes/screen-share.js guest and
 * multi, routes/accessibility.js screens). An editor's copy or swap leaves them as they are. */
const ADMIN_ONLY = new Set(['screen_share_guest', 'screen_share_multi', 'a11y_viewing_distance_m', 'a11y_screen_diagonal_in']);

const CLASSES = Object.freeze(['label', 'content', 'display', 'behaviour', 'groups', 'schedules', 'triggers', 'wall']);
const SWAP_ONLY_CLASSES = new Set(['wall']);

/* Every other devices column, and why it never moves. Classes of reason:
 *   credential  a secret or token of THIS panel (copying it would let one panel act as another)
 *   hardware    what the panel is or reports about itself
 *   state       runtime state the server or the player keeps
 *   ownership   who the screen belongs to (moving it is a workspace move, not a copy)
 *   panel       a setting tied to this panel's hardware or network rather than its position
 */
const NEVER_COPY = Object.freeze({
  id: 'state', user_id: 'ownership', workspace_id: 'ownership', team_id: 'ownership', created_at: 'state', updated_at: 'state',
  pairing_code: 'credential', settings_pin: 'credential', claim_secret: 'credential', device_token: 'credential',
  trigger_secret: 'credential', trigger_clear_all_token: 'credential', local_api_secret: 'credential', enrol_key: 'credential',
  enrol_redeemed: 'credential', view_token_hash: 'credential', view_token_enc: 'credential',
  // View-only access, the local API and the trigger listener are reached at the PANEL's address with
  // the panel's own secret, so their switches stay with the secret they need.
  view_enabled: 'credential', view_cidrs: 'credential', local_api_enabled: 'credential',
  triggers_accept_http: 'panel', triggers_accept_udp: 'panel', trigger_http_port: 'panel', trigger_udp_port: 'panel',
  trigger_multicast_group: 'panel', trigger_status: 'state', trigger_status_at: 'state',
  status: 'state', blocked: 'state', last_heartbeat: 'state', heartbeat_expected_by: 'state', ip_address: 'hardware',
  android_version: 'hardware', app_version: 'hardware', client_type: 'hardware', client_version: 'hardware', platform: 'hardware',
  contract_version: 'hardware', screen_width: 'hardware', screen_height: 'hardware', render_width: 'hardware', render_height: 'hardware',
  screen_profile: 'hardware', led_config: 'hardware', led_state: 'state', led_state_at: 'state',
  reported_timezone: 'hardware', reported_utc: 'hardware', reported_at: 'hardware', reported_orientation: 'hardware', reported_board: 'hardware',
  hardware_model: 'hardware', hardware_serial: 'hardware', hardware_os_version: 'hardware', hardware_edid: 'hardware', output_index: 'hardware',
  capabilities: 'hardware', tier: 'hardware', foreign_device_owner: 'hardware', can_write_settings: 'hardware',
  accessibility_enabled: 'hardware', overlay_granted: 'hardware', capture_mode: 'hardware', wifi_mode: 'hardware', power_source: 'hardware',
  preload_effective: 'hardware',   // what the player reports it does, not a setting
  // #1174: which video codecs this panel's decoder lacks, as reported (hardware), and the operator's
  // switch for it, which is about this panel's decoder rather than where it hangs (panel).
  missing_video_codecs: 'hardware', h264_copies: 'panel',
  // #1281: which web engine this PC's player uses is about this PC (its WebView2 runtime), not the spot.
  webview2: 'panel',
  media_volume: 'hardware', system_brightness: 'hardware', window_brightness: 'hardware', screen_off_timeout_ms: 'hardware',
  presence_sensor: 'hardware',   // what is wired to this player's own pins, as it reports it
  mirror_of: 'hardware', mirror_fingerprint: 'hardware', mirror_location: 'hardware', attached_node_id: 'state',
  offline_reason: 'state', offline_reason_at: 'state', offline_detail: 'state', offline_alert_heartbeat: 'state',
  offline_cache: 'state', offline_cache_at: 'state', reboot_last_date: 'state', sort_order: 'state',
  ota_status: 'state', ota_target_version: 'state', ota_attempts: 'state', ota_updated_at: 'state', ota_failure: 'state', ota_failure_version: 'state', ota_failure_at: 'state', ota_channel_served: 'state',
  os_health: 'state', os_health_at: 'state', os_update_last_date: 'state',
  // The OS update policy is about THIS panel's operating system, so it stays with the hardware.
  os_update_policy: 'panel', os_update_time: 'panel',
  ota_enabled: 'panel', ota_beta: 'panel', ignore_battery: 'panel', storage_direct_fetch: 'panel', audience_enabled: 'panel',
  // Only a workspace admin may switch the terminal (routes/devices.js), and a copy is open to editors.
  terminal_enabled: 'panel',
});

/* Tables deliberately NOT moved, for the docs and the preview notes. */
const NOT_MOVED = Object.freeze({
  device_wifi_networks: 'Wi-Fi passwords stay with the panel that uses them; a swapped list could strand a panel off its network',
  energy_device_settings: 'wattage describes the panel, not where it hangs',
  corporate: "head office's rows that name a screen (a device mandate, an emergency scope, slot content, an org admin's power schedule) belong to head office",
  site_cache_assignments: 'a site cache serves the LAN a panel is on; reassign it on the Site caches page if a panel moved sites',
  'experiment_units.device_ids': "an A/B test's locations are part of the test's design and its results; changing them mid-test would mix two locations' numbers",
});

/* The only tables this module ever names in SQL text: the ROW_TABLES above plus the three it
 * updates directly. Every dynamic statement below checks its table here first. */
const KNOWN_TABLES = new Set([...Object.values(ROW_TABLES).flat().map((s) => s.table), 'devices', 'device_groups', 'video_walls']);
const IDENT = /^[a-z_][a-z0-9_]*$/;
function known(table) {
  if (!KNOWN_TABLES.has(table)) throw new Error(`device-config-copy: unexpected table ${table}`);
  return table;
}
function ident(col) {
  if (!IDENT.test(String(col))) throw new Error(`device-config-copy: unexpected column ${col}`);
  return col;
}

function columnsOf(db, table) {
  known(table);
  // security-ok(sql-dynamic): table checked against KNOWN_TABLES (fixed ROW_TABLES keys) just above
  try { return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name); } catch (_) { return []; }
}

/** The devices columns a class copies, limited to those this schema has. */
function columnsFor(db, cls) {
  const have = new Set(columnsOf(db, 'devices'));
  return Object.keys(COPY_COLUMNS[cls] || {}).filter((c) => have.has(c));
}

/** The columns this caller may write: admin-only settings drop out for a non-admin. */
function writableColumns(db, cls, v) {
  return columnsFor(db, cls).filter((c) => v.isAdmin || !ADMIN_ONLY.has(c));
}

/*
 * A screen holds one power schedule (unique index), and one set by head office's admin stays with
 * its screen. So when a screen this change writes (or, on a swap, either screen) has head office's
 * power schedule, power schedules are left as they are for both, and the preview says so.
 */
function hqPowerKept(db, v) {
  const ids = v.mode === 'swap' ? [v.from.id, v.to.id] : [v.to.id];
  try {
    return ids.filter((id) => db.prepare('SELECT 1 FROM display_power_schedules WHERE device_id = ? AND set_by_org_admin = 1').get(id));
  } catch (_) { return []; }
}

/** A refusal raised inside the transaction (rolls it back); the route answers it as JSON. */
class ConfigCopyRefusal extends Error {
  constructor(status, code, message) { super(message); this.name = 'ConfigCopyRefusal'; this.status = status; this.code = code; }
}

function applicableClasses(mode) {
  return CLASSES.filter((c) => mode === 'swap' || !SWAP_ONLY_CLASSES.has(c));
}

function rowsOf(db, spec, deviceId) {
  if (!columnsOf(db, spec.table).length) return [];
  // security-ok(sql-dynamic): table, owner column and filter all come from the frozen ROW_TABLES const
  return db.prepare(`SELECT * FROM ${spec.table} WHERE ${spec.owner} = ?${spec.where ? ` AND ${spec.where}` : ''}`)
    .all(deviceId).map((r) => ({ ...r }));
}

function insertRow(db, table, row) {
  known(table);
  const cols = Object.keys(row).map(ident);
  // security-ok(sql-dynamic): table from KNOWN_TABLES; columns are that table's own PRAGMA names (rows read with SELECT *), checked as identifiers
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c]));
}

function deleteRows(db, spec, deviceId) {
  if (!columnsOf(db, spec.table).length) return 0;
  // security-ok(sql-dynamic): table, owner column and filter all come from the frozen ROW_TABLES const
  return db.prepare(`DELETE FROM ${spec.table} WHERE ${spec.owner} = ?${spec.where ? ` AND ${spec.where}` : ''}`).run(deviceId).changes;
}

/* ── Validation ─────────────────────────────────────────────────────────────────────────────── */

function refuse(status, code, error) { return { status, code, error }; }

/**
 * Validate a request. body: { from_device_id, to_device_id, mode: 'copy' | 'swap', classes? }.
 * Copy writes FROM onto TO; swap exchanges them. Returns { from, to, mode, classes, workspace }
 * or { status, code, error }.
 */
function validate(db, req, body) {
  const b = body || {};
  const mode = b.mode === 'swap' ? 'swap' : (b.mode === 'copy' ? 'copy' : null);
  if (!mode) return refuse(400, 'CONFIG_COPY_MODE', 'mode must be "copy" or "swap"');
  const fromId = b.from_device_id ? String(b.from_device_id) : '';
  const toId = b.to_device_id ? String(b.to_device_id) : '';
  if (!fromId || !toId) return refuse(400, 'CONFIG_COPY_DEVICES', 'from_device_id and to_device_id are required');
  if (fromId === toId) return refuse(400, 'CONFIG_COPY_SAME', 'Pick two different screens');
  let classes = applicableClasses(mode);
  if (b.classes !== undefined && b.classes !== null) {
    const asked = Array.isArray(b.classes) ? b.classes.map(String) : String(b.classes).split(',').filter(Boolean);
    const bad = asked.filter((c) => !CLASSES.includes(c));
    if (bad.length) return refuse(400, 'CONFIG_COPY_CLASSES', `Unknown configuration part: ${bad.join(', ')}`);
    if (mode === 'copy' && asked.some((c) => SWAP_ONLY_CLASSES.has(c))) {
      return refuse(400, 'CONFIG_COPY_WALL', 'A wall position holds one screen, so it can be swapped but not copied');
    }
    classes = CLASSES.filter((c) => asked.includes(c));
    if (!classes.length) return refuse(400, 'CONFIG_COPY_CLASSES', 'Choose at least one part of the configuration');
  }
  const { resourceAccess } = require('./tenancy');
  const guard = require('./corporate/guard');
  const devices = [];
  let workspace = null;
  for (const id of [fromId, toId]) {
    const d = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
    const ws = d && d.workspace_id && db.prepare('SELECT * FROM workspaces WHERE id = ?').get(d.workspace_id);
    const ctx = ws && resourceAccess(req, ws);
    // Same gate as PUT /api/devices/:id (checkDeviceOwnership): a screen the caller cannot reach (or
    // one in no workspace) is "not found" like an unknown id (#1040); a viewer is refused.
    if (!ctx) return refuse(404, 'CONFIG_COPY_NOT_FOUND', 'Screen not found');
    if (!ctx.actingAs && ctx.workspaceRole === 'workspace_viewer') return refuse(403, 'CONFIG_COPY_READ_ONLY', 'Read-only access');
    devices.push({ ...d });
    if (!workspace) workspace = ws;
  }
  const [from, to] = devices;
  if (from.workspace_id !== to.workspace_id) {
    return refuse(400, 'CONFIG_COPY_OTHER_WORKSPACE',
      'Both screens must be in the same workspace. Move one of them to this workspace first, then copy or swap.');
  }
  // Copied from another server (scale-out): its screens are managed on their home server.
  if (guard.isReplicatedWorkspace(db, from.workspace_id)) {
    return refuse(409, 'CONFIG_COPY_REPLICATED', `"${workspace.name}" is shared with another server, so its screens are managed there`);
  }
  for (const d of devices) {
    if (d.mirror_of) return refuse(400, 'CONFIG_COPY_MIRROR', `"${d.name}" mirrors another screen and plays what it plays, so it has no configuration of its own to copy or swap`);
  }
  const { canAdminWorkspace } = require('./permissions');
  const isAdmin = !!canAdminWorkspace(db, req.user, workspace);
  return { from, to, mode, classes, workspace, isAdmin };
}

/* ── Preview ────────────────────────────────────────────────────────────────────────────────── */

function nameOf(db, kind, id) {
  if (!id) return null;
  try {
    let r = null;
    if (kind === 'playlist') r = db.prepare('SELECT name FROM playlists WHERE id = ?').get(id);
    else if (kind === 'layout') r = db.prepare('SELECT name FROM layouts WHERE id = ?').get(id);
    else if (kind === 'content') r = db.prepare('SELECT filename AS name FROM content WHERE id = ?').get(id);
    return r ? r.name : null;
  } catch (_) { return null; }
}

function displayValue(db, kind, v) {
  if (kind === 'list') {
    try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a.map(String) : []; } catch (_) { return []; }
  }
  if (kind === 'bool') return !!v;
  if (kind === 'playlist' || kind === 'layout' || kind === 'content') return v ? (nameOf(db, kind, v) || String(v)) : null;
  if (v === null || v === undefined || v === '') return null;
  return String(v);
}

/* Each row class as a list of short labels (names), for the preview. */
function rowSummary(db, cls, device) {
  const id = device.id;
  const safe = (fn) => { try { return fn(); } catch (_) { return []; } };
  switch (cls) {
    case 'content':
      // The screen's own zone overrides, "Zone: playlist" (verify7-2).
      return safe(() => db.prepare(`SELECT z.name AS zone_name, p.name AS playlist_name FROM zone_overrides o
        LEFT JOIN layout_zones z ON z.id = o.zone_id LEFT JOIN playlists p ON p.id = o.playlist_id
        WHERE o.target_type = 'device' AND o.target_id = ? ORDER BY z.name`).all(id).map((r) => `${r.zone_name || ''}: ${r.playlist_name || ''}`));
    case 'groups':
      return safe(() => db.prepare(`SELECT g.name FROM device_group_members m JOIN device_groups g ON g.id = m.group_id
        WHERE m.device_id = ? ORDER BY g.name`).all(id).map((r) => r.name));
    case 'schedules':
      return [
        ...safe(() => db.prepare('SELECT title FROM schedules WHERE device_id = ? ORDER BY start_time').all(id).map((r) => ({ kind: 'schedule', name: r.title || '' }))),
        ...safe(() => db.prepare('SELECT name FROM display_power_schedules WHERE device_id = ? AND IFNULL(set_by_org_admin, 0) = 0 ORDER BY name').all(id).map((r) => ({ kind: 'power', name: r.name || '' }))),
      ];
    case 'behaviour':
      return [
        ...safe(() => db.prepare('SELECT mode, langs FROM device_languages WHERE device_id = ?').all(id).map((r) => ({ kind: 'languages', name: `${r.mode}: ${(() => { try { return JSON.parse(r.langs).join(', '); } catch (_) { return ''; } })()}` }))),
        ...safe(() => db.prepare('SELECT name FROM device_endpoints WHERE device_id = ? ORDER BY name').all(id).map((r) => ({ kind: 'endpoint', name: r.name }))),
      ];
    case 'triggers':
      return safe(() => db.prepare(`SELECT t.name FROM trigger_assignments a JOIN triggers t ON t.id = a.trigger_id
        WHERE a.target_type = 'device' AND a.target_id = ? ORDER BY t.name`).all(id).map((r) => r.name));
    case 'wall':
      return safe(() => db.prepare(`SELECT w.name, s.grid_row, s.grid_col FROM video_wall_devices s JOIN video_walls w ON w.id = s.wall_id
        WHERE s.device_id = ?`).all(id).map((r) => ({ kind: 'wall_seat', name: r.name, row: r.grid_row + 1, col: r.grid_col + 1 })));
    default: return [];
  }
}

const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What a copy or swap would change, per class. Each field is { key, kind, from, to, same }: `from`
 * is the FROM screen's value and `to` the TO screen's, as they are now. A copy makes `to` equal
 * `from`; a swap exchanges them. Endpoints (swap only) are left out of a copy's behaviour list.
 */
function preview(db, v, req) {
  const { from, to, mode } = v;
  const classes = [];
  for (const cls of applicableClasses(mode)) {
    const fields = [];
    for (const col of columnsFor(db, cls)) {
      const kind = COPY_COLUMNS[cls][col];
      if (kind === 'hidden') continue;
      const a = displayValue(db, kind, from[col]);
      const b = displayValue(db, kind, to[col]);
      // A workspace admin's setting: shown, but an editor's change leaves it alone.
      const locked = ADMIN_ONLY.has(col) && !v.isAdmin;
      fields.push({ key: col, kind, from: a, to: b, same: locked || sameValue(a, b), ...(locked && !sameValue(a, b) ? { admin_only: true } : {}) });
    }
    if (ROW_TABLES[cls]) {
      const keep = (list) => (mode === 'copy' ? list.filter((x) => !(x && x.kind === 'endpoint')) : list);
      const a = keep(rowSummary(db, cls, from));
      const b = keep(rowSummary(db, cls, to));
      fields.push({ key: `rows.${cls}`, kind: 'rows', from: a, to: b, same: sameValue(a, b) });
    }
    classes.push({ key: cls, selected: v.classes.includes(cls), changes: fields.filter((f) => !f.same).length, fields });
  }
  const notes = [];
  if (mode === 'copy') {
    notes.push('copy_shares');
    if (rowSummary(db, 'behaviour', from).some((x) => x.kind === 'endpoint')) notes.push('copy_no_endpoints');
    if (rowSummary(db, 'wall', from).length || rowSummary(db, 'wall', to).length) notes.push('copy_no_wall');
  }
  const corp = headOfficeOf(db, [from, to]);
  if (corp.length) notes.push('head_office');
  if (classes.some((c) => c.fields.some((f) => f.admin_only))) notes.push('admin_only');
  if (hqPowerKept(db, v).length) notes.push('hq_power_kept');
  const dry = dryRun(db, v, req);
  // Dynamic groups follow their rules: say where the screens really end up when that differs.
  const groups = classes.find((c) => c.key === 'groups');
  if (groups && !dry.problem) {
    const f = groups.fields.find((x) => x.key === 'rows.groups');
    const intended = mode === 'swap' ? { from: f.to, to: f.from } : { from: f.from, to: v.classes.includes('groups') ? f.from : f.to };
    if (!sameValue(dry.groups, intended)) { f.result = dry.groups; notes.push('groups_follow_rules'); }
  }
  return {
    mode,
    from: { id: from.id, name: from.name },
    to: { id: to.id, name: to.name },
    classes,
    notes,
    head_office: corp,
    problem: dry.problem,
  };
}

/** The refusal text when a change would move a screen onto or off head office's playlist. */
function membershipText(v) {
  return ({ name }) => `This ${v.mode === 'swap' ? 'swap' : 'copy'} would change what a screen plays (head office's "${name || ''}"). Ask your organization admin to do it.`;
}

/**
 * Run the real change in a transaction that is always rolled back: what the screens' groups end up
 * as, and the first refusal (a wall/group conflict, or a head office rule this caller may not
 * change), so the dialog can say so before anyone confirms.
 */
function dryRun(db, v, req) {
  const ROLLBACK = new Error('config-copy-preview-rollback');
  const out = { groups: null, problem: null };
  try {
    db.transaction(() => {
      try {
        if (req) {
          const guard = require('./corporate/guard');
          corporateChecks(db, req, v);
          guard.assertNoMandateLoss(req, [v.from.id, v.to.id], () => applyChange(db, v), membershipText(v), { dryRun: true });
          req.corpMembershipImpact = null;
        } else applyChange(db, v);
        out.groups = { from: rowSummary(db, 'groups', v.from), to: rowSummary(db, 'groups', v.to) };
      } catch (e) {
        if (e && (e.name === 'ConfigCopyRefusal' || e.name === 'CorporateError')) out.problem = { code: e.code, error: e.message };
        else throw e;
      }
      throw ROLLBACK;
    })();
  } catch (e) { if (e !== ROLLBACK) throw e; }
  return out;
}

/* Rows of a table as comparable content (no ids, owner or timestamps). */
function rowContent(db, spec, deviceId) {
  return JSON.stringify(rowsOf(db, spec, deviceId).map((r) => {
    const o = { ...r };
    for (const k of ['id', spec.owner, 'created_at', 'updated_at']) delete o[k];
    return o;
  }).map((o) => JSON.stringify(o)).sort());
}

/**
 * The head office checks the per-field routes make, for each screen this change writes:
 *   - its own playlist, layout or default content on a mandated screen: CORPORATE_OVERRIDE, as
 *     PUT /api/devices/:id refuses a layout change there;
 *   - its content schedules on a mandated screen: CORPORATE_SCHEDULE, as routes/schedules.js;
 *   - its store power schedules on a mandated screen: CORPORATE_DEVICE_CONTROL, as
 *     routes/display-power-schedules.js.
 * Org admins pass (the guard decides). Throws the guard's CorporateError.
 */
function corporateChecks(db, req, v) {
  const guard = require('./corporate/guard');
  const { from, to, mode, classes } = v;
  const pairs = mode === 'swap' ? [[from, to], [to, from]] : [[to, from]];   // [screen written, its new source]
  const contentCols = classes.includes('content') ? columnsFor(db, 'content') : [];
  const sched = ROW_TABLES.schedules;
  for (const [target, src] of pairs) {
    if (contentCols.some((c) => (target[c] ?? null) !== (src[c] ?? null))) guard.assertNotMandated(req, target.id);
    if (classes.includes('schedules')) {
      if (rowContent(db, sched[0], target.id) !== rowContent(db, sched[0], src.id)) {
        guard.assertNotMandated(req, target.id, { storeCode: 'CORPORATE_SCHEDULE', authorCode: 'CORPORATE_SCHEDULE' });
      }
      if (!hqPowerKept(db, v).length && rowContent(db, sched[1], target.id) !== rowContent(db, sched[1], src.id)) {
        guard.assertDeviceRouteControl(req, target.id, 'set a power schedule on it');
      }
    }
  }
}

/* Screens head office drives (a device or group mandate): their own playlist is stored but head
 * office's keeps playing, and head office's rows naming the screen stay with it. */
function headOfficeOf(db, devices) {
  const out = [];
  try {
    const resolve = require('./corporate/resolve');
    for (const d of devices) {
      const m = resolve.mandateFor(db, d.id);
      if (m) out.push({ device_id: d.id, name: d.name });
    }
  } catch (_) { /* no corporate machinery */ }
  return out;
}

/* ── Apply ──────────────────────────────────────────────────────────────────────────────────── */

function deviceUpdate(db, deviceId, values) {
  const cols = Object.keys(values).map(ident);
  if (!cols.length) return;
  db.prepare(`UPDATE devices SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = strftime('%s','now') WHERE id = ?`)
    .run(...cols.map((c) => values[c]), deviceId);
}

function pick(row, cols) {
  const o = {};
  for (const c of cols) o[c] = row[c] === undefined ? null : row[c];
  return o;
}

function copyRows(db, spec, fromId, toId) {
  const rows = rowsOf(db, spec, fromId);
  deleteRows(db, spec, toId);
  for (const r of rows) {
    const row = { ...r, [spec.owner]: toId };
    if (spec.id === 'text') row.id = crypto.randomUUID();
    if (spec.id === 'int') delete row.id;
    insertRow(db, spec.table, row);
  }
  return rows.length;
}

function swapRows(db, spec, aId, bId) {
  const a = rowsOf(db, spec, aId);
  const b = rowsOf(db, spec, bId);
  deleteRows(db, spec, aId);
  deleteRows(db, spec, bId);
  // Ids are kept: the rows are the same rows, now on the other screen. Nothing references them
  // with a cascade (schema checked in the tests), so delete + insert is a move.
  for (const r of a) insertRow(db, spec.table, { ...r, [spec.owner]: bId });
  for (const r of b) insertRow(db, spec.table, { ...r, [spec.owner]: aId });
  return a.length + b.length;
}

function swapLeader(db, table, aId, bId, workspaceId) {
  if (!columnsOf(db, table).includes('leader_device_id')) return;
  // security-ok(sql-dynamic): table checked against KNOWN_TABLES by columnsOf (device_groups or video_walls)
  db.prepare(`UPDATE ${table} SET leader_device_id = CASE leader_device_id WHEN ? THEN ? ELSE ? END
      WHERE leader_device_id IN (?, ?) AND workspace_id IS ?`).run(aId, bId, aId, aId, bId, workspaceId);
}

/**
 * Write it, in one transaction (the route runs it inside the corporate guard's, so it nests).
 * Returns { classes, rows }: the parts applied and how many rows each table moved or copied, for
 * the activity log.
 */
function applyChange(db, v) {
  const { from, to, mode, classes } = v;
  const run = () => {
    const fresh = (id) => ({ ...db.prepare('SELECT * FROM devices WHERE id = ?').get(id) });
    const a = fresh(from.id);
    const b = fresh(to.id);
    const cols = [];
    for (const cls of classes) cols.push(...writableColumns(db, cls, v));
    const resetsReboot = cols.includes('reboot_schedule') && columnsOf(db, 'devices').includes('reboot_last_date');
    if (mode === 'copy') {
      const values = pick(a, cols);
      if (resetsReboot && values.reboot_schedule !== b.reboot_schedule) values.reboot_last_date = null;
      deviceUpdate(db, b.id, values);
    } else {
      const toB = pick(a, cols);
      const toA = pick(b, cols);
      if (resetsReboot) { toA.reboot_last_date = null; toB.reboot_last_date = null; }
      deviceUpdate(db, a.id, toA);
      deviceUpdate(db, b.id, toB);
    }
    const rows = {};
    for (const cls of classes) {
      for (const spec of ROW_TABLES[cls] || []) {
        if (mode === 'copy' && spec.swapOnly) continue;
        if (spec.table === 'display_power_schedules' && hqPowerKept(db, v).length) { rows[spec.table] = 0; continue; }
        rows[spec.table] = mode === 'copy' ? copyRows(db, spec, a.id, b.id) : swapRows(db, spec, a.id, b.id);
      }
    }
    if (classes.includes('groups')) {
      if (mode === 'swap') swapLeader(db, 'device_groups', a.id, b.id, a.workspace_id);
      else {
        // A copy replaced the target's memberships: it stops leading any group it left.
        db.prepare(`UPDATE device_groups SET leader_device_id = NULL WHERE leader_device_id = ?
            AND id NOT IN (SELECT group_id FROM device_group_members WHERE device_id = ?)`).run(b.id, b.id);
      }
      if (!classes.includes('content')) {
        // Same as leaving a group by hand: a legacy copy of the old group's playlist must not outlive it.
        const { clearInheritedCopy } = require('./resolve-device-playlist');
        for (const id of mode === 'swap' ? [a.id, b.id] : [b.id]) clearInheritedCopy(id);
      }
    }
    if (classes.includes('wall') && mode === 'swap') swapLeader(db, 'video_walls', a.id, b.id, a.workspace_id);
    const written = mode === 'swap' ? [a, b] : [b];
    // Walls and groups exclude each other (routes/video-walls.js). A change that would leave a screen
    // on a wall AND in a group is refused, never silently resolved by dropping its groups: that is
    // a swap with "Video wall position" but not "Groups" (or the reverse) between a wall panel and a
    // grouped screen, or a copy of groups onto a wall panel.
    for (const d of written) {
      if (!db.prepare('SELECT 1 FROM video_wall_devices WHERE device_id = ?').get(d.id)) continue;
      if (!db.prepare('SELECT 1 FROM device_group_members WHERE device_id = ?').get(d.id)) continue;
      throw new ConfigCopyRefusal(409, 'CONFIG_COPY_WALL_GROUPS',
        `"${d.name}" would end up on a video wall and in a group, and a screen on a wall cannot be in a group. `
        + (mode === 'swap' ? 'Swap "Groups" and "Video wall position" together.' : 'Untick "Groups" to copy the rest.'));
    }
    // Dynamic groups follow the new tags, names and time zones (and a wall seat) here, inside the
    // same transaction and the same corporate guard as everything else, exactly as PUT does.
    const groupRules = require('./device-group-rules');
    const ops = [];
    for (const d of written) ops.push(...groupRules.planDevice(db, d.id));
    if (ops.length) groupRules.applyOps(db, ops);
    return { classes, rows, groupOps: ops };
  };
  return db.inTransaction ? run() : db.transaction(run)();
}

/**
 * The screens that need a fresh payload afterwards: both screens, plus every other member of a
 * sync group or wall either of them is in (their peer list and leader ride in the payload). The
 * route takes it before AND after the change, so peers a screen just left are pushed too.
 */
function audience(db, ids) {
  const out = new Set(ids);
  const safe = (fn) => { try { return fn(); } catch (_) { return []; } };
  for (const id of ids) {
    for (const r of safe(() => db.prepare(`SELECT m2.device_id FROM device_group_members m JOIN device_groups g ON g.id = m.group_id
        JOIN device_group_members m2 ON m2.group_id = g.id WHERE m.device_id = ? AND g.sync_enabled = 1`).all(id))) out.add(r.device_id);
    for (const r of safe(() => db.prepare(`SELECT s2.device_id FROM video_wall_devices s JOIN video_wall_devices s2 ON s2.wall_id = s.wall_id
        WHERE s.device_id = ?`).all(id))) out.add(r.device_id);
  }
  return out;
}

/**
 * Push the result through the normal paths: a playlist update (or queued one for an offline
 * screen) to every screen in `ids`, and the resolved power schedule to the two screens.
 * opts.buildPayload / opts.deliverCommand are for tests.
 */
function notify(io, db, ids, twoScreens, opts = {}) {
  if (!io) return { pushed: [] };
  const pushed = [];
  try {
    const ns = io.of('/device');
    const commandQueue = require('./command-queue');
    const buildPayload = opts.buildPayload || require('../ws/deviceSocket').buildPlaylistPayload;
    for (const id of ids) {
      // One screen's payload failing to build must not cost the others their update.
      try { commandQueue.queueOrEmitPlaylistUpdate(ns, id, buildPayload); pushed.push(id); } catch (e) { console.warn(`[config-copy] push to ${id} failed: ${e && e.message}`); }
    }
    const deliver = opts.deliverCommand || require('./device-command').deliverCommand;
    const { powerScheduleForDevice } = require('./device-power-schedule');
    for (const id of twoScreens) {
      const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
      if (!device) continue;
      try { deliver(ns, device, 'set_power_schedule', { schedule: powerScheduleForDevice(db, id) }); } catch (_) { /* capability or offline */ }
    }
  } catch (e) { console.warn(`[config-copy] push failed: ${e && e.message}`); }
  return { pushed };
}

module.exports = {
  COPY_COLUMNS, ROW_TABLES, NEVER_COPY, NOT_MOVED, CLASSES, SWAP_ONLY_CLASSES, ADMIN_ONLY,
  validate, preview, applyChange, corporateChecks, membershipText, audience, notify, applicableClasses, columnsFor, ConfigCopyRefusal,
};
