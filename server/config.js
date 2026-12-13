const path = require('path');

// Data locations. Everything defaults to the in-repo layout, so existing installs
// (including production) are byte-for-byte unchanged when these are unset. Set
// DATA_DIR - or the individual *_PATH / *_DIR vars - to relocate state onto a
// mounted volume (used by the Docker image). UNSET resolves to exactly the legacy
// paths: server/db/remote_display.db, server/uploads/, server/certs/.
//
// A location variable holding the STRING "undefined" or "null" is a JS value that was never set,
// written into process.env (which turns every value into a string: `process.env.DATA_DIR = prev`
// with prev undefined). Taken as a path it is relative, so state landed in ./undefined/, and a test
// once wrote a JWT secret into the source tree that way (server/undefined/certs/.jwt_secret). No
// real install names its data folder that, so it is refused here rather than built into a path.
const LOCATION_VARS = ['DATA_DIR', 'DB_PATH', 'UPLOADS_DIR', 'CERTS_DIR', 'AI_JOBS_DIR', 'PLAYER_DIST_DIR',
  'BUNDLED_PLUGINS_DIR', 'PLUGINS_DIR', 'PLUGIN_INBOX_DIR', 'PLUGIN_DATA_DIR', 'SSL_CERT', 'SSL_KEY'];
for (const name of LOCATION_VARS) {
  const v = process.env[name];
  if (v === 'undefined' || v === 'null') {
    throw new Error(`[config] ${name} is the string "${v}", a value that was never set. Unset ${name} (delete process.env.${name}) or give it a real path.`);
  }
}
const DATA_DIR = process.env.DATA_DIR || __dirname;

/*
 * A test process never gets the in-repo database by default. The node test runner sets
 * NODE_TEST_CONTEXT in every test-file process (and the servers those spawn inherit it). Many test
 * files load db/database.js only indirectly (a lib module that requires it), never choose a path,
 * and so used to share server/db/remote_display.db with every other such file in the shard: two of
 * them booting at once raced the boot migrations, and the loser died with "database is locked".
 * With neither DB_PATH nor DATA_DIR set, such a process gets a private database under the OS temp
 * dir instead, removed when it exits. Production never runs with NODE_TEST_CONTEXT set.
 *
 * One fresh directory per process (mkdtemp, so two processes can never share or delete each
 * other's, even across pid namespaces sharing one /tmp). Worker threads re-evaluate this module and
 * must land on the same file, so the choice is handed to them in ST_TEST_DB_DIR as "<pid>:<dir>";
 * a spawned child inherits that variable too, but has another pid and makes its own. Computed once
 * per thread (tests clear the require cache and load config again).
 *
 * Never with NODE_ENV=production, whatever else is set. Every choice is logged with its path.
 */
const TEST_DB_PREFIX = 'st-test-db-';
const TEST_DB_STALE_MS = 6 * 60 * 60 * 1000;

/*
 * A run killed with SIGKILL (or an aborted runner) never reaches the exit hook below and leaves its
 * temp DB behind (~10 MB). Best effort: remove OUR leftovers only, i.e. directories (not symlinks)
 * named st-test-db-<pid>-XXXXXX (or the pid-less st-test-db-XXXXXX), untouched for 6 hours, whose
 * pid is no longer alive. Never throws.
 */
function sweepStaleTestDbDirs(tmp) {
  try {
    const fs = require('fs');
    const now = Date.now();
    for (const name of fs.readdirSync(tmp)) {
      const m = /^st-test-db-(?:(\d+)-)?[A-Za-z0-9]{6}$/.exec(name);
      if (!m) continue;
      try {
        const dir = path.join(tmp, name);
        const st = fs.lstatSync(dir);
        if (!st.isDirectory() || st.isSymbolicLink()) continue;
        let newest = st.mtimeMs;
        for (const f of fs.readdirSync(dir)) {
          const fst = fs.lstatSync(path.join(dir, f));
          newest = Math.max(newest, fst.mtimeMs);
        }
        if (now - newest < TEST_DB_STALE_MS) continue;
        if (m[1]) {
          const pid = Number(m[1]);
          if (pid === process.pid) continue;
          let alive = true;
          try { process.kill(pid, 0); } catch (e) { alive = e.code !== 'ESRCH'; }
          if (alive) continue;
        }
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (_) { /* one entry never stops the sweep */ }
    }
  } catch (_) { /* best effort */ }
}

function testRunnerDbPath() {
  if (!process.env.NODE_TEST_CONTEXT || process.env.DB_PATH || process.env.DATA_DIR) return null;
  if (process.env.NODE_ENV === 'production') return null;
  const KEY = Symbol.for('screentinker.testRunnerDbPath');
  if (globalThis[KEY]) return globalThis[KEY];
  const handed = /^(\d+):(.+)$/.exec(process.env.ST_TEST_DB_DIR || '');
  let dir;
  if (handed && Number(handed[1]) === process.pid) {
    dir = handed[2];
  } else {
    const fs = require('fs');
    const tmp = require('os').tmpdir();
    sweepStaleTestDbDirs(tmp);
    dir = fs.mkdtempSync(path.join(tmp, `${TEST_DB_PREFIX}${process.pid}-`));
    process.env.ST_TEST_DB_DIR = `${process.pid}:${dir}`;
    process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* best effort */ } });
    console.warn(`[config] under node --test with no DB_PATH/DATA_DIR: using a private temp database ${path.join(dir, 'remote_display.db')}`);
  }
  globalThis[KEY] = path.join(dir, 'remote_display.db');
  return globalThis[KEY];
}

const uploadsDir = process.env.UPLOADS_DIR || path.join(DATA_DIR, 'uploads');
const certsDir = process.env.CERTS_DIR || path.join(DATA_DIR, 'certs');

// #146 billing: optional JSON override for the rate card (else the agreement defaults).
// Must be a non-empty array of {minScreens, rate}; anything malformed falls back to null.
function parseBillingRateTable(raw) {
  if (!raw) return null;
  try {
    const t = JSON.parse(raw);
    if (Array.isArray(t) && t.length && t.every(r => typeof r.minScreens === 'number' && typeof r.rate === 'number')) return t;
  } catch (_) { /* fall through to defaults */ }
  return null;
}

const { parseSize } = require('./lib/parse-size');
const { envFlag } = require('./lib/env-flag');

/*
 * ⚠️ THE JWT SECRET SIGNS EVERY SESSION AND KEYS THE ENCRYPTION OF SAVED SECRETS.
 *  - Generated file: written 0600, and an existing one (from 2.x, written with the default umask,
 *    seen world-readable) is chmod'ed 0600 at boot. Best-effort: a filesystem that refuses chmod
 *    (some bind mounts / SMB) must not stop the server.
 *  - From env: the compose examples ship `JWT_SECRET: "set-a-long-random-string"` commented out;
 *    uncommented verbatim, anyone who has read the example can mint sessions. That is REFUSED in
 *    production. Anything else short is only warned about — an in-place upgrade must not stop
 *    booting over a secret that has worked until now, and changing it signs everyone out.
 */
const JWT_PLACEHOLDERS = new Set(['set-a-long-random-string', 'changeme', 'change-me', 'secret', 'your-secret-here']);
function resolveJwtSecret() {
  const fs = require('fs');
  const env = process.env.JWT_SECRET;
  if (env) {
    if (JWT_PLACEHOLDERS.has(env.trim().toLowerCase())) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('[config] JWT_SECRET is the documentation placeholder. Unset it (one is generated under certs/) or set a long random value.');
      }
      console.warn('[config] ⚠️ JWT_SECRET is the documentation placeholder — sessions can be forged by anyone. Unset it or set a long random value. (Refused when NODE_ENV=production.)');
    } else if (env.length < 32) {
      console.warn(`[config] ⚠️ JWT_SECRET is only ${env.length} characters; use at least 32 random characters. (Changing it signs everyone out and makes saved secrets unreadable.)`);
    }
    return env;
  }
  const secretFile = path.join(certsDir, '.jwt_secret');
  if (fs.existsSync(secretFile)) {
    try { if ((fs.statSync(secretFile).mode & 0o077) !== 0) fs.chmodSync(secretFile, 0o600); } catch { /* EPERM etc. */ }
    return fs.readFileSync(secretFile, 'utf8').trim();
  }
  const secret = require('crypto').randomBytes(64).toString('hex');
  try {
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, secret, { mode: 0o600 });
  } catch {}
  return secret;
}
const backstop = require('./lib/backstop-limit');

module.exports = {
  /*
   * #trigger-ingress: let the SERVER hold the LAN trigger door open and forward what arrives to the
   * addressed device. Off by default — opening an unauthenticated LAN port on the server is a
   * different security posture from opening one on a panel, and must be a deliberate choice.
   * Needed wherever a player cannot bind a socket itself (BrightSign's server-on-a-player widget
   * has no Node), and useful where a control system can reach the server but not each screen.
   */
  triggerIngress: envFlag(process.env.TRIGGER_INGRESS),
  /** UDP port for the server-side door. Only bound when triggerIngress is on. */
  triggerIngressUdpPort: Number(process.env.TRIGGER_INGRESS_UDP_PORT || 7847),

  /*
   * Global abuse backstop (lib/backstop-limit.js says who shares a bucket and why these numbers).
   * Requests per minute: per credential, and per anonymous IP. 0 on the first turns the backstop
   * off entirely; 0 on the second stops limiting anonymous requests only.
   */
  rateLimitBackstop: backstop.parseLimit(process.env.RATE_LIMIT_BACKSTOP, backstop.DEFAULT_IDENTITY_MAX),
  rateLimitBackstopAnon: backstop.parseLimit(process.env.RATE_LIMIT_BACKSTOP_ANON, backstop.DEFAULT_ANON_MAX),
  /*
   * Content-library WRITES (move, rename, tag, delete, upload-session creation) per minute, per IP
   * and endpoint. Reads and chunk traffic of an open upload session are not counted here. Raise it
   * for an office behind one NAT doing bulk library work; 0 turns this limiter off (the backstop
   * above still applies).
   */
  rateLimitContent: backstop.parseLimit(process.env.RATE_LIMIT_CONTENT, 30),
  /*
   * Chunk requests (PATCH/GET/DELETE/finalize) on an upload session that is already open, per
   * minute, per IP. Chunks are 1 MB, or 2 / 4 MB for files from 64 / 512 MB (upload-session
   * chunkSizeFor), sent one after another, so 4800/min covers a gigabit LAN upload of a big file and
   * stays under the backstop's 6000/min per identity. The dashboard waits out a 429 (Retry-After)
   * and resends the same chunk. 0 turns this limiter off (the backstop still applies).
   */
  rateLimitUploadChunks: backstop.parseLimit(process.env.RATE_LIMIT_UPLOAD_CHUNKS, 4800),

  port: process.env.PORT || 3001,
  accessLogEnabled: envFlag(process.env.ACCESS_LOG),
  // Platform Traffic page: the host's monthly transfer allowance in GB (outbound), 0 = none shown.
  // Many VPS plans include one (e.g. 20000 for 20 TB); the page shows month-to-date against it.
  trafficMonthlyQuotaGb: Math.max(0, Number(process.env.TRAFFIC_MONTHLY_QUOTA_GB) || 0),
  httpsPort: process.env.HTTPS_PORT || 3443,
  dataDir: DATA_DIR,
  /*
   * Player install files BUNDLED IN THE RELEASE IMAGE (the signed ScreenTinker.apk and its .version
   * sidecar, the .wgt and both .ipk builds). scripts/finalize-release.sh adds them as a last layer on
   * the published image (docker/Dockerfile.players), at /app/player-dist. Every player cache checks
   * this LAST: an operator's copy under DATA_DIR wins, and so does the repo-root copy a git + systemd
   * install serves (prod: /opt/screentinker/ScreenTinker.apk). Outside the image the default
   * (<repo>/player-dist) does not exist, so a native install resolves exactly as before.
   */
  playerDistDir: process.env.PLAYER_DIST_DIR || path.join(__dirname, '..', 'player-dist'),
  dbPath: process.env.DB_PATH || testRunnerDbPath() || path.join(DATA_DIR, 'db', 'remote_display.db'),
  uploadsDir,
  contentDir: path.join(uploadsDir, 'content'),
  /*
   * Background AI jobs (lib/ai-jobs.js): the Designer's generated pictures while a job is kept (an
   * hour), and this server's job-owner id. NOT under uploadsDir, so no static route serves them, and
   * not in the database, which is backed up and sensitive to large writes. Next to the private test
   * database under node --test, so a test run never writes into the source tree.
   */
  // AI_JOBS_DIR moves it, as UPLOADS_DIR moves the uploads.
  aiJobsDir: process.env.AI_JOBS_DIR ? path.resolve(process.env.AI_JOBS_DIR) : (testRunnerDbPath() ? path.join(path.dirname(testRunnerDbPath()), 'ai-jobs') : path.join(DATA_DIR, 'ai-jobs')),
  // ⚠️ NOT under contentDir. Fonts are not playlist content — they are never listed in the library,
  // never assigned to a screen, and are served from their own mount with headers a font needs and
  // content does not (see the /fonts mount in server.js).
  fontsDir: path.join(uploadsDir, 'fonts'),
  screenshotsDir: path.join(uploadsDir, 'screenshots'),
  certsDir,
  /*
   * Server folder sync (lib/server-folder.js, docs/onprem-smb-share.md): folders on THIS machine's
   * disk, typically a mounted SMB share, that a workspace may sync into its library. Comma-separated
   * absolute paths, each optionally labelled (`Signage=/mnt/signage`). Unset = the feature does not
   * exist: no API, no UI.
   * ⚠️ EVERY WORKSPACE ON THE SERVER can pick folders under these roots (an org owner/admin adds
   * them). Leave it unset on a multi-tenant or hosted server.
   */
  serverFolderRoots: String(process.env.SERVER_FOLDER_ROOTS || '').split(',').map((s) => s.trim()).filter(Boolean),
  // Refuse a root that is not a mount point (an unmounted share is an EMPTY directory). `false` for a
  // root that is an ordinary directory on a local disk.
  serverFolderRequireMount: String(process.env.SERVER_FOLDER_REQUIRE_MOUNT || 'true').toLowerCase() !== 'false',
  // A file modified this recently is probably still being copied onto the share: picked up next sync.
  serverFolderSettleSec: (() => { const n = Number(process.env.SERVER_FOLDER_SETTLE_SEC); return Number.isFinite(n) && n >= 0 ? Math.min(n, 3600) : 60; })(),
  frontendDir: path.join(__dirname, '..', 'frontend'),
  // #155/#161: self-update (OTA) master switch. When false, the server offers NO update
  // to ANY device (/api/update/check returns update_available:false), so an MDM/operator
  // owns updates instead of the app self-installing (which prompts a confirm dialog on
  // managed panels). Per-device override lives on devices.ota_enabled; the app additionally
  // stands down on its own when a foreign device owner (MDM) manages it.
  otaEnabled: process.env.OTA_ENABLED !== 'false',

  /* ==========================================================================================
   * MESH (2.0) — off by default and INVISIBLE.
   *
   * ⚠️ Both flags default to off, and with them off there is no new UI, no new route, no background
   * work and no schema behaviour. A user who never sets them must not be able to tell the mesh
   * exists. That is a stated guarantee of the directive, not an implementation detail — the Phase 0
   * schema is empty tables precisely so this holds.
   *
   * TWO FLAGS, NOT ONE, because accepting observation and becoming an observer are different risks
   * with different blast radii. A node that accepts enrollments is exposing its own data upward on
   * someone else's request; a node that enrols upward is choosing to report. An operator may well
   * want one and not the other, and a single flag would force them to take both.
   * ========================================================================================== */

  // May this node mint pairing codes and accept children? Required to act as hub/proxy/relay/sink.
  meshAcceptEnrollment: ['1', 'true', 'yes'].includes(
    String(process.env.MESH_ACCEPT_ENROLLMENT || '').toLowerCase()),

  // May this node enrol upward to a parent?
  meshAllowUplink: ['1', 'true', 'yes'].includes(
    String(process.env.MESH_ALLOW_UPLINK || '').toLowerCase()),

  // Runtime depth cap. ⚠️ Stays at 2 until Phase 4: two tiers must run against real hardware before
  // multi-hop relay, deep clock skew and aggregate fidelity are anything but theory.
  meshMaxDepth: parseInt(process.env.MESH_MAX_DEPTH) || 2,

  // Oldest peer this node will form an edge with. ⚠️ `2.0.0-0`, not `2.0.0`: a prerelease sorts
  // BELOW its own release, so the tighter-looking floor refuses every 2.0.0-alpha node — including
  // one running identical code. See server/lib/mesh/node-identity.js.
  meshMinNodeVersion: process.env.MESH_MIN_NODE_VERSION || '2.0.0-0',

  /*
   * Scale-out (docs/scale-out-design.md §5.2, §10). A replica forwards every write for a COPIED
   * workspace here. ⚠️ OPERATOR-TYPED, NO DEFAULT (I9): nothing learns this from the edge, nothing
   * discovers it, and `test_no_builtin_primary_url` asserts no host-shaped literal is ever used as
   * a fallback. Unset means writes for copied workspaces answer 409 read_only_replica.
   * PRIMARY_REDIRECT=1 answers 307 instead of proxying — only for a deployment where both nodes
   * share an origin behind one load balancer, because browsers drop Authorization on a
   * cross-origin redirect.
   */
  primaryUrl: String(process.env.PRIMARY_URL || '').trim().replace(/\/+$/, '') || null,
  // Scale-out C3: disk a replica may spend on cached media, PER primary (edge). 10 GiB unless set.
  replicaCacheBytes: (() => { const n = Number(process.env.REPLICA_CACHE_BYTES); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 10 * 1024 * 1024 * 1024; })(),
  primaryRedirect: ['1', 'true', 'yes'].includes(String(process.env.PRIMARY_REDIRECT || '').toLowerCase()),
  /*
   * Scale-out dial-out (lib/mesh/dial-out.js): join PRIMARY_URL at boot with an invite minted there,
   * so an installed replica pairs itself. Ignored once an edge to that primary exists. ROLES are the
   * extras this server takes on besides the copy (caches-content, terminates-players).
   */
  replicaJoinCode: String(process.env.REPLICA_JOIN_CODE || '').trim() || null,
  replicaJoinRoles: String(process.env.REPLICA_JOIN_ROLES ?? 'caches-content').split(',').map((r) => r.trim()).filter(Boolean),
  replicaJoinTlsVerify: !['0', 'false', 'no'].includes(String(process.env.REPLICA_JOIN_TLS_VERIFY || '').toLowerCase()),
  // Browser origins allowed to call /mcp cross-origin (comma-separated, exact match). Empty = none:
  // MCP clients are native or server-side and need no CORS. See the note on mcpCors in server.js.
  mcpCorsOrigins: String(process.env.MCP_CORS_ORIGINS || '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean),

  /* ==========================================================================================
   * PLUGINS — off by default and INVISIBLE.
   *
   * ⚠️ With PLUGINS_ENABLED unset there is no scan, no require() of plugin code, no /plugins
   * static mount, and /api/admin/plugins 404s. A user who never sets the flag must not be able
   * to tell the loader exists. That is the same guarantee mesh makes, for the same reason:
   * loading operator-supplied Node is a different security posture from running the app.
   *
   * TWO DIRECTORIES, NOT ONE. Bundled samples live in the repo (plugins/ next to server/).
   * Operator-installed copies live under DATA_DIR/plugins so they survive git pull / image
   * replace. Same id in both: data-dir wins.
   * ========================================================================================== */
  pluginsEnabled: ['1', 'true', 'yes'].includes(
    String(process.env.PLUGINS_ENABLED || '').toLowerCase()),
  bundledPluginsDir: process.env.BUNDLED_PLUGINS_DIR || path.join(__dirname, '..', 'plugins'),
  dataPluginsDir: process.env.PLUGINS_DIR || path.join(DATA_DIR, 'plugins'),
  // Quarantine for uploaded plugin zips. Not a plugin root — the loader never scans it.
  pluginInboxDir: process.env.PLUGIN_INBOX_DIR || path.join(DATA_DIR, 'plugin-inbox'),
  // Per-plugin storage (api.dataDir(): <this>/<plugin id>). Not a plugin root; never scanned or required.
  pluginDataDir: process.env.PLUGIN_DATA_DIR || path.join(DATA_DIR, 'plugin-data'),

  // App-level heartbeat. Checker runs every heartbeatInterval and marks
  // devices offline if last_heartbeat is older than heartbeatTimeout.
  // Env override for self-hosters on slow/jittery networks (issue #3:
  // reporter found raising HEARTBEAT_TIMEOUT to 60s reduced false offlines).
  heartbeatInterval: parseInt(process.env.HEARTBEAT_INTERVAL) || 10000,
  heartbeatTimeout:  parseInt(process.env.HEARTBEAT_TIMEOUT)  || 45000,
  // #777: minimum gap between a device's heartbeat SIDE EFFECTS (DB writes, telemetry row, dashboard
  // push). Liveness is still recorded on every beat. Players beat every 15s+, so 5s only bites a
  // misbehaving client. 0 disables the floor.
  // Whole milliseconds only: "5s" or "5e3" would parseInt to 5 (no floor at all), so anything that is
  // not a plain non-negative integer falls back to the default.
  heartbeatMinIntervalMs: /^\d+$/.test(String(process.env.HEARTBEAT_MIN_INTERVAL_MS || '').trim())
    ? parseInt(process.env.HEARTBEAT_MIN_INTERVAL_MS, 10) : 5000,
  // How long the server holds commands/playlist-updates for a device that's
  // offline at emit time (ms). On reconnect within this window, queued events
  // are flushed in order. Past TTL they're dropped. See lib/command-queue.js.
  commandQueueTtlMs: parseInt(process.env.COMMAND_QUEUE_TTL_MS) || 30000,
  // Engine.IO transport-level ping/pong. Raised from Socket.IO defaults
  // (25000/20000) because TV WebKits (LG webOS, older Tizen) miss pongs
  // under decode load - tighter values cause spurious transport drops.
  // #148: faster half-open detection WITHOUT reintroducing that risk — we lower only the
  // PING INTERVAL (probe more often), keeping the deliberately-generous 30s pong TIMEOUT so a
  // decode-loaded TV WebKit still has the full window to answer. Detection = interval +
  // timeout = 45s (was 60s); the client inherits these via the handshake so BOTH ends detect
  // a dead peer ~25% sooner. Do NOT drop pingTimeout below ~30s (see the decode-load note).
  pingInterval: parseInt(process.env.PING_INTERVAL) || 15000,
  pingTimeout:  parseInt(process.env.PING_TIMEOUT)  || 30000,
  // #148 Item 4: TCP SO_KEEPALIVE idle delay — OS-level dead-peer probing independent of the
  // app ping, so a half-open TCP can't persist indefinitely.
  tcpKeepAliveMs: parseInt(process.env.TCP_KEEPALIVE_MS) || 20000,
  // Upload ceiling, #233. Accepts bytes or a suffix (MAX_FILE_SIZE=2GB). An env var is a
  // string, so this must be parsed rather than used directly — multer's limits.fileSize wants a
  // number, and an unparseable value falls back to the default rather than becoming NaN, which
  // would reject every upload. NOTE: a reverse proxy caps the request body independently
  // (nginx client_max_body_size, and any CDN in front) and returns 413 before the app is
  // reached, so raising this alone is not enough — see the README.
  maxFileSize: parseSize(process.env.MAX_FILE_SIZE, 500 * 1024 * 1024), // default 500MB
  thumbnailWidth: 320,
  screenshotQuality: 70,
  // SSL: drop your Cloudflare Origin cert + key in certs/ folder
  // or set env vars SSL_CERT and SSL_KEY to custom paths
  sslCert: process.env.SSL_CERT || path.join(certsDir, 'cert.pem'),
  sslKey: process.env.SSL_KEY || path.join(certsDir, 'key.pem'),
  // Auth
  jwtSecret: resolveJwtSecret(),
  jwtExpiry: '7d',
  /*
   * Google and Microsoft sign-in are configured through lib/oidc-providers.js, which reads
   * process.env directly — there is nothing here for it to read, so these fields were dead, and
   * `microsoftTenantId` defaulting to 'common' actively contradicted the provider code, which now
   * REFUSES 'common' (it advertises a template issuer that can never match, and accepting it means
   * accepting tokens from every Azure tenant — nOAuth). Removed rather than left as a trap for the
   * next person who greps for where Microsoft SSO is configured.
   */
  // Stripe (optional - for paid subscriptions)
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  // Microsoft Graph email sender (services/email.js). Required for actual
  // delivery; absent values short-circuit to a stdout fallback for local dev.
  graphTenantId: process.env.GRAPH_TENANT_ID || '',
  graphClientId: process.env.GRAPH_CLIENT_ID || '',
  graphClientSecret: process.env.GRAPH_CLIENT_SECRET || '',
  graphSenderEmail: process.env.GRAPH_SENDER_EMAIL || '',
  graphSenderName: process.env.GRAPH_SENDER_NAME || 'ScreenTinker',
  // Dev safety net: comma-separated allow-list of recipient emails. When set,
  // sends to any address NOT in the list are suppressed (logged but not posted
  // to Graph). Intended for local dev that pulls fresh prod DB copies - keeps
  // us from accidentally emailing real prod users. UNSET on prod systemd unit.
  graphDevRestrictTo: process.env.GRAPH_DEV_RESTRICT_TO || '',
  // Email transport selector for services/email.js: "graph" (default, Microsoft
  // Graph) or "smtp" (nodemailer). Lets self-hosters without an Azure/M365 setup
  // use a standard mail server (Postfix, Gmail, Mailgun, SendGrid, corp relay).
  emailTransport: process.env.EMAIL_TRANSPORT || 'graph',
  // SMTP transport (used when EMAIL_TRANSPORT=smtp). SMTP_SECURE=true is implicit
  // TLS on 465; false is STARTTLS on 587. User/password are optional so an
  // unauthenticated localhost relay works; if SMTP_USER is set, SMTP_PASSWORD is
  // required. SMTP_FROM is the envelope/display From ("Name <addr>" or "addr").
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : 0,
  smtpSecure: envFlag(process.env.SMTP_SECURE),
  smtpUser: process.env.SMTP_USER || '',
  smtpPassword: process.env.SMTP_PASSWORD || '',
  smtpFrom: process.env.SMTP_FROM || '',
  // Self-hosted mode: if true, first user gets enterprise plan and no billing. Read with lib/env-flag
  // (1/true/yes/on, any case); server.js warns at boot about a value it does not understand.
  selfHosted: envFlag(process.env.SELF_HOSTED),
  // Self-hosted only: the operator's own terms / privacy pages. /legal/terms and /legal/privacy
  // redirect there; unset = a neutral page (lib/self-hosted-legal.js), never the hosted service's.
  termsUrl: require('./lib/self-hosted-legal').cleanUrl(process.env.TERMS_URL),
  privacyUrl: require('./lib/self-hosted-legal').cleanUrl(process.env.PRIVACY_URL),
  // 3.0: what LATER signups get on a self-hosted instance (the first account is always enterprise).
  // 'enterprise' (default): no trial clock, no limits - the operator owns the box. 'trial': the 2.x
  // behaviour (14-day Pro trial, then Free), for an operator who uses plans to ration accounts.
  // 3.0: self-hosted operators see an occasional, dismissible GitHub Sponsors ask (frontend
  // plan-nudges.js). ST_HIDE_SPONSOR=true turns it off for the whole instance.
  hideSponsor: envFlag(process.env.ST_HIDE_SPONSOR),
  // Hide the pairing-screen QR code (lib/pair-link.js, GET /api/pair-qr.png); screens show the 6-digit code alone.
  hidePairingQr: envFlag(process.env.ST_HIDE_PAIRING_QR),
  // #1069: hide dashboard pages on this instance, one switch each: ST_HIDE_MIXER, ST_HIDE_WALLS,
  // ST_HIDE_QUEUE, ST_HIDE_CURBSIDE, ST_HIDE_KIOSK, ST_HIDE_QR_CODES (true/1/yes). Sets hideMixer,
  // hideWalls, hideQueue, hideCurbside, hideKiosk and hideQrCodes. What each one does: lib/hidden-pages.js.
  ...require('./lib/hidden-pages').fromEnv(process.env),
  selfHostedSignupPlan: String(process.env.SELF_HOSTED_SIGNUP_PLAN || 'enterprise').toLowerCase() === 'trial' ? 'trial' : 'enterprise',
  // #116: opt-in UI gate. When true, hides the Subscription nav item + billing view
  // and bounces #/billing to the dashboard. Default off, so existing deployments are
  // unchanged. UI-only — /api/subscription/* stays in place (internal usage reads).
  hideBilling: envFlag(process.env.HIDE_BILLING),
  // Disable public registration (OAuth auto-signup is also blocked when set).
  // First-user setup is still allowed so a fresh install can be initialized.
  disableRegistration: envFlag(process.env.DISABLE_REGISTRATION),
  // #166 escape hatch: let players self-update EVEN WHEN an MDM/DPC owns the device.
  // Off by default, because the default is the safe one — on a managed panel the install
  // confirm dialog can't be reliably auto-dismissed and ends up sitting over customer content,
  // and the MDM is normally the thing that pushes packages. Set this only when you run an MDM
  // that does NOT distribute the player and you want ScreenTinker's OTA to own updates instead.
  // Advertised to players in /api/update/check as `allow_managed`; a player that doesn't
  // understand the field simply keeps its own behaviour.
  // Deliberately STRICT (true/1 only, test/ota-allow-managed-config.test.js), not lib/env-flag: it
  // turns on an unsafe behaviour, so a loose spelling must stay off.
  otaAllowManagedDevices: ['true', '1'].includes(String(process.env.OTA_ALLOW_MANAGED_DEVICES || '').toLowerCase()),
  // Redirect / -> /app instead of serving the marketing landing page.
  // For self-hosted internal deployments that don't want the public homepage.
  disableHomepage: envFlag(process.env.DISABLE_HOMEPAGE),
  /*
   * View-only display access (lib/view-access.js): a read-only /view/<token> link per display, off
   * per display until an admin turns it on. This switch removes the feature from the whole instance.
   * Default: ON for self-hosted, OFF for the hosted cloud; VIEW_ONLY_ENABLED=true|false overrides.
   */
  viewOnlyEnabled: process.env.VIEW_ONLY_ENABLED !== undefined && process.env.VIEW_ONLY_ENABLED !== ''
    ? envFlag(process.env.VIEW_ONLY_ENABLED)
    : envFlag(process.env.SELF_HOSTED),
  /*
   * Proxies whose X-Forwarded-For the view-only NETWORK check believes (comma-separated IPs/CIDRs,
   * or proxy-addr names such as loopback). Empty = believe only the TCP peer. ⚠️ Deliberately NOT the
   * app-wide trust list, which trusts every private address and would let any LAN host claim to be
   * inside an allowed range.
   */
  // #1007: the word `cloudflare` stands for Cloudflare's published edge ranges (config/cloudflareIps.js),
  // so an install behind Cloudflare need not paste them. Before, it was an invalid entry that made the
  // whole list trust nothing, so no working configuration changes meaning.
  viewTrustedProxies: String(process.env.VIEW_TRUSTED_PROXIES || '').split(',').map((s) => s.trim()).filter(Boolean)
    .flatMap((s) => (s.toLowerCase() === 'cloudflare' ? require('./config/cloudflareIps').cloudflareIps : [s])),
  /*
   * #1007 LAN fence, the INSTANCE half (lib/lan-fence.js, docs/lan-fence.md): the networks that the
   * login-free writes (triggers, inbound hooks, room panels, staff links, visitor pages) are accepted
   * from. Comma-separated CIDRs or `private` / `lan` / `loopback`. Unset = no instance fence, exactly
   * as before. Self-hosted only: on a hosted (multi-tenant) server it is ignored and each workspace
   * sets its own. LAN_FENCE_SCOPES picks the families (default screens,automation,staff).
   */
  lanFence: String(process.env.LAN_FENCE || '').trim(),
  lanFenceScopes: String(process.env.LAN_FENCE_SCOPES || '').trim(),
  // Issue #12: auto-create a personal org + Default workspace for self-service
  // signups (public register + OAuth). Defaults TRUE so single-tenant and the
  // hosted self-service flow are unaffected; set AUTO_CREATE_ORG_ON_SIGNUP=false
  // on MSP-style deployments where an admin/operator assigns users to existing
  // orgs after signup instead.
  autoCreateOrgOnSignup: !['false', '0'].includes(String(process.env.AUTO_CREATE_ORG_ON_SIGNUP || '').toLowerCase()),

  // #142 event-loop lag telemetry (services/loop-lag.js). perf_hooks
  // monitorEventLoopDelay is C++-backed, so continuous sampling is cheap. Each
  // window's p99 is persisted to event_loop_lag (bounded: indexed + pruned from
  // day one) and drives the banded load level the reconnect throttle reads.
  lagSampleIntervalMs: parseInt(process.env.LAG_SAMPLE_INTERVAL_MS) || 1000,
  lagResolutionMs: parseInt(process.env.LAG_RESOLUTION_MS) || 20,
  lagTelemetryRetentionDays: parseFloat(process.env.LAG_TELEMETRY_RETENTION_DAYS) || 3,
  lagPruneIntervalMs: parseInt(process.env.LAG_PRUNE_INTERVAL_MS) || 3600000,
  // Banded load levels from the window p99 (ms). Asymmetric by design: a band is
  // entered immediately when its up-threshold is crossed (tighten fast), but
  // released only one step at a time after lagReleaseSamples consecutive samples
  // fall below a deadband (release slow), so small fluctuations don't flap it.
  // Bands ONLY scale how hard an already-flagged device is throttled; a healthy
  // device is never gated by global lag.
  lagElevatedMs: parseInt(process.env.LAG_ELEVATED_MS) || 100,
  lagCriticalMs: parseInt(process.env.LAG_CRITICAL_MS) || 250,
  lagReleaseSamples: parseInt(process.env.LAG_RELEASE_SAMPLES) || 5,
  /*
   * ⚠️ #307: how many sampling windows the band is decided over. One window's p99 is that window's
   * MAXIMUM (a ~49-record histogram has no 99th percentile to speak of), so a single window is a
   * measure of the worst 20ms bucket in a second, not of load. The median across this many windows
   * is what the band actually reads.
   */
  lagBandWindowSamples: parseInt(process.env.LAG_BAND_WINDOW_SAMPLES) || 15,
  /*
   * #307: how many stranded plays each maintenance sweep closes. Bounded because the table has
   * 1.44M rows on a synchronous driver — the backlog drains over successive sweeps rather than in
   * one long UPDATE, which is the failure this whole issue is about.
   */
  strandedPlayBatch: parseInt(process.env.STRANDED_PLAY_BATCH) || 500,
  strandedPlayMaxBatchesPerSweep: parseInt(process.env.STRANDED_PLAY_MAX_BATCHES) || 4,

  // #142 load-aware per-device reconnect throttle (lib/reconnect-throttle.js).
  // The verdict of WHO is misbehaving is ALWAYS per-device (keyed on device_id):
  // a device is flagged only when it exceeds reconnectBaseMax genuine reconnects
  // per reconnectWindowMs. Global lag never flags a healthy device — the lag band
  // only MULTIPLIES how hard an already-flagged device is backed off.
  reconnectWindowMs: parseInt(process.env.RECONNECT_WINDOW_MS) || 10000,
  reconnectBaseMax: parseInt(process.env.RECONNECT_BASE_MAX) || 5,
  // Absolute per-device ceiling, independent of band AND of warm-up: no device may
  // exceed this many reconnects/window no matter what the adaptive logic computes,
  // so a slow-ramp attacker can't train its way through.
  reconnectHardCeiling: parseInt(process.env.RECONNECT_HARD_CEILING) || 20,
  // Server-enforced backoff for a flagged device: baseBackoff * 2^(level-1) * band
  // multiplier, capped at maxBackoff. Level escalates while it keeps storming
  // (tighten fast) and decays one step per reconnectReleaseMs of calm (release slow).
  reconnectBaseBackoffMs: parseInt(process.env.RECONNECT_BASE_BACKOFF_MS) || 1000,
  reconnectMaxBackoffMs: parseInt(process.env.RECONNECT_MAX_BACKOFF_MS) || 60000,
  reconnectMaxLevel: parseInt(process.env.RECONNECT_MAX_LEVEL) || 10,
  reconnectReleaseMs: parseInt(process.env.RECONNECT_RELEASE_MS) || 30000,
  // #146 evict idle reconnect-throttle buckets so per-device state can't grow
  // unbounded over churned device_ids (the sweep ota-breaker has but the #142
  // throttle lacked). A device quiet this long has its bucket dropped.
  reconnectIdleResetMs: parseInt(process.env.RECONNECT_IDLE_RESET_MS) || 60 * 60 * 1000,
  // #146 hardening — SUSTAINED flap limiter (lib/flap-limiter.js). The #142 burst
  // throttle trips at reconnectBaseMax/reconnectWindowMs (5/10s) — a device flapping
  // every 3-5s does ~2-3/10s and passes clean, yet each cycle is an expensive
  // register+playlist build+acks and one status_log row. This SEPARATE limiter catches
  // sustained flapping over a long window. Keyed via the identity fallback chain
  // (device_id -> fingerprint -> device_token -> ONE global anon bucket), NEVER IP
  // (SNAT collapses the fleet into one key). In-memory (persists now that Item A ends
  // the restart loop); bounded by an idle sweep + the single anon bucket.
  flapLimiterEnabled: process.env.FLAP_LIMITER_ENABLED !== 'false',              // #146 P1.3 kill switch
  connectRateWindowMs: parseInt(process.env.CONNECT_RATE_WINDOW_MS) || 300000,   // 5 min
  connectRateMax: parseInt(process.env.CONNECT_RATE_MAX) || 20,                  // per identity per window
  connectRateAnonMax: parseInt(process.env.CONNECT_RATE_ANON_MAX) || 60,         // the shared global anon bucket, higher (collective)
  connectRateCooldownMs: parseInt(process.env.CONNECT_RATE_COOLDOWN_MS) || 60000, // refuse window after a trip
  connectRateIdleMs: parseInt(process.env.CONNECT_RATE_IDLE_MS) || 2 * 300000,   // sweep buckets idle this long
  // after this many trips within a window the identity is auto-quarantined — an
  // IN-MEMORY, TIME-LIMITED refusal (NOT a DB block; the devices.blocked column is only
  // ever written by an operator). Self-heals after connectRateQuarantineMs. 0 = off.
  connectRateQuarantineTrips: parseInt(process.env.CONNECT_RATE_QUARANTINE_TRIPS) || 5,
  connectRateQuarantineMs: parseInt(process.env.CONNECT_RATE_QUARANTINE_MS) || 30 * 60 * 1000,
  // Cold start: for this long after process start, lag is high while the whole
  // fleet reconnects at once. Treat leniently — force the 'normal' band and apply
  // only the hard ceiling (no rate-band throttle) so a deploy can't throttle
  // healthy screens. Throttle state is in-memory and resets on restart.
  reconnectWarmupMs: parseInt(process.env.RECONNECT_WARMUP_MS) || 30000,
  // #148 patch2: per-device session-settle debounce window. A device opening duplicate/rapid
  // sockets within this window keeps its LIVE incumbent and the duplicate is soft-refused, so
  // it converges on one connection and stays online (closes the reconnect-throttle warm-up
  // gap). Warm-up-independent. ~2-3s: long enough to swallow a burst, short enough that a
  // genuine move (after the incumbent is gone / the window passes) is accepted within seconds.
  sessionSettleWindowMs: parseInt(process.env.SESSION_SETTLE_WINDOW_MS) || 2500,
  reconnectBandElevatedMult: parseFloat(process.env.RECONNECT_BAND_ELEVATED_MULT) || 2,
  reconnectBandCriticalMult: parseFloat(process.env.RECONNECT_BAND_CRITICAL_MULT) || 4,

  // #142 device_status_log retention. A GLOBAL scheduled sweep (pruneStatusLog in
  // db/database.js, run on startup + the heartbeat interval) deletes rows older
  // than this across ALL devices — covering what the per-device insert-time prune
  // in deviceSocket.js misses: removed/idle devices that never insert again, and
  // the heartbeat.js offline_timeout insert that bypasses logDeviceStatus. Default
  // is LOWER than the old hardcoded 7 days (the reporter's bloat happened under 7d);
  // 2-3 days is plenty for the dashboard's 24h uptime view + diagnostics.
  statusLogRetentionDays: parseFloat(process.env.STATUS_LOG_RETENTION_DAYS) || 3,
  // #240 device_telemetry age retention (pruneTelemetryRetention in db/database.js). The
  // per-heartbeat row cap only trims devices that are still reporting; this closes the
  // rows left behind by ones that stopped. 30d matches the uptime report's default window,
  // so it can only remove rows the report would not have shown anyway.
  telemetryRetentionDays: parseFloat(process.env.TELEMETRY_RETENTION_DAYS) || 30,
  // #146 HARD per-device row-count ceiling on device_status_log, enforced by the
  // global sweep alongside the age delete above. Age-based retention can't bound a
  // write storm (rows are all younger than the window), so a reconnect storm grew
  // the table to 1.1M. This cap keeps only the newest N transitions per device, so
  // the table is bounded by (devices * N) REGARDLESS of churn — and the very first
  // sweep trims the existing backlog (table healthy now, not in retentionDays).
  statusLogMaxRowsPerDevice: parseInt(process.env.STATUS_LOG_MAX_ROWS_PER_DEVICE) || 500,
  // #146 hardening: max rows any single synchronous maintenance DELETE may touch. All
  // table-growth sweeps (status_log, play_logs, provisioning cascade, event_loop_lag,
  // telemetry) delete in batches of this size, yielding to the event loop between
  // batches, so no sweep can block the loop regardless of table size. Keep well under
  // the ~50ms invariant per batch.
  /*
   * Raw proof-of-play retention. Was hardcoded `90 * 86400` in services/heartbeat, the only
   * retention window in the system that could not be configured — device_events and
   * event_loop_lag both read theirs from here.
   *
   * ⚠️ LOWERING THIS DESTROYS RAW ROWS, but not the proof-of-play record: services/play-rollup
   * aggregates every hour into play_log_hourly BEFORE the prune is allowed past it, and reports
   * read the aggregate for anything older than the raw floor. Raw is what you need for
   * per-play debugging and exact device-local day boundaries; the rollup is what you need for
   * "how many times did this play in August".
   *
   * Left at 90 on purpose while the rollup is proven against live reports. Measured on
   * production 2026-09-29: 90 days of raw is ~3.4 GB at the current insert rate, 30 days is
   * ~1.1 GB, and a YEAR of hourly rollups is ~108 MB.
   */
  playLogRetentionDays: parseFloat(process.env.PLAY_LOG_RETENTION_DAYS) || 90,
  // 3.0 energy & carbon (lib/energy, docs/energy.md): the hourly on-time table feeds the four-week
  // what-if suggestions only, the daily one a year's ESG report plus a month. Both pruned in chunks.
  energy: {
    hourlyRetentionDays: parseFloat(process.env.ENERGY_HOURLY_RETENTION_DAYS) || 35,
    dailyRetentionDays: parseFloat(process.env.ENERGY_DAILY_RETENTION_DAYS) || 400,
  },
  statusLogPruneBatch: parseInt(process.env.STATUS_LOG_PRUNE_BATCH) || 2000,
  // #146 P1.3 kill switch: when false, interval maintenance runs regardless of loop-lag
  // band (disables the band-gate that skips maintenance while loaded). Startup prune is
  // never band-gated regardless.
  maintenanceBandGateEnabled: process.env.MAINTENANCE_BAND_GATE_ENABLED !== 'false',
  // #146 hardening (Item C) — /download/apk GLOBAL guards (NOT per-IP; SNAT collapses
  // the fleet to one IP). Concurrency + rate caps + critical-band shed protect the loop
  // and IO from a download flood; the aggregate counter makes a flood VISIBLE (the old
  // per-IP-per-10min log throttle hid it under SNAT).
  otaDownloadGuardEnabled: process.env.OTA_DOWNLOAD_GUARD_ENABLED !== 'false',  // #146 P1.3 kill switch
  otaDownloadMaxConcurrent: parseInt(process.env.OTA_DOWNLOAD_MAX_CONCURRENT) || 10,
  otaDownloadMaxPerWindow: parseInt(process.env.OTA_DOWNLOAD_MAX_PER_WINDOW) || 120,
  otaDownloadWindowMs: parseInt(process.env.OTA_DOWNLOAD_WINDOW_MS) || 60000,
  otaApkRefreshMs: parseInt(process.env.OTA_APK_REFRESH_MS) || 60000,
  // #146 observability: rolling window for the /api/status.debug throughput counters, so
  // "lastWindow" is comparable across subsystems.
  debugStatsWindowMs: parseInt(process.env.DEBUG_STATS_WINDOW_MS) || 60000,
  // #146: env DEFAULT for the /api/status debug block; a persisted app_settings value
  // (admin toggle) overrides this once set. Default on (matches prior behavior).
  statusDebugEnabled: process.env.STATUS_DEBUG_ENABLED !== 'false',

  // #146 BILLING — usage metering per the ByteTinker–Bold Media distribution agreement.
  // This is the contractual system-of-record; the DEFAULTS BELOW ARE THE AGREEMENT. Change
  // them only if the contract changes. Single GLOBAL rate card for now — per-tenant rate
  // cards are a future concern (would key the table by workspace/org).
  billing: {
    // ASD (Active Screen-Day) denominator = a "standard 8-hour day" → 8*3600 = 28800s.
    hoursPerDay: parseInt(process.env.BILLING_HOURS_PER_DAY) || 8,
    // FLAT (not marginal) tier: the single rate whose minScreens is the greatest ≤ the
    // month's total Billable Screens applies to ALL of them. Ascending by minScreens.
    rateTable: parseBillingRateTable(process.env.BILLING_RATE_TABLE) || [
      { minScreens: 1,    rate: 1.50 },
      { minScreens: 500,  rate: 1.25 },
      { minScreens: 1000, rate: 1.00 },
    ],
    // device_usage_daily is tiny (1 row/device/day) and retained long; pruned (chunked)
    // beyond this so it can never bloat-then-freeze.
    usageRetentionDays: parseInt(process.env.BILLING_USAGE_RETENTION_DAYS) || 400,
    // Accumulator: UPSERT chunk size per transaction (chunked so a huge fleet can't block
    // the loop), and the max seconds credited per accrual tick — a stall/restart guard so a
    // long gap between ticks can't inject a bogus large credit (default 30s = 3× the 10s tick).
    accrualBatch: parseInt(process.env.BILLING_ACCRUAL_BATCH) || 2000,
    accrualCapSeconds: parseInt(process.env.BILLING_ACCRUAL_CAP_SECONDS) || 30,
  },

  /*
   * Hosted AI images (docs/ai-credits.md). Platform-level provider hooks that spend ORG credits —
   * separate from the bring-your-own ai_settings path, which never touches credits.
   *
   * ⚠️ NO API KEYS LIVE IN THIS OBJECT. lib/ai-hosted.js reads XAI_API_KEY / OPENAI_API_KEY /
   * AI_HOSTED_COMPAT_API_KEY from process.env at call time, so a JSON.stringify(config) anywhere
   * (diagnostics, a debug log) cannot leak one. A provider is offered only when its key is set.
   */
  aiHosted: {
    xaiBaseUrl: (process.env.XAI_BASE_URL || 'https://api.x.ai/v1').replace(/\/+$/, ''),
    openaiBaseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    // Optional future OpenAI-compatible image provider. Both this AND its key must be set.
    compatBaseUrl: (process.env.AI_HOSTED_COMPAT_BASE_URL || '').replace(/\/+$/, ''),
    // Customer price = provider cost × markup, rounded up to the cent.
    markup: 2,
    // Included monthly allotment = this share of the org's screen bill (lib/billing.js formula).
    includedShare: 0.10,
    // Extra rate-card rows (JSON array, same shape as config/ai-rate-card.js) — add a verified
    // model without a code change.
    extraRateCard: (() => {
      try { const v = JSON.parse(process.env.AI_HOSTED_RATE_CARD || '[]'); return Array.isArray(v) ? v : []; }
      catch { console.warn('[config] AI_HOSTED_RATE_CARD is not valid JSON — ignored'); return []; }
    })(),
    // A reservation still pending after this long is a crashed attempt: refunded at boot / on sweep.
    reservationStaleSec: parseInt(process.env.AI_HOSTED_RESERVATION_STALE_SEC) || 900,
    providerTimeoutMs: parseInt(process.env.AI_HOSTED_TIMEOUT_MS) || 120000,
  },
  // #146 Item E — coalescing log flush + batched event_loop_lag telemetry.
  logCoalesceFlushMs: parseInt(process.env.LOG_COALESCE_FLUSH_MS) || 30000,
  lagFlushMs: parseInt(process.env.LAG_FLUSH_MS) || 10000,
  lagBufferMax: parseInt(process.env.LAG_BUFFER_MAX) || 2000,

  // Off-main-thread WAL checkpointer (db/wal-checkpointer). SQLite's default
  // wal_autocheckpoint (1000 pages) runs a SYNCHRONOUS, fsync-heavy checkpoint inline
  // on whichever write trips it — on slow storage that blocks the event loop ~600-750ms
  // on a regular ~60s beat (the periodic p99 spike). We set wal_autocheckpoint=0 on the
  // MAIN connection and checkpoint from a worker_threads worker instead.
  // Interval: at a typical ~4MB/60s write rate the WAL grows ~1MB between runs — well under
  // the old 4MB inline threshold — so each PASSIVE (and any rare escalation TRUNCATE) is
  // cheap, while PASSIVE still reclaims frames promptly. 15s balances small-WAL vs worker load.
  walCheckpointIntervalMs: parseInt(process.env.WAL_CHECKPOINT_INTERVAL_MS) || 15000,
  // Starvation bound: PASSIVE skips frames held by active readers/writers, so under
  // continuous writes it can perpetually under-checkpoint and the WAL grows unbounded. If the
  // -wal file exceeds this high-water mark, the worker escalates to a (blocking) TRUNCATE.
  walCheckpointHighWaterMB: parseInt(process.env.WAL_CHECKPOINT_HIGH_WATER_MB) || 16,
  // ...or escalate if the WAL grew across this many consecutive PASSIVE runs (PASSIVE not
  // keeping up even below the high-water). Belt-and-suspenders with the MB bound above.
  walCheckpointStarvationRuns: parseInt(process.env.WAL_CHECKPOINT_STARVATION_RUNS) || 3,
  // #240: ...but growth alone is NOT starvation. Any sustained write burst — a fleet
  // powering on in the morning — grows the WAL across several consecutive PASSIVE runs
  // while it is still tiny. Escalating there buys nothing (there is nothing to reclaim)
  // and costs a lot: TRUNCATE is the BLOCKING form, and it blocks across connections, so
  // every main-thread statement issued during it sits in SQLite's busy handler (5s by
  // default in better-sqlite3) — a multi-second loop stall at exactly the moment the
  // fleet is reconnecting. So the growth signal may only escalate once the WAL is big
  // enough for a blocking checkpoint to be worth it. The high-water mark above is
  // unchanged and remains the hard backstop, so the WAL still cannot grow unbounded.
  // Set at half the high-water mark: a WAL still in the lower half is not worth blocking
  // for, and anything in the upper half is close enough to the backstop to be worth it.
  walCheckpointStarvationFloorMB: parseFloat(process.env.WAL_CHECKPOINT_STARVATION_FLOOR_MB) || 8,
  // #240: the floor alone is not enough — a WAL that already sits above it (Bold's was
  // 6.2MB against a 16MB high-water) would still escalate on every burst. So the growth
  // path is ALSO rate-limited: however long the write pressure lasts, our own maintenance
  // may stall the loop at most once per this window. The high-water escalation is
  // deliberately EXEMPT — that one is the runaway-WAL backstop and must never be delayed.
  walCheckpointEscalateCooldownMs: parseInt(process.env.WAL_CHECKPOINT_ESCALATE_COOLDOWN_MS) || 300000,
  // Worker-death handling: with autocheckpoint=0 a dead worker means nothing checkpoints and
  // the WAL grows until the disk fills. An unexpectedly-dead worker is respawned up to
  // RespawnMax times per RespawnWindowMs (with a small backoff); if that's exhausted we
  // re-arm a conservative inline autocheckpoint of FallbackPages on the main connection
  // (degraded-but-safe: occasional inline stall beats unbounded WAL growth).
  walCheckpointRespawnMax: parseInt(process.env.WAL_CHECKPOINT_RESPAWN_MAX) || 5,
  walCheckpointRespawnWindowMs: parseInt(process.env.WAL_CHECKPOINT_RESPAWN_WINDOW_MS) || 60000,
  walCheckpointRespawnBackoffMs: parseInt(process.env.WAL_CHECKPOINT_RESPAWN_BACKOFF_MS) || 1000,
  walCheckpointFallbackPages: parseInt(process.env.WAL_CHECKPOINT_FALLBACK_PAGES) || 1000,
  // #146 device_status_log write batching (lib/status-log-writer.js). Status
  // transitions are buffered and coalesced to the NET state per device per flush,
  // so a flapping device writes ~1 row/flush instead of a row per transition —
  // breaking the storm -> table-growth -> slow-writes -> more-lag feedback loop.
  statusLogFlushMs: parseInt(process.env.STATUS_LOG_FLUSH_MS) || 1000,

  // #142 content-ack dedup window (deviceSocket.js). A device (esp. older apps)
  // can spam "content <id>: ready" for the same item; suppress identical
  // (device_id, content_id, status) reports within this window. A status CHANGE
  // has a different key and passes immediately. In-memory; resets on restart.
  contentAckDedupMs: parseInt(process.env.CONTENT_ACK_DEDUP_MS) || 10000,

  // #143 content-ack RATE budget (lib/content-ack-limiter.js), layered on top of the
  // dedup above. Caps TOTAL acks per device per window REGARDLESS of differing
  // content_id — the flood the dedup misses (a device cycling 2-4 ids makes every
  // ack look unique, so dedup never fires, yet aggregate volume blocks the loop).
  // TUNING GUESSES — validate against Bold's real fleet. Legit playlist cadence is
  // roughly <=1 ack/s/device; the flood is many/s. 20 per 10s (=2/s) sits above
  // legit and below the flood. Easy to retune via env.
  contentAckMaxPerWindow: parseInt(process.env.CONTENT_ACK_MAX_PER_WINDOW) || 20,
  contentAckRateWindowMs: parseInt(process.env.CONTENT_ACK_RATE_WINDOW_MS) || 10000,

  // 3.0.1 preview refresh (lib/preview-refresh.js): after a screen is paired or sent new content,
  // the server asks it for ONE screenshot once it has had time to draw it, so the screen cards stop
  // showing the pairing code. Settle = how long the player gets to draw; gap = the floor between two
  // of these asks per screen; per-minute = the cap across the whole node (a fleet-wide publish).
  // PREVIEW_REFRESH=off stops the server asking screens for a screenshot after a change (lib/preview-refresh.js).
  previewRefreshEnabled: !['off', 'false', '0', 'no'].includes(String(process.env.PREVIEW_REFRESH || '').toLowerCase()),
  previewRefreshSettleMs: parseInt(process.env.PREVIEW_REFRESH_SETTLE_MS) || 8000,
  previewRefreshMinGapMs: parseInt(process.env.PREVIEW_REFRESH_MIN_GAP_MS) || 60000,
  previewRefreshPerMinute: parseInt(process.env.PREVIEW_REFRESH_PER_MINUTE) || 60,

  // Version update indicator — polls GHCR for the latest Docker image tag via
  // anonymous token flow. All optional with safe defaults.
  ghcrCheckIntervalHours: parseInt(process.env.GHCR_CHECK_INTERVAL_HOURS) || 36,
  composeFilePath: process.env.COMPOSE_FILE_PATH || '/opt/screentinker/docker-compose.yml',

  // #143 fingerprint-reclaim liveness. A reinstalled app (same fingerprint, no
  // device_id, has pairing_code) may reclaim its old device's identity once that
  // device is gone by RUNTIME signals: no live socket AND last heartbeat older than
  // this settle window. Previously an effective 24h calendar grace treated a device
  // merely offline <24h as "active", so a legitimately-gone device (liveConn=false,
  // status=offline, stale heartbeat) could never reclaim and retried every ~2s,
  // flooding logs (Bold beta1). Settle = the max reclaim wait; keep it comfortably
  // above heartbeatTimeout (45s) so a brief blip isn't mistaken for "gone".
  // SECURITY TRADEOFF: this also shortens the anti-(fingerprint-theft) window from
  // 24h — raise it to re-tighten, at the cost of reinstall latency. Tuning guess.
  reclaimSettleSeconds: parseInt(process.env.RECLAIM_SETTLE_SECONDS) || 300,
  // #143 throttle the reclaim-deferred log to once per device per window, so a
  // retrying/stuck device can't flood stdout (same discipline as the content-ack shed log).
  reclaimRejectLogWindowMs: parseInt(process.env.RECLAIM_REJECT_LOG_WINDOW_MS) || 60000,

  // ── go2rtc media plane (OPTIONAL live video; see docs/live-video.md) ──────────────────────────
  // Unset GO2RTC_URL and the app behaves exactly as before: live view stays the screenshot stream.
  // The server is the ONLY thing that talks to this URL; the browser signals through a proxied
  // ScreenTinker route, so the admin API port (1984) is never exposed to a dashboard user.
  go2rtcUrl: process.env.GO2RTC_URL || null,
  // go2rtc protects its API with HTTP basic auth: api.username / api.password in go2rtc.yaml. Set the
  // same two values here. go2rtc has NO token setting, so GO2RTC_API_TOKEN never protected anything;
  // it is kept only as a deprecated alias for the password (used when GO2RTC_API_USERNAME is set and
  // GO2RTC_API_PASSWORD is not). lib/go2rtc.js warns at boot about both. Never logged.
  go2rtcApiUsername: process.env.GO2RTC_API_USERNAME || null,
  go2rtcApiPassword: process.env.GO2RTC_API_PASSWORD || null,
  go2rtcApiToken: process.env.GO2RTC_API_TOKEN || null,
  go2rtcBasicAuth: process.env.GO2RTC_BASIC_AUTH || null,   // "user:pass", the older spelling of the two above
  go2rtcTimeoutMs: parseInt(process.env.GO2RTC_TIMEOUT_MS) || 4000,
  go2rtcHealthTtlMs: parseInt(process.env.GO2RTC_HEALTH_TTL_MS) || 5000,
  // ICE handed to the browser. STUN helps every NAT; TURN is only needed when host candidates and
  // UDP 8555 are both unreachable (public internet, or Cloudflare's orange cloud eating UDP).
  go2rtcStunUrls: (process.env.GO2RTC_STUN_URLS || 'stun:stun.l.google.com:19302').split(',').map((s) => s.trim()).filter(Boolean),
  go2rtcTurnUrl: process.env.GO2RTC_TURN_URL || null,
  go2rtcTurnUser: process.env.GO2RTC_TURN_USER || null,
  go2rtcTurnPass: process.env.GO2RTC_TURN_PASS || null,
  // Short-lived TURN credentials (the "TURN REST API" scheme coturn calls use-auth-secret): with a
  // shared secret set, every hand-out of ICE servers mints its own username/password that expires after
  // GO2RTC_TURN_TTL seconds, so a guest who once started a share does not keep a working relay login.
  // Takes precedence over GO2RTC_TURN_USER / GO2RTC_TURN_PASS. GO2RTC_TURN_URL may list several URLs
  // separated by commas (e.g. the same server over UDP and TCP).
  go2rtcTurnSecret: process.env.GO2RTC_TURN_SECRET || null,
  go2rtcTurnTtl: Math.max(300, Math.min(7 * 86400, parseInt(process.env.GO2RTC_TURN_TTL, 10) || 6 * 3600)),
  // Live video must be switched on per workspace as well; this is the server-wide master gate. Off
  // by default so enabling the sidecar does not silently start offering video everywhere.
  liveVideoEnabled: envFlag(process.env.LIVE_VIDEO_ENABLED),
  // #talk: dedicated master switch for the voice intercom / PA feature, separate from live video.
  // Per-org enablement lives in organizations.talk_enabled; this is the global gate. Off by default.
  talkEnabled: envFlag(process.env.TALK_ENABLED),
  /*
   * #720: hand a screen its Wi-Fi passwords over a connection that is NOT HTTPS. Off by default:
   * lib/device-wifi.js refuses unless the device socket is TLS (natively, or through a trusted proxy
   * that says https). Only for an install that runs on a LAN it trusts end to end; logged at boot.
   */
  wifiAllowInsecure: process.env.WIFI_ALLOW_INSECURE === '1' || process.env.WIFI_ALLOW_INSECURE === 'true',   // strict on purpose: opts in to an unsafe behaviour
  /*
   * 3.0: screen share to a screen (lib/screen-share.js, docs/screen-share.md). ON by default: it
   * needs no sidecar (peer-to-peer WebRTC, this server only relays signalling), only an editor can
   * start one, and the meeting-room code is off per screen until an admin turns it on. Set
   * SCREEN_SHARE_ENABLED=false to remove the feature from the whole server.
   */
  screenShareEnabled: process.env.SCREEN_SHARE_ENABLED !== 'false',
  // The longest a single share may run before the screen goes back to its content (minutes, 1-480).
  screenShareMaxMinutes: Math.min(480, Math.max(1, parseInt(process.env.SCREEN_SHARE_MAX_MINUTES) || 60)),
  /*
   * 3.0 multi share: how many screens one share may reach at once (1-50). Each screen is its own
   * peer-to-peer upload from the SHARER's computer (~1-3 Mbit/s each for a screen), so the limit is
   * the sharer's uplink, not this server. Default 6.
   */
  screenShareMaxTargets: Math.min(50, Math.max(1, parseInt(process.env.SCREEN_SHARE_MAX_TARGETS) || 6)),
  /*
   * 3.0: how many people may present on one screen at once when its "several people" switch is on
   * (1-4, default 4). The platform admin's setting (Admin -> System, app_settings) overrides this.
   */
  screenShareMaxPresenters: Math.min(4, Math.max(1, parseInt(process.env.SCREEN_SHARE_MAX_PRESENTERS) || 4)),
};
