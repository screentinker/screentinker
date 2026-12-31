'use strict';

// #41: AI content design. Bring-your-own OpenAI-COMPATIBLE endpoint (OpenAI cloud
// or self-hosted Ollama / LM Studio / llama.cpp) generates a *structured* design
// spec that the existing Designer renders with real fonts — so text is crisp and
// editable (raw image-gen garbles text). The operator bears no AI cost; each
// workspace configures its own endpoint/key (encrypted at rest, never returned).
const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { db } = require('../db/database');
const config = require('../config');
const { encrypt, decrypt } = require('../lib/secretbox');
const { generateImage } = require('../lib/image-gen');
const { stripTags } = require('../lib/strip-tags');
const { aiFetch, isTimeoutError } = require('../lib/ai-fetch');
const { chatCompletions, scrubSecrets, sameOrigin } = require('../lib/ai-upstream');
const { vetRequestHost } = require('../lib/storage/endpoint-guard');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { ingestUploadedFile } = require('../lib/content-ingest');
const { logActivity, getClientIp } = require('../services/activity');
const { trimTrailing } = require('../lib/trim-trailing');
// 3.0 Private AI (docs/private-ai.md): one allowed LAN host per org, and "only allow private AI".
const privateAi = require('../lib/private-ai');
// Model discovery, classification and the advice shown after Save (docs/ai-settings.md).
const aiModels = require('../lib/ai-models');
// Planned layouts for generate-design / generate-slide: grid, roles, our own coordinates (lib/ai-layout.js).
const aiLayout = require('../lib/ai-layout');
const aiRefine = require('../lib/ai-refine');
// Settings > AI "AI model speed" and env AI_TIMEOUT_SCALE: one multiplier over every AI timeout here.
const aiTimeout = require('../lib/ai-timeout');
// Background generation (async: true): job rows, parts of the live build, and the boot sweep.
const aiJobs = require('../lib/ai-jobs');
const replicaProxy = require('../lib/replica-proxy');
// #1072: the editor-readable "which AI can this workspace use" answer (booleans only).
const aiCapabilities = require('../lib/ai-capabilities');
const { canRead } = require('../lib/permissions');

/*
 * ⚠️ NOT 502, THOUGH THAT IS WHAT THESE FAILURES ARE. Cloudflare REPLACES a 502 body with its own
 * error page, so every upstream AI failure reached the operator as a bare "Request failed" — the
 * server was answering with `Model not found: Grok-4`, and all that survived the proxy was nothing.
 * A capitalised model name cost a support round trip that the endpoint's own words would have
 * closed in seconds.
 *
 * These are reported as 400 instead: not strictly accurate for a timeout, but almost every one of
 * them IS a configuration fault the operator can fix (wrong model, wrong key, wrong URL), and a
 * slightly-wrong status that shows the reason beats a correct one that hides it.
 */
const UPSTREAM_STATUS = 400;

const isWorkspaceAdmin = (req) => req.isPlatformAdmin || req.actingAs || req.workspaceRole === 'workspace_admin';
const canEdit = (req) => req.isPlatformAdmin || req.actingAs || ['workspace_admin', 'workspace_editor'].includes(req.workspaceRole);

// SSRF guard. Self-hosted instances may point at localhost/LAN (the whole point);
// the hosted instance must not let a tenant admin reach the host's private network.
/** True when a URL carries credentials (https://user:pass@host). An unparseable URL is not judged here. */
function hasUserinfo(rawUrl) {
  try { const u = new URL(rawUrl); return !!(u.username || u.password); } catch { return false; }
}

function endpointAllowed(rawUrl, workspaceId = null) {
  let u;
  try { u = new URL(rawUrl); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  if (config.selfHosted) return true;
  // 3.0 Private AI: the exact host an operator allowed for this workspace's organization.
  if (workspaceId && !u.username && !u.password && privateAi.isHostAllowed(workspaceId, rawUrl)) return true;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1' || h.endsWith('.local')) return false;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
  if (/^(fc|fd)/.test(h)) return false; // IPv6 ULA
  // Any IP literal, bracketed IPv6 included ([::1], [::ffff:7f00:1]), by the real address rules.
  // This is only the early refusal at save time: lib/ai-fetch vets the address actually connected
  // to, which is what stops a NAME that resolves inward.
  try { vetRequestHost(h); } catch { return false; }
  return true;
}

function designSystemPrompt(imagesAvailable) {
  const imgLine = imagesAvailable ? '\n{"type":"image","image_prompt":"DESCRIPTION","x":N,"y":N,"width":N,"height":N}' : '';
  const bgImg = imagesAvailable ? '"background_prompt":"DESCRIPTION or omit",' : '';
  const imgRules = imagesAvailable
    ? ' Strongly PREFER a "background_prompt" — a vivid full-bleed atmospheric scene behind everything; this makes the best-looking signs. Only add a foreground "image" element when a specific product/object must appear as a distinct picture. image_prompt / background_prompt describe a PICTURE ONLY and must contain NO words, letters, or text (the AI cannot render text) — all wording goes in text elements layered on top, and pick text colors with strong contrast against the image.'
    : '';
  return `You are a digital-signage designer. The canvas is 1920x1080 (16:9). Respond with ONLY a JSON object (no prose, no markdown fences) shaped exactly:
{"background":"#RRGGBB",${bgImg}"elements":[ELEMENT, ...]}
ELEMENT is one of:
{"type":"text","x":N,"y":N,"text":"STRING","fontSize":N,"color":"#RRGGBB","bold":true|false}
{"type":"shape","x":N,"y":N,"width":N,"height":N,"color":"#RRGGBB","opacity":N}${imgLine}
x, y, width, height are PERCENTAGES of the canvas (0-100). fontSize is a number where a big headline is about 90 and body text about 36. Use one text element per piece of information (at most 20 elements): never join several values into one line with separators like "|". Shapes can be colored panels or accent bands behind/beside the text. Pick a tasteful, high-contrast palette that fits the request. Keep every element within 0-95 on both axes.${imgRules} Output JSON only.`;
}

const clampN = (n, lo, hi, d) => { n = Number(n); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const hex = (c, d) => (typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c.trim())) ? c.trim() : d;
// Flattened to text, not sanitised: every consumer renders these as text or escapes them on output.
const cleanText = (s) => stripTags(s == null ? '' : s).trim().slice(0, 200);

// Keep generated text on the canvas. The Designer renders text nowrap at
// ~fontSize/10 % of the canvas width per em, so long/large text runs off the
// edge. Estimate width = chars * fontSize * 0.06 (% of canvas width) and height
// = fontSize * 0.18 (% of canvas height); shrink fontSize to fit within 4%
// margins, then nudge x/y in-bounds. Deterministic, so it doesn't depend on the
// model getting layout right.
function fitText(el) {
  // CW: width-% per (char * fontSize). 0.075 ~ bold/uppercase headlines (wider
  // than mixed-case). CH: height-% per fontSize incl. line-height.
  const M = 4, CW = 0.075, CH = 0.22;
  const len = Math.max(1, el.text.length);
  const maxByW = (100 - 2 * M) / (len * CW);
  const maxByH = (100 - 2 * M) / CH;
  el.fontSize = Math.floor(Math.max(8, Math.min(el.fontSize, maxByW, maxByH)));
  const w = len * el.fontSize * CW;
  const h = el.fontSize * CH;
  el.x = Math.round(Math.min(Math.max(el.x, M), Math.max(M, 100 - M - w)) * 10) / 10;
  el.y = Math.round(Math.min(Math.max(el.y, M), Math.max(M, 100 - M - h)) * 10) / 10;
}

// Never trust raw model output: cap count, clamp ranges, fix px-vs-% (models
// often emit pixels), strip any HTML from text, validate colors, fit to canvas.
//
// `laidOut`: the elements came from lib/ai-layout (planned path), which already fitted every text
// to its own box with its own (narrower, more accurate) width estimate and placed regions so they
// cannot overlap. fitText's conservative estimate would push right-aligned text left and
// deoverlapTexts would push side-by-side values (home and away scores) down, so both are skipped;
// every other check still runs. The planned path may also carry decorative panels on top of the 20
// content elements, so its cap is 20 + the panel and accent allowances.
function normalizeDesign(raw, opts = {}) {
  const laidOut = !!(opts && opts.laidOut);
  const out = { background: hex(raw && raw.background, '#111827'), elements: [] };
  const bgPrompt = cleanText(raw && raw.background_prompt);
  if (bgPrompt) out.background_prompt = bgPrompt;
  // lib/ai-layout settle() keeps a planned design within MAX_DESIGN_ELEMENTS, so this cap never cuts it.
  const cap = laidOut ? aiLayout.MAX_DESIGN_ELEMENTS : 20;
  const els = Array.isArray(raw && raw.elements) ? raw.elements.slice(0, cap) : [];
  for (const e of els) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'image') {
      const prompt = cleanText(e.image_prompt || e.prompt);
      if (!prompt) continue;
      const w = clampN(e.width, 5, 100, 30), h = clampN(e.height, 5, 100, 40);
      out.elements.push({
        type: 'image', image_prompt: prompt,
        x: Math.min(clampN(e.x, 0, 100, 60), 100 - w),
        y: Math.min(clampN(e.y, 0, 100, 30), 100 - h),
        width: w, height: h,
      });
    } else if (e.type === 'text') {
      const text = cleanText(e.text);
      if (!text) continue;
      const el = {
        type: 'text', x: clampN(e.x, 0, 95, 5), y: clampN(e.y, 0, 95, 5), text,
        fontSize: clampN(e.fontSize, 12, 200, 48), fontFamily: 'Arial',
        color: hex(e.color, '#FFFFFF'), bold: !!e.bold, shadow: !!e.shadow,
      };
      if (!laidOut) fitText(el);
      out.elements.push(el);
    } else if (e.type === 'shape') {
      let w = Number(e.width), h = Number(e.height);
      if (w > 100) w = w / 19.2;  // px of 1920 -> %
      if (h > 100) h = h / 10.8;  // px of 1080 -> %
      w = clampN(w, 1, 100, 30);
      h = clampN(h, 1, 100, 20);
      out.elements.push({
        type: 'shape', shape: 'rect',
        // keep the shape on-canvas: x+width <= 100, y+height <= 100
        x: Math.min(clampN(e.x, 0, 100, 0), 100 - w),
        y: Math.min(clampN(e.y, 0, 100, 0), 100 - h),
        width: w, height: h,
        color: hex(e.color, '#3b82f6'), opacity: clampN(e.opacity, 0, 1, 0.85), radius: 0,
      });
    }
  }

  // De-overlap text lines (models stack them at the same y) and stack layers so
  // text is always on top: shapes (back) -> images (mid) -> text (front).
  const shapes = out.elements.filter((e) => e.type === 'shape');
  const images = out.elements.filter((e) => e.type === 'image').slice(0, 2);
  const texts = out.elements.filter((e) => e.type === 'text');
  if (!laidOut) deoverlapTexts(texts);
  out.elements = [...shapes, ...images, ...texts];
  return out;
}

// Push text lines apart so they don't sit on top of each other. Only nudges a
// line down when it also overlaps horizontally (leaves side-by-side text alone),
// then shifts the whole stack up if it ran past the bottom margin. CW/CH match
// fitText's width/height estimates.
function deoverlapTexts(texts) {
  const M = 4, GAP = 2.5, CW = 0.075, CH = 0.26;
  const widthOf = (el) => Math.max(1, el.text.length) * el.fontSize * CW;
  const heightOf = (el) => el.fontSize * CH;
  const ordered = texts.map((el, i) => ({ el, i })).sort((a, b) => a.el.y - b.el.y || a.i - b.i);
  const placed = [];
  for (const cur of ordered) {
    const cw = widthOf(cur.el);
    let minY = M;
    for (const p of placed) {
      const hOverlap = cur.el.x < p.el.x + widthOf(p.el) && p.el.x < cur.el.x + cw;
      if (hOverlap) minY = Math.max(minY, p.el.y + heightOf(p.el) + GAP);
    }
    if (cur.el.y < minY) cur.el.y = Math.round(minY * 10) / 10;
    placed.push(cur);
  }
  let maxBottom = 0;
  for (const p of placed) maxBottom = Math.max(maxBottom, p.el.y + heightOf(p.el));
  const overflow = maxBottom - (100 - M);
  if (overflow > 0 && placed.length) {
    const shift = Math.min(overflow, Math.min(...placed.map((p) => p.el.y)) - M);
    if (shift > 0) for (const p of placed) p.el.y = Math.round((p.el.y - shift) * 10) / 10;
  }
}

/*
 * ⚠️ A SAVED KEY GOES ONLY TO THE ORIGIN IT WAS SAVED FOR. Discovery and Test take a URL from the
 * request; reusing the saved key for any URL would let anyone who can press "Load models" send the
 * workspace's key to a server of their choosing and read it there. A different origin needs the
 * key typed again.
 */
/** The saved key that may be sent to `url`: the image key for its own endpoint, else the text key. */
function savedKeyFor(workspaceId, url, which = 'chat') {
  const row = db.prepare('SELECT base_url, api_key_enc, image_base_url, image_api_key_enc FROM ai_settings WHERE workspace_id = ?').get(workspaceId);
  if (!row) return null;
  if (which === 'image' && row.image_api_key_enc && row.image_base_url && sameOrigin(url, row.image_base_url)) return decrypt(row.image_api_key_enc) || null;
  if (row.api_key_enc && row.base_url && sameOrigin(url, row.base_url)) return decrypt(row.api_key_enc) || null;
  return null;
}

/*
 * The key an image request uses: the image key, or (Settings > AI "one key for everything") the
 * text key when the image endpoint is on the text endpoint's origin. Never the text key for a
 * different host.
 */
function imageKeyFor(row) {
  if (row.image_api_key_enc) return decrypt(row.image_api_key_enc) || '';
  if (row.api_key_enc && row.base_url && row.image_base_url && sameOrigin(row.image_base_url, row.base_url)) return decrypt(row.api_key_enc) || '';
  return '';
}

const typedKey = (v) => (typeof v === 'string' && v.length ? v.slice(0, 1000) : null);

/** Advice about saved URLs that needs no network: shown when the settings page opens. */
function storedUrlWarnings(row) {
  if (!row) return [];
  const out = [];
  for (const [field, url] of [['base_url', row.base_url], ['image_base_url', row.image_base_url]]) {
    if (url && aiModels.hasUserinfo(url)) out.push({ code: 'url_credentials', field, params: {} });
  }
  return out;
}

// GET /api/ai/settings — workspace members (never returns the key)
router.get('/settings', (req, res) => {
  const row = db.prepare('SELECT base_url, model, image_base_url, image_model, image_provider, api_key_enc, image_api_key_enc FROM ai_settings WHERE workspace_id = ?').get(req.workspaceId);
  // A URL saved with user:password@ (refused on new saves) is shown without them, so saving the
  // form once stores it clean; the warning below says why.
  const shown = (u) => {
    if (!u) return '';
    if (!aiModels.hasUserinfo(u)) return u;
    try { const x = new URL(u); x.username = ''; x.password = ''; return trimTrailing(x.toString(), '/'); } catch { return ''; }
  };
  res.json({
    base_url: row ? shown(row.base_url) : '',
    model: row ? row.model || '' : '',
    image_base_url: row ? shown(row.image_base_url) : '',
    image_model: row ? row.image_model || '' : '',
    image_provider: row ? row.image_provider || '' : '',
    has_key: !!(row && row.api_key_enc),
    has_image_key: !!(row && row.image_api_key_enc),
    configured: !!(row && row.base_url && row.model),
    image_configured: !!(row && row.image_base_url && row.image_provider),
    // Settings > AI "Review layouts with a second AI pass" (lib/ai-layout critique). Off by default.
    layout_review: layoutReviewOn(req.workspaceId),
    // Settings > AI "AI model speed" (lib/ai-timeout): the workspace's choice (null = instance
    // default), the instance default from AI_TIMEOUT_SCALE, and the multiplier in effect.
    timeout_scale: aiTimeout.storedScale(req.workspaceId),
    timeout_scale_default: aiTimeout.envScale(),
    timeout_scale_effective: aiTimeout.scaleFor(req.workspaceId),
    warnings: isWorkspaceAdmin(req) ? [...storedUrlWarnings(row), ...aiModels.settingsWarnings(row || {})] : [],
  });
});

/*
 * GET /api/ai/capabilities: which AI this workspace can use, as booleans (#1072, lib/ai-capabilities).
 * Read by the slide editor to decide whether the Lettering tool is offered (`lettering`: the own
 * image endpoint that Generate layers needs; hosted credits alone do not make lettering artwork). Any workspace member,
 * and it returns no key, URL, model or balance: /settings and /hosted/status are the detailed reads.
 */
router.get('/capabilities', async (req, res) => {
  const row = db.prepare('SELECT image_base_url, image_provider FROM ai_settings WHERE workspace_id = ?').get(req.workspaceId);
  const own = aiCapabilities.ownImageConfigured(row, (u) => endpointAllowed(u, req.workspaceId));
  // The same policy check generate-layered runs: an org that allows only private AI refuses a public
  // endpoint there with a 403, so it must not count here either. Only resolves DNS for such an org.
  const ownBlocked = own ? !!(await privateAi.policyCheck(req.workspaceId, [row.image_base_url])) : false;
  const hosted = aiCapabilities.hostedImageOffered({
    // Required here, not at the top: lib/ai-hosted pulls in billing, which prepares statements on
    // load, and this router is also loaded by unit tests against a bare in-memory database.
    enabled: require('../lib/ai-hosted').enabled(),
    organizationId: req.organizationId,
    canRead: canRead(req),
    privateOnly: !!req.organizationId && privateAi.onlyPrivate(req.organizationId),
  });
  res.json(aiCapabilities.imageCapabilities({ own, ownBlocked, hosted }));
});

/*
 * The model lists settingsWarnings needs, fetched for a Save that asked for them (`check: true`).
 * Short timeouts and never fatal: a slow or broken endpoint costs a warning, not the save.
 */
async function discoveryForWarnings(workspaceId, s, keys) {
  const privateHosts = privateAi.privateHostsFor(workspaceId);
  const list = async (baseUrl, apiKey) => {
    try { return await aiModels.discoverModels({ baseUrl, apiKey, privateHosts, workspaceId, timeoutMs: aiTimeout.scaled(6000, workspaceId) }); }
    catch (e) { return { error: scrubSecrets(String((e && e.message) || e), apiKey).slice(0, 200) }; }
  };
  const wantImage = s.image_provider === 'openai' && s.image_base_url && s.image_base_url !== s.base_url
    && endpointAllowed(s.image_base_url, workspaceId);
  const [chat, image] = await Promise.all([
    s.base_url ? list(s.base_url, keys.chat) : null,
    wantImage ? list(s.image_base_url, keys.image) : null,
  ]);
  // Many image servers have no /models; that is not worth a warning, so a failed image list is "not checked".
  return { chat, image: image && !image.error ? image : null };
}

// PUT /api/ai/settings — workspace admin
router.put('/settings', async (req, res) => {
  if (!isWorkspaceAdmin(req)) return res.status(403).json({ error: 'Workspace admin required' });
  const base_url = trimTrailing(String(req.body && req.body.base_url || '').trim(), '/');
  const model = String(req.body && req.body.model || '').trim();
  const image_base_url = trimTrailing(String(req.body && req.body.image_base_url || '').trim(), '/');
  const image_model = String(req.body && req.body.image_model || '').trim();
  const image_provider = ['comfyui', 'openai', 'sdcpp'].includes(req.body && req.body.image_provider) ? req.body.image_provider : null;
  if (base_url && !endpointAllowed(base_url, req.workspaceId)) return res.status(400).json({ error: 'Endpoint URL not allowed (private/internal addresses are blocked on this instance).' });
  if (image_base_url && !endpointAllowed(image_base_url, req.workspaceId)) return res.status(400).json({ error: 'Image endpoint URL not allowed.' });
  // A password in the URL would ride along into error messages and logs; the key field is for that.
  if (base_url && hasUserinfo(base_url)) return res.status(400).json({ error: 'Endpoint URL must not contain a username or password. Put the key in the API key field.' });
  if (image_base_url && hasUserinfo(image_base_url)) return res.status(400).json({ error: 'Image endpoint URL must not contain a username or password. Put the key in the API key field.' });
  // 3.0 Private AI: an organization that allows private AI only cannot save a cloud endpoint here.
  const pol = await privateAi.policyCheck(req.workspaceId, [base_url, image_base_url]);
  if (pol) return res.status(pol.status).json({ error: pol.error, code: pol.code });

  const existing = db.prepare('SELECT base_url, api_key_enc, image_base_url, image_api_key_enc, stt_base_url, stt_api_key_enc FROM ai_settings WHERE workspace_id = ?').get(req.workspaceId);
  /*
   * ⚠️ A SAVED KEY DOES NOT FOLLOW THE ENDPOINT TO A NEW HOST. Moving base_url to another origin
   * without typing a key would otherwise send the old key there on the next request (and on this
   * Save's own check). It is dropped instead, and a warning says to paste the key for the new host.
   */
  const typed = (v) => typeof v === 'string' && v.length > 0;
  const cleared = [];
  let api_key_enc = existing ? existing.api_key_enc : null;
  if (typed(req.body && req.body.api_key)) api_key_enc = encrypt(req.body.api_key);
  else if (api_key_enc && base_url && !sameOrigin(base_url, existing.base_url || '')) { api_key_enc = null; cleared.push('base_url'); }
  if (req.body && req.body.clear_key) api_key_enc = null;

  let image_api_key_enc = existing ? existing.image_api_key_enc : null;
  if (typed(req.body && req.body.image_api_key)) image_api_key_enc = encrypt(req.body.image_api_key);
  else if (image_api_key_enc && image_base_url && !sameOrigin(image_base_url, existing.image_base_url || '')) { image_api_key_enc = null; cleared.push('image_base_url'); }
  if (req.body && req.body.clear_image_key) image_api_key_enc = null;

  db.prepare(`
    INSERT INTO ai_settings (workspace_id, base_url, api_key_enc, model, image_base_url, image_model, image_provider, image_api_key_enc, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))
    ON CONFLICT(workspace_id) DO UPDATE SET base_url=excluded.base_url, api_key_enc=excluded.api_key_enc,
      model=excluded.model, image_base_url=excluded.image_base_url, image_model=excluded.image_model,
      image_provider=excluded.image_provider, image_api_key_enc=excluded.image_api_key_enc, updated_at=excluded.updated_at
  `).run(req.workspaceId, base_url || null, api_key_enc, model || null, image_base_url || null, image_model || null, image_provider, image_api_key_enc);
  // 3.0 Private AI: this form is the bring-your-own endpoint; the local provider is saved by routes/ai-private.js.
  db.prepare('UPDATE ai_settings SET provider_kind = NULL, endpoint_private = NULL WHERE workspace_id = ?').run(req.workspaceId);
  logActivity(req.user.id, 'ai_settings_update', `endpoint: ${base_url ? scrubSecrets(base_url) : '(none)'} model: ${model || '(none)'}`, null, getClientIp(req), req.workspaceId);

  /*
   * Advice, never a refusal: the settings are already saved. URL and name checks always run; the
   * checks against the endpoint's model list only when the page asks (`check: true`), because they
   * cost a request to the endpoint.
   */
  const saved = { base_url, model, image_base_url, image_model, image_provider };
  let lists = {};
  if (req.body && req.body.check === true) {
    const row = { base_url, image_base_url, api_key_enc, image_api_key_enc };
    lists = await discoveryForWarnings(req.workspaceId, saved, {
      chat: decrypt(api_key_enc) || 'none',
      image: imageKeyFor(row) || 'none',
    });
  }
  // Not for a key the admin cleared on purpose in the same Save.
  const meant = { base_url: !!(req.body && req.body.clear_key), image_base_url: !!(req.body && req.body.clear_image_key) };
  const keyWarnings = cleared.filter((f) => !meant[f]).map((field) => ({ code: 'key_cleared', field, params: {} }));
  /*
   * Images and speech-to-text with no key of their own borrow the text key on its origin. When the
   * text endpoint moves, an endpoint that borrowed it before and is now on another origin gets no
   * key at all: say so rather than let the next generation fail with a 401.
   */
  if (existing) {
    const borrowed = (url) => !!(existing.api_key_enc && existing.base_url && url && sameOrigin(url, existing.base_url));
    if (image_provider === 'openai' && image_base_url && !image_api_key_enc && !existing.image_api_key_enc && borrowed(existing.image_base_url)
        && !(api_key_enc && sameOrigin(image_base_url, base_url))) {
      keyWarnings.push({ code: 'image_key_missing', field: 'image_base_url', params: {} });
    }
    if (existing.stt_base_url && !existing.stt_api_key_enc && borrowed(existing.stt_base_url)
        && !(api_key_enc && sameOrigin(existing.stt_base_url, base_url))) {
      keyWarnings.push({ code: 'stt_key_missing', field: 'stt_base_url', params: {} });
    }
  }
  res.json({ ok: true, warnings: [...keyWarnings, ...aiModels.settingsWarnings(saved, lists)] });
});

/*
 * PUT /api/ai/settings/layout (workspace admin): { layout_review?: bool, timeout_scale?: 1|2|4|null }.
 *
 * Its own route rather than a field of PUT /settings because the Local / private provider saves
 * through routes/ai-private.js and never reaches that one, and both switches apply to both. Under
 * /settings so the save limiter in server.js covers it. Creates the row when there is none yet.
 *
 * Each field is saved only when it is in the body, so the page can send one without the other. A
 * body with neither is the old shape ({} meant "review off") and still means that.
 *
 * timeout_scale is "AI model speed" (lib/ai-timeout): 1, 2 or 4, or null for the instance default.
 * Anything else is refused: below 1x is for the operator's env var only.
 */
router.put('/settings/layout', (req, res) => {
  if (!isWorkspaceAdmin(req)) return res.status(403).json({ error: 'Workspace admin required' });
  const b = (req.body && typeof req.body === 'object') ? req.body : {};
  const hasReview = Object.prototype.hasOwnProperty.call(b, 'layout_review');
  const hasScale = Object.prototype.hasOwnProperty.call(b, 'timeout_scale');
  let scale = null;
  if (hasScale && b.timeout_scale != null && b.timeout_scale !== '') {
    scale = aiTimeout.workspaceChoice(b.timeout_scale);
    if (scale == null) return res.status(400).json({ error: `timeout_scale must be one of ${aiTimeout.WORKSPACE_CHOICES.join(', ')}, or null for the default.` });
  }
  const on = b.layout_review === true ? 1 : 0;
  const tx = db.transaction(() => {
    db.prepare("INSERT INTO ai_settings (workspace_id, updated_at) VALUES (?, strftime('%s','now')) ON CONFLICT(workspace_id) DO NOTHING").run(req.workspaceId);
    if (hasReview || !hasScale) db.prepare("UPDATE ai_settings SET layout_review = ?, updated_at = strftime('%s','now') WHERE workspace_id = ?").run(on, req.workspaceId);
    if (hasScale) db.prepare("UPDATE ai_settings SET timeout_scale = ?, updated_at = strftime('%s','now') WHERE workspace_id = ?").run(scale, req.workspaceId);
  });
  tx();
  const parts = [];
  if (hasReview || !hasScale) parts.push(`layout review: ${on ? 'on' : 'off'}`);
  if (hasScale) parts.push(`model speed: ${scale == null ? 'default' : scale + 'x'}`);
  logActivity(req.user.id, 'ai_settings_update', parts.join(', '), null, getClientIp(req), req.workspaceId);
  res.json({
    ok: true,
    layout_review: layoutReviewOn(req.workspaceId),
    timeout_scale: aiTimeout.storedScale(req.workspaceId),
    timeout_scale_effective: aiTimeout.scaleFor(req.workspaceId),
  });
});

// POST /api/ai/models: list the models the entered endpoint offers, each one classified
// (chat / image / speech / embedding / moderation / other), with a suggested pick.
// Admin only. Uses the posted key, or the saved one for the same origin (savedKeyFor).
router.post('/models', async (req, res) => {
  if (!isWorkspaceAdmin(req)) return res.status(403).json({ error: 'Workspace admin required' });
  const base_url = trimTrailing(String(req.body && req.body.base_url || '').trim(), '/');
  if (!base_url) return res.status(400).json({ error: 'Endpoint base URL required' });
  if (!endpointAllowed(base_url, req.workspaceId)) return res.status(400).json({ error: 'Endpoint URL not allowed (private/internal addresses are blocked on this instance).' });
  if (hasUserinfo(base_url)) return res.status(400).json({ error: 'Endpoint URL must not contain a username or password. Put the key in the API key field.' });
  const pol = await privateAi.policyCheck(req.workspaceId, [base_url]);
  if (pol) return res.status(pol.status).json({ error: pol.error, code: pol.code });
  const which = req.body && req.body.which === 'image' ? 'image' : 'chat';
  const key = typedKey(req.body && req.body.api_key) || savedKeyFor(req.workspaceId, base_url, which) || 'none';
  let found;
  try {
    found = await aiModels.discoverModels({ baseUrl: base_url, apiKey: key, privateHosts: privateAi.privateHostsFor(req.workspaceId), workspaceId: req.workspaceId, timeoutMs: aiTimeout.scaled(15000, req.workspaceId) });
  } catch (e) {
    return res.status(UPSTREAM_STATUS).json({ error: scrubSecrets(String((e && e.message) || e), key).slice(0, 300) });
  }
  const entries = found.models;
  res.json({
    models: entries.map((m) => m.id),   // the old shape, for older pages
    entries,
    dialect: found.dialect,
    suggested: {
      chat: aiModels.suggestChatModel(entries),
      image: aiModels.suggestImageModel(entries),
      speech: aiModels.suggestSpeechModel(entries),
    },
  });
});

/*
 * POST /api/ai/test (admin): one tiny real chat request, so a wrong model, a dead key or "this
 * model does not support temperature" shows up in Settings rather than in the first slide.
 *
 * ⚠️ ALWAYS 200, WITH ok TRUE OR FALSE. A failure here is the expected answer to a question, and a
 * 4xx/5xx body is the part a proxy is most likely to replace; the provider's own words are the point.
 * No temperature and no max_tokens: newer models reject both, and the test must not fail on
 * something generation itself copes with (lib/ai-upstream retries temperature).
 */
router.post('/test', async (req, res) => {
  if (!isWorkspaceAdmin(req)) return res.status(403).json({ error: 'Workspace admin required' });
  const row = db.prepare('SELECT base_url, model FROM ai_settings WHERE workspace_id = ?').get(req.workspaceId) || {};
  const base_url = trimTrailing(String((req.body && req.body.base_url) || row.base_url || '').trim(), '/');
  const model = String((req.body && req.body.model) || row.model || '').trim().slice(0, 200);
  if (!base_url || !model) return res.status(400).json({ error: 'Enter the endpoint URL and a text model first.' });
  if (!endpointAllowed(base_url, req.workspaceId)) return res.status(400).json({ error: 'Endpoint URL not allowed (private/internal addresses are blocked on this instance).' });
  if (hasUserinfo(base_url)) return res.status(400).json({ error: 'Endpoint URL must not contain a username or password. Put the key in the API key field.' });
  const pol = await privateAi.policyCheck(req.workspaceId, [base_url]);
  if (pol) return res.status(pol.status).json({ error: pol.error, code: pol.code });
  const key = typedKey(req.body && req.body.api_key) || savedKeyFor(req.workspaceId, base_url, 'chat') || 'none';
  const url = base_url + '/chat/completions';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), aiTimeout.scaled(30000, req.workspaceId));
  const started = Date.now();
  let r;
  try {
    r = await chatCompletions({
      url, key, workspaceId: req.workspaceId, scope: 'test',
      logBody: privateAi.upstreamBodyLoggable(req.workspaceId, row, url),
      body: { model, stream: false, messages: [{ role: 'user', content: 'Reply with the single word OK.' }] },
      signal: controller.signal,
      privateHosts: privateAi.privateHostsFor(req.workspaceId),
    });
  } catch (e) {
    clearTimeout(timer);
    const why = isTimeoutError(e) ? 'timed out' : scrubSecrets(String((e && e.message) || e), key);
    return res.json({ ok: false, status: null, error: ('Could not reach the endpoint: ' + why).slice(0, 300) });
  }
  clearTimeout(timer);
  const ms = Date.now() - started;
  if (!r.ok) {
    // text() of a failed chatCompletions response is already scrubbed of the key.
    const t = await r.text().catch(() => '');
    let msg = t;
    try { const j = JSON.parse(t); const e = j && (j.error || j); msg = (e && (e.message || (typeof e === 'string' ? e : ''))) || t; } catch { /* plain text */ }
    return res.json({ ok: false, status: r.status, error: scrubSecrets(String(msg), key).replace(/\s+/g, ' ').slice(0, 300) || `HTTP ${r.status}` });
  }
  let j = null;
  try { j = await r.json(); } catch { /* reported below */ }
  const msg = j && j.choices && j.choices[0] && j.choices[0].message;
  if (!msg) return res.json({ ok: false, status: 200, error: 'The endpoint answered, but not with a chat completion.' });
  const reply = scrubSecrets(String(msg.content || ''), key).replace(/\s+/g, ' ').slice(0, 200);
  res.json({ ok: true, ms, reply });
});

/*
 * The renderer's own vocabularies, imported rather than restated.
 *
 * ⚠️ A LIST TYPED OUT HERE WOULD DRIFT. Offering the model an animation the renderer does not
 * implement produces a slide that validates, ships, and then animates nothing — and the editor
 * would show the same nothing, so there is no moment at which anyone notices. Reading them from
 * the source of truth makes that impossible by construction.
 *
 * `image` is deliberately EXCLUDED from what the model may choose: an image element is meaningless
 * without a content_id pointing at a real upload in this workspace, and a model cannot know one.
 * ⚠️ Declared before the functions that read it — a TDZ on a module-level const is how a boot
 * brick happened here once.
 */
const SLIDE_RENDER = require('../lib/slide-render');
const SLIDE_ANIMATIONS = Object.keys(SLIDE_RENDER.ANIMATIONS || {}).filter((a) => a !== 'none');
/*
 * ⚠️ `config` KINDS ARE EXCLUDED ALONGSIDE `image`, and for the same reason it is.
 *
 * The generator writes a layout and the words in it. It cannot invent a URL worth encoding in a QR
 * or a date worth counting down to, and offering it a kind it cannot fill produces an element
 * configured entirely from defaults — a QR of nothing, a countdown to null — which looks like a
 * broken slide rather than an empty one. See KINDS in lib/slide-render.js.
 */
const SLIDE_KINDS = Object.keys(SLIDE_RENDER.KINDS || {})
  .filter((k) => k !== 'image' && !SLIDE_RENDER.KINDS[k].config);

/*
 * The slide schema, described to a model.
 *
 * ⚠️ DIFFERENT FROM THE DESIGNER'S, AND THE DIFFERENCE IS THE WHOLE POINT OF SLIDES. A designer
 * element carries its own text; a slide keeps LAYOUT in `template.elements` and WORDS in `fields`,
 * joined at render time. That separation is what lets somebody change a headline later without
 * rebuilding the layout — so the model is asked for both halves and told how they join, rather than
 * being allowed to bake text into the layout the way the designer's schema does.
 *
 * Sizes are cqw (percent of the container's width), never px: a slide is authored once and lands on
 * panels from 720p to 4K.
 */
function slideSystemPrompt(ctx) {
  const shape = ctx ? `${ctx.width}x${ctx.height} (${ctx.orientation}), read from about ${ctx.viewingDistanceM} m away` : '16:9';
  return `You are a presentation designer. The slide is ${shape}. Respond with ONLY a JSON object (no prose, no markdown fences) shaped exactly:
{"background":"#RRGGBB","elements":[ELEMENT,...],"fields":{"SLOT":"TEXT",...}}
ELEMENT is:
{"slot":"SLOT","kind":"${SLIDE_KINDS.join('|')}","box":{"x":N,"y":N,"w":N,"h":N},"style":{"color":"#RRGGBB","size_cqw":N,"weight":N,"align":"left|center|right","opacity":N,"radius_cqw":N},"motion":{"animation":"ANIM","delay":N,"duration":N}}
SLOT is a short lowercase identifier like "title" or "point_1"; every TEXT element's slot must also appear in "fields" with its wording. "rule" and "box" are decoration and take no field.
box.x/y/w/h are PERCENTAGES of the slide (0-100). size_cqw is text size as a percent of slide width: a headline is about 6, body about 3, a big stat about 12. weight is 100-900.
ANIM is one of: ${SLIDE_ANIMATIONS.join(', ')}. Use motion sparingly — at most half the elements, delays under 1.5s.
Use one text element per piece of information (at most 20 elements): never join several values into one string with separators like "|". Use "head" for the title, "stat" for big numbers and values, "body" for other text, and "rule"/"box" as accent bands or panels. Keep everything within 2-96 on both axes, pick a high-contrast palette, and put every word in "fields". Output JSON only.`;
}

/*
 * Turn whatever the model said into something normalizeSlide will accept.
 *
 * ⚠️ NEVER TRUST RAW MODEL OUTPUT — the same rule normalizeDesign states. Everything is clamped,
 * every kind and animation is checked against the real vocabularies, slots are regenerated to a
 * safe pattern, and text is stripped of markup. A model that returns 40 elements, negative sizes or
 * a slot named "../../x" produces a small valid slide rather than an error or a render exploit.
 *
 * The output is a slide CONFIG (template + fields), which lib/slide-render.normalizeSlide then
 * re-validates on its own terms — this is a first pass, not the last line of defence.
 */
function normalizeSlideSpec(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const KINDS = SLIDE_KINDS;
  const anims = SLIDE_ANIMATIONS;
  // 20, not the slide limit (40 by default): one element per data value needs more than the old 8,
  // and 20 keeps a runaway answer legible. lib/slide-limits.js still bounds what is saved and rendered.
  const els = Array.isArray(src.elements) ? src.elements.slice(0, 20) : [];
  const fieldsIn = (src.fields && typeof src.fields === 'object' && !Array.isArray(src.fields)) ? src.fields : {};

  const elements = [];
  const fields = {};
  els.forEach((e, i) => {
    const o = (e && typeof e === 'object') ? e : {};
    const kind = KINDS.includes(o.kind) ? o.kind : 'body';
    // Slots are regenerated from a safe pattern rather than sanitised: the model's slot is only a
    // key, and inventing our own removes an entire class of question about what it may contain.
    const slot = `s${i + 1}_${kind}`;
    const box = (o.box && typeof o.box === 'object') ? o.box : {};
    const st = (o.style && typeof o.style === 'object') ? o.style : {};
    const mo = (o.motion && typeof o.motion === 'object') ? o.motion : null;
    const isText = kind === 'head' || kind === 'body' || kind === 'stat';

    elements.push({
      slot, kind,
      box: {
        x: clampN(box.x, 0, 96, 5),
        // ⚠️ The DEFAULT is clamped too. clampN returns `d` untouched when the input is not finite,
        // so a stacked default of 5 + i*14 reaches 103 at the eighth element and lands the whole
        // thing below the slide — a fallback that puts content off-screen is not a fallback.
        y: clampN(box.y, 0, 96, Math.min(96, 5 + i * 11)),
        w: clampN(box.w, 3, 100, isText ? 60 : 30),
        h: isText ? undefined : clampN(box.h, 1, 100, 6),
      },
      style: {
        color: hex(st.color, '#FFFFFF'),
        size_cqw: clampN(st.size_cqw, 0.5, 30, kind === 'head' ? 6 : kind === 'stat' ? 12 : 3),
        weight: Math.round(clampN(st.weight, 100, 900, kind === 'head' ? 700 : 400) / 100) * 100,
        align: ['left', 'center', 'right'].includes(st.align) ? st.align : 'left',
        opacity: clampN(st.opacity, 0, 1, 1),
        radius_cqw: clampN(st.radius_cqw, 0, 20, 0),
      },
      motion: (mo && anims.includes(mo.animation)) ? {
        animation: mo.animation,
        delay: clampN(mo.delay, 0, 5, 0),
        duration: clampN(mo.duration, 0.05, 5, 0.5),
        easing: 'ease-out',
      } : null,
    });

    if (isText) {
      /*
       * ⚠️ hasOwnProperty, NOT map[key]. Both `fieldsIn` and `o.slot` are model-controlled, so a
       * slot of "constructor" or "toString" reads a prototype member and renders
       * `function Object() { [native code] }` on a wall in place of the operator's words. The same
       * hazard lib/slide-render.js and lib/html-bundle.js already guard against by hand.
       */
      const has = Object.prototype.hasOwnProperty.call(fieldsIn, o.slot);
      const text = has ? fieldsIn[o.slot] : (Object.prototype.hasOwnProperty.call(o, 'text') ? o.text : '');
      fields[slot] = cleanText(text);
    }
  });

  return {
    template: { background: hex(src.background, '#0B1220'), elements },
    fields,
  };
}

/*
 * Ask the workspace's configured model for a JSON object, and hand back something already parsed.
 *
 * ⚠️ EXTRACTED SO THE SECOND CALLER IS NOT A SECOND COPY. Everything up to "the model replied" is
 * identical for any generate-* route — settings lookup, the endpoint allowlist, the long timeout
 * local models need, the non-JSON and non-OK paths, and digging the content out of a
 * chat-completions envelope. What differs is the system prompt and how the reply is sanitised, and
 * those are the only things a caller supplies.
 *
 * Errors come back as {error, status} rather than thrown, because every one of them is a specific
 * message an operator can act on ("AI is not configured", "timed out", "returned non-JSON") and
 * flattening them into a 500 is how a misconfigured endpoint becomes an unexplainable failure.
 */
async function askModelForJson({ workspaceId, system, user, timeoutMs = aiTimeout.scaled(180000, workspaceId), signal = null }) {
  const row = db.prepare('SELECT base_url, api_key_enc, model, image_base_url, image_model, image_provider, image_api_key_enc, provider_kind FROM ai_settings WHERE workspace_id = ?').get(workspaceId);
  if (!row || !row.base_url || !row.model) {
    return { error: 'AI is not set up yet. A workspace admin can set it up in Settings > AI.', status: 400 };
  }
  if (!endpointAllowed(row.base_url, workspaceId)) return { error: 'Configured endpoint is not allowed.', status: 400 };
  const pol = await privateAi.policyCheck(workspaceId, [row.base_url]);
  if (pol) return pol;

  const key = decrypt(row.api_key_enc) || 'none';
  const url = row.base_url.replace(/\/+$/, '') + '/chat/completions';
  /*
   * Two ways to stop: our own timer (`timeout`, the caller may fall back) and `signal`, the person's
   * request going away (`aborted`: nobody is waiting, so nothing further is sent upstream).
   */
  const cancelled = { error: 'The request was cancelled.', status: 499, aborted: true };
  if (signal && signal.aborted) return cancelled;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  const done = () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); };
  let aiRes;
  try {
    // lib/ai-upstream: drops `temperature` on one retry for models that only accept the default.
    aiRes = await chatCompletions({
      url, key, workspaceId, scope: 'chat',
      logBody: privateAi.upstreamBodyLoggable(workspaceId, row, url),
      body: {
        model: row.model, temperature: 0.6, stream: false,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      },
      signal: controller.signal,
      privateHosts: privateAi.privateHostsFor(workspaceId),
    });
  } catch (e) {
    done();
    if (signal && signal.aborted && !timedOut) return cancelled;
    if (isTimeoutError(e)) return { error: 'Could not reach the AI endpoint: timed out', status: 502, timeout: true };
    return { error: 'Could not reach the AI endpoint: ' + scrubSecrets(e.message, key), status: 502 };
  }
  if (!aiRes.ok) {
    // Read under the same timer and signal: an error body that never ends must not hold the press.
    const t = await aiRes.text().catch(() => '');
    done();
    if (timedOut) return { error: 'Could not reach the AI endpoint: timed out', status: 502, timeout: true };
    if (signal && signal.aborted) return cancelled;
    return { error: `AI endpoint error ${aiRes.status}: ${t.slice(0, 150)}`, status: 502 };
  }
  let json;
  // The body is read under the same timer and signal: a model that stalls mid-answer is a timeout too.
  try { json = await aiRes.json(); } catch {
    const stopped = timedOut ? { error: 'Could not reach the AI endpoint: timed out', status: 502, timeout: true }
      : (signal && signal.aborted ? cancelled : null);
    done();
    return stopped || { error: 'AI returned non-JSON.', status: 502 };
  }
  done();
  const content = (json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || '';
  try {
    // Models wrap JSON in prose or fences no matter how firmly the prompt says not to; take the
    // outermost object rather than failing on the packaging.
    const m = content.match(/\{[\s\S]*\}/);
    return { parsed: JSON.parse(m ? m[0] : content), row, key };
  } catch {
    // `junk`: the endpoint worked and answered with something that is not JSON. The planned path
    // falls back on this (a different prompt may well work); an unreachable endpoint it does not.
    return { error: 'AI did not return a usable answer. Try rephrasing.', status: 502, junk: true };
  }
}

/*
 * ============ planned generation (lib/ai-layout.js): plan, fill, our coordinates ============
 *
 * ⚠️ AT MOST FOUR CHAT CALLS PER PRESS, ALL ON THE WORKSPACE'S OWN ENDPOINT. Plan, fill, the
 * optional critique (Settings > AI, off by default) and, only if plan or fill failed, the old
 * one-shot prompt. Every call goes through askModelForJson, so each one gets the same endpoint
 * allowlist, private-AI policy, ai-fetch SSRF guard, key scrubbing and failure logging as the
 * single call it replaces. Text generation is bring-your-own only (hosted credits pay for images,
 * see lib/ai-hosted.js), so there is nothing to charge here; the per-route rate limits in server.js
 * still count presses.
 *
 * ⚠️ A SLOW MODEL WAITS; IT IS NOT SENT DOWN THE OLD PATH. Generation runs as a background job
 * the editor polls (dispatch, async: true), so a long wait costs nothing but time, and the planned
 * layout is far better than the one-shot answer. Until 2026-12 a plan or fill that ran past a
 * short cap (60 s / 90 s) was thrown away for the old single prompt, which meant the slowest models
 * always got the worst layout, and often later. Now plan and fill get long caps (planMs, fillMs). A
 * plan that still times out, for a sign type we recognise, is replaced by that type's starter grid
 * and filled; otherwise, and for a fill that times out, the press ends with "took too long". The
 * one-shot prompt (oneShotMs) is kept only for a model that ANSWERS but cannot follow the planned
 * format (junk). Ceiling for a press: planMs + fillMs, plus oneShotMs only after junk (about 10
 * minutes). The review only runs after a fill that worked, with at least minReviewMs left. When the
 * person's request goes away (a cancel, or a synchronous caller's connection closing), the
 * in-flight upstream call is aborted and nothing more is sent. A synchronous caller (no async:
 * true) behind Cloudflare is cut at 100 s, so long generations should use async: true.
 *
 * These are the 1x numbers. generateSign multiplies every one of them by the workspace's "AI model
 * speed" (lib/ai-timeout, env AI_TIMEOUT_SCALE), so a 2x workspace gets 120 s to plan, 360 s for the
 * one-shot and an 11-minute ceiling. budgetFor() is that scaled copy.
 */
const LAYOUT_BUDGET = {
  planMs: 180000,       // pass 1: long, a slow model waits rather than falling back
  fillMs: 240000,       // pass 2: the biggest answer, so the longest cap
  oneShotMs: 180000,    // the old single prompt: only for a model that answers junk, never for a slow one
  critiqueMs: 45000,    // the optional review (only after a fill that worked, so never before a fallback)
  minReviewMs: 45000,   // the review only starts with at least this much of the press left
};

/** LAYOUT_BUDGET scaled for this workspace's "AI model speed" (read on every press). */
function budgetFor(workspaceId) {
  return aiTimeout.scaleBudget(LAYOUT_BUDGET, workspaceId);
}

/** Canvas, orientation and viewing distance for a generate-* request: the request, then the workspace. */
function layoutContextFor(req, target, imagesAvailable, overrides = {}) {
  const b = { ...(req.body || {}), ...overrides };
  let distance = Number(b.viewing_distance_m) || null;
  let diagonal = Number(b.screen_diagonal_in) || null;
  if (!distance || !diagonal) {
    try {
      const a = db.prepare('SELECT viewing_distance_m, screen_diagonal_in FROM a11y_settings WHERE workspace_id = ?').get(req.workspaceId);
      if (a) { distance = distance || Number(a.viewing_distance_m) || null; diagonal = diagonal || Number(a.screen_diagonal_in) || null; }
    } catch { /* no a11y table in a test fixture: defaults */ }
  }
  // The Designer canvas is always 1920x1080 (designer.js), whatever the request says.
  const design = target === 'design';
  return aiLayout.layoutContext({
    width: design ? 1920 : Number(b.width) || null,
    height: design ? 1080 : Number(b.height) || null,
    viewingDistanceM: distance, screenDiagonalIn: diagonal, target, imagesAvailable,
  });
}

/** Settings > AI "Review layouts with a second AI pass" (default off). */
function layoutReviewOn(workspaceId) {
  try {
    const r = db.prepare('SELECT layout_review FROM ai_settings WHERE workspace_id = ?').get(workspaceId);
    return !!(r && r.layout_review);
  } catch { return false; }
}

/** An AbortSignal that fires when the person's request goes away before we answered. */
function clientGone(res) {
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  return ac.signal;
}

/*
 * ============ background generation (lib/ai-jobs.js) ============
 *
 * Every generate-* route below is split in two: the quick checks that answer at once (who may, is
 * there a prompt, is an endpoint configured), then `work(job)`, the long part. `work` resolves to
 * { status, body } (the exact answer the route always gave) or { aborted: true } (nobody to answer).
 *
 * Without `async`, dispatch() runs `work` inside the request, exactly as before: a client that goes
 * away aborts it (clientGone), and the parts and progress hooks do nothing.
 *
 * With `async: true` in the body (or ?async=1), dispatch() creates a job row, answers 202 {job_id}
 * and runs `work` in the background with the JOB's AbortController: a client that goes away does
 * NOT stop it; only DELETE /api/ai/jobs/:id does. The per-route rate limits in server.js still count
 * every press, and at most aiJobs.MAX_ACTIVE_PER_WORKSPACE run per workspace (429 beyond).
 */
const NO_JOB = Object.freeze({ progress() {}, part() { return null; }, asset() { return null; } });

function wantsAsync(req) {
  const q = req.query && req.query.async;
  return (req.body && req.body.async === true) || q === '1' || q === 'true';
}

async function dispatch(req, res, kind, work) {
  if (!wantsAsync(req)) {
    const out = await work({ ...NO_JOB, signal: clientGone(res) });
    if (!out || out.aborted) return; // nobody is waiting for the answer
    return res.status(out.status || 200).json(out.body);
  }
  let id;
  try {
    id = aiJobs.create({ workspaceId: req.workspaceId, userId: req.user && req.user.id, kind });
  } catch (e) {
    if (e instanceof aiJobs.JobError) return res.status(e.status).json({ error: e.message, code: e.code });
    throw e;
  }
  res.status(202).json({ job_id: id, status: 'queued' });
  // Detached: run() never rejects, and the catch is the belt to that brace (an unhandled rejection ends the server).
  setImmediate(() => { aiJobs.run(id, work).catch((e) => console.error('[ai] background job failed to run:', e && e.message)); });
}

/** generateSign's stage reports, as job progress and (for the grid) a part of the live build. */
const signReporter = (job) => (r) => {
  job.progress({ stage: r.stage });
  if (r.grid) job.part({ type: 'grid', regions: r.grid });
};

/* The public address of a library file, as the editor builds it (frontend contentUrl). */
const contentFileUrl = (content) => (content && content.filepath ? `/uploads/content/${encodeURIComponent(content.filepath)}` : null);

/*
 * GET /api/ai/jobs/:id[?since=N] (editor+): status, progress, the parts after `since`, and the
 * result (done) or the error (failed / cancelled). Another workspace's job is a 404, like one that
 * does not exist. On a scale-out replica the job lives in the PRIMARY's database (the POST that
 * created it was forwarded there), so the read is forwarded too.
 */
router.get('/jobs/:id', (req, res) => {
  if (!canEdit(req)) return res.status(403).json({ error: 'Editor access required' });
  if (req.workspace && replicaProxy.isCopiedWorkspace(req.workspace)) return replicaProxy.proxyToPrimary(req, res, config);
  const row = aiJobs.getRow(req.params.id, req.workspaceId);
  if (!row) return res.status(404).json({ error: 'Job not found' });
  // Somebody is still waiting: a design or slide nobody polls is cancelled (lib/ai-jobs.js).
  aiJobs.touchPolled(row.id);
  res.set('Cache-Control', 'no-store');
  res.json(aiJobs.view(row, req.query && req.query.since));
});

/* GET /api/ai/jobs/:id/assets/:assetId (editor+): one generated picture of a job, as bytes. */
router.get('/jobs/:id/assets/:assetId', (req, res) => {
  if (!canEdit(req)) return res.status(403).json({ error: 'Editor access required' });
  if (req.workspace && replicaProxy.isCopiedWorkspace(req.workspace)) return replicaProxy.proxyToPrimary(req, res, config);
  const a = aiJobs.getAsset(req.params.id, req.params.assetId, req.workspaceId);
  let bytes = null;
  // The path comes from validated, server-made ids only (lib/ai-jobs.js getAsset).
  if (a) { try { bytes = require('fs').readFileSync(a.file); } catch { bytes = null; } }
  if (!bytes) return res.status(404).json({ error: 'Not found' });
  aiJobs.touchPolled(req.params.id);
  res.set('Content-Type', a.mime);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', 'private, no-store');
  res.set('Content-Security-Policy', "default-src 'none'");
  res.send(bytes);
});

/* DELETE /api/ai/jobs/:id (editor+): cancel. A finished job stays as it finished. */
router.delete('/jobs/:id', (req, res) => {
  if (!canEdit(req)) return res.status(403).json({ error: 'Editor access required' });
  const row = aiJobs.cancel(req.params.id, req.workspaceId);
  if (!row) return res.status(404).json({ error: 'Job not found' });
  if (row.status === 'cancelled') logActivity(req.user.id, 'ai_job_cancelled', `${row.kind} generation cancelled`, null, getClientIp(req), req.workspaceId);
  res.json({ id: row.id, status: row.status });
});

/**
 * Generate a sign: planned first, the one-shot prompt as the fallback.
 *
 *   oneShotSystem   the route's existing single prompt
 *   acceptOneShot   (parsed) => true when the route's own normalizer keeps something of it
 *
 * Returns one of:
 *   { layout, lint, archetype, reviewed, dropped }   planned, ready for toDesign / toSlide
 *   { oneShot: parsed }                              a one-shot answer for the route's normalizer
 *   { error, status, code?, timeout?, aborted? }     a failure to report (aborted: nobody is listening)
 */
async function generateSign({ workspaceId, prompt, ctx, signal, oneShotSystem, acceptOneShot, report = () => {} }) {
  const B = budgetFor(workspaceId);
  const deadline = Date.now() + B.planMs + B.fillMs + B.oneShotMs;
  const left = () => deadline - Date.now();
  // Each pass has a fixed cap that fits in the ceiling by construction: plan and fill can use at most
  // planMs + fillMs, which leaves the one-shot its whole oneShotMs.
  const ask = (system, user, capMs) => askModelForJson({ workspaceId, system, user, timeoutMs: capMs, signal });
  const oneShot = async () => {
    report({ stage: 'fallback' });
    const out = await ask(oneShotSystem, prompt, B.oneShotMs);
    if (out.timeout) return { ...out, error: 'The AI endpoint took too long to answer. Try again, or use a faster model.' };
    return out.error ? out : { oneShot: out.parsed };
  };
  // A finished answer in THIS route's schema, with something left after its normalizer.
  const usable = (p) => !!p && aiLayout.looksOneShot(p, ctx.target) && acceptOneShot(p);
  const fatal = (o) => !!(o.aborted || (o.error && !o.junk && !o.timeout));
  const archetype = aiLayout.detectArchetype(prompt, ctx);

  const tooSlow = { error: 'The AI endpoint took too long to answer. Try again, raise "AI model speed" in the AI settings, or use a faster model.', timeout: true };
  report({ stage: 'planning' });
  const p1 = await ask(aiLayout.planPrompt(ctx, archetype), prompt, B.planMs);
  if (fatal(p1)) return p1;
  if (usable(p1.parsed)) return { oneShot: p1.parsed };
  // A plan that times out is a slow model, not a confused one: the old prompt would be slower still.
  // A recognised sign type goes on with its starter grid; anything else ends here.
  if (p1.timeout && !archetype) return tooSlow;
  let plan = !p1.timeout && p1.parsed ? aiLayout.normalizePlan(p1.parsed) : null;
  // A junk plan for a recognised sign type still has a good grid to fill: the starter one.
  if (!plan && archetype) plan = aiLayout.normalizePlan(archetype.grid);
  if (!plan) return oneShot();

  // The live build's first picture: the region grid, as faint outlines (background jobs only).
  report({ stage: 'filling', grid: aiLayout.regionRects(plan, ctx).map(({ id, x, y, w, h }) => ({ id, x, y, w, h })) });
  const p2 = await ask(aiLayout.fillPrompt(ctx, plan), prompt, B.fillMs);
  if (fatal(p2)) return p2;
  if (p2.timeout) return tooSlow;
  if (usable(p2.parsed)) return { oneShot: p2.parsed };
  const fill = p2.parsed ? aiLayout.normalizeFill(p2.parsed, plan, ctx) : null;
  if (!fill) return oneShot();

  let out = aiLayout.settle(plan, fill, ctx);
  let reviewed = false;
  // Optional critique: edits words, sizes and colours only; the layout is settled again after.
  if (layoutReviewOn(workspaceId) && left() >= B.minReviewMs) {
    report({ stage: 'reviewing' });
    const p3 = await ask(aiLayout.critiquePrompt(), JSON.stringify(aiLayout.critiqueView(out.layout, out.lint, ctx)), Math.min(B.critiqueMs, left()));
    if (p3.aborted) return p3;
    if (p3.parsed) {
      const c = aiLayout.applyCritique(out.fill, p3.parsed);
      if (c.applied) {
        const dropped = out.dropped;
        out = aiLayout.settle(plan, c.fill, ctx);
        out.dropped = [...dropped, ...out.dropped];
      }
      reviewed = true;
    }
    // A failed or slow critique costs nothing: the settled layout above stands.
  }
  return { layout: out.layout, lint: out.lint, dropped: out.dropped, archetype, reviewed };
}

/* What the editor is told about a planned layout. Extra key: older editors ignore it. */
function layoutSummary(planned) {
  const notes = [];
  const small = new Set(planned.lint.issues.filter((i) => i.code === 'too_small').map((i) => i.id)).size;
  const cut = new Set(planned.lint.issues.filter((i) => i.code === 'text_cut').map((i) => i.id)).size;
  const dropped = (planned.dropped || []).length;
  if (small) notes.push(`${small} text element${small === 1 ? '' : 's'} may be too small to read from the viewing distance.`);
  if (cut) notes.push(`${cut} text element${cut === 1 ? ' was' : 's were'} shortened to fit.`);
  if (dropped) notes.push(`${dropped} element${dropped === 1 ? ' was' : 's were'} left out for lack of room.`);
  return {
    planned: true,
    archetype: planned.archetype ? planned.archetype.id : null,
    regions: planned.layout.regions.length,
    reviewed: !!planned.reviewed,
    fixes: planned.lint.fixed,
    dropped,
    notes,
  };
}

/*
 * POST /api/ai/generate-slide — editor+; a whole slide from a sentence.
 *
 * Returns a slide CONFIG ({template, fields}) ready to drop onto the editor's canvas, not HTML and
 * not a widget. The caller decides whether that replaces the current slide or becomes a new one —
 * this route has no opinion about the deck, which keeps it usable for both.
 */
router.post('/generate-slide', async (req, res) => {
  if (!canEdit(req)) return res.status(403).json({ error: 'Editor access required' });
  const prompt = String(req.body && req.body.prompt || '').trim().slice(0, 500);
  if (!prompt) return res.status(400).json({ error: 'Prompt required' });

  const ctx = layoutContextFor(req, 'slide', false);
  return dispatch(req, res, 'slide', (job) => slideWork(req, prompt, ctx, job));
});

/*
 * POST /api/ai/refine-slide — editor+; change the slide on the canvas (#1342). Body: { prompt, slide: {template, fields}, history?, selected?,
 * width, height }. Answers with a list of changes for the editor to apply (lib/ai-refine.js), not with a slide. Nothing is stored.
 */
router.post('/refine-slide', async (req, res) => {
  if (!canEdit(req)) return res.status(403).json({ error: 'Editor access required' });
  const b = req.body || {}, prompt = String(b.prompt || '').trim().slice(0, 500);
  if (!prompt) return res.status(400).json({ error: 'Prompt required' });
  const now = aiRefine.view(b.slide);
  if (!now.elements.length) return res.status(400).json({ error: 'There is nothing on this slide to change yet.', field: 'slide' });
  const ctx = layoutContextFor(req, 'slide', false);
  return dispatch(req, res, 'slide', async (job) => {
    job.progress({ stage: 'filling' });
    const out = await askModelForJson({
      workspaceId: req.workspaceId, system: aiRefine.systemPrompt(ctx), user: aiRefine.userPrompt(b.slide, prompt, b.history, b.selected),
      timeoutMs: budgetFor(req.workspaceId).oneShotMs, signal: job.signal,
    });
    if (out.aborted) return { aborted: true };
    // Never 502: Cloudflare replaces a 502 body (see UPSTREAM_STATUS).
    if (out.error) return { status: out.status && out.status !== 502 ? out.status : UPSTREAM_STATUS, body: { error: out.error, ...(out.code ? { code: out.code } : {}) } };
    const changes = aiRefine.normalize(out.parsed, b.slide);
    if (!changes.count) return { status: UPSTREAM_STATUS, body: { error: changes.notes[0] || 'The AI changed nothing. Try saying it differently.' } };
    logActivity(req.user.id, 'ai_refine_slide', `Changed a slide with AI (${changes.count} changes)`, null, getClientIp(req), req.workspaceId);
    return { status: 200, body: changes };
  });
});

/**
 * The words and shapes of a slide from a prompt, laid out by the planner (generateSign): what
 * /generate-slide answers with, and what /generate-layered puts over its background for a
 * recognised sign type. Resolves { aborted } | { fail: {status, body} } | { template, fields, settled, layoutInfo }.
 */
async function plannedSlide(req, prompt, ctx, job) {
  /*
   * Planned first (lib/ai-layout.js): the model plans a grid and fills it by role, our code places
   * everything. A plan or fill the model cannot follow (junk) falls back to the one-shot prompt; a
   * slow one is waited for (see LAYOUT_BUDGET).
   */
  const planned = await generateSign({
    workspaceId: req.workspaceId, prompt, ctx, signal: job.signal,
    oneShotSystem: slideSystemPrompt(ctx),
    acceptOneShot: (p) => Object.values(normalizeSlideSpec(p).fields).some((v) => String(v || '').trim()),
    report: signReporter(job),
  });
  if (planned.aborted) return { aborted: true }; // nobody is waiting for the answer
  // Never 502: Cloudflare replaces a 502 body, and the reason is the point (see UPSTREAM_STATUS).
  if (planned.error) return { fail: { status: planned.status && planned.status !== 502 ? planned.status : UPSTREAM_STATUS, body: { error: planned.error, ...(planned.code ? { code: planned.code } : {}) } } };

  let spec;
  let layoutInfo = { planned: false };
  if (planned.layout) {
    spec = aiLayout.toSlide(planned.layout);
    layoutInfo = layoutSummary(planned);
  } else {
    spec = normalizeSlideSpec(planned.oneShot);
  }
  /*
   * ⚠️ COUNT WORDS, NOT ELEMENTS. A model that answers entirely in `image` elements has every one
   * of them demoted to `body` (an image needs a content_id no model can know), leaving text
   * elements with nothing to say — which passed an element-count check as a success and put a
   * blank stage in front of somebody who had just been told "Generated 2 elements".
   */
  const withWords = Object.values(spec.fields).filter((v) => String(v || '').trim()).length;
  if (!spec.template.elements.length || !withWords) {
    return { fail: { status: UPSTREAM_STATUS, body: { error: 'AI returned an empty slide. Try a more specific prompt.' } } };
  }

  /*
   * ⚠️ RUN IT THROUGH THE RENDERER'S OWN NORMALIZER BEFORE ANSWERING. normalizeSlideSpec is a first
   * pass over model output; normalizeSlide is what every render and every save goes through, and it
   * is total by contract. Answering with something the editor would accept but the renderer would
   * reject is a slide that looks fine until it reaches a screen.
   */
  const settled = SLIDE_RENDER.normalizeSlide(spec);

  /*
   * ⚠️ ANSWER WITH WHAT THE RENDERER SETTLED ON — NOT WITH THE FIRST PASS.
   *
   * The two normalizers disagree on the edges: this file's hex() accepts 3-8 hex digits while the
   * renderer's color() accepts 3 or 6, so an #RRGGBBAA from a model survives here, is accepted by
   * the editor, previews correctly in a browser that understands 8-digit hex — and renders BLACK on
   * the wall. Returning spec.template made normalizeSlide a formality whose verdict was discarded,
   * which is precisely the "the editor would accept this and the renderer will render this are
   * different claims" failure this route claims to prevent.
   */
  const template = {
    background: settled.background,
    elements: settled.elements.map((e) => ({
      slot: e.slot, kind: e.kind,
      box: { x: e.x, y: e.y, w: e.w, ...(e.h == null ? {} : { h: e.h }) },
      style: {
        color: e.style.color, size_cqw: e.style.size, weight: e.style.weight,
        align: e.style.align, opacity: e.style.opacity, radius_cqw: e.style.radius,
      },
      motion: e.motion,
    })),
  };
  /* Words only survive for slots the renderer kept. */
  const fields = {};
  for (const e of template.elements) {
    if (Object.prototype.hasOwnProperty.call(spec.fields, e.slot)) fields[e.slot] = spec.fields[e.slot];
  }

  return { template, fields, settled, layoutInfo };
}

/** The long part of /generate-slide (see dispatch). Resolves {status, body} or {aborted}. */
async function slideWork(req, prompt, ctx, job) {
  const r = await plannedSlide(req, prompt, ctx, job);
  if (r.aborted) return r;
  if (r.fail) return r.fail;
  const { template, fields, settled, layoutInfo } = r;
  // The live build: the finished words and shapes, so the stage can bring them in one by one.
  job.part({ type: 'elements', target: 'slide', template, fields });
  logActivity(req.user.id, 'ai_generate_slide',
    `Generated a slide from a prompt (${template.elements.length} elements)`, null, getClientIp(req), req.workspaceId);

  return { status: 200, body: { template, fields, elements: template.elements.length, settle_sec: SLIDE_RENDER.settleTime(settled), layout: layoutInfo } };
}

// POST /api/ai/generate-design — editor+; proxies the workspace's endpoint
/*
 * A generated image, turned into REAL LIBRARY CONTENT and handed back as a content_id.
 *
 * ⚠️ WHY THIS EXISTS SEPARATELY FROM /generate-slide. That route returns a LAYOUT — text, boxes,
 * colours — and deliberately refuses image elements, because a slide references pictures by
 * content_id and a model has no way to know a real one. An invented id renders as nothing at all,
 * which is worse than refusing.
 *
 * ⚠️ AND SEPARATELY FROM /generate-design, which hands its images back as an inline data: URL for
 * the Designer's own canvas. A slide cannot use that: it ships to a screen that must hold the file
 * on disk and play it with the WAN down, so the picture has to be a library item like any other.
 * That is the whole difference between a design tool and signage.
 *
 * So this bridges the two — generate, ingest through the SAME path an operator's upload takes
 * (sniffed, thumbnailed, digested, workspace-scoped), and return the id the slide document already
 * knows how to store in background_content_id.
 */

/* ============ generating one image and putting it in the library ============ */

/**
 * Generate an image, store it through the REAL ingest, and return the content row.
 *
 * ⚠️ ONE COPY, because the tmp-file dance below is not incidental. The bytes are written as
 * `<uuid>.part` and handed to ingestUploadedFile so they are SNIFFED for their true type rather
 * than trusted: a generation endpoint that answers with HTML, or with a PNG that is really
 * something else, has to be refused here exactly as an operator's upload would be. A second
 * hand-rolled copy of this in the layered route would be the obvious place for that check to
 * quietly not exist.
 *
 * Throws with the upstream's own words. Callers translate that into a status — see UPSTREAM_STATUS
 * for why it is not 502.
 */
async function generateAndIngest({ row, prompt, width, height, name, userId, workspaceId, transform, produce, signal = null }) {
  /*
   * `produce` lets the HOSTED path (routes/ai-hosted.js) supply the bytes from a platform provider
   * while reusing every step below — the same sniff, ingest and content row an upload gets — so a
   * credit-paid image is an ordinary library item and no second copy of this dance exists.
   */
  const dataUrl = produce ? await produce() : await generateImage({
    provider: row.image_provider,
    baseUrl: row.image_base_url.replace(/\/+$/, ''),
    apiKey: imageKeyFor(row),
    model: row.image_model,
    prompt,
    width,
    height,
    timeoutMs: aiTimeout.scaled(180000, workspaceId),
    privateHosts: privateAi.privateHostsFor(workspaceId),
    workspaceId,
    // The person's request going away aborts a paid image nobody will receive (lib/image-gen).
    signal,
    logBody: privateAi.upstreamBodyLoggable(workspaceId, row, row.image_base_url),
  });
  if (!dataUrl || dataUrl.indexOf('base64,') < 0) throw new Error('The image endpoint returned no image.');

  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf('base64,') + 7), 'base64');
  const tmpName = `${uuidv4()}.part`;
  const tmpPath = path.join(config.contentDir, tmpName);
  fs.mkdirSync(config.contentDir, { recursive: true });
  fs.writeFileSync(tmpPath, bytes);

  /*
   * A hook for work that has to happen on the BYTES before they become library content — the
   * layered route keys the backdrop out here. It returns whatever it wants the caller to know, and
   * may rewrite the file in place; if it refuses, nothing is ingested and the tmp file is removed.
   */
  let extra = null;
  if (typeof transform === 'function') {
    try {
      extra = await transform(tmpPath);
    } catch (e) {
      try { fs.unlinkSync(tmpPath); } catch (e2) { /* already gone */ }
      throw e;
    }
    if (extra && extra.reject) {
      try { fs.unlinkSync(tmpPath); } catch (e2) { /* already gone */ }
      const err = new Error(extra.reject);
      err.rejected = true;
      throw err;
    }
  }

  let content;
  try {
    content = await ingestUploadedFile({
      file: { path: tmpPath, originalname: name, size: fs.statSync(tmpPath).size },
      userId,
      workspaceId,
    });
  } catch (e) {
    try { fs.unlinkSync(tmpPath); } catch (e2) { /* finalizeUpload may already have removed it */ }
    if (e && e.name === 'StorageWriteError') e.discard();
    throw e;
  }
  return { content, extra };
}

router.post('/generate-background', async (req, res) => {
  // Before anything else: it spends the workspace's image provider and saves a file to its library.
  if (!canEdit(req)) return res.status(403).json({ error: 'Editor access required' });
  const prompt = String(req.body && req.body.prompt || '').trim().slice(0, 500);
  if (!prompt) return res.status(400).json({ error: 'Prompt required' });

  const row = db.prepare('SELECT base_url, api_key_enc, image_base_url, image_model, image_provider, image_api_key_enc FROM ai_settings WHERE workspace_id = ?').get(req.workspaceId);
  const imgBase = row && row.image_base_url ? row.image_base_url.replace(/\/+$/, '') : '';
  if (!imgBase || !row.image_provider) {
    return res.status(400).json({ error: 'No image endpoint configured for this workspace.' });
  }
  if (!endpointAllowed(imgBase, req.workspaceId)) return res.status(400).json({ error: 'Image endpoint URL not allowed.' });
  const pol = await privateAi.policyCheck(req.workspaceId, [imgBase]);
  if (pol) return res.status(pol.status).json({ error: pol.error, code: pol.code });

  let content;
  try {
    ({ content } = await generateAndIngest({
      row,
      prompt,
      /*
       * The DECK'S shape, not a fixed 16:9 — a portrait deck given a landscape background crops to
       * a centre band. Clamped, because these numbers pick an aspect ratio at the provider and a
       * hostile pair should not turn into an absurd request.
       */
      width: clampN(req.body && req.body.width, 256, 4096, 1792),
      height: clampN(req.body && req.body.height, 256, 4096, 1024),
      name: `ai-background-${prompt.slice(0, 40).replace(/[^a-zA-Z0-9 _-]/g, '').trim() || 'slide'}.png`,
      userId: req.user.id,
      workspaceId: req.workspaceId,
    }));
  } catch (e) {
    /*
     * ⚠️ 502 IS NOT USABLE HERE — CLOUDFLARE REPLACES THE BODY. A 502 from the origin is rendered
     * as Cloudflare's own error page, so the operator sees "request failed" while the server is
     * answering in 0.1s with the exact reason (measured: xAI's "Argument not supported: size"
     * reached the origin and never reached the browser). The upstream failed, but 502 is the one
     * status that guarantees nobody finds out why, so this reports 400 with the reason intact.
     */
    // Scrubbed: an older saved row can still carry user:password@ in image_base_url.
    const why = scrubSecrets(String(e && e.message || e)).slice(0, 200);
    // An upstream image failure was already logged (scrubbed, body-gated) by lib/image-gen.
    if (!(e && e.upstreamLogged)) console.warn('[ai] background generation failed:', why);
    return res.status(400).json({ error: 'Image generation failed: ' + why });
  }

  logActivity(req.user.id, 'ai_background_generated', prompt.slice(0, 120), null, getClientIp(req), req.workspaceId);
  res.json({ content_id: content.id, filename: content.filename, width: content.width, height: content.height });
});


/* ============ layered slides: a background plus cut-out objects that animate ============ */

/*
 * ⚠️ THE BACKDROP INSTRUCTION IS WRITTEN BY THE SERVER, NOT BY THE MODEL.
 *
 * The whole feature rests on each object arriving on a flat, uniform backdrop, because that is what
 * lib/image-key.js removes. Left to describe an object freely a model writes "a pumpkin on a wooden
 * table in soft autumn light" — which is a better picture and completely unusable, since keying it
 * takes the table, the light and half the pumpkin. So the model supplies the SUBJECT and this
 * supplies the staging, every time, in words measured against real output.
 */
const CHROMA = Object.freeze({
  green:   { rgb: '#0BC314', words: 'a perfectly flat uniform chroma-key green (#0BC314)' },
  magenta: { rgb: '#FF00FF', words: 'a perfectly flat uniform chroma-key magenta (#FF00FF)' },
  blue:    { rgb: '#0047FF', words: 'a perfectly flat uniform chroma-key blue (#0047FF)' },
});

/*
 * ⚠️ THE WORDS ARE QUOTED, ALONE ON THEIR OWN LINE, AND REPEATED.
 *
 * Image models misspell. That is the whole risk of this feature — a headline is the largest thing
 * on the slide and a wrong one is worse than a plain font would ever have been. Nothing here can
 * guarantee the spelling, so the prompt does the only things that measurably help: it states the
 * string once, exactly, in quotes, and says that nothing else may appear. Everything about HOW it
 * looks is kept in a separate clause so the two cannot blur together and turn a style word into
 * something the model tries to write.
 */
function letteringPrompt(words, style, backdrop) {
  const c = CHROMA[backdrop] || CHROMA.green;
  return `The words "${words}" written as display lettering, and NOTHING else. `
    + `Spell it exactly: "${words}". No other words, no extra letters, no signature, no watermark. `
    + `Style: ${style}. `
    + `The lettering fills the frame, isolated on ${c.words} background. `
    + 'No shadow on the background, no gradient, no vignette, no border, no frame.';
}

function objectPrompt(subject, backdrop) {
  const c = CHROMA[backdrop] || CHROMA.green;
  return `${subject}. A single subject, centred, complete and not cropped, photographed straight on, `
    + `isolated on ${c.words} background. No shadow on the background, no gradient, no vignette, `
    + `no text, no border. Product cutout style.`;
}

/*
 * ⚠️ A CAP, AND IT IS ABOUT MONEY. Each object is a separate call to an image endpoint the operator
 * pays for, on top of the background — so this route costs (objects + 1) generations per press,
 * and a request for "twelve leaves" would quietly spend twelve times what the operator expected.
 * Four is enough for the compositions this is for and keeps the worst case legible.
 */
const MAX_OBJECTS = 4;

/*
 * ⚠️ REFUSAL THRESHOLDS, because a bad cut-out still looks like a cut-out.
 *
 * spread  — how far the backdrop's border pixels wander from its median. A flat backdrop measures
 *           low single digits; real output that drifted into a gradient measured far above this,
 *           and keying a gradient leaves a torn edge or a ghost of the backdrop still attached.
 * opaque  — a value near 1 means the key removed nothing, i.e. the generator ignored the backdrop
 *           instruction entirely and the "cut-out" is a rectangular photo with its scene intact.
 *           Laid onto a slide that reads as a broken image rather than a missing one.
 */
/*
 * ⚠️ WHERE THE WORDS GO, AND IT IS ENFORCED RATHER THAN REQUESTED.
 *
 * The plan prompt asks the model to keep objects clear of the headline. Measured against real
 * output it does not: a run that produced a perfectly good background, leaf and cup also dropped a
 * pair of mittens directly under "20% OFF". Asking is the right thing to do — a model that
 * cooperates gives a better composition than one that is corrected — but it cannot be the only
 * thing, because the failure lands on somebody's wall and reads as a broken slide.
 */
const TEXT_ZONE = Object.freeze({ x: 4, y: 20, w: 62, h: 56 });

/**
 * How large the subhead can be set, given how much of it there is.
 *
 * ⚠️ BECAUSE THE MODEL IGNORES THE LENGTH IT IS ASKED FOR. The plan prompt says at most 40
 * characters; a real run answered with 48 ("Autumn Sale - Warm up your home with rustic charm"),
 * which at a fixed 4.5cqw wrapped to three lines and ran out of the bottom of the text band and
 * over the objects. Asking is still worth doing, but the geometry cannot depend on the answer.
 *
 * Scaling the type to the copy is what a person would do, needs no measurement, and degrades
 * gracefully: a long subhead gets smaller rather than getting clipped or colliding.
 */
function subheadSize(text) {
  const n = text.length;
  if (n <= 32) return 4.5;
  if (n <= 56) return 3.6;
  return 3;
}

/** Push an object clear of the text band, if it would sit inside it. */
function placeClear(box) {
  const overlaps = box.x < TEXT_ZONE.x + TEXT_ZONE.w && box.x + box.w > TEXT_ZONE.x
    && box.y < TEXT_ZONE.y + TEXT_ZONE.h && box.y + box.h > TEXT_ZONE.y;
  if (!overlaps) return box;
  /*
   * Moved sideways rather than shrunk or dropped: the model chose a vertical position that suits
   * the composition, and an object scaled down to fit a gap looks like a mistake in a way that the
   * same object further right does not. Clamped so a wide object still lands on the slide.
   */
  const x = Math.min(100 - box.w, TEXT_ZONE.x + TEXT_ZONE.w + 2);
  return { ...box, x: Math.max(0, x) };
}

const MAX_BACKDROP_SPREAD = 70;
const MAX_OPAQUE = 0.985;

function layeredSystemPrompt(maxObjects, ctx) {
  return 'You plan a digital-signage slide as SEPARATE LAYERS so each part can animate on its own.\n'
    + (ctx ? aiLayout.canvasLine(ctx) + '\n' : '')
    + 'Answer with ONE JSON object and nothing else:\n'
    + '{"background_prompt":"...","headline":"...","subhead":"...",'
    + '"lettering":{"style":"...","backdrop":"green|magenta|blue"},'
    + '"objects":[{"subject":"...","backdrop":"green|magenta|blue","x":N,"y":N,"w":N,"h":N,'
    + '"animation":"fade|slideL|slideR|slideU|slideD|zoom|wipe","delay":N}]}\n'
    + '\n'
    + `Rules. At most ${maxObjects} objects. x, y, w and h are PERCENTAGES of the slide, 0-100; `
    + 'objects must not cover the middle-left area where the headline sits. '
    + 'delay is seconds, 0-2, and each object should differ so they arrive in sequence. '
    + 'headline is at most 14 characters and subhead at most 40, because both are set large '
    + 'over a photograph and a long one wraps into the other. '
    + '\n'
    + 'subject names ONE physical thing with no setting and no background — "a ripe orange pumpkin '
    + 'with a curled stem", never "a pumpkin on a table". The background is described separately '
    + 'and must contain NO text and none of the objects.\n'
    + '\n'
    + 'lettering.style describes HOW the headline should be painted - "thick red brush script with '
    + 'rough dry-brush edges", "condensed gold serif with a subtle shadow" - and never says what it '
    + 'says; the words come from headline. Choose a style that suits the scene.\n'
    + '\n'
    + 'backdrop is the screen colour the object will be photographed against and then removed from, '
    + 'so it MUST NOT be a colour that appears in the object itself: choose magenta for green or '
    + 'blue subjects, green for red, orange, pink or purple subjects, blue for yellow subjects.';
}

/**
 * POST /api/ai/generate-layered — editor+; a slide whose parts are separate, animatable images.
 *
 * This is the thing the designer could never do and no other signage product does: the operator
 * describes a scene, and gets back a background plus individually cut-out objects, each its own
 * element with its own entrance — rather than one flat picture with text on top.
 */
router.post('/generate-layered', async (req, res) => {
  if (!canEdit(req)) return res.status(403).json({ error: 'Editor access required' });
  const prompt = String(req.body && req.body.prompt || '').trim().slice(0, 500);
  if (!prompt) return res.status(400).json({ error: 'Prompt required' });

  const row = db.prepare('SELECT base_url, api_key_enc, image_base_url, image_model, image_provider, image_api_key_enc FROM ai_settings WHERE workspace_id = ?').get(req.workspaceId);
  if (!row || !row.image_base_url || !row.image_provider) {
    return res.status(400).json({ error: 'No image endpoint configured for this workspace.' });
  }
  if (!endpointAllowed(row.image_base_url, req.workspaceId)) return res.status(400).json({ error: 'Image endpoint URL not allowed.' });
  const pol = await privateAi.policyCheck(req.workspaceId, [row.image_base_url]);
  if (pol) return res.status(pol.status).json({ error: pol.error, code: pol.code });

  return dispatch(req, res, 'layered', (job) => layeredWork(req, prompt, row, job));
});

/**
 * /generate-layered for a sign type the planner recognises (a scoreboard, menu, schedule, stats
 * board, countdown...): the words laid out by the same planner as /generate-slide, over a generated
 * background picture. No cut-out objects and no painted lettering: the layout already fills the
 * screen, and every value has to stay an editable text element (a painted "48" cannot be updated).
 * A failed background still returns the slide, on its own colour, with a note.
 */
async function layeredSignWork(req, prompt, row, job, W, H, archetype) {
  const gone = job.signal;
  const ctx = layoutContextFor(req, 'slide', false,
    { width: Math.round(W * 1080 / Math.min(W, H)), height: Math.round(H * 1080 / Math.min(W, H)) });
  const r = await plannedSlide(req, prompt, ctx, job);
  if (r.aborted) return r;
  if (r.fail) return r.fail;
  const notes = [...((r.layoutInfo && r.layoutInfo.notes) || [])];
  // The live build: the finished words and shapes first; the picture fills in behind them.
  job.part({ type: 'elements', target: 'slide', background_image: true, template: r.template, fields: r.fields });
  job.progress({ stage: 'images', done: 0, total: 1 });

  let backgroundId = null;
  try {
    const { content } = await generateAndIngest({
      row,
      // ⚠️ No frames or panels: a real run painted its own scoreboard frame behind the game clock,
      // which then fought the real panels laid over it. The layout draws every panel itself.
      prompt: `${prompt}. Only the backdrop for a ${archetype.label} sign: calm and low in detail so the text laid over it stays easy to read. No text, no words, no numbers, no lettering, and no frames, panels, boxes, borders, screens or ${archetype.label} graphics anywhere in the image.`,
      width: W, height: H,
      name: `ai-layer-bg-${prompt.slice(0, 32).replace(/[^a-zA-Z0-9 _-]/g, '').trim() || 'slide'}.png`,
      userId: req.user.id, workspaceId: req.workspaceId, signal: gone,
    });
    backgroundId = content.id;
    job.part({ type: 'image', key: 'background', content_id: content.id, url: contentFileUrl(content) });
  } catch (e) {
    if (gone.aborted) return { aborted: true };
    const why = scrubSecrets(String(e && e.message || e)).slice(0, 200);
    if (!(e && e.upstreamLogged)) console.warn('[ai] layered sign background failed:', why);
    notes.push(`The background picture could not be generated (${why.slice(0, 120)}), so the slide keeps its plain colour.`);
  }
  job.progress({ stage: 'images', done: 1, total: 1 });
  notes.push(`Laid out as a ${archetype.label}: every value is its own text element. Cut-out pictures and painted lettering are left out for this kind of sign.`);

  // Through the renderer's own normalizer, as everywhere else (see slideWork).
  const settled = SLIDE_RENDER.normalizeSlide({
    template: { ...r.template, ...(backgroundId ? { background_content_id: backgroundId, background_dim: 0.35 } : {}) },
    fields: r.fields,
  });
  logActivity(req.user.id, 'ai_layered_generated', `${prompt.slice(0, 90)} (${archetype.id} layout)`,
    null, getClientIp(req), req.workspaceId);
  return { status: 200, body: {
    template: {
      background: settled.background,
      background_content_id: settled.backgroundContentId,
      background_dim: settled.backgroundDim,
      elements: settled.elements.map((e) => ({
        slot: e.slot, kind: e.kind,
        box: { x: e.x, y: e.y, w: e.w, ...(e.h == null ? {} : { h: e.h }) },
        style: {
          color: e.style.color, font: e.style.font, size_cqw: e.style.size,
          weight: e.style.weight, align: e.style.align,
          radius_cqw: e.style.radius, opacity: e.style.opacity,
        },
        motion: e.motion,
      })),
    },
    fields: settled.fields,
    generated: 0,
    requested: 0,
    notes,
    layout: r.layoutInfo,
  } };
}

/** The long part of /generate-layered (see dispatch). Resolves {status, body} or {aborted}. */
async function layeredWork(req, prompt, row, job) {
  const want = clampN(req.body && req.body.objects, 1, MAX_OBJECTS, 3);
  const W = clampN(req.body && req.body.width, 256, 4096, 1792);
  const H = clampN(req.body && req.body.height, 256, 4096, 1024);
  /*
   * ⚠️ A SCOREBOARD IS NOT A POSTER. This route's own plan is a poster: a background, a few cut-out
   * pictures and exactly two words in a fixed corner (a headline and a subhead). Asked for a
   * scoreboard it gave two small text boxes over a nice background (a real report, 2026-12-06). A
   * prompt the planner recognises as a sign type goes through the same planner as /generate-slide
   * instead, with the generated background behind it.
   */
  const archetype = aiLayout.detectArchetype(prompt);
  if (archetype) return layeredSignWork(req, prompt, row, job, W, H, archetype);

  /*
   * ⚠️ CHECKED BEFORE EVERY PAID CALL, AND PASSED INTO EACH ONE. The image calls run one after
   * another and a proxy's 100 s cut usually lands in the middle of them; without this the server
   * kept generating (and paying for) every remaining layer for a request nobody was waiting on.
   * In a background job this is the job's own signal: only a cancel stops it, not a closed tab.
   */
  const gone = job.signal;
  job.progress({ stage: 'planning' });
  const plan = await askModelForJson({
    workspaceId: req.workspaceId,
    // Canvas, orientation and viewing distance, as the planned generators get them. This route keeps
    // its single plan call: its text is two fixed roles in a reserved zone, and every extra press
    // already costs up to six image generations.
    // W x H are image-generation pixels; the canvas the sign is read on is described at 1080 on its short side.
    system: layeredSystemPrompt(want, layoutContextFor(req, 'slide', false,
      { width: Math.round(W * 1080 / Math.min(W, H)), height: Math.round(H * 1080 / Math.min(W, H)) })),
    user: prompt,
    signal: gone,
  });
  if (plan.aborted) return { aborted: true }; // nobody is waiting: do not start the paid image calls
  if (plan.error) return { status: plan.status === 400 ? 400 : UPSTREAM_STATUS, body: { error: plan.error } };

  const p = plan.parsed && typeof plan.parsed === 'object' ? plan.parsed : {};
  const objects = (Array.isArray(p.objects) ? p.objects : []).slice(0, want)
    .filter((o) => o && typeof o.subject === 'string' && o.subject.trim());
  const bgPrompt = String(p.background_prompt || prompt).slice(0, 500);

  const ops = require('../lib/image-ops');
  const elements = [];
  const fields = {};
  const notes = [];

  /*
   * The live build: the composition as planned, before any picture exists. Each object is a box
   * that will fill when its image lands; the words are set in type for now (the lettering, when it
   * arrives, replaces the headline in place).
   */
  const previewHeadline = String(p.headline || '').slice(0, SLIDE_RENDER.MAX_FIELD_CHARS);
  const previewSubhead = String(p.subhead || '').slice(0, SLIDE_RENDER.MAX_FIELD_CHARS);
  const wantLetteringPreview = !!(previewHeadline && req.body && req.body.lettering !== false);
  const imagesTotal = 1 + objects.length + (wantLetteringPreview ? 1 : 0);
  let imagesDone = 0;
  const imageLanded = () => { imagesDone++; job.progress({ stage: 'images', done: imagesDone, total: imagesTotal }); };
  job.part({
    type: 'elements', target: 'slide', background_image: true,
    template: {
      background: '#101318', background_dim: 0.28,
      elements: [
        ...objects.map((o, i) => ({
          slot: `obj_${i}`, key: `obj_${i}`, kind: 'image', fit: 'contain',
          box: placeClear({ x: clampN(o.x, -20, 110, 60), y: clampN(o.y, -20, 110, 40), w: clampN(o.w, 5, 100, 30), h: clampN(o.h, 5, 100, 40) }),
        })),
        ...(previewHeadline ? [{ slot: 'headline', key: 'headline', kind: 'head', box: { x: 5, y: 24, w: 60 }, style: { color: '#FFFFFF', size_cqw: 10, weight: 900, align: 'left' } }] : []),
        ...(previewSubhead ? [{ slot: 'subhead', kind: 'body', box: { x: 5, y: 58, w: 56 }, style: { color: '#FFFFFF', size_cqw: subheadSize(previewSubhead), weight: 600, align: 'left' } }] : []),
      ],
    },
    fields: { ...(previewHeadline ? { headline: previewHeadline } : {}), ...(previewSubhead ? { subhead: previewSubhead } : {}) },
  });
  job.progress({ stage: 'images', done: 0, total: imagesTotal });

  /*
   * ⚠️ THE BACKGROUND FIRST, AND A FAILURE HERE IS FATAL WHILE AN OBJECT FAILURE IS NOT.
   * Losing one object costs a layer; losing the background costs the slide, and continuing would
   * hand back cut-outs floating on a flat colour that nobody asked for.
   */
  let backgroundId = null;
  try {
    const { content } = await generateAndIngest({
      row, prompt: `${bgPrompt}. No text, no words, no lettering anywhere in the image.`,
      width: W, height: H,
      name: `ai-layer-bg-${prompt.slice(0, 32).replace(/[^a-zA-Z0-9 _-]/g, '').trim() || 'slide'}.png`,
      userId: req.user.id, workspaceId: req.workspaceId, signal: gone,
    });
    backgroundId = content.id;
    job.part({ type: 'image', key: 'background', content_id: content.id, url: contentFileUrl(content) });
    imageLanded();
  } catch (e) {
    if (gone.aborted) return { aborted: true };
    // Scrubbed: an older saved row can still carry user:password@ in image_base_url.
    const why = scrubSecrets(String(e && e.message || e)).slice(0, 200);
    // An upstream image failure was already logged (scrubbed, body-gated) by lib/image-gen.
    if (!(e && e.upstreamLogged)) console.warn('[ai] layered background failed:', why);
    return { status: 400, body: { error: 'Background generation failed: ' + why } };
  }

  /*
   * ⚠️ SEQUENTIAL, NOT Promise.all. Each of these holds a full RGBA bitmap while it is keyed, and
   * the image worker runs one job at a time by design (see lib/image-ops) — firing four at once
   * would queue behind each other anyway while holding four decoded images in heap, on the small
   * hosts this product is expected to run on.
   */
  for (let i = 0; i < objects.length; i++) {
    if (gone.aborted) return { aborted: true };
    const o = objects[i];
    const backdrop = Object.prototype.hasOwnProperty.call(CHROMA, o.backdrop) ? o.backdrop : 'green';
    const subject = String(o.subject).slice(0, 300);
    let cut = null;
    let content = null;
    try {
      ({ content, extra: cut } = await generateAndIngest({
        row,
        prompt: objectPrompt(subject, backdrop),
        width: 1024, height: 1024,
        name: `ai-layer-${subject.slice(0, 32).replace(/[^a-zA-Z0-9 _-]/g, '').trim() || 'object'}.png`,
        userId: req.user.id, workspaceId: req.workspaceId, signal: gone,
        transform: async (tmpPath) => {
          const r = await ops.cutout(tmpPath, tmpPath, {});
          if (!r.written) return { reject: r.reason };
          if (r.spread > MAX_BACKDROP_SPREAD) {
            return { reject: `the generated backdrop was not flat (spread ${r.spread.toFixed(0)})` };
          }
          if (r.opaque > MAX_OPAQUE) {
            return { reject: 'the generated image had no backdrop to remove' };
          }
          return r;
        },
      }));
    } catch (e) {
      // One layer lost is a slide with fewer layers, which is still a slide. Reported, never silent.
      notes.push(`"${subject.slice(0, 60)}" was skipped: ${String(e && e.message || e).slice(0, 120)}`);
      job.part({ type: 'image', key: `obj_${i}`, failed: true });
      imageLanded();
      continue;
    }
    job.part({ type: 'image', key: `obj_${i}`, content_id: content.id, url: contentFileUrl(content) });
    imageLanded();

    elements.push({
      slot: `obj_${i}`,
      kind: 'image',
      content_id: content.id,
      box: placeClear({
        x: clampN(o.x, -20, 110, 60), y: clampN(o.y, -20, 110, 40),
        w: clampN(o.w, 5, 100, 30), h: clampN(o.h, 5, 100, 40),
      }),
      // ⚠️ contain, always. A cut-out cropped to fill its box is sliced through the object itself.
      fit: 'contain',
      motion: {
        animation: Object.prototype.hasOwnProperty.call(SLIDE_RENDER.ANIMATIONS, o.animation) ? o.animation : 'slideU',
        delay: clampN(o.delay, 0, 2, 0.4 + i * 0.25),
        duration: 0.7,
        easing: 'soft',
      },
      style: { opacity: 1 },
    });
  }

  // Text last, so it paints over the objects rather than under them.
  const headline = String(p.headline || '').slice(0, SLIDE_RENDER.MAX_FIELD_CHARS);
  const subhead = String(p.subhead || '').slice(0, SLIDE_RENDER.MAX_FIELD_CHARS);

  /*
   * ⚠️ THE HEADLINE AS PAINTED ARTWORK, WITH THE WORDS STILL KEPT AS A FIELD.
   *
   * This is the part a bundled font cannot do — brush script, dry-brush edges, the lettering that
   * makes a seasonal poster look designed rather than typeset. It goes through the same generate,
   * key and refuse path as an object, because it IS one: a picture on a flat backdrop.
   *
   * ⚠️ AND IT FALLS BACK TO REAL TYPE RATHER THAN FAILING. If the lettering cannot be generated, or
   * comes back on a backdrop that will not key, the slide gets an ordinary `head` element with the
   * same words — set in a bundled font, correctly spelled, on every panel. A missing headline is
   * not an acceptable outcome for a slide whose whole purpose is to say one thing.
   */
  if (gone.aborted) return { aborted: true };
  let letteringDone = false;
  const wantLettering = headline && req.body && req.body.lettering !== false;
  if (wantLettering) {
    const lp = (p.lettering && typeof p.lettering === 'object') ? p.lettering : {};
    const style = String(lp.style || 'bold condensed poster lettering with clean edges').slice(0, 200);
    const backdrop = Object.prototype.hasOwnProperty.call(CHROMA, lp.backdrop) ? lp.backdrop : 'green';
    try {
      const { content } = await generateAndIngest({
        row,
        prompt: letteringPrompt(headline, style, backdrop),
        // Wide and short: lettering is a banner, and a square frame wastes most of the pixels on
        // backdrop that is about to be thrown away.
        width: 1024, height: 512,
        name: `ai-lettering-${headline.slice(0, 32).replace(/[^a-zA-Z0-9 _-]/g, '').trim() || 'headline'}.png`,
        userId: req.user.id, workspaceId: req.workspaceId, signal: gone,
        transform: async (tmpPath) => {
          const r = await ops.cutout(tmpPath, tmpPath, {});
          if (!r.written) return { reject: r.reason };
          if (r.spread > MAX_BACKDROP_SPREAD) {
            return { reject: `the generated backdrop was not flat (spread ${r.spread.toFixed(0)})` };
          }
          if (r.opaque > MAX_OPAQUE) return { reject: 'the generated image had no backdrop to remove' };
          return r;
        },
      });
      elements.push({
        slot: 'headline', kind: 'lettering', content_id: content.id,
        box: { x: 5, y: 22, w: 58, h: 22 },
        motion: { animation: 'slideD', delay: 0.15, duration: 0.7, easing: 'soft' },
        style: { opacity: 1 },
      });
      fields.headline = headline;
      letteringDone = true;
      job.part({ type: 'image', key: 'headline', kind: 'lettering', content_id: content.id, url: contentFileUrl(content) });
      imageLanded();
      /*
       * ⚠️ SAID OUT LOUD, EVERY TIME. Nothing here can verify that the picture spells the headline
       * correctly, and a misspelled word set two feet tall is the worst thing this feature can
       * produce. The operator is the check, so they have to be told there is something to check.
       */
      notes.push(`The headline is generated lettering — check it reads "${headline}" before publishing.`);
    } catch (e) {
      notes.push(`Lettering fell back to type: ${String(e && e.message || e).slice(0, 120)}`);
      imageLanded();
    }
  }

  if (headline && !letteringDone) {
    elements.push({
      /*
       * ⚠️ WIDER AND SMALLER THAN IT LOOKS LIKE IT NEEDS TO BE. At 12cqw in a 52%-wide box, a
       * headline as short as "20% OFF" wraps to two lines and the second line lands on top of the
       * subhead below — measured, on a real run. Nothing server-side can measure text, so the box
       * has to be sized for the wrap that will happen rather than the one line that was intended.
       */
      slot: 'headline', kind: 'head', box: { x: 5, y: 24, w: 60 },
      style: { color: '#FFFFFF', size_cqw: 10, weight: 900, align: 'left' },
      motion: { animation: 'slideD', delay: 0.15, duration: 0.6, easing: 'soft' },
    });
    fields.headline = headline;
  }
  if (subhead) {
    elements.push({
      // Far enough below a two-line headline to clear it. See the headline's box.
      slot: 'subhead', kind: 'body', box: { x: 5, y: 58, w: 56 },
      style: { color: '#FFFFFF', size_cqw: subheadSize(subhead), weight: 600, align: 'left' },
      motion: { animation: 'wipe', delay: 0.5, duration: 0.7, easing: 'soft' },
    });
    fields.subhead = subhead;
  }

  const spec = {
    template: {
      background: '#101318',
      background_content_id: backgroundId,
      // A scrim by default: these backgrounds are photographic and the headline sits on top of one.
      background_dim: 0.28,
      elements,
    },
    fields,
  };

  /*
   * ⚠️ THROUGH THE RENDERER'S OWN NORMALIZER BEFORE ANSWERING, exactly as generate-slide does.
   * Anything this route builds that the renderer would reject is a slide that looks right in the
   * editor and is wrong on a screen.
   */
  const settled = SLIDE_RENDER.normalizeSlide(spec);

  logActivity(req.user.id, 'ai_layered_generated',
    `${prompt.slice(0, 90)} (${elements.filter((e) => e.kind === 'image').length} layers)`,
    null, getClientIp(req), req.workspaceId);

  return { status: 200, body: {
    template: {
      background: settled.background,
      background_content_id: settled.backgroundContentId,
      background_dim: settled.backgroundDim,
      elements: settled.elements.map((e, i) => ({
        slot: e.slot, kind: e.kind,
        box: { x: e.x, y: e.y, w: e.w, ...(e.h == null ? {} : { h: e.h }) },
        content_id: e.contentId,
        style: {
          color: e.style.color, font: e.style.font, size_cqw: e.style.size,
          weight: e.style.weight, align: e.style.align,
          radius_cqw: e.style.radius, opacity: e.style.opacity,
        },
        motion: e.motion,
        ...(e.cfg && e.cfg.fit ? { fit: e.cfg.fit } : {}),
      })),
    },
    fields: settled.fields,
    // What was asked for versus what arrived, so the editor can say so rather than quietly showing
    // fewer layers than the operator paid for.
    generated: elements.filter((e) => e.kind === 'image').length,
    requested: objects.length,
    notes,
  } };
}

router.post('/generate-design', async (req, res) => {
  if (!canEdit(req)) return res.status(403).json({ error: 'Editor access required' });
  const prompt = String(req.body && req.body.prompt || '').trim().slice(0, 500);
  if (!prompt) return res.status(400).json({ error: 'Prompt required' });

  const row = db.prepare('SELECT base_url, api_key_enc, model, image_base_url, image_model, image_provider, image_api_key_enc, provider_kind FROM ai_settings WHERE workspace_id = ?').get(req.workspaceId);
  if (!row || !row.base_url || !row.model) return res.status(400).json({ error: 'AI is not set up yet. A workspace admin can set it up in Settings > AI.' });
  if (!endpointAllowed(row.base_url, req.workspaceId)) return res.status(400).json({ error: 'Configured endpoint is not allowed.' });

  const imgBase = row.image_base_url ? row.image_base_url.replace(/\/+$/, '') : '';
  const imagesAvailable = !!(imgBase && row.image_provider && endpointAllowed(imgBase, req.workspaceId));
  const pol = await privateAi.policyCheck(req.workspaceId, [row.base_url, imagesAvailable ? imgBase : null]);
  if (pol) return res.status(pol.status).json({ error: pol.error, code: pol.code });
  const privateHosts = privateAi.privateHostsFor(req.workspaceId);
  const ctx = layoutContextFor(req, 'design', imagesAvailable);
  return dispatch(req, res, 'design', (job) => designWork(req, prompt, ctx, { row, imgBase, imagesAvailable, privateHosts }, job));
});

/** The long part of /generate-design (see dispatch). Resolves {status, body} or {aborted}. */
async function designWork(req, prompt, ctx, { row, imgBase, imagesAvailable, privateHosts }, job) {
  /*
   * Planned first (lib/ai-layout.js), on the Designer's fixed 1920x1080 canvas. Junk from the plan
   * or fill pass falls back to the one-shot prompt, exactly as it ran before. Upstream failures are
   * UPSTREAM_STATUS (400) here, as they always were on this route: see the note on that constant.
   */
  const signal = job.signal;
  const planned = await generateSign({
    workspaceId: req.workspaceId, prompt, ctx, signal,
    oneShotSystem: designSystemPrompt(imagesAvailable),
    acceptOneShot: (p) => { const d = normalizeDesign(p); return d.elements.length > 0 || !!d.background_prompt; },
    report: signReporter(job),
  });
  if (planned.aborted) return { aborted: true }; // nobody is waiting for the answer
  if (planned.error) {
    return { status: planned.status === 502 ? UPSTREAM_STATUS : (planned.status || UPSTREAM_STATUS),
      body: { error: planned.junk ? 'AI did not return a usable design. Try rephrasing.' : planned.error, ...(planned.code ? { code: planned.code } : {}) } };
  }
  let design;
  let layoutInfo = { planned: false };
  if (planned.layout) {
    design = normalizeDesign(aiLayout.toDesign(planned.layout, ctx), { laidOut: true });
    layoutInfo = layoutSummary(planned);
  } else {
    design = normalizeDesign(planned.oneShot);
  }
  if (!design.elements.length && !design.background_prompt) return { status: UPSTREAM_STATUS, body: { error: 'AI returned an empty design. Try a more specific prompt.' } };

  // Phase 2: generate the AI background + foreground images (best-effort: a failed
  // image never fails the whole design — the text/shapes still come back).
  const imageEls = design.elements.filter((e) => e.type === 'image');
  const willImages = !!(imagesAvailable && (design.background_prompt || imageEls.length));
  /*
   * The live build: every text and shape where it will sit, and a box for each picture still to come
   * (keyed, so the picture can land in it). No image prompt goes out: the page has no use for it.
   */
  const keyOf = new Map(imageEls.map((el, i) => [el, `img_${i}`]));
  job.part({
    type: 'elements', target: 'design', background: design.background,
    background_image: !!(willImages && design.background_prompt),
    elements: design.elements.map((e) => (e.type === 'image'
      ? (willImages ? { type: 'image', key: keyOf.get(e), x: e.x, y: e.y, width: e.width, height: e.height } : null)
      : e)).filter(Boolean),
  });
  // Nobody to hand the pictures to: do not pay for them.
  if (signal.aborted) return { aborted: true };
  if (willImages) {
    const imagesTotal = (design.background_prompt ? 1 : 0) + imageEls.length;
    let imagesDone = 0;
    // A finished picture: stored with the job (a reference, not base64 on every poll) and shown in its box.
    let refused = false;
    const landed = (key, src) => {
      imagesDone++;
      job.progress({ stage: 'images', done: imagesDone, total: imagesTotal });
      const ref = src ? job.asset(src) : null;
      // In a background job a picture that cannot be stored fails the job (below) rather than
      // vanishing from a design the synchronous route would have returned whole. (NO_JOB.asset is
      // always null, so this only counts in a job.)
      if (src && !ref && job.isJob === true) refused = true;
      job.part({ type: 'image', key, ...(ref ? { asset: ref.slice(aiJobs.ASSET_REF.length) } : { failed: !src }) });
    };
    job.progress({ stage: 'images', done: 0, total: imagesTotal });
    // Separate image key if set, else fall back to the text key (all-OpenAI setups).
    // The image key, or the text key only on the text endpoint's own origin (imageKeyFor).
    const imgKey = imageKeyFor(row) || 'none';
    // `signal`: the person leaving aborts the image calls still in flight (they run in parallel).
    const common = { provider: row.image_provider, baseUrl: imgBase, apiKey: imgKey, model: row.image_model, timeoutMs: aiTimeout.scaled(180000, req.workspaceId), privateHosts, workspaceId: req.workspaceId, logBody: privateAi.upstreamBodyLoggable(req.workspaceId, row, imgBase), signal };
    const jobs = [];
    if (design.background_prompt) {
      jobs.push(generateImage({ ...common, prompt: design.background_prompt, width: 1024, height: 576 })
        .then((src) => { design.backgroundImage = src; landed('background', src); })
        .catch((e) => { design.image_warning = 'Background image failed: ' + scrubSecrets(String(e && e.message || e), imgKey).slice(0, 200); landed('background', null); }));
    }
    for (const el of imageEls) {
      jobs.push(generateImage({ ...common, prompt: el.image_prompt, width: 768, height: 768 })
        .then((src) => { el.src = src; landed(keyOf.get(el), src); })
        .catch(() => { el._failed = true; landed(keyOf.get(el), null); }));
    }
    await Promise.all(jobs);
    if (signal.aborted) return { aborted: true };
    if (refused) {
      // The real cause (too large, disk full, no permission...), not a guess at it.
      const why = (job.assetError && job.assetError()) || { error: aiJobs.refusalMessage('unknown') };
      return { status: 400, body: { error: why.error, code: 'asset_refused' } };
    }
  }
  // drop image elements that never got a src (no endpoint, or generation failed)
  design.elements = design.elements.filter((e) => e.type !== 'image' || e.src);
  design.elements.forEach((e) => { delete e.image_prompt; delete e._failed; });
  delete design.background_prompt;

  logActivity(req.user.id, 'ai_generate_design', `prompt: ${prompt.slice(0, 80)}${imagesAvailable ? ' (+images)' : ''}`, null, getClientIp(req), req.workspaceId);
  return { status: 200, body: { ...design, layout: layoutInfo } };
}

module.exports = router;
// Exposed for unit tests (security-critical: untrusted-LLM-output normalization
// and the SSRF guard).
module.exports.normalizeDesign = normalizeDesign;
module.exports.endpointAllowed = endpointAllowed;
module.exports.generateAndIngest = generateAndIngest;
module.exports.imageKeyFor = imageKeyFor;
// Tests shrink the planned-generation time budget to exercise its timeouts quickly.
module.exports._layoutBudget = LAYOUT_BUDGET;
// The budget a press actually gets, scaled by the workspace's "AI model speed".
module.exports._budgetFor = budgetFor;
