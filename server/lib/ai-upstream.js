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

const { aiFetch } = require('./ai-fetch');

const LOG_BODY_CHARS = 300;

function scrubSecrets(text, key) {
  let s = String(text == null ? '' : text);
  if (key && key !== 'none' && key.length >= 4) s = s.split(key).join('[redacted]');
  return s
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[redacted]')
    .replace(/\b(sk|xai)-[A-Za-z0-9_-]{8,}/g, '[redacted]');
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

/** A 400 that says the temperature value (or the parameter itself) is not accepted. */
function isTemperatureRejection(status, text) {
  return status === 400
    && /temperature/i.test(text || '')
    && /unsupported|not supported|does not support|only the default|unknown|unrecognized/i.test(text || '');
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
  });

  const fail = (status, text) => {
    warnUpstreamFailure({ scope, workspaceId, url, model: body && body.model, status, body: text, key, logBody });
  };

  let res;
  try { res = await send(body); } catch (e) { 
    fail(e && e.name === 'AbortError' ? 'timeout' : 'network', e && e.message);
    throw e;
  }
  if (res.ok) return res;

  let text = await res.text().catch(() => '');
  if (body && Object.prototype.hasOwnProperty.call(body, 'temperature') && isTemperatureRejection(res.status, text)) {
    const { temperature, ...rest } = body; // eslint-disable-line no-unused-vars
    try { res = await send(rest); } catch (e) {
      fail(e && e.name === 'AbortError' ? 'timeout' : 'network', e && e.message);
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
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

module.exports = { chatCompletions, warnUpstreamFailure, scrubSecrets, isTemperatureRejection, hostOf };
