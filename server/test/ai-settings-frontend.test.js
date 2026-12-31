'use strict';

/*
 * Settings > AI (frontend/js/components/ai-settings.js), checked from source. The section is driven
 * in a real browser by the smoke run; this pins what would ship broken quietly:
 *
 *   - every warning code the server can send, every provider and every model kind has English words
 *     (they are COMPUTED keys, which the static i18n test cannot see)
 *   - nothing from an endpoint reaches the page as markup: model ids, errors and replies go through
 *     textContent / option.value / option.label, and the one innerHTML template escapes every value
 *   - the provider presets are addresses the server's own URL advice accepts
 *   - the old dialog and every "AI settings" button lead to the section
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const aiModels = require('../lib/ai-models');

const FE = path.join(__dirname, '..', '..', 'frontend');
const read = (p) => fs.readFileSync(path.join(FE, p), 'utf8');
const EN = read('js/i18n/en.js');
const defined = new Set([...EN.matchAll(/^\s*'([^']+)'\s*:/gm)].map((m) => m[1]));
const SRC = read('js/components/ai-settings.js');
// The provider presets live in one list shared with the "Which AI should I use?" guide.
const PRESETS = read('js/lib/ai-providers.js');
const LIB = fs.readFileSync(path.join(__dirname, '..', 'lib', 'ai-models.js'), 'utf8');
const CAPTIONS = fs.readFileSync(path.join(__dirname, '..', 'lib', 'a11y', 'captions.js'), 'utf8');
// routes/ai.js, plus the speech-to-text save's warnings (only saveStt: captions has error codes too).
const ROUTE = fs.readFileSync(path.join(__dirname, '..', 'routes', 'ai.js'), 'utf8')
  + CAPTIONS.slice(CAPTIONS.indexOf('function saveStt('), CAPTIONS.indexOf('return { ok: true, settings'));

test('every warning code the server sends has English words (with and without a suggestion)', () => {
  const codes = new Set([...LIB.matchAll(/\{ code: '([a-z_]+)'/g), ...ROUTE.matchAll(/\{ code: '([a-z_]+)'/g)].map((m) => m[1]));
  for (const c of ['not_api_site', 'missing_api_path', 'url_credentials', 'model_not_listed', 'image_model_wrong_kind', 'image_key_missing', 'stt_key_missing', 'key_cleared']) assert.ok(codes.has(c), c);
  for (const c of codes) assert.ok(defined.has(`ai_settings.warn.${c}`), `ai_settings.warn.${c}`);
  for (const c of ['model_not_listed', 'text_model_wrong_kind', 'image_model_wrong_kind']) assert.ok(defined.has(`ai_settings.warn.${c}_suggest`), c);
  assert.ok(defined.has('ai_settings.warn.not_api_site_none'));
});

test('every provider and model kind has a label', () => {
  const ids = [...PRESETS.matchAll(/\{\s*id: '([a-z]+)', base:/g)].map((m) => m[1]);
  assert.ok(ids.length >= 9);
  for (const id of ids) assert.ok(defined.has(`ai_settings.provider.${id}`), id);
  for (const k of aiModels.KINDS) assert.ok(defined.has(`ai_settings.kind.${k}`), k);
});

test('the provider presets are addresses the server accepts without advice', () => {
  const bases = [...PRESETS.matchAll(/base: '(https?:\/\/[^']+)'/g)].map((m) => m[1]);
  assert.ok(bases.includes('https://generativelanguage.googleapis.com/v1beta/openai'));
  for (const b of bases) assert.deepEqual(aiModels.urlWarnings(b, 'base_url'), [], b);
});

/* Pure helpers, evaluated from the module's own source. */
function fn(name) {
  const start = SRC.indexOf(`export function ${name}(`);
  assert.ok(start >= 0, name);
  const end = SRC.indexOf('\n}\n', start);
  const body = SRC.slice(start, end + 2).replace('export function', 'function');
  const f = vm.runInNewContext(`${body}; ${name}`, { URL });
  // Results are copied into this realm, so deepEqual compares values, not another context's prototypes.
  return (...args) => JSON.parse(JSON.stringify(f(...args)));
}

test('a saved endpoint maps onto its provider by host, and Azure input becomes the v1 address', () => {
  const detect = fn('detectProvider');
  assert.equal(detect('https://api.openai.com/v1'), 'openai');
  assert.equal(detect('https://contoso.openai.azure.com/openai/v1'), 'azure');
  assert.equal(detect('https://contoso.services.ai.azure.com/openai/v1'), 'azure');
  assert.equal(detect('https://generativelanguage.googleapis.com/v1beta/openai'), 'gemini');
  assert.equal(detect('https://openrouter.ai/api/v1'), 'openrouter');
  assert.equal(detect('https://api.atlascloud.ai/v1'), 'atlascloud');
  assert.equal(detect('http://192.168.1.9:11434/v1'), 'ollama');
  assert.equal(detect('https://onehop.ai/v1'), 'other');
  assert.equal(detect(''), '');
  const az = fn('azureBaseUrl');
  assert.equal(az('contoso'), 'https://contoso.openai.azure.com/openai/v1');
  assert.equal(az('https://contoso.openai.azure.com/openai/deployments/x?api-version=1'), 'https://contoso.openai.azure.com/openai/v1');
  assert.equal(az('contoso-img.services.ai.azure.com'), 'https://contoso-img.services.ai.azure.com/openai/v1');
  assert.equal(az('https://evil.example.com'), '', 'only an Azure host becomes an Azure address');
  for (const b of ['contoso', 'contoso.openai.azure.com']) assert.deepEqual(aiModels.urlWarnings(az(b), 'base_url'), []);
});

test('⚠️ endpoint text never reaches the page as markup', () => {
  // One innerHTML, the static template; every interpolation in it is esc()'d or a fixed literal.
  const assigns = [...SRC.matchAll(/\.innerHTML\s*=/g)];
  assert.equal(assigns.length, 1, 'only the template uses innerHTML');
  const start = SRC.indexOf('host.innerHTML = `');
  const end = SRC.indexOf('`;', start);
  const tpl = SRC.slice(start + 'host.innerHTML = `'.length, end);
  const holes = [...tpl.matchAll(/\$\{([^`]*?)\}(?=[^}]|$)/g)].map((m) => m[1].trim());
  assert.ok(holes.length > 20);
  assert.doesNotMatch(tpl, /`[^`]*\$\{/, 'no nested template inside the markup');
  for (const h of holes) {
    assert.ok(/^esc\(/.test(h), `unescaped interpolation: \${${h}}`);
  }
  // Model ids into options by property; warnings, errors, replies, notes by textContent.
  assert.match(SRC, /o\.value = id;\s*o\.textContent = id;/);
  assert.match(SRC, /og\.label = t\(/);
  assert.match(SRC, /li\.textContent = warningText\(w\);/);
  assert.match(SRC, /el\.textContent = text \|\| '';/);
  assert.doesNotMatch(SRC, /insertAdjacentHTML|outerHTML|document\.write/);
});

test('the help links open safely', () => {
  assert.match(SRC, /id="aiKeyHelp" target="_blank" rel="noopener noreferrer"/);
  for (const m of PRESETS.matchAll(/keyUrl: '([^']*)'/g)) if (m[1]) assert.match(m[1], /^https:\/\//);
});

/* ---------------------------------------------------------------- choosing models */

const pickModels = () => fn('pickModels');
const OPENAI = [
  ['tts-1-hd-1106', 'speech'], ['whisper-1', 'speech'], ['text-embedding-3-small', 'embedding'], ['omni-moderation-latest', 'moderation'],
  ['gpt-4o', 'chat'], ['gpt-5.1', 'chat'], ['gpt-image-1', 'image'], ['dall-e-3', 'image'], ['my-finetune', 'other'],
].map(([id, kind]) => ({ id, kind }));
const SUG = { chat: 'gpt-5.1', image: 'gpt-image-1', speech: 'whisper-1' };

test('pickModels: an empty text model gets the suggested one, and says so', () => {
  const r = pickModels()({ entries: OPENAI, suggested: SUG, model: '', imageProvider: 'openai', imageModel: 'dall-e-3' });
  assert.equal(r.model, 'gpt-5.1');
  assert.equal(r.imageModel, 'dall-e-3', 'a chosen image model stays');
  assert.deepEqual(r.notes.map((n) => n.key), ['ai_settings.auto_chat']);
});

test('pickModels: THE CASE SEEN: a speech model in the text field is replaced, with the reason', () => {
  for (const wrong of ['tts-1-hd-1106', 'whisper-1', 'text-embedding-3-small', 'omni-moderation-latest', 'gpt-image-1']) {
    const r = pickModels()({ entries: OPENAI, suggested: SUG, model: wrong, imageProvider: 'openai', imageModel: 'gpt-image-1' });
    assert.equal(r.model, 'gpt-5.1', wrong);
    const n = r.notes.find((x) => x.field === 'model');
    assert.equal(n.key, 'ai_settings.auto_chat_replaced');
    assert.equal(n.vars.was, wrong);
  }
});

test('pickModels: a chat model, or a name the list does not know, is kept and only advised', () => {
  for (const kept of ['gpt-4o', 'my-finetune', 'not-in-the-list']) {
    const r = pickModels()({ entries: OPENAI, suggested: SUG, model: kept, imageProvider: 'openai', imageModel: 'gpt-image-1' });
    assert.equal(r.model, kept);
    assert.ok(r.notes.every((n) => n.key !== 'ai_settings.auto_chat_replaced'));
  }
  const same = pickModels()({ entries: OPENAI, suggested: SUG, model: 'gpt-5.1', imageProvider: 'openai', imageModel: 'gpt-image-1' });
  assert.deepEqual(same.notes, [], 'nothing to say when the choice is already the suggestion');
});

test('pickModels: images Off and the endpoint makes images -> on, with the newest image model, said', () => {
  const r = pickModels()({ entries: OPENAI, suggested: SUG, model: 'gpt-5.1', imageProvider: '', imageModel: '' });
  assert.equal(r.imageProvider, 'openai');
  assert.equal(r.imageModel, 'gpt-image-1');
  assert.deepEqual(r.notes.map((n) => n.key), ['ai_settings.auto_image_on']);
  // ...but not when the page merely opened, and not for a separate image endpoint
  const quiet = pickModels()({ entries: OPENAI, suggested: SUG, model: 'gpt-5.1', imageProvider: '', enableImages: false });
  assert.equal(quiet.imageProvider, '');
  const sep = pickModels()({ entries: OPENAI, suggested: SUG, model: 'gpt-5.1', imageProvider: '', separateImages: true });
  assert.equal(sep.imageProvider, '');
  // no image models offered: nothing turned on
  const none = pickModels()({ entries: OPENAI.filter((m) => m.kind !== 'image'), suggested: { chat: 'gpt-5.1' }, model: 'gpt-5.1', imageProvider: '' });
  assert.equal(none.imageProvider, '');
});

test('pickModels: an empty or wrong-kind image model gets the suggested one', () => {
  const e = pickModels()({ entries: OPENAI, suggested: SUG, model: 'gpt-5.1', imageProvider: 'openai', imageModel: '' });
  assert.equal(e.imageModel, 'gpt-image-1');
  const w = pickModels()({ entries: OPENAI, suggested: SUG, model: 'gpt-5.1', imageProvider: 'openai', imageModel: 'gpt-4o' });
  assert.equal(w.imageModel, 'gpt-image-1');
  assert.equal(w.notes[0].key, 'ai_settings.auto_image_replaced');
  // sd.cpp / ComfyUI checkpoints are never touched
  const sd = pickModels()({ entries: OPENAI, suggested: SUG, model: 'gpt-5.1', imageProvider: 'sdcpp', imageModel: 'sd_xl_base_1.0' });
  assert.equal(sd.imageModel, 'sd_xl_base_1.0');
});

test('every note the picker can write has English words', () => {
  for (const m of SRC.matchAll(/key: '(ai_settings\.[a-z_]+)'/g)) assert.ok(defined.has(m[1]), m[1]);
  for (const k of aiModels.KINDS) assert.ok(defined.has(`ai_settings.group.${k}`), k);
});

test('groupModels: the wanted kind first, then unknown names, then the rest', () => {
  const g = fn('groupModels')(OPENAI, 'chat');
  assert.deepEqual(g.map((x) => x.kind), ['chat', 'other', 'image', 'speech', 'embedding', 'moderation']);
  assert.deepEqual(g[0].ids, ['gpt-4o', 'gpt-5.1']);
  assert.equal(fn('groupModels')(OPENAI, 'image')[0].kind, 'image');
});

test('the pickers are real <select>s over a typed field, not a datalist', () => {
  for (const id of ['aiModelSelect', 'aiImageModelSelect', 'aiSttModelSelect']) assert.match(SRC, new RegExp(`<select id="${id}"`));
  assert.doesNotMatch(SRC, /<datalist|list="/);
  assert.match(SRC, /wirePicker\('#aiModelSelect', '#aiModel'/);
  // Page load lists models but never spends a Test call or switches paid images on.
  assert.match(SRC, /discover\(\{ test: false \}\);\n\}/);
  assert.match(SRC, /enableImages: test,/);
  assert.match(SRC, /api\.aiSaveSettings\(\{ \.\.\.data, check: true \}\)/);
});

test('review fixes on #1062: Azure, page open, Test order, key state, STT, labels', () => {
  // (1) Azure never keeps the previous provider's address, and nothing is sent until the resource gives one.
  const ap = SRC.slice(SRC.indexOf('function applyProvider('), SRC.indexOf("$('#aiProvider').addEventListener"));
  assert.match(ap, /if \(p\.id === 'azure'\) \{[\s\S]*detectProvider\(\$\('#aiBaseUrl'\)\.value\.trim\(\)\) !== 'azure'\) \$\('#aiBaseUrl'\)\.value = azureBaseUrl\(/);
  assert.match(ap, /if \(\$\('#aiBaseUrl'\)\.value\) discover\(\);\s*return;/);
  assert.match(SRC, /providerOf\(\)\.id === 'azure' && detectProvider\(base_url\) !== 'azure'\) \{ msg\.textContent = t\('ai_settings\.need_azure_resource'\); return; \}/);
  // (2) the page opening only offers; choosing happens when the admin asked
  assert.match(SRC, /if \(test\) applyPicks\(picked\); else offerPicks\(picked\);/);
  // (4) only the latest Test writes the status
  const rt = SRC.slice(SRC.indexOf('async function runTest('), SRC.indexOf("$('#aiTestBtn').addEventListener"));
  assert.match(rt, /const seq = \+\+state\.testSeq;/);
  assert.equal((rt.match(/if \(seq !== state\.testSeq\) return;/g) || []).length, 2);
  // (5) key placeholders follow what the server kept
  assert.match(SRC, /cur = \{ \.\.\.cur, \.\.\.\(await api\.aiGetSettings\(\)\) \};[\s\S]{0,200}keyPlaceholders\(\);/);
  // (6) speech-to-text is offered, never filled in
  assert.doesNotMatch(SRC, /\.placeholder = sug\.speech/);
  assert.match(SRC, /offer\(\$\('#aiSttMsg'\), t\('ai_settings\.suggested', \{ model: sug\.speech \}\), \$\('#aiSttModel'\), sug\.speech\);/);
  // (8) visible labels point at the type-a-name fields, the pickers carry their own names
  for (const id of ['aiModel', 'aiImageModel', 'aiSttModel']) assert.match(SRC, new RegExp(`<label for="${id}">`), id);
  for (const id of ['aiModelSelect', 'aiImageModelSelect', 'aiSttModelSelect']) {
    assert.doesNotMatch(SRC, new RegExp(`<label for="${id}">`), id);
    assert.match(SRC, new RegExp(`<select id="${id}" class="input" hidden aria-label="\\$\\{esc\\(`), id);
  }
  for (const k of ['ai_settings.offer_wrong_kind', 'ai_settings.use_model', 'ai_settings.need_azure_resource']) assert.ok(defined.has(k), k);
});

test('speech-to-text save warnings are shown with the others', () => {
  assert.match(SRC, /const \{ warnings: sttWarnings, \.\.\.rest \} = saved \|\| \{\};/);
  assert.match(SRC, /const warnings = \[\.\.\.fromSettings, \.\.\.sttWarnings\];/);
  assert.match(SRC, /renderWarnings\(sw\);/, 'in Local / private mode too');
});

test('when the STT save ran, its warnings replace the settings PUT\'s stt_key_missing', () => {
  // Evaluate the Save handler's merge on its own: the same two lines, with the inputs varied.
  const ranLine = 'const sttWarnings = Array.isArray(sttRan) ? sttRan : [];';
  assert.ok(SRC.includes('const sttRan = await saveStt();') && SRC.includes(ranLine));
  const start = SRC.indexOf('const fromSettings = ');
  const endMark = 'const warnings = [...fromSettings, ...sttWarnings];';
  const end = SRC.indexOf(endMark);
  assert.ok(start > 0 && end > start);
  const body = ranLine + SRC.slice(start, end + endMark.length);
  const merge = vm.runInNewContext(`(function (input, r) { const sttRan = input.sttRan; ${body}; return JSON.stringify(warnings.map((w) => w.code)); })`, {});
  const put = { warnings: [{ code: 'stt_key_missing' }, { code: 'image_key_missing' }] };
  // STT moved with text and saved its key: no false "no key"
  assert.equal(merge({ sttRan: [] }, put), '["image_key_missing"]');
  // STT save ran and itself found no key: its own warning is shown, once
  assert.equal(merge({ sttRan: [{ code: 'stt_key_missing' }] }, put), '["image_key_missing","stt_key_missing"]');
  // STT had nothing to save: the settings PUT's warning stands
  assert.equal(merge({ sttRan: undefined }, put), '["stt_key_missing","image_key_missing"]');
});

test('API key fields opt out of password managers', () => {
  const inputs = [...SRC.matchAll(/<input id="(aiKey|aiImageKey|aiSttKey)"[^>]*>/g), ...read('js/components/private-ai.js').matchAll(/<input id="(paiKey)"[^>]*>/g)];
  assert.equal(inputs.length, 4);
  for (const [tag, id] of inputs) {
    assert.match(tag, /autocomplete="new-password"/, id);
    assert.match(tag, /data-1p-ignore/, id);
    assert.match(tag, /data-lpignore="true"/, id);
    const name = (tag.match(/name="([^"]+)"/) || [])[1];
    assert.ok(name && !/pass/i.test(name), `${id} has a name without "password"`);
  }
});

test('Settings mounts the section, and every old way in leads there', () => {
  const settings = read('js/views/settings.js');
  assert.match(settings, /id="aiSettingsCard"/);
  assert.match(settings, /mountAiSettings\(aiCard\)/);
  assert.match(settings, /section === 'ai'/);
  const shim = read('js/components/ai-settings-modal.js');
  assert.match(shim, /return goToAiSettings\(\);/);
  for (const v of ['js/views/designer.js', 'js/views/slides.js', 'js/views/accessibility.js', 'js/components/private-ai.js']) {
    assert.doesNotMatch(read(v), /openAiSettingsModal\(\{/, `${v} still opens the old dialog`);
  }
  // The editors open Settings in a new tab, so unsaved work there survives.
  for (const v of ['js/views/designer.js', 'js/views/slides.js']) {
    assert.match(read(v), /window\.open\('#\/settings\?section=ai', '_blank', 'noopener'\);/, v);
  }
  assert.match(read('js/components/private-ai.js'), /href="#\/settings\?section=ai"/);
  assert.match(SRC, /window\.location\.hash = '#\/settings\?section=ai';/);
  assert.match(SRC, /can_configure === false\) \{ showToast\(t\('private_ai\.off_member'\)/);
});

test('api.js has the calls the section uses', () => {
  const api = read('js/api.js');
  assert.match(api, /aiListModels: \(base_url, api_key, which\) =>/);
  assert.match(api, /aiTest: \(body\) => request\('\/ai\/test'/);
});
