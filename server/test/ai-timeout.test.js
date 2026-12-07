'use strict';

/*
 * "AI model speed" (lib/ai-timeout.js, docs/ai-settings.md#timeouts): one multiplier over every AI
 * timeout. Pins the env default and its clamping, the workspace choice winning over it, the budget a
 * press really gets (routes/ai.js budgetFor), the admin-only save, and the idempotent migration.
 * No real provider: a stub OpenAI-compatible server on 127.0.0.1, as ai-layout-routes does.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-ai-timeout-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-ai-timeout';
process.env.NODE_ENV = 'test';
process.env.SELF_HOSTED = 'true';
delete process.env.AI_TIMEOUT_SCALE;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');

const KEY = ['sk', 'stub', crypto.randomBytes(10).toString('hex')].join('-');

const stub = { calls: [], delay: 0 };
const srv = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    stub.calls.push(req.url);
    setTimeout(() => {
      if (res.destroyed) return;
      // A one-shot design: enough for the route to answer 200.
      const content = JSON.stringify({ background: '#000000', elements: [{ type: 'text', x: 10, y: 10, text: 'Hello', fontSize: 60, color: '#FFFFFF' }] });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
    }, stub.delay);
  });
});

let PORT;
let server;
let db;
let tokens;
const WS = 'ws-ai-timeout';
const aiTimeout = require('../lib/ai-timeout');

before(async () => {
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  ({ db } = require('../db/database'));
  const express = require('express');
  const { requireAuth, generateToken } = require('../middleware/auth');
  const { resolveTenancy } = require('../lib/tenancy');
  const { encrypt } = require('../lib/secretbox');
  const O = 'org-ai-timeout';
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','ed')").run('u-to-ed', 'ed@timeout.local');
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','ad')").run('u-to-ad', 'ad@timeout.local');
  db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', 'u-to-ad');
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Main');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, 'u-to-ed');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_admin')").run(WS, 'u-to-ad');
  db.prepare('INSERT OR REPLACE INTO ai_settings (workspace_id, base_url, api_key_enc, model) VALUES (?,?,?,?)').run(WS, BASE, encrypt(KEY), 'stub-chat-1');
  const tok = (id) => generateToken(db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id), WS);
  tokens = { editor: tok('u-to-ed'), admin: tok('u-to-ad') };
  const app = express();
  app.use(express.json());
  app.use('/api/ai', requireAuth, resolveTenancy, require('../routes/ai'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  PORT = server.address().port;
});
after(() => {
  server && server.close();
  srv.close();
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

const ai = require('../routes/ai');
const BUDGET = ai._layoutBudget;
const BUDGET_DEFAULT = { ...BUDGET };

beforeEach(() => {
  delete process.env.AI_TIMEOUT_SCALE;
  Object.assign(BUDGET, BUDGET_DEFAULT);
  stub.calls.length = 0;
  stub.delay = 0;
  if (db) db.prepare('UPDATE ai_settings SET timeout_scale = NULL, layout_review = NULL WHERE workspace_id = ?').run(WS);
});

async function call(method, p, who, body) {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[who]}` },
    body: body == null ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await r.json(); } catch { /* */ }
  return { status: r.status, json };
}

/* ------------------------------------------------------------------ the env default */

test('AI_TIMEOUT_SCALE: unset is 1, numbers are clamped to 0.5..6, junk is ignored', () => {
  const cases = [[undefined, 1], ['', 1], ['2', 2], ['2.5', 2.5], ['0.1', 0.5], ['0.5', 0.5], ['100', 6], ['abc', 1], ['-3', 1], ['0', 1]];
  for (const [v, want] of cases) {
    if (v === undefined) delete process.env.AI_TIMEOUT_SCALE; else process.env.AI_TIMEOUT_SCALE = v;
    assert.equal(aiTimeout.envScale(), want, `AI_TIMEOUT_SCALE=${v}`);
  }
});

test('scaled() and scaleBudget() multiply and keep the shape', () => {
  assert.equal(aiTimeout.scaled(1000, null, 2), 2000);
  assert.equal(aiTimeout.scaled(1000, null, 99), 6000, 'an explicit scale is clamped too');
  assert.equal(aiTimeout.scaled(1000, null, 0.1), 500);
  assert.deepEqual(aiTimeout.scaleBudget({ a: 10, b: 20, note: 'x' }, null, 3), { a: 30, b: 60, note: 'x' });
});

/* ------------------------------------------------------------------ the budget a press gets */

test('LAYOUT_BUDGET is scaled by the env default when the workspace has no choice', () => {
  assert.deepEqual(ai._budgetFor(WS), BUDGET_DEFAULT, '1x by default');
  process.env.AI_TIMEOUT_SCALE = '3';
  const b = ai._budgetFor(WS);
  for (const k of Object.keys(BUDGET_DEFAULT)) assert.equal(b[k], BUDGET_DEFAULT[k] * 3, k);
  assert.equal(b.planMs + b.fillMs + b.oneShotMs, 3 * 600000, 'the ceiling is scaled too');
  process.env.AI_TIMEOUT_SCALE = '0.2';
  assert.equal(ai._budgetFor(WS).planMs, BUDGET_DEFAULT.planMs * 0.5, 'clamped at 0.5');
});

test('the workspace choice wins over the env default, in both directions', () => {
  process.env.AI_TIMEOUT_SCALE = '0.5';
  db.prepare('UPDATE ai_settings SET timeout_scale = 2 WHERE workspace_id = ?').run(WS);
  assert.equal(aiTimeout.scaleFor(WS), 2);
  assert.equal(ai._budgetFor(WS).oneShotMs, BUDGET_DEFAULT.oneShotMs * 2);
  process.env.AI_TIMEOUT_SCALE = '6';
  db.prepare('UPDATE ai_settings SET timeout_scale = 1 WHERE workspace_id = ?').run(WS);
  assert.equal(aiTimeout.scaleFor(WS), 1);
  // A value no admin could have saved (a hand-edited row) is ignored, not trusted.
  db.prepare('UPDATE ai_settings SET timeout_scale = 0.01 WHERE workspace_id = ?').run(WS);
  assert.equal(aiTimeout.scaleFor(WS), 6);
});

test('a press really gets the scaled budget: a plan slower than the 1x cap succeeds at 4x', async () => {
  // A 1x plan cap of 80 ms and a model that answers in 200 ms: at 1x the plan times out, and a slow
  // model is not sent down the old path, so the press ends with "took too long"; at 4x (320 ms) the
  // plan's own answer is taken (this stub answers a one-shot design to every prompt, which the
  // planned path accepts as finished).
  Object.assign(BUDGET, { planMs: 80, fillMs: 80, oneShotMs: 5000, minReviewMs: 999999 });
  stub.delay = 200;
  let r = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'hello' });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.match(r.json.error, /took too long/);
  assert.equal(stub.calls.length, 1, '1x: the plan timed out, and nothing else was asked');

  stub.calls.length = 0;
  db.prepare('UPDATE ai_settings SET timeout_scale = 4 WHERE workspace_id = ?').run(WS);
  r = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'hello' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(stub.calls.length, 1, '4x: the plan call had time to answer');
});

test('the other AI timeouts in routes/ai.js go through the scale (no fixed literal left)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'ai.js'), 'utf8');
  assert.doesNotMatch(src, /timeoutMs:\s*\d/, 'every timeoutMs is scaled');
  assert.doesNotMatch(src, /setTimeout\(\(\) => controller\.abort\(\), \d/, 'the Test call is scaled');
  assert.match(src, /timeoutMs = aiTimeout\.scaled\(180000, workspaceId\)/, 'askModelForJson default');
  const cap = fs.readFileSync(path.join(__dirname, '..', 'lib', 'a11y', 'captions.js'), 'utf8');
  assert.match(cap, /Math\.min\(STT_TIMEOUT_MS, require\('\.\.\/ai-timeout'\)\.scaled\(STT_TIMEOUT_MS, workspaceId\)\)/, 'speech-to-text: never past 10 minutes');
  const pai = fs.readFileSync(path.join(__dirname, '..', 'lib', 'private-ai.js'), 'utf8');
  assert.match(pai, /scaled\(CHAT_TIMEOUT_MS, workspaceId\)/, 'private AI chat');
});

/* ------------------------------------------------------------------ the setting */

test('GET /settings reports the choice, the default and what is in effect', async () => {
  process.env.AI_TIMEOUT_SCALE = '3';
  const g = await call('GET', '/api/ai/settings', 'editor');
  assert.equal(g.status, 200);
  assert.equal(g.json.timeout_scale, null);
  assert.equal(g.json.timeout_scale_default, 3);
  assert.equal(g.json.timeout_scale_effective, 3);
});

test('PUT /settings/layout timeout_scale: admin only, 1/2/4/null only, layout review untouched', async () => {
  assert.equal((await call('PUT', '/api/ai/settings/layout', 'editor', { timeout_scale: 2 })).status, 403);
  assert.equal(aiTimeout.storedScale(WS), null, 'an editor changed nothing');

  await call('PUT', '/api/ai/settings/layout', 'admin', { layout_review: true });
  const p = await call('PUT', '/api/ai/settings/layout', 'admin', { timeout_scale: 4 });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.timeout_scale, 4);
  assert.equal(p.json.layout_review, true, 'saving the speed alone keeps the review switch');
  assert.equal((await call('GET', '/api/ai/settings', 'admin')).json.timeout_scale_effective, 4);

  // Below 1x (and anything not on the list) is refused: the env var is the only way under 1.
  for (const bad of [0.5, 3, 6, 'fast', -1, true, '2', [4], ' 4 ', { v: 2 }]) {
    const r = await call('PUT', '/api/ai/settings/layout', 'admin', { timeout_scale: bad });
    assert.equal(r.status, 400, `timeout_scale ${bad}`);
  }
  assert.equal(aiTimeout.storedScale(WS), 4, 'a refused value changed nothing');

  // Saving the review switch alone keeps the speed; null goes back to the default.
  assert.equal((await call('PUT', '/api/ai/settings/layout', 'admin', { layout_review: false })).json.timeout_scale, 4);
  const z = await call('PUT', '/api/ai/settings/layout', 'admin', { timeout_scale: null });
  assert.equal(z.json.timeout_scale, null);
  assert.equal(z.json.timeout_scale_effective, 1);
  // The old body shape still means what it meant: {} is "review off".
  await call('PUT', '/api/ai/settings/layout', 'admin', { layout_review: true });
  assert.equal((await call('PUT', '/api/ai/settings/layout', 'admin', {})).json.layout_review, false);
});

test('a workspace with no ai_settings row can save a speed (the row is created)', async () => {
  db.prepare('DELETE FROM ai_settings WHERE workspace_id = ?').run(WS);
  try {
    const p = await call('PUT', '/api/ai/settings/layout', 'admin', { timeout_scale: 2 });
    assert.equal(p.status, 200);
    assert.equal(aiTimeout.storedScale(WS), 2);
  } finally {
    const { encrypt } = require('../lib/secretbox');
    db.prepare('UPDATE ai_settings SET base_url = ?, api_key_enc = ?, model = ? WHERE workspace_id = ?')
      .run(`http://127.0.0.1:${srv.address().port}/v1`, encrypt(KEY), 'stub-chat-1', WS);
  }
});

/* ------------------------------------------------------------------ the migration */

test('the timeout_scale migration is idempotent: a second boot on the same database is clean', () => {
  const cols = db.prepare('PRAGMA table_info(ai_settings)').all();
  const col = cols.find((c) => c.name === 'timeout_scale');
  assert.ok(col, 'column exists');
  assert.equal(col.notnull, 0, 'nullable: NULL is the instance default');
  // Run the same ALTER again, as a second boot does: it must fail only as "duplicate column".
  const src = fs.readFileSync(path.join(__dirname, '..', 'db', 'database.js'), 'utf8');
  assert.match(src, /'ALTER TABLE ai_settings ADD COLUMN timeout_scale REAL'/);
  assert.throws(() => db.exec('ALTER TABLE ai_settings ADD COLUMN timeout_scale REAL'), /duplicate column/i);
  // ...and the boot loop counts exactly that error as "already applied", not as a failure. (Checked
  // on the source rather than by booting the module a second time, which would open a second
  // connection and swap the cached database module under the other tests.)
  let msg = '';
  try { db.exec('ALTER TABLE ai_settings ADD COLUMN timeout_scale REAL'); } catch (e) { msg = e.message; }
  const benign = src.match(/if \(!\/(duplicate column name\|already exists)\/i\.test\(e\.message\)\)/);
  assert.ok(benign, 'the boot loop\'s benign-error test is where it was');
  assert.match(msg, new RegExp(benign[1], 'i'));
});

test('workspaceChoice takes numbers only: no coercion of true, strings or arrays', () => {
  assert.equal(aiTimeout.workspaceChoice(2), 2);
  for (const v of [true, '2', [4], ' 4 ', 0.5, 3, null, undefined, NaN]) assert.equal(aiTimeout.workspaceChoice(v), null, String(v));
});

test('speech-to-text is never scaled past its 10 minutes', () => {
  const STT = 10 * 60 * 1000;
  db.prepare('UPDATE ai_settings SET timeout_scale = 4 WHERE workspace_id = ?').run(WS);
  assert.equal(Math.min(STT, aiTimeout.scaled(STT, WS)), STT);
  process.env.AI_TIMEOUT_SCALE = '0.5';
  db.prepare('UPDATE ai_settings SET timeout_scale = NULL WHERE workspace_id = ?').run(WS);
  assert.equal(Math.min(STT, aiTimeout.scaled(STT, WS)), STT / 2, 'the env var may shorten it');
});

/* ------------------------------------------------------------------ the HTTP client's own clock */

test('self-hosted: a slow model is not cut off by the HTTP client, only by our own (scaled) timer', async () => {
  const { aiFetch } = require('../lib/ai-fetch');
  // A model that sends its headers only when the whole answer is ready, like Ollama with stream:false.
  const slow = http.createServer((req, res) => setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); }, 400));
  await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  // The global fetch stands in for undici with its header timeout shrunk below the model's delay:
  // the self-hosted path must not go through it at all.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { const cause = Object.assign(new Error('Headers Timeout Error'), { name: 'HeadersTimeoutError', code: 'UND_ERR_HEADERS_TIMEOUT' }); throw new TypeError('fetch failed', { cause }); };
  try {
    const r = await aiFetch(`http://127.0.0.1:${slow.address().port}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(5000) });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    // Our own timer still stops it, reported as an AbortError (a timeout to every caller).
    await assert.rejects(aiFetch(`http://127.0.0.1:${slow.address().port}/x`, { signal: AbortSignal.timeout(100) }), (e) => e.name === 'AbortError');
  } finally {
    globalThis.fetch = realFetch;
    slow.close();
  }
});

test('self-hosted: redirects are followed like fetch, and the key does not follow to another origin', async () => {
  const { selfHostedFetch } = require('../lib/ai-fetch');
  const seen = [];
  const b = http.createServer((req, res) => { seen.push({ host: 'b', auth: req.headers.authorization || null, method: req.method }); res.writeHead(200); res.end('B'); });
  await new Promise((r) => b.listen(0, '127.0.0.1', r));
  const a = http.createServer((req, res) => {
    seen.push({ host: 'a', auth: req.headers.authorization || null, method: req.method });
    if (req.url === '/same') { res.writeHead(307, { Location: '/final' }); return res.end(); }
    if (req.url === '/final') { res.writeHead(200); return res.end('A'); }
    res.writeHead(302, { Location: `http://localhost:${b.address().port}/` }); res.end();
  });
  await new Promise((r) => a.listen(0, '127.0.0.1', r));
  try {
    const r1 = await selfHostedFetch(`http://127.0.0.1:${a.address().port}/same`, { method: 'POST', headers: { Authorization: 'Bearer k' }, body: 'x' });
    assert.equal(await r1.text(), 'A');
    assert.deepEqual(seen.splice(0), [{ host: 'a', auth: 'Bearer k', method: 'POST' }, { host: 'a', auth: 'Bearer k', method: 'POST' }]);
    const r2 = await selfHostedFetch(`http://127.0.0.1:${a.address().port}/away`, { method: 'POST', headers: { Authorization: 'Bearer k' }, body: 'x' });
    assert.equal(await r2.text(), 'B');
    assert.deepEqual(seen.splice(0), [{ host: 'a', auth: 'Bearer k', method: 'POST' }, { host: 'b', auth: null, method: 'GET' }]);
  } finally { a.close(); b.close(); }
});

test('an undici header or body timeout counts as a timeout: a planned generation ends with "took too long", not the one-shot', async () => {
  const fx = require('../lib/ai-fetch');
  const undiciTimeout = (code, name) => new TypeError('fetch failed', { cause: Object.assign(new Error(name), { code, name }) });
  assert.equal(fx.isTimeoutError(undiciTimeout('UND_ERR_HEADERS_TIMEOUT', 'HeadersTimeoutError')), true);
  assert.equal(fx.isTimeoutError(undiciTimeout('UND_ERR_BODY_TIMEOUT', 'BodyTimeoutError')), true);
  assert.equal(fx.isTimeoutError(new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) })), false);

  let n = 0;
  fx._setTransport(async () => {
    n++;
    if (n === 1) throw undiciTimeout('UND_ERR_HEADERS_TIMEOUT', 'HeadersTimeoutError');   // the plan
    const content = JSON.stringify({ background: '#000000', elements: [{ type: 'text', x: 10, y: 10, text: 'Fallback', fontSize: 60, color: '#FFFFFF' }] });
    const body = JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] });
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => body, json: async () => JSON.parse(body) };
  });
  try {
    const r = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'hello' });
    assert.equal(r.status, 400, JSON.stringify(r.json));
    assert.match(r.json.error, /took too long/);
    assert.equal(n, 1, 'the plan timed out and no one-shot was sent');
  } finally { fx._setTransport(null); }
});

/* ------------------------------------------------------------------ connect timeout, per-hop policy, ledger */

test('self-hosted: a server that never answers the connect fails fast as a CONNECTION error, not a timeout', async () => {
  const net = require('node:net');
  const { selfHostedFetch, CONNECT_TIMEOUT_MS } = require('../lib/ai-fetch-local');
  const fx = require('../lib/ai-fetch');
  assert.equal(CONNECT_TIMEOUT_MS, 10000, 'about 10 s, as undici had, and not scaled');
  // A socket that stays "connecting" for ever: a powered-off box that drops packets.
  const blackhole = () => { const s = new net.Socket(); s.connecting = true; return s; };
  const t0 = Date.now();
  let err = null;
  try {
    await selfHostedFetch('http://192.0.2.1:11434/v1/chat/completions', { method: 'POST', body: '{}', connectTimeoutMs: 80, _createConnection: blackhole, signal: AbortSignal.timeout(5000) });
  } catch (e) { err = e; }
  assert.ok(err, 'it failed');
  assert.ok(Date.now() - t0 < 2000, 'fast, not the caller\'s whole budget');
  assert.equal(err.code, 'ECONNECT_TIMEOUT');
  assert.notEqual(err.name, 'AbortError');
  assert.equal(fx.isTimeoutError(err), false, 'not a timeout: the one-shot fallback must not start');
  assert.match(err.message, /could not connect to 192\.0\.2\.1:11434/);
  // And a connect that does complete clears the timer: a slow ANSWER is still only our caller's to end.
  const slow = http.createServer((req, res) => setTimeout(() => { res.writeHead(200); res.end('ok'); }, 200));
  await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  try {
    const r = await selfHostedFetch(`http://127.0.0.1:${slow.address().port}/`, { connectTimeoutMs: 50 });
    assert.equal(await r.text(), 'ok');
  } finally { slow.close(); }
  // undici's own connect timeout is not a timeout either (it never was: fail fast).
  assert.equal(fx.isTimeoutError(new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'UND_ERR_CONNECT_TIMEOUT', name: 'ConnectTimeoutError' }) })), false);
});

test('"only private AI": a redirect hop to a public address is refused before anything is sent there', async () => {
  const privateAi = require('../lib/private-ai');
  const { aiFetch } = require('../lib/ai-fetch');
  const seen = [];
  const lan = http.createServer((req, res) => {
    seen.push(req.url);
    if (req.url === '/to-public') { res.writeHead(307, { Location: 'http://93.184.215.14:9/v1/chat/completions' }); return res.end(); }
    if (req.url === '/to-lan') { res.writeHead(307, { Location: '/final' }); return res.end(); }
    res.writeHead(200); res.end('lan');
  });
  await new Promise((r) => lan.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${lan.address().port}`;
  privateAi.setOnlyPrivate('org-ai-timeout', true, 'u-to-ad');
  try {
    await assert.rejects(
      aiFetch(`${base}/to-public`, { method: 'POST', body: '{"prompt":"secret"}', workspaceId: WS, signal: AbortSignal.timeout(5000) }),
      (e) => e.code === 'REDIRECT_REFUSED' && /93\.184\.215\.14:9/.test(e.message) && /private AI only/.test(e.message));
    // A hop that stays on the private network is followed as before.
    const ok = await aiFetch(`${base}/to-lan`, { workspaceId: WS, signal: AbortSignal.timeout(5000) });
    assert.equal(await ok.text(), 'lan');
    assert.deepEqual(seen, ['/to-public', '/to-lan', '/final']);
    // The chat call passes its workspace, so the check applies to generation too.
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'ai-upstream.js'), 'utf8');
    assert.match(src, /privateHosts,\s*\/\/[^\n]*\n\s*workspaceId,/);
  } finally {
    privateAi.setOnlyPrivate('org-ai-timeout', false, 'u-to-ad');
    lan.close();
  }
  // Policy off: every hop is allowed; no workspace: no check at all.
  const { policyHop } = require('../lib/ai-fetch');
  assert.equal(await policyHop(WS)('http://93.184.215.14:9/'), true);
  assert.equal(policyHop(null), null);
});

test('redirect hops keep the outbound-ledger feature captured at the first request', async () => {
  const ledger = require('../lib/outbound-ledger');
  const { selfHostedFetch } = require('../lib/ai-fetch-local');
  const a = http.createServer((req, res) => {
    if (req.url === '/start') { res.writeHead(302, { Location: '/next' }); return res.end(); }
    res.writeHead(200); res.end('done');
  });
  await new Promise((r) => a.listen(0, '127.0.0.1', r));
  const origCapture = ledger.captureContext;
  const origWith = ledger.withContext;
  const used = [];
  ledger.captureContext = () => ({ feature: 'ai-design' });
  ledger.withContext = (ctx, fn) => { used.push(ctx); return origWith(ctx, fn); };
  try {
    const r = await selfHostedFetch(`http://127.0.0.1:${a.address().port}/start`, {});
    assert.equal(await r.text(), 'done');
    assert.deepEqual(used, [{ feature: 'ai-design' }, { feature: 'ai-design' }], 'both hops ran in the captured context');
  } finally {
    ledger.captureContext = origCapture;
    ledger.withContext = origWith;
    a.close();
  }
});
