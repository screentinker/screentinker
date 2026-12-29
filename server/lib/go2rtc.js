'use strict';
/*
 * The media plane: ScreenTinker's thin, fail-soft client for an OPTIONAL go2rtc sidecar.
 *
 * go2rtc does the WebRTC/MSE/HLS restreaming; ScreenTinker never becomes an SFU. This module is the
 * only thing in the app that talks to go2rtc's admin API, and it exists so three properties hold:
 *
 *   1. OPTIONAL. If GO2RTC_URL is unset or go2rtc is down, every function degrades to "no live
 *      video" and the caller falls back to the existing screenshot path. The app boots and the
 *      Devices page works with no sidecar at all. Nothing here throws into a request.
 *
 *   2. WORKSPACE-SAFE STREAM NAMES. A stream is named from its workspace AND device, so one
 *      workspace can never name, and therefore never subscribe to, another's stream. The name is
 *      derived deterministically and sanitised to the charset go2rtc accepts.
 *
 *   3. THE ADMIN PORT STAYS PRIVATE. The browser never gets GO2RTC_URL or its credentials; it signals
 *      through a ScreenTinker route that proxies to go2rtc (routes/devices live endpoints). This
 *      module is server-side only.
 */
const crypto = require('crypto');
const config = require('../config');

// go2rtc stream names allow [A-Za-z0-9._-]. Workspace and device ids are UUIDs (safe), but a hash
// keeps the name bounded and stable even if an id ever carries something uglier, and it means the
// raw ids are not sitting in a name a misconfigured go2rtc might log. Prefix keeps them greppable.
function streamName(workspaceId, deviceId) {
  if (!workspaceId || !deviceId) return null;
  const h = crypto.createHash('sha256').update(`${workspaceId}:${deviceId}`).digest('hex').slice(0, 24);
  return `st_${h}`;
}

// The reverse question the proxy must answer before honouring a signaling request: does this
// stream name belong to this workspace+device? Recomputing and comparing is the whole check — a
// name is only ever valid for the pair that produced it.
function streamBelongsTo(name, workspaceId, deviceId) {
  return !!name && name === streamName(workspaceId, deviceId);
}

// #talk — two-way intercom rides two one-directional Opus streams per device (go2rtc streams are
// one-producer, so a bidirectional call needs one each way):
//   dir 'dn' (downlink): operator mic -> device speaker  (dashboard publishes, device subscribes)
//   dir 'up' (uplink):   device mic   -> operator speaker (device publishes, dashboard subscribes)
// Same hashing as streamName so raw ids never sit in a go2rtc name; a distinct prefix keeps talk
// streams greppable and separate from the video stream.
function talkStreamName(workspaceId, deviceId, dir) {
  if (!workspaceId || !deviceId || (dir !== 'dn' && dir !== 'up')) return null;
  const h = crypto.createHash('sha256').update(`talk:${dir}:${workspaceId}:${deviceId}`).digest('hex').slice(0, 24);
  return `tk_${dir}_${h}`;
}

function talkStreamBelongsTo(name, workspaceId, deviceId) {
  return !!name && (name === talkStreamName(workspaceId, deviceId, 'dn') ||
                    name === talkStreamName(workspaceId, deviceId, 'up'));
}

// #talk broadcast (one-way PA): one shared downlink stream per group or per workspace. The operator
// publishes their mic to it once; every device in scope subscribes and plays it (listen-only). kind
// is 'group' or 'workspace', id the group/workspace id.
function broadcastTalkStreamName(kind, id) {
  if ((kind !== 'group' && kind !== 'workspace') || !id) return null;
  const h = crypto.createHash('sha256').update(`talkcast:${kind}:${id}`).digest('hex').slice(0, 24);
  return `tk_cast_${kind === 'group' ? 'g' : 'w'}_${h}`;
}

function baseUrl() {
  const u = config.go2rtcUrl;
  return u ? String(u).replace(/\/+$/, '') : null;
}
function enabled() { return !!baseUrl(); }

// Auth to go2rtc's own API. go2rtc's only API auth is HTTP basic (api.username / api.password in
// go2rtc.yaml, plus api.local_auth for loopback callers); it has no token setting and ignores a
// Bearer header. Never leaves the server, and the password is never logged.
//
// Precedence: GO2RTC_API_USERNAME + GO2RTC_API_PASSWORD; then GO2RTC_API_USERNAME with the deprecated
// GO2RTC_API_TOKEN as its password; then GO2RTC_BASIC_AUTH ("user:pass"). GO2RTC_API_TOKEN alone
// sends nothing: it never did anything go2rtc checks, and startupCheck() says so at boot.
function credentials() {
  const user = config.go2rtcApiUsername;
  if (user) {
    const pass = config.go2rtcApiPassword != null ? config.go2rtcApiPassword : config.go2rtcApiToken;
    return { user, pass: pass || '' };
  }
  if (config.go2rtcBasicAuth) {
    const raw = String(config.go2rtcBasicAuth);
    const i = raw.indexOf(':');
    return i < 0 ? { user: raw, pass: '' } : { user: raw.slice(0, i), pass: raw.slice(i + 1) };
  }
  return null;
}
function authHeaders() {
  const c = credentials();
  return c ? { Authorization: `Basic ${Buffer.from(`${c.user}:${c.pass}`).toString('base64')}` } : {};
}

// Every network call funnels through here so "go2rtc is optional and may be down" is expressed
// once: a short timeout, and null (never a throw) on any failure. A caller that gets null falls
// back to snapshots.
async function call(method, path, { body, headers, raw, noAuth } = {}) {
  const base = baseUrl();
  if (!base) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.go2rtcTimeoutMs);
  // noAuth: startupCheck's probe asks whether go2rtc answers WITHOUT credentials.
  const adminHeaders = noAuth ? () => ({}) : authHeaders;
  try {
    const res = await fetch(base + path, {
      method,
      headers: { ...adminHeaders(), ...(headers || {}) },
      body: body != null ? body : undefined,
      signal: ctrl.signal,
    });
    // A failed raw call keeps a short slice of the body: putStream/deleteStream need it to tell
    // go2rtc's "applied, but could not save my config" 400 from a real refusal.
    if (!res.ok) return raw ? { ok: false, status: res.status, text: (await res.text().catch(() => '')).slice(0, 300) } : null;
    if (raw) return { ok: true, status: res.status, text: await res.text(), contentType: res.headers.get('content-type') || '' };
    const ct = res.headers.get('content-type') || '';
    return ct.includes('application/json') ? res.json() : res.text();
  } catch (_) {
    return null;   // unreachable / timed out / aborted — treated as "no go2rtc"
  } finally {
    clearTimeout(timer);
  }
}

// Health, cached briefly so a Devices page full of tiles does not hammer the sidecar. A null answer
// means "assume no live video"; callers must not block on it.
let healthCache = { at: 0, ok: false };
async function healthy() {
  const now = Date.now();
  if (now - healthCache.at < config.go2rtcHealthTtlMs) return healthCache.ok;
  const r = await call('GET', '/api/streams', { raw: true });
  healthCache = { at: now, ok: !!(r && r.ok) };
  return healthCache.ok;
}
function _resetHealth() { healthCache = { at: 0, ok: false }; }   // tests

/*
 * go2rtc applies a stream PUT/DELETE in memory FIRST and only then patches go2rtc.yaml. When that
 * save fails it answers 400 with the save error even though the change took effect. Seen against
 * go2rtc 1.9.15, 1.10.0 and 1.11.0:
 *   - "open /config/go2rtc.yaml: read-only file system"   the config is mounted :ro (our compose sample)
 *   - "... permission denied"                             the file is not writable by go2rtc's user
 *   - "config file disabled"                              go2rtc was started without a config file
 *   - "yaml: line 5: did not find expected key"           its YAML patcher cannot edit `streams: {}`
 *   - "yaml: path not exist"                              DELETE of a stream that was never saved
 * Only those bodies are worth a second look, and even then the answer comes from GET /api/streams,
 * never from the body: a 400 for a bad source ("streams: source not supported") or anything else
 * is still a failure.
 */
const CONFIG_SAVE_FAILURE = /read-only file system|permission denied|config file disabled|^yaml: /i;
function isConfigSaveFailure(r) {
  return !!(r && !r.ok && r.status === 400 && CONFIG_SAVE_FAILURE.test(String(r.text || '').trim()));
}
let saveFailureLogged = false;
function noteSaveFailure(r) {
  if (saveFailureLogged) return;
  saveFailureLogged = true;
  console.log(`[go2rtc] go2rtc could not save its config (${String(r.text || '').trim().slice(0, 120)}); stream changes still apply in memory and are verified with GET /api/streams. Expected with a read-only go2rtc.yaml.`);
}
async function listStreams() {
  const streams = await call('GET', '/api/streams');
  return streams && typeof streams === 'object' ? streams : null;
}

// Register or update a stream's source. go2rtc's API is PUT /api/streams?name=&src=. Called only
// by the server, only when a device is (re)publishing. Returns true on success, false/absent
// otherwise — never throws.
async function putStream(name, src) {
  if (!name || !src) return false;
  const q = `?name=${encodeURIComponent(name)}&src=${encodeURIComponent(src)}`;
  const r = await call('PUT', '/api/streams' + q, { raw: true });
  if (r && r.ok) return true;
  if (!isConfigSaveFailure(r)) return false;
  noteSaveFailure(r);
  // A save failure means go2rtc got PAST its source validation and already stored streams[name]
  // with this source (a bad source 400s earlier with a different body). So existence is the check.
  // Comparing producer URLs would not work anyway: go2rtc masks user:pass@ and env: values in the
  // GET answer, and a dialled producer reports its connection, not {url}.
  return hasStream(name);
}
async function deleteStream(name) {
  if (!name) return false;
  const r = await call('DELETE', '/api/streams?src=' + encodeURIComponent(name), { raw: true });
  if (r && r.ok) return true;
  if (!isConfigSaveFailure(r)) return false;
  noteSaveFailure(r);
  const streams = await listStreams();
  return !!streams && !Object.prototype.hasOwnProperty.call(streams, name);
}
async function hasStream(name) {
  if (!name) return false;
  const streams = await listStreams();
  return !!(streams && Object.prototype.hasOwnProperty.call(streams, name));
}

// go2rtc's WHIP publish (POST /api/webrtc?dst=NAME) returns 404 for a stream that does not exist,
// and the streams API cannot create a truly empty one (PUT requires a src). 'webrtc:' is the
// documented inert placeholder for a stream that expects an inbound WebRTC producer, so we create
// the stream with that source before a player publishes into it. Idempotent: only creates when the
// stream is absent, so it never stacks duplicate placeholders. Verified against go2rtc 1.9.14 — a
// dst= publish to a webrtc:-sourced stream succeeds and a WHEP viewer receives the pushed frames.
async function ensureStream(name) {
  if (!name) return false;
  if (await hasStream(name)) return true;
  return putStream(name, 'webrtc:');
}

// Is a publisher ACTUALLY connected to this stream right now? A stream created by ensureStream
// always lists its inert placeholder producer ({url:"webrtc:"}), so mere existence is not enough to
// answer "is someone publishing?". A live WHIP producer shows up as an ADDITIONAL producer with a
// real connection: a remote_addr, medias and received bytes. So the honest signal is "any producer
// with a remote_addr". Used by GET /:id/live to choose webrtc vs the not_publishing snapshot.
async function hasActiveProducer(name) {
  if (!name) return false;
  const streams = await call('GET', '/api/streams');
  const st = streams && typeof streams === 'object' ? streams[name] : null;
  const producers = st && Array.isArray(st.producers) ? st.producers : [];
  return producers.some((pr) => pr && pr.remote_addr);
}

// Proxy a WebRTC SDP exchange for one stream. A ScreenTinker route POSTs the client's offer here
// after checking access; go2rtc answers with the SDP answer.
//
//   dir 'sub' (watch)    -> ?src=NAME : go2rtc SENDS this stream's media to the client (a dashboard
//                           watching a screen). The client offered recvonly.
//   dir 'pub' (publish)  -> ?dst=NAME : go2rtc RECEIVES the client's media INTO this stream (a web
//                           player publishing its screen), creating the stream if it does not exist.
//                           The client offered sendonly.
//
// The two are different query params to go2rtc, so this is not merely advisory: a publisher must
// hit dst or go2rtc has nothing to add the producer to.
async function webrtcExchange(name, sdpOffer, dir = 'sub') {
  if (!name || !sdpOffer) return null;
  const param = dir === 'pub' ? 'dst' : 'src';
  const r = await call('POST', `/api/webrtc?${param}=` + encodeURIComponent(name), {
    body: sdpOffer,
    headers: { 'Content-Type': 'application/sdp' },
    raw: true,
  });
  return (r && r.ok) ? { sdp: r.text, dir } : null;
}

// ICE servers handed to the browser: a STUN server always helps, TURN only if the operator
// configured one (needed when neither side can reach the other's host candidates, e.g. across
// NAT with UDP 8555 closed). Never includes go2rtc's admin credentials.
function iceServers() {
  const out = [];
  for (const u of config.go2rtcStunUrls) out.push({ urls: u });
  if (config.go2rtcTurnUrl) {
    const urls = String(config.go2rtcTurnUrl).split(',').map((u) => u.trim()).filter(Boolean);
    const s = { urls: urls.length === 1 ? urls[0] : urls };
    if (config.go2rtcTurnSecret) Object.assign(s, turnCredentials(config.go2rtcTurnSecret, config.go2rtcTurnTtl));
    else if (config.go2rtcTurnUser) { s.username = config.go2rtcTurnUser; s.credential = config.go2rtcTurnPass; }
    out.push(s);
  }
  return out;
}

/*
 * Time-limited TURN credentials (draft-uberti-behave-turn-rest; coturn `use-auth-secret`): the
 * username is "<unix expiry>:screentinker" and the password is base64(HMAC-SHA1(secret, username)).
 * The TURN server checks both without asking us, and refuses them after the expiry.
 * ⚠️ SHA-1 IS THE PROTOCOL, not a choice: coturn verifies exactly HMAC-SHA1, so any other hash makes
 * every credential fail. HMAC-SHA1 is a keyed MAC (SHA-1 collisions do not forge it), and the
 * credential lives for the TTL only. Do not "upgrade" it.
 */
function turnCredentials(secret, ttlSec, now = Date.now()) {
  const username = `${Math.floor(now / 1000) + ttlSec}:screentinker`;
  const credential = require('crypto').createHmac('sha1', String(secret)).update(username).digest('base64');
  return { username, credential };
}

/*
 * Boot-time check, called once from server.js after listen. Never throws, never blocks serving, and
 * never logs a credential. Two things it catches:
 *   1. env that looks like protection but is not (GO2RTC_API_TOKEN: go2rtc has no token setting);
 *   2. a go2rtc API that answers WITHOUT credentials, which is what anyone who followed our old docs
 *      (`api: token:` in go2rtc.yaml) is running. Anyone who can reach that port can create, delete
 *      and watch every stream.
 * Returns the messages it logged (tests read them).
 */
function configWarnings() {
  const out = [];
  if (config.go2rtcApiToken && !config.go2rtcApiUsername && config.go2rtcBasicAuth) {
    out.push('[go2rtc] GO2RTC_API_TOKEN is ignored (go2rtc has no token setting; GO2RTC_BASIC_AUTH is what is sent); remove it.');
  } else if (config.go2rtcApiToken && !config.go2rtcApiUsername) {
    out.push('[go2rtc] ⚠️ GO2RTC_API_TOKEN does nothing: go2rtc has no token setting and never checked it. If your go2rtc.yaml has `api: token:`, its API is NOT protected. Set api.username and api.password in go2rtc.yaml and GO2RTC_API_USERNAME / GO2RTC_API_PASSWORD here (see docs/live-video.md).');
  } else if (config.go2rtcApiToken && config.go2rtcApiPassword == null) {
    out.push('[go2rtc] GO2RTC_API_TOKEN is deprecated; using it as the password for GO2RTC_API_USERNAME. Rename it to GO2RTC_API_PASSWORD.');
  } else if (config.go2rtcApiToken) {
    out.push('[go2rtc] GO2RTC_API_TOKEN is ignored (GO2RTC_API_PASSWORD is set); remove it.');
  }
  if (config.go2rtcApiUsername && config.go2rtcApiPassword == null && !config.go2rtcApiToken) {
    out.push(`[go2rtc] ⚠️ GO2RTC_API_USERNAME is set without GO2RTC_API_PASSWORD, so an empty password is sent${config.go2rtcBasicAuth ? ' (GO2RTC_BASIC_AUTH is ignored once GO2RTC_API_USERNAME is set)' : ''}. Set GO2RTC_API_PASSWORD.`);
  }
  if (!config.go2rtcApiUsername && config.go2rtcApiPassword) {
    out.push('[go2rtc] ⚠️ GO2RTC_API_PASSWORD is set without GO2RTC_API_USERNAME, so no credentials are sent to go2rtc. Set both.');
  }
  return out;
}
function isLoopbackHost(u) {
  try { const h = new URL(u).hostname.replace(/^\[|\]$/g, ''); return h === 'localhost' || h === '::1' || /^127\./.test(h); } catch (_) { return false; }
}
function hostOf(u) { try { return new URL(u).host; } catch (_) { return '(invalid GO2RTC_URL)'; } }
async function startupCheck({ log = console } = {}) {
  const msgs = [];
  const say = (level, m) => { msgs.push(m); try { log[level](m); } catch (_) { /* logging must not throw */ } };
  try {
    if (!enabled()) return msgs;
    for (const m of configWarnings()) say('warn', m);
    const host = hostOf(baseUrl());
    const anon = await call('GET', '/api/streams', { raw: true, noAuth: true });
    if (!anon) {
      say('log', `[go2rtc] not reachable at ${host} at boot; live video falls back to snapshots until it is.`);
    } else if (anon.ok && credentials() && isLoopbackHost(baseUrl())) {
      say('warn', `[go2rtc] go2rtc at ${host} answered GET /api/streams without credentials. ScreenTinker reaches it over loopback, and go2rtc skips the password for loopback callers unless api.local_auth is true, so this check cannot tell whether other hosts are refused. Set api.local_auth: true in go2rtc.yaml to make it certain.`);
    } else if (anon.ok) {
      say('error', `[go2rtc] ⚠️⚠️ go2rtc's API at ${host} answered GET /api/streams WITHOUT credentials: anyone who can reach it can create, delete and watch streams. Set api.username and api.password in go2rtc.yaml (plus api.local_auth: true if ScreenTinker reaches it over localhost), then GO2RTC_API_USERNAME / GO2RTC_API_PASSWORD here. See docs/live-video.md.`);
    } else if (anon.status === 401) {
      if (!credentials()) {
        say('error', `[go2rtc] go2rtc at ${host} requires credentials but none are configured: set GO2RTC_API_USERNAME / GO2RTC_API_PASSWORD. Live video stays on snapshots until then.`);
      } else {
        const authed = await call('GET', '/api/streams', { raw: true });
        if (authed && authed.status === 401) say('error', `[go2rtc] go2rtc at ${host} rejected GO2RTC_API_USERNAME / GO2RTC_API_PASSWORD (401). Check they match api.username / api.password in go2rtc.yaml.`);
        else if (authed && authed.ok) say('log', `[go2rtc] API at ${host} requires credentials and accepted ours.`);
      }
    }
  } catch (_) { /* never let a diagnostic stop the server */ }
  return msgs;
}

module.exports = {
  streamName, streamBelongsTo, talkStreamName, talkStreamBelongsTo, broadcastTalkStreamName, enabled, healthy, iceServers, turnCredentials,
  putStream, deleteStream, hasStream, ensureStream, hasActiveProducer, webrtcExchange, startupCheck, configWarnings,
  _call: call, _resetHealth, _adminHeaders: authHeaders, _isConfigSaveFailure: isConfigSaveFailure,
};
