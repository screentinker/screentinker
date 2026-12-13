'use strict';

/*
 * The egress proxy of the server-side Chromium (lib/embedded-render.js).
 *
 * Chromium runs tenant-authored pages on the server: a remote web page, widget markup, a layout's
 * zones, a raster frame for the Roku. Puppeteer's request interception vets each http(s) request
 * with the SSRF guard, but it cannot bind what Chromium does next:
 *
 *   - Chromium resolves the name AGAIN on its own, so a name that answers a public address to the
 *     guard and 169.254.169.254 or a LAN address to Chromium (DNS rebinding) got the internal page,
 *     and the screenshot of it came back to whoever set up the content.
 *   - WebSocket handshakes never reach request interception at all, so a page's
 *     `new WebSocket('ws://10.0.0.5:8080/')` reached any internal host:port unchecked.
 *
 * So Chromium is launched with --proxy-server pointing HERE (and loopback NOT bypassed), and every
 * connection it makes, ws and wss included, is one this proxy opened itself: it resolves the host
 * through the SSRF guard (assertSafeUrl: the same private/reserved list and OUTBOUND_ALLOW_* policy
 * as every other outbound fetch) and connects to the exact address it vetted. Chromium never
 * resolves a name, so there is nothing to rebind.
 *
 * ⚠️ THE ONE EXCEPTION is this server's own origin (localOrigin, the loopback API raster pages
 * load widgets from). It is allowed for a plain http GET/HEAD only, the same read-only rule
 * guardRasterRequests applies, and never as a CONNECT tunnel: a tunnel is opaque (no method to
 * check), and Chromium tunnels every WebSocket, so a page could otherwise hold a socket.io
 * connection to the API it is only meant to read from. If localOrigin is https:, a tunnel is the
 * only way to reach it, so it is allowed then (the interception still blocks non-GET requests;
 * only a WebSocket to that origin is unchecked). In practice localOrigin is http://127.0.0.1:port.
 *
 * Robustness: bounded connection count, connect/idle timeouts on both legs, streams piped with
 * backpressure (nothing is buffered), and every socket has an error handler so a peer that resets
 * mid-stream never surfaces as an uncaught error in the server. The listener is unref()ed: it lives
 * exactly as long as the browser that uses it and is closed with it.
 */

const http = require('http');
const net = require('net');
const { assertSafeUrl, pinnedLookup } = require('./ssrf-guard');

const DEFAULTS = Object.freeze({
  maxConnections: 256,        // Chromium caps itself at 32 sockets per proxy; this is a backstop
  connectTimeoutMs: 10000,
  idleTimeoutMs: 30000,       // a render is 15 s at most; an idle tunnel past that is abandoned
  resolveTimeoutMs: 8000,
});

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
]);

function stripHopByHop(headers) {
  const listed = String(headers.connection || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lk = k.toLowerCase();
    if (HOP_BY_HOP.has(lk) || listed.includes(lk)) continue;
    out[k] = v;
  }
  return out;
}

/** "host:port" / "[v6]:port" of a CONNECT request, or null. */
function parseAuthority(s) {
  const m = /^(\[[0-9a-fA-F:.]+\]|[^:[\]\s/]+):(\d{1,5})$/.exec(String(s || ''));
  if (!m) return null;
  const port = Number(m[2]);
  if (!(port >= 1 && port <= 65535)) return null;
  return { host: m[1].replace(/^\[|\]$/g, ''), urlHost: m[1], port };
}

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error('resolve timeout')), ms); }),
  ]).finally(() => clearTimeout(t));
}

/**
 * @param {object} [opts]
 * @param {() => (string|string[]|null)} [opts.localOrigins] this server's origin(s), read per
 *   request (global.__localApiOrigin can be set after launch). Omitted: no exception at all.
 * @param {(opts: object) => net.Socket} [opts.connect] socket factory (tests); default net.connect.
 */
function createRenderEgressProxy(opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const connect = cfg.connect || ((o) => net.connect(o));
  const stats = { refused: 0, tunnels: 0, forwards: 0 };

  function localOriginList() {
    try {
      const v = typeof cfg.localOrigins === 'function' ? cfg.localOrigins() : cfg.localOrigins;
      return (Array.isArray(v) ? v : [v]).filter(Boolean).map((o) => new URL(o).origin);
    } catch (_) { return []; }
  }

  /** The vetted addresses for host:port, through the SSRF guard. Throws when refused. */
  async function vet(urlHost, port) {
    const { addresses } = await withTimeout(assertSafeUrl(`http://${urlHost}:${port}/`), cfg.resolveTimeoutMs);
    if (!addresses || !addresses.length) throw new Error('no address');
    return addresses;
  }

  /** Connect to the first vetted address that answers. Never resolves a name. */
  function connectPinned(addresses, port, cb) {
    let i = 0;
    const next = (lastErr) => {
      if (i >= addresses.length) return cb(lastErr || new Error('connect failed'));
      const ip = addresses[i++];
      let done = false;
      const sock = connect({ host: ip, port, family: net.isIP(ip) || undefined });
      const t = setTimeout(() => { if (!done) { done = true; sock.destroy(); next(new Error('connect timeout')); } }, cfg.connectTimeoutMs);
      sock.once('connect', () => {
        if (done) return;
        done = true; clearTimeout(t);
        sock.removeAllListeners('error');
        cb(null, sock);
      });
      sock.once('error', (e) => {
        if (done) return;
        done = true; clearTimeout(t);
        sock.destroy();
        next(e);
      });
    };
    next();
  }

  function refuseSocket(sock, status = 403, reason = 'Forbidden') {
    stats.refused++;
    try {
      sock.end(`HTTP/1.1 ${status} ${reason}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
    } catch (_) {}
    setTimeout(() => { try { sock.destroy(); } catch (_) {} }, 1000).unref();
  }

  function refuseResponse(res, status = 403, msg = 'refused by the render egress proxy') {
    stats.refused++;
    if (res.headersSent) { try { res.destroy(); } catch (_) {} return; }
    try {
      res.writeHead(status, { 'content-type': 'text/plain', 'content-length': Buffer.byteLength(msg), connection: 'close' });
      res.end(msg);
    } catch (_) { try { res.destroy(); } catch (_2) {} }
  }

  const server = http.createServer();
  server.maxConnections = cfg.maxConnections;
  server.headersTimeout = 15000;
  server.requestTimeout = 0;            // a streamed response may legitimately run long; idle timers bound it
  server.keepAliveTimeout = 5000;

  const sockets = new Set();   // every client socket, tunnels included, so close() can end them
  server.on('connection', (sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
    sock.setTimeout(cfg.idleTimeoutMs, () => sock.destroy());
  });
  server.on('clientError', (_e, sock) => { try { sock.destroy(); } catch (_) {} });
  server.on('error', () => {});

  // Plain-http forward: "GET http://host:port/path HTTP/1.1".
  server.on('request', (req, res) => {
    req.on('error', () => {});
    res.on('error', () => {});
    let u;
    try { u = new URL(req.url); } catch (_) { return refuseResponse(res, 400, 'absolute http URL required'); }
    if (u.protocol !== 'http:') return refuseResponse(res, 400, 'only http is forwarded; https goes through CONNECT');
    if (u.username || u.password) return refuseResponse(res);
    const port = Number(u.port || 80);
    const isLocal = localOriginList().includes(u.origin);

    const go = (addresses) => {
      if (isLocal) {
        const m = String(req.method || '').toUpperCase();
        if (m !== 'GET' && m !== 'HEAD') return refuseResponse(res, 403, 'render pages may only read from this server');
      }
      const headers = stripHopByHop(req.headers);
      headers.host = u.host;
      let up;
      const opts = {
        method: req.method, path: u.pathname + u.search, headers, agent: false,
        host: u.hostname.replace(/^\[|\]$/g, ''), port,
        // Connect to the vetted address(es) and only those: a re-resolve here is what rebinding needs.
        lookup: pinnedLookup(addresses),
      };
      try { up = http.request(opts); } catch (_) { return refuseResponse(res, 502, 'bad gateway'); }
      stats.forwards++;
      // ⚠️ A CONNECT TIMER OF ITS OWN. ClientRequest.setTimeout only arms once the socket has
      // connected, so a target that silently drops packets (an attacker's address does exactly that)
      // held the request open for the OS's TCP timeout, minutes, and enough of them would fill the
      // connection cap. Destroy the request if it has not connected within connectTimeoutMs.
      const connectTimer = setTimeout(() => up.destroy(new Error('connect timeout')), cfg.connectTimeoutMs);
      connectTimer.unref();
      up.on('socket', (sock) => {
        const armIdle = () => { clearTimeout(connectTimer); up.setTimeout(cfg.idleTimeoutMs, () => up.destroy(new Error('timeout'))); };
        if (sock.connecting === false && !sock.pending) armIdle(); else sock.once('connect', armIdle);
      });
      up.on('close', () => clearTimeout(connectTimer));
      up.on('error', () => refuseResponse(res, 502, 'bad gateway'));
      up.on('response', (ur) => {
        ur.on('error', () => { try { res.destroy(); } catch (_) {} });
        try { res.writeHead(ur.statusCode, ur.statusMessage, stripHopByHop(ur.headers)); } catch (_) { ur.destroy(); return res.destroy(); }
        ur.pipe(res);
      });
      res.on('close', () => { try { up.destroy(); } catch (_) {} });
      req.pipe(up);
    };

    if (isLocal) {
      // This server's own origin: its own address (usually 127.0.0.1), deliberately not vetted.
      const h = u.hostname.replace(/^\[|\]$/g, '');
      if (net.isIP(h)) return go([h]);
      require('dns').lookup(h, { all: true }, (err, list) => {
        if (err || !list || !list.length) return refuseResponse(res, 502, 'bad gateway');
        go(list.map((a) => a.address));
      });
      return;
    }
    vet(u.hostname, port).then(go, () => refuseResponse(res));
  });

  // A forward request asking to upgrade (a WebSocket over the plain-http path) is never relayed.
  server.on('upgrade', (_req, sock) => { sock.on('error', () => {}); refuseSocket(sock); });

  // CONNECT host:port: https, ws and wss.
  server.on('connect', (req, clientSock, head) => {
    clientSock.on('error', () => {});
    clientSock.setTimeout(cfg.idleTimeoutMs, () => clientSock.destroy());
    const a = parseAuthority(req.url);
    if (!a) return refuseSocket(clientSock, 400, 'Bad Request');
    const local = localOriginList().map((o) => new URL(o));
    const localHit = local.find((o) => o.hostname.replace(/^\[|\]$/g, '') === a.host
      && Number(o.port || (o.protocol === 'https:' ? 443 : 80)) === a.port);

    const tunnel = (addresses) => {
      if (clientSock.destroyed) return;
      connectPinned(addresses, a.port, (err, upSock) => {
        if (err) return refuseSocket(clientSock, 502, 'Bad Gateway');
        if (clientSock.destroyed) { upSock.destroy(); return; }
        stats.tunnels++;
        sockets.add(upSock);
        upSock.on('close', () => sockets.delete(upSock));
        upSock.on('error', () => clientSock.destroy());
        clientSock.on('error', () => upSock.destroy());
        upSock.setTimeout(cfg.idleTimeoutMs, () => { upSock.destroy(); clientSock.destroy(); });
        upSock.on('close', () => clientSock.destroy());
        clientSock.on('close', () => upSock.destroy());
        clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head && head.length) upSock.write(head);
        upSock.pipe(clientSock);
        clientSock.pipe(upSock);
      });
    };

    if (localHit) {
      if (localHit.protocol !== 'https:') return refuseSocket(clientSock);
      if (net.isIP(a.host)) return tunnel([a.host]);
      require('dns').lookup(a.host, { all: true }, (err, list) => {
        if (err || !list || !list.length) return refuseSocket(clientSock, 502, 'Bad Gateway');
        tunnel(list.map((x) => x.address));
      });
      return;
    }
    vet(a.urlHost, a.port).then(tunnel, () => refuseSocket(clientSock));
  });

  let port = null;
  return {
    stats,
    get port() { return port; },
    listen() {
      return new Promise((resolve, reject) => {
        const onErr = (e) => reject(e);
        server.once('error', onErr);
        server.listen(0, '127.0.0.1', () => {
          server.removeListener('error', onErr);
          server.unref();
          port = server.address().port;
          resolve(port);
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        for (const s of sockets) { try { s.destroy(); } catch (_) {} }
        sockets.clear();
        try { server.close(() => resolve()); } catch (_) { resolve(); }
      });
    },
  };
}

module.exports = { createRenderEgressProxy, parseAuthority, stripHopByHop };
