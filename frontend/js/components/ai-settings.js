/*
 * Settings > AI: the workspace's AI provider, models, image generation and speech-to-text, in one
 * section (docs/private-ai.md, docs/local-ai-setup.md).
 *
 * Built to "just work": pick a provider (fills the API address), paste a key, and the section lists
 * the endpoint's models (POST /api/ai/models, each one classified chat / image / speech / ...),
 * pre-selects a sensible chat and image model ONLY where none is chosen, and runs a tiny real chat
 * call (POST /api/ai/test) so the admin sees "Working" or the provider's own error at once. Save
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

/*
 * Providers and the OpenAI-compatible API address each one serves. `images`: the provider has an
 * OpenAI-style /images/generations endpoint at the same address.
 */
export const PROVIDERS = [
  { id: 'openai', base: 'https://api.openai.com/v1', images: true, keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'azure', base: '', images: true, keyUrl: 'https://portal.azure.com/' },
  { id: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', images: true, keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'openrouter', base: 'https://openrouter.ai/api/v1', images: false, keyUrl: 'https://openrouter.ai/keys' },
  { id: 'xai', base: 'https://api.x.ai/v1', images: true, keyUrl: 'https://console.x.ai/' },
  { id: 'anthropic', base: 'https://api.anthropic.com/v1', images: false, keyUrl: 'https://console.anthropic.com/settings/keys' },
  { id: 'ollama', base: 'http://localhost:11434/v1', images: false, local: true, keyUrl: '' },
  { id: 'lmstudio', base: 'http://localhost:1234/v1', images: false, local: true, keyUrl: '' },
  { id: 'other', base: '', images: true, keyUrl: '' },
];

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

/** The parts of a model list a picker shows: chat models first, the rest only on "show all". */
export function modelOptions(models, { want = 'chat', showAll = false } = {}) {
  const list = Array.isArray(models) ? models : [];
  const first = list.filter((m) => m.kind === want);
  const rest = showAll ? list.filter((m) => m.kind !== want) : [];
  return [...first, ...rest].map((m) => ({ value: m.id, label: m.kind === want ? '' : t(`ai_settings.kind.${m.kind}`) }));
}

/** Fill a <datalist> with options, by property (never markup). */
function fillDatalist(list, options) {
  list.replaceChildren(...options.map((o) => {
    const opt = document.createElement('option');
    opt.value = o.value;
    if (o.label) opt.label = o.label;
    return opt;
  }));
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
    <div id="aiPrivateBlock"></div>
    <div id="aiCustomBlock">
      <div class="form-group"><label for="aiProvider">${esc(t('ai_settings.provider'))}</label>
        <select id="aiProvider" class="input"></select>
        <div class="ai-set-hint" id="aiProviderHint"></div></div>
      <div class="form-group" id="aiAzureRow" hidden><label for="aiAzureResource">${esc(t('ai_settings.azure_resource'))}</label>
        <input id="aiAzureResource" class="input" autocomplete="off" spellcheck="false" placeholder="contoso  ·  contoso.openai.azure.com">
        <div class="ai-set-hint">${esc(t('ai_settings.azure_hint'))}</div></div>
      <div class="form-group"><label for="aiKey">${esc(t('ai_settings.api_key'))}</label>
        <input id="aiKey" class="input" type="password" autocomplete="off" placeholder="${esc(cur.has_key ? t('designer.ai.key_set') : t('designer.ai.key_placeholder'))}">
        <div class="ai-set-hint"><a id="aiKeyHelp" target="_blank" rel="noopener noreferrer" hidden>${esc(t('ai_settings.get_key'))}</a></div></div>
      <div class="ai-set-status" id="aiStatus" role="status" aria-live="polite"></div>
      <div class="form-group"><label for="aiBaseUrl">${esc(t('designer.ai.base_url'))}</label>
        <input id="aiBaseUrl" class="input" value="${esc(cur.base_url || '')}" autocomplete="off" spellcheck="false" placeholder="https://api.openai.com/v1"></div>
      <div class="form-group"><label for="aiModel">${esc(t('ai_settings.text_model'))}</label>
        <div class="ai-set-row">
          <input id="aiModel" class="input" list="aiModelList" value="${esc(cur.model || '')}" autocomplete="off" spellcheck="false" placeholder="gpt-5.1  ·  llama3.1:8b">
          <button class="btn btn-secondary btn-sm" id="aiLoadModels" type="button">${esc(t('designer.ai.load_models'))}</button>
        </div>
        <datalist id="aiModelList"></datalist>
        <label class="ai-set-check"><input type="checkbox" id="aiShowAll"> <span>${esc(t('ai_settings.show_all'))}</span></label>
        <div class="ai-set-hint" id="aiModelMsg"></div></div>

      <h4>${esc(t('designer.ai.images_title'))}</h4>
      <div class="form-group"><label for="aiImageProvider">${esc(t('designer.ai.image_provider'))}</label>
        <select id="aiImageProvider" class="input">
          <option value="">${esc(t('designer.ai.image_off'))}</option>
          <option value="openai">${esc(t('ai_settings.image_openai'))}</option>
          <option value="sdcpp">${esc(t('ai_settings.image_sdcpp'))}</option>
          <option value="comfyui">ComfyUI</option>
        </select></div>
      <div class="form-group"><label for="aiImageModel">${esc(t('designer.ai.image_model'))}</label>
        <input id="aiImageModel" class="input" list="aiImageModelList" value="${esc(cur.image_model || '')}" autocomplete="off" spellcheck="false" placeholder="gpt-image-1  ·  dall-e-3">
        <datalist id="aiImageModelList"></datalist>
        <div class="ai-set-hint" id="aiImageMsg"></div></div>
      <label class="ai-set-check"><input type="checkbox" id="aiSeparateImage"> <span>${esc(t('ai_settings.separate_images'))}</span></label>
      <div id="aiImageSeparate" hidden>
        <div class="form-group"><label for="aiImageBaseUrl">${esc(t('designer.ai.image_base_url'))}</label>
          <input id="aiImageBaseUrl" class="input" value="${esc(cur.image_base_url || '')}" autocomplete="off" spellcheck="false" placeholder="https://api.openai.com/v1  ·  http://localhost:8188"></div>
        <div class="form-group"><label for="aiImageKey">${esc(t('designer.ai.image_api_key'))}</label>
          <input id="aiImageKey" class="input" type="password" autocomplete="off" placeholder="${esc(cur.has_image_key ? t('designer.ai.key_set') : t('ai_settings.image_key_ph'))}"></div>
        <button class="btn btn-secondary btn-sm" id="aiLoadImageModels" type="button">${esc(t('ai_settings.load_image_models'))}</button>
      </div>
      <p class="ai-set-hint" id="aiHostedNote" hidden>${esc(t('ai_settings.hosted_note'))} <a href="#/settings?section=ai-credits">${esc(t('ai_settings.hosted_link'))}</a></p>
    </div>

    <h4>${esc(t('a11y.stt.title'))}</h4>
    <p class="ai-set-hint">${esc(t('a11y.stt.desc'))}</p>
    <label class="ai-set-check"><input type="checkbox" id="aiSttSame"> <span>${esc(t('ai_settings.stt_same'))}</span></label>
    <div id="aiSttSeparate" hidden>
      <div class="form-group"><label for="aiSttBaseUrl">${esc(t('a11y.stt.base_url'))}</label>
        <input id="aiSttBaseUrl" class="input" value="${esc(stt.base_url || '')}" autocomplete="off" spellcheck="false" placeholder="https://api.openai.com/v1  ·  http://localhost:8000/v1"></div>
      <div class="form-group"><label for="aiSttKey">${esc(t('a11y.stt.key'))}</label>
        <input id="aiSttKey" class="input" type="password" autocomplete="off" placeholder="${esc(stt.has_key ? t('designer.ai.key_set') : t('a11y.stt.key_placeholder'))}"></div>
    </div>
    <div class="form-group"><label for="aiSttModel">${esc(t('a11y.stt.model'))}</label>
      <input id="aiSttModel" class="input" list="aiSttModelList" value="${esc(stt.model || '')}" autocomplete="off" spellcheck="false" placeholder="whisper-1  ·  gpt-4o-mini-transcribe">
      <datalist id="aiSttModelList"></datalist>
      <div class="ai-set-hint">${esc(t('a11y.stt.privacy'))}</div></div>

    <ul class="ai-set-warnings" id="aiWarnings" hidden></ul>
    <div class="ai-set-actions">
      <button class="btn btn-secondary" id="aiTestBtn" type="button">${esc(t('ai_settings.test'))}</button>
      <button class="btn btn-primary" id="aiSaveBtn" type="button">${esc(t('common.save'))}</button>
    </div>`;

  const $ = (sel) => host.querySelector(sel);
  const state = { models: null, imageModels: null, seq: 0 };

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

  /* ---------------------------------------------------------------- status line */
  function setStatus(kind, text) {
    const el = $('#aiStatus');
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
    if (p.base) $('#aiBaseUrl').value = p.base;
    else if (p.id !== 'azure') $('#aiBaseUrl').value = '';
    // On a hosted instance a server on the admin's own network goes through "Local / private",
    // where an operator allows its one host. Move there instead of saving an address the server refuses.
    if (p.local && !pstatus.self_hosted) {
      const radio = host.querySelector('input[name="aiMode"][value="local"]');
      if (radio && !radio.disabled) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
      const pb = host.querySelector('#paiBase');
      if (pb && !pb.value) pb.value = p.base;
      return;
    }
    if (p.images && !$('#aiImageProvider').value && !$('#aiSeparateImage').checked) $('#aiImageProvider').value = 'openai';
    state.models = null;
    discover();
  }
  $('#aiProvider').addEventListener('change', () => applyProvider({ userChose: true }));
  $('#aiAzureResource').addEventListener('input', () => {
    const b = azureBaseUrl($('#aiAzureResource').value);
    if (b) $('#aiBaseUrl').value = b;
  });
  $('#aiAzureResource').addEventListener('change', () => discover());
  applyProvider({ userChose: false });

  /* ---------------------------------------------------------------- discovery */
  function paintModels() {
    fillDatalist($('#aiModelList'), modelOptions(state.models, { want: 'chat', showAll: $('#aiShowAll').checked }));
    const imgs = $('#aiSeparateImage').checked ? state.imageModels : state.models;
    fillDatalist($('#aiImageModelList'), modelOptions(imgs, { want: 'image', showAll: $('#aiShowAll').checked }));
    fillDatalist($('#aiSttModelList'), modelOptions(state.models, { want: 'speech', showAll: false }));
  }
  $('#aiShowAll').addEventListener('change', paintModels);

  /** Fill an EMPTY field with a suggestion and say so; a field the admin filled is only advised. */
  function suggest(input, msgEl, id, words) {
    if (!id) return;
    if (!input.value.trim()) {
      input.value = id;
      msgEl.textContent = t(words.filled, { model: id });
    } else if (input.value.trim() !== id) {
      msgEl.textContent = t(words.other, { model: id });
    }
  }

  /** List the endpoint's models. `test`: run the Test call after (only on the admin's own action, never on page load: it costs a request on their bill). */
  async function discover({ test = true } = {}) {
    const base_url = $('#aiBaseUrl').value.trim();
    const msg = $('#aiModelMsg');
    if (!base_url) { msg.textContent = t('designer.ai.need_base_url'); return; }
    const seq = ++state.seq;
    msg.textContent = t('designer.ai.loading_models');
    try {
      const r = await api.aiListModels(base_url, $('#aiKey').value || undefined);
      if (seq !== state.seq) return;
      state.models = r.entries || (r.models || []).map((id) => ({ id, kind: 'other' }));
      paintModels();
      const n = state.models.filter((m) => m.kind === 'chat').length;
      msg.textContent = t('ai_settings.models_found', { n: state.models.length, chat: n });
      const sug = r.suggested || {};
      suggest($('#aiModel'), msg, sug.chat, { filled: 'ai_settings.preselected', other: 'ai_settings.suggested' });
      if (!$('#aiSeparateImage').checked && $('#aiImageProvider').value === 'openai') {
        suggest($('#aiImageModel'), $('#aiImageMsg'), sug.image, { filled: 'ai_settings.preselected', other: 'ai_settings.suggested' });
      } else if (!$('#aiSeparateImage').checked && !$('#aiImageProvider').value && sug.image && !$('#aiImageModel').value) {
        $('#aiImageMsg').textContent = t('ai_settings.images_available', { model: sug.image });
      }
      if (sug.speech && !$('#aiSttModel').value && $('#aiSttSame').checked) $('#aiSttModel').placeholder = sug.speech;
      if (test && $('#aiModel').value.trim()) runTest();
    } catch (e) {
      if (seq !== state.seq) return;
      msg.textContent = '';
      setStatus('error', (e && e.message) || t('designer.ai.models_failed'));
    }
  }
  $('#aiLoadModels').addEventListener('click', () => discover());
  let keyTimer = null;
  $('#aiKey').addEventListener('input', () => {
    clearTimeout(keyTimer);
    keyTimer = setTimeout(() => { if ($('#aiKey').value.trim().length >= 8) discover(); }, 700);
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
      paintModels();
      msg.textContent = t('ai_settings.image_models_found', { n: state.imageModels.filter((m) => m.kind === 'image').length });
      suggest($('#aiImageModel'), msg, (r.suggested || {}).image, { filled: 'ai_settings.preselected', other: 'ai_settings.suggested' });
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
  $('#aiImageProvider').addEventListener('change', syncImages);
  $('#aiSeparateImage').addEventListener('change', syncImages);
  syncImages();
  $('#aiSttSame').addEventListener('change', () => { $('#aiSttSeparate').hidden = $('#aiSttSame').checked; });

  /* ---------------------------------------------------------------- test */
  async function runTest() {
    const base_url = $('#aiBaseUrl').value.trim();
    const model = $('#aiModel').value.trim();
    if (!base_url || !model) { setStatus('error', t('ai_settings.need_model')); return; }
    setStatus('', t('ai_settings.testing'));
    $('#aiTestBtn').disabled = true;
    try {
      const r = await api.aiTest({ base_url, model, api_key: $('#aiKey').value || undefined });
      if (r && r.ok) setStatus('ok', t('ai_settings.working', { model, ms: r.ms }));
      else {
        const error = (r && r.error) || '';
        setStatus('error', t('ai_settings.test_failed', { error }));
      }
    } catch (e) {
      setStatus('error', (e && e.message) || t('ai_settings.test_failed', { error: '' }));
    } finally { $('#aiTestBtn').disabled = false; }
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
  async function saveStt() {
    const { base, key } = textEndpoint();
    const same = $('#aiSttSame').checked;
    const model = $('#aiSttModel').value.trim();
    const sttData = { base_url: same ? ((model && base) || '') : $('#aiSttBaseUrl').value.trim(), model };
    const sttKey = same ? key : $('#aiSttKey').value;
    if (sttKey) sttData.api_key = sttKey;
    const changed = !!sttKey || sttData.base_url !== (stt.base_url || '') || sttData.model !== (stt.model || '');
    if (!changed) return;
    stt = { ...stt, ...(await api.saveSttSettings(sttData)) };
  }

  $('#aiSaveBtn').addEventListener('click', async () => {
    const btn = $('#aiSaveBtn');
    btn.disabled = true;
    try {
      if (localActive()) {
        if (await privateAi.save()) await saveStt();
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
      await saveStt();
      cur = { ...cur, ...data, has_key: cur.has_key || !!key, has_image_key: separate ? (cur.has_image_key || !!data.image_api_key) : false };
      $('#aiKey').value = '';
      $('#aiImageKey').value = '';
      $('#aiSttKey').value = '';
      const warnings = (r && r.warnings) || [];
      renderWarnings(warnings);
      showToast(t(warnings.length ? 'ai_settings.saved_with_warnings' : 'designer.ai.saved'), warnings.length ? 'info' : 'success');
      import('./private-ai.js').then((m) => m.getPrivateAiStatus(true)).catch(() => {});
    } catch (e) {
      setStatus('error', (e && e.message) || t('designer.ai.save_failed'));
    } finally { btn.disabled = false; }
  });

  // Warnings about what is saved already (an address that is a website, credentials in a URL),
  // shown on arrival, and the model list when there is an endpoint to ask.
  renderWarnings(cur.warnings);
  if (cur.base_url && (cur.has_key || providerOf().local)) discover({ test: false });
}

/** Where every "AI settings" button now goes. Admins land on the section; others are told who can. */
export async function goToAiSettings() {
  let st = null;
  try { const m = await import('./private-ai.js'); st = await m.getPrivateAiStatus(); } catch { /* */ }
  if (st && st.can_configure === false) { showToast(t('private_ai.off_member'), 'info'); return; }
  window.location.hash = '#/settings?section=ai';
}
