'use strict';

/*
 * #1277: how much one slide may hold. Elements, text fields and media references are bounded
 * together (lib/slide-limits.js), the instance limit comes from SLIDE_MAX_ELEMENTS (40, 120 or 400;
 * anything else falls back to 40), the editor reads it from the server, and a save over it is
 * refused rather than silently cut down.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-slide-limits-'));
process.env.DATA_DIR = tmp;
process.env.JWT_SECRET = 'test-secret-slide-limits';
delete process.env.SLIDE_MAX_ELEMENTS;

const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const L = require('../lib/slide-limits');
const slideRender = require('../lib/slide-render');
const slideMedia = require('../lib/slide-media');

const ORG = 'o-sl', WS = 'ws-sl', ED = 'u-sl-editor';
db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role) VALUES (?,?,'x','user')").run(ED, `${ED}@t.local`);
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(ORG, 'Org', ED);
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, ORG, 'W');
db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, ED);

const app = express();
app.use(express.json({ limit: '12mb' }));
app.use('/api/slide-decks', requireAuth, resolveTenancy, require('../routes/slide-decks'));
app.use('/api/widgets', requireAuth, resolveTenancy, require('../routes/widgets'));
const server = app.listen(0);
test.after(() => { server.close(); delete process.env.SLIDE_MAX_ELEMENTS; });

async function call(method, url, body) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const u = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(ED);
  const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(u, WS)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null; try { json = await res.json(); } catch (_) { /* empty */ }
  return { status: res.status, body: json };
}

function withEnv(value, fn) {
  const prev = process.env.SLIDE_MAX_ELEMENTS;
  if (value === undefined) delete process.env.SLIDE_MAX_ELEMENTS; else process.env.SLIDE_MAX_ELEMENTS = value;
  return Promise.resolve().then(fn).finally(() => {
    if (prev === undefined) delete process.env.SLIDE_MAX_ELEMENTS; else process.env.SLIDE_MAX_ELEMENTS = prev;
  });
}

/* A menu board slide: n text elements (n words) and n pictures, the shape the #1277 reporter built. */
function menuSlide(name, nText, nImages = 0) {
  const elements = []; const fields = {};
  for (let i = 0; i < nText; i++) {
    elements.push({ slot: `t${i}`, kind: 'body', box: { x: (i % 10) * 10, y: Math.floor(i / 10) * 5, w: 9 } });
    fields[`t${i}`] = `Item ${i} $${(i % 9) + 1}.50`;
  }
  for (let i = 0; i < nImages; i++) {
    elements.push({ slot: `p${i}`, kind: 'image', box: { x: (i % 10) * 10, y: 50 + Math.floor(i / 10) * 5, w: 4 },
      content_id: `img-${String(i).padStart(4, '0')}` });
  }
  return { name, dwell_sec: 10, template: { elements }, fields };
}

/* ------------------------------------------------------------------ the bounds */

test('the three bounds move together, in today\'s ratios, never below today\'s values', () => {
  assert.deepEqual({ ...L.boundsFor(40) }, { elements: 40, fields: 60, refs: 48 });
  assert.deepEqual({ ...L.boundsFor(120) }, { elements: 120, fields: 180, refs: 144 });
  assert.deepEqual({ ...L.boundsFor(400) }, { elements: 400, fields: 600, refs: 480 });
  assert.deepEqual({ ...L.boundsFor(5) }, { elements: 40, fields: 60, refs: 48 }, 'never below today');
  for (const n of L.PRESET_VALUES) {
    const b = L.boundsFor(n);
    assert.ok(b.fields >= b.elements && b.refs >= b.elements, `${n}: every element can carry a word or a picture`);
  }
});

test('the renderer, the stored deck and the media list share one ceiling', () => {
  assert.equal(slideRender.MAX_ELEMENTS, L.CEILING.elements);
  assert.equal(slideRender.MAX_FIELDS, L.CEILING.fields);
  assert.equal(slideMedia.MAX_REFS, L.CEILING.refs);
  assert.equal(L.CEILING.elements, Math.max(...L.PRESET_VALUES));
  // No second copy of the old numbers left behind.
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.doesNotMatch(src('lib/slide-render.js'), /const MAX_ELEMENTS = \d/);
  assert.doesNotMatch(src('lib/slide-render.js'), /const MAX_FIELDS = \d/);
  assert.doesNotMatch(src('lib/slide-media.js'), /const MAX_REFS = \d/);
});

test('default: 40 elements, 60 fields, 48 media, the same on hosted and self-hosted', () => {
  for (const env of [{}, { SLIDE_MAX_ELEMENTS: '' }, { SELF_HOSTED: 'true' }, { SELF_HOSTED: 'false' }]) {
    const r = L.resolve(env);
    assert.deepEqual({ ...r.bounds }, { elements: 40, fields: 60, refs: 48 });
    assert.equal(r.source, 'default');
    assert.equal(r.warning, null);
  }
});

test('the presets: 40, 120 and 400, set explicitly by the operator (hosted or not)', () => {
  assert.deepEqual(L.PRESET_VALUES, [40, 120, 400]);
  for (const [raw, n] of [['40', 40], ['120', 120], [' 400 ', 400]]) {
    for (const selfHosted of ['true', '']) {
      const r = L.resolve({ SLIDE_MAX_ELEMENTS: raw, SELF_HOSTED: selfHosted });
      assert.equal(r.bounds.elements, n);
      assert.equal(r.source, 'env');
      assert.equal(r.warning, null);
    }
  }
  assert.match(L.PRESETS[400], /strong players/);
  assert.match(L.PRESETS[400], /slowest screen/);
});

test('any other value falls back to 40, with a boot message naming the value and the presets', async () => {
  for (const bad of ['100', '41', '1000', '0', '-40', '120.5', 'crazy', '1e3', '0x78']) {
    const r = L.resolve({ SLIDE_MAX_ELEMENTS: bad });
    assert.equal(r.bounds.elements, 40, bad);
    assert.match(r.warning, /SLIDE_MAX_ELEMENTS/);
    assert.match(r.warning, /40, 120, 400/);
    assert.ok(r.warning.includes(bad), bad);
  }
  await withEnv('999', () => {
    assert.equal(L.limits().elements, 40);
    const m = L.bootMessages();
    assert.equal(m.warn.length, 1);
    assert.match(m.warn[0], /999/);
  });
  await withEnv('400', () => {
    const m = L.bootMessages();
    assert.equal(m.warn.length, 0);
    assert.match(m.info[0], /400 elements per slide/);
  });
  await withEnv(undefined, () => assert.deepEqual(L.bootMessages(), { warn: [], info: [] }));
});

test('the server reads SLIDE_MAX_ELEMENTS through the boot log in server.js', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /require\('\.\/lib\/slide-limits'\)\.bootMessages\(\)/);
});

test('checkSlide counts elements, fields and media the way the renderer would', () => {
  const b = L.boundsFor(40);
  assert.equal(L.checkSlide(menuSlide('a', 40).template, menuSlide('a', 40).fields, b), null);
  assert.deepEqual(L.checkSlide(menuSlide('a', 41).template, {}, b), { what: 'elements', count: 41, max: 40 });
  // Widget configs: every field key counts, since the renderer reads them all.
  const many = {}; for (let i = 0; i < 61; i++) many[`k${i}`] = 'x';
  assert.deepEqual(L.checkSlide({ elements: [] }, many, b), { what: 'fields', count: 61, max: 60 });
  // Deck slides: only the words an element uses are stored, so only those count.
  assert.equal(L.checkSlide({ elements: [] }, many, b, { slotsOnly: true }), null);
  // Media: distinct ids, backgrounds included.
  assert.equal(L.mediaRefCount({ background_content_id: 'bg', elements: [
    { kind: 'image', content_id: 'a' }, { kind: 'image', content_id: 'a' }, { kind: 'video', content_id: 'v' },
    { kind: 'body', content_id: 'ignored' }] }), 3);
});

/* ------------------------------------------------------------------ the routes */

test('the editor is told this server\'s limit on every deck response', async () => {
  await withEnv(undefined, async () => {
    const created = await call('POST', '/api/slide-decks', { name: 'Default', doc: { slides: [menuSlide('One', 3)] } });
    assert.equal(created.status, 201);
    assert.deepEqual(created.body.limits, { elements: 40, fields: 60, refs: 48, soft_elements: 40 });
  });
  await withEnv('120', async () => {
    const created = await call('POST', '/api/slide-decks', { name: 'Big', doc: { slides: [menuSlide('One', 3)] } });
    const got = await call('GET', `/api/slide-decks/${created.body.id}`);
    assert.deepEqual(got.body.limits, { elements: 120, fields: 180, refs: 144, soft_elements: 40 });
    const saved = await call('PUT', `/api/slide-decks/${created.body.id}`, { doc: got.body.doc, base_revision: got.body.revision });
    assert.equal(saved.body.limits.elements, 120);
  });
});

test('the editor reads its cap from the deck the server sent, with no hard-coded copy', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'slides.js'), 'utf8');
  assert.doesNotMatch(src, /const MAX_ELEMENTS = \d+/, 'no mirror of the server constant');
  assert.match(src, /state\.deck\.limits\[key\]/);
  // Add and paste both stop at the server's number and warn past the soft line.
  const add = src.slice(src.indexOf("closest('[data-add]')"), src.indexOf("closest('[data-add]')") + 900);
  assert.match(add, /maxElements\(\)/);
  assert.match(add, /warnIfLarge\(/);
  const paste = src.slice(src.indexOf('function pasteItems'), src.indexOf('function pasteItems') + 700);
  assert.match(paste, /maxElements\(\)/);
  assert.match(paste, /warnIfLarge\(/);
  // A refused save is explained with the real numbers.
  assert.match(src, /SLIDE_TOO_LARGE/);
  assert.match(src, /slides\.edit\.over_limit_\$\{what\}/);
});

test('the new editor strings are in en.js', () => {
  const en = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'i18n', 'en.js'), 'utf8');
  for (const k of ['slides.edit.large_slide', 'slides.edit.over_limit_elements', 'slides.edit.over_limit_fields',
    'slides.edit.over_limit_media', 'slides.editor.large_title', 'slides.editor.large_item', 'slides.editor.over_item']) {
    assert.ok(en.includes(`'${k}':`), k);
  }
  assert.match(en, /Large slides can stutter on low-power players; test on your slowest screen/);
});

test('at 120: a slide of exactly 120 elements (100 words, 20 pictures) survives a save round trip', async () => {
  await withEnv('120', async () => {
    // 100 words + 20 pictures = 120 elements: exactly the limit.
    const s = menuSlide('Menu', 100, 20);
    const created = await call('POST', '/api/slide-decks', { name: 'Menu', doc: { slides: [s] } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const got = await call('GET', `/api/slide-decks/${created.body.id}`);
    const back = got.body.doc.slides[0];
    assert.equal(back.template.elements.length, 120);
    assert.equal(Object.keys(back.fields).length, 100, 'every word kept (the old 60-field bound cut these)');
    for (let i = 0; i < 100; i++) assert.equal(back.fields[`t${i}`], s.fields[`t${i}`]);
    assert.equal(back.template.elements.filter((e) => e.kind === 'image' && e.content_id).length, 20);
    // Saved again unchanged: still all there.
    const again = await call('PUT', `/api/slide-decks/${created.body.id}`, { doc: got.body.doc, base_revision: got.body.revision });
    assert.equal(again.status, 200);
    assert.equal(again.body.doc.slides[0].template.elements.length, 120);
    assert.equal(Object.keys(again.body.doc.slides[0].fields).length, 100);
  });
});

test('at 120: a 100-element slide of words keeps all 100 fields, one of pictures all 100 media refs', async () => {
  await withEnv('120', async () => {
    // The two old bounds this hit: 60 text fields (words past the 60th vanished on save) and 48
    // media refs (pictures past the 48th were not cached for offline play).
    const words = menuSlide('100 words', 100, 0);
    const pics = menuSlide('100 pictures', 0, 100);
    const created = await call('POST', '/api/slide-decks', { name: 'Menu 100', doc: { slides: [words, pics] } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const got = await call('GET', `/api/slide-decks/${created.body.id}`);
    const again = await call('PUT', `/api/slide-decks/${created.body.id}`, { doc: got.body.doc, base_revision: got.body.revision });
    assert.equal(again.status, 200);
    const [w, p] = again.body.doc.slides;
    assert.equal(w.template.elements.length, 100);
    assert.equal(Object.keys(w.fields).length, 100);
    for (let i = 0; i < 100; i++) assert.equal(w.fields[`t${i}`], words.fields[`t${i}`]);
    assert.equal(p.template.elements.length, 100);
    assert.equal(p.template.elements.filter((e) => e.content_id).length, 100);
    // What a player is told to cache offline: every picture.
    assert.equal(slideMedia.slideContentIds({ template: p.template, fields: p.fields }).length, 100);
    // And through the renderer: every word is drawn.
    const html = slideRender.renderSlideHtml({ template: w.template, fields: w.fields });
    for (let i = 0; i < 100; i++) assert.ok(html.includes(words.fields[`t${i}`]), `word ${i}`);
    // Published: each slide widget carries the whole slide.
    const pub = await call('POST', `/api/slide-decks/${created.body.id}/publish`, {});
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    const wid = pub.body.doc.slides.map((sl) => sl.widget_id);
    const cfgs = wid.map((id) => JSON.parse(db.prepare('SELECT config FROM widgets WHERE id = ?').get(id).config));
    assert.equal(cfgs[0].template.elements.length, 100);
    assert.equal(Object.keys(cfgs[0].fields).length, 100);
    assert.equal(slideMedia.slideContentIds(cfgs[1]).length, 100);
  });
});

test('at 400: 100 words and 100 pictures on ONE slide (200 elements) survive a save', async () => {
  await withEnv('400', async () => {
    const big = menuSlide('Huge', 100, 100);
    const r = await call('POST', '/api/slide-decks', { name: 'Huge', doc: { slides: [big] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const sl = r.body.doc.slides[0];
    assert.equal(sl.template.elements.length, 200);
    assert.equal(Object.keys(sl.fields).length, 100);
    assert.equal(slideMedia.slideContentIds({ template: sl.template, fields: sl.fields }).length, 100);
  });
  await withEnv('120', async () => {
    const r = await call('POST', '/api/slide-decks', { name: 'Huge', doc: { slides: [menuSlide('Huge', 100, 100)] } });
    assert.equal(r.status, 422, 'the same slide is over 120');
    assert.equal(r.body.count, 200);
  });
});

test('over the limit: refused with the real numbers, nothing saved, never cut down', async () => {
  await withEnv('120', async () => {
    const created = await call('POST', '/api/slide-decks', { name: 'Over', doc: { slides: [menuSlide('Fine', 10)] } });
    const id = created.body.id;
    const over = await call('PUT', `/api/slide-decks/${id}`, { doc: { slides: [menuSlide('Fine', 10), menuSlide('Too big', 100, 21)] } });
    assert.equal(over.status, 422);
    assert.equal(over.body.code, 'SLIDE_TOO_LARGE');
    assert.equal(over.body.what, 'elements');
    assert.equal(over.body.count, 121);
    assert.equal(over.body.max, 120);
    assert.equal(over.body.slide_index, 1);
    assert.match(over.body.error, /Slide 2 \("Too big"\) has 121 elements; this server allows up to 120/);
    const now = await call('GET', `/api/slide-decks/${id}`);
    assert.equal(now.body.doc.slides.length, 1, 'nothing was saved');
    assert.equal(now.body.revision, 0);
    const post = await call('POST', '/api/slide-decks', { name: 'New over', doc: { slides: [menuSlide('x', 121)] } });
    assert.equal(post.status, 422);
  });
  await withEnv(undefined, async () => {
    const r = await call('POST', '/api/slide-decks', { name: 'Default over', doc: { slides: [menuSlide('x', 41)] } });
    assert.equal(r.status, 422);
    assert.equal(r.body.max, 40);
    const ok = await call('POST', '/api/slide-decks', { name: 'Default ok', doc: { slides: [menuSlide('x', 40)] } });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.doc.slides[0].template.elements.length, 40);
  });
});

test('a deck saved at 120 keeps every element after the limit is lowered to 40; saving and publishing it are refused', async () => {
  let id;
  await withEnv('120', async () => {
    const r = await call('POST', '/api/slide-decks', { name: 'Lowered', doc: { slides: [menuSlide('Menu', 90, 10)] } });
    assert.equal(r.status, 201);
    id = r.body.id;
  });
  await withEnv(undefined, async () => {
    const got = await call('GET', `/api/slide-decks/${id}`);
    assert.equal(got.status, 200);
    assert.equal(got.body.doc.slides[0].template.elements.length, 100, 'not cut on read');
    assert.equal(Object.keys(got.body.doc.slides[0].fields).length, 90);
    assert.equal(got.body.limits.elements, 40, 'the editor is told the new limit');
    const save = await call('PUT', `/api/slide-decks/${id}`, { doc: got.body.doc, base_revision: got.body.revision });
    assert.equal(save.status, 422);
    assert.equal(save.body.count, 100);
    assert.equal(save.body.max, 40);
    const pub = await call('POST', `/api/slide-decks/${id}/publish`, {});
    assert.equal(pub.status, 422);
    assert.equal(pub.body.code, 'SLIDE_TOO_LARGE');
    // A rename does not touch the slides and still goes through.
    const rename = await call('PUT', `/api/slide-decks/${id}`, { name: 'Lowered (renamed)' });
    assert.equal(rename.status, 200);
    assert.equal(rename.body.doc.slides[0].template.elements.length, 100);
    // Trimmed to the limit, it saves.
    const trimmed = got.body.doc;
    trimmed.slides[0].template.elements = trimmed.slides[0].template.elements.slice(0, 40);
    const ok = await call('PUT', `/api/slide-decks/${id}`, { doc: trimmed });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.doc.slides[0].template.elements.length, 40);
  });
});

test('a slide widget written through /api/widgets is held to the same limit', async () => {
  await withEnv(undefined, async () => {
    const s = menuSlide('w', 41);
    const over = await call('POST', '/api/widgets', { widget_type: 'slide', name: 'Over', config: { template: s.template, fields: s.fields } });
    assert.equal(over.status, 422);
    assert.equal(over.body.code, 'SLIDE_TOO_LARGE');
    const s40 = menuSlide('w', 40);
    const ok = await call('POST', '/api/widgets', { widget_type: 'slide', name: 'Ok', config: { template: s40.template, fields: s40.fields } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const put = await call('PUT', `/api/widgets/${ok.body.id}`, { config: { template: s.template, fields: s.fields } });
    assert.equal(put.status, 422);
    const stored = JSON.parse(db.prepare('SELECT config FROM widgets WHERE id = ?').get(ok.body.id).config);
    assert.equal(stored.template.elements.length, 40, 'unchanged');
    // Not a slide: not checked.
    const other = await call('POST', '/api/widgets', { widget_type: 'clock', name: 'Clock', config: { template: s.template } });
    assert.equal(other.status, 201);
  });
  await withEnv('120', async () => {
    const s = menuSlide('w', 100, 20);
    const ok = await call('POST', '/api/widgets', { widget_type: 'slide', name: 'Big', config: { template: s.template, fields: s.fields } });
    assert.equal(ok.status, 201);
  });
});

test('the renderer draws every element of a 400-element slide', () => {
  const s = menuSlide('Huge', 300, 100);
  const html = slideRender.renderSlideHtml({ template: s.template, fields: s.fields }, { resolveImage: (id) => `/x/${id}` });
  for (const i of [0, 150, 299]) assert.ok(html.includes(s.fields[`t${i}`]), `word ${i}`);
  assert.equal(slideRender.normalizeSlide({ template: s.template, fields: s.fields }).elements.length, 400);
});
