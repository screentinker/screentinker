'use strict';

/*
 * Settings > AI through the real router: model discovery with kinds, the Test call, warnings on
 * Save, and where a saved key may and may not be sent. Two STUB OpenAI-compatible servers on
 * 127.0.0.1 (two ports, so two origins). No real provider is called and no real key exists.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-ai-disc-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-ai-discovery';
process.env.NODE_ENV = 'test';
process.env.SELF_HOSTED = 'true';   // loopback stubs are reachable, as on a self-hosted instance

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const { encrypt } = require('../lib/secretbox');

const KEY = 'sk-test-' + crypto.randomBytes(12).toString('hex');
const IMG_KEY = 'sk-img-' + crypto.randomBytes(12).toString('hex');
const OTHER_KEY = 'sk-other-' + crypto.randomBytes(12).toString('hex');

/* ------------------------------------------------------------------ stubs */

function makeStub() {
  const st = { calls: [], handler: null };
  st.srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* */ }
      st.calls.push({ method: req.method, url: req.url, body, auth: req.headers.authorization || '' });
      const [code, obj] = st.handler ? st.handler(req.url, body) : [404, { error: 'nope' }];
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
    });
  });
  return st;
}
const chatStub = makeStub();
const imgStub = makeStub();
let BASE, IMG_BASE;

const OPENAI_MODELS = { object: 'list', data: ['gpt-4o', 'gpt-5.1', 'gpt-5.1-2025-11-13', 'gpt-image-1', 'dall-e-3', 'whisper-1', 'text-embedding-3-small', 'omni-moderation-latest'].map((id) => ({ id, object: 'model' })) };
const chatOk = (content) => [200, { choices: [{ message: { role: 'assistant', content } }] }];

/* ------------------------------------------------------------------ tenants and app */

const O = 'org-disc', WS = 'ws-disc', WS2 = 'ws-disc-2';
const users = { admin: 'u-disc-admin', editor: 'u-disc-editor', admin2: 'u-disc-admin2' };
for (const [k, id] of Object.entries(users)) {
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user',?)").run(id, `${k}@disc.local`, k);
}
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', users.admin);
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Main');
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS2, O, 'Second');
const mem = db.prepare('INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,?)');
mem.run(WS, users.admin, 'workspace_admin');
mem.run(WS, users.editor, 'workspace_editor');
mem.run(WS2, users.admin2, 'workspace_admin');

const app = express();
app.use(express.json());
app.use('/api/ai', requireAuth, resolveTenancy, require('../routes/ai'));
const server = app.listen(0, '127.0.0.1');

const warned = [];
const origWarn = console.warn;

before(async () => {
  await new Promise((r) => chatStub.srv.listen(0, '127.0.0.1', r));
  await new Promise((r) => imgStub.srv.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${chatStub.srv.address().port}/v1`;
  IMG_BASE = `http://127.0.0.1:${imgStub.srv.address().port}/v1`;
  console.warn = (...a) => { warned.push(a.map(String).join(' ')); };
});
after(() => {
  console.warn = origWarn;
  server.close(); chatStub.srv.close(); imgStub.srv.close();
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});
beforeEach(() => {
  for (const s of [chatStub, imgStub]) { s.calls.length = 0; s.handler = null; }
  warned.length = 0;
  db.prepare('DELETE FROM ai_settings WHERE workspace_id IN (?, ?)').run(WS, WS2);
});

function saveRow(fields, ws = WS) {
  const f = { base_url: null, api_key_enc: null, model: null, image_base_url: null, image_model: null, image_provider: null, image_api_key_enc: null, ...fields };
  db.prepare(`INSERT OR REPLACE INTO ai_settings (workspace_id, base_url, api_key_enc, model, image_base_url, image_model, image_provider, image_api_key_enc)
    VALUES (?,?,?,?,?,?,?,?)`).run(ws, f.base_url, f.api_key_enc, f.model, f.image_base_url, f.image_model, f.image_provider, f.image_api_key_enc);
}

async function call(method, pathname, who, body, ws = WS) {
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const u = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(users[who]);
  const res = await fetch(`http://127.0.0.1:${server.address().port}${pathname}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(u, ws)}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, text };
}

/* ================================================================== discovery */

test('POST /models: every model with its kind, the old id list, and suggestions', async () => {
  chatStub.handler = (url) => (url === '/v1/models' ? [200, OPENAI_MODELS] : [404, {}]);
  const r = await call('POST', '/api/ai/models', 'admin', { base_url: BASE, api_key: KEY });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.models, OPENAI_MODELS.data.map((m) => m.id), 'the old shape is kept');
  const kinds = Object.fromEntries(r.json.entries.map((e) => [e.id, e.kind]));
  assert.deepEqual(kinds, {
    'gpt-4o': 'chat', 'gpt-5.1': 'chat', 'gpt-5.1-2025-11-13': 'chat', 'gpt-image-1': 'image', 'dall-e-3': 'image',
    'whisper-1': 'speech', 'text-embedding-3-small': 'embedding', 'omni-moderation-latest': 'moderation',
  });
  assert.deepEqual(r.json.suggested, { chat: 'gpt-5.1', image: 'gpt-image-1', speech: 'whisper-1' });
  assert.equal(chatStub.calls[0].auth, `Bearer ${KEY}`, 'the typed key is used');
  assert.ok(!r.text.includes(KEY), 'and never returned');
});

test('POST /models: OpenRouter-style metadata decides the kind', async () => {
  chatStub.handler = () => [200, { data: [
    { id: 'openai/gpt-5.6-sol', architecture: { output_modalities: ['text'] } },
    { id: 'vendor/painter', architecture: { output_modalities: ['image'] } },
  ] }];
  const r = await call('POST', '/api/ai/models', 'admin', { base_url: BASE, api_key: KEY });
  assert.deepEqual(r.json.entries, [{ id: 'openai/gpt-5.6-sol', kind: 'chat' }, { id: 'vendor/painter', kind: 'image' }]);
  assert.equal(r.json.suggested.chat, 'openai/gpt-5.6-sol');
});

test('⚠️ the saved key goes only to the origin it was saved for', async () => {
  saveRow({ base_url: BASE, api_key_enc: encrypt(KEY), model: 'gpt-5.1', image_base_url: IMG_BASE, image_api_key_enc: encrypt(IMG_KEY), image_provider: 'openai' });
  chatStub.handler = () => [200, OPENAI_MODELS];
  imgStub.handler = () => [200, OPENAI_MODELS];

  // Same origin as the saved text endpoint: the saved key.
  await call('POST', '/api/ai/models', 'admin', { base_url: BASE });
  assert.equal(chatStub.calls[0].auth, `Bearer ${KEY}`);

  // The image endpoint, asked for as images: the saved IMAGE key.
  await call('POST', '/api/ai/models', 'admin', { base_url: IMG_BASE, which: 'image' });
  assert.equal(imgStub.calls[0].auth, `Bearer ${IMG_KEY}`);

  // A different origin with no key typed: no saved key at all.
  saveRow({ base_url: BASE, api_key_enc: encrypt(KEY), model: 'gpt-5.1' });
  imgStub.calls.length = 0;
  await call('POST', '/api/ai/models', 'admin', { base_url: IMG_BASE });
  assert.equal(imgStub.calls[0].auth, 'Bearer none', 'the text key is not sent to another server');
  await call('POST', '/api/ai/test', 'admin', { base_url: IMG_BASE, model: 'gpt-5.1' });
  assert.ok(imgStub.calls.every((c) => !c.auth.includes(KEY)), 'nor by Test');
});

test('POST /models: an upstream error that echoes the key is scrubbed', async () => {
  chatStub.handler = () => [401, { error: { message: `Incorrect API key provided: ${KEY}`, code: 'invalid_api_key' } }];
  const r = await call('POST', '/api/ai/models', 'admin', { base_url: BASE, api_key: KEY });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /401/);
  assert.match(r.json.error, /Incorrect API key/);
  assert.ok(!r.text.includes(KEY));
  assert.ok(!warned.join('\n').includes(KEY), 'nor logged');
});

test('POST /models: hostile model ids come back as data, capped; nothing is interpreted', async () => {
  const evil = '<img src=x onerror=alert(1)>';
  chatStub.handler = () => [200, { data: [{ id: evil }, { id: 'x'.repeat(5000) }] }];
  const r = await call('POST', '/api/ai/models', 'admin', { base_url: BASE, api_key: KEY });
  assert.equal(r.status, 200);
  assert.equal(r.json.entries[0].id, evil, 'returned as a JSON string; the page escapes it');
  assert.equal(r.json.entries[1].id.length, 200);
});

test('POST /models and /test are admin only', async () => {
  saveRow({ base_url: BASE, api_key_enc: encrypt(KEY), model: 'gpt-5.1' });
  assert.equal((await call('POST', '/api/ai/models', 'editor', { base_url: BASE })).status, 403);
  assert.equal((await call('POST', '/api/ai/test', 'editor', {})).status, 403);
  assert.equal(chatStub.calls.length, 0);
});

test('POST /models refuses a URL with credentials before connecting', async () => {
  const r = await call('POST', '/api/ai/models', 'admin', { base_url: BASE.replace('http://', 'http://u:pw@') });
  assert.equal(r.status, 400);
  assert.equal(chatStub.calls.length, 0);
});

/* ================================================================== test call */

test('POST /test: a working model says so, with the reply', async () => {
  saveRow({ base_url: BASE, api_key_enc: encrypt(KEY), model: 'gpt-5.1' });
  chatStub.handler = () => chatOk('OK');
  const r = await call('POST', '/api/ai/test', 'admin', {});
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.reply, 'OK');
  assert.equal(typeof r.json.ms, 'number');
  const c = chatStub.calls[0];
  assert.equal(c.url, '/v1/chat/completions');
  assert.equal(c.body.model, 'gpt-5.1');
  assert.ok(!('temperature' in c.body) && !('max_tokens' in c.body), 'nothing a newer model rejects');
  assert.equal(c.auth, `Bearer ${KEY}`);
});

test('POST /test: the provider\'s own error, scrubbed, in a 200', async () => {
  chatStub.handler = () => [400, { error: { message: `Unsupported parameter: 'foo' is not supported with this model. key=${KEY}`, param: 'foo' } }];
  const r = await call('POST', '/api/ai/test', 'admin', { base_url: BASE, model: 'gpt-5.1', api_key: KEY });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.status, 400);
  assert.match(r.json.error, /Unsupported parameter: 'foo' is not supported/);
  assert.ok(!r.text.includes(KEY));
  assert.ok(!warned.join('\n').includes(KEY), 'the upstream log line is scrubbed too');
  assert.ok(warned.some((w) => /\[ai\] test call failed/.test(w)), 'and the failure is logged');
});

test('POST /test: an unreachable endpoint is reported, not thrown', async () => {
  const dead = `http://127.0.0.1:1/v1`;
  const r = await call('POST', '/api/ai/test', 'admin', { base_url: dead, model: 'm', api_key: KEY });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, false);
  assert.match(r.json.error, /Could not reach the endpoint/);
});

test('POST /test needs a URL and a model', async () => {
  const r = await call('POST', '/api/ai/test', 'admin', { base_url: BASE });
  assert.equal(r.status, 400);
});

/* ================================================================== warnings on save */

const put = (body, who = 'admin') => call('PUT', '/api/ai/settings', who, body);

test('PUT: a good setup saves with no warnings', async () => {
  chatStub.handler = () => [200, OPENAI_MODELS];
  const r = await put({ base_url: BASE, api_key: KEY, model: 'gpt-5.1', image_provider: 'openai', image_base_url: BASE, image_model: 'gpt-image-1', check: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, warnings: [] });
});

test('PUT check: wrong kinds, a typo, and an empty image model are advised, and nothing is changed', async () => {
  chatStub.handler = () => [200, { data: [{ id: 'llama3.1:8b' }, { id: 'medgemma-4b' }, { id: 'sdxl-turbo' }] }];
  let r = await put({ base_url: BASE, model: 'llama3.1:8b', image_provider: 'openai', image_base_url: BASE, image_model: 'medgemma-4b', check: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.warnings.map((w) => w.code), ['image_model_wrong_kind']);
  assert.equal(r.json.warnings[0].params.suggest, 'sdxl-turbo');

  r = await put({ base_url: BASE, model: 'Llama3.1:8b', check: true });
  assert.deepEqual(r.json.warnings.map((w) => w.code), ['model_not_listed']);
  assert.equal(r.json.warnings[0].params.suggest, 'llama3.1:8b');

  r = await put({ base_url: BASE, model: 'llama3.1:8b', image_provider: 'openai', image_base_url: BASE, image_model: '', check: true });
  assert.deepEqual(r.json.warnings.map((w) => w.code), ['image_model_empty']);
  const row = db.prepare('SELECT model, image_model FROM ai_settings WHERE workspace_id = ?').get(WS);
  assert.equal(row.image_model, null, 'a suggestion never fills the saved setting');
  assert.equal(row.model, 'llama3.1:8b');
});

test('PUT check: an image endpoint with no image models, and a text model that is an image model', async () => {
  chatStub.handler = () => [200, { data: [{ id: 'gpt-4o' }, { id: 'gpt-image-1' }] }];
  imgStub.handler = () => [200, { data: [{ id: 'llama3.1:8b' }] }];
  const r = await put({ base_url: BASE, api_key: KEY, model: 'gpt-image-1', image_provider: 'openai', image_base_url: IMG_BASE, image_api_key: IMG_KEY, image_model: '', check: true });
  assert.deepEqual(r.json.warnings.map((w) => w.code), ['text_model_wrong_kind', 'image_model_none_listed']);
  assert.equal(r.json.warnings[0].params.suggest, 'gpt-4o');
  assert.equal(imgStub.calls[0].auth, `Bearer ${IMG_KEY}`, 'the image list uses the image key');
});

test('PUT check: an unreachable model list is one warning, the save still succeeds', async () => {
  chatStub.handler = () => [500, 'boom'];
  const r = await put({ base_url: BASE, api_key: KEY, model: 'gpt-5.1', check: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.warnings.map((w) => w.code), ['models_unlisted']);
  assert.ok(!r.text.includes(KEY));
});

test('PUT without check makes no outbound request, but still gives URL and name advice', async () => {
  const r = await put({ base_url: 'https://gemini.google.com', model: 'gemini-2.5-flash', image_provider: 'openai', image_base_url: 'https://api.openai.com', image_model: 'medgemma-4b' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.warnings.map((w) => w.code), ['not_api_site', 'missing_api_path', 'image_model_wrong_kind']);
  assert.equal(r.json.warnings[0].params.suggest, 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.equal(chatStub.calls.length + imgStub.calls.length, 0);
});

test('⚠️ PUT: moving the endpoint to another host drops the saved key instead of sending it there', async () => {
  saveRow({ base_url: BASE, api_key_enc: encrypt(KEY), model: 'gpt-5.1', image_base_url: BASE, image_api_key_enc: encrypt(IMG_KEY), image_provider: 'openai' });
  imgStub.handler = () => [200, OPENAI_MODELS];
  const r = await put({ base_url: IMG_BASE, model: 'gpt-5.1', image_provider: 'openai', image_base_url: IMG_BASE, image_model: 'gpt-image-1', check: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.warnings.map((w) => [w.code, w.field]), [['key_cleared', 'base_url'], ['key_cleared', 'image_base_url']]);
  assert.ok(imgStub.calls.every((c) => !c.auth.includes(KEY) && !c.auth.includes(IMG_KEY)), 'neither key reached the new host');
  const row = db.prepare('SELECT api_key_enc, image_api_key_enc FROM ai_settings WHERE workspace_id = ?').get(WS);
  assert.equal(row.api_key_enc, null);
  assert.equal(row.image_api_key_enc, null);
  // Same origin, different path: the key stays.
  saveRow({ base_url: BASE, api_key_enc: encrypt(KEY), model: 'gpt-5.1' });
  const r2 = await put({ base_url: BASE.replace('/v1', '/v2'), model: 'gpt-5.1' });
  assert.deepEqual(r2.json.warnings, []);
  assert.ok(db.prepare('SELECT api_key_enc FROM ai_settings WHERE workspace_id = ?').get(WS).api_key_enc);
  // A new host WITH a key typed: no warning, the new key is saved.
  const r3 = await put({ base_url: IMG_BASE, api_key: OTHER_KEY, model: 'gpt-5.1' });
  assert.deepEqual(r3.json.warnings, []);
});

test('generate-design picks its image key through imageKeyFor (never the text key for another host)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'ai.js'), 'utf8');
  assert.match(src, /const imgKey = imageKeyFor\(row\) \|\| 'none';/);
  assert.doesNotMatch(src, /decrypt\(row\.image_api_key_enc\) \|\| key/);
});

test('speech-to-text: the text key is reused only on the text origin, and an STT key never follows a host change', () => {
  const captions = require('../lib/a11y/captions');
  const { sttKeyFor } = captions;
  assert.equal(sttKeyFor({ base_url: BASE, api_key_enc: encrypt(KEY), stt_base_url: BASE, stt_api_key_enc: null }), KEY);
  assert.equal(sttKeyFor({ base_url: BASE, api_key_enc: encrypt(KEY), stt_base_url: IMG_BASE, stt_api_key_enc: null }), null);
  assert.equal(sttKeyFor({ base_url: BASE, api_key_enc: encrypt(KEY), stt_base_url: IMG_BASE, stt_api_key_enc: encrypt(OTHER_KEY) }), OTHER_KEY);

  saveRow({ base_url: BASE, api_key_enc: encrypt(KEY), model: 'gpt-5.1' });
  let r = captions.saveStt(db, WS, { base_url: IMG_BASE, model: 'whisper-1', api_key: OTHER_KEY });
  assert.equal(r.settings.has_key, true);
  r = captions.saveStt(db, WS, { base_url: IMG_BASE.replace('/v1', '/v2'), model: 'whisper-1' });
  assert.equal(r.settings.has_key, true, 'same origin keeps the key');
  r = captions.saveStt(db, WS, { base_url: BASE, model: 'whisper-1' });
  assert.equal(r.settings.has_key, false, 'a new host drops the old STT key');
});

test('PUT: moving the text endpoint warns when images / speech-to-text lose the key they borrowed', async () => {
  // Image and STT on the text origin with no keys of their own: they borrowed the text key.
  saveRow({ base_url: BASE, api_key_enc: encrypt(KEY), model: 'gpt-5.1', image_base_url: BASE, image_provider: 'openai', image_model: 'gpt-image-1' });
  db.prepare('UPDATE ai_settings SET stt_base_url = ?, stt_model = ?, stt_api_key_enc = NULL WHERE workspace_id = ?').run(BASE, 'whisper-1', WS);
  const r = await put({ base_url: IMG_BASE, api_key: OTHER_KEY, model: 'gpt-5.1', image_provider: 'openai', image_base_url: BASE, image_model: 'gpt-image-1' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.warnings.map((w) => w.code), ['image_key_missing', 'stt_key_missing']);
  // Moving everything together keeps the borrowing working: no warning.
  saveRow({ base_url: BASE, api_key_enc: encrypt(KEY), model: 'gpt-5.1', image_base_url: BASE, image_provider: 'openai', image_model: 'gpt-image-1' });
  db.prepare('UPDATE ai_settings SET stt_base_url = NULL, stt_api_key_enc = NULL WHERE workspace_id = ?').run(WS);
  const ok = await put({ base_url: IMG_BASE, api_key: OTHER_KEY, model: 'gpt-5.1', image_provider: 'openai', image_base_url: IMG_BASE, image_model: 'gpt-image-1' });
  assert.deepEqual(ok.json.warnings, []);
});

test('saveStt says when its key was dropped, or when it is left with none', () => {
  const captions = require('../lib/a11y/captions');
  saveRow({ base_url: BASE, api_key_enc: encrypt(KEY), model: 'gpt-5.1' });
  let r = captions.saveStt(db, WS, { base_url: IMG_BASE, model: 'whisper-1', api_key: OTHER_KEY });
  assert.deepEqual(r.warnings, []);
  r = captions.saveStt(db, WS, { base_url: 'http://127.0.0.1:1/v1', model: 'whisper-1' });
  assert.deepEqual(r.warnings.map((w) => w.code), ['key_cleared']);
  // On the text origin with no key of its own: borrows the text key, nothing to say.
  r = captions.saveStt(db, WS, { base_url: BASE, model: 'whisper-1' });
  assert.deepEqual(r.warnings, []);
  // Leaving the text origin with no key: it had one (borrowed), now it has none.
  r = captions.saveStt(db, WS, { base_url: IMG_BASE, model: 'whisper-1' });
  assert.deepEqual(r.warnings.map((w) => w.code), ['stt_key_missing']);
});

test('the Settings > AI calls are rate limited per route, not only by the backstop', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  for (const line of ["app.use('/api/ai/models', rateLimit(60000, 20));", "app.use('/api/ai/test', rateLimit(60000, 20));",
    "app.use('/api/ai/settings', saveLimit(rateLimit(60000, 20)));", "app.use('/api/accessibility/stt', saveLimit(rateLimit(60000, 20)));"]) {
    assert.ok(src.includes(line), line);
  }
  // ...and registered before the AI router, so they run first.
  assert.ok(src.indexOf("app.use('/api/ai/test', rateLimit") < src.indexOf('for (const r of JWT_ONLY_ROUTERS)'));
});

/* ================================================================== GET */

test('GET /settings: an older row with credentials in its URL is shown clean, with a warning, to admins only', async () => {
  db.prepare("INSERT OR REPLACE INTO ai_settings (workspace_id, base_url, api_key_enc, model) VALUES (?, 'https://bob:hunter22@llm.example.com/v1', ?, 'gpt-5.1')").run(WS, encrypt(KEY));
  const a = await call('GET', '/api/ai/settings', 'admin');
  assert.equal(a.json.base_url, 'https://llm.example.com/v1');
  assert.deepEqual(a.json.warnings.map((w) => w.code), ['url_credentials']);
  assert.ok(!a.text.includes('hunter22') && !a.text.includes(KEY));
  const e = await call('GET', '/api/ai/settings', 'editor');
  assert.deepEqual(e.json.warnings, []);
  assert.ok(!e.text.includes('hunter22') && !e.text.includes(KEY));
});

/* ================================================================== image key reuse */

test('an image request reuses the text key only on the text endpoint\'s origin', () => {
  const { imageKeyFor } = require('../routes/ai');
  assert.equal(imageKeyFor({ base_url: BASE, api_key_enc: encrypt(KEY), image_base_url: BASE, image_api_key_enc: null }), KEY);
  assert.equal(imageKeyFor({ base_url: BASE, api_key_enc: encrypt(KEY), image_base_url: IMG_BASE, image_api_key_enc: null }), '');
  assert.equal(imageKeyFor({ base_url: BASE, api_key_enc: encrypt(KEY), image_base_url: IMG_BASE, image_api_key_enc: encrypt(OTHER_KEY) }), OTHER_KEY);
});
