'use strict';

/*
 * Talking to an operator's OpenAI-compatible chat endpoint, and saying so in the server log when
 * it refuses.
 *
 * ⚠️ ONE HELPER FOR EVERY /chat/completions CALL. Newer OpenAI chat models only accept the default
 * temperature and answer anything else with
 *
 *     400 "Unsupported value: 'temperature' does not support 0.6 with this model.
 *          Only the default (1) value is supported."
 *
 * Local and compatible models are better with a lower temperature, so the request keeps sending it
 * and drops it on ONE retry, only for a 400 that names `temperature` as unsupported. Same bounded
 * shape as the image `size` retry in lib/image-gen.js: a general "retry without whatever it
 * complained about" loop would paper over a wrong model, a dead key or a rejected prompt.
 *
 * ⚠️ THE LOG LINE NEVER CARRIES THE KEY. The upstream body is cut to 300 characters and scrubbed
 * of the key itself, any Bearer token and anything shaped like an sk-/xai- key, in case an endpoint
 * echoes the Authorization header back. The URL is logged as its host only: a path or query can
 * hold a token on some self-hosted shims.
 */

const { aiFetch, isTimeoutError } = require('./ai-fetch');

const LOG_BODY_CHARS = 300;

function scrubSecrets(text, key) {
  let s = String(text == null ? '' : text);
  if (key && key !== 'none' && key.length >= 4) {
    s = s.split(key).join('[redacted]');
    // The same key as it appears inside a JSON string, where "/" may be written "\/".
    const jsonKey = key.split('/').join('\\/');
    if (jsonKey !== key) s = s.split(jsonKey).join('[redacted]');
  }
  return s
    // Credentials in a URL (https://user:pass@host): fetch quotes the URL when it refuses one.
    .replace(/(\/\/)[^\s/@'"]+@/g, '$1[redacted]@')
    // Bearer tokens, including JSON-escaped ones ("\/" for "/").
    .replace(/(Bearer\s+)(?:\\\/|[A-Za-z0-9._~+/=-]){8,}/gi, '$1[redacted]')
    .replace(/\b(sk|xai)-[A-Za-z0-9_-]{8,}/g, '[redacted]')
    // Google API keys.
    .replace(/\bAIza[0-9A-Za-z_-]{35}\b/g, '[redacted]')
    // Azure-style 32-hex keys, only right after a key-ish label so ids elsewhere survive.
    .replace(/((?:api[-_ ]?key|key|token)["']?\s*[:=]\s*["']?)[0-9a-fA-F]{32}\b/gi, '$1[redacted]');
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return '(invalid url)'; }
}

/*
 * One console.warn per failed upstream AI call. `body` is omitted (logBody: false) where the
 * caller has promised not to keep request content, since an error body can echo the prompt.
 */
function warnUpstreamFailure({ scope, workspaceId, url, model, status, body, key, logBody = true }) {
  const parts = [
    `[ai] ${scope || 'upstream'} call failed:`,
    `workspace=${workspaceId == null ? '-' : workspaceId}`,
    `host=${hostOf(url)}`,
    `model=${model || '(default)'}`,
    `status=${status}`,
  ];
  if (logBody && body) {
    // Scrub BEFORE cutting, so a key straddling the cut point is still recognised whole.
    const clean = scrubSecrets(body, key).replace(/\s+/g, ' ').slice(0, LOG_BODY_CHARS);
    parts.push(`body=${clean}`);
  }
  console.warn(parts.join(' '));
}

/** The `param` an OpenAI-style error body names, if it is JSON and names one. */
function errorParam(text) {
  try {
    const j = JSON.parse(text);
    const e = j && (j.error || j);
    return e && typeof e.param === 'string' ? e.param : null;
  } catch { return null; }
}

/*
 * A 400 that says the temperature value (or the parameter itself) is not accepted. Tight on
 * purpose: signage prompts say "temperature" all the time (weather slides), and an endpoint that
 * echoes the prompt in an unrelated 400 must not buy a pointless retry.
 */
function isTemperatureRejection(status, text) {
  if (status !== 400) return false;
  const t = String(text || '');
  const param = errorParam(t);
  // An error about another param can still quote a prompt that says "temperature ... unsupported".
  if (param && param !== 'temperature') return false;
  if (param === 'temperature' && /unsupported|not supported|does not support|only the default/i.test(t)) return true;
  return /unsupported (value|parameter):\s*'?temperature\b/i.test(t)
    || /'?temperature'?\s+(is not supported|does not support|is unsupported)/i.test(t);
}

/**
 * POST a chat-completions request. Returns a fetch-shaped response ({ok, status, json(), text()});
 * a failed response's text() can be read again because it was already read here.
 *
 * Network errors (including AbortError) are logged and rethrown, so callers keep their own
 * timeout and "could not reach" wording.
 */
async function chatCompletions({ url, key, body, signal, privateHosts, workspaceId, scope = 'chat', logBody = true, fx = aiFetch }) {
  const send = (b) => fx(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(b),
    signal,
    privateHosts,
    // Lets aiFetch hold every redirect hop to the organization's "only private AI" policy.
    workspaceId,
  });

  const fail = (status, text) => {
    warnUpstreamFailure({ scope, workspaceId, url, model: body && body.model, status, body: text, key, logBody });
  };

  let res;
  try { res = await send(body); } catch (e) { 
    fail(isTimeoutError(e) ? 'timeout' : 'network', e && e.message);
    throw e;
  }
  if (res.ok) return res;

  let text = await res.text().catch(() => '');
  if (body && Object.prototype.hasOwnProperty.call(body, 'temperature') && isTemperatureRejection(res.status, text)) {
    const { temperature, ...rest } = body; // eslint-disable-line no-unused-vars
    try { res = await send(rest); } catch (e) {
      fail(isTimeoutError(e) ? 'timeout' : 'network', e && e.message);
      throw e;
    }
    if (res.ok) return res;
    text = await res.text().catch(() => '');
  }

  fail(res.status, text);
  const status = res.status;
  return {
    ok: false,
    status,
    // Scrubbed: callers show part of this to whoever pressed the button, not only the key's owner.
    text: async () => scrubSecrets(text, key),
    json: async () => JSON.parse(scrubSecrets(text, key)),
  };
}

/*
 * Same scheme, host and port: the rule for where a saved key may be sent (routes/ai.js,
 * lib/a11y/captions.js). An opaque origin ("null": data:, file:, blob: and friends) never matches
 * anything, not even itself.
 */
function sameOrigin(a, b) {
  try {
    const x = new URL(a).origin;
    const y = new URL(b).origin;
    return x !== 'null' && y !== 'null' && x === y;
  } catch { return false; }
}

module.exports = { chatCompletions, warnUpstreamFailure, scrubSecrets, isTemperatureRejection, errorParam, hostOf, sameOrigin };
