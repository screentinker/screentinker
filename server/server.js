// FIRST of all: 3.0 refuses to start below engines.node (lib/node-guard.js explains why).
require('./lib/node-guard').guardNode();

/*
 * 3.0 SITE CACHE MODE (docs/site-cache.md). With SITE_CACHE_FOR set, this process is not a server at
 * all: it is the small LAN cache box that downloads a site's media once from that origin and serves it
 * to the screens next to it. Checked BEFORE the dependency preflight, because the cache node uses Node
 * built-ins only — a Pi with a bare checkout and no `npm install` runs it.
 */
if (process.env.SITE_CACHE_FOR) {
  require('./lib/site-cache/node').main();
  return;
}

/*
 * Then, before any dependency is required: make sure they are installed and loadable.
 *
 * A rollback restores an older package.json but not its packages, and a Node upgrade leaves the
 * native database module compiled against the wrong ABI. Both present as a server that will not
 * start, with an error naming a file rather than the action needed — and the rollback case happens
 * precisely when something else has already gone wrong. Repairing takes seconds; diagnosing at 2am
 * does not. ST_SKIP_DEP_PREFLIGHT=1 turns it off.
 */
const { accessLogger } = require('./lib/http-logging');
require('./lib/preflight-deps').preflight();

const express = require('express');
const http = require('http');
const https = require('https');
const { Server } = require('socket.io');
const { trimTrailing } = require('./lib/trim-trailing');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const config = require('./config');
const replicaProxy = require('./lib/replica-proxy');
const VERSION = require('./version');
const ghcrCheck = require('./lib/ghcr-check');
const { resolveTenancy, accessContext, resourceAccess } = require('./lib/tenancy');
// Public API token front door (Phase 1). Attached ONLY to the public routers.
const { bearerAuth, tokenScopeGate } = require('./middleware/apiToken');

// #114: last-resort crash safety net. better-sqlite3 is SYNCHRONOUS, so a constraint
// violation (e.g. a FK write) inside a socket.io handler with no local try/catch
// propagates to uncaughtException; Node's default then prints a bare message and exits
// with NO stack — which is exactly why #114's "FOREIGN KEY constraint failed" couldn't
// be root-caused. This handler logs the FULL STACK (the file:line of the offending
// write) then exits(1) so systemd restarts a fresh process. It is NOT catch-and-
// continue: after an uncaught throw the process state is undefined, so we never keep
// serving. Registered before everything else so it's in place during startup too.
// (Verified: uncaughtException does catch a synchronous socket.io-handler throw.)
function logFatalAndExit(kind, err) {
  try {
    const e = err instanceof Error ? err : new Error('Non-error thrown: ' + require('util').inspect(err));
    process.stderr.write(`\n[FATAL ${kind}] ${new Date().toISOString()}\n${e.stack || e.message}\n`);
  } catch (_) { /* the death handler must never throw */ }
  try { require('./lib/status-log-writer').flush(); } catch (_) { /* #146 best-effort: drain buffered audit rows before close */ }
  try { require('./db/database').db.close(); } catch (_) { /* best-effort WAL flush */ }
  process.exit(1);
}
process.on('uncaughtException', (err) => logFatalAndExit('uncaughtException', err));
process.on('unhandledRejection', (reason) => logFatalAndExit('unhandledRejection', reason));

// Ensure upload directories exist
[config.contentDir, config.screenshotsDir].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

const app = express();
// First, before anything can send a file: Express 5 refuses a dot-directory anywhere in an absolute
// sendFile path, so an install under ~/.local (or any dot-dir) would 404 every page. See the module.
app.use(require('./middleware/send-file-compat').sendFileCompat);
// Camera passwords in rtsp(s) URLs reach only the screen that opens the stream. See the module.
app.use(require('./middleware/mask-stream-credentials').maskStreamCredentialsMiddleware);
const { trustedProxies } = require('./config/cloudflareIps');
const { getClientIp } = require('./services/activity');
// Trust loopback / link-local / unique-local (local dev, LAN reverse proxies)
// and Cloudflare's published edge ranges. With this list, req.ip resolves to
// the original client when fronted by Cloudflare; X-Forwarded-For from any
// non-trusted source is ignored, so the value can't be spoofed.
app.set('trust proxy', trustedProxies);
// Before parsers, CORS, limiters and routes so their rejections are recorded too.
// Bandwidth served, per category / workspace / device, for the platform Traffic page (lib/traffic-ledger.js).
// First, so it sees every response; it only reads the socket's byte counters, never the body.
app.use(require('./lib/traffic-ledger').middleware());
if (config.accessLogEnabled) app.use(accessLogger({ getClientIp }));

// Determine if SSL certs are available
const hasSsl = fs.existsSync(config.sslCert) && fs.existsSync(config.sslKey);
let server;

if (hasSsl) {
  const sslOptions = {
    cert: fs.readFileSync(config.sslCert),
    key: fs.readFileSync(config.sslKey),
  };
  server = https.createServer(sslOptions, app);
} else {
  server = http.createServer(app);
}

// #148 Item 4: TCP SO_KEEPALIVE on every accepted connection (lib/tcp-keepalive.js).
require('./lib/tcp-keepalive').applyTcpKeepAlive(server, config.tcpKeepAliveMs);

// Socket.IO CORS is checked via the same corsOriginCheck function defined below
// (after config is loaded). Hoisted into a closure so we can reference it before
// the function is defined — at first connection time, corsOriginCheck exists.
const io = new Server(server, {
  cors: {
    origin: (origin, cb) => corsOriginCheck(origin, cb),
    credentials: true,
  },
  maxHttpBufferSize: 10 * 1024 * 1024, // 10MB for screenshot uploads
  pingInterval: config.pingInterval,
  pingTimeout: config.pingTimeout,
});

// #go2rtc — WebSocket signaling proxy for native (Android) live-video publishers. Attaches its own
// handler to server 'upgrade' for /api/devices/:id/live/publish/ws only; every other upgrade (all of
// socket.io's) is left untouched. See lib/live-publish-ws.js for why WS+trickle beats HTTP WHIP here.
try {
  require('./lib/live-publish-ws').attach(server);
} catch (e) {
  console.warn('[go2rtc] live-publish WS proxy not attached:', e && e.message);
}
// 3.0: screen share signalling (lib/screen-share.js) — /api/screen-share/ws (the sharer's browser)
// and /api/devices/:id/screen-share/ws (the screen). Same 'upgrade' pattern: only its own paths.
try {
  require('./lib/screen-share').attach(server);
} catch (e) {
  console.warn('[screen-share] signalling WS not attached:', e && e.message);
}
// Stream outputs: the sound link between this server and its own renderer (lib/stream-out.js). Loopback only.
try {
  require('./lib/stream-out').attachAudio(server);
} catch (e) {
  console.warn('[stream-out] sound link not attached:', e && e.message);
}

// Middleware
const helmet = require('helmet');

// CSP applies to the dashboard / app pages only. Widget and kiosk renders are
// publicly accessed by devices and intentionally use inline scripts/styles —
// they're served from /api/widgets/:id/render and /api/kiosk/:id/render and
// skip the CSP layer below via path-based opt-out.
//
// scriptSrc 'self' blocks <script> injection (the primary XSS vector) and external
// JS. scriptSrcAttr 'none' refuses every inline event handler attribute (onclick=,
// onerror=, ...), so markup injected through a name or a device field cannot run script.
// The pages under this policy bind their handlers with addEventListener; a test
// (inline-handlers-under-dashboard-csp.test.js) fails if an inline handler comes back.
// styleSrcAttr 'unsafe-inline' is required because the views use inline style="..."
// attributes extensively for layout.
const DASHBOARD_CSP = {
  useDefaults: true,
  directives: {
    defaultSrc: ["'self'"],
    // Cloudflare Web Analytics: the beacon SCRIPT (static.cloudflareinsights.com) must be allowed to
    // load, AND the beacon must be allowed to POST its data back (connect-src -> cloudflareinsights.com).
    // Both are required — with only the script entry the beacon loads but silently can't report.
    // 'wasm-unsafe-eval' lets the vendored pdf.js compile its image codecs (JPEG 2000, JBIG2,
    // ICC) for the in-browser PDF → pages import. It permits WebAssembly compilation ONLY; it is
    // not 'unsafe-eval' and does not admit eval()/new Function(). The worker and the .wasm files
    // are same-origin under /vendor/pdfjs/, so 'self' already covers loading them.
    scriptSrc: ["'self'", "'wasm-unsafe-eval'", 'https://static.cloudflareinsights.com'],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    styleSrcAttr: ["'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
    mediaSrc: ["'self'", 'blob:', 'https:'],
    // 'wss:'/'ws:' keep the dashboard's socket.io connection working; the CF entry lets the beacon report.
    connectSrc: ["'self'", 'wss:', 'ws:', 'https:', 'https://cloudflareinsights.com'],
    fontSrc: ["'self'", 'data:'],
    // youtube-nocookie.com: the video embeds on the /guides/ pages (they get this policy too).
    frameSrc: ["'self'", 'https://www.youtube.com', 'https://youtube.com', 'https://www.youtube-nocookie.com'],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    // Don't force HTTPS — self-hosted deployments may run on HTTP-only LANs.
    // Public production traffic is upgraded by Cloudflare / the reverse proxy and
    // protected by the HSTS header set above.
    upgradeInsecureRequests: null,
  },
};

/*
 * FIRST: mark "an HTTP request is being served", for the corporate backstop's tripwire — a write to
 * playlist_items with no actor INSIDE a request means some path lost its async context and was
 * judged as system. See lib/corporate/actor.js. Costs one AsyncLocalStorage.run per request.
 */
app.use(require('./lib/corporate/actor').httpMarker);

/*
 * 3.0 outbound connections ledger (lib/outbound-ledger.js, docs/trust.md): counts every external
 * host this process contacts, per day and feature, host only. Listens on Node's diagnostics
 * channels, so no request is altered; the middleware only lets a fetch made while serving a request
 * name that request's workspace.
 */
require('./lib/outbound-ledger').install({ db: require('./db/database').db });
app.use(require('./lib/outbound-ledger').middleware);

// A first-party test server (alpha) or any server with SEO_NOINDEX set is kept out of search results:
// every response says noindex. From server config only, never from the request (lib/seo-indexing.js).
const SITE_INDEXING = require('./lib/seo-indexing').policy({ appUrl: process.env.APP_URL, seoNoindex: process.env.SEO_NOINDEX });
if (SITE_INDEXING.noindex) {
  console.log(`[seo] search indexing off for this instance: ${SITE_INDEXING.reason}`);
  app.use((req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); next(); });
}

app.use(helmet({
  // The dashboard policy, on every response; the middleware below strips it from the render paths
  // that need inline script and set their own (stripped rather than never set, so a new route is
  // covered by default instead of exempt by default).
  contentSecurityPolicy: DASHBOARD_CSP,
  crossOriginEmbedderPolicy: false,    // allow loading external widget content
  hsts: { maxAge: 31536000, includeSubDomains: true },
}));

// CSP (set by helmet above) applies everywhere except routes that legitimately need inline scripts:
// - widget/kiosk renders (public, fetched by devices, intentionally inline)
// - /player (the web player has inline JS, served to display devices)
// - /         (landing page has inline JSON-LD + a pricing fetch script)
// The dashboard at /app uses ES modules only and gets the strict policy.
app.use((req, res, next) => {
  const exempt = () => { res.removeHeader('Content-Security-Policy'); return next(); };
  if (req.path === '/' || req.path === '/landing.html') return exempt();
  if (req.path.startsWith('/player')) return exempt();
  if (req.path.startsWith('/view/')) return exempt(); // view-only display page: the web player (routes/view.js)
  if (req.path.startsWith('/stream-render/')) return exempt(); // the web player, rendered by this server for a stream output
  if (req.path.startsWith('/listen/')) return exempt(); // visitor audio-guide page, inline JS like the player (routes/view.js)
  if (req.path === '/docs') return exempt(); // Redoc API reference needs a relaxed CSP
  // #flash: the ESP32 web-serial firmware installer (frontend/flash/) is René's esp-web-tools page,
  // vendored in. Like /player it is inline-script HTML (plus a wasm flasher and Web Serial), none of
  // which the dashboard's `script-src 'self'` allows, so it needs the relaxed policy. Covers its
  // assets too (manifests, firmware .bin, the vendored esp-web-tools module) - harmless for static files.
  if (req.path === '/flash' || req.path.startsWith('/flash/')) return exempt();
  if (req.path.startsWith('/api/widgets/') && req.path.endsWith('/render')) return exempt();
  if (req.path.startsWith('/api/widgets/') && req.path.endsWith('/data.json')) return exempt();
  if (req.path.startsWith('/api/widgets/preview-session/')) return exempt();
  // Template previews carry their own sandboxing CSP (lib/templates/render.js).
  if (req.path.startsWith('/api/templates/preview/')) return exempt();
  if (req.path.startsWith('/api/templates/asset/')) return exempt();   // sets its own `sandbox` CSP
  if (req.path.startsWith('/api/templates/demo/')) return exempt();    // the gallery preview: same CSP as a render
  if (req.path.startsWith('/api/kiosk/') && req.path.endsWith('/render')) return exempt();
  /*
   * ⚠️ AN HTML BUNDLE IS THE SAME CASE AS A WIDGET RENDER, and it fails the same way without this.
   * The document is flattened to data: URIs, so the dashboard's `script-src 'self'` blocks every
   * script in it, and `frame-ancestors 'self'` refuses the null-origin frame a player mounts it in
   * — a blank rectangle with nothing in any log. What contains a bundle is BUNDLE_SANDBOX_CSP,
   * which the two bundle routes set themselves (see there), not this policy.
   */
  if (req.path.startsWith('/api/content/') && req.path.endsWith('/bundle')) return exempt();
  if (/^\/api\/content\/[^/]+\/bundle-preview\//.test(req.path)) return exempt();
  // Plugin static files are operator HTML/JS, same CSP case as a widget render. Only skip
  // the dashboard policy when the loader is actually on — otherwise /plugins/* is just 404
  // and must not look different from any other unknown path.
  if (config.pluginsEnabled && req.path.startsWith('/plugins/')) return exempt();
  return next();
});
/*
 * QA pass 7 devices-p7-6: a widget or kiosk render is a page every player frames from ANOTHER origin
 * (a Tizen app runs from its own package, an Android WebView from a local file). Helmet's default
 * Cross-Origin-Resource-Policy: same-origin does not stop the frame itself, but it makes Chromium 73+
 * reject a no-cors fetch of the same URL ("Failed to fetch"), and the Tizen kiosk's reachability probe
 * is such a fetch: on Tizen 7 (Chromium 94) every interactive slide was dropped 2 s after it loaded,
 * while Tizen 4 (Chromium 56, no CORP) kept it. These pages are public and already framable from any
 * origin (frame-ancestors *), so cross-origin gives nothing away.
 */
app.use((req, res, next) => {
  if (/^\/api\/(widgets|kiosk)\/[^/]+\/render$/.test(req.path)) res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
});
// CORS policy.
// - SELF_HOSTED=true: allow all origins (operator controls their own deployment).
// - production:       allowlist screentinker.com (+ subdomains) and localhost dev.
// - development:      open (default).
// Auth is JWT in Authorization header — credentials:true is kept for any cookie-based
// future flows but the JWT stays in localStorage and is sent via fetch() explicitly,
// so an attacker origin can't ride a session.
const isProd = process.env.NODE_ENV === 'production';
const allowedHostsProd = [
  'screentinker.com',
  'www.screentinker.com',
  'localhost',
  '127.0.0.1',
];

function corsOriginCheck(origin, callback) {
  // No origin = same-origin / mobile app / server-to-server / kiosk iframe.
  if (!origin) return callback(null, true);
  if (config.selfHosted) return callback(null, true);
  if (!isProd) return callback(null, true);
  let host;
  try { host = new URL(origin).hostname; } catch { return callback(null, false); }
  const allowed = allowedHostsProd.some(h => host === h || host.endsWith('.' + h));
  if (allowed) return callback(null, true);
  callback(null, false);
}


/*
 * ⚠️ FRAMING, WHEN THIS SERVER IS THE DISPLAY IT SERVES.
 *
 * A BrightSign hosting ScreenTinker shows a local page from `file:///ssd:/node-server.html` which
 * layers the player in an iframe — an iframe rather than a navigation, because navigating would
 * replace the document and kill the poller that notices the server dying, and an unexplained black
 * screen is the exact failure that page exists to prevent.
 *
 * helmet sets X-Frame-Options: SAMEORIGIN, and file:// is not the same origin as
 * http://127.0.0.1:8181, so the frame rendered BLACK while every asset inside it returned 200.
 *
 * ⚠️ AND IT IS NOT ONLY /player. Chrome evaluates SAMEORIGIN against the TOP-LEVEL document, not the
 * immediate parent — so with a file:// page at the top, every iframe the player itself uses (widget
 * renders, kiosk views, board renders) is blocked by the same rule, one level deeper. Scoping this
 * to /player would have fixed the black screen and left every widget in the playlist black instead:
 * the same bug, found later, on a customer's wall.
 *
 * Scoped by CONTEXT rather than by path. It applies only when the process was started as a player
 * host (bs-server-boot.js sets ST_PLAYER_HOST; nothing else does) AND the request arrived on
 * loopback — i.e. from the box's own browser. An ordinary server is untouched, and so is any request
 * that came over the network, which is where clickjacking would have to come from: a remote page
 * cannot reach another machine's 127.0.0.1.
 */
const PLAYER_HOST = ['1', 'true', 'yes']
  .includes(String(process.env.ST_PLAYER_HOST || '').toLowerCase());

function fromLoopback(req) {
  const raw = req.ip || (req.socket && req.socket.remoteAddress) || '';
  const ip = String(raw).replace(/^::ffff:/, '');
  return ip === '127.0.0.1' || ip === '::1';
}

app.use((req, res, next) => {
  if (!PLAYER_HOST || !fromLoopback(req)) return next();
  res.removeHeader('X-Frame-Options');
  // The CSP above is not applied to the render paths, but where it IS set its frame-ancestors would
  // block this just as effectively. Rewrite only that directive and leave the rest of the policy.
  const csp = res.getHeader('Content-Security-Policy');
  if (typeof csp === 'string' && csp.includes('frame-ancestors')) {
    res.setHeader('Content-Security-Policy', csp.replace(/frame-ancestors[^;]*/, 'frame-ancestors *'));
  }
  next();
});

/*
 * ⚠️ /mcp HAS ITS OWN CORS POLICY: NONE, unless the operator names origins in MCP_CORS_ORIGINS.
 *
 * MCP clients are native apps and server-side connectors, not web pages, and the endpoint
 * authenticates with a bearer token, never a cookie. Under the global policy below a self-hosted or
 * development instance reflected ANY Origin with credentials, which no documented client needs and
 * which the MCP transport spec warns against (validate Origin; DNS rebinding). Without an approved
 * preflight a browser cannot send the Authorization header at all, so withholding CORS is what
 * stops a web page driving /mcp. A browser-based client (e.g. the MCP Inspector in direct mode)
 * still works once its origin is listed.
 */
const isMcpPath = (p) => p === '/mcp' || p.startsWith('/mcp/');
const mcpCors = cors({
  origin: (origin, cb) => cb(null, !!origin && config.mcpCorsOrigins.includes(origin)),
  credentials: false,
});
const globalCors = cors({
  origin: corsOriginCheck,
  credentials: true,
});
app.use((req, res, next) => (isMcpPath(req.path) ? mcpCors : globalCors)(req, res, next));

/*
 * The global abuse backstop (lib/backstop-limit.js: keys, numbers, what is never counted).
 *
 * ⚠️ MOUNTED HERE ON PURPOSE: after CORS, so a 429 carries the headers a dashboard needs to read
 * it, and BEFORE every route below — the Stripe webhook included — so nothing is mounted ahead of
 * it by accident. It is additive: the per-endpoint rateLimit() limits further down are unchanged
 * and are still what bounds login, uploads, MCP and the rest. Its ceilings are far above any real
 * client; RATE_LIMIT_BACKSTOP=0 turns it off.
 */
app.use(require('./lib/backstop-limiter'));

// Stripe webhook needs raw body (before express.json parses it)
const stripeRouter = require('./routes/stripe');
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), stripeRouter);

// 12mb so AI-designed signs with embedded generated images (base64 data URLs)
// can be published. #41 follow-up: upload generated images to the content store
// and reference by URL instead of embedding, to keep widget configs small.
/*
 * Collapse duplicate slashes in the PATH before anything routes on it.
 *
 * Express normalises the mount boundary for a router, so `/api/auth//login` still reaches the login
 * handler — but `app.use('/api/auth/login', rateLimit(...))` does NOT match it, so the limiter
 * never runs. One extra slash therefore removed EVERY per-endpoint limit under /api/auth: unlimited
 * password guesses (a review got a real session after 60 unthrottled attempts), unlimited TOTP
 * codes, unlimited password-reset mail to any address, and the SSO discovery cap that exists to
 * stop customer enumeration. It also made the per-account lockout a denial-of-service tool.
 *
 * Fixing it inside the limiter's key is not enough — the middleware is never invoked. The path has
 * to be one canonical thing before routing, which is what this does. Query and body are untouched.
 */
app.use((req, res, next) => {
  const q = req.url.indexOf('?');
  const path = q === -1 ? req.url : req.url.slice(0, q);
  if (path.includes('//')) {
    const collapsed = path.replace(/\/{2,}/g, '/');
    req.url = q === -1 ? collapsed : collapsed + req.url.slice(q);
  }
  next();
});

/*
 * The templates import takes a RAW body (a .sttemplate is JSON, but it must reach the route as the
 * exact bytes that were signed, and a bundle is a zip). The route parses it itself, after auth and
 * with a size decided per upload kind — so the global JSON parser leaves that one path alone.
 */
const jsonBody = express.json({ limit: '12mb' });
// Inbound automation hooks are signed over their exact bytes too, and arrive as XML (CAP) as often
// as JSON — routes/hooks-in.js reads the raw body itself.
/*
 * ⚠️ /mcp PARSES ITS OWN BODY. Parsed here, malformed JSON became Express's HTML 400 (with a stack
 * trace in development) instead of a JSON-RPC -32700 an MCP client can read, and the route's 1 MB
 * limit never applied because this 12 MB parser had already consumed the body. routes/mcp.js has
 * the parser and the error handler both.
 */
// /scim parses its own body too (routes/scim.js): application/scim+json, a 1 MB limit, after the
// bearer token is checked, and a parse failure answered in SCIM's error envelope.
// #1010 plugin kiosk doors (lib/plugins/kiosk.js) parse their own body, 16 KiB, AFTER their rate limit.
// Case-insensitive like Express routing: /API/Plugin-Kiosk/... reaches the same door.
app.use((req, res, next) => (/^\/api\/embedded\/logs\/?$/i.test(req.path) || req.path === '/api/templates/import' || /^\/api\/hooks\/in\//i.test(req.path) || /^\/api\/plugin-kiosk\//i.test(req.path) || req.path.startsWith('/scim/') || isMcpPath(req.path) ? next() : jsonBody(req, res, next)));
// Express 5 / body-parser 2 leave req.body undefined when no body was parsed (v4 gave {}).
app.use((req, res, next) => { if (req.body === undefined) req.body = {}; next(); });
const { sanitizeBody } = require('./middleware/sanitize');
app.use(sanitizeBody);

/*
 * ───────────────────────── the machine-readable front door ─────────────────────────
 *
 * Discovery documents and a Markdown rendition of our own pages, for automated clients. Everything
 * here describes what this deployment ACTUALLY serves: a discovery document is a promise an agent
 * acts on, so advertising a capability we do not have does not read as capable, it produces agents
 * that fail in ways they cannot diagnose. Where we do not have the thing, there is no file.
 */
const mcpProtocol = require('./lib/mcp/protocol');
const agentSkills = require('./lib/agent-skills');
const aiSurface = require('./lib/ai-surface');
const mdRendition = require('./lib/markdown-rendition');
const planCopy = require('./lib/plan-copy');

// RFC 9727. One API, described by the OpenAPI document CI already lints — so the catalogue cannot
// point at a description that has drifted without the build failing first.
/*
 * The API's own identity document. The catalogue's linkset ANCHORS on this URL, and an anchor an
 * agent cannot dereference is a dead end — it will try it. Small on purpose: it says what this is and
 * points at the two documents that actually describe it.
 *
 * Exact path only; every real endpoint lives under /api/<resource> and is unaffected.
 */
app.get('/api', (req, res) => {
  const base = aiSurface.origin(req);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('Link', aiSurface.linkHeader(base));
  res.json({
    name: 'ScreenTinker Public API',
    description: 'Token-scoped REST API for digital signage: displays, content, playlists, layouts, schedules and reports.',
    openapi: `${base}/openapi.yaml`,
    documentation: `${base}/docs`,
    authentication: `${base}/auth.md`,
    catalog: `${base}/.well-known/api-catalog`,
    source: 'https://github.com/screentinker/screentinker',
  });
});

app.get('/.well-known/api-catalog', (req, res) => {
  res.type('application/linkset+json');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(aiSurface.apiCatalog(aiSurface.origin(req)));
});

// How an agent authenticates, in the format an agent reads. Scoped bearer tokens, minted by a human:
// there is no flow by which a bot obtains one, and saying so plainly is more useful than silence.
//
// ⚠️ SERVED AT BOTH `/auth.md` AND `/.well-known/auth.md`. The convention puts it at the service
// root; we published only the well-known copy, so a scanner asking for `/auth.md` got the SPA shell
// — 200, text/html, 21 KB — and recorded the instance as not supporting the standard. A soft-404 is
// indistinguishable from a wrong answer to anything that is not a browser.
const serveAuthMarkdown = (req, res) => {
  res.type('text/markdown; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(aiSurface.authMarkdown(aiSurface.origin(req)));
};
/*
 * The MCP server card (SEP-1649): what this server is, before a client has connected to it.
 *
 * ⚠️ BUILT FROM THE SAME `identity()` THE HANDSHAKE USES. A card that disagrees with `initialize`
 * is worse than no card — a client picks tools and an auth strategy from it, then discovers the
 * mismatch only after connecting.
 *
 * ⚠️ IT DESCRIBES, IT DOES NOT GRANT. The endpoint still refuses everything without a token, and
 * the card says so and points at /auth.md, because the one thing an agent must learn early here is
 * that a human has to issue it a credential.
 */
/*
 * OAuth 2.0 Protected Resource Metadata (RFC 9728). We are a protected resource that takes bearer
 * tokens, so this document is true and useful — even though we delegate to no authorization server
 * and therefore publish no `authorization_servers`. See ai-surface.protectedResourceMetadata.
 */
app.get('/.well-known/oauth-protected-resource', (req, res) => {
  res.type('application/json');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(aiSurface.protectedResourceMetadata(aiSurface.origin(req)));
});

app.get('/.well-known/mcp/server-card.json', (req, res) => {
  const base = aiSurface.origin(req);
  const id = mcpProtocol.identity({ version: config.version || require('./package.json').version });
  res.type('application/json');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json({
    ...id,
    protocolVersion: mcpProtocol.LATEST,
    transport: { type: 'streamable-http', endpoint: `${base}/mcp` },
    endpoint: `${base}/mcp`,
    authentication: {
      type: 'bearer',
      description: 'A scoped ScreenTinker API token, issued by a human in the dashboard. '
        + 'There is no programmatic registration.',
      documentation: `${base}/auth.md`,
    },
    documentation: `${base}/guides/mcp-digital-signage.html`,
  });
});

/*
 * ARD capability manifest. ⚠️ CORS is part of the spec here, not an afterthought: this is read by
 * browser-side agents, and without the header the document exists and is unreadable by half the
 * clients it is published for.
 */
app.get('/.well-known/ai-catalog.json', (req, res) => {
  res.type('application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(aiSurface.aiCatalog(aiSurface.origin(req)));
});

/*
 * Agent Skills Discovery. The index carries a sha256 of each artifact, computed from the same bytes
 * the SKILL.md route returns — see lib/agent-skills.js. A digest that does not describe the artifact
 * reads to a verifying agent as tampering, not as staleness.
 */
app.get('/.well-known/agent-skills/index.json', (req, res) => {
  res.type('application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(agentSkills.skillsIndex(aiSurface.origin(req)));
});

app.get('/.well-known/agent-skills/:name/SKILL.md', (req, res) => {
  const skill = agentSkills.byName(req.params.name);
  if (!skill) return res.status(404).type('text/plain; charset=utf-8').send('No such skill.\n');
  res.type('text/markdown; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.send(agentSkills.skillMarkdown(skill, aiSurface.origin(req)));
});

app.get('/auth.md', serveAuthMarkdown);
app.get('/.well-known/auth.md', serveAuthMarkdown);


/*
 * A Markdown rendition of any page we publish, at the same path with `.md` appended.
 *
 * ⚠️ ONLY AT ITS OWN URL. NEVER NEGOTIATED ON THE HTML URL. This used to answer `Accept:
 * text/markdown` on the page URL itself, with `Vary: Accept`. Cloudflare ignores Vary (it honours it
 * only for images, on paid plans) and keys on the URL alone, so one agent's fetch of a guide or of
 * the homepage stored the markdown under the page URL and every browser after it got raw markdown
 * as a cache HIT. Reproduced on screentinker.com and alpha 2026-10-04. Marking that reply
 * `private, no-store` did NOT help: the zone's cache rule for the marketing pages overrides origin
 * headers, and the edge cached the no-store reply all the same. Any answer that varies by request
 * header on a URL that edge caches is poisonable, so there is only one answer per URL. Agents find
 * the `.md` URL from the Link header on every page, and from llms.txt and robots.txt.
 *
 * ⚠️ MOUNTED HERE: ABOVE app.get('/'), the static middleware AND the SPA catch-all. Below static or
 * the catch-all, `.md` falls through to index.html with a 200, which is this deployment's documented
 * trap.
 *
 * Generated from the HTML on request rather than kept as files beside it: two copies of the same
 * prose drift, and the copy nobody looks at is the one that goes stale.
 */
function sendMarkdown(req, res, file, canonicalPath) {
  const base = aiSurface.origin(req);
  try {
    const html = planCopy.fill(fs.readFileSync(file, 'utf8'), planCopy.currentPlans(require('./db/database').db));
    res.type('text/markdown; charset=utf-8');
    // Never cached, by the edge or anyone else: agents always read the current page. Safe only because
    // `.md` is its own URL; the HTML page URL keeps its edge caching.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Link', aiSurface.linkHeader(base));
    // encodeURI: canonicalPath comes from req.path. Only known pages reach here, whose paths are
    // already plain, but what goes into a response body is encoded, not trusted to be.
    return res.send(mdRendition.toMarkdown(html, { url: base + encodeURI(canonicalPath), origin: base }));
  } catch (e) {
    return res.status(404).type('text/plain').send('not found');
  }
}

/*
 * SEARCH ENGINES: ONE URL PER PAGE, AND NOTHING INDEXED THAT IS NOT A PAGE.
 *
 * Bing Webmaster Tools (2026-11-23) flagged pages with no title, no description, no h1 and thin
 * content. None of them were real pages:
 *   - www.screentinker.com/* served a full duplicate of the site. A published page on www. now
 *     redirects to APP_URL's host. ONLY published pages (aiSurface.markdownSource finds an HTML file
 *     for them): a screen, the API, sockets, the dashboard and downloads are never redirected, so a
 *     player set up with a www. address keeps working. No APP_URL, or APP_URL on www., = no redirect.
 *   - the Markdown renditions (*.md, for agents) and the installers under /download/ were indexed as
 *     documents; the dashboard shell (/app, /index.html, and the catch-all at the bottom) as a page.
 *     They are marked noindex with X-Robots-Tag. Agents still read the .md: noindex is about search
 *     results, not fetching, and every HTML page still names its .md in the Link header.
 *   - a few addresses people and crawlers guess get a 301 to the real page (SEO_ALIASES).
 */
// A self-hosted instance never serves the hosted service's terms / privacy policy as its own
// (lib/self-hosted-legal.js). Above the SEO middleware, the .md route and static.
app.get(/^\/legal\/(terms|privacy)(\.html|\.md)?$/, require('./lib/self-hosted-legal').handler({
  selfHosted: config.selfHosted, termsUrl: config.termsUrl, privacyUrl: config.privacyUrl,
  toMarkdown: (html, p, req) => { const base = aiSurface.origin(req); return mdRendition.toMarkdown(html, { url: base + p, origin: base }); },
}));

const CANONICAL_URL = (() => { try { return new URL(process.env.APP_URL || ''); } catch (e) { return null; } })();
const SEO_ALIASES = { '/downloads': '/download', '/downloads/': '/download', '/guides.html': '/guides/', '/admin.html': '/app' };
const NOINDEX_PATH = /^\/(app(\/|$)|index\.html$)|^\/download\/.|\.md$/;
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (CANONICAL_URL && !CANONICAL_URL.hostname.startsWith('www.')
      && String(req.hostname || '').toLowerCase() === 'www.' + CANONICAL_URL.hostname
      && aiSurface.markdownSource(config.frontendDir, req.path)) {
    // security-ok(open-redirect): the host is APP_URL's, fixed; originalUrl only adds a path on it
    return res.redirect(301, CANONICAL_URL.origin + req.originalUrl);
  }
  const alias = Object.prototype.hasOwnProperty.call(SEO_ALIASES, req.path) ? SEO_ALIASES[req.path] : null;
  // security-ok(open-redirect): alias is a fixed path from SEO_ALIASES; only the query string is carried over
  if (alias) return res.redirect(301, alias + (req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''));
  if (NOINDEX_PATH.test(req.path) && !SITE_INDEXING.noindex) res.setHeader('X-Robots-Tag', 'noindex');
  return next();
});

// /templates is rendered from the live catalog, so its rendition is too (the file on disk is only
// the shell and its fallback copy).
app.get('/templates.md', (req, res) => {
  if (config.disableHomepage) return res.status(404).type('text/plain').send('not found');
  const base = aiSurface.origin(req);
  res.type('text/markdown; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Link', aiSurface.linkHeader(base));
  res.send(mdRendition.toMarkdown(require('./routes/templates-gallery').build(), { url: `${base}/templates`, origin: base }));
});

/*
 * /llms-full.txt: the core pages in one plain-text file, for a reader that wants the facts without
 * crawling. Built from the same HTML files and the same plan figures as the pages, on request, so it
 * cannot drift from them (a hand-kept copy would). Deliberately a short list: what ScreenTinker is,
 * what it costs, how to run it, which hardware, and how it compares. llms.txt indexes everything else.
 */
const LLMS_FULL_PAGES = [
  '/', '/pricing', '/guides/open-source-digital-signage.html', '/guides/self-hosted-digital-signage.html',
  '/cloud-digital-signage.html', '/guides/digital-signage-without-per-screen-fees.html',
  '/guides/digital-signage-getting-started.html', '/guides/raspberry-pi-digital-signage.html',
  '/certified-hardware', '/compare/', '/compare/screentinker-vs-anthias-vs-xibo.html',
  '/guides/switch-from-yodeck.html', '/guides/reuse-yodeck-raspberry-pi.html',
  '/guides/digital-signage-troubleshooting.html',
];
app.get('/llms-full.txt', (req, res) => {
  if (config.disableHomepage) return res.status(404).type('text/plain').send('not found');
  const base = aiSurface.origin(req);
  const plans = planCopy.currentPlans(require('./db/database').db);
  const parts = [`# ScreenTinker: core pages in full\n\n> Generated from the published pages at ${base} when requested. Every page is also available on its own as Markdown (append .md to its path). The index of all pages is ${base}/llms.txt.\n`];
  for (const p of LLMS_FULL_PAGES) {
    const file = aiSurface.markdownSource(config.frontendDir, p.replace(/\.html$/, ''));
    if (!file) continue;
    try {
      parts.push(`\n---\n\nSource: ${base}${encodeURI(p)}\n\n` + mdRendition.toMarkdown(planCopy.fill(fs.readFileSync(file, 'utf8'), plans), { url: base + encodeURI(p), origin: base }));
    } catch (e) { /* an unreadable page is left out, not fatal */ }
  }
  res.type('text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('X-Robots-Tag', 'noindex'); // a digest of other pages, not a page to rank
  res.setHeader('Link', aiSurface.linkHeader(base));
  res.send(parts.join('\n'));
});

app.get(/\.md$/, (req, res, next) => {
  const file = aiSurface.markdownSource(config.frontendDir, req.path);
  if (!file) return next();
  return sendMarkdown(req, res, file, req.path.replace(/\.md$/, '') || '/');
});

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  // Only our published pages. /api, /app and /player are not documents an agent should be reading a
  // prose rendition of, and robots.txt already tells crawlers to stay out of them.
  if (/^\/(api|app|player|uploads|scripts|vendor|assets|js|css)(\/|$)/.test(req.path)) return next();

  const base = aiSurface.origin(req);
  const file = aiSurface.markdownSource(config.frontendDir, req.path);
  if (file) {
    // Advertise the rendition on the HTML response: a client that fetched the page learns the
    // plain-text form exists, and where, without having to guess the URL.
    res.setHeader('Link', aiSurface.linkHeader(base, {
      markdownOf: (req.path === '/' ? '/index' : req.path.replace(/\.html$/, '')) + '.md',
    }));
  } else {
    res.setHeader('Link', aiSurface.linkHeader(base));
  }
  return next();
});

/*
 * Marketing pages with plan figures (lib/plan-copy.js): "{{plan:pro.screens}}" and friends are filled
 * from the plans table when the page is sent, so a plan edited in the Platform admin updates every
 * page that quotes it. Only the pages that hold a token are served here, found once at boot; every
 * other file is express.static's, untouched. Same headers as static (lib/static-headers.js).
 */
const setPageHeaders = require('./lib/static-headers').staticHeaders(config.frontendDir);
const PLAN_PAGES = new Map(); // URL path -> file, for pages that hold a token
(function findPlanPages(dir, urlBase) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const d of names) {
    if (d.name.startsWith('.') || d.name === 'node_modules' || d.name === 'vendor') continue;
    const file = path.join(dir, d.name);
    if (d.isDirectory()) { if (urlBase.split('/').length < 3) findPlanPages(file, urlBase + d.name + '/'); continue; }
    if (!d.name.endsWith('.html')) continue;
    try { if (planCopy.tokens(fs.readFileSync(file, 'utf8')).length) PLAN_PAGES.set(urlBase + d.name, file); } catch (e) { /* unreadable: static serves it */ }
  }
})(config.frontendDir, '/');
function filledPage(file) {
  return planCopy.fill(fs.readFileSync(file, 'utf8'), planCopy.currentPlans(require('./db/database').db));
}
function sendPage(res, file) {
  if (![...PLAN_PAGES.values()].includes(file)) return res.sendFile(file);
  setPageHeaders(res, file);
  return res.type('html').send(filledPage(file));
}
// The marketing homepage's own files. DISABLE_HOMEPAGE sends `/` and `/pricing` to the app; their
// file URLs have to follow, or the switch only hides the short paths.
const HOMEPAGE_FILES = new Set(['landing.html', 'pricing.html'].map((f) => path.join(config.frontendDir, f)));
/*
 * A fresh SELF-HOSTED server (no account yet) sends its homepage to setup: the owner who just
 * started it wants the setup form, not the hosted cloud's trial offers, and used to have to know to
 * type /app. The login page draws the setup form while /api/auth/config says needsSetup. Once the
 * first account exists the homepage goes to the app (selfHostedHome): the marketing pages are the
 * hosted cloud's (14-day Pro trial, prices, "we run it for you"), which this server does not offer,
 * and people the owner sends to the server's address read them. The "has users" answer is cached
 * (users are never all deleted on a running server in a way this needs to follow). The hosted
 * cloud and DISABLE_HOMEPAGE are unchanged.
 */
const SETUP_URL = '/app#/login';
let selfHostedHasUsers = false;
function selfHostedNeedsSetup() {
  if (!config.selfHosted || selfHostedHasUsers) return false;
  try {
    const n = require('./db/database').db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
    if (n > 0) selfHostedHasUsers = true;
    return n === 0;
  } catch (e) { return false; }
}
// no-store: the redirect lasts only until setup, so nothing may keep it.
function toSetup(res) { res.setHeader('Cache-Control', 'no-store'); return res.redirect(302, SETUP_URL); }
// A self-hosted server's homepage: setup before the first account, the app after. no-store for the
// same reason as toSetup (the answer changes at setup). Returns false on the hosted cloud.
function selfHostedHome(res) {
  if (!config.selfHosted) return false;
  if (selfHostedNeedsSetup()) { toSetup(res); return true; }
  res.setHeader('Cache-Control', 'no-store');
  res.redirect(302, '/app');
  return true;
}
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  /*
   * Looked up by the DECODED path, the way express.static resolves a file. Raw, `/pric%69ng.html`
   * missed this map, fell through to static, and served the page with its {{plan:...}} tokens
   * unfilled. A path that does not decode is left to the next handler.
   */
  let p;
  try { p = decodeURIComponent(req.path); } catch (e) { return next(); }
  const file = PLAN_PAGES.get(p);
  if (!file) return next();
  if (config.disableHomepage && HOMEPAGE_FILES.has(file)) return res.redirect(302, '/app');
  if (HOMEPAGE_FILES.has(file) && selfHostedHome(res)) return;
  try { return sendPage(res, file); } catch (e) { return next(); }
});

// Landing page BEFORE static middleware (so / doesn't serve index.html).
// When DISABLE_HOMEPAGE is set, redirect to the app instead - for self-hosted
// internal deployments that don't want the public marketing page. 302 (not
// 301) so flipping the var back later isn't hard-cached by browsers.
app.get('/', (req, res) => {
  if (config.disableHomepage) return res.redirect(302, '/app');
  if (selfHostedHome(res)) return;
  sendPage(res, path.join(config.frontendDir, 'landing.html'));
});

// The pricing page. Its figures are plan tokens (lib/plan-copy.js), so it goes through sendPage.
app.get('/pricing', (req, res) => {
  if (config.disableHomepage) return res.redirect(302, '/app');
  if (selfHostedHome(res)) return;
  sendPage(res, path.join(config.frontendDir, 'pricing.html'));
});

// Dashboard app. Inject the resolved instance / custom-domain branding into the
// shell as a <meta> (#76) so brand-prime can apply it before first paint when the
// per-workspace brand is not cached yet - no ScreenTinker flash on a never-visited
// org. CSP blocks inline <script>, so the brand rides in a <meta> that brand-prime
// reads. Falls back to a plain send of the shell if anything goes wrong.
app.get('/app', (req, res) => {
  const file = path.join(config.frontendDir, 'index.html');
  try {
    const { db } = require('./db/database');
    const { resolveBranding, publicBranding } = require('./lib/branding');
    const brand = publicBranding(resolveBranding(db, { domain: (req.hostname || '').toString() }));
    const attr = JSON.stringify(brand)
      .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    // The insertion is a callback, so `$&` and the like in a brand name are text and not replacement patterns.
    // Same kill switch as the player (PLAYER_DEBUG_REPORTING), delivered the same way branding is:
    // the dashboard CSP has no 'unsafe-inline', so a flag cannot ride in an inline <script> the way
    // it does on the player, whose render paths run without CSP. Absent meta = on.
    const errorReporting = String(process.env.PLAYER_DEBUG_REPORTING || 'on').toLowerCase() !== 'off';
    const html = fs.readFileSync(file, 'utf8')
      .replace('</head>', () => '  <meta name="ssr-brand" content="' + attr + '">\n'
        + '  <meta name="st-error-reporting" content="' + (errorReporting ? 'on' : 'off') + '">\n</head>');
    res.type('html').send(html);
  } catch (e) {
    res.sendFile(file);
  }
});

// 3.0: the meeting-room share page (frontend/share.html). Module scripts only, so it runs under the
// strict dashboard CSP. The code may arrive in the fragment (#ABCD1234, from the screen's QR), which
// the browser never sends here.
app.get(['/share', '/share/'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(config.frontendDir, 'share.html'));
});

// Sitemap and robots — served explicitly so the Content-Type is guaranteed
// and these endpoints are immune to any future static-middleware reshuffle.
app.get('/sitemap.xml', (req, res) => {
  // An instance that asks not to be indexed advertises nothing (the file lists screentinker.com).
  if (SITE_INDEXING.noindex) return res.status(404).type('text/plain').send('not found');
  res.type('application/xml');
  res.setHeader('Cache-Control', 'public, max-age=3600'); // 1h, sitemap rarely changes
  res.sendFile(path.join(config.frontendDir, 'sitemap.xml'));
});
app.get('/robots.txt', (req, res) => {
  res.type('text/plain');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(config.frontendDir, 'robots.txt'));
});

// Public API reference. /openapi.yaml is the machine-readable contract (served from
// docs/); /docs is the Redoc viewer (frontend/api-docs.html + the vendored standalone
// bundle under /vendor, no CDN so it works air-gapped). /docs is CSP-exempt above
// because Redoc needs a relaxed policy.
app.get('/openapi.yaml', (req, res) => {
  res.type('text/yaml');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.sendFile(path.join(__dirname, '..', 'docs', 'openapi.yaml'));
});
app.get('/docs', (req, res) => {
  res.sendFile(path.join(config.frontendDir, 'api-docs.html'));
});
// Certified Hardware. ⚠️ EXTENSION-LESS ON PURPOSE: reseller agreements name this URL, so it must
// not encode how the page happens to be built today. ByteTinker's own entries come from the
// committed certified-hardware.json; approved community reports are merged in from the database.
// The router falls back to the committed static page if that merge fails, because a URL named in a
// contract should degrade to "our entries only" rather than to an error.
app.use('/certified-hardware', require('./routes/certified-hardware'));
// The public template gallery: the committed shell plus cards from the live official catalog.
// Exact paths only, so nothing under /templates/ is claimed from the static files.
app.get('/templates.html', (req, res) => res.redirect(301, '/templates'));
app.get('/templates', require('./routes/templates-gallery').page);
app.get('/certified-hardware/submit', (req, res) => {
  res.sendFile(path.join(config.frontendDir, 'certified-hardware-submit.html'));
});
// Public and unauthenticated by design: the page asks people to report what runs, and requiring an
// account would mean only customers could answer. Nothing posted here can publish as certified.
// A plain <form> posts urlencoded, so that parser is mounted here rather than globally.
app.use('/api/hardware-submissions', rateLimit(3600000, 5)); // 5 reports per hour per IP
app.use('/api/hardware-submissions', express.urlencoded({ extended: false, limit: '32kb' }),
  require('./routes/hardware-submissions'));
app.use('/hardware-submissions', require('./routes/hardware-submissions'));

// #73: the standalone agency portal (token-auth, NOT the JWT dashboard SPA). Served as its
// own page so the agency never touches the dashboard login.
app.get('/agency', (req, res) => {
  res.sendFile(path.join(config.frontendDir, 'agency.html'));
});

// Account deletion, explained (frontend/delete-account.html): the page Google Play's listing
// links to, readable without signing in. Extension-less like /certified-hardware because the URL
// is registered with the store. Static HTML under the dashboard CSP and the same no-cache as every
// other static page; /account-deleted is where the dashboard lands after a deletion.
app.get(['/delete-account', '/delete-account/'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(config.frontendDir, 'delete-account.html'));
});
app.get('/account-deleted', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(config.frontendDir, 'account-deleted.html'));
});

// The integrations hub is a directory index. express.static below runs with index:false,
// so a bare /integrations/ would otherwise fall through to the SPA catch-all (login page).
// Serve it explicitly (the spoke pages are real .html files and static already handles them).
app.get(['/integrations', '/integrations/'], (req, res) => {
  if (req.path === '/integrations') return res.redirect(301, '/integrations/');
  sendPage(res, path.join(config.frontendDir, 'integrations', 'index.html'));
});
// The guides hub: same shape. Without it /guides/ was a 404 and /guides redirected into it.
app.get(['/guides', '/guides/'], (req, res) => {
  if (req.path === '/guides') return res.redirect(301, '/guides/');
  sendPage(res, path.join(config.frontendDir, 'guides', 'index.html'));
});
// The solutions hub (use cases: emergency alerts, meeting rooms, menu boards...) is served the same
// way, for the same reason: static runs with index:false.
app.get(['/solutions', '/solutions/'], (req, res) => {
  if (req.path === '/solutions') return res.redirect(301, '/solutions/');
  sendPage(res, path.join(config.frontendDir, 'solutions', 'index.html'));
});
// The comparison and migration hub: same shape (before it existed, breadcrumbs pointed at /#compare).
app.get(['/compare', '/compare/'], (req, res) => {
  if (req.path === '/compare') return res.redirect(301, '/compare/');
  sendPage(res, path.join(config.frontendDir, 'compare', 'index.html'));
});

// Express 5 (send 1.x) ignores dotfile paths by default: certbot webroot needs this mount.
app.use('/.well-known/acme-challenge', express.static(path.join(config.frontendDir, '.well-known', 'acme-challenge'), { index: false }));
// #flash: serve the ESP32 web-serial installer at a clean /flash URL. express.static below is
// index:false, so the directory URL would 404 without this; the page's assets (manifests, firmware
// .bin, vendored esp-web-tools) are served by express.static as ordinary files. CSP was already
// relaxed for this path by the exempt middleware above.
app.get(['/flash', '/flash/'], (req, res) => {
  // The page refers to its module and manifests RELATIVELY, so it only works at a URL ending in a
  // slash: at /flash the browser asks for /vendor/... and the install button never loads.
  if (req.path === '/flash') return res.redirect(301, '/flash/' + (req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''));
  res.sendFile(path.join(config.frontendDir, 'flash', 'index.html'));
});
// Pages with no icon link of their own (the web player, /download, /flash, error pages) make the
// browser ask for this; it was a 404 and a console error on every load. Same image the dashboard uses.
app.get('/favicon.ico', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=2592000');
  res.type('image/png').sendFile(path.join(config.frontendDir, 'assets', 'icon-192.png'), (err) => {
    if (err && !res.headersSent) res.status(404).type('text/plain').send('not found');
  });
});
// Broadcast graphics for the vision mixer (lib/mixer-gfx.js): lower thirds, crawls, bugs, title
// cards. A player keys one over the screen as a web overlay, and a player has no session, so
// these are public; they render only the escaped text they are handed and carry a policy with no
// script at all. Frameable from any player (some are not same-origin with this server).
app.get('/gfx/:kind', (req, res) => {
  // The mixer's, so self-hosted only like the mixer (routes/mixer.js).
  if (!config.selfHosted) return res.status(404).type('text/plain').send('not found');
  const gfx = require('./lib/mixer-gfx');
  const html = gfx.page(req.params.kind, req.query || {});
  if (!html) return res.status(404).type('text/plain').send('not found');
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', gfx.CSP);
  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(html);
});
// Serve frontend static files. Cache and cross-origin rules: lib/static-headers.js.
app.use(express.static(config.frontendDir, { index: false, etag: true, lastModified: true,
  setHeaders: require('./lib/static-headers').staticHeaders(config.frontendDir) }));

// Player HTML: dynamic route. Injects a small inline window.__playerConfig
// script before the debug-overlay.js tag so the client knows whether to send
// telemetry to /api/player-debug. The PLAYER_DEBUG_REPORTING env var defaults
// to on - set to "off" to suppress all player-side telemetry POSTs (the
// server-side endpoint defends in depth, but the kill switch saves network
// traffic on the device too). Other player assets (JS, sw.js, etc) are still
// served by the static middleware below; only index.html is dynamic.
/*
 * A viewer shares its origin with any real web player in the same browser, and the player keeps its
 * identity, playlist cache and clock in localStorage. So a viewer gets an in-memory localStorage that
 * dies with the tab: it can never overwrite a real screen's state, and leaves nothing behind. ES5,
 * because the legacy build is served to viewers too. (The player also namespaces its keys '__view'.)
 */
const VIEWER_STORAGE_SHIM = ' (function(){try{var m={};var s={getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null;},'
  + 'setItem:function(k,v){m[k]=String(v);},removeItem:function(k){delete m[k];},clear:function(){m={};},'
  + 'key:function(i){return Object.keys(m)[i]||null;}};Object.defineProperty(s,"length",{get:function(){return Object.keys(m).length;}});'
  + 'Object.defineProperty(window,"localStorage",{value:s,configurable:true});Object.defineProperty(window,"sessionStorage",{value:s,configurable:true});}catch(e){}})();';
function escapeHtmlText(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function sendPlayer(res, file, opts) {
  const playerHtmlPath = path.join(__dirname, 'player', file);
  fs.readFile(playerHtmlPath, 'utf8', (err, html) => {
    if (err) return res.status(500).type('text/plain').send('player HTML unavailable');
    // View-only viewers (routes/view.js) never report: there is no device to attribute it to.
    const viewer = opts && opts.viewer;
    const reportingEnabled = !viewer && String(process.env.PLAYER_DEBUG_REPORTING || 'on').toLowerCase() !== 'off';
    // #674: the brand this hostname resolves to (custom domain, then the platform default). A screen
    // that is not paired yet has no workspace, so this is what the setup screen shows; once paired,
    // device:paired carries the workspace's own brand and the page switches to it.
    let brand = { name: 'ScreenTinker', hidden: false };
    try {
      const { resolveBranding, playerBrand } = require('./lib/branding');
      brand = playerBrand(resolveBranding(require('./db/database').db, { domain: ((res.req && res.req.hostname) || '').toString() }));
    } catch (e) { /* branding is best-effort; the player matters more */ }
    const inject =
      '  <script>window.__playerConfig = window.__playerConfig || {}; ' +
      'window.__playerConfig.debugReporting = ' + JSON.stringify(reportingEnabled) + ';' +
      ' window.__playerConfig.brand = ' + JSON.stringify(brand).replace(/</g, '\\u003c') + ';' +
      // `<` escaped so nothing in the object can close the script element.
      (viewer ? ' window.__playerConfig.viewer = ' + JSON.stringify(viewer).replace(/</g, '\\u003c') + ';' + VIEWER_STORAGE_SHIM : '') +
      '</script>\n';
    // Inject right before the debug-overlay.js script tag. If for any reason
    // the tag isn't present (e.g. file edited out), fall back to injecting
    // before </head> so the flag still lands.
    // Callbacks here and below: `$&` and the like in a brand name are text, not replacement patterns.
    let modified;
    if (html.indexOf('<script src="/player/debug-overlay.js"') >= 0) {
      modified = html.replace('<script src="/player/debug-overlay.js"', () => inject + '  <script src="/player/debug-overlay.js"');
    } else {
      modified = html.replace('</head>', () => inject + '</head>');
    }

    // Stamp the page's own version, so client_version tracks the release that served it instead of
    // a literal nobody bumps. Anchored on the ST_PLAYER_VERSION marker rather than the old value,
    // so a hand-edited default cannot cause a silent miss — and if the marker is ever removed we
    // say so loudly, because the failure is otherwise invisible: every panel just keeps reporting
    // a stale version and looks fine.
    const stamped = modified.replace(
      /(const PLAYER_VERSION\s*=\s*)['"][^'"]*['"]/,
      (_m, head) => `${head}'${String(VERSION).replace(/'/g, '')}'`
    );
    if (stamped === modified) {
      console.warn('[player] ST_PLAYER_VERSION marker not found — page will report a stale client_version');
    }
    modified = stamped;
    // #674: brand the markup itself, so the first paint is already right (the script re-applies it
    // when a paired screen's workspace brand differs). Hidden = the heading is left empty.
    const brandHtml = escapeHtmlText(brand.name);
    modified = modified
      .replace('<title>ScreenTinker Player</title>', () => '<title>' + (brand.name ? brandHtml + ' Player' : 'Player') + '</title>')
      .replace('<h1 data-brand>ScreenTinker</h1>', () => '<h1 data-brand>' + brandHtml + '</h1>')
      .replace('<h2 data-brand>ScreenTinker</h2>', () => '<h2 data-brand>' + brandHtml + '</h2>');
    // A viewer page carries its access token in the URL: never stored by a cache on the way.
    res.type('html').setHeader('Cache-Control', viewer ? 'no-store' : 'no-cache');
    res.send(modified);
  });
}

/*
 * ⚠️ #715: THE webOS SHELL FRAMES THE PLAYER FROM ANOTHER ORIGIN.
 *
 * The LG webOS app (webos/js/app.js, playerUrl()) runs the web player in an iframe whose src is
 * `/player?host=webos` — the shell is a packaged app, a different origin than the server, so helmet's
 * X-Frame-Options: SAMEORIGIN makes webOS refuse the frame and show "connection to server is
 * unstable", while the same /player opens fine in the panel's own browser. Same failure and same
 * fix as the BrightSign player-host above and the bundle/widget render routes: drop the header and
 * widen frame-ancestors. Gated on the `?host=webos` marker the shell sends (never for an ordinary
 * /player), mirroring how the BrightSign case is scoped by context rather than opening the header up
 * for everyone — a page framing the player from any other origin keeps SAMEORIGIN.
 */
function allowWebosFraming(req, res) {
  if (String(req.query.host || '').toLowerCase() !== 'webos') return;
  res.removeHeader('X-Frame-Options');
  // The CSP is stripped from /player by the exempt middleware above, so this is usually a no-op;
  // kept so the directive is relaxed rather than the policy dropped wherever a CSP does reach here.
  const csp = res.getHeader('Content-Security-Policy');
  if (typeof csp === 'string' && csp.includes('frame-ancestors')) {
    res.setHeader('Content-Security-Policy', csp.replace(/frame-ancestors[^;]*/, 'frame-ancestors *'));
  }
}

app.get(['/player', '/player/', '/player/index.html'], (req, res) => {
  allowWebosFraming(req, res);
  sendPlayer(res, 'index.html');
});

app.get(['/player/legacy', '/player/legacy/', '/player/legacy/index.html', '/player/legacy.html'], (req, res) => {
  allowWebosFraming(req, res);
  sendPlayer(res, 'legacy.html');
});

// Which web player can this screen's browser run? (player/check.html — ES3 on purpose, so it runs
// on the very browsers that cannot run the player, and a photo of it diagnoses the screen.)
app.get(['/player/check', '/player/check/'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'player', 'check.html'));
});

// #74/#75: serve the canonical schedule evaluator to the web player from the
// single source (server/lib/schedule-eval.js) so it can never drift from the
// server/Node-test copy. Registered before the static handler so it wins.
app.get('/player/schedule-eval.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'schedule-eval.js'));
});
// "Show when ..." on slide elements: the one evaluator the slide page inlines, served to the
// slide editor so its preview decides exactly as the screen does.
app.get('/player/slide-visibility.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'slide-visibility.js'));
});
app.get('/player/play-order.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'play-order.js'));
});
// #473: the interactive-page rules (window.KioskLogic), from the single source the vectors test.
app.get('/player/kiosk-logic.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'kiosk-logic.js'));
});
// #649: the bundle-skip rules (window.BundleSkip), from the single source shared/bundle-skip-vectors.json tests.
app.get('/player/bundle-skip.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'bundle-skip.js'));
});
// The Esc-unpair gate, from the same single source the Node tests require — so who may unpair a
// screen at the panel cannot drift between what is tested and what is served.
app.get('/player/unpair-gate.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'unpair-gate.js'));
});

// #299: the offline proof-of-play queue, served to the web player from the same single source the
// Tizen .wgt copies and the Node tests require — so the wire shape cannot drift between them.
app.get('/player/offline-play-queue.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'offline-play-queue.js'));
});

// #go2rtc: the web-player live PUBLISHER, from its single source (lib/live-publish.js) that the
// Node tests also require — same anti-drift rule as the queue above. Loading it is harmless when
// live video is off: it only does anything when start() is called from a user gesture.
app.get('/player/live-publish.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'live-publish.js'));
});

app.get('/player/live-publish-legacy.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'player', 'live-publish-legacy.js'));
});

// #talk: the web-player voice-intercom module (lib/talk-web.js), same serving pattern. Harmless
// when talk is unused — it only acts on a device:talk-start.
app.get('/player/talk.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'talk-web.js'));
});

// 3.0: the web-player screen-share receiver (lib/screen-share-player.js), same serving pattern.
// Inert until a device:screenshare-start (or a meeting-room code) arrives.
app.get('/player/screen-share.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'screen-share-player.js'));
});

app.get('/player/talk-legacy.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'player', 'talk-legacy.js'));
});

// Offline content-cache policy, imported by the service worker via importScripts and by the Node
// tests via require — one source, so the range arithmetic the player depends on cannot drift from
// the arithmetic that is actually tested. A service worker cannot require(), which is why this is
// a served file rather than a bundled one.
/*
 * The service worker, at the ROOT.
 *
 * A worker's scope defaults to its own directory, so /player/sw.js can only control /player/ and
 * below — not /player itself, which is the URL the dashboard shows. The fix for that was to ask for
 * a wider scope and permit it with a Service-Worker-Allowed header, and it works... until something
 * in front of the origin does not pass the header on. Cloudflare served a CACHED response for that
 * path across a deploy, headers and all, and the registration failed outright: worse than the
 * narrow scope it replaced, because a rejected registration means no worker at all.
 *
 * Served from / instead, the default scope IS the whole origin and no header is required. That
 * removes the dependency on a custom response header surviving every CDN, proxy and cache between
 * us and a display — including the ones self-hosters run and we will never see.
 *
 * /player/sw.js keeps working for players still asking for it.
 */
/*
 * 3.0 site cache: a worker's fetches obey the CSP its OWN script was served with, and the dashboard
 * policy helmet puts on every response allows connect-src 'self' https: only. That silently blocked
 * the player's worker from reaching a site cache box at http://10.x on the LAN (docs/site-cache.md)
 * — the player page itself (/player) is exempt from that policy, so the worker was the one place
 * stricter than the page it serves. This policy keeps the worker to same-origin scripts and lets it
 * connect over http(s); it runs only this file and the cache-policy module it imports.
 */
const SW_CSP = "default-src 'self'; script-src 'self'; connect-src 'self' http: https:; object-src 'none'; base-uri 'none'";
app.get('/sw.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Service-Worker-Allowed', '/');   // belt: harmless, and correct where it survives
  res.setHeader('Content-Security-Policy', SW_CSP);
  res.sendFile(path.join(__dirname, 'player', 'sw.js'));
});

app.get('/sw-legacy.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Service-Worker-Allowed', '/');
  res.setHeader('Content-Security-Policy', SW_CSP);
  res.sendFile(path.join(__dirname, 'player', 'sw-legacy.js'));
});

app.get('/player/cache-policy.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'player-cache-policy.js'));
});

// BrightSign player-package self-update. The manifest and the bytes are read from the SAME built
// buffer, so a checksum can never describe a file the server is not actually serving — that
// mismatch is the classic OTA-loop condition (download, fail verification, retry, forever).
//
// Unauthenticated on purpose, exactly like /download/apk: a player fetches this before it has any
// identity, and the payload is the same public host script that ships attached to every release.
const bsPackage = require('./lib/brightsign-package');
const bsUpdate = require('./lib/brightsign-update');

// The SERVER decides, exactly as /api/update/check does for Android, so the rule lives in one
// tested place instead of being re-implemented in BrightScript where it cannot be tested at all.
// The host does only what it is told.
app.get('/api/brightsign/package', async (req, res) => {
  // Same derivation as the download route below — they MUST agree, or the manifest advertises a
  // checksum for bytes the player never receives, which is the OTA loop this module exists to
  // prevent. One helper, called from both.
  // The signed release file when this server has it: its download address says so, and then it is that very file.
  const rel = bsPackage.releasePackage();
  const pkg = rel || await bsPackage.getPackage(bsPackage.packageServerUrl(req));
  res.setHeader('Cache-Control', 'no-cache');
  // The checked page on a player's card is a file:// page and holds this answer against the release key. Public metadata.
  res.setHeader('Access-Control-Allow-Origin', '*');

  // No package (a deployment without brightsign/, or an unreadable VERSION) is reported as a
  // decision of "skip", not an error. A player that cannot be told about an update must keep
  // running the one it has — an error here would otherwise be one more thing for the host to
  // misinterpret at boot.
  if (!pkg) return res.json({ action: 'skip', reason: 'package unavailable' });

  const decision = bsUpdate.decidePackageUpdate({
    currentVersion: req.query.version || null,
    manifestVersion: pkg.version,
    manifestSha256: pkg.sha256,
    stagedSha256: req.query.staged_sha256 || null,
    attempts: parseInt(req.query.attempts, 10) || 0,
    allowPrerelease: req.query.allow_prerelease === '1'
  });

  res.json({
    action: decision.action,
    reason: decision.reason,
    version: pkg.version,
    sha256: pkg.sha256,
    size: pkg.size,
    url: '/api/brightsign/package/download' + (rel ? '?release=1' : ''),
    ...(rel ? { signature: rel.signature } : {})
  });
});

app.get('/api/brightsign/package/download', async (req, res) => {
  const rel = req.query.release === '1' && bsPackage.releasePackage();
  if (rel) return res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="autorun.zip"', 'X-Package-Sha256': rel.sha256, 'Cache-Control': 'no-cache' }).sendFile(rel.path);
  const pkg = await bsPackage.getPackage(bsPackage.packageServerUrl(req));
  if (!pkg) return res.status(404).type('text/plain').send('package unavailable');
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Length', String(pkg.size));
  res.setHeader('Content-Disposition', 'attachment; filename="autorun.zip"');
  // The checksum rides along so a client that already has the manifest can verify without a second
  // round trip, and so a proxy that mangles the body is detectable from the response alone.
  res.setHeader('X-Package-Sha256', pkg.sha256);
  res.setHeader('Cache-Control', 'no-cache');
  res.send(pkg.buffer);
});

// ---------------------------------------------------------------------------------------------
// BrightSign framebuffer capture: the host COLLECTS the request, then POSTS the image back.
//
// Inverted on purpose. Every other player is told to capture over its device socket; a BrightSign
// page cannot capture the video plane at all, and cannot hand the request to the host either
// (page->host messaging is dead after load on real hardware — see lib/brightsign-snapshot-queue.js
// for the evidence). HTTP out of the host is the one direction proven to work: it is how the player
// already fetches its own package updates.
//
// Authenticated with the same device_id + device_token pair the socket uses, because this carries a
// picture of a customer's screen. Unlike /api/brightsign/package — which is public because a player
// fetches it before it has any identity — a capture belongs to exactly one display.
const bsSnapshotQueue = require('./lib/brightsign-snapshot-queue');
const bsDeviceSocket = require('./ws/deviceSocket');

function brightsignDeviceAuth(req, res) {
  const deviceId = req.query.device_id || req.get('X-Device-Id');
  const token = req.query.token || req.get('X-Device-Token');
  if (!bsDeviceSocket.validateDeviceToken(deviceId, token)) {
    res.status(401).json({ error: 'device authentication failed' });
    return null;
  }
  return deviceId;
}

// Polled by autorun.brs on the loop it already runs. Answers immediately either way — a long-poll
// would block the host's single thread, and that thread also drives the watchdog and telemetry.
app.get('/api/brightsign/snapshot-request', (req, res) => {
  const deviceId = brightsignDeviceAuth(req, res);
  if (!deviceId) return;
  res.setHeader('Cache-Control', 'no-cache');
  const pending = bsSnapshotQueue.take(deviceId);
  if (!pending) return res.json({ pending: false });
  res.json({ pending: true, width: pending.width, height: pending.height });
});

// The captured frame, straight from the host. Goes through the same ingest as the socket path so a
// BrightSign screenshot reaches the dashboard by exactly the route every other player's does.
app.post('/api/brightsign/snapshot', express.text({ type: '*/*', limit: '4mb' }), (req, res) => {
  const deviceId = brightsignDeviceAuth(req, res);
  if (!deviceId) return;
  // Accept a bare base64 body or a full data: URL — the host has one less thing to get right.
  let b64 = String(req.body || '').trim();
  const comma = b64.indexOf(',');
  if (b64.startsWith('data:') && comma > 0) b64 = b64.slice(comma + 1);
  if (b64.length < 100) return res.status(400).json({ error: 'no image' });
  if (b64.length > 2 * 1024 * 1024) return res.status(413).json({ error: 'image too large' });
  const ok = bsDeviceSocket.ingestScreenshot(deviceId, b64);
  if (!ok) return res.status(503).json({ error: 'sockets not ready' });
  res.json({ ok: true, bytes: b64.length });
});

// ---------------------------------------------------------------------------------------------
// Live video PUBLISH (#go2rtc): a web player offers its own screen INTO go2rtc so the dashboard
// can watch it live. Mounted here at app level, and DEVICE-authenticated with the same
// device_id + device_token pair the socket and the BrightSign snapshot use — because a player
// holds device credentials, not a user session, and routes/devices.js sits behind the user/token
// front door a device cannot pass. The WATCH side (dashboard) is the opposite: user-authenticated,
// and lives in routes/devices.js.
//
// Fail-soft, exactly like the watch side: if live video is not enabled at all three levels
// (server master switch, workspace flag, device flag) or go2rtc is absent, this refuses with 409
// and the player simply keeps rendering — publishing is best-effort telemetry, never load-bearing.
app.post('/api/devices/:id/live/publish',
  express.text({ type: ['application/sdp', 'text/plain'], limit: '256kb' }),
  async (req, res) => {
    const deviceId = req.params.id;
    const token = req.query.token || req.get('X-Device-Token');
    if (!bsDeviceSocket.validateDeviceToken(deviceId, token)) {
      return res.status(401).json({ error: 'device authentication failed' });
    }
    const { db: ldb } = require('./db/database');
    const go2rtc = require('./lib/go2rtc');
    const liveCfg = require('./config');
    const device = ldb.prepare('SELECT id, workspace_id, live_video_enabled FROM devices WHERE id = ?').get(deviceId);
    if (!device || !device.workspace_id) return res.status(404).json({ error: 'device not found' });
    const ws = ldb.prepare('SELECT live_video_enabled FROM workspaces WHERE id = ?').get(device.workspace_id);
    // ...and only a display whose preview is 'auto' publishes its screen (lib/device-preview.js).
    const on = !!(liveCfg.liveVideoEnabled && ws && ws.live_video_enabled && device.live_video_enabled)
      && require('./lib/device-preview').modeForId(ldb, deviceId) === 'auto';
    if (!on || !go2rtc.enabled()) return res.status(409).json({ error: 'live video not enabled for this device' });
    const offer = typeof req.body === 'string' ? req.body : '';
    if (!offer) return res.status(400).json({ error: 'SDP offer required' });
    // The stream name is derived server-side from workspace+device: a player cannot publish into
    // another device's stream even with valid credentials for its own.
    const name = go2rtc.streamName(device.workspace_id, deviceId);
    // go2rtc's dst= publish 404s on a stream that does not exist yet, so create the inert
    // placeholder stream first (idempotent). Best-effort: if it fails the exchange below will 502.
    await go2rtc.ensureStream(name);
    const answer = await go2rtc.webrtcExchange(name, offer, 'pub');
    if (!answer) return res.status(502).json({ error: 'go2rtc did not accept the publish' });
    res.type('application/sdp').send(answer.sdp);
  });

// BrightSign bridge, served from its single source (brightsign/st-bridge.js) so the copy the
// player loads can never drift from the one sitting on the SD card next to autorun.brs — the two
// are halves of one messageport contract, and a skew between them is exactly what would leave a
// panel unable to restart itself.
//
// Served to every player rather than gated on a user agent: it costs one small request, every
// method degrades to a no-op off-platform, and a panel reporting an unexpected UA would otherwise
// silently lose restart-instead-of-reload — the one thing it most needs.
app.get('/player/st-bridge.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, '..', 'brightsign', 'st-bridge.js'));
});

// BrightSign native synchronisation (SyncManager), same single-source rule as the bridge.
app.get('/player/st-sync.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, '..', 'brightsign', 'st-sync.js'));
});

// The mute decision, from its single source (server/lib/media-mute.js). Served rather than
// duplicated because this rule disagreed with itself across players for exactly as long as it was
// written three times: a YouTube embed ignored the per-item mute on the web player and could never
// unmute at all on Tizen.
// Orientation geometry, from its single source. Rotating a box does not move it: the previous
// inline rule spun the container about its own top-left-pinned centre and put portrait content
// 420px off-screen on a 1920x1080 panel.
app.get('/player/orientation-style.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'orientation-style.js'));
});

// #236: video-wall tile geometry, from its single source. Four players have to agree on this to
// the pixel — they render one frame across panels that share a seam, and a half-pixel of
// disagreement between two of them is a visible line down the middle of the wall.
app.get('/player/wall-geometry.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'wall-geometry.js'));
});

// Trigger wire parsing + token resolution, shared with Node so the fire path is testable outside
// a 5,000-line HTML file. See docs/triggers-design.md.
app.get('/player/trigger-resolve.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'trigger-resolve.js'));
});

/*
 * #trigger-ingress: the SERVER-side LAN trigger door.
 *
 * ⚠️ THIS EXISTS BECAUSE SOME PLAYERS CANNOT OPEN ONE. BrightSign's server-on-a-player build creates
 * its widget without nodejs_enabled (deliberately — see brightsign/server/autorun.brs), so the
 * player has no `require`, `dgram` and raw `http` both throw, and the trigger listeners never bind.
 * Measured on an XT245: every trigger port closed, so enabling triggers did precisely nothing. The
 * server on that same board is real Node and can hold the door instead.
 *
 * ⚠️ THE PLAYER STILL DECIDES. This resolves only WHICH device the payload is addressed to (by its
 * secret) and forwards the wire text verbatim, so accept/reject stays in the single shared resolver
 * rather than being reimplemented here and drifting.
 *
 * Unauthenticated by design, exactly like the player's own door: the wire carries no URL, no
 * duration and no position, so the worst an attacker with a guessed token can do is show content an
 * operator already configured for that screen. It is off unless TRIGGER_INGRESS is set.
 */
if (config.triggerIngress) {
  const triggerIngress = require('./lib/trigger-ingress');
  const lanFence = require('./lib/lan-fence');
  const TRcore = require('./lib/trigger-resolve');
  // ⚠️ Required here, not assumed. server.js has no module-level `db`; every other consumer pulls
  // it in locally, and referencing a bare `db` threw a ReferenceError inside the UDP message
  // handler — where an uncaught throw takes the process with it.
  const { db: triggerDb } = require('./db/database');
  // Same shape as the player's: per source IP, so one noisy controller cannot drown the others.
  const ingressLimiter = TRcore.createRateLimiter ? TRcore.createRateLimiter() : null;

  const handleIngress = (req, res, source) => {
    const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
    if (ingressLimiter && !ingressLimiter.allow(ip, Date.now())) {
      // Newline-terminated: Extron reads until a known suffix and otherwise blocks until timeout.
      return res.status(429).type('text/plain').send('rate_limited\n');
    }
    const text = triggerIngress.extractWire(req);
    const devices = triggerDb.prepare(
      'SELECT id, trigger_secret, triggers_accept_http, triggers_accept_udp FROM devices WHERE trigger_secret IS NOT NULL'
    ).all();
    const target = triggerIngress.resolveTarget(text, devices, source);
    if (!target.ok) {
      return res.status(403).type('text/plain').send(target.reason + '\n');
    }
    // #1007 LAN fence (lib/lan-fence.js): off unless the instance or the screen's workspace sets one.
    const fenceWs = (triggerDb.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(target.deviceId) || {}).workspace_id;
    if (lanFence.refuse(req, res, { scope: 'screens', workspaceId: fenceWs, deviceId: target.deviceId, what: 'trigger', text: true })) return;
    const deviceNs = app.get('io') && app.get('io').of('/device');
    const room = deviceNs && deviceNs.adapter.rooms.get(target.deviceId);
    if (!room || room.size === 0) {
      return res.status(503).type('text/plain').send('device_offline\n');
    }
    require('./lib/content-signing').sendSigned(target.deviceId, 'device:trigger-wire', { text, source, sourceIp: ip }, (p) => deviceNs.to(target.deviceId).emit('device:trigger-wire', p));
    return res.type('text/plain').send('ok\n');
  };

  // The same four shapes the player's door accepts (docs/triggers-design.md §11) — a control system
  // should not have to know which kind of box is behind the address.
  app.post('/api/trigger', express.text({ type: '*/*', limit: '2kb' }), (req, res) => handleIngress(req, res, 'http'));
  /*
   * ⚠️ GET CARRIES THE SECRET AND TOKEN IN THE QUERY STRING, on purpose (GHSA-rvxj 8.2): Extron
   * Global Scripter and AMX NetLinx can build a URL but cannot set a header or open a socket. Do not
   * remove it. What keeps the credential out of THIS server's logs: the access logger records only
   * the route template, never the URL (lib/http-logging.js), the API error handler strips the query
   * (lib/api-errors.js), and handleIngress logs nothing about the request. A reverse proxy in front
   * logs whatever it is configured to — docs/triggers-design.md tells operators to drop the query.
   * Pinned by test/trigger-get-not-logged.test.js.
   */
  app.get('/api/trigger', (req, res) => handleIngress(req, res, 'http'));

  /*
   * The UDP half. A datagram is what most AV control systems actually emit — Extron's ControlScript
   * truncates at 1024 bytes and delivers at most that per receive event, which is where the cap
   * below comes from (it is their limit, not ours).
   *
   * ⚠️ A FAILURE TO BIND MUST NOT TAKE THE SERVER DOWN. This runs at boot on a signage box whose
   * only job is showing content; a port already in use is a reason for triggers not to work, never
   * a reason for the screens to go dark.
   */
  try {
    const dgram = require('dgram');
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', (err) => {
      console.warn('[trigger-ingress] UDP listener error:', err.message);
      try { sock.close(); } catch (e) { /* already gone */ }
    });
    sock.on('message', (buf, rinfo) => {
     /*
      * ⚠️ WRAPPED. This is a socket callback: an uncaught throw here is an uncaughtException that
      * takes the whole server down, and a signage server dying means every screen it feeds stops.
      * A malformed datagram from the LAN must never be able to do that.
      */
     try {
      const ip = (rinfo && rinfo.address) || 'unknown';
      if (ingressLimiter && !ingressLimiter.allow(ip, Date.now())) return;
      const text = buf.toString('utf8', 0, Math.min(buf.length, 1024));
      const devices = triggerDb.prepare(
        'SELECT id, trigger_secret, triggers_accept_http, triggers_accept_udp FROM devices WHERE trigger_secret IS NOT NULL'
      ).all();
      const target = triggerIngress.resolveTarget(text, devices, 'udp');
      // ⚠️ Silent on rejection. A datagram door on a LAN sees every stray broadcast; answering
      // would both amplify traffic and tell a prober which guesses were closer.
      if (!target.ok) return;
      // #1007 LAN fence: the datagram's source address (no proxies here, but UDP sources can be forged,
      // so this is defence in depth; docs/lan-fence.md says to firewall the port too).
      const udpWs = (triggerDb.prepare('SELECT workspace_id FROM devices WHERE id = ?').get(target.deviceId) || {}).workspace_id;
      if (lanFence.refuseAddress(ip, { scope: 'screens', workspaceId: udpWs, deviceId: target.deviceId, what: 'trigger (UDP)' })) return;
      const deviceNs = app.get('io') && app.get('io').of('/device');
      const room = deviceNs && deviceNs.adapter.rooms.get(target.deviceId);
      if (!room || room.size === 0) return;
      require('./lib/content-signing').sendSigned(target.deviceId, 'device:trigger-wire', { text, source: 'udp', sourceIp: ip }, (p) => deviceNs.to(target.deviceId).emit('device:trigger-wire', p));
      console.log('[trigger-ingress] udp fire -> ' + target.deviceId + ' from ' + ip);
     } catch (e) {
      console.warn('[trigger-ingress] udp handler:', e.message);
     }
    });
    sock.bind(config.triggerIngressUdpPort, () => {
      console.log('[trigger-ingress] UDP door on :' + config.triggerIngressUdpPort);
      try { sock.unref(); } catch (e) { /* keep going */ }
    });
  } catch (e) {
    console.warn('[trigger-ingress] UDP unavailable:', e.message);
  }
}

app.get('/player/media-mute.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'media-mute.js'));
});

// #146 web-player fix: serve the media-surface health decision from its single source
// (server/lib/player-media-health.js) so the player and the Node test can't drift.
app.get('/player/player-media-health.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'lib', 'player-media-health.js'));
});

// Transition runtime bundle (renderer.js + params.js + shader sources) built from shared/Transitions.
// If this ever fails to load, the player simply hard-cuts (never blank) — it's a progressive enhancement.
app.get('/player/transitions.js', (req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'public, max-age=300');
  try { res.send(require('./lib/transition-bundle').bundle()); }
  catch (e) { res.status(500).send('/* transition bundle unavailable */'); }
});

// Serve web player at /player (same no-cache for JS/HTML). The index.html
// route above intercepts the HTML requests; everything else still falls
// through to this static handler (debug-overlay.js, sw.js, manifest, etc).
app.use('/player', express.static(path.join(__dirname, 'player'), { etag: true, lastModified: true, setHeaders: (res, filePath) => {
  if (filePath.endsWith('.js') || filePath.endsWith('.css') || filePath.endsWith('.html')) {
    res.setHeader('Cache-Control', 'no-cache');
  }
  if (filePath.endsWith('sw.js')) {
    // A worker's default scope is its own directory, so sw.js at /player/sw.js can only control
    // /player/ AND BELOW — which does not include /player itself. The player is served at all three
    // of /player, /player/ and /player/index.html, and /player (no trailing slash) is the one
    // everybody actually uses: it is what the dashboard shows and what gets typed into a panel.
    // On that URL the worker registered, reported success, and then controlled nothing at all — no
    // shell cache, no content cache, no offline playback, silently. Widening the permitted scope is
    // what makes the registration below able to claim the page it was loaded from.
    res.setHeader('Service-Worker-Allowed', '/');
  }
}}));

// Serve setup scripts — an ALLOWLIST, not the directory.
//
// This was `express.static(scripts/)`, which published all of it: reset-admin.js,
// mint-billing-token.js, support-keygen.js, migrate-multitenancy.js, upgrade.sh, backup.sh. None of
// those holds a secret (the repository is public), so nothing leaked — but they are operational
// tooling being handed to anonymous callers, and the directory is where a self-hoster's own script
// naturally lands. The next person to drop `restore-from-prod.sh` with a connection string in it
// next to these would publish it without ever touching a route, which is the failure worth closing.
// Only the three that are linked as URLs are served; adding a fourth is a deliberate edit here.
//
// ⚠️ THE BRIGHTSIGN ARCHIVES LIVE HERE TOO, and they are not in the repository. A deployment
// bind-mounts them into this same directory (`./brightsign/autorun.zip` -> `/app/scripts/autorun.zip`
// and friends), and `brightsign/server/bs-server-boot.js` fetches
// `<server>/scripts/server-payload.zip` by URL. Leaving them off this list does not fail anywhere
// visible: the SPA fallback answers 200 with HTML, a provisioning player writes that to its storage
// root as its autorun, and it fails with nothing anywhere saying why. Public for the same reason
// /download/apk is: a player fetches them before it has any identity.
const PUBLIC_SCRIPTS = new Set([
  // Setup scripts, tracked in the repository and linked as URLs.
  'raspberry-pi-setup.sh', 'windows-setup.bat', 'debian-13-setup.sh',
  // BrightSign provisioning payloads, supplied by the deployment rather than the repository.
  'autorun.zip', 'autorun-server.zip', 'server-payload.zip', 'server-payload.json',
]);
//
// ⚠️ The TYPE comes from the extension, because half this list is binary. Declaring a 93 MB
// server-payload.zip as `text/plain; charset=utf-8` is what the first version of this route did:
// the bytes arrive intact, so it boot-tested clean, but it tells every proxy and CDN in front of
// the instance that a zip is text they may transform — and it was express.static inferring the
// type correctly that made the old behaviour work.
const SCRIPT_TYPES = { '.zip': 'application/zip', '.json': 'application/json' };
app.get('/scripts/:name', (req, res) => {
  // Membership in the set is the whole check: an exact match against a fixed list of basenames
  // cannot be traversed out of, so there is no path to sanitise.
  if (!PUBLIC_SCRIPTS.has(req.params.name)) return res.status(404).type('text/plain').send('not found');
  const ext = path.extname(req.params.name);
  // Default to text/plain: a .sh or .bat is meant to be read in a browser before it is run, which
  // is the whole reason someone clicks one of these links rather than piping it to a shell.
  res.setHeader('Content-Type', SCRIPT_TYPES[ext] || 'text/plain; charset=utf-8');
  // The deployment-supplied archives are absent on most instances. Without the callback an absent
  // one went down the framework's error path, which prints the whole ENOENT object to the log for
  // every request, from anyone (a provisioning player retries).
  res.sendFile(path.join(__dirname, '..', 'scripts', req.params.name), (err) => {
    if (!err || res.headersSent) return;
    res.status(404).type('text/plain').send('not found');
  });
});

// Serve socket.io client
app.use('/socket.io-client', express.static(
  path.join(__dirname, 'node_modules', 'socket.io', 'client-dist')
));

// Simple rate limiter for auth endpoints
// Required here rather than relying on the log-coalescer const further down: that one is only
// safe because the callback runs at request time, which is a subtle thing to depend on.
const limiterTelemetry = require('./lib/limiter-telemetry');
const rateLimits = new Map();
/*
 * The bucket key is the SHAPE of the endpoint, never the spelling the caller chose.
 *
 * Two failures drove this. Express routes non-strictly, so `/api/auth/login/` was a different key
 * and bought a fresh ten password attempts. And `/api/organizations/<id>/...` carries three
 * caller-chosen segments, so every request minted its own bucket — 120 calls with unique ids gave
 * zero 429s against the limit that exists to bound outbound OIDC discovery and live DNS lookups.
 *
 * ⚠️ Fold by EXPLICIT shape, not with a clever catch-all. A single regex that collapsed "anything
 * else" put every unknown path in one bucket WITH the real endpoints, so flooding nonsense URLs
 * exhausted the limit for `/sso-only` — trading a bypass for a denial of service. Known shapes get
 * their own keys; everything else shares one, separate from all of them.
 */
const { canonicalLimitPath } = require('./lib/limit-paths');

/*
 * `onReject(req, res, retryAfterSec)`, when given, writes the 429 itself — for a surface whose
 * clients only understand their own error shape (/mcp answers JSON-RPC). The default body is
 * unchanged. Every 429 now carries Retry-After, so a client in a loop knows how long to back off
 * instead of guessing — which, for an agent, means retrying immediately.
 */
// keyFn (optional) replaces the client IP as the bucket owner, e.g. one bucket per API token (#827).
function rateLimit(windowMs, maxRequests, onReject, keyFn) {
  return (req, res, next) => {
    // #100: key on the FULL path, not req.path. These limiters are mounted via
    // app.use('/api/auth/login', ...) etc., and Express strips the mount path, so
    // req.path was '/' for ALL of them - i.e. /login, /register, /totp/verify shared
    // ONE per-IP counter (coupled limits; the /totp/verify brute-force limit wasn't
    // actually independent). originalUrl keeps each endpoint's limit separate.
    /*
     * ⚠️ NORMALISE THE PATH, or the key is caller-controlled and the limit is decorative.
     *
     * Express routes non-strictly, so `/api/auth/login/` reaches the same handler as
     * `/api/auth/login` — with a different originalUrl, hence a different bucket, hence a fresh ten
     * attempts. A review walked straight past the login limiter that way. Any path segment the
     * caller chooses does the same thing, and `/api/auth/oidc/:slug/...` has one by design, so the
     * slug is folded out too: one bucket per IP per ENDPOINT, not per spelling of it.
     */
    const rawPath = (req.originalUrl || req.url || req.path).split('?')[0];
    const normalisedPath = canonicalLimitPath(rawPath);
    const key = (keyFn ? keyFn(req) : getClientIp(req)) + normalisedPath;
    const now = Date.now();
    const windowStart = now - windowMs;
    let hits = rateLimits.get(key) || [];
    hits = hits.filter(t => t > windowStart);
    if (hits.length >= maxRequests) {
      // QA-SNAT: a 429 returns before any handler runs, so nothing else in the system ever
      // records that it happened — the limit hides its own evidence. Count it here. The
      // number that matters is distinct identifiers per IP: one means the limiter is doing
      // its job, several means a shared egress IP is denying real users. Identifiers are
      // salted-hashed inside the telemetry module and only ever counted. Response unchanged.
      try {
        // The bucket's SHAPE, never the raw path: a path can carry a credential (an inbound hook's
        // URL is /api/hooks/in/<id>/<secret>), and this line goes to the server log.
        const endpoint = normalisedPath;
        const ip = getClientIp(req);
        const ident = req.body && (req.body.email || req.body.username);
        const t = limiterTelemetry.recordRejection({ endpoint, ip, identifier: ident });
        logCoalescer.record(
          `limit-reject:${endpoint}:${ip}`,
          `[limit] 429 ${endpoint} ip=${ip} rejections=${t.rejections} distinct_accounts=${t.distinctIdentifiers}` +
          (t.distinctIdentifiers >= 3 ? ' (looks like a SHARED egress, not one attacker)' : ''),
          { warn: t.distinctIdentifiers >= 3 },
        );
      } catch (_) { /* telemetry must never break the limiter */ }
      // Seconds until the oldest hit in the window expires, i.e. until one more request fits.
      const retryAfter = Math.max(1, Math.ceil((hits[0] + windowMs - now) / 1000));
      res.set('Retry-After', String(retryAfter));
      if (onReject) return onReject(req, res, retryAfter);
      return res.status(429).json({ error: 'Too many requests, try again later' });
    }
    hits.push(now);
    rateLimits.set(key, hits);
    // Cleanup old entries periodically
    if (rateLimits.size > 10000) {
      for (const [k, v] of rateLimits) { if (v.every(t => t < windowStart)) rateLimits.delete(k); }
    }
    next();
  };
}

// Auth routes (public, rate limited)
app.use('/api/auth/login', rateLimit(60000, 10)); // 10 attempts per minute
// #993: a directory (LDAP / AD) password is a password: the same cap. The per-account and per-IP
// failure lockouts that must trip before the customer's directory does are in lib/ldap-lockout.js.
app.use('/api/auth/ldap/login', rateLimit(60000, 10));
app.use('/api/auth/register', rateLimit(60000, 5)); // 5 registrations per minute
app.use('/api/auth/setup/verify', rateLimit(60000, 5)); // first-run setup code, see lib/setup-code.js
// Scale-out dial-out (lib/mesh/dial-out.js): the two unauthenticated invite routes. The invite is a
// 50-bit single-use code, so this is hygiene rather than the defence; only mounted with MESH_ALLOW_UPLINK.
if (config.meshAllowUplink) app.use('/api/mesh/invite', rateLimit(60000, 20));
// Support-token redemption (lib/support-access) is unauthenticated by nature: the token IS the
// credential. Guessing one means forging an Ed25519 signature, so this limiter is about noise,
// not brute force — but it is the one auth surface a stranger can hit without an account, so it
// gets the tightest cap here. Mounted on the exact path: /api/auth/support/request etc. are
// authenticated admin routes and must not share this bucket.
const supportRedeemLimit = rateLimit(60000, 5);
app.use('/api/auth/support', (req, res, next) => (req.path === '/' ? supportRedeemLimit(req, res, next) : next()));
// #100 (tightening #2): the TOTP verify endpoint is the brute-force surface for a
// 6-digit code. Cap attempts/min here; the per-user lockout (lib/totp-lockout) sits
// on top in the handler.
app.use('/api/auth/totp/verify', rateLimit(60000, 10));
// The re-auth code on disable and regenerate is the only thing between a lifted session and the
// account's second factor; capped like verify, with the per-user lockout in the handlers.
app.use('/api/auth/totp/disable', rateLimit(60000, 10));
app.use('/api/auth/totp/recovery-codes', rateLimit(60000, 10));
// 3.0 passkeys (routes/passkeys.js). Options are minted on every login-page view (for autofill), so
// that bucket is roomier; verification is the attempt itself and is capped like a password. The
// second-factor pair sits atop the per-user TOTP lockout, which passkey failures also feed. The
// register pair is authenticated, but its options call checks the account password again.
app.use('/api/auth/passkeys/login/options', rateLimit(60000, 60));
app.use('/api/auth/passkeys/login/verify', rateLimit(60000, 20));
app.use('/api/auth/passkeys/mfa/options', rateLimit(60000, 20));
app.use('/api/auth/passkeys/mfa/verify', rateLimit(60000, 10));
app.use('/api/auth/passkeys/register/options', rateLimit(60000, 10));
app.use('/api/auth/passkeys/register/verify', rateLimit(60000, 10));
// Email-verification resend: cap so it can't be used to spray mail at an address.
app.use('/api/auth/resend-verification', rateLimit(60000, 5));
// The verify-email link page and its confirm button (#876). Unauthenticated; the token is
// unguessable, so this only bounds an unauthenticated write a human makes once or twice.
app.use('/api/auth/verify-email', rateLimit(60000, 20));
const emailChangeLimit = rateLimit(60000, 5);
// #965: the email-change link page and its confirm button, and the request that mails it.
app.use('/api/auth/confirm-email-change', rateLimit(60000, 20));
app.use('/api/auth/me/email', (req, res, next) => (req.method === 'POST' ? emailChangeLimit(req, res, next) : next()));
// Domain lookup is unauthenticated by necessity (it runs before login). Rate limited so it
// cannot be walked to enumerate which customers use SSO.
app.use('/api/auth/sso/discover', rateLimit(60000, 10));
// 10/min was wrong for this one: org SSO is used by companies behind a SINGLE corporate egress IP,
// and this is their only entry point, so the 11th employee of the morning met a raw JSON 429 with no
// login page. It is a redirect, not a credential check.
app.use('/api/auth/sso/start', rateLimit(60000, 120));
// The OIDC endpoints had no limit at all, which left the callback's parsing as a free amplifier.
app.use('/api/auth/oidc', rateLimit(60000, 120));
// Self-service password reset. The request endpoint is the spray surface (it sends mail to
// an address the caller supplies), so it gets the tighter cap; the redeem endpoint is a
// 32-byte-token guess, capped mostly to keep the bcrypt work bounded.
// QA pass 3 (journey-f1): who invited you to what, for the invite link's sign-in page.
app.use('/api/auth/invite-preview', rateLimit(60000, 20));
app.use('/api/auth/forgot-password', rateLimit(60000, 5));
app.use('/api/auth/reset-password', rateLimit(60000, 10));
app.use('/api/auth/sso/app-exchange', rateLimit(60000, 20)); // 3.0: the Manager app's sign-in hand-off
// Self-service account deletion (DELETE /api/auth/me): it checks a password and a TOTP code, so it
// is capped like the other re-authentication endpoints. Method-gated, because GET /api/auth/me is
// what every dashboard page load asks for and must never share this bucket.
const deleteAccountLimit = rateLimit(60000, 5);
app.use('/api/auth/me', (req, res, next) => (req.method === 'DELETE' ? deleteAccountLimit(req, res, next) : next()));
// Admin password-reset endpoint: even if an admin's session is compromised,
// cap the blast radius to 20 resets/min/IP. Express matches the longest
// path prefix first, so this fires before /api/auth catches the request.
app.use('/api/auth/users', rateLimit(60000, 20));
/*
 * Unsubscribe. Mounted at the ROOT, not under /api, because the URL goes in an email: people read it,
 * forward it and occasionally retype it, and `/unsubscribe` is legible where `/api/unsubscribe/v1` is
 * not. It needs no auth by design — the HMAC in the link is the authorisation — and it never acts on
 * GET, so a mail scanner prefetching the link cannot unsubscribe anyone. See routes/unsubscribe.js.
 *
 * Rate-limited even though the token is unguessable: it is an unauthenticated POST that writes, and a
 * limit costs nothing on a path a human hits once.
 */
// ⚠️ urlencoded, not json: both callers post a FORM body. The page's own button is a plain <form>,
// and an RFC 8058 one-click client posts `List-Unsubscribe=One-Click` urlencoded. That parser is not
// global (see /api/hardware-submissions above for the same reason), so without it req.body is
// undefined here and the token silently never arrives. Small limit — the body is two short fields.
/*
 * Tracked QR links (lib/qr-links.js): the public redirect a phone opens after scanning. No auth by
 * design. Rate-limited per IP like the other public endpoints; the scan itself stores no IP.
 */
app.get('/q/:code', rateLimit(60000, 120), require('./routes/qr-links').redirect);
/*
 * 3.0 content requests (lib/content-requests.js, docs/content-requests.md): the public request page
 * /r/<code> (and its status page /r/status#<token>) and the API behind it. No account by design; the
 * code in the URL is the form's secret. The page is static (the code is read client-side), so the
 * limit here only bounds page loads; every API action has its own, tighter per-IP limit inside
 * routes/request-public.js, and this outer cap is sized for a chunked video upload (1 MiB a request).
 */
app.get(['/r/status', '/r/:code'], rateLimit(60000, 60), (req, res) => {
  res.set('Referrer-Policy', 'no-referrer');   // the code must not leak to a logo's host
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(config.frontendDir, 'request.html'));
});
app.use('/api/public/requests', rateLimit(60000, 1500), require('./routes/request-public'));
/*
 * 3.0 "Your data, provably" (routes/trust.js, docs/trust.md). The public data handling page and its
 * JSON answer 404 until a platform admin switches the page on. The export download is public because
 * a browser download cannot send an Authorization header: its short-lived key is the credential, and
 * the person who asked must still have the access they asked with.
 */
{
  const trustRoutes = require('./routes/trust');
  app.get('/api/public/trust', rateLimit(60000, 60), trustRoutes.publicJson);
  app.get('/trust', rateLimit(60000, 60), trustRoutes.publicPage((req, res) => {
    res.set('X-Robots-Tag', 'noindex');
    res.sendFile(path.join(config.frontendDir, 'trust.html'));
  }));
  app.get('/api/public/trust-export/:id', rateLimit(60000, 20), trustRoutes.download);
  // 3.0 whole-server export (routes/org-import.js): the same rules, for a platform admin's bundle.
  app.get('/api/public/instance-export/:id', rateLimit(60000, 20), require('./routes/org-import').instanceDownload);
}
/*
 * View-only display access (lib/view-access.js, routes/view.js): /view/<token> and the network-only
 * /view/screen/<id>, plus the read-only payload they poll. GET only, no session, no device row. The
 * token is the credential, so each IP gets one bucket per route shape (lib/limit-paths.js), not one
 * per token. 4s polling is 15/min per open viewer; 240/min leaves room for a wall of them on one NAT.
 */
// The payload poll gets its own, larger bucket. All view payloads share ONE per-IP bucket (the
// token is folded out of the key), and a venue puts every visitor's phone behind one Wi-Fi NAT: at
// the old shared 240/min, ~16 audio-guide phones at a 4s poll exhausted it for the whole venue.
// 2400/min covers ~160 phones; the lite poll it serves is a token check plus a cached lookup.
// Stream outputs (routes/stream-out.js): the page this server's own renderer opens, and its feed.
app.use(require('./routes/stream-out').renderer({ sendPlayer }));
app.get('/api/view/:kind/:key/payload', rateLimit(60000, 2400));
app.get(['/view/:key', '/view/screen/:id', '/listen/:key', '/listen/screen/:id'], rateLimit(60000, 240));
app.get(['/view/:key', '/view/screen/:id', '/api/view/:kind/:key/payload', '/listen/:key', '/listen/screen/:id'], require('./routes/view')({ sendPlayer }));
// Canva OAuth callback (routes/canva.js): the browser returns from canva.com with no Authorization
// header, so it cannot sit behind the JWT-only /api/canva mount below. It trusts only the signed
// httpOnly transaction cookie set when the person pressed Connect.
app.get('/api/canva/callback', rateLimit(60000, 30), require('./routes/canva').callback);
// Inbound automation hooks (routes/hooks-in.js): the secret URL is the credential. Per-IP limit
// here; each hook also has its own (30 a minute) inside, so one busy sender cannot starve another.
app.use('/api/hooks/in', rateLimit(60000, 240), require('./routes/hooks-in'));

/*
 * Meeting-room display pages (lib/rooms/render.js) read their room's state and send book / end /
 * check-in here. No session by design: the page runs in a sandboxed frame. Reads are what the
 * widget's own render already shows; actions need the panel capability the server gave that screen
 * (routes/room-panel.js), and are limited per device inside. The per-IP limit here is generous on
 * purpose — every panel in a building polls from one NAT address.
 */
app.use('/api/room-panel', rateLimit(60000, 1200), require('./routes/room-panel'));
/*
 * "Now serving" queues (lib/queue/service.js, docs/now-serving-queue.md): the customer page a QR code
 * opens (/queue/<public token>), the staff page (/queue-staff, its key in the URL FRAGMENT so it never
 * reaches this server's logs) and the API both poll. No session by design. The pages are static and
 * run under the dashboard CSP; the per-IP limit on the API is generous because a venue's customers
 * share one Wi-Fi address, and the router adds tighter ones per action (20 new tickets a minute).
 */
{
  const queuePage = (file) => (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.sendFile(path.join(config.frontendDir, file));
  };
  /*
   * #1069: while ST_HIDE_QUEUE / ST_HIDE_CURBSIDE is set, these addresses are not routes at all: the
   * request falls through to whatever an unknown address gets, and the API below answers 404.
   */
  const unlessPageHidden = (key) => (req, res, next) => (config[key] ? next('route') : next());
  app.get('/queue/:token', unlessPageHidden('hideQueue'), rateLimit(60000, 240), queuePage('queue.html'));
  app.get(['/queue-staff', '/queue-staff/'], unlessPageHidden('hideQueue'), rateLimit(60000, 240), queuePage('queue-staff.html'));
  app.use('/api/public/queue', rateLimit(60000, 2400), require('./routes/queue-public'));
  /*
   * Curbside pickup (lib/curbside/service.js, docs/curbside-pickup.md): the customer page a spot's QR
   * code opens (/curbside/<public token>?spot=<label>), the staff page (/curbside-staff, its key in
   * the URL FRAGMENT) and the API both poll. Same shape and limits as the queue pages above; the
   * router adds tighter ones per action (20 check-ins a minute per address).
   */
  app.get('/curbside/:token', unlessPageHidden('hideCurbside'), rateLimit(60000, 240), queuePage('curbside.html'));
  app.get(['/curbside-staff', '/curbside-staff/'], unlessPageHidden('hideCurbside'), rateLimit(60000, 240), queuePage('curbside-staff.html'));
  app.use('/api/public/curbside', rateLimit(60000, 2400), require('./routes/curbside-public'));
}
/*
 * 3.0 site cache: the door a site's cache BOX uses (manifest, bytes, status) — routes/site-cache-node.js.
 * Its own token, no session, so it is outside the router loops. 1200/min per IP: a box pre-warming a
 * new playlist asks for one blob after another, and a whole site sits behind one NAT address.
 */
app.use('/api/site-cache/node', rateLimit(60000, 1200), require('./routes/site-cache-node'));

/*
 * 3.0: screen share, the meeting-room side (routes/screen-share-guest.js). No session by design —
 * the code the screen shows is the credential — so it is limited hard per address: 10 tries a
 * minute is plenty for a person mistyping, and nothing like enough to guess a 40-bit code that
 * changes every ten minutes. The page itself is /share (below, with the dashboard pages).
 */
app.use('/api/share', rateLimit(60000, 10), require('./routes/screen-share-guest'));

app.use('/unsubscribe',
  rateLimit(60000, 20),
  express.urlencoded({ extended: false, limit: '4kb' }),
  require('./routes/unsubscribe'));

/*
 * Model Context Protocol. Mounted at the root because the URL is pasted into an AI client's config by
 * a human, and https://host/mcp is what every one of them expects.
 *
 * ⚠️ NOT in config/api-surface.js, deliberately: it is not another API router. It authenticates
 * nothing itself and reaches the database only to read a token's scope so it can decide which tools
 * to LIST. Every tool call goes back through this server's own public API over loopback with the
 * caller's token, so the real gate stays exactly where it already is.
 *
 * Rate-limited per IP: a model in a loop is the normal failure mode here, not an attacker.
 */
const mcpRoute = require('./routes/mcp');
app.use('/mcp', rateLimit(60000, 120, mcpRoute.rateLimited), mcpRoute);

// The browser check of a signer (off without one): signs nothing itself, see routes/browser-check.js. Its own limit: the dashboard asks after every save.
app.use('/api/auth/browser-check/confirm', rateLimit(60000, 20));
app.use('/api/auth/browser-check', rateLimit(60000, 240), express.json({ limit: '1200kb' }), require('./routes/browser-check'));
app.use('/api/auth', require('./routes/auth'));
/*
 * One read-only overview of every organization, workspace and screen the caller can reach
 * (routes/org-overview.js). Mounted on its own path, ahead of the routers below, so it has its own
 * limiter and its requests are not counted against the SSO and ownership budgets.
 */
app.use('/api/organizations/overview', rateLimit(60000, 120), require('./routes/org-overview'));
// Per-organization SSO configuration. Mounted under /api/organizations so the org id is the
// route's own subject, which is what the org_owner/org_admin check keys on.
/*
 * Rate-limited because these routes do outbound work on caller-supplied input: OIDC discovery on a
 * customer-chosen issuer, and a live DNS lookup per domain verification. Everything under
 * /api/auth/* already had a limit; this router was mounted without one.
 */
app.use('/api/organizations', rateLimit(60000, 60), require('./routes/org-sso'));
// 3.0: Settings > User provisioning (SCIM). Same mount, same org-admin gate, same limiter (above).
app.use('/api/organizations', require('./routes/org-scim'));
// Handing an organization to another person in it (routes/org-ownership.js).
app.use('/api/organizations', rateLimit(60000, 30), require('./routes/org-ownership'));
// #965: an organization admin changing the address of an account the organization owns.
app.use('/api/organizations', rateLimit(60000, 30), require('./routes/org-member-email'));
/*
 * 3.0: SCIM 2.0 provisioning for an organization's identity provider (docs/scim.md). Bearer-token
 * only, no cookies, so there is no CSRF surface. The per-IP limit here is a coarse ceiling: Okta and
 * Entra call from shared egress addresses on behalf of many customers, so the real budget is per
 * ORGANIZATION, inside the router (SCIM_RATE_LIMIT, default 600/min), with failed tokens counted
 * per IP there too.
 */
app.use('/scim/v2', rateLimit(60000, 3000), require('./routes/scim'));
/*
 * Rate limit pairing (PAIR_PER_MINUTE requests per minute per client network, or per API token).
 * QA pass 6: it was 5, and an installer pairing a classroom's screens in a row met it at the 7th
 * every time. The brute-force guard is the failed-code lockout (lib/pair-lockout.js: 5 unknown codes
 * lock the network and the account out for 15 minutes), so this limit only bounds the request rate.
 */
const PAIR_PER_MINUTE = 20;
// #88: bind this to the whole /api/provision surface, not just /pair - the bare
// POST /api/provision (routes/provisioning.js) is a second pairing endpoint that
// was unthrottled, letting an authed user brute-force pairing codes. /api/provision
// matches both /api/provision and /api/provision/pair.
app.use('/api/provision', provisionLimiter());
/*
 * #1194 zero-touch enrollment: a player exchanges an enrollment key for a new screen's credentials
 * (routes/enroll.js). Unauthenticated, so it is limited per client NETWORK here (IPv6 folded to its
 * /64, like pairing). Generous because a site switching on a rack of screens at once shares one NAT
 * address, and every player backs off on 429; routes/enroll.js adds a per-key limit and a pause for
 * a network that keeps presenting wrong keys.
 */
{
  const { netKey: enrollNetKey } = require('./lib/pair-lockout');
  app.use('/api/enroll', rateLimit(60000, 60, null, (req) => enrollNetKey(getClientIp(req)) || 'net:unknown'), require('./routes/enroll'));
}
/*
 * #827: an API token may pair a screen (POST /api/provision/pair only; the bare POST /api/provision
 * router stays JWT-only). A token request skips the PER-IP budget, which an installer pairing a
 * batch from one site network or NAT address would share with everyone else there, and gets the same
 * per-minute budget PER TOKEN instead, counted after the token authenticates (pairTokenLimit, on the route). Requests that
 * only carry a token-shaped header still meet a per-IP ceiling, so the token lookup is never unbounded.
 * Failed codes from a token lock out its OWNER, not the token: minting more tokens buys no more guesses.
 */
// A token-bearing POST /api/provision/pair. Matched relative to the /api/provision mount, the way
// Express routes it (case-insensitive, trailing slash ignored), so no spelling slips past either side.
function isTokenPairRequest(req) {
  const auth = req.headers.authorization || '';
  return req.method === 'POST' && auth.startsWith('Bearer st_')
    && (req.path || '').toLowerCase().replace(/\/+$/, '') === '/pair';
}
function pairLimitRefusal(req, res, retryAfter) {
  /*
   * QA verify6-2: a failed-guess lockout armed for the same caller outlasts this minute, so the wait
   * promised is the longer of the two (lib/pair-lockout.js). The per-minute limiter runs before
   * authentication, so a session is judged on its client network here and on its account as well
   * once the lockout check in the route runs; a token request (pairTokenLimit) on its owner.
   */
  const lock = require('./lib/pair-lockout');
  const keys = req.viaToken && req.user ? lock.keysFor({ userId: req.user.id })
    : lock.keysFor({ userId: req.user && req.user.id, ip: getClientIp(req) });
  retryAfter = Math.max(retryAfter, lock.lockedForSec(keys));
  res.set('Retry-After', String(retryAfter));
  return res.status(429).json({
    error: `Too many pairing attempts. Wait ${retryAfter} seconds, then try again.`,
    code: 'PAIR_RATE_LIMITED', retry_after: retryAfter,
  });
}
function provisionLimiter() {
  // Per client NETWORK, not per exact address: IPv6 folded to its /64, or one host rotating through
  // its own prefix gets its own budget per address. Only dashboard users call /api/provision (players never
  // do), so a site's screens sharing a /64 cannot be squeezed by this.
  const { netKey } = require('./lib/pair-lockout'); // ⚠️ required here: the module-level const sits further down (TDZ)
  // QA pass 5: an installer pairing a batch hit the limit with no hint of how long to wait. The
  // answer carries Retry-After (set by rateLimit) and says the wait in words, with a code the
  // dashboard shows in the viewer's language.
  const perIp = rateLimit(60000, PAIR_PER_MINUTE, pairLimitRefusal, (req) => netKey(getClientIp(req)) || 'net:unknown');
  const tokenFront = rateLimit(60000, 120, null, (req) => 'st-front:' + getClientIp(req));
  return (req, res, next) => (isTokenPairRequest(req) ? tokenFront(req, res, next) : perIp(req, res, next));
}
// Rate limit expensive operations
app.use('/api/status/export', rateLimit(60000, 5)); // 5 exports per minute
app.use('/api/status/import', rateLimit(60000, 3)); // 3 imports per minute
// 3.0 complete exports and "delete everything" (routes/trust.js). The daily export cap lives in the
// database (lib/trust/export.js); these only stop a client hammering the endpoints.
app.use('/api/trust/exports', rateLimit(60000, 20));
app.use('/api/trust/org-deletion', rateLimit(60000, 10));
/*
 * 3.0 organization import (routes/org-import.js). An uploaded archive arrives as many chunk PATCHes
 * (8 MB each), so those get the upload-session budget; everything else — starting jobs, restoring,
 * the screen handover, pairing into an imported screen — stays tight. The per-day cap per
 * organization lives in the database (lib/trust/import.js).
 */
{
  const importChunks = rateLimit(60000, 600);
  const importOps = rateLimit(60000, 30);
  app.use('/api/org-import', (req, res, next) => {
    const p = (req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '');
    if (req.method === 'PATCH' && /^\/api\/org-import\/jobs\/[^/]+\/upload$/.test(p)) return importChunks(req, res, next);
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    return importOps(req, res, next);
  });
}
/*
 * ⚠️ A CHUNKED UPLOAD IS MANY REQUESTS BY CONSTRUCTION, so it cannot share the general content
 * budget. At the 1 MiB chunk size (lib/upload-session) a 500 MB file is ~500 PATCHes, and on a
 * fast uplink those arrive well inside a minute — 30/min would refuse the upload partway through
 * and the operator would see a transfer die for no visible reason.
 *
 * Raising it is not a hole: the bytes an IP can push are bounded by the session's declared size
 * (the server refuses anything past it) and by express.raw's per-request cap, not by how many
 * requests it takes to get there. What must stay tight is SESSION CREATION, which is the thing
 * that actually allocates disk, and that keeps the 30/min budget below.
 */
// RATE_LIMIT_CONTENT (default 30) content operations per minute; 0 = this limiter off.
const contentLimiter = config.rateLimitContent > 0
  ? rateLimit(60000, config.rateLimitContent)
  : (req, res, next) => next();
// RATE_LIMIT_UPLOAD_CHUNKS (default 4800) chunk requests per minute for an already-open session; 0 = off.
const uploadSessionLimiter = config.rateLimitUploadChunks > 0
  ? rateLimit(60000, config.rateLimitUploadChunks)
  : (req, res, next) => next();
app.use('/api/content', (req, res, next) => {
  // Operations on an OPEN session (chunk PATCH, offset GET, DELETE, finalize) — never creation,
  // which has no id segment and stays on the general budget.
  const p = (req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '');
  if (/^\/api\/content\/uploads\/[^/]+(\/finalize)?$/.test(p)) return uploadSessionLimiter(req, res, next);
  /*
   * 3.0: READS are not "content operations". Listing the library counted against the same 30/min
   * per-IP budget as uploads, so an office behind one NAT — or one person flicking between
   * Content, a playlist's picker and Schedule — was refused a list and saw an empty page. Reads
   * stay bounded by the global backstop (lib/backstop-limiter.js); writes and session creation keep
   * the tight budget above, which is what it was for.
   */
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  return contentLimiter(req, res, next);
});

// Subscription routes (mixed auth)
app.use('/api/subscription', require('./routes/subscription'));

// The feedback loop (routes/feedback.js, lib/feedback.js). /respond is the PUBLIC page a follow-up
// email's links open (signed token, plain <form>, so urlencoded) and is rate limited per IP.
app.use('/api/feedback/respond', rateLimit(60000, 20), express.urlencoded({ extended: false, limit: '16kb' }));
app.use('/api/feedback', rateLimit(60000, 60));
app.use('/api/feedback', require('./routes/feedback'));

// Public contact form (enterprise inquiries from landing page). Rate limited
// to 5 submissions per minute per IP; honeypot enforced inside the route.
app.use('/api/contact', rateLimit(60000, 5));
app.use('/api/contact', require('./routes/contact'));

// Public player debug-log sink. Smart TVs and other embedded browsers
// without devtools POST captured errors here. Rate limited to 10 req/min
// per IP+path. Body is JSON (express.json() is global at line 140).
app.use('/api/player-debug', rateLimit(60000, 10));
app.use('/api/player-debug', require('./routes/player-debug'));

// Public branding resolver (#15). Pre-login / pre-workspace contexts (the login
// page especially) need branding without a token. Resolves custom-domain match
// -> platform default -> hardcoded ScreenTinker. Domain comes from ?domain= or
// the request hostname (trust-proxy resolves the forwarded Host behind CF/Nginx).
app.get('/api/branding', (req, res) => {
  const { db } = require('./db/database');
  const { resolveBranding, publicBranding } = require('./lib/branding');
  const domain = (req.query.domain || req.hostname || '').toString();
  // publicBranding strips internal columns (id/user_id/workspace_id/custom_domain
  // /timestamps) so this unauthenticated endpoint only exposes presentational fields.
  res.json(publicBranding(resolveBranding(db, { domain })));
});

// Stripe billing routes (checkout, portal)
app.use('/api/stripe', stripeRouter);


// Screenshot route (before protected routes). Uses the shared token/JWT front door
// (bearerAuth, resolveTenancy, tokenScopeGate), the same one the public /api/devices router gets.
//
// ⚠️ GHSA-rvxj (D): AUTHORIZATION HEADER ONLY. It used to accept `?token=<session JWT>` so a plain
// <img src> could load it, which wrote a 7-day full session into reverse-proxy access logs, browser
// history and every copied image link. The dashboard now loads it with a Bearer fetch into a blob
// URL (frontend/js/utils.js hydrateAuthImages), and nothing else ever used the query form — players,
// mesh children and native apps don't call this route. Do not bring the query parameter back.
const { resolveSessionUser } = require('./middleware/auth');
app.get('/api/devices/:id/screenshot', bearerAuth, resolveTenancy, require('./lib/resource-scope').scopeGate('/api/devices'), tokenScopeGate, (req, res) => {
  if (req.sessionKind === 'recovery') return res.status(401).json({ error: 'User not found' });

  const { db: sdb } = require('./db/database');
  const device = sdb.prepare('SELECT user_id, workspace_id FROM devices WHERE id = ?').get(req.params.id);
  if (!device) return res.status(404).json({ error: 'Device not found' });
  // A device in no workspace, or in one the caller cannot reach, answers like an unknown id (404).
  if (!device.workspace_id) return res.status(404).json({ error: 'Device not found' });

  const ws = sdb.prepare('SELECT * FROM workspaces WHERE id = ?').get(device.workspace_id);
  // resourceAccess(req, ws) replaces the old user_id/role test: access is by the device's workspace,
  // so a screen in another workspace answers 404 exactly like an unknown id (#1034, #1040).
  if (!ws || !resourceAccess(req, ws)) {
    return res.status(404).json({ error: 'Device not found' });
  }
  // A display whose preview is 'off' (lib/device-preview.js) has no picture to give, even one left
  // over from before the switch: the same answer as a display that never sent one.
  if (require('./lib/device-preview').modeForId(sdb, req.params.id) === 'off') return res.status(404).json({ error: 'No screenshot available' });
  // Serve from memory if available (device online), otherwise from disk (offline snapshot)
  const deviceSocket = require('./ws/deviceSocket');
  const memScreenshot = deviceSocket.lastScreenshots?.[req.params.id];
  if (memScreenshot) {
    const buffer = Buffer.from(memScreenshot, 'base64');
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'no-cache');
    return res.send(buffer);
  }
  const screenshot = sdb.prepare('SELECT * FROM screenshots WHERE device_id = ? ORDER BY captured_at DESC LIMIT 1').get(req.params.id);
  if (!screenshot) return res.status(404).json({ error: 'No screenshot available' });
  const safePath = path.resolve(config.screenshotsDir, path.basename(screenshot.filepath));
  if (!safePath.startsWith(path.resolve(config.screenshotsDir))) return res.status(403).json({ error: 'Invalid path' });
  res.sendFile(safePath);
});

// A logged-in user who can access the content's workspace may view its file /
// thumbnail even when it isn't referenced by a playlist/widget yet (e.g. the
// content library showing a just-uploaded, not-yet-assigned item). <img> can't
// send an Authorization header, so the dashboard fetches these with the Bearer
// token; this verifies it and checks workspace membership. Anonymous players
// (no token) still fall back to the playlist/widget reference gate. (#39)
const { isReferencedForPlayers } = require('./lib/content-reference');
function requesterCanAccessContent(req, content) {
  try {
    const m = (req.headers.authorization || '').match(/^Bearer (.+)$/);
    if (!m) return false;
    // An API token bound to this content's workspace (documented for scope `read`). It was
    // handed to the session resolver below, which refused it, so an integration could not read
    // back a file it had just uploaded until the item was put in a playlist.
    // #1192: and, for a person limited to some folders (lib/resource-scope.js), only content in them;
    // a token answers for the person who minted it.
    if (m[1].startsWith('st_')) {
      const holder = require('./middleware/apiToken').tokenReadsWorkspace(m[1].trim(), content.workspace_id);
      return !!holder && require('./lib/resource-scope').contentInScope(
        require('./lib/resource-scope').scopeForUser(require('./db/database').db, holder.user_id, 'user', content.workspace_id), content);
    }
    // Same resolver as requireAuth: a pre-TOTP token, a deleted user or an outstanding
    // forced password change all throw here and fall through to false.
    const session = resolveSessionUser(m[1]);
    if (session.viaRecovery) return false; // no workspace membership; unchanged behaviour
    const user = session.user;
    if (!user || !user.id) return false;
    // Role from the LIVE users row, not the token claim, so a demotion takes effect at once.
    if (user.role === 'platform_admin') return true;
    const { db } = require('./db/database');
    if (!db.prepare('SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(content.workspace_id, user.id)) return false;
    const rscope = require('./lib/resource-scope');
    return rscope.contentInScope(rscope.scopeForUser(db, user.id, user.role, content.workspace_id), content);
  } catch { return false; }
}

/*
 * ⚠️ THE PUBLIC CONTENT ROUTES ANSWER A ROW THEY WILL NOT SERVE EXACTLY LIKE AN UNKNOWN ID. They used
 * to say 403 "Content not assigned to any playlist or widget" for an existing row and 404 for an
 * unknown one, so anyone, without logging in, could tell which content ids exist in any tenant
 * (#1034, #1040). Who may fetch is unchanged (isReferencedForPlayers, requesterCanAccessContent);
 * only the refusal changed, and every answer that describes the row (no file, not a bundle) comes
 * after the gate.
 */
function contentServable(db, content, req) {
  return !!content && (isReferencedForPlayers(db, content) || requesterCanAccessContent(req, content));
}
function contentNotFound(res) {
  return res.status(404).json({ error: 'Content not found' });
}

// Public content file serving (must be BEFORE protected routes)
app.get('/api/content/:id/file', (req, res) => {
  const { db } = require('./db/database');
  const content = db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id);
  // In a playlist, a widget in the content's workspace, or a device's standby image — see
  // lib/content-reference.js for why each, and for the workspace scoping. Anything else is "not
  // found", exactly like an unknown id (contentServable), and that is decided before any answer
  // that describes the row.
  if (!contentServable(db, content, req)) return contentNotFound(res);
  if (!content.filepath) return res.status(404).json({ error: 'No file (remote URL content)' });
  const safePath = path.resolve(config.contentDir, path.basename(content.filepath));
  if (!safePath.startsWith(path.resolve(config.contentDir))) return res.status(403).json({ error: 'Invalid path' });
  /*
   * #1174 (lib/video-variants.js stampH264): a screen that cannot decode this video's codec was sent
   * its H.264 copy's revision as content_rev, and a player that fetches by id asks for exactly that.
   * Same gate as the original (contentServable above): the copy is the original's pixels. Any other
   * rev, or none, gets the original exactly as before.
   */
  if (req.query.rev !== undefined) {
    const copy = require('./lib/video-variants').h264FileForRev(content, req.query.rev);
    const copyPath = copy && path.resolve(config.contentDir, path.basename(copy));
    if (copyPath && copyPath.startsWith(path.resolve(config.contentDir)) && fs.existsSync(copyPath)) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      hardenUploadResponse(res, copy);
      return res.sendFile(copyPath);
    }
  }
  // Storage backends (lib/storage): no local file, but stored copies — stream from whichever answers.
  if (!fs.existsSync(safePath) && require('./lib/storage/serve').storedElsewhere(content)) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return require('./lib/storage/serve').serveFromStorage(req, res, content, 'asset', { harden: hardenUploadResponse });
  }
  // Scale-out (docs/scale-out.md): the row was copied, the bytes were not — fetch through, or (C3,
  // under a caches-content edge) store them here first and then serve the local file.
  if (config.primaryUrl && content.workspace_id && !fs.existsSync(safePath) &&
      replicaProxy.isCopiedWorkspace(db.prepare('SELECT origin_node_id FROM workspaces WHERE id = ?').get(content.workspace_id))) {
    const contentCache = require('./lib/mesh/content-cache');
    if (!contentCache.edgeForContent(db, content)) return replicaProxy.proxyToPrimary(req, res, config);
    return contentCache.ensure(db, config, content).then((r) => {
      if (!(r.ok && fs.existsSync(safePath))) return replicaProxy.proxyToPrimary(req, res, config);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      hardenUploadResponse(res, content.filepath);
      res.setHeader('x-st-replica-cache', 'stored');
      res.sendFile(safePath);
    });
  }
  // Widget boards (logo / background images) render inside the player's sandboxed
  // (opaque-origin) widget iframe, so these image loads are cross-origin. The helmet
  // default CORP: same-origin blocks them (NS_ERROR_DOM_CORP_FAILED, 0 bytes). Allow
  // cross-origin — matches the /uploads/content static route; this content is already
  // served here without auth (playlist/widget-gated above).
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  hardenUploadResponse(res, content.filepath);
  res.sendFile(safePath);
});

/*
 * A completed, server-approved intrinsic-size copy for legacy SSSP3 panels.
 * This endpoint is deliberately read-only: payload construction is the only
 * path that may approve/queue a rendition, so arbitrary public requests never
 * spend CPU or allocate persistent files.
 */
app.get('/api/content/:id/sssp3-fit/:renditionId', (req, res) => {
  const { db } = require('./db/database');
  const content = db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id);
  if (!contentServable(db, content, req)) return contentNotFound(res);
  const file = require('./lib/sssp3-fit-rendition').resolveReady(content.id, req.params.renditionId);
  if (!file) return res.status(404).json({ error: 'Rendition not ready' });
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  // This is a player-gated derivative. Do not let a shared cache continue
  // serving it after assignment or authorization has changed.
  res.setHeader('Cache-Control', 'private, no-store');
  hardenUploadResponse(res, file);
  return res.sendFile(file);
});

/*
 * Previewing a bundle from the dashboard, before it is assigned to anything.
 *
 * ⚠️ THIS EXISTS BECAUSE THE PUBLIC ROUTE CANNOT ANSWER IT. /bundle is gated on the content being
 * referenced by a playlist or a widget, because a player's frame carries no credentials — so a
 * freshly uploaded bundle, which is exactly the one an operator wants to look at, is refused there.
 * Relaxing that gate to allow previewing would make every uploaded archive world-readable by uuid.
 *
 * Same shape as the widget preview session (routes/widgets.js): an authenticated POST mints an
 * ephemeral id, and that id — not a token, not a session — is what the iframe loads. The mint lives
 * in routes/content.js behind auth; only the read is here, with the other public content routes.
 */
/*
 * ⚠️ THE ONE HEADER THAT CONTAINS A BUNDLE, on both routes that serve one. `sandbox allow-scripts`
 * with NO allow-same-origin puts the document in an OPAQUE ORIGIN wherever it is loaded — framed by
 * a player, or opened top-level in a tab. The second case is the one that matters: the bundle is
 * a stranger's HTML served from the dashboard's own origin, and the dashboard's session JWT sits
 * in localStorage there (frontend/js/api.js). A frame's sandbox attribute only applies when there
 * IS a frame, so a bundle URL sent to an admin and opened in a tab used to run with that admin's
 * token in reach. Same reasoning and same header as template renders (lib/templates/render.js).
 * Scripts still run, so the bundle still works; it just cannot touch this origin. Nothing else
 * goes in this policy: a bundle may fetch the feeds it was written for, from wherever.
 */
const BUNDLE_SANDBOX_CSP = 'sandbox allow-scripts';

app.get('/api/content/:id/bundle-preview/:token', (req, res) => {
  const html = require('./lib/bundle-preview-store').get(req.params.token, req.params.id);
  if (html == null) return res.status(410).send('Preview expired');
  res.setHeader('Content-Security-Policy', BUNDLE_SANDBOX_CSP);
  res.removeHeader('X-Frame-Options');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

/*
 * An HTML bundle, flattened into one self-contained document.
 *
 * ⚠️ GATED EXACTLY LIKE /file AND /thumbnail, and for the same unavoidable reason: the frame that
 * loads this is a player's sandboxed iframe, which carries no credentials and cannot be made to.
 * So the rule is the same one those two use — the content must be referenced by a playlist, or by a
 * widget in its own workspace, or the caller must hold a session for that workspace.
 *
 * ⚠️ AND IT MUST NOT GET hardenUploadResponse's script-blocking `sandbox`. Every other response
 * from the upload paths does, because uploaded bytes must never execute. A bundle is the one
 * exception in the product: it is HTML whose whole purpose is to run its own scripts. So it gets
 * BUNDLE_SANDBOX_CSP instead — `sandbox allow-scripts`, NO allow-same-origin — set HERE by us,
 * not left to the player's frame attribute, because a link opened in a tab has no frame.
 *
 * The bytes are never extracted to disk; lib/bundle-inline.js reads entries out of the stored
 * archive in memory. ⚠️ NOT rate limited: contentLimiter skips GETs and the backstop exempts this
 * path (players fetch it at fleet scale). What bounds it instead is the inliner itself: a capped,
 * charged entry page, linear scanners, and a result cache so a poll does not re-inline.
 */
app.get('/api/content/:id/bundle', async (req, res) => {
  const { db } = require('./db/database');
  const content = db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id);
  // The browser check looks at a bundle before it is in any playlist: asked by this process itself, which alone knows the word.
  const looking = !!process.env.SIGNER_SOCKET && req.get('x-st-look') === require('./lib/content-signing').LOOK;
  if (!content || (!looking && !contentServable(db, content, req))) return contentNotFound(res);
  const htmlBundle = require('./lib/html-bundle');
  if (content.mime_type !== htmlBundle.BUNDLE_MIME || !content.filepath) {
    return res.status(404).json({ error: 'Not an HTML bundle' });
  }

  let safePath = path.resolve(config.contentDir, path.basename(content.filepath));
  if (!safePath.startsWith(path.resolve(config.contentDir))) return res.status(403).json({ error: 'Invalid path' });

  try {
    // The inliner reads the archive's central directory from a FILE; a bundle held only in a
    // storage backend is fetched once into the storage cache (never into contentDir) first.
    if (!fs.existsSync(safePath) && require('./lib/storage/serve').storedElsewhere(content)) {
      safePath = await require('./lib/storage/locations').ensureLocalFile(content, 'asset');
      if (!safePath) return res.status(404).json({ error: 'Bundle not found' });
    }
    // Cached per archive file + mtime + size (lib/bundle-inline.js RESULT CACHE): player polls hit this
    // route constantly, and it is public and not rate limited.
    const { inlineBundleCached } = require('./lib/bundle-inline');
    const entry = content.bundle_entry || 'index.html';
    const out = await inlineBundleCached(safePath, entry);
    res.setHeader('Content-Security-Policy', BUNDLE_SANDBOX_CSP);
    // Framed by a player at a null origin, so SAMEORIGIN would refuse it — the same reason the
    // widget render route drops this header.
    res.removeHeader('X-Frame-Options');
    // A rev-pinned URL is content-addressed and may be cached hard; an unpinned one may not.
    // Identical rule to routes/widgets.js, and the players' offline story depends on it.
    if (req.query.rev) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (out.skipped.length) res.setHeader('X-Bundle-Skipped', String(out.skipped.length));
    // #660: a playlist item marked "Transparent background" asks for the see-through page.
    const bg = require('./lib/backgrounds'), page = bg.wantsTransparent(req.query) ? bg.forceTransparent(out.html) : out.html;
    // Signing (lib/content-signing.js): what a bundle shows is code, like a widget's page, so a screen that checks asks for its proof
    // and the browser check looks at it. Everybody else is answered as always.
    const signed = looking ? { html: page, self: String(req.get('x-st-look-host') || req.get('host') || '').toLowerCase() }
      : req.query.proof === '1' && process.env.SIGNER_SOCKET ? await require('./lib/content-signing').signPage({ id: content.id, workspace_id: content.workspace_id }, req.query, page, BUNDLE_SANDBOX_CSP) : null;
    // security-ok(security-header-off): JSON, not a page; the player shows the text inside in a closed frame
    if (signed) { res.removeHeader('Content-Security-Policy'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'application/json; charset=utf-8'); return res.send(JSON.stringify(signed)); }
    return res.send(page);
  } catch (err) {
    if (err && err.status === 413) return res.status(413).json({ error: err.message });
    console.error('[bundle] inline failed for', req.params.id, err && err.message);
    return res.status(500).json({ error: 'Bundle could not be rendered' });
  }
});

// Proxy a remote thumbnail (e.g. YouTube's img.youtube.com/.../hqdefault.jpg, which
// content.js stores as thumbnail_path) server-side, SAME-ORIGIN, so the dashboard CSP
// img-src is unaffected. Never throws into the process: any upstream/network failure
// becomes a clean 404/502. Restricted to image/* responses (modest SSRF hardening; the
// URL is server-set at ingest, not caller-supplied). Thumbnails are small, so buffering
// is fine and avoids partial-stream error handling.
// ⚠️ Through lib/ssrf-guard guardedRequest, not fetch(): a bare fetch with redirect:'follow' would
// chase a public thumbnail URL's 302 to a LAN / metadata address and serve the answer, publicly.
// guardedRequest vets and pins every hop and caps the body (thumbnails are small).
async function proxyRemoteThumbnail(url, res) {
  try {
    let upstream;
    try {
      upstream = await require('./lib/ssrf-guard').guardedRequest(url, { timeoutMs: 8000, maxBytes: 5 * 1024 * 1024, responseType: 'buffer' });
    } catch (e) {
      if (e && e.statusCode === 404) return res.status(404).json({ error: 'Thumbnail not found' });
      if (e && e.code === 'upstream-status') return res.status(502).json({ error: 'Thumbnail upstream error' });
      throw e;
    }
    const ct = String(upstream.headers['content-type'] || 'image/jpeg');
    if (!/^image\//i.test(ct)) return res.status(502).json({ error: 'Thumbnail upstream is not an image' });
    const buf = upstream.buffer;
    res.set('Content-Type', ct);
    res.set('Cache-Control', 'public, max-age=86400');
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin'); // load in sandboxed widget iframes
    return res.send(buf);
  } catch (e) {
    return res.status(502).json({ error: 'Thumbnail fetch failed' });
  }
}

// Public thumbnail serving (must be BEFORE protected routes)
app.get('/api/content/:id/thumbnail', (req, res) => {
  const { db } = require('./db/database');
  const content = db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id);
  // Security: gate the same way as /file - only serve when the content is
  // referenced by a playlist or by a widget IN THE CONTENT'S WORKSPACE. Without
  // this, any anonymous caller holding a content UUID could pull any tenant's
  // thumbnail (the /file route already had this check; the thumbnail route did not).
  // Refused, it is the same answer as an unknown id or a row without a thumbnail.
  if (!content || !content.thumbnail_path || !contentServable(db, content, req)) return res.status(404).json({ error: 'Thumbnail not found' });
  // YouTube (and any future remote-sourced) content stores thumbnail_path as a remote
  // http(s) URL, not a local file. Proxy it instead of resolving it to a local path that
  // doesn't exist (contentDir/hqdefault.jpg -> ENOENT spam). Local thumbnails are
  // unchanged. Access gating above already ran identically for both branches.
  if (/^https?:\/\//i.test(content.thumbnail_path)) return proxyRemoteThumbnail(content.thumbnail_path, res);
  const safePath = path.resolve(config.contentDir, path.basename(content.thumbnail_path));
  if (!safePath.startsWith(path.resolve(config.contentDir))) return res.status(403).json({ error: 'Invalid path' });
  // See /file — cross-origin so sandboxed widget iframes can load it.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (!fs.existsSync(safePath) && require('./lib/storage/serve').storedElsewhere(content)) {
    return require('./lib/storage/serve').serveFromStorage(req, res, content, 'thumb', { harden: hardenUploadResponse });
  }
  hardenUploadResponse(res, content.thumbnail_path);
  res.sendFile(safePath);
});

/*
 * 3.0 TV-safe video copies (lib/video-variants.js): a tall video re-encoded for a Tizen TV — turned
 * for a portrait-mounted screen (rot_cw / rot_ccw) or fitted inside 1920x1080 (fit), or a slide's
 * clip as WebM for a slide engine without H.264 (webm, the native Windows player), or an
 * AV1/VP9/HEVC video as H.264 for a screen without that decoder (h264, #1174). The SAME gate
 * as /file: a copy is the original's pixels, so it is readable exactly when the original is. Local
 * files only (a cache this server made); a missing copy is a 404 and the player falls back.
 */
app.get('/api/content/:id/variant/:kind', (req, res) => {
  const { db } = require('./db/database');
  const vv = require('./lib/video-variants');
  if (!vv.KINDS.includes(req.params.kind)) return res.status(404).json({ error: 'Not found' });
  const content = db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id);
  if (!content || !content.filepath || !contentServable(db, content, req)) return contentNotFound(res);
  const v = db.prepare("SELECT filepath FROM content_video_variants WHERE content_id = ? AND kind = ? AND status = 'ready' AND source_file = ?")
    .get(content.id, req.params.kind, path.basename(content.filepath));
  if (!v || !v.filepath || !vv.FILE_RE.test(v.filepath)) return res.status(404).json({ error: 'No TV copy yet' });
  const safePath = path.resolve(config.contentDir, path.basename(v.filepath));
  if (!safePath.startsWith(path.resolve(config.contentDir)) || !fs.existsSync(safePath)) return res.status(404).json({ error: 'No TV copy yet' });
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  hardenUploadResponse(res, v.filepath);
  res.sendFile(safePath);
});

/*
 * Image-as-video copies are revision-bound MP4 cache files for Android's native video plane. Use
 * the original content access gate and serve only the ready copy for the requested image revision;
 * a missing or stale copy is a 404 so the player keeps the still instead.
 */
app.get('/api/content/:id/image-as-video', (req, res) => {
  const { db } = require('./db/database');
  const content = db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id);
  if (!content || !content.filepath || !contentServable(db, content, req)) return contentNotFound(res);
  const revision = Number(req.query.rev);
  if (!Number.isSafeInteger(revision) || revision < 1) {
    return res.status(400).json({ error: 'A valid image-as-video variant revision is required' });
  }
  const file = require('./lib/image-as-video-variants').servePath(content, revision);
  if (!file) return res.status(404).json({ error: 'Image-as-video variant is not ready' });
  hardenUploadResponse(res, file);
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'private, no-store');
  res.sendFile(file);
});

/*
 * The first frame of a video as a still (lib/video-poster.js), for the players that cache a slide's
 * media: the same access gate as the video itself, and only the still of the video's current bytes.
 * `rev` (the poster's revision from widget_media) must match when given; a stale or missing still is
 * a 404, and the slide then simply has no poster, as before.
 */
app.get('/api/content/:id/poster', (req, res) => {
  const { db } = require('./db/database');
  const content = db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id);
  if (!content || !content.filepath || !contentServable(db, content, req)) return contentNotFound(res);
  let revision = null;
  if (req.query.rev !== undefined) {
    revision = Number(req.query.rev);
    if (!Number.isSafeInteger(revision) || revision < 1) return res.status(400).json({ error: 'A valid poster revision is required' });
  }
  const file = require('./lib/video-poster').servePath(content, revision);
  if (!file) return res.status(404).json({ error: 'No poster for this video' });
  hardenUploadResponse(res, file);
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'private, no-store');
  res.sendFile(file);
});

// Protected API Routes.
// Phase 2.1: resolveTenancy runs right after requireAuth on every resource
// route. It attaches req.workspaceId, req.workspaceRole, req.orgRole,
// req.isPlatformAdmin, req.actingAs. Route handlers in 2.1 don't read these
// yet (they still filter by user_id); 2.2 will migrate them one route at a time.
const { requireAuth } = require('./middleware/auth');

/*
 * ⚠️ THE HUB API EXISTS ONLY WHEN THIS NODE IS A HUB. Mounted behind MESH_ACCEPT_ENROLLMENT, so an
 * ordinary install has no /api/mesh routes at all — not routes that 404 on empty tables, but no
 * routes. Same reasoning as the /mesh socket namespace: "a user who never sets the flag cannot tell
 * the mesh exists" is only true if there is nothing to discover.
 *
 * ⚠️ It is no longer read-only. There IS a downward channel now, and I2 was amended openly from
 * "upward only" to "the child is the last word": this hub may ASK a child to change something, and
 * the child grants, enforces and revokes. The comment here used to say the absence of a write route
 * was the absence of a mechanism rather than restraint — true when written, and left uncorrected
 * for a commit longer than it should have been.
 */
/*
 * activityLogger wraps res.json on every SUBSEQUENT route to auto-log successful POST/PUT/DELETE
 * mutations. Auth / subscription / stripe stay opt-out — they are mounted above (login has its own
 * inline writers; payment webhooks do not belong in activity_log).
 *
 * ⚠️ MOVED ABOVE THE MESH ROUTERS, AND THAT IS THE WHOLE FIX. It already carried a note saying it
 * had once been mounted after the workspace routes and silently never fired — and then the mesh
 * routers were mounted above the corrected position and inherited exactly the same bug. Nothing
 * mesh-related was ever written to activity_log: not granting another server write access to your
 * screens, not revoking it, not minting a pairing code, not severing a link. The single most
 * consequential thing an operator can do on this page left no trace, on either side.
 *
 * "Mount it before the routes you want logged" is evidently a rule that does not survive somebody
 * adding a router later, so mesh-servers-view.test.js now asserts the ordering rather than trusting
 * this comment to be read.
 */
const { activityLogger } = require('./services/activity');
app.use(activityLogger);

/*
 * #329: whether either half of the mesh is mounted is decided HERE, once, at boot — so it is also
 * recorded here for /api/auth/me to hand to the dashboard. The client used to discover it by
 * probing (GET /mesh/capabilities, then /mesh/nodes, then /mesh/orgs on every /me refresh), which
 * on an install with no mesh — very nearly all of them — is a handful of 404s in the console every
 * time the sidebar renders. Asking the network a question the server already knows the answer to.
 *
 * ⚠️ These mirror the mount conditions immediately below and must move with them. They are the
 * BOOT decision, deliberately, not a live recompute: hasUpEdges() can become true after boot, but
 * the routes are not mounted retroactively, so a live answer would advertise routes that 404.
 */
const meshHubMounted = !!require('./config').meshAcceptEnrollment;
const meshEnrollMounted = (() => {
  const c = require('./config');
  return !!(c.meshAcceptEnrollment || c.meshAllowUplink || hasUpEdges());
})();
app.locals.mesh = { hub: meshHubMounted, enroll: meshEnrollMounted };

if (meshHubMounted) {
  try {
    app.use('/api/mesh',
      require('./routes/mesh')(require('./db/database').db, { requireAuth }));
    console.log('[mesh] hub API mounted at /api/mesh');
  } catch (e) {
    // Never a reason to fail a boot — the node's own job is unaffected by its observer role (I1).
    console.warn(`[mesh] hub API not mounted: ${e && e.message}`);
  }
}

/*
 * Enrollment. ⚠️ Mounted when EITHER flag is on, because the two halves live here: minting a code is
 * a hub action, enrolling upward is a child action, and a node may be one, the other, or both.
 *
 * ⚠️ The consent-from-below routes inside are deliberately reachable even when both flags are off,
 * so a node that already HAS a parent can always show its operator that it does and sever it. The
 * one configuration where an MSP link must not become invisible is the one where somebody turned
 * the flag off after making it.
 */
{
  const meshCfg = require('./config');
  if (meshEnrollMounted) {
    try {
      app.use('/api/mesh', require('./routes/mesh-enroll')(require('./db/database').db, {
        requireAuth,
        config: meshCfg,
        onUplinkChanged: () => { try { meshUplinks && meshUplinks.refresh(); } catch (e) { /* best effort */ } },
      }));
      console.log('[mesh] enrollment routes mounted');
    } catch (e) {
      console.warn(`[mesh] enrollment routes not mounted: ${e && e.message}`);
    }
  }
}

function hasUpEdges() {
  try {
    return !!require('./db/database').db
      .prepare("SELECT 1 FROM mesh_edges WHERE direction = 'up' LIMIT 1").get();
  } catch (e) {
    return false;
  }
}
let meshUplinks = null;
const { sixDigitCode } = require('./lib/numeric-code');
const { agencyGate } = require('./middleware/apiToken');


// #public-api Phase 1: the router partition is data-driven from config/api-surface.js
// so server.js and the partition firewall test (test/api.test.js) read the SAME list
// and cannot drift. PUBLIC routers get the token front door (bearerAuth + resolveTenancy
// + tokenScopeGate); JWT-ONLY routers keep requireAuth, so a Bearer st_... token fails
// their jwt.verify and is unreachable (secure by exclusion). Tokens act as a workspace
// member with platform powers stripped, so in-handler ELEVATED/PLATFORM checks (e.g.
// GET /api/devices/unassigned) still deny.
const { PUBLIC_ROUTERS, JWT_ONLY_ROUTERS, AGENCY_ROUTERS } = require('./config/api-surface');

// Public device-render endpoints + the memory-heavy preview limiter must be registered
// BEFORE their parent router mount so the _skipAuth bypass / the limiter fire first.
app.get('/api/widgets/:id/render', (req, res, next) => { req._skipAuth = true; next(); });
app.get('/api/widgets/:id/data.json', (req, res, next) => { req._skipAuth = true; next(); });
app.get('/api/widgets/:id/queue.json', (req, res, next) => { req._skipAuth = true; next(); }); // "Now serving" widget poll (lib/queue/widget.js)
// security-ok(auth-skip): the Curbside widget's poll is public like queue.json; it answers order numbers, spots and statuses only, found by widget id
app.get('/api/widgets/:id/curbside.json', (req, res, next) => { req._skipAuth = true; next(); }); // Curbside widget poll (lib/curbside/widget.js)
app.post('/api/widgets/:id/telemetry', (req, res, next) => { req._skipAuth = true; next(); }); // diag widget reports frame stats (null-origin iframe)
app.get('/api/widgets/:id/telemetry', (req, res, next) => { req._skipAuth = true; next(); });
app.get('/api/widgets/preview-session/:id', (req, res, next) => { req._skipAuth = true; next(); });
// bi-dashboard (lib/bi/widget.js): the Grafana image and the Power BI / Tableau embed token a
// screen's widget page fetches. Public like /render, and for the same reason (a null-origin frame).
app.get('/api/widgets/:id/bi-image.png', (req, res, next) => { req._skipAuth = true; next(); });
app.get('/api/widgets/:id/bi-token', (req, res, next) => { req._skipAuth = true; next(); });
// Social walls (lib/social/widget.js): the posts and cached images a wall's page fetches. Public for
// the same reason (a null-origin frame), and limited to what that wall shows.
app.get('/api/widgets/:id/social.json', (req, res, next) => { req._skipAuth = true; next(); });
app.get('/api/widgets/:id/social-media/:hash', (req, res, next) => { req._skipAuth = true; next(); });
/*
 * ⚠️ AI GENERATION IS HEAVIER THAN THE PREVIEW ROUTES BELOW AND WAS THE ONLY ONE UNLIMITED.
 *
 * Each call makes an OUTBOUND fetch with a 180-second budget to an operator-configured endpoint and
 * buffers the whole reply. Nothing serialises them, so an editor with several tabs — or a held
 * Enter key in the generate box — holds that many sockets open and that many response bodies in
 * heap, on a host shared with every other tenant. Ten a minute is generous for a person describing
 * a slide and ruinous for a loop.
 */
app.use('/api/ai/generate-slide', rateLimit(60000, 10));
app.use('/api/ai/generate-design', rateLimit(60000, 10));
/*
 * ⚠️ TIGHTER THAN THE OTHERS, BECAUSE ONE PRESS IS UP TO FIVE GENERATIONS. Layered generation makes
 * a background plus one call per object, each on the operator's own metered image endpoint, and
 * each followed by a full-frame key on the image worker. At the rate above that is fifty paid
 * generations a minute from a held Enter key.
 */
app.use('/api/ai/generate-layered', rateLimit(60000, 3));
app.use('/api/ai/generate-background', rateLimit(60000, 10));   // one paid image per call
/*
 * Hosted images spend real money on a PLATFORM key, so they get the same cap as the BYO image
 * routes. The ledger already refuses to overdraw; this stops a loop from burning a balance down.
 */
app.use('/api/ai/hosted/generate', rateLimit(60000, 10));
app.use('/api/ai/hosted/checkout', rateLimit(60000, 10));
/*
 * 3.0 Private AI (routes/ai-private.js). Each of these is an outbound call to the workspace's AI
 * server with a long budget; a starter set or a translation is several model calls per press.
 */
app.use('/api/ai/private/test', rateLimit(60000, 20));
/*
 * Settings > AI (docs/ai-settings.md): listing models, the Test call and a Save with check:true are
 * each a request on the workspace's own metered key. A person loads a list or tests a handful of
 * times; a held button or a script should not run up their bill behind the 6000/min backstop.
 */
app.use('/api/ai/models', rateLimit(60000, 20));
app.use('/api/ai/test', rateLimit(60000, 20));
{
  // Saves only (GET is the page loading). app.use with a method check, not app.put: these are
  // limiters in front of the tenancy-guarded routers, not routes of their own.
  const saveLimit = (limiter) => (req, res, next) => (req.method === 'PUT' ? limiter(req, res, next) : next());
  app.use('/api/ai/settings', saveLimit(rateLimit(60000, 20)));
  app.use('/api/accessibility/stt', saveLimit(rateLimit(60000, 20)));
}
app.use('/api/ai/private/starter', rateLimit(60000, 6));
app.use('/api/ai/private/translate', rateLimit(60000, 4));
{
  /*
   * Hosted-AI housekeeping. A reservation left 'pending' is an attempt a crash interrupted: refund
   * it (fail closed, in the customer's favour). Also nags daily while the rate card is past its
   * re-verify date. Both are no-ops on an instance with no platform provider keys.
   */
  const aiHousekeeping = () => {
    try {
      const n = require('./lib/ai-credits').sweepStale();
      if (n) console.warn(`[ai-hosted] refunded ${n} abandoned reservation(s)`);
      require('./lib/ai-hosted').warnIfRateCardStale();
    } catch (e) { console.error('[ai-hosted] housekeeping failed:', e && e.message); }
    // Background AI jobs (lib/ai-jobs.js): fail the ones whose process stopped, delete old ones.
    require('./lib/ai-jobs').prune();
  };
  /*
   * Background AI jobs this node left unfinished before a restart cannot be resumed: say so now,
   * so a page still polling one gets "the server restarted" instead of a spinner. Only this node's
   * jobs (lib/ai-jobs.js bootSweep): another server on the same database keeps its own.
   */
  require('./lib/ai-jobs').bootSweep();
  setTimeout(aiHousekeeping, 30000).unref();
  setInterval(aiHousekeeping, 10 * 60 * 1000).unref();
}
app.use('/api/widgets/preview', rateLimit(60000, 30)); // base64 inline = memory-intensive
// 3.0 Make a sign: one gallery request renders every built-in template, and the form re-renders as
// the person types (debounced). Generous for a person, a ceiling for a loop.
app.use('/api/signs/preview', rateLimit(60000, 120));
// 3.0 accessibility: the Make-a-sign check rides along with every preview; captions start an
// ffmpeg encode and an upload to an AI endpoint, so they are counted like the AI generators.
app.use('/api/accessibility/check/sign', rateLimit(60000, 120));
const captionsLimit = rateLimit(60000, 10);
app.use('/api/accessibility/captions', (req, res, next) => (req.method === 'POST' ? captionsLimit(req, res, next) : next()));
app.use('/api/widgets/preview-session', rateLimit(60000, 30)); // preview session creation retains rendered HTML in memory for 5min
// `/test` triggers an outbound fetch of an arbitrary calendar feed; cap it so a single
// workspace cannot fan out unbounded requests to third-party URLs.
app.use('/api/data-sources/test', rateLimit(60000, 10));
app.use('/api/cap-feeds/test', rateLimit(60000, 10));   // fetches an arbitrary public URL, like the data-source test
// 3.0 Experiments: a sales import or a location lookup calls Square/Shopify with a store's token.
app.use('/api/experiments/:id/import-sales', rateLimit(60000, 6));
app.use('/api/experiments/:id/pos-locations', rateLimit(60000, 10));
// Free stock search/import (routes/stock-media.js): every miss spends the instance's provider quota.
// Per IP here; lib/stock-media.js also limits per person and per workspace.
app.use('/api/stock', rateLimit(60000, 90));
// 3.0 switch to ScreenTinker (routes/migrate.js): each connect makes the server call another vendor's
// API with a key the person pasted, and the wizard polls a job while it runs.
app.use('/api/migrate', rateLimit(60000, 120));
app.post('/api/migrate/jobs', rateLimit(3600000, 30));
app.post('/api/migrate/jobs/upload', rateLimit(3600000, 30));
app.post('/api/plugin-submissions', rateLimit(3600000, 10)); // 10 plugin zips per hour per IP
app.post('/api/admin/plugins/submissions', rateLimit(3600000, 20));
app.use('/api/plugin-pages', rateLimit(60000, 120)); // #945 sidebar plugin pages: read once per dashboard load
app.get('/api/kiosk/:id/render', (req, res, next) => { req._skipAuth = true; next(); });
/*
 * 3.0 news feeds (lib/news-feed, routes/news-feeds.js): the items and pictures a widget page reads.
 * Public — a widget page is a null-origin frame with no session — and answered from this server's
 * shared cache. Each address carries this server's signature over the feed it names, so these serve
 * what some widget was rendered with and nothing else. Limited per address like the social wall's
 * reads: a site behind one NAT address can have hundreds of screens.
 */
app.get('/api/news-feeds/items', rateLimit(60000, 600), (req, res) => require('./routes/news-feeds').itemsHandler(req, res));
app.get('/api/news-feeds/image', rateLimit(60000, 3000), (req, res) => require('./routes/news-feeds').imageHandler(req, res));
// The editor's "Find feeds" reads a site and up to a handful of its paths: generous for a person.
app.use('/api/news-feeds/discover', rateLimit(60000, 20));
app.use('/api/news-feeds/preview', rateLimit(60000, 60));

/*
 * Templates: the two public reads (a preview token and a thumbnail by package hash) are served by
 * a tiny router mounted BEFORE the JWT-only /api/templates mount, because requireAuth has no
 * _skipAuth bypass and an <iframe>/<img> cannot send the dashboard's bearer token.
 */
{
  const tplPublic = require('express').Router();
  const tplRoutes = require('./routes/templates');
  tplPublic.get('/preview/:token', (req, res, next) => tplRoutes.handle(req, res, next));
  tplPublic.get('/thumb/:sha', (req, res, next) => tplRoutes.handle(req, res, next));
  tplPublic.get('/demo/:sha', (req, res, next) => tplRoutes.handle(req, res, next));
  tplPublic.get(/^\/asset\/[0-9a-f]{64}\/.+$/, (req, res, next) => tplRoutes.handle(req, res, next));
  app.use('/api/templates', rateLimit(60000, 120), tplPublic);
}
// #1069: a mount an ST_HIDE_* switch hides answers 404 before auth and resolveTenancy, so a replica
// never forwards a hidden feature's write to its primary (lib/hidden-pages.js mountGate).
const { mountGate } = require('./lib/hidden-pages');
const withHiddenGate = (r, ...handlers) => { const g = mountGate(r); return g ? [g, ...handlers] : handlers; };
// Member groups (lib/page-access.js): a page a person's groups hide answers 404 on the API that
// belongs to that page alone. After resolveTenancy, which says whose workspace it is.
// #1153 step 3: then the view-only gate, a 403 area_read_only on a write to a mount whose area the
// person's groups make view only (lib/page-access.js writeGate).
const pageGate = (r) => require('./lib/page-access').mountGate(r.path);
const writeGate = (r) => require('./lib/page-access').writeGate(r.path);
// #1192 scoped roles (lib/resource-scope.js): before both, the scope gate. A person limited to some
// folders and playlists reaches only the scope-aware routers (content, folders, playlists); every
// other router answers them 403 scope_restricted, reads included. Mounted on every router, so an
// unclassified one is refused (test/scoped-roles-classification.test.js).
const scopeGate = (r) => require('./lib/resource-scope').scopeGate(r.path);
const withPageGate = (r, mw) => [mw, scopeGate(r), pageGate(r), writeGate(r)].filter(Boolean);
for (const r of PUBLIC_ROUTERS) {
  // renderBypass routers let the public /:id/render through (req._skipAuth) before bearerAuth.
  const front = r.renderBypass
    ? (req, res, next) => { if (req._skipAuth) return next(); bearerAuth(req, res, next); }
    : bearerAuth;
  app.use(r.path, ...withHiddenGate(r, front, ...withPageGate(r, resolveTenancy), tokenScopeGate, require(r.mod)));
}
for (const r of JWT_ONLY_ROUTERS) {
  // tenancy routers act on the caller's active workspace; the rest (workspaces, admin)
  // target a workspace by URL/body param and are gated per-handler (canAdminWorkspace).
  // #827: the provisioning router stays JWT-only, but a token's POST /pair passes through its mount to
  // the app-level pair route below (bearerAuth + requireScope('full')). Nothing else is let through.
  const gate = r.path === '/api/provision'
    ? (mw) => (req, res, next) => (isTokenPairRequest(req) ? next() : mw(req, res, next))
    : (mw) => mw;
  if (r.tenancy) app.use(r.path, ...withHiddenGate(r, gate(requireAuth), ...withPageGate(r, gate(resolveTenancy)), gate(require(r.mod))));
  else app.use(r.path, ...withHiddenGate(r, gate(requireAuth), gate(require(r.mod))));
}
for (const r of AGENCY_ROUTERS) {
  // #73: capability-restricted token surface. bearerAuth + resolveTenancy + agencyGate
  // (NOT tokenScopeGate). 'agency' is off the read/write/full ladder, so these tokens
  // reach ONLY here; agencyGate enforces the playlist allowlist + bound workspace.
  app.use(r.path, bearerAuth, resolveTenancy, scopeGate(r), agencyGate, require(r.mod));
}

/*
 * Corporate refusals that escaped a route as an exception — a CorporateError from the guard, or the
 * backstop's RAISE(ABORT, 'CORPORATE_LOCKED') surfacing as a SqliteError — answered as the JSON a
 * client can act on (403/409 + code) instead of Express's default 500 page with a stack trace.
 * Anything else is passed on untouched, so every other error behaves exactly as before.
 */
app.use(require('./lib/corporate/guard').errorHandler);

/*
 * Plugins (P1). Off unless PLUGINS_ENABLED is set: boot() returns without scanning or
 * require() of plugin code. Must run after migrations (db was required at the top of
 * this file) and after the JWT_ONLY mount so /api/admin/plugins is already behind
 * requireAuth. Plugin-contributed routers mount at /api/plugins/:id with the same
 * requireAuth + resolveTenancy as workspace routes.
 */
try {
  require('./lib/plugins/load').boot(app, { requireAuth, resolveTenancy });
} catch (e) {
  console.warn('[plugins] loader failed:', e.message);
}

// One-time (idempotent) encryption of any legacy plaintext secret fields at rest. Runs after the
// plugin loader so plugin data-source / settings fields are known; iCal's authorization is covered
// regardless of PLUGINS_ENABLED. New writes already encrypt on save.
try {
  require('./lib/plugins/migrate-secrets').migrateSecretsAtRest(require('./db/database').db);
} catch (e) {
  console.warn('[plugins] secret-at-rest migration skipped:', e.message);
}

/*
 * Frontend version hash — changes when any served asset changes, which is what makes an open
 * dashboard offer a soft reload.
 *
 * ⚠️ THIS USED TO BE A HARDCODED LIST OF TWENTY FILES, and the list is why it failed silently.
 * `js/views/playlists.js` was never in it, nor anything under `js/lib/` or `js/i18n/`. So a
 * frontend fix shipped to those paths reached ZERO open dashboards: nothing prompted a reload, and
 * an operator sitting on the page saw no change and reasonably concluded it had not been fixed.
 * That happened for real with the folder-tree picker (#419). Every new view since the list was
 * written has had the same hole, and nothing about adding one tells you to update an array in
 * server.js.
 *
 * So there is no list any more: it walks what is actually served.
 *
 * ⚠️ AND IT HASHES METADATA, NOT CONTENT, DELIBERATELY. The old version read ~20 files
 * SYNCHRONOUSLY every 30 seconds on the same event loop that answers every device heartbeat, and
 * this server has an open loop-spike problem already. Covering the whole frontend that way would
 * mean reading 4.1 MB across 112 files ON the loop, twice a minute, forever.
 *
 * Measured, so the trade is on the record rather than assumed: the walk takes ~4.8ms of WALL time
 * against the old ~1.0ms — it is SLOWER end to end, for 6x the coverage. What changes is that the
 * 4.8ms is asynchronous and yields between every stat, so the loop is blocked for microseconds at
 * a time instead of 1ms in one lump. On a server whose p99 spikes are the open complaint, trading
 * wall time for the absence of a block is the right direction; claiming it is simply "cheaper"
 * would not have been true.
 *
 * The trade-off, stated rather than hidden: a change that preserves BOTH size and mtime is
 * invisible. No real write path does that — an editor, `git checkout`, rsync and scp all stamp
 * mtime — and the failure mode is the one we already had, not a new one. The reverse (mtime moving
 * without content changing, e.g. re-checking-out identical bytes) costs one spurious soft reload,
 * which is cheap and self-correcting.
 */
const crypto = require('crypto');
let frontendHash = '';

const HASHED_EXT = new Set(['.js', '.css', '.html', '.json', '.svg']);

async function walkAssets(dir, out, depth = 0) {
  // Bounded: a symlink loop under a served directory must not spin the server.
  if (depth > 8) return;
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      await walkAssets(full, out, depth + 1);
    } else if (HASHED_EXT.has(path.extname(e.name).toLowerCase())) {
      try {
        const st = await fs.promises.stat(full);
        out.push(`${full}:${st.size}:${Math.floor(st.mtimeMs)}`);
      } catch { /* vanished mid-walk; the next pass will see it */ }
    }
  }
}

let _hashing = false;
async function updateFrontendHash() {
  if (_hashing) return;          // a slow disk must not stack passes
  _hashing = true;
  try {
    const parts = [];
    await walkAssets(config.frontendDir, parts);
    // Player assets too, so a web player notices its own code changing.
    await walkAssets(path.join(__dirname, 'player'), parts);
    parts.sort();                // readdir order is not guaranteed stable across platforms
    frontendHash = crypto.createHash('md5').update(parts.join('|')).digest('hex').slice(0, 8);
  } catch {
    // Never leave it empty: an empty hash reads as "no version" to the client, and the client
    // treats the FIRST value it sees as the baseline — so '' followed by a real hash is
    // indistinguishable from a deploy.
    if (!frontendHash) frontendHash = Date.now().toString(36);
  } finally {
    _hashing = false;
  }
}
updateFrontendHash();
// Recheck every 30 seconds
setInterval(() => { updateFrontendHash().catch(() => {}); }, 30000);
app.get('/api/version', async (req, res) => {
  /*
   * ⚠️ NEVER ANSWER WITH AN EMPTY HASH. The first pass is asynchronous, so between boot and its
   * completion this endpoint could reply `hash: ''`. The dashboard stores whatever it first sees
   * (`if (knownHash === null) knownHash = data.hash`) and compares later polls against it — so one
   * request landing in that window makes the NEXT poll look like a new version and pops "Dashboard
   * updated. Reload now" at someone who has just loaded the page.
   *
   * The old synchronous version could not do this: the hash was set before anything could ask.
   * Awaiting here restores that guarantee at the cost of ~5ms on one request, once per boot.
   */
  if (!frontendHash) { try { await updateFrontendHash(); } catch { /* fall through to the seed */ } }
  const latest = ghcrCheck.getLatestVersion();
  const updateAvailable = latest ? ghcrCheck.compareVersions(latest, VERSION) > 0 : false;
  // #467: the Android player version this server would hand out (the same answer /api/update/check
  // advertises, without logging an OTA check), so the Displays page can mark screens behind it.
  // null when no APK is staged here. Public, like /download, which already shows it.
  let apkVersion = null;
  try { const apk = apkCache.get(); apkVersion = apk && apk.exists ? (apk.version || VERSION) : null; } catch { /* not resolved yet */ }
  res.json({ hash: frontendHash, version: VERSION, latest_version: latest, update_available: updateAvailable, apk_version: apkVersion });
});

/*
 * User-facing release notes for the "What's new" panel and the Settings -> About list.
 *
 * ⚠️ DELIBERATELY NOT PART OF /api/version, which the frontend polls every 30 seconds for the
 * build hash. The notes are static for the life of the process and are read at most once per
 * sign-in; bolting them onto the hot poll would ship the same payload 2,880 times a day per tab.
 *
 * Public, like /api/version and /api/status beside it: the same text is on the GitHub release,
 * and the running version is already readable from /api/status.
 */
app.get('/api/release-notes', (req, res) => {
  res.json(require('./lib/release-notes').payload());
});

// Public status page
app.use('/api/status', require('./routes/status'));

/*
 * The zone this server sees the caller in, for the Pi/Debian installers to set a real time zone
 * on a fresh image (Pi OS ships Europe/London). Answered from Cloudflare's cf-timezone header, so
 * screentinker.com can say and a self-hosted server without Cloudflare answers null (the dashboard
 * then offers the pairing admin's browser zone instead). ⚠️ no-store: one cached answer would
 * give every Pi the first caller's zone.
 */
app.get('/api/public/timezone', (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ timezone: require('./lib/device-timezone').requestTimezone(req) });
});

/*
 * Opt-in install statistics — the COLLECTOR side, plus the public aggregate the marketing
 * page reads. Both live in routes/telemetry-collector.js; both are mounted only when
 * TELEMETRY_COLLECTOR=1, so a normal self-hosted install exposes neither.
 */
if (process.env.TELEMETRY_COLLECTOR === '1') {
  /* `require('./db/database').db`, not the module-scope `db` — that binding is declared far
     below this line, so naming it here throws "Cannot access 'db' before initialization" at
     load and the process never starts. The inline handler this replaced only touched `db`
     inside a request callback, which runs long after the binding exists; passing it to a
     factory made the reference eager. Every neighbouring call site in this region resolves
     the same lazy way. */
  app.use('/api', require('./routes/telemetry-collector')(require('./db/database').db));
  console.log('[telemetry] collector enabled at POST /api/telemetry/report (+ GET /api/public/stats)');
}

// #146 BILLING: Usage Report on its OWN route (NOT part of /api/status — billing is revenue
// data and a heavier aggregate than the hot status path). bearerAuth is the dual front door:
// a 'billing:read' API token (Bearer st_...) OR a JWT session both reach it; the route's
// requireBillingRead then authorizes a billing:read token OR a platform-admin session.
// No tenancy — billing is platform-global.
app.use('/api/billing', bearerAuth, require('./routes/billing'));

// Embedded renderer — pre-renders playlist content as device-native images (1-bit e-paper,
// RGB565, etc.) for MCUs that call HTTP instead of running a browser. Handles its own dual
// auth (device token OR API token) so it cannot use the PUBLIC_ROUTERS bearerAuth loop.
// Pairing registration is anonymous and each call takes one of the 900,000 pairing codes for 24h,
// so it gets a per-IP limit of its own (the global backstop alone let one address fill the code
// space in hours). 30 a minute still lets a site power up a shelf of panels behind one NAT at once;
// routes/embedded.js also bounds the unclaimed rows one address can hold.
app.use('/api/embedded/pair/register', rateLimit(60000, 30));
app.use('/api/embedded', require('./routes/embedded'));
// Player raster — the same Chromium pipeline, as full-colour frames for a player that cannot run
// HTML (the Roku: GET /api/player/raster). Device-token auth like the embedded routes, and for the
// same reason outside the PUBLIC_ROUTERS loop. Rate-limited per device inside the router.
app.use('/api/player', require('./routes/player-raster'));


// Activity logging middleware now mounted earlier (just before the workspace
// route block) - leaving this comment here as a breadcrumb for the move.

// APK version check endpoint (public, used by devices to check for updates)
const otaBreaker = require('./lib/ota-breaker');
otaBreaker.startSweep();   // #144: periodically evict idle breaker buckets so keyed state stays bounded
require('./lib/reconnect-throttle').startSweep();   // #146: same, for the reconnect throttle's per-device buckets
require('./lib/flap-limiter').startSweep();          // #146 Item B: evict idle flap-limiter buckets
/*
 * Abandoned resumable uploads. A browser tab closed mid-upload leaves a part file, and without this
 * they accumulate for ever — on a disk whose free space has already been an incident twice.
 * ⚠️ Collects by ROW, never by glob: see lib/upload-session.sweep.
 */
require('./lib/upload-session').startSweep();
require('./lib/session-settle').startSweep();        // #148 patch2: evict idle session-settle entries
require('./lib/content-ack-limiter').startSweep();   // #146 Item E: evict idle content-ack buckets
require('./lib/heartbeat-floor').startSweep();       // #777: evict idle heartbeat-floor buckets
const apkCache = require('./lib/apk-cache');
apkCache.start();                                    // #146 Item C: resolve APK path/size/mtime once + refresh on interval (no per-request fs)
const wgtCache = require('./lib/wgt-cache');
const { escapeHtml } = require('./lib/widget-sanitize');
const ipkCache = require('./lib/ipk-cache');
wgtCache.start();                                    // Tizen SSSP URL-Launcher: resolve .wgt path/size/mtime once + refresh on interval
ipkCache.start();                                    // LG webOS Signage: same for the .ipk
const debCache = require('./lib/deb-cache');
debCache.start();                                    // native Raspberry Pi player: newest screentinker-pi_<ver>_all.deb + its sha256
// /api/pi/update/check + /download/pi. Same kill switches, breaker and download guard as the APK
// path below — see the header of routes/pi-update.js for why they are shared rather than copied.
require('./routes/pi-update')(app);
const winCache = require('./lib/win-cache');
winCache.start();                                    // native Windows player: newest ScreenTinker-Setup-<ver>.exe + its sha256
// /api/win/update/check + /download/win — the same factory as the Pi route (routes/native-update.js),
// plus the device-less sha256 lookup the SYSTEM helper service makes before running an installer.
require('./routes/win-update')(app);
const macCache = require('./lib/mac-cache');
macCache.start();                                    // native macOS player: newest ScreenTinker-<ver>.dmg + its sha256
// /download/mac only — a Mac never updates itself, so the factory mounts no update check for it.
require('./routes/mac-update')(app);
// The OPTIONAL audience-counting add-on for the Pi/Windows players (OpenCV + face model, per
// platform), fetched by their installers only when the operator ticks it. Never pushed to a screen.
require('./lib/audience-addon').start();
require('./routes/audience-addon')(app);
require('./lib/revision-retention').start(require('./db/database').db);   // version history: bounded retention, daily
// Storage backends (docs/storage.md): resume a migration copier a restart interrupted (it never
// commits or drains by itself), honour STORAGE_DRAIN_AFTER_HOURS, probe open breakers. Idle on an
// install that never configured storage — there is nothing in storage_migrations to resume.
require('./lib/storage/migrate').startBackground();
const { getBand } = require('./services/loop-lag');  // #146 Item C: critical-band download shed
app.get('/api/update/check', (req, res) => {
  const currentVersion = req.query.version;
  const deviceId = req.query.device_id || null;   // #144: optional; beta4+ clients send it for per-device keying
  // An operator pressed "force update" on this one device; the client passes it through so the
  // server-side holds (backoff / superseded-prerelease) can be overridden for a genuine upgrade.
  // Absent on older clients, so the default (unforced) is unchanged for the whole existing fleet.
  const forced = req.query.forced === '1' || req.query.forced === 'true';
  /*
   * #341: the version we ADVERTISE must describe the bytes we would SERVE, never the server's own
   * build. Where the stable APK declares its version in a sidecar, that wins; otherwise fall back
   * to VERSION, which is correct whenever server and APK shipped together and is what every
   * deployment did before the sidecar existed.
   */
  let latestVersion = apkCache.get().version || VERSION;   // replaced by the beta build's declared version for opted-in displays
  let betaChannel = false;   // per-display pre-release opt-in, set from the device row below
  let wasOnBeta = false;     // whether we have actually served this display the beta channel

  // #155/#161: self-update kill switch, enforced SERVER-SIDE so it covers EVERY client
  // version (not just ones with the client-side stand-down). If OTA is off globally
  // (config.otaEnabled) or for this device (devices.ota_enabled=0), never offer an update
  // — an MDM/operator owns updates instead. Checked before the breaker so a disabled device
  // does zero further work.
  {
    const otaGloballyOff = !config.otaEnabled;
    let otaDeviceOff = false;
    if (deviceId) {
      try {
        const row = require('./db/database').db.prepare('SELECT ota_enabled, ota_beta, ota_channel_served FROM devices WHERE id = ?').get(deviceId);
        otaDeviceOff = !!row && row.ota_enabled === 0;
        // #234 follow-up: per-display pre-release opt-in, read from the same row rather than a
        // second query. Without it, handing someone a test build is a trap — a prerelease sorts
        // BELOW its own release, so the next check "upgrades" the display straight back off it.
        betaChannel = !!row && row.ota_beta === 1;
        wasOnBeta = !!row && row.ota_channel_served === 'beta';
      } catch (_) { /* device unknown / pre-migration — treat as enabled */ }
    }
    if (otaGloballyOff || otaDeviceOff) {
      const reason = otaGloballyOff ? 'ota_disabled_global' : 'ota_disabled_device';
      logOtaCheck(deviceId, currentVersion, latestVersion, false, reason);
      return res.json({
        latest_version: latestVersion, current_version: currentVersion || 'unknown',
        update_available: false, reason, download_url: '/download/apk', apk_size: 0, apk_modified: 0,
      });
    }
  }

  // #144: circuit-breaker + phantom-version guard. Keys per device_id when present, else
  // per reported version (NOT IP — SNAT). Rate-trips a looping client in seconds.
  // Channel selection. An opted-in display is compared against — and offered — the BETA build's
  // declared version, not the server's. Falls back to stable whenever no usable beta is published,
  // so ticking the box on a server with no beta build is a no-op, not a broken display.
  // A beta behind the stable release does not count (lib/apk-cache.js betaSuperseded): the display
  // is then compared against stable, and decide()'s beta exemption lets it be offered.
  const onBeta = betaChannel && apkCache.betaAvailable(latestVersion);
  if (onBeta) latestVersion = apkCache.getBeta().version;

  /*
   * Health-checked rollout (lib/ota-rollout.js): a stable version reaches screens in waves and halts
   * itself if the screens that took it do worse. Android cannot downgrade, so a halt here only stops
   * the spread. Beta and forced checks skip the waves; nothing skips a halt.
   */
  if (!onBeta) {
    const g = require('./lib/ota-rollout').gate('android', apkCache.get(), { deviceId, currentVersion, forced });
    const isUpgrade = currentVersion && (otaBreaker.cmp(String(currentVersion), latestVersion) || 0) < 0;
    if ((g.action === 'wait' || g.action === 'halted') && isUpgrade) {
      logOtaCheck(deviceId, currentVersion, latestVersion, false, g.reason);
      return res.json({
        latest_version: latestVersion, current_version: currentVersion || 'unknown',
        update_available: false, reason: g.reason, download_url: '/download/apk', apk_size: 0, apk_modified: 0,
        retry_after_seconds: 1800,
      });
    }
  }

  // The hold-my-prerelease guard only applies when we are NOT actively serving a beta: on the beta
  // channel the beta build is the target, so normal comparison does the right thing.
  const verdict = otaBreaker.decide(currentVersion, latestVersion, deviceId, Date.now(), betaChannel && !onBeta, wasOnBeta, forced);

  // Record that this display is being served beta, so switching it back later is distinguishable
  // from a display that has always run its own build. Written only on a change, not per check.
  if (onBeta && !wasOnBeta && deviceId) {
    try {
      require('./db/database').db.prepare("UPDATE devices SET ota_channel_served = 'beta' WHERE id = ?").run(deviceId);
    } catch (_) { /* best-effort bookkeeping; never break a check over it */ }
  }

  // #146 Item C: EARLY-RETURN before any filesystem work when we won't serve
  // (rate-backoff, up-to-date, phantom, client-newer, …). A looping client that gets
  // rate-backoff does ZERO fs calls — the flood can't turn into a statSync flood.
  if (!verdict.update_available) {
    if (verdict.log) console.log(verdict.log);
    logOtaCheck(deviceId, currentVersion, latestVersion, false, verdict.reason);
    return res.json({
      latest_version: latestVersion, current_version: currentVersion || 'unknown',
      update_available: false, reason: verdict.reason, download_url: '/download/apk',
      apk_size: 0, apk_modified: 0,
      ...(verdict.retry_after_seconds ? { retry_after_seconds: verdict.retry_after_seconds } : {}),
    });
  }

  // Offering — read the CACHED apk metadata (no per-request statSync; refreshed on an
  // interval by apkCache). Never offer if the APK isn't actually present.
  const apk = onBeta ? apkCache.getBeta() : apkCache.get();
  const updateAvailable = apk.exists;
  if (verdict.log) console.log(verdict.log);
  logOtaCheck(deviceId, currentVersion, latestVersion, updateAvailable, updateAvailable ? verdict.reason : 'apk-missing');
  res.json({
    latest_version: latestVersion, current_version: currentVersion || 'unknown',
    update_available: updateAvailable, reason: updateAvailable ? verdict.reason : 'apk-missing',
    // The client fetches whatever URL we hand back, so channel routing needs no APK change —
    // a display already in the field can be moved between channels from the dashboard.
    download_url: onBeta ? '/download/apk?channel=beta' : '/download/apk',
    channel: onBeta ? 'beta' : 'stable',
    apk_size: updateAvailable ? apk.size : 0,
    apk_modified: updateAvailable ? apk.mtime : 0,
    // #166 escape hatch (OTA_ALLOW_MANAGED_DEVICES). Tells a player it may self-update even when
    // a foreign DPC owns the device. Always present, so a player can distinguish "the operator
    // said no" from "this server is too old to have an opinion" — both mean stand down, but only
    // the first is a decision.
    allow_managed: !!config.otaAllowManagedDevices,
  });
});

// Exit-signal contract v1 — beacon transport (reliable-on-unload). Clients that can't reliably
// socket.emit at death (browser/Tizen pagehide, APK crash where async emit won't flush) POST their
// manner-of-death here via navigator.sendBeacon / blocking HTTP. Token-authed (there's no JWT/socket
// session at unload time); PUBLIC (mounted before requireAuth). Sets offline_reason exactly like the
// device:exit socket handler — the later Offline transition resolves + surfaces it. NEVER triggers
// offline itself (additive only). Always 204 (never error a dying client; never leak an id/token oracle).
app.post('/api/device/exit', (req, res) => {
  const { db } = require('./db/database');
  const liveness = require('./lib/liveness');
  const { device_id, device_token, reason, detail } = req.body || {};
  if (!device_id || typeof device_token !== 'string') return res.status(204).end();
  const row = db.prepare('SELECT device_token FROM devices WHERE id = ?').get(device_id);
  let ok = false;
  try {
    ok = !!(row && row.device_token && device_token.length === row.device_token.length &&
      crypto.timingSafeEqual(Buffer.from(row.device_token), Buffer.from(device_token)));
  } catch (_) { ok = false; }
  if (!ok) return res.status(204).end();
  const e = liveness.sanitizeExitReason(reason, detail);   // unknown/invalid -> null -> device falls to 'silent'
  if (e) db.prepare("UPDATE devices SET offline_reason = ?, offline_reason_at = strftime('%s','now'), offline_detail = ? WHERE id = ?").run(e.reason, e.detail, device_id);
  res.status(204).end();
});

// Visitor audio sync: a device asks for ITS OWN "scan for audio guide" QR — the /listen URL for this
// screen — so the player can overlay it while a guide-enabled video plays. Device-token auth, exactly
// like /api/device/exit above. Returns the QR only when view-only access is ALREADY enabled for this
// screen (a token exists); we never silently enable view access here, that stays an admin choice.
app.post('/api/device/audio-guide', (req, res) => {
  const { db } = require('./db/database');
  const { device_id, device_token } = req.body || {};
  if (!device_id || typeof device_token !== 'string') return res.status(401).json({ enabled: false });
  const row = db.prepare('SELECT device_token, view_enabled, view_token_enc FROM devices WHERE id = ?').get(device_id);
  let ok = false;
  try {
    ok = !!(row && row.device_token && device_token.length === row.device_token.length &&
      crypto.timingSafeEqual(Buffer.from(row.device_token), Buffer.from(device_token)));
  } catch (_) { ok = false; }
  if (!ok) return res.status(401).json({ enabled: false });
  const cfg = require('./config');
  if (!cfg.viewOnlyEnabled || !row.view_enabled || !row.view_token_enc) {
    return res.json({ enabled: false });   // no on-screen QR until view-only access is turned on for this screen
  }
  try {
    const token = require('./lib/secretbox').decrypt(row.view_token_enc);
    const origin = `${req.protocol}://${req.get('host')}`;
    const listen_url = `${origin}/listen/${token}`;
    const qr_svg = require('./lib/slide-render').qrSvg(listen_url, 'M', '#000000', '#ffffff');
    return res.json(qr_svg ? { enabled: true, listen_url, qr_svg } : { enabled: false });
  } catch (_) { return res.json({ enabled: false }); }
});

// (Content file endpoint moved above protected routes)

// (Screenshot route moved above protected routes)

// Serve uploaded content files directly (with CORS for web player canvas capture)
// Long cache for media files — Cloudflare and browsers can cache these aggressively
// Uploads share the dashboard's origin, so the browser's interpretation of them is a
// security boundary. lib/upload-sniff derives every stored extension from the file's
// bytes, but this layer is the BACKSTOP that holds regardless of how a file reached
// disk (a future sniffer gap, a restored backup, a pre-fix row):
//   - `Content-Security-Policy: sandbox` -> if the response is ever treated as a
//     document, it lands in an opaque origin with scripts disabled, so it cannot read
//     the dashboard's localStorage. Images/video loaded as subresources are unaffected
//     (CSP on a response only governs it as a document), so <img>/<video> still work.
//   - anything outside the inline-safe extension set is forced to download as opaque
//     bytes instead of being rendered.
const { INLINE_SAFE_EXTS } = require('./lib/upload-sniff');
function hardenUploadResponse(res, filename) {
  res.setHeader('Content-Security-Policy', 'sandbox');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (!INLINE_SAFE_EXTS.has(ext)) {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment');
    return false; // caller must not let express override the type
  }
  return true;
}

/*
 * Bundled slide fonts. ⚠️ ITS OWN MOUNT, NOT /uploads/content, AND THE REASON IS NOT TIDINESS.
 *
 * A slide renders inside an iframe sandboxed to allow-scripts with NO allow-same-origin, so the
 * frame is an OPAQUE origin and every subresource fetch from it is cross-origin. An <img> does not
 * care; @font-face does — a font fetch is CORS-restricted, so without Access-Control-Allow-Origin
 * the face silently never loads and the slide falls back, on every panel, with nothing in any log.
 *
 * And the content mount cannot be reused: hardenUploadResponse forces Content-Type
 * application/octet-stream plus Content-Disposition: attachment on anything outside
 * INLINE_SAFE_EXTS, and under X-Content-Type-Options: nosniff a browser refuses to use that as a
 * font. Adding .woff2 to INLINE_SAFE_EXTS would have been the smaller diff and the wrong one — that
 * set exists to stop UPLOADED files being served inline, and these are not uploads.
 *
 * Immutable and long-lived because the filenames ship with the release: the bytes behind
 * /fonts/inter.woff2 cannot change without a deploy, which is exactly the promise `immutable` makes.
 */
/*
 * Uploaded fonts. Same headers as the bundled set and for the same reasons — a slide's iframe is an
 * opaque origin, so @font-face is CORS-restricted where an <img> is not.
 *
 * ⚠️ MOUNTED BEFORE /fonts, because express matches in order and /fonts/u would otherwise be looked
 * for as a file called "u" in the bundled directory.
 *
 * ⚠️ PUBLIC BY URL, like /uploads/content and for the same unavoidable reason: the frame that needs
 * the font carries no credentials, so the URL cannot be authenticated. The id is a uuid, so this is
 * unguessable rather than secret — the same property images already rely on. Worth knowing before
 * uploading a font whose licence forbids public serving.
 */
app.use('/fonts/u', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  next();
}, express.static(config.fontsDir, {
  index: false,
  setHeaders: (res, filePath) => {
    const t = { '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf' }[path.extname(filePath).toLowerCase()];
    if (t) res.setHeader('Content-Type', t);
  },
}), (req, res) => {
  // A miss ends here — see the bundled mount below for why 200-with-the-dashboard is the worst
  // possible answer under an `immutable` header.
  res.removeHeader('Cache-Control');
  res.status(404).type('text/plain').send('Not found');
});

app.use('/fonts', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  next();
}, express.static(path.join(__dirname, 'fonts'), {
  index: false,
  setHeaders: (res, filePath) => {
    // Set explicitly rather than trusting express's lookup: getting this wrong means the browser
    // refuses the face under nosniff, which looks exactly like a missing font.
    if (filePath.endsWith('.woff2')) res.setHeader('Content-Type', 'font/woff2');
    // ⚠️ The OFL text is part of what the licence requires us to distribute WITH the fonts, so it
    // is served rather than merely sitting in the tarball.
    else if (filePath.endsWith('.txt')) res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  },
}), (req, res) => {
  /*
   * ⚠️ A MISS ENDS HERE. express.static calls next() on a miss and the only thing downstream is the
   * SPA catch-all, which answers 200 with 15KB of dashboard HTML — under the `immutable` header set
   * above. A browser would cache that as the font for a year and every slide would render in the
   * fallback with no error anywhere. Same trap as /uploads/content, documented there.
   */
  res.removeHeader('Cache-Control');
  res.status(404).type('text/plain').send('Not found');
});

app.use('/uploads/content', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'public, max-age=2592000, immutable'); // 30 days
  hardenUploadResponse(res, req.path);
  // Scale-out C3: a cached copy read counts as recently used (LRU); a no-op on a stock install.
  if (config.primaryUrl) { try { require('./lib/mesh/content-cache').touch(require('./db/database').db, path.basename(req.path)); } catch (e) { /* */ } }
  next();
}, express.static(config.contentDir, {
  setHeaders: (res, filePath) => {
    // express.static sets Content-Type from the extension AFTER our middleware, so
    // re-assert the override here for anything not inline-safe.
    hardenUploadResponse(res, filePath);
  },
}), (req, res) => {
  /*
   * A miss ENDS here. express.static calls next() when the file isn't there, and the only thing
   * left downstream is the SPA catch-all — so GET /uploads/content/<gone>.mp4 answered 200
   * text/html with 15KB of dashboard, under the `immutable, max-age=30d` header this middleware
   * had already set on the way in.
   *
   * That is the worst possible answer for a player. Every downloader treats 200 as success, so the
   * panel stores the HTML page AS the video, caches it for a month, and plays a black frame with
   * nothing in any log to say why. Android's cache validates the BYTE COUNT, not the type, so a
   * correctly-sized page passes the integrity check and is promoted as a valid asset.
   *
   * It is reachable the moment an asset is replaced (a replace writes a new random filename and
   * unlinks the old one) or a file goes missing from the volume — exactly when a screen most needs
   * to fail loudly.
   *
   * The Cache-Control goes too: 'immutable' is a promise about a file that exists.
   */
  res.removeHeader('Cache-Control');
  res.removeHeader('Content-Disposition');
  /*
   * Storage backends (lib/storage): the name belongs to a row whose bytes are in a bucket (or on a
   * copy that is not this disk). Streamed from whichever stored copy answers, under the same
   * immutable header the static route sets — the name changes whenever the bytes do, which is what
   * makes immutable true. This is what lets every existing player keep building
   * /uploads/content/<filepath> while the file lives in S3, Azure or MinIO: no player change needed.
   */
  {
    const hit = require('./lib/storage/serve').rowForUploadName(require('./db/database').db, path.basename(req.path));
    if (hit) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return require('./lib/storage/serve').serveFromStorage(req, res, hit.row, hit.kind, { harden: hardenUploadResponse, cacheControl: 'public, max-age=2592000, immutable' });
    }
  }
  // Scale-out (docs/scale-out.md): a copied workspace's file lives on the primary. Only a name that
  // belongs to a copied content row is fetched through; anything else stays the miss above.
  // C3: under a caches-content edge the fetch-through STORES the file first, then serves it
  // locally; if the fetch fails (primary down, disk full) it serves through exactly as before.
  if (config.primaryUrl && replicaProxy.isCopiedUploadName(require('./db/database').db, path.basename(req.path))) {
    const db = require('./db/database').db;
    const contentCache = require('./lib/mesh/content-cache');
    const content = contentCache.contentForName(db, path.basename(req.path));
    if (content && contentCache.edgeForContent(db, content)) {
      return contentCache.ensure(db, config, content).then((r) => {
        const local = path.resolve(config.contentDir, path.basename(req.path));
        if (r.ok && fs.existsSync(local)) {
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Expose-Headers', 'Content-Range, ETag, Content-Length, Last-Modified');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
          hardenUploadResponse(res, local);
          res.setHeader('x-st-replica-cache', 'stored');
          return res.sendFile(local);
        }
        return replicaProxy.proxyToPrimary(req, res, config);
      });
    }
    return replicaProxy.proxyToPrimary(req, res, config);
  }
  res.type('application/json').status(404).json({ error: 'Not found' });
});

// Media proxy for remote (URL-referenced) playlist items — public by construction (players are
// unauthenticated browsers). Takes an itemId, never a caller URL: it fetches the item's stored
// remote_url through the SSRF guard so a WebGL transition can read the bytes same-origin. Must sit
// before the SPA catch-all (app.get('*')) or that would swallow /media/proxy/*.
app.use('/media', require('./routes/media'));

// Setup WebSockets
const setupWebSockets = require('./ws');
const { deviceNs, dashboardNs } = setupWebSockets(io);
app.set('io', io);
require('./lib/traffic-ledger').start(require('./db/database').db, { io });   // once-a-minute flush + NIC sample
require('./lib/screen-share').init(io);   // 3.0: screen share — reaches the screens over /device

// Start heartbeat checker
const { startHeartbeatChecker } = require('./services/heartbeat');
startHeartbeatChecker(io);

// #142: start event-loop lag sampling (feeds /api/status + the reconnect throttle)
const { startLoopLagMonitor } = require('./services/loop-lag');
startLoopLagMonitor();

// Start command-queue sweep (prunes expired entries for offline devices)
const commandQueue = require('./lib/command-queue');
commandQueue.startSweep();

// Start scheduler
const { startScheduler } = require('./services/scheduler');
startScheduler(io);

// #157: auto-deactivate expired content + republish affected playlists
const { startContentExpiry } = require('./services/content-expiry');
startContentExpiry(io);
// Corporate local slots: hourly tidy of unused compositions and unreachable retired slots.
require('./services/corporate-sweep').startCorporateSweep();
// Corporate state an older server version may have changed (a rollback, then this upgrade): drop the
// composition cache, republish head office playlists that version published, report empty alerts.
try { require('./lib/corporate/reconcile').reconcileAtBoot(require('./db/database').db, io); } catch (e) { console.error('[corporate] boot reconcile:', e && e.message); }
// Head office emergency alerts: restore any live "Activate now" from the table, arm its expiry
// timers and the 30-second belt sweep (lib/corporate/emergency-live.js).
require('./lib/corporate/emergency-live').init(io);
require('./lib/smart-playlist').start(io);
require('./lib/ota-rollout').start();   // player rollouts: waves, automatic halt and rollback
require('./lib/local-conditions').start(io);   // local weather for weather conditions
require('./lib/experiments/sweep').start(io);   // experiments: end dates, exposure copies, hourly sales import
// 3.0 switch to ScreenTinker: imports a dead process left running become 'interrupted', and the
// sweep that deletes expired source credentials and export uploads starts (lib/migrate).
try { require('./lib/migrate').boot(); } catch (e) { console.error('[migrate] boot:', e && e.name); }
// Dynamic device groups: a backstop for membership inputs changed by a path that does not reconcile
// (an import, a mesh sync, a direct fix-up). A sweep that finds nothing to change writes nothing.
{
  const t = setInterval(() => {
    try { require('./lib/device-group-rules').sweep(db, io); } catch (e) { console.warn(`[groups] sweep failed: ${e.message}`); }
  }, 5 * 60 * 1000);
  if (t.unref) t.unref();
}
require('./lib/cap/feeds').start(io);   // CAP emergency feeds: polling, expiry, pushes
require('./lib/canva').start(io);       // Canva: re-export linked designs that changed
require('./lib/cloud-folders').start(io);   // SharePoint/OneDrive folder syncs
// 3.0 TV-safe video copies: resume the queue (lib/video-variants.js). A finished copy re-sends the
// payload of every screen playing that video, so it switches to the copy without a reboot.
require('./lib/video-variants').start({
  push: (deviceIds) => {
    const { buildPlaylistPayload } = require('./ws/deviceSocket');
    const commandQueue = require('./lib/command-queue');
    for (const id of new Set(deviceIds || [])) commandQueue.queueOrEmitPlaylistUpdate(io.of('/device'), id, buildPlaylistPayload);
  },
});
// Resume image-as-video jobs; completion pushes fresh payloads so Android can fetch and use a ready copy.
require('./lib/image-as-video-variants').start({
  push: (deviceIds) => {
    const { buildPlaylistPayload } = require('./ws/deviceSocket');
    const commandQueue = require('./lib/command-queue');
    for (const id of new Set(deviceIds || [])) commandQueue.queueOrEmitPlaylistUpdate(io.of('/device'), id, buildPlaylistPayload);
  },
});
// First-frame stills of videos for slides (lib/video-poster.js): resume the queue, take the stills of
// videos that have none yet, and sweep files whose rows are gone. A finished still re-sends the payload
// of every screen showing a slide with that video, so it can cache the still now.
require('./lib/video-poster').start({
  push: (deviceIds) => {
    const { buildPlaylistPayload } = require('./ws/deviceSocket');
    const commandQueue = require('./lib/command-queue');
    for (const id of new Set(deviceIds || [])) commandQueue.queueOrEmitPlaylistUpdate(io.of('/device'), id, buildPlaylistPayload);
  },
});
require('./lib/sssp3-fit-rendition').start({
  push: (deviceIds) => {
    const { buildPlaylistPayload } = require('./ws/deviceSocket');
    const commandQueue = require('./lib/command-queue');
    for (const id of new Set(deviceIds || [])) commandQueue.queueOrEmitPlaylistUpdate(io.of('/device'), id, buildPlaylistPayload);
  },
});
require('./lib/automation/overrides').setIo(io);   // automation: timed playlist overrides
require('./lib/mesh/content-sync').setIo(io);   // mesh: a re-pushed (replaced) file reaches the screens playing it
require('./lib/automation/events').start();          // automation: REST-hook deliveries, screen up/down events
require('./lib/social/feeds').start(io);   // social walls: fetch feeds, cache images
require('./lib/rooms/service').start();   // meeting rooms: release meetings nobody checked in to (off unless an org turns it on)

// Start alert service
const { startAlertService } = require('./services/alerts');
startAlertService(io);
// Screen verification (lib/screen-verify): panel checks, occasional verification screenshots and
// its incident alerts, on its own minute tick. Frames are judged as they arrive via deviceSocket.
require('./lib/screen-verify').start();
// 3.0 energy & carbon (lib/energy, docs/energy.md): samples each screen's panel state once a minute
// into the on-time tables, for this server's own workspaces only (never a scale-out copy).
require('./lib/energy').start();

// Start universal data sources background poller
const { startDataSourcesPoller } = require('./lib/data-sources/service');
startDataSourcesPoller(io);

// Templates library: panels re-render a template's widgets when the template is updated or
// revoked, and the catalog poller runs only once an admin has switched the library on.
try {
  require('./lib/templates/store').setWidgetsChangedHook((ids) => {
    const { buildPlaylistPayload } = require('./ws/deviceSocket');
    const commandQueue = require('./lib/command-queue');
    const { devicesPlayingWidget } = require('./lib/devices-playing');
    const seen = new Set();
    for (const id of ids) for (const d of devicesPlayingWidget(id)) seen.add(d);
    for (const d of seen) commandQueue.queueOrEmitPlaylistUpdate(io.of('/device'), d, buildPlaylistPayload);
  });
  const tplCatalog = require('./lib/templates/catalog');
  tplCatalog.ensureOfficial();
  if (tplCatalog.networkEnabled()) tplCatalog.startPoller();
} catch (e) {
  console.warn('[templates] startup failed:', e.message);
}

/*
 * A2 — threshold alerts. Safe to start unconditionally: with no rules configured the sweep reads an
 * empty table and returns immediately, so an install that never creates one pays a query a minute
 * and changes no behaviour. It is deliberately NOT flag-gated, because unlike the mesh this is an
 * ordinary product feature that happens to have no rules yet.
 */
/*
 * The child half of the mesh: open an uplink per `up` edge and report on a fixed cadence. Gated on
 * MESH_ALLOW_UPLINK, wrapped, and its timer is unref'd — an observer relationship must never be the
 * reason this node fails to boot or refuses to exit (I1).
 */
try {
  const { startMeshUplinks } = require('./services/mesh-uplink');
  meshUplinks = startMeshUplinks(require('./db/database').db, { config: require('./config') });
  // Scale-out C2: deliverCommand reaches a replica-attached screen through this (lib/mesh/command-relay.js).
  global.__meshUplinks = meshUplinks;
  /*
   * Scale-out: the change-log triggers exist only while an up edge carries workspace-replication,
   * and the uplink service maintains them. With the flag OFF that service never runs, so a set left
   * behind by an operator who turned the flag off is dropped here — a stock install must have none,
   * and `test_change_log_triggers_absent_without_replication_grant` checks exactly that.
   */
  if (!require('./config').meshAllowUplink) {
    try { require('./lib/mesh/replication').ensureTriggers(require('./db/database').db, { wanted: false }); } catch (e) { /* best effort */ }
  }
} catch (e) {
  console.warn(`[mesh] uplinks not started: ${e && e.message}`);
}

/*
 * Housekeeping for the mesh tables. Separate from the uplink service and started unconditionally on
 * any node with mesh tables, because a node that has STOPPED reporting still holds everything it
 * mirrored — and that is exactly the node whose retention nobody is watching.
 */
try {
  const { startMeshMaintenance } = require('./services/mesh-maintenance');
  startMeshMaintenance(require('./db/database').db);
} catch (e) {
  console.warn(`[mesh] housekeeping not started: ${e && e.message}`);
}

/*
 * ⚠️ ACTIVITY RETENTION, WHICH WAS WRITTEN AND NEVER SCHEDULED.
 *
 * pruneActivityLog() has existed for a long time with a comment saying "keep 90 days", and nothing
 * anywhere called it — no route, no timer, no startup path. So the table grew for the life of every
 * install while the code described a retention policy it never applied. On a busy estate that is
 * the single fastest-growing table there is: every mutation writes a row.
 *
 * Daily rather than hourly, because a 90-day horizon does not need finer resolution and a delete
 * across the largest table on the box is not something to do more often than it earns. Not at boot,
 * for the same reason the mesh sweep is not: startup is the busiest moment a signage server has.
 * unref'd so it can never hold the process open.
 */
try {
  const { pruneActivityLog } = require('./services/activity');
  const activityPrune = setInterval(() => {
    try {
      const removed = pruneActivityLog();
      if (removed > 0) console.log(`[audit] pruned ${removed} activity row(s) past retention`);
    } catch (e) {
      console.warn(`[audit] retention sweep failed: ${e && e.message}`);
    }
  }, 24 * 60 * 60 * 1000);
  if (typeof activityPrune.unref === 'function') activityPrune.unref();
} catch (e) {
  console.warn(`[audit] retention not scheduled: ${e && e.message}`);
}

/*
 * Curbside pickup: check-ins older than 7 days are deleted (lib/curbside/service.js purgeOld). A
 * location that is used rolls its own day and purges on the way; this daily sweep covers the ones
 * nobody opened. This server's own workspaces only. unref'd, and not at boot.
 */
try {
  const curbsidePrune = setInterval(() => {
    try {
      const removed = require('./lib/curbside/service').purgeOld(require('./db/database').db);
      if (removed > 0) console.log(`[curbside] purged ${removed} check-in(s) older than 7 days`);
    } catch (e) {
      console.warn(`[curbside] purge failed: ${e && e.message}`);
    }
  }, 24 * 60 * 60 * 1000);
  if (typeof curbsidePrune.unref === 'function') curbsidePrune.unref();
} catch (e) {
  console.warn(`[curbside] purge not scheduled: ${e && e.message}`);
}

const { startThresholdAlerts } = require('./services/threshold-alerts');
// ⚠️ Required HERE rather than using a `db` from an outer scope — there isn't one at this point in
// the file. A free reference would have thrown at boot, which is the same shape as the TDZ crash
// that took production down: fine in every test, fatal on the one path that matters.
startThresholdAlerts(require('./db/database').db);


// Start activation-nudge sweep (T+3 onboarding nudge; gated on HOSTED_INSTANCE)
const { startActivationNudge } = require('./services/activationNudge');
startActivationNudge();

// Nightly trial-expiry sweep: lapsed trials -> Free, T-3 + expiry emails (gated on !selfHosted;
// emails additionally on HOSTED_INSTANCE). `io` so a just-blocked screen is told right away.
const { startTrialExpiry } = require('./services/trialExpiry');
const { startDunning } = require('./services/dunning');
startTrialExpiry(io);

startDunning(io);
// #73: agency-upload digest flush (batched draft/published notifications to admins + owner)
const { startAgencyDigest } = require('./services/agency-digest');
startAgencyDigest();
// 3.0 content freshness: the weekly "what is going stale" digest. Daily check at 09:00 UTC, once a
// week per person; does nothing without a mail transport and APP_URL (services/freshness-digest.js).
try { require('./services/freshness-digest').startFreshnessDigest(); } catch (e) { console.warn(`[freshness] digest not scheduled: ${e && e.message}`); }
// The feedback loop's daily run (services/feedback-digest.js): follow-up emails for lapsed trials and
// cancellations (HOSTED_INSTANCE), and the platform admins' feedback + funnel digest. 15:00 UTC.
try { require('./services/feedback-digest').startFeedbackDigest(); } catch (e) { console.warn(`[feedback] daily run not scheduled: ${e && e.message}`); }
// Renewal reminders for comped / PO-billed accounts: 90/60/30/7 days before users.renewal_at, to the
// account with platform admins CC'd (services/renewalReminder.js; hosted-only, no-op without renewal_at set).
try { require('./services/renewalReminder').startRenewalReminder(); } catch (e) { console.warn(`[renewal] reminders not scheduled: ${e && e.message}`); }
// 3.0 complete exports and scheduled organization deletions (lib/trust): resume queued exports,
// expire old archives, carry out deletions whose grace period has passed. Hourly or slower.
try { require('./lib/trust/export').start(); require('./lib/trust/org-deletion').start(); } catch (e) { console.warn(`[trust] background jobs not scheduled: ${e && e.message}`); }
// 3.0 organization imports and whole-server exports (lib/trust/import.js, instance-export.js): a
// restart resumes a pull, a scan or a restore where it stopped.
try { require('./lib/trust/import').start(); require('./lib/trust/instance-export').start(); } catch (e) { console.warn(`[import] background jobs not scheduled: ${e && e.message}`); }

// Off-main-thread WAL checkpointer: disables inline auto-checkpoint on the main connection
// (the ~60s p99 spike = a synchronous fsync-heavy checkpoint on the loop) and runs PASSIVE
// (escalating to TRUNCATE if starved) from a worker thread. Started AFTER the DB is open+migrated.
const { startWalCheckpointer, stopWalCheckpointer } = require('./db/wal-checkpointer');
startWalCheckpointer(require('./db/database').db, config.dbPath);

// Version update indicator: poll GHCR for latest image tag, cache in memory.
// First poll fires after 30s to let the server stabilize.
ghcrCheck.startPolling(config.ghcrCheckIntervalHours, VERSION);

// Graceful shutdown: stop the checkpointer worker (closes its own DB handle) + flush + close.
let _shuttingDown = false;
function gracefulShutdown(sig) {
  // Running stream outputs own an ffmpeg and a browser each: take them down with the server.
  try { require('./lib/stream-out').stopAll().catch(() => {}); } catch (_) { /* never loaded */ }
  if (_shuttingDown) return; _shuttingDown = true;
  console.log(`[shutdown] ${sig} — stopping WAL checkpointer + closing DB`);
  // Meanwhile plugins save what they hold (lib/plugins/registry.js runShutdown, bounded at 3 s).
  Promise.all([
    Promise.resolve(stopWalCheckpointer()).catch(() => {}),
    require('./lib/plugins/registry').runShutdown(3000),
  ]).finally(() => {
    try { require('./lib/status-log-writer').flush(); } catch (_) {}
    try { require('./lib/outbound-ledger').flush(); } catch (_) {}
    try { require('./db/database').db.close(); } catch (_) {}
    process.exit(0);
  });
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Handle provisioning via WebSocket notification
const { db } = require('./db/database');

// Opt-in install statistics — REPORTER side. Sends nothing until an operator says yes; the timer
// is unref'd so it can never hold the process open, and every failure path is silent and local.
// Must sit AFTER the `db` binding above: `const` is hoisted but uninitialised, so calling this
// earlier in the file throws "Cannot access 'db' before initialization" at load.
require('./lib/telemetry').start(db);

const originalProvisionRoute = require('./routes/provisioning');

// #161: device-owner QR provisioning. Returns the AOSP provisioning payload (DPC component + APK
// download URL + signing-cert checksum), a rendered QR data-URL, and the ADB one-liner — so an
// operator can enroll a fresh/factory-reset panel by scanning (tap the setup-wizard welcome 6x) or
// by cable. Checksum = URL-safe base64 SHA-256 of the SIGNING CERT (constant per key; env-overridable
// if you re-sign). Auth-gated (operator only); the DPC component + public APK URL aren't secrets.
const QRCode = require('qrcode');
const { apkSignatureChecksumCached } = require('./lib/apk-signature');
const DEVICE_ADMIN_COMPONENT = 'com.remotedisplay.player/.admin.STDeviceAdminReceiver';
// Fallback only. The checksum is normally COMPUTED from the actual served APK at request time
// (see below) so the QR is always correct for whatever build is on disk; this constant is used
// only when the APK is absent/unparseable. Env override wins over the baked-in default.
const DEVICE_ADMIN_SIGNATURE_CHECKSUM =
  process.env.DEVICE_ADMIN_SIGNATURE_CHECKSUM || 's9ZOWAvn3qFYJxaaR0j41ZttQK1r6_XgaTMcB7rIqqI';
/*
 * GHSA-rvxj 10.1: ⚠️ the origin baked into this QR is the server a factory-fresh panel will enrol
 * against and download its device-owner APK from, so it is built like an emailed link
 * (lib/public-origin.js): APP_URL, else only a PUBLIC_HOSTS / loopback Host (or, self-hosted, the
 * LAN address it was reached on — the same residual risk publicOrigin documents). The raw Host
 * header it used to trust let a request with a forged Host get a QR that enrols panels elsewhere.
 * And it needs write access to the workspace: the dashboard offers it from Add Display, which is
 * an editor action (canWrite), so editors keep it; viewers, who cannot add a display, do not.
 */
app.get('/api/provision/device-owner-qr', requireAuth, require('./lib/permissions').requireWorkspaceWrite, async (req, res) => {
  try {
    const base = trimTrailing(require('./lib/public-origin').publicOrigin(req), '/');
    const apkUrl = `${base}/download/apk`;
    // Derive the signature checksum from the APK the device will actually download, so it can
    // never drift from the served build. Fall back to the configured constant if the APK isn't
    // present/parseable (in which case the QR would also be pointing at a missing download).
    const apk = apkCache.get();
    let checksum = DEVICE_ADMIN_SIGNATURE_CHECKSUM;
    let checksumSource = 'fallback';
    if (apk.exists && apk.path) {
      const computed = await apkSignatureChecksumCached(apk.path, apk.mtime);
      if (computed) { checksum = computed; checksumSource = 'apk'; }
    }
    const payload = {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': DEVICE_ADMIN_COMPONENT,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': apkUrl,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': checksum,
      'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
      // Delivered to the player after enrollment so it self-configures the server URL (operator just
      // reads the pairing code — no typing). Purely optional on the client: a build that ignores it,
      // or a plain install, is unaffected.
      'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': { server_url: base },
    };
    const qr = await QRCode.toDataURL(JSON.stringify(payload), { errorCorrectionLevel: 'M', margin: 2, width: 360 });
    res.json({
      component: DEVICE_ADMIN_COMPONENT,
      apk_url: apkUrl,
      signature_checksum: checksum,
      checksum_source: checksumSource,   // 'apk' = computed from the served build; 'fallback' = constant
      apk_present: !!apk.exists,
      payload,
      qr_data_url: qr,
      adb_command: `adb shell dpm set-device-owner ${DEVICE_ADMIN_COMPONENT}`,
    });
  } catch (e) {
    res.status(500).json({ error: 'Failed to generate provisioning QR', detail: e.message });
  }
});

/*
 * #962: the pairing-screen QR as a PNG, for a player that cannot draw the module rows it is sent in
 * device:registered (Roku). Unauthenticated, because an unpaired screen has no credential, and that
 * is safe for the same reason the screen is: the image says only what the screen already shows in
 * large type (its code) plus this server's public address. The code is NEVER looked up, so the
 * answer is identical for a code that exists and one that does not: no oracle for guessing. Strict
 * format check, no caller-chosen text in the QR, and a per-IP limit so it is not a free CPU sink.
 */
app.get('/api/pair-qr.png', rateLimit(60000, 30), async (req, res) => {
  const pairLink = require('./lib/pair-link');
  if (pairLink.isHidden()) return res.status(404).json({ error: 'Not found' });
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!pairLink.isValidCode(code)) return res.status(400).json({ error: 'code must be 6 digits' });
  const url = pairLink.pairUrl(code, require('./lib/public-origin').publicOrigin(req));
  if (!url) return res.status(404).json({ error: 'This server has no public address to link to (set APP_URL).' });
  try {
    const png = await QRCode.toBuffer(url, { errorCorrectionLevel: 'M', margin: 4, width: 360, type: 'png' });
    res.set('Cache-Control', 'no-store');
    res.type('png').send(png);
  } catch (e) {
    res.status(500).json({ error: 'Failed to draw the QR code' });
  }
});

// Override provision to also notify device via WS
const { checkDeviceLimit } = require('./middleware/subscription');
const pairLockout = require('./lib/pair-lockout');
/*
 * #313 — create a display that has no player yet, and hand back the URL that will become one.
 *
 * ⚠️ WHY THIS EXISTS ALONGSIDE PAIRING RATHER THAN REPLACING ANY OF IT. Ordinary pairing starts at
 * the screen: the player shows a code, the operator types it. That is the right way round when the
 * player can remember what it learned. A vMix browser input cannot — it deletes its whole profile
 * when vMix closes — so pairing it the normal way works exactly once, and every restart afterwards
 * asks for a new code. The operator needs the URL BEFORE the player first runs, which means the
 * display has to exist before the player does.
 *
 * So this is the inversion, and only for that case: the dashboard creates the row and mints the
 * enrolment key, and the player adopts that identity when it starts. Nothing about the existing
 * pairing path changes; a display made this way is an ordinary display in every other respect.
 *
 * Same guards as pairing: authenticated, tenanted, and counted against the plan's device limit.
 */
/*
 * #827: both creation routes take an API token as well as a session. bearerAuth binds a token to its
 * workspace (resolveTenancy reads the bound one, never a header), requireScope('full') matches
 * enrol-key, and agency / billing tokens are off that ladder so they are refused. Platform powers are
 * stripped for tokens as everywhere else. Each token-made display is audited with the token's name.
 */
const { requireScope: requireTokenScope } = require('./middleware/apiToken');
const pairTokenLimit = (() => {
  const limit = rateLimit(60000, PAIR_PER_MINUTE, pairLimitRefusal, (req) => 'st-token:' + req.apiToken.id);
  return (req, res, next) => (req.viaToken ? limit(req, res, next) : next());
})();
function auditTokenCreate(req, action, deviceId, deviceName) {
  if (!req.viaToken || !req.apiToken) return;
  try {
    require('./services/activity').logActivity(req.user.id, action,
      `"${deviceName}" via API token ${req.apiToken.prefix}… ("${req.apiToken.name}")`,
      deviceId, getClientIp(req), req.workspaceId || null);
  } catch (e) { console.warn(`[audit] ${action} for ${deviceId}: ${e && e.message}`); }
}

app.post('/api/devices/web-player', bearerAuth, resolveTenancy, require('./lib/resource-scope').scopeGate('/api/devices'), requireTokenScope('full'), checkDeviceLimit, (req, res) => {
  // ⚠️ A read-only member must not create displays (and mint their enrolment keys) in the
  // workspace. Required inline: only this handler is touched, not the module-scope import.
  if (require('./lib/tenancy').denyReadOnly(req, res)) return;
  const { name } = req.body || {};
  if (!req.workspaceId) return res.status(400).json({ error: 'No active workspace' });

  const { v4: uuidv4 } = require('uuid');
  const enrolKey = require('./lib/enrol-key');
  const id = uuidv4();
  const deviceName = (typeof name === 'string' && name.trim())
    ? name.trim()
    : 'Display ' + (db.prepare('SELECT COUNT(*) as count FROM devices WHERE user_id = ?').get(req.user.id).count + 1);

  /*
   * `offline`, not `provisioning`: a provisioning row is an unclaimed screen waiting to be
   * adopted, and the sweep deletes those after 24h (pruneProvisioningDevices). This one is
   * claimed the moment it is made — it is simply a display that has not connected yet, which is
   * indistinguishable from one that is switched off.
   *
   * A device_token is issued now so the row is complete rather than relying on the enrolment path
   * to fill it in, and the settings PIN is minted the same way pairing mints it.
   */
  db.prepare(`INSERT INTO devices (id, name, user_id, workspace_id, status, device_token, settings_pin, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'offline', ?, ?, strftime('%s','now'), strftime('%s','now'))`)
    .run(id, deviceName, req.user.id, req.workspaceId, crypto.randomBytes(32).toString('hex'), sixDigitCode());

  const key = enrolKey.setEnrolKey(db, id);
  console.log(`[enrol] created web-player display ${id} with an enrolment key (user ${req.user.id}${req.viaToken ? ', API token ' + req.apiToken.prefix : ''})`);
  auditTokenCreate(req, 'web_player_created_via_token', id, deviceName);

  const created = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
  /*
   * ⚠️ THE LIST SANITISER, NOT THE DETAIL ONE. This is a broadcast to the whole workspace room —
   * every member with a dashboard open, whatever their role — so it must carry what a LIST carries.
   * stripDeviceSecrets removes only device_token, so the raw row went out still holding the
   * settings PIN, the trigger secret and (since 2.0.1) the enrolment key: a credential that lets its
   * holder become that screen, pushed unasked to every viewer-seat member the moment a web player
   * display is created. The detail page fetches the device when it needs those.
   */
  const createdForBroadcast = require('./lib/device-sanitize').stripDeviceSecretsForList({ ...created });
  // The caller's copy in the Device schema's shape (tags and capabilities as GET /devices/:id gives them).
  const createdForCaller = require('./lib/device-sanitize').deviceForResponse(created, req.viaToken);
  try {
    // Required here rather than at module scope, the same way the pairing route below does it.
    const { workspaceRoom: wsRoom, emitToWorkspace: emitWs } = require('./lib/socket-rooms');
    emitWs(io.of('/dashboard'), wsRoom(req.workspaceId), 'dashboard:device-added', createdForBroadcast);
  } catch (e) { /* the dashboard refreshes anyway; never fail the create over a notification */ }
  // 3.0 funnel (hosted only, once per account; lib/conversion-events.js).
  require('./lib/conversion-events').record(db, { userId: req.user.id, workspaceId: req.workspaceId || null, event: 'first_pair', meta: { via: 'web_player_url' } });

  res.status(201).json({
    success: true,
    device: createdForCaller,
    enrol_key: key,
    player_url: enrolKey.playerUrl(`${req.protocol}://${req.get('host')}`, key),
    // GHSA-rvxj 2.2: said, not refused — LAN installs over HTTP are supported.
    ...(enrolKey.cleartextWarning(req) ? { warning: enrolKey.cleartextWarning(req) } : {}),
  });
});

app.post('/api/provision/pair', bearerAuth, resolveTenancy, require('./lib/resource-scope').scopeGate('/api/provision'), requireTokenScope('full'), pairTokenLimit, checkDeviceLimit, (req, res) => {
  // ⚠️ A read-only member must not claim screens into the workspace. Checked before the lockout
  // bookkeeping so a viewer's attempts neither pair nor burn the IP's guess budget.
  if (require('./lib/tenancy').denyReadOnly(req, res)) return;
  // #87: lock out an IP after repeated failed pairing-code guesses (brute-force defense
  // beyond the per-minute rate-limit on /api/provision).
  // #827: a token's failures count against its OWNER (every token they hold), not the IP it calls from.
  // A dashboard session counts against BOTH the account and the client network (IPv6 folded to its
  // /64): keyed on the exact IP alone, rotating through one's own /64 bought a fresh budget per
  // address. lib/pair-lockout.js keysFor() says why each bucket is there.
  const lockKeys = pairLockout.keysFor(req.viaToken ? { userId: req.user.id } : { userId: req.user.id, ip: getClientIp(req) });
  if (pairLockout.isLockedAny(lockKeys)) {
    // QA verify6-2: the same answer as the per-minute limit, with the real wait (seconds left on the
    // lockout) in retry_after, Retry-After and the words, so the dashboard can show it.
    return pairLimitRefusal(req, res, pairLockout.lockedForSec(lockKeys) || 1);
  }
  const { name } = req.body;
  // A JSON number is normalised to its string once, here, so the check and the lookup see the
  // same value (the socket door does the same). Binding the raw number made SQLite compare the
  // TEXT column against '700000.0': never a match, and each try counted as a failed guess.
  const pairing_code = typeof req.body.pairing_code === 'number' && Number.isInteger(req.body.pairing_code)
    ? String(req.body.pairing_code) : req.body.pairing_code;
  if (!pairing_code) return res.status(400).json({ error: 'pairing_code required' });
  // Six digits or nothing (lib/numeric-code isPairingCode): no lookup, no lockout count for a
  // value that can never be a code.
  if (!require('./lib/numeric-code').isPairingCode(pairing_code)) {
    return res.status(400).json({ error: 'pairing_code must be six digits' });
  }
  // Phase 2.2a: pair into the caller's current workspace. Refusing on no
  // context prevents the regression window where a newly-paired device
  // would have workspace_id NULL and be invisible to workspace-filtered lists.
  if (!req.workspaceId) return res.status(403).json({ error: 'No workspace context. Switch to a workspace before pairing.' });

  // QA verify-2: the new player can take the place of a screen a workspace import created
  // (lib/import-adopt.js). Checked before the code, so a wrong id costs no guess.
  const importAdopt = require('./lib/import-adopt');
  let waiting = null;
  if (req.body.replaces_device_id !== undefined && req.body.replaces_device_id !== null && req.body.replaces_device_id !== '') {
    waiting = db.prepare('SELECT * FROM devices WHERE id = ?').get(String(req.body.replaces_device_id));
    if (!waiting || waiting.workspace_id !== req.workspaceId) return res.status(404).json({ error: 'No screen waiting for a player with that id in this workspace.', code: 'NOT_WAITING' });
    // QA pass 7: an OFFLINE screen that had a player can be replaced too (a dead panel), which
    // removes the old screen, so the caller confirms it (confirm_replace: true).
    if (importAdopt.isReplaceableOffline(waiting)) {
      if (req.body.confirm_replace !== true) {
        return res.status(409).json({ error: `"${waiting.name}" had a player of its own. Replacing it moves its configuration onto the new player and removes it; send confirm_replace: true to go ahead.`, code: 'CONFIRM_REPLACE' });
      }
    } else if (!importAdopt.isWaitingForPlayer(waiting)) {
      return res.status(409).json({ error: `"${waiting.name}" already has a player and is not offline.`, code: 'NOT_WAITING' });
    }
  }

  const device = db.prepare('SELECT * FROM devices WHERE pairing_code = ?').get(pairing_code);
  // #87: an UNKNOWN code is a brute-force guess - count it toward the per-IP lockout. A screen that
  // is waiting for a player (an import placeholder from before verify-2 still held a code) is no
  // player to claim: answered the same as an unknown code.
  if (!device || importAdopt.isWaitingForPlayer(device)) {
    pairLockout.recordFailureAll(lockKeys);
    return res.status(404).json({ error: 'No device found with that pairing code' });
  }
  // An EXPIRED code is a legitimate-but-stale code (a slow rollout, not an attack), so it
  // does NOT count toward the lockout - it just asks the display to regenerate. This keeps
  // a bulk rollout from one office/NAT IP from locking itself out on expired codes.
  // Expiry is keyed on LIVENESS, not on when the row was first created.
  //
  // devices.created_at is written once, at the device's first registration, and the row is
  // never recreated: a player persists its device_id and its pairing code and re-registers
  // with them forever. Keying expiry on created_at therefore made a screen permanently
  // unclaimable 15 minutes after first boot, while it kept heartbeating and kept showing
  // the code — and "restart the display to get a new code" could not help, because a
  // restart reuses the stored identity and produces the same code. Seen in production on a
  // web player whose row was 4 days old, still online, unpairable for all but its first 15
  // minutes.
  //
  // last_heartbeat answers the question the operator actually cares about: is this screen
  // still there showing me this code? A device that has gone away for longer than the TTL
  // still expires, which is what the expiry is for. Fall back to created_at for a row that
  // has never checked in.
  //
  // Trade-off, deliberately taken: a code stays claimable while its screen is connected,
  // rather than for a fixed 15 minutes. That is the behaviour the product implies (the code
  // is displayed on the screen the whole time), and guessing is bounded by lib/pair-lockout
  // (5 failures per IP per 15 min) plus the per-minute route limit, not by this TTL.
  const lastSeen = device.last_heartbeat || device.created_at;
  if (pairLockout.isCodeExpired(lastSeen)) {
    return res.status(410).json({ error: pairLockout.CODE_EXPIRED_MESSAGE });
  }
  pairLockout.noteSuccessAll(lockKeys); // forgives one earlier typo, never the whole count (lib/pair-lockout.js)

  // One free trial per screen (lib/trial-screens.js): a trialing account claiming the third screen
  // that another, unpaid trial already used is refused. Hosted only; paying / Free accounts never.
  // Only the DECISION is inside the try: a fault there skips the check (never blocks a pairing),
  // but a refusal, once decided, is always returned.
  let claimPlan = null;
  let refused = null;
  const sub = require('./middleware/subscription');
  if (!config.selfHosted) {
    try {
      claimPlan = sub.getUserPlan(req.user.id);
      const verdict = require('./lib/trial-screens').checkTrialScreen(db,
        { userId: req.user.id, workspaceId: req.workspaceId || null, deviceId: device.id, plan: claimPlan });
      if (!verdict.allowed) refused = verdict;
    } catch (e) { console.warn(`[trial-screens] check skipped for ${device.id}: ${e && e.message}`); }
  }
  if (refused) {
    sub.noteLimitHit(req, 'TRIAL_SCREEN_USED', { reused: refused.reused });
    console.warn(`[trial-screens] refused pair of ${device.id} by ${req.user.id}: screen used by an earlier unpaid trial (${refused.priorUserId}, ${refused.reused} re-used)`);
    let suggested = null;
    try { suggested = sub.suggestPlan(null, { devices: sub.getUserDeviceCount(req.user.id) + 1 }); } catch { /* the prompt falls back to the plans page */ }
    return res.status(403).json({
      error: 'This screen has already been used with a free trial on another account. Choose a plan to add it.',
      code: 'TRIAL_SCREEN_USED',
      plan: claimPlan && claimPlan.plan_name,
      // Any plan with room, the trial's own plan included: buying it is exactly the way out.
      suggested_plan: suggested,
    });
  }

  const deviceName = name || 'Display ' + (db.prepare('SELECT COUNT(*) as count FROM devices WHERE user_id = ?').get(req.user.id).count + 1);
  // Generate a random 6-digit PIN for the hidden settings menu — each device gets a
  // unique PIN provisioned by the server (never a hardcoded default). CSPRNG-backed
  // (lib/numeric-code): this PIN gates the on-device settings menu and is observable in
  // device API responses, so Math.random's recoverable state would let one tenant predict
  // another's.
  const settingsPin = sixDigitCode();
  // ⚠️ AUDIT F07: a row arriving in a workspace it did not come from carries NO tenant-scoped
  // assignment across. The claim used to leave playlist_id/layout_id/default_content_id/team_id
  // untouched, and the #150 restore had already written the PREVIOUS tenant's values onto the
  // workspace-less provisioning row — device_resolved_playlist falls back to d.playlist_id and
  // the payload builder loads it with no workspace check, so tenant B's screen played tenant A's
  // content. Cleared whenever the row's workspace differs from the claiming one (a provisioning
  // row's is always NULL); the same-workspace restore below puts back what genuinely belongs here.
  const crossWorkspace = device.workspace_id !== req.workspaceId;
  const claimRow = () => db.prepare(`UPDATE devices SET pairing_code = NULL, name = ?, user_id = ?, workspace_id = ?, status = 'online', settings_pin = ?,
                ${crossWorkspace ? 'playlist_id = NULL, layout_id = NULL, default_content_id = NULL, team_id = NULL,' : ''}
                updated_at = strftime('%s','now') WHERE id = ?`)
    .run(deviceName, req.user.id, req.workspaceId, settingsPin, device.id);
  /*
   * QA verify-2: taking the place of an imported screen is the claim and the move of its whole
   * configuration in ONE transaction, so a refusal (head office, a wall and a group at once) leaves
   * the player unclaimed and the placeholder as it was, and the answer says why.
   */
  let adopted = null;
  if (waiting) {
    const corpGuard = require('./lib/corporate/guard');
    try {
      adopted = corpGuard.guarded(req, res, () => db.transaction(() => {
        claimRow();
        const out = importAdopt.adopt(db, req, waiting.id, device.id, { replaceOffline: req.body.confirm_replace === true });
        if (name) db.prepare('UPDATE devices SET name = ? WHERE id = ?').run(name, device.id);
        return out;
      })());
    } catch (e) {
      if (e && e.name === 'ConfigCopyRefusal') return res.status(e.status).json({ error: e.message, code: e.code });
      throw e;
    }
    if (!adopted) return;   // a corporate refusal, already answered
  } else {
    claimRow();
  }

  // Link fingerprint to user
  db.prepare("UPDATE device_fingerprints SET user_id = ?, device_id = ? WHERE device_id = ?")
    .run(req.user.id, device.id, device.id);
  // One free trial per screen: a screen paired during a trial is now burned for other accounts.
  if (claimPlan) {
    try { require('./lib/trial-screens').recordTrialScreen(db, { userId: req.user.id, workspaceId: req.workspaceId, deviceId: device.id, plan: claimPlan }); }
    catch (e) { console.warn(`[trial-screens] record failed for ${device.id}: ${e && e.message}`); }
  }

  // #150 settings restore — ⚠️ AUDIT F07: runs HERE, after workspace_id is set, not at
  // provisioning time where the row had no workspace and the guard was a no-op. applyToDevice
  // applies the snapshot only if it was taken in THIS workspace; a second-hand panel claimed
  // elsewhere gets nothing of its previous owner's. An operator-typed name beats the restored one;
  // the restored name beats the auto-generated "Display N".
  let pairedName = adopted ? db.prepare('SELECT name FROM devices WHERE id = ?').get(device.id).name : deviceName;
  // Adopting, the imported screen's configuration is what this player was paired to take on, so
  // the panel's old saved settings are not restored over it.
  if (!adopted) try {
    const restored = require('./lib/device-settings').restoreOnClaim(device.id);
    if (restored) {
      if (name) db.prepare('UPDATE devices SET name = ? WHERE id = ?').run(name, device.id);
      else if (restored.device_name) pairedName = restored.device_name;
      console.log(`[#150] restored saved settings for re-paired device ${device.id}`);
    }
  } catch (e) { console.warn(`[#150] settings restore failed for ${device.id}: ${e.message}`); }

  // Join any dynamic group whose rules this screen matches, before it asks for its first playlist.
  require('./lib/device-group-rules').reconcileDeviceAsSystem(db, null, device.id);

  // Notify the device via WebSocket — or, scale-out C2, through the replica it is attached to.
  const pairedMsg = { device_id: device.id, name: pairedName, settings_pin: settingsPin,
    brand: require('./lib/branding').playerBrandForDevice(require('./db/database').db, device.id) };   // #674
  const pairedRoom = deviceNs.adapter.rooms.get(device.id);
  if (pairedRoom && pairedRoom.size > 0) {
    deviceNs.to(device.id).emit('device:paired', pairedMsg);
    require('./lib/content-signing').confirmPin(device.id, settingsPin, (p) => deviceNs.to(device.id).emit('device:settings-pin', p));
    // 3.0.1: the card's preview is the pairing code until somebody asks for a screenshot. Ask once
    // the screen has drawn its content (lib/preview-refresh.js; bounded, never fatal).
    try { require('./lib/preview-refresh').noteChange(device.id); } catch (e) { /* best effort */ }
  } else if (device.attached_node_id) { try { require('./lib/mesh/command-relay').relayToAttached(db, device.id, 'device:paired', pairedMsg); } catch (e) { /* the screen learns on its next register */ } }

  // Time zone fallback: a display still on its image's default zone (Pi OS ships Europe/London)
  // gets the pairing admin's browser zone, when it can set its own (system.time: the native
  // players). Only for a LAN server's sake — on screentinker.com the installer already asked
  // /api/public/timezone. Never blocks the pairing; an override or a chosen zone is left alone.
  try {
    const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(device.id);
    const tz = require('./lib/device-timezone').pairingTimezone(row, req.body && req.body.browser_timezone);
    if (tz) {
      const r = require('./lib/device-command').deliverCommand(deviceNs, row, 'set_timezone', { timezone: tz });
      console.log(`[pair] ${device.id}: time zone ${row.reported_timezone || '(none)'} → ${tz} from the pairing browser (${r.status})`);
    }
  } catch (e) { console.warn(`[pair] time zone fallback failed for ${device.id}: ${e.message}`); }

  const updated = db.prepare('SELECT * FROM devices WHERE id = ?').get(device.id);
  auditTokenCreate(req, 'device_paired_via_token', device.id, updated.name || pairedName);
  // The broadcast reaches every dashboard in the workspace, read-only members included, so it gets
  // the list-sanitised copy (as the web-player route above does). The caller's own response keeps
  // the PIN: the person pairing has to be able to write it on the panel.
  const updatedForBroadcast = require('./lib/device-sanitize').stripDeviceSecretsForList({ ...updated });
  require('./lib/device-sanitize').stripDeviceSecrets(updated); // never leak device_token to clients
  require('./lib/device-sanitize').stripSecretsForTokens(updated, req.viaToken);
  // Phase 2.3: scope to the workspace the device was just claimed into.
  const { workspaceRoom, emitToWorkspace } = require('./lib/socket-rooms');
  emitToWorkspace(dashboardNs, workspaceRoom(updated.workspace_id), 'dashboard:device-added', updatedForBroadcast);
  if (adopted) {
    emitToWorkspace(dashboardNs, workspaceRoom(updated.workspace_id), 'dashboard:device-removed', { device_id: adopted.replaced.id });
    // The wall and sync-group peers' payloads name their members: push them, as a swap does.
    try { require('./lib/device-config-copy').notify(io, db, adopted.audience, [device.id]); } catch (e) { console.warn(`[pair] adopt push failed: ${e && e.message}`); }
    try { require('./lib/audit').auditFromReq(req, adopted.replaced.had_player ? 'device.replaced' : 'device.import_adopted', { workspace_id: updated.workspace_id, device_id: device.id, replaced_device_id: adopted.replaced.id, replaced_name: adopted.replaced.name }); } catch (_) { /* never block a pairing */ }
    // A replaced screen's old player, should it ever come back, is told its screen is gone (as a delete does).
    if (adopted.replaced.had_player) deviceNs.to(adopted.replaced.id).emit('device:unpaired', { reason: 'deleted' });
  }
  // 3.0 funnel (hosted only, once per account; lib/conversion-events.js).
  require('./lib/conversion-events').record(db, { userId: req.user.id, workspaceId: updated.workspace_id || null, event: 'first_pair', meta: { via: 'code' } });

  // The Device schema's shape, as GET /api/devices/:id: tags a list, the resolved capability set.
  res.json({ ...updated, tags: require('./lib/content-tags').parseTags(updated.tags), capabilities: require('./lib/player-capabilities').capabilitiesFor(updated),
    ...(adopted ? { replaced_device_id: adopted.replaced.id, replaced_had_player: !!adopted.replaced.had_player } : {}) });
});

// #146 Item C/E: OTA update-check log — COALESCED (one summarized line per reason per
// window) so a poll flood can't turn synchronous stdout writes into a loop hog. Never
// keys on IP for any decision (SNAT).
const logCoalescer = require('./lib/log-coalescer');
function logOtaCheck(deviceId, client, latest, available, reason) {
  logCoalescer.record(`ota-check:${reason}:${available}`, `[ota] update check: latest=${latest} update_available=${available} reason=${reason}`);
}

// #146 Item C: GLOBAL download admission (lib/ota-download-guard) — concurrency + rate
// caps + critical-band shed, NEVER per-IP (SNAT). Single bounded rolling state.
const otaDownloadGuard = require('./lib/ota-download-guard');
const otaDownloadState = otaDownloadGuard.prodState();   // #146 P3.8: shared singleton so /api/status can read stats

/*
 * What a downloaded APK is called on the recipient's disk.
 *
 * ⚠️ THIS IS A COMMERCIAL LEAK, not a cosmetic one (#292). Partners resell this platform under
 * their own brand; a file that saves as "ScreenTinker.apk" tells their customer exactly what the
 * upstream product is and where to get it directly.
 *
 * Resolved by DOMAIN rather than by workspace, because /download/apk is unauthenticated — there is
 * no token and so no workspace to read. A reseller serves from their own hostname, which is exactly
 * what resolveBranding keys on, and anything unrecognised falls back to the platform default.
 *
 * ⚠️ SANITISED TO A WHITELIST, not merely escaped. brand_name is operator-supplied text landing in a
 * response header: a quote or a newline in it would let the value break out of the header and inject
 * another one. Only characters that are safe in both a filename and a header survive.
 */
function apkDownloadName(req) {
  let brand = 'ScreenTinker';
  try {
    // ⚠️ Required HERE, matching the other call sites in this file — it is not a module-scope
    // import. Referencing it as a free variable throws a ReferenceError that this very try/catch
    // would swallow, leaving the download named "ScreenTinker.apk" forever with nothing logged:
    // a feature that looks implemented and silently does nothing.
    const { resolveBranding } = require('./lib/branding');
    const row = resolveBranding(db, { domain: (req.hostname || '').toString() });
    if (row && row.brand_name) brand = row.brand_name;
  } catch (e) { /* branding is best-effort; the download matters more */ }
  return require('./lib/brand-filename').brandToFilenameStem(brand) + '.apk';
}

// ---- /download -------------------------------------------------------------------------------
// The human-facing index of every player THIS instance can hand out. The guides link here instead
// of at the GitHub releases page: an operator has no reason to have a GitHub account, and the
// BrightSign archive has the server URL stamped into its bytes, so a release asset would point a
// freshly imaged player at screentinker.com instead of at the instance the operator runs.
//
// Deliberately noindex (lib/download-index.js sets the meta tag): the marketing guides are the
// pages that should rank, and a self-hosted instance's download index has no business in a search
// result. The page is public because a player is installed before anyone signs in.
const downloadIndex = require('./lib/download-index');

app.get(['/download', '/download/'], (req, res) => {
  const base = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(downloadIndex.renderPage({
    apk: apkCache.get(),
    ipk: ipkCache.get(),
    ipkLocal: ipkCache.getLocal(),
    wgt: wgtCache.get(),
    brightsign: { exists: bsPackage.available(), version: bsPackage.version() },
    deb: debCache.get(),
    exe: winCache.get(),
    dmg: macCache.get(),
  }, base));
});

// A name an operator can read out over the phone, for the archive the BrightSign guide names.
// Same helper as /api/brightsign/package/download, so the bytes and the checksum cannot diverge
// between the two URLs — the one mistake that turns a package update into a download loop.
app.get('/download/autorun.zip', async (req, res) => {
  const pkg = await bsPackage.getPackage(bsPackage.packageServerUrl(req));
  if (!pkg) return res.status(404).type('text/plain').send('package unavailable');
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Length', String(pkg.size));
  res.setHeader('Content-Disposition', 'attachment; filename="autorun.zip"');
  res.setHeader('X-Package-Sha256', pkg.sha256);
  res.setHeader('Cache-Control', 'no-cache');
  res.send(pkg.buffer);
});

app.get('/download/apk', (req, res) => {
  // Serve the slot the check advertised. If these disagree the client is handed bytes whose
  // size does not match apk_size, which is how an OTA loop starts — so both sides resolve
  // the channel the same way, and both fall back to stable identically.
  const apk = apkCache.forChannel(req.query.channel === 'beta' ? 'beta' : 'stable', apkCache.get().version || VERSION);
  if (!apk.exists) {
    return res.status(404).send(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>APK Not Available</title><style>body{font-family:-apple-system,system-ui,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0}div{text-align:center;max-width:480px;padding:32px 24px}h1{color:#f87171;font-size:22px;margin:0 0 8px}p{line-height:1.6;color:#94a3b8;font-size:14px;margin:0 0 20px}code{background:#1e293b;padding:2px 6px;border-radius:4px;font-size:13px}a{color:#3b82f6;text-decoration:none}a:hover{text-decoration:underline}.btn{display:inline-block;background:#2563eb;color:#fff;padding:10px 20px;border-radius:6px;font-size:14px;font-weight:500;text-decoration:none;margin-bottom:24px}.btn:hover{background:#1d4ed8;text-decoration:none}.muted{font-size:12px;color:#64748b}</style></head><body><div><h1>APK Not Available</h1><p>This server does not hold an Android APK yet.</p><a class="btn" href="/download">See the players this server offers</a><p class="muted">Self-hosting? Release Docker images include the APK; on an older image or a source install, put a built APK at <code>/data/ScreenTinker.apk</code> to serve it from this instance. Or use the <a href="/player">web player</a> instead.</p></div></body></html>`);
  }

  const verdict = otaDownloadGuard.admit(otaDownloadState, getBand());
  if (verdict.summary) {
    console.log(`[ota] downloads last ${Math.round(config.otaDownloadWindowMs / 1000)}s: ${verdict.summary.served} served, ${verdict.summary.shed} shed (in-flight ${verdict.summary.inFlight})`);
  }
  if (!verdict.allow) {
    res.setHeader('Retry-After', String(verdict.retryAfter));
    return res.status(verdict.status).json({ error: 'download capacity reached, retry shortly', retry_after: verdict.retryAfter });
  }

  let released = false;
  const release = () => { if (released) return; released = true; otaDownloadGuard.release(otaDownloadState); };
  res.on('finish', release); res.on('close', release);
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="${apkDownloadName(req)}"`);
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(apk.path, (err) => { if (err) release(); });
});

// ==================== Tizen SSSP URL-Launcher install ====================
// One-URL native install for Samsung signage panels (SSSP), the same flow Fusion/OptiSigns
// use: on the panel, enter this server's /tizen URL under URL Launcher / Custom App. The panel
// fetches /tizen/sssp_config.xml, reads the version + size, downloads /tizen/ScreenTinker.wgt,
// and installs it as a native app (auto-updating when <ver> bumps on the next release).
//
// The served .wgt must be signed with a Samsung PARTNER distributor certificate to install on
// retail/commercial panels — mount the signed build at /data/ScreenTinker.wgt. A dev-mode panel
// accepts a self-signed build. See tizen/README.md.
function tizenNotAvailable(res) {
  return res.status(404).send('<!DOCTYPE html><html><head><title>Tizen Player Not Available</title>'
    + '<style>body{font-family:-apple-system,system-ui,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0}div{text-align:center;max-width:520px;padding:24px}h1{color:#f87171;font-size:24px}code{background:#1e293b;padding:2px 8px;border-radius:4px;font-size:14px}p{line-height:1.6;color:#94a3b8}</style></head>'
    + '<body><div><h1>Tizen App Not Available</h1><p>No signed <code>ScreenTinker.wgt</code> is hosted on this instance. Mount one at <code>/data/ScreenTinker.wgt</code>, or open the web player in the panel’s Web Browser app: <a href="/player" style="color:#3b82f6">/player</a>. URL Launcher cannot open <code>/player</code> itself; it only installs a signed app.</p></div></body></html>');
}

// The manifest the panel fetches. Dynamic so <size> always matches the exact bytes we serve.
app.get('/tizen/sssp_config.xml', (req, res) => {
  const wgt = wgtCache.get();
  if (!wgt.exists) return tizenNotAvailable(res);
  res.setHeader('Content-Type', 'text/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(wgtCache.ssspConfigXml(wgt));
});

// The widget package. Named <widgetname>.wgt from the manifest so the panel resolves it here.
app.get('/tizen/ScreenTinker.wgt', (req, res) => {
  const wgt = wgtCache.get();
  if (!wgt.exists) return tizenNotAvailable(res);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="ScreenTinker.wgt"');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(wgt.path);
});

// ==================== Samsung SSSP3 (Orsay) native install ====================
// The legacy SSSP3 platform (pre-Tizen WebKit build) has no web-page launcher; it
// polls an entered URL for sssp_config.xml, downloads the named package and runs it
// from local storage. Our player package source lives in samsung-sssp3/ (build it
// with samsung-sssp3/build-sssp3.sh). Deployables are resolved like the Tizen .wgt:
// an operator mount /data/ScreenTinkerSSSP3.zip, a repo-root drop, then the local
// dev build. The manifest unit is BYTES on this platform (not the Tizen kilobytes).
const sssp3Cache = require('./lib/sssp3-package-cache');

function sssp3NotAvailable(res) {
  return res.status(404).send('<!DOCTYPE html><html><head><title>SSSP3 Player Not Available</title>'
    + '<style>body{font-family:-apple-system,system-ui,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0}div{text-align:center;max-width:520px;padding:24px}h1{color:#f87171;font-size:24px}code{background:#1e293b;padding:2px 8px;border-radius:4px;font-size:14px}p{line-height:1.6;color:#94a3b8}</style></head>'
    + '<body><div><h1>SSSP3 Player Not Available</h1><p>No ready <code>ScreenTinkerSSSP3.zip</code> is hosted on this instance. Build it with <code>samsung-sssp3/build-sssp3.sh</code>; for an externally mounted ZIP, also set matching integer <code>SSSP3_WGT_VER</code>.</p></div></body></html>');
}

app.get('/sssp3/sssp_config.xml', (req, res) => {
  const pkg = sssp3Cache.get();
  if (!pkg.exists) return sssp3NotAvailable(res);
  res.setHeader('Content-Type', 'text/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(sssp3Cache.sssp3ConfigXml(pkg));
});

app.get('/sssp3/ScreenTinkerSSSP3.zip', (req, res) => {
  const pkg = sssp3Cache.get();
  if (!pkg.exists) return sssp3NotAvailable(res);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(pkg.path);
});

// Human-facing landing (a panel appends /sssp_config.xml itself, so it never lands here).
app.get(['/sssp3', '/sssp3/'], (req, res) => {
  const pkg = sssp3Cache.get();
  const base = '/sssp3';
  if (!pkg.exists) return sssp3NotAvailable(res);
  res.setHeader('Cache-Control', 'no-cache');
  res.type('text/plain').send(
    'ScreenTinker SSSP3 native player\n'
    + `version: ${pkg.version} (integer, installs move upward)\n`
    + `bytes: ${pkg.size}\n`
    + `manifest: ${base}/sssp_config.xml\n`
    + `package: ${base}/ScreenTinkerSSSP3.zip\n`
    + 'On the panel enter this URL under URL Launcher: '
    + `<entry-host>${base}</entry-host>`
  );
});

sssp3Cache.start();

// ---- LG webOS Signage ------------------------------------------------------------------------
// The shell app (webos/) is installed from USB or an SI server and then keeps itself current
// against these two routes: version.json says what is published, the .ipk is what it installs.
// No signature is involved, so the CI-built artifact is normally the one served.
function webosNotAvailable(res) {
  return res.status(404).send('<!DOCTYPE html><html><head><title>webOS Player Not Available</title>'
    + '<style>body{font-family:-apple-system,system-ui,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0}div{text-align:center;max-width:520px;padding:24px}h1{color:#f87171;font-size:24px}code{background:#1e293b;padding:2px 8px;border-radius:4px;font-size:14px}p{line-height:1.6;color:#94a3b8}</style></head>'
    + '<body><div><h1>webOS App Not Available</h1><p>No <code>ScreenTinker.ipk</code> is hosted on this instance. Mount one at <code>/data/ScreenTinker.ipk</code> or build it with <code>webos/build-ipk.sh</code>. The panel\u2019s browser can run the web player meanwhile: <a href="/player" style="color:#3b82f6">/player</a>.</p></div></body></html>');
}

app.get('/webos/version.json', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  // The installed shell runs from file:// and polls this cross-origin, so without this header the
  // browser refuses the response and the panel never learns an update exists. Public metadata.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json(ipkCache.versionJson());
});

function sendIpk(res, ipk, file) {
  if (!ipk.exists) return webosNotAvailable(res);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(ipk.path);
}

app.get('/webos/ScreenTinker.ipk', (req, res) => sendIpk(res, ipkCache.get(), ipkCache.FILE));
// The same app under the id a panel in Local application launch mode installs (lib/ipk-cache.js).
app.get('/webos/com.lg.app.signage.ipk', (req, res) => sendIpk(res, ipkCache.getLocal(), ipkCache.LOCAL_FILE));

app.get(['/webos', '/webos/'], (req, res) => {
  const ipk = ipkCache.get();
  const local = ipkCache.getLocal();
  // Escaped: with APP_URL unset the address comes from the Host header, which this page prints.
  const base = escapeHtmlText(process.env.APP_URL || `${req.protocol}://${req.get('host')}`);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send('<!DOCTYPE html><html><head><meta charset="utf-8"><title>ScreenTinker on LG webOS Signage</title>'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<style>body{font-family:-apple-system,system-ui,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:40px 20px;line-height:1.6}'
    + '.w{max-width:640px;margin:0 auto}h1{color:#34d399}code{background:#1e293b;padding:2px 8px;border-radius:4px;font-size:14px}'
    + 'ol{padding-left:20px}li{margin:8px 0}.mut{color:#94a3b8;font-size:14px}.pill{display:inline-block;background:#1e293b;border-radius:20px;padding:4px 12px;font-size:13px;color:#94a3b8}a{color:#3b82f6}</style></head>'
    + '<body><div class="w"><h1>ScreenTinker \u2014 LG webOS Signage</h1>'
    + (ipk.exists ? `<p class="pill">Ready \u00b7 v${ipk.version} \u00b7 ${(ipk.size / 1024 / 1024).toFixed(2)} MB</p>` : '<p class="pill">No .ipk hosted yet</p>')
    + (local.exists
      ? `<h2>USB, Local application mode</h2><p>Download <a href="${base}/webos/com.lg.app.signage.ipk">com.lg.app.signage.ipk</a>. Keep that file name: the panel installs nothing else.</p>`
        + '<ol><li>On a FAT32 USB stick, make a folder named <code>application</code> at the root and put the file in it.</li>'
        + '<li>On the panel, open <b>Server Settings</b>: set <b>Application Launch Mode</b> to <b>Local</b> and the application type to <b>IPK</b>, then run <b>Local Application Upgrade</b> from <b>USB</b>.</li>'
        + '<li>Restart the panel when the upgrade finishes.</li></ol>'
        /*
         * ⚠️ AN SI SERVER IN LOCAL MODE INSTALLS THIS FILE, NOT ScreenTinker.ipk. A panel in Local
         * launch mode upgrades its one Local app (id com.lg.app.signage) from the address given, and
         * refuses a package with another id ("failed to upgrade IPK"). This page used to send SI
         * server installs to ScreenTinker.ipk. With Fully Qualified Domain Name on, the address is
         * the file itself; give the https:// one, since the plain http address answers with a
         * redirect that a panel's downloader may not follow.
         */
        + `<h2>SI server, Local application mode</h2><p>The panel downloads the file itself from this server. In <b>Server Settings → SI Server Settings</b>:</p>`
        + '<ol><li><b>Application Launch Mode</b>: <b>Local</b>. <b>Application Type</b>: <b>IPK</b>.</li>'
        + `<li><b>Fully Qualified Domain Name</b>: <b>On</b>, and the address exactly <code>${base}/webos/com.lg.app.signage.ipk</code> (https, the full path to the file).</li>`
        + '<li><b>Auto Set</b>: <b>Off</b> where the panel has it. <b>Local Application Upgrade</b>: <b>Remote</b>, then Confirm.</li>'
        + '<li>Restart the panel when the upgrade finishes. Check the panel’s date and time first: a wrong clock fails the secure download.</li></ol>'
      : '')
    + `<h2>${local.exists ? 'Other install routes' : 'Install'}</h2><p>Download <a href="${base}/webos/ScreenTinker.ipk">ScreenTinker.ipk</a> and install it on the panel:</p>`
    + '<ol><li><b>USB:</b> copy the file to a USB stick, plug it into the panel, open <b>Settings \u2192 General \u2192 Install App</b> (the exact path varies by webOS version), and pick it.</li>'
    + (local.exists
      ? '<li><b>SI server:</b> a panel in Local application launch mode needs <code>com.lg.app.signage.ipk</code> instead (above); it refuses this file.</li></ol>'
      : '<li><b>SI server:</b> host the file and point the panel\u2019s SI Server setting at it.</li></ol>')
    + `<p>Then launch ScreenTinker, enter <code>${base}</code>, and claim the pairing code in your dashboard.</p>`
    + `<p class="mut">The app checks <code>${base}/webos/version.json</code> and installs a newer build itself when the panel\u2019s SCAP library is present. Without it (or from a browser) the web player runs at <a href="${base}/player">${base}/player</a>.</p>`
    + '</div></body></html>');
});

// Human-facing landing (a panel appends /sssp_config.xml itself, so it never lands here).
app.get(['/tizen', '/tizen/'], (req, res) => {
  const wgt = wgtCache.get();
  // Escaped: with APP_URL unset the address comes from the Host header, which this page prints.
  const base = escapeHtmlText(process.env.APP_URL || `${req.protocol}://${req.get('host')}`);
  const ready = wgt.exists;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send('<!DOCTYPE html><html><head><meta charset="utf-8"><title>ScreenTinker on Samsung (Tizen)</title>'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<style>body{font-family:-apple-system,system-ui,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:40px 20px;line-height:1.6}'
    + '.w{max-width:640px;margin:0 auto}h1{color:#34d399}code{background:#1e293b;padding:2px 8px;border-radius:4px;font-size:14px}'
    + 'ol{padding-left:20px}li{margin:8px 0}.mut{color:#94a3b8;font-size:14px}.pill{display:inline-block;background:#1e293b;border-radius:20px;padding:4px 12px;font-size:13px;color:#94a3b8}</style></head>'
    + '<body><div class="w"><h1>ScreenTinker — Samsung Signage (Tizen)</h1>'
    + (ready ? `<p class="pill">Ready · v${escapeHtml(wgt.release || wgt.version)} · ${(wgt.size/1024/1024).toFixed(2)} MB</p>` : '<p class="pill">No signed .wgt hosted yet</p>')
    + '<p>On the Samsung signage panel, go to <b>URL Launcher / Custom App</b> and enter:</p>'
    + `<p><code>${base}/tizen</code></p>`
    + '<p>The panel installs the ScreenTinker player as a native app, then shows a 6-digit pairing code to claim in your dashboard.</p>'
    + '<p class="mut">Requires a Samsung Partner-signed build on retail panels. No signed build? Open '
    + `<code>${base}/player</code> in the panel’s Web Browser app to run the web player instead. URL Launcher cannot open that address; it only installs a signed app.</p>`
    + '</div></body></html>');
});

/*
 * Prefixes that hold REAL FILES on disk (express.static serves them above), so a miss under one is
 * a genuine 404 rather than an app route.
 *
 * The dashboard is hash-routed: every app route is `/#/something`, and the path is always `/`.
 * Nothing legitimate lives under these. Before this, an unknown /guides/* fell through to the SPA
 * and answered 200 with 60KB of dashboard HTML, which is a textbook soft-404. That is worse than a
 * missing page: sitemap.xml lists six guide URLs, and a crawler that finds a typo'd or retired one
 * answering 200 with unrelated markup learns to distrust the whole directory. Flagged in
 * docs/seo-directory-listings.md and unfixed until now.
 */
const CONTENT_PREFIXES = ['/guides/', '/integrations/', '/solutions/'];

// "/guides/roku-digital-signage" -> "/guides/roku-digital-signage.html", for every page under those
// prefixes. Built once from the directory listings, so a request path is only ever a map key.
const EXTENSIONLESS_PAGES = new Map();
for (const prefix of CONTENT_PREFIXES) {
  try {
    for (const f of fs.readdirSync(path.join(config.frontendDir, prefix))) {
      const m = /^([a-z0-9-]+)\.html$/.exec(f);
      if (m && m[1] !== 'index') EXTENSIONLESS_PAGES.set(prefix + m[1], prefix + f);
    }
  } catch (e) { /* a missing folder has no pages */ }
}

/*
 * ⚠️ A MISSING ASSET IS A 404, NEVER THE APP SHELL. Every app route is `/#/…`, so a path ending in a
 * file extension that reached the catch-all names a file we do not have. Answering it with
 * index.html and a 200 is how a deploy poisons the CDN: a browser holding the new index.html asks
 * for /js/views/new.js a moment before the new tree is in place, gets 21 KB of HTML with a success
 * code, and Cloudflare (which caches by extension, not by content type) can keep that under the .js
 * URL. The module then fails to load as "text/html is not a valid JavaScript MIME type" for every
 * visitor until the entry expires. `no-store` so the miss itself is never cached either: the file may
 * exist a second later.
 */
const ASSET_EXTENSION = /\.(m?js|css|map|json|wasm|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|apk|zip|ipk|wgt|deb|exe|msi|md|txt|xml|ya?ml|pdf)$/i;

const NOT_FOUND_PAGE = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<meta name="robots" content="noindex">'
  + '<title>Page not found | ScreenTinker</title>'
  + '<style>body{font-family:-apple-system,system-ui,sans-serif;display:flex;justify-content:center;'
  + 'align-items:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0}'
  + 'div{text-align:center;max-width:460px;padding:32px 24px}h1{font-size:22px;margin:0 0 8px}'
  + 'p{line-height:1.6;color:#94a3b8;font-size:14px}a{color:#3b82f6;text-decoration:none}'
  + 'a:hover{text-decoration:underline}</style></head><body><div>'
  + '<h1>Page not found</h1>'
  + '<p>That page does not exist. Try the <a href="/">home page</a>, or the '
  + '<a href="/guides/">guides</a>.</p>'
  + '</div></body></html>';

// SPA fallback for app routes. Unmatched /api/ paths return 404 so misrouted
// clients fail fast instead of hanging until Cloudflare's 15s upstream timeout.
/*
 * ⚠️ AN UNKNOWN /.well-known PATH MUST 404, NOT FALL THROUGH TO THE APP SHELL.
 *
 * Everything under /.well-known is machine-read, and the SPA catch-all below answers any unmatched
 * path with index.html and a 200. So `/.well-known/oauth-protected-resource` — which this instance
 * deliberately does not publish, having no authorization server — replied with 21 KB of HTML and a
 * success code. A client cannot tell that from a malformed document, and "we do not do OAuth" is a
 * useful, honest answer that only a 404 conveys.
 *
 * ⚠️ MOUNTED HERE, BELOW express.static AND IMMEDIATELY ABOVE THE SPA CATCH-ALL, NOT UP WITH THE
 * OTHER /.well-known ROUTES. Above the static middleware it would have swallowed
 * `/.well-known/acme-challenge/...`, which is how certbot's webroot mode proves domain control — so
 * a self-hoster's TLS renewal would start failing silently and the certificate would expire sixty
 * days later, a long way from this change. Anything genuinely served by an earlier route or by
 * static has already answered by the time we get here.
 */
app.all('/.well-known/{*rest}', (req, res) => {
  /*
   * ⚠️ THE LIST IS DERIVED FROM THE ROUTES, NOT TYPED OUT. The first version named auth.md and
   * api-catalog by hand and was already wrong the same day, once the protected-resource metadata and
   * the MCP server card were added — a 404 that misdescribes what the server publishes is worse than
   * a bare one, because it is the document a client reads when it is already lost.
   */
  const published = app.router.stack
    .map((l) => l.route && l.route.path)
    // …excluding this catch-all itself, which is a guard and not a document.
    .filter((path) => typeof path === 'string' && path.startsWith('/.well-known/') && !path.endsWith('{*rest}'))
    .sort();
  res.status(404).type('text/plain; charset=utf-8').send(
    `Not found.\n\nThis instance publishes:\n${published.map((x) => `  ${x}\n`).join('')}`
    + '\nIt is not an OAuth authorization server and not an A2A agent, so there is no\n'
    + 'authorization-server metadata and no agent card here. Authentication is documented\n'
    + 'at /auth.md: a human issues a scoped token, and there is no programmatic registration.\n');
});

app.get('/{*splat}', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Not found' });
  }
  if (CONTENT_PREFIXES.some((prefix) => req.path.startsWith(prefix))) {
    // A page typed or linked without its .html (/guides/roku-digital-signage) is the page, not a miss.
    // Only a plain lower-case slug is tried, so nothing outside these folders can be reached this way.
    // Matched against the pages listed at boot, never by touching the disk with the request path.
    const page = EXTENSIONLESS_PAGES.get(req.path);
    if (page) return res.redirect(301, page);
    return res.status(404).type('html').send(NOT_FOUND_PAGE);
  }
  if (ASSET_EXTENSION.test(req.path)) {
    return res.status(404).set('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send('Not found');
  }
  // Every real .html page was served above (static, or a route). One that reached here does not exist,
  // and answering it with the app shell and a 200 made it a thin duplicate page in search results.
  if (/\.html?$/i.test(req.path)) return res.status(404).type('html').send(NOT_FOUND_PAGE);
  // The dashboard's deep links (/app#/…, and older shapes) still get the shell, but never as a page
  // to index: it is a module loader with no prose, the same at every address.
  res.setHeader('X-Robots-Tag', 'noindex');
  res.sendFile(path.join(config.frontendDir, 'index.html'));
});

const listenPort = hasSsl ? config.httpsPort : config.port;
const protocol = hasSsl ? 'https' : 'http';

/*
 * ⚠️ WHERE THIS SERVER'S OWN API ACTUALLY ANSWERS, for code that needs to call it.
 *
 * A mesh write is applied by re-entering this server's HTTP API over loopback, so that it passes
 * exactly the guards a local request passes rather than growing a second implementation that
 * drifts. That executor dialled `config.port` — which is correct only WITHOUT TLS. With certs
 * present the API moves to httpsPort and config.port becomes a 301-redirect app, and fetch follows
 * redirects by default while rewriting POST to GET and dropping the body. The call would report
 * 200 for a request the API never saw: an invented success, recorded as applied and replayed for
 * ever by idempotency. That is the unawaited-promise bug again, arriving through a different door.
 *
 * https://127.0.0.1 is not the answer either — the certificate names a hostname, not the loopback
 * address, so verification fails, and switching it off to work around that is a worse trade than
 * the problem. Instead, when TLS is on, the same app also answers plain HTTP on an ephemeral
 * LOOPBACK-ONLY port. It is bound to 127.0.0.1, so it is reachable only from this machine, and it
 * still requires a token like every other caller.
 */
global.__localApiOrigin = `http://127.0.0.1:${config.port}`;

if (hasSsl) {
  const loopbackApi = http.createServer(app);
  // The stream renderer loads its page from here when TLS is on (lib/stream-out.js localBaseUrl), so
  // the two sockets that page opens must be answered here too: its sound link, and the screen-share
  // signalling that "show on screens" uses. Each claims only its own paths.
  try { require('./lib/screen-share').attach(loopbackApi); } catch (e) { console.warn('[screen-share] not attached to the loopback API:', e && e.message); }
  try { require('./lib/stream-out').attachAudio(loopbackApi); } catch (e) { console.warn('[stream-out] sound link not attached to the loopback API:', e && e.message); }
  loopbackApi.listen(0, '127.0.0.1', () => {
    global.__localApiOrigin = `http://127.0.0.1:${loopbackApi.address().port}`;
    console.log(`[mesh] internal loopback API on ${global.__localApiOrigin} (127.0.0.1 only)`);
  });
  loopbackApi.on('error', (e) => {
    // Non-fatal: without it a mesh write cannot be applied, but nothing else on this node cares.
    console.warn(`[mesh] internal loopback API not started: ${e && e.message}`);
  });
}

// LAST in the chain: a route that throws still answers an /api caller in JSON (lib/api-errors.js).
app.use(require('./lib/api-errors').apiErrorHandler);

// #1007: read LAN_FENCE now, so a value that will be ignored (hosted) or holds nothing valid is
// reported at boot rather than at the first fenced request.
try { const f = require('./lib/lan-fence').instanceFence(); if (f) console.log(`[lan-fence] server fence on: ${f.cidrs.length} network(s), scopes ${f.scopes.join(',')}`); } catch (e) { console.warn('[lan-fence] LAN_FENCE could not be read:', e && e.message); }

server.listen(listenPort, () => {
  const boundAddress = server.address();
  const boundHost = String((boundAddress && boundAddress.address) || '::');
  const boundLabel = `(${boundHost})`.padEnd(20);
  console.log(`
╔══════════════════════════════════════════════════╗
║       ScreenTinker Server v${VERSION.padEnd(22).slice(0, 22)}║
║──────────────────────────────────────────────────║
║  Dashboard: ${protocol}://localhost:${String(listenPort).padEnd(5)}              ║
║  API:       ${protocol}://localhost:${String(listenPort).padEnd(5)}/api          ║
║  SSL:       ${hasSsl ? 'ENABLED ✓' : 'DISABLED (no certs found)'}${hasSsl ? '                       ' : '         '}║
║──────────────────────────────────────────────────║
║  Listening on all interfaces ${boundLabel}║
╚══════════════════════════════════════════════════╝
  `);

  // A fresh self-hosted server: print the one-time setup code the first account needs
  // (lib/setup-code.js). Nothing on a server that has users, or on a hosted one.
  // A SELF_HOSTED / HOSTED_INSTANCE value this server does not understand runs the hosted mode, where
  // the first account needs no setup code: said loudly, before anything else (lib/setup-code.js).
  try { require('./lib/setup-code').warnModeFlags(); } catch (e) { console.error('[setup] could not check SELF_HOSTED:', e && e.message); }
  try { require('./lib/setup-code').prepare(); } catch (e) { console.error('[setup] could not prepare the setup code:', e && e.message); }

  // #1277: SLIDE_MAX_ELEMENTS. A value that is not a preset falls back to 40 and says so; a raised
  // limit is said once, so an operator can see what is in effect (lib/slide-limits.js).
  try {
    const sl = require('./lib/slide-limits').bootMessages();
    for (const m of sl.warn) console.warn(m);
    for (const m of sl.info) console.log(m);
  } catch (e) { console.error('[slides] could not read SLIDE_MAX_ELEMENTS:', e && e.message); }

  // Build the BrightSign package now rather than on the first player that asks. It is cached
  // per stamped server URL, so this was never per-request work — but the FIRST request otherwise
  // pays for a zip build, and that request is a player mid-boot deciding whether to update.
  //
  // Only possible when APP_URL is set: without it the URL comes from the request's Host, which
  // does not exist yet at boot. Those deployments build once, lazily, on first contact.
  if (process.env.APP_URL) {
    bsPackage.getPackage(bsPackage.packageServerUrl(null))
      .then((p) => console.log(p
        ? `[brightsign] package ${p.version} ready (${p.size} bytes, sha256 ${p.sha256.slice(0, 12)}…) -> ${process.env.APP_URL}`
        : '[brightsign] no package available (missing brightsign/ or VERSION) — players keep what they have'))
      .catch(() => { /* never let a packaging problem stop the server booting */ });
  }

  // Email transport diagnostics — a partially-configured transport is a real
  // misconfiguration (some fields set, others missing) and gets a loud line;
  // a fully-unset transport just falls back to the stdout logger silently.
  try {
    const es = require('./services/email').emailConfigStatus();
    if (es.invalidTransport) {
      console.error(`[EMAIL] EMAIL_TRANSPORT="${es.rawTransport}" is invalid — expected "graph" or "smtp". Falling back to graph.`);
    }
    if (es.partiallyConfigured) {
      console.error(`[EMAIL] ${es.transport.toUpperCase()} transport selected but MISCONFIGURED — missing: ${es.missing.join(', ')}. Email delivery is DISABLED until these are set.`);
    } else if (es.configured) {
      console.log(`[EMAIL] transport: ${es.transport} (configured)`);
    } else if (!es.transportChosen) {
      // Nothing chosen and nothing set: say that, not the name of a default nobody picked.
      console.log('[EMAIL] email: none configured (emails are logged to stdout)');
    } else {
      console.log(`[EMAIL] transport: ${es.transport} (not configured, emails are logged to stdout)`);
    }
  } catch (e) {
    console.error(`[EMAIL] config check failed: ${e.message}`);
  }

  // #go2rtc: say loudly if the optional live-video sidecar's API answers without credentials (our old
  // docs told operators to set a `token:` go2rtc never had), or if the env looks like protection
  // but is not. Async and fail-soft; a no-op without GO2RTC_URL. Never logs the password.
  require('./lib/go2rtc').startupCheck().catch(() => { /* diagnostics never stop the boot */ });

  // Settings that look applied but are not, and a JWT_SECRET that changed under saved secrets.
  // Both used to fail silently; see lib/config-check.js.
  try {
    const cc = require('./lib/config-check');
    for (const m of cc.envFileWarnings({ serverDir: __dirname })) console.warn(m);
    const appSettings = require('./lib/app-settings');
    const sk = cc.checkSecretKey({
      secret: config.jwtSecret,
      get: (k) => appSettings.get(k, undefined),
      set: (k, v) => appSettings.set(k, v),
      certsDir: config.certsDir,
      dbPath: config.dbPath,
      // A known encrypted value: one two-factor secret, decrypted with the running key (QA gaps-9).
      probe: () => cc.totpProbe(require('./db/database').db, require('./lib/secretbox').decrypt),
    });
    for (const m of sk.messages) console.error(m);
  } catch (e) {
    console.error(`[config] check failed: ${e.message}`);
  }

  // Media tooling diagnostics — ffmpeg/ffprobe are SYSTEM dependencies that video
  // thumbnail + duration extraction needs. Ingest is best-effort, so without them
  // every video uploads fine and silently gets no thumbnail: exactly the kind of
  // misconfiguration that deserves a loud line, like the email block above.
  // (The probe is async so a hung binary can't block serving on the bound port.)
  //
  // Heal rows that missed ingest-time thumbnail generation (uploads from before the
  // feature, or videos uploaded while ffmpeg was missing). Delayed past boot so it
  // never competes with startup work; paced internally so it never competes with
  // serving. Timer unref'd: it must not hold the process open on shutdown.
  //
  // ⚠️ #466: a probe that only TIMED OUT on a busy boot is re-checked on a backoff, and when a
  // re-check finds the tools the backfill runs again — it skipped every video the first time.
  // One run at a time; a request that arrives mid-run is folded into one more pass after it.
  let thumbBackfillRunning = false, thumbBackfillAgain = false;
  const runThumbnailBackfill = () => {
    if (thumbBackfillRunning) { thumbBackfillAgain = true; return; }
    thumbBackfillRunning = true;
    require('./lib/thumbnail-backfill').backfillMissingThumbnails()
      .then((s) => {
        if (s.scanned > 0) console.log(`[MEDIA] thumbnail backfill: ${s.generated} generated, ${s.skipped} skipped, ${s.failed} failed (of ${s.scanned} without thumbnails)`);
      })
      .catch((e) => console.error(`[MEDIA] thumbnail backfill failed: ${e.message}`))
      .finally(() => {
        thumbBackfillRunning = false;
        if (thumbBackfillAgain) { thumbBackfillAgain = false; runThumbnailBackfill(); }
      });
  };
  require('./lib/media-tools').startupCheck({ onRecovered: runThumbnailBackfill })
    .catch((e) => console.error(`[MEDIA] tooling check failed: ${e.message}`));
  setTimeout(runThumbnailBackfill, 15000).unref();
  // #1004: capture dates (EXIF) for photos uploaded before content.taken_at existed, for the
  // "On this day" smart playlist rule. Header reads only, paced; once per row ever.
  setTimeout(() => {
    require('./lib/capture-date').backfillCaptureDates({
      db: require('./db/database').db,
      contentDir: config.contentDir,
      onWorkspaceChanged: (ws) => require('./lib/smart-playlist').notifyContentChanged(ws),
    })
      .then((s) => { if (s.found || s.none) console.log(`[MEDIA] capture date backfill: ${s.found} found, ${s.none} without one, ${s.missing} not on this disk (of ${s.scanned})`); })
      .catch((e) => console.error(`[MEDIA] capture date backfill failed: ${e.message}`));
  }, 45000).unref();
});

// If SSL is enabled, also start an HTTP server that redirects to HTTPS
if (hasSsl) {
  const redirectApp = express();
  redirectApp.use((req, res) => {
    const host = req.headers.host?.replace(`:${config.port}`, `:${config.httpsPort}`) || `localhost:${config.httpsPort}`;
    res.redirect(301, `https://${host}${req.url}`);
  });
  http.createServer(redirectApp).listen(config.port, () => {
    console.log(`  HTTP redirect: http://localhost:${config.port} → https://localhost:${config.httpsPort}\n`);
  });
}
