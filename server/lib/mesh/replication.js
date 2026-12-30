'use strict';

/*
 * Scale-out, primary side (docs/scale-out-design.md §3–§4).
 *
 * The primary never writes to a replica, and application code never writes the change log. SQLite
 * TRIGGERS append to `mesh_change_log` on the tables below, and those triggers exist only while an
 * active `up` edge carries the `workspace-replication` grant — created by ensureTriggers() at boot
 * and on edge change, dropped when the last such edge is revoked. A stock install has no triggers,
 * no log and no cost, which is what "cannot tell this exists" (I1) requires.
 *
 * ⚠️ TRIGGERS, NOT INSTRUMENTED HANDLERS. There are ~130 write handlers across 40 route files plus
 * ten inline routes in server.js; a list of call sites would miss one, and the inventory already
 * found three mesh modules that were tested and never called. A trigger cannot be forgotten.
 *
 * ⚠️ THE TWO KINDS OF TABLE. Configuration tables (playlists, content, schedules, layouts…) change
 * when an operator acts and are logged row by row. Volatile state (a device's heartbeat, every play
 * event, telemetry samples) would write a log row per heartbeat per screen — 400 screens is ~1M
 * rows a day — so those are NOT logged. They reach the replica the way they reach a hub today:
 * the existing 60 s `device-summary` / `proof-of-play` envelopes, which the replica applies onto
 * its copied rows (lib/mesh/replica.js). `devices` is logged only for its configuration columns
 * (`AFTER UPDATE OF <list>`), never for the ones a heartbeat touches.
 *
 * ⚠️ THE BLOCKLIST IS THE ONE DELETE-BASED FILTER IN THE MESH. Everything else in lib/mesh builds a
 * projection by adding what the grant allows. Replication is a faithful copy, so it must be "every
 * column except", and that shape ships a secret column added later by default. The guard is
 * test_replication_blocklist_covers_every_secret_column: it walks PRAGMA table_info for every table
 * here and fails if a column whose name looks like a secret is not listed below.
 */

const nowSec = () => Math.floor(Date.now() / 1000);

/** Column names that must never leave the primary, by table. Matched exactly. */
const BLOCKLIST = Object.freeze({
  users: [
    'password_hash', 'totp_secret_enc', 'totp_enabled', 'totp_last_step', 'must_change_password',
    'email_verify_hash', 'email_verify_expires', 'password_reset_hash', 'password_reset_expires',
    // #965: a pending email change (lib/email-change.js). The token works only on the primary.
    'pending_email', 'email_change_hash', 'email_change_expires',
    'stripe_customer_id', 'stripe_subscription_id', 'subscription_status', 'subscription_ends',
    // Trial columns are cleared so the hosted trial sweep on a replica ignores copied users.
    'trial_started', 'trial_plan', 'trial_expired_at', 'trial_ending_email_sent_at',
    'trial_expired_email_sent_at',
  ],
  organizations: ['stripe_customer_id', 'stripe_subscription_id'],
  devices: [
    'device_token', 'enrol_key', 'settings_pin', 'claim_secret', 'trigger_secret',
    'trigger_clear_all_token', 'pairing_code',
    // View-only share link (lib/view-access.js): the hash finds the display, the sealed copy IS it.
    'view_token_hash', 'view_token_enc',
    /*
     * ⚠️ Goal B part 3. Turns an HTTP request from the panel's own LAN into "reload that screen,
     * blank it, change its volume" — so it belongs here for the same reason trigger_secret does,
     * and more firmly: the trigger secret can only show what the workspace already assigned to
     * that screen, while this one can stop the screen showing anything at all.
     *
     * The FLAG replicates and the SECRET does not, deliberately. A replica showing "the control
     * door is open on this screen" is the truth an operator needs; a replica holding the key to it
     * multiplies the number of places one compromise is enough. A replica cannot serve the panel
     * anyway — the panel is told its secret by the node it is attached to.
     *
     * Caught by test_replication_blocklist_covers_every_secret_column, which is what that guard is
     * for: the column was added, the feature was green everywhere, and the secret would have
     * shipped to every replica by omission.
     */
    'local_api_secret',
  ],
  triggers: ['match_token', 'clear_token'],
  // An ONVIF camera's password (routes/onvif.js). ONVIF calls are made by the primary the dashboard
  // talks to; a replica only serves the stream URL to screens, which it already has.
  content: ['onvif_secret'],
  /*
   * An Immich album sync's API key (lib/immich.js). cloud_folders is not in TABLES today (syncs run
   * on the primary); listed so the key stays behind if the table is ever replicated, and so trust
   * exports (lib/trust/export.js reads this list too) drop it by name as well as by pattern.
   */
  cloud_folders: ['api_key_enc'],
  /*
   * #993: an organization's identity provider secrets: the OIDC client secret and the LDAP service
   * account's password. org_sso_providers is not in TABLES (sign-in runs on the primary); listed so
   * both stay behind if it ever is, and so trust exports drop them by name as well as by pattern.
   */
  org_sso_providers: ['client_secret_enc', 'ldap_bind_password_enc'],
  /*
   * ⚠️ Not a secret — a BELT. A slot placement references corporate_slots, which is not replicated
   * (corporate state does not travel in v1), so a copied row carrying one would violate the foreign
   * key on the replica. The HQ workspace cannot be shared at all (lib/corporate/guard.js
   * workspaceHasCorporateState); this keeps a row written by any other path from breaking apply.
   */
  playlist_items: ['slot_id'],
});

/**
 * What a column name looks like when it holds a secret. The schema test walks every replicated
 * table with this regex and fails on a matching column that is not on the BLOCKLIST or on
 * NOT_A_SECRET, so a new secret column cannot ship by omission.
 *
 * ⚠️ Shared with the MCP layer, which uses it to keep credentials out of a model's context. It lives
 * in lib/secret-names.js so the two cannot drift: a pattern that catches a new secret for a replica
 * and misses it for an agent is worse than either copy alone.
 */
const { SECRET_NAME_RE } = require('../secret-names');
/** Columns the regex catches that are NOT secrets, each with the reason. */
const NOT_A_SECRET = Object.freeze({
  'revisions.state_hash': 'content fingerprint of the revision body, not a credential',
  // 3.0: a counter, not a credential. It SHOULD reach a replica: that is what makes a password change
  // on the primary end sessions there too (middleware/auth.js compares the JWT's tv against it).
  'users.token_version': 'session revocation counter (an integer), not a credential',
  // #940: sha256 of an image URL that already sits in data_sources.cached_data, used as a lookup key.
  'data_source_image_fields.url_hash': 'sha256 of an image URL from the source\'s data, a lookup key, not a credential',
});

/*
 * JSON config columns (data_sources.config, widgets.config, kiosk_pages.config, alert_configs.config)
 * hold operator-entered settings; plugin secret fields inside them are encrypted with a key derived
 * from JWT_SECRET — which a replica SHARES. So the ciphertext is scrubbed out of every JSON object
 * before it leaves: any key whose value carries the secretbox prefix, or whose name looks like a
 * secret, is dropped. The replica renders the widget from cached_data; it never fetches.
 */
const ENC_VALUE_RE = /^enc:v1:/;
const SECRET_KEY_RE = /(?:^|[_-])(?:token|secret|password|passwd|api[_-]?key|apikey|auth|authorization|bearer|credential|access[_-]?key)(?:$|[_-])|^(?:token|secret|password|apikey|authorization|bearer)$/i;

/*
 * Keys the name pattern catches that hold a SETTING, not a credential (QA verify6-7: a REST source's
 * auth_type 'none' made every no-auth source count as "credentials removed" on export). Kept only
 * while the value is a plain word such as none, bearer, header or basic; anything else under the
 * name is still dropped. auth_header and auth_username stay dropped: they go with a secret.
 */
const SETTING_KEYS = Object.freeze({ auth_type: /^[a-z][a-z0-9_-]{0,31}$/i });
// A secret-named key with nothing in it ('' or null) hides nothing, so it is left as it is and does
// not mark the config as scrubbed. Any other value (a string, a number, an object) is dropped.
const emptyValue = (v) => v === '' || v === null;
const isSecretKey = (k, v) => {
  if (!SECRET_KEY_RE.test(k) || emptyValue(v)) return false;
  const setting = Object.prototype.hasOwnProperty.call(SETTING_KEYS, k) ? SETTING_KEYS[k] : null;
  return !(setting && typeof v === 'string' && setting.test(v));
};

/*
 * QA pass 7 verify7-6: a secret can sit in a URL too: a query such as "?api_key=...", a fragment
 * such as "#access_token=...", or a "user:pass@" before the host. With { urls: true } every string value
 * that is an http(s) or ws(s) URL loses the value of each query or fragment parameter whose name
 * looks like a secret (the list below, or the key-name rule above), and its user:password, so the
 * config counts as scrubbed. The parameter stays with an empty value ("?api_key="), which shows the
 * operator where the key goes; a URL with nothing secret in it is left exactly as it was.
 *
 * Only data source configs are scrubbed this way (URL_SCRUB_TABLES): a replica never fetches a
 * copied source (lib/data-sources/service.js), so nothing there needs the key. A widget's or kiosk
 * page's URL is opened by the screen itself, and a replica serving it must keep it working.
 */
const URL_SECRET_PARAMS = new Set(['api_key', 'apikey', 'api-key', 'key', 'token', 'access_token', 'secret', 'password', 'sig', 'signature', 'auth']);
const URL_VALUE_RE = /^(?:https?|wss?):\/\//i;
const URL_SCRUB_TABLES = new Set(['data_sources']);
const secretParam = (name, value) => URL_SECRET_PARAMS.has(String(name).toLowerCase()) ? value !== '' : isSecretKey(name, value);

/* The query-like part of a fragment: "#a=1&b=2" or "#/route?a=1". Returns [prefix, query] or null. */
function fragmentQuery(hash) {
  const h = hash.startsWith('#') ? hash.slice(1) : hash;
  const q = h.indexOf('?');
  if (q >= 0) return [h.slice(0, q + 1), h.slice(q + 1)];
  return h.includes('=') ? ['', h] : null;
}

/* Blank the secret parameters of one query string; returns the new string, or null when none. */
function scrubParams(query) {
  const params = new URLSearchParams(query);
  let hit = false;
  for (const [k, v] of [...params]) {
    if (secretParam(k, v)) { params.set(k, ''); hit = true; }
  }
  return hit ? params.toString() : null;
}

/** A URL string without its secrets, or the same string when it has none (or is not a URL). */
function scrubUrl(str) {
  if (typeof str !== 'string' || !URL_VALUE_RE.test(str)) return str;
  let u;
  try { u = new URL(str); } catch { return str; }
  let changed = false;
  if (u.username || u.password) { u.username = ''; u.password = ''; changed = true; }
  if (u.search) {
    const q = scrubParams(u.search.slice(1));
    if (q !== null) { u.search = q; changed = true; }
  }
  if (u.hash) {
    const fq = fragmentQuery(u.hash);
    const q = fq && scrubParams(fq[1]);
    if (q !== null && q !== undefined) { u.hash = fq[0] + q; changed = true; }
  }
  return changed ? u.toString() : str;
}

/*
 * The keys of a parsed config whose URL value had a secret taken out by scrubUrl (a secret-named
 * parameter left empty), for the import's "enter the credentials again" (verify7-6). Top level and
 * nested objects; the key path is returned as "a.b".
 */
function blankedUrlSecrets(obj, prefix = '') {
  const out = [];
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    const name = prefix + k;
    if (typeof v === 'string' && URL_VALUE_RE.test(v)) {
      let u;
      try { u = new URL(v); } catch { continue; }
      const queries = [u.search.slice(1)];
      const fq = u.hash && fragmentQuery(u.hash);
      if (fq) queries.push(fq[1]);
      const blank = queries.some((q) => [...new URLSearchParams(q)].some(([pk, pv]) => pv === '' && (URL_SECRET_PARAMS.has(pk.toLowerCase()) || SECRET_KEY_RE.test(pk))));
      if (blank) out.push(name);
    } else if (v && typeof v === 'object' && !Array.isArray(v)) out.push(...blankedUrlSecrets(v, name + '.'));
  }
  return out;
}

function scrubJson(value, { urls = false } = {}) {
  if (typeof value !== 'string' || value[0] !== '{') return value;
  let obj;
  try { obj = JSON.parse(value); } catch { return value; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return value;
  let changed = false;
  // URL strings anywhere (lists included), only when asked for.
  const urlIn = (arr) => {
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (typeof v === 'string') { const s = scrubUrl(v); if (s !== v) { arr[i] = s; changed = true; } }
      else if (Array.isArray(v)) urlIn(v);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  const walk = (o) => {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if ((typeof v === 'string' && ENC_VALUE_RE.test(v)) || isSecretKey(k, v)) { delete o[k]; changed = true; }
      else if (urls && typeof v === 'string') { const s = scrubUrl(v); if (s !== v) { o[k] = s; changed = true; } }
      else if (urls && Array.isArray(v)) urlIn(v);
      else if (v && typeof v === 'object' && !Array.isArray(v)) walk(v);
    }
  };
  walk(obj);
  return changed ? JSON.stringify(obj) : value;
}

/**
 * The outbound projection of one row: blocklist already applied by the SELECT; JSON scrubbed here.
 * `table` decides whether URL secrets are scrubbed too (URL_SCRUB_TABLES).
 */
function scrubRow(row, table) {
  if (!row) return row;
  const urls = URL_SCRUB_TABLES.has(table);
  for (const k of Object.keys(row)) {
    if (typeof row[k] === 'string' && row[k][0] === '{') row[k] = scrubJson(row[k], { urls });
  }
  return row;
}

/**
 * Device columns that a heartbeat / telemetry / OTA report touches. Updates to ONLY these columns
 * are not logged; the replica learns them from device-summary envelopes instead.
 */
const DEVICE_VOLATILE = Object.freeze([
  'status', 'last_heartbeat', 'ip_address', 'android_version', 'app_version', 'screen_width',
  'screen_height', 'reported_timezone', 'reported_utc', 'reported_at', 'client_version', 'platform',
  'contract_version', 'offline_reason', 'offline_reason_at', 'offline_detail', 'render_width',
  'render_height', 'ota_status', 'ota_target_version', 'ota_attempts', 'ota_updated_at', 'ota_failure', 'ota_failure_version', 'ota_failure_at',
  'ota_channel_served', 'reboot_last_date', 'accessibility_enabled', 'overlay_granted',
  'offline_alert_heartbeat', 'hardware_model', 'hardware_serial', 'hardware_os_version',
  'hardware_edid', 'capabilities', 'trigger_status', 'trigger_status_at', 'capture_mode',
  'updated_at', 'tier', 'foreign_device_owner', 'can_write_settings', 'media_volume',
  'system_brightness', 'window_brightness', 'screen_off_timeout_ms', 'presence_sensor', 'offline_cache', 'offline_cache_at',
  'os_health', 'os_health_at', 'os_update_last_date',
]);

/**
 * The replicated tables, in dependency order (the snapshot copies in this order so foreign keys
 * resolve on the replica). `scope` says how a row's workspace is found:
 *   'workspace_id'                      — the row has the column
 *   { via: col, parent: table }         — through the parent row, by the PARENT's own rule (recursive)
 *   'organization'                      — the row IS an organization; scope by the workspaces in it
 *   'user'                              — the row IS a user; scope by membership in a shared workspace
 * `pk` is a single column or an array (composite).
 */
const TABLES = Object.freeze([
  { table: 'organizations',        pk: 'id', scope: 'organization' },
  { table: 'workspaces',           pk: 'id', scope: 'self' },
  { table: 'users',                pk: 'id', scope: 'user' },
  { table: 'organization_members', pk: 'id', scope: { via: 'organization_id', parent: 'organizations' } },
  { table: 'workspace_members',    pk: 'id', scope: 'workspace_id' },
  /*
   * Member groups (#1153) and their scopes (#1192, lib/resource-scope.js). A replica answers reads of
   * a copied workspace itself, so it needs them to hide pages and, above all, to keep a person
   * limited to some folders and playlists from reading the rest of the copy.
   */
  { table: 'member_groups',        pk: 'id', scope: 'workspace_id' },
  { table: 'member_group_members', pk: ['group_id', 'user_id'], scope: { via: 'group_id', parent: 'member_groups' } },
  { table: 'member_group_scopes',  pk: ['group_id', 'kind', 'resource_id'], scope: { via: 'group_id', parent: 'member_groups' } },
  { table: 'content_folders',      pk: 'id', scope: 'workspace_id' },
  { table: 'content',              pk: 'id', scope: 'workspace_id' },
  { table: 'custom_fonts',         pk: 'id', scope: 'workspace_id' },
  { table: 'custom_shaders',       pk: 'id', scope: 'workspace_id' },
  { table: 'data_sources',         pk: 'id', scope: 'workspace_id' },
  // #940: which downloaded image a bound field shows. The primary fetches; a replica renders from this.
  { table: 'data_source_image_fields', pk: ['data_source_id', 'field'], scope: 'workspace_id' },
  { table: 'widgets',              pk: 'id', scope: 'workspace_id' },
  { table: 'layouts',              pk: 'id', scope: 'workspace_id' },
  { table: 'layout_zones',         pk: 'id', scope: { via: 'layout_id', parent: 'layouts' } },
  { table: 'slide_decks',          pk: 'id', scope: 'workspace_id' },
  { table: 'playlists',            pk: 'id', scope: 'workspace_id' },
  { table: 'playlist_items',       pk: 'id', scope: { via: 'playlist_id', parent: 'playlists' } },
  { table: 'playlist_item_schedules', pk: 'id', scope: { via: 'playlist_item_id', parent: 'playlist_items' } },
  { table: 'schedules',            pk: 'id', scope: 'workspace_id' },
  // #796 library folders (after the kinds they organise; folders before what is filed in them).
  { table: 'library_folders',      pk: 'id', scope: 'workspace_id' },
  { table: 'library_folder_items', pk: ['kind', 'item_id'], scope: 'workspace_id' },
  { table: 'device_groups',        pk: 'id', scope: 'workspace_id' },
  { table: 'devices',              pk: 'id', scope: 'workspace_id', updateOf: 'config' },
  { table: 'device_group_members', pk: ['device_id', 'group_id'], scope: { via: 'group_id', parent: 'device_groups' } },
  { table: 'assignments',          pk: 'id', scope: { via: 'device_id', parent: 'devices' } },
  { table: 'video_walls',          pk: 'id', scope: 'workspace_id' },
  { table: 'video_wall_devices',   pk: 'id', scope: { via: 'wall_id', parent: 'video_walls' } },
  { table: 'kiosk_pages',          pk: 'id', scope: 'workspace_id' },
  { table: 'triggers',             pk: 'id', scope: 'workspace_id' },
  { table: 'alert_rules',          pk: 'id', scope: 'workspace_id' },
  { table: 'alert_configs',        pk: 'id', scope: 'workspace_id' },
  { table: 'white_labels',         pk: 'id', scope: 'workspace_id' },
  { table: 'activity_log',         pk: 'id', scope: 'workspace_id' },
  { table: 'revisions',            pk: 'id', scope: 'workspace_id' },
]);

const TABLE_BY_NAME = Object.freeze(Object.fromEntries(TABLES.map((t) => [t.table, t])));

function tableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function columnsFor(db, table) {
  const block = new Set(BLOCKLIST[table] || []);
  return tableInfo(db, table).map((c) => c.name).filter((n) => !block.has(n));
}

function pkCols(spec) { return Array.isArray(spec.pk) ? spec.pk : [spec.pk]; }

/** Row id as stored in the change log: the pk value, or a JSON array for a composite key. */
function rowIdSql(spec, ref) {
  const cols = pkCols(spec);
  if (cols.length === 1) return `${ref}.${cols[0]}`;
  return `json_array(${cols.map((c) => `${ref}.${c}`).join(', ')})`;
}

function parseRowId(spec, rowId) {
  const cols = pkCols(spec);
  if (cols.length === 1) return { [cols[0]]: rowId };
  const vals = JSON.parse(rowId);
  return Object.fromEntries(cols.map((c, i) => [c, vals[i]]));
}

/**
 * SQL expression giving the workspace id of the row `ref` (NEW/OLD in a trigger, an alias in a
 * query). Recursive: a hop resolves through the PARENT table's own scope rule, so a grandchild of
 * an organization-scoped table works without a special case.
 */
function workspaceIdSql(spec, ref) {
  const s = spec.scope;
  if (s === 'workspace_id') return `${ref}.workspace_id`;
  if (s === 'self') return `${ref}.id`;
  if (s === 'organization') return `(SELECT id FROM workspaces WHERE organization_id = ${ref}.id LIMIT 1)`;
  if (s === 'user') return `(SELECT workspace_id FROM workspace_members WHERE user_id = ${ref}.id LIMIT 1)`;
  return wsOfParentRow(s.parent, `${ref}.${s.via}`);
}

/** Workspace id of the row of `table` whose id is `idExpr`, by that table's scope rule. */
function wsOfParentRow(table, idExpr) {
  const spec = TABLE_BY_NAME[table];
  if (!spec) return `(SELECT workspace_id FROM ${table} WHERE id = ${idExpr})`;
  const s = spec.scope;
  if (s === 'workspace_id') return `(SELECT workspace_id FROM ${table} WHERE id = ${idExpr})`;
  if (s === 'self') return idExpr;
  if (s === 'organization') return `(SELECT id FROM workspaces WHERE organization_id = ${idExpr} LIMIT 1)`;
  if (s === 'user') return `(SELECT workspace_id FROM workspace_members WHERE user_id = ${idExpr} LIMIT 1)`;
  return wsOfParentRow(s.parent, `(SELECT ${s.via} FROM ${table} WHERE id = ${idExpr})`);
}

/* ============================== triggers (primary) ============================== */

function triggerName(table, op) { return `mesh_cl_${table}_${op}`; }

function triggerSql(db, spec) {
  const t = spec.table;
  const ins = (ref, op) =>
    `INSERT INTO mesh_change_log (workspace_id, table_name, row_id, op) ` +
    `SELECT ${workspaceIdSql(spec, ref)}, '${t}', ${rowIdSql(spec, ref)}, '${op}' ` +
    `WHERE ${workspaceIdSql(spec, ref)} IS NOT NULL`;
  let updateOf = '';
  if (spec.updateOf === 'config') {
    const volatile = new Set(DEVICE_VOLATILE);
    const cols = tableInfo(db, t).map((c) => c.name).filter((n) => !volatile.has(n));
    updateOf = ` OF ${cols.join(', ')}`;
  }
  return [
    `CREATE TRIGGER IF NOT EXISTS ${triggerName(t, 'ins')} AFTER INSERT ON ${t} BEGIN ${ins('NEW', 'upsert')}; END`,
    `CREATE TRIGGER IF NOT EXISTS ${triggerName(t, 'upd')} AFTER UPDATE${updateOf} ON ${t} BEGIN ${ins('NEW', 'upsert')}; END`,
    `CREATE TRIGGER IF NOT EXISTS ${triggerName(t, 'del')} AFTER DELETE ON ${t} BEGIN ${ins('OLD', 'delete')}; END`,
  ];
}

/** Specs whose installed UPDATE OF trigger lists different columns from what the table has now. */
function staleUpdateTriggers(db) {
  const out = [];
  for (const spec of TABLES) {
    if (spec.updateOf !== 'config' || !tableInfo(db, spec.table).length) continue;
    const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(triggerName(spec.table, 'upd'));
    if (!row) continue;   // absent: the create path below installs it fresh
    // Compare the column lists only: SQLite normalises the stored text (it drops IF NOT EXISTS).
    const cols = (q) => {
      const m = /UPDATE\s+OF\s+(.+?)\s+ON\s/i.exec(String(q || ''));
      return m ? m[1].split(',').map((c) => c.trim()).sort().join(',') : '';
    };
    if (cols(row.sql) !== cols(triggerSql(db, spec)[1])) out.push(spec);
  }
  return out;
}

function installedTriggers(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'mesh_cl_%'")
    .all().map((r) => r.name);
}

/** Does any active up edge carry workspace-replication? (Read live; never cached.) */
function replicationWanted(db) {
  try {
    const rows = db.prepare(
      "SELECT grant_categories FROM mesh_edges WHERE direction = 'up' AND revoked_at IS NULL").all();
    return rows.some((r) => {
      try { return JSON.parse(r.grant_categories || '[]').includes('workspace-replication'); } catch (_) { return false; }
    });
  } catch (_) { return false; }
}

/**
 * Make the trigger set match the grant state. Returns what it did so the caller can log it.
 * Idempotent; safe to call on every edge change.
 */
function ensureTriggers(db, { wanted = replicationWanted(db) } = {}) {
  const have = installedTriggers(db);
  if (wanted) {
    /*
     * ⚠️ A COLUMN-LISTED TRIGGER GOES STALE WHEN THE TABLE GROWS. `devices` replicates on
     * UPDATE OF <its config columns>, and that list is read from the table when the trigger is
     * created. A column added by a later migration (devices.tags, say) is not in an existing
     * trigger, so edits to it never reached the change log, and a count check alone kept the stale
     * trigger forever. Rebuild any such trigger whose SQL no longer matches the table.
     */
    const stale = staleUpdateTriggers(db);
    if (stale.length) {
      db.transaction(() => {
        for (const spec of stale) {
          db.exec(`DROP TRIGGER IF EXISTS ${triggerName(spec.table, 'upd')}`);
          db.exec(triggerSql(db, spec)[1]);
        }
      })();
    }
    if (have.length === TABLES.length * 3) return { action: stale.length ? 'refreshed' : 'kept', count: have.length };
    db.transaction(() => {
      for (const spec of TABLES) {
        if (!tableInfo(db, spec.table).length) continue; // table absent on this build: skip, never fail boot
        for (const sql of triggerSql(db, spec)) db.exec(sql);
      }
    })();
    return { action: 'created', count: installedTriggers(db).length };
  }
  if (!have.length) return { action: 'absent', count: 0 };
  db.transaction(() => { for (const n of have) db.exec(`DROP TRIGGER IF EXISTS ${n}`); })();
  return { action: 'dropped', count: have.length };
}

/* ============================== reads (answered on the read worker) ============================== */

function headRev(db) {
  const r = db.prepare('SELECT MAX(rev) AS rev FROM mesh_change_log').get();
  return (r && r.rev) || 0;
}

/**
 * Changes after `since` for the given workspaces, oldest first, bounded. Coalesced per row: only
 * the latest op for a (table,row) within the page is returned, so a row edited forty times since the
 * replica last looked is one upsert. `upto` is the highest rev examined, which the replica stores
 * as its position — never the last rev returned, or a coalesced-away rev would be re-read forever.
 */
function changesSince(db, workspaceIds, since, limit = 500) {
  if (!workspaceIds || !workspaceIds.length) return { rows: [], upto: since, head: headRev(db) };
  const lim = Math.max(1, Math.min(2000, Number(limit) || 500));
  const marks = workspaceIds.map(() => '?').join(',');
  // Head BEFORE the select: a rev committed between the two must not be skipped by the jump below.
  const headBefore = headRev(db);
  const raw = db.prepare(
    `SELECT rev, workspace_id, table_name, row_id, op FROM mesh_change_log
     WHERE rev > ? AND workspace_id IN (${marks}) ORDER BY rev ASC LIMIT ?`
  ).all(Number(since) || 0, ...workspaceIds, lim);
  const latest = new Map();
  let upto = Number(since) || 0;
  for (const r of raw) { latest.set(`${r.table_name}\u0000${r.row_id}`, r); upto = r.rev; }
  // A short page means every rev up to headBefore was examined; the ones not returned belong to
  // other workspaces. Park the replica there, or its position (and so the primary's acked_rev,
  // which bounds pruneLog) sticks at the last rev it was granted while the log grows past it —
  // seen on a mid-tier node whose OWN copies of its children kept its log moving.
  if (raw.length < lim && headBefore > upto) upto = headBefore;
  const rows = [...latest.values()].sort((a, b) => a.rev - b.rev).map((r) => {
    const spec = TABLE_BY_NAME[r.table_name];
    const row = (r.op === 'upsert' && spec) ? fetchRow(db, spec, r.row_id) : null;
    // A row deleted between the log write and this read is reported as a delete: the copy must
    // not hold a row the primary no longer has.
    return { rev: r.rev, workspace_id: r.workspace_id, table: r.table_name, row_id: r.row_id,
             op: row ? 'upsert' : 'delete', row };
  });
  return { rows, upto, head: headRev(db), more: raw.length === lim };
}

function fetchRow(db, spec, rowId) {
  const cols = columnsFor(db, spec.table);
  const where = pkCols(spec).map((c) => `${c} = ?`).join(' AND ');
  const key = parseRowId(spec, rowId);
  return scrubRow(db.prepare(`SELECT ${cols.join(', ')} FROM ${spec.table} WHERE ${where}`)
    .get(...pkCols(spec).map((c) => key[c])) || null, spec.table);
}

/**
 * One page of one table for the initial copy, ordered by primary key, for the given workspaces.
 * `after` is the last row_id of the previous page (opaque to the caller).
 */
function snapshotPage(db, table, workspaceIds, after, limit = 500) {
  const spec = TABLE_BY_NAME[table];
  if (!spec) return { ok: false, reason: 'That table is not replicated.' };
  if (!workspaceIds || !workspaceIds.length) return { ok: true, rows: [], done: true };
  if (!tableInfo(db, table).length) return { ok: true, rows: [], done: true };
  const lim = Math.max(1, Math.min(2000, Number(limit) || 500));
  const cols = columnsFor(db, table);
  const pks = pkCols(spec);
  const marks = workspaceIds.map(() => '?').join(',');
  const wsExpr = workspaceIdSql(spec, 't');
  const params = [...workspaceIds];
  let afterClause = '';
  if (after != null && after !== '') {
    const key = parseRowId(spec, String(after));
    // Keyset pagination on the pk tuple: (a,b) > (?,?) as SQLite row values.
    afterClause = ` AND (${pks.map((c) => `t.${c}`).join(', ')}) > (${pks.map(() => '?').join(', ')})`;
    params.push(...pks.map((c) => key[c]));
  }
  const rows = db.prepare(
    `SELECT ${cols.map((c) => `t.${c}`).join(', ')} FROM ${table} t
     WHERE ${wsExpr} IN (${marks})${afterClause}
     ORDER BY ${pks.map((c) => `t.${c}`).join(', ')} ASC LIMIT ?`
  ).all(...params, lim).map((r) => scrubRow(r, table));
  const last = rows.length
    ? (pks.length === 1 ? String(rows[rows.length - 1][pks[0]]) : JSON.stringify(pks.map((c) => rows[rows.length - 1][c])))
    : null;
  return { ok: true, table, rows, next: rows.length === lim ? last : null, done: rows.length < lim };
}

/** Drop log rows every active replica has acknowledged, keeping a floor so a weekend outage resumes incrementally. */
function pruneLog(db, { floorSec = 7 * 86400, now = nowSec() } = {}) {
  const edges = db.prepare(
    "SELECT acked_rev FROM mesh_edges WHERE direction = 'up' AND revoked_at IS NULL").all();
  const acked = edges.map((e) => Number(e.acked_rev) || 0);
  if (!acked.length) return 0;
  const minAcked = Math.min(...acked);
  return db.prepare('DELETE FROM mesh_change_log WHERE rev <= ? AND ts < ?').run(minAcked, now - floorSec).changes;
}

module.exports = {
  TABLES, TABLE_BY_NAME, BLOCKLIST, SECRET_NAME_RE, NOT_A_SECRET, DEVICE_VOLATILE, scrubJson, scrubUrl, scrubRow, URL_SCRUB_TABLES, blankedUrlSecrets,
  columnsFor, pkCols, parseRowId, workspaceIdSql,
  ensureTriggers, installedTriggers, replicationWanted, triggerSql,
  headRev, changesSince, snapshotPage, fetchRow, pruneLog,
};
