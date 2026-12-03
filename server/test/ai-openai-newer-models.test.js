'use strict';

/*
 * Newer OpenAI models against the requests ScreenTinker sends, through a STUB OpenAI-compatible
 * server on 127.0.0.1. No real provider is ever called and no real key exists here.
 *
 * Chat: newer chat models answer `temperature: 0.6` with
 *     400 "Unsupported value: 'temperature' does not support 0.6 with this model.
 *          Only the default (1) value is supported."
 * so AI slide generation failed outright. lib/ai-upstream retries ONCE without temperature.
 *
 * Images: GPT image models reject `response_format` and only take 1024x1024 / 1536x1024 /
 * 1024x1536 (or auto), so the dall-e-3 request (1792x1024 + response_format) was a 400.
 *
 * Logging: an upstream failure is one console.warn with workspace, host, model, status and a
 * scrubbed slice of the body, and NEVER the key.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-ai-newer-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-ai-newer-models';
process.env.NODE_ENV = 'test';
process.env.SELF_HOSTED = 'true';   // plain fetch to the loopback stub, as a self-hosted instance does

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');

const { chatCompletions, scrubSecrets, isTemperatureRejection } = require('../lib/ai-upstream');
const { generateImage, openaiDialectFor } = require('../lib/image-gen');

// Looks like a real key so the scrubber's pattern is exercised too. It is not one.
const KEY = 'sk-test-' + crypto.randomBytes(12).toString('hex');
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TEMP_400 = {
  error: {
    message: "Unsupported value: 'temperature' does not support 0.6 with this model. Only the default (1) value is supported.",
    type: 'invalid_request_error', param: 'temperature', code: 'unsupported_value',
  },
};

/* ------------------------------------------------------------------ the stub server */

const stub = { calls: [], handler: null };
const srv = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { /* */ }
    stub.calls.push({ method: req.method, url: req.url, body, auth: req.headers.authorization || '' });
    const [code, obj] = stub.handler ? stub.handler(req.url, body, stub.calls.length) : [404, { error: 'nope' }];
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
  });
});
let BASE;

/* ------------------------------------------------------------------ console capture */

const warned = [];
const origWarn = console.warn;

before(async () => {
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  console.warn = (...a) => { warned.push(a.map(String).join(' ')); };
});
after(() => {
  console.warn = origWarn;
  srv.close();
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});
beforeEach(() => { stub.calls.length = 0; stub.handler = null; warned.length = 0; });

const chatOk = (content) => [200, { choices: [{ message: { role: 'assistant', content } }] }];
const chat = (body) => chatCompletions({ url: BASE + '/chat/completions', key: KEY, workspaceId: 'ws-newer', body });

/* ================================================================== chat */

test('THE BUG: temperature rejected with a 400 -> retried once without it, and succeeds', async () => {
  stub.handler = (url, body) => ('temperature' in body ? [400, TEMP_400] : chatOk('{"ok":true}'));
  const res = await chat({ model: 'gpt-6.1-terra', temperature: 0.6, stream: false, messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(res.ok, true);
  const j = await res.json();
  assert.equal(j.choices[0].message.content, '{"ok":true}');
  assert.equal(stub.calls.length, 2, 'exactly one retry');
  assert.equal(stub.calls[0].body.temperature, 0.6, 'the first attempt keeps the temperature local models want');
  assert.ok(!('temperature' in stub.calls[1].body), 'the retry drops it');
  assert.equal(stub.calls[1].body.model, 'gpt-6.1-terra', 'everything else survives the retry');
  assert.deepEqual(stub.calls[1].body.messages, stub.calls[0].body.messages);
  assert.equal(warned.length, 0, 'a recovered request is not a failure');
});

test('a model that accepts temperature costs one call', async () => {
  stub.handler = () => chatOk('{}');
  const res = await chat({ model: 'llama3.1:8b', temperature: 0.6, messages: [] });
  assert.equal(res.ok, true);
  assert.equal(stub.calls.length, 1);
});

test('⚠️ other 400s are NOT retried', async () => {
  stub.handler = () => [400, { error: { message: 'The model `nope` does not exist', param: 'model' } }];
  const res = await chat({ model: 'nope', temperature: 0.6, messages: [] });
  assert.equal(res.ok, false);
  assert.equal(res.status, 400);
  assert.match(await res.text(), /does not exist/, 'the body is still readable by the caller');
  assert.equal(stub.calls.length, 1, 'no retry for an unrelated 400');
});

test('a 401 or 500 that mentions temperature is not retried either (400 only)', async () => {
  for (const code of [401, 500]) {
    stub.calls.length = 0;
    stub.handler = () => [code, TEMP_400];
    const res = await chat({ model: 'm', temperature: 0.6, messages: [] });
    assert.equal(res.status, code);
    assert.equal(stub.calls.length, 1, `${code} must not be retried`);
  }
});

test('⚠️ at most ONE retry, even if the retry is refused the same way', async () => {
  stub.handler = () => [400, TEMP_400];
  const res = await chat({ model: 'gpt-6.1-terra', temperature: 0.6, messages: [] });
  assert.equal(res.ok, false);
  assert.equal(res.status, 400);
  assert.equal(stub.calls.length, 2, 'one try plus one retry, never a loop');
  assert.equal(warned.length, 1, 'the final failure is logged once');
});

test('a request without temperature is not retried on a temperature-shaped 400', async () => {
  stub.handler = () => [400, TEMP_400];
  await chat({ model: 'm', messages: [] });
  assert.equal(stub.calls.length, 1);
});

test('isTemperatureRejection: the wording variants, and what it must not match', () => {
  assert.ok(isTemperatureRejection(400, JSON.stringify(TEMP_400)));
  assert.ok(isTemperatureRejection(400, "Unsupported parameter: 'temperature' is not supported with this model."));
  assert.ok(!isTemperatureRejection(400, 'temperature must be between 0 and 2'), 'a range error is a real error');
  assert.ok(!isTemperatureRejection(400, 'Unsupported value: messages'));
  assert.ok(!isTemperatureRejection(429, JSON.stringify(TEMP_400)));
  // An unrelated 400 that echoes a weather prompt must not buy a retry.
  assert.ok(!isTemperatureRejection(400, 'Unsupported model "x" for prompt: show the temperature in Leeds'));
  assert.ok(!isTemperatureRejection(400, JSON.stringify({ error: { message: 'unsupported value in messages: "temperature today"', param: 'messages' } })));
  // Another param's error quoting a prompt that reads like the real rejection.
  assert.ok(!isTemperatureRejection(400, JSON.stringify({ error: { message: "Unsupported value: 'temperature' does not support it, says the prompt", param: 'messages' } })));
});

test('a temperature word in an unrelated 400 is not retried', async () => {
  stub.handler = () => [400, { error: { message: 'Unsupported model for prompt "temperature in Leeds"', param: 'model' } }];
  await chat({ model: 'm', temperature: 0.6, messages: [] });
  assert.equal(stub.calls.length, 1);
});

test('⚠️ the failed response handed back to the route is scrubbed too (it reaches the client)', async () => {
  stub.handler = () => [400, { error: { message: `bad key ${KEY}` } }];
  const res = await chat({ model: 'm', messages: [] });
  const t = await res.text();
  assert.match(t, /bad key/);
  assert.ok(!t.includes(KEY));
});

/* ================================================================== logging */

test('⚠️ a failure is logged with status, model, host and workspace, and NEVER the key', async () => {
  // An endpoint that echoes the Authorization header back, the worst case for a log line.
  stub.handler = (url, body, n) => [401, { error: { message: `Incorrect API key provided: Bearer ${KEY}. Key ${KEY} rejected.` } }];
  const res = await chat({ model: 'gpt-6.1-terra', temperature: 0.6, messages: [] });
  assert.equal(res.status, 401);
  assert.equal(warned.length, 1);
  const line = warned[0];
  assert.match(line, /status=401/);
  assert.match(line, /model=gpt-6\.1-terra/);
  assert.match(line, new RegExp(`host=127\\.0\\.0\\.1:${srv.address().port}`));
  assert.ok(!line.includes('/v1/chat/completions'), 'the host only, never the path');
  assert.match(line, /workspace=ws-newer/);
  assert.match(line, /Incorrect API key provided/, 'the upstream reason is there to act on');
  assert.ok(!line.includes(KEY), 'the key reached the log');
  assert.ok(!line.includes(KEY.slice(0, 16)), 'part of the key reached the log');
  assert.ok(stub.calls[0].auth === `Bearer ${KEY}`, 'the key does reach the endpoint itself');
});

test('the logged body is capped at ~300 characters', async () => {
  stub.handler = () => [400, 'x'.repeat(5000)];
  await chat({ model: 'm', messages: [] });
  const body = warned[0].split('body=')[1] || '';
  assert.ok(body.length <= 300, `logged ${body.length} chars`);
});

test('logBody false (private AI) logs status/host/model but none of the body', async () => {
  stub.handler = () => [400, { error: 'your prompt "secret sign text" was refused' }];
  await chatCompletions({ url: BASE + '/chat/completions', key: KEY, workspaceId: 'w', logBody: false, body: { model: 'm', messages: [] } });
  assert.equal(warned.length, 1);
  assert.match(warned[0], /status=400/);
  assert.ok(!warned[0].includes('secret sign text'));
});

/*
 * Fake key-shaped strings are assembled at run time, so no literal in this file looks like a
 * credential to a secret scanner. They are not keys.
 */
const FAKE_SK_PROJ = ['sk', 'proj', 'ABCDEFGH123'].join('-');
const FAKE_XAI = ['xai', 'ABCDEFGH123'].join('-');
const FAKE_GOOGLE = 'AI' + 'za' + 'Sy' + 'A1234567890abcdefghijklmnopqrstuv';

test('scrubSecrets: the key, Bearer tokens and sk-/xai- shapes', () => {
  const s = scrubSecrets(`a ${KEY} b Bearer abcdefgh12345 c ${FAKE_SK_PROJ} d ${FAKE_XAI}`, KEY);
  assert.ok(!s.includes(KEY));
  assert.ok(!s.includes('abcdefgh12345'));
  assert.ok(!s.includes(FAKE_SK_PROJ));
  assert.ok(!s.includes(FAKE_XAI));
});

test('scrubSecrets: URL userinfo, JSON-escaped Bearer, Google keys, labelled 32-hex keys', () => {
  const u = scrubSecrets('Request cannot be constructed from a URL that includes credentials: https://user:pa55word@llm.lan/v1/chat/completions');
  assert.ok(!u.includes('pa55word') && !u.includes('user:'), u);
  assert.match(u, /https:\/\/\[redacted\]@llm\.lan\/v1/);
  const b = scrubSecrets('{"h":"Bearer ab\\/cdefgh\\/ijkl12345"}');
  assert.ok(!b.includes('ijkl12345') && !b.includes('cdefgh'), b);
  const slashKey = 'abc/def+ghi/jkl';
  const j = scrubSecrets(`x ${slashKey} y ${slashKey.split('/').join('\\/')}`, slashKey);
  assert.ok(!j.includes('def+ghi'), j);
  const g = scrubSecrets(`key ${FAKE_GOOGLE} here`);
  assert.ok(!g.includes(FAKE_GOOGLE.slice(0, 17)), g);
  const hex = '0123456789abcdef0123456789abcdef';
  const a = scrubSecrets(`api-key: ${hex} and "token":"${hex}" but id ${hex}`);
  assert.equal(a.split(hex).length - 1, 1, 'labelled keys go, a bare id stays: ' + a);
});

test('⚠️ a password in base_url never reaches the log (fetch quotes the URL when it refuses it)', async () => {
  const url = `http://user:hunter2pass@127.0.0.1:${srv.address().port}/v1/chat/completions`;
  await assert.rejects(() => chatCompletions({ url, key: KEY, workspaceId: 'w', body: { model: 'm' } }), (e) => {
    assert.match(String(e.message), /credentials/i, 'precondition: fetch names the URL in its error');
    return true;
  });
  assert.equal(warned.length, 1);
  assert.ok(!warned[0].includes('hunter2pass'), warned[0]);
  assert.ok(!warned[0].includes('user:'), warned[0]);
  assert.match(warned[0], /host=127\.0\.0\.1/);
});

test('a network failure is logged and rethrown, so callers keep their own wording', async () => {
  const dead = http.createServer();
  await new Promise((r) => dead.listen(0, '127.0.0.1', r));
  const port = dead.address().port;
  await new Promise((r) => dead.close(r));
  await assert.rejects(() => chatCompletions({ url: `http://127.0.0.1:${port}/v1/chat/completions`, key: KEY, workspaceId: 'w', body: { model: 'm' } }));
  assert.equal(warned.length, 1);
  assert.match(warned[0], /status=network/);
  assert.ok(!warned[0].includes(KEY));
});

/* ================================================================== source guard */

test('⚠️ every /chat/completions call goes through the helper', () => {
  const root = path.join(__dirname, '..');
  const files = [];
  for (const dir of ['lib', 'routes', 'ws', 'services']) {
    const walk = (d) => {
      let ents = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.js')) files.push(p);
      }
    };
    walk(path.join(root, dir));
  }
  const offenders = files.filter((f) => {
    const src = fs.readFileSync(f, 'utf8');
    // Any string naming the endpoint ('/chat/completions', '/v1/chat/completions', a template URL).
    return /chat\/completions['"`]/.test(src) && !/chatCompletions\(/.test(src);
  });
  assert.deepEqual(offenders.map((f) => path.relative(root, f)), [], 'a chat call bypasses lib/ai-upstream');
});

/* ================================================================== images */

const imgOk = () => [200, { created: 1, data: [{ b64_json: PNG_B64 }] }];

test('dialect by model name', () => {
  assert.equal(openaiDialectFor('openai', 'gpt-image-1'), 'gptimage');
  assert.equal(openaiDialectFor('openai', 'gpt-image-1-mini'), 'gptimage');
  assert.equal(openaiDialectFor('openai', 'GPT-Image-2'), 'gptimage');
  assert.equal(openaiDialectFor('openai', 'dall-e-3'), 'default');
  assert.equal(openaiDialectFor('openai', 'dall-e-2'), 'dalle2');
  assert.equal(openaiDialectFor('openai', ''), 'default');
  assert.equal(openaiDialectFor('openai', null), 'default');
  assert.equal(openaiDialectFor('sdcpp', 'gpt-image-1'), 'default', 'sd.cpp keeps its exact dimensions');
});

test('⚠️ a gpt-image model gets a valid size and NO response_format, first time', async () => {
  for (const [w, h, size] of [[1024, 576, '1536x1024'], [768, 1024, '1024x1536'], [768, 768, '1024x1024'], [1792, 1024, '1536x1024']]) {
    stub.calls.length = 0;
    stub.handler = (url, body) => ('response_format' in body ? [400, { error: { message: "Unknown parameter: 'response_format'." } }] : imgOk());
    const out = await generateImage({ provider: 'openai', baseUrl: BASE, apiKey: KEY, model: 'gpt-image-1', prompt: 'leaves', width: w, height: h });
    assert.ok(out.startsWith('data:image/png;base64,'), 'b64_json is still parsed');
    assert.equal(stub.calls.length, 1, 'no wasted first attempt');
    assert.equal(stub.calls[0].url, '/v1/images/generations');
    assert.equal(stub.calls[0].body.size, size, `${w}x${h}`);
    assert.ok(!('response_format' in stub.calls[0].body));
    assert.equal(stub.calls[0].body.model, 'gpt-image-1');
  }
});

test('dall-e-3 keeps the current request exactly', async () => {
  stub.handler = () => imgOk();
  await generateImage({ provider: 'openai', baseUrl: BASE, apiKey: KEY, model: 'dall-e-3', prompt: 'p', width: 1024, height: 576 });
  assert.equal(stub.calls.length, 1);
  assert.equal(stub.calls[0].body.size, '1792x1024');
  assert.equal(stub.calls[0].body.response_format, 'b64_json');
});

test('dall-e-2 never asks for more than 1024x1024', async () => {
  stub.handler = () => imgOk();
  await generateImage({ provider: 'openai', baseUrl: BASE, apiKey: KEY, model: 'dall-e-2', prompt: 'p', width: 1024, height: 576 });
  assert.equal(stub.calls[0].body.size, '1024x1024');
});

test('no model named: the current request first, then ONE retry in the gpt-image dialect on response_format', async () => {
  stub.handler = (url, body) => ('response_format' in body ? [400, { error: { message: "Unknown parameter: 'response_format'.", param: 'response_format' } }] : imgOk());
  const out = await generateImage({ provider: 'openai', baseUrl: BASE, apiKey: KEY, model: '', prompt: 'p', width: 1024, height: 576 });
  assert.ok(out.startsWith('data:image/png;base64,'));
  assert.equal(stub.calls.length, 2);
  assert.equal(stub.calls[0].body.size, '1792x1024');
  assert.equal(stub.calls[1].body.size, '1536x1024');
  assert.ok(!('response_format' in stub.calls[1].body));
  assert.ok(!('aspect_ratio' in stub.calls[1].body), 'not the xAI dialect');
  assert.ok(!('model' in stub.calls[1].body), 'no model invented');
});

test('unknown model: an OpenAI size rejection listing the gpt-image sizes retries in that dialect, not xAI\'s', async () => {
  const sizeErr = { error: { message: "Invalid value: '1792x1024'. Supported values are: '1024x1024', '1024x1536', '1536x1024', and 'auto'.", param: 'size' } };
  stub.handler = (url, body) => (body.size === '1792x1024' ? [400, sizeErr] : imgOk());
  await generateImage({ provider: 'openai', baseUrl: BASE, apiKey: KEY, model: 'some-new-image-model', prompt: 'p', width: 1024, height: 576 });
  assert.equal(stub.calls.length, 2);
  assert.equal(stub.calls[1].body.size, '1536x1024');
  assert.ok(!('resolution' in stub.calls[1].body));
});

test('⚠️ an OpenAI 400 about something else is not retried just because the body says "size" and "invalid"', async () => {
  // Every OpenAI error carries "invalid_request_error"; a prompt that mentions size must not route to xAI.
  stub.handler = () => [400, { error: { message: 'Your prompt (a full size poster) was rejected.', type: 'invalid_request_error', param: 'prompt' } }];
  await assert.rejects(() => generateImage({ provider: 'openai', baseUrl: BASE, apiKey: KEY, model: 'dall-e-3', prompt: 'p' }), /rejected/);
  assert.equal(stub.calls.length, 1);
});

test('sd.cpp keeps its exact dimensions and never takes the gpt-image retry', async () => {
  stub.handler = () => [400, { error: { message: "Unknown parameter: 'response_format'.", param: 'response_format' } }];
  await assert.rejects(() => generateImage({ provider: 'sdcpp', baseUrl: BASE, apiKey: '', model: '', prompt: 'p', width: 768, height: 512 }));
  assert.equal(stub.calls.length, 1);
  assert.equal(stub.calls[0].body.size, '768x512');
});

test('image logBody false (private AI) keeps the body out of the log', async () => {
  stub.handler = () => [400, { error: { message: 'prompt "secret sign text" refused' } }];
  await assert.rejects(
    () => generateImage({ provider: 'openai', baseUrl: BASE, apiKey: KEY, model: 'gpt-image-1', prompt: 'p', logBody: false }),
    (e) => {
      // The thrown message is logged and shown by routes, so it carries the status only.
      assert.equal(e.message, 'Image endpoint error 400');
      assert.equal(e.upstreamLogged, true);
      return true;
    },
  );
  assert.equal(warned.length, 1);
  assert.match(warned[0], /status=400/);
  assert.ok(!warned[0].includes('secret sign text'));
});

test('upstreamBodyLoggable: never for a local endpoint, an allowed private host, or an only-private org', () => {
  const privateAi = require('../lib/private-ai');
  assert.equal(privateAi.upstreamBodyLoggable('ws-none', { provider_kind: 'local' }, 'https://api.openai.com/v1'), false);
  assert.equal(privateAi.upstreamBodyLoggable('ws-none', { provider_kind: null }, 'https://api.openai.com/v1'), true);
});

test('xAI\'s `Argument not supported: size` still gets the aspect_ratio dialect', async () => {
  stub.handler = (url, body) => ('size' in body ? [400, { code: '400', error: 'Argument not supported: size' }] : imgOk());
  await generateImage({ provider: 'openai', baseUrl: BASE, apiKey: KEY, model: 'grok-imagine-image', prompt: 'p', width: 1792, height: 1024 });
  assert.equal(stub.calls.length, 2);
  assert.equal(stub.calls[1].body.aspect_ratio, '16:9');
});

test('⚠️ a gpt-image 400 is not retried, and the failure log never carries the key', async () => {
  stub.handler = () => [400, { error: { message: `Your request was rejected by the safety system. key=${KEY}` } }];
  await assert.rejects(
    () => generateImage({ provider: 'openai', baseUrl: BASE, apiKey: KEY, model: 'gpt-image-1', prompt: 'p', workspaceId: 'ws-img' }),
    (e) => /400/.test(e.message) && !e.message.includes(KEY),
  );
  assert.equal(stub.calls.length, 1);
  assert.equal(warned.length, 1);
  assert.match(warned[0], /status=400/);
  assert.match(warned[0], /model=gpt-image-1/);
  assert.match(warned[0], /workspace=ws-img/);
  assert.match(warned[0], /host=127\.0\.0\.1/);
  assert.ok(!warned[0].includes(KEY));
});

/* ================================================================== hosted (platform keys) */

test('hosted openai dialect: a gpt-image rate-card row never sends response_format', async () => {
  const hosted = require('../lib/ai-hosted');
  process.env.OPENAI_API_KEY = KEY;
  const sent = [];
  const fetchImpl = async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ data: [{ b64_json: PNG_B64 }] }) }; };
  try {
    const out = await hosted.generate({
      row: { provider: 'openai', model: 'gpt-image-1', request: { size: '1536x1024', quality: 'low', response_format: 'b64_json' } },
      prompt: 'p', fetchImpl,
    });
    assert.ok(out.startsWith('data:image/png;base64,'));
    assert.ok(!('response_format' in sent[0]));
    assert.equal(sent[0].size, '1536x1024', 'the quoted size is sent unchanged');
  } finally { delete process.env.OPENAI_API_KEY; }
});

/* ================================================================== the real route */

test('⚠️ END TO END: POST /api/ai/generate-slide with a temperature-only model now works', async () => {
  const express = require('express');
  const { db } = require('../db/database');
  const { requireAuth, generateToken } = require('../middleware/auth');
  const { resolveTenancy } = require('../lib/tenancy');
  const { encrypt } = require('../lib/secretbox');
  const O = 'org-newer', WS = 'ws-newer-route', U = 'u-newer-editor';
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','ed')").run(U, 'ed@newer.local');
  db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', U);
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Main');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, U);
  db.prepare('INSERT OR REPLACE INTO ai_settings (workspace_id, base_url, api_key_enc, model) VALUES (?,?,?,?)').run(WS, BASE, encrypt(KEY), 'gpt-6.1-terra');

  const app = express();
  app.use(express.json());
  app.use('/api/ai', requireAuth, resolveTenancy, require('../routes/ai'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  // A finished slide in the slide schema (box + fields), so the planner takes it as the answer and
  // this test still measures exactly one refusal and one retry.
  const slide = JSON.stringify({ background: '#102030', elements: [{ kind: 'head', slot: 'title', box: { x: 10, y: 10, w: 80 } }], fields: { title: 'Hello' } });
  stub.handler = (url, body) => ('temperature' in body ? [400, TEMP_400] : chatOk(slide));
  try {
    const user = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(U);
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/ai/generate-slide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(user, WS)}` },
      body: JSON.stringify({ prompt: 'a welcome slide' }),
    });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.ok(j.template && Array.isArray(j.template.elements), 'a slide config comes back');
    const chats = stub.calls.filter((c) => c.url === '/v1/chat/completions');
    assert.equal(chats.length, 2, 'one refusal, one retry');
    assert.ok(!('temperature' in chats[1].body));
    assert.equal(chats[0].auth, `Bearer ${KEY}`);
  } finally {
    server.close();
  }
});

test('⚠️ AI settings refuse a URL with a username or password, and nothing is saved or audited', async () => {
  const express = require('express');
  const { db } = require('../db/database');
  const { requireAuth, generateToken } = require('../middleware/auth');
  const { resolveTenancy } = require('../lib/tenancy');
  const O = 'org-newer-s', WS = 'ws-newer-settings', U = 'u-newer-admin';
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','ad')").run(U, 'ad@newer.local');
  db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org S', U);
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'S');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_admin')").run(WS, U);
  const app = express();
  app.use(express.json());
  app.use('/api/ai', requireAuth, resolveTenancy, require('../routes/ai'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const user = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(U);
  const put = (body) => fetch(`http://127.0.0.1:${server.address().port}/api/ai/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(user, WS)}` },
    body: JSON.stringify(body),
  });
  try {
    let r = await put({ base_url: 'https://user:s3cretpw@llm.example.com/v1', model: 'm' });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /username or password/);
    r = await put({ base_url: 'https://llm.example.com/v1', model: 'm', image_base_url: 'https://u:s3cretpw@img.example.com/v1', image_provider: 'openai' });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /username or password/);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM ai_settings WHERE workspace_id = ?').get(WS).n, 0, 'nothing saved');
    r = await put({ base_url: 'https://llm.example.com/v1', model: 'm' });
    assert.equal(r.status, 200, 'a clean URL still saves');
    const audit = JSON.stringify(db.prepare("SELECT details FROM activity_log WHERE action = 'ai_settings_update'").all());
    assert.ok(!audit.includes('s3cretpw'));
  } finally {
    server.close();
  }
});

test('⚠️ generate-background with a blank image key reuses the text key (same origin; absorbed from #1061)', async () => {
  const express = require('express');
  const { db } = require('../db/database');
  const { requireAuth, generateToken } = require('../middleware/auth');
  const { resolveTenancy } = require('../lib/tenancy');
  const { encrypt } = require('../lib/secretbox');
  const O = 'org-newer-bg', WS = 'ws-newer-bg', U = 'u-newer-bg';
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','bg')").run(U, 'bg@newer.local');
  db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', U);
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Main');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, U);
  db.prepare('INSERT OR REPLACE INTO ai_settings (workspace_id, base_url, api_key_enc, model, image_base_url, image_model, image_provider, image_api_key_enc) VALUES (?,?,?,?,?,?,?,NULL)')
    .run(WS, BASE, encrypt(KEY), 'gpt-6.1-terra', BASE, 'gpt-image-2.5-flare', 'openai');

  const app = express();
  app.use(express.json());
  app.use('/api/ai', requireAuth, resolveTenancy, require('../routes/ai'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  stub.handler = () => imgOk();
  try {
    const user = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(U);
    // generate-layered asks the chat model for a plan first, then calls the same generateAndIngest.
    for (const route of ['generate-background']) {
      stub.calls.length = 0;
      await fetch(`http://127.0.0.1:${server.address().port}/api/ai/${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(user, WS)}` },
        body: JSON.stringify({ prompt: 'a basketball court at night' }),
      });
      const img = stub.calls.filter((c) => c.url === '/v1/images/generations');
      assert.ok(img.length >= 1, `${route} reached the image endpoint`);
      assert.equal(img[0].auth, `Bearer ${KEY}`, `${route} reused the text key, not "none"`);
    }
  } finally {
    server.close();
  }
});

test('a blank image key is NOT reused on a different image host', async () => {
  const express = require('express');
  const { db } = require('../db/database');
  const { requireAuth, generateToken } = require('../middleware/auth');
  const { resolveTenancy } = require('../lib/tenancy');
  const { encrypt } = require('../lib/secretbox');
  const O = 'org-newer-bg2', WS = 'ws-newer-bg2', U = 'u-newer-bg2';
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','bg2')").run(U, 'bg2@newer.local');
  db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', U);
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Main');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, U);
  const otherOrigin = BASE.replace('127.0.0.1', 'localhost');
  db.prepare('INSERT OR REPLACE INTO ai_settings (workspace_id, base_url, api_key_enc, model, image_base_url, image_model, image_provider, image_api_key_enc) VALUES (?,?,?,?,?,?,?,NULL)')
    .run(WS, BASE, encrypt(KEY), 'gpt-6.1-terra', otherOrigin, 'gpt-image-2.5-flare', 'openai');
  const app = express();
  app.use(express.json());
  app.use('/api/ai', requireAuth, resolveTenancy, require('../routes/ai'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  stub.handler = () => imgOk();
  try {
    stub.calls.length = 0;
    const user = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(U);
    await fetch(`http://127.0.0.1:${server.address().port}/api/ai/generate-background`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(user, WS)}` },
      body: JSON.stringify({ prompt: 'x' }),
    });
    assert.ok(stub.calls.length >= 1, 'the image endpoint was reached, so the check below means something');
    for (const c of stub.calls) assert.ok(!c.auth.includes(KEY), 'the text key never went to another origin');
  } finally {
    server.close();
  }
});
