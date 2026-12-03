'use strict';
// The media plane's pure and fail-soft behaviour. What must hold without a real go2rtc:
//   - stream names are deterministic and workspace-scoped (one workspace cannot name another's)
//   - every network call returns null rather than throwing when go2rtc is absent or down
//   - ICE never leaks admin credentials
// The actual WebRTC media flow needs a live go2rtc + browser and is documented as a manual step.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-go2rtc-'));

test('stream names are deterministic, prefixed, and in go2rtc\'s charset', () => {
  delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
  const g = require('../lib/go2rtc');
  const a = g.streamName('ws-1', 'dev-1');
  assert.equal(a, g.streamName('ws-1', 'dev-1'), 'stable across calls');
  assert.match(a, /^st_[a-z0-9]+$/, 'prefixed, hex, no unsafe characters');
  assert.equal(g.streamName('', 'dev-1'), null);
  assert.equal(g.streamName('ws-1', null), null);
});

test('a stream name is workspace-scoped: no other pair produces it', () => {
  const g = require('../lib/go2rtc');
  const mine = g.streamName('ws-A', 'dev-1');
  assert.notEqual(mine, g.streamName('ws-B', 'dev-1'), 'different workspace, same device -> different name');
  assert.notEqual(mine, g.streamName('ws-A', 'dev-2'), 'same workspace, different device -> different name');
  // The proxy check: a name is only valid for the pair that made it.
  assert.equal(g.streamBelongsTo(mine, 'ws-A', 'dev-1'), true);
  assert.equal(g.streamBelongsTo(mine, 'ws-B', 'dev-1'), false, 'another workspace cannot claim it');
  assert.equal(g.streamBelongsTo('st_forged', 'ws-A', 'dev-1'), false);
  assert.equal(g.streamBelongsTo(null, 'ws-A', 'dev-1'), false);
});

test('with GO2RTC_URL unset, the plane is disabled and every call is a safe no-op', async () => {
  delete process.env.GO2RTC_URL;
  delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
  const g = require('../lib/go2rtc');
  assert.equal(g.enabled(), false);
  assert.equal(await g.healthy(), false);
  assert.equal(await g.putStream('st_x', 'rtsp://y'), false);
  assert.equal(await g.deleteStream('st_x'), false);
  assert.equal(await g.hasStream('st_x'), false);
  assert.equal(await g.webrtcExchange('st_x', 'v=0...'), null);
});

test('a down go2rtc yields null/false, never a throw', async () => {
  process.env.GO2RTC_URL = 'http://127.0.0.1:9';   // nothing listens on discard
  process.env.GO2RTC_TIMEOUT_MS = '300';
  delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
  const g = require('../lib/go2rtc');
  assert.equal(g.enabled(), true, 'a URL is set, so it is "on"...');
  assert.equal(await g.healthy(), false, '...but unreachable, so unhealthy, not thrown');
  assert.equal(await g.putStream('st_x', 'rtsp://y'), false);
  assert.equal(await g.webrtcExchange('st_x', 'v=0'), null);
  delete process.env.GO2RTC_URL; delete process.env.GO2RTC_TIMEOUT_MS;
});

test('admin auth is HTTP basic from GO2RTC_API_USERNAME/PASSWORD, and never in ICE', () => {
  process.env.GO2RTC_URL = 'http://go2rtc:1984';
  process.env.GO2RTC_API_USERNAME = 'stadmin';
  process.env.GO2RTC_API_PASSWORD = 'secret-pw';
  process.env.GO2RTC_TURN_URL = 'turn:turn.example:3478';
  process.env.GO2RTC_TURN_USER = 'u'; process.env.GO2RTC_TURN_PASS = 'p';
  delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
  try {
    const g = require('../lib/go2rtc');
    assert.equal(g._adminHeaders().Authorization, 'Basic ' + Buffer.from('stadmin:secret-pw').toString('base64'));
    const ice = g.iceServers();
    assert.ok(ice.some((s) => /stun:/.test(s.urls)), 'a STUN server is always offered');
    const turn = ice.find((s) => /turn:/.test(s.urls));
    assert.equal(turn.username, 'u'); assert.equal(turn.credential, 'p');
    assert.ok(!JSON.stringify(ice).includes('secret-pw'), 'the go2rtc admin password never reaches ICE');
  } finally {
    for (const k of ['GO2RTC_URL', 'GO2RTC_API_USERNAME', 'GO2RTC_API_PASSWORD', 'GO2RTC_TURN_URL', 'GO2RTC_TURN_USER', 'GO2RTC_TURN_PASS']) delete process.env[k];
  }
});

// go2rtc has no `token` setting and ignores a Bearer header, so GO2RTC_API_TOKEN never protected
// anything. It must not be sent as Bearer (that only looked like auth); it maps to the password
// only when a username is set, and the GO2RTC_BASIC_AUTH "user:pass" spelling keeps working.
test('GO2RTC_API_TOKEN: never a Bearer header; a deprecated password alias only with a username', () => {
  const load = (env) => {
    for (const k of ['GO2RTC_API_USERNAME', 'GO2RTC_API_PASSWORD', 'GO2RTC_API_TOKEN', 'GO2RTC_BASIC_AUTH']) delete process.env[k];
    Object.assign(process.env, { GO2RTC_URL: 'http://go2rtc:1984' }, env);
    delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
    return require('../lib/go2rtc');
  };
  const b64 = (s) => 'Basic ' + Buffer.from(s).toString('base64');
  try {
    let g = load({ GO2RTC_API_TOKEN: 'tok' });
    assert.equal(g._adminHeaders().Authorization, undefined, 'a token alone sends nothing (never Bearer)');
    assert.match(g.configWarnings().join('\n'), /GO2RTC_API_TOKEN does nothing/);
    g = load({ GO2RTC_API_TOKEN: 'tok', GO2RTC_API_USERNAME: 'admin' });
    assert.equal(g._adminHeaders().Authorization, b64('admin:tok'), 'token is the password when a username is set');
    assert.match(g.configWarnings().join('\n'), /deprecated/);
    g = load({ GO2RTC_API_TOKEN: 'tok', GO2RTC_API_USERNAME: 'admin', GO2RTC_API_PASSWORD: 'pw' });
    assert.equal(g._adminHeaders().Authorization, b64('admin:pw'), 'an explicit password wins over the token');
    g = load({ GO2RTC_API_TOKEN: 'tok', GO2RTC_BASIC_AUTH: 'u:p' });
    assert.equal(g._adminHeaders().Authorization, b64('u:p'));
    assert.doesNotMatch(g.configWarnings().join('\n'), /NOT protected/, 'no false alarm when basic auth is sent');
    g = load({ GO2RTC_API_USERNAME: 'admin', GO2RTC_BASIC_AUTH: 'u:p' });
    assert.equal(g._adminHeaders().Authorization, b64('admin:'));
    assert.match(g.configWarnings().join('\n'), /without GO2RTC_API_PASSWORD.*GO2RTC_BASIC_AUTH is ignored/);
    g = load({ GO2RTC_BASIC_AUTH: 'u:p:with:colons' });
    assert.equal(g._adminHeaders().Authorization, b64('u:p:with:colons'), 'GO2RTC_BASIC_AUTH still works');
    g = load({ GO2RTC_API_PASSWORD: 'pw' });
    assert.equal(g._adminHeaders().Authorization, undefined);
    assert.match(g.configWarnings().join('\n'), /without GO2RTC_API_USERNAME/);
    for (const w of [g.configWarnings(), load({ GO2RTC_API_TOKEN: 'tok' }).configWarnings()].flat()) {
      assert.ok(!w.includes('tok') || /TOKEN/.test(w), 'warnings name variables, never values');
      assert.ok(!/\bpw\b/.test(w), 'the password value is never in a warning');
    }
  } finally {
    for (const k of ['GO2RTC_URL', 'GO2RTC_API_USERNAME', 'GO2RTC_API_PASSWORD', 'GO2RTC_API_TOKEN', 'GO2RTC_BASIC_AUTH']) delete process.env[k];
  }
});

test('health is cached so a page of tiles does not hammer the sidecar', async () => {
  process.env.GO2RTC_URL = 'http://127.0.0.1:9';
  process.env.GO2RTC_HEALTH_TTL_MS = '10000';
  process.env.GO2RTC_TIMEOUT_MS = '300';
  delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
  const g = require('../lib/go2rtc');
  let calls = 0;
  const realFetch = global.fetch;
  global.fetch = async () => { calls++; throw new Error('down'); };
  try {
    g._resetHealth();
    await g.healthy(); await g.healthy(); await g.healthy();
    assert.equal(calls, 1, 'three health checks inside the TTL make one network call');
  } finally { global.fetch = realFetch; for (const k of ['GO2RTC_URL', 'GO2RTC_HEALTH_TTL_MS', 'GO2RTC_TIMEOUT_MS']) delete process.env[k]; }
});

// ensureStream + hasActiveProducer: the publish-path pieces found necessary during live
// verification against a real go2rtc 1.9.14. go2rtc's WHIP (POST /api/webrtc?dst=NAME) 404s on a
// stream that does not exist, and the streams API cannot create an empty one, so ensureStream
// creates it with the inert 'webrtc:' source. hasActiveProducer then answers "is a publisher
// really connected?" — true only for a producer with a real remote_addr, not the placeholder.
test('ensureStream creates a webrtc: placeholder only when the stream is absent', async () => {
  process.env.GO2RTC_URL = 'http://go2rtc:1984';
  delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
  const g = require('../lib/go2rtc');
  const calls = [];
  const realFetch = global.fetch;
  // First: stream absent -> GET returns {}, then a PUT with src=webrtc: must be issued.
  global.fetch = async (url, opts) => {
    calls.push({ method: opts.method, url });
    if (opts.method === 'GET') return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({}) };
    return { ok: true, status: 200, headers: { get: () => '' }, text: async () => '' };
  };
  try {
    assert.equal(await g.ensureStream('st_abc'), true);
    const put = calls.find((c) => c.method === 'PUT');
    assert.ok(put, 'a PUT was issued to create the stream');
    assert.match(put.url, /\/api\/streams\?name=st_abc&src=webrtc(:|%3A)$/, 'created with the inert webrtc: source');
  } finally { global.fetch = realFetch; delete process.env.GO2RTC_URL; }
});

test('ensureStream is a no-op when the stream already exists (no duplicate placeholder)', async () => {
  process.env.GO2RTC_URL = 'http://go2rtc:1984';
  delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
  const g = require('../lib/go2rtc');
  let puts = 0;
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (opts.method === 'PUT') puts++;
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ st_abc: { producers: [{ url: 'webrtc:' }] } }) };
  };
  try {
    assert.equal(await g.ensureStream('st_abc'), true);
    assert.equal(puts, 0, 'an existing stream is not re-created');
  } finally { global.fetch = realFetch; delete process.env.GO2RTC_URL; }
});

test('hasActiveProducer is false for a placeholder-only stream, true once a producer is connected', async () => {
  process.env.GO2RTC_URL = 'http://go2rtc:1984';
  delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
  const g = require('../lib/go2rtc');
  const realFetch = global.fetch;
  const withStreams = (obj) => { global.fetch = async () => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => obj }); };
  try {
    withStreams({ st_abc: { producers: [{ url: 'webrtc:' }], consumers: [] } });
    assert.equal(await g.hasActiveProducer('st_abc'), false, 'inert placeholder is not "publishing"');
    withStreams({ st_abc: { producers: [{ url: 'webrtc:' }, { url: 'webrtc:', remote_addr: '10.0.0.5:33666 host', bytes_recv: 59800 }] } });
    assert.equal(await g.hasActiveProducer('st_abc'), true, 'a producer with a real remote_addr IS publishing');
    withStreams({});
    assert.equal(await g.hasActiveProducer('st_abc'), false, 'absent stream is not publishing');
  } finally { global.fetch = realFetch; delete process.env.GO2RTC_URL; }
});

// ---- A stub go2rtc over real HTTP: auth header on the wire, read-only config 400s, startup check ----
// The stub mimics what go2rtc 1.9.15 / 1.10.0 actually do (checked against real containers): basic
// auth when a username is configured, and a stream PUT/DELETE that applies in memory and THEN fails
// with 400 "open /config/go2rtc.yaml: read-only file system" when the config cannot be saved.
const http = require('http');
function stubGo2rtc({ user = null, pass = '', saveError = null } = {}) {
  const streams = {};
  const seen = [];
  const want = user ? 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64') : null;
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || null });
    if (want && req.headers.authorization !== want) { res.writeHead(401, { 'Www-Authenticate': 'Basic realm="go2rtc"' }); return res.end('Unauthorized\n'); }
    const u = new URL(req.url, 'http://x');
    if (u.pathname !== '/api/streams') { res.writeHead(404); return res.end(); }
    const fail = (msg) => { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(msg + '\n'); };
    if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(streams)); }
    if (req.method === 'PUT') {
      const name = u.searchParams.get('name'); const src = u.searchParams.get('src');
      if (src === 'bogus') return fail('streams: source not supported');
      streams[name] = { producers: [{ url: src }], consumers: null };
      return saveError ? fail(saveError) : res.end();
    }
    if (req.method === 'DELETE') {
      delete streams[u.searchParams.get('src')];
      return saveError ? fail(saveError) : res.end();
    }
    res.writeHead(405); res.end();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, streams, seen, url: `http://127.0.0.1:${server.address().port}` })));
}
function loadAgainst(url, env = {}) {
  for (const k of ['GO2RTC_API_USERNAME', 'GO2RTC_API_PASSWORD', 'GO2RTC_API_TOKEN', 'GO2RTC_BASIC_AUTH']) delete process.env[k];
  Object.assign(process.env, { GO2RTC_URL: url, GO2RTC_TIMEOUT_MS: '2000' }, env);
  delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
  return require('../lib/go2rtc');
}
function clearEnv() { for (const k of ['GO2RTC_URL', 'GO2RTC_TIMEOUT_MS', 'GO2RTC_API_USERNAME', 'GO2RTC_API_PASSWORD', 'GO2RTC_API_TOKEN', 'GO2RTC_BASIC_AUTH']) delete process.env[k]; }
// Capture every console line a block produces, to prove the password never reaches a log.
async function captureConsole(fn) {
  const lines = []; const orig = {};
  for (const lvl of ['log', 'info', 'warn', 'error']) { orig[lvl] = console[lvl]; console[lvl] = (...a) => lines.push(a.join(' ')); }
  try { await fn(); } finally { Object.assign(console, orig); }
  return lines;
}

test('basic auth reaches a protected go2rtc on every call, and the password is never logged', async () => {
  const PW = 'pw-NEVER-IN-LOGS-7f3a';
  const stub = await stubGo2rtc({ user: 'stadmin', pass: PW });
  try {
    const g = loadAgainst(stub.url, { GO2RTC_API_USERNAME: 'stadmin', GO2RTC_API_PASSWORD: PW });
    const lines = await captureConsole(async () => {
      assert.equal(await g.ensureStream('st_auth'), true);
      assert.equal(await g.hasStream('st_auth'), true);
      assert.equal(await g.deleteStream('st_auth'), true);
      const msgs = await g.startupCheck();
      assert.match(msgs.join('\n'), /requires credentials and accepted ours/);
    });
    const authed = stub.seen.filter((r) => r.auth);
    assert.ok(authed.length >= 4, 'the library calls carried an Authorization header');
    for (const r of authed) assert.equal(r.auth, 'Basic ' + Buffer.from(`stadmin:${PW}`).toString('base64'));
    assert.ok(!stub.seen.some((r) => /^Bearer /.test(r.auth || '')), 'no Bearer header is ever sent');
    assert.ok(lines.length > 0, 'the startup check logged something');
    const b64 = Buffer.from(`stadmin:${PW}`).toString('base64');
    for (const l of lines) { assert.ok(!l.includes(PW), 'password not in: ' + l); assert.ok(!l.includes(b64), 'encoded credentials not in: ' + l); }
  } finally { stub.server.close(); clearEnv(); }
});

test('startup check: an unauthenticated go2rtc API is a loud error; GO2RTC_API_TOKEN is called out', async () => {
  const stub = await stubGo2rtc();   // no username: like a go2rtc.yaml with only `api: token:`
  try {
    const g = loadAgainst(stub.url, { GO2RTC_API_TOKEN: 'tok-value-xyz' });
    const logged = [];
    const log = { log: (m) => logged.push(['log', m]), warn: (m) => logged.push(['warn', m]), error: (m) => logged.push(['error', m]) };
    const msgs = await g.startupCheck({ log });
    assert.ok(logged.some(([lvl, m]) => lvl === 'error' && /WITHOUT credentials/.test(m)), 'loud error for an open API');
    assert.ok(logged.some(([lvl, m]) => lvl === 'warn' && /GO2RTC_API_TOKEN does nothing/.test(m)));
    assert.ok(!msgs.join('\n').includes('tok-value-xyz'), 'the token value is never logged');
    const probe = stub.seen.find((r) => r.method === 'GET');
    assert.equal(probe.auth, null, 'the probe deliberately sends no credentials');
  } finally { stub.server.close(); clearEnv(); }
});

test('startup check: protected API with wrong or missing credentials says so; no GO2RTC_URL is silent', async () => {
  const stub = await stubGo2rtc({ user: 'stadmin', pass: 'right' });
  const quiet = { log() {}, warn() {}, error() {} };
  try {
    let g = loadAgainst(stub.url, { GO2RTC_API_USERNAME: 'stadmin', GO2RTC_API_PASSWORD: 'wrong' });
    let msgs = await g.startupCheck({ log: quiet });
    assert.match(msgs.join('\n'), /rejected GO2RTC_API_USERNAME/);
    assert.ok(!msgs.join('\n').includes('wrong'), 'not even a wrong password is logged');
    g = loadAgainst(stub.url, {});
    msgs = await g.startupCheck({ log: quiet });
    assert.match(msgs.join('\n'), /requires credentials but none are configured/);
    // Loopback + credentials + an open answer: go2rtc may just be skipping auth for loopback
    // (local_auth false), so this is a pointed warning, not the "API is open" alarm.
    const open = await stubGo2rtc();
    try {
      const logged = [];
      g = loadAgainst(open.url, { GO2RTC_API_USERNAME: 'stadmin', GO2RTC_API_PASSWORD: 'right' });
      msgs = await g.startupCheck({ log: { log() {}, warn: (m) => logged.push(m), error: (m) => logged.push('ERROR ' + m) } });
      assert.match(msgs.join('\n'), /local_auth/);
      assert.ok(!logged.some((m) => m.startsWith('ERROR')), 'no false "open API" error for a loopback caller');
    } finally { open.server.close(); }
    clearEnv();
    delete require.cache[require.resolve('../config')]; delete require.cache[require.resolve('../lib/go2rtc')];
    assert.deepEqual(await require('../lib/go2rtc').startupCheck({ log: quiet }), [], 'no sidecar, nothing to say');
  } finally { stub.server.close(); clearEnv(); }
});

test('read-only go2rtc.yaml: a 400 "read-only file system" counts as success once GET confirms it', async () => {
  for (const saveError of ['open /config/go2rtc.yaml: read-only file system', 'yaml: line 5: did not find expected key']) {
    const stub = await stubGo2rtc({ user: 'u', pass: 'p', saveError });
    try {
      const g = loadAgainst(stub.url, { GO2RTC_API_USERNAME: 'u', GO2RTC_API_PASSWORD: 'p' });
      await captureConsole(async () => {
        assert.equal(await g.putStream('st_ro', 'rtsp://cam/1'), true, `create verified by GET (${saveError})`);
        assert.ok(stub.streams.st_ro);
        assert.equal(await g.ensureStream('st_ro2'), true, 'ensureStream too');
        assert.equal(await g.deleteStream('st_ro'), true, 'delete verified gone by GET');
      });
      const methods = stub.seen.map((r) => r.method);
      assert.ok(methods.filter((m) => m === 'GET').length >= 3, 'each 400 was followed by a GET /api/streams');
    } finally { stub.server.close(); clearEnv(); }
  }
});

test('read-only path does not paper over real failures', async () => {
  const stub = await stubGo2rtc({ saveError: 'open /config/go2rtc.yaml: read-only file system' });
  const g = loadAgainst(stub.url);
  const realFetch = global.fetch;
  try {
    await captureConsole(async () => {
      // A genuine 400 (bad source) is a failure even though a stream of that name already exists.
      stub.streams.st_old = { producers: [{ url: 'rtsp://cam/1' }] };
      assert.equal(await g.putStream('st_old', 'bogus'), false, 'source not supported stays a failure');
      // A save-failure 400 whose GET does not list the stream is not a success.
      global.fetch = async (url, opts) => {
        if (opts.method === 'PUT') return { ok: false, status: 400, headers: { get: () => 'text/plain' }, text: async () => 'open /config/go2rtc.yaml: read-only file system\n' };
        return realFetch(url, opts);
      };
      assert.equal(await g.putStream('st_never_made', 'rtsp://cam/2'), false, 'not listed, so not created');
      // A save-failure 400 on DELETE while GET still lists the stream is a failure.
      global.fetch = async (url, opts) => {
        if (opts.method === 'DELETE') return { ok: false, status: 400, headers: { get: () => 'text/plain' }, text: async () => 'open /config/go2rtc.yaml: read-only file system\n' };
        return realFetch(url, opts);
      };
      assert.equal(await g.deleteStream('st_old'), false, 'still listed, so not deleted');
      // Other statuses with the same body, or a 400 with another body, never trigger the follow-up.
      assert.equal(g._isConfigSaveFailure({ ok: false, status: 500, text: 'read-only file system' }), false);
      assert.equal(g._isConfigSaveFailure({ ok: false, status: 400, text: 'streams: source not supported' }), false);
      assert.equal(g._isConfigSaveFailure({ ok: false, status: 400, text: '' }), false);
      // The follow-up GET failing (go2rtc gone) is a failure, not a guess.
      global.fetch = async (url, opts) => {
        if (opts.method === 'GET') throw new Error('down');
        return { ok: false, status: 400, headers: { get: () => 'text/plain' }, text: async () => 'open /config/go2rtc.yaml: read-only file system\n' };
      };
      assert.equal(await g.deleteStream('st_x'), false);
      assert.equal(await g.putStream('st_x', 'webrtc:'), false);
    });
  } finally { global.fetch = realFetch; stub.server.close(); clearEnv(); }
});
