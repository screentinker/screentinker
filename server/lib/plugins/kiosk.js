'use strict';

/*
 * Login-free kiosk doors for plugins (the "kiosk" capability, #1010).
 *
 * A wall tablet in a kitchen cannot hold a dashboard session, so a plugin that wants one to write
 * (tick a chore, add a grocery item) registers a KIOSK router. It is mounted at
 * /api/plugin-kiosk/<id>, outside requireAuth, and core, not the plugin, puts two checks in front of
 * every request before the plugin's router sees it:
 *
 *   1. authenticate(req) -> workspace id, or null. The plugin's own credential (a key it minted for
 *      the workspace). No workspace, 401. The plugin never decides which workspace the request
 *      lands in any other way: req.kioskWorkspaceId is what it gets.
 *   2. The LAN fence (lib/lan-fence.js, #1007), scope "screens", for that workspace. Unlike the core
 *      doors, a plugin kiosk door is NEVER unfenced: when neither the server fence nor the
 *      workspace fence covers "screens", the plugin's own trusted networks apply (default
 *      `private`, i.e. RFC 1918 / ULA / link-local; loopback only when named). Same address rules as
 *      the fence: proxy headers from an untrusted peer are refused.
 *
 * Plus a small per-address rate limit and a body cap, so a door a plugin forgot to throttle cannot
 * be used to grow its storage. With PLUGINS_ENABLED unset none of this is mounted (P1).
 */

const lanFence = require('../lan-fence');

const DEFAULT_NETWORKS = Object.freeze(['private']);
const MAX_BODY_BYTES = 16 * 1024;
const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 240;

/** The plugin's fallback networks, normalised. Anything unreadable is an empty list (refuse all). */
function fallbackNetworks(spec) {
  let raw;
  try { raw = typeof spec.trustedNetworks === 'function' ? spec.trustedNetworks() : null; } catch { raw = null; }
  if (raw === null || raw === undefined || raw === '' || (Array.isArray(raw) && !raw.length)) return [...DEFAULT_NETWORKS];
  const n = lanFence.normaliseEntries(raw);
  return n.error ? [] : n.cidrs;
}

function fenceCovers(f) { return !!(f && f.enabled && Array.isArray(f.scopes) && f.scopes.includes('screens')); }

/*
 * true when the request was refused (and answered). The core fence first, with its activity log;
 * then, when no core fence covers "screens" for this workspace, the plugin's own networks.
 */
function refuse(req, res, { workspaceId, what, networks }) {
  if (lanFence.refuse(req, res, { scope: 'screens', workspaceId, what })) return true;
  if (fenceCovers(lanFence.instanceFence()) || fenceCovers(lanFence.workspaceFence(workspaceId))) return false;
  const client = lanFence.clientOf(req);
  if (!client.proxied && lanFence.ipAllowed(client.ip, networks)) return false;
  res.status(403).json({ error: lanFence.REFUSED_MESSAGE, code: lanFence.REFUSED_CODE });
  return true;
}

function makeLimiter() {
  const hits = new Map();
  return function limit(req, res, next) {
    const key = lanFence.cleanIp(req.socket && req.socket.remoteAddress) || '-';
    const now = Date.now();
    let w = hits.get(key);
    if (!w || now - w.start >= WINDOW_MS) { w = { start: now, n: 0 }; hits.delete(key); hits.set(key, w); }
    if (hits.size > 5000) hits.delete(hits.keys().next().value);
    if (++w.n > MAX_PER_WINDOW) return res.status(429).json({ error: 'Too many requests' });
    return next();
  };
}

/** The middleware chain core mounts in front of a plugin's kiosk router. */
function guard(pluginId, spec) {
  const limiter = makeLimiter();
  return [
    limiter,
    function kioskGuard(req, res, next) {
      const len = Number(req.headers['content-length'] || 0);
      if (len > MAX_BODY_BYTES) return res.status(413).json({ error: 'Request too large' });
      res.setHeader('Cache-Control', 'no-store');
      let ws = null;
      try { ws = spec.authenticate(req); } catch { ws = null; }
      if (typeof ws !== 'string' || !ws) return res.status(401).json({ error: 'Kiosk key required' });
      if (refuse(req, res, { workspaceId: ws, what: `plugin ${pluginId} kiosk`, networks: fallbackNetworks(spec) })) return undefined;
      req.kioskWorkspaceId = ws;
      return next();
    },
  ];
}

module.exports = { guard, refuse, fallbackNetworks, DEFAULT_NETWORKS, MAX_BODY_BYTES, MAX_PER_WINDOW };
