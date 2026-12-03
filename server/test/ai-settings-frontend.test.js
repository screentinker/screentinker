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
const LIB = fs.readFileSync(path.join(__dirname, '..', 'lib', 'ai-models.js'), 'utf8');
const ROUTE = fs.readFileSync(path.join(__dirname, '..', 'routes', 'ai.js'), 'utf8');

test('every warning code the server sends has English words (with and without a suggestion)', () => {
  const codes = new Set([...LIB.matchAll(/\{ code: '([a-z_]+)'/g), ...ROUTE.matchAll(/\{ code: '([a-z_]+)'/g)].map((m) => m[1]));
  for (const c of ['not_api_site', 'missing_api_path', 'url_credentials', 'model_not_listed', 'image_model_wrong_kind']) assert.ok(codes.has(c), c);
  for (const c of codes) assert.ok(defined.has(`ai_settings.warn.${c}`), `ai_settings.warn.${c}`);
  for (const c of ['model_not_listed', 'text_model_wrong_kind', 'image_model_wrong_kind']) assert.ok(defined.has(`ai_settings.warn.${c}_suggest`), c);
  assert.ok(defined.has('ai_settings.warn.not_api_site_none'));
});

test('every provider and model kind has a label', () => {
  const ids = [...SRC.matchAll(/\{ id: '([a-z]+)', base:/g)].map((m) => m[1]);
  assert.ok(ids.length >= 9);
  for (const id of ids) assert.ok(defined.has(`ai_settings.provider.${id}`), id);
  for (const k of aiModels.KINDS) assert.ok(defined.has(`ai_settings.kind.${k}`), k);
});

test('the provider presets are addresses the server accepts without advice', () => {
  const bases = [...SRC.matchAll(/base: '(https?:\/\/[^']+)'/g)].map((m) => m[1]);
  assert.ok(bases.includes('https://generativelanguage.googleapis.com/v1beta/openai'));
  for (const b of bases) assert.deepEqual(aiModels.urlWarnings(b, 'base_url'), [], b);
});

/* Pure helpers, evaluated from the module's own source. */
function fn(name) {
  const start = SRC.indexOf(`export function ${name}(`);
  assert.ok(start >= 0, name);
  const end = SRC.indexOf('\n}\n', start);
  const body = SRC.slice(start, end + 2).replace('export function', 'function');
  return vm.runInNewContext(`${body}; ${name}`, { URL });
}

test('a saved endpoint maps onto its provider by host, and Azure input becomes the v1 address', () => {
  const detect = fn('detectProvider');
  assert.equal(detect('https://api.openai.com/v1'), 'openai');
  assert.equal(detect('https://contoso.openai.azure.com/openai/v1'), 'azure');
  assert.equal(detect('https://contoso.services.ai.azure.com/openai/v1'), 'azure');
  assert.equal(detect('https://generativelanguage.googleapis.com/v1beta/openai'), 'gemini');
  assert.equal(detect('https://openrouter.ai/api/v1'), 'openrouter');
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
  // Model ids into options by property; warnings, errors, replies by textContent.
  assert.match(SRC, /opt\.value = o\.value;/);
  assert.match(SRC, /opt\.label = o\.label;/);
  assert.match(SRC, /li\.textContent = warningText\(w\);/);
  assert.match(SRC, /el\.textContent = text \|\| '';/);
  assert.doesNotMatch(SRC, /insertAdjacentHTML|outerHTML|document\.write/);
});

test('the help links open safely', () => {
  assert.match(SRC, /id="aiKeyHelp" target="_blank" rel="noopener noreferrer"/);
  for (const m of SRC.matchAll(/keyUrl: '([^']*)'/g)) if (m[1]) assert.match(m[1], /^https:\/\//);
});

test('a suggestion fills only an EMPTY field; a chosen model is only advised', () => {
  const s = SRC.slice(SRC.indexOf('function suggest('), SRC.indexOf('async function discover'));
  assert.match(s, /if \(!input\.value\.trim\(\)\) \{\s*input\.value = id;/);
  assert.match(s, /else if \(input\.value\.trim\(\) !== id\) \{\s*msgEl\.textContent = /);
  // Page load lists models but never spends a Test call on the admin's bill.
  assert.match(SRC, /discover\(\{ test: false \}\);\n\}/);
  assert.match(SRC, /api\.aiSaveSettings\(\{ \.\.\.data, check: true \}\)/);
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
  assert.match(read('js/components/private-ai.js'), /href="#\/settings\?section=ai"/);
  assert.match(SRC, /window\.location\.hash = '#\/settings\?section=ai';/);
  assert.match(SRC, /can_configure === false\) \{ showToast\(t\('private_ai\.off_member'\)/);
});

test('api.js has the calls the section uses', () => {
  const api = read('js/api.js');
  assert.match(api, /aiListModels: \(base_url, api_key, which\) =>/);
  assert.match(api, /aiTest: \(body\) => request\('\/ai\/test'/);
});
