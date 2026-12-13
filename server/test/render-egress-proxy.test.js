'use strict';

/*
 * The server-side Chromium's egress proxy (lib/render-egress-proxy.js). Request interception vets
 * URLs, but Chromium resolved names again on its own (DNS rebinding to 169.254.169.254 / a LAN
 * address) and WebSocket handshakes never reached interception at all. Every connection the
 * browser makes now goes through this proxy, which resolves through the SSRF guard and connects to
 * the exact address it vetted.
 *
 * DNS is stubbed at require('dns').promises.lookup, the call the SSRF guard makes, so a
 * "public-looking" name can answer whatever a test needs. The e2e part at the bottom drives a real
 * Chromium and skips with a reason when there is none.
 */

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = process.env.DATA_DIR || path.join(os.tmpdir(), 'st-egress-proxy-' + crypto.randomBytes(4).toString('hex'));

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const dnsPromises = require('node:dns').promises;
const { createRenderEgressProxy } = require('../lib/render-egress-proxy');

// ── DNS stub: name -> list of answers, one consumed per lookup (the last one repeats) ──
const realLookup = dnsPromises.lookup;
const answers = new Map();
const lookups = [];
function stubDns() {
  dnsPromises.lookup = async (host, opts) => {
    lookups.push(host);
    const list = answers.get(host);
    if (!list) return realLookup.call(dnsPromises, host, opts);
    const ip = list.length > 1 ? list.shift() : list[0];
    return [{ address: ip, family: net.isIP(ip) }];
  };
}
function unstubDns() { dnsPromises.lookup = realLookup; }

// ── a local target: records every connection and request it sees ──
function startTarget() {
  const seen = { connections: 0, requests: [], upgrades: [] };
  const srv = http.createServer((req, res) => {
    seen.requests.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('hello from target');
  });
  srv.on('connection', () => { seen.connections++; });
  srv.on('upgrade', (req, sock) => {
    seen.upgrades.push(req.url);
    const key = req.headers['sec-websocket-key'] || '';
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.on('error', () => {});
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, seen, port: srv.address().port })));
}

/** Send raw bytes to the proxy and resolve with everything it answers until close or `until`. */
function raw(port, text, { until = null, timeoutMs = 3000 } = {}) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    let buf = '';
    const finish = () => { clearTimeout(t); s.destroy(); resolve(buf); };
    const t = setTimeout(finish, timeoutMs);
    s.on('data', (d) => { buf += d.toString('latin1'); if (until && until.test(buf)) finish(); });
    s.on('close', finish);
    s.on('error', finish);
    s.write(text);
  });
}
const statusOf = (resp) => Number((/^HTTP\/1\.[01] (\d{3})/.exec(resp) || [])[1] || 0);

/** CONNECT through the proxy, then send an http GET down the tunnel. */
function tunnelGet(port, authority, reqPath = '/') {
  return raw(port,
    `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n` +
    `GET ${reqPath} HTTP/1.1\r\nHost: ${authority}\r\nConnection: close\r\n\r\n`,
    { until: /hello from target|^HTTP\/1\.1 [45]\d\d/ });
}

describe('render egress proxy', () => {
  let target, proxy;
  before(async () => { stubDns(); target = await startTarget(); });
  after(async () => { unstubDns(); target.srv.close(); });
  beforeEach(() => {
    answers.clear(); lookups.length = 0;
    target.seen.connections = 0; target.seen.requests.length = 0; target.seen.upgrades.length = 0;
    delete process.env.OUTBOUND_ALLOW_HOSTS; delete process.env.OUTBOUND_ALLOW_PRIVATE;
  });
  async function withProxy(opts, fn) {
    proxy = createRenderEgressProxy(opts);
    await proxy.listen();
    try { return await fn(proxy.port); } finally { await proxy.close(); }
  }

  test('CONNECT to a public-looking name that resolves to loopback or metadata is refused', async () => {
    answers.set('evil.example', ['127.0.0.1']);
    answers.set('meta.example', ['169.254.169.254']);
    await withProxy({}, async (port) => {
      assert.equal(statusOf(await tunnelGet(port, `evil.example:${target.port}`)), 403);
      assert.equal(statusOf(await tunnelGet(port, 'meta.example:80')), 403);
      assert.equal(statusOf(await tunnelGet(port, `127.0.0.1:${target.port}`)), 403, 'a literal loopback address too');
      assert.equal(statusOf(await tunnelGet(port, '[::1]:80')), 403, 'and v6 loopback');
    });
    assert.equal(target.seen.connections, 0, 'nothing reached the private target');
  });

  test('DNS rebinding: the proxy connects to the address it vetted, never a second answer', async () => {
    // First answer public, every later one loopback: a resolver anywhere after the check would hit 127.0.0.1.
    answers.set('rebind.example', ['93.184.216.34', '127.0.0.1']);
    const dialed = [];
    const connect = (o) => { dialed.push(o.host); return net.connect({ host: '127.0.0.1', port: target.port }); };
    await withProxy({ connect }, async (port) => {
      const resp = await tunnelGet(port, `rebind.example:${target.port}`);
      assert.equal(statusOf(resp), 200, resp);
      assert.match(resp, /hello from target/);
    });
    assert.deepEqual(dialed, ['93.184.216.34'], 'dialed the vetted IP, not a name and not a re-resolve');
    assert.equal(lookups.filter((h) => h === 'rebind.example').length, 1, 'resolved exactly once');
  });

  test('DNS rebinding on the plain-http path: the second (private) answer is never used', async () => {
    answers.set('rebind.example', ['192.0.2.1', '127.0.0.1']);   // TEST-NET-1 is blocked, so use the policy
    process.env.OUTBOUND_ALLOW_HOSTS = '192.0.2.0/24';
    await withProxy({ connectTimeoutMs: 1500 }, async (port) => {
      const resp = await raw(port, `GET http://rebind.example:${target.port}/rb HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`, { timeoutMs: 5000 });
      assert.equal(statusOf(resp), 502, 'it dialed the vetted (unreachable) address and gave up: ' + resp);
    });
    assert.equal(target.seen.requests.length, 0, 'the loopback target was never reached');
    assert.equal(lookups.filter((h) => h === 'rebind.example').length, 1, 'resolved exactly once');
  });

  test('plain-http forward to a private target is refused (name, literal, metadata)', async () => {
    answers.set('evil.example', ['10.1.2.3']);
    await withProxy({}, async (port) => {
      for (const u of [`http://evil.example:${target.port}/x`, `http://127.0.0.1:${target.port}/x`, 'http://169.254.169.254/latest/meta-data/', `http://localhost:${target.port}/`]) {
        answers.set('localhost', ['127.0.0.1']);
        const resp = await raw(port, `GET ${u} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
        assert.equal(statusOf(resp), 403, u);
      }
    });
    assert.equal(target.seen.requests.length, 0);
  });

  test('an allowed target works on both paths, through the guard policy (OUTBOUND_ALLOW_HOSTS)', async () => {
    process.env.OUTBOUND_ALLOW_HOSTS = 'allowed.example';
    answers.set('allowed.example', ['127.0.0.1']);
    await withProxy({}, async (port) => {
      const fwd = await raw(port, `GET http://allowed.example:${target.port}/fwd HTTP/1.1\r\nHost: allowed.example\r\nConnection: close\r\n\r\n`);
      assert.equal(statusOf(fwd), 200, fwd);
      assert.match(fwd, /hello from target/);
      assert.equal(statusOf(await tunnelGet(port, `allowed.example:${target.port}`, '/tun')), 200);
    });
    assert.deepEqual(target.seen.requests, ['GET /fwd', 'GET /tun']);
  });

  test('this server\'s own origin: GET/HEAD only, only when configured, never a tunnel or upgrade', async () => {
    const origin = `http://127.0.0.1:${target.port}`;
    await withProxy({}, async (port) => {
      const resp = await raw(port, `GET ${origin}/api/widgets/w/render HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      assert.equal(statusOf(resp), 403, 'not configured: loopback is just another private address');
    });
    await withProxy({ localOrigins: () => origin }, async (port) => {
      const ok = await raw(port, `GET ${origin}/api/widgets/w/render HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      assert.equal(statusOf(ok), 200, ok);
      const post = await raw(port, `POST ${origin}/api/devices HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`);
      assert.equal(statusOf(post), 403, 'no writes to this server');
      assert.equal(statusOf(await tunnelGet(port, `127.0.0.1:${target.port}`)), 403, 'no opaque tunnel (Chromium tunnels every WebSocket)');
      const up = await raw(port, `GET ${origin}/socket.io/ HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
      assert.equal(statusOf(up), 403, 'no upgrade over the forward path');
      // A different port on loopback is not this server.
      const other = await raw(port, `GET http://127.0.0.1:1/ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      assert.equal(statusOf(other), 403);
    });
    assert.deepEqual(target.seen.requests, ['GET /api/widgets/w/render']);
    assert.equal(target.seen.upgrades.length, 0);
  });

  test('bad input and dead upstreams answer an error and leave the proxy running', async () => {
    process.env.OUTBOUND_ALLOW_HOSTS = 'allowed.example';
    answers.set('allowed.example', ['127.0.0.1']);
    const dead = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
    await withProxy({ connectTimeoutMs: 2000 }, async (port) => {
      assert.equal(statusOf(await raw(port, 'CONNECT nonsense HTTP/1.1\r\n\r\n')), 400);
      assert.equal(statusOf(await raw(port, 'CONNECT host:99999 HTTP/1.1\r\n\r\n')), 400);
      assert.equal(statusOf(await raw(port, 'GET /relative HTTP/1.1\r\nHost: x\r\n\r\n')), 400);
      assert.equal(statusOf(await raw(port, `CONNECT allowed.example:${dead} HTTP/1.1\r\n\r\n`)), 502);
      assert.equal(statusOf(await raw(port, `GET http://allowed.example:${dead}/ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)), 502);
      await raw(port, 'garbage\r\n\r\n');
      const ok = await raw(port, `GET http://allowed.example:${target.port}/still HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      assert.equal(statusOf(ok), 200, 'still serving after the errors');
    });
  });

  test('close() ends open tunnels and stops listening', async () => {
    process.env.OUTBOUND_ALLOW_HOSTS = 'allowed.example';
    answers.set('allowed.example', ['127.0.0.1']);
    proxy = createRenderEgressProxy({});
    const port = await proxy.listen();
    const s = net.connect(port, '127.0.0.1');
    s.on('error', () => {});
    await new Promise((r) => { s.once('data', r); s.write(`CONNECT allowed.example:${target.port} HTTP/1.1\r\n\r\n`); });
    const closed = new Promise((r) => s.once('close', r));
    await proxy.close();
    await closed;
    await assert.rejects(() => new Promise((res, rej) => { const c = net.connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); res(); }); c.on('error', rej); }));
  });
});

describe('the browser is launched behind the proxy', () => {
  test('getBrowser passes --proxy-server to a listening proxy, removes the loopback bypass, and closes it with the browser', async () => {
    const er = require('../lib/embedded-render');
    const pupPath = require.resolve('puppeteer-core');
    const hadCache = require.cache[pupPath];
    const savedChrome = process.env.CHROME_PATH;
    let args = null;
    const fakeBrowser = { connected: true, newPage: async () => ({}), close: async () => {}, on() {}, process() { return null; } };
    await er.closeBrowser();
    require.cache[pupPath] = { id: pupPath, filename: pupPath, loaded: true, exports: { launch: async (o) => { args = o.args; return fakeBrowser; } } };
    process.env.CHROME_PATH = process.execPath;
    try {
      await er.getBrowser();
      const proxyArg = args.find((a) => a.startsWith('--proxy-server='));
      assert.ok(proxyArg, 'a --proxy-server argument');
      assert.ok(args.includes('--proxy-bypass-list=<-loopback>'), 'loopback is NOT bypassed');
      const port = Number(/^--proxy-server=http:\/\/127\.0\.0\.1:(\d+)$/.exec(proxyArg)[1]);
      await new Promise((res, rej) => { const c = net.connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); res(); }); c.on('error', rej); });
      await er.closeBrowser();
      await assert.rejects(() => new Promise((res, rej) => { const c = net.connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); res(); }); c.on('error', rej); }), 'proxy closed with the browser');
    } finally {
      await er.closeBrowser();
      if (hadCache) require.cache[pupPath] = hadCache; else delete require.cache[pupPath];
      if (savedChrome === undefined) delete process.env.CHROME_PATH; else process.env.CHROME_PATH = savedChrome;
    }
  });
});

// ── End to end with a real Chromium ──
function findChrome() {
  for (const c of [process.env.CHROME_PATH, process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium']) {
    try { if (c && fs.statSync(c).isFile()) return c; } catch { /* next */ }
  }
  return null;
}
let hasPuppeteer = true;
try { require.resolve('puppeteer-core'); } catch { hasPuppeteer = false; }
const CHROME = findChrome();
const E2E_SKIP = !hasPuppeteer ? 'puppeteer-core not installed' : (!CHROME ? 'no Chrome binary found (set CHROME_PATH)' : false);

describe('a real page in the server-side Chromium', { skip: E2E_SKIP }, () => {
  let target, er, savedChrome;
  before(async () => {
    stubDns();
    target = await startTarget();
    savedChrome = process.env.CHROME_PATH;
    process.env.CHROME_PATH = CHROME;
    er = require('../lib/embedded-render');
    await er.closeBrowser();
  });
  after(async () => {
    await er.closeBrowser();
    unstubDns();
    target.srv.close();
    delete process.env.OUTBOUND_ALLOW_HOSTS;
    if (savedChrome === undefined) delete process.env.CHROME_PATH; else process.env.CHROME_PATH = savedChrome;
  });

  test('a WebSocket to loopback, to metadata, or to a name that resolves private is refused; an allowed one connects', async () => {
    process.env.OUTBOUND_ALLOW_HOSTS = 'allowed.test';
    answers.clear();
    answers.set('allowed.test', ['127.0.0.1']);
    answers.set('private.test', ['127.0.0.1']);
    // The interception check sees a public answer, the proxy's own lookup the private one.
    answers.set('rebind.test', ['93.184.216.34', '127.0.0.1']);
    const p = target.port;
    const html = `<!DOCTYPE html><html><body>ws<script>
      new WebSocket('ws://127.0.0.1:${p}/direct-loopback');
      new WebSocket('ws://localhost:${p}/localhost');
      new WebSocket('ws://169.254.169.254/metadata');
      new WebSocket('ws://private.test:${p}/private-name');
      fetch('http://rebind.test:${p}/rebind-fetch').catch(() => {});
      new WebSocket('ws://allowed.test:${p}/allowed');
    </script></body></html>`;
    const png = await er.renderPlayerFrame({ html }, { width: 160, height: 90 });
    assert.ok(Buffer.isBuffer(png));
    const until = Date.now() + 5000;
    while (!target.seen.upgrades.includes('/allowed') && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(target.seen.upgrades, ['/allowed'], 'only the allowed WebSocket reached the target');
    assert.deepEqual(target.seen.requests, [], 'the rebinding fetch never reached the private address');
  });

  test('a raster page on this server\'s own origin still loads through the proxy (GET only, no WebSocket back to it)', async () => {
    const saved = global.__localApiOrigin;
    global.__localApiOrigin = `http://127.0.0.1:${target.port}`;
    target.seen.requests.length = 0; target.seen.upgrades.length = 0;
    try {
      const png = await er.renderPlayerFrame({ path: '/api/widgets/w1/render' }, { width: 160, height: 90 });
      assert.ok(Buffer.isBuffer(png));
      assert.ok(target.seen.requests.includes('GET /api/widgets/w1/render'), JSON.stringify(target.seen.requests));
      const html = `<!DOCTYPE html><html><body><script>new WebSocket('ws://127.0.0.1:${target.port}/socket.io/');</script></body></html>`;
      await er.renderPlayerFrame({ html }, { width: 160, height: 90 });
      await new Promise((r) => setTimeout(r, 500));
      assert.deepEqual(target.seen.upgrades, [], 'the read-only exception never opens a WebSocket to this server');
    } finally {
      if (saved === undefined) delete global.__localApiOrigin; else global.__localApiOrigin = saved;
    }
  });
});
