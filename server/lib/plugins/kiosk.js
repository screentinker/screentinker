'use strict';

/*
 * Login-free kiosk doors for plugins (the "kiosk" capability, #1010).
 *
 * A wall tablet in a kitchen cannot hold a dashboard session, so a plugin that wants one to write
 * (tick a chore, add a grocery item) registers a KIOSK router. It is mounted at
 * /api/plugin-kiosk/<id>, outside requireAuth, and core, not the plugin, runs every check below
 * before the plugin's router sees the request. In this order:
 *
 *   1. Rate limit, per sender: the address the LAN fence resolves (trusted proxies honoured), IPv6
 *      by /64. Before the body is read.
 *   2. The body, parsed HERE with a 16 KiB limit (server.js keeps the global 12 MB parser off these
 *      paths), so the cap holds for chunked bodies too. 413 past it.
 *   3. The fence, first pass, with no workspace yet: the server fence (LAN_FENCE) and the plugin's
 *      own trusted networks. A sender outside them gets the same 403 for a good key, a bad key and no
 *      key, so a key cannot be tested from off the network.
 *   4. authenticate(req) -> workspace id, the plugin's own credential (a key it minted). The
 *      workspace must still EXIST, with its organization; a key of a deleted workspace is dead
 *      whatever the plugin's files still say. Fail closed.
 *   5. The fence, full: the server fence and that workspace's fence, scope "screens"
 *      (lib/lan-fence.js, #1007). A plugin door is NEVER unfenced: when neither covers "screens", the
 *      plugin's trusted networks decide, and those may only name private, link-local or loopback
 *      ranges (default `private`; loopback only when named). A public address belongs in the
 *      workspace fence, which an admin sets and the activity log records.
 * The router then reads req.kioskWorkspaceId and nothing else to pick a workspace.
 *
 * ⚠️ This protects against a CARELESS plugin (one that forgets a check), not a malicious one: plugin
 * code runs in this process with full privileges (docs/plugins.md, trust model).
 * With PLUGINS_ENABLED unset none of this is mounted (P1).
 */

const net = require('net');
const express = require('express');
const lanFence = require('../lan-fence');

const DEFAULT_NETWORKS = Object.freeze(['private']);
const MAX_BODY_BYTES = 16 * 1024;
const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 240;
const MAX_SENDERS = 5000;

/* ------------------------------------------------------------------ the plugin's networks */

// The only ranges a plugin's own list may name (or sit inside): RFC 1918, IPv4 link-local, IPv6
// unique-local and link-local, loopback. A plugin cannot open its door to the internet.
const LOCAL_RANGES = Object.freeze([
  '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '127.0.0.0/8',
  'fc00::/7', 'fe80::/10', '::1/128',
]);
const localLists = LOCAL_RANGES.map((r) => {
  const [addr, bits] = r.split('/');
  const type = net.isIP(addr) === 4 ? 'ipv4' : 'ipv6';
  const b = new net.BlockList();
  b.addSubnet(addr, Number(bits), type);
  return { type, bits: Number(bits), list: b };
});

/** Is a normalised entry ("private", "loopback", "a.b.c.d/n") entirely inside a local range? */
function isLocalEntry(entry) {
  if (Object.prototype.hasOwnProperty.call(lanFence.KEYWORDS, entry)) return true;   // private, lan, loopback
  const [addr, bitsRaw] = String(entry).split('/');
  const fam = net.isIP(addr);
  if (!fam) return false;
  const type = fam === 4 ? 'ipv4' : 'ipv6';
  const bits = Number(bitsRaw);
  // Inside R when at least as narrow as R and its address is in R. 0.0.0.0/1 + 128.0.0.0/1 (or any
  // wide split) fails on width; an IPv4-mapped IPv6 range is not accepted at all (same family only).
  return localLists.some((r) => r.type === type && bits >= r.bits && r.list.check(addr, type));
}

const warned = new Set();
function warnOnce(key, msg) { if (!warned.has(key)) { warned.add(key); console.warn(msg); } }

/**
 * The plugin's fallback networks, normalised. Anything unreadable, or any entry outside the local
 * ranges, makes the WHOLE list empty: refuse everyone, log once. Never quietly wider.
 */
function fallbackNetworks(spec) {
  let raw;
  try { raw = typeof spec.trustedNetworks === 'function' ? spec.trustedNetworks() : null; } catch { raw = undefined; }
  if (raw === undefined) return [];
  if (raw === null || raw === '' || (Array.isArray(raw) && !raw.length)) return [...DEFAULT_NETWORKS];
  const n = lanFence.normaliseEntries(raw);
  if (n.error) { warnOnce(`bad:${spec.pluginId}:${String(raw)}`, `[plugins] ${spec.pluginId || 'plugin'} kiosk: trusted networks not readable (${n.error}); refusing every wall request`); return []; }
  const wide = n.cidrs.filter((e) => !isLocalEntry(e));
  if (wide.length) {
    warnOnce(`wide:${spec.pluginId}:${wide.join(',')}`, `[plugins] ${spec.pluginId || 'plugin'} kiosk: ${wide.join(', ')} is not a private, link-local or loopback range; refusing every wall request. Put public addresses in the workspace LAN fence instead.`);
    return [];
  }
  return n.cidrs;
}

/* ------------------------------------------------------------------ fence */

function fenceCovers(f) { return !!(f && f.enabled && Array.isArray(f.scopes) && f.scopes.includes('screens')); }

function refusedBody() { return { error: lanFence.REFUSED_MESSAGE, code: lanFence.REFUSED_CODE }; }

/** First pass, no workspace: would the server fence or the plugin's networks refuse this sender? */
function refusedBeforeKey(client, networks) {
  if (client.proxied) return true;
  const inst = lanFence.instanceFence();
  if (fenceCovers(inst) && !lanFence.ipAllowed(client.ip, inst.cidrs)) return true;
  return !lanFence.ipAllowed(client.ip, networks);
}

/*
 * Full check for a known workspace. true when refused (and answered). The core fence first, with its
 * activity log; then, when no core fence covers "screens" for this workspace, the plugin's networks.
 */
function refuse(req, res, { workspaceId, what, networks }) {
  if (lanFence.refuse(req, res, { scope: 'screens', workspaceId, what })) return true;
  if (fenceCovers(lanFence.instanceFence()) || fenceCovers(lanFence.workspaceFence(workspaceId))) return false;
  const client = lanFence.clientOf(req);
  if (!client.proxied && lanFence.ipAllowed(client.ip, networks)) return false;
  res.status(403).json(refusedBody());
  return true;
}

/** The workspace (and its organization) still exists. Any doubt is "no". */
function workspaceLive(workspaceId) {
  try {
    const { db } = require('../../db/database');
    const row = db.prepare(`SELECT w.id FROM workspaces w JOIN organizations o ON o.id = w.organization_id WHERE w.id = ?`).get(String(workspaceId));
    return !!row;
  } catch (e) {
    console.warn('[plugins] kiosk: could not check a workspace, refusing:', e && e.message);
    return false;
  }
}

/* ------------------------------------------------------------------ rate limit */

/*
 * Per sender, fixed window. The table is bounded; when full, an entry whose window has ended, or else
 * the oldest one still UNDER the limit, makes room. A sender that is over the limit is never evicted
 * inside its window, so rotating addresses cannot wash a real counter out. If every entry is over the
 * limit, the new sender is refused too (fail closed).
 */
function makeLimiter({ max = MAX_PER_WINDOW, windowMs = WINDOW_MS, maxSenders = MAX_SENDERS } = {}) {
  const hits = new Map();
  function makeRoom(now) {
    for (const [k, w] of hits) if (now - w.start >= windowMs) { hits.delete(k); return true; }
    for (const [k, w] of hits) if (w.n < max) { hits.delete(k); return true; }
    return false;
  }
  function limit(req, res, next) {
    const client = lanFence.clientOf(req);
    const key = client.ip ? lanFence.senderKey(client.ip) : '-';
    const now = Date.now();
    let w = hits.get(key);
    if (w && now - w.start >= windowMs) { hits.delete(key); w = null; }
    if (!w) {
      if (hits.size >= maxSenders && !makeRoom(now)) return res.status(429).json({ error: 'Too many requests' });
      w = { start: now, n: 0 };
      hits.set(key, w);
    }
    if (++w.n > max) return res.status(429).json({ error: 'Too many requests' });
    return next();
  }
  limit._hits = hits;
  return limit;
}

/* ------------------------------------------------------------------ the chain */

const parseJson = express.json({ limit: MAX_BODY_BYTES });
function body(req, res, next) {
  parseJson(req, res, (err) => {
    if (!err) return next();
    if (err.type === 'entity.too.large' || err.status === 413) return res.status(413).json({ error: 'Request too large' });
    return res.status(400).json({ error: 'Body must be JSON' });
  });
}

/** The middleware chain core mounts in front of a plugin's kiosk router. */
function guard(pluginId, spec) {
  const limiter = makeLimiter();
  const s = { ...spec, pluginId };
  return [
    limiter,
    body,
    function kioskGuard(req, res, next) {
      res.setHeader('Cache-Control', 'no-store');
      const networks = fallbackNetworks(s);
      const client = lanFence.clientOf(req);
      const outside = refusedBeforeKey(client, networks);
      let ws = null;
      try { ws = spec.authenticate(req); } catch { ws = null; }
      if (typeof ws !== 'string' || !ws || !workspaceLive(ws)) {
        // Off the network: the same answer as a refused good key. On it: "no key".
        if (outside) return res.status(403).json(refusedBody());
        return res.status(401).json({ error: 'Kiosk key required' });
      }
      if (refuse(req, res, { workspaceId: ws, what: `plugin ${pluginId} kiosk`, networks })) return undefined;
      req.kioskWorkspaceId = ws;
      return next();
    },
  ];
}

module.exports = {
  guard, refuse, fallbackNetworks, isLocalEntry, makeLimiter, workspaceLive,
  DEFAULT_NETWORKS, LOCAL_RANGES, MAX_BODY_BYTES, MAX_PER_WINDOW,
};
