'use strict';

/*
 * What an AI endpoint offers, and whether a workspace's AI settings make sense.
 *
 *   classifyModel(id, meta)   one model -> chat | image | speech | embedding | moderation | other
 *   discoverModels(...)       GET {base}/models (Ollama /api/tags fallback), every model classified
 *   suggestChatModel / suggestImageModel   a sensible pick from a classified list
 *   urlWarnings / settingsWarnings         non-blocking advice shown after Save
 *
 * ⚠️ CLASSIFICATION IS ADVICE, NEVER A GATE. Names are guesses and providers invent new ones every
 * month. Nothing here refuses a model; it only decides what a picker lists first and what a warning
 * says. A model it cannot place is `other`, and `other` never produces a "wrong kind" warning.
 *
 * ⚠️ ONE OUTBOUND PATH. discoverModels goes through lib/ai-fetch (address vetting, pinned socket,
 * no redirects) exactly as every other AI request does; the CALLER still runs endpointAllowed and
 * the private-AI policy first. Model ids from the endpoint are untrusted text: they are cut to 200
 * characters here and only ever reach the page through esc()/textContent.
 */

const { aiFetch, isTimeoutError } = require('./ai-fetch');
const { scrubSecrets } = require('./ai-upstream');
// Linear, unlike /\/+$/ on a long run of slashes (lib/trim-trailing.js).
const { trimTrailing } = require('./trim-trailing');

const KINDS = Object.freeze(['chat', 'image', 'speech', 'embedding', 'moderation', 'other']);
const MAX_MODELS = 300;
const MAX_ID = 200;

/** The part of an id that names the model: no "models/" or "vendor/" prefix, lower case. */
function baseName(id) {
  const s = String(id == null ? '' : id).trim().toLowerCase();
  const slash = s.lastIndexOf('/');
  return slash >= 0 ? s.slice(slash + 1) : s;
}

/*
 * Name rules, checked IN ORDER: the specialised families first, because they share prefixes with
 * chat models (gpt-image-1, gpt-4o-transcribe, gpt-4o-mini-tts and gpt-realtime all start "gpt-").
 */
const NAME_RULES = [
  ['moderation', /-moderation|^moderation|llama-?guard|shieldgemma/],
  ['other', /rerank|realtime|^sora|^veo-?\d|^davinci|^babbage|^computer-use|^codex-mini/],
  ['embedding', /embed|^text-search|^text-similarity|^bge-|^e5-|^gte-|^jina-|mxbai/],
  // Not `-audio-`: gpt-4o-audio-preview and gpt-audio are chat models that also speak.
  ['speech', /^whisper|distil-whisper|^tts|-tts\b|-tts-|transcribe|^kokoro|^piper|^xtts|^parler/],
  ['image', /^(gpt-image|chatgpt-image|dall-?e|imagen|flux|stable-?diffusion|sdxl|sd3|sd[-_]?(xl|turbo|\d)|kandinsky|playground-v|pixart|recraft|ideogram|seedream|hidream|qwen-image|grok-2-image|grok-imagine)|-image(-|$)|image-gen|txt2img/],
  ['chat', /^(gpt-|chatgpt|o\d(-|$)|claude|gemini|gemma|medgemma|llama|llava|qwen|qwq|mistral|mixtral|ministral|magistral|codestral|pixtral|devstral|deepseek|phi|grok|command|granite|nemotron|olmo|smollm|yi-|glm|kimi|hermes|solar|falcon|vicuna|starcoder|sonar|jamba|internlm|openchat|zephyr|dolphin|aya|ernie|minimax|baichuan|tinyllama|orca|wizardlm|neural-chat|lfm|exaone)/],
];

function kindFromName(id) {
  const n = baseName(id);
  if (!n) return null;
  for (const [kind, re] of NAME_RULES) if (re.test(n)) return kind;
  return null;
}

// A null-prototype map: provider metadata is untrusted, and {type: "constructor"} must not find Object's.
const TYPE_WORDS = Object.assign(Object.create(null), {
  llm: 'chat', vlm: 'chat', chat: 'chat', language: 'chat', code: 'chat', text: 'chat', completion: 'chat',
  embedding: 'embedding', embeddings: 'embedding',
  image: 'image', images: 'image', 'image-generation': 'image', image_generation: 'image', 'text-to-image': 'image',
  audio: 'speech', speech: 'speech', tts: 'speech', stt: 'speech', transcription: 'speech', transcribe: 'speech', 'text-to-speech': 'speech',
  moderation: 'moderation', rerank: 'other', video: 'other',
});

/*
 * What the provider says about a model, when it says anything:
 *   OpenRouter and friends   architecture.output_modalities: ["text"] / ["image", "text"]
 *   Azure OpenAI             capabilities: { chat_completion, completion, embeddings, ... }
 *   Ollama (newer)           capabilities: ["completion", "vision", "embedding"]
 *   LM Studio /api/v0, Together   type: "llm" | "vlm" | "embeddings" | "image" | "audio" | "moderation"
 */
function kindFromMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const arch = meta.architecture && typeof meta.architecture === 'object' ? meta.architecture : null;
  const outs = arch && Array.isArray(arch.output_modalities) ? arch.output_modalities.map((x) => String(x).toLowerCase()) : null;
  if (outs && outs.length) {
    if (outs.includes('image')) return 'image';
    if (outs.includes('embeddings') || outs.includes('embedding')) return 'embedding';
    if (outs.includes('text')) return 'chat';
    if (outs.includes('audio')) return 'speech';
  }
  const caps = meta.capabilities;
  if (Array.isArray(caps) && caps.length) {
    const c = caps.map((x) => String(x).toLowerCase());
    if (c.includes('embedding') || c.includes('embeddings')) return 'embedding';
    if (c.some((x) => x === 'image' || x === 'image_generation' || x === 'image-generation')) return 'image';
    if (c.includes('completion') || c.includes('chat') || c.includes('tools')) return 'chat';
  } else if (caps && typeof caps === 'object') {
    if (caps.image_generation === true || caps.image === true) return 'image';
    if (caps.embeddings === true) return 'embedding';
    if (caps.chat_completion === true || caps.completion_chat === true) return 'chat';   // Azure, Mistral
  }
  if (typeof meta.type === 'string') {
    const k = TYPE_WORDS[meta.type.toLowerCase()];
    if (typeof k === 'string') return k;
  }
  return null;
}

/** chat | image | speech | embedding | moderation | other. Provider metadata wins over the name. */
function classifyModel(id, meta) {
  return kindFromMeta(meta) || kindFromName(id) || 'other';
}

/* ============================================================ suggestions */

const DATED = /-(\d{4}-\d{2}-\d{2}|\d{4})$|-\d{8}$/;

/* The family version: the first 1-2 digit number, so a date-like "exp-1206" is not version 1206. */
function versionOf(name, prefix) {
  const m = name.slice(prefix.length).match(/(?:^|[^\d.])(\d{1,2}(?:\.\d+)?)(?![\d])/);
  return m ? Number(m[1]) : 0;
}

/**
 * The image model to offer when none is chosen: the newest gpt-image-* (full before mini, aliases
 * before dated snapshots), then chatgpt-image*, then dall-e-3, then the first other image model.
 */
function suggestImageModel(models) {
  const imgs = (models || []).filter((m) => m && m.kind === 'image');
  if (!imgs.length) return null;
  let best = null;
  imgs.forEach((m, i) => {
    const n = baseName(m.id);
    let score;
    if (n.startsWith('gpt-image')) score = 5e6 + versionOf(n, 'gpt-image') * 1e3;
    else if (n.startsWith('chatgpt-image')) score = 4e6;
    else if (/^dall-?e-?3/.test(n)) score = 3e6;
    else if (/^dall-?e/.test(n)) score = 1e6;
    else score = 2e6;
    if (/mini/.test(n)) score -= 500;
    if (DATED.test(n)) score -= 100;
    if (/preview/.test(n)) score -= 50;
    score -= i / 1e3;   // ties keep the endpoint's own order
    if (!best || score > best.score) best = { id: m.id, score };
  });
  return best.id;
}

const CHAT_TIERS = [[/^gpt-(?!oss)/, 'gpt-', 5], [/^claude/, 'claude', 4], [/^gemini/, 'gemini', 4], [/^grok/, 'grok', 3], [/^o\d/, 'o', 2]];
/*
 * Not offered as THE text model: specialised variants, and the -pro models (gpt-5-pro, o1-pro, o3-pro)
 * that only answer on the Responses API and so fail on /chat/completions.
 */
const CHAT_SPECIAL = /search|audio|realtime|codex|instruct|transcribe|tts|deep-research|guard|-image|embed|vision|oss|nano|^(gpt-[\d.]+|o\d+)-pro\b/;

/**
 * A current general chat model, when none is chosen: the newest of the well-known cloud families
 * (gpt, then claude/gemini, then grok, then the o-series), skipping specialised variants (search,
 * audio, codex, ...) and preferring an alias over a dated snapshot. On a server with none of
 * those (Ollama, LM Studio) the first chat model in the endpoint's own order.
 */
function suggestChatModel(models) {
  const chats = (models || []).filter((m) => m && m.kind === 'chat');
  if (!chats.length) return null;
  const plain = chats.filter((m) => !CHAT_SPECIAL.test(baseName(m.id)));
  const pool = plain.length ? plain : chats;
  let best = null;
  pool.forEach((m, i) => {
    const n = baseName(m.id);
    let score = 0;
    for (const [re, prefix, tier] of CHAT_TIERS) {
      if (re.test(n)) { score = tier * 1e6 + versionOf(n, prefix) * 1e3; break; }
    }
    if (/mini/.test(n)) score -= 200;
    if (DATED.test(n)) score -= 100;
    if (/preview|exp/.test(n)) score -= 50;
    if (/-latest$/.test(n)) score -= 20;   // the plain alias over a rolling "chat-latest" one
    score -= i / 1e3;
    if (!best || score > best.score) best = { id: m.id, score };
  });
  return best.id;
}

/** A speech-to-text model for captions: whisper-1 when offered, else the first transcription model. */
function suggestSpeechModel(models) {
  const stt = (models || []).filter((m) => m && m.kind === 'speech' && /whisper|transcribe/.test(baseName(m.id)));
  if (!stt.length) return null;
  const w1 = stt.find((m) => baseName(m.id) === 'whisper-1');
  return (w1 || stt[0]).id;
}

/* ============================================================ discovery */

function namesFromOpenAi(j) {
  return j.data.filter((m) => m && typeof m.id === 'string' && m.id).map((m) => ({ id: m.id, meta: m }));
}
function namesFromOllama(j) {
  return j.models.map((m) => {
    const id = m && (m.name || m.model || m.id);
    return typeof id === 'string' && id ? { id, meta: m } : null;
  }).filter(Boolean);
}

/**
 * List and classify an endpoint's models. GET {base}/models (OpenAI shape {data:[...]}, or a
 * {models:[...]} body); if that is not a list, Ollama's own /api/tags at the server root.
 *
 * Returns { models: [{id, kind}], dialect }. Throws an Error whose message is safe to show:
 * the upstream text is scrubbed of the key and anything key-shaped, and cut short.
 */
async function discoverModels({ baseUrl, apiKey, privateHosts, workspaceId = null, timeoutMs = 15000, fx = aiFetch }) {
  const base = trimTrailing(String(baseUrl || '').trim(), '/');
  const key = apiKey || 'none';
  const get = async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try { return await fx(url, { headers: { Authorization: `Bearer ${key}` }, signal: controller.signal, privateHosts, workspaceId }); }
    finally { clearTimeout(timer); }
  };
  let raw = null;
  let dialect = null;
  let firstErr = null;
  try {
    const r = await get(base + '/models');
    if (r.ok) {
      const j = await r.json().catch(() => null);
      if (j && Array.isArray(j.data)) { raw = namesFromOpenAi(j); dialect = 'openai'; }
      else if (j && Array.isArray(j.models)) { raw = namesFromOllama(j); dialect = 'ollama'; }
      else firstErr = 'the endpoint did not answer with a model list';
    } else {
      const t = await r.text().catch(() => '');
      firstErr = `the endpoint answered ${r.status}${t ? ': ' + t.replace(/\s+/g, ' ').slice(0, 300) : ''}`;
    }
  } catch (e) {
    firstErr = isTimeoutError(e) ? 'timed out' : String((e && e.message) || e);
  }
  if (!raw) {
    let root = null;
    try { const u = new URL(base); root = `${u.protocol}//${u.host}`; } catch { /* reported below */ }
    if (root && root !== base) {
      try {
        const r = await get(root + '/api/tags');
        if (r.ok) {
          const j = await r.json().catch(() => null);
          if (j && Array.isArray(j.models)) { raw = namesFromOllama(j); dialect = 'ollama'; }
        }
      } catch { /* the first failure is the informative one */ }
    }
  }
  if (!raw) {
    const e = new Error('Could not list models: ' + scrubSecrets(firstErr || 'no answer', apiKey).slice(0, 200));
    e.status = 400;
    throw e;
  }
  const seen = new Set();
  const models = [];
  for (const { id, meta } of raw) {
    const clean = id.slice(0, MAX_ID);
    if (seen.has(clean)) continue;
    seen.add(clean);
    models.push({ id: clean, kind: classifyModel(clean, meta) });
    if (models.length >= MAX_MODELS) break;
  }
  return { models, dialect };
}

/* ============================================================ warnings */

/*
 * Websites people paste instead of the API. Each one maps to the API base that works here.
 * `suggest: null` means there is no OpenAI-compatible API behind that product.
 */
const NOT_API_SITES = [
  [/^(gemini\.google\.com|aistudio\.google\.com|bard\.google\.com|ai\.google\.dev)$/, 'https://generativelanguage.googleapis.com/v1beta/openai'],
  [/^(chat\.openai\.com|chatgpt\.com|www\.chatgpt\.com|platform\.openai\.com|openai\.com|www\.openai\.com)$/, 'https://api.openai.com/v1'],
  [/^(claude\.ai|www\.claude\.ai|console\.anthropic\.com|anthropic\.com|www\.anthropic\.com)$/, 'https://api.anthropic.com/v1'],
  [/^(copilot\.microsoft\.com|copilot\.cloud\.microsoft|m365\.cloud\.microsoft|bing\.com|www\.bing\.com)$/, null],
  [/^(grok\.com|x\.ai|www\.x\.ai|console\.x\.ai)$/, 'https://api.x.ai/v1'],
  [/^(chat\.mistral\.ai|console\.mistral\.ai|mistral\.ai)$/, 'https://api.mistral.ai/v1'],
  [/^(chat\.deepseek\.com|deepseek\.com|platform\.deepseek\.com)$/, 'https://api.deepseek.com/v1'],
  [/^(perplexity\.ai|www\.perplexity\.ai)$/, 'https://api.perplexity.ai'],
  [/^(huggingface\.co)$/, 'https://router.huggingface.co/v1'],
];

/* Known API hosts and the path their OpenAI-compatible API lives under. */
const API_PATHS = [
  [/^api\.openai\.com$/, '/v1'],
  [/^generativelanguage\.googleapis\.com$/, '/v1beta/openai'],
  [/^openrouter\.ai$/, '/api/v1'],
  [/^api\.x\.ai$/, '/v1'],
  [/^api\.mistral\.ai$/, '/v1'],
  [/^api\.atlascloud\.ai$/, '/v1'],
  [/^api\.anthropic\.com$/, '/v1'],
  [/^api\.groq\.com$/, '/openai/v1'],
  [/^api\.together\.(xyz|ai)$/, '/v1'],
  [/^api\.fireworks\.ai$/, '/inference/v1'],
];

const AZURE_HOST = /\.(openai\.azure\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)$/;
const ENDPOINT_SUFFIX = /\/(chat\/completions|completions|models|images\/generations|embeddings|responses)$/;

function isAzureUrl(rawUrl) {
  try { return AZURE_HOST.test(new URL(rawUrl).hostname.toLowerCase()); } catch { return false; }
}

/** Advice about one base URL. `field` is 'base_url' or 'image_base_url'. */
function urlWarnings(rawUrl, field) {
  const out = [];
  if (!rawUrl) return out;
  let u;
  try { u = new URL(rawUrl); } catch { return out; }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const path = trimTrailing(u.pathname, '/');

  for (const [re, suggest] of NOT_API_SITES) {
    if (re.test(host)) {
      out.push({ code: 'not_api_site', field, params: { host, suggest } });
      return out;
    }
  }
  // Azure AI Foundry's model-inference base really is ".../models"; leave Azure shapes to the check below.
  if (ENDPOINT_SUFFIX.test(path) && !AZURE_HOST.test(host)) {
    const trimmed = `${u.protocol}//${u.host}${path.replace(ENDPOINT_SUFFIX, '')}`;
    out.push({ code: 'endpoint_suffix', field, params: { suggest: trimmed } });
    return out;
  }
  for (const [re, want] of API_PATHS) {
    if (re.test(host) && path !== want) {
      out.push({ code: 'missing_api_path', field, params: { suggest: `${u.protocol}//${u.host}${want}` } });
      return out;
    }
  }
  if (AZURE_HOST.test(host) && path !== '/openai/v1' && path !== '/models') {
    out.push({ code: 'azure_shape', field, params: { suggest: `https://${u.host}/openai/v1` } });
    return out;
  }
  // Ollama (11434) and LM Studio (1234) serve the OpenAI-compatible API under /v1.
  if ((u.port === '11434' || u.port === '1234') && path === '') {
    out.push({ code: 'missing_api_path', field, params: { suggest: `${u.protocol}//${u.host}/v1` } });
  }
  return out;
}

/*
 * The same model, as an endpoint lists it and as a request may name it: Gemini lists
 * "models/gemini-2.5-flash" and accepts "gemini-2.5-flash"; Ollama lists "llama3.1:latest" and
 * accepts "llama3.1". A vendor prefix ("openai/gpt-5") is NOT dropped: OpenRouter-style proxies need it.
 */
function modelKey(id) {
  return String(id == null ? '' : id).trim().replace(/^models\//, '').replace(/:latest$/, '');
}
function isListed(id, list) {
  const k = modelKey(id);
  return list.some((m) => modelKey(m.id) === k);
}

/** The closest listed id to a chosen one, for a "did you mean" (case, or one typo apart). */
function closestId(chosen, ids) {
  const c = modelKey(chosen).toLowerCase();
  const same = ids.find((id) => modelKey(id).toLowerCase() === c);
  if (same) return same;
  const cb = baseName(c);
  const sameBase = ids.find((id) => baseName(id) === cb);
  if (sameBase) return sameBase;
  let best = null;
  for (const id of ids) {
    const d = editDistance(c, id.toLowerCase(), 3);
    if (d <= 2 && (!best || d < best.d)) best = { id, d };
  }
  return best ? best.id : null;
}

function editDistance(a, b, cap) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length];
}

function kindOf(id, listed) {
  const hit = listed && listed.find((m) => modelKey(m.id) === modelKey(id));
  return hit ? hit.kind : classifyModel(id);
}

/**
 * Every warning for a set of saved settings. Pure: the caller does the discovery and passes
 *   chat:  { models: [{id, kind}] } or { error } or null (not checked)
 *   image: the same, for the image endpoint (null when it is the chat endpoint or not openai)
 * Returns [{ code, field, params }]. The page turns codes into words (i18n `ai_settings.warn.*`).
 */
function settingsWarnings(s, { chat = null, image = null } = {}) {
  const out = [];
  const base = s.base_url || '';
  const imageBase = s.image_base_url || '';
  out.push(...urlWarnings(base, 'base_url'));
  if (imageBase && imageBase !== base) out.push(...urlWarnings(imageBase, 'image_base_url'));

  const chatList = chat && Array.isArray(chat.models) ? chat.models : null;
  const imgList = image && Array.isArray(image.models) ? image.models : (imageBase && imageBase === base ? chatList : null);

  if (base && chat && chat.error) out.push({ code: 'models_unlisted', field: 'base_url', params: { error: chat.error } });

  if (s.model) {
    const kind = kindOf(s.model, chatList);
    if (['image', 'speech', 'embedding', 'moderation'].includes(kind)) {
      out.push({ code: 'text_model_wrong_kind', field: 'model', params: { model: s.model, kind, suggest: chatList ? suggestChatModel(chatList) : null } });
    }
    // Azure lists base models, but requests name a DEPLOYMENT, which may be called anything.
    if (chatList && chatList.length && !isAzureUrl(base) && !isListed(s.model, chatList)) {
      out.push({ code: 'model_not_listed', field: 'model', params: { model: s.model, suggest: closestId(s.model, chatList.map((m) => m.id)) } });
    }
  } else if (base && chatList) {
    const sug = suggestChatModel(chatList);
    if (sug) out.push({ code: 'model_empty', field: 'model', params: { suggest: sug } });
  }

  if (s.image_provider) {
    if (!imageBase) out.push({ code: 'image_endpoint_missing', field: 'image_base_url', params: {} });
    if (s.image_model) {
      const kind = kindOf(s.image_model, imgList);
      if (['chat', 'speech', 'embedding', 'moderation'].includes(kind)) {
        out.push({ code: 'image_model_wrong_kind', field: 'image_model', params: { model: s.image_model, kind, suggest: imgList ? suggestImageModel(imgList) : null } });
      }
      if (s.image_provider === 'openai' && imgList && imgList.length && !isAzureUrl(imageBase)
          && imgList.some((m) => m.kind === 'image') && !isListed(s.image_model, imgList)) {
        out.push({ code: 'model_not_listed', field: 'image_model', params: { model: s.image_model, suggest: closestId(s.image_model, imgList.map((m) => m.id)) } });
      }
    } else if (s.image_provider === 'openai' && imgList) {
      const sug = suggestImageModel(imgList);
      out.push(sug
        ? { code: 'image_model_empty', field: 'image_model', params: { suggest: sug } }
        : { code: 'image_model_none_listed', field: 'image_model', params: {} });
    }
  }
  return out;
}

/** Userinfo (user:pass@) in a saved URL: refused on new saves, but older rows may still hold it. */
function hasUserinfo(rawUrl) {
  try { const u = new URL(rawUrl); return !!(u.username || u.password); } catch { return false; }
}

module.exports = {
  KINDS, classifyModel, kindFromName, kindFromMeta, baseName,
  discoverModels, suggestChatModel, suggestImageModel, suggestSpeechModel,
  urlWarnings, settingsWarnings, closestId, modelKey, isAzureUrl, hasUserinfo,
};
