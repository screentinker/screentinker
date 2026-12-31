'use strict';

/*
 * lib/ai-models: classifying an endpoint's models, picking sensible ones, and the advice shown after
 * Save. Pure functions plus discoverModels against a stub fetch. No network, no real provider.
 */

const { test } = require('node:test');
// Fake key-shaped strings, assembled at run time so no literal here looks like a credential. Not keys.
const FAKE_SK = ['sk', 'abcdefghijkl'].join('-');
const FAKE_LIVE = ['sk', 'live', '0123456789abcdefABCDEF'].join('-');
const assert = require('node:assert/strict');
const m = require('../lib/ai-models');

/* ================================================================== classifier table */

const TABLE = [
  // seen on real setups (anonymized)
  ['openai/gpt-5.6-sol', 'chat'],
  ['gpt-4-0613', 'chat'],
  ['gpt-image-1', 'image'],
  ['medgemma-4b', 'chat'],
  ['models/gemini-2.5-flash', 'chat'],
  // OpenAI
  ['gpt-5.1', 'chat'], ['gpt-4o-mini', 'chat'], ['chatgpt-4o-latest', 'chat'],
  ['o1', 'chat'], ['o3-mini', 'chat'], ['o4-mini', 'chat'],
  ['gpt-image-1.5', 'image'], ['gpt-image-1-mini', 'image'], ['chatgpt-image-latest', 'image'],
  ['dall-e-3', 'image'], ['dall-e-2', 'image'],
  ['whisper-1', 'speech'], ['tts-1', 'speech'], ['tts-1-hd', 'speech'],
  ['gpt-4o-transcribe', 'speech'], ['gpt-4o-mini-tts', 'speech'],
  ['gpt-4o-audio-preview', 'chat'], ['gpt-audio', 'chat'], ['gpt-audio-mini', 'chat'], ['mistral-moderation-latest', 'moderation'],
  ['text-embedding-3-small', 'embedding'], ['text-embedding-ada-002', 'embedding'],
  ['omni-moderation-latest', 'moderation'], ['text-moderation-stable', 'moderation'],
  ['gpt-realtime', 'other'], ['gpt-4o-realtime-preview', 'other'], ['sora-2', 'other'],
  ['davinci-002', 'other'], ['babbage-002', 'other'],
  // Gemini OpenAI-compatible listing
  ['models/imagen-4.0-generate-001', 'image'], ['models/text-embedding-004', 'embedding'],
  ['gemini-2.5-flash-image', 'image'], ['models/gemma-3-27b-it', 'chat'],
  // OpenRouter-style
  ['anthropic/claude-sonnet-4.5', 'chat'], ['x-ai/grok-4', 'chat'], ['black-forest-labs/flux-1.1-pro', 'image'],
  // local servers
  ['llama3.1:8b', 'chat'], ['qwen2.5:3b', 'chat'], ['mistral-nemo', 'chat'], ['deepseek-r1:14b', 'chat'],
  ['phi-4', 'chat'], ['gpt-oss:20b', 'chat'], ['nomic-embed-text', 'embedding'], ['mxbai-embed-large', 'embedding'],
  ['bge-m3', 'embedding'], ['stable-diffusion-xl', 'image'], ['sdxl-turbo', 'image'], ['flux-1-schnell', 'image'],
  ['llama-guard-3-8b', 'moderation'], ['bge-reranker-v2-m3', 'other'],
  ['sd_xl_base_1.0.safetensors', 'image'], ['sd_turbo', 'image'], ['sd_2.1', 'image'], ['sd3.5-large', 'image'],
  // unknown names stay unknown
  ['my-company-deployment', 'other'], ['', 'other'],
];

for (const [id, kind] of TABLE) {
  test(`classify ${JSON.stringify(id)} -> ${kind}`, () => {
    assert.equal(m.classifyModel(id), kind);
  });
}

test('provider metadata wins over the name', () => {
  // OpenRouter architecture
  assert.equal(m.classifyModel('vendor/some-model', { architecture: { output_modalities: ['image', 'text'] } }), 'image');
  assert.equal(m.classifyModel('vendor/flux-lookalike', { architecture: { output_modalities: ['text'] } }), 'chat');
  // Azure capabilities object
  assert.equal(m.classifyModel('my-deploy', { capabilities: { chat_completion: true, embeddings: false } }), 'chat');
  assert.equal(m.classifyModel('my-deploy', { capabilities: { chat_completion: false, embeddings: true } }), 'embedding');
  // an all-false Azure object says nothing; the name decides
  assert.equal(m.classifyModel('dall-e-3', { capabilities: { chat_completion: false, embeddings: false } }), 'image');
  // LM Studio / Together `type`, Ollama capabilities array
  assert.equal(m.classifyModel('x', { type: 'embeddings' }), 'embedding');
  assert.equal(m.classifyModel('x', { type: 'vlm' }), 'chat');
  assert.equal(m.classifyModel('x', { type: 'image' }), 'image');
  assert.equal(m.classifyModel('x', { type: 'moderation' }), 'moderation');
  assert.equal(m.classifyModel('x', { capabilities: ['completion', 'vision'] }), 'chat');
  assert.equal(m.classifyModel('x', { capabilities: ['embedding'] }), 'embedding');
  assert.equal(m.classifyModel('x', { capabilities: { completion_chat: true } }), 'chat');   // Mistral
  assert.equal(m.classifyModel('x', { type: 'transcribe' }), 'speech');
  // inherited names are not metadata: {type: "constructor"} must not find Object's constructor
  for (const type of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    assert.equal(m.classifyModel('gpt-4o', { type }), 'chat', type);
    assert.equal(m.classifyModel('mystery', { type }), 'other', type);
  }
  // junk metadata is ignored, never thrown on
  assert.equal(m.classifyModel('gpt-4o', { architecture: 'nope', capabilities: 7, type: 3 }), 'chat');
});

/* ================================================================== suggestions */

const kinds = (ids) => ids.map((id) => ({ id, kind: m.classifyModel(id) }));

test('suggestChatModel: newest general gpt, alias over snapshot, no specialised variants', () => {
  const list = kinds(['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-5', 'gpt-5-mini', 'gpt-5.1-2025-11-13', 'gpt-5.1',
    'gpt-4o-search-preview', 'gpt-5-codex', 'o3', 'dall-e-3', 'whisper-1']);
  assert.equal(m.suggestChatModel(list), 'gpt-5.1');
});

test('suggestChatModel: a local server gets its first chat model, never an embedding', () => {
  assert.equal(m.suggestChatModel(kinds(['nomic-embed-text', 'llama3.1:8b', 'qwen2.5:3b'])), 'llama3.1:8b');
  assert.equal(m.suggestChatModel(kinds(['nomic-embed-text', 'whisper-1'])), null);
  assert.equal(m.suggestChatModel([]), null);
  assert.equal(m.suggestChatModel(null), null);
});

test('suggestChatModel on a real-sized OpenAI list: the newest flagship, never speech/embedding/-pro', () => {
  const ids = ['tts-1-hd-1106', 'tts-1-hd', 'tts-1', 'tts-1-1106', 'whisper-1', 'gpt-4o-mini-tts', 'gpt-4o-transcribe',
    'text-embedding-3-large', 'text-embedding-3-small', 'text-embedding-ada-002', 'omni-moderation-latest', 'omni-moderation-2024-09-26',
    'dall-e-2', 'dall-e-3', 'gpt-image-1', 'gpt-image-1-mini', 'babbage-002', 'davinci-002', 'gpt-3.5-turbo', 'gpt-3.5-turbo-instruct',
    'gpt-3.5-turbo-16k', 'gpt-4', 'gpt-4-0613', 'gpt-4-turbo', 'gpt-4-turbo-2024-04-09', 'gpt-4o', 'gpt-4o-2024-11-20', 'gpt-4o-mini',
    'gpt-4o-audio-preview', 'gpt-4o-realtime-preview', 'gpt-4o-search-preview', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-nano',
    'o1', 'o1-pro', 'o3', 'o3-mini', 'o3-pro', 'o3-deep-research', 'o4-mini', 'gpt-5', 'gpt-5-mini', 'gpt-5-nano', 'gpt-5-pro',
    'gpt-5-codex', 'gpt-5-chat-latest', 'gpt-5.1', 'gpt-5.1-2025-11-13', 'gpt-5.1-codex', 'gpt-5.1-chat-latest', 'gpt-realtime',
    'gpt-audio', 'sora-2', 'computer-use-preview', 'chatgpt-4o-latest', 'gpt-oss-120b'];
  const list = kinds(ids);
  assert.equal(m.suggestChatModel(list), 'gpt-5.1');
  assert.equal(m.suggestImageModel(list), 'gpt-image-1');
  // whatever order the endpoint lists them in
  assert.equal(m.suggestChatModel([...list].reverse()), 'gpt-5.1');
  assert.equal(m.suggestChatModel(kinds(['gpt-5-pro', 'gpt-5', 'o3-pro'])), 'gpt-5');
});

test('suggestChatModel: a dated experiment is not a newer version', () => {
  assert.equal(m.suggestChatModel(kinds(['models/gemini-exp-1206', 'models/gemini-2.5-flash', 'models/gemini-2.5-pro'])), 'models/gemini-2.5-flash');
});

test('suggestImageModel: newest gpt-image, then dall-e-3', () => {
  assert.equal(m.suggestImageModel(kinds(['gpt-4o', 'dall-e-2', 'dall-e-3', 'gpt-image-1', 'gpt-image-1-mini', 'gpt-image-1.5'])), 'gpt-image-1.5');
  assert.equal(m.suggestImageModel(kinds(['dall-e-2', 'dall-e-3', 'gpt-4o'])), 'dall-e-3');
  assert.equal(m.suggestImageModel(kinds(['models/imagen-4.0-generate-001', 'models/gemini-2.5-flash'])), 'models/imagen-4.0-generate-001');
  assert.equal(m.suggestImageModel(kinds(['gpt-4o', 'llama3.1:8b'])), null);
});

/* ================================================================== URL advice */

const codes = (ws) => ws.map((w) => w.code);

test('a chat website instead of the API names the API to use', () => {
  const cases = [
    ['https://gemini.google.com', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    ['https://gemini.google.com/app', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    ['https://chatgpt.com', 'https://api.openai.com/v1'],
    ['https://chat.openai.com/', 'https://api.openai.com/v1'],
    ['https://claude.ai', 'https://api.anthropic.com/v1'],
    ['https://grok.com', 'https://api.x.ai/v1'],
  ];
  for (const [url, suggest] of cases) {
    const w = m.urlWarnings(url, 'base_url');
    assert.equal(w.length, 1, url);
    assert.equal(w[0].code, 'not_api_site');
    assert.equal(w[0].params.suggest, suggest, url);
  }
  const cop = m.urlWarnings('https://copilot.microsoft.com', 'base_url');
  assert.equal(cop[0].code, 'not_api_site');
  assert.equal(cop[0].params.suggest, null, 'Copilot has no OpenAI-compatible API to suggest');
});

test('a known API host without its API path', () => {
  const cases = [
    ['https://api.openai.com', 'https://api.openai.com/v1'],
    ['https://generativelanguage.googleapis.com', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    ['https://generativelanguage.googleapis.com/v1beta', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    ['https://openrouter.ai/v1', 'https://openrouter.ai/api/v1'],
    ['https://api.atlascloud.ai', 'https://api.atlascloud.ai/v1'],
    ['http://localhost:11434', 'http://localhost:11434/v1'],
    ['http://192.168.1.5:1234', 'http://192.168.1.5:1234/v1'],
  ];
  for (const [url, suggest] of cases) {
    const w = m.urlWarnings(url, 'base_url');
    assert.deepEqual(codes(w), ['missing_api_path'], url);
    assert.equal(w[0].params.suggest, suggest, url);
  }
});

test('a pasted endpoint path (…/chat/completions) suggests the base', () => {
  const w = m.urlWarnings('https://api.openai.com/v1/chat/completions', 'base_url');
  assert.deepEqual(codes(w), ['endpoint_suffix']);
  assert.equal(w[0].params.suggest, 'https://api.openai.com/v1');
});

test('Azure: the old deployments shape gets the v1 shape suggested; the v1 shape is fine', () => {
  const w = m.urlWarnings('https://contoso.openai.azure.com/openai/deployments/gpt5', 'base_url');
  assert.deepEqual(codes(w), ['azure_shape']);
  assert.equal(w[0].params.suggest, 'https://contoso.openai.azure.com/openai/v1');
  assert.deepEqual(m.urlWarnings('https://contoso.openai.azure.com/openai/v1', 'base_url'), []);
  assert.deepEqual(m.urlWarnings('https://contoso-img.services.ai.azure.com/openai/v1', 'image_base_url'), []);
});

test('good URLs get no advice', () => {
  for (const url of ['https://contoso.services.ai.azure.com/models', 'https://api.openai.com/v1', 'https://generativelanguage.googleapis.com/v1beta/openai',
    'https://openrouter.ai/api/v1', 'https://api.atlascloud.ai/v1', 'https://onehop.ai/v1', 'http://localhost:11434/v1', 'https://llm.example.org/v1', '']) {
    assert.deepEqual(m.urlWarnings(url, 'base_url'), [], url);
  }
});

/* ================================================================== settings advice */

const OPENAI_LIST = { models: kinds(['gpt-4o', 'gpt-5.1', 'gpt-image-1', 'dall-e-3', 'whisper-1', 'text-embedding-3-small']) };

test('a good setup gets no warnings', () => {
  const s = { base_url: 'https://api.openai.com/v1', model: 'gpt-5.1', image_provider: 'openai', image_base_url: 'https://api.openai.com/v1', image_model: 'gpt-image-1' };
  assert.deepEqual(m.settingsWarnings(s, { chat: OPENAI_LIST }), []);
  // Azure with deployment names that the model list does not contain
  const az = { base_url: 'https://c.openai.azure.com/openai/v1', model: 'prod-gpt5', image_provider: 'openai', image_base_url: 'https://c-img.services.ai.azure.com/openai/v1', image_model: 'gpt-image-1' };
  assert.deepEqual(m.settingsWarnings(az, { chat: { models: kinds(['gpt-5.1', 'gpt-image-1']) }, image: { models: kinds(['gpt-image-1']) } }), []);
  // a proxy with a namespaced model
  assert.deepEqual(m.settingsWarnings({ base_url: 'https://onehop.ai/v1', model: 'openai/gpt-5.6-sol' }, { chat: { models: kinds(['openai/gpt-5.6-sol']) } }), []);
  // not checked at all (no listing) is not a warning either
  assert.deepEqual(m.settingsWarnings({ base_url: 'https://llm.example.org/v1', model: 'gpt-4-0613' }), []);
});

test('Gemini lists "models/…" and Ollama lists ":latest"; the short names are the same model', () => {
  const gem = { models: kinds(['models/gemini-2.5-flash', 'models/imagen-4.0-generate-001']) };
  const s = { base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', image_provider: 'openai', image_base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', image_model: 'imagen-4.0-generate-001' };
  assert.deepEqual(m.settingsWarnings(s, { chat: gem }), []);
  const oll = { models: kinds(['llama3.1:latest', 'qwen2.5:3b']) };
  assert.deepEqual(m.settingsWarnings({ base_url: 'http://ollama.lan:11434/v1', model: 'llama3.1' }, { chat: oll }), []);
  // a vendor prefix is NOT dropped: an OpenRouter-style proxy needs it
  const w = m.settingsWarnings({ base_url: 'https://openrouter.ai/api/v1', model: 'gpt-5.1' }, { chat: { models: kinds(['openai/gpt-5.1']) } });
  assert.deepEqual(codes(w), ['model_not_listed']);
  assert.equal(w[0].params.suggest, 'openai/gpt-5.1');
});

test('text model that is an image / speech / embedding model', () => {
  for (const model of ['gpt-image-1', 'whisper-1', 'text-embedding-3-small']) {
    const w = m.settingsWarnings({ base_url: 'https://api.openai.com/v1', model }, { chat: OPENAI_LIST });
    assert.deepEqual(codes(w), ['text_model_wrong_kind'], model);
    assert.equal(w[0].params.suggest, 'gpt-5.1');
  }
});

test('image model that is a chat model (medgemma on a private server)', () => {
  const s = { base_url: 'https://llm.example.org/v1', model: 'llama3.1:8b', image_provider: 'openai', image_base_url: 'https://llm.example.org/v1', image_model: 'medgemma-4b' };
  const w = m.settingsWarnings(s, { chat: { models: kinds(['llama3.1:8b', 'medgemma-4b']) } });
  assert.deepEqual(codes(w), ['image_model_wrong_kind']);
  assert.equal(w[0].params.kind, 'chat');
});

test('image provider set, no image model: suggest one, or say none is offered', () => {
  const base = { base_url: 'https://api.openai.com/v1', model: 'gpt-5.1', image_provider: 'openai', image_base_url: 'https://api.openai.com/v1', image_model: '' };
  const w = m.settingsWarnings(base, { chat: OPENAI_LIST });
  assert.deepEqual(codes(w), ['image_model_empty']);
  assert.equal(w[0].params.suggest, 'gpt-image-1');
  const none = m.settingsWarnings({ ...base, base_url: 'https://llm.example.org/v1', image_base_url: 'https://llm.example.org/v1', model: 'llama3.1:8b' },
    { chat: { models: kinds(['llama3.1:8b']) } });
  assert.deepEqual(codes(none), ['image_model_none_listed']);
});

test('image provider set without an image endpoint', () => {
  const w = m.settingsWarnings({ base_url: 'https://api.openai.com/v1', model: 'gpt-5.1', image_provider: 'comfyui', image_base_url: '', image_model: '' }, { chat: OPENAI_LIST });
  assert.deepEqual(codes(w), ['image_endpoint_missing']);
});

test('a model the endpoint does not list (a typo, or wrong case) says what is close', () => {
  const w = m.settingsWarnings({ base_url: 'https://api.openai.com/v1', model: 'GPT-5.1' }, { chat: OPENAI_LIST });
  assert.deepEqual(codes(w), ['model_not_listed']);
  assert.equal(w[0].params.suggest, 'gpt-5.1');
  const w2 = m.settingsWarnings({ base_url: 'https://api.openai.com/v1', model: 'gpt-5.11' }, { chat: OPENAI_LIST });
  assert.equal(w2[0].params.suggest, 'gpt-5.1');
  const w3 = m.settingsWarnings({ base_url: 'https://api.openai.com/v1', model: 'totally-else' }, { chat: OPENAI_LIST });
  assert.deepEqual(codes(w3), ['model_not_listed']);
  assert.equal(w3[0].params.suggest, null);
});

test('empty text model with a list suggests one', () => {
  const w = m.settingsWarnings({ base_url: 'https://api.openai.com/v1', model: '' }, { chat: OPENAI_LIST });
  assert.deepEqual(codes(w), ['model_empty']);
  assert.equal(w[0].params.suggest, 'gpt-5.1');
});

test('a listing that failed is reported once, with its error', () => {
  const w = m.settingsWarnings({ base_url: 'https://api.openai.com/v1', model: 'gpt-5.1' }, { chat: { error: 'Could not list models: the endpoint answered 401' } });
  assert.deepEqual(codes(w), ['models_unlisted']);
});

test('URL advice is included for both endpoints', () => {
  const w = m.settingsWarnings({ base_url: 'https://gemini.google.com', model: 'gemini-2.5-flash', image_provider: 'openai', image_base_url: 'https://api.openai.com', image_model: 'gpt-image-1' });
  assert.deepEqual(codes(w), ['not_api_site', 'missing_api_path']);
  assert.deepEqual(w.map((x) => x.field), ['base_url', 'image_base_url']);
});

test('sameOrigin: scheme, host and port; an opaque "null" origin matches nothing', () => {
  const { sameOrigin } = require('../lib/ai-upstream');
  assert.equal(sameOrigin('https://api.openai.com/v1', 'https://api.openai.com/v2'), true);
  assert.equal(sameOrigin('https://API.openai.com:443/v1', 'https://api.openai.com/v1'), true);
  assert.equal(sameOrigin('http://api.openai.com/v1', 'https://api.openai.com/v1'), false);
  assert.equal(sameOrigin('https://a.example:8443/v1', 'https://a.example/v1'), false);
  for (const u of ['data:text/plain,x', 'file:///etc/passwd', 'blob:null/abc', 'about:blank', 'javascript:alert(1)']) {
    assert.equal(sameOrigin(u, u), false, u);
  }
  assert.equal(sameOrigin('not a url', 'not a url'), false);
});

test('saved URLs with credentials in them are flagged', () => {
  assert.equal(m.hasUserinfo('https://user:pw@api.example.com/v1'), true);
  assert.equal(m.hasUserinfo('https://api.example.com/v1'), false);
  assert.equal(m.hasUserinfo('not a url'), false);
});

/* ================================================================== discovery (stub fetch) */

function fakeFetch(routes) {
  const calls = [];
  const fx = async (url, opts) => {
    calls.push({ url, opts });
    const r = routes(url);
    if (r instanceof Error) throw r;
    const [status, body] = r;
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { ok: status >= 200 && status < 300, status, text: async () => text, json: async () => JSON.parse(text) };
  };
  return { fx, calls };
}

test('discoverModels: OpenAI shape, each model classified, metadata used', async () => {
  const { fx, calls } = fakeFetch(() => [200, { data: [{ id: 'gpt-5.1' }, { id: 'gpt-image-1' }, { id: 'whisper-1' },
    { id: 'mystery', architecture: { output_modalities: ['image'] } }, { id: 'gpt-5.1' }, { nope: 1 }] }]);
  const r = await m.discoverModels({ baseUrl: 'https://api.example.com/v1/', apiKey: FAKE_SK, fx });
  assert.equal(calls[0].url, 'https://api.example.com/v1/models');
  assert.equal(calls[0].opts.headers.Authorization, `Bearer ${FAKE_SK}`);
  assert.equal(r.dialect, 'openai');
  assert.deepEqual(r.models, [
    { id: 'gpt-5.1', kind: 'chat' }, { id: 'gpt-image-1', kind: 'image' }, { id: 'whisper-1', kind: 'speech' }, { id: 'mystery', kind: 'image' },
  ]);
});

test('discoverModels: Ollama /api/tags fallback at the server root', async () => {
  const { fx, calls } = fakeFetch((url) => (url.endsWith('/v1/models') ? [404, 'not found'] : [200, { models: [{ name: 'llama3.2:3b' }, { name: 'nomic-embed-text' }] }]));
  const r = await m.discoverModels({ baseUrl: 'http://ollama.lan:11434/v1', fx });
  assert.equal(calls[1].url, 'http://ollama.lan:11434/api/tags');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer none');
  assert.deepEqual(r.models, [{ id: 'llama3.2:3b', kind: 'chat' }, { id: 'nomic-embed-text', kind: 'embedding' }]);
});

test('discoverModels: an error that echoes the key never carries it', async () => {
  const KEY = FAKE_LIVE;
  const { fx } = fakeFetch(() => [401, { error: { message: `Incorrect API key provided: ${KEY}. Bearer ${KEY}` } }]);
  await assert.rejects(m.discoverModels({ baseUrl: 'https://api.example.com/v1', apiKey: KEY, fx }), (e) => {
    assert.match(e.message, /Could not list models: the endpoint answered 401/);
    assert.ok(!e.message.includes(KEY), 'the key is scrubbed');
    assert.ok(!e.message.includes('0123456789abcdef'), 'no fragment of it either');
    return true;
  });
});

test('a URL with a huge run of slashes is handled in linear time (CodeQL js/polynomial-redos)', async () => {
  const slashes = '/'.repeat(100000);
  const { fx, calls } = fakeFetch(() => [200, { data: [{ id: 'gpt-5.1' }] }]);
  let t0 = Date.now();
  await m.discoverModels({ baseUrl: `https://api.example.com${slashes}x`, fx });
  await m.discoverModels({ baseUrl: `https://api.example.com/v1${slashes}`, fx });
  assert.ok(Date.now() - t0 < 1000, `discoverModels took ${Date.now() - t0} ms`);
  assert.equal(calls[1].url, 'https://api.example.com/v1/models', 'trailing slashes are trimmed');
  t0 = Date.now();
  m.urlWarnings(`https://api.openai.com/v1${slashes}x`, 'base_url');
  m.urlWarnings(`https://api.openai.com${slashes}`, 'base_url');
  assert.ok(Date.now() - t0 < 1000, `urlWarnings took ${Date.now() - t0} ms`);
});

test('discoverModels: ids are capped in length and count', async () => {
  const data = Array.from({ length: 400 }, (_, i) => ({ id: `m${i}-${'x'.repeat(300)}` }));
  const { fx } = fakeFetch(() => [200, { data }]);
  const r = await m.discoverModels({ baseUrl: 'https://api.example.com/v1', fx });
  assert.equal(r.models.length, 300);
  assert.ok(r.models.every((x) => x.id.length <= 200));
});
