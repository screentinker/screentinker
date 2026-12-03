'use strict';

// Every request here goes to an admin-configured endpoint, or to a URL one returned: lib/ai-fetch.
const { aiFetch, isTimeoutError } = require('./ai-fetch');
const { warnUpstreamFailure, scrubSecrets, errorParam } = require('./ai-upstream');

// #41 Phase 2: text-to-image for AI signage. Two backends, both BYO/self-hostable:
//  - 'comfyui'  -> local ComfyUI (SDXL) via its prompt/history/view API
//  - 'openai'   -> any OpenAI-compatible /images/generations endpoint
// Returns a data: URL (base64 PNG) the Designer can drop straight onto a layer.
// The caller is responsible for the SSRF check on the base URL.

const NEGATIVE = 'text, words, letters, watermark, signature, logo, blurry, low quality, deformed';

function buildComfyWorkflow(prompt, ckpt, width, height, seed) {
  return {
    '3': { class_type: 'KSampler', inputs: { seed, steps: 25, cfg: 7, sampler_name: 'dpmpp_2m', scheduler: 'karras', denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['4', 1] } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: NEGATIVE, clip: ['4', 1] } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'signage', images: ['8', 0] } },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function comfyGenerate(baseUrl, prompt, model, width, height, signal, fx = aiFetch) {
  const ckpt = model || 'sd_xl_base_1.0.safetensors';
  const seed = Math.floor(Math.random() * 1e15);
  const wf = buildComfyWorkflow(prompt, ckpt, width, height, seed);
  const sub = await fx(baseUrl + '/prompt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: wf }), signal,
  });
  if (!sub.ok) throw new Error(`ComfyUI rejected the job (${sub.status}): ${(await sub.text().catch(() => '')).slice(0, 150)}`);
  const { prompt_id } = await sub.json();
  if (!prompt_id) throw new Error('ComfyUI did not return a prompt id');

  // poll history until this prompt produces an output
  for (let i = 0; i < 120; i++) {
    if (signal && signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    await sleep(1000);
    const h = await fx(`${baseUrl}/history/${prompt_id}`, { signal }).then((r) => r.json()).catch(() => null);
    const entry = h && h[prompt_id];
    if (!entry) continue;
    const outputs = entry.outputs || {};
    for (const nodeId of Object.keys(outputs)) {
      const imgs = outputs[nodeId].images;
      if (imgs && imgs.length) {
        const im = imgs[0];
        const q = new URLSearchParams({ filename: im.filename, subfolder: im.subfolder || '', type: im.type || 'output' });
        const buf = Buffer.from(await (await fx(`${baseUrl}/view?${q}`, { signal })).arrayBuffer());
        return 'data:image/png;base64,' + buf.toString('base64');
      }
    }
    if (entry.status && entry.status.status_str === 'error') throw new Error('ComfyUI reported a generation error');
  }
  throw new Error('ComfyUI image timed out');
}

// 'openai' (real cloud) only accepts a fixed set of sizes; 'sdcpp' (local) takes
// exact dimensions and is VRAM-bound, so we keep those small. Both speak the same
// /v1/images/generations API.
function sizeFor(provider, width, height) {
  if (provider === 'sdcpp') return `${width}x${height}`;
  return width > height ? '1792x1024' : (height > width ? '1024x1792' : '1024x1024');
}

/*
 * ⚠️ OPENAI'S OWN IMAGE MODELS DO NOT SHARE ONE VOCABULARY (developers.openai.com/api/reference/
 * resources/images, read 2026-12-02):
 *   - GPT image models (gpt-image-*) take 1024x1024, 1536x1024, 1024x1536 or auto, and REJECT
 *     `response_format`: they always answer with b64_json.
 *   - dall-e-3 takes 1792x1024 / 1024x1792 / 1024x1024 with response_format (the old behaviour).
 *   - dall-e-2 tops out at 1024x1024.
 * So the dialect follows the model name when it says which family it is. An unnamed or unknown
 * model gets the old request first, and one retry in the GPT image dialect if the 400 says so.
 */
function openaiDialectFor(provider, model) {
  if (provider !== 'openai') return 'default';
  const m = String(model || '').trim().toLowerCase();
  if (/^(chatgpt-|gpt-)image/.test(m)) return 'gptimage';
  if (/^dall-e-2/.test(m)) return 'dalle2';
  return 'default';
}

function gptImageSize(width, height) {
  return width > height ? '1536x1024' : (height > width ? '1024x1536' : '1024x1024');
}

/*
 * ⚠️ "OpenAI-COMPATIBLE" IS A SPECTRUM, AND `size` IS WHERE IT BREAKS FIRST.
 *
 * xAI answers `400 {"error":"Argument not supported: size"}` — it rejects the ARGUMENT, not the
 * value, because the model decides its own dimensions. Sending it is fatal, and the failure text is
 * clear enough to act on, so a single retry without the offending argument turns a hard failure
 * into a working request rather than making every operator discover this per provider.
 *
 * Bounded deliberately: ONE retry, only for a 400 that names the argument. A general
 * "retry without whatever it complained about" loop would paper over real prompt errors.
 */
/*
 * xAI's supported aspect ratios (docs.x.ai, /v1/images/generations). It has no `size` at all — it
 * takes `aspect_ratio` plus `resolution`, which is why simply dropping `size` produced a correct
 * image in the WRONG SHAPE: a 16:9 request came back 832x1248 portrait, and on a 16:9 slide that
 * crops to a middle band.
 */
const XAI_ASPECTS = [
  ['21:9', 21 / 9], ['2:1', 2], ['20:9', 20 / 9], ['19.5:9', 19.5 / 9], ['16:9', 16 / 9],
  ['5:2', 2.5], ['3:2', 1.5], ['4:3', 4 / 3], ['1:1', 1], ['3:4', 0.75], ['2:3', 2 / 3],
  ['9:16', 9 / 16], ['9:19.5', 9 / 19.5], ['9:20', 9 / 20], ['1:2', 0.5],
];

/** Nearest supported ratio to what the caller asked for, by log distance so 2:1 and 1:2 are equally far. */
function nearestAspect(width, height) {
  const want = (width || 1) / (height || 1);
  let best = '1:1';
  let bestErr = Infinity;
  for (const [name, value] of XAI_ASPECTS) {
    const err = Math.abs(Math.log(value) - Math.log(want));
    if (err < bestErr) { bestErr = err; best = name; }
  }
  return best;
}

async function openaiCompatGenerate(baseUrl, key, prompt, model, size, signal, dims, fx = aiFetch, opts = {}) {
  const width = dims && dims.width;
  const height = dims && dims.height;
  const attempt = async (mode) => {
    /*
     * ⚠️ THE RETRY IS NOT "SEND LESS", IT IS "SPEAK THE OTHER DIALECT". Dropping `size` alone got a
     * picture but surrendered all control of its shape, which for a slide background is most of
     * the point. xAI's equivalent is aspect_ratio + resolution, so the retry states the shape in
     * the vocabulary that endpoint actually has.
     *
     * resolution '2k' because this fills a screen — on a 1080p panel the 1k variant is visibly
     * soft, and the difference is about two cents an image.
     *
     * 'gptimage': OpenAI's GPT image models. Their own size set, and no response_format at all.
     */
    let body;
    if (mode === 'xai') {
      body = {
        prompt,
        n: 1,
        response_format: 'b64_json',
        aspect_ratio: nearestAspect(width, height),
        resolution: '2k',
      };
    } else if (mode === 'gptimage') {
      body = { prompt, n: 1, size: gptImageSize(width || 1024, height || 1024) };
    } else if (mode === 'dalle2') {
      body = { prompt, n: 1, size: '1024x1024', response_format: 'b64_json' };
    } else {
      body = { prompt, n: 1, size, response_format: 'b64_json' };
    }
    if (model) body.model = model;   // omit for sd.cpp (uses its loaded checkpoint)
    const res = await fx(baseUrl + '/images/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal,
    });
    const text = res.ok ? null : await res.text().catch(() => '');
    if (!res.ok) return { ok: false, status: res.status, text };
    return { ok: true, json: await res.json() };
  };

  const first = opts.dialect || 'default';
  let r = await attempt(first);
  /*
   * The one retry, only from the default dialect and only for a 400:
   *   - OpenAI only: the error is about response_format, or about size while listing the GPT image
   *     sizes -> GPT image dialect (a gpt-image-* model under a name we did not recognise, or none);
   *   - names size as not supported (xAI: `Argument not supported: size`; other shims word it
   *     differently, so the phrasing match is loose) -> xAI dialect, as before. Matched on the first
   *     200 characters as before, and never when a JSON error names a different param.
   * GPT image is checked first: OpenAI's "Invalid value ... size" would otherwise match the loose
   * xAI test and be retried in a dialect OpenAI does not speak.
   */
  if (!r.ok && r.status === 400 && first === 'default') {
    const t = r.text || '';
    const head = t.slice(0, 200);
    const param = errorParam(t);
    const openai = opts.provider === 'openai';
    if (openai && (param === 'response_format'
      || (!param && /(unknown|unsupported|unrecognized|not supported)[^.]{0,40}response_format/i.test(t)))) {
      r = await attempt('gptimage');
    } else if (openai && (param === 'size' || (!param && /size/i.test(t))) && /1536x1024|1024x1536/.test(t)) {
      r = await attempt('gptimage');
    } else if ((!param || param === 'size') && /size/i.test(head) && /not supported|unsupported|unknown|unexpected|invalid/i.test(head)) {
      r = await attempt('xai');
    }
  }
  if (!r.ok) {
    warnUpstreamFailure({ scope: 'image', workspaceId: opts.workspaceId, url: baseUrl, model, status: r.status, body: r.text, key, logBody: opts.logBody !== false });
    // Private AI (logBody false): status only, since the callers log and display this message and
    // an error body can echo the prompt.
    const err = new Error(opts.logBody === false
      ? `Image endpoint error ${r.status}`
      : `Image endpoint error ${r.status}: ${scrubSecrets(r.text, key).slice(0, 200)}`);
    err.upstreamLogged = true;   // warnUpstreamFailure above already logged it
    throw err;
  }

  const j = r.json;
  const b64 = j && j.data && j.data[0] && j.data[0].b64_json;
  if (b64) return 'data:image/png;base64,' + b64;
  const url = j && j.data && j.data[0] && j.data[0].url;
  if (url) {
    const buf = Buffer.from(await (await fx(url, { signal })).arrayBuffer());
    return 'data:image/png;base64,' + buf.toString('base64');
  }
  throw new Error('Image endpoint returned no image');
}

async function generateImage(opts) {
  const { provider, baseUrl, apiKey, model, prompt } = opts;
  const width = opts.width || 1024;
  const height = opts.height || 1024;
  /*
   * `signal`: the caller's own reason to stop, usually the person's request going away. A paid
   * image nobody will receive is aborted rather than finished. Reported as a cancellation, not as
   * a timeout, so callers can tell the two apart. Checked before the timer exists, so an
   * already-aborted call leaves no timer behind.
   */
  const outer = opts.signal || null;
  if (outer && outer.aborted) throw Object.assign(new Error('image generation cancelled'), { cancelled: true });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 180000);
  const onOuter = () => controller.abort();
  if (outer) outer.addEventListener('abort', onOuter, { once: true });
  // 3.0 Private AI: the one LAN host an operator allowed for this organization (lib/ai-fetch.js).
  // workspaceId: every redirect hop is held to the organization's "only private AI" policy (lib/ai-fetch).
  const fx = (opts.privateHosts || opts.workspaceId) ? (u, o) => aiFetch(u, { ...o, privateHosts: opts.privateHosts, workspaceId: opts.workspaceId }) : aiFetch;
  try {
    if (provider === 'openai' || provider === 'sdcpp') {
      return await openaiCompatGenerate(baseUrl, apiKey || 'none', prompt, model, sizeFor(provider, width, height), controller.signal, { width, height }, fx,
        { dialect: openaiDialectFor(provider, model), provider, workspaceId: opts.workspaceId, logBody: opts.logBody });
    }
    return await comfyGenerate(baseUrl, prompt, model, width, height, controller.signal, fx);
  } catch (e) {
    if (outer && outer.aborted) throw Object.assign(new Error('image generation cancelled'), { cancelled: true });
    if (isTimeoutError(e)) throw new Error('image generation timed out');
    throw e;
  } finally {
    clearTimeout(timer);
    if (outer) outer.removeEventListener('abort', onOuter);
  }
}

module.exports = { generateImage, nearestAspect, openaiDialectFor, gptImageSize };
