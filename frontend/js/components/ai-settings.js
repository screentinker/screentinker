/*
 * Settings > AI: the workspace's AI provider, models, image generation and speech-to-text, in one
 * section (docs/private-ai.md, docs/local-ai-setup.md).
 *
 * Built to "just work": pick a provider (fills the API address), paste a key, and the section lists
 * the endpoint's models in a real picker grouped by kind (POST /api/ai/models, each one classified
 * chat / image / speech / ...), chooses a sensible chat and image model (pickModels: an empty field,
 * or one holding the wrong kind of model, and it always says what it chose and why), and runs a tiny
 * real chat call (POST /api/ai/test) so the admin sees "Working" or the provider's own error. Save
 * returns non-blocking warnings (wrong kind of model, a website instead of an API, a typo'd model)
 * which are listed under the form.
 *
 * ⚠️ EVERY VALUE FROM AN ENDPOINT IS UNTRUSTED TEXT. Model ids, error text and replies come from a
 * server an admin typed in, which may be hostile. They reach the page through textContent, option
 * .value / .label, or esc() only, never as markup.
 *
 * Workspace admins only (the same gate as PUT /api/ai/settings); every server-side check
 * (endpointAllowed, the private-AI host rules, no credentials in URLs) stays where it was.
 */
import { api } from '../api.js';
import { t } from '../i18n.js';
import { esc } from '../utils.js';
import { showToast } from './toast.js';
import { PROVIDERS, guideOptions, localBaseFor } from '../lib/ai-providers.js';
import { renderProviderGuide } from './ai-provider-guide.js';

/*
 * Providers, the OpenAI-compatible API address each one serves, and what the "Which AI should I
 * use?" guide says about them: one list, in lib/ai-providers.js. `images`: the provider has an
 * OpenAI-style /images/generations endpoint at the same address.
 */
export { PROVIDERS };

/** Which preset a saved base URL belongs to, by its host. Never changes the saved value. */
export function detectProvider(baseUrl) {
  if (!baseUrl) return '';
  let u;
  try { u = new URL(baseUrl); } catch { return 'other'; }
  const h = u.hostname.toLowerCase();
  if (h === 'api.openai.com') return 'openai';
  if (/\.(openai\.azure\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)$/.test(h)) return 'azure';
  if (h === 'generativelanguage.googleapis.com') return 'gemini';
  if (h === 'openrouter.ai') return 'openrouter';
  if (h === 'api.x.ai') return 'xai';
  if (h === 'api.atlascloud.ai') return 'atlascloud';
  if (h === 'api.anthropic.com') return 'anthropic';
  if (u.port === '11434') return 'ollama';
  if (u.port === '1234') return 'lmstudio';
  return 'other';
}

/**
 * The Azure OpenAI v1 base URL from what an admin pasted: a resource name ("contoso"), a host
 * ("contoso.openai.azure.com", "contoso.services.ai.azure.com") or any URL on that host.
 */
export function azureBaseUrl(input) {
  const s = String(input || '').trim();
  if (!s) return '';
  if (/^[a-z0-9][a-z0-9-]{0,62}$/i.test(s)) return `https://${s.toLowerCase()}.openai.azure.com/openai/v1`;
  let host = '';
  try { host = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase(); } catch { return ''; }
  if (!/\.(openai\.azure\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)$/.test(host)) return '';
  return `https://${host}/openai/v1`;
}

/** Kinds in the order a picker lists them: the wanted kind first, then unknown names, then the rest. */
export function groupModels(models, want = 'chat') {
  const order = [want, 'other', 'chat', 'image', 'speech', 'embedding', 'moderation'].filter((k, i, a) => a.indexOf(k) === i);
  const list = Array.isArray(models) ? models : [];
  return order.map((kind) => ({ kind, ids: list.filter((m) => m && m.kind === kind).map((m) => m.id) })).filter((g) => g.ids.length);
}

/*
 * What to select after a model list arrives. Pure (no DOM, no t()), so it is tested from source.
 *
 *   chat:   an EMPTY text model, or one the endpoint lists as image / speech / embedding / moderation
 *           (a speech model there was a real support case), becomes the suggested chat model.
 *           A chat model the admin chose stays; so does a name the list does not know.
 *   images: with images Off and the endpoint offering image models (and no separate image endpoint),
 *           images are turned on with the suggested image model (only when the admin asked for the
 *           list, `enableImages`; opening the page never switches paid images on); an empty or wrong-kind image model
 *           becomes the suggested one.
 * Every change comes with a note saying what was chosen and why. Nothing is saved until Save.
 */
export function pickModels({ entries, suggested, model = '', imageProvider = '', imageModel = '', separateImages = false, enableImages = true } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const kindOf = (id) => {
    const k = String(id || '').trim();
    const hit = list.find((m) => m && m.id === k);
    return hit ? hit.kind : null;
  };
  const wrong = (kind, want) => !!kind && kind !== want && kind !== 'other';
  const sug = suggested || {};
  const out = { model, imageProvider, imageModel, notes: [] };
  const m = String(model || '').trim();
  if (sug.chat) {
    if (!m) {
      out.model = sug.chat;
      out.notes.push({ field: 'model', key: 'ai_settings.auto_chat', vars: { model: sug.chat } });
    } else if (wrong(kindOf(m), 'chat')) {
      out.model = sug.chat;
      out.notes.push({ field: 'model', key: 'ai_settings.auto_chat_replaced', vars: { model: sug.chat, was: m, kind: kindOf(m) } });
    } else if (m !== sug.chat) {
      out.notes.push({ field: 'model', key: 'ai_settings.suggested', vars: { model: sug.chat } });
    }
  }
  if (sug.image && !separateImages) {
    const im = String(imageModel || '').trim();
    if (!imageProvider) {
      if (!enableImages) return out;
      out.imageProvider = 'openai';
      out.imageModel = sug.image;
      out.notes.push({ field: 'image_model', key: 'ai_settings.auto_image_on', vars: { model: sug.image } });
    } else if (imageProvider === 'openai' && !im) {
      out.imageModel = sug.image;
      out.notes.push({ field: 'image_model', key: 'ai_settings.auto_image', vars: { model: sug.image } });
    } else if (imageProvider === 'openai' && wrong(kindOf(im), 'image')) {
      out.imageModel = sug.image;
      out.notes.push({ field: 'image_model', key: 'ai_settings.auto_image_replaced', vars: { model: sug.image, was: im, kind: kindOf(im) } });
    }
  }
  return out;
}

/* The same, for a separate image endpoint's own list: only the image model is considered. */
function pickImageModel(entries, suggested, imageModel) {
  return pickModels({ entries, suggested: { image: suggested && suggested.image }, imageProvider: 'openai', imageModel });
}

/** Fill a <select> with a placeholder and one <optgroup> per kind, by property (never markup). */
function fillSelect(sel, groups, current) {
  const total = groups.reduce((n, g) => n + g.ids.length, 0);
  const first = document.createElement('option');
  first.value = '';
  first.textContent = t('ai_settings.choose_model', { n: total });
  const nodes = [first];
  for (const g of groups) {
    const og = document.createElement('optgroup');
    og.label = t(`ai_settings.group.${g.kind}`);
    for (const id of g.ids) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = id;
      og.appendChild(o);
    }
    nodes.push(og);
  }
  sel.replaceChildren(...nodes);
  sel.value = groups.some((g) => g.ids.includes(current)) ? current : '';
  sel.hidden = total === 0;
}

/** Say what was chosen and why, under the field it concerns. */
function noteText(n) {
  const vars = { ...n.vars };
  if (vars.kind) vars.kind = t(`ai_settings.kind.${vars.kind}`);
  return t(n.key, vars);
}

/** One warning from PUT/GET /api/ai/settings, in words. Params are endpoint/admin text: plain text only. */
export function warningText(w) {
  const p = { ...(w && w.params) };
  if (p.kind) p.kind = t(`ai_settings.kind.${p.kind}`);
  const code = String((w && w.code) || '');
  let key = `ai_settings.warn.${code}`;
  if (code === 'not_api_site' && !p.suggest) key = 'ai_settings.warn.not_api_site_none';
  if ((code === 'model_not_listed' || code === 'text_model_wrong_kind' || code === 'image_model_wrong_kind') && p.suggest) key += '_suggest';
  const s = t(key, p);
  return s === key ? code : s;
}

/*
 * "AI model speed" choices: the instance default (with its multiplier, from AI_TIMEOUT_SCALE), then
 * 1x, 2x and 4x. Values are what PUT /api/ai/settings/layout takes; '' is null (the default).
 */
export function speedOptions(cur) {
  const d = Number(cur && cur.timeout_scale_default) || 1;
  return [
    ['', t('ai_settings.speed_default', { scale: String(d) })],
    ['1', t('ai_settings.speed_normal')],
    ['2', t('ai_settings.speed_slow')],
    ['4', t('ai_settings.speed_very_slow')],
  ];
}

/*
 * The hint under "AI model speed". ⚠️ It has to be true where it is shown: a hosted instance sits
 * behind Cloudflare, which ends any request at 100 s whatever this setting says; a self-hosted one
 * has whatever proxy its operator put in front of it.
 */
export function speedHint(pstatus) {
  return t(pstatus && pstatus.self_hosted ? 'ai_settings.speed_hint_self' : 'ai_settings.speed_hint_hosted');
}

export async function mountAiSettings(host) {
  if (!host) return;
  let cur;
  try { cur = await api.aiGetSettings(); } catch { host.style.display = 'none'; return; }
  let stt = {};
  try { stt = (await api.getSttSettings()) || {}; } catch { /* older server: STT fields still shown */ }
  let hosted = null;
  try { hosted = await api.aiHostedStatus(); } catch { /* not offered */ }
  let pstatus = {};
  try { pstatus = await api.privateAiStatus(); } catch { /* */ }
  if (pstatus.can_configure === false) { host.style.display = 'none'; return; }
  host.style.display = '';

  const initialProvider = detectProvider(cur.base_url) || 'openai';
  const separateImages = !!(cur.has_image_key || (cur.image_base_url && cur.image_base_url !== cur.base_url)
    || ['sdcpp', 'comfyui'].includes(cur.image_provider));
  const sttSame = !stt.base_url || stt.base_url === cur.base_url;

  host.innerHTML = `
    <h3>${esc(t('ai_settings.title'))}</h3>
    <p class="ai-set-lead">${esc(t('ai_settings.lead'))}</p>
    <div id="aiGuide"></div>
    <div id="aiPrivateBlock"></div>
    <div id="aiCustomBlock">
      <div class="form-group"><label for="aiProvider">${esc(t('ai_settings.provider'))}</label>
        <select id="aiProvider" class="input"></select>
        <div class="ai-set-hint" id="aiProviderHint"></div></div>
      <div class="form-group" id="aiAzureRow" hidden><label for="aiAzureResource">${esc(t('ai_settings.azure_resource'))}</label>
        <input id="aiAzureResource" class="input" autocomplete="off" spellcheck="false" placeholder="contoso  ·  contoso.openai.azure.com">
        <div class="ai-set-hint">${esc(t('ai_settings.azure_hint'))}</div></div>
      <div class="form-group"><label for="aiKey">${esc(t('ai_settings.api_key'))}</label>
        <input id="aiKey" name="st-ai-text-key" class="input" type="password" autocomplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other" placeholder="${esc(cur.has_key ? t('designer.ai.key_set') : t('designer.ai.key_placeholder'))}">
        <div class="ai-set-hint"><a id="aiKeyHelp" target="_blank" rel="noopener noreferrer" hidden>${esc(t('ai_settings.get_key'))}</a></div></div>
      <div class="ai-set-status" id="aiStatus" role="status" aria-live="polite"></div>
      <div class="form-group"><label for="aiBaseUrl">${esc(t('designer.ai.base_url'))}</label>
        <input id="aiBaseUrl" class="input" value="${esc(cur.base_url || '')}" autocomplete="off" spellcheck="false" placeholder="https://api.openai.com/v1"></div>
      <div class="form-group"><label for="aiModel">${esc(t('ai_settings.text_model'))}</label>
        <div class="ai-set-row">
          <select id="aiModelSelect" class="input" hidden aria-label="${esc(t('ai_settings.text_model'))}"></select>
          <button class="btn btn-secondary btn-sm" id="aiLoadModels" type="button">${esc(t('designer.ai.load_models'))}</button>
        </div>
        <input id="aiModel" class="input ai-set-typed" value="${esc(cur.model || '')}" autocomplete="off" spellcheck="false" placeholder="${esc(t('ai_settings.type_model'))}: gpt-5.1, llama3.1:8b">
        <div class="ai-set-hint" id="aiModelMsg" role="status"></div></div>

      <h4>${esc(t('designer.ai.images_title'))}</h4>
      <div class="form-group"><label for="aiImageProvider">${esc(t('designer.ai.image_provider'))}</label>
        <select id="aiImageProvider" class="input">
          <option value="">${esc(t('designer.ai.image_off'))}</option>
          <option value="openai">${esc(t('ai_settings.image_openai'))}</option>
          <option value="sdcpp">${esc(t('ai_settings.image_sdcpp'))}</option>
          <option value="comfyui">ComfyUI</option>
        </select></div>
      <div class="form-group"><label for="aiImageModel">${esc(t('designer.ai.image_model'))}</label>
        <select id="aiImageModelSelect" class="input" hidden aria-label="${esc(t('designer.ai.image_model'))}"></select>
        <input id="aiImageModel" class="input ai-set-typed" value="${esc(cur.image_model || '')}" autocomplete="off" spellcheck="false" placeholder="${esc(t('ai_settings.type_model'))}: gpt-image-2.6-sunburst">
        <div class="ai-set-hint" id="aiImageMsg" role="status"></div></div>
      <label class="ai-set-check"><input type="checkbox" id="aiSeparateImage"> <span>${esc(t('ai_settings.separate_images'))}</span></label>
      <div id="aiImageSeparate" hidden>
        <div class="form-group"><label for="aiImageBaseUrl">${esc(t('designer.ai.image_base_url'))}</label>
          <input id="aiImageBaseUrl" class="input" value="${esc(cur.image_base_url || '')}" autocomplete="off" spellcheck="false" placeholder="https://api.openai.com/v1  ·  http://localhost:8188"></div>
        <div class="form-group"><label for="aiImageKey">${esc(t('designer.ai.image_api_key'))}</label>
          <input id="aiImageKey" name="st-ai-image-key" class="input" type="password" autocomplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other" placeholder="${esc(cur.has_image_key ? t('designer.ai.key_set') : t('ai_settings.image_key_ph'))}"></div>
        <button class="btn btn-secondary btn-sm" id="aiLoadImageModels" type="button">${esc(t('ai_settings.load_image_models'))}</button>
      </div>
      <p class="ai-set-hint" id="aiHostedNote" hidden>${esc(t('ai_settings.hosted_note'))} <button type="button" class="btn-link" id="aiHostedLink">${esc(t('ai_settings.hosted_link'))}</button></p>
    </div>

    <h4>${esc(t('a11y.stt.title'))}</h4>
    <p class="ai-set-hint">${esc(t('a11y.stt.desc'))}</p>
    <label class="ai-set-check"><input type="checkbox" id="aiSttSame"> <span>${esc(t('ai_settings.stt_same'))}</span></label>
    <div id="aiSttSeparate" hidden>
      <div class="form-group"><label for="aiSttBaseUrl">${esc(t('a11y.stt.base_url'))}</label>
        <input id="aiSttBaseUrl" class="input" value="${esc(stt.base_url || '')}" autocomplete="off" spellcheck="false" placeholder="https://api.openai.com/v1  ·  http://localhost:8000/v1"></div>
      <div class="form-group"><label for="aiSttKey">${esc(t('a11y.stt.key'))}</label>
        <input id="aiSttKey" name="st-ai-stt-key" class="input" type="password" autocomplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other" placeholder="${esc(stt.has_key ? t('designer.ai.key_set') : t('a11y.stt.key_placeholder'))}"></div>
    </div>
    <div class="form-group"><label for="aiSttModel">${esc(t('a11y.stt.model'))}</label>
      <select id="aiSttModelSelect" class="input" hidden aria-label="${esc(t('a11y.stt.model'))}"></select>
      <input id="aiSttModel" class="input ai-set-typed" value="${esc(stt.model || '')}" autocomplete="off" spellcheck="false" placeholder="${esc(t('ai_settings.type_model'))}: whisper-1">
      <div class="ai-set-hint" id="aiSttMsg" role="status"></div>
      <div class="ai-set-hint">${esc(t('a11y.stt.privacy'))}</div></div>

    <h4>${esc(t('ai_settings.layout_title'))}</h4>
    <label class="ai-set-check"><input type="checkbox" id="aiLayoutReview"> <span>${esc(t('ai_settings.layout_review'))}</span></label>
    <p class="ai-set-hint">${esc(t('ai_settings.layout_review_hint'))}</p>
    <div class="form-group"><label for="aiTimeoutScale">${esc(t('ai_settings.speed'))}</label>
      <select id="aiTimeoutScale" class="input"></select>
      <p class="ai-set-hint" id="aiTimeoutScaleHint"></p></div>

    <ul class="ai-set-warnings" id="aiWarnings" hidden></ul>
    <div class="ai-set-status" id="aiSaveStatus" role="status" aria-live="polite"></div>
    <div class="ai-set-actions">
      <button class="btn btn-secondary" id="aiTestBtn" type="button">${esc(t('ai_settings.test'))}</button>
      <button class="btn btn-primary" id="aiSaveBtn" type="button">${esc(t('common.save'))}</button>
    </div>`;

  const $ = (sel) => host.querySelector(sel);
  const state = { models: null, imageModels: null, seq: 0, testSeq: 0 };
  // Set by property: the template above holds only escaped text.
  $('#aiLayoutReview').checked = !!cur.layout_review;
  $('#aiTimeoutScale').replaceChildren(...speedOptions(cur).map(([value, label]) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    return o;
  }));
  $('#aiTimeoutScale').value = cur.timeout_scale == null ? '' : String(cur.timeout_scale);
  $('#aiTimeoutScaleHint').textContent = speedHint(pstatus);

  /*
   * The layout review switch and the model speed save through their own route
   * (PUT /api/ai/settings/layout), so they are kept for the Local / private provider too, whose
   * settings save elsewhere. Each is only sent when it changed.
   */
  async function saveLayoutReview() {
    const data = {};
    const want = $('#aiLayoutReview').checked;
    if (want !== !!cur.layout_review) data.layout_review = want;
    const v = $('#aiTimeoutScale').value;
    const scale = v === '' ? null : Number(v);
    if (scale !== (cur.timeout_scale == null ? null : Number(cur.timeout_scale))) data.timeout_scale = scale;
    if (!Object.keys(data).length) return;
    const r = await api.aiSaveLayoutSettings(data);
    cur = { ...cur, layout_review: !!(r && r.layout_review), timeout_scale: r && r.timeout_scale != null ? r.timeout_scale : null };
  }

  // Choices and states set by property, so the template above holds only escaped text.
  $('#aiProvider').replaceChildren(...PROVIDERS.map((p) => {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = t(`ai_settings.provider.${p.id}`);
    o.selected = p.id === initialProvider;
    return o;
  }));
  $('#aiImageProvider').value = cur.image_provider || '';
  $('#aiSeparateImage').checked = separateImages;
  $('#aiImageSeparate').hidden = !separateImages;
  $('#aiSttSame').checked = sttSame;
  $('#aiSttSeparate').hidden = sttSame;

  /* ---------------------------------------------------------------- private / local mode */
  let privateAi = null;
  try {
    const { mountPrivateAiSettings } = await import('./private-ai.js');
    privateAi = await mountPrivateAiSettings($('#aiPrivateBlock'), { legacy: [$('#aiCustomBlock')] });
  } catch { /* the bring-your-own form still works on its own */ }
  const localActive = () => !!(privateAi && privateAi.isActive());
  const providerOf = () => PROVIDERS.find((p) => p.id === $('#aiProvider').value) || PROVIDERS[PROVIDERS.length - 1];

  /* ---------------------------------------------------------------- "Which AI should I use?" */
  /**
   * "Use" in the guide: exactly what choosing the provider in the picker does (applyProvider fills
   * the address, or moves a local server on a hosted instance to "Local / private"), then the field
   * the admin needs next is scrolled to and focused: the key, Azure's resource name, or a local
   * server's address.
   */
  function pickFromGuide(id) {
    const p = PROVIDERS.find((x) => x.id === id);
    if (!p) return;
    if (localActive()) {
      if (p.local) {
        // Already on "Local / private": offer the usual address, never overwrite a typed one.
        const pb = host.querySelector('#paiBase');
        if (pb && !pb.value.trim()) pb.value = localBaseFor(p, pstatus);
        if (pb) { pb.scrollIntoView({ block: 'center', behavior: 'smooth' }); pb.focus({ preventScroll: true }); }
        return;
      }
      const custom = host.querySelector('input[name="aiMode"][value="custom"]');
      if (!custom || custom.disabled) return;   // only-private: the guide does not offer it anyway
      custom.checked = true;
      custom.dispatchEvent(new Event('change', { bubbles: true }));
    }
    $('#aiProvider').value = id;
    $('#aiProvider').dispatchEvent(new Event('change', { bubbles: true }));
    let target = $('#aiKey');
    if (localActive()) target = host.querySelector('#paiBase');
    else if (id === 'azure') target = $('#aiAzureResource');
    else if (p.local || !p.base) target = $('#aiBaseUrl');   // local, or "Other": the address comes first
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    target.focus({ preventScroll: true });
  }
  function renderGuide(status, open) {
    const options = guideOptions({ status, hostedImages: !!(hosted && hosted.enabled) && !status.only_private });
    $('#aiGuide').replaceChildren(renderProviderGuide(document, {
      t, options, open, onPick: pickFromGuide,
      // Scrolls instead of changing the address: a hash change re-renders Settings and drops this form.
      onHosted: () => document.getElementById('aiCreditsSection')?.scrollIntoView({ block: 'start' }),
    }));
  }
  // Open on a workspace with no AI yet; a line to click otherwise.
  renderGuide(pstatus, !cur.base_url && !pstatus.configured);
  /*
   * The org admin can switch "Only allow private AI" right here. private-ai.js says what is in force
   * once the save settles: on a refused save that is the old value again, so the guide is redrawn
   * either way. Turned off, hosted credits are asked for again (/hosted/status answers
   * enabled:false while the policy is on), so the "No key" card comes back without a reload. The
   * server enforces the policy regardless; this only stops the guide offering what would be refused.
   */
  host.addEventListener('private-ai:policy', async (e) => {
    const onlyPrivate = !!(e.detail && e.detail.only_private);
    pstatus = { ...pstatus, only_private: onlyPrivate };
    if (!onlyPrivate && e.detail && e.detail.saved) {
      try { hosted = await api.aiHostedStatus(); } catch { hosted = null; }
      const note = $('#aiHostedNote');
      if (note) note.hidden = !(hosted && hosted.enabled) || pstatus.only_private;
    }
    renderGuide(pstatus, $('#aiGuide details')?.open);
  });

  /* ---------------------------------------------------------------- status line */
  function setStatus(kind, text) {
    const el = $('#aiStatus');
    el.className = `ai-set-status${kind ? ` is-${kind}` : ''}`;
    el.textContent = text || '';
  }

  /** "Saved" or "blank if none" on each key field, from what the server says it holds. */
  function keyPlaceholders() {
    $('#aiKey').placeholder = cur.has_key ? t('designer.ai.key_set') : t('designer.ai.key_placeholder');
    $('#aiImageKey').placeholder = cur.has_image_key ? t('designer.ai.key_set') : t('ai_settings.image_key_ph');
    $('#aiSttKey').placeholder = stt.has_key ? t('designer.ai.key_set') : t('a11y.stt.key_placeholder');
  }

  function saveStatus(kind, text) {
    const el = $('#aiSaveStatus');
    el.className = `ai-set-status${kind ? ` is-${kind}` : ''}`;
    el.textContent = text || '';
  }

  function renderWarnings(list) {
    const ul = $('#aiWarnings');
    ul.replaceChildren(...(list || []).map((w) => {
      const li = document.createElement('li');
      li.textContent = warningText(w);
      return li;
    }));
    ul.hidden = !(list && list.length);
  }

  /* ---------------------------------------------------------------- provider presets */
  function applyProvider({ userChose }) {
    const p = providerOf();
    const help = $('#aiKeyHelp');
    // security-ok(url-sink): keyUrl is one of the fixed https:// constants in PROVIDERS, never input.
    if (p.keyUrl && /^https:\/\//.test(p.keyUrl)) { help.href = p.keyUrl; help.hidden = false; } else { help.removeAttribute('href'); help.hidden = true; }
    $('#aiAzureRow').hidden = p.id !== 'azure';
    const hint = $('#aiProviderHint');
    hint.textContent = '';
    if (p.local && !pstatus.self_hosted) hint.textContent = t('ai_settings.local_use_private');
    else if (!p.images) hint.textContent = t('ai_settings.no_images_here');
    if (!userChose) return;
    // On a hosted instance a server on the admin's own network goes through "Local / private",
    // where an operator allows its one host. Move there (before touching this form's address, which
    // the server would refuse) instead of saving it here.
    if (p.local && !pstatus.self_hosted) {
      const radio = host.querySelector('input[name="aiMode"][value="local"]');
      if (radio && !radio.disabled) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
      const pb = host.querySelector('#paiBase');
      if (pb && !pb.value) pb.value = localBaseFor(p, pstatus);
      return;
    }
    state.models = null;
    if (p.id === 'azure') {
      // ⚠️ Never the previous provider's address: a key pasted next would go to that host. Only an
      // Azure address stays; otherwise the resource name has to produce one before anything is sent.
      if (detectProvider($('#aiBaseUrl').value.trim()) !== 'azure') $('#aiBaseUrl').value = azureBaseUrl($('#aiAzureResource').value);
      if ($('#aiBaseUrl').value) discover();
      return;
    }
    $('#aiBaseUrl').value = p.base || '';
    discover();
  }
  $('#aiProvider').addEventListener('change', () => applyProvider({ userChose: true }));
  $('#aiAzureResource').addEventListener('input', () => { $('#aiBaseUrl').value = azureBaseUrl($('#aiAzureResource').value); });
  $('#aiAzureResource').addEventListener('change', () => { if ($('#aiBaseUrl').value) discover(); });
  applyProvider({ userChose: false });

  /* ---------------------------------------------------------------- discovery */
  /** A visible picker over a typed field: choosing fills the field; typing selects it when listed. */
  function wirePicker(selId, inputId, onPick) {
    const sel = $(selId);
    const input = $(inputId);
    sel.addEventListener('change', () => { if (sel.value) { input.value = sel.value; if (onPick) onPick(); } });
    input.addEventListener('input', () => {
      const v = input.value.trim();
      sel.value = [...sel.options].some((o) => o.value === v) ? v : '';
    });
  }
  wirePicker('#aiModelSelect', '#aiModel', () => runTest());
  wirePicker('#aiImageModelSelect', '#aiImageModel');
  wirePicker('#aiSttModelSelect', '#aiSttModel');

  function paintModels() {
    const imgs = $('#aiSeparateImage').checked ? state.imageModels : state.models;
    if (state.models) fillSelect($('#aiModelSelect'), groupModels(state.models, 'chat'), $('#aiModel').value.trim());
    if (imgs) fillSelect($('#aiImageModelSelect'), groupModels(imgs, 'image'), $('#aiImageModel').value.trim());
    else $('#aiImageModelSelect').hidden = true;
    if (state.models) fillSelect($('#aiSttModelSelect'), groupModels(state.models, 'speech'), $('#aiSttModel').value.trim());
  }

  /**
   * A suggestion with a one-click "Use": shown instead of changing the form when the page has only
   * just opened (the admin has not asked for anything yet).
   */
  function offer(el, text, input, model) {
    const span = document.createElement('span');
    span.textContent = `${text} `;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ai-set-use';
    b.textContent = t('ai_settings.use_model', { model });
    b.addEventListener('click', () => {
      input.value = model;
      input.dispatchEvent(new Event('input', { bubbles: true }));   // the picker follows
      el.replaceChildren();
    });
    el.replaceChildren(span, b);
  }

  /** What pickModels would change, as offers only (page open). */
  function offerPicks(picked) {
    for (const n of picked.notes) {
      const el = n.field === 'model' ? $('#aiModelMsg') : $('#aiImageMsg');
      const input = n.field === 'model' ? $('#aiModel') : $('#aiImageModel');
      const v = n.vars || {};
      const text = /_replaced$/.test(n.key)
        ? t('ai_settings.offer_wrong_kind', { was: v.was, kind: t(`ai_settings.kind.${v.kind}`), model: v.model })
        : t('ai_settings.suggested', { model: v.model });
      offer(el, text, input, v.model);
    }
  }

  /** Apply pickModels' choices to the form and say what was chosen and why. */
  function applyPicks(picked) {
    $('#aiModel').value = picked.model || '';
    if (picked.imageProvider !== $('#aiImageProvider').value) { $('#aiImageProvider').value = picked.imageProvider; syncImages(); }
    $('#aiImageModel').value = picked.imageModel || '';
    for (const field of ['model', 'image_model']) {
      const el = field === 'model' ? $('#aiModelMsg') : $('#aiImageMsg');
      const notes = picked.notes.filter((n) => n.field === field);
      if (notes.length) el.textContent = notes.map(noteText).join(' ');
    }
  }

  /**
   * List the endpoint's models and choose good ones. `test`: run the Test call after (on the admin's
   * own action only, never on page load: it is a request on their bill).
   */
  async function discover({ test = true } = {}) {
    const base_url = $('#aiBaseUrl').value.trim();
    const msg = $('#aiModelMsg');
    if (!base_url) { msg.textContent = t(providerOf().id === 'azure' ? 'ai_settings.need_azure_resource' : 'designer.ai.need_base_url'); return; }
    // Azure chosen but the address is not Azure's (yet): nothing goes anywhere until it is.
    if (providerOf().id === 'azure' && detectProvider(base_url) !== 'azure') { msg.textContent = t('ai_settings.need_azure_resource'); return; }
    const seq = ++state.seq;
    msg.textContent = t('designer.ai.loading_models');
    try {
      const r = await api.aiListModels(base_url, $('#aiKey').value || undefined);
      if (seq !== state.seq) return;
      state.models = r.entries || (r.models || []).map((id) => ({ id, kind: 'other' }));
      const n = state.models.filter((m) => m.kind === 'chat').length;
      msg.textContent = t('ai_settings.models_found', { n: state.models.length, chat: n });
      const sug = r.suggested || {};
      const picked = pickModels({
        entries: state.models, suggested: sug,
        model: $('#aiModel').value, imageProvider: $('#aiImageProvider').value, imageModel: $('#aiImageModel').value,
        separateImages: $('#aiSeparateImage').checked,
        enableImages: test,
      });
      // The admin asked (Load models, a key, a provider): choose. The page only opened: offer.
      if (test) applyPicks(picked); else offerPicks(picked);
      // Speech-to-text is never filled in for them: a suggestion with "Use".
      if (sug.speech && !$('#aiSttModel').value.trim() && $('#aiSttSame').checked) {
        offer($('#aiSttMsg'), t('ai_settings.suggested', { model: sug.speech }), $('#aiSttModel'), sug.speech);
      }
      paintModels();
      if (test && $('#aiModel').value.trim()) runTest();
    } catch (e) {
      if (seq !== state.seq) return;
      msg.textContent = '';
      setStatus('error', (e && e.message) || t('designer.ai.models_failed'));
    }
  }
  $('#aiLoadModels').addEventListener('click', () => discover());
  // A pasted key lists and tests once; typing one by hand waits for a pause and never re-tests the same key.
  let keyTimer = null;
  let lastKey = '';
  $('#aiKey').addEventListener('input', () => {
    clearTimeout(keyTimer);
    keyTimer = setTimeout(() => {
      const k = $('#aiKey').value.trim();
      if (k.length >= 8 && k !== lastKey) { lastKey = k; discover(); }
    }, 900);
  });
  $('#aiBaseUrl').addEventListener('change', () => discover());

  async function discoverImages() {
    const base_url = $('#aiImageBaseUrl').value.trim();
    const msg = $('#aiImageMsg');
    if (!base_url) { msg.textContent = t('designer.ai.need_base_url'); return; }
    msg.textContent = t('designer.ai.loading_models');
    try {
      const r = await api.aiListModels(base_url, $('#aiImageKey').value || undefined, 'image');
      state.imageModels = r.entries || [];
      msg.textContent = t('ai_settings.image_models_found', { n: state.imageModels.filter((m) => m.kind === 'image').length });
      const picked = pickImageModel(state.imageModels, r.suggested, $('#aiImageModel').value);
      $('#aiImageModel').value = picked.imageModel || '';
      const notes = picked.notes.filter((x) => x.field === 'image_model');
      if (notes.length) msg.textContent = notes.map(noteText).join(' ');
      paintModels();
    } catch (e) {
      msg.textContent = (e && e.message) || t('designer.ai.models_failed');
    }
  }
  $('#aiLoadImageModels').addEventListener('click', discoverImages);

  /* ---------------------------------------------------------------- images and speech toggles */
  function syncImages() {
    const prov = $('#aiImageProvider').value;
    // sd.cpp and ComfyUI are their own servers: they always need their own address.
    if (prov === 'sdcpp' || prov === 'comfyui') $('#aiSeparateImage').checked = true;
    $('#aiImageSeparate').hidden = !$('#aiSeparateImage').checked;
    $('#aiHostedNote').hidden = !(hosted && hosted.enabled);
    paintModels();
  }
  // Scrolls instead of changing the address: a hash change re-renders Settings and drops this form.
  $('#aiHostedLink').addEventListener('click', () => document.getElementById('aiCreditsSection')?.scrollIntoView({ block: 'start' }));
  $('#aiImageProvider').addEventListener('change', syncImages);
  $('#aiSeparateImage').addEventListener('change', syncImages);
  syncImages();
  $('#aiSttSame').addEventListener('change', () => { $('#aiSttSeparate').hidden = $('#aiSttSame').checked; });

  /* ---------------------------------------------------------------- test */
  async function runTest() {
    const base_url = $('#aiBaseUrl').value.trim();
    const model = $('#aiModel').value.trim();
    if (!base_url || !model) { setStatus('error', t('ai_settings.need_model')); return; }
    // Only the latest Test speaks: a slow earlier one must not overwrite a later answer.
    const seq = ++state.testSeq;
    setStatus('', t('ai_settings.testing'));
    $('#aiTestBtn').disabled = true;
    try {
      const r = await api.aiTest({ base_url, model, api_key: $('#aiKey').value || undefined });
      if (seq !== state.testSeq) return;
      if (r && r.ok) setStatus('ok', t('ai_settings.working', { model, ms: r.ms }));
      else {
        const error = (r && r.error) || '';
        setStatus('error', t('ai_settings.test_failed', { error }));
      }
    } catch (e) {
      if (seq !== state.testSeq) return;
      setStatus('error', (e && e.message) || t('ai_settings.test_failed', { error: '' }));
    } finally { if (seq === state.testSeq) $('#aiTestBtn').disabled = false; }
  }
  // "Local / private" has its own Test (it also says whether the host is allowed).
  $('#aiTestBtn').addEventListener('click', () => (localActive() ? host.querySelector('#aiPrivateBlock [data-test]')?.click() : runTest()));

  /* ---------------------------------------------------------------- save */
  /** The text endpoint and typed key, from whichever form is showing. */
  function textEndpoint() {
    if (localActive()) return { base: (host.querySelector('#paiBase')?.value || '').trim(), key: host.querySelector('#paiKey')?.value || '' };
    return { base: $('#aiBaseUrl').value.trim(), key: $('#aiKey').value };
  }

  /** Speech-to-text has its own endpoint and save (routes/accessibility.js /stt). */
  /** Resolves to the speech-to-text save's own warnings (key_cleared, stt_key_missing), or []. */
  async function saveStt() {
    const { base, key } = textEndpoint();
    const same = $('#aiSttSame').checked;
    const model = $('#aiSttModel').value.trim();
    // Nothing to save: "same" with no model and nothing saved before (no stray copy of the key).
    if (same && !model && !stt.base_url) return;
    // "Same endpoint and key": the server uses the text key for a speech endpoint on the text
    // endpoint's origin, so a saved text key works without being typed again.
    const sttData = { base_url: same ? ((model && base) || '') : $('#aiSttBaseUrl').value.trim(), model };
    const sttKey = same ? key : $('#aiSttKey').value;
    if (sttKey) sttData.api_key = sttKey;
    const changed = !!sttKey || sttData.base_url !== (stt.base_url || '') || sttData.model !== (stt.model || '');
    if (!changed) return;
    const saved = await api.saveSttSettings(sttData);
    const { warnings: sttWarnings, ...rest } = saved || {};
    stt = { ...stt, ...rest };
    return Array.isArray(sttWarnings) ? sttWarnings : [];
  }

  $('#aiSaveBtn').addEventListener('click', async () => {
    const btn = $('#aiSaveBtn');
    btn.disabled = true;
    try {
      saveStatus('', '');
      await saveLayoutReview();
      if (localActive()) {
        if (await privateAi.save()) {
          const sw = (await saveStt()) || [];
          renderWarnings(sw);
          keyPlaceholders();
        }
        return;
      }
      const base_url = $('#aiBaseUrl').value.trim();
      const separate = $('#aiSeparateImage').checked;
      const image_provider = $('#aiImageProvider').value;
      const data = {
        base_url,
        model: $('#aiModel').value.trim(),
        image_provider,
        image_base_url: separate ? $('#aiImageBaseUrl').value.trim() : (image_provider ? base_url : ''),
        image_model: $('#aiImageModel').value.trim(),
      };
      const key = $('#aiKey').value;
      if (key) data.api_key = key;
      if (separate) {
        const ik = $('#aiImageKey').value;
        if (ik) data.image_api_key = ik;
      } else if (cur.has_image_key) {
        data.clear_image_key = true;   // "use the same key" was chosen over a separate saved one
      }
      const r = await api.aiSaveSettings({ ...data, check: true });
      // An array when the speech-to-text save ran, undefined when there was nothing to save.
      const sttRan = await saveStt();
      const sttWarnings = Array.isArray(sttRan) ? sttRan : [];
      // What the server kept, not what was sent: a key dropped for a new host (key_cleared) must not
      // leave a "saved" placeholder behind.
      try { cur = { ...cur, ...(await api.aiGetSettings()) }; } catch { cur = { ...cur, ...data }; }
      $('#aiKey').value = '';
      $('#aiImageKey').value = '';
      $('#aiSttKey').value = '';
      keyPlaceholders();
      /*
       * The settings PUT judges speech-to-text by where it was BEFORE this Save; when the STT save
       * ran (it may have moved STT along with text, key and all), its own warnings are the ones that
       * count, so the settings' stt_key_missing is dropped rather than shown wrongly.
       */
      const fromSettings = ((r && r.warnings) || []).filter((w) => !(Array.isArray(sttRan) && w && w.code === 'stt_key_missing'));
      const warnings = [...fromSettings, ...sttWarnings];
      renderWarnings(warnings);
      showToast(t(warnings.length ? 'ai_settings.saved_with_warnings' : 'designer.ai.saved'), warnings.length ? 'info' : 'success');
      import('./private-ai.js').then((m) => m.getPrivateAiStatus(true)).catch(() => {});
    } catch (e) {
      // Below the form, not in the provider block: "Local / private" hides that block.
      saveStatus('error', (e && e.message) || t('designer.ai.save_failed'));
    } finally { btn.disabled = false; }
  });

  // Warnings about what is saved already (an address that is a website, credentials in a URL),
  // shown on arrival, and the model list when there is an endpoint to ask.
  renderWarnings(cur.warnings);
  if (cur.base_url && (cur.has_key || providerOf().local)) discover({ test: false });
}

/**
 * Where every "AI settings" button now goes. Admins land on the section; others are told who can.
 * `newTab`: from an editor, open Settings in a new tab so unsaved work there is not lost.
 */
export async function goToAiSettings({ newTab = false } = {}) {
  if (newTab) {
    // Synchronously, inside the click, so the browser treats it as the person's own action.
    window.open('#/settings?section=ai', '_blank', 'noopener');
    return;
  }
  let st = null;
  try { const m = await import('./private-ai.js'); st = await m.getPrivateAiStatus(); } catch { /* */ }
  if (st && st.can_configure === false) { showToast(t('private_ai.off_member'), 'info'); return; }
  window.location.hash = '#/settings?section=ai';
}
