'use strict';

/*
 * #1007 LAN fence: accept the LOGIN-FREE writes only from trusted networks.
 *
 * A handful of doors write without a session or an API token, because the caller cannot hold one:
 * a control system firing a trigger, a fire panel calling an inbound hook, a room display booking a
 * meeting, a staff tablet pressing Next, a phone taking a queue number. Their credential is a secret
 * in the URL, a header or the body. A secret leaks (a photo of a QR sheet, a pasted hook URL, a
 * forwarded staff link), and then anyone on the internet can use it. The fence adds the second
 * factor a site usually has anyway: "and it came from our own network".
 *
 * OFF BY DEFAULT, at both levels, and then nothing here changes a single answer:
 *   - instance  LAN_FENCE (+ LAN_FENCE_SCOPES). Self-hosted only. On a hosted (multi-tenant) server
 *               the operator's networks are not the tenants', so it is ignored there (warned once).
 *   - workspace workspaces.lan_fence, set by a workspace admin (routes/workspaces.js /:id/lan-fence).
 * When both are on, a request must pass both.
 *
 * Families (scopes) a fence covers, so a site can fence its screens without fencing the customers
 * who scan a QR code from the car park on mobile data:
 *   screens     /api/trigger (HTTP and the UDP door), /api/room-panel/:id/action and /seen
 *   automation  /api/hooks/in/:id/:secret
 *   staff       /api/public/queue/s/*, /api/public/curbside/s/*  (writes)
 *   visitors    queue ticket, curbside check-in / cancel, the content request form, screen share join
 * Default scopes: screens, automation, staff.
 *
 * ⚠️ WHICH ADDRESS. NOT req.ip. The app trusts every private address as a proxy (server.js 'trust
 * proxy'), which is right for rate limits and wrong for an access decision: any LAN host could send
 * X-Forwarded-For: 10.0.0.5 and be believed, and worse, an INTERNET client arriving through a
 * reverse proxy or tunnel on the LAN (nginx on 192.168.1.10, cloudflared on loopback, a Docker
 * userland proxy on 172.17.0.1) would look like a LAN address. So:
 *   1. X-Forwarded-For is walked only through the proxies listed in VIEW_TRUSTED_PROXIES (the same
 *      list the view-only network door uses, lib/view-access.js); the first untrusted hop is the
 *      client. CF-Connecting-IP is never read: a trusted Cloudflare appends the client to XFF anyway.
 *   2. If anything is LEFT of that client in the chain, the client is a proxy we do not trust
 *      forwarding someone else's request (or a caller inventing a chain): refused.
 *   3. If the TCP peer itself is untrusted and the request carries any proxy header (Forwarded,
 *      X-Real-IP, CF-Connecting-IP, Via, ...), it came through a proxy or tunnel we do not trust:
 *      refused. Fail closed: a real LAN device sends none of these.
 * Addresses are compared with net.BlockList, which matches an IPv4-mapped IPv6 address
 * (::ffff:192.168.1.5) against IPv4 ranges; an IPv6 zone id (fe80::1%eth0) is dropped first.
 */

const net = require('net');
const proxyaddr = require('proxy-addr');
const config = require('../config');
const viewAccess = require('./view-access');

const SCOPES = Object.freeze(['screens', 'automation', 'staff', 'visitors']);
const DEFAULT_SCOPES = Object.freeze(['screens', 'automation', 'staff']);
const MAX_ENTRIES = 32;

// Shorthands. `private` / `lan`: RFC 1918, IPv4 link-local, IPv6 unique-local (fc00::/7) and IPv6
// link-local. ⚠️ NOT loopback, on purpose: a tunnel or reverse proxy on this box connects from
// loopback, so "allow loopback" means "allow whatever that tunnel forwards". Ask for it by name.
const PRIVATE = Object.freeze(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', 'fc00::/7', 'fe80::/10']);
const KEYWORDS = Object.freeze({ private: PRIVATE, lan: PRIVATE, loopback: Object.freeze(['127.0.0.0/8', '::1/128']) });

// Headers only a proxy or tunnel adds. Their presence from an untrusted peer means the request was
// relayed, and the peer's address says nothing about who sent it.
const PROXY_HEADERS = Object.freeze([
  'x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip',
  'cf-ray', 'via', 'x-forwarded-host', 'x-forwarded-proto', 'x-original-forwarded-for', 'fastly-client-ip',
]);

const REFUSED_MESSAGE = 'This action is only accepted from the trusted networks set for this site.';
const REFUSED_CODE = 'network_not_allowed';

/* ------------------------------------------------------------------ parsing */

/** One entry an admin typed: a keyword, a CIDR or a bare address. Normalised, or null. */
function parseEntry(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!s) return null;
  if (Object.prototype.hasOwnProperty.call(KEYWORDS, s)) return s;
  return viewAccess.parseCidr(s);   // refuses /0: "everyone" is the same as the fence being off
}

/** An admin's list. Returns { cidrs } or { error, invalid }. Accepts an array or text. */
function normaliseEntries(input) {
  const list = Array.isArray(input) ? input : String(input == null ? '' : input).split(/[\s,;]+/);
  const out = [];
  const invalid = [];
  for (const raw of list) {
    if (typeof raw !== 'string' && typeof raw !== 'number') { invalid.push('?'); continue; }
    if (!String(raw).trim()) continue;
    const e = parseEntry(raw);
    if (!e) invalid.push(String(raw).trim().slice(0, 64));
    else if (!out.includes(e)) out.push(e);
  }
  if (invalid.length) return { error: `Not a valid network: ${invalid.join(', ')}. Use a range like 192.168.1.0/24, an address, or the word private.`, invalid };
  if (out.length > MAX_ENTRIES) return { error: `At most ${MAX_ENTRIES} networks.` };
  return { cidrs: out };
}

function normaliseScopes(input, fallback = DEFAULT_SCOPES) {
  if (input === undefined || input === null || input === '') return { scopes: [...fallback] };
  const list = Array.isArray(input) ? input : String(input).split(/[\s,;]+/).filter(Boolean);
  const out = [];
  for (const raw of list) {
    const s = String(raw).trim().toLowerCase();
    if (!SCOPES.includes(s)) return { error: `Unknown scope: ${String(raw).slice(0, 32)}. Use ${SCOPES.join(', ')}.` };
    if (!out.includes(s)) out.push(s);
  }
  return { scopes: SCOPES.filter((s) => out.includes(s)) };
}

/** The stored shape of a workspace fence (the JSON in workspaces.lan_fence), or null when off. */
function parseStored(text) {
  if (text === null || text === undefined || text === '') return null;
  let v;
  try { v = JSON.parse(text); } catch { v = null; }
  // ⚠️ Fail CLOSED on a value this code did not write: a fence that is on but unreadable refuses,
  // it never quietly opens.
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { enabled: true, cidrs: [], scopes: [...SCOPES] };
  const c = normaliseEntries(Array.isArray(v.cidrs) ? v.cidrs.filter((x) => typeof x === 'string') : []);
  const s = normaliseScopes(Array.isArray(v.scopes) ? v.scopes.filter((x) => SCOPES.includes(x)) : undefined);
  return { enabled: v.enabled === true, cidrs: c.cidrs || [], scopes: s.scopes || [...SCOPES] };
}

/* ------------------------------------------------------------------ matching */

const compiled = new Map();
function blockListOf(entries) {
  const key = entries.join(',');
  let b = compiled.get(key);
  if (b) return b;
  b = new net.BlockList();
  for (const e of entries) {
    for (const cidr of (KEYWORDS[e] || [e])) {
      const [addr, bits] = cidr.split('/');
      const type = net.isIP(addr) === 4 ? 'ipv4' : 'ipv6';
      try { b.addSubnet(addr, Number(bits), type); } catch { /* parseEntry already vetted it */ }
    }
  }
  if (compiled.size > 500) compiled.clear();
  compiled.set(key, b);
  return b;
}

/** A bare address: brackets and an IPv6 zone id removed. '' when it is not an address at all. */
function cleanIp(ip) {
  let s = String(ip == null ? '' : ip).trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const pct = s.indexOf('%');
  if (pct > 0 && s.includes(':')) s = s.slice(0, pct);
  return net.isIP(s) ? s : '';
}

/** Is `ip` inside any of the fence's entries? IPv4-mapped IPv6 matches IPv4 ranges. */
function ipAllowed(ip, entries) {
  const a = cleanIp(ip);
  if (!a || !entries || !entries.length) return false;
  try { return blockListOf(entries).check(a, net.isIP(a) === 4 ? 'ipv4' : 'ipv6'); } catch { return false; }
}

/*
 * Who sent this request, as far as the fence is concerned: { ip, proxied }. `proxied` true means it
 * came through a proxy or tunnel that is not trusted, and is refused whatever `ip` is.
 */
function clientOf(req) {
  const peer = cleanIp(req && req.socket && req.socket.remoteAddress);
  let all;
  let chain;
  let last;
  const trust = viewAccess.trustFn();
  try {
    all = proxyaddr.all(req);
    chain = proxyaddr.all(req, trust);
    last = chain[chain.length - 1];
  } catch {
    return { ip: peer, proxied: true };
  }
  const ip = cleanIp(last);
  let proxied = chain.length < all.length;
  /*
   * ⚠️ The answer is itself a trusted proxy: the chain ran out before reaching anyone else. Either a
   * listed proxy forwarded without saying for whom (nginx with no X-Forwarded-For: every internet
   * client would then wear the proxy's LAN address), or the leftmost, caller-written entry happens to
   * sit in a trusted range. Neither names a real sender. Refused.
   */
  try { if (trust(last, chain.length - 1)) proxied = true; } catch { proxied = true; }
  /*
   * ⚠️ A trusted proxy that passes the caller's own X-Forwarded-For through untouched (nginx with only
   * `proxy_set_header X-Real-IP $remote_addr`) makes the chain whatever the caller wrote. Such a proxy
   * still says who really connected, in X-Real-IP: if that address is nowhere in the chain, the chain
   * is the caller's invention. (Through CF -> nginx, X-Real-IP is the CF edge, which IS in the chain.)
   */
  if (!proxied && chain.length > 1) {
    const xri = req && req.headers && req.headers['x-real-ip'];
    if (typeof xri === 'string' && xri.trim()) {
      const seen = cleanIp(xri.split(',')[0]);
      if (!seen || !chain.some((a) => cleanIp(a) === seen || cleanIp(a).replace(/^::ffff:/i, '') === seen.replace(/^::ffff:/i, ''))) proxied = true;
    }
  }
  if (!proxied && chain.length === 1) {
    const h = (req && req.headers) || {};
    proxied = PROXY_HEADERS.some((name) => h[name] !== undefined);
  }
  return { ip, proxied };
}

/* ------------------------------------------------------------------ the two fences */

let instanceCache = null;
let instanceKey = null;
let warnedHosted = false;
/** The instance fence from LAN_FENCE, or null when unset (or on a hosted server, where it never applies). */
function instanceFence() {
  const raw = config.lanFence || '';
  if (!raw) return null;
  if (!config.selfHosted) {
    if (!warnedHosted) { warnedHosted = true; console.warn('[lan-fence] LAN_FENCE is ignored on a hosted (multi-tenant) server; each workspace sets its own fence.'); }
    return null;
  }
  const key = raw + '|' + (config.lanFenceScopes || '');
  if (instanceKey === key) return instanceCache;
  instanceKey = key;
  const entries = String(raw).split(/[\s,;]+/).filter(Boolean);
  const cidrs = [];
  for (const e of entries) {
    const p = parseEntry(e);
    if (p) { if (!cidrs.includes(p)) cidrs.push(p); } else console.warn(`[lan-fence] LAN_FENCE: ignoring "${String(e).slice(0, 64)}", not a network`);
  }
  if (!cidrs.length) console.warn('[lan-fence] LAN_FENCE has no valid network: every fenced request will be refused');
  const sc = normaliseScopes(config.lanFenceScopes || undefined);
  if (sc.error) console.warn(`[lan-fence] LAN_FENCE_SCOPES: ${sc.error} Using every scope.`);
  instanceCache = { enabled: true, cidrs, scopes: sc.error ? [...SCOPES] : sc.scopes };
  return instanceCache;
}

function workspaceFence(workspaceId) {
  if (!workspaceId) return null;
  let row = null;
  try {
    const { db } = require('../db/database');
    row = db.prepare('SELECT lan_fence FROM workspaces WHERE id = ?').get(String(workspaceId));
  } catch (e) {
    // Fails OPEN on purpose (a schema problem must not take every door down), but loudly.
    console.error('[lan-fence] could not read a workspace fence, treating it as off:', e && e.message);
    return null;
  }
  return row ? parseStored(row.lan_fence) : null;
}

/** null = allowed. Otherwise which fence refused: 'instance' | 'workspace'. */
function decide(client, scope, fences) {
  for (const [name, f] of fences) {
    if (!f || !f.enabled || !f.scopes.includes(scope)) continue;
    if (client.proxied || !ipAllowed(client.ip, f.cidrs)) return name;
  }
  return null;
}

function check({ client, scope, workspaceId }) {
  if (!SCOPES.includes(scope)) throw new Error(`lan-fence: unknown scope ${scope}`);
  return decide(client, scope, [['instance', instanceFence()], ['workspace', workspaceFence(workspaceId)]]);
}

/* ------------------------------------------------------------------ refusing */

// One activity_log row per (workspace, door, sender network) per 10 minutes, and at most
// PER_DOOR_MAX rows per (workspace, door) in that window: a refused sender retrying every second, or
// rotating addresses (an IPv6 /64, spoofed UDP sources), must not be able to grow the table, and the
// admin still sees that it happened. IPv6 senders count by /64.
const LOG_EVERY_MS = 10 * 60 * 1000;
const PER_DOOR_MAX = 20;
const lastLogged = new Map();
const doorWindow = new Map();   // `${ws}|${scope}|${what}` -> { start, n }
function senderKey(ip) {
  if (net.isIP(ip) !== 6 || /^::ffff:/i.test(ip)) return ip;
  const [head, tail = null] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail === null ? [] : (tail ? tail.split(':') : []);
  const groups = tail === null ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
function noteRefusal({ by, scope, what, client, workspaceId, deviceId }) {
  const key = `${workspaceId || '-'}|${scope}|${what}|${senderKey(client.ip)}|${client.proxied ? 1 : 0}`;
  const now = Date.now();
  const last = lastLogged.get(key);
  if (last && now - last < LOG_EVERY_MS) return;
  lastLogged.delete(key);
  lastLogged.set(key, now);
  if (lastLogged.size > 5000) lastLogged.delete(lastLogged.keys().next().value);
  const doorKey = `${workspaceId || '-'}|${scope}|${what}`;
  let w = doorWindow.get(doorKey);
  if (!w || now - w.start >= LOG_EVERY_MS) { w = { start: now, n: 0 }; doorWindow.delete(doorKey); doorWindow.set(doorKey, w); }
  if (doorWindow.size > 5000) doorWindow.delete(doorWindow.keys().next().value);
  if (++w.n > PER_DOOR_MAX) return;
  const from = client.proxied ? `${client.ip || 'unknown'} (through a proxy that is not trusted)` : (client.ip || 'unknown');
  const detail = `${what || scope}: refused a request from ${from}, outside the ${by === 'instance' ? 'server' : 'workspace'} trusted networks`;
  if (workspaceId) {
    try {
      require('../services/activity').logActivity(null, 'lan_fence:refused', detail.slice(0, 500), deviceId || null, client.ip || null, workspaceId, 403);
    } catch (_) { /* logActivity reports its own failures */ }
  } else {
    console.warn(`[lan-fence] ${detail}`);
  }
}

/*
 * The route guard. Returns true when the request was refused (and answered), false to carry on.
 *   scope        one of SCOPES
 *   workspaceId  the workspace the write lands in; null/undefined = only the instance fence applies
 *   what         a short label for the activity log ('trigger', 'hook "Fire panel"')
 *   text         answer `network_not_allowed\n` as text/plain (control systems read lines)
 *   respond      (status, body) => void, for a route that must answer its own way
 */
function refuse(req, res, { scope, workspaceId, deviceId = null, what = '', text = false, respond = null } = {}) {
  const client = clientOf(req);
  const by = check({ client, scope, workspaceId });
  if (!by) return false;
  noteRefusal({ by, scope, what, client, workspaceId, deviceId });
  const body = { error: REFUSED_MESSAGE, code: REFUSED_CODE };
  if (respond) respond(403, body);
  else if (text) res.status(403).type('text/plain').send(REFUSED_CODE + '\n');
  else res.status(403).json(body);
  return true;
}

/** For a door with no HTTP request (the UDP trigger port): the datagram's source address only. */
function refuseAddress(ip, { scope, workspaceId, deviceId = null, what = '' } = {}) {
  const client = { ip: cleanIp(ip), proxied: false };
  const by = check({ client, scope, workspaceId });
  if (!by) return false;
  noteRefusal({ by, scope, what, client, workspaceId, deviceId });
  return true;
}

/** What the dashboard shows for a workspace: the stored fence (or the off default) and the instance's. */
function describe(workspaceText) {
  const ws = parseStored(workspaceText) || { enabled: false, cidrs: [], scopes: [...DEFAULT_SCOPES] };
  const inst = instanceFence();
  return {
    enabled: !!ws.enabled,
    cidrs: ws.cidrs,
    scopes: ws.scopes,
    available_scopes: [...SCOPES],
    instance: inst ? { enabled: true, scopes: inst.scopes } : { enabled: false },
    trusted_proxies_configured: (config.viewTrustedProxies || []).length > 0,
  };
}

function _reset() { compiled.clear(); lastLogged.clear(); doorWindow.clear(); instanceCache = null; instanceKey = null; warnedHosted = false; }

module.exports = {
  SCOPES, DEFAULT_SCOPES, KEYWORDS, PROXY_HEADERS, MAX_ENTRIES, REFUSED_CODE, REFUSED_MESSAGE,
  parseEntry, normaliseEntries, normaliseScopes, parseStored, cleanIp, ipAllowed, clientOf, senderKey,
  instanceFence, workspaceFence, check, refuse, refuseAddress, describe, _reset,
};
