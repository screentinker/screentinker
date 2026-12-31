/*
 * The AI providers Settings > AI offers, in ONE place: the picker's presets (the API address each one
 * serves, where to get a key) and the "Which AI should I use?" guide's facts about each one (what it
 * can power in ScreenTinker, how it bills, where the data goes, how hard it is to set up).
 * docs/ai-providers.md is the long form of the same table; keep the two in step.
 *
 * Plain data and pure functions, no imports, so server tests load it as it ships.
 *
 * ⚠️ FACTS HERE DATE. Providers rename models and change prices every few months. GUIDE_CHECKED is
 * the day each row was checked against the provider's own documentation (sources in
 * docs/ai-providers.md); the guide shows it, and links to the pricing page instead of quoting prices.
 * Model ids are EXAMPLES the guide shows; the real choice comes from the endpoint's own model list
 * (server/lib/ai-models.js suggests one after a key is pasted).
 *
 * `images` (the picker's flag): the provider has an OpenAI-style /images/generations endpoint at the
 * same address. `caps`: what ScreenTinker can use it for, 'yes' | 'no' | 'some' (depends on the
 * server or the deployment):
 *   text    slides and designs from a sentence, starter sign sets, translation (a chat model)
 *   images  AI backgrounds and layered designs (an image model on /images/generations)
 *   speech  generated captions (POST /audio/transcriptions answering WebVTT)
 */

export const GUIDE_CHECKED = '2026-12-03';

export const PROVIDERS = [
  {
    id: 'openai', base: 'https://api.openai.com/v1', images: true, keyUrl: 'https://platform.openai.com/api-keys',
    caps: { text: 'yes', images: 'yes', speech: 'yes' }, setup: 'easy', where: 'cloud', free: false,
    pricingUrl: 'https://developers.openai.com/api/docs/pricing',
    models: { chat: 'gpt-6.2-astra', image: 'gpt-image-2.6-sunburst', speech: 'whisper-1' },
  },
  {
    id: 'azure', base: '', images: true, keyUrl: 'https://portal.azure.com/',
    caps: { text: 'yes', images: 'yes', speech: 'some' }, setup: 'medium', where: 'tenant', free: false,
    pricingUrl: 'https://azure.microsoft.com/en-us/pricing/details/azure-openai/',
    // Azure model names are the admin's own deployment names; nothing to show as an example.
    models: { chat: '', image: '', speech: '' },
  },
  {
    id: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', images: true, keyUrl: 'https://aistudio.google.com/apikey',
    caps: { text: 'yes', images: 'yes', speech: 'no' }, setup: 'easy', where: 'cloud', free: true,
    pricingUrl: 'https://aistudio.google.com/docs/pricing',
    models: { chat: 'gemini-3.8-flash', image: 'gemini-2.5-flash-image', speech: '' },
  },
  {
    id: 'openrouter', base: 'https://openrouter.ai/api/v1', images: false, keyUrl: 'https://openrouter.ai/keys',
    caps: { text: 'yes', images: 'no', speech: 'no' }, setup: 'easy', where: 'cloud', free: false,
    pricingUrl: 'https://openrouter.ai/pricing',
    models: { chat: '', image: '', speech: '' },
  },
  {
    id: 'xai', base: 'https://api.x.ai/v1', images: true, keyUrl: 'https://console.x.ai/',
    caps: { text: 'yes', images: 'yes', speech: 'no' }, setup: 'easy', where: 'cloud', free: false,
    pricingUrl: 'https://docs.grok.com/developers/models',
    models: { chat: 'grok-4.7', image: 'grok-imagine-image-2.0', speech: '' },
  },
  {
    id: 'anthropic', base: 'https://api.anthropic.com/v1', images: false, keyUrl: 'https://platform.claude.com/settings/keys',
    caps: { text: 'yes', images: 'no', speech: 'no' }, setup: 'easy', where: 'cloud', free: false,
    pricingUrl: 'https://claude.com/pricing',
    models: { chat: 'claude-sonnet-5-5', image: '', speech: '' },
  },
  {
    id: 'ollama', base: 'http://localhost:11434/v1', images: false, local: true, keyUrl: '',
    caps: { text: 'yes', images: 'no', speech: 'no' }, setup: 'medium', where: 'onprem', free: true,
    pricingUrl: '', docsUrl: 'https://ollama.com/download',
    models: { chat: 'llama3.1:8b', image: '', speech: '' },
  },
  {
    id: 'lmstudio', base: 'http://localhost:1234/v1', images: false, local: true, keyUrl: '',
    caps: { text: 'yes', images: 'no', speech: 'no' }, setup: 'medium', where: 'onprem', free: true,
    pricingUrl: '', docsUrl: 'https://lmstudio.ai/download',
    models: { chat: '', image: '', speech: '' },
  },
  {
    id: 'atlascloud', base: 'https://api.atlascloud.ai/v1', images: false, keyUrl: 'https://console.atlascloud.ai/api-keys?utm_source=github&utm_medium=link&utm_campaign=screentinker',
    caps: { text: 'yes', images: 'no', speech: 'no' }, setup: 'easy', where: 'cloud', free: false,
    pricingUrl: 'https://www.atlascloud.ai/pricing?utm_source=github&utm_medium=link&utm_campaign=screentinker',
    models: { chat: '', image: '', speech: '' },
  },
  {
    id: 'other', base: '', images: true, keyUrl: '',
    caps: { text: 'yes', images: 'some', speech: 'some' }, setup: 'advanced', where: 'depends', free: false,
    pricingUrl: '',
    models: { chat: '', image: '', speech: '' },
  },
];

/*
 * What runs beside a local text model, for the "must stay on-site" advice: they are chosen in other
 * fields (Images > provider, Speech-to-text address), not in the provider picker.
 */
export const LOCAL_COMPANIONS = [
  { id: 'sdcpp', kind: 'images', url: 'https://github.com/leejet/stable-diffusion.cpp' },
  { id: 'comfyui', kind: 'images', url: 'https://github.com/Comfy-Org/ComfyUI' },
  { id: 'speaches', kind: 'speech', url: 'https://github.com/speaches-ai/speaches' },
];

/** The ScreenTinker features each capability powers, in the order the guide lists them. */
export const FEATURES = ['text', 'images', 'speech'];

/**
 * The address to suggest for a local provider: its usual localhost address on a self-hosted server;
 * on a hosted one "localhost" is the ScreenTinker server itself, so the organization's first
 * operator-allowed host on the provider's usual port, or nothing.
 */
export function localBaseFor(p, status = {}) {
  if (!p || !p.local) return '';
  const st = status || {};
  if (st.self_hosted) return p.base;
  const h = Array.isArray(st.allowed_hosts) ? String(st.allowed_hosts[0] || '') : '';
  if (!/^[a-z0-9.:-]+$/i.test(h)) return '';
  let port = '';
  try { port = new URL(p.base).port; } catch { /* */ }
  return `http://${h.includes(':') ? `[${h}]` : h}${port ? `:${port}` : ''}/v1`;
}

export const DOCS_URL = 'https://github.com/screentinker/screentinker/blob/main/docs/ai-providers.md';

/**
 * Which guide entries this instance and organization can actually use. Pure; `status` is
 * /api/ai/private/status (self_hosted, only_private, allowed_hosts) and `hostedImages` whether
 * /api/ai/hosted/status says hosted credits are on.
 *
 *   only_private   only providers that run on the organization's own network, and no hosted credits
 *                  (the server refuses both for such an organization anyway); on a hosted server
 *                  with no allowed host that is nothing at all, and the guide says why
 *   hosted server  no Ollama / LM Studio: "localhost" there is the ScreenTinker server, and a server
 *                  on the customer's network is reachable only through an operator-allowed host,
 *                  so they are shown only once this organization has one
 */
export function guideOptions({ status = {}, hostedImages = false } = {}) {
  const st = status || {};
  const onlyPrivate = !!st.only_private;
  const localReachable = !!st.self_hosted || (Array.isArray(st.allowed_hosts) && st.allowed_hosts.length > 0);
  // Only-private on a hosted server with no allowed host yet: nothing here could be saved.
  const providers = PROVIDERS.filter((p) => (p.local ? localReachable : !onlyPrivate));
  const has = (id) => providers.some((p) => p.id === id);
  const recs = [];
  if (has('openai')) recs.push({ id: 'easiest', provider: 'openai' });
  if (has('ollama')) recs.push({ id: 'onsite', provider: 'ollama' });
  if (has('azure')) recs.push({ id: 'microsoft', provider: 'azure' });
  const hosted = !!hostedImages && !onlyPrivate;
  if (hosted) recs.push({ id: 'nokey', provider: '' });
  return {
    providers,
    recs,
    hosted,
    hiddenLocal: !localReachable,
    onlyPrivate,
  };
}
