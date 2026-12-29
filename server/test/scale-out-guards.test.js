'use strict';

// Scale-out C1 guards (docs/scale-out-design.md §12). Each test is named in the design and, where
// it protects an invariant, in ARCHITECTURE.md. Most are SOURCE-LEVEL, for the same reason the I9
// guards are: the property being held is an absence — no second writer, no default primary host,
// no trigger on a stock install — and an absence is best asserted against the source.

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/* ------------------------------------------------------------------------------------------ */

test('test_change_log_triggers_absent_without_replication_grant: a stock install has no triggers and an empty log', async () => {
  // A REAL boot with every mesh flag off, then inspect the file it left behind.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-stock-'));
  const { freePort } = require('./helpers/free-port');
  const port = await freePort();
  const logFd = fs.openSync(path.join(dir, 'boot.log'), 'w');
  const env = { ...process.env, DATA_DIR: dir, SELF_HOSTED: 'true', NODE_ENV: 'test', PORT: String(port), JWT_SECRET: 'x' };
  delete env.MESH_ACCEPT_ENROLLMENT; delete env.MESH_ALLOW_UPLINK; delete env.PRIMARY_URL;
  const proc = spawn('node', ['server.js'], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd] });
  try {
    let up = false;
    for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/status`)).ok) { up = true; break; } } catch { /* */ } await new Promise((r) => setTimeout(r, 250)); }
    assert.ok(up, 'server booted');
    const status = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
    assert.equal(status.scale_out, undefined, 'a stock install has no scale_out block at all');
    const db = new Database(path.join(dir, 'db', 'remote_display.db'), { readonly: true });
    const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'mesh_cl_%'").all();
    assert.deepEqual(triggers, [], 'no change-log triggers');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mesh_change_log').get().n, 0, 'log empty');
    // And with uplink ON but no edge carrying the grant: still none. The grant, not the flag,
    // is what creates them.
    const replication = require('../lib/mesh/replication');
    const rw = new Database(path.join(dir, 'db', 'remote_display.db'));
    assert.equal(replication.replicationWanted(rw), false);
    assert.equal(replication.ensureTriggers(rw).action, 'absent');
  } finally {
    try { proc.kill('SIGKILL'); } catch { /* */ }
  }
});

/* ------------------------------------------------------------------------------------------ */

test('test_replication_blocklist_covers_every_secret_column: no column that looks like a secret ships by omission', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-blocklist-'));
  process.env.DATA_DIR = dir; process.env.SELF_HOSTED = 'true'; process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'test-' + crypto.randomBytes(4).toString('hex');
  const { db } = require('../db/database');
  const replication = require('../lib/mesh/replication');
  const missing = [];
  for (const spec of replication.TABLES) {
    const cols = db.prepare(`PRAGMA table_info(${spec.table})`).all().map((c) => c.name);
    const block = new Set(replication.BLOCKLIST[spec.table] || []);
    for (const c of cols) {
      if (replication.SECRET_NAME_RE.test(c) && !block.has(c) && !replication.NOT_A_SECRET[`${spec.table}.${c}`]) missing.push(`${spec.table}.${c}`);
    }
    // And nothing on the blocklist is fiction: a misspelt entry would protect nothing.
    for (const b of block) assert.ok(cols.includes(b), `${spec.table}.${b} is on the blocklist but not in the schema`);
  }
  assert.deepEqual(missing, [],
    'A column whose name matches the secret pattern is not on lib/mesh/replication.js BLOCKLIST. ' +
    'Add it there (it will not be copied) or rename it if it is genuinely not a secret.');
  // The projection honours it: a snapshot page of users carries no hash column.
  const cols = replication.columnsFor(db, 'users');
  assert.ok(!cols.includes('password_hash') && !cols.includes('totp_secret_enc'));
  // JSON config columns: encrypted plugin secrets and secret-named keys are scrubbed, the rest kept.
  const enc = require('../lib/plugins/secrets');
  const cfg = JSON.stringify({ url: 'https://feed.example', interval_min: 5, api_key: 'enc:v1:abc', nested: { token: 'x', keep: 1 } });
  const out = JSON.parse(replication.scrubJson(cfg));
  assert.deepEqual(out, { url: 'https://feed.example', interval_min: 5, nested: { keep: 1 } });
  assert.equal(typeof enc.secretNames, 'function'); // the plugin-side redactor the scrub mirrors
});

/* ------------------------------------------------------------------------------------------ */

/**
 * Every mutating HTTP route either runs behind resolveTenancy (where the replica interceptor
 * lives) or is named below with the reason it is NOT workspace-scoped. A new `router.post` in a
 * route file that is mounted without tenancy, or a new inline `app.post` in server.js without
 * resolveTenancy, fails this test until it is either mounted correctly or listed here on purpose.
 */
const NOT_WORKSPACE_SCOPED = Object.freeze({
  'feedback.js': 'product feedback from an account to the hosting service (lib/feedback.js); not workspace data, and hosted only',
  'ota-rollouts.js': 'platform admin: a player rollout is the whole instance\'s fleet, not a workspace\'s',
  // route file -> why its writes are not workspace writes (and so cannot land on a copied workspace)
  'auth.js': 'account/session endpoints; login on a replica proxies for copied users (routes/auth.js /login)',
  'browser-check.js': 'the signer\'s browser check: writes nothing here, only carries messages to the signer; per ACCOUNT, reads under role and scope',
  'passkeys.js': '3.0 passkeys: mounted inside routes/auth.js; per-ACCOUNT credentials and sign-in, no workspace data',
  'org-sso.js': 'organization-level SSO configuration; not replicated (§3.1)',
  // 3.0 SCIM: organization-level identity provisioning. Group access is only ever applied to LOCAL
  // workspaces (lib/scim/provision.js filters origin_node_id IS NULL), so a copied one is never written.
  'scim.js': 'identity provisioning from an organization\'s IdP; never writes a copied workspace (lib/scim/provision.js)',
  'org-scim.js': 'organization-level provisioning settings; mappings refuse a copied workspace',
  'org-ownership.js': 'organization-level (who owns it, who is in it, their organization role #970); every mutating route refuses an organization copied from another node (copiedHere), asserted below',
  'org-member-email.js': 'an org admin changing an SSO member\'s address (#965); refuses an organization copied from another node (copiedHere), asserted below',
  'subscription.js': 'billing, owner-only, not scaled (Phase D)',
  'stripe.js': 'webhook from Stripe, not a user write',
  'billing.js': 'billing, not scaled',
  'contact.js': 'contact form, no workspace',
  'player-debug.js': 'player-authenticated debug log ingest; players are on the primary in C1',
  'mesh.js': 'hub-side mesh routes (clients, writes TO children) — node-local bookkeeping',
  'mesh-enroll.js': 'pairing/enrollment — node-local edges',
  'status.js': 'import writes into the session workspace; proxyImportIfCopied forwards it to the primary BEFORE multer when that workspace is a copy (asserted below; e2e: test_copied_workspace_rows_are_never_mutated_on_a_replica)',
  'embedded.js': 'embedded-renderer cursor, device-authenticated',
  'workspaces.js': 'acts on a URL-param workspace, not the active one; a router.param guard forwards every mutating request naming a copied workspace to the primary, and create-in-a-copied-organization likewise (asserted below; e2e: test_copied_workspace_rows_are_never_mutated_on_a_replica)',
  'admin.js': 'platform-admin, node-local',
  'admin-plugins.js': 'platform-admin plugin management, node-local',
  'diagnostics.js': 'platform-admin diagnostics, node-local',
  'telemetry-collector.js': 'stats.screentinker.com ingest, node-local',
  'hardware-submissions.js': 'public community report, no workspace',
  'plugin-submissions.js': 'mounted with tenancy in api-surface; listed for the inline rate-limit mount',
  'agency.js': 'agency-token surface, mounted behind bearerAuth + resolveTenancy (AGENCY_ROUTERS)',
  'kiosk.js': 'mounted with tenancy (PUBLIC_ROUTERS)',
  // 3.0 content requests: the public form has no session; the workspace comes from the form code.
  'queue-public.js': '"Now serving" customer page and staff link; a router.param(token) guard and a /s guard forward every call (reads too: a poll can start the new day) for a copied workspace to the primary, asserted below',
  'curbside-public.js': 'curbside pickup customer page and staff link; a router.param(token) guard and a /s guard forward every call (reads too: a poll can roll the day over) for a copied workspace to the primary, asserted below',
  'request-public.js': 'public request form; a router.param(code) guard forwards every mutating call for a copied workspace to the primary (and the status cancel does the same), asserted below',
  // Writes one column on a users row, authorised by an HMAC in an email link — not a workspace write.
  // ⚠️ It is NOT simply exempt: `users` IS copied and `email_alerts` is not blocklisted, so the POST
  // proxies to the primary for a copied user (same isCopiedUser test routes/auth.js uses for login).
  // Writing the copy would leave the primary still sending while the page said "done" — asserted in
  // test/unsubscribe.test.js.
  'unsubscribe.js': 'email-link unsubscribe; one users column, and proxies to the primary for a copied user',
  // ⚠️ NOT an exemption on trust: routes/mcp.js WRITES NOTHING. Its only query is a SELECT of the
  // token's scope, to decide which tools to list. Every tool call re-enters this server's own public
  // API over loopback carrying the caller's token, so resolveTenancy, tokenScopeGate AND the replica
  // interceptor all apply to that request exactly as they would to curl. test/mcp.test.js asserts
  // both halves: one SQL statement in the file, and it is the scope lookup.
  'mcp.js': 'MCP transport; performs no writes — tool calls re-enter the public API over loopback with the caller token',
  // Not routers of their own: each exports register(router, helpers) and adds its handlers to
  // routes/corporate.js's router, which IS mounted with tenancy (JWT_ONLY_ROUTERS, '/api/corporate').
  'corporate-slots.js': 'handlers registered on routes/corporate.js (JWT_ONLY tenancy mount, /api/corporate)',
  'corporate-emergency.js': 'handlers registered on routes/corporate.js (JWT_ONLY tenancy mount, /api/corporate)',
  // The inbound automation door: authenticated by the hook's URL secret, and the hook row names its
  // workspace. Hooks are refused in a mesh-replicated workspace at creation (routes/automation.js)
  // and automation_hooks is never replicated, so a replica has no hook for this door to find.
  'hooks-in.js': 'inbound automation hook (secret URL); hooks are node-local and refused in replicated workspaces',
  // A room display page's book / end / check-in, authorised by the panel capability rather than a
  // session. Not exempt on trust: a guard forwards every action for a copied workspace to the
  // primary before the body is read (asserted below).
  'room-panel.js': 'room display actions; a guard forwards every one for a copied workspace to the primary (asserted below)',
  // 3.0 site cache: the cache BOX's own door, authenticated by its token. Its one write is that cache
  // row's status columns (disk, hits, last seen), which are display only and never replicated.
  'site-cache-node.js': 'site cache box status report, authenticated by the box token; writes only its own site_caches status columns',
  // #1194: the player's zero-touch enrollment door, authenticated by an enrollment key. Keys are
  // node-local (enrollment_keys is never replicated) and routes/enroll.js refuses a key whose
  // workspace is a copy from another node, so this door never writes a copied workspace.
  'enroll.js': 'player zero-touch enrollment, authenticated by a node-local enrollment key; a key whose workspace is a copy is refused (routes/enroll.js isCopiedWorkspace)',
  'screen-share-guest.js': '3.0 meeting-room screen share join: spends an in-memory code and mints an in-memory session on the node the screen is connected to; writes no workspace row (only the activity_log audit line)',
});

const INLINE_NOT_WORKSPACE_SCOPED = Object.freeze({
  '/api/stripe/webhook': 'Stripe webhook',
  '/api/brightsign/snapshot': 'device-authenticated capture upload',
  '/api/trigger': 'LAN trigger from a player/sensor, device-authenticated',
  '/api/widgets/:id/telemetry': 'player-authenticated widget telemetry',
  '/api/plugin-submissions': 'rate-limit mount only; the handler is the tenancy router',
  '/api/migrate/jobs': '3.0 switch to ScreenTinker: rate-limit mount only; the handler is the tenancy router (routes/migrate.js)',
  '/api/migrate/jobs/upload': '3.0 switch to ScreenTinker: rate-limit mount only; the handler is the tenancy router (routes/migrate.js)',
  '/api/admin/plugins/submissions': 'platform-admin, node-local',
  '/api/device/exit': 'player exit beacon, device-authenticated',
  '/api/device/audio-guide': 'player reads its own /listen URL + QR, device-authenticated, writes nothing',
  '/api/devices/:id/live/publish': 'device-authenticated live-video publish',
});

test('test_every_mutating_route_passes_resolveTenancy: no second writer can hide in an unlisted route', () => {
  const surface = require('../config/api-surface');
  const tenancyMods = new Set([
    ...surface.PUBLIC_ROUTERS.map((r) => path.basename(r.mod) + '.js'),
    ...surface.JWT_ONLY_ROUTERS.filter((r) => r.tenancy).map((r) => path.basename(r.mod) + '.js'),
    ...surface.AGENCY_ROUTERS.map((r) => path.basename(r.mod) + '.js'),
  ]);
  const unaccounted = [];
  for (const f of fs.readdirSync(path.join(ROOT, 'routes')).filter((f) => f.endsWith('.js'))) {
    const src = read(path.join('routes', f));
    const writes = (src.match(/router\.(post|put|patch|delete)\(/g) || []).length;
    if (!writes) continue;
    if (tenancyMods.has(f)) continue;
    if (!NOT_WORKSPACE_SCOPED[f]) unaccounted.push(`routes/${f} (${writes} mutating handlers)`);
  }
  const server = read('server.js');
  for (const m of server.matchAll(/app\.(post|put|patch|delete)\('([^']+)'([^\n]*)/g)) {
    const [, , route, rest] = m;
    if (/resolveTenancy/.test(rest)) continue;
    if (!INLINE_NOT_WORKSPACE_SCOPED[route]) unaccounted.push(`server.js inline ${route}`);
  }
  assert.deepEqual(unaccounted, [],
    'A mutating route is neither mounted behind resolveTenancy (config/api-surface.js) nor named in ' +
    'NOT_WORKSPACE_SCOPED with a reason. On a replica it would be a second writer for a copied workspace.');

  // The GET that writes is named, so it cannot drift back into "reads". (#876 took
  // /api/auth/verify-email off this list: its GET now only renders a confirm page, and the POST writes.)
  const { WRITING_GETS } = require('../lib/replica-proxy');
  assert.deepEqual([...WRITING_GETS].sort(), ['/api/update/check']);
  assert.match(read('routes/auth.js'), /router\.post\('\/verify-email'/);
  assert.match(server, /'\/api\/update\/check'/);

  // And the interceptor is where the design says: in the resolver, before next().
  const tenancy = read('lib/tenancy.js');
  assert.match(tenancy, /replicaProxy\.shouldIntercept\(req, req\.workspace\)/);
  assert.match(tenancy, /replicaProxy\.proxyToPrimary\(req, res, config\)/);
  // The two listed routers that CAN write to a copied workspace carry the same interception
  // themselves. Their allowlist reasons above claim it; this is the claim checked.
  const roomPanel = read('routes/room-panel.js');
  assert.match(roomPanel, /replicaProxy\.shouldIntercept\(req, ws\)/);
  assert.match(roomPanel, /router\.post\('\/:widgetId\/action', forwardIfCopy, express\.text/,
    'the copy guard runs before the body parser, so an unparsed body can be streamed to the primary');
  const workspaces = read('routes/workspaces.js');
  assert.match(workspaces, /router\.param\('id'/, 'workspaces.js: router.param guard');
  assert.match(workspaces, /replicaProxy\.shouldIntercept\(req, ws\)\) return replicaProxy\.proxyToPrimary\(req, res, appConfig\)/);
  assert.match(workspaces, /isCopiedOrganization\(organizationId\)\) return replicaProxy\.proxyToPrimary/);
  const requestPublic = read('routes/request-public.js');
  assert.match(requestPublic, /router\.param\('code'[\s\S]{0,300}replicaProxy\.shouldIntercept\(req, ws\)\) return replicaProxy\.proxyToPrimary\(req, res, appConfig\)/,
    'request-public.js: the copy guard runs as a param handler, before the chunk body parser');
  const queuePublic = read('routes/queue-public.js');
  assert.match(queuePublic, /router\.param\('token'[\s\S]{0,200}copiedQueue\(svc\.byPublicToken\(db, token\)\)\) return replicaProxy\.proxyToPrimary\(req, res, appConfig\)/,
    'queue-public.js: the customer copy guard');
  assert.match(queuePublic, /router\.use\('\/s'[\s\S]{0,200}copiedQueue\(svc\.byStaffKey\(db, key\)\)\) return replicaProxy\.proxyToPrimary\(req, res, appConfig\)/,
    'queue-public.js: the staff copy guard');
  assert.ok(queuePublic.indexOf("router.param('token'") < queuePublic.indexOf("router.get('/c/:token/state'"), 'the guards run before the routes');
  assert.ok(queuePublic.indexOf("router.use('/s'") < queuePublic.indexOf("router.get('/s/state'"), 'the guards run before the routes');
  const curbPublic = read('routes/curbside-public.js');
  assert.match(curbPublic, /router\.param\('token'[\s\S]{0,200}copiedLocation\(svc\.byPublicToken\(db, token\)\)\) return replicaProxy\.proxyToPrimary\(req, res, appConfig\)/,
    'curbside-public.js: the customer copy guard');
  assert.match(curbPublic, /router\.use\('\/s'[\s\S]{0,200}copiedLocation\(svc\.byStaffKey\(db, key\)\)\) return replicaProxy\.proxyToPrimary\(req, res, appConfig\)/,
    'curbside-public.js: the staff copy guard');
  assert.ok(curbPublic.indexOf("router.param('token'") < curbPublic.indexOf("router.get('/c/:token/state'"), 'the guards run before the routes');
  assert.ok(curbPublic.indexOf("router.use('/s'") < curbPublic.indexOf("router.get('/s/state'"), 'the guards run before the routes');
  const status = read('routes/status.js');
  // authenticateImport (the session check) also runs before multer, after the copy guard.
  assert.match(status, /router\.post\('\/import', proxyImportIfCopied, (authenticateImport, )?importUpload/, 'status.js: the import guard runs before multer');
  assert.match(status, /replicaProxy\.shouldIntercept\(req, ws\)\) return replicaProxy\.proxyToPrimary\(req, res, config\)/);
});

/* ------------------------------------------------------------------------------------------ */

test('test_no_builtin_primary_url: PRIMARY_URL has no default and nothing host-shaped is compiled in (I9)', () => {
  const config = read('config.js');
  const m = config.match(/primaryUrl:\s*([^\n]+)/);
  assert.ok(m, 'config.primaryUrl exists');
  assert.match(m[1], /process\.env\.PRIMARY_URL/);
  assert.match(m[1], /\|\|\s*null/, 'unset means null, never a host');
  const HOSTNAME = /(screentinker\.com|relay\.|\.amazonaws\.|\.cloudfront\.|https?:\/\/[a-z0-9-]+\.[a-z]{2,})/i;
  for (const f of ['lib/replica-proxy.js', 'lib/mesh/replica.js', 'lib/mesh/replication.js', 'lib/mesh/content-cache.js']) {
    const src = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(src, HOSTNAME, `${f} names a host; the primary address is operator-typed only`);
  }
  // No automatic reroute: a failed proxy answers 503, it never tries another address.
  const proxy = read('lib/replica-proxy.js');
  assert.doesNotMatch(proxy, /fallback\s*(to)?\s*(relay|primary|host)|retryWith|alternate(Url|Host)/i);
  assert.match(proxy, /primary_unreachable/);
});

/* ------------------------------------------------------------------------------------------ */

test('test_replica_never_runs_primary_sweeps: every background writer filters to local rows, and a copied device is not swept', () => {
  const rowSweeps = ['services/heartbeat', 'services/scheduler', 'services/content-expiry', 'services/threshold-alerts', 'services/alerts', 'lib/data-sources/service', 'lib/capture-date', 'lib/video-poster'];
  for (const s of rowSweeps) assert.match(read(`${s}.js`), /LOCAL_ROWS_SQL\(/, `${s}.js must scope its sweep with LOCAL_ROWS_SQL`);
  // User-driven lifecycle sweeps (hosted-shaped) must skip the primary's users too — I8.
  for (const s of ['services/activationNudge', 'services/trialExpiry']) assert.match(read(`${s}.js`), /LOCAL_USERS_SQL\(/, `${s}.js must scope with LOCAL_USERS_SQL`);
  // Behavioural half, on the real schema: the SQL fragment keeps unfiled rows and local rows, and
  // drops rows of a copied workspace.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-sweep-'));
  process.env.DATA_DIR = dir; process.env.SELF_HOSTED = 'true'; process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'test-' + crypto.randomBytes(4).toString('hex');
  const { db } = require('../db/database');
  const { LOCAL_ROWS_SQL } = require('../lib/replica-proxy');
  const uid = () => crypto.randomUUID();
  const userId = uid(), orgId = uid(), localWs = uid(), copiedWs = uid();
  db.prepare("INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, 'o', 'h', 'platform_admin')").run(userId, `o-${userId.slice(0, 6)}@x.local`);
  db.prepare("INSERT INTO organizations (id, name, owner_user_id, plan_id) VALUES (?, 'A', ?, 'free')").run(orgId, userId);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, 'local')").run(localWs, orgId);
  db.prepare("INSERT INTO workspaces (id, organization_id, name, origin_node_id) VALUES (?, ?, 'copy', 'some-primary')").run(copiedWs, orgId);
  db.prepare("INSERT INTO devices (id, user_id, name, workspace_id, status) VALUES ('d-local', ?, 'L', ?, 'online')").run(userId, localWs);
  db.prepare("INSERT INTO devices (id, user_id, name, workspace_id, status) VALUES ('d-copy', ?, 'C', ?, 'online')").run(userId, copiedWs);
  db.prepare("INSERT INTO devices (id, user_id, name, workspace_id, status) VALUES ('d-unfiled', ?, 'U', NULL, 'online')").run(userId);
  const swept = db.prepare(`SELECT id FROM devices WHERE status = 'online' AND ${LOCAL_ROWS_SQL('devices')} ORDER BY id`).all().map((r) => r.id);
  assert.deepEqual(swept, ['d-local', 'd-unfiled'], 'the copied device is invisible to a sweep');
});

test('test_replica_never_runs_primary_sweeps (#1004 capture-date backfill): a copied row is never written, even with its file on this disk', async () => {
  // Runs after the test above, on the same real-schema database (and its copied workspace).
  const { db } = require('../db/database');
  const { backfillCaptureDates, backfillPageSql } = require('../lib/capture-date');
  const sharp = require('sharp');
  const copiedWs = db.prepare('SELECT id FROM workspaces WHERE origin_node_id IS NOT NULL').get().id;
  const localWs = db.prepare("SELECT id FROM workspaces WHERE origin_node_id IS NULL AND name = 'local'").get().id;
  const userId = db.prepare("SELECT id FROM users WHERE role = 'platform_admin'").get().id;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-otd-backfill-'));
  const photo = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#123456' } })
    .jpeg().withExif({ IFD2: { DateTimeOriginal: '2019:07:04 21:30:00' } }).toBuffer();
  const ins = db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type) VALUES (?, ?, ?, 'p.jpg', ?, 'image/jpeg')");
  for (const [id, ws] of [['c-otd-local', localWs], ['c-otd-copy', copiedWs], ['c-otd-unfiled', null]]) {
    fs.writeFileSync(path.join(dir, `${id}.jpg`), photo);   // a replica's media cache holds the copied file too
    ins.run(id, userId, ws, `${id}.jpg`);
  }
  // The page query rides the partial index, so a fully read library is not walked on every boot.
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${backfillPageSql()}`).all('', 500).map((r) => r.detail).join(' | ');
  assert.match(plan, /idx_content_taken_at_null/, plan);
  const stats = await backfillCaptureDates({ db, contentDir: dir, delayMs: 0 });
  const taken = (id) => db.prepare('SELECT taken_at FROM content WHERE id = ?').get(id).taken_at;
  assert.equal(taken('c-otd-local'), '2019-07-04 21:30:00');
  assert.equal(taken('c-otd-unfiled'), '2019-07-04 21:30:00');
  assert.equal(taken('c-otd-copy'), null, 'the copied row is the primary\'s: untouched');
  assert.equal(stats.scanned, 2, 'the copied row is not even read');
});

/* ------------------------------------------------------------------------------------------ */

test('test_replica_refuses_or_proxies_every_non_get_for_remote_workspaces: the interceptor lets GETs through and stops every mutating method for a copied workspace', () => {
  const { shouldIntercept } = require('../lib/replica-proxy');
  const copy = { id: 'w', origin_node_id: 'p' };
  const mine = { id: 'w', origin_node_id: null };
  for (const m of ['GET', 'HEAD', 'OPTIONS']) assert.equal(shouldIntercept({ method: m }, copy), false, m);
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(shouldIntercept({ method: m }, copy), true, m);
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(shouldIntercept({ method: m }, mine), false, `${m} on my own workspace`);
});

test('org-member-email.js: a copied organization\'s member addresses are changed on its home server only', () => {
  const src = read('routes/org-member-email.js');
  assert.match(src, /function copiedHere\(orgId\)[\s\S]{0,200}origin_node_id IS NOT NULL/);
  const route = "router.put('/:orgId/members/:userId/email'";
  const body = src.slice(src.indexOf(route), src.indexOf(route) + 1500);
  const guardAt = body.indexOf('copiedHere(');
  assert.ok(guardAt > 0, 'the route checks for a copy');
  assert.ok(guardAt < body.indexOf('applyAdminChange('), 'before it writes');
});

test('org-ownership.js: a copied organization is not handed over, left, or has its members changed on this node', () => {
  const src = read('routes/org-ownership.js');
  assert.match(src, /function copiedHere\(orgId\)[\s\S]{0,200}origin_node_id IS NOT NULL/, 'it knows a copied organization by its workspaces');
  for (const route of ["router.post('/:orgId/ownership'", "router.post('/:orgId/leave'", "router.put('/:orgId/members/:userId/role'", "router.delete('/:orgId/members/:userId'"]) {
    assert.ok(src.includes(route), route + ' exists');
    const body = src.slice(src.indexOf(route), src.indexOf(route) + 900);
    const guardAt = body.indexOf('copiedHere(');
    assert.ok(guardAt > 0, route + ' checks for a copy');
    for (const write of ['handOver(', 'takeOutOf(', 'DELETE FROM', 'UPDATE organization_members', 'INSERT INTO organization_members', 'db.transaction']) {
      const w = body.indexOf(write);
      if (w !== -1) assert.ok(guardAt < w, route + ': the check comes before ' + write);
    }
  }
});
