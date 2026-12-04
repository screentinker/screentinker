'use strict';

/*
 * #1072: the slide editor's Lettering tool needs AI image generation.
 *
 * Pins: lib/ai-capabilities and GET /api/ai/capabilities (readable by every workspace member,
 * booleans only, no key or URL). Lettering follows the workspace's OWN image endpoint, exactly as
 * generate-layered gates it: own endpoint enables it; own endpoint blocked by the private-AI policy
 * does not; hosted credits alone do not (its artwork comes from Generate layers, which needs the own
 * endpoint); none does not. The editor wiring (Lettering stays in the palette, aria-disabled with an
 * explanation only on a definite "no"), and a lettering element with no artwork rendering its words
 * in type, on screens and on the editor canvas alike.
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

test('lettering follows the own endpoint only: own yes, own blocked no, hosted only no, none no', () => {
  assert.deepEqual(caps.imageCapabilities({ own: true, hosted: false }), { image: true, image_own: true, image_hosted: false, lettering: true });
  assert.deepEqual(caps.imageCapabilities({ own: true, ownBlocked: true, hosted: false }), { image: false, image_own: false, image_hosted: false, lettering: false },
    'an endpoint the private-AI policy refuses is a 403 at generate-layered, so it does not count');
  assert.deepEqual(caps.imageCapabilities({ own: false, hosted: true }), { image: true, image_own: false, image_hosted: true, lettering: false },
    'hosted credits make backgrounds, not lettering');
  assert.deepEqual(caps.imageCapabilities({ own: true, hosted: true }), { image: true, image_own: true, image_hosted: true, lettering: true });
  assert.deepEqual(caps.imageCapabilities({ own: false, hosted: false }), { image: false, image_own: false, image_hosted: false, lettering: false });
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
const setOwnImage = (url = IMG_URL) => db.prepare('INSERT OR REPLACE INTO ai_settings (workspace_id, image_base_url, image_provider, image_model, image_api_key_enc) VALUES (?,?,?,?,?)')
  .run(WS, url, 'openai', 'img-model-x', 'enc-secret-blob');
const NONE = { image: false, image_own: false, image_hosted: false, lettering: false };
// IP literals, so the private-AI policy check resolves nothing.
const PUBLIC_IMG = 'https://93.184.216.34/v1';
const LAN_IMG = 'http://192.168.1.50:8080/v1';

test('route, neither: no image AI, for every role', async () => {
  for (const who of ['admin', 'editor', 'viewer']) {
    const r = await capsAs(who);
    assert.equal(r.status, 200, `${who} can read it`);
    assert.deepEqual(r.json, NONE);
  }
});

test('route, own endpoint: available, and the answer carries no URL, model or key', async () => {
  setOwnImage();
  for (const who of ['admin', 'editor', 'viewer']) {
    const r = await capsAs(who);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { image: true, image_own: true, image_hosted: false, lettering: true });
    assert.ok(!r.text.includes('images.example.test'), 'no endpoint URL');
    assert.ok(!r.text.includes('img-model-x'), 'no model name');
    assert.ok(!r.text.includes('enc-secret-blob'), 'no key material');
  }
});

test('route, own endpoint blocked by the private-AI policy: lettering is off, as generate-layered would 403', async () => {
  setOwnImage(PUBLIC_IMG);
  db.prepare('INSERT INTO org_ai_policy (org_id, only_private) VALUES (?, 1)').run(ORG);
  const r = await capsAs('editor');
  assert.deepEqual(r.json, NONE);
  assert.ok(!r.text.includes('93.184.216.34'));
});

test('route, private-only org with a LAN endpoint: the policy allows it, so lettering is on', async () => {
  setOwnImage(LAN_IMG);
  db.prepare('INSERT INTO org_ai_policy (org_id, only_private) VALUES (?, 1)').run(ORG);
  const r = await capsAs('viewer');
  assert.deepEqual(r.json, { image: true, image_own: true, image_hosted: false, lettering: true });
});

test('route, hosted credits only: images yes, lettering NO, and no key leaks', async () => {
  process.env.XAI_API_KEY = HOSTED_KEY;
  const r = await capsAs('editor');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { image: true, image_own: false, image_hosted: true, lettering: false },
    'lettering artwork comes from Generate layers, which needs the own endpoint');
  assert.ok(!r.text.includes(HOSTED_KEY));
  assert.ok(!/balance|catalog|api\.x\.ai/.test(r.text), 'no balance, price list or provider URL');
});

test('route, hosted but the org allows private AI only: hosted is not offered', async () => {
  process.env.XAI_API_KEY = HOSTED_KEY;
  db.prepare('INSERT INTO org_ai_policy (org_id, only_private) VALUES (?, 1)').run(ORG);
  const r = await capsAs('editor');
  assert.deepEqual(r.json, NONE);
});

test('route, both: own endpoint and hosted', async () => {
  setOwnImage();
  process.env.XAI_API_KEY = HOSTED_KEY;
  const r = await capsAs('viewer');
  assert.deepEqual(r.json, { image: true, image_own: true, image_hosted: true, lettering: true });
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
  assert.match(ED, /api\.aiCapabilities\(\)\.then\(\(caps\) => \{\s*letteringAiAvailable = !!\(caps && caps\.lettering\);\s*if \(container\.isConnected\) paintTools\(container\);/);
  assert.ok(!/caps\.image\b/.test(ED), 'the editor reads `lettering`, never the any-image flag');
});

test('editor: disabled ONLY on a definite "no"; unknown or a failed read keeps it working as before', () => {
  assert.match(ED, /NEEDS_IMAGE_AI\.includes\(k\) && letteringAiAvailable === false/);
  assert.match(ED, /letteringAiAvailable = null;\s*api\.aiCapabilities\(\)/);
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
  assert.match(m[1], /own image endpoint/, 'says credits alone are not enough');
  assert.match(m[1], /Settings > AI/);
});

test('existing lettering elements still paint and stay editable in the editor without artwork', () => {
  assert.match(ED, /No artwork yet: show the words/);
  assert.match(ED, /e\.kind === 'lettering'\s*\? row\(esc\(t\('slides\.props\.words'\)\)/);
});

test('editor canvas shows the words as the screen does: centred, own colour, size, weight and font', () => {
  const a = ED.indexOf('No artwork yet: show the words');
  const branch = ED.slice(a, ED.indexOf("} else if (e.kind === 'qr')", a));
  assert.match(branch, /justify-content:center;text-align:center/);
  assert.match(branch, /ph\.style\.fontFamily = fontStack\(st\.font\)/);
  assert.match(branch, /ph\.style\.fontSize = `\$\{Number\(st\.size_cqw\) \|\| 3\}cqw`/);
  assert.match(branch, /ph\.style\.fontWeight = String\(st\.weight\)/);
  assert.match(branch, /ph\.textContent = words/, 'the words go in as text, never markup');
  assert.ok(!/innerHTML/.test(branch));
  assert.ok(!/rgba\(255,255,255,\.55\)/.test(branch), 'not the muted placeholder colour: it inherits the element colour');
});

/* ------------------------------------------------------------------ the renderer fallback */

test('renderer: lettering with no artwork shows its words in type, not an empty box', () => {
  const html = R.renderSlideHtml({ template: { elements: [{ kind: 'lettering', slot: 'w' }] }, fields: { w: 'GRAND OPENING' } });
  assert.match(html, /<div class="e t" style="[^"]*text-align:center[^"]*">GRAND OPENING<\/div>/);
  assert.match(html, /display:-webkit-flex;display:flex/, 'prefixed for older TV engines');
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
