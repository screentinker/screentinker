'use strict';

/*
 * "Which AI should I use?" in Settings > AI: the provider data (frontend/js/lib/ai-providers.js),
 * the panel (frontend/js/components/ai-provider-guide.js) and its wiring in ai-settings.js.
 *
 *   - ONE list: the picker and the guide read the same PROVIDERS, so neither can offer a provider
 *     the other does not know
 *   - the guide's claims agree with the code: "images" only where the picker says the address has
 *     /images/generations, example models are the kind server/lib/ai-models.js calls them
 *   - every computed i18n key exists (the static i18n test cannot see `ai_guide.cost.${id}`)
 *   - the panel is built by property: hostile text stays text, links are the fixed https constants
 *   - "Use" selects the provider; the instance's policy hides what it cannot use
 *
 * The two frontend modules import nothing (lib) or only the lib, so they load here as they ship.
 * There is no DOM harness in this project; the panel is built against a small fake document that
 * refuses innerHTML outright.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const aiModels = require('../lib/ai-models');

const FE = path.join(__dirname, '..', '..', 'frontend');
const read = (p) => fs.readFileSync(path.join(FE, p), 'utf8');
const EN = read('js/i18n/en.js');
const defined = new Set([...EN.matchAll(/^\s*'([^']+)'\s*:/gm)].map((m) => m[1]));
const SETTINGS = read('js/components/ai-settings.js');
const GUIDE_SRC = read('js/components/ai-provider-guide.js');
const LIB_SRC = read('js/lib/ai-providers.js');
const PRIVATE = read('js/components/private-ai.js');
const DOC = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'ai-providers.md'), 'utf8');

const load = (p) => import(pathToFileURL(path.join(FE, p)).href);

/* ---------------------------------------------------------------- a tiny document */

class FakeEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.text = '';
    this.className = '';
    this.type = '';
  }
  set textContent(v) { this.text = String(v); this.children = []; }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
  set innerHTML(_) { throw new Error(`innerHTML set on <${this.tagName}>`); }
  set outerHTML(_) { throw new Error('outerHTML set'); }
  insertAdjacentHTML() { throw new Error('insertAdjacentHTML'); }
  appendChild(c) { assert.ok(c instanceof FakeEl, 'only elements are appended'); this.children.push(c); return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  click() { for (const fn of this.listeners.click || []) fn({ type: 'click' }); }
  *walk() { yield this; for (const c of this.children) yield* c.walk(); }
  find(pred) { for (const e of this.walk()) if (pred(e)) return e; return null; }
  findAll(pred) { return [...this.walk()].filter(pred); }
}
const fakeDoc = { createElement: (tag) => new FakeEl(tag) };

const HOSTILE = '<img src=x onerror=alert(1)>';
/** A t() that returns hostile markup with the key in it, so every string is traceable and nasty. */
const hostileT = (key, vars) => `${HOSTILE}${key}${vars ? JSON.stringify(vars) : ''}`;

/* ---------------------------------------------------------------- one list */

test('the picker and the guide use one provider list', async () => {
  const { PROVIDERS } = await load('js/lib/ai-providers.js');
  assert.match(SETTINGS, /import \{[^}]*\bPROVIDERS\b[^}]*\} from '\.\.\/lib\/ai-providers\.js'/);
  assert.doesNotMatch(SETTINGS, /(const|let|var) PROVIDERS\s*=/, 'ai-settings.js keeps no list of its own');
  assert.match(SETTINGS, /\$\('#aiProvider'\)\.replaceChildren\(\.\.\.PROVIDERS\.map\(/, 'the picker options come from PROVIDERS');
  const ids = PROVIDERS.map((p) => p.id);
  for (const id of ['openai', 'azure', 'gemini', 'openrouter', 'xai', 'anthropic', 'atlascloud', 'ollama', 'lmstudio', 'other']) assert.ok(ids.includes(id), id);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');
  assert.equal(ids[ids.length - 1], 'other', 'providerOf() falls back to the last entry, "other"');
  // Every provider detectProvider() can return is in the list.
  const detect = SETTINGS.slice(SETTINGS.indexOf('export function detectProvider('), SETTINGS.indexOf('\n}\n', SETTINGS.indexOf('export function detectProvider(')));
  const returned = [...detect.matchAll(/return '([a-z]+)';/g)].map((m) => m[1]);
  assert.ok(returned.length >= 8);
  for (const r of returned) assert.ok(ids.includes(r), `detectProvider returns ${r}`);
});

test('every provider has complete guide facts', async () => {
  const { PROVIDERS, FEATURES, GUIDE_CHECKED } = await load('js/lib/ai-providers.js');
  assert.match(GUIDE_CHECKED, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(FEATURES, ['text', 'images', 'speech']);
  for (const p of PROVIDERS) {
    for (const f of FEATURES) assert.ok(['yes', 'no', 'some'].includes(p.caps[f]), `${p.id}.caps.${f}`);
    assert.ok(['easy', 'medium', 'advanced'].includes(p.setup), `${p.id}.setup`);
    assert.ok(['cloud', 'tenant', 'onprem', 'depends'].includes(p.where), `${p.id}.where`);
    assert.equal(typeof p.free, 'boolean');
    for (const k of ['chat', 'image', 'speech']) assert.equal(typeof p.models[k], 'string', `${p.id}.models.${k}`);
    for (const u of [p.keyUrl, p.pricingUrl, p.docsUrl]) if (u) assert.match(u, /^https:\/\/[a-z0-9.-]+\//, `${p.id}: ${u}`);
    assert.equal(!!p.local, p.where === 'onprem', `${p.id}: local exactly when on-premises`);
  }
});

/* ---------------------------------------------------------------- agrees with the code */

test('the guide claims images exactly where the picker has an images endpoint', async () => {
  const { PROVIDERS } = await load('js/lib/ai-providers.js');
  for (const p of PROVIDERS) {
    assert.equal(p.images, p.caps.images !== 'no', `${p.id}: images flag ${p.images} vs caps.images ${p.caps.images}`);
  }
  // The hosted credits card never claims text or captions (ai-hosted.js: image calls only).
  assert.match(GUIDE_SRC, /f === 'images' \? 'yes' : 'no'/);
});

test('example models are the kind ai-models.js calls them, and would be suggested', async () => {
  const { PROVIDERS } = await load('js/lib/ai-providers.js');
  let checked = 0;
  for (const p of PROVIDERS) {
    const { chat, image, speech } = p.models;
    if (chat) { assert.equal(aiModels.classifyModel(chat), 'chat', `${p.id} ${chat}`); checked++; }
    if (image && p.id !== 'azure') { assert.equal(aiModels.classifyModel(image), 'image', `${p.id} ${image}`); checked++; }
    if (speech && p.id !== 'azure') { assert.equal(aiModels.classifyModel(speech), 'speech', `${p.id} ${speech}`); checked++; }
    if (chat && p.caps.text === 'no') assert.fail(`${p.id} names a chat model but claims no text`);
    if (image && p.caps.images === 'no') assert.fail(`${p.id} names an image model but claims no images`);
    if (speech && p.caps.speech === 'no') assert.fail(`${p.id} names a speech model but claims no captions`);
  }
  assert.ok(checked >= 8);
  // Among a realistic list, the suggestion logic picks the guide's examples for OpenAI.
  const openai = PROVIDERS.find((p) => p.id === 'openai').models;
  const list = [openai.chat, 'gpt-6-luna', 'gpt-4o-mini', openai.image, 'dall-e-3', openai.speech, 'tts-1']
    .map((id) => ({ id, kind: aiModels.classifyModel(id) }));
  assert.equal(aiModels.suggestImageModel(list), openai.image);
  assert.equal(aiModels.suggestSpeechModel(list), openai.speech);
});

test('every computed string the guide uses has English words', async () => {
  const { PROVIDERS, FEATURES, LOCAL_COMPANIONS, guideOptions } = await load('js/lib/ai-providers.js');
  const need = ['ai_guide.title', 'ai_guide.lead', 'ai_guide.only_private', 'ai_guide.cost', 'ai_guide.privacy', 'ai_guide.models',
    'ai_guide.use', 'ai_guide.use_this', 'ai_guide.get_key', 'ai_guide.pricing', 'ai_guide.download', 'ai_guide.hosted.name', 'ai_guide.local_companions',
    'ai_guide.local_hidden', 'ai_guide.checked', 'ai_guide.docs_link', 'ai_guide.setup.none', 'ai_guide.cost.hosted',
    'ai_guide.privacy.hosted', 'ai_settings.hosted_link'];
  for (const p of PROVIDERS) {
    need.push(`ai_settings.provider.${p.id}`, `ai_guide.cost.${p.id}`, `ai_guide.privacy.${p.id}`, `ai_guide.note.${p.id}`, `ai_guide.setup.${p.setup}`);
  }
  for (const f of FEATURES) need.push(`ai_guide.feature.${f}`, `ai_guide.feature_tip.${f}`);
  for (const v of ['yes', 'no', 'some']) need.push(`ai_guide.cap.${v}`);
  for (const c of LOCAL_COMPANIONS) need.push(`ai_guide.companion.${c.id}`);
  const all = guideOptions({ status: { self_hosted: true }, hostedImages: true });
  for (const r of all.recs) need.push(`ai_guide.rec.${r.id}`, `ai_guide.rec.${r.id}_why`);
  for (const k of need) assert.ok(defined.has(k), k);
  // No em dashes in the new English.
  for (const m of EN.matchAll(/^\s*'(ai_guide\.[^']+)'\s*:\s*'((?:[^'\\]|\\.)*)'/gm)) assert.doesNotMatch(m[2], /\u2014/, m[1]);
  assert.match(EN, /'ai_guide\.use': '[^']*\{name\}/);
  assert.match(EN, /'ai_guide\.checked': '[^']*\{date\}/);
});

/* ---------------------------------------------------------------- the panel */

async function render({ status = { self_hosted: true }, hostedImages = true, t = hostileT } = {}) {
  const { guideOptions } = await load('js/lib/ai-providers.js');
  const { renderProviderGuide } = await load('js/components/ai-provider-guide.js');
  const picked = [];
  let hostedClicks = 0;
  const root = renderProviderGuide(fakeDoc, {
    t, options: guideOptions({ status, hostedImages }), onPick: (id) => picked.push(id), onHosted: () => { hostedClicks++; },
  });
  return { root, picked, hosted: () => hostedClicks };
}

test('⚠️ the panel is built by property: hostile text stays text, links are fixed https constants', async () => {
  const { PROVIDERS, LOCAL_COMPANIONS, DOCS_URL } = await load('js/lib/ai-providers.js');
  const { root } = await render();   // the fake document throws on any innerHTML
  assert.equal(root.tagName, 'DETAILS');
  assert.ok(root.textContent.includes(HOSTILE), 'strings arrive as text');
  const allowed = new Set([DOCS_URL, ...LOCAL_COMPANIONS.map((c) => c.url),
    ...PROVIDERS.flatMap((p) => [p.keyUrl, p.pricingUrl, p.docsUrl]).filter(Boolean)]);
  const links = root.findAll((e) => e.tagName === 'A');
  assert.ok(links.length >= 10);
  for (const a of links) {
    assert.ok(allowed.has(a.getAttribute('href')), a.getAttribute('href'));
    assert.equal(a.getAttribute('target'), '_blank');
    assert.equal(a.getAttribute('rel'), 'noopener noreferrer');
  }
  for (const e of root.walk()) for (const k of Object.keys(e.attrs)) assert.doesNotMatch(k, /^on/i, 'no inline handlers');
  // And in the source: no markup sinks at all.
  assert.doesNotMatch(GUIDE_SRC, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(LIB_SRC, /innerHTML|document\./);
});

test('"Use" on a card or a recommendation picks that provider; hosted goes to AI credits', async () => {
  const { root, picked, hosted } = await render();
  const card = (id) => root.find((e) => e.attrs['data-provider'] === id);
  const useBtn = (el) => el.find((e) => e.tagName === 'BUTTON');
  for (const id of ['openai', 'azure', 'ollama', 'other']) useBtn(card(id)).click();
  assert.deepEqual(picked, ['openai', 'azure', 'ollama', 'other']);
  const rec = (id) => root.find((e) => e.attrs['data-rec'] === id);
  useBtn(rec('easiest')).click();
  useBtn(rec('onsite')).click();
  useBtn(rec('microsoft')).click();
  assert.deepEqual(picked.slice(4), ['openai', 'ollama', 'azure']);
  useBtn(rec('nokey')).click();
  useBtn(card('hosted')).click();
  assert.equal(hosted(), 2);
  assert.equal(picked.length, 7, 'the hosted buttons never pick a provider');
  // The hosted card claims images only (ai-hosted.js makes image calls and nothing else).
  const hostedCaps = card('hosted').findAll((e) => e.tagName === 'LI').map((e) => e.className);
  assert.deepEqual(hostedCaps, ['ai-guide-cap is-no', 'ai-guide-cap is-yes', 'ai-guide-cap is-no']);
  // Each card shows its three capabilities.
  assert.equal(card('anthropic').findAll((e) => e.tagName === 'LI').length, 3);
  assert.ok(card('anthropic').find((e) => e.className === 'ai-guide-cap is-no'));
  // A card's button names its provider for a screen reader.
  assert.match(useBtn(card('xai')).getAttribute('aria-label'), /ai_guide\.use\{"name":".*ai_settings\.provider\.xai/);
});

test('policy: what this instance and organization cannot use is not offered', async () => {
  const { guideOptions } = await load('js/lib/ai-providers.js');
  const ids = (o) => o.providers.map((p) => p.id);
  const recs = (o) => o.recs.map((r) => r.id);

  const self = guideOptions({ status: { self_hosted: true }, hostedImages: false });
  assert.ok(ids(self).includes('ollama') && ids(self).includes('openai'));
  assert.deepEqual(recs(self), ['easiest', 'onsite', 'microsoft']);
  assert.equal(self.hosted, false);

  const cloud = guideOptions({ status: { self_hosted: false, allowed_hosts: [] }, hostedImages: true });
  assert.ok(!ids(cloud).includes('ollama') && !ids(cloud).includes('lmstudio'), 'no localhost providers on a hosted server');
  assert.ok(cloud.hiddenLocal);
  assert.deepEqual(recs(cloud), ['easiest', 'microsoft', 'nokey']);
  assert.equal(cloud.hosted, true);

  const allowed = guideOptions({ status: { self_hosted: false, allowed_hosts: ['ollama.lan'] } });
  assert.ok(ids(allowed).includes('ollama'), 'an operator-allowed host makes local options usable');
  assert.equal(allowed.hiddenLocal, false);

  const privNone = guideOptions({ status: { self_hosted: false, only_private: true, allowed_hosts: [] }, hostedImages: true });
  assert.deepEqual(ids(privNone), [], 'only-private on a hosted server with no allowed host: nothing could be saved');
  assert.deepEqual(recs(privNone), []);
  assert.equal(privNone.hiddenLocal, true, 'and the guide says why');
  assert.equal(privNone.hosted, false);

  const priv = guideOptions({ status: { self_hosted: false, only_private: true, allowed_hosts: ['10.0.0.5'] }, hostedImages: true });
  assert.deepEqual(ids(priv), ['ollama', 'lmstudio'], 'only-private: local options only');
  assert.deepEqual(recs(priv), ['onsite']);
  assert.equal(priv.hosted, false, 'only-private never offers hosted credits');
  assert.equal(priv.onlyPrivate, true);

  // Rendered: the hidden ones are really absent.
  const { root } = await render({ status: { self_hosted: true, only_private: true }, hostedImages: true });
  const shown = root.findAll((e) => e.attrs['data-provider']).map((e) => e.attrs['data-provider']);
  assert.deepEqual(shown, ['ollama', 'lmstudio']);
  assert.equal(guideOptions().providers.length, guideOptions({ status: {} }).providers.length);
});

test('a local provider is suggested at an address this server can reach', async () => {
  const { PROVIDERS, localBaseFor } = await load('js/lib/ai-providers.js');
  const ollama = PROVIDERS.find((p) => p.id === 'ollama');
  const lms = PROVIDERS.find((p) => p.id === 'lmstudio');
  assert.equal(localBaseFor(ollama, { self_hosted: true }), 'http://localhost:11434/v1');
  assert.equal(localBaseFor(ollama, { self_hosted: false, allowed_hosts: ['ollama.lan'] }), 'http://ollama.lan:11434/v1');
  assert.equal(localBaseFor(lms, { self_hosted: false, allowed_hosts: ['10.0.0.5'] }), 'http://10.0.0.5:1234/v1');
  assert.equal(localBaseFor(ollama, { self_hosted: false, allowed_hosts: ['fd00::5'] }), 'http://[fd00::5]:11434/v1');
  assert.equal(localBaseFor(ollama, { self_hosted: false, allowed_hosts: [] }), '', 'never localhost on a hosted server');
  assert.equal(localBaseFor(ollama, { self_hosted: false, allowed_hosts: ['evil/x@y'] }), '', 'a host, nothing else');
  assert.equal(localBaseFor(PROVIDERS.find((p) => p.id === 'openai'), { self_hosted: true }), '');
});

test('Settings > AI mounts the guide and "Use" selects the provider, then goes to the key', () => {
  assert.match(SETTINGS, /import \{ renderProviderGuide \} from '\.\/ai-provider-guide\.js'/);
  assert.match(SETTINGS, /<div id="aiGuide"><\/div>/);
  // The guide sits above the provider picker.
  assert.ok(SETTINGS.indexOf('id="aiGuide"') < SETTINGS.indexOf('id="aiProvider"'));
  const start = SETTINGS.indexOf('function pickFromGuide(');
  assert.ok(start > 0, 'pickFromGuide is gone');
  const body = SETTINGS.slice(start, SETTINGS.indexOf('\n  }\n', start));
  assert.match(body, /\$\('#aiProvider'\)\.value = id;/);
  assert.match(body, /\$\('#aiProvider'\)\.dispatchEvent\(new Event\('change'/, 'the same path as choosing in the picker (fills the address)');
  assert.match(body, /#aiKey/);
  assert.match(body, /scrollIntoView/);
  assert.match(body, /\.focus\(/);
  assert.match(SETTINGS, /guideOptions\(\{ status, hostedImages: !!\(hosted && hosted\.enabled\) && !status\.only_private \}\)/);
  assert.match(body, /p\.local \|\| !p\.base\) target = \$\('#aiBaseUrl'\)/, '"Other" and local servers go to the address');
  assert.match(body, /localBaseFor\(p, pstatus\)/, 'never localhost on a hosted server');
  assert.doesNotMatch(SETTINGS, /pb\.value = p\.base/, 'applyProvider suggests via localBaseFor too');
});

test('docs/ai-providers.md has the same providers and is linked from the guide', async () => {
  const { PROVIDERS, DOCS_URL, GUIDE_CHECKED } = await load('js/lib/ai-providers.js');
  assert.match(DOCS_URL, /\/docs\/ai-providers\.md$/);
  assert.ok(DOC.includes(GUIDE_CHECKED), 'the docs page carries the same checked date');
  for (const p of PROVIDERS) {
    const name = String(EN.match(new RegExp(`'ai_settings\\.provider\\.${p.id}': '([^'(]+)`))[1]).trim();
    assert.ok(DOC.includes(name), `docs mention ${name}`);
  }
  assert.doesNotMatch(DOC, /\u2014/, 'no em dashes');
  assert.match(DOC, /## Sources/);
});

test('"Only allow private AI" switched on the page: the guide follows what was saved, and hosted credits come back', () => {
  // private-ai.js reports the policy in force once the save settles: the new value when saved, the
  // old one (the box is put back) when refused.
  const start = PRIVATE.indexOf("host.querySelector('[data-policy]')?.addEventListener('change'");
  assert.ok(start > 0, 'the policy switch handler is gone');
  const handler = PRIVATE.slice(start, PRIVATE.indexOf('\n  });', start));
  const tryPart = handler.slice(handler.indexOf('try {'), handler.indexOf('} catch'));
  const catchPart = handler.slice(handler.indexOf('} catch'));
  assert.match(tryPart, /await api\.privateAiPolicy\(on\);[\s\S]*policySettled\(on, true\);/, 'saved: the new value');
  assert.match(catchPart, /e\.target\.checked = !on;[\s\S]*policySettled\(!on, false\);/, 'refused: the value put back');
  assert.match(PRIVATE, /host\.dispatchEvent\(new CustomEvent\('private-ai:policy', \{\s*bubbles: true, detail: \{ only_private: !!onlyPrivate, saved: !!saved \}/);

  // ai-settings.js listens on its own host (the private block is inside it, so the event bubbles there).
  const ls = SETTINGS.indexOf("host.addEventListener('private-ai:policy'");
  assert.ok(ls > 0, 'Settings > AI no longer follows the policy switch');
  const listener = SETTINGS.slice(ls, SETTINGS.indexOf('\n  });', ls));
  assert.match(listener, /pstatus = \{ \.\.\.pstatus, only_private: onlyPrivate \};/);
  assert.match(listener, /if \(!onlyPrivate && e\.detail && e\.detail\.saved\) \{[\s\S]*hosted = await api\.aiHostedStatus\(\);/, 'turned off: hosted status asked again');
  assert.match(listener, /renderGuide\(pstatus,/, 'redrawn on every outcome, refused saves included');
  assert.doesNotMatch(listener.slice(0, listener.indexOf('renderGuide(')), /return;/, 'no path skips the redraw');
  // A stale hosted answer never offers credits to an only-private organization.
  assert.match(SETTINGS, /hostedImages: !!\(hosted && hosted\.enabled\) && !status\.only_private/);
});

test('the guide re-renders correctly for each policy outcome', async () => {
  const { guideOptions } = await load('js/lib/ai-providers.js');
  const base = { self_hosted: true, only_private: false };
  // What renderGuide computes for: policy on (saved), refused (still off), off again with credits.
  const on = guideOptions({ status: { ...base, only_private: true }, hostedImages: false });
  const refused = guideOptions({ status: base, hostedImages: true });
  assert.deepEqual(on.providers.map((p) => p.id), ['ollama', 'lmstudio']);
  assert.equal(on.hosted, false);
  assert.ok(refused.providers.some((p) => p.id === 'openai'));
  assert.equal(refused.hosted, true, 'credits back once the policy is off and hosted status says so');
});
