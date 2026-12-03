'use strict';

/*
 * The SELF-HOSTED transport for lib/ai-fetch.js. Kept in its own file because it follows
 * redirects, and the hosted (guarded) transport in ai-fetch.js must never read a Location header
 * (test/ai-ssrf.test.js checks that file for it).
 */

const http = require('http');
const https = require('https');

const MAX_BYTES = 40 * 1024 * 1024;
function abortError() { const e = new Error('The operation was aborted'); e.name = 'AbortError'; return e; }

/*
 * ⚠️ SELF-HOSTED: NOT THE GLOBAL fetch, BECAUSE IT GIVES UP AT 300 s ON ITS OWN.
 *
 * Node's fetch (undici) has a default headersTimeout and bodyTimeout of 300 s, and Node exposes no
 * way to change them without the undici package. Ollama, LM Studio and llama.cpp with stream:false
 * send their headers only when the whole answer is ready, so a slow local model at "AI model speed"
 * 2x or 4x (lib/ai-timeout.js) died at 300 s with "fetch failed" whatever our own timer allowed.
 *
 * So the self-hosted path uses node:http directly, which has no timeout of its own: the caller's
 * AbortController (scaled by lib/ai-timeout) is the only clock. Same small response object as the
 * hosted path. Redirects are followed as fetch follows them (at most 5; 303, and 301/302 after a
 * POST, become a GET without a body; the Authorization header is dropped when the origin changes;
 * every hop passes the caller's `checkHop`). Connecting is limited to CONNECT_TIMEOUT_MS (below).
 */
async function selfHostedFetch(urlString, opts = {}) {
  /*
   * The outbound ledger names the feature from the CALLER's stack (lib/outbound-ledger.js). A
   * redirect hop is made after an await, when the caller is no longer on the stack, so the context
   * is captured once here and every hop runs inside it, as the fetch wrapper's captureContext did.
   */
  let ledgerCtx = null;
  try { ledgerCtx = require('./outbound-ledger').captureContext(); } catch { /* no ledger */ }
  return hop(urlString, opts, 0, ledgerCtx);
}

/*
 * ⚠️ A CONNECT TIMEOUT, NOT SCALED, AND NOT A "TIMEOUT". node:http has none: a powered-off box that
 * drops packets would hold the request until the caller's whole (scaled) budget ran out, minutes.
 * undici gave up connecting after 10 s; so does this. It is reported as a plain connection error
 * (code ECONNECT_TIMEOUT, not AbortError), so callers fail fast as before instead of treating it as
 * a slow model and starting the one-shot fallback against a server that is not there.
 */
const CONNECT_TIMEOUT_MS = 10000;
function connectTimeoutError(host, ms) {
  return Object.assign(new Error(`could not connect to ${host} within ${Math.round(ms / 1000)} s (is the AI server on and reachable?)`), { code: 'ECONNECT_TIMEOUT' });
}

async function hop(urlString, opts, hops, ledgerCtx) {
  const { method = 'GET', headers = {}, body = null, signal, maxBytes = MAX_BYTES, checkHop = null, connectTimeoutMs = CONNECT_TIMEOUT_MS } = opts;
  const url = new URL(urlString);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new TypeError('fetch failed: unsupported scheme');
  // As fetch does: a password in the URL is refused, not sent (callers scrub the URL before logging).
  if (url.username || url.password) throw new TypeError(`Request cannot be constructed from a URL that includes credentials: ${urlString}`);
  if (signal && signal.aborted) throw abortError();
  const bodyBuf = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
  const hdrs = { ...headers };
  if (bodyBuf) hdrs['content-length'] = String(bodyBuf.length);
  const send = () => new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const reqOpts = { method, headers: hdrs, agent: false };
    // Tests only: a socket of their own (with agent:false, Node would ignore createConnection).
    if (typeof opts._createConnection === 'function') { delete reqOpts.agent; reqOpts.createConnection = opts._createConnection; }
    const req = mod.request(url, reqOpts, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        resolve({ redirect: new URL(res.headers.location, url).toString(), status: res.statusCode });
        return;
      }
      const chunks = []; let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) { res.destroy(new Error('response too large')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode, resHeaders: res.headers, buf: Buffer.concat(chunks) }));
      res.on('error', (e) => reject(signal && signal.aborted ? abortError() : e));
    });
    let connectTimer = setTimeout(() => { connectTimer = null; req.destroy(connectTimeoutError(url.host, connectTimeoutMs)); }, connectTimeoutMs);
    const connected = () => { if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; } };
    req.on('socket', (sock) => { if (sock.connecting) sock.once('connect', connected); else connected(); });
    const onAbort = () => req.destroy(abortError());
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    req.on('close', () => { connected(); if (signal) signal.removeEventListener('abort', onAbort); });
    req.on('error', (e) => reject(signal && signal.aborted ? abortError() : e));
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
  let ledger = null;
  try { ledger = require('./outbound-ledger'); } catch { /* */ }
  const out = await (ledger && ledgerCtx ? ledger.withContext(ledgerCtx, send) : send());
  if (out.redirect) {
    if (hops >= 5) throw new TypeError('fetch failed: too many redirects');
    const next = new URL(out.redirect);
    if (next.protocol !== 'https:' && next.protocol !== 'http:') throw new TypeError('fetch failed: redirect to an unsupported scheme');
    /*
     * ⚠️ EVERY HOP PASSES THE CALLER'S POLICY, not only the first. Under "only private AI" an
     * allowed LAN host answering 307 to a public host would otherwise receive the prompt again
     * there. checkHop throws (or returns false) to refuse; nothing is sent to the refused address.
     */
    if (typeof checkHop === 'function') {
      const ok = await checkHop(next.toString());
      if (ok === false) throw Object.assign(new Error(`redirect to ${next.host} refused`), { code: 'REDIRECT_REFUSED' });
    }
    const toGet = out.status === 303 || ((out.status === 301 || out.status === 302) && method === 'POST');
    const nextHeaders = { ...headers };
    if (next.origin !== url.origin) for (const k of Object.keys(nextHeaders)) if (k.toLowerCase() === 'authorization') delete nextHeaders[k];
    if (toGet) for (const k of Object.keys(nextHeaders)) if (/^content-(type|length)$/i.test(k)) delete nextHeaders[k];
    return hop(next.toString(), { ...opts, headers: nextHeaders, method: toGet ? 'GET' : method, body: toGet ? null : body }, hops + 1, ledgerCtx);
  }
  const { status, resHeaders, buf } = out;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n) => { const v = resHeaders[String(n).toLowerCase()]; return v == null ? null : String(v); } },
    text: async () => buf.toString('utf8'),
    json: async () => JSON.parse(buf.toString('utf8')),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  };
}

module.exports = { selfHostedFetch, CONNECT_TIMEOUT_MS };
