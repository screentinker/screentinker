'use strict';

/*
 * #1072: the slide editor's Lettering tool needs AI image generation.
 *
 * Pins: lib/ai-capabilities (own endpoint, hosted credits, neither, both); GET /api/ai/capabilities
 * readable by every workspace member and returning booleans only (no key, no URL); a private-only
 * organization is not offered hosted; the editor wiring (Lettering stays in the palette, is
 * aria-disabled with an explanation only when the answer is "no", and works as before otherwise);
 * and a lettering element with no artwork renders its words in type instead of an empty box.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-lettering-ai-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-lettering-ai';
process.env.NODE_ENV = 'test';
process.env.SELF_HOSTED = 'true';
const HOSTED_KEY = ['xai', 'test', crypto.randomBytes(8).toString('hex')].join('-');
delete process.env.XAI_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.AI_HOSTED_COMPAT_API_KEY;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const caps = require('../lib/ai-capabilities');
const R = require('../lib/slide-render');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/* ------------------------------------------------------------------ the capability logic */

test('own endpoint: configured only with both a URL and a provider, and only when allowed', () => {
  const allow = () => true;
  assert.equal(caps.ownImageConfigured(undefined, allow), false, 'no settings row');
  assert.equal(caps.ownImageConfigured({ image_base_url: '', image_provider: 'openai' }, allow), false);
  assert.equal(caps.ownImageConfigured({ image_base_url: 'https://img.example/v1', image_provider: '' }, allow), false);
  assert.equal(caps.ownImageConfigured({ image_base_url: 'https://img.example/v1/', image_provider: 'openai' }, allow), true);
  assert.equal(caps.ownImageConfigured({ image_base_url: 'https://img.example/v1', image_provider: 'openai' }, () => false), false,
    'an endpoint the guard refuses cannot generate, so it does not count');
});

test('hosted: offered only with a provider, an org, read access and no private-only policy', () => {
  const ok = { enabled: true, organizationId: 'o', canRead: true, privateOnly: false };
  assert.equal(caps.hostedImageOffered(ok), true);
  assert.equal(caps.hostedImageOffered({ ...ok, enabled: false }), false, 'no platform image provider');
  assert.equal(caps.hostedImageOffered({ ...ok, organizationId: null }), false, 'no organization');
  assert.equal(caps.hostedImageOffered({ ...ok, canRead: false }), false, 'no access');
  assert.equal(caps.hostedImageOffered({ ...ok, privateOnly: true }), false, 'org allows private AI only');
});

test('image is available with own, with hosted, with both, and not with neither', () => {
  assert.deepEqual(caps.imageCapabilities({ own: true, hosted: false }), { image: true, image_own: true, image_hosted: false });
  assert.deepEqual(caps.imageCapabilities({ own: false, hosted: true }), { image: true, image_own: false, image_hosted: true });
  assert.deepEqual(caps.imageCapabilities({ own: true, hosted: true }), { image: true, image_own: true, image_hosted: true });
  assert.deepEqual(caps.imageCapabilities({ own: false, hosted: false }), { image: false, image_own: false, image_hosted: false });
});

/* ------------------------------------------------------------------ the route */

let server;
let PORT;
let db;
let tokens;
const WS = 'ws-lettering-ai';
const ORG = 'org-lettering-ai';
const IMG_URL = 'https://images.example.test/v1';

before(async () => {
  ({ db } = require('../db/database'));
  const express = require('express');
  const { requireAuth, generateToken } = require('../middleware/auth');
  const { resolveTenancy } = require('../lib/tenancy');
  const user = (id, email) => db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','u')").run(id, email);
  user('u-let-ad', 'ad@let.local'); user('u-let-ed', 'ed@let.local'); user('u-let-view', 'view@let.local');
  db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(ORG, 'Org', 'u-let-ad');
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, ORG, 'Main');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_admin')").run(WS, 'u-let-ad');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, 'u-let-ed');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_viewer')").run(WS, 'u-let-view');
  const tok = (id) => generateToken(db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id), WS);
  tokens = { admin: tok('u-let-ad'), editor: tok('u-let-ed'), viewer: tok('u-let-view') };
  const app = express();
  app.use(express.json());
  app.use('/api/ai', requireAuth, resolveTenancy, require('../routes/ai'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  PORT = server.address().port;
});
after(() => {
  server && server.close();
  delete process.env.XAI_API_KEY;
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});
beforeEach(() => {
  delete process.env.XAI_API_KEY;
  db.prepare('DELETE FROM ai_settings WHERE workspace_id = ?').run(WS);
  db.prepare('DELETE FROM org_ai_policy WHERE org_id = ?').run(ORG);
});

async function capsAs(who) {
  const r = await fetch(`http://127.0.0.1:${PORT}/api/ai/capabilities`, { headers: { Authorization: `Bearer ${tokens[who]}` } });
  const text = await r.text();
  return { status: r.status, text, json: JSON.parse(text) };
}
const setOwnImage = () => db.prepare('INSERT OR REPLACE INTO ai_settings (workspace_id, image_base_url, image_provider, image_model, image_api_key_enc) VALUES (?,?,?,?,?)')
  .run(WS, IMG_URL, 'openai', 'img-model-x', 'enc-secret-blob');

test('route, neither: no image AI, for every role', async () => {
  for (const who of ['admin', 'editor', 'viewer']) {
    const r = await capsAs(who);
    assert.equal(r.status, 200, `${who} can read it`);
    assert.deepEqual(r.json, { image: false, image_own: false, image_hosted: false });
  }
});

test('route, own endpoint: available, and the answer carries no URL, model or key', async () => {
  setOwnImage();
  for (const who of ['admin', 'editor', 'viewer']) {
    const r = await capsAs(who);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { image: true, image_own: true, image_hosted: false });
    assert.ok(!r.text.includes('images.example.test'), 'no endpoint URL');
    assert.ok(!r.text.includes('img-model-x'), 'no model name');
    assert.ok(!r.text.includes('enc-secret-blob'), 'no key material');
  }
});

test('route, hosted credits: available without an own endpoint, and no key leaks', async () => {
  process.env.XAI_API_KEY = HOSTED_KEY;
  const r = await capsAs('editor');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { image: true, image_own: false, image_hosted: true });
  assert.ok(!r.text.includes(HOSTED_KEY));
  assert.ok(!/balance|catalog|api\.x\.ai/.test(r.text), 'no balance, price list or provider URL');
});

test('route, hosted but the org allows private AI only: hosted is not offered', async () => {
  process.env.XAI_API_KEY = HOSTED_KEY;
  db.prepare('INSERT INTO org_ai_policy (org_id, only_private) VALUES (?, 1)').run(ORG);
  const r = await capsAs('editor');
  assert.deepEqual(r.json, { image: false, image_own: false, image_hosted: false });
});

test('route, both: own endpoint and hosted', async () => {
  setOwnImage();
  process.env.XAI_API_KEY = HOSTED_KEY;
  const r = await capsAs('viewer');
  assert.deepEqual(r.json, { image: true, image_own: true, image_hosted: true });
});

/* ------------------------------------------------------------------ the editor wiring */

const ED = read('frontend/js/views/slides.js');
const API = read('frontend/js/api.js');
const EN = read('frontend/js/i18n/en.js');

test('editor: Lettering stays in the palette', () => {
  assert.match(ED, /lettering: \{ icon: '✒', label: 'Lettering'/);
  assert.match(ED, /const NEEDS_IMAGE_AI = \['lettering'\]/);
});

test('editor: reads the capabilities endpoint and repaints the palette when it answers', () => {
  assert.match(API, /aiCapabilities: \(\) => request\('\/ai\/capabilities'\)/);
  assert.match(ED, /api\.aiCapabilities\(\)\.then\(\(caps\) => \{\s*imageAiAvailable = !!\(caps && caps\.image\);\s*if \(container\.isConnected\) paintTools\(container\);/);
});

test('editor: disabled ONLY on a definite "no"; unknown or a failed read keeps it working as before', () => {
  assert.match(ED, /NEEDS_IMAGE_AI\.includes\(k\) && imageAiAvailable === false/);
  assert.match(ED, /imageAiAvailable = null;\s*api\.aiCapabilities\(\)/);
  assert.match(ED, /\.catch\(\(\) => \{\}\);\s*container\.querySelector\('#tools'\)\.addEventListener/);
});

test('editor: the disabled tool explains itself in its tooltip and accessible label, and a click adds nothing', () => {
  const fn = ED.slice(ED.indexOf('function paintTools('), ED.indexOf('function paintTabs('));
  assert.match(fn, /const why = t\('slides\.tool\.lettering_needs_ai'\)/);
  assert.match(fn, /b\.title = why/);
  assert.match(fn, /b\.setAttribute\('aria-label', why\)/);
  assert.match(fn, /b\.setAttribute\('aria-disabled', 'true'\)/);
  assert.ok(!/\.disabled = true/.test(fn), 'aria-disabled, not disabled: the tooltip must still show on hover');
  assert.ok(!/innerHTML/.test(fn), 'the palette is built with DOM calls');
  assert.match(ED, /if \(b\.getAttribute\('aria-disabled'\) === 'true'\) \{ showToast\(t\('slides\.tool\.lettering_needs_ai'\), 'info'\); return; \}/);
});

test('i18n: the English string exists and points to Settings > AI', () => {
  const m = /'slides\.tool\.lettering_needs_ai': '([^']+)'/.exec(EN);
  assert.ok(m, 'key in en.js');
  assert.match(m[1], /AI image generation/);
  assert.match(m[1], /Settings > AI/);
});

test('existing lettering elements still paint and stay editable in the editor without artwork', () => {
  assert.match(ED, /No artwork yet: show the words/);
  assert.match(ED, /e\.kind === 'lettering'\s*\? row\(esc\(t\('slides\.props\.words'\)\)/);
});

/* ------------------------------------------------------------------ the renderer fallback */

test('renderer: lettering with no artwork shows its words in type, not an empty box', () => {
  const html = R.renderSlideHtml({ template: { elements: [{ kind: 'lettering', slot: 'w' }] }, fields: { w: 'GRAND OPENING' } });
  assert.match(html, /<div class="e t" style="[^"]*text-align:center[^"]*">GRAND OPENING<\/div>/);
  assert.ok(!html.includes('class="ph"'));
  assert.match(html, /@font-face/, 'the typed fallback needs its face like any text');
});

test('renderer: the fallback words are escaped', () => {
  const html = R.renderSlideHtml({ template: { elements: [{ kind: 'lettering', slot: 'w' }] }, fields: { w: '<img src=x onerror=alert(1)>' } });
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
});

test('renderer: no artwork and no words keeps the quiet placeholder', () => {
  const html = R.renderSlideHtml({ template: { elements: [{ kind: 'lettering', slot: 'w' }] }, fields: { w: '' } });
  assert.ok(html.includes('class="ph"'));
});

test('renderer: with artwork it is the contained image exactly as before', () => {
  const html = R.renderSlideHtml({ template: { elements: [{ kind: 'lettering', slot: 'w', content_id: 'c' }] }, fields: { w: 'HI' } },
    { resolveImage: () => '/u/a.png' });
  assert.match(html, /<img class="fit" src="\/u\/a\.png" alt="HI">/);
  assert.ok(!/@font-face/.test(html));
});
