'use strict';

/*
 * The server's requests to an AI endpoint a workspace admin typed (an OpenAI-compatible API, a
 * ComfyUI host) and to the image URL such an endpoint hands back.
 *
 * ⚠️ HOSTED MODE VETS THE ADDRESS IT CONNECTS TO, NOT THE STRING IT WAS GIVEN
 * The old check was a hostname regex, so a name that
 * resolves to 127.0.0.1 (localtest.me), an IPv6-mapped literal ([::ffff:7f00:1]), a redirect, or
 * the `data[0].url` an endpoint returns all reached the host's private network and the response
 * came back to the tenant. Now every resolved address is vetted (lib/storage/endpoint-guard), the
 * socket is pinned to it (no DNS rebinding), and redirects are not followed.
 *
 * Self-hosted instances skip the address checks: pointing at Ollama on localhost or the LAN is the
 * point. They do NOT use the global fetch, though (see selfHostedFetch below).
 *
 * Returns a small fetch-shaped object (ok, status, headers.get, text, json, arrayBuffer) so the
 * call sites read the same as before. An aborted signal rejects with name 'AbortError', as fetch does.
 */

const net = require('net');
const http = require('http');
const https = require('https');
const config = require('../config');
const { guardedLookup, vetRequestHost } = require('./storage/endpoint-guard');

const MAX_BYTES = 40 * 1024 * 1024;   // a 2k PNG is a few MB; this only stops an endless body
// Vets the address the socket is handed (so a name cannot rebind between check and connect).
const lookup = guardedLookup({ allowPrivate: false });
/*
 * 3.0 Private AI (docs/private-ai.md): ONE host an operator allowed for an organization's local AI
 * server (lib/private-ai.js, ai_private_hosts). Only that host's request gets this lookup; it still
 * refuses cloud metadata and link-local, and every other host keeps the strict one above.
 */
const privateLookup = guardedLookup({ allowPrivate: true });
const hostKey = (h) => String(h || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

function blocked() { return new Error('Endpoint URL not allowed (private/internal addresses are blocked on this instance)'); }
function abortError() { const e = new Error('The operation was aborted'); e.name = 'AbortError'; return e; }

async function guardedFetch(urlString, { method = 'GET', headers = {}, body = null, signal, maxBytes = MAX_BYTES, privateHosts = null } = {}) {
  const url = new URL(urlString);
  // Exact host match only: no suffixes, no ranges. See privateLookup above.
  const allowPrivate = Array.isArray(privateHosts) && privateHosts.includes(hostKey(url.hostname));
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Endpoint URL not allowed (scheme)');
  if (url.username || url.password) throw new Error('Endpoint URL not allowed (credentials in URL)');
  if (signal && signal.aborted) throw abortError();
  // Node never calls `lookup` for an IP literal, so literals (and metadata names) are vetted here.
  try { if (allowPrivate) vetRequestHost(url.hostname, { allowPrivate: true }); else vetRequestHost(url.hostname); }
  catch { throw blocked(); }
  const bodyBuf = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
  const hdrs = { ...headers };
  if (bodyBuf) hdrs['content-length'] = String(bodyBuf.length);

  const { status, resHeaders, buf } = await new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(url, {
      method, headers: hdrs, lookup: allowPrivate ? privateLookup : lookup, agent: false,
      servername: net.isIP(url.hostname.replace(/^\[|\]$/g, '')) ? undefined : url.hostname,
    }, (res) => {
      const chunks = []; let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) { res.destroy(new Error('response too large')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode, resHeaders: res.headers, buf: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    const onAbort = () => req.destroy(abortError());
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    req.on('close', () => { if (signal) signal.removeEventListener('abort', onAbort); });
    req.on('error', (e) => reject(signal && signal.aborted ? abortError() : (e && e.name === 'SsrfError' ? blocked() : e)));
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });

  // A redirect is answered as what it is: not followed, so it cannot walk to a private address.
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n) => { const v = resHeaders[String(n).toLowerCase()]; return v == null ? null : String(v); } },
    text: async () => buf.toString('utf8'),
    json: async () => JSON.parse(buf.toString('utf8')),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  };
}

// Self-hosted requests: node:http with no clock of its own (lib/ai-fetch-local.js says why).
const { selfHostedFetch } = require('./ai-fetch-local');

/*
 * Is this error a timeout of the HTTP client itself (not our AbortController)? undici's own
 * header and body timeouts (UND_ERR_HEADERS_TIMEOUT / UND_ERR_BODY_TIMEOUT, usually as the `cause`
 * of "fetch failed"). Callers report these as a timeout, which lets the
 * planned generation fall back to the one-shot prompt instead of treating them as fatal.
 */
function isClientTimeout(e) {
  for (let x = e, i = 0; x && i < 4; x = x.cause, i++) {
    const code = String(x.code || '');
    const name = String(x.name || '');
    // A CONNECT timeout is deliberately not here: a server that is not there is a connection error
    // (fail fast), not a slow model (fall back). See lib/ai-fetch-local.js CONNECT_TIMEOUT_MS.
    if (code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT') return true;
    if (name === 'HeadersTimeoutError' || name === 'BodyTimeoutError' || name === 'TimeoutError') return true;
  }
  return false;
}

let override = null;
/** Tests point this at a pretend endpoint; null restores the real transport. */
function _setTransport(fn) { override = fn || null; }

/*
 * ⚠️ "ONLY PRIVATE AI" ON EVERY REDIRECT HOP. The caller checked the first address against its
 * organization's policy (lib/private-ai.js policyCheck); the self-hosted transport follows
 * redirects, so each further address is checked the same way before anything is sent to it.
 * Callers pass `workspaceId` for this; without it (or with the policy off) nothing changes.
 */
function policyHop(workspaceId) {
  if (!workspaceId) return null;
  // Read only when a redirect actually happens: most requests never need the policy at all.
  return async (nextUrl) => {
    const privateAi = require('./private-ai');
    if (!privateAi.onlyPrivateForWorkspace(workspaceId)) return true;
    const refused = await privateAi.policyCheck(workspaceId, [nextUrl]);
    if (refused) {
      let host = '';
      try { host = new URL(nextUrl).host; } catch { /* */ }
      throw Object.assign(new Error(`The AI server redirected to ${host || 'another address'}, which is not on a private network. Your organization allows private AI only, so the request was not sent there.`), { code: 'REDIRECT_REFUSED', status: 403 });
    }
    return true;
  };
}

function aiFetch(url, opts) {
  if (override) return override(url, opts);
  if (config.selfHosted) {
    // privateHosts and workspaceId are ours: on a self-hosted server every address is reachable
    // anyway; workspaceId only feeds the per-hop policy check.
    const { privateHosts, workspaceId, ...rest } = opts || {}; // eslint-disable-line no-unused-vars
    const checkHop = policyHop(workspaceId);
    return selfHostedFetch(url, checkHop ? { ...rest, checkHop } : rest);
  }
  return guardedFetch(url, opts);
}

/** A timeout of either kind: our own AbortController timer, or the HTTP client's own (isClientTimeout). */
function isTimeoutError(e) { return !!(e && (e.name === 'AbortError' || isClientTimeout(e))); }

module.exports = { aiFetch, guardedFetch, selfHostedFetch, isClientTimeout, isTimeoutError, policyHop, _setTransport };
