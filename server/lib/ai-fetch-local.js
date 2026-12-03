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
 * POST, become a GET without a body; the Authorization header is dropped when the origin changes).
 */
async function selfHostedFetch(urlString, opts = {}, hops = 0) {
  const { method = 'GET', headers = {}, body = null, signal, maxBytes = MAX_BYTES } = opts;
  const url = new URL(urlString);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new TypeError('fetch failed: unsupported scheme');
  // As fetch does: a password in the URL is refused, not sent (callers scrub the URL before logging).
  if (url.username || url.password) throw new TypeError(`Request cannot be constructed from a URL that includes credentials: ${urlString}`);
  if (signal && signal.aborted) throw abortError();
  const bodyBuf = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
  const hdrs = { ...headers };
  if (bodyBuf) hdrs['content-length'] = String(bodyBuf.length);
  const out = await new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(url, { method, headers: hdrs, agent: false }, (res) => {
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
    const onAbort = () => req.destroy(abortError());
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    req.on('close', () => { if (signal) signal.removeEventListener('abort', onAbort); });
    req.on('error', (e) => reject(signal && signal.aborted ? abortError() : e));
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
  if (out.redirect) {
    if (hops >= 5) throw new TypeError('fetch failed: too many redirects');
    const next = new URL(out.redirect);
    const toGet = out.status === 303 || ((out.status === 301 || out.status === 302) && method === 'POST');
    const nextHeaders = { ...headers };
    if (next.origin !== url.origin) for (const k of Object.keys(nextHeaders)) if (k.toLowerCase() === 'authorization') delete nextHeaders[k];
    if (toGet) for (const k of Object.keys(nextHeaders)) if (/^content-(type|length)$/i.test(k)) delete nextHeaders[k];
    return selfHostedFetch(next.toString(), { ...opts, headers: nextHeaders, method: toGet ? 'GET' : method, body: toGet ? null : body }, hops + 1);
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

module.exports = { selfHostedFetch };
